/**
 * tests/phase121_first_buy_link_acquisition.test.js
 *
 * Phase 121 — First Buy-Link Acquisition (Amazon + eBay).
 *
 * Verifies the persisted acquisition result and the existing safety contracts:
 *  - 250 workstock parts processed in bounded batches of max 25;
 *  - 17 new first direct buy links imported add-only into the eBay archive;
 *  - exact part matching, product type, conflicting MPN, kit/multipack,
 *    NL shipping and EPN campaign checks stay fail-closed;
 *  - Amazon Route B still works without an external ASIN document;
 *  - quota stops and checkpoints resume without claiming a false empty result;
 *  - existing ACTIVE offers, analytics, scheduler and kill-switches stay intact.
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
  classifyMeasuredOffer,
  importMeasuredOffers,
  loadProductionBuyableParts
} from '../src/affiliate/MeasuredOfferImporter.js';
import { reconcileEbayStoreFromArchive } from '../src/affiliate/EbayStoreBootstrap.js';
import { evaluateAmazonCandidate, activateContinuousOffer } from '../src/affiliate/AmazonContinuousEngine.js';
import { AMAZON_QUEUE_STATUSES } from '../src/affiliate/AmazonContinuousQueue.js';
import { EVIDENCE_ROUTES } from '../src/affiliate/AmazonMatchingPolicy.js';
import { buildAffiliateOverview } from '../src/analytics/AffiliateOverview.js';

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

const workstock = readJson('output/phase120/commercial_workstock.json');
const receipt = readJson('output/phase121/ebay_import_receipt.json');
const snapshot = readJson('output/phase121/buyable_before.json');
const archiveSummary = loadEbayStoreSummary(path.join(root, 'data/affiliate/ebay_offers.json'), { includeRows: false });
const importedParts = new Set(receipt.imported.map(row => row.part_number));

function ebayItem(overrides = {}) {
  return {
    itemId: 'v1|121000000001|0',
    title: 'STIHL 1125 120 1607 luchtfilter',
    mpn: '1125 120 1607',
    brand: 'STIHL',
    seller: { username: 'phase121_seller' },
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
    seller_name: 'phase121_seller',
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
    checked_at: '2026-12-13T10:00:00Z',
    independent_evidence_url: null,
    ...overrides
  };
}

test('Phase 121 — 1. archive holds 17 new first buy links and keeps every existing ACTIVE offer', () => {
  assert.equal(receipt.counts.measured_offers, 18);
  assert.equal(receipt.counts.ready_to_activate, 18);
  assert.equal(receipt.counts.part_already_buyable, 0);
  assert.equal(receipt.counts.rejected, 0);
  assert.equal(receipt.import.records_selected, 17);
  assert.equal(receipt.import.unique_parts_selected, 17);
  assert.equal(receipt.import.expected_new_production_parts, 17);
  assert.equal(receipt.import.added, 17);
  assert.equal(receipt.import.updated, 0);
  assert.equal(receipt.import.verified, true);
  assert.equal(receipt.archive.active_after, receipt.archive.active_before + 17);
  assert.equal(receipt.archive.active_before, 11070);
  assert.equal(receipt.archive.active_after, 11087);
  assert.ok(archiveSummary.active >= 11087, 'Phase 121 offers remain in the archive');
  assert.ok(archiveSummary.activeParts.size >= 4052, 'Phase 121 parts remain in the archive');
  assert.equal(importedParts.size, 17);

  const allowedMatchTypes = new Set(['EXACT_MPN', 'EXACT_PART_NUMBER_WITH_CORROBORATION', 'VERIFIED_REPLACEMENT']);
  const productionBuyable = loadProductionBuyableParts(snapshot);
  for (const row of receipt.imported) {
    assert.match(row.part_number, /^\d{11}$/);
    assert.equal(productionBuyable.has(row.part_number), false, `${row.part_number} was not buyable before Phase 121`);
    assert.equal(row.new_part, true);
    assert.ok(['EBAY_NL', 'EBAY_DE'].includes(row.marketplace));
    assert.ok(String(row.affiliate_url).includes(`campid=${CAMPAIGN}`));
  }

  // Read the archive records once to verify the stored safety fields.
  const archive = readJson('data/affiliate/ebay_offers.json');
  const byPart = new Map(archive.offers.filter(o => importedParts.has(o.part_number)).map(o => [o.part_number, o]));
  assert.equal(byPart.size, 17);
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

test('Phase 121 — 2. workstock P0/P1 priority is respected and first buy links are never double counted', () => {
  assert.equal(workstock.candidates.length, 250);
  const workstockByPart = new Map(workstock.candidates.map(row => [row.part_number, row]));
  for (const part of importedParts) {
    const row = workstockByPart.get(part);
    assert.ok(row, `${part} must come from the Phase 120 workstock`);
    assert.equal(row.current_buy_coverage.has_direct_buy_link, false);
    assert.equal(row.gsc_category, 'C');
    assert.ok(row.first_party_signals.search_link_clicks >= 1);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase121-import-'));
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

test('Phase 121 — 3. eBay matching rejects wrong part, category, conflicting MPN, kit, shipping and campaign', () => {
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

test('Phase 121 — 4. Amazon Route B works without an external ASIN document, with correct tag and marketplace', () => {
  const nl = evaluateAmazonCandidate({ candidate: listingCandidate(), env: ENV, now: Date.parse('2026-12-14T22:00:00Z') });
  assert.equal(nl.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, nl.reasons.join('; '));
  assert.equal(nl.offer.evidence_route, EVIDENCE_ROUTES.AMAZON_LISTING_COMPATIBLE);
  assert.equal(nl.offer.independent_evidence_url, null);
  assert.equal(nl.offer.marketplace, 'amazon.nl');
  assert.equal(nl.offer.affiliate_tag, 'srihldecoder2-21');
  assert.equal(nl.offer.listing_url, amazonProductUrl('nl', 'B0NL000001'));

  const deCandidate = {
    part_number: '07811201117',
    asin: 'B001PH42LA',
    marketplace: 'amazon.de',
    product_title: 'Stihl Hochleistungs-Getriebefett | für Freischneider und Trimmer | 80 g | 0781 120 1117',
    brand: 'STIHL',
    manufacturer_part_number: '0781 120 1117',
    checked_at: '2026-12-11T01:04:41.265Z',
    listing_observed_at: '2026-12-11T01:04:41.265Z',
    delivery_status: null,
    delivery_evidence: 'GRATIS Lieferung Lieferung nach 10115 Berlin',
    delivery_destination_context: 'DE_CONFIRMED',
    delivery_evidence_date: '2026-12-11T01:04:41.265Z',
    ships_to_nl: null,
    ships_to_de: true,
    shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
    shipping_evidence_url: amazonProductUrl('de', 'B001PH42LA'),
    last_shipping_verified_de: '2026-12-11T01:04:41.265Z',
    shipping_checked_at_de: '2026-12-11T01:04:41.265Z',
    shipping_evidence_de: {
      source: 'DE11_ALTERNATIVE_ASIN_CAPTURE',
      marketplace: 'amazon.de',
      asin: 'B001PH42LA',
      url: amazonProductUrl('de', 'B001PH42LA'),
      postcode: '10115',
      delivery_location: '10115 Berlin',
      delivery_text: 'GRATIS Lieferung Lieferung nach 10115 Berlin',
      checked_at: '2026-12-11T01:04:41.265Z',
      confirmed: true,
      confirmed_at: '2026-12-11T01:04:41.265Z'
    },
    independent_evidence_url: null
  };
  const de = evaluateAmazonCandidate({ candidate: deCandidate, env: ENV, now: Date.parse('2026-12-14T22:00:00Z') });
  assert.equal(de.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, de.reasons.join('; '));
  assert.equal(de.offer.evidence_route, EVIDENCE_ROUTES.AMAZON_LISTING_COMPATIBLE);
  assert.equal(de.offer.marketplace, 'amazon.de');
  assert.equal(de.offer.affiliate_tag, 'srihldecode00-21');
  assert.equal(de.offer.listing_url, amazonProductUrl('de', 'B001PH42LA'));

  const wrongMarket = evaluateAmazonCandidate({ candidate: listingCandidate({ marketplace: 'amazon.fr' }), env: ENV, now: Date.parse('2026-12-14T22:00:00Z') });
  assert.equal(wrongMarket.status, AMAZON_QUEUE_STATUSES.REJECTED);
  assert.ok(wrongMarket.reasons.includes('UNSUPPORTED_MARKETPLACE'));

  const unknownShipping = evaluateAmazonCandidate({
    candidate: listingCandidate({ delivery_destination_context: null, delivery_evidence: 'GRATIS bezorging' }),
    env: ENV,
    now: Date.parse('2026-12-14T22:00:00Z')
  });
  assert.equal(unknownShipping.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(unknownShipping.reasons.includes('NL_DESTINATION_NOT_EVIDENCED'));

  const existing = evaluateAmazonCandidate({
    candidate: listingCandidate(),
    registry: { getOffer: () => ({ status: 'ACTIVE', kill_switch_id: 'KILL_KEEP' }) },
    env: ENV,
    now: Date.parse('2026-12-14T22:00:00Z')
  });
  assert.equal(existing.status, AMAZON_QUEUE_STATUSES.ALREADY_ACTIVE);
});

test('Phase 121 — 5. quota stops keep the checkpoint open and resume completes without a false empty result', async () => {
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
});

test('Phase 121 — 6. all 250 workstock parts were processed in bounded batches with complete checkpoints', () => {
  const batchDir = path.join(root, 'output/phase121/batches');
  const files = fs.readdirSync(batchDir).filter(name => /^batch_\d+\.json$/.test(name)).sort();
  assert.equal(files.length, 10);
  let parts = 0;
  let calls = 0;
  let activeParts = 0;
  let activeOffers = 0;
  let reused = 0;
  const decisions = {};
  for (const file of files) {
    const batch = JSON.parse(fs.readFileSync(path.join(batchDir, file), 'utf8'));
    assert.ok(batch.parts_processed <= 25, `${file} exceeds the 25-part batch limit`);
    assert.ok(batch.quota_remaining_after > 0, `${file} must stop before quota exhaustion`);
    parts += batch.parts_processed;
    calls += batch.api_calls_this_run;
    activeParts += batch.active_parts_this_batch;
    activeOffers += batch.active_offers_this_batch;
    reused += batch.reused_existing_candidates;
    for (const row of batch.part_results) {
      decisions[row.status] = (decisions[row.status] || 0) + 1;
    }
  }
  assert.equal(parts, 250);
  assert.equal(calls, 1500);
  assert.equal(activeParts, 17);
  assert.equal(activeOffers, 18);
  assert.equal(reused, 59);
  assert.equal(decisions.ACCEPT, 17);
  assert.equal(decisions.REVIEW, 63);
  assert.equal(decisions.REJECT, 3);
  assert.equal(decisions.LISTINGS_FILTERED_OUT, 161);
  assert.equal(decisions.NO_LISTING_FOUND, 6);

  const checkpointDir = path.join(root, 'output/phase121/checkpoints');
  const checkpoints = fs.readdirSync(checkpointDir).filter(name => name.endsWith('.json'));
  assert.equal(checkpoints.length, 250);
  for (const file of checkpoints) {
    const ledger = JSON.parse(fs.readFileSync(path.join(checkpointDir, file), 'utf8'));
    assert.equal(ledger.complete, true, `${file} must be complete`);
    assert.notEqual(ledger.decision, 'UNFINISHED');
  }
});

test('Phase 121 — 7. boot reconciliation publishes the archive add-only and keeps the existing store', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase121-bootstrap-'));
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

test('Phase 121 — 8. analytics, scheduler and kill-switches remain operational', async () => {
  const overview = buildAffiliateOverview([
    {
      event_type: 'affiliate_click',
      is_test: 0,
      created_at: '2026-12-16 10:00:00',
      metadata_json: JSON.stringify({
        destination_url: 'https://www.ebay.nl/itm/121000000001?campid=5339245312',
        page_path: '/onderdeelnummer/11251201607/',
        part_number: '11251201607',
        page_type: 'part_detail',
        placement: 'primary',
        product_class: 'OEM',
        offer_id: 'v1|121000000001|0',
        link_type: 'DIRECT_PRODUCT'
      })
    }
  ], { nowMs: Date.parse('2026-12-16T12:00:00Z') });
  assert.equal(overview.schema_version, 'phase119-affiliate-overview-v1');
  assert.equal(overview.clicks.all_time, 1);
  assert.equal(overview.destination_analysis.summary.direct_product_clicks, 1);
  assert.equal(overview.part_signals[0].part_number, '11251201607');

  const evaluation = evaluateAmazonCandidate({ candidate: listingCandidate(), env: ENV, now: Date.parse('2026-12-14T22:00:00Z') });
  assert.equal(evaluation.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION);
  const blocked = activateContinuousOffer({
    offer: evaluation.offer,
    env: { ...ENV, AMAZON_CONTINUOUS_ACTIVATION_ENABLED: 'false' },
    now: Date.parse('2026-12-14T22:00:00Z')
  });
  assert.equal(blocked.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION);
  assert.deepEqual(blocked.reasons, ['ACTIVATION_DISABLED_BY_POLICY']);
  const killSwitch = activateContinuousOffer({
    offer: evaluation.offer,
    env: { ...ENV, AMAZON_DIRECT_ASIN_ENABLED: 'false' },
    now: Date.parse('2026-12-14T22:00:00Z')
  });
  assert.equal(killSwitch.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION);
  assert.deepEqual(killSwitch.reasons, ['ACTIVATION_DISABLED_BY_POLICY']);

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
