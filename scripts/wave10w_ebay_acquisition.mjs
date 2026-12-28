#!/usr/bin/env node
/**
 * Wave 10W — limited comparative eBay acquisition after matching recovery.
 *
 * Stages (all through the existing eBay client, search ledger, engine, evidence
 * registry and add-only run store):
 *  1. kit-recovery: recheck the two official kit parts whose exact listings
 *     were previously blocked as bundles (fresh evidence after the fix).
 *  2. supersession: proven supersession endpoints with both their own number
 *     and the documented replacement number as exact queries.
 *  3. arm-a: one formatted exact query per part across the four targets
 *     (the procedure of the successful Phase 130 batch).
 *  4. arm-b: the same part set split with four exact spellings (formatted,
 *     compact, dashed, STIHL-prefixed) to measure whether extra spellings add
 *     buyable parts per call.
 *
 * Quota policy is unchanged: daily limit 5,000, reserve 400, batch cap 1,400.
 * No part is published here; import is the separate MeasuredOfferImporter step.
 *
 * Usage:
 *   node scripts/wave10w_ebay_acquisition.mjs --dry-run
 *   node scripts/wave10w_ebay_acquisition.mjs --max-calls=380
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { createPartLedger, EbayResumablePartSearch } from '../src/affiliate/EbayPlannedSearch.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { saveEbayOfferStoreStreaming } from '../src/affiliate/EbayOfferStore.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import {
  buildProductIdentityIndex,
  lookupIdentity,
  verifiedReplacementRows
} from '../src/affiliate/ProductIdentityIndex.js';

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
const outDir = path.resolve(projectRoot, argValue('out-dir', 'output/wave10w/ebay'));
const reserveCalls = Math.max(0, Number(argValue('reserve', String(SAFETY_RESERVE))) || SAFETY_RESERVE);
const maxCalls = Math.max(1, Math.min(MAX_BATCH_BUDGET, Number(argValue('max-calls', '380')) || 380));
const armACount = Math.max(0, Number(argValue('arm-a', '15')) || 15);
const armBCount = Math.max(0, Number(argValue('arm-b', '8')) || 8);
const kitsCount = Math.max(0, Number(argValue('kits', '2')) || 2);
const supersessionCount = Math.max(0, Number(argValue('supersession', '5')) || 5);
const maxEnrichments = Math.max(0, Math.min(5, Number(argValue('max-enrich', '2')) || 2));
const dryRun = args.includes('--dry-run');
const skipKits = args.includes('--skip-kits');
const onlyArms = args.includes('--only-arms');

if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (!process.env.EBAY_EPN_CAMPAIGN_ID) process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
if (process.env.EBAY_EPN_CAMPAIGN_ID !== CAMPAIGN) {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312 for publication.');
  process.exit(2);
}

fs.mkdirSync(outDir, { recursive: true });
const liveCheckpointDir = path.join(outDir, 'live_checkpoints');
const kitCheckpointDir = path.join(outDir, 'kit_recovery_checkpoints');
fs.mkdirSync(liveCheckpointDir, { recursive: true });
fs.mkdirSync(kitCheckpointDir, { recursive: true });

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
const norm = value => String(value || '').replace(/\D/g, '');
const formatted = part => `${part.slice(0, 4)} ${part.slice(4, 7)} ${part.slice(7)}`;
const compact = part => part;
const dashed = part => `${part.slice(0, 4)}-${part.slice(4, 7)}-${part.slice(7)}`;
const uniq = list => [...new Set(list)];
// Only the documented direction (old part -> successor) is a replacement
// offer. The reverse relation is a "REPLACES" note on the successor page,
// not proof that old stock is the new part.
const successorRowsForTarget = (facts, partNumber) => {
  const rows = (facts?.replacements || []).filter(row => row && row.direction === 'SUPERSEDED_BY');
  return verifiedReplacementRows(rows, partNumber);
};

const TARGETS = [
  { marketplace: 'EBAY_NL', deliveryCountry: 'NL', ledgerKey: 'EBAY_NL:NL' },
  { marketplace: 'EBAY_NL', deliveryCountry: 'DE', ledgerKey: 'EBAY_NL:DE' },
  { marketplace: 'EBAY_DE', deliveryCountry: 'DE', ledgerKey: 'EBAY_DE:DE' },
  { marketplace: 'EBAY_DE', deliveryCountry: 'NL', ledgerKey: 'EBAY_DE:NL' }
];

const snapshotResponse = await fetch(`${BASE}/api/database-monitor/buyable-parts.json`, { signal: AbortSignal.timeout(30000) });
if (!snapshotResponse.ok) throw new Error(`buyable snapshot HTTP ${snapshotResponse.status}`);
const snapshot = await snapshotResponse.json();
writeJson(path.join(outDir, 'buyable_before_live.json'), snapshot);
const buyable = new Set((snapshot.buyable_part_numbers || []).map(norm));

const catalogDoc = readJson(path.join(projectRoot, 'data/parts_catalog.json'), { parts: [] });
const catalogParts = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
const catalogByPart = new Map(catalogParts.map(part => [norm(part.part_number), part]));

const maintenance = readJson(path.join(projectRoot, 'data/maintenance_commerce.json'), { models: {} });
const manualEvidenceByPart = new Map();
for (const model of Object.values(maintenance.models || {})) {
  for (const item of model.items || []) {
    for (const part of item.parts || []) {
      const pn = norm(part.part_number);
      if (pn.length !== 11 || !model.model_name || !item.manual?.document_id || item.manual.page == null) continue;
      if (!manualEvidenceByPart.has(pn)) manualEvidenceByPart.set(pn, []);
      const entry = {
        model: model.model_name,
        document_id: item.manual.document_id,
        revision: item.manual.revision || null,
        page: item.manual.page,
        url: item.manual.page_url || null,
        basis: part.match_basis || null
      };
      if (!manualEvidenceByPart.get(pn).some(row => row.model === entry.model && row.document_id === entry.document_id && row.page === entry.page)) {
        manualEvidenceByPart.get(pn).push(entry);
      }
    }
  }
}

const supersessionsDoc = readJson(path.join(projectRoot, 'data/parts_supersessions.json'), { relations: [] });
const supersessions = Array.isArray(supersessionsDoc.relations) ? supersessionsDoc.relations : [];
const activeSupersessions = supersessions.filter(relation => relation?.provenance_status === 'PROVENANCE_RECONFIRMED' && relation?.public_active === true);

const offerStore = readJson(path.join(projectRoot, 'data/affiliate/ebay_offers.json'), { offers: [] });
const offers = Array.isArray(offerStore.offers) ? offerStore.offers : Object.values(offerStore.offers || {});
const activeOffers = offers.filter(offer => offer && offer.status === 'ACTIVE');
const identityIndex = buildProductIdentityIndex({
  catalogParts,
  storeOffers: activeOffers,
  supersessions
});

const modelsCache = new Map();
function modelsFor(part, extra = []) {
  const pn = norm(part);
  let base = modelsCache.get(pn);
  if (!base) {
    base = [];
    try {
      const summary = PartCatalogResolver.getPartCompatibilitySummary(pn);
      for (const model of (summary?.compatible_models || [])) {
        if (model?.model_name) base.push(String(model.model_name));
      }
    } catch { /* optional */ }
    modelsCache.set(pn, base);
  }
  return uniq([...base, ...(Array.isArray(extra) ? extra : [])].map(String).filter(Boolean));
}

function knownPartFor(part, extraModels = [], description = '') {
  const pn = norm(part);
  const catalogPart = catalogByPart.get(pn);
  const manual = manualEvidenceByPart.get(pn) || [];
  return {
    part_number: pn,
    description: description || catalogPart?.part_name || catalogPart?.part_name_de || '',
    category: catalogPart?.category || '',
    models: modelsFor(pn, extraModels),
    official_manual_models: manual.map(entry => entry.model),
    official_manual_evidence: manual
  };
}

// Dayrun offers recovered from origin/automation/dual-market-65.
const dayrunParts = new Set((readJson(path.join(outDir, 'dayrun_recovery.json'), { parts: [] }).parts || []).map(norm));
// Offline recovered parts are already waiting for publication.
const offlineParts = new Set((readJson(path.join(outDir, 'offline_recovery.json'), { new_unique_parts: [] }).new_unique_parts || []).map(norm));
// Cover search history cooldowns from the recovered dayrun coverage.
const coverage = readJson(path.join(projectRoot, 'output/dual-market/coverage.json'), { search_history: {} });
const dayStartMs = Date.parse(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z');
const nowMs = Date.now();
const recentSearchParts = new Set();
for (const queue of Object.values(coverage.search_history || {})) {
  for (const [part, history] of Object.entries(queue || {})) {
    const pn = norm(part);
    if (pn.length !== 11) continue;
    const last = Date.parse(history?.last_attempt_at || 0);
    const next = Date.parse(history?.next_eligible_at || 0);
    if ((Number.isFinite(last) && last >= dayStartMs) || (Number.isFinite(next) && next > nowMs)) recentSearchParts.add(pn);
  }
}

// Existing checkpoints: skip complete parts for new search work.
function findLatestCheckpoints(allowedParts) {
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
      const part = entry.name.slice(0, 11);
      if (allowedParts && !allowedParts.has(part)) continue;
      const stat = fs.statSync(full);
      const existing = found.get(part);
      if (!existing || stat.mtimeMs > existing.mtime) found.set(part, { file: full, mtime: stat.mtimeMs });
    }
  };
  walk(path.join(projectRoot, 'output'), 0);
  return found;
}

const queues = readJson(path.join(projectRoot, 'output/dual-market/COMMERCIAL_SEARCH_QUEUES.json'), {});
const gsc = readJson(path.join(projectRoot, 'output/phase119/gsc_priority.json'), { candidates: [] });
const targetMap = new Map();
const addTarget = (part, info) => {
  const p = norm(part);
  if (p.length !== 11 || buyable.has(p)) return;
  const existing = targetMap.get(p);
  if (existing) {
    existing.sources.push(info.source);
    if (!existing.part_name && info.part_name) existing.part_name = info.part_name;
    if ((info.rank ?? 9999) < (existing.rank ?? 9999)) existing.rank = info.rank;
    if (info.models?.length) existing.models = uniq([...existing.models, ...info.models]);
    if (info.serial4 === true) existing.serial4 = true;
    if (info.maintenance === true) existing.maintenance = true;
    return;
  }
  targetMap.set(p, {
    part_number: p,
    sources: [info.source],
    rank: info.rank ?? null,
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

const supersessionEndpoints = uniq(activeSupersessions
  .flatMap(rel => [norm(rel.from_part), norm(rel.to_part)]))
  .filter(part => part.length === 11 && !buyable.has(part) && !offlineParts.has(part) && !dayrunParts.has(part));
const supersessionEndpointSet = new Set(supersessionEndpoints);

// Only candidates relevant for lookup are passed to the checkpoint scan.
const allowedParts = new Set([
  ...[...targetMap.keys()].filter(part => !dayrunParts.has(part) && !offlineParts.has(part) && !recentSearchParts.has(part)),
  ...supersessionEndpoints,
  '11291209701',
  '11298901400'
]);
const latestCheckpoints = findLatestCheckpoints(allowedParts);

const ranked = [...targetMap.values()]
  .filter(target => !dayrunParts.has(target.part_number)
    && !offlineParts.has(target.part_number)
    && !recentSearchParts.has(target.part_number)
    && !supersessionEndpointSet.has(target.part_number)
    && !latestCheckpoints.has(target.part_number))
  .sort((a, b) => (
    Number(b.maintenance) - Number(a.maintenance)
    || Number(b.serial4) - Number(a.serial4)
    || (a.rank ?? 9999) - (b.rank ?? 9999)
    || a.part_number.localeCompare(b.part_number)
  ));

const armATargets = [];
const armBTargets = [];
for (let i = 0; i < ranked.length; i += 1) {
  if (i % 2 === 0 && armATargets.length < armACount) armATargets.push(ranked[i]);
  else if (i % 2 === 1 && armBTargets.length < armBCount) armBTargets.push(ranked[i]);
}

const kitTargets = skipKits ? [] : ['11291209701', '11298901400'].slice(0, kitsCount).map(part => {
  const catalogPart = catalogByPart.get(part);
  return {
    part_number: part,
    part_name: catalogPart?.part_name || '',
    models: [],
    sources: ['WAVE10W_KIT_RECOVERY'],
    rank: null,
    maintenance: false,
    serial4: false,
    previously_complete_checkpoint: latestCheckpoints.has(part)
  };
});

const supersessionTargets = skipKits || onlyArms
  ? []
  : supersessionEndpoints.slice(0, supersessionCount).map(part => {
    const catalogPart = catalogByPart.get(part);
    const facts = lookupIdentity(identityIndex, part);
    const replacementNumbers = uniq(successorRowsForTarget(facts, part).map(row => norm(row.replacement_part_number)))
      .filter(number => number.length === 11 && number !== part);
    return {
      part_number: part,
      part_name: catalogPart?.part_name || '',
      models: [],
      sources: ['WAVE10W_SUPERSESSION'],
      rank: null,
      maintenance: false,
      serial4: false,
      replacement_numbers: replacementNumbers,
      verified_replacements: successorRowsForTarget(facts, part)
    };
  });

const planForTarget = (stage, target) => {
  if (stage === 'kit-recovery') return [formatted(target.part_number)];
  if (stage === 'supersession') {
    return uniq([
      formatted(target.part_number),
      ...target.replacement_numbers.slice(0, 1).map(number => formatted(number))
    ]);
  }
  if (stage === 'arm-b') {
    return uniq([
      formatted(target.part_number),
      compact(target.part_number),
      dashed(target.part_number),
      `STIHL ${compact(target.part_number)}`
    ]);
  }
  return [formatted(target.part_number)];
};

const workload = [
  ...kitTargets.map(target => ({ stage: 'kit-recovery', target })),
  ...supersessionTargets.map(target => ({ stage: 'supersession', target })),
  ...armATargets.map(target => ({ stage: 'arm-a', target })),
  ...armBTargets.map(target => ({ stage: 'arm-b', target }))
];
const plannedSearchCalls = workload.reduce((sum, row) => sum + planForTarget(row.stage, row.target).length * TARGETS.length, 0);

const planDoc = {
  schema_version: 'wave10w-ebay-acquisition-plan-v1',
  generated_at: new Date().toISOString(),
  production_snapshot: {
    generated_at: snapshot.generatedAt || null,
    commit: snapshot.commit || null,
    buyable_parts: buyable.size
  },
  quota_policy: { daily_limit: DAILY_LIMIT, safety_reserve: SAFETY_RESERVE, max_batch_budget: MAX_BATCH_BUDGET },
  exclusions: {
    dayrun_parts: dayrunParts.size,
    offline_recovered_parts: offlineParts.size,
    recent_search_history_parts: recentSearchParts.size,
    candidates_with_complete_or_existing_checkpoint: [...targetMap.keys()].filter(part => latestCheckpoints.has(part)).length
  },
  eligible_fresh_parts: ranked.length,
  planned_search_calls: plannedSearchCalls,
  estimated_upper_calls_with_enrichments: plannedSearchCalls + workload.length * maxEnrichments,
  stages: {
    'kit-recovery': kitTargets,
    supersession: supersessionTargets,
    'arm-a': armATargets.map(target => ({ ...target, plan: planForTarget('arm-a', target) })),
    'arm-b': armBTargets.map(target => ({ ...target, plan: planForTarget('arm-b', target) }))
  }
};
writeJson(path.join(outDir, 'acquisition_plan.json'), planDoc);
console.log(JSON.stringify({
  out: path.relative(projectRoot, path.join(outDir, 'acquisition_plan.json')),
  snapshot_buyable: buyable.size,
  eligible_fresh_parts: ranked.length,
  excluded: planDoc.exclusions,
  stages: {
    'kit-recovery': kitTargets.map(t => t.part_number),
    supersession: supersessionTargets.map(t => ({ part: t.part_number, replacement: t.replacement_numbers })),
    'arm-a': armATargets.map(t => t.part_number),
    'arm-b': armBTargets.map(t => t.part_number)
  },
  planned_search_calls: plannedSearchCalls,
  estimated_upper_calls_with_enrichments: planDoc.estimated_upper_calls_with_enrichments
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
writeJson(path.join(outDir, 'quota_before_live.json'), quotaBefore);
const quotaRemaining = quotaBefore.search_quota?.remaining ?? null;
const quotaBudget = quotaRemaining == null || quotaBefore.blocked === true ? 0 : Math.max(0, quotaRemaining - reserveCalls);
const callBudget = Math.min(maxCalls, Math.min(MAX_BATCH_BUDGET, quotaBudget));
if (callBudget <= 0) {
  console.error('Quota reserve reached; no live calls.');
  process.exit(2);
}
const startHttp = { ...apiClient.httpRequests };
const startTime = new Date().toISOString();
const callsUsed = () => ((apiClient.httpRequests.search || 0) - (startHttp.search || 0))
  + ((apiClient.httpRequests.get_item || 0) - (startHttp.get_item || 0))
  + ((apiClient.httpRequests.get_items || 0) - (startHttp.get_items || 0));

const storePaths = {
  'kit-recovery': path.join(outDir, 'run_store_kit_recovery.json'),
  supersession: path.join(outDir, 'run_store_supersession.json'),
  'arm-a': path.join(outDir, 'run_store_arm_a.json'),
  'arm-b': path.join(outDir, 'run_store_arm_b.json')
};
for (const filePath of Object.values(storePaths)) fs.rmSync(filePath, { force: true });

const results = [];
let stopReason = null;
let processed = 0;
const stageMetrics = {};

for (const { stage, target } of workload) {
  const plan = planForTarget(stage, target);
  const estimatedMin = plan.length * TARGETS.length;
  if (callsUsed() + estimatedMin > callBudget) {
    stopReason = 'CALL_CAP_REACHED';
    break;
  }
  const part = target.part_number;
  const ledger = createPartLedger(part, { targets: TARGETS, plan });
  const facts = lookupIdentity(identityIndex, part);
  const below = target.models || [];
  const knownPart = knownPartFor(part, below, target.part_name);
  const search = new EbayResumablePartSearch({
    apiClient,
    evidenceRegistry,
    marketplaces: ['EBAY_NL', 'EBAY_DE'],
    searchTargets: TARGETS,
    evaluateBothMarkets: true,
    enrich: true,
    maxEnrichments: stage === 'kit-recovery' ? Math.max(2, maxEnrichments) : maxEnrichments,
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
      maxQueries: plan.length,
      verifiedReplacements: successorRowsForTarget(facts, part)
    });
  } catch (error) {
    results.push({ stage, part_number: part, status: 'ERROR', error: error.message });
    processed += 1;
    continue;
  }
  const now = new Date().toISOString();
  const updated = {
    ...ledger,
    ...result.ledger,
    source: target.sources.join('+'),
    priority_rank: target.rank ?? null,
    catalog_name: target.part_name,
    models: modelsFor(part, below),
    status: result.ledger.complete ? 'COMPLETED_LIVE' : 'PARTIAL_LIVE',
    complete: result.ledger.complete === true,
    decision: result.decision || null,
    wave10w_stage: stage,
    wave10w_live_updated_at: now,
    wave10w_live: {
      timestamp: now,
      stage,
      query_plan: plan,
      api_calls_this_attempt: Number(result.summary?.api_calls || 0),
      raw_results: result.summary?.raw_results ?? 0,
      client_passed: result.summary?.client_passed ?? 0,
      client_rejected: result.summary?.client_rejected ?? 0,
      evidence_enriched: result.summary?.evidence_enriched ?? 0,
      evidence_reused: result.summary?.evidence_reused ?? 0,
      errors: result.errors || []
    }
  };
  const checkpointDir = stage === 'kit-recovery' ? kitCheckpointDir : liveCheckpointDir;
  writeJson(path.join(checkpointDir, `${part}.json`), updated);
  evidenceRegistry.save();

  const activeCandidates = (updated.candidates?.active || []).map(offer => ({
    ...offer,
    part_number: part,
    marketplace: offer.marketplace || offer.marketplaceId || null,
    marketplaceId: offer.marketplace || offer.marketplaceId || null,
    decision: 'ACCEPT',
    status: 'ACTIVE',
    source: `WAVE10W_LIVE_${stage.toUpperCase().replace(/-/g, '_')}`
  }));
  if (activeCandidates.length > 0) {
    saveEbayOfferStoreStreaming(storePaths[stage], activeCandidates, { campaignId: CAMPAIGN });
  }
  const partCalls = ['search', 'get_item', 'get_items'].reduce((sum, key) => sum + ((apiClient.httpRequests[key] || 0) - (httpBeforePart[key] || 0)), 0);
  if (!stageMetrics[stage]) stageMetrics[stage] = { parts: 0, calls: 0, active_offers: 0, active_parts: new Set(), search_calls: 0, enrich_calls: 0 };
  stageMetrics[stage].parts += 1;
  stageMetrics[stage].calls += partCalls;
  stageMetrics[stage].search_calls += (apiClient.httpRequests.search || 0) - (httpBeforePart.search || 0);
  stageMetrics[stage].enrich_calls += ((apiClient.httpRequests.get_item || 0) - (httpBeforePart.get_item || 0)) + ((apiClient.httpRequests.get_items || 0) - (httpBeforePart.get_items || 0));
  stageMetrics[stage].active_offers += activeCandidates.length;
  if (activeCandidates.length > 0) stageMetrics[stage].active_parts.add(part);
  processed += 1;
  results.push({
    stage,
    part_number: part,
    sources: target.sources,
    plan,
    status: result.decision || null,
    complete: updated.complete,
    api_calls: partCalls,
    raw_results: result.summary?.raw_results ?? 0,
    active_candidates: activeCandidates.map(offer => ({
      item_id: offer.item_id,
      marketplace: offer.marketplace,
      match_type: offer.match_type,
      title: offer.title || '',
      price: offer.price ?? offer.item_price ?? null,
      ships_to_nl: offer.ships_to_nl === true,
      ships_to_de: offer.ships_to_de === true
    })),
    review_count: (result.candidates?.review || []).length,
    rejected_count: (result.candidates?.rejected || []).length,
    errors: result.errors || []
  });
  console.log(`[wave10w-ebay] ${stage} ${processed}/${workload.length} ${part} calls=${partCalls} active=${activeCandidates.length} status=${result.decision || 'PARTIAL'}`);
}

const quotaAfter = await apiClient.getRateLimitQuota();
writeJson(path.join(outDir, 'quota_after_live.json'), quotaAfter);
const summary = {
  schema_version: 'wave10w-ebay-acquisition-v1',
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
  planned_parts: workload.length,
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
  stage_metrics: Object.fromEntries(Object.entries(stageMetrics).map(([stage, value]) => [stage, {
    parts: value.parts,
    calls: value.calls,
    search_calls: value.search_calls,
    enrich_calls: value.enrich_calls,
    active_offers: value.active_offers,
    active_parts: [...value.active_parts],
    active_parts_count: value.active_parts.size,
    offers_per_call: value.calls > 0 ? Number((value.active_offers / value.calls).toFixed(4)) : 0
  }])),
  active_candidates_total: results.reduce((sum, row) => sum + (row.active_candidates?.length || 0), 0),
  active_parts_total: [...new Set(results.flatMap(row => (row.active_candidates || []).map(() => row.part_number)))].length,
  results
};
writeJson(path.join(outDir, 'acquisition.json'), summary);
console.log(JSON.stringify({
  out: path.relative(projectRoot, path.join(outDir, 'acquisition.json')),
  processed_parts: summary.processed_parts,
  calls: summary.calls_this_invocation,
  quota_remaining_after: summary.quota_after.remaining,
  stage_metrics: summary.stage_metrics,
  active_candidates_total: summary.active_candidates_total,
  active_parts_total: summary.active_parts_total,
  stop_reason: summary.stop_reason
}, null, 2));
