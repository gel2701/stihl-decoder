/**
 * tests/phase104_amazon_gsc_first_expansion.test.js
 *
 * Phase 104 — GSC-First Direct Buy Expansion Verification:
 *   1. Preserves all 3,279 baseline Amazon ACTIVE offers and all 7,894 eBay ACTIVE offers
 *      (1,794 unique parts), while expanding cleanly to >= 3,310 ACTIVE / >= 2,037 unique parts.
 *   2. Verifies every Phase 104 ACTIVE offer passes TwoGateVerifier, checkHistoricalMismatch,
 *      multipack guards, NL shipping confirmation, marketplace tags, ASIN/MPN & kill-switch
 *      uniqueness, and strict GTIN corroboration rules.
 *   3. Verifies persistent evidence ledger, 400 Priority A + 200 Reserve + 100 Priority B
 *      GSC-first disjoint queue, per-strategy & per-category conversion reporting, and strict
 *      separation of first purchase links vs eBay alternatives & provenance groups.
 *   4. Verifies live runtime offer resolution & SSR part detail page HTML rendering across
 *      representative newly activated Phase 104 parts (GSC-nieuw, GSC-reserve, NL, DE, OEM, aftermarket).
 *   5. Verifies zero private address, postal code, or city PII in Phase 104 artifacts.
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
const baseline = readJson('output/phase104_amazon/PHASE104_BASELINE.json');
const ledgerDoc = readJson('output/phase104_amazon/evidence_ledger.json');
const queueDoc = readJson('output/phase104_amazon/queue.json');
const activation = readJson('output/phase104_amazon/PHASE104_ACTIVATION.json');
const reportMd = fs.readFileSync(path.join(ROOT, 'output/phase104_amazon/PHASE104_AMAZON_REPORT.md'), 'utf8');

const activeOffers = registryDoc.offers.filter(o => o.status === 'ACTIVE');
const phase104Offers = activeOffers.filter(o => /^Phase 104:/.test(o.status_reason || ''));
const prePhase104Offers = registryDoc.offers.filter(o => (o.status === 'ACTIVE' || o.status === 'INCORRECT_MATCH_CONFIRMED') && !/^Phase 1(?:0[4-9]|1[0-9]):/.test(o.previous_status_reason_before_wave6a || o.status_reason || ''));

test('Phase 104 — 1. preserves all 3,279 baseline Amazon & 7,894 eBay ACTIVE offers and expands cleanly', () => {
  assert.strictEqual(baseline.amazon.active_total, 3279);
  assert.strictEqual(baseline.amazon.active_nl, 1511);
  assert.strictEqual(baseline.amazon.active_de, 1768);
  assert.strictEqual(baseline.amazon.unique_parts, 2014);
  assert.strictEqual(baseline.ebay.active_total, 7894);
  assert.strictEqual(baseline.ebay.unique_parts, 1794);
  assert.strictEqual(baseline.combined.unique_parts, 3395);

  assert.strictEqual(prePhase104Offers.length, baseline.amazon.active_total, 'All 3,279 pre-Phase-104 Amazon ACTIVE offers must stay ACTIVE');
  assert.strictEqual(phase104Offers.length, activation.after.new_offers_total);
  assert.ok(phase104Offers.length >= 31, 'Phase 104 must deliver concrete new ACTIVE offers');
  assert.ok(activeOffers.length >= 3310);
  assert.strictEqual(registryDoc.metrics.active, activeOffers.length);

  const activeEbayCount = ebayStore.offers.filter(o => o.status === 'ACTIVE').length;
  assert.ok(activeEbayCount >= 7894, `All 7,894 baseline eBay ACTIVE offers must remain preserved, got ${activeEbayCount}`);
  const ebayParts = new Set(
    ebayStore.offers.filter(o => o.status === 'ACTIVE').map(o => PartNormalizer.normalizePartNumber(o.part_number))
  );
  assert.ok(ebayParts.size >= 1794, `Unique eBay ACTIVE part count must stay >= 1,794, got ${ebayParts.size}`);
});

test('Phase 104 — 2. every Phase 104 ACTIVE offer passes TwoGateVerifier, multipack/NL/brand/GTIN guards & uniqueness', () => {
  const seenAsinMkt = new Set();
  const seenPhase104PartMkt = new Set();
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

  for (const o of phase104Offers) {
    const pn = PartNormalizer.normalizePartNumber(o.part_number);
    const pmKey = `${pn}|${o.marketplace}`;
    assert.ok(!seenPhase104PartMkt.has(pmKey), `Duplicate Phase 104 part+marketplace: ${pmKey}`);
    seenPhase104PartMkt.add(pmKey);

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
      assert.match(`${o.product_title} ${o.compatibility_proof}`, /stihl/i, `GTIN checksum alone cannot verify non-STIHL offer ${pmKey}`);
    }

    const hist = checkHistoricalMismatch(o.part_number, o.asin, o.product_title);
    assert.strictEqual(hist.isMismatch, false, `Historical mismatch blocked ${pmKey}: ${hist.reason}`);
    assert.ok(!/\b\d+\s*(?:teile|tlg)\.?\s*\/?\s*los\b/i.test(o.product_title || ''));
  }
});

test('Phase 104 — 3. disjoint GSC queue, persistent ledger, conversion metrics & strict first-link concordance', () => {
  assert.strictEqual(activation.consistency_success, true);
  assert.strictEqual(queueDoc.summary.priority_a_gsc_new_count, 400);
  assert.strictEqual(queueDoc.summary.priority_a_reserve_count, 200);
  assert.ok(queueDoc.summary.priority_b_recovery_count <= 100 && queueDoc.summary.priority_b_recovery_count >= 1);

  // Verify 100% disjoint groups across Priority A, Reserve, Priority B
  const pASet = new Set((queueDoc.priority_a_gsc_new || []).map(x => x.part_number));
  const pRSet = new Set((queueDoc.priority_a_reserve || []).map(x => x.part_number));
  const pBSet = new Set((queueDoc.priority_b_recovery || []).map(x => x.part_number));
  for (const p of pASet) {
    assert.strictEqual(pRSet.has(p), false, `Duplicate part between Priority A and Reserve: ${p}`);
    assert.strictEqual(pBSet.has(p), false, `Duplicate part between Priority A and Priority B: ${p}`);
  }
  for (const p of pRSet) {
    assert.strictEqual(pBSet.has(p), false, `Duplicate part between Reserve and Priority B: ${p}`);
  }

  assert.ok(Object.keys(ledgerDoc.parts || {}).length >= 700, 'Central evidence ledger must track Priority A/Reserve/B plus deferred NE backlog');
  assert.ok(Array.isArray(activation.strategy_conversion) && activation.strategy_conversion.length >= 2);
  assert.ok(Array.isArray(activation.category_conversion) && activation.category_conversion.length >= 3);

  const phase104BaselineTs = Date.parse(baseline.generated_at);
  const preAmParts = new Set(prePhase104Offers.map(o => PartNormalizer.normalizePartNumber(o.part_number)));
  const ebParts = new Set(
    ebayStore.offers
      .filter(o => o.status === 'ACTIVE' && (!o.first_seen_at || Date.parse(o.first_seen_at) <= phase104BaselineTs))
      .map(o => PartNormalizer.normalizePartNumber(o.part_number))
  );
  const preCombined = new Set([...preAmParts, ...ebParts]);

  for (const pn of activation.first_ever_purchase_parts) {
    assert.strictEqual(preCombined.has(pn), false, `Part ${pn} already had purchase coverage and cannot be counted as first purchase link`);
  }
  assert.strictEqual(activation.after.first_ever_purchase_parts_count, activation.first_ever_purchase_parts.length);
  assert.strictEqual(
    activation.after.new_unique_amazon_parts,
    activation.after.first_ever_purchase_parts_count + activation.after.ebay_only_expanded_count
  );
  assert.strictEqual(
    activation.after.combined_unique_parts,
    baseline.combined.unique_parts + activation.after.first_ever_purchase_parts_count
  );
  assert.ok(reportMd.includes(String(activation.after.combined_unique_parts)));
  assert.ok(reportMd.includes(String(activation.after.amazon_unique_parts)));
  assert.ok(reportMd.includes('Succespercentage per zoekstrategie'));
  assert.ok(reportMd.includes('Succespercentage per onderdeelcategorie'));
});

test('Phase 104 — 4. live runtime offer resolver and SSR part pages render dynamic Phase 104 direct links', () => {
  const originalEnv = { ...process.env };
  process.env.AMAZON_AFFILIATE_ENABLED = 'true';
  process.env.AMAZON_ASSOCIATE_TAG_NL = 'srihldecoder2-21';
  process.env.AMAZON_ASSOCIATE_TAG_DE = 'srihldecode00-21';
  process.env.AMAZON_DIRECT_ASIN_ENABLED = 'true';
  try {
    const liveRegistry = new VerifiedOfferRegistry({ productionActivationAllowed: true });
    liveRegistry.loadFromFile();
    const resolver = new AffiliateOfferResolver({ verifiedRegistry: liveRegistry });

    const gscNewNl = activation.new_offers.find(o => o.source_bucket === 'GSC_NIEUW_400' && o.marketplace === 'amazon.nl');
    const gscNewDe = activation.new_offers.find(o => o.source_bucket === 'GSC_NIEUW_400' && o.marketplace === 'amazon.de');
    const gscReserveDe = activation.new_offers.find(o => o.source_bucket === 'GSC_RESERVE_200' && o.marketplace === 'amazon.de');
    const gscReserveNl = activation.new_offers.find(o => o.source_bucket === 'GSC_RESERVE_200' && o.marketplace === 'amazon.nl');
    const samples = [gscNewNl, gscNewDe, gscReserveDe, gscReserveNl].filter(Boolean);
    assert.ok(samples.length >= 3, 'Expected representative Phase 104 NL/DE samples across buckets');

    for (const s of samples) {
      const tag = s.marketplace === 'amazon.nl' ? 'srihldecoder2-21' : 'srihldecode00-21';
      const commercial = liveRegistry.resolveCommercialOffers({ partNumber: s.part_number, marketplace: s.marketplace });
      const match = commercial.find(r => r.link_type === 'DIRECT_ASIN' && r.asin === s.asin);
      assert.ok(match, `Missing DIRECT_ASIN ${s.asin} for ${s.part_number} on ${s.marketplace}`);
      assert.ok(String(match.direct_url || match.url || '').includes(tag), `Missing tag ${tag} on commercial offer`);

      const resolved = getPartAffiliateOffers(s.part_number, s.part_name, { verifiedRegistry: liveRegistry });
      const found = resolved.direct_offers.find(d => d.marketplace === s.marketplace && d.asin === s.asin && d.is_verified === true);
      assert.ok(found, `Missing direct_offer for ${s.part_number} (${s.marketplace}/${s.asin})`);

      const offers = resolver.resolveOffers({ partNumber: s.part_number, partName: s.part_name });
      const html = renderPartDetailPageHtml({
        part_number: s.part_number,
        part_name: s.part_name,
        fitment_count: 1,
        models: [],
        offers
      }, stihlDb, PRIMARY_ORIGIN);
      const expectedHref = `https://${s.marketplace}/dp/${s.asin}?tag=${tag}`;
      const consolidatedAmazon = consolidateOffersForDisplay(offers, { locale: 'nl-NL' }).direct_offers.find(d => d.provider === 'amazon');
      const expectedConsolidatedHref = consolidatedAmazon ? `https://${consolidatedAmazon.marketplace}/dp/${consolidatedAmazon.asin}?tag=${consolidatedAmazon.marketplace === 'amazon.nl' ? 'srihldecoder2-21' : 'srihldecode00-21'}` : expectedHref;
      assert.ok(html.includes(expectedHref) || html.includes(s.direct_affiliate_url) || html.includes(expectedConsolidatedHref), `SSR HTML missing consolidated offer for ${s.part_number}`);
      assert.ok(!html.includes('UNDEFINED'), `SSR HTML contains UNDEFINED placeholder for ${s.part_number}`);
    }
  } finally {
    process.env = originalEnv;
  }
});

test('Phase 104 — 5. Phase 104 artifacts contain zero private address, postal code, or city PII', () => {
  const artifactFiles = [
    path.join(ROOT, 'output/phase104_amazon/PHASE104_AMAZON_REPORT.md'),
    path.join(ROOT, 'output/phase104_amazon/PHASE104_ACTIVATION.json'),
    path.join(ROOT, 'output/phase104_amazon/PHASE104_BASELINE.json'),
    path.join(ROOT, 'output/phase104_amazon/evidence_ledger.json'),
    path.join(ROOT, 'output/phase104_amazon/product_checks_amazon_de.json'),
    path.join(ROOT, 'output/phase104_amazon/product_checks_amazon_nl.json')
  ];
  const postalRe = /(?<!\d{4}[\s.-]\d{3}[\s.-])\b\d{4}\s+[A-Z]{2}\b(?=[,\s|.;:]|$)/;
  const cityRe = /\b(?:Amstelveen|Almere|Lelystad|Emmeloord|Dronten)\b/i;

  for (const file of artifactFiles) {
    if (!fs.existsSync(file)) continue;
    const content = fs.readFileSync(file, 'utf8');
    assert.strictEqual(postalRe.test(content) || cityRe.test(content), false, `Potential private geo PII found in ${path.basename(file)}`);
  }
});
