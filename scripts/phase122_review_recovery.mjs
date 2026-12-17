#!/usr/bin/env node
/**
 * scripts/phase122_review_recovery.mjs
 *
 * Phase 122 — targeted recovery of the 63 Phase 121 REVIEW candidates and the
 * 59 earlier NEEDS_EVIDENCE candidates. Uses the existing ReviewEvidenceBatch:
 *  - no Browse search calls;
 *  - one getItem (PRODUCT field group) per unique marketplace+item;
 *  - persistent evidence registry + in-memory cache;
 *  - the existing EbayHighVolumeEngine.evaluateOffer() decides ACCEPT/REVIEW/REJECT.
 *
 * Dedupe key: canonical_part_number + marketplace + ebay_item_id.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { ReviewEvidenceBatch } from '../src/affiliate/ReviewEvidenceBatch.js';
import { saveEbayOfferStoreStreaming, loadEbayStoreSummary } from '../src/affiliate/EbayOfferStore.js';

const outDir = path.join(projectRoot, 'output', 'phase122');
fs.mkdirSync(outDir, { recursive: true });
const readJson = filePath => JSON.parse(fs.readFileSync(filePath, 'utf8'));
const writeJson = (filePath, value) => fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
const norm = value => String(value || '').replace(/[^0-9]/g, '');

if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (process.env.EBAY_EPN_CAMPAIGN_ID !== '5339245312') {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312 for publication.');
  process.exit(2);
}

const phase121 = readJson(path.join(projectRoot, 'output', 'phase121', 'phase121_results.json'));
const needsDoc = readJson(path.join(projectRoot, 'data', 'affiliate', 'needs_evidence_candidates.json'));
const snapshot = readJson(path.join(outDir, 'buyable_before.json'));
const buyable = new Set((snapshot.buyable_part_numbers || []).map(norm).filter(Boolean));

const needsByKey = new Map();
for (const item of Object.values(needsDoc.items || {})) {
  const part = norm(item.part_number);
  const marketplace = String(item.marketplace || '').toUpperCase();
  const itemId = item.listing_id || item.raw_item?.item_id || null;
  if (!part || !marketplace || !itemId) continue;
  needsByKey.set(`${part}|${marketplace}|${itemId}`, item);
}

const reviewParts = (phase121.parts || []).filter(row => row.acquisition_status === 'REVIEW');
const reusedCandidates = [];
for (const row of (phase121.parts || [])) {
  for (const candidate of (row.candidates || [])) {
    if (candidate.source === 'PHASE120_NEEDS_EVIDENCE_LEDGER') {
      reusedCandidates.push({ part_number: norm(row.part_number), ...candidate });
    }
  }
}

const byPart = new Map();
const inputKeys = new Set();
const addOffer = (partNumber, marketplace, offer, source) => {
  const part = norm(partNumber);
  const mkt = String(marketplace || offer.marketplace || '').toUpperCase();
  const itemId = offer.item_id || offer.itemId || offer.listing_id;
  if (!part || !mkt || !itemId) return;
  const key = `${part}|${mkt}|${itemId}`;
  if (inputKeys.has(key)) return;
  inputKeys.add(key);
  if (!byPart.has(part)) byPart.set(part, { offers: [], sources: new Set() });
  const entry = byPart.get(part);
  entry.offers.push({ ...offer, item_id: itemId, marketplace: mkt, marketplaceId: mkt });
  entry.sources.add(source);
};

// 1. The 63 Phase 121 REVIEW parts: full offers from their checkpoints.
for (const row of reviewParts) {
  const part = norm(row.part_number);
  const checkpointPath = path.join(projectRoot, 'output', 'phase121', 'checkpoints', `${part}.json`);
  if (!fs.existsSync(checkpointPath)) continue;
  const checkpoint = readJson(checkpointPath);
  for (const offer of (checkpoint.candidates?.review || [])) {
    addOffer(part, offer.marketplace || offer.marketplaceId, offer, 'PHASE121_REVIEW_CHECKPOINT');
  }
}

// 2. The 59 earlier NEEDS_EVIDENCE candidates: raw stored item from the ledger.
for (const candidate of reusedCandidates) {
  const part = norm(candidate.part_number);
  const marketplace = String(candidate.marketplace || '').toUpperCase();
  const itemId = candidate.item_id;
  const stored = needsByKey.get(`${part}|${marketplace}|${itemId}`);
  if (stored?.raw_item) {
    addOffer(part, marketplace, { ...stored.raw_item, item_id: itemId, marketplace }, 'PHASE120_NEEDS_EVIDENCE_LEDGER');
  } else if (candidate.item_id) {
    addOffer(part, marketplace, {
      item_id: itemId,
      marketplace,
      title: candidate.title || '',
      mpn: candidate.mpn || '',
      brand: candidate.brand || '',
      affiliate_url: candidate.affiliate_url || '',
      itemAffiliateWebUrl: candidate.affiliate_url || ''
    }, 'PHASE120_NEEDS_EVIDENCE_LEDGER');
  }
}

const phase121ByPart = new Map((phase121.parts || []).map(row => [norm(row.part_number), row]));
const candidates = [...byPart.entries()].map(([part, entry]) => {
  const row = phase121ByPart.get(part) || {};
  return {
    part_number: part,
    description: row.part_description || row.part_name || '',
    category: row.part_category || '',
    models: Array.isArray(row.compatible_models) ? row.compatible_models : [],
    existing: entry.offers
  };
});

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
  enrich: false,
  maxEnrichments: 0,
  evidenceRegistry
});
const batch = new ReviewEvidenceBatch({ engine, evidenceRegistry, batchDelayMs: 0 });

const quotaBefore = await apiClient.getRateLimitQuota();
const result = await batch.run(candidates, { live: true, allowSearchFallback: false, maxGetItems: 250 });
const quotaAfter = await apiClient.getRateLimitQuota();
evidenceRegistry.save();

const accepted = (result.accepted || []).map(offer => ({
  ...offer,
  part_number: norm(offer.part_number),
  marketplace: String(offer.marketplace || offer.marketplaceId || '').toUpperCase(),
  marketplaceId: String(offer.marketplace || offer.marketplaceId || '').toUpperCase(),
  source: 'PHASE122_REVIEW_RECOVERY'
}));

const runStorePath = path.join(outDir, 'run_store.json');
let storeWrite = null;
if (accepted.length > 0) {
  storeWrite = saveEbayOfferStoreStreaming(runStorePath, accepted, { campaignId: process.env.EBAY_EPN_CAMPAIGN_ID });
}
const runStoreSummary = loadEbayStoreSummary(runStorePath, { includeRows: false });

const output = {
  schema_version: 'phase122-review-recovery-v1',
  phase: '122',
  generated_at: new Date().toISOString(),
  input: {
    phase121_review_parts: reviewParts.length,
    phase121_review_offers: reviewParts.reduce((sum, row) => sum + (row.candidates || []).filter(c => c.evidence_status === 'NEEDS_EVIDENCE').length, 0),
    reused_needs_evidence_candidates: reusedCandidates.length,
    deduped_part_marketplace_item_keys: inputKeys.size,
    parts_processed: candidates.length,
    already_buyable_parts_in_input: [...byPart.keys()].filter(part => buyable.has(part)).length
  },
  quota_before: quotaBefore,
  quota_after: quotaAfter,
  stats: {
    processed_candidates: result.processed_candidates,
    unique_items: result.unique_items,
    get_item_requests: result.get_item_requests,
    get_item_network_calls: result.get_item_network_calls,
    get_item_reused: result.get_item_reused,
    evidence_completed: result.evidence_completed,
    item_unavailable: result.item_unavailable,
    search_fallbacks: result.search_fallbacks
  },
  blocker_counts: result.blocker_counts,
  reason_counts: result.reason_counts,
  identity_blockers: result.identity_blockers,
  shipping_blockers: result.shipping_blockers,
  accepted_count: accepted.length,
  accepted_parts: [...new Set(accepted.map(offer => offer.part_number))].length,
  accepted,
  needs_evidence: result.needs_evidence || [],
  rejected: result.rejected || [],
  diagnostics: result.diagnostics || [],
  per_part: result.per_part || [],
  run_store: {
    path: 'output/phase122/run_store.json',
    active_offers: runStoreSummary.active,
    active_parts: runStoreSummary.activeParts.size,
    write: storeWrite
  }
};
writeJson(path.join(outDir, 'review_recovery.json'), output);

console.log(JSON.stringify({
  input: output.input,
  stats: output.stats,
  blocker_counts: output.blocker_counts,
  accepted_count: output.accepted_count,
  accepted_parts: output.accepted_parts,
  accepted: accepted.map(offer => ({
    part_number: offer.part_number,
    marketplace: offer.marketplace,
    item_id: offer.item_id,
    match_type: offer.match_type,
    title: offer.title
  })),
  quota_remaining_before: quotaBefore.search_quota?.remaining ?? null,
  quota_remaining_after: quotaAfter.search_quota?.remaining ?? null,
  run_store: output.run_store
}, null, 2));
