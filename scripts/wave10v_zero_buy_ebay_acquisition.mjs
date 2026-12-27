#!/usr/bin/env node
/**
 * Wave 10V — targeted zero-buy eBay acquisition for priority workstock.
 *
 * Reuses the existing pipeline only:
 *  - fresh production buyable snapshot (zero-buy parts only);
 *  - ranked workstock: dual-market NO_BUY_LINK queue (maintenance, serial4,
 *    demand) followed by the GSC priority list;
 *  - existing eBay search history: a complete checkpoint is never searched
 *    again, and an unfinished checkpoint only runs its OPEN queries;
 *  - EbayBrowseApiClient (explicit marketplace + deliveryCountry per query);
 *  - EbayResumablePartSearch + EbayHighVolumeEngine + EbayEvidenceRegistry for
 *    identity, compatibility and delivery proof;
 *  - saveEbayOfferStoreStreaming for the add-only run store.
 *
 * Quota policy is unchanged: daily limit 5,000, safety reserve 400 and a
 * maximum batch budget of 1,400 Browse calls. No candidate is published here;
 * import is a separate, production-first step through the existing importer.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { buildQueryPlan, createPartLedger, EbayResumablePartSearch } from '../src/affiliate/EbayPlannedSearch.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { saveEbayOfferStoreStreaming } from '../src/affiliate/EbayOfferStore.js';

const CAMPAIGN = '5339245312';
const BASE = 'https://www.stihldecoder.nl';
const DAILY_LIMIT = 5000;
const SAFETY_RESERVE = 400;
const MAX_BATCH_BUDGET = 1400;
const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const eq = args.find(a => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
};
const outDir = path.resolve(projectRoot, argValue('out-dir', 'output/wave10v/ebay'));
const reserveCalls = Math.max(0, Number(argValue('reserve', String(SAFETY_RESERVE))) || SAFETY_RESERVE);
const maxCalls = Math.max(1, Math.min(MAX_BATCH_BUDGET, Number(argValue('max-calls', '320')) || 320));
const maxParts = Math.max(0, Number(argValue('max-parts', '60')) || 60);
const maxEnrichments = Math.max(0, Math.min(3, Number(argValue('max-enrich', '2')) || 0));
const planQueries = Math.max(1, Math.min(3, Number(argValue('plan-queries', '3')) || 3));
const fullPlan = args.includes('--full-plan');
const serial4Only = args.includes('--serial4-only');
const dryRun = args.includes('--dry-run');

if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (!process.env.EBAY_EPN_CAMPAIGN_ID) process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
if (process.env.EBAY_EPN_CAMPAIGN_ID !== CAMPAIGN) {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312 for publication.');
  process.exit(2);
}

const liveCheckpointDir = path.join(outDir, 'live_checkpoints');
const runStorePath = path.join(outDir, 'run_store_search.json');
fs.mkdirSync(liveCheckpointDir, { recursive: true });

const readJson = (filePath, fallback = null) => {
  try {
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback;
  } catch {
    return fallback;
  }
};
const writeJson = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');
const formatted = (part) => `${part.slice(0, 4)} ${part.slice(4, 7)} ${part.slice(7)}`;

const TARGETS = [
  { marketplace: 'EBAY_NL', deliveryCountry: 'NL', ledgerKey: 'EBAY_NL:NL' },
  { marketplace: 'EBAY_NL', deliveryCountry: 'DE', ledgerKey: 'EBAY_NL:DE' },
  { marketplace: 'EBAY_DE', deliveryCountry: 'DE', ledgerKey: 'EBAY_DE:DE' },
  { marketplace: 'EBAY_DE', deliveryCountry: 'NL', ledgerKey: 'EBAY_DE:NL' }
];

function findLatestCheckpoints(rootDir) {
  const found = new Map();
  const walk = (dir, depth) => {
    if (depth > 6) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
        continue;
      }
      if (!/^\d{11}\.json$/.test(entry.name)) continue;
      const doc = readJson(full);
      const part = norm(doc?.part_number || entry.name.slice(0, 11));
      if (part.length !== 11 || !doc?.marketplaces) continue;
      const mtime = fs.statSync(full).mtimeMs;
      const existing = found.get(part);
      if (!existing || mtime > existing.mtime) found.set(part, { file: full, mtime });
    }
  };
  walk(path.join(rootDir, 'output'), 0);
  return found;
}

function openQueryCount(ledger) {
  let open = 0;
  let done = 0;
  for (const state of Object.values(ledger?.marketplaces || {})) {
    for (const query of state.planned_queries || []) {
      if (query.status === 'DONE') done += 1;
      else open += 1;
    }
  }
  return { open, done, total: open + done };
}

const response = await fetch(`${BASE}/api/database-monitor/buyable-parts.json`, { signal: AbortSignal.timeout(30000) });
if (!response.ok) throw new Error(`buyable snapshot HTTP ${response.status}`);
const snapshot = await response.json();
writeJson(path.join(outDir, 'buyable_before_acquisition.json'), snapshot);
const buyable = new Set((snapshot.buyable_part_numbers || []).map(norm));

const queues = readJson(path.join(projectRoot, 'output/dual-market/COMMERCIAL_SEARCH_QUEUES.json'), {});
const gsc = readJson(path.join(projectRoot, 'output/phase119/gsc_priority.json'), { candidates: [] });
const catalog = readJson(path.join(projectRoot, 'data/parts_catalog.json'), { parts: [] });
const catalogParts = Array.isArray(catalog) ? catalog : (catalog.parts || []);
const catalogByPart = new Map(catalogParts.map((row) => [norm(row.part_number), row]));

const targetMap = new Map();
const addTarget = (part, info) => {
  const p = norm(part);
  if (p.length !== 11 || buyable.has(p)) return;
  const existing = targetMap.get(p);
  if (existing) {
    existing.sources.push(info.source);
    if (!existing.part_name && info.part_name) existing.part_name = info.part_name;
    if ((info.rank ?? 9999) < (existing.rank ?? 9999)) existing.rank = info.rank;
    if (info.models?.length) existing.models = [...new Set([...existing.models, ...info.models])];
    if (info.serial4 === true) existing.serial4 = true;
    return;
  }
  targetMap.set(p, {
    part_number: p,
    sources: [info.source],
    rank: info.rank ?? null,
    priority_band: info.priority_band || null,
    part_name: info.part_name || catalogByPart.get(p)?.part_name || '',
    models: Array.isArray(info.models) ? [...info.models] : [],
    maintenance: info.maintenance === true,
    serial4: info.serial4 === true
  });
};

for (const row of queues.queues?.NO_BUY_LINK || []) {
  const rank = row.rank || {};
  addTarget(row.part_number || row.part, {
    source: 'DUAL_MARKET_NO_BUY_LINK',
    rank: rank.workstock_rank && rank.workstock_rank < 999999 ? rank.workstock_rank : null,
    part_name: row.part_name_normalized || row.part_name || '',
    models: row.models || [],
    maintenance: row.maintenance === true || row.maintenance_proven_priority === true,
    serial4: row.serial4_verified_priority === true
  });
}
for (const row of gsc.candidates || []) {
  addTarget(row.part_number || row.part, {
    source: 'GSC_PRIORITY',
    rank: row.rank ?? null,
    part_name: row.part_name || '',
    models: row.models || [],
    maintenance: row.gsc_priority_rank != null
  });
}

const checkpoints = findLatestCheckpoints(projectRoot);
const ranked = [...targetMap.values()].filter(t => !serial4Only || t.serial4).sort((a, b) => (
  Number(b.maintenance) - Number(a.maintenance)
  || Number(b.serial4) - Number(a.serial4)
  || (a.rank ?? 9999) - (b.rank ?? 9999)
  || a.part_number.localeCompare(b.part_number)
));
const targets = [];
const skippedComplete = [];
for (const target of ranked) {
  const existing = checkpoints.get(target.part_number);
  if (existing) {
    const doc = readJson(existing.file);
    if (doc?.complete === true) {
      skippedComplete.push({ part_number: target.part_number, checkpoint: path.relative(projectRoot, existing.file), decision: doc.decision || null });
      continue;
    }
    const ledger = doc;
    const open = openQueryCount(ledger);
    if (open.open === 0) {
      skippedComplete.push({ part_number: target.part_number, checkpoint: path.relative(projectRoot, existing.file), decision: ledger.decision || null });
      continue;
    }
    if (fullPlan && open.done === 0) {
      // Existing checkpoint was planned with the one-query formatted ladder only
      // and never executed: replace it with the normal exact ladder before any
      // call is spent (no search is repeated).
      const freshLedger = createPartLedger(target.part_number, {
        targets: TARGETS,
        plan: buildQueryPlan(target.part_number, { maxQueries: planQueries })
      });
      targets.push({ ...target, resume_from: null, ledger: freshLedger, open_queries: openQueryCount(freshLedger).open, replanned_from: path.relative(projectRoot, existing.file) });
    } else {
      targets.push({ ...target, resume_from: path.relative(projectRoot, existing.file), ledger, open_queries: open.open });
    }
  } else {
    const ledger = createPartLedger(target.part_number, {
      targets: TARGETS,
      plan: fullPlan ? buildQueryPlan(target.part_number, { maxQueries: planQueries }) : [formatted(target.part_number)]
    });
    targets.push({ ...target, resume_from: null, ledger, open_queries: openQueryCount(ledger).open });
  }
}

writeJson(path.join(outDir, 'targets.json'), {
  schema_version: 'wave10v-zero-buy-ebay-targets-v1',
  generated_at: new Date().toISOString(),
  snapshot_generated_at: snapshot.generatedAt || null,
  production_commit: snapshot.commit || null,
  buyable_parts: buyable.size,
  zero_buy_queue_and_gsc_parts: targetMap.size,
  skipped_complete_checkpoint_parts: skippedComplete.length,
  eligible_parts: targets.length,
  selected_count: Math.min(targets.length, maxParts || targets.length),
  quota_policy: { daily_limit: DAILY_LIMIT, safety_reserve: SAFETY_RESERVE, max_batch_budget: MAX_BATCH_BUDGET },
  skipped_complete_sample: skippedComplete.slice(0, 25),
  selected: targets.slice(0, maxParts || targets.length).map(t => ({
    part_number: t.part_number,
    sources: t.sources,
    rank: t.rank,
    maintenance: t.maintenance,
    serial4: t.serial4 === true,
    part_name: t.part_name,
    open_queries: t.open_queries,
    resume_from: t.resume_from,
    replanned_from: t.replanned_from || null
  }))
});
console.log(JSON.stringify({
  out: path.relative(projectRoot, path.join(outDir, 'targets.json')),
  zero_buy_workstock: targetMap.size,
  skipped_complete_checkpoint_parts: skippedComplete.length,
  eligible_parts: targets.length,
  selected: Math.min(targets.length, maxParts || targets.length),
  top: targets.slice(0, Math.min(20, maxParts || targets.length)).map(t => ({
    part: t.part_number,
    sources: t.sources,
    maintenance: t.maintenance,
    open: t.open_queries,
    resume: t.resume_from
  }))
}, null, 2));
if (dryRun) process.exit(0);

const apiClient = new EbayBrowseApiClient();
const preflight = apiClient.preflight();
if (!preflight.ready) {
  console.error('eBay preflight not ready:', JSON.stringify(preflight));
  process.exit(2);
}
const evidencePath = path.join(projectRoot, 'data/affiliate/ebay_evidence_registry.json');
const evidenceRegistry = new EbayEvidenceRegistry({ path: evidencePath });
const engine = new EbayHighVolumeEngine({
  apiClient,
  marketplaces: ['EBAY_NL', 'EBAY_DE'],
  vendors: ['ALL'],
  batchDelayMs: 0,
  enrich: true,
  maxEnrichments,
  evidenceRegistry
});

const quotaBefore = await apiClient.getRateLimitQuota();
writeJson(path.join(outDir, 'quota_before.json'), quotaBefore);
const quotaRemaining = quotaBefore.search_quota?.remaining ?? null;
const quotaBudget = quotaRemaining == null || quotaBefore.blocked === true ? 0 : Math.max(0, quotaRemaining - reserveCalls);
const callBudget = Math.min(maxCalls, Math.min(MAX_BATCH_BUDGET, quotaBudget));
const startHttp = { ...apiClient.httpRequests };
const startTime = new Date().toISOString();
const callsUsed = () => ((apiClient.httpRequests.search || 0) - (startHttp.search || 0))
  + ((apiClient.httpRequests.get_item || 0) - (startHttp.get_item || 0))
  + ((apiClient.httpRequests.get_items || 0) - (startHttp.get_items || 0));

const partResults = [];
let stopReason = null;
let processed = 0;
for (const target of targets) {
  if (maxParts > 0 && processed >= maxParts) {
    stopReason = 'MAX_PARTS_REACHED';
    break;
  }
  const estimated = target.open_queries + maxEnrichments;
  if (callsUsed() + target.open_queries > callBudget) {
    stopReason = callBudget <= 0 ? 'QUOTA_RESERVE_REACHED' : 'CALL_CAP_REACHED';
    break;
  }
  const part = target.part_number;
  const ledger = target.ledger;
  const searchTargets = Object.keys(ledger.marketplaces || {}).map((ledgerKey) => {
    const [marketplace, deliveryCountry] = ledgerKey.split(':');
    return { marketplace, deliveryCountry: deliveryCountry || null, ledgerKey };
  });
  const knownPart = {
    part_number: part,
    description: target.part_name,
    category: '',
    models: target.models,
    official_manual_models: []
  };
  const search = new EbayResumablePartSearch({
    apiClient,
    evidenceRegistry,
    marketplaces: ['EBAY_NL', 'EBAY_DE'],
    searchTargets,
    evaluateBothMarkets: true,
    enrich: true,
    maxEnrichments,
    engine
  });
  const httpBeforePart = { ...apiClient.httpRequests };
  let result;
  try {
    result = await search.searchPart({
      partNumber: part,
      knownPart,
      ledger,
      mode: 'exact',
      maxQueries: ledger.plan?.length || planQueries
    });
  } catch (error) {
    partResults.push({ part_number: part, status: 'ERROR', error: error.message, api_calls: callsUsed() });
    console.error(`[wave10v-ebay] ${part} ERROR ${error.message}`);
    processed += 1;
    continue;
  }
  const now = new Date().toISOString();
  const updated = {
    ...ledger,
    ...result.ledger,
    source: target.sources.join('+'),
    priority_rank: target.rank,
    permanent_maintenance_part: target.maintenance,
    catalog_name: target.part_name,
    models: target.models,
    status: result.ledger.complete ? 'COMPLETED_LIVE' : 'PARTIAL_LIVE',
    complete: result.ledger.complete === true,
    decision: result.decision || null,
    wave10v_live_updated_at: now,
    wave10v_live: {
      timestamp: now,
      api_calls_this_attempt: Number(result.summary?.api_calls || 0),
      raw_results: result.summary?.raw_results ?? 0,
      client_passed: result.summary?.client_passed ?? 0,
      client_rejected: result.summary?.client_rejected ?? 0,
      evidence_enriched: result.summary?.evidence_enriched ?? 0,
      evidence_reused: result.summary?.evidence_reused ?? 0,
      errors: result.errors || []
    }
  };
  writeJson(path.join(liveCheckpointDir, `${part}.json`), updated);
  evidenceRegistry.save();

  const activeCandidates = (updated.candidates?.active || []).map((offer) => ({
    ...offer,
    part_number: part,
    marketplace: offer.marketplace || offer.marketplaceId || null,
    marketplaceId: offer.marketplace || offer.marketplaceId || null,
    decision: 'ACCEPT',
    status: 'ACTIVE',
    source: 'WAVE10V_ZERO_BUY_LIVE'
  }));
  if (activeCandidates.length > 0) {
    saveEbayOfferStoreStreaming(runStorePath, activeCandidates, { campaignId: CAMPAIGN });
  }
  const partCalls = ['search', 'get_item', 'get_items'].reduce((sum, key) => sum + ((apiClient.httpRequests[key] || 0) - (httpBeforePart[key] || 0)), 0);
  processed += 1;
  partResults.push({
    part_number: part,
    sources: target.sources,
    priority_rank: target.rank,
    maintenance: target.maintenance,
    status: result.decision || null,
    complete: updated.complete,
    open_after: openQueryCount(updated).open,
    api_calls: partCalls,
    raw_results: result.summary?.raw_results ?? 0,
    active_candidates: activeCandidates.map((offer) => ({
      item_id: offer.item_id,
      marketplace: offer.marketplace,
      title: offer.title || '',
      price: offer.price ?? offer.item_price ?? null,
      ships_to_nl: offer.ships_to_nl === true,
      ships_to_de: offer.ships_to_de === true
    })),
    review_count: (result.candidates?.review || []).length,
    rejected_count: (result.candidates?.rejected || []).length,
    errors: result.errors || []
  });
  console.log(`[wave10v-ebay] ${processed}/${Math.min(targets.length, maxParts || targets.length)} ${part} calls=${partCalls} active=${activeCandidates.length} status=${result.decision || 'PARTIAL'} open_after=${openQueryCount(updated).open}`);
}

const quotaAfter = await apiClient.getRateLimitQuota();
writeJson(path.join(outDir, 'quota_after.json'), quotaAfter);
const summary = {
  schema_version: 'wave10v-zero-buy-ebay-acquisition-v1',
  generated_at: new Date().toISOString(),
  started_at: startTime,
  snapshot_generated_at: snapshot.generatedAt || null,
  production_commit: snapshot.commit || null,
  campaign_id: CAMPAIGN,
  reserve_calls: reserveCalls,
  max_calls: maxCalls,
  call_budget: callBudget,
  stop_reason: stopReason,
  processed_parts: processed,
  calls_this_invocation: {
    total: callsUsed(),
    search: (apiClient.httpRequests.search || 0) - (startHttp.search || 0),
    get_item: (apiClient.httpRequests.get_item || 0) - (startHttp.get_item || 0),
    get_items: (apiClient.httpRequests.get_items || 0) - (startHttp.get_items || 0)
  },
  quota_before: {
    measured_at: quotaBefore.measured_at,
    remaining: quotaBefore.search_quota?.remaining ?? null,
    limit: quotaBefore.search_quota?.limit ?? null,
    count: quotaBefore.search_quota?.count ?? null,
    reset: quotaBefore.search_quota?.reset ?? null,
    blocked: quotaBefore.blocked
  },
  quota_after: {
    measured_at: quotaAfter.measured_at,
    remaining: quotaAfter.search_quota?.remaining ?? null,
    limit: quotaAfter.search_quota?.limit ?? null,
    count: quotaAfter.search_quota?.count ?? null,
    reset: quotaAfter.search_quota?.reset ?? null,
    blocked: quotaAfter.blocked
  },
  quota_terms_unchanged: { daily_limit: DAILY_LIMIT, safety_reserve: SAFETY_RESERVE, max_batch_budget: MAX_BATCH_BUDGET },
  active_candidates_total: partResults.reduce((sum, row) => sum + (row.active_candidates?.length || 0), 0),
  results: partResults
};
writeJson(path.join(outDir, 'acquisition.json'), summary);
console.log(JSON.stringify({
  out: path.relative(projectRoot, path.join(outDir, 'acquisition.json')),
  processed_parts: summary.processed_parts,
  calls: summary.calls_this_invocation,
  quota_remaining: summary.quota_after.remaining,
  active_candidates_total: summary.active_candidates_total,
  stop_reason: summary.stop_reason
}, null, 2));
