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
 *                          (< 100 MiB startup RSS), writes accepted offers to the store BEFORE the
 *                          checkpoint marks a part done (Phase 109C durability gate), recovers
 *                          checkpoint offers that never reached disk, enforces the 500-call safety
 *                          margin, the container-wide memory headroom and an HTTP 429 safe stop/resume.
 *   --mode recover       : Checkpoint/store consistency repair only (no new searches): every accepted
 *                          offer in the batch checkpoint is compared with the exact composite keys in
 *                          the persistent store and re-verified through the existing evidence and
 *                          safety checks. Safe to run repeatedly; used before resuming Batch 4.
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
import { auditSweepPlan, describeOriginalSweepCoverage } from '../src/affiliate/EbayBrowsePagination.js';
import {
  EbayHighYieldDiscoveryEngine,
  buildZeroLinkMpnIndex,
  buildPrioritizedDiscoveryQueues,
  exportCompactDiscoveryIndex,
  loadCompactDiscoveryIndex,
  normalizeMarketplaceId,
  PHASE109B_OEM_SWEEP_TERMS,
  PHASE109B_SELLER_ROUTES,
  PHASE109D_SELLER_ROUTES,
  PHASE109E_OEM_SWEEP_TERMS,
  PHASE109E_SELLER_ROUTES,
  PHASE109F_OEM_SWEEP_TERMS,
  PHASE109F_SELLER_ROUTES
} from '../src/affiliate/EbayHighYieldDiscoveryEngine.js';
import {
  summarizeEvidenceBlockers,
  renderEvidenceBlockerTable
} from '../src/affiliate/EbayEvidenceBlockerClassifier.js';
import { loadEbayStoreSummary, streamEbayOfferRecords } from '../src/affiliate/EbayOfferStore.js';
import { analyzeAmazonCandidates } from '../src/affiliate/AmazonCandidateAudit.js';
import {
  buildPhase109GRouteInputs,
  PHASE109G_TARGET_UNIQUE_BUYABLE
} from '../src/affiliate/Phase109GDiscovery.js';
import {
  buildLiveStatus,
  decideBatchAction,
  loadAutonomousState,
  runAutonomousBatches
} from '../src/affiliate/AutonomousBatchRunner.js';
import { getEbayOfferStorePath, getPhase109OutputDir } from '../src/affiliate/AffiliateStoragePaths.js';
import { importMeasuredOffers, resolveCommittedArchivePath } from '../src/affiliate/MeasuredOfferImporter.js';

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

function collectPriorDoneSweeps(rootDir) {
  const done = {};
  const dirs = [
    '/var/data/phase109/batches',
    '/var/data/phase109b/batches',
    '/var/data/phase109d/batches',
    '/var/data/phase109e/batches',
    '/var/data/phase109f/batches',
    '/var/data/phase109g/batches',
    path.join(rootDir, 'output', 'phase109', 'batches'),
    path.join(rootDir, 'output', 'phase109b', 'batches'),
    path.join(rootDir, 'output', 'phase109d', 'batches'),
    path.join(rootDir, 'output', 'phase109e', 'batches'),
    path.join(rootDir, 'output', 'phase109f', 'batches'),
    path.join(rootDir, 'output', 'phase109g', 'batches')
  ];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    let files = [];
    try {
      files = fs.readdirSync(dir).filter(f => f.endsWith('_result.json') || f.endsWith('_progress.json'));
    } catch { continue; }
    for (const f of files) {
      const full = path.join(dir, f);
      try {
        if (f.endsWith('_progress.json') && fs.statSync(full).size > 4 * 1024 * 1024) continue;
      } catch { continue; }
      const doc = readJsonSafe(full, null);
      if (doc && doc.done_sweeps && typeof doc.done_sweeps === 'object') {
        Object.assign(done, doc.done_sweeps);
      }
    }
  }
  return done;
}

/**
 * Phase 109D — collects the preserved NEEDS_EVIDENCE candidates from the
 * checkpoints of earlier phases so the new phase can recover their evidence
 * without duplicating candidates. Scoped to candidate records only; accepted
 * offers and sweep coverage keep their own existing sources.
 */
function collectPriorNeedsEvidence(rootDir) {
  const dirs = [
    '/var/data/phase109/batches',
    '/var/data/phase109b/batches',
    '/var/data/phase109d/batches',
    '/var/data/phase109e/batches',
    '/var/data/phase109f/batches',
    '/var/data/phase109g/batches',
    path.join(rootDir, 'output', 'phase109', 'batches'),
    path.join(rootDir, 'output', 'phase109b', 'batches'),
    path.join(rootDir, 'output', 'phase109d', 'batches'),
    path.join(rootDir, 'output', 'phase109e', 'batches'),
    path.join(rootDir, 'output', 'phase109f', 'batches'),
    path.join(rootDir, 'output', 'phase109g', 'batches')
  ];
  const byKey = new Map();
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    let files = [];
    try {
      files = fs.readdirSync(dir).filter(f => f.endsWith('_result.json') || f.endsWith('_progress.json'));
    } catch { continue; }
    for (const f of files) {
      const full = path.join(dir, f);
      try {
        if (f.endsWith('_progress.json') && fs.statSync(full).size > 4 * 1024 * 1024) continue;
      } catch { continue; }
      const doc = readJsonSafe(full, null);
      for (const candidate of (doc?.needs_evidence_candidates || [])) {
        const pn = norm(candidate?.part_number);
        if (!pn) continue;
        const marketplace = candidate.marketplace || candidate.marketplaceId || 'EBAY_NL';
        const key = `${pn}|${marketplace}|${candidate.item_id || ''}`;
        if (byKey.has(key)) continue;
        byKey.set(key, {
          part_number: pn,
          marketplace,
          item_id: candidate.item_id || null,
          first_blocking_step: candidate.first_blocking_step || null,
          reason_codes: Array.isArray(candidate.reason_codes) ? candidate.reason_codes : [],
          source: `PRIOR_PHASE_CHECKPOINT:${doc?.batch_id || f.replace(/_(result|progress)\.json$/, '')}`
        });
      }
    }
  }
  return [...byKey.values()];
}

async function runBuild109b(outDir109b) {
  const fitmentModelsByPart = new Map();
  await loadFitmentsFromSqlite(fitmentModelsByPart);
  const index = buildZeroLinkMpnIndex({
    rootDir: ROOT,
    fitmentModelsByPart
  });
  exportCompactDiscoveryIndex(index, { outputPath: COMPACT_INDEX_PATH });
  const reconcile = reconcileEbayProductionStore({ rootDir: ROOT, compactIndexPath: COMPACT_INDEX_PATH });
  const queues = buildPrioritizedDiscoveryQueues(index, { batchSize: 200, maxParts: 1600 });

  const helperClient = new EbayBrowseApiClient({ epnCampaignId: '5339245312', mockToken: 'queue-build' });
  const helperEngine = new EbayHighYieldDiscoveryEngine({ apiClient: helperClient, outDir: outDir109b });
  const priorDoneSweeps = collectPriorDoneSweeps(ROOT);
  const sweepPlan109b = helperEngine.buildPhase109bSweepTasks({ priorDoneSweeps });

  // The 58 original Phase 109 sweeps are only treated as researched when a
  // checkpoint proves their page; otherwise the plan re-reads offset 0 rather
  // than skipping unproven results.
  const originalCoverage = describePlanOriginalCoverage(helperEngine, sweepPlan109b);

  fs.mkdirSync(outDir109b, { recursive: true });
  const batchesDir109b = path.join(outDir109b, 'batches');
  fs.mkdirSync(batchesDir109b, { recursive: true });

  // Select top high-yield unresearched batches starting with fresh parts not in Phase 109 Batch 01..05 or following up after Batch 01
  const selectedBatches = queues.batches.slice(0, 5).map((b, idx) => {
    const batchId = `phase109b_batch_${String(idx + 1).padStart(2, '0')}_${b.parts.length}`;
    const doc = { ...b, batch_id: batchId, phase: '109B' };
    writeJsonAtomic(path.join(batchesDir109b, `${batchId}.json`), doc, 2);
    return {
      batch_id: batchId,
      file: `output/phase109b/batches/${batchId}.json`,
      part_count: doc.part_count,
      gsc_priority_count: doc.gsc_priority_count,
      repair_wear_count: doc.repair_wear_count,
      ghs_backed_count: doc.ghs_backed_count
    };
  });

  const planAudit = auditSweepPlan(sweepPlan109b);
  if (!planAudit.valid) {
    throw new Error(`Phase 109B sweep plan is invalid: ${JSON.stringify(planAudit.invalid[0] || planAudit.gaps[0] || planAudit.overlaps[0] || planAudit.duplicates[0])}`);
  }
  const sellerSweepsCount = sweepPlan109b.filter(s => s.seller && s.seller !== 'ALL').length;
  const oemSweepsCount = sweepPlan109b.length - sellerSweepsCount;
  writeJsonAtomic(path.join(outDir109b, 'sweep_plan_109b.json'), {
    generated_at: new Date().toISOString(),
    phase: '109B',
    pagination_contract: buildPaginationContract(),
    excludes_original_58_sweeps: originalCoverage.excludes_original_58_sweeps,
    original_sweep_evidence: {
      total: originalCoverage.total,
      planned: originalCoverage.planned,
      with_evidence: originalCoverage.with_evidence,
      without_evidence: originalCoverage.without_evidence,
      not_planned: originalCoverage.not_planned
    },
    total_sweeps: sweepPlan109b.length,
    seller_paginated_sweeps: sellerSweepsCount,
    oem_prefix_sweeps: oemSweepsCount,
    validation: summarizePlanAudit(planAudit),
    sweeps: sweepPlan109b
  }, 2);

  const reportDoc = {
    phase: '109B',
    generated_at: new Date().toISOString(),
    goal_unique_buyable_parts: 4000,
    phase109_baseline_context: {
      phase109_reported_first_buy_links: 191,
      phase109_reported_browse_calls: 415,
      original_58_sweeps_status: 'COMPLETED_EXCLUDED_IN_109B',
      local_archive_combined_buyable: reconcile.counts.archive_combined_buyable_parts,
      distance_to_4000_local_archive: reconcile.counts.distance_to_4000
    },
    sweep_plan: {
      file: 'output/phase109b/sweep_plan_109b.json',
      total_sweeps: sweepPlan109b.length,
      seller_paginated_sweeps: sellerSweepsCount,
      oem_prefix_sweeps: oemSweepsCount,
      prioritized_sellers: ['daltonsatvs', 'die-moped-metzger', 'qualitytools4sale', 'msg-parts', 'newgardenstore', 'robzgarage', 'hatch4045', 'kettenfaenger', 'hsparts1']
    },
    batches: selectedBatches,
    render_shell_commands: [
      'cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode reconcile',
      'cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode live --phase 109b --safety-margin 500 --max-calls 40 --batch-id phase109b_smoke',
      'cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode live --phase 109b --safety-margin 500 --max-calls 250 --batch-id phase109b_sellers_r1',
      'cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode verify_public'
    ]
  };
  writeJsonAtomic(path.join(outDir109b, 'PHASE109B_EXPANSION.json'), reportDoc, 2);

  const bRows = selectedBatches
    .map(b => `| \`${b.batch_id}\` | ${b.part_count} | ${b.gsc_priority_count} | ${b.repair_wear_count} | ${b.ghs_backed_count} |`)
    .join('\n');

  const md109b = `# STIHLDecoder — Fase 109B: High-Yield Seller Expansion

## 1. Doel & Uitgangspunt

- **Doel**: Naar minimaal **4.000** unieke koopbare STIHL-onderdelen (hergebruik van Fase 109: **191** eerste kooplinks uit **415** Browse-calls; de **58** oorspronkelijke sweeps worden **niet** herhaald).
- **Actuele database-monitor (lokaal archief vs Render productie)**:
  - Lokaal archief baseline: **${reconcile.counts.archive_combined_buyable_parts}** unieke koopbare onderdelen (**${reconcile.counts.distance_to_4000}** onder 4.000).
  - Reconciliatie leest voortaan zowel \`/var/data/phase109/batches/\` als \`/var/data/phase109b/batches/\` en koppelt aanbiedingen strikt via exacte composiete sleutel (\`part_number:marketplace:item_id\`).

## 2. Fase 109B Paginering, Verkopers & OEM-sweeps

- **Totaal geplande 109B-sweeps**: **${sweepPlan109b.length}** (\`limit=200\`, \`filter=deliveryCountry:NL\`, **0** overlap met de oorspronkelijke 58 sweeps)
  - Gepagineerde verkopersroutes (\`offset >= 50\` voor eerder gesweepte routes, \`offset >= 0\` voor nieuwe verkopers): **${sellerSweepsCount}**
  - Gerichte OEM-onderdeelprefixen (\`offset >= 50\` vervolg + nieuwe open 4-cijferige prefixen): **${oemSweepsCount}**
- **Hoogst geprioriteerde verkopers**: \`daltonsatvs\`, \`die-moped-metzger\`, \`qualitytools4sale\`, \`msg-parts\`, gevolgd door \`newgardenstore\`, \`robzgarage\`, \`hatch4045\`, \`sawpartsbybechtold\` en nieuwe bewezen verkopers (\`kettenfaenger\`, \`csservicecenter\`, \`dms62\`, \`suncoastcyclesports\`, \`eqsalesmiami\`, \`hsparts1\` e.a.).

## 3. Oplossingen voor Rapportage & Veiligheid

- \`/var/data/phase109/batches/\` en \`/var/data/phase109b/batches/\` standaard opgenomen in \`EbayProductionReconciler\`.
- Scheiding tussen cumulatieve batchcijfers (\`cumulative_metrics\`) en aanwinst van de actuele uitvoering (\`run_metrics\`, inclusief \`first_buy_links_per_100_calls\`).
- \`CALL_BUDGET_REACHED\` als uitsluitend \`--max-calls\` is bereikt; \`QUOTA_SAFETY_MARGIN_REACHED\` uitsluitend voor de 500-calls API-reserve.
- Categorie-indeling verrijkt uit bestaande \`parts_catalog.json\` en \`parts_section_enrichment.json\` via \`classifyPartCategory\` zonder onbewezen classificaties te verzinnen.

## 4. Directe Resumable Wachtrijen (5 × 200 onderdelen)

| Batch | Onderdelen | GSC-prioriteit | Reparatie/Slijtage | GHS-bewijs |
|---|---:|---:|---:|---:|
${bRows}
`;
  fs.writeFileSync(path.join(outDir109b, 'PHASE109B_REPORT.md'), md109b, 'utf8');
  console.log('[build_109b]', JSON.stringify({
    compact_index: path.relative(ROOT, COMPACT_INDEX_PATH).replace(/\\/g, '/'),
    sweep_plan_109b: path.relative(ROOT, path.join(outDir109b, 'sweep_plan_109b.json')).replace(/\\/g, '/'),
    total_sweeps_109b: sweepPlan109b.length,
    seller_paginated_sweeps: sellerSweepsCount,
    oem_prefix_sweeps: oemSweepsCount,
    batches: selectedBatches.length,
    peak_rss_mb: rssMb()
  }, null, 2));
}

function buildPaginationContract() {
  return {
    rule: 'offset === 0 || offset % limit === 0',
    max_limit: 200,
    max_offset: 10000,
    page_size: 200,
    coverage_aware: true,
    legacy_limit_50_pages_are_not_full_pages: true
  };
}

function describePlanOriginalCoverage(engine, sweeps) {
  const originalGroups = engine.buildDefaultSweepTasks()
    .map(t => `${t.marketplace}|${t.seller || 'ALL'}|${t.query}`);
  return describeOriginalSweepCoverage(sweeps, originalGroups);
}

function summarizePlanAudit(audit) {
  return {
    valid: audit.valid,
    pages: audit.pages,
    groups: audit.groups,
    invalid_pages: audit.invalid.length,
    gaps: audit.gaps.length,
    overlaps: audit.overlaps.length,
    duplicates: audit.duplicates.length
  };
}

/**
 * Phase 109B.1 — regenerate the committed 109B plan without SQLite, the
 * compact index or live eBay credentials. Uses the engine's coverage-aware
 * planner plus whatever checkpoints are visible on this host, so the artefact
 * can be refreshed safely before a Render run.
 */
async function runBuild109bPlan(outDir109b) {
  const helperClient = new EbayBrowseApiClient({ epnCampaignId: '5339245312', mockToken: 'plan-build' });
  const engine = new EbayHighYieldDiscoveryEngine({ apiClient: helperClient, outDir: outDir109b });
  const priorDoneSweeps = collectPriorDoneSweeps(ROOT);
  const sweeps = engine.buildPhase109bSweepTasks({ priorDoneSweeps });
  const planAudit = auditSweepPlan(sweeps);
  if (!planAudit.valid) {
    throw new Error(`Phase 109B sweep plan is invalid: ${JSON.stringify(planAudit.invalid[0] || planAudit.gaps[0] || planAudit.overlaps[0] || planAudit.duplicates[0])}`);
  }
  const originalCoverage = describePlanOriginalCoverage(engine, sweeps);
  const sellerSweepsCount = sweeps.filter(s => s.seller && s.seller !== 'ALL').length;
  writeJsonAtomic(path.join(outDir109b, 'sweep_plan_109b.json'), {
    generated_at: new Date().toISOString(),
    phase: '109B',
    pagination_contract: buildPaginationContract(),
    excludes_original_58_sweeps: originalCoverage.excludes_original_58_sweeps,
    original_sweep_evidence: {
      total: originalCoverage.total,
      planned: originalCoverage.planned,
      with_evidence: originalCoverage.with_evidence,
      without_evidence: originalCoverage.without_evidence,
      not_planned: originalCoverage.not_planned
    },
    prior_checkpoint_sweeps_considered: Object.keys(priorDoneSweeps).length,
    total_sweeps: sweeps.length,
    seller_paginated_sweeps: sellerSweepsCount,
    oem_prefix_sweeps: sweeps.length - sellerSweepsCount,
    validation: summarizePlanAudit(planAudit),
    sweeps
  }, 2);
  console.log(JSON.stringify({
    sweep_plan_109b: path.relative(ROOT, path.join(outDir109b, 'sweep_plan_109b.json')).replace(/\\/g, '/'),
    total_sweeps: sweeps.length,
    seller_paginated_sweeps: sellerSweepsCount,
    oem_prefix_sweeps: sweeps.length - sellerSweepsCount,
    prior_checkpoint_sweeps_considered: Object.keys(priorDoneSweeps).length,
    validation: summarizePlanAudit(planAudit)
  }, null, 2));
}

/**
 * Phase 109D — builds the deepen plan for the proven high-yield sellers.
 *
 * No SQLite, compact-index rebuild or live credentials are needed: the plan is
 * derived from the real checkpoints that are visible on the host, exactly like
 * the runtime rebuild before a live run.
 */
async function runBuild109dPlan(outDir109d) {
  const helperClient = new EbayBrowseApiClient({ epnCampaignId: '5339245312', mockToken: 'plan-build' });
  const engine = new EbayHighYieldDiscoveryEngine({ apiClient: helperClient, outDir: outDir109d });
  const priorDoneSweeps = collectPriorDoneSweeps(ROOT);
  const sweeps = engine.buildPhase109DSweepTasks({ priorDoneSweeps });
  const planAudit = auditSweepPlan(sweeps);
  if (!planAudit.valid) {
    throw new Error(`Phase 109D sweep plan is invalid: ${JSON.stringify(planAudit.invalid[0] || planAudit.gaps[0] || planAudit.overlaps[0] || planAudit.duplicates[0])}`);
  }
  const seedNeedsEvidence = collectPriorNeedsEvidence(ROOT);
  const byMarketplace = {};
  const bySeller = {};
  for (const task of sweeps) {
    byMarketplace[task.marketplace] = (byMarketplace[task.marketplace] || 0) + 1;
    const key = `${task.marketplace}|${task.seller}`;
    if (!bySeller[key]) bySeller[key] = { marketplace: task.marketplace, seller: task.seller, pages: 0, offsets: [] };
    bySeller[key].pages += 1;
    bySeller[key].offsets.push(task.offset);
  }
  for (const entry of Object.values(bySeller)) entry.offsets.sort((a, b) => a - b);

  const planDoc = {
    generated_at: new Date().toISOString(),
    phase: '109D',
    goal_unique_buyable_parts: 7500,
    pagination_contract: buildPaginationContract(),
    coverage_policy: {
      source: 'REAL_CHECKPOINTS_ONLY',
      done_page_covers: '[offset, offset + min(raw_count, limit))',
      null_or_missing_count_proves_nothing: true,
      error_or_missing_evidence_is_not_completed: true,
      duplicate_research_avoided: true
    },
    prior_checkpoint_sweeps_considered: Object.keys(priorDoneSweeps).length,
    seed_needs_evidence_count: seedNeedsEvidence.length,
    total_sweeps: sweeps.length,
    seller_routes: Object.values(bySeller),
    marketplace_counts: byMarketplace,
    validation: summarizePlanAudit(planAudit),
    sweeps
  };
  writeJsonAtomic(path.join(outDir109d, 'sweep_plan_109d.json'), planDoc, 2);

  writeJsonAtomic(path.join(outDir109d, 'PHASE109D_EXPANSION.json'), {
    phase: '109D',
    generated_at: planDoc.generated_at,
    goal_unique_buyable_parts: 7500,
    sweep_plan: {
      file: 'output/phase109d/sweep_plan_109d.json',
      total_sweeps: sweeps.length,
      seller_routes: Object.values(bySeller).length,
      marketplace_counts: byMarketplace
    },
    evidence_recovery: {
      seeds_from_prior_checkpoints: seedNeedsEvidence.length,
      activation_rule: 'EXISTING_TWO_GATE_AND_MARKETPLACE_GATES_UNCHANGED',
      missing_evidence_stays: 'NEEDS_EVIDENCE'
    },
    render_shell_commands: [
      'cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode live --phase 109d --max-sweeps 25 --max-calls 500 --safety-margin 500 --memory-limit-mb 2048 --memory-headroom-mb 256',
      'cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode reconcile'
    ]
  }, 2);

  console.log(JSON.stringify({
    sweep_plan_109d: path.relative(ROOT, path.join(outDir109d, 'sweep_plan_109d.json')).replace(/\\/g, '/'),
    total_sweeps: sweeps.length,
    seller_routes: Object.values(bySeller).length,
    marketplace_counts: byMarketplace,
    seed_needs_evidence_count: seedNeedsEvidence.length,
    prior_checkpoint_sweeps_considered: Object.keys(priorDoneSweeps).length,
    validation: summarizePlanAudit(planAudit)
  }, null, 2));
}

/**
 * Phase 109E — reads every checkpoint that can carry NEEDS_EVIDENCE candidates
 * and merges the resolutions of the newest files. The audit therefore works on
 * the real production backlog; it never invents a candidate.
 */
function collectNeedsEvidenceAuditInput(rootDir) {
  const dirs = [
    '/var/data/phase109/batches',
    '/var/data/phase109b/batches',
    '/var/data/phase109d/batches',
    '/var/data/phase109e/batches',
    '/var/data/phase109f/batches',
    path.join(rootDir, 'output', 'phase109', 'batches'),
    path.join(rootDir, 'output', 'phase109b', 'batches'),
    path.join(rootDir, 'output', 'phase109d', 'batches'),
    path.join(rootDir, 'output', 'phase109e', 'batches'),
    path.join(rootDir, 'output', 'phase109f', 'batches')
  ];
  const candidates = new Map();
  const resolutions = {};
  const batches = [];

  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    let files = [];
    try {
      files = fs.readdirSync(dir).filter(f => f.endsWith('_result.json') || f.endsWith('_progress.json'));
    } catch { continue; }
    const entries = [];
    for (const f of files) {
      const full = path.join(dir, f);
      try {
        if (f.endsWith('_progress.json') && fs.statSync(full).size > 4 * 1024 * 1024) continue;
        entries.push({ full, f, mtime: fs.statSync(full).mtimeMs });
      } catch { continue; }
    }
    // Oldest first, so the newest checkpoint wins for every resolution.
    entries.sort((a, b) => a.mtime - b.mtime);
    for (const entry of entries) {
      const doc = readJsonSafe(entry.full, null);
      if (!doc) continue;
      const batchId = doc.batch_id || entry.f.replace(/_(result|progress)\.json$/, '');
      let candidateCount = 0;
      for (const candidate of (doc.needs_evidence_candidates || [])) {
        const pn = norm(candidate?.part_number);
        if (!pn) continue;
        const marketplace = normalizeMarketplaceId(candidate.marketplace || candidate.marketplaceId);
        const key = `${pn}|${marketplace}|${candidate.item_id || ''}`;
        const existing = candidates.get(key) || {};
        candidates.set(key, {
          ...existing,
          part_number: pn,
          marketplace,
          item_id: candidate.item_id || existing.item_id || null,
          first_blocking_step: candidate.first_blocking_step || existing.first_blocking_step || null,
          reason_codes: [...new Set([
            ...(Array.isArray(existing.reason_codes) ? existing.reason_codes : []),
            ...(Array.isArray(candidate.reason_codes) ? candidate.reason_codes : [])
          ])],
          source: existing.source || `CHECKPOINT:${batchId}`
        });
        candidateCount += 1;
      }
      const batchResolutions = doc.needs_evidence_resolutions && typeof doc.needs_evidence_resolutions === 'object'
        ? doc.needs_evidence_resolutions
        : {};
      Object.assign(resolutions, batchResolutions);
      batches.push({
        file: entry.full,
        batch_id: batchId,
        candidates: candidateCount,
        resolutions: Object.keys(batchResolutions).length,
        updated_at: doc.updated_at || doc.generated_at || null
      });
    }
  }

  return {
    candidates: [...candidates.values()],
    resolutions,
    batches,
    searched_dirs: dirs
  };
}

/**
 * Phase 109E — `--mode audit_evidence`.
 *
 * Classifies the real NEEDS_EVIDENCE backlog by its first blocking condition.
 * Reads checkpoints only: zero Browse calls, no gate changed.
 */
async function runAuditEvidence(outDir109e) {
  const input = collectNeedsEvidenceAuditInput(ROOT);
  if (input.batches.length === 0) {
    console.error(JSON.stringify({
      status: 'NO_CHECKPOINTS_FOUND',
      searched_dirs: input.searched_dirs,
      browse_calls: 0,
      message: 'Geen productiecheckpoints gevonden: niets geclassificeerd, geen aantallen verzonnen.'
    }, null, 2));
    process.exitCode = 2;
    return;
  }

  const compact = readJsonSafe(COMPACT_INDEX_PATH, null);
  const gscByPart = new Map();
  for (const [pn, entry] of Object.entries(compact?.targets || {})) {
    if (!entry?.gp) continue;
    const models = Array.isArray(entry.m)
      ? entry.m.map(index => compact.models?.[index]).filter(Boolean)
      : [];
    gscByPart.set(norm(pn), { gscPriority: true, models });
  }

  const summary = summarizeEvidenceBlockers(input.candidates, input.resolutions, {
    gscByPart,
    keyOf: candidate => `${norm(candidate.part_number)}|${normalizeMarketplaceId(candidate.marketplace)}|${candidate.item_id || ''}`
  });
  summary.source = 'REAL_PRODUCTION_CHECKPOINTS';
  summary.browse_calls = 0;
  summary.checkpoint_batches = input.batches.map(batch => ({
    batch_id: batch.batch_id,
    candidates: batch.candidates,
    resolutions: batch.resolutions,
    updated_at: batch.updated_at,
    file: path.relative(ROOT, batch.file).replace(/\\/g, '/') || batch.file
  }));

  writeJsonAtomic(path.join(outDir109e, 'NEEDS_EVIDENCE_BLOCKERS.json'), summary, 2);

  const gscModels = {};
  for (const row of summary.by_blocker) {
    for (const model of row.gsc_priority_models) {
      gscModels[model.model] = (gscModels[model.model] || 0) + model.count;
    }
  }
  const topModels = Object.entries(gscModels)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15);
  const md = [
    '# Fase 109E — NEEDS_EVIDENCE-blokkades',
    '',
    `Gemeten uit de echte checkpoints (${summary.checkpoint_batches.length} bestanden):`,
    '',
    `- Kandidaten: **${summary.candidates_total}**`,
    `- Nog open: **${summary.open_candidates}**`,
    `- Opgelost: **${summary.resolved_candidates}**`,
    `- Open met GSC-prioriteit: **${summary.gsc_priority_open}**`,
    `- Automatisch oplosbaar zonder poortversoepeling: **${summary.automatically_resolvable_open}**`,
    '',
    'Classificatie: de **eerste** blokkade uit het bestaande Two-Gate-verdict. Geen poort is versoepeld en er is geen nieuw bewijs verzonnen.',
    '',
    renderEvidenceBlockerTable(summary),
    '',
    '## GSC-prioriteitsmodellen in de open stapel',
    '',
    topModels.length > 0
      ? ['| Model | Kandidaten |', '|---|---:|', ...topModels.map(([model, count]) => `| ${model} | ${count} |`)].join('\n')
      : 'Geen GSC-prioriteitsmodellen in de open stapel.',
    ''
  ].join('\n');
  fs.writeFileSync(path.join(outDir109e, 'NEEDS_EVIDENCE_BLOCKERS.md'), md, 'utf8');

  console.log(JSON.stringify({
    status: 'OK',
    candidates_total: summary.candidates_total,
    open_candidates: summary.open_candidates,
    resolved_candidates: summary.resolved_candidates,
    gsc_priority_open: summary.gsc_priority_open,
    automatically_resolvable_open: summary.automatically_resolvable_open,
    by_blocker: summary.by_blocker.map(row => ({
      blocker: row.blocker,
      count: row.count,
      gsc_priority_count: row.gsc_priority_count
    })),
    browse_calls: 0
  }, null, 2));
}

/**
 * Phase 109E — builds the coverage-aware expansion plan plus the GSC-priority
 * direct-search plan. Derived from the real checkpoints that are visible on the
 * host; no live credentials and no SQLite needed.
 */
async function runBuild109ePlan(outDir109e) {
  const helperClient = new EbayBrowseApiClient({ epnCampaignId: '5339245312', mockToken: 'plan-build' });
  const engine = new EbayHighYieldDiscoveryEngine({ apiClient: helperClient, outDir: outDir109e });
  const priorDoneSweeps = collectPriorDoneSweeps(ROOT);
  const sweeps = engine.buildPhase109ESweepTasks({ priorDoneSweeps });
  const planAudit = auditSweepPlan(sweeps);
  if (!planAudit.valid) {
    throw new Error(`Phase 109E sweep plan is invalid: ${JSON.stringify(planAudit.invalid[0] || planAudit.gaps[0] || planAudit.overlaps[0] || planAudit.duplicates[0])}`);
  }
  const seedNeedsEvidence = collectPriorNeedsEvidence(ROOT);
  const index = loadCompactDiscoveryIndex({ compactIndexPath: COMPACT_INDEX_PATH, includeAmazonOnly: true });
  const gscPlan = engine.buildPhase109EDirectParts(index, { maxParts: 2000 });

  const byMarketplace = {};
  const bySeller = {};
  for (const task of sweeps) {
    byMarketplace[task.marketplace] = (byMarketplace[task.marketplace] || 0) + 1;
    const key = `${task.marketplace}|${task.seller}`;
    if (!bySeller[key]) bySeller[key] = { marketplace: task.marketplace, seller: task.seller, pages: 0, offsets: [] };
    bySeller[key].pages += 1;
    bySeller[key].offsets.push(task.offset);
  }
  for (const entry of Object.values(bySeller)) entry.offsets.sort((a, b) => a - b);

  const gscByModel = {};
  for (const part of gscPlan.parts) {
    for (const model of part.gsc_priority_models) {
      gscByModel[model] = (gscByModel[model] || 0) + 1;
    }
  }

  const planDoc = {
    generated_at: new Date().toISOString(),
    phase: '109E',
    goal_unique_buyable_parts: 7500,
    pagination_contract: buildPaginationContract(),
    coverage_policy: {
      source: 'REAL_CHECKPOINTS_ONLY',
      done_page_covers: '[offset, offset + min(raw_count, limit))',
      null_or_missing_count_proves_nothing: true,
      error_or_missing_evidence_is_not_completed: true,
      duplicate_research_avoided: true,
      gsc_direct_parts_exclude: 'already_researched_direct'
    },
    prior_checkpoint_sweeps_considered: Object.keys(priorDoneSweeps).length,
    seed_needs_evidence_count: seedNeedsEvidence.length,
    total_sweeps: sweeps.length,
    seller_routes: Object.values(bySeller),
    marketplace_counts: byMarketplace,
    gsc_direct_plan: {
      total_eligible: gscPlan.total_eligible,
      selected_total: gscPlan.selected_total,
      by_model: Object.entries(gscByModel).sort((a, b) => b[1] - a[1]).map(([model, count]) => ({ model, count })),
      sample_parts: gscPlan.parts.slice(0, 25).map(part => ({
        part_number: part.part_number,
        part_name: part.part_name,
        gsc_score: part.gsc_score,
        gsc_priority_models: part.gsc_priority_models
      }))
    },
    validation: summarizePlanAudit(planAudit),
    sweeps
  };
  writeJsonAtomic(path.join(outDir109e, 'sweep_plan_109e.json'), planDoc, 2);

  writeJsonAtomic(path.join(outDir109e, 'PHASE109E_EXPANSION.json'), {
    phase: '109E',
    generated_at: planDoc.generated_at,
    goal_unique_buyable_parts: 7500,
    sweep_plan: {
      file: 'output/phase109e/sweep_plan_109e.json',
      total_sweeps: sweeps.length,
      seller_routes: Object.values(bySeller).length,
      marketplace_counts: byMarketplace
    },
    gsc_direct_plan: {
      total_eligible: gscPlan.total_eligible,
      selected_total: gscPlan.selected_total,
      by_model: planDoc.gsc_direct_plan.by_model.slice(0, 20)
    },
    evidence_recovery: {
      seeds_from_prior_checkpoints: seedNeedsEvidence.length,
      repeated_get_item_prevention: 'NEGATIVE_EVIDENCE_AND_GROUNDED_RETRY_ONLY',
      activation_rule: 'EXISTING_TWO_GATE_AND_MARKETPLACE_GATES_UNCHANGED',
      missing_evidence_stays: 'NEEDS_EVIDENCE'
    },
    render_shell_commands: [
      'cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode audit_evidence --phase 109e',
      'cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode live --phase 109e --max-sweeps 25 --max-calls 500 --max-gsc-parts 100 --safety-margin 500 --memory-budget-mb 512 --max-extra-rss-mb 150 --memory-limit-mb 2048 --memory-headroom-mb 256',
      'cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode reconcile'
    ]
  }, 2);

  console.log(JSON.stringify({
    sweep_plan_109e: path.relative(ROOT, path.join(outDir109e, 'sweep_plan_109e.json')).replace(/\\/g, '/'),
    total_sweeps: sweeps.length,
    seller_routes: Object.values(bySeller).length,
    marketplace_counts: byMarketplace,
    gsc_direct_eligible: gscPlan.total_eligible,
    gsc_direct_selected: gscPlan.selected_total,
    seed_needs_evidence_count: seedNeedsEvidence.length,
    prior_checkpoint_sweeps_considered: Object.keys(priorDoneSweeps).length,
    validation: summarizePlanAudit(planAudit)
  }, null, 2));
}

/**
 * Phase 109F — builds the coverage-aware plan for the proven sellers and OEM
 * prefixes that no earlier phase ever swept, plus the remaining GSC range.
 *
 * The 109E seller pages are exhausted (0 remaining), so this plan does not
 * deepen 109E routes again: it only adds sellers that already produced active
 * buy links without ever being swept, and unused OEM prefixes with proven
 * zero-link depth. Every page is coverage-checked against the real checkpoints.
 */
async function runBuild109fPlan(outDir109f) {
  const helperClient = new EbayBrowseApiClient({ epnCampaignId: '5339245312', mockToken: 'plan-build' });
  const engine = new EbayHighYieldDiscoveryEngine({ apiClient: helperClient, outDir: outDir109f });
  const priorDoneSweeps = collectPriorDoneSweeps(ROOT);
  const sweeps = engine.buildPhase109FSweepTasks({ priorDoneSweeps });
  const planAudit = auditSweepPlan(sweeps);
  // Phase 109F — Amazon.nl/.de candidates: audit only, no activation. A record
  // without confirmed NL delivery (or without a 1:1 identity) stays inactive.
  const amazonAudit = analyzeAmazonCandidates(
    readJsonSafe(path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json'), { offers: [] })
  );
  if (!planAudit.valid) {
    throw new Error(`Phase 109F sweep plan is invalid: ${JSON.stringify(planAudit.invalid[0] || planAudit.gaps[0] || planAudit.overlaps[0] || planAudit.duplicates[0])}`);
  }
  const seedNeedsEvidence = collectPriorNeedsEvidence(ROOT);
  const index = loadCompactDiscoveryIndex({ compactIndexPath: COMPACT_INDEX_PATH, includeAmazonOnly: true });
  const gscPlan = engine.buildPhase109EDirectParts(index, { maxParts: 2000 });

  const byMarketplace = {};
  const bySeller = {};
  for (const task of sweeps) {
    byMarketplace[task.marketplace] = (byMarketplace[task.marketplace] || 0) + 1;
    const key = `${task.marketplace}|${task.seller}`;
    if (!bySeller[key]) bySeller[key] = { marketplace: task.marketplace, seller: task.seller, pages: 0, offsets: [] };
    bySeller[key].pages += 1;
    bySeller[key].offsets.push(task.offset);
  }
  for (const entry of Object.values(bySeller)) entry.offsets.sort((a, b) => a - b);

  const gscByModel = {};
  for (const part of gscPlan.parts) {
    for (const model of part.gsc_priority_models) {
      gscByModel[model] = (gscByModel[model] || 0) + 1;
    }
  }

  const planDoc = {
    generated_at: new Date().toISOString(),
    phase: '109F',
    goal_unique_buyable_parts: 7500,
    pagination_contract: buildPaginationContract(),
    coverage_policy: {
      source: 'REAL_CHECKPOINTS_ONLY',
      done_page_covers: '[offset, offset + min(raw_count, limit))',
      null_or_missing_count_proves_nothing: true,
      error_or_missing_evidence_is_not_completed: true,
      duplicate_research_avoided: true,
      seller_routes: 'ONLY_PROVEN_SELLERS_NEVER_SWEPT_BEFORE',
      oem_routes: 'ONLY_PREFIXES_WITH_PROVEN_ZERO_LINK_DEPTH_NEVER_SWEPT',
      gsc_direct_parts_exclude: 'already_researched_direct'
    },
    prior_checkpoint_sweeps_considered: Object.keys(priorDoneSweeps).length,
    seed_needs_evidence_count: seedNeedsEvidence.length,
    total_sweeps: sweeps.length,
    seller_routes: Object.values(bySeller),
    marketplace_counts: byMarketplace,
    gsc_direct_plan: {
      total_eligible: gscPlan.total_eligible,
      selected_total: gscPlan.selected_total,
      by_model: Object.entries(gscByModel).sort((a, b) => b[1] - a[1]).map(([model, count]) => ({ model, count })),
      sample_parts: gscPlan.parts.slice(0, 25).map(part => ({
        part_number: part.part_number,
        part_name: part.part_name,
        gsc_score: part.gsc_score,
        gsc_priority_models: part.gsc_priority_models
      }))
    },
    amazon_candidates: {
      total_registered: amazonAudit.total_registered,
      active: amazonAudit.active,
      active_nl: amazonAudit.active_nl,
      active_de: amazonAudit.active_de,
      active_unique_parts: amazonAudit.active_unique_parts,
      activatable: amazonAudit.activatable,
      blocked: amazonAudit.blocked,
      policy: amazonAudit.policy
    },
    validation: summarizePlanAudit(planAudit),
    sweeps
  };
  writeJsonAtomic(path.join(outDir109f, 'sweep_plan_109f.json'), planDoc, 2);

  writeJsonAtomic(path.join(outDir109f, 'PHASE109F_EXPANSION.json'), {
    phase: '109F',
    generated_at: planDoc.generated_at,
    goal_unique_buyable_parts: 7500,
    sweep_plan: {
      file: 'output/phase109f/sweep_plan_109f.json',
      total_sweeps: sweeps.length,
      seller_routes: Object.values(bySeller).length,
      marketplace_counts: byMarketplace
    },
    gsc_direct_plan: {
      total_eligible: gscPlan.total_eligible,
      selected_total: gscPlan.selected_total,
      by_model: planDoc.gsc_direct_plan.by_model.slice(0, 20)
    },
    amazon_candidates: {
      total_registered: amazonAudit.total_registered,
      active: amazonAudit.active,
      activatable: amazonAudit.activatable,
      activatable_candidates: amazonAudit.activatable_candidates,
      blocked: amazonAudit.blocked,
      blocked_total: amazonAudit.blocked_total,
      partial_asin_families: amazonAudit.partial_asin_families,
      policy: amazonAudit.policy
    },
    evidence_recovery: {
      seeds_from_prior_checkpoints: seedNeedsEvidence.length,
      repeated_get_item_prevention: 'NEGATIVE_EVIDENCE_FRESH_DETAIL_REUSE_AND_UNCHANGED_RETRY_SUPPRESSION',
      shipping_recovery: 'DELIVERY_COUNTRY_NL_FILTER_ON_THE_EXACT_PART_ONLY',
      shipping_recovery_default_limit: 25,
      activation_rule: 'EXISTING_TWO_GATE_AND_MARKETPLACE_GATES_UNCHANGED',
      missing_evidence_stays: 'NEEDS_EVIDENCE'
    },
    render_shell_commands: [
      'cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode audit_evidence --phase 109f',
      'cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode live --phase 109f --max-sweeps 25 --max-calls 500 --max-gsc-parts 100 --max-shipping-recoveries 25 --safety-margin 500 --memory-budget-mb 512 --max-extra-rss-mb 150 --memory-limit-mb 2048 --memory-headroom-mb 256',
      'cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode reconcile'
    ]
  }, 2);

  console.log(JSON.stringify({
    sweep_plan_109f: path.relative(ROOT, path.join(outDir109f, 'sweep_plan_109f.json')).replace(/\\/g, '/'),
    total_sweeps: sweeps.length,
    seller_routes: Object.values(bySeller).length,
    marketplace_counts: byMarketplace,
    gsc_direct_eligible: gscPlan.total_eligible,
    gsc_direct_selected: gscPlan.selected_total,
    seed_needs_evidence_count: seedNeedsEvidence.length,
    prior_checkpoint_sweeps_considered: Object.keys(priorDoneSweeps).length,
    validation: summarizePlanAudit(planAudit)
  }, null, 2));
}

/**
 * Phase 109G — every seller pair an earlier phase already routed. A 109G route
 * may never repeat one of these: that is the whole point of the phase.
 */
function collectPriorRoutedPairs() {
  const pairs = [];
  for (const routes of [PHASE109B_SELLER_ROUTES, PHASE109D_SELLER_ROUTES, PHASE109E_SELLER_ROUTES, PHASE109F_SELLER_ROUTES]) {
    for (const marketplace of Object.keys(routes || {})) {
      for (const spec of (routes[marketplace] || [])) {
        if (spec?.seller) pairs.push(`${marketplace}|${spec.seller}`);
      }
    }
  }
  return pairs;
}

/** 4-digit OEM prefixes that 109B/109E/109F already searched. */
function collectUsedOemPrefixes() {
  const prefixes = new Set();
  for (const terms of [PHASE109B_OEM_SWEEP_TERMS, PHASE109E_OEM_SWEEP_TERMS, PHASE109F_OEM_SWEEP_TERMS]) {
    for (const term of (terms || [])) {
      const match = String(term?.query || '').match(/(\d{4})/);
      if (match) prefixes.add(match[1]);
    }
  }
  return [...prefixes];
}

/**
 * Streams the persistent store and keeps only the fields the route derivation
 * needs, so a 25 MB store never becomes 25 MB of live objects.
 */
function collectRouteOffers(storePath = getEbayOfferStorePath()) {
  const offers = [];
  streamEbayOfferRecords(storePath, record => {
    if (record?.status !== 'ACTIVE') return;
    offers.push({
      part_number: record.part_number,
      marketplace: record.marketplace || record.marketplace_id,
      seller_name: record.seller_name,
      status: 'ACTIVE',
      ships_to_nl: record.ships_to_nl,
      shipping_status: record.shipping_status
    });
  });
  return offers;
}

/**
 * Phase 109G route inputs from the real production data. Used by the plan mode
 * and, when no committed plan exists, by the live mode.
 */
function derivePhase109GRouteInputs() {
  const offers = collectRouteOffers();
  const catalog = readJsonSafe(path.join(ROOT, 'data', 'parts_catalog.json'), { parts: [] });
  const linked = new Set(offers.map(offer => norm(offer.part_number)).filter(Boolean));
  return buildPhase109GRouteInputs({
    offers,
    catalogParts: catalog.parts || [],
    linkedPartNumbers: linked,
    priorRoutedPairs: collectPriorRoutedPairs(),
    usedPrefixes: collectUsedOemPrefixes()
  });
}

/**
 * Phase 109G — the plan is derived from the store and the catalogue, then
 * planned coverage-aware against the real checkpoints.
 */
async function runBuild109gPlan(outDir109g) {
  const helperClient = new EbayBrowseApiClient({ epnCampaignId: '5339245312', mockToken: 'plan-build' });
  const engine = new EbayHighYieldDiscoveryEngine({ apiClient: helperClient, outDir: outDir109g });
  const inputs = derivePhase109GRouteInputs();
  const priorDoneSweeps = collectPriorDoneSweeps(ROOT);
  const sweeps = engine.buildPhase109GSweepTasks({
    priorDoneSweeps,
    sellerRoutes: inputs.sellerRoutes,
    oemTerms: inputs.oemTerms
  });
  const planAudit = auditSweepPlan(sweeps);
  if (!planAudit.valid) {
    throw new Error(`Phase 109G sweep plan is invalid: ${JSON.stringify(planAudit.invalid[0] || planAudit.gaps[0] || planAudit.overlaps[0] || planAudit.duplicates[0])}`);
  }

  const byMarketplace = {};
  const bySeller = {};
  for (const task of sweeps) {
    byMarketplace[task.marketplace] = (byMarketplace[task.marketplace] || 0) + 1;
    const key = `${task.marketplace}|${task.seller}`;
    if (!bySeller[key]) bySeller[key] = { marketplace: task.marketplace, seller: task.seller, pages: 0, offsets: [] };
    bySeller[key].pages += 1;
    bySeller[key].offsets.push(task.offset);
  }
  for (const entry of Object.values(bySeller)) entry.offsets.sort((a, b) => a - b);

  const index = loadCompactDiscoveryIndex({ compactIndexPath: COMPACT_INDEX_PATH, includeAmazonOnly: true });
  const gscPlan = engine.buildPhase109EDirectParts(index, { maxParts: 2000 });
  const amazonAudit = analyzeAmazonCandidates(
    readJsonSafe(path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json'), { offers: [] })
  );
  const seedNeedsEvidence = collectPriorNeedsEvidence(ROOT);

  const planDoc = {
    generated_at: new Date().toISOString(),
    phase: '109G',
    goal_unique_buyable_parts: PHASE109G_TARGET_UNIQUE_BUYABLE,
    pagination_contract: buildPaginationContract(),
    coverage_policy: {
      source: 'REAL_CHECKPOINTS_ONLY',
      done_page_covers: '[offset, offset + min(raw_count, limit))',
      null_or_missing_count_proves_nothing: true,
      error_or_missing_evidence_is_not_completed: true,
      duplicate_research_avoided: true,
      seller_routes: 'DERIVED_FROM_ACTIVE_STORE_OFFERS_AND_DISJOINT_FROM_109B_109D_109E_109F',
      oem_routes: 'CATALOGUE_FAMILIES_WITH_OPEN_PARTS_AND_UNUSED_PREFIX',
      de_routes_require: 'PROVEN_NL_DELIVERY_ON_THE_SELLER_OFFERS'
    },
    prior_checkpoint_sweeps_considered: Object.keys(priorDoneSweeps).length,
    seed_needs_evidence_count: seedNeedsEvidence.length,
    route_inputs: {
      seller_routes: inputs.sellerRoutes,
      oem_terms: inputs.oemTerms,
      derivation: inputs.stats
    },
    total_sweeps: sweeps.length,
    seller_routes: Object.values(bySeller),
    marketplace_counts: byMarketplace,
    gsc_direct_plan: {
      total_eligible: gscPlan.total_eligible,
      selected_total: gscPlan.selected_total
    },
    amazon_candidates: {
      total_registered: amazonAudit.total_registered,
      active: amazonAudit.active,
      activatable: amazonAudit.activatable,
      blocked: amazonAudit.blocked,
      policy: amazonAudit.policy
    },
    validation: summarizePlanAudit(planAudit),
    sweeps
  };
  writeJsonAtomic(path.join(outDir109g, 'sweep_plan_109g.json'), planDoc, 2);

  writeJsonAtomic(path.join(outDir109g, 'PHASE109G_EXPANSION.json'), {
    phase: '109G',
    generated_at: planDoc.generated_at,
    goal_unique_buyable_parts: PHASE109G_TARGET_UNIQUE_BUYABLE,
    sweep_plan: {
      file: 'output/phase109g/sweep_plan_109g.json',
      total_sweeps: sweeps.length,
      seller_routes: Object.values(bySeller).length,
      marketplace_counts: byMarketplace
    },
    route_derivation: inputs.stats,
    gsc_direct_plan: planDoc.gsc_direct_plan,
    amazon_candidates: planDoc.amazon_candidates,
    evidence_recovery: {
      seeds_from_prior_checkpoints: seedNeedsEvidence.length,
      ordering: 'CHEAPEST_FIRST_COVERED_STORED_DETAIL_SHIPPING_THEN_CALL',
      shared_part_evidence: 'STORED_DETAIL_OF_THE_SAME_PART_AND_MARKETPLACE',
      activation_rule: 'EXISTING_TWO_GATE_AND_MARKETPLACE_GATES_UNCHANGED',
      missing_evidence_stays: 'NEEDS_EVIDENCE'
    },
    render_shell_commands: [
      'cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode build_109g_plan',
      'cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode autonomous --phase 109g --max-batches 6 --max-calls 500 --max-sweeps 25 --max-gsc-parts 100 --max-shipping-recoveries 25 --safety-margin 500 --wait-for-quota',
      'cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode status --phase 109g',
      'cd /opt/render/project/src && node scripts/phase109_ebay_expansion.mjs --mode reconcile'
    ]
  }, 2);

  console.log(JSON.stringify({
    sweep_plan_109g: path.relative(ROOT, path.join(outDir109g, 'sweep_plan_109g.json')).replace(/\\/g, '/'),
    total_sweeps: sweeps.length,
    seller_routes: Object.values(bySeller).length,
    marketplace_counts: byMarketplace,
    route_derivation: inputs.stats,
    gsc_direct_eligible: gscPlan.total_eligible,
    seed_needs_evidence_count: seedNeedsEvidence.length,
    validation: summarizePlanAudit(planAudit)
  }, null, 2));
  return { sweeps, inputs, planDoc };
}

/**
 * Phase 109G — `--mode status`: print the live status document. When no batch
 * has run yet, the document is built from the measured reconciliation so the
 * distance to the target is still real.
 */
async function runStatus(outDir) {
  const statePath = path.join(outDir, 'autonomous_state.json');
  const statusPath = path.join(outDir, 'live_status.json');
  const state = loadAutonomousState(statePath);
  let reconcile = readJsonSafe(path.join(outDir, 'phase109_reconcile.json'), null);
  if (!reconcile) {
    try {
      reconcile = reconcileEbayProductionStore({ rootDir: ROOT, compactIndexPath: COMPACT_INDEX_PATH });
    } catch {
      reconcile = null;
    }
  }
  const plan = readJsonSafe(path.join(outDir, 'sweep_plan_109g.json'), null);
  const amazon = analyzeAmazonCandidates(
    readJsonSafe(path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json'), { offers: [] })
  );
  const decision = decideBatchAction({
    state,
    combined_buyable: reconcile?.counts?.combined_buyable_parts ?? reconcile?.counts?.archive_combined_buyable_parts
  });
  const status = buildLiveStatus({ state, reconcile, plan, amazon, decision });
  writeJsonAtomic(statusPath, status);
  console.log(JSON.stringify(status, null, 2));
  return status;
}

/**
 * Phase 109H — `--mode reconcile_measured`: classify externally measured
 * offers against the real production snapshot and import only the ones whose
 * stored evidence still passes the existing gate into the committed archive.
 *
 * The committed archive is the only write target; the persistent store is
 * reached by the existing boot reconciliation. No blind import: without a
 * production snapshot and a source store this mode refuses to run.
 */
async function runReconcileMeasured(outDir) {
  const measuredPath = path.resolve(ROOT, argVal('--measured', 'output/phase109g/measured/PHASE109G_MEASURED_RUN.json'));
  const sourceStoreArg = argVal('--source-store', null);
  const snapshotArg = argVal('--production-snapshot', null);
  if (!sourceStoreArg || !snapshotArg) {
    console.error(JSON.stringify({
      status: 'BLOCKED_MISSING_INPUT',
      requires: ['--source-store', '--production-snapshot'],
      note: 'Een import zonder productiestand en bronstore is een blinde import en wordt geweigerd.'
    }, null, 2));
    process.exitCode = 2;
    return null;
  }
  const measuredDoc = readJsonSafe(measuredPath, null);
  if (!measuredDoc || !Array.isArray(measuredDoc.accepted_offers)) {
    console.error(JSON.stringify({ status: 'BLOCKED_MEASURED_ARTIFACT_MISSING', path: measuredPath }, null, 2));
    process.exitCode = 2;
    return null;
  }

  const phaseName = String(argVal('--phase', '109h')).toUpperCase();
  const receipt = importMeasuredOffers({
    measured: measuredDoc.accepted_offers,
    sourceStorePath: path.resolve(ROOT, sourceStoreArg),
    productionSnapshot: path.resolve(ROOT, snapshotArg),
    archivePath: resolveCommittedArchivePath(ROOT),
    campaignId: process.env.EBAY_EPN_CAMPAIGN_ID || '',
    since: argVal('--since', null) || undefined,
    maxImports: argVal('--max-imports', null) ? Number(argVal('--max-imports')) : undefined,
    includeRunStoreDeltas: !process.argv.includes('--no-run-store-deltas')
  });

  writeJsonAtomic(path.join(outDir, `PHASE${phaseName}_IMPORT_RECEIPT.json`), receipt);
  console.log(JSON.stringify({
    production_baseline: receipt.production_baseline,
    counts: receipt.counts,
    import: receipt.import,
    archive: receipt.archive
  }, null, 2));
  if (receipt.import.applied && !receipt.import.verified) process.exitCode = 3;
  return receipt;
}

/**
 * Phase 109G — `--mode autonomous`: run batches until a stop condition.
 *
 * The lock, the state and the status live on the persistent disk, so a restart
 * continues instead of repeating. `runBatch` is the existing live batch; no
 * gate is bypassed and no new paid resource is used.
 */
async function runAutonomous(outDir) {
  const statePath = path.join(outDir, 'autonomous_state.json');
  const lockPath = path.join(outDir, 'autonomous.lock');
  const statusPath = path.join(outDir, 'live_status.json');
  const maxBatches = Math.max(1, Number(argVal('--max-batches', '3')));
  const safetyMargin = Math.max(0, Number(argVal('--safety-margin', '500')));
  const maxCalls = argVal('--max-calls', null) ? Number(argVal('--max-calls')) : 500;
  const maxSweeps = argVal('--max-sweeps', null) ? Number(argVal('--max-sweeps')) : 25;
  const maxGscParts = argVal('--max-gsc-parts', null) ? Number(argVal('--max-gsc-parts')) : 100;
  const maxShipping = argVal('--max-shipping-recoveries', null) ? Number(argVal('--max-shipping-recoveries')) : 25;
  const waitForQuota = process.argv.includes('--wait-for-quota');
  const maxWaitMinutes = Math.max(0, Number(argVal('--max-wait-minutes', '360')));
  const maxQuotaWaits = Math.max(0, Number(argVal('--max-quota-waits', '2')));
  const apiClient = new EbayBrowseApiClient({});

  const summary = await runAutonomousBatches({
    statePath,
    lockPath,
    statusPath,
    maxBatches,
    safetyMargin,
    waitForQuota,
    maxWaitMs: maxWaitMinutes * 60 * 1000,
    maxQuotaWaits,
    target: PHASE109G_TARGET_UNIQUE_BUYABLE,
    plan: readJsonSafe(path.join(outDir, 'sweep_plan_109g.json'), null),
    logger: message => console.log(message),
    quota: async () => {
      const preflight = apiClient.preflight();
      if (!preflight.ready) return { remaining: null, limit: null, safety_margin: safetyMargin };
      const quota = await apiClient.getRateLimitQuota();
      return {
        remaining: quota?.search_quota?.remaining ?? null,
        limit: quota?.search_quota?.limit ?? null,
        safety_margin: safetyMargin,
        reset_at: quota?.search_quota?.reset ?? null
      };
    },
    reconcile: async () => reconcileEbayProductionStore({ rootDir: ROOT, compactIndexPath: COMPACT_INDEX_PATH }),
    reprioritize: async () => {
      const rebuilt = await runBuild109gPlan(outDir);
      return { routes: rebuilt.sweeps.length };
    },
    runBatch: async ({ batch_id }) => runLive(outDir, {
      phase: '109g',
      batchId: batch_id,
      maxCalls,
      maxSweeps,
      gscParts: maxGscParts,
      shipping: maxShipping
    }),
    amazonAudit: async () => {
      const audit = analyzeAmazonCandidates(
        readJsonSafe(path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json'), { offers: [] })
      );
      return { ...audit, newly_activated: 0 };
    },
    candidates: async ({ run }) => ({
      investigated: Number(run?.evidence_recovery?.attempted) || 0,
      remaining: Number(run?.run_metrics?.needs_evidence_remaining) || 0,
      resolved: Number(run?.run_metrics?.needs_evidence_activated) || 0
    })
  });

  console.log(JSON.stringify({
    ran: summary.ran,
    stopped: summary.stopped,
    batches: summary.batches,
    status: summary.status
  }, null, 2));
  return summary;
}

async function runLive(outDir, overrides = {}) {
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
    return { status: 'BLOCKED_NO_LOCAL_CREDENTIALS', activation_blocker: 'EBAY_BROWSE_API_NOT_READY', missing: preflight.missing, browse_calls: 0 };
  }

  // Lightweight runtime index (< 30 MiB extra RSS) — NO SQLite, NO fitment shards, NO full JSONL scans
  const storePath = getEbayOfferStorePath();
  const index = fs.existsSync(COMPACT_INDEX_PATH)
    ? loadCompactDiscoveryIndex({ compactIndexPath: COMPACT_INDEX_PATH, ebayStorePath: storePath, includeAmazonOnly: true })
    : buildZeroLinkMpnIndex({ rootDir: ROOT, ebayStorePath: storePath, includeAmazonOnly: true });

  const phaseMode = String(overrides.phase || argVal('--phase', '109')).toLowerCase();
  const sweepsArg = argVal('--sweeps', null);
  const inputArg = argVal('--input', null);
  const directBatch = inputArg ? readJsonSafe(path.resolve(ROOT, inputArg), { parts: [] }) : { parts: [] };
  const directParts = Array.isArray(directBatch) ? directBatch : (directBatch.parts || []);
  const maxParts = argVal('--max-parts', null) ? Number(argVal('--max-parts')) : directParts.length;
  const defaultBatchId = phaseMode === '109g'
    ? 'phase109g_live'
    : (phaseMode === '109f'
      ? 'phase109f_live'
      : (phaseMode === '109e'
        ? 'phase109e_live'
        : (phaseMode === '109d'
          ? 'phase109d_live'
          : (phaseMode === '109b' ? 'phase109b_live' : 'phase109_live'))));
  const batchId = overrides.batchId || argVal('--batch-id', defaultBatchId);
  const safetyMarginCalls = Number(argVal('--safety-margin', '500'));
  const maxApiCalls = overrides.maxCalls !== undefined
    ? Number(overrides.maxCalls)
    : (argVal('--max-calls', null) ? Number(argVal('--max-calls')) : Infinity);
  const maxSweeps = overrides.maxSweeps !== undefined
    ? Number(overrides.maxSweeps)
    : (argVal('--max-sweeps', null) ? Number(argVal('--max-sweeps')) : Infinity);
  const memoryBudgetMb = Number(argVal('--memory-budget-mb', '220'));
  const maxExtraRssMb = Number(argVal('--max-extra-rss-mb', '150'));
  // Phase 109C: total container budget (Render Starter = 512 MiB) and headroom
  // reserved for the web server that runs next to this batch process.
  const memoryLimitMb = argVal('--memory-limit-mb', '512');
  const memoryHeadroomMb = argVal('--memory-headroom-mb', '96');
  const recoveryOnly = process.argv.includes('--recovery-only');
  const checkpointEveryParts = Number(argVal('--checkpoint-every-parts', '5'));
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
    memoryLimitMb: memoryLimitMb === 'null' ? null : Number(memoryLimitMb),
    memoryHeadroomMb: Number(memoryHeadroomMb),
    checkpointEveryParts,
    compactIndexPath: COMPACT_INDEX_PATH,
    maxEvidenceSearches: Number(argVal('--max-evidence-searches', '8')),
    dryRun,
    reset,
    skipQuotaCheck
  });

  let sweepTasks = null;
  if (sweepsArg) {
    const swDoc = readJsonSafe(path.resolve(ROOT, sweepsArg), { sweeps: [] });
    sweepTasks = Array.isArray(swDoc) ? swDoc : (swDoc.sweeps || []);
  } else if (phaseMode === '109b') {
    const priorDoneSweeps = collectPriorDoneSweeps(ROOT);
    // Phase 109B.1 — rebuild the work list from the real checkpoints on every
    // run. The committed plan is the audited artefact; replaying it would both
    // repeat ranges the checkpoints already covered and keep any historical
    // invalid offset alive in production.
    sweepTasks = runner.buildPhase109bSweepTasks({ priorDoneSweeps });
    const planAudit = auditSweepPlan(sweepTasks);
    console.log(`[phase109b] coverage-aware sweep plan: ${sweepTasks.length} pages in ${planAudit.groups} groups (valid=${planAudit.valid})`);
    if (!planAudit.valid) {
      console.error(JSON.stringify({ status: 'INVALID_SWEEP_PLAN', audit: planAudit }, null, 2));
      process.exitCode = 2;
      return;
    }
  } else if (phaseMode === '109d') {
    const priorDoneSweeps = collectPriorDoneSweeps(ROOT);
    sweepTasks = runner.buildPhase109DSweepTasks({ priorDoneSweeps });
    const planAudit = auditSweepPlan(sweepTasks);
    console.log(`[phase109d] coverage-aware depth plan: ${sweepTasks.length} pages in ${planAudit.groups} groups (valid=${planAudit.valid})`);
    if (!planAudit.valid) {
      console.error(JSON.stringify({ status: 'INVALID_SWEEP_PLAN', audit: planAudit }, null, 2));
      process.exitCode = 2;
      return;
    }
  } else if (phaseMode === '109e') {
    const priorDoneSweeps = collectPriorDoneSweeps(ROOT);
    sweepTasks = runner.buildPhase109ESweepTasks({ priorDoneSweeps });
    const planAudit = auditSweepPlan(sweepTasks);
    console.log(`[phase109e] coverage-aware expansion plan: ${sweepTasks.length} pages in ${planAudit.groups} groups (valid=${planAudit.valid})`);
    if (!planAudit.valid) {
      console.error(JSON.stringify({ status: 'INVALID_SWEEP_PLAN', audit: planAudit }, null, 2));
      process.exitCode = 2;
      return;
    }
  } else if (phaseMode === '109f') {
    // Phase 109F — the 109E seller pages are exhausted, so this plan only adds
    // proven-but-never-swept sellers and unused OEM prefixes. Coverage-aware:
    // a page that a real checkpoint proves DONE is never planned again.
    const priorDoneSweeps = collectPriorDoneSweeps(ROOT);
    sweepTasks = runner.buildPhase109FSweepTasks({ priorDoneSweeps });
    const planAudit = auditSweepPlan(sweepTasks);
    console.log(`[phase109f] coverage-aware expansion plan: ${sweepTasks.length} pages in ${planAudit.groups} groups (valid=${planAudit.valid})`);
    if (!planAudit.valid) {
      console.error(JSON.stringify({ status: 'INVALID_SWEEP_PLAN', audit: planAudit }, null, 2));
      process.exitCode = 2;
      return;
    }
  } else if (phaseMode === '109g') {
    // Phase 109G — the routes come from the production store, not from a list
    // in code. The committed plan is the audited input; when it is missing the
    // routes are derived from the store on this host. Planning stays
    // coverage-aware: a page a real checkpoint proves DONE is never planned.
    const priorDoneSweeps = collectPriorDoneSweeps(ROOT);
    const planDoc = readJsonSafe(path.join(outDir, 'sweep_plan_109g.json'), null);
    const routeInputs = planDoc?.route_inputs || derivePhase109GRouteInputs();
    sweepTasks = runner.buildPhase109GSweepTasks({
      priorDoneSweeps,
      sellerRoutes: routeInputs.seller_routes || routeInputs.sellerRoutes || {},
      oemTerms: routeInputs.oem_terms || routeInputs.oemTerms || []
    });
    const planAudit = auditSweepPlan(sweepTasks);
    console.log(`[phase109g] store-derived expansion plan: ${sweepTasks.length} pages in ${planAudit.groups} groups (valid=${planAudit.valid})`);
    if (!planAudit.valid) {
      console.error(JSON.stringify({ status: 'INVALID_SWEEP_PLAN', audit: planAudit }, null, 2));
      process.exitCode = 2;
      return;
    }
  }

  const evidencePhase = phaseMode === '109d' || phaseMode === '109e' || phaseMode === '109f' || phaseMode === '109g';
  const seedNeedsEvidence = evidencePhase ? collectPriorNeedsEvidence(ROOT) : [];
  if (evidencePhase) {
    console.log(`[phase${phaseMode}] preserved NEEDS_EVIDENCE seeds: ${seedNeedsEvidence.length}`);
  }

  // Phase 109E.1 — the GSC range is selected INSIDE `run()` after the checkpoint
  // is loaded, and executed before the sweeps. Consecutive runs therefore pick
  // the next unresearched parts (never the same first 100), and a full sweep
  // backlog cannot starve the GSC range.
  const gscDirectPartsMax = ['109e', '109f', '109g'].includes(phaseMode)
    ? Math.max(0, Number(overrides.gscParts !== undefined ? overrides.gscParts : argVal('--max-gsc-parts', '100')))
    : 0;
  // Phase 109F — SHIPPING_NOT_CONFIRMED candidates are retried with the
  // existing deliveryCountry:NL Browse filter for the exact part. Bounded per
  // run and paid from the same --max-calls/--max-sweeps budget.
  const maxShippingRecoveries = evidencePhase
    ? Math.max(0, Number(overrides.shipping !== undefined ? overrides.shipping : argVal('--max-shipping-recoveries', '25')))
    : 0;

  const result = await runner.run({
    index,
    sweepTasks,
    directParts: directParts.slice(0, maxParts),
    gscDirectPartsMax,
    runSweeps,
    recoveryOnly,
    runEvidenceRecovery: evidencePhase,
    seedNeedsEvidence,
    maxShippingRecoveries
  });
  // Wave 11B: release the central batch lease on clean completion so unused
  // ceiling returns to the shared window; a crash stays allocated.
  const centralRelease = await apiClient.finishBudgetLease();

  console.log(JSON.stringify({
    batch_id: result.batch_id,
    complete: result.complete,
    stopped: result.stopped,
    rate_limited: result.rate_limited,
    startup_rss_mb: startupRss,
    run_metrics: result.run_metrics,
    gsc_direct_plan: result.gsc_direct_plan || null,
    metrics: result.metrics,
    store: result.store,
    activations_by_seller: result.run_metrics?.activations_by_seller || result.activations_by_seller,
    activations_by_category: result.run_metrics?.activations_by_category || result.activations_by_category,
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
    } : null,
    recovery: result.recovery || null,
    evidence_recovery: result.evidence_recovery || null,
    get_item_diagnosis: result.get_item_diagnosis || null,
    pending_recovery_offers: result.pending_recovery_offers ?? 0,
    store_durability: result.store_durability || null,
    memory_guard: result.memory_guard || null,
    central_quota_release: centralRelease || null
  }, null, 2));

  if (result.exit_code && result.exit_code !== 0) {
    process.exitCode = result.exit_code;
  }
  return result;
}

async function main() {
  const startupRss = rssMb();
  const mode = argVal('--mode', 'build_queue');
  const phaseMode = String(argVal('--phase', mode === 'build_109b'
    ? '109b'
    : (mode === 'build_109d_plan'
      ? '109d'
      : (mode === 'build_109f_plan'
        ? '109f'
        : (mode === 'build_109g_plan' || mode === 'autonomous' || mode === 'status'
          ? '109g'
          : (['build_109e_plan', 'audit_evidence'].includes(mode) ? '109e' : '109')))))).toLowerCase();
  const explicitOutDir = argVal('--out-dir', null);
  const phaseDirName = mode === 'reconcile_measured'
    ? `phase${String(argVal('--phase', '109h')).toLowerCase()}`
    : phaseMode === '109b'
    ? 'phase109b'
    : (phaseMode === '109d'
      ? 'phase109d'
      : (phaseMode === '109e'
        ? 'phase109e'
        : (phaseMode === '109f' ? 'phase109f' : (phaseMode === '109g' ? 'phase109g' : 'phase109'))));
  const outDir = explicitOutDir
    ? path.resolve(ROOT, explicitOutDir)
    : getPhase109OutputDir(phaseDirName);
  fs.mkdirSync(outDir, { recursive: true });

  if (mode === 'live') {
    await runLive(outDir);
    return;
  }
  if (mode === 'recover') {
    // Consistency repair only: no sweeps, no new direct searches.
    process.argv.push('--recovery-only', '--no-sweeps');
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
      batch_attribution_mode: rec.batch_attribution_mode,
      counts: rec.counts,
      provenance_summary: rec.provenance_summary,
      batch_attributions: rec.batch_attributions,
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
    await runBuildQueue(path.join(ROOT, 'output', 'phase109'));
    return;
  }
  if (mode === 'build_109b') {
    await runBuild109b(path.join(ROOT, 'output', 'phase109b'));
    return;
  }
  if (mode === 'build_109b_plan') {
    await runBuild109bPlan(path.join(ROOT, 'output', 'phase109b'));
    return;
  }
  if (mode === 'build_109d_plan') {
    await runBuild109dPlan(path.join(ROOT, 'output', 'phase109d'));
    return;
  }
  if (mode === 'build_109e_plan') {
    await runBuild109ePlan(path.join(ROOT, 'output', 'phase109e'));
    return;
  }
  if (mode === 'build_109f_plan') {
    await runBuild109fPlan(path.join(ROOT, 'output', 'phase109f'));
    return;
  }
  if (mode === 'build_109g_plan') {
    await runBuild109gPlan(outDir);
    return;
  }
  if (mode === 'autonomous') {
    await runAutonomous(outDir);
    return;
  }
  if (mode === 'status') {
    await runStatus(outDir);
    return;
  }
  if (mode === 'reconcile_measured') {
    await runReconcileMeasured(outDir);
    return;
  }
  if (mode === 'audit_evidence') {
    await runAuditEvidence(outDir);
    return;
  }
  throw new Error(`Unsupported mode: ${mode}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
