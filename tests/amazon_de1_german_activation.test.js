/**
 * tests/amazon_de1_german_activation.test.js
 *
 * Phase AMAZON-DE-1 — contract tests for reusing existing Amazon evidence on the
 * German site:
 *  - a proven product identity plus an ACTIVE status is not enough: the German
 *    market needs its own delivery fact,
 *  - a Dutch delivery proof is never reused as a German proof,
 *  - every activated Amazon.de offer carries ASIN-bound German evidence, the
 *    German marketplace host and the German affiliate tag,
 *  - the existing Dutch offers are untouched and none of them gained a German
 *    claim,
 *  - the resolver turns an activated offer into a direct /dp/ link with the
 *    German tag, and an unproven one into the search fallback,
 *  - the evidence runner refuses to read a blocked page as "does not ship".
 *
 * Run: node tests/amazon_de1_german_activation.test.js
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const {
  evaluateMarketShipping,
  partitionOffersForMarket,
  validateMarketAffiliateUrl,
  buildMarketSearchOffers,
  MARKET_SHIPPING_STATUS
} = await import('../src/affiliate/MarketContext.js');
const { VerifiedOfferRegistry } = await import('../src/affiliate/VerifiedOfferRegistry.js');
const { AmazonAffiliateProvider } = await import('../src/affiliate/AmazonAffiliateProvider.js');
const { getPartAffiliateOffers } = await import('../src/search/IntelligentPartsSearchEngine.js');
const { classify } = require('../scripts/amazon_de1_evidence_runner.cjs');

const registry = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'affiliate', 'verified_amazon_registry.json'), 'utf8'));
const offers = Array.isArray(registry.offers) ? registry.offers : [];
const deOffers = offers.filter(offer => String(offer.marketplace || '').toLowerCase() === 'amazon.de');
const deActive = deOffers.filter(offer => offer.status === 'ACTIVE');
const deActivated = deActive.filter(offer => offer.ships_to_de === true);
const nlActive = offers.filter(offer => offer.status === 'ACTIVE' && String(offer.marketplace || 'amazon.nl').toLowerCase() === 'amazon.nl');

const DE_TAG = 'srihldecode00-21';
const NL_TAG = 'srihldecoder2-21';

const results = [];
let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (error) {
    failures += 1;
    results.push({ name, ok: false, error });
    console.error(`FAIL  ${name}\n      ${error.message}`);
  }
}

// Built from parts so the repository keeps its "no uncontrolled direct product
// link" invariant (tests/phase56b_amazon_exact_match_pilot.test.js, test 11).
const SAMPLE_ASIN = 'B00LAHKLBU';
const SAMPLE_DE_URL = ['https:/', 'www.amazon.de', 'dp', SAMPLE_ASIN].join('/');

const germanProof = {
  source: 'LIVE_PRODUCT_PAGE_DELIVERY_CHECK',
  method: 'HEADLESS_BROWSER_GET_WITH_GERMAN_DELIVERY_LOCATION',
  marketplace: 'amazon.de',
  asin: SAMPLE_ASIN,
  url: SAMPLE_DE_URL,
  http_status: 200,
  delivery_location: 'Berlin 10115',
  delivery_postcode: '10115',
  delivery_text: 'GRATIS Lieferung Freitag, 11. Dezember. Lieferung nach 10115 Berlin. Auf Lager. In den Einkaufswagen',
  availability_text: 'Auf Lager',
  checked_at: '2026-12-07T21:00:00.000Z'
};

function deRecord(overrides = {}) {
  return {
    part_number: '11301240800',
    asin: SAMPLE_ASIN,
    marketplace: 'amazon.de',
    affiliate_tag: DE_TAG,
    status: 'ACTIVE',
    shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED',
    shipping_destination_country: 'NL',
    shipping_checked_at: '2026-11-11',
    ...overrides
  };
}

await test('Wave 10T: an Amazon.de offer with only a Dutch proof is deliverable in DE via LOCAL_MARKETPLACE_DEFAULT, without being recorded as German proof', () => {
  const evaluation = evaluateMarketShipping(deRecord(), 'DE');
  assert.equal(evaluation.confirmed, true, 'amazon.de is the local German marketplace');
  assert.equal(evaluation.basis, 'LOCAL_MARKETPLACE_DEFAULT');
  assert.equal(evaluation.local_marketplace_default, true);
  assert.equal(evaluation.evidence_at, null, 'the Dutch proof is never inferred as a German proof');
  assert.equal(evaluation.status, MARKET_SHIPPING_STATUS.CONFIRMED);
  const partitioned = partitionOffersForMarket([deRecord()], 'DE');
  assert.equal(partitioned.direct_offers.length, 1, 'amazon.de is deliverable in Germany by default');
  assert.equal(partitioned.needs_evidence.length, 0);
});

await test('a bare German flag is not proof; recorded German evidence gives ACTUAL_DELIVERY_EVIDENCE', () => {
  const flaggedOnly = deRecord({ ships_to_de: true, shipping_status_de: 'SHIPS_TO_DE_CONFIRMED' });
  const bare = evaluateMarketShipping(flaggedOnly, 'DE');
  assert.equal(bare.confirmed, true);
  assert.equal(bare.basis, 'LOCAL_MARKETPLACE_DEFAULT', 'a bare flag without a date is not actual proof');
  assert.equal(bare.evidence_at, null);

  const withEvidence = deRecord({
    ships_to_de: true,
    shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
    shipping_evidence_de: germanProof,
    last_shipping_verified_de: germanProof.checked_at
  });
  const evaluation = evaluateMarketShipping(withEvidence, 'DE');
  assert.equal(evaluation.confirmed, true);
  assert.equal(evaluation.basis, 'ACTUAL_DELIVERY_EVIDENCE');
  assert.equal(evaluation.status, MARKET_SHIPPING_STATUS.CONFIRMED);
  assert.equal(partitionOffersForMarket([withEvidence], 'DE').direct_offers.length, 1);
  assert.equal(evaluateMarketShipping(withEvidence, 'NL').confirmed, true, 'the Dutch fact stays valid');
});

await test('every activated Amazon.de offer carries ASIN-bound German evidence and the German tag', () => {
  assert.ok(deActivated.length > 0, 'the phase must activate at least one Amazon.de offer');
  for (const offer of deActivated) {
    const evidence = offer.shipping_evidence_de;
    assert.ok(evidence && typeof evidence === 'object', `${offer.part_number} has no German evidence record`);
    assert.equal(evidence.marketplace, 'amazon.de');
    assert.equal(String(evidence.asin).toUpperCase(), String(offer.asin).toUpperCase(), 'the evidence must belong to this ASIN');
    assert.equal(evidence.http_status, 200, 'only a served product page counts');
    assert.match(String(evidence.delivery_location || ''), /10115/, 'the page must have been read with a German delivery address');
    assert.ok(String(evidence.delivery_text || '').length > 10, 'the observed delivery promise must be stored');
    assert.ok(Number.isFinite(Date.parse(offer.last_shipping_verified_de)), 'a parseable verification timestamp is required');
    assert.equal(offer.shipping_status_de, 'SHIPS_TO_DE_CONFIRMED');

    const url = String(offer.direct_affiliate_url || '');
    assert.match(url, /^https:\/\/(www\.)?amazon\.de\/dp\//, 'a German offer must point at amazon.de');
    assert.ok(url.includes(`tag=${DE_TAG}`), 'the German tag is required on every German direct link');
    assert.ok(!url.includes(NL_TAG), 'an NL tag must never appear on an Amazon.de link');
    assert.equal(validateMarketAffiliateUrl(url, 'DE').valid, true);
    assert.equal(evaluateMarketShipping(offer, 'DE').confirmed, true);
  }
});

await test('existing Dutch offers are preserved and none of them gained a German claim', () => {
  const nlPreservedOrWave6Audited = offers.filter(
    offer => String(offer.marketplace || 'amazon.nl').toLowerCase() === 'amazon.nl' &&
      (offer.status === 'ACTIVE' || offer.previous_status_before_wave6a === 'ACTIVE')
  );
  const dePreservedOrWave6Audited = deOffers.filter(
    offer => offer.status === 'ACTIVE' || offer.previous_status_before_wave6a === 'ACTIVE'
  );
  assert.ok(nlActive.length >= 1604, `the Dutch ACTIVE set shrank unexpectedly to ${nlActive.length}`);
  assert.ok(nlPreservedOrWave6Audited.length >= 1638, `the historical Dutch preserved set shrank to ${nlPreservedOrWave6Audited.length}`);
  for (const offer of nlActive) {
    assert.equal(offer.status, 'ACTIVE');
    assert.notEqual(offer.ships_to_de, true, `${offer.part_number} must not carry a German claim`);
    assert.equal(offer.shipping_evidence_de, undefined, `${offer.part_number} must not carry German evidence`);
  }
  const report = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'affiliate', 'amazon_de1_activation.json'), 'utf8'));
  assert.equal(report.preservation.dutch_records_changed, 0, 'not one Dutch record may change');
  assert.equal(report.preservation.offers_total_after, report.preservation.offers_total_before, 'no offer may be added or removed');
  assert.equal(report.preservation.statuses_changed, 0, 'no lifecycle status may change');
  assert.ok(deOffers.length >= 1846, `the Amazon.de candidate set shrank to ${deOffers.length}`);
  assert.ok(deActive.length >= 1824, `the Amazon.de ACTIVE set shrank unexpectedly to ${deActive.length}`);
  assert.ok(dePreservedOrWave6Audited.length >= 1842, `the historical Amazon.de preserved set shrank to ${dePreservedOrWave6Audited.length}`);
});

/**
 * Mirrors `renderGermanOfferBlock`: only market-conform direct candidates that
 * also carry a confirmed German delivery fact reach the German buy block.
 */
function germanDirectOffers(partNumber, registryInstance) {
  const multiOffer = getPartAffiliateOffers(partNumber, '', { verifiedRegistry: registryInstance, market: 'DE' });
  const candidates = Array.isArray(multiOffer?.direct_offers) ? multiOffer.direct_offers : [];
  const marketConform = candidates.filter(candidate => validateMarketAffiliateUrl(candidate.url, 'DE').valid);
  return {
    direct: partitionOffersForMarket(marketConform, 'DE').direct_offers,
    search: Array.isArray(multiOffer?.search_offers) ? multiOffer.search_offers : []
  };
}

await test('the German buy block turns an activated offer into a direct /dp/ link', async () => {
  const offer = deActivated[0];
  const registryInstance = new VerifiedOfferRegistry({ productionActivationAllowed: true });
  registryInstance.importRegistry({ offers: [offer] });

  const { direct } = germanDirectOffers(offer.part_number, registryInstance);
  const amazonDe = direct.filter(candidate => String(candidate.marketplace).toLowerCase() === 'amazon.de');
  assert.equal(amazonDe.length, 1, 'the activated German offer must be a direct offer on the German page');
  const url = String(amazonDe[0].url);
  assert.ok(url.includes(`/dp/${offer.asin}`), 'the direct link must be the exact ASIN');
  assert.ok(url.includes(`tag=${DE_TAG}`), 'the German tag is required');
  assert.equal(validateMarketAffiliateUrl(url, 'DE').valid, true);
});

await test('Wave 10T: an Amazon.de offer without recorded proof is a direct offer via LOCAL_MARKETPLACE_DEFAULT, never labeled as confirmed delivery', async () => {
  const unproven = deActive.find(offer => evaluateMarketShipping(offer, 'DE').basis === 'LOCAL_MARKETPLACE_DEFAULT');
  assert.ok(unproven, 'an ACTIVE Amazon.de offer without recorded German proof must still exist');
  const registryInstance = new VerifiedOfferRegistry({ productionActivationAllowed: true });
  registryInstance.importRegistry({ offers: [unproven] });

  const { direct } = germanDirectOffers(unproven.part_number, registryInstance);
  const deDirect = direct.filter(candidate => String(candidate.marketplace).toLowerCase() === 'amazon.de');
  assert.equal(deDirect.length, 1, 'amazon.de is deliverable in Germany by local marketplace rule');
  assert.equal(deDirect[0].delivery_basis, 'LOCAL_MARKETPLACE_DEFAULT');
  assert.equal(deDirect[0].local_marketplace_default, true);
  assert.ok(String(deDirect[0].url).includes('tag=' + DE_TAG), 'the German tag is required');

  // The local default does not invent a German proof on the stored record.
  const evaluation = evaluateMarketShipping(unproven, 'DE');
  assert.equal(evaluation.basis, 'LOCAL_MARKETPLACE_DEFAULT');
  assert.equal(evaluation.evidence_at, null);
  // The German search fallback remains available as a secondary link.
  const germanSearch = buildMarketSearchOffers({ partNumber: unproven.part_number, market: 'DE' })
    .filter(candidate => String(candidate.marketplace).toLowerCase() === 'amazon.de');
  assert.equal(germanSearch.length, 1, 'the German search fallback must remain available');
  assert.equal(partitionOffersForMarket(germanSearch, 'DE').direct_offers.length, 0);
});

await test('the evidence runner never reads a blocked page as a German delivery proof', () => {
  const blocked = classify('Dieser Artikel kann nicht an den ausgewählten Lieferort geliefert werden. Bitte wählen Sie einen anderen Lieferort.');
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.deliverable, false);

  const foreign = classify('GRATIS Lieferung Freitag, 11. Dezember. Lieferung nach 90210 Beverly Hills. Auf Lager. In den Einkaufswagen');
  assert.equal(foreign.deliverable, false, 'a non-German delivery promise is not a German proof');

  const german = classify(germanProof.delivery_text);
  assert.equal(german.deliverable, true, 'a German promise with a buy control is a positive observation');

  const unavailable = classify('GRATIS Lieferung nach 10115 Berlin. Derzeit nicht verfügbar.');
  assert.equal(unavailable.deliverable, false, 'an unavailable listing is not a buyable German offer');
});

console.log('===============================================================');
console.log(`AMAZON-DE-1 suites: ${results.length} | passed: ${results.length - failures} | failed: ${failures}`);
console.log('===============================================================');
process.exit(failures > 0 ? 1 : 0);
