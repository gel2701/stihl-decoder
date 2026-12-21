/**
 * tests/phase123_ebay_nl_de_wave3.test.js
 *
 * Phase 123 — eBay NL + DE First Buy-Link Expansion, Wave 3.
 * Covers the minimal dual-market extensions and the persisted Wave 3 outputs:
 *  - separate NL/DE delivery decisions and evidence per candidate;
 *  - missing proof stays NEEDS_EVIDENCE, never a proven impossibility;
 *  - explicit delivery exclusions override a Browse country filter;
 *  - same listing found on multiple marketplace/country targets is merged once;
 *  - correct marketplace, affiliate campaign and destination country;
 *  - existing ACTIVE offers are preserved and P1 countries can gain a new link;
 *  - workstock excludes the 750 Phase 121/122 parts and prioritizes P0/P1.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { EbayResumablePartSearch } from '../src/affiliate/EbayPlannedSearch.js';
import { buildBrowseDeliveryEvidence, SHIPPING_STATUS } from '../src/affiliate/EbayShippingEvidence.js';
import { DE_SHIPPING_STATUS } from '../src/affiliate/DeMarketActivation.js';
import {
  loadEbayStoreSummary,
  saveEbayOfferStoreStreaming,
  loadEbayOfferStore
} from '../src/affiliate/EbayOfferStore.js';
import {
  importMeasuredOffers,
  IMPORT_CLASSIFICATIONS
} from '../src/affiliate/MeasuredOfferImporter.js';
import { selectPublishableEbayOffer } from '../src/affiliate/EbayAffiliateProvider.js';
import { renderPartDetailPageHtml } from '../src/components/PartDetailPageTemplate.js';

const root = path.resolve(import.meta.dirname, '..');
const readJson = relativePath => JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8'));
const CAMPAIGN = '5339245312';
const PART = '11251201607';
process.env.EBAY_ENABLED = 'true';
process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;

const nlUrl = (item = '123000000001') => `https://www.ebay.nl/itm/${item}?mkrid=1346-53482-19255-0&campid=${CAMPAIGN}`;
const deUrl = (item = '223000000001') => `https://www.ebay.de/itm/${item}?mkrid=707-53477-19255-0&campid=${CAMPAIGN}`;

function item(overrides = {}) {
  return {
    itemId: 'v1|223000000001|0',
    title: `STIHL ${PART} luchtfilter`,
    mpn: '1125 120 1607',
    brand: 'STIHL',
    seller: { username: 'wave3_seller' },
    price: { value: '19.90', currency: 'EUR' },
    shippingOptions: [],
    itemAffiliateWebUrl: deUrl(),
    condition: 'NEW',
    marketplace: 'EBAY_DE',
    ...overrides
  };
}

const classification = { type: 'air_filter', models: [], validatedGtins: [] };
const engine = () => new EbayHighVolumeEngine({ apiClient: {}, marketplaces: ['EBAY_NL', 'EBAY_DE'], vendors: ['ALL'] });

test('Phase 123 — 1. one combined decision records separate NL and DE delivery proof and both first buy links', () => {
  const verdict = engine().evaluateOffer(item({
    shippingOptions: [{ shippingCost: { value: '4.99', currency: 'EUR' }, shipToLocations: ['NL', 'DE'] }]
  }), PART, classification, { evaluateBothMarkets: true });
  assert.equal(verdict.decision, 'ACCEPT');
  assert.equal(verdict.status, 'ACTIVE');
  assert.ok(verdict.offer);
  assert.equal(verdict.offer.ships_to_nl, true);
  assert.equal(verdict.offer.ships_to_de, true);
  assert.equal(verdict.offer.shipping_status, SHIPPING_STATUS.CONFIRMED);
  assert.equal(verdict.offer.shipping_status_de, DE_SHIPPING_STATUS.CONFIRMED);
  assert.equal(verdict.offer.shipping_nl_decision, SHIPPING_STATUS.CONFIRMED);
  assert.equal(verdict.offer.shipping_de_decision, DE_SHIPPING_STATUS.CONFIRMED);
  assert.equal(verdict.offer.shipping_nl_evidence.delivery_country, 'NL');
  assert.equal(verdict.offer.shipping_de_evidence.delivery_country, 'DE');
  assert.equal(verdict.offer.shipping_nl_evidence.confirmed, true);
  assert.equal(verdict.offer.shipping_de_evidence.confirmed, true);
  assert.equal(verdict.offer.marketplace, 'EBAY_DE');
  assert.match(verdict.offer.affiliate_url, /ebay\.de/);
  assert.match(verdict.offer.affiliate_url, new RegExp(`campid=${CAMPAIGN}`));
  assert.match(verdict.offer.affiliate_url_de, /mkrid=707-53477-19255-0/);
});

test('Phase 123 — 2. missing delivery proof is NEEDS_EVIDENCE and never a proven impossibility', () => {
  const verdict = engine().evaluateOffer(item(), PART, classification, { evaluateBothMarkets: true });
  assert.equal(verdict.decision, 'REVIEW');
  assert.equal(verdict.status, 'NEEDS_EVIDENCE');
  assert.ok(verdict.reason_codes.includes('SHIPPING_NOT_CONFIRMED'));
  assert.equal(verdict.offer.ships_to_nl, false);
  assert.equal(verdict.offer.ships_to_de, false);
  assert.equal(verdict.offer.shipping_nl_decision, SHIPPING_STATUS.UNKNOWN);
  assert.equal(verdict.offer.shipping_de_decision, DE_SHIPPING_STATUS.UNKNOWN);
  assert.deepEqual(verdict.evidence_gaps, ['SHIPPING_TO_NL', 'SHIPPING_TO_DE']);
});

test('Phase 123 — 3. contradictory shipping excludes DE while NL stays confirmed; evidence stays separate', () => {
  const verdict = engine().evaluateOffer(item({
    shippingOptions: [{
      shippingCost: { value: '4.99', currency: 'EUR' },
      shipToLocations: ['NL'],
      regionExcluded: [{ regionName: 'DE' }]
    }],
    itemAffiliateWebUrl: nlUrl()
  }), PART, classification, {
    evaluateBothMarkets: true,
    browseDeliveryEvidenceDe: buildBrowseDeliveryEvidence({
      deliveryCountry: 'DE', marketplaceId: 'EBAY_DE', httpStatus: 200, applied: true, itemCount: 1
    })
  });
  assert.equal(verdict.decision, 'ACCEPT');
  assert.equal(verdict.offer.ships_to_nl, true);
  assert.equal(verdict.offer.ships_to_de, false);
  assert.equal(verdict.offer.shipping_nl_decision, SHIPPING_STATUS.CONFIRMED);
  assert.equal(verdict.offer.shipping_de_decision, DE_SHIPPING_STATUS.DOES_NOT_SHIP);
  assert.equal(verdict.offer.shipping_nl_evidence.delivery_country, 'NL');
  assert.equal(verdict.offer.shipping_de_evidence.confirmed, false);
  assert.equal(verdict.offer.affiliate_url_de, undefined);
});

test('Phase 123 — 4. same listing on multiple marketplace/country targets is merged and evaluated once', async () => {
  const calls = [];
  const mockClient = {
    async searchItems(params = {}) {
      calls.push({ marketplace: params.marketplace, deliveryCountry: params.deliveryCountry });
      const country = params.deliveryCountry || 'NL';
      const returned = params.marketplace === 'EBAY_DE';
      return {
        success: true,
        items: returned ? [{
          item_id: 'v1|223000000001|0',
          title: `STIHL ${PART} luchtfilter`,
          mpn: '1125 120 1607',
          brand: 'STIHL',
          shipping_options: [],
          itemAffiliateWebUrl: deUrl(),
          marketplace: params.marketplace,
          delivery_country: country
        }] : [],
        raw_count: returned ? 1 : 0,
        delivery_country: country,
        delivery_evidence: buildBrowseDeliveryEvidence({
          deliveryCountry: country,
          marketplaceId: params.marketplace,
          httpStatus: 200,
          applied: true,
          itemCount: returned ? 1 : 0,
          queries: params.queryPlan || []
        }),
        stats: { raw_count: returned ? 1 : 0, client_passed_count: returned ? 1 : 0, client_rejected_count: 0 },
        errors: []
      };
    }
  };
  const dualEngine = new EbayHighVolumeEngine({
    apiClient: mockClient,
    marketplaces: ['EBAY_NL', 'EBAY_DE'],
    vendors: ['ALL'],
    enrich: false,
    maxEnrichments: 0
  });
  const search = new EbayResumablePartSearch({
    apiClient: mockClient,
    marketplaces: ['EBAY_NL', 'EBAY_DE'],
    searchTargets: [
      { marketplace: 'EBAY_NL', deliveryCountry: 'NL' },
      { marketplace: 'EBAY_NL', deliveryCountry: 'DE' },
      { marketplace: 'EBAY_DE', deliveryCountry: 'DE' },
      { marketplace: 'EBAY_DE', deliveryCountry: 'NL' }
    ],
    evaluateBothMarkets: true,
    enrich: false,
    maxEnrichments: 0,
    engine: dualEngine
  });
  const result = await search.searchPart({ partNumber: PART, mode: 'exact', maxQueries: 1 });
  assert.deepEqual(calls.map(call => `${call.marketplace}:${call.deliveryCountry}`).sort(),
    ['EBAY_DE:DE', 'EBAY_DE:NL', 'EBAY_NL:DE', 'EBAY_NL:NL']);
  assert.equal(result.decision, 'ACCEPT');
  assert.equal(result.candidates.active.length, 1, 'same listing is one candidate');
  const offer = result.candidates.active[0];
  assert.equal(offer.marketplace, 'EBAY_DE');
  assert.equal(offer.ships_to_nl, true);
  assert.equal(offer.ships_to_de, true);
  assert.equal(offer.shipping_nl_evidence.delivery_country, 'NL');
  assert.equal(offer.shipping_de_evidence.delivery_country, 'DE');
  assert.ok(result.ledger.marketplaces['EBAY_DE:DE']);
  assert.ok(result.ledger.marketplaces['EBAY_DE:NL']);
  assert.equal(result.summary.api_calls, 4);
});

test('Phase 123 — 5. wrong marketplace URL or campaign cannot claim DE delivery activation', () => {
  const onlyDe = engine().evaluateOffer(item({
    itemAffiliateWebUrl: nlUrl(),
    shippingOptions: [{ shippingCost: { value: '4.99', currency: 'EUR' }, shipToLocations: ['DE'] }]
  }), PART, classification, { evaluateBothMarkets: true });
  assert.equal(onlyDe.decision, 'REVIEW');
  assert.equal(onlyDe.status, 'NEEDS_EVIDENCE');
  assert.equal(onlyDe.first_blocking_step, 'DE_AFFILIATE_URL_UNAVAILABLE');
  assert.equal(onlyDe.offer.ships_to_de, false);
  assert.equal(onlyDe.offer.shipping_de_decision, DE_SHIPPING_STATUS.CONFIRMED);

  const wrongCampaign = engine().evaluateOffer(item({
    itemAffiliateWebUrl: `https://www.ebay.de/itm/223000000001?mkrid=707-53477-19255-0&campid=999`,
    shippingOptions: [{ shipToLocations: ['DE'] }]
  }), PART, classification, { evaluateBothMarkets: true });
  assert.equal(wrongCampaign.decision, 'REJECT');
  assert.ok(wrongCampaign.reason_codes.includes('CAMPAIGN_ID_MISMATCH'));
});

test('Phase 123 — 6. a P1 part already buyable in NL can import a new DE offer without losing existing ACTIVE', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase123-import-'));
  const storePath = path.join(dir, 'run', 'ebay_offers.json');
  const archivePath = path.join(dir, 'archive', 'ebay_offers.json');
  const existing = {
    part_number: PART,
    item_id: 'v1|123000000001|0',
    marketplace: 'EBAY_NL',
    decision: 'ACCEPT',
    status: 'ACTIVE',
    match_type: 'EXACT_MPN',
    title: `STIHL ${PART} luchtfilter`,
    mpn: PART,
    brand: 'STIHL',
    item_price: 19.9,
    currency: 'EUR',
    ships_to_nl: true,
    shipping_status: SHIPPING_STATUS.CONFIRMED,
    shipping_evidence: { source: 'BROWSE_DELIVERY_COUNTRY_FILTER', delivery_country: 'NL', confirmed: true, confirmed_at: new Date().toISOString() },
    affiliate_url: nlUrl(),
    checked_at: new Date().toISOString()
  };
  const newDe = {
    ...existing,
    item_id: 'v1|223000000001|0',
    marketplace: 'EBAY_DE',
    ships_to_nl: false,
    shipping_status: SHIPPING_STATUS.UNKNOWN,
    shipping_evidence: null,
    ships_to_de: true,
    shipping_status_de: DE_SHIPPING_STATUS.CONFIRMED,
    shipping_evidence_de: { source: 'BROWSE_DELIVERY_COUNTRY_FILTER', delivery_country: 'DE', confirmed: true, confirmed_at: new Date().toISOString() },
    affiliate_url: deUrl(),
    affiliate_url_de: deUrl()
  };
  saveEbayOfferStoreStreaming(storePath, [newDe], { campaignId: CAMPAIGN });
  saveEbayOfferStoreStreaming(archivePath, [existing], { campaignId: CAMPAIGN });
  const receipt = importMeasuredOffers({
    measured: [{ part_number: PART, marketplace: 'EBAY_DE', item_id: newDe.item_id }],
    sourceStorePath: storePath,
    productionSnapshot: {
      buyable_part_numbers: [PART],
      marketplace_by_part: { [PART]: ['ebay.nl'] },
      delivery_markets_by_part: { [PART]: ['nl'] }
    },
    archivePath,
    campaignId: CAMPAIGN,
    includeRunStoreDeltas: false
  });
  assert.equal(receipt.classifications[0].classification, IMPORT_CLASSIFICATIONS.PART_ALREADY_BUYABLE);
  assert.equal(receipt.classifications[0].reason, 'NEW_DELIVERY_MARKET_DE');
  assert.equal(receipt.counts.extra_offer_visible, 1);
  assert.equal(receipt.import.records_selected, 1);
  assert.equal(receipt.import.extra_offers_on_buyable_parts, 1);
  assert.equal(receipt.import.added, 1);
  const archive = loadEbayOfferStore(archivePath);
  assert.equal(archive.offers.length, 2);
  assert.ok(archive.offers.some(offer => offer.marketplace === 'EBAY_NL' && offer.ships_to_nl === true));
  assert.ok(archive.offers.some(offer => offer.marketplace === 'EBAY_DE' && offer.ships_to_de === true));
});

test('Phase 123 — 7. workstock and coverage baseline respect the 750 excluded parts and P0/P1 priority', () => {
  const workstock = readJson('output/phase123/commercial_workstock.json');
  const baseline = readJson('output/phase123/coverage_baseline.json');
  const phase121 = readJson('output/phase121/phase121_results.json');
  const phase122 = readJson('output/phase122/phase122_results.json');
  const excluded = new Set([
    ...phase121.parts.map(row => String(row.part_number).replace(/[^0-9]/g, '')),
    ...phase122.parts.map(row => String(row.part_number).replace(/[^0-9]/g, ''))
  ]);
  assert.equal(workstock.candidates.length, 650);
  assert.equal(workstock.summary.groups_selected.P0, 500);
  assert.equal(workstock.summary.groups_selected.P1, 150);
  assert.equal(workstock.candidates.filter(row => excluded.has(row.part_number)).length, 0);
  assert.equal(new Set(workstock.candidates.map(row => row.part_number)).size, 650);
  assert.equal(baseline.strict_measured.neither_count, 10876);
  assert.equal(baseline.strict_measured.nl_only_count, 3848);
  assert.equal(baseline.strict_measured.de_only_count, 0);
  assert.equal(baseline.strict_measured.both_count, 3756);
});

test('Phase 123 — 8. import is add-only, preserves existing ACTIVE and reports first DE and combined growth', () => {
  const receipt = readJson('output/phase123/ebay_import_receipt.json');
  const results = readJson('output/phase123/phase123_results.json');
  assert.equal(receipt.counts.measured_offers, 46);
  assert.equal(receipt.counts.ready_to_activate, 13);
  assert.equal(receipt.counts.rejected, 0);
  assert.equal(receipt.import.added, 38);
  assert.equal(receipt.import.updated, 0);
  assert.equal(receipt.import.verified, true);
  assert.equal(receipt.import.expected_new_production_parts, 13);
  assert.equal(receipt.archive.active_after, receipt.archive.active_before + 38);
  assert.equal(receipt.archive.nl_after, receipt.archive.nl_before + 22);
  assert.equal(receipt.archive.de_after, receipt.archive.de_before + 16);
  assert.equal(results.summary.first_nl_buy_opportunities, 0);
  assert.equal(results.summary.first_de_buy_opportunities, 16);
  assert.equal(results.summary.first_combined_buy_opportunities, 13);
  assert.equal(results.summary.coverage_after.nl_total, 7604);
  assert.equal(results.summary.coverage_after.de_total, 3772);
  assert.equal(results.summary.coverage_after.combined_total, 7617);
  assert.equal(results.summary.coverage_after.de_only_count, 13);
  assert.equal(results.summary.coverage_after.both_count, 3759);
  assert.ok(Array.isArray(results.candidates));
  const active = results.candidates.filter(row => row.active_status === 'ACTIVE');
  assert.equal(active.length, 38);
  assert.ok(active.every(row => row.product_identity_proof?.match_type && row.shipping_nl_decision && row.shipping_de_decision));
  assert.equal(active.filter(row => row.first_de_buy_opportunity).length, 16);
  assert.equal(new Set(active.filter(row => row.first_combined_buy_opportunity).map(row => row.part_number)).size, 13);
});

test('Phase 123 — 9. a DE-only ACTIVE offer is never published as a direct NL buy link or NL shipping badge', () => {
  const deOnlyStored = {
    part_number: PART,
    item_id: 'v1|223000000001|0',
    marketplace: 'EBAY_DE',
    marketplace_id: 'EBAY_DE',
    status: 'ACTIVE',
    decision: 'ACCEPT',
    match_type: 'EXACT_MPN',
    title: `STIHL ${PART} Luftfilter`,
    ships_to_nl: false,
    shipping_status: 'SHIPPING_UNKNOWN',
    shipping_evidence: { delivery_country: 'NL', confirmed: false },
    ships_to_de: true,
    shipping_status_de: DE_SHIPPING_STATUS.CONFIRMED,
    shipping_evidence_de: { delivery_country: 'DE', confirmed: true },
    affiliate_url: deUrl(),
    affiliate_url_de: deUrl()
  };
  assert.equal(selectPublishableEbayOffer(deOnlyStored, PART), null);
  assert.equal(selectPublishableEbayOffer(deOnlyStored, PART, { market: 'NL' }), null);
  const deOffer = selectPublishableEbayOffer(deOnlyStored, PART, { market: 'DE' });
  assert.ok(deOffer);
  assert.equal(deOffer.marketplace, 'ebay.de');
  assert.equal(deOffer.ships_to_de, true);
  assert.equal(deOffer.ships_to_nl, false);

  const html = renderPartDetailPageHtml({
    part_number: PART,
    part_name: 'Luchtfilter',
    fitment_count: 1,
    fitments: [],
    offers: [
      deOffer,
      {
        provider: 'amazon',
        marketplace: 'amazon.nl',
        url: `https://www.amazon.nl/s?k=${PART}`,
        match_type: 'SEARCH_LINK'
      }
    ]
  }, null, 'https://www.stihldecoder.nl');
  assert.equal(html.includes('223000000001'), false, 'DE-only item must not appear on the NL page');
  assert.equal(html.includes('Verzending NL bevestigd'), false, 'search fallback must not set the NL shipping badge');
});
