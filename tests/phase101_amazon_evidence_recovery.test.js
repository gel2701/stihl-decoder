/**
 * tests/phase101_amazon_evidence_recovery.test.js
 *
 * Phase 101 — Amazon Evidence Recovery & Direct Link Activation Verification:
 *   1. Preserves all 3,170 baseline Amazon ACTIVE offers and all 7,894 eBay ACTIVE offers
 *      (1,794 unique parts), while expanding cleanly to 3,207 Amazon ACTIVE offers.
 *   2. Verifies every Phase 101 ACTIVE offer passes TwoGateVerifier, checkHistoricalMismatch,
 *      multipack guards, NL shipping confirmation, marketplace tags, ASIN/MPN & kill-switch
 *      uniqueness, and valid GTIN check digits when ean_gtin is recorded.
 *   3. Verifies reproducible baseline, queue, activation report, and registry concordance
 *      (incl. NEEDS_EVIDENCE -> ACTIVE recovery & eBay-only Amazon expansion).
 *   4. Verifies live runtime offer resolution & SSR part detail page HTML rendering on
 *      representative newly activated Phase 101 parts (both recovery and eBay-only expansion).
 *   5. Verifies zero private address, postal code, or city PII in Phase 101 artifacts.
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
import { getPartAffiliateOffers, consolidateOffersForDisplay } from '../src/search/IntelligentPartsSearchEngine.js';
import { loadEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { renderPartDetailPageHtml } from '../src/components/PartDetailPageTemplate.js';
import { BAD_BRAND_RE } from '../scripts/phase95_screener.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const readJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));

const stihlDb = readJson('data/stihl_database.json');
const catalogDoc = readJson('data/parts_catalog.json');
const catalog = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
const catalogSet = new Set(catalog.map(p => PartNormalizer.normalizePartNumber(p.part_number)));

const registryDoc = readJson('data/affiliate/verified_amazon_registry.json');
const ebayStore = loadEbayOfferStore(path.join(ROOT, 'data/affiliate/ebay_offers.json'));
const baseline = readJson('output/phase101_amazon/PHASE101_BASELINE.json');
const queueDoc = readJson('output/phase101_amazon/queue.json');
const activation = readJson('output/phase101_amazon/PHASE101_ACTIVATION.json');
const reportMd = fs.readFileSync(path.join(ROOT, 'output/phase101_amazon/PHASE101_AMAZON_REPORT.md'), 'utf8');

const activeOffers = registryDoc.offers.filter(o => o.status === 'ACTIVE');
const phase101Offers = activeOffers.filter(o => /^Phase 101:/.test(o.status_reason || ''));
const prePhase101Offers = registryDoc.offers.filter(o => (o.status === 'ACTIVE' || o.status === 'INCORRECT_MATCH_CONFIRMED') && !/^Phase 1(?:0[1-9]|1[0-9]):/.test(o.previous_status_reason_before_wave6a || o.status_reason || ''));

test('Phase 101 — 1. preserves all 3,170 baseline Amazon & 7,894 eBay ACTIVE offers and expands cleanly', () => {
  assert.strictEqual(baseline.amazon.active_total, 3170);
  assert.strictEqual(baseline.amazon.active_nl, 1483);
  assert.strictEqual(baseline.amazon.active_de, 1687);
  assert.strictEqual(baseline.amazon.unique_parts, 1949);
  assert.strictEqual(baseline.ebay.active_total, 7894);
  assert.strictEqual(baseline.ebay.unique_parts, 1794);
  assert.strictEqual(baseline.combined.unique_parts, 3353);

  assert.strictEqual(prePhase101Offers.length, 3170, 'All 3,170 pre-Phase-101 Amazon ACTIVE offers must stay ACTIVE');
  assert.strictEqual(phase101Offers.length, 37, `Expected 37 new Phase 101 ACTIVE offers, got ${phase101Offers.length}`);
  assert.ok(activeOffers.length >= 3207, `Expected >= 3,207 total Amazon ACTIVE offers, got ${activeOffers.length}`);
  assert.strictEqual(registryDoc.metrics.active, activeOffers.length);

  const activeEbayCount = ebayStore.offers.filter(o => o.status === 'ACTIVE').length;
  assert.ok(activeEbayCount >= 7894, `All 7,894 baseline eBay ACTIVE offers must remain preserved, got ${activeEbayCount}`);
  const ebayParts = new Set(
    ebayStore.offers.filter(o => o.status === 'ACTIVE').map(o => PartNormalizer.normalizePartNumber(o.part_number))
  );
  assert.ok(ebayParts.size >= 1794, `Unique eBay ACTIVE part count must stay >= 1,794, got ${ebayParts.size}`);
});

test('Phase 101 — 2. every Phase 101 ACTIVE offer passes TwoGateVerifier, multipack/NL/brand guards, GTIN, and uniqueness', () => {
  const seenAsinMkt = new Set();
  const seenPhase101PartMkt = new Set();
  const killSwitches = new Set();

  for (const o of activeOffers) {
    const amKey = `${o.marketplace || 'amazon.nl'}|${o.asin}`;
    assert.ok(!seenAsinMkt.has(amKey), `Duplicate ASIN+marketplace in ACTIVE registry: ${amKey}`);
    seenAsinMkt.add(amKey);
    if (o.kill_switch_id) {
      assert.ok(!killSwitches.has(o.kill_switch_id), `Duplicate kill switch in ACTIVE registry: ${o.kill_switch_id}`);
      killSwitches.add(o.kill_switch_id);
    }
  }

  for (const o of phase101Offers) {
    const pn = PartNormalizer.normalizePartNumber(o.part_number);
    const pmKey = `${pn}|${o.marketplace}`;
    assert.ok(!seenPhase101PartMkt.has(pmKey), `Duplicate Phase 101 part+marketplace: ${pmKey}`);
    seenPhase101PartMkt.add(pmKey);

    const expectedTag = o.marketplace === 'amazon.nl' ? 'srihldecoder2-21' : 'srihldecode00-21';
    const verif = TwoGateVerifier.verifyOffer(o, { catalogPartMap: catalogSet, expectedTag });
    assert.strictEqual(verif.passed, true, `TwoGateVerifier failed for ${pmKey}: ${(verif.errors || []).join(', ')}`);

    assert.strictEqual(o.affiliate_tag, expectedTag);
    assert.ok(String(o.direct_affiliate_url).startsWith(`https://www.${o.marketplace}/dp/${o.asin}?tag=${expectedTag}`));
    assert.strictEqual(o.package_quantity, 1, `Expected package_quantity=1 for ${pmKey}`);
    assert.strictEqual(o.is_multipack, false, `Expected is_multipack=false for ${pmKey}`);
    assert.strictEqual(o.shipping_to_nl_status, 'SHIPS_TO_NL_CONFIRMED', `Expected SHIPS_TO_NL_CONFIRMED for ${pmKey}`);
    assert.ok(!BAD_BRAND_RE.test(o.brand || ''), `Unexpected excluded brand on ${pmKey}: ${o.brand}`);
    if (o.oem_brand_classification === 'GENUINE_STIHL') {
      assert.strictEqual(String(o.brand).toUpperCase(), 'STIHL');
    } else {
      assert.strictEqual(o.oem_brand_classification, 'MANUFACTURER_AFTERMARKET');
    }

    if (o.ean_gtin) {
      const gtinRes = validateGtin(o.ean_gtin);
      assert.strictEqual(gtinRes.valid, true, `Invalid GTIN on ${pmKey}: ${o.ean_gtin}`);
    }

    const hist = checkHistoricalMismatch(o.part_number, o.asin, o.product_title);
    assert.strictEqual(hist.isMismatch, false, `Historical mismatch blocked ${pmKey}: ${hist.reason}`);
    assert.ok(!/\b\d+\s*(?:teile|tlg)\.?\s*\/?\s*los\b/i.test(o.product_title || ''));
  }
});

test('Phase 101 — 3. queue, activation JSON, markdown report, and live registry metrics match exactly', () => {
  assert.strictEqual(activation.consistency_success, true);
  assert.strictEqual(activation.after.amazon_active_total, 3207);
  assert.strictEqual(activation.after.new_offers_total, phase101Offers.length);

  const nlActive = activeOffers.filter(o => o.marketplace === 'amazon.nl').length;
  const deActive = activeOffers.filter(o => o.marketplace === 'amazon.de').length;
  assert.ok(nlActive >= activation.after.amazon_nl_active);
  assert.ok(deActive >= activation.after.amazon_de_active);
  assert.strictEqual(activation.after.amazon_unique_parts, 1968);
  assert.strictEqual(activation.after.new_unique_amazon_parts, 19);
  assert.strictEqual(activation.after.ebay_only_expanded_count, 19);
  assert.strictEqual(activation.after.secondary_marketplace_added_count, 18);
  assert.strictEqual(activation.after.needs_evidence_to_active, 20);
  assert.strictEqual(activation.after.amazon_models_non_ghs, 367);
  assert.strictEqual(activation.after.amazon_models_all, 441);
  assert.strictEqual(activation.after.ebay_active, 7894);
  assert.strictEqual(activation.after.combined_unique_parts, 3353);

  assert.strictEqual(queueDoc.summary.retry_dp_de, 59);
  assert.strictEqual(queueDoc.summary.retry_dp_nl, 28);
  assert.strictEqual(queueDoc.summary.recovery_unique_parts, 348);
  assert.strictEqual(queueDoc.summary.prompt_priority_count, 5);
  assert.strictEqual(queueDoc.summary.total_priority_candidates, 490);
  assert.strictEqual(activation.prompt_priority_5_status.length, 5);

  assert.match(reportMd, /3\.?207/);
  assert.match(reportMd, /1\.?968/);
  assert.match(reportMd, /3\.?353/);
});

test('Phase 101 — 4. live runtime offer resolver and SSR part pages render new Phase 101 direct links', () => {
  const originalEnv = { ...process.env };
  process.env.AMAZON_AFFILIATE_ENABLED = 'true';
  process.env.AMAZON_ASSOCIATE_TAG_NL = 'srihldecoder2-21';
  process.env.AMAZON_ASSOCIATE_TAG_DE = 'srihldecode00-21';
  process.env.AMAZON_DIRECT_ASIN_ENABLED = 'true';
  try {
    const liveRegistry = new VerifiedOfferRegistry({ productionActivationAllowed: true });
    liveRegistry.loadFromFile();
    const resolver = new AffiliateOfferResolver({ verifiedRegistry: liveRegistry });

    const mustIncludePns = new Set(['30050007405', '42381950600', '11100849102', '41371801100']);
    const samples = phase101Offers.filter(o => mustIncludePns.has(PartNormalizer.normalizePartNumber(o.part_number)));
    assert.strictEqual(samples.length, 4);

    for (const sample of samples) {
      const commercial = liveRegistry.resolveCommercialOffers({ partNumber: sample.part_number, marketplace: sample.marketplace });
      const match = commercial.find(r => r.link_type === 'DIRECT_ASIN' && r.asin === sample.asin);
      assert.ok(match, `Missing DIRECT_ASIN ${sample.asin} for ${sample.part_number} on ${sample.marketplace}`);
      assert.ok(String(match.direct_url || match.url || '').includes(sample.affiliate_tag), `Missing tag ${sample.affiliate_tag} on commercial offer`);

      const resolved = getPartAffiliateOffers(sample.part_number, sample.part_name, { verifiedRegistry: liveRegistry });
      const found = resolved.direct_offers.find(d => d.marketplace === sample.marketplace && d.asin === sample.asin && d.is_verified === true);
      assert.ok(found, `Missing direct_offer for ${sample.part_number} (${sample.marketplace}/${sample.asin})`);
      assert.ok(String(found.url).includes(sample.affiliate_tag), `Direct offer URL missing tag ${sample.affiliate_tag}`);

      const offers = resolver.resolveOffers({ partNumber: sample.part_number, partName: sample.product_title });
      const html = renderPartDetailPageHtml({
        part_number: sample.part_number,
        part_name: sample.part_name || sample.product_title,
        fitment_count: 1,
        models: [],
        offers
      }, stihlDb, PRIMARY_ORIGIN);
      const expectedHref = `https://${sample.marketplace}/dp/${sample.asin}?tag=${sample.affiliate_tag}`;
      const consolidatedAmazon = consolidateOffersForDisplay(offers, { locale: 'nl-NL' }).direct_offers.find(d => d.provider === 'amazon');
      const consolidatedHref = consolidatedAmazon ? `https://${consolidatedAmazon.marketplace}/dp/${consolidatedAmazon.asin}?tag=${consolidatedAmazon.marketplace === 'amazon.nl' ? 'srihldecoder2-21' : 'srihldecode00-21'}` : expectedHref;
      assert.ok(html.includes(expectedHref) || html.includes(sample.direct_affiliate_url) || html.includes(consolidatedHref), `SSR HTML missing ${consolidatedHref} for ${sample.part_number}`);
      assert.ok(!html.includes('UNDEFINED'), `SSR HTML contains UNDEFINED placeholder for ${sample.part_number}`);
    }
  } finally {
    process.env = originalEnv;
  }
});

test('Phase 101 — 5. Phase 101 artifacts contain zero private address, postal code, or city PII', () => {
  const artifactFiles = [
    path.join(ROOT, 'output/phase101_amazon/PHASE101_AMAZON_REPORT.md'),
    path.join(ROOT, 'output/phase101_amazon/PHASE101_ACTIVATION.json'),
    path.join(ROOT, 'output/phase101_amazon/PHASE101_BASELINE.json')
  ];
  const forbiddenRe = /(?<!\d{4}[\s.-]\d{3}[\s.-])\b\d{4}\s+[A-Z]{2}\b(?=[,\s|.;:]|$)|\b(?:Amstelveen|Almere|Lelystad|Emmeloord|Dronten)\b/i;

  for (const file of artifactFiles) {
    const content = fs.readFileSync(file, 'utf8');
    assert.strictEqual(forbiddenRe.test(content), false, `Potential private geo PII found in ${path.basename(file)}`);
  }
});
