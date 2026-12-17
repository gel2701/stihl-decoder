#!/usr/bin/env node
/**
 * scripts/phase121_ebay_acquisition.mjs
 *
 * Phase 121 — bounded eBay acquisition for the existing Phase 120 commercial
 * workstock (max 25 priority parts per research round).
 *
 * Reuses the existing infrastructure only:
 *  - EbayBrowseApiClient (OAuth, deliveryCountry:NL, EPN campaign URL)
 *  - EbayResumablePartSearch (planned queries, per-part checkpoints, getItem
 *    enrichment via EbayEvidenceRegistry)
 *  - EbayHighVolumeEngine.evaluateOffer() / OfferEvidenceMatcher / shipping rules
 *  - saveEbayOfferStoreStreaming() for the run store
 *
 * It never weakens matching rules and never invents listings. A part is only
 * marked ACTIVE when the existing engine returns ACCEPT for the exact canonical
 * part number with confirmed NL delivery and a valid EPN affiliate URL.
 *
 * Usage:
 *   EBAY_ENABLED=true node scripts/phase121_ebay_acquisition.mjs --batch 1
 *   ... --batch 2 --size 25 --max-enrich 2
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
const batchNumber = Math.max(1, Number(argValue('batch', '1')) || 1);
const batchSize = Math.max(1, Math.min(25, Number(argValue('size', '25')) || 25));
const maxEnrichments = Math.max(0, Math.min(4, Number(argValue('max-enrich', '2')) || 0));
const refreshSnapshot = args.includes('--refresh-snapshot');

if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (process.env.EBAY_EPN_CAMPAIGN_ID !== '5339245312') {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312 for publication.');
  process.exit(2);
}

const outDir = path.join(projectRoot, 'output', 'phase121');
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

const workstockPath = path.join(projectRoot, 'output', 'phase120', 'commercial_workstock.json');
const workstock = readJson(workstockPath);
if (!workstock || !Array.isArray(workstock.candidates)) {
  console.error('Phase 120 workstock missing.');
  process.exit(2);
}
const allParts = [...workstock.candidates].sort((a, b) => a.rank - b.rank);
const start = (batchNumber - 1) * batchSize;
const batchParts = allParts.slice(start, start + batchSize);
if (batchParts.length === 0) {
  console.log(JSON.stringify({ batch: batchNumber, parts: 0, message: 'NO_PARTS_IN_BATCH' }, null, 2));
  process.exit(0);
}

// Live production baseline (public, zero-PII snapshot). Refresh once per run.
const snapshotPath = path.join(outDir, 'buyable_before.json');
let snapshot = readJson(snapshotPath);
if (!snapshot || refreshSnapshot) {
  const response = await fetch('https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json');
  if (!response.ok) throw new Error(`buyable snapshot HTTP ${response.status}`);
  snapshot = await response.json();
  writeJson(snapshotPath, snapshot);
}
const productionBuyable = new Set((snapshot.buyable_part_numbers || []).map(norm).filter(Boolean));
const productionMarketplaces = snapshot.marketplace_by_part || {};

const campaignId = process.env.EBAY_EPN_CAMPAIGN_ID;
const apiClient = new EbayBrowseApiClient();
const preflight = apiClient.preflight();
if (!preflight.ready) {
  console.error('eBay preflight not ready:', JSON.stringify(preflight));
  process.exit(2);
}
const evidenceRegistry = new EbayEvidenceRegistry({
  path: path.join(projectRoot, 'data', 'affiliate', 'ebay_evidence_registry.json')
});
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

// Existing stored NEEDS_EVIDENCE candidates for these parts: reuse first.
const needsDoc = readJson(path.join(projectRoot, 'data', 'affiliate', 'needs_evidence_candidates.json'), { items: {} });
const existingByPart = new Map();
for (const item of Object.values(needsDoc.items || {})) {
  const part = norm(item.part_number);
  if (!part) continue;
  if (!existingByPart.has(part)) existingByPart.set(part, []);
  existingByPart.get(part).push(item);
}

const runStorePath = path.join(outDir, 'run_store.json');
const activeOffers = [];
const partResults = [];
let apiCallsThisRun = 0;
let reusedExistingCandidates = 0;
let reusedExistingActive = 0;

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
        source: 'PHASE121_REUSED_NEEDS_EVIDENCE'
      });
    }
  }

  // 2. If production already has a direct link, do not spend API calls.
  if (productionBuyable.has(partNumber)) {
    partResults.push({
      part_number: partNumber,
      rank: part.rank,
      gsc_category: part.gsc_category,
      status: 'ALREADY_BUYABLE_IN_PRODUCTION',
      production_marketplaces: productionMarketplaces[partNumber] || [],
      reused_existing_candidates: reused,
      api_calls: 0,
      active: 0,
      review: 0,
      rejected: 0
    });
    continue;
  }

  // 3. Resume or run the planned exact-part search on both marketplaces.
  let result;
  if (existingCheckpoint?.complete === true) {
    result = {
      part_number: partNumber,
      ledger: existingCheckpoint,
      unfinished: false,
      decision: existingCheckpoint.decision || null,
      candidates: existingCheckpoint.candidates || { active: [], review: [], rejected: [] },
      summary: { api_calls: 0, raw_results: 0, active: existingCheckpoint.candidates?.active?.length || 0, needs_evidence: existingCheckpoint.candidates?.review?.length || 0, rejected: existingCheckpoint.candidates?.rejected?.length || 0, evidence_enriched: 0, evidence_reused: 0 },
      errors: [],
      quota: {},
      resumed_from_checkpoint: true
    };
  } else {
    result = await search.searchPart({
      partNumber,
      knownPart,
      ledger: existingCheckpoint || undefined,
      mode: 'exact',
      maxQueries: 3
    });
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
    source: 'PHASE121_EBAY_SEARCH'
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
      source: 'PHASE121_EBAY_SEARCH'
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
    gsc_category: part.gsc_category,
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

  console.log(`[phase121] batch=${batchNumber} part=${partNumber} decision=${result.decision} active=${active.length} review=${review.length} rejected=${rejected.length} calls=${calls}`);
}

// Persist the run store add-only; existing run-store records are preserved.
let storeWrite = null;
if (activeOffers.length > 0) {
  storeWrite = saveEbayOfferStoreStreaming(runStorePath, activeOffers, { campaignId });
}
const runStoreSummary = loadEbayStoreSummary(runStorePath, { includeRows: false });
const quotaAfter = await apiClient.getRateLimitQuota();
const quotaAfterRemaining = quotaAfter.search_quota?.remaining ?? null;

const batchId = `batch_${String(batchNumber).padStart(2, '0')}`;
const batchDoc = {
  schema_version: 'phase121-ebay-batch-v1',
  phase: '121',
  batch_id: batchId,
  batch_number: batchNumber,
  batch_size: batchSize,
  generated_at: new Date().toISOString(),
  parts_requested: batchParts.length,
  parts_processed: partResults.length,
  api_calls_this_run: apiCallsThisRun,
  api_http_requests: apiClient.httpRequests,
  quota_before: quotaBefore,
  quota_after: quotaAfter,
  quota_remaining_before: quotaBeforeRemaining,
  quota_remaining_after: quotaAfterRemaining,
  reused_existing_candidates: reusedExistingCandidates,
  reused_existing_active: reusedExistingActive,
  active_offers_this_batch: activeOffers.length,
  active_parts_this_batch: [...new Set(activeOffers.map(o => norm(o.part_number)))].length,
  run_store: {
    path: 'output/phase121/run_store.json',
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
  quota_remaining_before: quotaBeforeRemaining,
  quota_remaining_after: quotaAfterRemaining,
  reused_existing_candidates: reusedExistingCandidates,
  reused_existing_active: reusedExistingActive,
  active_offers_this_batch: activeOffers.length,
  active_parts_this_batch: batchDoc.active_parts_this_batch,
  run_store_active_offers: runStoreSummary.active,
  run_store_active_parts: runStoreSummary.activeParts.size,
  decisions: partResults.reduce((acc, row) => { const key = row.status || 'UNKNOWN'; acc[key] = (acc[key] || 0) + 1; return acc; }, {})
}, null, 2));
