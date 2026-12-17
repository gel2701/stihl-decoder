#!/usr/bin/env node
/**
 * scripts/phase124_resume_live.mjs
 *
 * Phase 124 — live resumption of the 541 remaining Phase 123 workstock parts
 * from the saved Phase 124 resume checkpoints, in batches of at most 25.
 *
 * Reuses only the existing infrastructure:
 *  - EbayBrowseApiClient (explicit marketplace + deliveryCountry per query)
 *  - EbayResumablePartSearch with the saved per-part/per-destination ledger
 *  - EbayHighVolumeEngine dual-market evaluation and existing evidence registry
 *  - saveEbayOfferStoreStreaming for the run store (add-only)
 *
 * The saved checkpoints in output/phase124/checkpoints are the immutable input.
 * Updated live checkpoints are written to output/phase124/live/checkpoints.
 *
 * Quota gate: every batch measures the live Browse quota first. No live call is
 * made when the remaining search quota is unknown or at/below the 120 reserve.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { EbayResumablePartSearch } from '../src/affiliate/EbayPlannedSearch.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { saveEbayOfferStoreStreaming, loadEbayStoreSummary } from '../src/affiliate/EbayOfferStore.js';

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
};
const batchFilter = argValue('batch', null) == null ? null : Math.max(1, Number(argValue('batch')) || 1);
const batchSize = Math.max(1, Math.min(25, Number(argValue('size', '25')) || 25));
const maxEnrichments = Math.max(0, Math.min(2, Number(argValue('max-enrich', '1')) || 0));
const reserveCalls = Math.max(0, Number(argValue('reserve', '120')) || 120);
const CAMPAIGN = '5339245312';

if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (process.env.EBAY_EPN_CAMPAIGN_ID !== CAMPAIGN) {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312 for publication.');
  process.exit(2);
}

const outDir = path.join(projectRoot, 'output', 'phase124');
const liveDir = path.join(outDir, 'live');
const batchDir = path.join(liveDir, 'batches');
const liveCheckpointDir = path.join(liveDir, 'checkpoints');
const sourceCheckpointDir = path.join(outDir, 'checkpoints');
const runStorePath = path.join(liveDir, 'run_store.json');
const evidencePath = path.join(projectRoot, 'data', 'affiliate', 'ebay_evidence_registry.json');
fs.mkdirSync(batchDir, { recursive: true });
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
const norm = value => String(value || '').replace(/[^0-9]/g, '');

const checkpointIndex = readJson(path.join(outDir, 'checkpoint_index.json'));
if (!checkpointIndex || !Array.isArray(checkpointIndex.phase124_pending_parts)) {
  throw new Error('Phase 124 checkpoint index missing.');
}
const pendingParts = checkpointIndex.phase124_pending_parts.map(norm).filter(Boolean);
const workstock = readJson(path.join(projectRoot, 'output', 'phase123', 'commercial_workstock.json'));
const workstockByPart = new Map((workstock?.candidates || []).map(row => [norm(row.part_number), row]));
const resumeRows = readJson(path.join(outDir, 'workstock_resume.json'), { rows: [] });
const resumeByPart = new Map((resumeRows.rows || []).map(row => [norm(row.part_number), row]));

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
writeJson(path.join(liveDir, 'quota_before.json'), quotaBeforeAll);
const startHttpAll = { ...apiClient.httpRequests };
const runCalls = () => ({
  search_calls: (apiClient.httpRequests.search || 0) - (startHttpAll.search || 0),
  get_item_calls: (apiClient.httpRequests.get_item || 0) - (startHttpAll.get_item || 0),
  get_items_calls: (apiClient.httpRequests.get_items || 0) - (startHttpAll.get_items || 0)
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
  const usableBatchBudget = quotaBeforeRemaining == null || quotaBefore.blocked === true
    ? 0
    : Math.max(0, quotaBeforeRemaining - reserveCalls);

  if (usableBatchBudget <= 0) {
    const batchDoc = {
      schema_version: 'phase124-live-batch-v1',
      phase: '124',
      batch_id: batchId,
      batch_number: batchNumber,
      batch_size: batchSize,
      generated_at: new Date().toISOString(),
      parts_requested: batchEntries.length,
      parts_processed: 0,
      stopped_reason: quotaBeforeRemaining == null ? 'QUOTA_UNKNOWN' : 'QUOTA_RESERVE_REACHED',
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
  const usedBatchCalls = () => (apiClient.httpRequests.search - (startBatchHttp.search || 0))
    + (apiClient.httpRequests.get_item - (startBatchHttp.get_item || 0))
    + (apiClient.httpRequests.get_items - (startBatchHttp.get_items || 0));

  const partResults = [];
  const batchActiveOffers = [];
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
        phase124_group: checkpoint.phase124_group || null,
        status: checkpoint.decision || null,
        checkpoint_status: checkpoint.status || null,
        skipped: 'CHECKPOINT_ALREADY_COMPLETE',
        api_calls: 0,
        total_calls: 0
      });
      continue;
    }

    const targets = Object.keys(checkpoint.marketplaces || {}).map(key => {
      const [marketplace, deliveryCountry] = String(key).split(':');
      return { marketplace, deliveryCountry: deliveryCountry || null, ledgerKey: key };
    });
    const openQueries = Object.values(checkpoint.marketplaces || {}).reduce((sum, state) => (
      sum + (Array.isArray(state.planned_queries)
        ? state.planned_queries.filter(entry => entry.status !== 'DONE').length
        : 0)
    ), 0);
    if (usedBatchCalls() + openQueries > usableBatchBudget) {
      stoppedReason = 'QUOTA_BUDGET_REACHED';
      partResults.push({
        part_number: part,
        phase124_group: checkpoint.phase124_group || null,
        status: 'DEFERRED_QUOTA',
        checkpoint_status: checkpoint.status || null,
        api_calls: 0,
        total_calls: 0
      });
      break;
    }

    const workRow = workstockByPart.get(part) || {};
    const resumeRow = resumeByPart.get(part) || {};
    const knownPart = {
      part_number: part,
      description: `${workRow.part_description || resumeRow.part_description || ''} ${workRow.part_name || ''}`.trim(),
      category: workRow.part_category || '',
      models: Array.isArray(workRow.compatible_models) ? workRow.compatible_models : []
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
        phase124_group: checkpoint.phase124_group || null,
        status: 'ERROR',
        error: error.message,
        api_calls: 0,
        total_calls: 0
      });
      console.error(`[phase124-live] ${batchId} ${part} ERROR ${error.message}`);
      continue;
    }
    const searchCalls = (apiClient.httpRequests.search - (httpBeforePart.search || 0));
    const getItemCalls = (apiClient.httpRequests.get_item - (httpBeforePart.get_item || 0))
      + (apiClient.httpRequests.get_items - (httpBeforePart.get_items || 0));
    const totalCalls = searchCalls + getItemCalls;

    const now = new Date().toISOString();
    const updatedCheckpoint = {
      ...checkpoint,
      ...result.ledger,
      phase123_group: checkpoint.phase123_group ?? sourceCheckpoint?.phase123_group ?? null,
      phase124_group: checkpoint.phase124_group ?? sourceCheckpoint?.phase124_group ?? null,
      phase123_rank: checkpoint.phase123_rank ?? sourceCheckpoint?.phase123_rank ?? null,
      phase123_status: checkpoint.phase123_status ?? sourceCheckpoint?.phase123_status ?? null,
      planned_at: checkpoint.planned_at ?? sourceCheckpoint?.planned_at ?? null,
      status: result.ledger.complete ? 'COMPLETED_LIVE' : 'PARTIAL_LIVE',
      complete: result.ledger.complete === true,
      decision: result.decision || null,
      phase124_batch_id: batchId,
      phase124_live_updated_at: now,
      live_resume: {
        batch_id: batchId,
        processed_at: now,
        source_checkpoint: path.relative(projectRoot, sourcePath),
        source_status: sourceCheckpoint?.status || null,
        api_calls_this_attempt: Number(result.summary?.api_calls || 0),
        search_calls_this_attempt: searchCalls,
        get_item_calls_this_attempt: getItemCalls,
        total_calls_this_attempt: totalCalls
      }
    };
    writeJson(livePath, updatedCheckpoint);

    const activeCandidates = (result.candidates?.active || []).map(offer => ({
      part_number: part,
      marketplace: offer.marketplace || offer.marketplaceId || null,
      marketplaceId: offer.marketplace || offer.marketplaceId || null,
      ...offer,
      title: offer.title || '',
      match_type: offer.match_type || null,
      affiliate_url: offer.affiliate_url || offer.itemAffiliateWebUrl || '',
      ships_to_nl: offer.ships_to_nl === true,
      ships_to_de: offer.ships_to_de === true,
      source: 'PHASE124_LIVE_CHECKPOINT_RESUME',
      commercial_priority: { group: updatedCheckpoint.phase124_group || null, rank: updatedCheckpoint.phase123_rank ?? null }
    }));
    for (const offer of activeCandidates) {
      batchActiveOffers.push({
        ...offer,
        part_number: part,
        marketplace: offer.marketplace || offer.marketplaceId || null,
        marketplaceId: offer.marketplace || offer.marketplaceId || null,
        decision: 'ACCEPT',
        status: 'ACTIVE'
      });
    }

    const review = (result.candidates?.review || []).map(offer => ({
      item_id: offer.item_id,
      marketplace: offer.marketplace || offer.marketplaceId || null,
      title: offer.title || '',
      match_type: offer.match_type || null,
      first_blocking_step: offer.first_blocking_step || null,
      reason_codes: offer.reason_codes || [],
      evidence_gaps: offer.evidence_gaps || [],
      shipping_nl_decision: offer.shipping_nl_decision || null,
      shipping_de_decision: offer.shipping_de_decision || null
    }));
    const rejectedCount = result.candidates?.rejected?.length || 0;

    partResults.push({
      part_number: part,
      phase124_group: updatedCheckpoint.phase124_group || null,
      phase123_group: updatedCheckpoint.phase123_group || null,
      rank: updatedCheckpoint.phase123_rank ?? null,
      checkpoint_status: updatedCheckpoint.status,
      checkpoint_complete: updatedCheckpoint.complete,
      status: result.decision || null,
      unfinished: Boolean(result.unfinished),
      resumed_from_checkpoint: true,
      search_targets: targets.map(target => target.ledgerKey),
      api_calls: Number(result.summary?.api_calls || 0),
      search_calls: searchCalls,
      get_item_calls: getItemCalls,
      total_calls: totalCalls,
      raw_results: result.summary?.raw_results ?? 0,
      active: activeCandidates.length,
      review: review.length,
      rejected: rejectedCount,
      evidence_enriched: result.summary?.evidence_enriched ?? 0,
      evidence_reused: result.summary?.evidence_reused ?? 0,
      active_candidates: activeCandidates,
      review_candidates: review,
      errors: result.errors || []
    });
    processed += 1;

    console.log(`[phase124-live] ${batchId} part=${part} group=${updatedCheckpoint.phase124_group} decision=${result.decision} active=${activeCandidates.length} review=${review.length} rejected=${rejectedCount} calls=${totalCalls} used=${usedBatchCalls()}`);
  }

  let storeWrite = null;
  if (batchActiveOffers.length > 0) {
    storeWrite = saveEbayOfferStoreStreaming(runStorePath, batchActiveOffers, { campaignId: CAMPAIGN });
  }
  evidenceRegistry.save();
  const runStoreSummary = loadEbayStoreSummary(runStorePath, { includeRows: false });
  const quotaAfter = await apiClient.getRateLimitQuota();
  const batchDoc = {
    schema_version: 'phase124-live-batch-v1',
    phase: '124',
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
    usable_batch_budget: usableBatchBudget,
    calls_this_batch: usedBatchCalls(),
    active_offers_this_batch: batchActiveOffers.length,
    active_parts_this_batch: [...new Set(batchActiveOffers.map(offer => norm(offer.part_number)))].length,
    run_store: {
      path: path.relative(projectRoot, runStorePath),
      write: storeWrite,
      active_offers: runStoreSummary.active,
      active_parts: runStoreSummary.activeParts.size
    },
    decisions: partResults.reduce((acc, row) => {
      const key = row.status || 'UNKNOWN';
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {}),
    part_results: partResults
  };
  writeJson(path.join(batchDir, `${batchId}.json`), batchDoc);
  batchDocuments.push({
    batch_id: batchId,
    batch_number: batchNumber,
    parts_requested: batchEntries.length,
    parts_processed: processed,
    skipped_complete: skippedComplete,
    stopped_reason: stoppedReason,
    calls_this_batch: usedBatchCalls(),
    quota_remaining_after: quotaAfter.search_quota?.remaining ?? null,
    active_offers_this_batch: batchActiveOffers.length,
    decisions: batchDoc.decisions
  });
  console.log(JSON.stringify({
    batch_id: batchId,
    parts_requested: batchEntries.length,
    parts_processed: processed,
    skipped_complete: skippedComplete,
    stopped_reason: stoppedReason,
    calls_this_batch: usedBatchCalls(),
    quota_remaining_after: quotaAfter.search_quota?.remaining ?? null,
    active_offers_this_batch: batchActiveOffers.length,
    decisions: batchDoc.decisions
  }));
  if (stoppedReason) {
    stopAll = true;
    break;
  }
}

const quotaAfterAll = await apiClient.getRateLimitQuota();
writeJson(path.join(liveDir, 'quota_after.json'), quotaAfterAll);

const completedParts = [];
const remainingParts = [];
for (const part of pendingParts) {
  const liveCheckpoint = readJson(path.join(liveCheckpointDir, `${part}.json`));
  if (liveCheckpoint?.complete === true) completedParts.push(part);
  else remainingParts.push(part);
}
writeJson(path.join(liveDir, 'checkpoint_index_after.json'), {
  schema_version: 'phase124-live-checkpoint-index-after-v1',
  phase: '124',
  generated_at: new Date().toISOString(),
  source_pending_checkpoints: pendingParts.length,
  source_checkpoint_dir: 'output/phase124/checkpoints',
  live_checkpoint_dir: 'output/phase124/live/checkpoints',
  completed_live_checkpoints: completedParts.length,
  remaining_pending_checkpoints: remainingParts.length,
  remaining_pending_parts: remainingParts
});

const allBatchDocs = fs.readdirSync(batchDir)
  .filter(name => name.endsWith('.json'))
  .map(name => readJson(path.join(batchDir, name)))
  .filter(Boolean)
  .sort((a, b) => (a.batch_number || 0) - (b.batch_number || 0));
const decisions = {};
for (const doc of allBatchDocs) {
  for (const row of (doc.part_results || [])) {
    const key = row.status || 'UNKNOWN';
    decisions[key] = (decisions[key] || 0) + 1;
  }
}
const runStoreSummary = loadEbayStoreSummary(runStorePath, { includeRows: false });
const acquisitionSummary = {
  schema_version: 'phase124-live-acquisition-summary-v1',
  phase: '124',
  generated_at: new Date().toISOString(),
  campaign_id: CAMPAIGN,
  reserve_calls: reserveCalls,
  batch_size_max: batchSize,
  batches_total_planned: totalBatches,
  batches_completed: allBatchDocs.length,
  quota_before: quotaBeforeAll,
  quota_after: quotaAfterAll,
  calls_this_run: runCalls(),
  total_calls_this_run: Object.values(runCalls()).reduce((a, b) => a + b, 0),
  parts_pending_at_start: pendingParts.length,
  completed_live_checkpoints: completedParts.length,
  remaining_pending_checkpoints: remainingParts.length,
  decisions,
  active_offers_total: runStoreSummary.active,
  active_parts_total: runStoreSummary.activeParts.size,
  stopped_reason: allBatchDocs.some(doc => doc.stopped_reason) ? allBatchDocs.find(doc => doc.stopped_reason).stopped_reason : null,
  batches: batchDocuments
};
writeJson(path.join(liveDir, 'acquisition_summary.json'), acquisitionSummary);
console.log(JSON.stringify({
  quota_remaining_before: quotaBeforeAll.search_quota?.remaining ?? null,
  quota_remaining_after: quotaAfterAll.search_quota?.remaining ?? null,
  calls_this_run: acquisitionSummary.calls_this_run,
  total_calls_this_run: acquisitionSummary.total_calls_this_run,
  parts_pending_at_start: pendingParts.length,
  completed_live_checkpoints: completedParts.length,
  remaining_pending_checkpoints: remainingParts.length,
  decisions,
  active_offers_total: runStoreSummary.active,
  active_parts_total: runStoreSummary.activeParts.size,
  stopped_reason: acquisitionSummary.stopped_reason
}, null, 2));
