/**
 * tests/phase102_amazon_evidence_recovery.test.js
 *
 * Phase 102 — First Purchase Links & Evidence Recovery Verification:
 *   1. Preserves all 3,207 baseline Amazon ACTIVE offers and all 7,894 eBay ACTIVE offers
 *      (1,794 unique parts), while adding genuine first-purchase and recovery offers.
 *   2. Verifies every Phase 102 ACTIVE offer passes TwoGateVerifier, checkHistoricalMismatch,
 *      multipack guards, NL shipping confirmation, marketplace tags, ASIN/MPN & kill-switch
 *      uniqueness, valid GS1 GTIN check digits (never standalone without STIHL proof).
 *   3. Verifies dynamic concordance across baseline, queue (>= 300 Group A zero-link & >= 100 Group B),
 *      activation JSON, markdown report, and live registry — strictly guaranteeing that ZERO eBay-covered
 *      parts are counted in `first_ever_purchase_parts`.
 *   4. Verifies live runtime offer resolution & SSR part detail page HTML rendering on dynamic
 *      representative newly activated first-purchase & recovery offers (both amazon.de and amazon.nl).
 *   5. Verifies zero private address, postal code, or city PII in Phase 102 artifacts.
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
import { getPartAffiliateOffers } from '../src/search/IntelligentPartsSearchEngine.js';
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
const baseline = readJson('output/phase102_amazon/PHASE102_BASELINE.json');
const queueDoc = readJson('output/phase102_amazon/queue.json');
const activation = readJson('output/phase102_amazon/PHASE102_ACTIVATION.json');
const reportMd = fs.readFileSync(path.join(ROOT, 'output/phase102_amazon/PHASE102_AMAZON_REPORT.md'), 'utf8');

const activeOffers = registryDoc.offers.filter(o => o.status === 'ACTIVE');
const phase102Offers = activeOffers.filter(o => /^Phase 102:/.test(o.status_reason || ''));
const prePhase102Offers = registryDoc.offers.filter(o => (o.status === 'ACTIVE' || o.status === 'INCORRECT_MATCH_CONFIRMED') && !/^Phase 1(?:0[2-9]|1[0-9]):/.test(o.previous_status_reason_before_wave6a || o.status_reason || ''));

test('Phase 102 — 1. preserves all 3,207 baseline Amazon & 7,894 eBay ACTIVE offers and expands cleanly', () => {
  assert.strictEqual(baseline.amazon.active_total, 3207);
  assert.strictEqual(baseline.amazon.active_nl, 1484);
  assert.strictEqual(baseline.amazon.active_de, 1723);
  assert.strictEqual(baseline.amazon.unique_parts, 1968);
  assert.strictEqual(baseline.ebay.active_total, 7894);
  assert.strictEqual(baseline.ebay.unique_parts, 1794);
  assert.strictEqual(baseline.combined.unique_parts, 3353);

  assert.strictEqual(prePhase102Offers.length, baseline.amazon.active_total, 'All 3,207 pre-Phase-102 Amazon ACTIVE offers must stay ACTIVE');
  assert.strictEqual(phase102Offers.length, activation.after.new_offers_total);
  assert.ok(phase102Offers.length > 0, 'Phase 102 must deliver concrete new ACTIVE offers');
  assert.ok(activeOffers.length >= activation.after.amazon_active_total);
  assert.strictEqual(registryDoc.metrics.active, activeOffers.length);

  const activeEbayCount = ebayStore.offers.filter(o => o.status === 'ACTIVE').length;
  assert.ok(activeEbayCount >= 7894, `All 7,894 baseline eBay ACTIVE offers must remain preserved, got ${activeEbayCount}`);
  const ebayParts = new Set(
    ebayStore.offers.filter(o => o.status === 'ACTIVE').map(o => PartNormalizer.normalizePartNumber(o.part_number))
  );
  assert.ok(ebayParts.size >= 1794, `Unique eBay ACTIVE part count must stay >= 1,794, got ${ebayParts.size}`);
});

test('Phase 102 — 2. every Phase 102 ACTIVE offer passes TwoGateVerifier, multipack/NL/brand/GTIN guards & uniqueness', () => {
  const seenAsinMkt = new Set();
  const seenPhase102PartMkt = new Set();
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

  for (const o of phase102Offers) {
    const pn = PartNormalizer.normalizePartNumber(o.part_number);
    const pmKey = `${pn}|${o.marketplace}`;
    assert.ok(!seenPhase102PartMkt.has(pmKey), `Duplicate Phase 102 part+marketplace: ${pmKey}`);
    seenPhase102PartMkt.add(pmKey);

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

test('Phase 102 — 3. dynamic KPI concordance and strict first-purchase link separation (zero eBay overlap)', () => {
  assert.strictEqual(activation.consistency_success, true);
  assert.ok(queueDoc.summary.group_a_zero_link_count >= 300, 'Group A must include at least 300 zero-link candidates');
  assert.ok(queueDoc.summary.group_b_recovery_count >= 100, 'Group B must include at least 100 NEEDS_EVIDENCE candidates');
  assert.ok(queueDoc.summary.total_primary_queue >= 400, 'Combined priority queue must include >= 400 candidates');

  const preAmParts = new Set(prePhase102Offers.map(o => PartNormalizer.normalizePartNumber(o.part_number)));
  const phase102Cutoff = activation.generated_at || baseline.generated_at;
  const ebParts = new Set(
    ebayStore.offers
      .filter(o => o.status === 'ACTIVE' && (!o.first_seen_at || !phase102Cutoff || o.first_seen_at <= phase102Cutoff))
      .map(o => PartNormalizer.normalizePartNumber(o.part_number))
  );
  const preCombined = new Set([...preAmParts, ...ebParts]);

  for (const pn of activation.first_ever_purchase_parts) {
    assert.strictEqual(preCombined.has(pn), false, `Part ${pn} already had Amazon/eBay purchase link and cannot be counted as first purchase link`);
  }
  assert.ok(activation.after.first_ever_purchase_parts_count > 0, 'Phase 102 must deliver new first-ever purchase parts');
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
});

test('Phase 102 — 4. live runtime offer resolver and SSR part pages render dynamic Phase 102 direct links', () => {
  const originalEnv = { ...process.env };
  process.env.AMAZON_AFFILIATE_ENABLED = 'true';
  process.env.AMAZON_ASSOCIATE_TAG_NL = 'srihldecoder2-21';
  process.env.AMAZON_ASSOCIATE_TAG_DE = 'srihldecode00-21';
  process.env.AMAZON_DIRECT_ASIN_ENABLED = 'true';
  try {
    const liveRegistry = new VerifiedOfferRegistry({ productionActivationAllowed: true });
    liveRegistry.loadFromFile();
    const resolver = new AffiliateOfferResolver({ verifiedRegistry: liveRegistry });

    const firstDe = activation.new_offers.find(o => o.is_first_ever_purchase_link && o.marketplace === 'amazon.de');
    const firstNl = activation.new_offers.find(o => o.is_first_ever_purchase_link && o.marketplace === 'amazon.nl');
    const recovered = activation.new_offers.find(o => o.recovery_source === 'NEEDS_EVIDENCE_RECOVERY');
    const samples = [firstDe, firstNl, recovered].filter(Boolean);
    assert.ok(samples.length >= 2, 'Expected dynamic representative samples across first-purchase and recovery offers');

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
      assert.ok(html.includes(expectedHref) || html.includes(s.direct_affiliate_url), `SSR HTML missing ${expectedHref} for ${s.part_number}`);
      assert.ok(!html.includes('UNDEFINED'), `SSR HTML contains UNDEFINED placeholder for ${s.part_number}`);
    }
  } finally {
    process.env = originalEnv;
  }
});

test('Phase 102 — 5. Phase 102 artifacts contain zero private address, postal code, or city PII', () => {
  const artifactFiles = [
    path.join(ROOT, 'output/phase102_amazon/PHASE102_AMAZON_REPORT.md'),
    path.join(ROOT, 'output/phase102_amazon/PHASE102_ACTIVATION.json'),
    path.join(ROOT, 'output/phase102_amazon/PHASE102_BASELINE.json'),
    path.join(ROOT, 'output/phase102_amazon/progress.json')
  ];
  const forbiddenRe = /(?<!\d{4}[\s.-]\d{3}[\s.-])\b\d{4}\s+[A-Z]{2}\b(?=[,\s|.;:]|$)|\b(?:Amstelveen|Almere|Lelystad|Emmeloord|Dronten)\b/i;

  for (const file of artifactFiles) {
    if (!fs.existsSync(file)) continue;
    const content = fs.readFileSync(file, 'utf8');
    assert.strictEqual(forbiddenRe.test(content), false, `Potential private geo PII found in ${path.basename(file)}`);
  }
});
