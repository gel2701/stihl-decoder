#!/usr/bin/env node
/**
 * scripts/phase123_ebay_acquisition.mjs
 *
 * Phase 123 — destination-aware eBay acquisition for Wave 3 workstock.
 *
 * Reuses the existing infrastructure:
 *  - EbayBrowseApiClient (explicit marketplace + deliveryCountry per query)
 *  - EbayResumablePartSearch with searchTargets (marketplace + delivery country)
 *    and evaluateBothMarkets: one candidate is checked separately for NL and DE.
 *  - EbayHighVolumeEngine dual-market evaluation and existing evidence registry.
 *  - saveEbayOfferStoreStreaming for the run store (add-only).
 *
 * Target choice per workstock group:
 *  - P0 (no country): EBAY_NL:NL, EBAY_NL:DE, EBAY_DE:DE, EBAY_DE:NL
 *  - P1 (NL only):    EBAY_NL:DE, EBAY_DE:DE
 *  - P2 (DE only):    EBAY_NL:NL, EBAY_DE:NL
 *
 * Batches are at most 25 parts and resume from per-part checkpoints.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { EbayResumablePartSearch, buildQueryPlan, createPartLedger } from '../src/affiliate/EbayPlannedSearch.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { saveEbayOfferStoreStreaming, loadEbayStoreSummary } from '../src/affiliate/EbayOfferStore.js';

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
};
const group = String(argValue('group', 'P0')).toUpperCase();
const batchNumber = Math.max(1, Number(argValue('batch', '1')) || 1);
const batchSize = Math.max(1, Math.min(25, Number(argValue('size', '25')) || 25));
const maxEnrichments = Math.max(0, Math.min(2, Number(argValue('max-enrich', '1')) || 0));
const maxNewCalls = Math.max(0, Number(argValue('max-calls', process.env.PHASE123_MAX_CALLS || '320')) || 320);
const reserveCalls = Math.max(0, Number(argValue('reserve', process.env.PHASE123_RESERVE_CALLS || '120')) || 120);
const secondQuery = argValue('second-query', 'false') === 'true';
const resolveProjectPath = value => (path.isAbsolute(value) ? value : path.join(projectRoot, value));
const outDir = path.join(projectRoot, 'output', 'phase123');
const runStorePath = resolveProjectPath(argValue('run-store', path.join('output', 'phase123', 'run_store.json')));
const evidencePath = resolveProjectPath(argValue('evidence-path', path.join('data', 'affiliate', 'ebay_evidence_registry.json')));
const batchDir = path.join(outDir, 'batches');
const checkpointDir = path.join(outDir, 'checkpoints');
fs.mkdirSync(batchDir, { recursive: true });
fs.mkdirSync(checkpointDir, { recursive: true });

if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (process.env.EBAY_EPN_CAMPAIGN_ID !== '5339245312') {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312 for publication.');
  process.exit(2);
}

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
const norm = value => String(value || '').replace(/[^0-9]/g, '');

const workstock = readJson(path.join(outDir, 'commercial_workstock.json'));
if (!workstock || !Array.isArray(workstock.candidates)) {
  console.error('Phase 123 workstock missing.');
  process.exit(2);
}
const allParts = workstock.candidates
  .filter(row => row.phase123_priority === group)
  .sort((a, b) => a.rank - b.rank);
const start = (batchNumber - 1) * batchSize;
const batchParts = allParts.slice(start, start + batchSize);
if (batchParts.length === 0) {
  console.log(JSON.stringify({ group, batch: batchNumber, parts: 0, message: 'NO_PARTS_IN_BATCH' }, null, 2));
  process.exit(0);
}

const snapshot = readJson(path.join(outDir, 'buyable_before.json'));
if (!snapshot) throw new Error('Phase 123 buyable snapshot missing.');
const deliveryMarkets = snapshot.delivery_markets_by_part || {};

const campaignId = process.env.EBAY_EPN_CAMPAIGN_ID;
const apiClient = new EbayBrowseApiClient();
const preflight = apiClient.preflight();
if (!preflight.ready) {
  console.error('eBay preflight not ready:', JSON.stringify(preflight));
  process.exit(2);
}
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

function targetsForGroup(groupCode) {
  if (groupCode === 'P1') {
    return [
      { marketplace: 'EBAY_NL', deliveryCountry: 'DE' },
      { marketplace: 'EBAY_DE', deliveryCountry: 'DE' }
    ];
  }
  if (groupCode === 'P2') {
    return [
      { marketplace: 'EBAY_NL', deliveryCountry: 'NL' },
      { marketplace: 'EBAY_DE', deliveryCountry: 'NL' }
    ];
  }
  return [
    { marketplace: 'EBAY_NL', deliveryCountry: 'NL' },
    { marketplace: 'EBAY_NL', deliveryCountry: 'DE' },
    { marketplace: 'EBAY_DE', deliveryCountry: 'DE' },
    { marketplace: 'EBAY_DE', deliveryCountry: 'NL' }
  ];
}

const quotaBefore = await apiClient.getRateLimitQuota();
const quotaBeforeRemaining = quotaBefore.search_quota?.remaining ?? null;
const effectiveMaxCalls = quotaBeforeRemaining != null
  ? Math.min(maxNewCalls, Math.max(0, quotaBeforeRemaining - reserveCalls))
  : maxNewCalls;
if (effectiveMaxCalls <= 0) {
  console.log(JSON.stringify({
    group,
    batch: batchNumber,
    parts: batchParts.length,
    stopped_reason: 'QUOTA_RESERVE_REACHED',
    quota_remaining_before: quotaBeforeRemaining,
    reserve_calls: reserveCalls
  }, null, 2));
  process.exit(0);
}
const startHttp = { ...apiClient.httpRequests };
const usedCalls = () => (apiClient.httpRequests.search - (startHttp.search || 0))
  + (apiClient.httpRequests.get_item - (startHttp.get_item || 0))
  + (apiClient.httpRequests.get_items - (startHttp.get_items || 0));

// Existing stored NEEDS_EVIDENCE candidates for these parts: reuse offline first.
const needsDoc = readJson(path.join(projectRoot, 'data', 'affiliate', 'needs_evidence_candidates.json'), { items: {} });
const existingByPart = new Map();
for (const item of Object.values(needsDoc.items || {})) {
  const part = norm(item.part_number);
  if (!part) continue;
  if (!existingByPart.has(part)) existingByPart.set(part, []);
  existingByPart.get(part).push(item);
}

const activeOffers = [];
const partResults = [];
let apiCallsThisRun = 0;
let searchCallsThisRun = 0;
let getItemCallsThisRun = 0;
let reusedExistingActive = 0;
let stoppedReason = null;

const targets = targetsForGroup(group);

for (const part of batchParts) {
  const partNumber = norm(part.part_number);
  const checkpointPath = path.join(checkpointDir, `${partNumber}.json`);
  const existingCheckpoint = readJson(checkpointPath);
  const knownPart = {
    part_number: partNumber,
    description: `${part.part_description || ''} ${part.part_name || ''}`.trim(),
    category: part.part_category || '',
    models: Array.isArray(part.compatible_models) ? part.compatible_models : []
  };
  const classification = engine.classifyPart(partNumber, [knownPart]);
  const targetList = targetsForGroup(group);
  const search = new EbayResumablePartSearch({
    apiClient,
    evidenceRegistry,
    marketplaces: ['EBAY_NL', 'EBAY_DE'],
    searchTargets: targetList,
    evaluateBothMarkets: true,
    enrich: true,
    maxEnrichments,
    engine
  });
  const groupLedger = existingCheckpoint && existingCheckpoint.phase123_group === group
    ? existingCheckpoint
    : null;

  // 1. Reuse stored NEEDS_EVIDENCE candidates without any API call.
  const reused = [];
  let reusedPartActive = false;
  for (const stored of existingByPart.get(partNumber) || []) {
    const raw = stored.raw_item || {};
    const itemId = raw.item_id || stored.listing_id;
    const detail = itemId ? evidenceRegistry.get(itemId) : null;
    const item = detail ? { ...raw, item_detail: detail } : raw;
    const verdict = engine.evaluateOffer(item, partNumber, classification, { evaluateBothMarkets: true });
    reused.push({
      item_id: itemId,
      marketplace: stored.marketplace || raw.marketplace || null,
      title: raw.title || stored.title || '',
      decision: verdict.decision,
      first_blocking_step: verdict.first_blocking_step || null,
      reason_codes: verdict.reason_codes || [],
      match_type: verdict.match_type || null,
      evidence_reused_from_registry: Boolean(detail),
      offer: verdict.decision === 'ACCEPT' ? verdict.offer : null
    });
    if (verdict.decision === 'ACCEPT' && verdict.offer) {
      reusedExistingActive += 1;
      reusedPartActive = true;
      activeOffers.push({
        part_number: partNumber,
        marketplace: stored.marketplace || raw.marketplace || null,
        marketplaceId: stored.marketplace || raw.marketplace || null,
        ...verdict.offer,
        match_type: verdict.match_type,
        decision: 'ACCEPT',
        status: 'ACTIVE',
        source: 'PHASE123_REUSED_NEEDS_EVIDENCE',
        commercial_priority: { group, rank: part.rank }
      });
    }
  }

  if (reusedPartActive) {
    partResults.push({
      part_number: partNumber,
      rank: part.rank,
      phase123_priority: group,
      phase123_priority_label: part.phase123_priority_label,
      part_description: part.part_description,
      status: 'ACCEPT',
      source: 'PHASE123_REUSED_NEEDS_EVIDENCE',
      baseline_nl_buyable: (deliveryMarkets[partNumber] || []).includes('nl'),
      baseline_de_buyable: (deliveryMarkets[partNumber] || []).includes('de'),
      reused_existing_candidates: reused,
      api_calls: 0,
      total_calls: 0,
      search_calls: 0,
      get_item_calls: 0,
      raw_results: 0,
      active: 1,
      review: 0,
      rejected: 0,
      active_candidates: activeOffers
        .filter(offer => norm(offer.part_number) === partNumber)
        .map(offer => ({
          marketplace: offer.marketplace,
          item_id: offer.item_id,
          title: offer.title || '',
          match_type: offer.match_type || null,
          shipping_nl_decision: offer.shipping_nl_decision,
          shipping_de_decision: offer.shipping_de_decision,
          shipping_nl_evidence: offer.shipping_nl_evidence,
          shipping_de_evidence: offer.shipping_de_evidence,
          source: 'PHASE123_REUSED_NEEDS_EVIDENCE'
        })),
      review_candidates: [],
      rejected_candidates: []
    });
    continue;
  }

  // 2. Budget guard.
  const minCalls = targetList.length;
  if (usedCalls() + minCalls > effectiveMaxCalls) {
    stoppedReason = 'QUOTA_BUDGET_REACHED';
    partResults.push({
      part_number: partNumber,
      rank: part.rank,
      phase123_priority: group,
      phase123_priority_label: part.phase123_priority_label,
      part_description: part.part_description,
      status: 'DEFERRED_QUOTA',
      reused_existing_candidates: reused,
      api_calls: 0,
      total_calls: 0,
      search_calls: 0,
      get_item_calls: 0,
      active: 0,
      review: 0,
      rejected: 0
    });
    continue;
  }

  const httpBefore = { ...apiClient.httpRequests };
  let result;
  if (groupLedger?.complete === true) {
    result = {
      part_number: partNumber,
      ledger: groupLedger,
      unfinished: false,
      decision: groupLedger.decision || null,
      candidates: groupLedger.candidates || { active: [], review: [], rejected: [] },
      summary: { api_calls: 0, raw_results: 0, active: groupLedger.candidates?.active?.length || 0, needs_evidence: groupLedger.candidates?.review?.length || 0, rejected: groupLedger.candidates?.rejected?.length || 0 },
      errors: [],
      quota: {},
      resumed_from_checkpoint: true
    };
  } else if (groupLedger) {
    result = await search.searchPart({
      partNumber,
      knownPart,
      ledger: groupLedger,
      mode: 'exact',
      maxQueries: 1
    });
    writeJson(checkpointPath, { ...result.ledger, phase123_group: group });
  } else {
    const plan = buildQueryPlan(partNumber, { maxQueries: 1 });
    // Custom ledger keys per destination-aware target.
    const targetLedgers = targetList.map(target => ({
      marketplace: target.marketplace,
      deliveryCountry: target.deliveryCountry,
      ledgerKey: `${target.marketplace}:${target.deliveryCountry}`
    }));
    const ledger = {
      part_number: partNumber,
      phase123_group: group,
      planned_at: new Date().toISOString(),
      plan,
      marketplaces: {},
      candidates: { active: [], review: [], rejected: [] },
      complete: false,
      decision: null
    };
    for (const target of targetLedgers) {
      ledger.marketplaces[target.ledgerKey] = {
        planned_queries: plan.map(query => ({ query, status: 'OPEN', attempts: 0 })),
        answered_queries: [],
        open_queries: plan.length,
        api_calls: 0,
        raw_results: 0,
        client_passed: 0,
        client_rejected: 0,
        client_rejection_reasons: {},
        rejected_items: [],
        items_seen: 0,
        errors: [],
        last_error: null,
        last_attempt_at: null
      };
    }
    result = await search.searchPart({
      partNumber,
      knownPart,
      ledger,
      mode: 'exact',
      maxQueries: 1
    });
    const hasActive = (result.candidates?.active?.length || 0) > 0;
    if (!hasActive && secondQuery && usedCalls() + targetList.length <= effectiveMaxCalls) {
      const fullPlan = buildQueryPlan(partNumber, { maxQueries: 2 });
      const nextQuery = fullPlan.find(query => !result.ledger.plan.includes(query));
      if (nextQuery) {
        result.ledger.plan.push(nextQuery);
        for (const state of Object.values(result.ledger.marketplaces)) {
          if (!state.planned_queries.some(entry => entry.query === nextQuery)) {
            state.planned_queries.push({ query: nextQuery, status: 'OPEN', attempts: 0 });
            state.open_queries = state.planned_queries.filter(entry => entry.status !== 'DONE').length;
          }
        }
        result = await search.searchPart({
          partNumber,
          knownPart,
          ledger: result.ledger,
          mode: 'exact',
          maxQueries: 2
        });
      }
    }
    writeJson(checkpointPath, { ...result.ledger, phase123_group: group });
  }

  const searchCalls = (apiClient.httpRequests.search - (httpBefore.search || 0));
  const getCalls = (apiClient.httpRequests.get_item - (httpBefore.get_item || 0));
  const totalCalls = searchCalls + getCalls;
  searchCallsThisRun += searchCalls;
  getItemCallsThisRun += getCalls;
  apiCallsThisRun += Number(result.summary?.api_calls || 0);

  const activeCandidates = (result.candidates?.active || []).map(offer => ({
    part_number: partNumber,
    marketplace: offer.marketplace || offer.marketplaceId || null,
    marketplaceId: offer.marketplace || offer.marketplaceId || null,
    ...offer,
    title: offer.title || '',
    mpn: offer.mpn || '',
    brand: offer.brand || '',
    seller_name: offer.seller_name || '',
    item_price: offer.item_price ?? offer.price ?? null,
    currency: offer.currency || 'EUR',
    match_type: offer.match_type || null,
    affiliate_url: offer.affiliate_url || offer.itemAffiliateWebUrl || '',
    shipping_nl_decision: offer.shipping_nl_decision,
    shipping_de_decision: offer.shipping_de_decision,
    shipping_nl_evidence: offer.shipping_nl_evidence,
    shipping_de_evidence: offer.shipping_de_evidence,
    ships_to_nl: offer.ships_to_nl === true,
    ships_to_de: offer.ships_to_de === true,
    source: 'PHASE123_EBAY_SEARCH',
    commercial_priority: { group, rank: part.rank }
  }));
  for (const offer of activeCandidates) {
    activeOffers.push({
      ...offer,
      part_number: partNumber,
      marketplace: offer.marketplace || offer.marketplaceId || null,
      marketplaceId: offer.marketplace || offer.marketplaceId || null,
      decision: 'ACCEPT',
      status: 'ACTIVE'
    });
  }

  const review = (result.candidates?.review || []).map(offer => ({
    part_number: partNumber,
    item_id: offer.item_id,
    marketplace: offer.marketplace || offer.marketplaceId || null,
    title: offer.title || '',
    mpn: offer.mpn || '',
    seller_name: offer.seller_name || '',
    match_type: offer.match_type || null,
    first_blocking_step: offer.first_blocking_step || null,
    reason_codes: offer.reason_codes || [],
    evidence_gaps: offer.evidence_gaps || [],
    shipping_nl_decision: offer.shipping_nl_decision,
    shipping_de_decision: offer.shipping_de_decision,
    shipping_nl_evidence: offer.shipping_nl_evidence || null,
    shipping_de_evidence: offer.shipping_de_evidence || null,
    enrichment: offer.enrichment || null
  }));
  const rejected = (result.candidates?.rejected || []).map(offer => ({
    part_number: partNumber,
    item_id: offer.item_id,
    marketplace: offer.marketplace || null,
    title: offer.title || '',
    mpn: offer.mpn || '',
    primary_reason: offer.primary_reason || null,
    reason_codes: offer.reason_codes || []
  }));

  partResults.push({
    part_number: partNumber,
    rank: part.rank,
    phase123_priority: group,
    phase123_priority_label: part.phase123_priority_label,
    part_description: part.part_description,
    status: result.decision || null,
    unfinished: Boolean(result.unfinished),
    resumed_from_checkpoint: Boolean(result.resumed_from_checkpoint),
    baseline_nl_buyable: (deliveryMarkets[partNumber] || []).includes('nl'),
    baseline_de_buyable: (deliveryMarkets[partNumber] || []).includes('de'),
    search_targets: targetList.map(target => `${target.marketplace}:${target.deliveryCountry}`),
    api_calls: Number(result.summary?.api_calls || 0),
    search_calls: searchCalls,
    get_item_calls: getCalls,
    total_calls: totalCalls,
    raw_results: result.summary?.raw_results ?? 0,
    active: activeCandidates.length,
    review: review.length,
    rejected: rejected.length,
    evidence_enriched: result.summary?.evidence_enriched ?? 0,
    evidence_reused: result.summary?.evidence_reused ?? 0,
    active_candidates: activeCandidates,
    review_candidates: review,
    rejected_candidates: rejected,
    reused_existing_candidates: reused,
    errors: result.errors || [],
    quota: result.quota || {}
  });

  console.log(`[phase123] group=${group} batch=${batchNumber} part=${partNumber} decision=${result.decision} active=${activeCandidates.length} review=${review.length} rejected=${rejected.length} calls=${totalCalls} used=${usedCalls()}`);
}

// Persist run store add-only.
let storeWrite = null;
if (activeOffers.length > 0) {
  storeWrite = saveEbayOfferStoreStreaming(runStorePath, activeOffers, { campaignId });
}
const runStoreSummary = loadEbayStoreSummary(runStorePath, { includeRows: false });
evidenceRegistry.save();
const quotaAfter = await apiClient.getRateLimitQuota();
const quotaAfterRemaining = quotaAfter.search_quota?.remaining ?? null;

const batchId = `${group.toLowerCase()}_batch_${String(batchNumber).padStart(2, '0')}`;
const batchDoc = {
  schema_version: 'phase123-ebay-batch-v1',
  phase: '123',
  batch_id: batchId,
  phase123_group: group,
  batch_number: batchNumber,
  batch_size: batchSize,
  generated_at: new Date().toISOString(),
  parts_requested: batchParts.length,
  parts_processed: partResults.length,
  search_calls_this_run: searchCallsThisRun,
  get_item_calls_this_run: getItemCallsThisRun,
  api_calls_this_run: apiCallsThisRun,
  total_calls_this_run: usedCalls(),
  max_new_calls: effectiveMaxCalls,
  reserve_calls: reserveCalls,
  stopped_reason: stoppedReason,
  quota_before: quotaBefore,
  quota_after: quotaAfter,
  quota_remaining_before: quotaBeforeRemaining,
  quota_remaining_after: quotaAfterRemaining,
  reused_existing_active: reusedExistingActive,
  active_offers_this_batch: activeOffers.length,
  active_parts_this_batch: [...new Set(activeOffers.map(o => norm(o.part_number)))].length,
  run_store: {
    path: path.relative(projectRoot, runStorePath),
    active_offers: runStoreSummary.active,
    active_parts: runStoreSummary.activeParts.size,
    write: storeWrite
  },
  part_results: partResults
};
writeJson(path.join(batchDir, `${batchId}.json`), batchDoc);

console.log(JSON.stringify({
  batch_id: batchId,
  group,
  parts: batchParts.length,
  search_calls_this_run: searchCallsThisRun,
  get_item_calls_this_run: getItemCallsThisRun,
  total_calls_this_run: usedCalls(),
  quota_remaining_before: quotaBeforeRemaining,
  quota_remaining_after: quotaAfterRemaining,
  stopped_reason: stoppedReason,
  reused_existing_active: reusedExistingActive,
  active_offers_this_batch: activeOffers.length,
  active_parts_this_batch: batchDoc.active_parts_this_batch,
  run_store_active_offers: runStoreSummary.active,
  run_store_active_parts: runStoreSummary.activeParts.size,
  decisions: partResults.reduce((acc, row) => { const key = row.status || 'UNKNOWN'; acc[key] = (acc[key] || 0) + 1; return acc; }, {})
}, null, 2));
