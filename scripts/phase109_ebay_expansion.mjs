#!/usr/bin/env node
/**
 * scripts/phase109_ebay_expansion.mjs
 *
 * STIHLDecoder — Fase 109 / 109A: Low-Memory eBay High-Volume First Buy Expansion
 *
 * Modes (strictly separated so Render Starter 512 MiB container never OOM-kills):
 *   --mode build_queue   : Reconciles local baseline, builds compact_discovery_index.json (~2 MiB),
 *                          5 batches of 200 parts, sweep_plan.json, and initial PHASE109 reports.
 *   --mode reconcile     : Streams /var/data/affiliate/ebay_offers.json (< 90 MiB RSS total; ZERO
 *                          SQLite or fitment shards), checks composite keys & checkpoints, and
 *                          writes phase109_reconcile.json.
 *   --mode live          : Loads ONLY compact_discovery_index.json + streams persistent store
 *                          (< 100 MiB startup RSS), writes checkpoint BEFORE calling eBay API, enforces
 *                          500-call safety margin, 150 MiB extra-RSS guard, HTTP 429 safe stop & resume.
 *   --mode verify_public : Separate low-memory public buyability verification using streaming fitments
 *                          and VerifiedPartNumberIndex without holding 181k objects simultaneously.
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { reconcileEbayProductionStore } from '../src/affiliate/EbayProductionReconciler.js';
import {
  EbayHighYieldDiscoveryEngine,
  buildZeroLinkMpnIndex,
  buildPrioritizedDiscoveryQueues,
  exportCompactDiscoveryIndex,
  loadCompactDiscoveryIndex
} from '../src/affiliate/EbayHighYieldDiscoveryEngine.js';
import { loadEbayStoreSummary } from '../src/affiliate/EbayOfferStore.js';
import { getEbayOfferStorePath } from '../src/affiliate/AffiliateStoragePaths.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT109 = path.join(ROOT, 'output', 'phase109');
const COMPACT_INDEX_PATH = path.join(OUT109, 'compact_discovery_index.json');

const rssMb = () => Math.round(process.memoryUsage().rss / 1048576);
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

async function loadFitmentsFromSqlite(targetMap) {
  const dbPath = path.join(ROOT, 'data', 'stihl_database.db');
  if (!fs.existsSync(dbPath)) return;
  const { default: Database } = await import('better-sqlite3');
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

async function collectPublicModelIds() {
  const stihlDb = readJsonSafe(path.join(ROOT, 'data', 'stihl_database.json'), { models: [] });
  const cfgDoc = readJsonSafe(path.join(ROOT, 'data', 'parts_model_configurations.json'), { configurations: [] });
  const { PartCatalogResolver } = await import('../src/parts/PartCatalogResolver.js');
  const publicModels = new Set();
  for (const m of (stihlDb.models || []).filter(x => x.category_slug)) {
    const canonical = PartCatalogResolver.resolveCanonicalModelId(m, { parts_model_configurations: cfgDoc.configurations || [] });
    if (canonical) publicModels.add(canonical);
  }
  return publicModels;
}

/**
 * Low-memory public reachability verification: iterates SQLite cursor or streams
 * gzipped shards line-by-line instead of holding 181,394 JSON objects simultaneously.
 */
async function measurePublicReachabilityLowMem({ ebayStorePath = getEbayOfferStorePath(), checkParts = null } = {}) {
  const startRss = rssMb();
  let peakRss = startRss;
  const trackPeak = () => {
    const cur = rssMb();
    if (cur > peakRss) peakRss = cur;
    return cur;
  };

  const compact = readJsonSafe(COMPACT_INDEX_PATH, null);
  const amazonParts = new Set(compact?.amazon_active_parts || []);
  if (amazonParts.size === 0) {
    const amzDoc = readJsonSafe(path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json'), { offers: [] });
    for (const o of (amzDoc.offers || [])) {
      if (o?.status === 'ACTIVE') {
        const pn = norm(o.part_number);
        if (pn) amazonParts.add(pn);
      }
    }
  }

  const { getVerifiedIndexedParts, resetVerifiedPartNumberIndexCache } = await import('../src/parts/VerifiedPartNumberIndex.js');
  resetVerifiedPartNumberIndexCache();
  const indexedPartKeys = new Set(getVerifiedIndexedParts().keys());
  resetVerifiedPartNumberIndexCache();
  trackPeak();

  const ebaySummary = loadEbayStoreSummary(ebayStorePath, { includeRows: false });
  const combinedActive = new Set([...amazonParts, ...ebaySummary.activeParts]);
  const publicModels = await collectPublicModelIds();
  trackPeak();

  const modelReachableActive = new Set();
  const dbPath = path.join(ROOT, 'data', 'stihl_database.db');
  if (fs.existsSync(dbPath)) {
    const { default: Database } = await import('better-sqlite3');
    const db = new Database(dbPath, { readonly: true });
    try {
      const stmt = db.prepare('SELECT rowid AS _rid, canonical_model_id, part_number FROM model_part_fitments WHERE rowid > ? ORDER BY rowid ASC LIMIT 5000');
      let lastRid = 0;
      while (true) {
        const rows = stmt.all(lastRid);
        if (!rows || rows.length === 0) break;
        lastRid = Number(rows[rows.length - 1]._rid);
        for (const row of rows) {
          const pn = norm(row.part_number);
          if (!pn || !combinedActive.has(pn) || modelReachableActive.has(pn)) continue;
          if (publicModels.has(row.canonical_model_id)) {
            modelReachableActive.add(pn);
          }
        }
        trackPeak();
      }
    } finally {
      db.close();
    }
  } else {
    const fitDoc = readJsonSafe(path.join(ROOT, 'data', 'model_part_fitments.json'), { shard_files: [] });
    for (const shard of (fitDoc.shard_files || [])) {
      const gzPath = path.join(ROOT, 'data', shard);
      if (!fs.existsSync(gzPath)) continue;
      const gunzip = zlib.createGunzip();
      const rs = fs.createReadStream(gzPath);
      const rl = readline.createInterface({ input: rs.pipe(gunzip), crlfDelay: Infinity });
      for await (const line of rl) {
        if (!line.trim()) continue;
        const pnMatch = line.match(/"part_number"\s*:\s*"([^"]+)"/);
        const modelMatch = line.match(/"canonical_model_id"\s*:\s*"([^"]+)"/);
        const pn = pnMatch ? norm(pnMatch[1]) : null;
        if (!pn || !combinedActive.has(pn) || modelReachableActive.has(pn)) continue;
        if (modelMatch && publicModels.has(modelMatch[1])) {
          modelReachableActive.add(pn);
        }
      }
      trackPeak();
    }
  }
  trackPeak();

  const totalReachable = new Set([...modelReachableActive, ...indexedPartKeys]);
  const reachableActiveCount = [...combinedActive].filter(pn => totalReachable.has(pn)).length;

  const sampleParts = Array.isArray(checkParts) && checkParts.length > 0
    ? checkParts.map(pn => ({
      part_number: pn,
      url: `/onderdeelnummer/${pn}/`,
      model_page_reachable: modelReachableActive.has(pn),
      part_index_reachable: indexedPartKeys.has(pn),
      public_reachable: totalReachable.has(pn)
    }))
    : undefined;

  const relStorePath = path.resolve(ebayStorePath).startsWith(path.resolve(ROOT))
    ? path.relative(ROOT, ebayStorePath).replace(/\\/g, '/')
    : ebayStorePath;

  return {
    ebay_store_path: relStorePath,
    combined_active_parts: combinedActive.size,
    model_page_reachable_parts: modelReachableActive.size,
    part_index_entries: indexedPartKeys.size,
    total_public_reachable_active_parts: reachableActiveCount,
    unreachable_active_parts: combinedActive.size - reachableActiveCount,
    startup_rss_mb: startRss,
    peak_rss_mb: trackPeak(),
    extra_rss_mb: Math.max(0, trackPeak() - startRss),
    ...(sampleParts ? { checked_parts: sampleParts } : {})
  };
}

function buildPhase108ClosureSummary() {
  return {
    batch_a: { batch_id: 'queue_50_render', processed: 40, new_active: 0, needs_evidence: 9, status: 'COMPLETED' },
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
  const fitmentModelsByPart = new Map();
  await loadFitmentsFromSqlite(fitmentModelsByPart);
  const index = buildZeroLinkMpnIndex({
    rootDir: ROOT,
    fitmentModelsByPart
  });
  exportCompactDiscoveryIndex(index, { outputPath: COMPACT_INDEX_PATH });
  const reconcile = reconcileEbayProductionStore({ rootDir: ROOT, compactIndexPath: COMPACT_INDEX_PATH });
  const queues = buildPrioritizedDiscoveryQueues(index, { batchSize: 200, maxParts: 1000 });

  const helperClient = new EbayBrowseApiClient({ epnCampaignId: '5339245312', mockToken: 'queue-build' });
  const helperEngine = new EbayHighYieldDiscoveryEngine({ apiClient: helperClient, outDir });
  const sweepPlan = helperEngine.buildDefaultSweepTasks();

  const batchesDir = path.join(outDir, 'batches');
  fs.mkdirSync(batchesDir, { recursive: true });
  const batchFiles = [];
  for (const b of queues.batches) {
    const fname = `${b.batch_id}.json`;
    writeJsonAtomic(path.join(batchesDir, fname), b, 2);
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

  const publicReach = await measurePublicReachabilityLowMem();

  const reportDoc = {
    phase: '109',
    generated_at: new Date().toISOString(),
    execution_status: 'QUEUE_PREPARED_AWAITING_RENDER_SHELL',
    target_first_buy_links: 100,
    phase108_administrative_closure: buildPhase108ClosureSummary(),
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
        unattributed_render_disk_delta: 76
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
      'cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode live --out-dir /var/data/phase109 --safety-margin 500 --max-calls 15 --max-sweeps 3 --batch-id phase109_smoke',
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

## 2. Reconciliatie & Geheugenzuinige Architectuur (Fase 109A)

- **Compacte pre-built index**: \`output/phase109/compact_discovery_index.json\` (\`${index.stats.indexed_targets}\` open onderdelen, zonder runtime SQLite of fitment-shards).
- **Streaming eBay store I/O**: \`streamEbayOfferRecords\`, \`loadEbayStoreSummary\` en \`saveEbayOfferStoreStreaming\` verwerken de ~24 MB store met lage RSS-voetafdruk.
- **Gescheiden uitvoering**: \`reconcile\`, \`live\` en \`verify_public\` zijn volledig ontkoppeld.

## 3. High-Yield Ontdekkingswachtrij & Inverted MPN Index

- **Geïndexeerde open catalogusonderdelen**: **${index.stats.indexed_targets}**
- **Nooit eerder op eBay doorzochte zero-linkkandidaten**: **${queues.total_eligible_never_researched}**
- **Multi-resultaat sweeps**: **${sweepPlan.length}** queries (\`limit=50\`, \`filter=deliveryCountry:NL\`)
- **Veiligheidsmarge eBay API**: **500** Browse-calls gereserveerd.

| Batch | Onderdelen | GSC-prioriteit | Reparatie/Slijtage | GHS-bewijs |
|---|---:|---:|---:|---:|
${batchTable}

## 4. Live eBay Browse API Status

- **Status**: \`NOT_EXECUTED\` (lokaal zijn geen eBay Browse API-credentials geconfigureerd; uitvoering op Render gebruikt de gescheiden geheugenzuinige modi \`--mode reconcile\`, \`--mode live\` en \`--mode verify_public\`).
`;
  fs.writeFileSync(path.join(outDir, 'PHASE109_REPORT.md'), md, 'utf8');
  console.log('[build_queue]', JSON.stringify({
    compact_index: path.relative(ROOT, COMPACT_INDEX_PATH).replace(/\\/g, '/'),
    indexed_targets: index.stats.indexed_targets,
    never_researched: queues.total_eligible_never_researched,
    batches: batchFiles.length,
    sweeps: sweepPlan.length,
    peak_rss_mb: rssMb()
  }, null, 2));
}

async function runLive(outDir) {
  const startupRss = rssMb();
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

  // Lightweight runtime index (< 30 MiB extra RSS) — NO SQLite, NO fitment shards, NO full JSONL scans
  const storePath = getEbayOfferStorePath();
  const index = fs.existsSync(COMPACT_INDEX_PATH)
    ? loadCompactDiscoveryIndex({ compactIndexPath: COMPACT_INDEX_PATH, ebayStorePath: storePath, includeAmazonOnly: true })
    : buildZeroLinkMpnIndex({ rootDir: ROOT, ebayStorePath: storePath, includeAmazonOnly: true });

  const inputArg = argVal('--input', null);
  const directBatch = inputArg ? readJsonSafe(path.resolve(ROOT, inputArg), { parts: [] }) : { parts: [] };
  const directParts = Array.isArray(directBatch) ? directBatch : (directBatch.parts || []);
  const maxParts = argVal('--max-parts', null) ? Number(argVal('--max-parts')) : directParts.length;
  const batchId = argVal('--batch-id', 'phase109_live');
  const safetyMarginCalls = Number(argVal('--safety-margin', '500'));
  const maxApiCalls = argVal('--max-calls', null) ? Number(argVal('--max-calls')) : Infinity;
  const maxSweeps = argVal('--max-sweeps', null) ? Number(argVal('--max-sweeps')) : Infinity;
  const memoryBudgetMb = Number(argVal('--memory-budget-mb', '220'));
  const maxExtraRssMb = Number(argVal('--max-extra-rss-mb', '150'));
  const runSweeps = !process.argv.includes('--no-sweeps');
  const dryRun = process.argv.includes('--dry-run');
  const reset = process.argv.includes('--reset');
  const skipQuotaCheck = process.argv.includes('--skip-quota-check');

  const runner = new EbayHighYieldDiscoveryEngine({
    apiClient,
    storePath,
    outDir,
    batchId,
    safetyMarginCalls,
    maxApiCallsThisRun: maxApiCalls,
    maxSweeps,
    memoryBudgetMb,
    maxExtraRssMb,
    dryRun,
    reset,
    skipQuotaCheck
  });

  const result = await runner.run({
    index,
    directParts: directParts.slice(0, maxParts),
    runSweeps
  });

  console.log(JSON.stringify({
    batch_id: result.batch_id,
    complete: result.complete,
    stopped: result.stopped,
    rate_limited: result.rate_limited,
    startup_rss_mb: startupRss,
    metrics: result.metrics,
    store: result.store,
    activations_by_seller: result.activations_by_seller,
    activations_by_category: result.activations_by_category,
    quota_before: result.quota_before ? {
      status: result.quota_before.status,
      search_quota: result.quota_before.search_quota,
      blocked: result.quota_before.blocked,
      resume_after: result.quota_before.resume_after
    } : null,
    quota_after: result.quota_after ? {
      status: result.quota_after.status,
      search_quota: result.quota_after.search_quota,
      blocked: result.quota_after.blocked,
      resume_after: result.quota_after.resume_after
    } : null
  }, null, 2));

  if (result.exit_code && result.exit_code !== 0) {
    process.exitCode = result.exit_code;
  }
}

async function main() {
  const startupRss = rssMb();
  const mode = argVal('--mode', 'build_queue');
  const outDir = path.resolve(ROOT, argVal('--out-dir', 'output/phase109'));
  fs.mkdirSync(outDir, { recursive: true });

  if (mode === 'live') {
    await runLive(outDir);
    return;
  }
  if (mode === 'reconcile') {
    // Low-memory streaming reconciliation ONLY — never loads SQLite, fitment shards, or public route trees
    const rec = reconcileEbayProductionStore({ rootDir: ROOT, compactIndexPath: COMPACT_INDEX_PATH });
    const peakRss = rssMb();
    const outPayload = {
      ...rec,
      memory: { startup_rss_mb: startupRss, peak_rss_mb: peakRss, extra_rss_mb: Math.max(0, peakRss - startupRss) }
    };
    writeJsonAtomic(path.join(outDir, 'phase109_reconcile.json'), outPayload, 2);
    console.log(JSON.stringify({
      environment_scope: rec.environment_scope,
      counts: rec.counts,
      provenance_summary: rec.provenance_summary,
      timestamp_day_clusters: rec.timestamp_day_clusters,
      memory: outPayload.memory
    }, null, 2));
    return;
  }
  if (mode === 'verify_public') {
    const partsArg = argVal('--parts', null);
    const checkParts = partsArg ? partsArg.split(',').map(norm).filter(Boolean) : null;
    const pub = await measurePublicReachabilityLowMem({ checkParts });
    writeJsonAtomic(path.join(outDir, 'phase109_public_verify.json'), pub, 2);
    console.log(JSON.stringify(pub, null, 2));
    return;
  }
  if (mode === 'build_queue') {
    await runBuildQueue(outDir);
    return;
  }
  throw new Error(`Unsupported mode: ${mode}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
