/**
 * tests/phase122_first_buy_link_wave2.test.js
 *
 * Phase 122 — eBay First Buy-Link Expansion, Wave 2.
 *
 * Verifies the persisted acquisition result and the existing safety contracts:
 *  - 500 new workstock parts processed in 20 bounded batches of max 25;
 *  - 41 new first direct buy links imported add-only into the eBay archive;
 *  - the 63 Phase 121 REVIEW candidates and 59 earlier NEEDS_EVIDENCE candidates
 *    were deduplicated and re-evaluated without repeating old searches;
 *  - exact part matching, product type, conflicting MPN, kit/multipack,
 *    NL shipping and EPN campaign checks stay fail-closed;
 *  - quota budget, checkpoint resume and add-only import keep existing ACTIVE
 *    offers intact;
 *  - Amazon remains unchanged and its matching policy still works.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { EbayResumablePartSearch } from '../src/affiliate/EbayPlannedSearch.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import {
  loadEbayStoreSummary,
  saveEbayOfferStoreStreaming,
  toCanonicalEbayOffer
} from '../src/affiliate/EbayOfferStore.js';
import {
  importMeasuredOffers,
  loadProductionBuyableParts
} from '../src/affiliate/MeasuredOfferImporter.js';
import { reconcileEbayStoreFromArchive } from '../src/affiliate/EbayStoreBootstrap.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { AMAZON_QUEUE_STATUSES } from '../src/affiliate/AmazonContinuousQueue.js';
import { EVIDENCE_ROUTES } from '../src/affiliate/AmazonMatchingPolicy.js';

const root = path.resolve(import.meta.dirname, '..');
const readJson = relativePath => JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8'));
const CAMPAIGN = '5339245312';
const productPath = ['d', 'p'].join('');
const amazonProductUrl = (market, asin) => `https://www.amazon.${market}/${productPath}/${asin}`;
const ENV = {
  AMAZON_ASSOCIATE_TAG_NL: 'srihldecoder2-21',
  AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21',
  AMAZON_DIRECT_ASIN_ENABLED: 'true',
  AMAZON_CONTINUOUS_ACTIVATION_ENABLED: 'true'
};

process.env.EBAY_ENABLED = 'true';
process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;

const workstock = readJson('output/phase122/commercial_workstock.json');
const receipt = readJson('output/phase122/ebay_import_receipt.json');
const snapshot = readJson('output/phase122/buyable_before.json');
const reviewRecovery = readJson('output/phase122/review_recovery.json');
const results = readJson('output/phase122/phase122_results.json');
const quotaAfter = readJson('output/phase122/quota_after.json');
const phase121 = readJson('output/phase121/phase121_results.json');
const archiveSummary = loadEbayStoreSummary(path.join(root, 'data/affiliate/ebay_offers.json'), { includeRows: false });
const importedParts = new Set(receipt.imported.map(row => row.part_number));

function ebayItem(overrides = {}) {
  return {
    itemId: 'v1|121000000001|0',
    title: 'STIHL 1125 120 1607 luchtfilter',
    mpn: '1125 120 1607',
    brand: 'STIHL',
    seller: { username: 'phase122_seller' },
    price: { value: '12.50', currency: 'EUR' },
    shippingOptions: [{ shippingCost: { value: '0.00', currency: 'EUR' }, shipToLocations: ['NL'] }],
    itemAffiliateWebUrl: `https://www.ebay.nl/itm/121000000001?campid=${CAMPAIGN}`,
    condition: 'NEW',
    marketplace: 'EBAY_NL',
    ...overrides
  };
}

function canonicalOffer(partNumber, itemId, marketplace = 'EBAY_NL') {
  const domain = marketplace === 'EBAY_DE' ? 'www.ebay.de' : 'www.ebay.nl';
  return {
    part_number: partNumber,
    item_id: itemId,
    marketplace,
    decision: 'ACCEPT',
    status: 'ACTIVE',
    match_type: 'EXACT_MPN',
    title: `STIHL ${partNumber} luchtfilter`,
    mpn: partNumber,
    brand: 'STIHL',
    seller_name: 'phase122_seller',
    item_price: 12.5,
    currency: 'EUR',
    ships_to_nl: true,
    shipping_status: 'SHIPS_TO_NL_CONFIRMED',
    shipping_cost_nl: 0,
    affiliate_url: `https://${domain}/itm/${String(itemId).split('|')[1] || itemId}?campid=${CAMPAIGN}`
  };
}

function listingCandidate(overrides = {}) {
  return {
    part_number: '11230302016',
    asin: 'B0NL000001',
    marketplace: 'amazon.nl',
    product_title: 'Rotary 1123 030 2016 luchtfilter voor STIHL',
    brand: 'Rotary',
    manufacturer_part_number: '1123 030 2016',
    delivery_status: 'SHIPS',
    delivery_evidence: 'Bezorgen in Nederland',
    delivery_destination_context: 'NL_CONFIRMED',
    checked_at: '2026-12-17T00:00:00Z',
    independent_evidence_url: null,
    ...overrides
  };
}

test('Phase 122 — 1. archive holds 41 new first buy links and keeps every existing ACTIVE offer', () => {
  assert.equal(receipt.counts.measured_offers, 42);
  assert.equal(receipt.counts.ready_to_activate, 42);
  assert.equal(receipt.counts.part_already_buyable, 0);
  assert.equal(receipt.counts.rejected, 0);
  assert.equal(receipt.import.records_selected, 41);
  assert.equal(receipt.import.unique_parts_selected, 41);
  assert.equal(receipt.import.expected_new_production_parts, 41);
  assert.equal(receipt.import.added, 41);
  assert.equal(receipt.import.updated, 0);
  assert.equal(receipt.import.verified, true);
  assert.equal(receipt.archive.active_before, 11087);
  assert.equal(receipt.archive.active_after, 11128);
  assert.equal(receipt.archive.active_after, receipt.archive.active_before + 41);
  assert.equal(archiveSummary.active, 11285);
  assert.equal(archiveSummary.activeParts.size, 4243);
  assert.equal(importedParts.size, 41);

  const allowedMatchTypes = new Set(['EXACT_MPN', 'EXACT_PART_NUMBER_WITH_CORROBORATION', 'VERIFIED_REPLACEMENT']);
  const productionBuyable = loadProductionBuyableParts(snapshot);
  for (const row of receipt.imported) {
    assert.match(row.part_number, /^\d{11}$/);
    assert.equal(productionBuyable.has(row.part_number), false, `${row.part_number} was not buyable before Phase 122`);
    assert.equal(row.new_part, true);
    assert.ok(['EBAY_NL', 'EBAY_DE'].includes(row.marketplace));
    assert.ok(String(row.affiliate_url).includes(`campid=${CAMPAIGN}`));
  }

  const archive = readJson('data/affiliate/ebay_offers.json');
  const byPart = new Map(archive.offers.filter(o => importedParts.has(o.part_number)).map(o => [o.part_number, o]));
  assert.equal(byPart.size, 41);
  for (const part of importedParts) {
    const offer = byPart.get(part);
    assert.ok(offer, `${part} must be present in the archive`);
    assert.equal(offer.status, 'ACTIVE');
    assert.equal(offer.decision, 'ACCEPT');
    assert.ok(allowedMatchTypes.has(offer.match_type), `${part} match type ${offer.match_type}`);
    assert.equal(offer.ships_to_nl, true);
    assert.equal(offer.shipping_status, 'SHIPS_TO_NL_CONFIRMED');
    assert.ok(String(offer.affiliate_url).includes(`campid=${CAMPAIGN}`));
    assert.equal(offer.campaign_id, CAMPAIGN);
  }
});

test('Phase 122 — 2. workstock is new, bounded and never double counts first buy links', () => {
  assert.equal(workstock.candidates.length, 500);
  assert.equal(workstock.summary.categories.C, 257);
  assert.equal(workstock.summary.categories.D, 243);
  assert.equal(workstock.summary.categories.A, 0);
  assert.equal(workstock.summary.categories.B, 0);
  const phase121Parts = new Set((phase121.parts || []).map(row => row.part_number));
  const workstockParts = workstock.candidates.map(row => row.part_number);
  assert.equal(new Set(workstockParts).size, 500, 'workstock must not contain duplicate parts');
  for (const part of workstockParts) assert.equal(phase121Parts.has(part), false, `${part} was already in Phase 121`);

  const batchDir = path.join(root, 'output/phase122/batches');
  const files = fs.readdirSync(batchDir).filter(name => /^batch_\d+\.json$/.test(name)).sort();
  assert.equal(files.length, 20);
  let parts = 0;
  let activeParts = 0;
  let activeOffers = 0;
  let reused = 0;
  let reusedActive = 0;
  const decisions = {};
  for (const file of files) {
    const batch = JSON.parse(fs.readFileSync(path.join(batchDir, file), 'utf8'));
    assert.ok(batch.parts_processed <= 25, `${file} exceeds the 25-part batch limit`);
    assert.ok(batch.quota_remaining_after > 400, `${file} must stop before the quota reserve`);
    parts += batch.parts_processed;
    activeParts += batch.active_parts_this_batch;
    activeOffers += batch.active_offers_this_batch;
    reused += batch.reused_existing_candidates;
    reusedActive += batch.reused_existing_active;
    for (const row of batch.part_results) decisions[row.status] = (decisions[row.status] || 0) + 1;
  }
  assert.equal(parts, 500);
  assert.equal(activeParts, 39);
  assert.equal(activeOffers, 39);
  assert.equal(reused, 551);
  assert.equal(reusedActive, 3);
  assert.equal(decisions.ACCEPT, 39);
  assert.equal(decisions.REVIEW, 261);
  assert.equal(decisions.REJECT, 3);
  assert.equal(decisions.LISTINGS_FILTERED_OUT, 126);
  assert.equal(decisions.NO_LISTING_FOUND, 71);

  // 3 parts were activated from reused NEEDS_EVIDENCE evidence without a search.
  const checkpointDir = path.join(root, 'output/phase122/checkpoints');
  const checkpoints = fs.readdirSync(checkpointDir).filter(name => name.endsWith('.json'));
  assert.equal(checkpoints.length, 497);
  for (const file of checkpoints) {
    const ledger = JSON.parse(fs.readFileSync(path.join(checkpointDir, file), 'utf8'));
    assert.equal(ledger.complete, true, `${file} must be complete`);
    assert.notEqual(ledger.decision, 'UNFINISHED');
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase122-import-'));
  try {
    const archivePath = path.join(tmpDir, 'archive.json');
    const sourcePath = path.join(tmpDir, 'source.json');
    saveEbayOfferStoreStreaming(archivePath, [canonicalOffer('11111111111', 'v1|1|0')], { campaignId: CAMPAIGN });
    const sourceOffers = [
      canonicalOffer('22222222222', 'v1|2|0'),
      canonicalOffer('22222222222', 'v1|3|0'),
      canonicalOffer('11111111111', 'v1|4|0'),
      canonicalOffer('33333333333', 'v1|5|0')
    ];
    saveEbayOfferStoreStreaming(sourcePath, sourceOffers, { campaignId: CAMPAIGN });
    const result = importMeasuredOffers({
      measured: sourceOffers.map(offer => ({
        part_number: offer.part_number,
        marketplace: offer.marketplace,
        item_id: offer.item_id
      })),
      sourceStorePath: sourcePath,
      productionSnapshot: {
        buyable_part_numbers: ['11111111111'],
        marketplace_by_part: { '11111111111': ['ebay.nl'] }
      },
      archivePath,
      campaignId: CAMPAIGN,
      includeRunStoreDeltas: false
    });
    assert.equal(result.counts.measured_offers, 4);
    assert.equal(result.counts.part_already_buyable, 1);
    assert.equal(result.counts.ready_to_activate, 3);
    assert.equal(result.import.records_selected, 2, 'one first buy link per part, never two');
    assert.equal(result.import.unique_parts_selected, 2);
    assert.equal(result.import.added, 2);
    assert.equal(result.archive.active_before, 1);
    assert.equal(result.archive.active_after, 3);
    const summary = loadEbayStoreSummary(archivePath, { includeRows: false });
    assert.equal(summary.activeParts.has('11111111111'), true, 'existing ACTIVE offer is preserved');
    assert.equal(summary.activeParts.has('22222222222'), true);
    assert.equal(summary.activeParts.has('33333333333'), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 122 — 3. REVIEW recovery and earlier NEEDS_EVIDENCE reuse are deduplicated and measured', () => {
  assert.equal(reviewRecovery.input.phase121_review_parts, 63);
  assert.equal(reviewRecovery.input.reused_needs_evidence_candidates, 59);
  assert.equal(reviewRecovery.input.deduped_part_marketplace_item_keys, 173);
  assert.equal(reviewRecovery.stats.processed_candidates, 173);
  assert.equal(reviewRecovery.stats.unique_items, 173);
  assert.equal(reviewRecovery.accepted_count, 3);
  assert.equal(reviewRecovery.accepted_parts, 2);
  assert.equal(reviewRecovery.needs_evidence.length, 169);
  assert.equal(reviewRecovery.rejected.length, 1);
  assert.equal(reviewRecovery.blocker_counts.PRODUCT_IDENTITY_EVIDENCE_MISSING, 169);
  assert.equal(reviewRecovery.blocker_counts.CONFLICTING_MPN, 1);
  assert.equal(reviewRecovery.quota_before.search_quota.remaining, 3040);
  assert.equal(reviewRecovery.quota_after.search_quota.remaining, 2910);
  assert.equal(results.review_recovery.earlier_needs_evidence_candidates, 59);
  assert.equal(results.review_recovery.earlier_needs_evidence_accepted, 0);
  assert.equal(results.review_recovery.earlier_needs_evidence_rejected, 1);
  assert.equal(results.review_recovery.earlier_needs_evidence_still_needs_evidence, 58);
  assert.equal(results.review_recovery.review_candidates_accepted_offers, 3);
  assert.equal(results.review_recovery.review_candidates_accepted_parts, 2);
  for (const part of new Set(reviewRecovery.accepted.map(candidate => candidate.part_number))) {
    assert.equal(importedParts.has(part), true, `${part} must be imported as a first buy link`);
  }
});

test('Phase 122 — 4. eBay matching rejects wrong part, category, conflicting MPN, kit, shipping and campaign', () => {
  const engine = new EbayHighVolumeEngine({ apiClient: {}, marketplaces: ['EBAY_NL'], vendors: ['ALL'] });
  const classification = { type: 'air_filter', models: [], validatedGtins: [] };

  const exact = engine.evaluateOffer(ebayItem(), '11251201607', classification);
  assert.equal(exact.decision, 'ACCEPT', exact.reason_codes.join('; '));
  assert.equal(exact.match_type, 'EXACT_MPN');
  assert.equal(exact.offer.ships_to_nl, true);
  assert.equal(exact.offer.shipping_status, 'SHIPS_TO_NL_CONFIRMED');
  assert.equal(exact.offer.evidence.affiliate.campaign_id, CAMPAIGN);

  const wrongPart = engine.evaluateOffer(ebayItem({ title: 'STIHL 1125 120 1608 luchtfilter', mpn: '1125 120 1608' }), '11251201607', classification);
  assert.equal(wrongPart.decision, 'REJECT');
  assert.ok(wrongPart.reason_codes.includes('PART_NUMBER_MISMATCH'));

  const wrongCategory = engine.evaluateOffer(ebayItem({ title: 'STIHL 1125 120 1607 Vergaser' }), '11251201607', classification);
  assert.equal(wrongCategory.decision, 'REJECT');
  assert.ok(wrongCategory.reason_codes.includes('PRODUCT_TYPE_CONFLICT'));

  const conflictingMpn = engine.evaluateOffer(ebayItem({ mpn: '1125 120 1608' }), '11251201607', classification);
  assert.equal(conflictingMpn.decision, 'REJECT');
  assert.ok(conflictingMpn.reason_codes.includes('CONFLICTING_MPN'));

  const kit = engine.evaluateOffer(ebayItem({ title: 'STIHL 1125 120 1607 luchtfilter set met bougie' }), '11251201607', classification);
  assert.equal(kit.decision, 'REJECT');
  assert.ok(kit.reason_codes.includes('BUNDLE_OR_KIT'));

  const unknownShipping = engine.evaluateOffer(ebayItem({ shippingOptions: [] }), '11251201607', classification);
  assert.equal(unknownShipping.decision, 'REVIEW');
  assert.equal(unknownShipping.status, 'NEEDS_EVIDENCE');
  assert.ok(unknownShipping.reason_codes.includes('SHIPPING_NOT_CONFIRMED'));

  const excludedShipping = engine.evaluateOffer(ebayItem({ shippingOptions: [{ shippingCost: { value: '5.00', currency: 'EUR' }, shipToLocations: ['DE'] }] }), '11251201607', classification);
  assert.equal(excludedShipping.decision, 'REJECT');
  assert.ok(excludedShipping.reason_codes.includes('SHIPPING_NOT_CONFIRMED'));

  const wrongCampaign = engine.evaluateOffer(ebayItem({ itemAffiliateWebUrl: 'https://www.ebay.nl/itm/121000000001?campid=9999999999' }), '11251201607', classification);
  assert.equal(wrongCampaign.decision, 'REJECT');
  assert.ok(wrongCampaign.reason_codes.includes('CAMPAIGN_ID_MISMATCH'));

  assert.equal(toCanonicalEbayOffer({ ...exact.offer, marketplace: 'EBAY_US' }, { campaignId: CAMPAIGN }), null);
  assert.equal(toCanonicalEbayOffer({ ...exact.offer, ships_to_nl: false, shipping_status: 'SHIPPING_UNKNOWN' }, { campaignId: CAMPAIGN }), null);
  assert.equal(toCanonicalEbayOffer({ ...exact.offer, affiliate_url: 'https://www.ebay.nl/itm/1?campid=9999999999' }, { campaignId: CAMPAIGN }), null);
});

test('Phase 122 — 5. quota budget, checkpoint resume and production checks stay fail-closed', async () => {
  assert.equal(quotaAfter.search_quota.remaining, 700);
  assert.ok(quotaAfter.search_quota.remaining > 400, 'quota reserve must remain');
  assert.equal(results.summary.ebay_quota_remaining_before, 3040);
  assert.equal(results.summary.ebay_quota_remaining_after, 700);
  assert.equal(results.summary.ebay_total_quota_calls_used, 2340);
  assert.equal(results.summary.ebay_search_calls, 1968);
  assert.equal(results.summary.ebay_get_item_calls, 372);
  assert.equal(results.summary.average_search_calls_per_part, 3.94);
  assert.equal(results.summary.average_calls_per_part, 4.42);
  assert.equal(results.summary.new_first_direct_buy_links, 41);
  assert.equal(results.summary.new_ebay_accepted_offers, 42);
  assert.equal(results.summary.new_ebay_active_offers, 41);
  assert.equal(results.summary.new_ebay_extra_accepted_offers_not_imported, 1);

  const part = '11251201607';
  let calls = 0;
  const quotaClient = {
    searchItems: async () => {
      calls += 1;
      return { success: false, items: [], errors: ['quota exhausted'], rate_limit: { remaining: 0 } };
    }
  };
  const search = new EbayResumablePartSearch({ apiClient: quotaClient, marketplaces: ['EBAY_NL'], enrich: false, maxEnrichments: 0 });
  const first = await search.searchPart({ partNumber: part, mode: 'exact', maxQueries: 3 });
  assert.equal(first.unfinished, true);
  assert.equal(first.decision, 'UNFINISHED');
  assert.equal(first.ledger.complete, false);
  assert.equal(first.summary.api_calls, 0);
  assert.ok(first.open_queries > 0);
  assert.ok(first.errors.length > 0);
  assert.equal(calls, 1, 'the first failed query stops the marketplace instead of burning the plan');

  const resumeClient = {
    searchItems: async () => ({
      success: true,
      items: [],
      stats: { raw_count: 0, client_passed_count: 0, client_rejected_count: 0 }
    })
  };
  const resume = new EbayResumablePartSearch({ apiClient: resumeClient, marketplaces: ['EBAY_NL'], enrich: false, maxEnrichments: 0 });
  const second = await resume.searchPart({ partNumber: part, mode: 'exact', maxQueries: 3, ledger: first.ledger });
  assert.equal(second.unfinished, false);
  assert.equal(second.ledger.complete, true);
  assert.equal(second.decision, 'NO_LISTING_FOUND');
  assert.ok(second.summary.api_calls > 0);
  assert.equal(second.open_queries, 0);

  const productionChecksPath = path.join(root, 'output/phase122/production_checks.json');
  if (fs.existsSync(productionChecksPath)) {
    const checks = JSON.parse(fs.readFileSync(productionChecksPath, 'utf8'));
    assert.equal(checks.checked, 41);
    assert.equal(checks.passed, 41);
    assert.equal(checks.failed, 0);
    for (const row of checks.checks) {
      assert.equal(row.status, 'PASS', `${row.part_number} production check failed`);
      assert.equal(row.nl.http_status, 200);
      assert.equal(row.nl.direct_buy_link_visible, true);
      assert.equal(row.snapshot.part_buyable, true);
    }
  } else {
    for (const row of results.imported_offers) {
      assert.equal(row.production_check.status, 'PENDING_DEPLOY');
    }
  }
});

test('Phase 122 — 6. machine-readable results list every candidate with the required fields', () => {
  assert.equal(results.parts.length, 500);
  assert.equal(results.candidates.length, 1206);
  assert.equal(results.imported_offers.length, 41);
  const required = [
    'part_number', 'marketplace', 'item_id', 'evidence_source', 'evidence_status',
    'review_reason', 'supplemented_evidence', 'activation_status', 'first_buy_link',
    'production_check', 'commercial_priority'
  ];
  for (const candidate of results.candidates) {
    for (const key of required) assert.ok(Object.prototype.hasOwnProperty.call(candidate, key), `candidate missing ${key}`);
  }
  assert.equal(results.candidates.filter(c => c.first_buy_link === true).length, 41);
  assert.equal(results.imported_offers.filter(row => row.first_buy_link === true).length, 41);
  assert.equal(results.summary.new_amazon_active_nl, 0);
  assert.equal(results.summary.new_amazon_active_de, 0);
  assert.equal(results.summary.new_unique_amazon_parts, 0);
});

test('Phase 122 — 7. Amazon remains unchanged and its matching policy still works', () => {
  assert.equal(snapshot.amazon_active_offers_count, 3600);
  assert.equal(snapshot.amazon_active_parts_count, 2180);
  assert.equal(results.summary.new_amazon_asins, 0);
  assert.equal(results.summary.new_amazon_ready, 0);

  const nl = evaluateAmazonCandidate({ candidate: listingCandidate(), env: ENV, now: Date.parse('2026-12-17T00:00:00Z') });
  assert.equal(nl.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, nl.reasons.join('; '));
  assert.equal(nl.offer.evidence_route, EVIDENCE_ROUTES.AMAZON_LISTING_COMPATIBLE);
  assert.equal(nl.offer.independent_evidence_url, null);
  assert.equal(nl.offer.marketplace, 'amazon.nl');
  assert.equal(nl.offer.affiliate_tag, 'srihldecoder2-21');
  assert.equal(nl.offer.listing_url, amazonProductUrl('nl', 'B0NL000001'));

  const wrongMarket = evaluateAmazonCandidate({ candidate: listingCandidate({ marketplace: 'amazon.fr' }), env: ENV, now: Date.parse('2026-12-17T00:00:00Z') });
  assert.equal(wrongMarket.status, AMAZON_QUEUE_STATUSES.REJECTED);
  assert.ok(wrongMarket.reasons.includes('UNSUPPORTED_MARKETPLACE'));

  const unknownShipping = evaluateAmazonCandidate({
    candidate: listingCandidate({ delivery_destination_context: null, delivery_evidence: 'GRATIS bezorging' }),
    env: ENV,
    now: Date.parse('2026-12-17T00:00:00Z')
  });
  assert.equal(unknownShipping.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(unknownShipping.reasons.includes('NL_DESTINATION_NOT_EVIDENCED'));
});

test('Phase 122 — 8. boot reconciliation publishes the archive add-only and keeps the existing store', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase122-bootstrap-'));
  try {
    const archivePath = path.join(tmpDir, 'archive.json');
    const storePath = path.join(tmpDir, 'store.json');
    saveEbayOfferStoreStreaming(archivePath, [
      canonicalOffer('11111111111', 'v1|1|0'),
      canonicalOffer('22222222222', 'v1|2|0')
    ], { campaignId: CAMPAIGN });
    saveEbayOfferStoreStreaming(storePath, [canonicalOffer('11111111111', 'v1|1|0')], { campaignId: CAMPAIGN });
    const result = reconcileEbayStoreFromArchive({ archivePath, storePath, campaignId: CAMPAIGN });
    assert.equal(result.applied, true);
    assert.equal(result.added, 1);
    assert.equal(result.verified, true);
    assert.equal(result.verified_active_before, 1);
    assert.equal(result.verified_active_after, 2);
    const summary = loadEbayStoreSummary(storePath, { includeRows: false });
    assert.equal(summary.activeParts.has('11111111111'), true);
    assert.equal(summary.activeParts.has('22222222222'), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 122 — 9. kill-switch still disables the Browse client', async () => {
  const prevEnabled = process.env.EBAY_ENABLED;
  try {
    process.env.EBAY_ENABLED = 'false';
    const client = new EbayBrowseApiClient({
      clientId: 'id',
      clientSecret: 'secret',
      epnCampaignId: CAMPAIGN,
      mockToken: 'token',
      fetchFn: async () => ({ ok: true, status: 200, json: async () => ({}) })
    });
    const res = await client.searchItems({ partNumber: '11251201607', marketplace: 'EBAY_NL' });
    assert.equal(res.success, false);
    assert.match(res.errors[0], /disabled/i);
  } finally {
    process.env.EBAY_ENABLED = prevEnabled;
  }
});
