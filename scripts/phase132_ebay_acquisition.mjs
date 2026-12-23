#!/usr/bin/env node
/**
 * scripts/phase132_ebay_acquisition.mjs
 *
 * Phase 132 — resumable live dual-market eBay acquisition for the
 * selected Priority A (GSC top-500) and Priority D (model-fitment) parts, using
 * only the existing pipeline:
 *  - EbayBrowseApiClient (explicit marketplace + deliveryCountry per query);
 *  - EbayResumablePartSearch with immutable source checkpoints;
 *  - EbayHighVolumeEngine dual-market evaluation and existing evidence registry;
 *  - saveEbayOfferStoreStreaming for the run store (add-only).
 *
 * No candidate is published here. Only ACCEPT candidates go to the run store;
 * the separate import script applies the production-first add-only import.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { EbayResumablePartSearch } from '../src/affiliate/EbayPlannedSearch.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { saveEbayOfferStoreStreaming, loadEbayStoreSummary } from '../src/affiliate/EbayOfferStore.js';

if (fs.existsSync(path.join(projectRoot, '.env'))) {
  process.loadEnvFile(path.join(projectRoot, '.env'));
}

const CAMPAIGN = '5339245312';
const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const eq = args.find(a => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
};

const batchFilter = argValue('batch', null) == null ? null : Math.max(1, Number(argValue('batch')) || 1);
const batchSize = Math.max(1, Math.min(200, Number(argValue('size', '100')) || 100));
const maxEnrichments = Math.max(0, Math.min(3, Number(argValue('max-enrich', '2')) || 0));
const reserveCalls = Math.max(0, Number(argValue('reserve', '120')) || 120);
const maxCalls = Math.max(1, Number(argValue('max-calls', '3600')) || 3600);
const selectionPath = path.resolve(projectRoot, argValue('selection', 'output/phase132/phase132_batch_selection.json'));
const bandsArg = argValue('bands', null);
const allowedBands = bandsArg
  ? new Set(String(bandsArg).split(',').map(value => value.trim().toUpperCase()).filter(Boolean))
  : null;

if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (process.env.EBAY_EPN_CAMPAIGN_ID !== CAMPAIGN) {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312 for publication.');
  process.exit(2);
}

const outDir = path.resolve(projectRoot, argValue('out-dir', 'output/phase132'));
const liveCheckpointDir = path.join(outDir, 'live_checkpoints');
const batchDir = path.join(outDir, 'batches');
const runStorePath = path.join(outDir, 'run_store_search.json');
const evidencePath = path.join(projectRoot, 'data', 'affiliate', 'ebay_evidence_registry.json');
fs.mkdirSync(liveCheckpointDir, { recursive: true });
fs.mkdirSync(batchDir, { recursive: true });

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

const selection = readJson(selectionPath);
if (!selection || !Array.isArray(selection.selected) || selection.selected.length === 0) {
  throw new Error('Phase 132 growth selection missing or empty.');
}
const selectionRows = selection.selected.filter(row => !allowedBands || allowedBands.has(String(row.priority_band || 'A').toUpperCase()));
const selectedByPart = new Map(selectionRows.map((row) => [norm(row.part_number), row]));
const pendingParts = selectionRows.map((row) => norm(row.part_number)).filter(Boolean);
const sourceCheckpointDir = path.resolve(projectRoot, selection.checkpoint_dir || 'output/phase132/checkpoints');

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

const quotaBeforeAll = await apiClient.getRateLimitQuota();
writeJson(path.join(outDir, 'quota_before_acquisition.json'), quotaBeforeAll);
const startHttpAll = { ...apiClient.httpRequests };
const startTime = new Date().toISOString();
const runCalls = () => ({
  search: (apiClient.httpRequests.search || 0) - (startHttpAll.search || 0),
  get_item: (apiClient.httpRequests.get_item || 0) - (startHttpAll.get_item || 0),
  get_items: (apiClient.httpRequests.get_items || 0) - (startHttpAll.get_items || 0),
  total: ((apiClient.httpRequests.search || 0) - (startHttpAll.search || 0))
    + ((apiClient.httpRequests.get_item || 0) - (startHttpAll.get_item || 0))
    + ((apiClient.httpRequests.get_items || 0) - (startHttpAll.get_items || 0))
});

const totalBatches = Math.ceil(pendingParts.length / batchSize);
const batchesToRun = batchFilter
  ? [batchFilter]
  : Array.from({ length: totalBatches }, (_, index) => index + 1);

const batchDocuments = [];
let stopAll = false;

for (const batchNumber of batchesToRun) {
  if (stopAll) break;
  if (batchNumber > totalBatches) continue;
  const start = (batchNumber - 1) * batchSize;
  const batchEntries = pendingParts.slice(start, start + batchSize);
  const batchId = `batch_${String(batchNumber).padStart(2, '0')}`;

  const quotaBefore = await apiClient.getRateLimitQuota();
  const quotaBeforeRemaining = quotaBefore.search_quota?.remaining ?? null;
  const quotaBudget = quotaBeforeRemaining == null || quotaBefore.blocked === true
    ? 0
    : Math.max(0, quotaBeforeRemaining - reserveCalls);
  const callBudget = Math.max(0, maxCalls - runCalls().total);
  const usableBatchBudget = Math.min(quotaBudget, callBudget);

  if (usableBatchBudget <= 0) {
    const batchDoc = {
      schema_version: 'phase132-live-batch-v1',
      phase: '132',
      batch_id: batchId,
      batch_number: batchNumber,
      batch_size: batchSize,
      generated_at: new Date().toISOString(),
      parts_requested: batchEntries.length,
      parts_processed: 0,
      stopped_reason: quotaBudget <= 0 ? 'QUOTA_RESERVE_REACHED' : 'CALL_CAP_REACHED',
      quota_before: quotaBefore,
      quota_remaining_before: quotaBeforeRemaining,
      reserve_calls: reserveCalls,
      usable_batch_budget: 0,
      part_results: []
    };
    writeJson(path.join(batchDir, `${batchId}.json`), batchDoc);
    batchDocuments.push({ batch_id: batchId, parts_processed: 0, stopped_reason: batchDoc.stopped_reason });
    stopAll = true;
    break;
  }

  const startBatchHttp = { ...apiClient.httpRequests };
  const usedBatchCalls = () => ((apiClient.httpRequests.search || 0) - (startBatchHttp.search || 0))
    + ((apiClient.httpRequests.get_item || 0) - (startBatchHttp.get_item || 0))
    + ((apiClient.httpRequests.get_items || 0) - (startBatchHttp.get_items || 0));

  const partResults = [];
  let stoppedReason = null;
  let processed = 0;
  let skippedComplete = 0;

  for (const part of batchEntries) {
    const sourcePath = path.join(sourceCheckpointDir, `${part}.json`);
    const livePath = path.join(liveCheckpointDir, `${part}.json`);
    const sourceCheckpoint = readJson(sourcePath);
    const liveCheckpoint = readJson(livePath);
    const checkpoint = liveCheckpoint || sourceCheckpoint;
    if (!checkpoint) {
      partResults.push({ part_number: part, status: 'CHECKPOINT_MISSING', api_calls: 0 });
      continue;
    }
    if (checkpoint.complete === true) {
      skippedComplete += 1;
      partResults.push({
        part_number: part,
        phase130_rank: checkpoint.phase130_rank ?? checkpoint.phase129_rank ?? null,
        priority_band: checkpoint.phase130_priority_band ?? null,
        status: checkpoint.decision || null,
        checkpoint_status: checkpoint.status || null,
        skipped: 'CHECKPOINT_ALREADY_COMPLETE',
        api_calls: 0
      });
      continue;
    }

    const targets = Object.keys(checkpoint.marketplaces || {}).map((key) => {
      const [marketplace, deliveryCountry] = String(key).split(':');
      return { marketplace, deliveryCountry: deliveryCountry || null, ledgerKey: key };
    });
    const openQueries = Object.values(checkpoint.marketplaces || {}).reduce((sum, state) => (
      sum + (Array.isArray(state.planned_queries)
        ? state.planned_queries.filter(entry => entry.status !== 'DONE').length
        : 0)
    ), 0);
    const estimatedPartCalls = openQueries + maxEnrichments;
    if (usedBatchCalls() + estimatedPartCalls > usableBatchBudget) {
      stoppedReason = 'QUOTA_BUDGET_REACHED';
      partResults.push({
        part_number: part,
        phase130_rank: checkpoint.phase130_rank ?? checkpoint.phase129_rank ?? null,
        priority_band: checkpoint.phase130_priority_band ?? null,
        status: 'DEFERRED_QUOTA',
        checkpoint_status: checkpoint.status || null,
        api_calls: 0
      });
      break;
    }

    const selectionRow = selectedByPart.get(part) || {};
    const knownPart = {
      part_number: part,
      description: `${selectionRow.checkpoint_parts?.description || selectionRow.part_name || ''}`.trim(),
      category: selectionRow.checkpoint_parts?.category || '',
      models: Array.isArray(selectionRow.checkpoint_parts?.models) ? selectionRow.checkpoint_parts.models : []
    };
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
    let result;
    try {
      result = await search.searchPart({
        partNumber: part,
        knownPart,
        ledger: checkpoint,
        mode: 'exact',
        maxQueries: 1
      });
    } catch (error) {
      partResults.push({
        part_number: part,
        phase130_rank: checkpoint.phase130_rank ?? checkpoint.phase129_rank ?? null,
        priority_band: checkpoint.phase130_priority_band ?? null,
        status: 'ERROR',
        error: error.message,
        api_calls: 0
      });
      console.error(`[phase132-live] ${batchId} ${part} ERROR ${error.message}`);
      continue;
    }
    const searchCalls = (apiClient.httpRequests.search || 0) - (httpBeforePart.search || 0);
    const getItemCalls = ((apiClient.httpRequests.get_item || 0) - (httpBeforePart.get_item || 0))
      + ((apiClient.httpRequests.get_items || 0) - (httpBeforePart.get_items || 0));
    const totalCalls = searchCalls + getItemCalls;

    const now = new Date().toISOString();
    const updatedCheckpoint = {
      ...checkpoint,
      ...result.ledger,
      phase130_rank: checkpoint.phase130_rank ?? checkpoint.phase129_rank ?? sourceCheckpoint?.phase130_rank ?? sourceCheckpoint?.phase129_rank ?? null,
      phase130_impressions: checkpoint.phase130_impressions ?? checkpoint.phase129_impressions ?? sourceCheckpoint?.phase130_impressions ?? sourceCheckpoint?.phase129_impressions ?? null,
      phase130_clicks: checkpoint.phase130_clicks ?? checkpoint.phase129_clicks ?? sourceCheckpoint?.phase130_clicks ?? sourceCheckpoint?.phase129_clicks ?? null,
      phase130_rationale: checkpoint.phase130_rationale ?? checkpoint.phase129_rationale ?? sourceCheckpoint?.phase130_rationale ?? sourceCheckpoint?.phase129_rationale ?? null,
      phase130_priority_band: checkpoint.phase130_priority_band ?? sourceCheckpoint?.phase130_priority_band ?? null,
      phase130_focus_model: checkpoint.phase130_focus_model ?? sourceCheckpoint?.phase130_focus_model ?? null,
      planned_at: checkpoint.planned_at ?? sourceCheckpoint?.planned_at ?? null,
      status: result.ledger.complete ? 'COMPLETED_LIVE' : 'PARTIAL_LIVE',
      complete: result.ledger.complete === true,
      decision: result.decision || null,
      phase130_batch_id: batchId,
      phase130_live_updated_at: now,
      phase130_live: {
        timestamp: now,
        batch_id: batchId,
        api_calls_this_attempt: Number(result.summary?.api_calls || 0),
        search_calls: searchCalls,
        get_item_calls: getItemCalls,
        total_calls: totalCalls,
        raw_results: result.summary?.raw_results ?? 0,
        client_passed: result.summary?.client_passed ?? 0,
        client_rejected: result.summary?.client_rejected ?? 0,
        evidence_enriched: result.summary?.evidence_enriched ?? 0,
        evidence_reused: result.summary?.evidence_reused ?? 0,
        errors: result.errors || []
      }
    };
    writeJson(livePath, updatedCheckpoint);
    evidenceRegistry.save();

    const activeCandidates = (updatedCheckpoint.candidates?.active || []).map((offer) => ({
      ...offer,
      part_number: part,
      marketplace: offer.marketplace || offer.marketplaceId || null,
      marketplaceId: offer.marketplace || offer.marketplaceId || null,
      decision: 'ACCEPT',
      status: 'ACTIVE',
      source: 'PHASE130_LIVE_CHECKPOINT',
      commercial_priority: {
        gsc_rank: updatedCheckpoint.phase130_rank ?? null,
        gsc_impressions: updatedCheckpoint.phase130_impressions ?? null
      }
    }));
    if (activeCandidates.length > 0) {
      saveEbayOfferStoreStreaming(runStorePath, activeCandidates, { campaignId: CAMPAIGN });
    }

    const review = (result.candidates?.review || []).map((offer) => ({
      item_id: offer.item_id,
      marketplace: offer.marketplace || offer.marketplaceId || null,
      title: offer.title || '',
      match_type: offer.match_type || null,
      first_blocking_step: offer.first_blocking_step || null,
      reason_codes: offer.reason_codes || [],
      evidence_gaps: offer.evidence_gaps || [],
      shipping_nl_decision: offer.shipping_nl_decision || null,
      shipping_de_decision: offer.shipping_de_decision || null,
      enrichment: offer.enrichment || null
    }));
    const rejectedCount = (result.candidates?.rejected || []).length;
    const rateLimited = (result.errors || []).some(error => /HTTP 429|rate.?limit/i.test(String(error || '')));
    if (rateLimited) stoppedReason = 'EBAY_RATE_LIMITED';
    partResults.push({
      part_number: part,
      phase130_rank: updatedCheckpoint.phase130_rank ?? null,
      phase130_impressions: updatedCheckpoint.phase130_impressions ?? null,
      priority_band: updatedCheckpoint.phase130_priority_band ?? null,
      status: result.decision || null,
      checkpoint_status: updatedCheckpoint.status,
      complete: updatedCheckpoint.complete,
      api_calls: totalCalls,
      search_calls: searchCalls,
      get_item_calls: getItemCalls,
      raw_results: result.summary?.raw_results ?? 0,
      evidence_enriched: result.summary?.evidence_enriched ?? 0,
      evidence_reused: result.summary?.evidence_reused ?? 0,
      active_candidates: activeCandidates,
      review_candidates: review,
      rejected_count: rejectedCount,
      errors: result.errors || []
    });
    processed += 1;
    console.log(`[phase132-live] ${batchId} part=${part} band=${updatedCheckpoint.phase130_priority_band || '-'} rank=${updatedCheckpoint.phase130_rank ?? '-'} decision=${result.decision} active=${activeCandidates.length} review=${review.length} rejected=${rejectedCount} calls=${totalCalls} used=${usedBatchCalls()} run=${runCalls().total}`);
    if (rateLimited) {
      console.error(`[phase132-live] ${batchId} ${part} RATE_LIMITED — stopping before the next part`);
      break;
    }
  }

  const runStoreSummary = loadEbayStoreSummary(runStorePath, { includeRows: false });
  const quotaAfter = await apiClient.getRateLimitQuota();
  const batchDoc = {
    schema_version: 'phase131-live-batch-v1',
    phase: '131',
    batch_id: batchId,
    batch_number: batchNumber,
    batch_size: batchSize,
    generated_at: new Date().toISOString(),
    parts_requested: batchEntries.length,
    parts_processed: processed,
    skipped_complete: skippedComplete,
    stopped_reason: stoppedReason,
    quota_before: quotaBefore,
    quota_after: quotaAfter,
    quota_remaining_before: quotaBeforeRemaining,
    quota_remaining_after: quotaAfter.search_quota?.remaining ?? null,
    reserve_calls: reserveCalls,
    max_calls_this_invocation: maxCalls,
    usable_batch_budget: usableBatchBudget,
    calls_this_batch: usedBatchCalls(),
    decisions: partResults.reduce((acc, row) => {
      const key = row.status || 'UNKNOWN';
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {}),
    run_store: {
      path: path.relative(projectRoot, runStorePath),
      active_offers: runStoreSummary.active,
      active_parts: runStoreSummary.activeParts.size
    },
    part_results: partResults
  };
  writeJson(path.join(batchDir, `${batchId}.json`), batchDoc);
  batchDocuments.push({
    batch_id: batchId,
    parts_requested: batchEntries.length,
    parts_processed: processed,
    skipped_complete: skippedComplete,
    stopped_reason: stoppedReason,
    calls_this_batch: usedBatchCalls(),
    quota_remaining_after: quotaAfter.search_quota?.remaining ?? null,
    decisions: batchDoc.decisions
  });
  const remainingAfterBatch = quotaAfter.search_quota?.remaining ?? null;
  if (quotaAfter.blocked === true || (remainingAfterBatch != null && remainingAfterBatch <= reserveCalls)) {
    stopAll = true;
    break;
  }
  if (stoppedReason) {
    stopAll = true;
    break;
  }
}

const quotaAfterAll = await apiClient.getRateLimitQuota();
writeJson(path.join(outDir, 'quota_after_acquisition.json'), quotaAfterAll);

// Summarize every selected part from the live checkpoints (complete or open).
const partSummary = [];
const decisionCounts = {};
let activeOffersCount = 0;
let reviewCandidatesCount = 0;
let rejectedCandidatesCount = 0;
let openCheckpoints = 0;
let completedCheckpoints = 0;
for (const part of pendingParts) {
  const live = readJson(path.join(liveCheckpointDir, `${part}.json`));
  const source = readJson(path.join(sourceCheckpointDir, `${part}.json`));
  const cp = live || source || {};
  const decision = cp.decision || 'NOT_RUN';
  decisionCounts[decision] = (decisionCounts[decision] || 0) + 1;
  if (cp.complete === true && live) completedCheckpoints += 1;
  if (cp.complete !== true) openCheckpoints += 1;
  const active = cp.candidates?.active || [];
  const review = cp.candidates?.review || [];
  const rejected = cp.candidates?.rejected || [];
  activeOffersCount += active.length;
  reviewCandidatesCount += review.length;
  rejectedCandidatesCount += rejected.length;
  partSummary.push({
    part_number: part,
    phase130_rank: cp.phase130_rank ?? cp.phase129_rank ?? null,
    phase130_impressions: cp.phase130_impressions ?? cp.phase129_impressions ?? null,
    priority_band: cp.phase130_priority_band ?? null,
    decision,
    status: cp.status || null,
    complete: cp.complete === true,
    live_updated_at: cp.phase129_live_updated_at || null,
    active: active.length,
    review: review.length,
    rejected: rejected.length,
    active_offers: active.map((offer) => ({
      part_number: part,
      marketplace: offer.marketplace || offer.marketplaceId || null,
      item_id: offer.item_id || offer.itemId || null,
      title: offer.title || '',
      match_type: offer.match_type || null,
      mpn: offer.mpn || null,
      price: offer.price ?? offer.item_price ?? null,
      ships_to_nl: offer.ships_to_nl === true,
      ships_to_de: offer.ships_to_de === true
    }))
  });
}

const runStoreSummary = loadEbayStoreSummary(runStorePath, { includeRows: false });
const output = {
  schema_version: 'phase132-live-acquisition-v1',
  phase: '132',
  generated_at: new Date().toISOString(),
  started_at: startTime,
  finished_at: new Date().toISOString(),
  campaign_id: CAMPAIGN,
  selection: path.relative(projectRoot, selectionPath),
  max_enrichments_per_part: maxEnrichments,
  max_calls_this_invocation: maxCalls,
  reserve_calls: reserveCalls,
  calls_this_invocation: runCalls(),
  quota_before: quotaBeforeAll,
  quota_after: quotaAfterAll,
  selected_count: pendingParts.length,
  completed_checkpoints: completedCheckpoints,
  open_checkpoints: openCheckpoints,
  decision_counts: decisionCounts,
  active_offers_count: activeOffersCount,
  review_candidates_count: reviewCandidatesCount,
  rejected_candidates_count: rejectedCandidatesCount,
  run_store: {
    path: path.relative(projectRoot, runStorePath),
    active_offers: runStoreSummary.active,
    active_parts: runStoreSummary.activeParts.size
  },
  parts: partSummary,
  batches_run: batchDocuments
};
writeJson(path.join(outDir, 'ebay_acquisition.json'), output);
console.log(JSON.stringify({
  out: 'output/phase132/ebay_acquisition.json',
  calls_this_invocation: output.calls_this_invocation,
  quota_remaining_before: quotaBeforeAll.search_quota?.remaining ?? null,
  quota_remaining_after: quotaAfterAll.search_quota?.remaining ?? null,
  completed_checkpoints: completedCheckpoints,
  open_checkpoints: openCheckpoints,
  decision_counts: decisionCounts,
  active_offers_count: activeOffersCount,
  review_candidates_count: reviewCandidatesCount,
  rejected_candidates_count: rejectedCandidatesCount,
  run_store: output.run_store,
  batches_run: output.batches_run
}, null, 2));
