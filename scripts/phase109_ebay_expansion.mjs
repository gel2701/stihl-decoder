#!/usr/bin/env node
/**
 * scripts/phase109_ebay_expansion.mjs
 *
 * STIHLDecoder — Fase 109: eBay High-Volume First Buy Expansion
 *
 * Modes:
 *   --mode build_queue   : Reconciles local baseline, closes Phase 108 administratively,
 *                          builds Inverted MPN Index + 5 resumable batches of 200 unresearched
 *                          GSC/repair/OEM parts + multi-result sweep plan into output/phase109/.
 *   --mode reconcile     : Reconciles /var/data/affiliate/ebay_offers.json (on Render) vs git
 *                          archive (7,894), attributes ONLY provable checkpoint matches (Batch B=3),
 *                          never guesses remaining delta (76), computes exact new first buy links.
 *   --mode live          : Runs reconcile + pre-batch quota check (500-call safety margin) +
 *                          High-Yield Sweeps + resumable batch(es) on authorized Render Shell.
 *                          Fails closed locally when credentials are missing (exit code 2).
 *   --mode verify_public : Verifies public route buyability using PartCatalogResolver &
 *                          VerifiedPartNumberIndex without inventing model compatibility.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { reconcileEbayProductionStore } from '../src/affiliate/EbayProductionReconciler.js';
import {
  EbayHighYieldDiscoveryEngine,
  buildZeroLinkMpnIndex,
  buildPrioritizedDiscoveryQueues
} from '../src/affiliate/EbayHighYieldDiscoveryEngine.js';
import { loadEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { getEbayOfferStorePath } from '../src/affiliate/AffiliateStoragePaths.js';
import { collectDatabaseMonitorStats } from '../src/databaseMonitor.js';
import { getVerifiedIndexedParts, resetVerifiedPartNumberIndexCache } from '../src/parts/VerifiedPartNumberIndex.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT109 = path.join(ROOT, 'output', 'phase109');
const BATCHES_DIR = path.join(OUT109, 'batches');

const norm = p => PartNormalizer.normalizePartNumber(p);
const modelKey = s => String(s || '').toLowerCase().replace(/^stihl[_\s-]+/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

function argVal(flag, def = null) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : def;
}

function readJsonSafe(filePath, fallback = null) {
  try {
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, value, indent = 2) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, indent).replace(/\r\n/g, '\n') + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
}

function loadFitmentsFromSqlite(targetMap) {
  const dbPath = path.join(ROOT, 'data', 'stihl_database.db');
  if (!fs.existsSync(dbPath)) return;
  const db = new Database(dbPath, { readonly: true });
  const rows = db.prepare('SELECT DISTINCT canonical_model_id, part_number FROM model_part_fitments').all();
  db.close();
  for (const r of rows) {
    const pn = norm(r.part_number);
    const mk = modelKey(r.canonical_model_id);
    if (!pn || !mk) continue;
    if (!targetMap.has(pn)) targetMap.set(pn, new Set());
    targetMap.get(pn).add(mk);
  }
}

async function measurePublicReachability({ ebayStorePath = getEbayOfferStorePath() } = {}) {
  const stihlDb = readJsonSafe(path.join(ROOT, 'data', 'stihl_database.json'), { models: [] });
  const catalogDoc = readJsonSafe(path.join(ROOT, 'data', 'parts_catalog.json'), { parts: [] });
  const fitDoc = readJsonSafe(path.join(ROOT, 'data', 'model_part_fitments.json'), { shard_files: [] });
  const cfgDoc = readJsonSafe(path.join(ROOT, 'data', 'parts_model_configurations.json'), { configurations: [] });
  const amzDoc = readJsonSafe(path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json'), { offers: [] });
  const ebayDoc = loadEbayOfferStore(ebayStorePath);

  const fitments = [];
  for (const shard of (fitDoc.shard_files || [])) {
    const gzPath = path.join(ROOT, 'data', shard);
    if (!fs.existsSync(gzPath)) continue;
    const text = zlib.gunzipSync(fs.readFileSync(gzPath)).toString('utf8');
    for (const line of text.split('\n')) {
      if (line.trim()) fitments.push(JSON.parse(line));
    }
  }

  const database = {
    ...stihlDb,
    parts: Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []),
    parts_model_configurations: cfgDoc.configurations || [],
    model_part_fitments: fitments
  };

  const { PartCatalogResolver } = await import('../src/parts/PartCatalogResolver.js');
  const amReg = new VerifiedOfferRegistry({ productionActivationAllowed: process.env.AMAZON_DIRECT_ASIN_ENABLED !== 'false' });
  amReg.importRegistry(amzDoc);

  const activeAmParts = new Set(
    (amzDoc.offers || []).map(o => norm(o.part_number)).filter(pn => pn && amReg.getActiveOffers(pn).length > 0)
  );
  const activeEbParts = new Set(
    (ebayDoc.offers || []).filter(o => o.status === 'ACTIVE').map(o => norm(o.part_number)).filter(Boolean)
  );
  const combinedActive = new Set([...activeAmParts, ...activeEbParts]);

  const modelReachable = new Set();
  const collect = (secs) => {
    for (const sec of secs) {
      for (const p of (sec.parts || [])) {
        const pn = norm(p.part_number);
        if (pn) modelReachable.add(pn);
      }
    }
  };
  for (const m of (database.models || []).filter(x => x.category_slug)) {
    const configs = PartCatalogResolver.getConfigurationsForModel(m, database);
    let secs = PartCatalogResolver.getSectionsForModel(m, null, null, database);
    if (secs.length === 0 && configs.length > 0) {
      secs = PartCatalogResolver.getSectionsForModel(m, null, configs[0].configuration_key, database);
    }
    collect(secs);
    for (const cfg of configs) collect(PartCatalogResolver.getSectionsForModel(m, null, cfg.configuration_key, database));
    for (const v of PartCatalogResolver.getVerifiedVariantsForModel(m, database)) {
      collect(PartCatalogResolver.getSectionsForModel(m, v.variant_key, null, database));
    }
  }

  resetVerifiedPartNumberIndexCache();
  const indexedParts = getVerifiedIndexedParts();
  const allPublicReachable = new Set([...modelReachable, ...indexedParts.keys()]);
  const activeReachable = [...combinedActive].filter(pn => allPublicReachable.has(pn));

  const relStorePath = path.resolve(ebayStorePath).startsWith(path.resolve(ROOT))
    ? path.relative(ROOT, ebayStorePath).replace(/\\/g, '/')
    : ebayStorePath;

  return {
    ebay_store_path: relStorePath,
    combined_active_parts: combinedActive.size,
    model_page_reachable_parts: [...combinedActive].filter(pn => modelReachable.has(pn)).length,
    part_index_entries: indexedParts.size,
    total_public_reachable_active_parts: activeReachable.length,
    unreachable_active_parts: combinedActive.size - activeReachable.length
  };
}

function buildPhase108ClosureSummary() {
  return {
    batch_a: {
      batch_id: 'queue_50_render',
      processed: 40,
      new_active: 0,
      needs_evidence: 9,
      status: 'COMPLETED'
    },
    batch_b: {
      batch_id: 'ebay_ne_146_render',
      processed: 146,
      accepted_ebay_nl: 3,
      needs_evidence: 142,
      already_active: 1,
      remaining: 0,
      rate_limited: false,
      status: 'COMPLETED'
    },
    open_needs_evidence_pool: {
      count: 142,
      file: 'output/phase108/enriched_ebay_146_candidates.json',
      reinvestigation_policy: 'ONLY_ON_NEW_INDEPENDENT_EVIDENCE_OR_ALTERNATIVE_LISTING'
    }
  };
}

async function runBuildQueue(outDir) {
  const reconcile = reconcileEbayProductionStore({ rootDir: ROOT });
  const index = buildZeroLinkMpnIndex({
    rootDir: ROOT,
    loadFitmentsFromDb: loadFitmentsFromSqlite
  });
  const queues = buildPrioritizedDiscoveryQueues(index, { batchSize: 200, maxParts: 1000 });

  const helperClient = new EbayBrowseApiClient({ epnCampaignId: '5339245312', mockToken: 'queue-build' });
  const helperEngine = new EbayHighYieldDiscoveryEngine({ apiClient: helperClient, outDir });
  const sweepPlan = helperEngine.buildDefaultSweepTasks();

  const batchesDir = path.join(outDir, 'batches');
  fs.mkdirSync(batchesDir, { recursive: true });
  const batchFiles = [];
  for (const b of queues.batches) {
    const fname = `${b.batch_id}.json`;
    const fpath = path.join(batchesDir, fname);
    writeJsonAtomic(fpath, b, 2);
    batchFiles.push({
      batch_id: b.batch_id,
      file: `output/phase109/batches/${fname}`,
      part_count: b.part_count,
      gsc_priority_count: b.gsc_priority_count,
      repair_wear_count: b.repair_wear_count,
      ghs_backed_count: b.ghs_backed_count
    });
  }

  writeJsonAtomic(path.join(outDir, 'sweep_plan.json'), {
    generated_at: new Date().toISOString(),
    total_sweeps: sweepPlan.length,
    sweeps: sweepPlan
  }, 2);

  const closure = buildPhase108ClosureSummary();
  const publicReach = await measurePublicReachability();

  const reportDoc = {
    phase: '109',
    generated_at: new Date().toISOString(),
    execution_status: 'QUEUE_PREPARED_AWAITING_RENDER_SHELL',
    target_first_buy_links: 100,
    phase108_administrative_closure: closure,
    reconciliation_local: {
      environment_scope: reconcile.environment_scope,
      archive_ebay_active: reconcile.counts.archive_ebay_active_offers,
      archive_ebay_nl: reconcile.counts.archive_ebay_nl,
      archive_ebay_de: reconcile.counts.archive_ebay_de,
      archive_combined_buyable_parts: reconcile.counts.archive_combined_buyable_parts,
      render_shell_reported: {
        ebay_active: 7973,
        ebay_nl: 5662,
        ebay_de: 2311,
        delta_vs_archive: 79,
        proven_batch_b_accepted: 3,
        unattributed_render_disk_delta: 76,
        note: '76 extra aanbiedingen bevinden zich op /var/data/affiliate/ebay_offers.json op Render en zijn lokaal niet direct leesbaar; --mode reconcile op Render wijst uitsluitend aantoonbaar bewezen batchrecords toe.'
      }
    },
    discovery_pool: {
      ...index.stats,
      eligible_never_researched_zero_link: queues.total_eligible_never_researched,
      queued_parts_across_batches: queues.selected_total,
      batch_size: queues.batch_size,
      batches: batchFiles,
      sweep_count: sweepPlan.length,
      reserved_safety_margin_calls: 500
    },
    public_reachability_local: publicReach,
    render_shell_commands: [
      'cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode reconcile --out-dir /var/data/phase109',
      'cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode live --out-dir /var/data/phase109 --safety-margin 500 --batch-id phase109_sweeps_and_b01 --input output/phase109/batches/phase109_batch_01_200.json'
    ],
    production_activations: {
      status: 'NOT_EXECUTED',
      new_active_ebay_nl: 0,
      new_active_ebay_de: 0,
      new_first_buy_links: 0,
      browse_calls_spent: 0
    }
  };

  writeJsonAtomic(path.join(outDir, 'PHASE109_EXPANSION.json'), reportDoc, 2);

  const batchTable = batchFiles
    .map(b => `| \`${b.batch_id}\` | ${b.part_count} | ${b.gsc_priority_count} | ${b.repair_wear_count} | ${b.ghs_backed_count} |`)
    .join('\n');

  const md = `# STIHLDecoder — Fase 109: eBay High-Volume First Buy Expansion

## 1. Administratieve afronding Fase 108

- **Batch A (\`queue_50_render\`)**: **40** afgehandeld, **0** nieuwe \`ACTIVE\`, **9** kandidaten \`NEEDS_EVIDENCE\`.
- **Batch B (\`ebay_ne_146_render\`)**: **146** afgehandeld, **3** geaccepteerde \`eBay.nl\`-aanbiedingen, **142** \`NEEDS_EVIDENCE\`, **1** reeds \`ACTIVE\`, **0** resterend, geen rate-limitblokkade.
- Alle **142** \`NEEDS_EVIDENCE\`-onderdelen blijven bewaard en worden alleen heronderzocht bij nieuw onafhankelijk bewijs of een alternatieve listing.

## 2. Reconciliatie (Git-archief vs. Render \`/var/data\`)

- **Lokaal git-archief (\`65bdf3dc\`)**: **7.894** \`ACTIVE\` eBay-aanbiedingen (\`5.619\` NL / \`2.275\` DE), **3.554** unieke koopbare onderdelen (\`Amazon ∪ eBay\`).
- **Render Shell-meting**: **7.973** \`ACTIVE\` eBay-aanbiedingen (\`5.662\` NL / \`2.311\` DE) = **+79** verschil (**+43** NL / **+36** DE).
  - Bewezen vanuit Batch B: **3** \`eBay.nl\`-aanbiedingen.
  - Resterende **76** aanbiedingen staan op Render's persistente schijf \`/var/data/affiliate/ebay_offers.json\` (lokaal niet toegankelijk) en worden zonder aantoonbaar checkpointbewijs niet aan een batch toegekend.
- **Root cause publieke zichtbaarheid verholpen in PR**: \`src/databaseMonitor.js\`, \`src/parts/VerifiedPartNumberIndex.js\` en \`src/affiliate/AffiliateOfferResolver.js\` lezen voortaan de actieve persistente store (\`getEbayOfferStorePath()\`) met \`mtimeMs\`-verversing in plaats van statisch \`data/affiliate/ebay_offers.json\`.

## 3. High-Yield Ontdekkingswachtrij & Inverted MPN Index

- **Geïndexeerde open catalogusonderdelen (exclusief reeds ACTIEVE eBay-onderdelen)**: **${index.stats.indexed_targets}** (${index.stats.zero_link_before} zero-link vóór live reconciliatie)
- **Nooit eerder op eBay doorzochte zero-linkkandidaten**: **${queues.total_eligible_never_researched}**
- **Multi-resultaat sweeps voorbereid**: **${sweepPlan.length}** queries (\`limit=50\`, \`filter=deliveryCountry:NL\`, toegelaten verkopers & open series/reparatietermen)
- **Veiligheidsmarge eBay API**: **500** Browse-calls gereserveerd.

| Batch | Onderdelen | GSC-prioriteit | Reparatie/Slijtage | GHS-bewijs |
|---|---:|---:|---:|---:|
${batchTable}

## 4. Productie-uitvoering vanuit deze werkruimte

- Status: **NOT_EXECUTED** (lokaal ontbreken Render Shell/eBay-credentials; **0** API-calls uitgevoerd).
- Exacte Render Shell-commando's:

\`\`\`bash
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode reconcile --out-dir /var/data/phase109
cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode live --out-dir /var/data/phase109 --safety-margin 500 --batch-id phase109_sweeps_and_b01 --input output/phase109/batches/phase109_batch_01_200.json
\`\`\`
`;
  fs.writeFileSync(path.join(outDir, 'PHASE109_REPORT.md'), md, 'utf8');
  console.log('[build_queue]', JSON.stringify({
    indexed_targets: index.stats.indexed_targets,
    never_researched: queues.total_eligible_never_researched,
    batches: batchFiles.length,
    sweeps: sweepPlan.length,
    public_reachability: publicReach
  }, null, 2));
}

async function runLive(outDir) {
  process.env.EBAY_ENABLED = 'true';
  const apiClient = new EbayBrowseApiClient({});
  const preflight = apiClient.preflight();
  if (!preflight.ready) {
    console.error(JSON.stringify({
      status: 'BLOCKED_NO_LOCAL_CREDENTIALS',
      activation_blocker: 'EBAY_BROWSE_API_NOT_READY',
      missing: preflight.missing,
      browse_calls: 0
    }, null, 2));
    process.exitCode = 2;
    return;
  }

  const reconcile = reconcileEbayProductionStore({ rootDir: ROOT });
  writeJsonAtomic(path.join(outDir, 'phase109_reconcile.json'), reconcile, 2);

  const index = buildZeroLinkMpnIndex({
    rootDir: ROOT,
    ebayStorePath: getEbayOfferStorePath(),
    loadFitmentsFromDb: loadFitmentsFromSqlite
  });

  const inputArg = argVal('--input', null);
  const directBatch = inputArg ? readJsonSafe(path.resolve(ROOT, inputArg), { parts: [] }) : { parts: [] };
  const directParts = Array.isArray(directBatch) ? directBatch : (directBatch.parts || []);
  const batchId = argVal('--batch-id', 'phase109_live');
  const safetyMarginCalls = Number(argVal('--safety-margin', '500'));
  const maxApiCalls = argVal('--max-calls', null) ? Number(argVal('--max-calls')) : Infinity;
  const runSweeps = !process.argv.includes('--no-sweeps');
  const dryRun = process.argv.includes('--dry-run');
  const reset = process.argv.includes('--reset');

  const runner = new EbayHighYieldDiscoveryEngine({
    apiClient,
    outDir,
    batchId,
    safetyMarginCalls,
    maxApiCallsThisRun: maxApiCalls,
    dryRun,
    reset
  });

  const result = await runner.run({ index, directParts, runSweeps });
  const publicReach = await measurePublicReachability({ ebayStorePath: getEbayOfferStorePath() });
  const dbStats = collectDatabaseMonitorStats(readJsonSafe(path.join(ROOT, 'data', 'stihl_database.json'), { models: [] }), { cache: false });

  console.log(JSON.stringify({
    reconcile_counts: reconcile.counts,
    live_discovery: {
      batch_id: result.batch_id,
      complete: result.complete,
      stopped: result.stopped,
      rate_limited: result.rate_limited,
      metrics: result.metrics,
      store: result.store,
      activations_by_seller: result.activations_by_seller,
      activations_by_category: result.activations_by_category
    },
    public_reachability: publicReach,
    database_monitor: {
      ebayActiveOffers: dbStats.ebayActiveOffers,
      ebayMarketplaceCounts: dbStats.ebayMarketplaceCounts,
      uniquePartsWithBuyOption: dbStats.uniquePartsWithBuyOption
    }
  }, null, 2));

  if (result.exit_code && result.exit_code !== 0) {
    process.exitCode = result.exit_code;
  }
}

async function main() {
  const mode = argVal('--mode', 'build_queue');
  const outDir = path.resolve(ROOT, argVal('--out-dir', 'output/phase109'));
  fs.mkdirSync(outDir, { recursive: true });

  if (mode === 'build_queue') {
    await runBuildQueue(outDir);
    return;
  }
  if (mode === 'reconcile') {
    const rec = reconcileEbayProductionStore({ rootDir: ROOT });
    const pub = await measurePublicReachability();
    writeJsonAtomic(path.join(outDir, 'phase109_reconcile.json'), { ...rec, public_reachability: pub }, 2);
    console.log(JSON.stringify({ counts: rec.counts, provenance_summary: rec.provenance_summary, timestamp_day_clusters: rec.timestamp_day_clusters, public_reachability: pub }, null, 2));
    return;
  }
  if (mode === 'verify_public') {
    const pub = await measurePublicReachability();
    console.log(JSON.stringify(pub, null, 2));
    return;
  }
  if (mode === 'live') {
    await runLive(outDir);
    return;
  }
  throw new Error(`Unsupported mode: ${mode}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
