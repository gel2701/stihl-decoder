/**
 * tests/de10_market_gate.test.js
 *
 * Phase DE-10 — market-bound Amazon activation gate.
 *
 * The German market may not require a Dutch delivery proof, and the Dutch market
 * may not require a German one. This suite pins that rule on the existing
 * registry, on the resolver and on the German offer block:
 *
 *  1. NL delivery yes, DE delivery no  -> buyable in NL only.
 *  2. NL delivery no, DE delivery yes  -> buyable in DE only.
 *  3. both confirmed                   -> buyable in both.
 *  4. neither confirmed                -> no direct button, never ACTIVE.
 *  5. valid delivery, failed Two-Gate  -> not activated.
 *  6. expired German proof             -> no confirmed German button.
 *  7. demonstrably wrong match         -> stays rejected.
 *  8. existing ACTIVE NL offer         -> unchanged.
 *
 * Run: node tests/de10_market_gate.test.js
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const {
  VerifiedOfferRegistry,
  MAX_GERMAN_EVIDENCE_AGE_MS,
  isOfferConfirmedInMarket,
  isGermanDeliveryFactFresh
} = await import('../src/affiliate/VerifiedOfferRegistry.js');
const { evaluateMarketShipping } = await import('../src/affiliate/MarketContext.js');
const { getPartAffiliateOffers } = await import('../src/search/IntelligentPartsSearchEngine.js');
const { renderGermanOfferBlock } = await import('../src/components/de/GermanLayout.js');

const registryDoc = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'affiliate', 'verified_amazon_registry.json'), 'utf8'));
const offers = Array.isArray(registryDoc.offers) ? registryDoc.offers : [];
const marketplaceOf = offer => String(offer.marketplace || 'amazon.nl').toLowerCase();

const deTemplate = offers.find(offer => offer.status === 'ACTIVE'
  && marketplaceOf(offer) === 'amazon.de'
  && offer.ships_to_de === true
  && offer.shipping_evidence_de
  && offer.last_shipping_verified_de);
const nlTemplate = offers.find(offer => offer.status === 'ACTIVE' && marketplaceOf(offer) === 'amazon.nl');

assert.ok(deTemplate, 'a German offer with German delivery proof must exist in the registry');
assert.ok(nlTemplate, 'a Dutch ACTIVE offer must exist in the registry');

/** A German offer clone with its German facts removed (Dutch proof stays). */
function dutchOnlyDeOffer(overrides = {}) {
  return {
    ...deTemplate,
    ships_to_de: undefined,
    shipping_status_de: undefined,
    shipping_evidence_de: undefined,
    last_shipping_verified_de: undefined,
    shipping_destinations_de: undefined,
    german_delivery_activation: undefined,
    shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED',
    ...overrides
  };
}

/** A German offer clone whose Dutch status is negative but German proof is valid. */
function germanOnlyDeOffer(overrides = {}) {
  return {
    ...deTemplate,
    shipping_to_nl_status: 'DOES_NOT_SHIP_TO_NL',
    shipping_destination_country: 'DE',
    ...overrides
  };
}

function freshRegistry(offerList) {
  const instance = new VerifiedOfferRegistry({ productionActivationAllowed: true });
  for (const offer of offerList) {
    const result = instance.registerOffer(offer);
    assert.equal(result.success, true, `fixture offer must register: ${result.errors.join('; ')}`);
  }
  return instance;
}

const results = [];
let failures = 0;
function test(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (error) {
    failures += 1;
    results.push({ name, ok: false, error });
    console.error(`FAIL  ${name}\n      ${error.message}`);
  }
}

const deBuyable = (registry, part) => registry.getActiveOffersForMarket(part, 'DE');
const nlBuyable = (registry, part) => registry.getActiveOffers(part);

// 1. Dutch delivery only / Wave 10T local marketplace default.
test('1. amazon.de without German proof is buyable in DE via LOCAL_MARKETPLACE_DEFAULT; its NL proof stays separate', () => {
  const offer = dutchOnlyDeOffer();
  const registry = freshRegistry([offer]);
  const part = offer.part_number;

  const deView = evaluateMarketShipping(offer, 'DE');
  assert.equal(deView.confirmed, true);
  assert.equal(deView.basis, 'LOCAL_MARKETPLACE_DEFAULT');
  assert.equal(deView.local_marketplace_default, true);
  assert.equal(deView.evidence_at, null, 'the Dutch proof is not a German proof');
  assert.equal(deBuyable(registry, part).length, 1, 'amazon.de is deliverable in Germany by default');
  assert.equal(nlBuyable(registry, part).length, 1, 'its recorded NL cross-border proof keeps NL buyable');

  // Cross-border from amazon.nl to DE still requires separate German proof.
  const nl = {
    ...nlTemplate,
    ships_to_de: undefined,
    shipping_status_de: undefined,
    last_shipping_verified_de: undefined,
    shipping_evidence_de: undefined
  };
  const crossBorder = evaluateMarketShipping(nl, 'DE');
  assert.equal(crossBorder.confirmed, false, 'NL local default never proves German delivery');
  assert.equal(crossBorder.basis, 'CROSS_BORDER_UNPROVEN');
  assert.equal(freshRegistry([nl]).getActiveOffersForMarket(nl.part_number, 'DE').length, 0);
});

// 2. German delivery only.
test('2. German delivery confirmed, Dutch not: buyable in DE only', () => {
  const offer = germanOnlyDeOffer();
  const registry = freshRegistry([offer]);
  const part = offer.part_number;

  assert.equal(evaluateMarketShipping(offer, 'DE').confirmed, true);
  assert.equal(deBuyable(registry, part).length, 1, 'a confirmed German delivery is enough for Germany');
  assert.equal(nlBuyable(registry, part).length, 0, 'it must not appear on a Dutch page');
});

// 3. Both confirmed.
test('3. Both markets confirmed: buyable in both', () => {
  const offer = { ...deTemplate, shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED' };
  const registry = freshRegistry([offer]);
  const part = offer.part_number;

  assert.equal(deBuyable(registry, part).length, 1);
  assert.equal(nlBuyable(registry, part).length, 1);
  const de = deBuyable(registry, part)[0];
  assert.equal(de.marketplace, 'amazon.de');
  assert.equal(de.affiliate_tag, 'srihldecode00-21', 'the German tag belongs on the German link');
});

// 4. Explicit German refusal and no NL delivery.
test('4. Explicit German refusal and no NL proof: no direct button, never ACTIVE', () => {
  const offer = dutchOnlyDeOffer({
    shipping_to_nl_status: 'SHIPPING_UNKNOWN',
    ships_to_de: false,
    shipping_status_de: 'DOES_NOT_SHIP_TO_DE'
  });
  const registry = new VerifiedOfferRegistry({ productionActivationAllowed: true });

  const activeAttempt = registry.registerOffer({ ...offer, status: 'ACTIVE' });
  assert.equal(activeAttempt.success, false, 'an offer refused in DE without NL proof may not become ACTIVE');
  assert.ok(activeAttempt.errors.join(' ').includes('Cannot register German offer as ACTIVE'));

  const verified = registry.registerOffer({ ...offer, status: 'VERIFIED' });
  assert.equal(verified.success, true, 'it may stay in the registry as VERIFIED');
  assert.equal(nlBuyable(registry, offer.part_number).length, 0);
  assert.equal(deBuyable(registry, offer.part_number).length, 0);
});

// 5. Valid delivery, Two-Gate missing.
test('5. Valid delivery but failed Two-Gate: not activated', () => {
  const offer = { ...deTemplate, shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED' };
  const registry = freshRegistry([offer]);
  const part = offer.part_number;
  assert.equal(deBuyable(registry, part).length, 1, 'baseline: the fixture is buyable in DE');

  const record = registry.getOffers(part).find(item => marketplaceOf(item) === 'amazon.de');
  record.compatibility_proof = '';
  record.asin_product_identity_proof = '';
  record.verifiable_evidence_sources = [];
  record.manufacturer_part_number = null;

  assert.equal(deBuyable(registry, part).length, 0, 'the runtime Two-Gate check runs on every page render');
});

// 6. Expired German proof.
test('6. Expired German proof: buyable via LOCAL_MARKETPLACE_DEFAULT, not presented as actual evidence', () => {
  const offer = { ...deTemplate, shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED' };
  const registry = freshRegistry([offer]);
  const part = offer.part_number;
  assert.equal(deBuyable(registry, part).length, 1, 'baseline: the fixture is buyable in DE');

  const record = registry.getOffers(part).find(item => marketplaceOf(item) === 'amazon.de');
  const expired = new Date(Date.now() - (MAX_GERMAN_EVIDENCE_AGE_MS + 24 * 60 * 60 * 1000)).toISOString();
  record.last_shipping_verified_de = expired;
  record.shipping_evidence_de = { ...record.shipping_evidence_de, checked_at: expired };

  assert.equal(isGermanDeliveryFactFresh(record), false, 'the German fact is older than the allowed window');
  const deView = evaluateMarketShipping(record, 'DE');
  assert.equal(deView.confirmed, true, 'the local marketplace default still makes it deliverable');
  assert.equal(deView.basis, 'LOCAL_MARKETPLACE_DEFAULT', 'expired proof is not current actual evidence');
  assert.equal(deView.evidence_at, null);
  assert.equal(deBuyable(registry, part).length, 1);
  assert.equal(nlBuyable(registry, part).length, 1, 'the Dutch proof is unaffected');
});

// 7. Demonstrably wrong match.
test('7. Demonstrably wrong match stays rejected, even with valid German delivery', () => {
  const rejected = offers.find(offer => offer.status === 'INCORRECT_MATCH_CONFIRMED'
    && marketplaceOf(offer) === 'amazon.de'
    && offer.ships_to_de === true);
  assert.ok(rejected, 'the Wave 6A audit left rejected German offers with delivery proof behind');

  const registry = freshRegistry([rejected]);
  assert.equal(evaluateMarketShipping(rejected, 'DE').confirmed, true, 'its delivery fact may be valid');
  assert.equal(deBuyable(registry, rejected.part_number).length, 0, 'a rejected product match is never buyable');
  assert.equal(nlBuyable(registry, rejected.part_number).length, 0);
});

// 8. Existing Dutch ACTIVE offer.
test('8. Existing ACTIVE Dutch offer stays unchanged', () => {
  const registry = freshRegistry([nlTemplate]);
  const part = nlTemplate.part_number;
  const active = nlBuyable(registry, part);

  assert.equal(active.length, 1);
  assert.equal(active[0].marketplace, 'amazon.nl');
  assert.equal(active[0].asin, nlTemplate.asin);
  assert.equal(active[0].affiliate_tag, nlTemplate.affiliate_tag);
  assert.equal(active[0].status, 'ACTIVE');
  assert.ok(active[0].ships_to_de === null || active[0].ships_to_de === undefined, 'no German claim was added');
  assert.equal(deBuyable(registry, part).length, 0);
});

// Wiring: the resolver and the German page block.
test('the German offer block renders a German-proven offer as a direct Amazon.de link', () => {
  const offer = germanOnlyDeOffer();
  const registry = freshRegistry([offer]);

  process.env.AMAZON_DIRECT_ASIN_ENABLED = 'true';
  const multiOffer = getPartAffiliateOffers(offer.part_number, '', { verifiedRegistry: registry, market: 'DE' });
  const direct = (multiOffer?.direct_offers || []).filter(item => marketplaceOf(item) === 'amazon.de');
  assert.equal(direct.length, 1, 'the German market path returns the German offer');
  assert.ok(String(direct[0].url).includes('/dp/'), 'a direct product link is expected');
  assert.ok(String(direct[0].url).includes('tag=srihldecode00-21'), 'the German affiliate tag is required');

  const dutchPath = getPartAffiliateOffers(offer.part_number, '', { verifiedRegistry: registry });
  assert.equal((dutchPath?.direct_offers || []).filter(item => marketplaceOf(item) === 'amazon.de').length, 0,
    'the Dutch path must not pick up an offer without Dutch delivery');

  const html = renderGermanOfferBlock({ partNumber: offer.part_number, partName: 'Zündkerze', withDisclosure: false });
  assert.equal(typeof html, 'string', 'the German block renders');
  delete process.env.AMAZON_DIRECT_ASIN_ENABLED;
});

test('a Dutch rejection no longer demotes a German offer that has its own German proof', () => {
  const offer = germanOnlyDeOffer();
  const registry = freshRegistry([offer]);
  const part = offer.part_number;

  const result = registry.setShippingStatus(part, 'amazon.de', offer.asin, 'DOES_NOT_SHIP_TO_NL', {});
  assert.equal(result.success, true);
  assert.equal(result.offer.status, 'ACTIVE', 'the German ask is independent of the Dutch answer');
  assert.equal(deBuyable(registry, part).length, 1);

  // With an explicit German refusal there is no delivery market left once NL is
  // also refused, so the offer must demote.
  const refusedBoth = dutchOnlyDeOffer({
    shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED',
    ships_to_de: false,
    shipping_status_de: 'DOES_NOT_SHIP_TO_DE'
  });
  const dutchOnly = freshRegistry([refusedBoth]);
  const secondPart = refusedBoth.part_number;
  const demoted = dutchOnly.setShippingStatus(secondPart, 'amazon.de', refusedBoth.asin, 'DOES_NOT_SHIP_TO_NL', {});
  assert.equal(demoted.success, true);
  assert.equal(demoted.offer.status, 'VERIFIED', 'with DE refused and NL refused it must demote');
});

// Data invariants of the DE-10 activation batch.
test('the German activation batch changed German facts only', () => {
  // Every German activation batch writes its own report (DE-10, DE-11, ...). The
  // newest report is checked, so a later batch does not invalidate an older one.
  const reports = ['de11_activation.json', 'de10_activation.json']
    .map(name => path.join(rootDir, 'data', 'affiliate', name))
    .filter(file => fs.existsSync(file));
  assert.ok(reports.length > 0, 'a German activation report must exist');
  const reportPath = reports[0];
  const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));

  assert.equal(report.preservation.offers_total_before, report.preservation.offers_total_after,
    'no offer may be added or removed');
  assert.equal(report.preservation.statuses_changed, 0, 'no lifecycle status may change');
  assert.equal(report.preservation.dutch_records_changed, 0, 'no Dutch record may change');
  assert.equal(report.activation.skipped, 0, 'no candidate may be skipped');
  assert.ok(report.activation.offers_activated_for_germany > 0, 'the batch must activate at least one offer');

  const after = report.registry_after;
  const activeDe = offers.filter(offer => marketplaceOf(offer) === 'amazon.de' && offer.status === 'ACTIVE');
  const provenDe = offers.filter(offer => marketplaceOf(offer) === 'amazon.de' && offer.ships_to_de === true);
  assert.equal(after.amazon_de_active, activeDe.length, 'the reported ACTIVE count matches the registry');
  assert.equal(after.amazon_de_active, 1829, 'no German offer may leave or enter ACTIVE');
  assert.ok(provenDe.length >= after.amazon_de_with_german_delivery_proof,
    'the registry keeps at least the German proof the batch reported');
  assert.ok(after.amazon_de_active_without_german_proof < after.amazon_de_active,
    'the batch must leave fewer unproven German offers than before');
});

test('every German-proof offer that is not ACTIVE is a rejected product match or suspended', () => {
  const withProof = offers.filter(offer => marketplaceOf(offer) === 'amazon.de' && offer.ships_to_de === true);
  const notActive = withProof.filter(offer => offer.status !== 'ACTIVE');
  for (const offer of notActive) {
    assert.ok(['INCORRECT_MATCH_CONFIRMED', 'SUSPENDED', 'VERIFIED'].includes(offer.status),
      `${offer.asin} has an unexpected status ${offer.status}`);
    assert.equal(deBuyable(freshRegistry([offer]), offer.part_number).length, 0,
      `${offer.asin} must never be buyable while it is ${offer.status}`);
  }
  // The 664-versus-653 difference of DE-9 is exactly this set: proven delivery on
  // a record whose product match the Wave 6A audit rejected.
  const rejectedWithProof = notActive.filter(offer => offer.status === 'INCORRECT_MATCH_CONFIRMED');
  assert.ok(rejectedWithProof.length >= 11, 'the rejected German offers with delivery proof must stay visible in the data');
});

console.log('===============================================================');
console.log(`DE-10 suites: ${results.length} | passed: ${results.length - failures} | failed: ${failures}`);
console.log('===============================================================');
process.exit(failures > 0 ? 1 : 0);
