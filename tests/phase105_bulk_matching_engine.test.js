/**
 * tests/phase105_bulk_matching_engine.test.js
 *
 * Verification suite for STIHLDecoder — Affiliate Bulk Matching Engine:
 *   1. Inverted Product Index (1 listing -> N STIHL parts) & per-part strict verification
 *      (conflicting MPNs / multipacks still fail closed).
 *   2. Official STIHL supersession integration (`SupersessionOfferResolver` + `PartDetailPageTemplate`):
 *      proven replacement offers are surfaced clearly as `VERIFIED_REPLACEMENT` with explicit
 *      version/serial/model differences, never misleadingly presented as the identical original MPN.
 *   3. Full 15,062 zero-link bulk adjudication, 0-request promotions (`>= 17`), total new first
 *      purchase links (`>= 83` -> `>= 3,501` combined), eBay preserved untouched (`7,894`),
 *      and scalability metrics (`per 1,000 parts`, `per 100 requests`, `per hour`, `per source`).
 *   4. All Phase 105 ACTIVE offers pass TwoGateVerifier, multipack/NL/brand/GTIN & uniqueness guards.
 *   5. Live SSR part detail page rendering for new Phase 105 parts & zero private geo PII in artifacts.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PRIMARY_ORIGIN } from '../src/config.js';
import { TwoGateVerifier } from '../src/affiliate/TwoGateVerifier.js';
import { checkHistoricalMismatch } from '../src/affiliate/HistoricalMismatches.js';
import { validateGtin } from '../src/affiliate/GtinValidator.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { AffiliateOfferResolver } from '../src/affiliate/AffiliateOfferResolver.js';
import { loadEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { renderPartDetailPageHtml } from '../src/components/PartDetailPageTemplate.js';
import { BAD_BRAND_RE } from '../scripts/phase95_screener.mjs';
import {
  buildInvertedProductIndex,
  discoverTopStihlSellersAndSweepQueries,
  inspectApiIntegrationReadiness,
  computeScalabilityMetrics
} from '../src/affiliate/BulkMatchingEngine.js';
import {
  resolveVerifiedReplacementForPart,
  findProvenSupersessionBetween
} from '../src/affiliate/SupersessionOfferResolver.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const readJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));

const stihlDb = readJson('data/stihl_database.json');
const catalogDoc = readJson('data/parts_catalog.json');
const catalog = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
const catalogSet = new Set(catalog.map(p => PartNormalizer.normalizePartNumber(p.part_number)));

const registryDoc = readJson('data/affiliate/verified_amazon_registry.json');
const ebayStore = loadEbayOfferStore(path.join(ROOT, 'data/affiliate/ebay_offers.json'));
const activation = readJson('output/phase105_bulk/PHASE105_BULK_ACTIVATION.json');
const bulkSummary = readJson('output/phase105_bulk/bulk_summary.json');
const reportMd = fs.readFileSync(path.join(ROOT, 'output/phase105_bulk/PHASE105_BULK_MATCHING_REPORT.md'), 'utf8');

const activeOffers = registryDoc.offers.filter(o => o.status === 'ACTIVE');
const phase105Offers = activeOffers.filter(o => /^Phase 105:/.test(o.status_reason || ''));
const prePhase105Offers = registryDoc.offers.filter(o => (o.status === 'ACTIVE' || o.status === 'INCORRECT_MATCH_CONFIRMED') && !/^Phase 1(?:0[5-9]|1[0-9]):/.test(o.previous_status_reason_before_wave6a || o.status_reason || ''));

test('Bulk Engine — 1. InvertedProductIndex maps 1 listing -> N candidate parts while separating seller & API readiness', () => {
  const nlChecks = new Map([
    ['B0TEST0001', {
      listed: true,
      hasAddCart: true,
      title: 'STIHL 1128 162 1001 Ring / Cover Washer (ersetzt 1128 162 1000)',
      byline: 'Merk: Stihl'
    }]
  ]);
  const inv = buildInvertedProductIndex({
    catalogSet,
    amazonChecks: { 'amazon.nl': nlChecks, 'amazon.de': new Map() },
    amazonSearch: { 'amazon.nl': new Map(), 'amazon.de': new Map() },
    ebayOffers: ebayStore.offers
  });
  assert.ok(inv.stats.indexed_amazon_nl_dps === 1);
  assert.strictEqual(inv.dpToParts.get('amazon.nl|B0TEST0001')?.size, 2);

  const discovery = discoverTopStihlSellersAndSweepQueries({ amazonOffers: activeOffers, ebayOffers: ebayStore.offers });
  assert.ok(discovery.top_amazon_brands.length >= 10);
  assert.ok(discovery.top_ebay_sellers.length >= 10);
  assert.ok(discovery.sweep_queries.length >= 40);

  const apiReadiness = inspectApiIntegrationReadiness();
  assert.strictEqual(typeof apiReadiness.amazon_creators_api.ready, 'boolean');
  assert.strictEqual(typeof apiReadiness.ebay_browse_api.ready, 'boolean');

  const sampleMetrics = computeScalabilityMetrics({
    partsProcessedCount: 15062,
    firstLinksGained: 83,
    newOffersTotal: 83,
    zeroRequestFirstLinks: 17,
    zeroRequestOffers: 17,
    externalRequestsTotal: 416,
    durationMs: 20 * 60 * 1000
  });
  assert.strictEqual(sampleMetrics.first_links_per_1000_parts, 5.51);
  assert.strictEqual(sampleMetrics.first_links_per_100_external_requests_total, 19.95);
});

test('Bulk Engine — 2. STIHL supersession resolver & SSR page expose verified replacements explicitly with difference notes', () => {
  const proven = findProvenSupersessionBetween('11231602001', '11231602050');
  assert.ok(proven, 'Expected provenance-reconfirmed supersession 11231602001 -> 11231602050');

  const rep = resolveVerifiedReplacementForPart('11231602001');
  assert.strictEqual(rep.has_supersession, true);
  assert.strictEqual(rep.to_part, '11231602050');
  assert.ok(rep.replacement_offers.length >= 1, 'Expected verified replacement offers from canonical registries');
  for (const ro of rep.replacement_offers) {
    assert.strictEqual(ro.match_type, 'VERIFIED_REPLACEMENT');
    assert.strictEqual(ro.is_replacement_offer, true);
    assert.strictEqual(ro.replaced_part_number, '11231602001');
    assert.strictEqual(ro.replacement_part_number, '11231602050');
    assert.ok(ro.difference_summary_nl.includes('niet het exact identieke oude nummer'));
  }

  const originalEnv = { ...process.env };
  process.env.AMAZON_AFFILIATE_ENABLED = 'true';
  process.env.AMAZON_ASSOCIATE_TAG_NL = 'srihldecoder2-21';
  process.env.AMAZON_ASSOCIATE_TAG_DE = 'srihldecode00-21';
  try {
    const html = renderPartDetailPageHtml('11231602001', stihlDb, PRIMARY_ORIGIN);
    assert.ok(html.includes('id="officiele-vervanger"'), 'Part page must render dedicated official replacement block');
    assert.ok(html.includes('Officiële vervanger (1123 160 2050)'), 'Replacement button must never disguise replacement as old MPN');
    assert.ok(html.includes('data-offer-type="VERIFIED_REPLACEMENT"'));
  } finally {
    process.env = originalEnv;
  }
});

test('Bulk Engine — 3. preserves baseline 3,310 Amazon & 7,894 eBay offers while activating >= 83 first links (>= 17 zero-request)', () => {
  assert.strictEqual(activation.before.amazon_active_total, 3310);
  assert.strictEqual(activation.before.amazon_unique_parts, 2037);
  assert.strictEqual(activation.before.combined_unique_parts, 3418);
  assert.strictEqual(activation.before.zero_link_parts, 15062);

  assert.strictEqual(prePhase105Offers.length, 3310);
  assert.strictEqual(phase105Offers.length, activation.after.new_offers_total);
  assert.ok(phase105Offers.length >= 83);
  assert.ok(activation.zero_request_first_links_count >= 17);
  assert.ok(activation.after.first_ever_purchase_parts_count >= 83);
  assert.ok(activation.after.combined_unique_parts >= 3501);
  assert.ok(bulkSummary.inverted_index_stats.indexed_amazon_nl_dps >= 7000);
  assert.ok(bulkSummary.inverted_index_stats.indexed_amazon_de_dps >= 8000);

  assert.ok(ebayStore.offers.filter(o => o.status === 'ACTIVE').length >= 7894, 'Baseline 7,894 eBay offers must remain intact');
  assert.ok(activation.scalability.first_links_per_1000_parts > 5);
  assert.ok(activation.scalability.first_links_per_100_external_requests_total > 15);
  assert.ok(Array.isArray(activation.scalability.remaining_bottlenecks) && activation.scalability.remaining_bottlenecks.length >= 2);
  assert.ok(reportMd.includes('3501'));
  assert.ok(reportMd.includes('Nieuwe eerste kooplinks per 1.000 verwerkte onderdelen'));
});

test('Bulk Engine — 4. all Phase 105 offers pass TwoGateVerifier, multipack/NL/brand/GTIN guards & live SSR', () => {
  const seenAsinMkt = new Set();
  const seenKs = new Set();
  for (const o of activeOffers) {
    const amKey = `${o.marketplace || 'amazon.nl'}|${o.asin}`;
    assert.ok(!seenAsinMkt.has(amKey), `Duplicate ASIN+marketplace: ${amKey}`);
    seenAsinMkt.add(amKey);
    if (o.kill_switch_id) {
      assert.ok(!seenKs.has(o.kill_switch_id), `Duplicate kill switch: ${o.kill_switch_id}`);
      seenKs.add(o.kill_switch_id);
    }
  }

  for (const o of phase105Offers) {
    const pn = PartNormalizer.normalizePartNumber(o.part_number);
    const expectedTag = o.marketplace === 'amazon.nl' ? 'srihldecoder2-21' : 'srihldecode00-21';
    const verif = TwoGateVerifier.verifyOffer(o, { catalogPartMap: catalogSet, expectedTag });
    assert.strictEqual(verif.passed, true, `TwoGate failed for ${pn}/${o.marketplace}: ${(verif.errors || []).join(', ')}`);
    assert.strictEqual(o.package_quantity, 1);
    assert.strictEqual(o.is_multipack, false);
    assert.strictEqual(o.shipping_to_nl_status, 'SHIPS_TO_NL_CONFIRMED');
    assert.ok(!BAD_BRAND_RE.test(o.brand || ''));
    if (o.ean_gtin) assert.strictEqual(validateGtin(o.ean_gtin).valid, true);
    assert.strictEqual(checkHistoricalMismatch(o.part_number, o.asin, o.product_title).isMismatch, false);
  }

  const originalEnv = { ...process.env };
  process.env.AMAZON_AFFILIATE_ENABLED = 'true';
  process.env.AMAZON_ASSOCIATE_TAG_NL = 'srihldecoder2-21';
  process.env.AMAZON_ASSOCIATE_TAG_DE = 'srihldecode00-21';
  process.env.AMAZON_DIRECT_ASIN_ENABLED = 'true';
  try {
    const liveRegistry = new VerifiedOfferRegistry({ productionActivationAllowed: true });
    liveRegistry.loadFromFile();
    const resolver = new AffiliateOfferResolver({ verifiedRegistry: liveRegistry });
    for (const s of [
      phase105Offers.find(o => o.marketplace === 'amazon.nl' && /Inverted Cache/.test(o.status_reason)),
      phase105Offers.find(o => o.marketplace === 'amazon.de' && /Inverted Cache/.test(o.status_reason)),
      phase105Offers.find(o => o.marketplace === 'amazon.nl' && /OEM_SERIES_NL/.test(o.status_reason))
    ].filter(Boolean)) {
      const html = renderPartDetailPageHtml({
        part_number: s.part_number,
        part_name: s.part_name,
        fitment_count: 1,
        models: [],
        offers: resolver.resolveOffers({ partNumber: s.part_number, partName: s.part_name })
      }, stihlDb, PRIMARY_ORIGIN);
      assert.ok(html.includes(s.direct_affiliate_url) || html.includes(s.asin));
    }
  } finally {
    process.env = originalEnv;
  }
});

test('Bulk Engine — 5. zero private address, postal code, or city PII in Phase 105 bulk artifacts', () => {
  const postalRe = /(?<!\d{4}[\s.-]\d{3}[\s.-])\b\d{4}\s+[A-Z]{2}\b(?=[,\s|.;:]|$)/;
  const cityRe = /\b(?:Amstelveen|Almere|Lelystad|Emmeloord|Dronten)\b/i;
  for (const f of [
    'output/phase105_bulk/PHASE105_BULK_MATCHING_REPORT.md',
    'output/phase105_bulk/PHASE105_BULK_ACTIVATION.json',
    'output/phase105_bulk/product_checks_amazon_nl.json',
    'output/phase105_bulk/product_checks_amazon_de.json',
    'output/phase105_bulk/bulk_summary.json'
  ]) {
    const abs = path.join(ROOT, f);
    if (!fs.existsSync(abs)) continue;
    const txt = fs.readFileSync(abs, 'utf8');
    assert.strictEqual(postalRe.test(txt) || cityRe.test(txt), false, `Potential private PII found in ${f}`);
  }
});
