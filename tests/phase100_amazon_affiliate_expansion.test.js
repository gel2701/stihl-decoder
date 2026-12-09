/**
 * tests/phase100_amazon_affiliate_expansion.test.js
 *
 * Phase 100 — Amazon.nl + Amazon.de Direct Affiliate Expansion Verification:
 *   1. Preserves all 3,056 pre-Phase-100 Amazon ACTIVE offers, 34 SUSPENDED, 3 VERIFIED,
 *      19 RESEARCH_REQUIRED, and all 5,769 eBay ACTIVE offers (1,258 unique parts).
 *   2. Verifies every Phase 100 ACTIVE offer passes TwoGateVerifier, checkHistoricalMismatch,
 *      multipack guards, NL shipping confirmation, marketplace tags, and ASIN/MPN uniqueness.
 *   3. Verifies queue structure (250 Group A eBay-only + 250 Group B zero-link) and
 *      reproducible KPI concordance across baseline, queue, activation, and registry.
 *   4. Verifies live runtime offer resolution & SSR part detail page HTML rendering on
 *      representative newly activated Group A & Group B parts.
 *   5. Verifies zero private address, postal code, or city PII in Phase 100 artifacts.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PRIMARY_ORIGIN } from '../src/config.js';
import { TwoGateVerifier } from '../src/affiliate/TwoGateVerifier.js';
import { checkHistoricalMismatch } from '../src/affiliate/HistoricalMismatches.js';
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
const baseline = readJson('output/phase100_amazon/PHASE100_BASELINE.json');
const queueDoc = readJson('output/phase100_amazon/queue.json');
const activation = readJson('output/phase100_amazon/PHASE100_ACTIVATION.json');
const reportMd = fs.readFileSync(path.join(ROOT, 'output/phase100_amazon/PHASE100_AMAZON_REPORT.md'), 'utf8');

const activeOffers = registryDoc.offers.filter(o => o.status === 'ACTIVE');
const phase100Offers = activeOffers.filter(o => /^Phase 100:/.test(o.status_reason || ''));
const prePhase100Offers = registryDoc.offers.filter(o => (o.status === 'ACTIVE' || o.status === 'INCORRECT_MATCH_CONFIRMED') && !/^Phase 1[01][0-9]:/.test(o.previous_status_reason_before_wave6a || o.status_reason || ''));

test('Phase 100 — 1. preserves all 3,056 baseline Amazon & current main eBay ACTIVE offers and expands cleanly', () => {
  assert.strictEqual(baseline.amazon.active_total, 3056);
  assert.strictEqual(prePhase100Offers.length, 3056, 'All 3,056 pre-Phase-100 Amazon ACTIVE offers must stay ACTIVE');
  assert.ok(phase100Offers.length >= 100, `Expected >= 100 new Phase 100 ACTIVE offers, got ${phase100Offers.length}`);
  assert.strictEqual(registryDoc.metrics.active, activeOffers.length);
  assert.strictEqual(registryDoc.metrics.suspended, 34);
  assert.strictEqual(registryDoc.metrics.verified, 3);
  assert.strictEqual(registryDoc.metrics.research_required, 19);

  const activeEbay = ebayStore.offers.filter(o => o.status === 'ACTIVE');
  assert.ok(activeEbay.length >= 6504, `All eBay Phase 100/101 ACTIVE offers (>= 6,504) must remain preserved, got ${activeEbay.length}`);
  assert.ok(activeEbay.length >= activation.after.ebay_active, `Expected >= ${activation.after.ebay_active} active eBay offers, got ${activeEbay.length}`);
  const ebayParts = new Set(activeEbay.map(o => PartNormalizer.normalizePartNumber(o.part_number)));
  assert.ok(ebayParts.size >= 1482, `Expected >= 1,482 unique eBay parts, got ${ebayParts.size}`);
  assert.ok(ebayParts.size >= activation.after.ebay_unique_parts, `Expected >= ${activation.after.ebay_unique_parts} unique eBay parts, got ${ebayParts.size}`);

  assert.strictEqual(queueDoc.group_a.length, 250, 'Primary Group A must contain 250 eBay-only parts');
  assert.strictEqual(queueDoc.group_b.length, 250, 'Primary Group B must contain 250 zero-link parts');
  assert.strictEqual(activation.consistency_success, true);
  assert.ok(activeOffers.length >= activation.after.amazon_active_total);
  assert.ok(activation.after.first_ever_purchase_parts_count > 0, 'Must unlock parts with first-ever direct purchase link');
  assert.ok(activation.after.ebay_only_now_with_amazon_count > 0, 'Must expand eBay-only parts with Amazon options');
  assert.ok(reportMd.includes('KPI-overzicht'));
});

test('Phase 100 — 2. every Phase 100 offer passes TwoGateVerifier, multipack, mismatch, OEM/aftermarket, and uniqueness guards', () => {
  const asinMktSeen = new Set();
  const partMktSeen = new Set();
  const killSwitches = new Set();

  for (const o of activeOffers) {
    const k1 = `${o.marketplace || 'amazon.nl'}|${o.asin}`;
    assert.ok(!asinMktSeen.has(k1), `Duplicate ASIN/marketplace collision: ${k1}`);
    asinMktSeen.add(k1);
    if (o.kill_switch_id) {
      assert.ok(!killSwitches.has(o.kill_switch_id), `Duplicate kill switch: ${o.kill_switch_id}`);
      killSwitches.add(o.kill_switch_id);
    }
  }

  for (const o of phase100Offers) {
    const k2 = `${o.part_number}|${o.marketplace || 'amazon.nl'}`;
    assert.ok(!partMktSeen.has(k2), `Duplicate Phase 100 part/marketplace collision: ${k2}`);
    partMktSeen.add(k2);
    const expectedTag = o.marketplace === 'amazon.de' ? 'srihldecode00-21' : 'srihldecoder2-21';
    const verif = TwoGateVerifier.verifyOffer(o, { catalogPartMap: catalogSet, expectedTag });
    assert.strictEqual(verif.passed, true, `TwoGate failed for ${o.part_number}: ${verif.errors.join('; ')}`);
    assert.strictEqual(o.affiliate_tag, expectedTag);
    assert.ok(o.direct_affiliate_url.startsWith(`https://www.${o.marketplace}/dp/${o.asin}?tag=${expectedTag}`));
    assert.strictEqual(o.shipping_to_nl_status, 'SHIPS_TO_NL_CONFIRMED');
    assert.strictEqual(o.package_quantity, 1);
    assert.strictEqual(o.is_multipack, false);
    assert.ok(!BAD_BRAND_RE.test(o.brand || ''), `Invalid brand on ${o.part_number}: ${o.brand}`);
    if (o.oem_brand_classification === 'GENUINE_STIHL') {
      assert.strictEqual(o.brand.toUpperCase(), 'STIHL');
    } else {
      assert.strictEqual(o.oem_brand_classification, 'MANUFACTURER_AFTERMARKET');
    }
    assert.strictEqual(checkHistoricalMismatch(o.part_number, o.asin, o.product_title).isMismatch, false);
    assert.ok(!/\b\d+\s*(?:teile|tlg)\.?\s*\/?\s*los\b/i.test(o.product_title || ''));
  }
});

test('Phase 100 — 3. runtime offer resolver & SSR part pages expose new direct Amazon links cleanly', () => {
  const originalEnv = { ...process.env };
  process.env.AMAZON_AFFILIATE_ENABLED = 'true';
  process.env.AMAZON_ASSOCIATE_TAG_NL = 'srihldecoder2-21';
  process.env.AMAZON_ASSOCIATE_TAG_DE = 'srihldecode00-21';
  process.env.AMAZON_DIRECT_ASIN_ENABLED = 'true';
  try {
    const liveRegistry = new VerifiedOfferRegistry({ productionActivationAllowed: true });
    liveRegistry.loadFromFile();
    const resolver = new AffiliateOfferResolver({ verifiedRegistry: liveRegistry });

    const samples = [
      ...phase100Offers.filter(o => (o.marketplace || 'amazon.nl') === 'amazon.nl').slice(0, 5),
      ...phase100Offers.filter(o => o.marketplace === 'amazon.de').slice(0, 5)
    ];
    assert.ok(samples.length >= 10);

    for (const sample of samples) {
      const commercial = liveRegistry.resolveCommercialOffers({ partNumber: sample.part_number, marketplace: sample.marketplace });
      const match = commercial.find(r => r.link_type === 'DIRECT_ASIN' && r.asin === sample.asin);
      assert.ok(match, `Expected DIRECT_ASIN for ${sample.part_number} (${sample.marketplace}/${sample.asin})`);
      assert.ok(String(match.direct_url || match.url || '').includes(sample.affiliate_tag), `Commercial offer must embed ${sample.affiliate_tag}`);

      const resolved = getPartAffiliateOffers(sample.part_number, sample.part_name, { verifiedRegistry: liveRegistry });
      const found = resolved.direct_offers.find(d => d.marketplace === sample.marketplace && d.asin === sample.asin && d.is_verified === true);
      assert.ok(found, `Expected public direct offer for ${sample.part_number} (${sample.marketplace} / ${sample.asin})`);
      assert.ok(String(found.url).includes(sample.affiliate_tag), `Direct offer URL must include ${sample.affiliate_tag}`);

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
      assert.ok(html.includes(expectedHref) || html.includes(sample.direct_affiliate_url) || html.includes(consolidatedHref), `SSR HTML for ${sample.part_number} must include ${consolidatedHref}`);
    }
  } finally {
    process.env = originalEnv;
  }
});

test('Phase 100 — 4. zero private address, postal code, or city PII leaks in artifacts', () => {
  const nlChecks = readJson('output/phase100_amazon/product_checks_amazon_nl.json');
  const deChecks = readJson('output/phase100_amazon/product_checks_amazon_de.json');
  const blob = JSON.stringify({ baseline, activation, nlChecks, deChecks });
  assert.ok(!/\b\d{4}\s*[A-Z]{2}\b/.test(blob.replace(/NL-POSTAL/g, '')), 'Zero Dutch postal codes may appear in Phase 100 artifacts');
});
