#!/usr/bin/env node
/**
 * scripts/phase123_review_recovery.mjs
 *
 * Phase 123 — targeted recovery of the 261 Phase 122 REVIEW parts.
 *
 * - Re-evaluates all 828 stored review candidates offline from the existing
 *   evidence registry first (no API call).
 * - Uses at most --max-get-items new getItem requests, deduped per
 *   marketplace+item, only for unique items not already in the registry.
 *   getItem is requested with a German delivery context so it can supply both
 *   missing product identity and explicit DE shipping options. Existing NL
 *   Browse delivery evidence on the stored candidate stays intact.
 * - Uses the existing EbayHighVolumeEngine.evaluateOffer(..., { evaluateBothMarkets: true }).
 * - Saves accepted offers add-only to output/phase123/run_store.json.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { saveEbayOfferStoreStreaming, loadEbayStoreSummary } from '../src/affiliate/EbayOfferStore.js';

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
};
const maxGetItems = Math.max(0, Number(argValue('max-get-items', '60')) || 0);
const reserveCalls = Math.max(0, Number(argValue('reserve', '120')) || 0);
const outDir = path.join(projectRoot, 'output', 'phase123');
fs.mkdirSync(outDir, { recursive: true });
const readJson = filePath => JSON.parse(fs.readFileSync(filePath, 'utf8'));
const writeJson = (filePath, value) => fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
const norm = value => String(value || '').replace(/[^0-9]/g, '');

if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (process.env.EBAY_EPN_CAMPAIGN_ID !== '5339245312') {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312 for publication.');
  process.exit(2);
}

const phase122 = readJson(path.join(projectRoot, 'output', 'phase122', 'phase122_results.json'));
const reviewParts = (phase122.parts || []).filter(row => row.acquisition_status === 'REVIEW');
const catalog = readJson(path.join(projectRoot, 'data', 'parts_catalog.json')).parts || [];
const catalogByPart = new Map(catalog.map(part => [norm(part.part_number), part]));

const entries = [];
const uniqueItems = new Map();
for (const row of reviewParts) {
  const part = norm(row.part_number);
  const checkpointPath = path.join(projectRoot, 'output', 'phase122', 'checkpoints', `${part}.json`);
  if (!fs.existsSync(checkpointPath)) continue;
  const checkpoint = readJson(checkpointPath);
  const cat = catalogByPart.get(part) || {};
  const models = Array.isArray(row.compatible_models) ? row.compatible_models : [];
  for (const offer of (checkpoint.candidates?.review || [])) {
    const itemId = offer.item_id || offer.itemId;
    const marketplace = String(offer.marketplace || offer.marketplaceId || '').toUpperCase();
    if (!part || !itemId || !marketplace) continue;
    const key = `${marketplace}:${itemId}`;
    entries.push({ part, marketplace, itemId, key, offer, row, models, description: row.part_description || cat.part_name || '' });
    if (!uniqueItems.has(key)) uniqueItems.set(key, { key, part, marketplace, itemId, item: offer, row });
  }
}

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

const quotaBefore = await apiClient.getRateLimitQuota();
const remainingBefore = quotaBefore.search_quota?.remaining ?? null;
const callBudget = remainingBefore == null
  ? maxGetItems
  : Math.max(0, Math.min(maxGetItems, remainingBefore - reserveCalls));

// Request missing detail once per marketplace+item, only for items not already
// present in the shared registry. Sorted by part priority order.
const missingKeys = [...uniqueItems.values()].filter(row => !evidenceRegistry.get(row.itemId));
missingKeys.sort((a, b) => (Number(a.row.rank) || 9999) - (Number(b.row.rank) || 9999) || a.key.localeCompare(b.key));
const fetchedDetails = new Map();
const getItemLog = [];
let getItemNetworkCalls = 0;
for (const row of missingKeys) {
  if (getItemNetworkCalls >= callBudget) break;
  const res = await apiClient.getItem(row.itemId, {
    marketplace: row.marketplace,
    deliveryCountry: 'DE',
    fieldgroupsProduct: true
  });
  getItemNetworkCalls += 1;
  if (res?.success && res.item) {
    const detail = { ...res.item, delivery_country: 'DE', marketplace: row.marketplace };
    fetchedDetails.set(row.key, detail);
    evidenceRegistry.record(row.itemId, detail);
    getItemLog.push({ key: row.key, success: true, cached: Boolean(res.cached), http_status: 200 });
  } else {
    getItemLog.push({ key: row.key, success: false, error: res?.errors?.[0] || 'GET_ITEM_FAILED' });
  }
}
if (getItemNetworkCalls > 0) evidenceRegistry.save();

function buildItem(entry, detail) {
  const offer = entry.offer;
  const marketplace = entry.marketplace;
  const base = {
    item_id: entry.itemId,
    marketplace,
    marketplaceId: marketplace,
    title: offer.title || '',
    mpn: offer.mpn || '',
    brand: offer.brand || '',
    manufacturer: offer.manufacturer || '',
    gtin: offer.gtin || null,
    price: offer.item_price != null ? { value: offer.item_price, currency: offer.currency || 'EUR' } : undefined,
    item_price: offer.item_price ?? offer.price ?? null,
    currency: offer.currency || 'EUR',
    seller: offer.seller_name ? { username: offer.seller_name } : undefined,
    shipping_evidence: offer.shipping_evidence || null,
    shipping_evidence_de: offer.shipping_evidence_de || null,
    itemAffiliateWebUrl: offer.itemAffiliateWebUrl || offer.affiliate_url || offer.item_url || '',
    affiliate_url: offer.affiliate_url || offer.itemAffiliateWebUrl || offer.item_url || '',
    aspects: Array.isArray(offer.aspects) ? offer.aspects : [],
    condition: offer.condition || null,
    ...(detail ? { item_detail: detail } : {})
  };
  return base;
}

const evaluated = [];
const acceptedOffers = [];
const reviewCandidates = [];
const rejectedCandidates = [];
const reasonCounts = {};
const decisionCounts = { ACCEPT: 0, REVIEW: 0, REJECT: 0 };
for (const entry of entries) {
  const detail = fetchedDetails.get(entry.key) || evidenceRegistry.get(entry.itemId) || null;
  const knownPart = {
    part_number: entry.part,
    description: entry.description,
    category: entry.row.part_category || '',
    models: entry.models
  };
  const classification = engine.classifyPart(entry.part, [knownPart]);
  const item = buildItem(entry, detail);
  const verdict = engine.evaluateOffer(item, entry.part, classification, { evaluateBothMarkets: true });
  decisionCounts[verdict.decision] = (decisionCounts[verdict.decision] || 0) + 1;
  for (const code of verdict.reason_codes || []) reasonCounts[code] = (reasonCounts[code] || 0) + 1;
  const offer = verdict.offer || {};
  const record = {
    part_number: entry.part,
    marketplace: entry.marketplace,
    item_id: entry.itemId,
    title: entry.offer.title || '',
    mpn: detail?.mpn || entry.offer.mpn || '',
    brand: detail?.brand || entry.offer.brand || '',
    decision: verdict.decision,
    status: verdict.status,
    match_type: verdict.match_type || null,
    reason_codes: verdict.reason_codes || [],
    first_blocking_step: verdict.first_blocking_step || null,
    evidence_gaps: verdict.evidence_gaps || [],
    shipping_nl_decision: offer.shipping_nl_decision || null,
    shipping_de_decision: offer.shipping_de_decision || null,
    shipping_nl_evidence: offer.shipping_nl_evidence || null,
    shipping_de_evidence: offer.shipping_de_evidence || null,
    ships_to_nl: offer.ships_to_nl === true,
    ships_to_de: offer.ships_to_de === true,
    detail_source: fetchedDetails.has(entry.key) ? 'GET_ITEM_DE_PHASE123' : (detail ? 'REGISTRY' : 'NONE'),
    commercial_priority: {
      category: entry.row.phase122_category || null,
      rank: entry.row.rank ?? null
    }
  };
  evaluated.push(record);
  if (verdict.decision === 'ACCEPT' && verdict.offer) {
    const accepted = {
      ...verdict.offer,
      part_number: entry.part,
      marketplace: entry.marketplace,
      marketplaceId: entry.marketplace,
      source: 'PHASE123_REVIEW_RECOVERY',
      reason_codes: verdict.reason_codes || [],
      production_check: null
    };
    acceptedOffers.push(accepted);
  } else if (verdict.decision === 'REVIEW' && verdict.offer) {
    reviewCandidates.push({
      ...record,
      offer: verdict.offer
    });
  } else {
    rejectedCandidates.push(record);
  }
}

const runStorePath = path.join(outDir, 'run_store.json');
let storeWrite = null;
if (acceptedOffers.length > 0) {
  storeWrite = saveEbayOfferStoreStreaming(runStorePath, acceptedOffers, { campaignId: process.env.EBAY_EPN_CAMPAIGN_ID });
}
const runStoreSummary = loadEbayStoreSummary(runStorePath, { includeRows: false });
const quotaAfter = await apiClient.getRateLimitQuota();

const ceilReasons = Object.entries(reviewCandidates).reduce((acc, row) => {
  const key = row.first_blocking_step || 'UNKNOWN';
  acc[key] = (acc[key] || 0) + 1;
  return acc;
}, {});

const output = {
  schema_version: 'phase123-review-recovery-v1',
  phase: '123',
  generated_at: new Date().toISOString(),
  input: {
    phase122_review_parts: reviewParts.length,
    review_part_checkpoints_found: new Set(entries.map(entry => entry.part)).size,
    review_offers: entries.length,
    unique_marketplace_item_keys: uniqueItems.size,
    items_already_in_registry: uniqueItems.size - missingKeys.length,
    items_missing_from_registry: missingKeys.length
  },
  quota_before: quotaBefore,
  quota_after: quotaAfter,
  quota_calls_used_this_run: getItemNetworkCalls,
  stats: {
    evaluated_candidates: evaluated.length,
    get_item_requests: getItemLog.length,
    get_item_network_calls: getItemNetworkCalls,
    get_item_successful: getItemLog.filter(row => row.success).length,
    get_item_already_in_registry_reused: uniqueItems.size - missingKeys.length,
    accepted_offers: acceptedOffers.length,
    accepted_parts: new Set(acceptedOffers.map(offer => offer.part_number)).size,
    accepted_offers_nl: acceptedOffers.filter(offer => offer.ships_to_nl === true).length,
    accepted_offers_de: acceptedOffers.filter(offer => offer.ships_to_de === true).length,
    needs_evidence: reviewCandidates.length,
    rejected: rejectedCandidates.length
  },
  decision_counts: decisionCounts,
  reason_counts: reasonCounts,
  review_reason_counts: ceilReasons,
  get_item_log: getItemLog,
  accepted: acceptedOffers.map(offer => ({
    part_number: offer.part_number,
    marketplace: offer.marketplace,
    item_id: offer.item_id,
    title: offer.title || '',
    mpn: offer.mpn || '',
    brand: offer.brand || '',
    match_type: offer.match_type,
    ships_to_nl: offer.ships_to_nl === true,
    ships_to_de: offer.ships_to_de === true,
    shipping_nl_decision: offer.shipping_nl_decision,
    shipping_de_decision: offer.shipping_de_decision,
    shipping_nl_evidence: offer.shipping_nl_evidence,
    shipping_de_evidence: offer.shipping_de_evidence,
    affiliate_url: offer.affiliate_url
  })),
  needs_evidence: reviewCandidates.map(row => ({
    part_number: row.part_number,
    marketplace: row.marketplace,
    item_id: row.item_id,
    title: row.title,
    reason_codes: row.reason_codes,
    first_blocking_step: row.first_blocking_step,
    evidence_gaps: row.evidence_gaps,
    shipping_nl_decision: row.shipping_nl_decision,
    shipping_de_decision: row.shipping_de_decision,
    shipping_nl_evidence: row.shipping_nl_evidence,
    shipping_de_evidence: row.shipping_de_evidence,
    detail_source: row.detail_source
  })),
  rejected: rejectedCandidates,
  per_candidate: evaluated,
  run_store: {
    path: 'output/phase123/run_store.json',
    active_offers: runStoreSummary.active,
    active_parts: runStoreSummary.activeParts.size,
    write: storeWrite
  }
};
writeJson(path.join(outDir, 'review_recovery.json'), output);

console.log(JSON.stringify({
  input: output.input,
  stats: output.stats,
  decision_counts: output.decision_counts,
  reason_counts: output.reason_counts,
  quota_remaining_before: remainingBefore,
  quota_remaining_after: quotaAfter.search_quota?.remaining ?? null,
  run_store: output.run_store
}, null, 2));
