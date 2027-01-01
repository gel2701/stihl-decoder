/**
 * tests/de2_de_activation.test.js
 *
 * Phase DE-2 contract tests: German delivery evidence, destination-bound
 * activation and the Browse delivery-country query. No network, no writes to
 * the production stores.
 */

import assert from 'node:assert';
import {
  buildDeBrowseDeliveryEvidence,
  evaluateDeActivation,
  applyDeActivation,
  isDeEvidenceFresh,
  isGermanAffiliateUrl,
  DE_SHIPPING_STATUS,
  DE_ACTIVATION_REASONS,
  buildDeQueryLadder
} from '../src/affiliate/DeMarketActivation.js';
import { toCanonicalEbayOffer } from '../src/affiliate/EbayOfferStore.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';

// The client only runs with the explicit production switch; the tests use a
// mocked fetch and never touch the network.
process.env.EBAY_ENABLED = 'true';
process.env.EBAY_EPN_CAMPAIGN_ID = process.env.EBAY_EPN_CAMPAIGN_ID || '5339245312';

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

const CAMPAIGN = '5339245312';
const DE_URL = `https://www.ebay.de/itm/296803077798?_skw=0000+642+1239&mkcid=1&mkrid=707-53477-19255-0&campid=${CAMPAIGN}&toolid=10049`;
const NL_URL = `https://www.ebay.nl/itm/296803077798?_skw=0000+642+1239&mkcid=1&mkrid=1346-53482-19255-0&campid=${CAMPAIGN}&toolid=10049`;

function deOffer(overrides = {}) {
  return {
    part_number: '00006421239',
    item_id: 'v1|296803077798|0',
    marketplace: 'EBAY_DE',
    marketplace_id: 'EBAY_DE',
    status: 'ACTIVE',
    decision: 'ACCEPT',
    match_type: 'EXACT_MPN',
    title: 'STIHL Ölpumpe 0000 642 1239',
    mpn: '00006421239',
    brand: 'STIHL',
    seller_name: 'msg-parts',
    item_price: 24.9,
    currency: 'EUR',
    ships_to_nl: true,
    shipping_status: 'SHIPS_TO_NL_CONFIRMED',
    shipping_evidence: { source: 'BROWSE_DELIVERY_COUNTRY_FILTER', delivery_country: 'NL', confirmed: true },
    affiliate_url: DE_URL,
    ...overrides
  };
}

function evidence(overrides = {}) {
  return buildDeBrowseDeliveryEvidence({
    marketplace: 'EBAY_DE',
    filter: 'deliveryCountry:DE',
    httpStatus: 200,
    applied: true,
    itemCount: 2,
    query: '0000 642 1239',
    ...overrides
  });
}

test('DE Browse filter evidence is only confirmed on HTTP 200', () => {
  assert.strictEqual(evidence().confirmed, true);
  assert.strictEqual(evidence({ httpStatus: 500 }).confirmed, false);
  assert.strictEqual(evidence({ applied: false }).confirmed, false);
  assert.strictEqual(evidence().delivery_country, 'DE');
  assert.strictEqual(evidence().source, 'BROWSE_DELIVERY_COUNTRY_FILTER');
});

test('DE evidence freshness rejects NL evidence, unconfirmed evidence and stale timestamps', () => {
  const now = Date.parse('2026-12-05T12:00:00.000Z');
  const fresh = { ...evidence({ now }), delivery_country: 'DE', confirmed: true };
  assert.strictEqual(isDeEvidenceFresh(fresh, now), true);
  assert.strictEqual(isDeEvidenceFresh({ ...fresh, delivery_country: 'NL' }, now), false);
  assert.strictEqual(isDeEvidenceFresh({ ...fresh, confirmed: false }, now), false);
  const stale = { ...fresh, confirmed_at: '2026-09-01T00:00:00.000Z' };
  assert.strictEqual(isDeEvidenceFresh(stale, now), false);
});

test('only an eBay.de affiliate URL with the committed campaign is German-market correct', () => {
  assert.strictEqual(isGermanAffiliateUrl(DE_URL), true);
  assert.strictEqual(isGermanAffiliateUrl(NL_URL), false);
  assert.strictEqual(isGermanAffiliateUrl(DE_URL.replace(CAMPAIGN, '9999999999')), false);
});

test('a returned item with DE evidence activates for Germany', () => {
  const result = evaluateDeActivation(deOffer(), {
    returnedItemIds: new Set(['v1|296803077798|0']),
    evidence: evidence()
  });
  assert.strictEqual(result.activatable, true);
  assert.strictEqual(result.status, DE_SHIPPING_STATUS.CONFIRMED);
  assert.strictEqual(result.reason, DE_ACTIVATION_REASONS.CONFIRMED);
});

test('an item the DE-filtered search did not return stays NEEDS_EVIDENCE, never rejected', () => {
  const result = evaluateDeActivation(deOffer(), {
    returnedItemIds: new Set(['v1|999999999999|0']),
    evidence: evidence()
  });
  assert.strictEqual(result.activatable, false);
  assert.strictEqual(result.status, DE_SHIPPING_STATUS.UNKNOWN);
  assert.strictEqual(result.reason, DE_ACTIVATION_REASONS.NOT_RETURNED);
});

test('a Dutch affiliate URL or a rejected product match cannot be activated for Germany', () => {
  const wrongMarket = evaluateDeActivation(deOffer({ affiliate_url: NL_URL }), {
    returnedItemIds: new Set(['v1|296803077798|0']),
    evidence: evidence()
  });
  assert.strictEqual(wrongMarket.activatable, false);
  assert.strictEqual(wrongMarket.reason, DE_ACTIVATION_REASONS.AFFILIATE_NOT_DE);

  const weakMatch = evaluateDeActivation(deOffer({ match_type: 'TITLE_MATCH' }), {
    returnedItemIds: new Set(['v1|296803077798|0']),
    evidence: evidence()
  });
  assert.strictEqual(weakMatch.activatable, false);
  assert.strictEqual(weakMatch.reason, DE_ACTIVATION_REASONS.PRODUCT_NOT_ACCEPTED);
});

test('an explicit destination list without DE contradicts the filter', () => {
  const result = evaluateDeActivation(deOffer({ shipping_destinations_de: ['AT', 'CH'] }), {
    returnedItemIds: new Set(['v1|296803077798|0']),
    evidence: evidence()
  });
  assert.strictEqual(result.activatable, false);
  assert.strictEqual(result.status, DE_SHIPPING_STATUS.DOES_NOT_SHIP);
});

test('applying DE activation preserves every Dutch fact', () => {
  const original = deOffer();
  const activated = applyDeActivation(
    original,
    { activatable: true, status: DE_SHIPPING_STATUS.CONFIRMED, reason: DE_ACTIVATION_REASONS.CONFIRMED },
    { evidence: evidence(), batch: 'test-batch', now: Date.parse('2026-12-05T12:00:00.000Z') }
  );
  assert.strictEqual(activated.ships_to_nl, true);
  assert.strictEqual(activated.shipping_status, 'SHIPS_TO_NL_CONFIRMED');
  assert.deepStrictEqual(activated.shipping_evidence, original.shipping_evidence);
  assert.strictEqual(activated.affiliate_url, original.affiliate_url);
  assert.strictEqual(activated.ships_to_de, true);
  assert.strictEqual(activated.shipping_status_de, 'SHIPS_TO_DE_CONFIRMED');
  assert.strictEqual(activated.shipping_evidence_de.confirmed, true);
  assert.strictEqual(activated.shipping_evidence_de.item_id, original.item_id);
  assert.strictEqual(activated.last_shipping_verified_de, '2026-12-05T12:00:00.000Z');
  assert.strictEqual(activated.de_activation.batch, 'test-batch');
});

test('a failed attempt never touches Dutch facts and counts attempts', () => {
  const original = deOffer();
  const first = applyDeActivation(original, { activatable: false, status: DE_SHIPPING_STATUS.UNKNOWN, reason: DE_ACTIVATION_REASONS.NOT_RETURNED }, { batch: 'b1' });
  assert.strictEqual(first.ships_to_de, undefined);
  assert.strictEqual(first.ships_to_nl, true);
  assert.strictEqual(first.de_activation.attempts, 1);
  const second = applyDeActivation(first, { activatable: false, status: DE_SHIPPING_STATUS.UNKNOWN, reason: DE_ACTIVATION_REASONS.NOT_RETURNED }, { batch: 'b1' });
  assert.strictEqual(second.de_activation.attempts, 2);
});

test('the store accepts a German-active offer and keeps its DE evidence', () => {
  const offer = applyDeActivation(
    deOffer(),
    { activatable: true, status: DE_SHIPPING_STATUS.CONFIRMED, reason: DE_ACTIVATION_REASONS.CONFIRMED },
    { evidence: evidence(), batch: 'test-batch' }
  );
  const canonical = toCanonicalEbayOffer(offer, { campaignId: CAMPAIGN });
  assert.ok(canonical, 'German-active offer should be storable');
  assert.strictEqual(canonical.ships_to_de, true);
  assert.strictEqual(canonical.shipping_status_de, 'SHIPS_TO_DE_CONFIRMED');
  assert.strictEqual(canonical.shipping_evidence_de.confirmed, true);
  assert.strictEqual(canonical.ships_to_nl, true);
});

test('the store supports a Germany-only offer and still rejects offers without any shipping proof', () => {
  const deOnly = toCanonicalEbayOffer({
    ...deOffer(),
    ships_to_nl: false,
    shipping_status: 'SHIPPING_UNKNOWN',
    shipping_evidence: null,
    ships_to_de: true,
    shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
    shipping_evidence_de: { ...evidence(), confirmed: true }
  }, { campaignId: CAMPAIGN });
  assert.ok(deOnly, 'Germany-only offer should be storable');
  assert.strictEqual(deOnly.ships_to_nl, false);
  assert.strictEqual(deOnly.ships_to_de, true);

  const noProof = toCanonicalEbayOffer({
    ...deOffer(),
    ships_to_nl: false,
    shipping_status: 'SHIPPING_UNKNOWN',
    shipping_evidence: null
  }, { campaignId: CAMPAIGN });
  assert.strictEqual(noProof, null);
});

test('the Browse delivery query sends the DE filter and the German marketplace header', async () => {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url: String(url), headers: init.headers });
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({
        itemSummaries: [
          { itemId: 'v1|296803077798|0', title: 'Ölpumpe', price: { value: '24.90', currency: 'EUR' }, seller: { username: 'msg-parts' }, shippingOptions: [] }
        ]
      })
    };
  };
  const client = new EbayBrowseApiClient({ mockToken: 'test-token', fetchFn, deliveryCountry: 'DE', marketplaceId: 'EBAY_DE', budgetGuard: false });
  const result = await client.searchPartSummariesForDelivery({ partNumber: '00006421239', country: 'DE', marketplace: 'EBAY_DE' });
  assert.strictEqual(result.success, true);
  assert.strictEqual(result.total, 1);
  assert.strictEqual(result.items[0].item_id, 'v1|296803077798|0');
  const sent = new URL(calls[0].url);
  assert.strictEqual(sent.searchParams.get('filter'), 'deliveryCountry:DE');
  assert.strictEqual(calls[0].headers['X-EBAY-C-MARKETPLACE-ID'], 'EBAY_DE');
  assert.match(calls[0].headers['X-EBAY-C-ENDUSERCTX'], /country%3DDE/);
});

test('a rate-limited Browse response reports the 429 and its headers instead of a result', async () => {
  const fetchFn = async () => ({
    ok: false,
    status: 429,
    headers: { get: name => (name.toLowerCase() === 'x-ratelimit-remaining' ? '0' : null) },
    json: async () => ({})
  });
  const client = new EbayBrowseApiClient({ mockToken: 'test-token', fetchFn, deliveryCountry: 'DE', marketplaceId: 'EBAY_DE', budgetGuard: false });
  const result = await client.searchPartSummariesForDelivery({ partNumber: '00006421239', country: 'DE' });
  assert.strictEqual(result.success, false);
  assert.strictEqual(result.rate_limited, true);
  assert.strictEqual(result.http_status, 429);
  assert.strictEqual(result.rate_limit.remaining, '0');
});

test('the DE query ladder never repeats a tried strategy and uses GTIN only when valid', () => {
  const all = buildDeQueryLadder({ partNumber: '00006421239', title: 'STIHL Ölpumpe 0000 642 1239', gtin: '4045624001234', gtinValid: true, maxQueries: 4 });
  assert.deepStrictEqual(all.map(rung => rung.strategy), ['part', 'gtin', 'stihl-part', 'dashed']);
  assert.strictEqual(all[0].query, '0000 642 1239');

  const afterPart = buildDeQueryLadder({ partNumber: '00006421239', title: 'STIHL Ölpumpe 0000 642 1239', gtin: '4045624001234', gtinValid: true, triedStrategies: ['part'], maxQueries: 4 });
  assert.deepStrictEqual(afterPart.map(rung => rung.strategy), ['gtin', 'stihl-part', 'dashed', 'title']);

  const invalidGtin = buildDeQueryLadder({ partNumber: '00006421239', title: 'STIHL Ölpumpe', gtin: '123', gtinValid: false, triedStrategies: ['part', 'stihl-part'] });
  assert.deepStrictEqual(invalidGtin.map(rung => rung.strategy), ['dashed', 'title']);
  assert.strictEqual(invalidGtin[0].query, '0000-642-1239');
  assert.ok(invalidGtin[1].query.includes('0000 642 1239'));
});

let passed = 0;
const failures = [];
for (const { name, fn } of tests) {
  try {
    await fn();
    passed += 1;
    console.log(`✅ ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.error(`❌ ${name}`);
    console.error(`   ${error.message}`);
  }
}
console.log('\n===============================================================');
console.log(`DE-2 suites: ${tests.length} | passed: ${passed} | failed: ${failures.length}`);
console.log('===============================================================');
if (failures.length) process.exit(1);
