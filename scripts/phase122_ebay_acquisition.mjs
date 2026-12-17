#!/usr/bin/env node
/**
 * scripts/phase122_ebay_acquisition.mjs
 *
 * Phase 122 — bounded eBay acquisition for the new 500-part workstock.
 *
 * Reuses the existing infrastructure only:
 *  - EbayBrowseApiClient (OAuth, deliveryCountry:NL, EPN campaign URL)
 *  - EbayResumablePartSearch (planned queries, per-part checkpoints, getItem
 *    enrichment via EbayEvidenceRegistry)
 *  - EbayHighVolumeEngine.evaluateOffer() / OfferEvidenceMatcher / shipping rules
 *  - saveEbayOfferStoreStreaming() for the run store
 *
 * Efficiency: the first exact query is run on both marketplaces. Only when it
 * does not produce an ACCEPT candidate is the second exact query added and
 * executed. A part with an ACCEPT candidate therefore costs 2 search calls
 * instead of 6. The matching and safety rules are unchanged.
 *
 * Usage:
 *   EBAY_ENABLED=true node scripts/phase122_ebay_acquisition.mjs --batch 1
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { EbayResumablePartSearch, buildQueryPlan } from '../src/affiliate/EbayPlannedSearch.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { saveEbayOfferStoreStreaming, loadEbayStoreSummary } from '../src/affiliate/EbayOfferStore.js';

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
};
const batchNumber = Math.max(1, Number(argValue('batch', '1')) || 1);
const batchSize = Math.max(1, Math.min(25, Number(argValue('size', '25')) || 25));
const maxEnrichments = Math.max(0, Math.min(2, Number(argValue('max-enrich', '1')) || 0));
const maxNewCalls = Math.max(0, Number(argValue('max-calls', process.env.PHASE122_MAX_CALLS || '2400')) || 2400);
const reserveCalls = Math.max(0, Number(argValue('reserve', process.env.PHASE122_RESERVE_CALLS || '400')) || 400);
const resolveProjectPath = value => (path.isAbsolute(value) ? value : path.join(projectRoot, value));
const runStorePath = resolveProjectPath(argValue('run-store', path.join('output', 'phase122', 'run_store.json')));
const evidencePath = resolveProjectPath(argValue('evidence-path', path.join('data', 'affiliate', 'ebay_evidence_registry.json')));

if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (process.env.EBAY_EPN_CAMPAIGN_ID !== '5339245312') {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312 for publication.');
  process.exit(2);
}

const outDir = path.join(projectRoot, 'output', 'phase122');
const batchDir = path.join(outDir, 'batches');
const checkpointDir = path.join(outDir, 'checkpoints');
fs.mkdirSync(batchDir, { recursive: true });
fs.mkdirSync(checkpointDir, { recursive: true });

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
  console.error('Phase 122 workstock missing.');
  process.exit(2);
}
const allParts = [...workstock.candidates].sort((a, b) => a.rank - b.rank);
const start = (batchNumber - 1) * batchSize;
const batchParts = allParts.slice(start, start + batchSize);
if (batchParts.length === 0) {
  console.log(JSON.stringify({ batch: batchNumber, parts: 0, message: 'NO_PARTS_IN_BATCH' }, null, 2));
  process.exit(0);
}

const snapshot = readJson(path.join(outDir, 'buyable_before.json'));
if (!snapshot) throw new Error('Phase 122 buyable snapshot missing.');
const productionBuyable = new Set((snapshot.buyable_part_numbers || []).map(norm).filter(Boolean));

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
const search = new EbayResumablePartSearch({
  apiClient,
  evidenceRegistry,
  marketplaces: ['EBAY_NL', 'EBAY_DE'],
  enrich: true,
  maxEnrichments,
  engine
});

const quotaBefore = await apiClient.getRateLimitQuota();
const quotaBeforeRemaining = quotaBefore.search_quota?.remaining ?? null;
const effectiveMaxCalls = quotaBeforeRemaining != null
  ? Math.min(maxNewCalls, Math.max(0, quotaBeforeRemaining - reserveCalls))
  : maxNewCalls;
if (effectiveMaxCalls <= 0) {
  console.log(JSON.stringify({
    batch: batchNumber,
    parts: batchParts.length,
    stopped_reason: 'QUOTA_RESERVE_REACHED',
    quota_remaining_before: quotaBeforeRemaining,
    reserve_calls: reserveCalls
  }, null, 2));
  process.exit(0);
}
const startHttp = { ...apiClient.httpRequests };
const usedCalls = () => (apiClient.httpRequests.search - startHttp.search)
  + (apiClient.httpRequests.get_item - startHttp.get_item)
  + (apiClient.httpRequests.get_items - startHttp.get_items);

// Existing stored NEEDS_EVIDENCE candidates for these parts: reuse first.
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
let reusedExistingCandidates = 0;
let reusedExistingActive = 0;
let stoppedReason = null;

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

  // 1. Reuse stored NEEDS_EVIDENCE candidates without any API call.
  const reused = [];
  for (const stored of existingByPart.get(partNumber) || []) {
    const raw = stored.raw_item || {};
    const itemId = raw.item_id || stored.listing_id;
    const detail = itemId ? evidenceRegistry.get(itemId) : null;
    const item = detail ? { ...raw, item_detail: detail } : raw;
    const verdict = engine.evaluateOffer(item, partNumber, classification);
    reusedExistingCandidates += 1;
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
      activeOffers.push({
        part_number: partNumber,
        marketplace: stored.marketplace || raw.marketplace || null,
        marketplaceId: stored.marketplace || raw.marketplace || null,
        ...verdict.offer,
        match_type: verdict.match_type,
        decision: 'ACCEPT',
        status: 'ACTIVE',
        source: 'PHASE122_REUSED_NEEDS_EVIDENCE'
      });
    }
  }

  // 2. If production already has a direct link, do not spend API calls.
  if (productionBuyable.has(partNumber)) {
    partResults.push({
      part_number: partNumber,
      rank: part.rank,
      phase122_category: part.phase122_category,
      status: 'ALREADY_BUYABLE_IN_PRODUCTION',
      production_marketplaces: snapshot.marketplace_by_part?.[partNumber] || [],
      reused_existing_candidates: reused,
      api_calls: 0,
      active: 0,
      review: 0,
      rejected: 0
    });
    continue;
  }

  // 3. If reused evidence already produced an ACCEPT, no search is needed.
  if (reusedExistingActive > 0 && activeOffers.some(offer => norm(offer.part_number) === partNumber)) {
    partResults.push({
      part_number: partNumber,
      rank: part.rank,
      phase122_category: part.phase122_category,
      status: 'ACCEPT',
      source: 'PHASE122_REUSED_NEEDS_EVIDENCE',
      reused_existing_candidates: reused,
      api_calls: 0,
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
          source: 'PHASE122_REUSED_NEEDS_EVIDENCE'
        })),
      review_candidates: [],
      rejected_candidates: []
    });
    continue;
  }

  // 4. Budget guard: stop before starting a part that could exceed the budget.
  if (usedCalls() + 6 > effectiveMaxCalls) {
    stoppedReason = 'QUOTA_BUDGET_REACHED';
    partResults.push({
      part_number: partNumber,
      rank: part.rank,
      phase122_category: part.phase122_category,
      status: 'DEFERRED_QUOTA',
      reused_existing_candidates: reused,
      api_calls: 0,
      active: 0,
      review: 0,
      rejected: 0
    });
    continue;
  }

  // 5. Resume or run the adaptive exact-part search on both marketplaces.
  let result;
  if (existingCheckpoint?.complete === true) {
    result = {
      part_number: partNumber,
      ledger: existingCheckpoint,
      unfinished: false,
      decision: existingCheckpoint.decision || null,
      candidates: existingCheckpoint.candidates || { active: [], review: [], rejected: [] },
      summary: {
        api_calls: 0,
        raw_results: 0,
        active: existingCheckpoint.candidates?.active?.length || 0,
        needs_evidence: existingCheckpoint.candidates?.review?.length || 0,
        rejected: existingCheckpoint.candidates?.rejected?.length || 0,
        evidence_enriched: 0,
        evidence_reused: 0
      },
      errors: [],
      quota: {},
      resumed_from_checkpoint: true
    };
  } else if (existingCheckpoint) {
    result = await search.searchPart({
      partNumber,
      knownPart,
      ledger: existingCheckpoint,
      mode: 'exact',
      maxQueries: 2
    });
    writeJson(checkpointPath, result.ledger);
  } else {
    // First exact query only: formatted part number on both marketplaces.
    const firstPlan = buildQueryPlan(partNumber, { maxQueries: 1 });
    const ledger = {
      part_number: partNumber,
      planned_at: new Date().toISOString(),
      plan: firstPlan,
      marketplaces: {},
      candidates: { active: [], review: [], rejected: [] },
      complete: false,
      decision: null
    };
    for (const marketplace of ['EBAY_NL', 'EBAY_DE']) {
      ledger.marketplaces[marketplace] = {
        planned_queries: firstPlan.map(query => ({ query, status: 'OPEN', attempts: 0 })),
        answered_queries: [],
        open_queries: firstPlan.length,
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
    if (!hasActive) {
      if (usedCalls() + 4 <= effectiveMaxCalls) {
        // Second exact query only when the first did not produce an ACCEPT.
        const fullPlan = buildQueryPlan(partNumber, { maxQueries: 2 });
        const secondQuery = fullPlan.find(query => !result.ledger.plan.includes(query));
        if (secondQuery) {
          result.ledger.plan.push(secondQuery);
          for (const marketplace of ['EBAY_NL', 'EBAY_DE']) {
            const state = result.ledger.marketplaces[marketplace];
            if (!state.planned_queries.some(entry => entry.query === secondQuery)) {
              state.planned_queries.push({ query: secondQuery, status: 'OPEN', attempts: 0 });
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
      } else {
        result.ledger.complete = false;
        result.ledger.decision = 'UNFINISHED';
        stoppedReason = 'QUOTA_BUDGET_REACHED';
      }
    }
    writeJson(checkpointPath, result.ledger);
  }

  const calls = Number(result.summary?.api_calls || 0);
  apiCallsThisRun += calls;

  const active = (result.candidates?.active || []).map(offer => ({
    part_number: partNumber,
    marketplace: offer.marketplace || offer.marketplaceId || null,
    item_id: offer.item_id,
    title: offer.title || '',
    mpn: offer.mpn || '',
    brand: offer.brand || '',
    seller_name: offer.seller_name || '',
    item_price: offer.item_price ?? offer.price ?? null,
    currency: offer.currency || 'EUR',
    match_type: offer.match_type || null,
    affiliate_url: offer.affiliate_url || offer.itemAffiliateWebUrl || '',
    shipping_status: offer.shipping_status || null,
    ships_to_nl: offer.ships_to_nl === true,
    source: 'PHASE122_EBAY_SEARCH'
  }));
  for (const offer of result.candidates?.active || []) {
    activeOffers.push({
      part_number: partNumber,
      marketplace: offer.marketplace || offer.marketplaceId || null,
      marketplaceId: offer.marketplace || offer.marketplaceId || null,
      ...offer,
      match_type: offer.match_type,
      decision: 'ACCEPT',
      status: 'ACTIVE',
      source: 'PHASE122_EBAY_SEARCH'
    });
  }

  const review = (result.candidates?.review || []).map(offer => ({
    item_id: offer.item_id,
    marketplace: offer.marketplace || offer.marketplaceId || null,
    title: offer.title || '',
    mpn: offer.mpn || '',
    seller_name: offer.seller_name || '',
    match_type: offer.match_type || null,
    first_blocking_step: offer.first_blocking_step || null,
    reason_codes: offer.reason_codes || [],
    evidence_gaps: offer.evidence_gaps || [],
    enrichment: offer.enrichment || null
  }));
  const rejected = (result.candidates?.rejected || []).map(offer => ({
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
    phase122_category: part.phase122_category,
    part_description: part.part_description,
    status: result.decision || null,
    unfinished: Boolean(result.unfinished),
    resumed_from_checkpoint: Boolean(result.resumed_from_checkpoint),
    api_calls: calls,
    raw_results: result.summary?.raw_results ?? 0,
    active: active.length,
    review: review.length,
    rejected: rejected.length,
    evidence_enriched: result.summary?.evidence_enriched ?? 0,
    evidence_reused: result.summary?.evidence_reused ?? 0,
    active_candidates: active,
    review_candidates: review,
    rejected_candidates: rejected,
    reused_existing_candidates: reused,
    errors: result.errors || [],
    quota: result.quota || {}
  });

  console.log(`[phase122] batch=${batchNumber} part=${partNumber} decision=${result.decision} active=${active.length} review=${review.length} rejected=${rejected.length} calls=${calls} used=${usedCalls()}`);
}

// Persist the run store add-only; existing run-store records are preserved.
let storeWrite = null;
if (activeOffers.length > 0) {
  storeWrite = saveEbayOfferStoreStreaming(runStorePath, activeOffers, { campaignId });
}
const runStoreSummary = loadEbayStoreSummary(runStorePath, { includeRows: false });
evidenceRegistry.save();
const quotaAfter = await apiClient.getRateLimitQuota();
const quotaAfterRemaining = quotaAfter.search_quota?.remaining ?? null;

const batchId = `batch_${String(batchNumber).padStart(2, '0')}`;
const batchDoc = {
  schema_version: 'phase122-ebay-batch-v1',
  phase: '122',
  batch_id: batchId,
  batch_number: batchNumber,
  batch_size: batchSize,
  generated_at: new Date().toISOString(),
  parts_requested: batchParts.length,
  parts_processed: partResults.length,
  api_calls_this_run: apiCallsThisRun,
  api_http_requests: apiClient.httpRequests,
  used_calls_this_run: usedCalls(),
  max_new_calls: effectiveMaxCalls,
  reserve_calls: reserveCalls,
  stopped_reason: stoppedReason,
  quota_before: quotaBefore,
  quota_after: quotaAfter,
  quota_remaining_before: quotaBeforeRemaining,
  quota_remaining_after: quotaAfterRemaining,
  reused_existing_candidates: reusedExistingCandidates,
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
  parts: batchParts.length,
  api_calls_this_run: apiCallsThisRun,
  used_calls_this_run: usedCalls(),
  quota_remaining_before: quotaBeforeRemaining,
  quota_remaining_after: quotaAfterRemaining,
  stopped_reason: stoppedReason,
  reused_existing_candidates: reusedExistingCandidates,
  reused_existing_active: reusedExistingActive,
  active_offers_this_batch: activeOffers.length,
  active_parts_this_batch: batchDoc.active_parts_this_batch,
  run_store_active_offers: runStoreSummary.active,
  run_store_active_parts: runStoreSummary.activeParts.size,
  decisions: partResults.reduce((acc, row) => { const key = row.status || 'UNKNOWN'; acc[key] = (acc[key] || 0) + 1; return acc; }, {})
}, null, 2));
