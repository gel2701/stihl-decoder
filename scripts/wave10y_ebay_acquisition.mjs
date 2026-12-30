#!/usr/bin/env node
/**
 * Wave 10Y — Road to 50%: scaled proven eBay acquisition.
 *
 * The proven Wave 10X winner is `de1`: one exact formatted part-number query
 * on EBAY_DE with deliveryCountry DE. This runner scales that strategy on the
 * fresh zero-buy pool and ranks the pool with the catalog facts that unlock
 * other catalog parts:
 *   - GSC priority demand,
 *   - proven supersession endpoints (correct old -> successor direction),
 *   - maintenance / repair catalog parts and official manual evidence,
 *   - catalog-wide fitment breadth and German part names.
 *
 * A bounded comparative arm `de1-de-name` measures whether a German part-name
 * fallback query adds yield on a NO_LISTING_FOUND. Only an arm that proves
 * itself within the remaining quota is scaled.
 *
 * All results are stored durably in per-part checkpoints, so publication never
 * needs a new API call. Import remains a separate add-only MeasuredOfferImporter
 * step.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { createPartLedger, EbayResumablePartSearch } from '../src/affiliate/EbayPlannedSearch.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { isMaintenanceOrWearName } from '../src/affiliate/CommercialSearchQueues.js';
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
const outDir = path.resolve(projectRoot, argValue('out-dir', 'output/wave10y/ebay'));
const reserveCalls = Math.max(0, Number(argValue('reserve', String(SAFETY_RESERVE))) || SAFETY_RESERVE);
const maxCalls = Math.max(1, Math.min(MAX_BATCH_BUDGET, Number(argValue('max-calls', '1400')) || 1400));
const maxEnrichments = Math.max(0, Math.min(5, Number(argValue('max-enrich', '2')) || 2));
const mode = String(argValue('mode', 'auto'));
const rankingMode = String(argValue('ranking', 'unlock'));
const scaleArmsArg = String(argValue('scale-arms', '')).split(',').map(s => s.trim()).filter(Boolean);
const resetCompare = args.includes('--reset-compare');

if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (!process.env.EBAY_EPN_CAMPAIGN_ID) process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
if (process.env.EBAY_EPN_CAMPAIGN_ID !== CAMPAIGN) {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312 for publication.');
  process.exit(2);
}

fs.mkdirSync(outDir, { recursive: true });
const liveCheckpointDir = path.join(outDir, 'live_checkpoints');
fs.mkdirSync(liveCheckpointDir, { recursive: true });

const readJson = (filePath, fallback = null) => {
  try { return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback; } catch { return fallback; }
};
const writeJson = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const norm = value => String(value || '').replace(/\D/g, '');
const formatted = part => `${part.slice(0, 4)} ${part.slice(4, 7)} ${part.slice(7)}`;
const uniq = list => [...new Set(list)];
const successorRowsForTarget = (facts, partNumber) => {
  const rows = (facts?.replacements || []).filter(row => row && row.direction === 'SUPERSEDED_BY');
  return verifiedReplacementRows(rows, partNumber);
};

const TARGET_DE = { marketplace: 'EBAY_DE', deliveryCountry: 'DE', ledgerKey: 'EBAY_DE:DE' };
const TARGETS = {
  de1: [TARGET_DE],
  'de1-de-name': [TARGET_DE]
};

const snapshotResponse = await fetch(`${BASE}/api/database-monitor/buyable-parts.json`, { signal: AbortSignal.timeout(30000) });
if (!snapshotResponse.ok) throw new Error(`buyable snapshot HTTP ${snapshotResponse.status}`);
const snapshot = await snapshotResponse.json();
writeJson(path.join(outDir, 'buyable_before_live.json'), snapshot);
const buyable = new Set((snapshot.buyable_part_numbers || []).map(norm));
const deliveryMarkets = snapshot.delivery_markets_by_part || {};

const catalogDoc = readJson(path.join(projectRoot, 'data/parts_catalog.json'), { parts: [] });
const catalogParts = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
const catalogByPart = new Map(catalogParts.map(part => [norm(part.part_number), part]));

const maintenance = readJson(path.join(projectRoot, 'data/maintenance_commerce.json'), { models: {} });
const manualEvidenceByPart = new Map();
const maintenanceParts = new Set();
for (const model of Object.values(maintenance.models || {})) {
  for (const item of model.items || []) {
    for (const part of item.parts || []) {
      const pn = norm(part.part_number);
      if (pn.length !== 11) continue;
      maintenanceParts.add(pn);
      if (!model.model_name || !item.manual?.document_id || item.manual.page == null) continue;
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
const identityIndex = buildProductIdentityIndex({ catalogParts, storeOffers: activeOffers, supersessions });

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
    description: description || catalogPart?.part_name_de || catalogPart?.part_name || catalogPart?.part_name_normalized || '',
    description_nl: catalogPart?.part_name_normalized || catalogPart?.part_name || '',
    description_en: catalogPart?.part_name || '',
    description_de: catalogPart?.part_name_de || catalogPart?.part_name || '',
    category: catalogPart?.category || '',
    models: modelsFor(pn, extraModels),
    official_manual_models: manual.map(entry => entry.model),
    official_manual_evidence: manual
  };
}

// Recent search history (today or cooldown) is excluded from fresh acquisition.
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

// All checkpoints from earlier waves (excluding this Wave 10Y output dir) and
// all checkpoints already written by Wave 10Y count as searched.
const checkpointedParts = new Set();
function walkCheckpointDirs(dir, depth) {
  if (depth > 6 || path.resolve(dir).startsWith(outDir)) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { walkCheckpointDirs(full, depth + 1); continue; }
    if (/^\d{11}\.json$/.test(entry.name)) checkpointedParts.add(entry.name.slice(0, 11));
  }
}
walkCheckpointDirs(path.join(projectRoot, 'output'), 0);
for (const name of fs.readdirSync(liveCheckpointDir)) {
  if (/^\d{11}\.json$/.test(name)) checkpointedParts.add(name.slice(0, 11));
}

// Fitment breadth ranks the fresh zero-buy pool (widely used repair/wear parts first).
const fitmentModelCount = new Map();
try {
  const fitMeta = readJson(path.join(projectRoot, 'data/model_part_fitments.json'), {});
  for (const rel of (fitMeta.shard_files || [])) {
    const file = path.join(projectRoot, 'data', rel);
    if (!fs.existsSync(file)) continue;
    const text = zlib.gunzipSync(fs.readFileSync(file)).toString('utf8');
    for (const line of text.split('\n')) {
      if (!line) continue;
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      const pn = norm(row.part_number);
      if (pn.length !== 11 || !row.canonical_model_id) continue;
      if (!fitmentModelCount.has(pn)) fitmentModelCount.set(pn, new Set());
      fitmentModelCount.get(pn).add(row.canonical_model_id);
    }
  }
} catch { /* fitment breadth is a ranking hint only */ }

const gsc = readJson(path.join(projectRoot, 'output/phase119/gsc_priority.json'), { candidates: [] });
const gscCandidates = (gsc.candidates || [])
  .map((row, index) => ({ part_number: norm(row.part_number || row.part), rank: row.rank ?? index + 1, part_name: row.part_name || '', models: row.models || [] }))
  .filter(row => row.part_number.length === 11)
  .sort((a, b) => a.rank - b.rank);
const gscRankByPart = new Map();
for (const row of gscCandidates) {
  if (!gscRankByPart.has(row.part_number)) gscRankByPart.set(row.part_number, row.rank);
}
const gscZeroBuy = gscCandidates.filter(row => !buyable.has(row.part_number));
const gscFreshZeroBuy = gscZeroBuy.filter(row => !checkpointedParts.has(row.part_number) && !recentSearchParts.has(row.part_number));

const supersessionEndpoints = uniq(activeSupersessions.flatMap(rel => [norm(rel.from_part), norm(rel.to_part)]))
  .filter(pn => pn.length === 11 && !buyable.has(pn));
const supersessionEndpointSet = new Set(supersessionEndpoints);
const freshSupersessionEndpoints = supersessionEndpoints.filter(pn => !checkpointedParts.has(pn));

const zeroBuy = [...catalogByPart.keys()].filter(pn => pn.length === 11 && !buyable.has(pn));
const freshPool = zeroBuy
  .filter(pn => !checkpointedParts.has(pn) && !recentSearchParts.has(pn))
  .map(pn => {
    const cat = catalogByPart.get(pn) || {};
    const nameText = [cat.part_name, cat.part_name_normalized, cat.part_name_de].filter(Boolean).join(' ');
    return {
      part_number: pn,
      gsc_rank: gscRankByPart.get(pn) || 999999,
      supersession_unlock: supersessionEndpointSet.has(pn) ? 1 : 0,
      maintenance_or_repair: maintenanceParts.has(pn) || isMaintenanceOrWearName(nameText) ? 1 : 0,
      fitment_models: fitmentModelCount.get(pn)?.size || 0,
      has_german_name: String(cat.part_name_de || '').trim() ? 1 : 0
    };
  })
  .sort((a, b) => (rankingMode === 'fitment'
    ? ((b.fitment_models - a.fitment_models)
      || (a.gsc_rank - b.gsc_rank)
      || (b.supersession_unlock - a.supersession_unlock)
      || (b.maintenance_or_repair - a.maintenance_or_repair)
      || (b.has_german_name - a.has_german_name)
      || a.part_number.localeCompare(b.part_number))
    : ((a.gsc_rank - b.gsc_rank)
      || (b.supersession_unlock - a.supersession_unlock)
      || (b.maintenance_or_repair - a.maintenance_or_repair)
      || (b.fitment_models - a.fitment_models)
      || (b.has_german_name - a.has_german_name)
      || a.part_number.localeCompare(b.part_number))))
  .map(row => row.part_number);

const freshPoolRanking = new Map();
for (let i = 0; i < freshPool.length; i += 1) {
  const pn = freshPool[i];
  const cat = catalogByPart.get(pn) || {};
  freshPoolRanking.set(pn, {
    rank: i + 1,
    gsc_rank: gscRankByPart.get(pn) || null,
    supersession_unlock: supersessionEndpointSet.has(pn),
    maintenance_or_repair: maintenanceParts.has(pn) || isMaintenanceOrWearName([cat.part_name, cat.part_name_normalized, cat.part_name_de].filter(Boolean).join(' ')),
    fitment_models: fitmentModelCount.get(pn)?.size || 0,
    has_german_name: Boolean(String(cat.part_name_de || '').trim())
  });
}

function targetFor(partNumber, source) {
  const pn = norm(partNumber);
  const cat = catalogByPart.get(pn) || {};
  const ranking = freshPoolRanking.get(pn) || {};
  return {
    part_number: pn,
    part_name: cat.part_name || cat.part_name_normalized || '',
    part_name_de: cat.part_name_de || cat.part_name || cat.part_name_normalized || '',
    models: [],
    source,
    rank: ranking.rank ?? null,
    gsc_priority_rank: ranking.gsc_rank ?? gscRankByPart.get(pn) ?? null,
    ranking
  };
}

function germanNameQuery(partNumber) {
  const pn = norm(partNumber);
  const cat = catalogByPart.get(pn) || {};
  const raw = String(cat.part_name_de || cat.part_name || '').replace(/[^0-9A-Za-z\u00C0-\u017F]+/g, ' ').trim();
  const words = raw.split(/\s+/).filter(Boolean).slice(0, 3).join(' ');
  if (!words) return [];
  return [`STIHL ${words} ${formatted(pn)}`];
}

const STATE_PATH = path.join(outDir, 'acquisition_state.json');
const state = resetCompare ? null : readJson(STATE_PATH);
const freshState = () => ({
  schema_version: 'wave10y-ebay-acquisition-state-v1',
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  comparison_complete: false,
  comparison_completed_at: null,
  processed_parts: {},
  arms: {},
  invocations: []
});
let acqState = state || freshState();
if (resetCompare) acqState = freshState();
const ensureArm = arm => {
  if (!acqState.arms[arm]) {
    acqState.arms[arm] = {
      parts: 0, calls: 0, search_calls: 0, enrich_calls: 0,
      active_offers: 0, active_parts: [], new_unique_parts: [],
      first_nl_parts: [], first_de_parts: [], review_candidates: 0, rejected_candidates: 0,
      no_listing_found: 0, outcomes: {}
    };
  }
  return acqState.arms[arm];
};

const ARM_ORDER = ['de1', 'de1-de-name'];
const ARM_SPECS = {
  de1: {
    kind: 'fresh',
    compareCount: 80,
    initialQueries: pn => [formatted(pn)],
    alternativeQueries: () => [],
    altMax: 0
  },
  'de1-de-name': {
    kind: 'fresh',
    compareCount: 60,
    initialQueries: pn => [formatted(pn)],
    alternativeQueries: pn => germanNameQuery(pn),
    altMax: 1
  }
};

function pickPartsForArm(arm, limit, extraExclude = new Set()) {
  const picked = [];
  for (let i = 0; i < freshPool.length && picked.length < limit; i++) {
    const pn = freshPool[i];
    if (acqState.processed_parts[pn] || extraExclude.has(pn)) continue;
    picked.push(targetFor(pn, `WAVE10Y_FRESH_${arm.toUpperCase().replace(/-/g, '_')}`));
  }
  return picked;
}

// Top-level plan output (dry-run friendly; written before any API call).
const planDoc = {
  schema_version: 'wave10y-ebay-acquisition-plan-v1',
  generated_at: new Date().toISOString(),
  mode,
  ranking_mode: rankingMode,
  production_snapshot: {
    generated_at: snapshot.generatedAt || null,
    buyable_parts: buyable.size,
    zero_buy_parts: zeroBuy.length
  },
  quota_policy: { daily_limit: DAILY_LIMIT, safety_reserve: SAFETY_RESERVE, max_batch_budget: MAX_BATCH_BUDGET, reserve_calls: reserveCalls, max_calls: maxCalls },
  fresh_pool: {
    eligible: freshPool.length,
    with_fitment: freshPool.filter(pn => fitmentModelCount.has(pn)).length,
    gsc_zero_buy: gscZeroBuy.length,
    gsc_fresh_zero_buy: gscFreshZeroBuy.length,
    zero_buy_supersession_endpoints: supersessionEndpoints.length,
    fresh_supersession_endpoints: freshSupersessionEndpoints.length,
    zero_buy_maintenance_or_repair: zeroBuy.filter(pn => {
      const cat = catalogByPart.get(pn) || {};
      return maintenanceParts.has(pn) || isMaintenanceOrWearName([cat.part_name, cat.part_name_normalized, cat.part_name_de].filter(Boolean).join(' '));
    }).length,
    excluded_checkpointed_zero_buy: zeroBuy.filter(pn => checkpointedParts.has(pn)).length,
    excluded_recent_search_history: zeroBuy.filter(pn => recentSearchParts.has(pn)).length,
    top_ranked: freshPool.slice(0, 10).map(pn => ({ part_number: pn, ...freshPoolRanking.get(pn) }))
  },
  strategies: Object.fromEntries(ARM_ORDER.map(arm => [arm, {
    targets: TARGETS[arm].map(t => t.ledgerKey),
    compare_parts: ARM_SPECS[arm].compareCount,
    strategy: arm === 'de1-de-name'
      ? 'formatted exact on EBAY_DE:DE; German part-name fallback query only when initial pass is not ACCEPT'
      : 'formatted exact on EBAY_DE:DE (proven Wave 10X winner)'
  }])),
  histories: {
    comparison_complete: acqState.comparison_complete,
    processed_parts: Object.keys(acqState.processed_parts).length,
    arms: Object.fromEntries(Object.entries(acqState.arms).map(([arm, metrics]) => [arm, {
      parts: metrics.parts,
      calls: metrics.calls,
      new_unique_parts: metrics.new_unique_parts.length,
      active_offers: metrics.active_offers
    }]))
  }
};
writeJson(path.join(outDir, 'acquisition_plan.json'), planDoc);
if (args.includes('--plan-only')) {
  console.log(JSON.stringify(planDoc, null, 2));
  process.exit(0);
}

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
const callsUsed = () => ['search', 'get_item', 'get_items'].reduce((sum, key) => sum + ((apiClient.httpRequests[key] || 0) - (startHttp[key] || 0)), 0);

let stopReason = null;
let rateLimited = false;
const invocationResults = [];

function budgetAllows(minExtraCalls) {
  return callsUsed() + minExtraCalls + maxEnrichments <= callBudget;
}

function activeMatchesBuy(offer) {
  return offer && offer.status === 'ACTIVE' && offer.decision === 'ACCEPT';
}

async function processPart(arm, target) {
  const spec = ARM_SPECS[arm];
  const targets = TARGETS[arm];
  const part = norm(target.part_number);
  const initialPlan = spec.initialQueries(part);
  const minInitialCalls = initialPlan.length * targets.length;
  if (!budgetAllows(minInitialCalls)) {
    stopReason = 'CALL_CAP_REACHED';
    return false;
  }
  const ledger = createPartLedger(part, { targets, plan: initialPlan });
  const facts = lookupIdentity(identityIndex, part);
  const verifiedReplacements = successorRowsForTarget(facts, part);
  const knownPart = knownPartFor(part, target.models || [], target.part_name_de || target.part_name || '');
  const search = new EbayResumablePartSearch({
    apiClient,
    evidenceRegistry,
    marketplaces: ['EBAY_NL', 'EBAY_DE'],
    searchTargets: targets,
    evaluateBothMarkets: true,
    enrich: true,
    maxEnrichments,
    engine
  });
  const httpBeforePart = { ...apiClient.httpRequests };
  const attempts = [];
  let result;
  try {
    result = await search.searchPart({
      partNumber: part,
      knownPart,
      ledger,
      mode: 'exact',
      maxQueries: initialPlan.length,
      verifiedReplacements
    });
  } catch (error) {
    invocationResults.push({ arm, part_number: part, status: 'ERROR', error: error.message });
    ensureArm(arm).parts += 1;
    acqState.processed_parts[part] = { arm, at: new Date().toISOString(), decision: 'ERROR', calls: 0, active_offers: 0 };
    return true;
  }
  attempts.push({
    phase: 'initial',
    queries: initialPlan,
    calls: ['search', 'get_item', 'get_items'].reduce((sum, key) => sum + ((apiClient.httpRequests[key] || 0) - (httpBeforePart[key] || 0)), 0),
    decision: result.decision || null,
    raw_results: result.summary?.raw_results ?? 0
  });

  const altQueries = spec.altMax > 0
    ? spec.alternativeQueries(part).filter(query => !initialPlan.includes(query)).slice(0, spec.altMax)
    : [];
  if (altQueries.length > 0 && result.decision !== 'ACCEPT' && budgetAllows(altQueries.length * targets.length)) {
    const activeLedger = result.ledger || ledger;
    for (const t of targets) {
      const market = activeLedger.marketplaces?.[t.ledgerKey];
      if (!market) continue;
      if (!Array.isArray(market.planned_queries)) market.planned_queries = [];
      for (const query of altQueries) {
        if (!market.planned_queries.some(entry => entry.query === query)) {
          market.planned_queries.push({ query, status: 'OPEN', attempts: 0 });
        }
      }
    }
    const beforeAlt = { ...apiClient.httpRequests };
    try {
      const second = await search.searchPart({
        partNumber: part,
        knownPart,
        ledger: activeLedger,
        mode: 'alternatives',
        maxQueries: altQueries.length,
        verifiedReplacements
      });
      result = second;
      attempts.push({
        phase: 'alternatives',
        queries: altQueries,
        calls: ['search', 'get_item', 'get_items'].reduce((sum, key) => sum + ((apiClient.httpRequests[key] || 0) - (beforeAlt[key] || 0)), 0),
        decision: second.decision || null,
        raw_results: second.summary?.raw_results ?? 0
      });
    } catch (error) {
      attempts.push({ phase: 'alternatives', queries: altQueries, error: error.message });
    }
  }

  const now = new Date().toISOString();
  const finalLedger = result.ledger || ledger;
  const updated = {
    ...finalLedger,
    source: target.source || `WAVE10Y_FRESH_${arm.toUpperCase().replace(/-/g, '_')}`,
    priority_rank: target.rank ?? target.gsc_priority_rank ?? null,
    catalog_name: target.part_name || catalogByPart.get(part)?.part_name || '',
    catalog_name_de: target.part_name_de || '',
    models: modelsFor(part, target.models || []),
    status: finalLedger.complete ? 'COMPLETED_LIVE' : 'PARTIAL_LIVE',
    complete: finalLedger.complete === true,
    decision: result.decision || null,
    wave10y_stage: arm,
    wave10y_ranking: target.ranking || null,
    wave10y_live_updated_at: now,
    wave10y_live: {
      timestamp: now,
      stage: arm,
      query_plan: [...new Set([...initialPlan, ...altQueries])],
      targets: targets.map(t => t.ledgerKey),
      attempts,
      api_calls_this_attempt: attempts.reduce((sum, row) => sum + (row.calls || 0), 0),
      raw_results: result.summary?.raw_results ?? 0,
      client_passed: result.summary?.client_passed ?? 0,
      client_rejected: result.summary?.client_rejected ?? 0,
      evidence_enriched: result.summary?.evidence_enriched ?? 0,
      evidence_reused: result.summary?.evidence_reused ?? 0,
      errors: result.errors || []
    }
  };
  writeJson(path.join(liveCheckpointDir, `${part}.json`), updated);
  if (ensureArm(arm).parts > 0 && ensureArm(arm).parts % 10 === 0) evidenceRegistry.save();

  const activeCandidates = (updated.candidates?.active || [])
    .filter(activeMatchesBuy)
    .map(offer => ({
      ...offer,
      part_number: part,
      marketplace: offer.marketplace || offer.marketplaceId || null,
      marketplaceId: offer.marketplace || offer.marketplaceId || null,
      decision: 'ACCEPT',
      status: 'ACTIVE',
      source: `WAVE10Y_LIVE_${arm.toUpperCase().replace(/-/g, '_')}`
    }));
  const partCalls = ['search', 'get_item', 'get_items'].reduce((sum, key) => sum + ((apiClient.httpRequests[key] || 0) - (httpBeforePart[key] || 0)), 0);
  const searchCalls = (apiClient.httpRequests.search || 0) - (httpBeforePart.search || 0);
  const enrichCalls = ((apiClient.httpRequests.get_item || 0) - (httpBeforePart.get_item || 0)) + ((apiClient.httpRequests.get_items || 0) - (httpBeforePart.get_items || 0));
  const metrics = ensureArm(arm);
  metrics.parts += 1;
  metrics.calls += partCalls;
  metrics.search_calls += searchCalls;
  metrics.enrich_calls += enrichCalls;
  metrics.active_offers += activeCandidates.length;
  metrics.review_candidates += (updated.candidates?.review || []).length;
  metrics.rejected_candidates += (updated.candidates?.rejected || []).length;
  const decisionKey = result.decision || 'UNKNOWN';
  metrics.outcomes[decisionKey] = (metrics.outcomes[decisionKey] || 0) + 1;
  if (decisionKey === 'NO_LISTING_FOUND') metrics.no_listing_found += 1;

  const priorMarkets = new Set((deliveryMarkets[part] || []).map(m => String(m).toLowerCase()));
  const firstNl = activeCandidates.some(offer => offer.shipping_nl_publishable === true || offer.ships_to_nl === true) && !priorMarkets.has('nl');
  const firstDe = activeCandidates.some(offer => offer.shipping_de_publishable === true || offer.ships_to_de === true) && !priorMarkets.has('de');
  if (activeCandidates.length > 0) {
    metrics.active_parts.push(part);
    metrics.new_unique_parts.push(part);
    if (firstNl) metrics.first_nl_parts.push(part);
    if (firstDe) metrics.first_de_parts.push(part);
  }
  acqState.processed_parts[part] = {
    arm,
    at: now,
    decision: decisionKey,
    calls: partCalls,
    active_offers: activeCandidates.length,
    first_nl: firstNl,
    first_de: firstDe
  };
  acqState.updated_at = now;
  writeJson(STATE_PATH, acqState);

  const row = {
    arm,
    part_number: part,
    status: decisionKey,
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
    review_count: (updated.candidates?.review || []).length,
    rejected_count: (updated.candidates?.rejected || []).length,
    errors: result.errors || []
  };
  invocationResults.push(row);
  console.log(`[wave10y-ebay] ${arm} ${part} calls=${partCalls} active=${activeCandidates.length} status=${decisionKey}${firstNl ? ' firstNL' : ''}${firstDe ? ' firstDE' : ''}`);
  if ((result.errors || []).some(err => /HTTP 429|rate limit|quota/i.test(String(err)))) {
    rateLimited = true;
    stopReason = 'RATE_LIMIT_OR_QUOTA_ERROR';
    return false;
  }
  return true;
}

function helpersRound(value) { return Number(Number(value || 0).toFixed(6)); }
function armYield(metrics) {
  if (!metrics || !metrics.parts || !metrics.calls) return { parts_per_call: 0, parts_per_part: 0 };
  return {
    parts_per_call: helpersRound(metrics.new_unique_parts.length / metrics.calls),
    parts_per_part: helpersRound(metrics.new_unique_parts.length / metrics.parts)
  };
}
function bestScaleArms() {
  const ranked = ARM_ORDER
    .filter(arm => (acqState.arms[arm]?.parts || 0) > 0)
    .map(arm => ({ arm, ...armYield(acqState.arms[arm]), calls: acqState.arms[arm].calls }))
    .filter(row => row.parts_per_call > 0)
    .sort((a, b) => b.parts_per_call - a.parts_per_call || a.calls - b.calls);
  if (ranked.length === 0) return [];
  const best = ranked[0];
  const chosen = [{ ...best, share: 1 }];
  const second = ranked[1];
  if (second && second.parts_per_call >= best.parts_per_call * 0.85) {
    chosen[0].share = 0.7;
    chosen.push({ ...second, share: 0.3 });
  }
  return chosen;
}

// ---------------------------------------------------------------------------
// 1. Optional bounded comparative batch (not repeated when scaling a proven arm).
// ---------------------------------------------------------------------------
const runCompare = (mode === 'auto' || mode === 'compare') && !acqState.comparison_complete;
if (runCompare) {
  for (const arm of ARM_ORDER) {
    if (stopReason || rateLimited) break;
    const spec = ARM_SPECS[arm];
    const parts = pickPartsForArm(arm, spec.compareCount);
    acqState.arms[arm] = ensureArm(arm);
    for (const target of parts) {
      if (stopReason || rateLimited) break;
      if (acqState.processed_parts[target.part_number]) continue;
      const ok = await processPart(arm, target);
      if (!ok) break;
    }
  }
  if (!stopReason || stopReason === 'CALL_CAP_REACHED') {
    acqState.comparison_complete = true;
    acqState.comparison_completed_at = new Date().toISOString();
  }
  writeJson(STATE_PATH, acqState);
}

// ---------------------------------------------------------------------------
// 2. Automatic scaling of the best measured arm(s) in the remaining budget.
// ---------------------------------------------------------------------------
let scaledArms = [];
if (!rateLimited && (mode === 'auto' || mode === 'scale')) {
  const winners = scaleArmsArg.length > 0
    ? scaleArmsArg.map(arm => ({ arm, share: 1 / scaleArmsArg.length }))
    : bestScaleArms();
  scaledArms = winners.map(w => w.arm);
  const scaleStartCalls = callsUsed();
  const totalScaleBudget = Math.max(0, callBudget - scaleStartCalls);
  for (const winner of winners) {
    if (stopReason || rateLimited) break;
    const arm = winner.arm;
    if (!ARM_SPECS[arm] || ARM_SPECS[arm].kind !== 'fresh') continue;
    const metrics = ensureArm(arm);
    const avgCallsPerPart = metrics.parts > 0 ? metrics.calls / metrics.parts : TARGETS[arm].length + 1;
    const armBudget = Math.max(0, Math.floor(totalScaleBudget * winner.share) - maxEnrichments);
    const maxParts = Math.max(0, Math.floor(armBudget / Math.max(1, avgCallsPerPart)));
    let remaining = maxParts;
    let guard = 0;
    while (remaining > 0 && !stopReason && !rateLimited && guard < 5000) {
      guard += 1;
      const next = pickPartsForArm(arm, 1)[0];
      if (!next) break;
      const minCalls = ARM_SPECS[arm].initialQueries(next.part_number).length * TARGETS[arm].length;
      if (!budgetAllows(minCalls)) { stopReason = 'CALL_CAP_REACHED'; break; }
      const ok = await processPart(arm, next);
      remaining -= 1;
      if (!ok) break;
      if (callsUsed() >= callBudget - maxEnrichments) { stopReason = 'CALL_CAP_REACHED'; break; }
    }
  }
}

evidenceRegistry.save();
const quotaAfter = await apiClient.getRateLimitQuota();
writeJson(path.join(outDir, 'quota_after_live.json'), quotaAfter);
const finishedAt = new Date().toISOString();
const invocation = {
  started_at: startTime,
  finished_at: finishedAt,
  mode,
  max_calls: maxCalls,
  call_budget: callBudget,
  stop_reason: stopReason,
  rate_limited: rateLimited,
  calls: {
    total: callsUsed(),
    search: (apiClient.httpRequests.search || 0) - (startHttp.search || 0),
    get_item: (apiClient.httpRequests.get_item || 0) - (startHttp.get_item || 0),
    get_items: (apiClient.httpRequests.get_items || 0) - (startHttp.get_items || 0)
  },
  scaled_arms: scaledArms,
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
  processed_parts: invocationResults.length,
  results: invocationResults
};
acqState.invocations.push({ ...invocation, results: undefined });
writeJson(STATE_PATH, acqState);

const summariseMetrics = metrics => ({
  parts: metrics.parts,
  calls: metrics.calls,
  search_calls: metrics.search_calls,
  enrich_calls: metrics.enrich_calls,
  active_offers: metrics.active_offers,
  usable_candidates: metrics.active_offers,
  new_unique_parts: metrics.new_unique_parts.length,
  new_unique_part_numbers: metrics.new_unique_parts,
  first_nl_links: metrics.first_nl_parts.length,
  first_de_links: metrics.first_de_parts.length,
  first_nl_parts: metrics.first_nl_parts,
  first_de_parts: metrics.first_de_parts,
  review_candidates: metrics.review_candidates,
  rejected_candidates: metrics.rejected_candidates,
  no_listing_found: metrics.no_listing_found,
  outcomes: metrics.outcomes,
  calls_per_new_buy_option: metrics.new_unique_parts.length > 0 ? helpersRound(metrics.calls / metrics.new_unique_parts.length) : null,
  calls_per_new_unique_part: metrics.new_unique_parts.length > 0 ? helpersRound(metrics.calls / metrics.new_unique_parts.length) : null,
  new_unique_parts_per_call: metrics.calls > 0 ? helpersRound(metrics.new_unique_parts.length / metrics.calls) : 0,
  new_unique_parts_per_part: metrics.parts > 0 ? helpersRound(metrics.new_unique_parts.length / metrics.parts) : 0
});
const summary = {
  schema_version: 'wave10y-ebay-acquisition-v1',
  generated_at: finishedAt,
  campaign_id: CAMPAIGN,
  production_snapshot: { generated_at: snapshot.generatedAt || null, buyable_parts: buyable.size, zero_buy_parts: zeroBuy.length },
  quota_policy: { daily_limit: DAILY_LIMIT, safety_reserve: SAFETY_RESERVE, max_batch_budget: MAX_BATCH_BUDGET },
  fresh_pool: planDoc.fresh_pool,
  comparison_complete: acqState.comparison_complete,
  stage_metrics: Object.fromEntries(Object.entries(acqState.arms).map(([arm, metrics]) => [arm, summariseMetrics(metrics)])),
  scale_winner_selection: bestScaleArms(),
  last_invocation: { ...invocation, results: undefined },
  invocations: acqState.invocations,
  processed_parts_total: Object.keys(acqState.processed_parts).length
};
writeJson(path.join(outDir, 'acquisition.json'), summary);
console.log(JSON.stringify({
  out: path.relative(projectRoot, path.join(outDir, 'acquisition.json')),
  comparison_complete: summary.comparison_complete,
  calls: invocation.calls,
  quota_after: invocation.quota_after,
  scaled_arms: scaledArms,
  stop_reason: stopReason,
  stage_metrics: Object.fromEntries(Object.entries(summary.stage_metrics).map(([arm, m]) => [arm, {
    parts: m.parts, calls: m.calls, active_offers: m.active_offers, new_unique_parts: m.new_unique_parts,
    first_nl_links: m.first_nl_links, first_de_links: m.first_de_links,
    calls_per_new_unique_part: m.calls_per_new_unique_part
  }])),
  processed_parts_total: summary.processed_parts_total
}, null, 2));
