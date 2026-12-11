/**
 * Wave 8F — NL shipping context and bulk item evidence.
 *
 * These tests lock the two causes of the Wave 8E SHIPPING_NOT_CONFIRMED wall:
 *  - the end-user context must carry a zip code for the Netherlands,
 *  - the stored candidate snapshot must keep the Browse delivery evidence.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { EbayBrowseApiClient, NL_REFERENCE_ZIP, BULK_ITEM_SCOPE } from '../src/affiliate/EbayBrowseApiClient.js';
import { evaluateShippingEvidence, SHIPPING_STATUS } from '../src/affiliate/EbayShippingEvidence.js';
import { snapshotItem } from '../src/affiliate/NeedsEvidenceLedger.js';
import { classifyOffer, MATCH_TYPES } from '../src/affiliate/OfferEvidenceMatcher.js';

process.env.EBAY_ENABLED = 'true';
process.env.EBAY_EPN_CAMPAIGN_ID = '5339245312';
process.env.EBAY_CONTEXTUAL_ZIP = '';

const CAMPAIGN = process.env.EBAY_EPN_CAMPAIGN_ID;
const PART = '42440071022';

function client(overrides = {}) {
  return new EbayBrowseApiClient({ mockToken: 'token', fetchFn: async () => { throw new Error('no call expected'); }, ...overrides });
}

test('the NL end-user context carries the reference zip code', () => {
  const api = client();
  assert.equal(api.buildEndUserContext(), `affiliateCampaignId=${CAMPAIGN},contextualLocation=country%3DNL%2Czip%3D${NL_REFERENCE_ZIP}`);
});

test('EBAY_CONTEXTUAL_ZIP overrides the reference zip', () => {
  const api = client({ contextualZip: '1234 ab' });
  assert.match(api.buildEndUserContext('NL'), /contextualLocation=country%3DNL%2Czip%3D1234AB$/);
});

test('a country that has no configured zip keeps the country-only context', () => {
  const api = client({ contextualZip: '', referenceZipFallback: false });
  assert.equal(api.buildEndUserContext('NL'), `affiliateCampaignId=${CAMPAIGN},contextualLocation=country%3DNL`);
  assert.equal(api.buildEndUserContext('DE'), `affiliateCampaignId=${CAMPAIGN},contextualLocation=country%3DDE`);
});

test('the delivery search sends the same zip context as getItem', async () => {
  const calls = [];
  const api = new EbayBrowseApiClient({
    mockToken: 'token',
    contextualZip: '',
    fetchFn: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 200, json: async () => ({ itemSummaries: [] }) };
    }
  });
  const res = await api.searchPartSummariesForDelivery({ partNumber: PART, country: 'NL', marketplace: 'EBAY_NL' });
  assert.equal(res.success, true);
  const sent = new URL(calls[0].url);
  assert.equal(sent.searchParams.get('filter'), 'deliveryCountry:NL');
  assert.equal(calls[0].init.headers['X-EBAY-C-ENDUSERCTX'], api.buildEndUserContext('NL'));
  assert.equal(res.end_user_context, api.buildEndUserContext('NL'));
});

test('bulk getItems requests its own scope, sends up to 20 ids and parses destinations', async () => {
  const calls = [];
  const api = new EbayBrowseApiClient({
    mockToken: null,
    clientId: 'id',
    clientSecret: 'secret',
    contextualZip: '',
    fetchFn: async (url, init = {}) => {
      calls.push({ url, init });
      if (String(url).includes('oauth2/token')) {
        assert.match(String(init.body), /buy\.item\.bulk/);
        return { ok: true, status: 200, json: async () => ({ access_token: 'bulk-token', expires_in: 7200 }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          total: 1,
          items: [{
            itemId: 'v1|1|0',
            gtin: '4045624000123',
            price: { value: '12.50', currency: 'EUR' },
            itemAffiliateWebUrl: `https://www.ebay.nl/itm/1?campid=${CAMPAIGN}`,
            estimatedAvailabilities: [{ estimatedAvailabilityStatus: 'IN_STOCK' }],
            shippingOptions: [{ type: 'Standard Shipping', shipToLocations: [{ country: 'NL' }, { country: 'DE' }], shippingCost: { value: '4.95', currency: 'EUR' } }]
          }]
        })
      };
    }
  });
  const res = await api.getItems(['v1|1|0'], { marketplace: 'EBAY_NL' });
  assert.equal(res.success, true);
  assert.equal(res.bulk_authorized, true);
  const tokenCall = calls.find(call => String(call.url).includes('oauth2/token'));
  assert.equal(new URLSearchParams(String(tokenCall.init.body)).get('scope'), BULK_ITEM_SCOPE);
  const bulkCall = new URL(calls.at(-1).url);
  assert.equal(bulkCall.pathname, '/buy/browse/v1/item');
  assert.equal(bulkCall.searchParams.get('item_ids'), 'v1|1|0');
  assert.equal(calls.at(-1).init.headers['X-EBAY-C-ENDUSERCTX'], `affiliateCampaignId=${CAMPAIGN},contextualLocation=country%3DNL%2Czip%3D${NL_REFERENCE_ZIP}`);
  assert.deepEqual(res.items[0].shipping_destinations, ['NL', 'DE']);
  assert.equal(res.items[0].shipping_cost_nl, 4.95);
  assert.equal(res.items[0].affiliate_url, `https://www.ebay.nl/itm/1?campid=${CAMPAIGN}`);
});

test('bulk getItems reports a missing scope instead of inventing evidence', async () => {
  const api = new EbayBrowseApiClient({
    mockToken: null,
    clientId: 'id',
    clientSecret: 'secret',
    fetchFn: async (url) => String(url).includes('oauth2/token')
      ? { ok: false, status: 400, json: async () => ({ errors: [{ errorId: 'invalid_scope' }] }) }
      : { ok: true, status: 200, json: async () => ({ items: [] }) }
  });
  const res = await api.getItems(['v1|1|0']);
  assert.equal(res.success, false);
  assert.equal(res.error_code, 'BULK_SCOPE_UNAVAILABLE');
  assert.equal(res.bulk_authorized, false);
  assert.equal(res.items.length, 0);
});

test('the candidate snapshot keeps the Browse delivery evidence', () => {
  const evidence = {
    source: 'BROWSE_DELIVERY_COUNTRY_FILTER',
    delivery_country: 'NL',
    filter: 'deliveryCountry:NL',
    marketplace: 'EBAY_NL',
    api_status: 200,
    confirmed: true,
    confirmed_at: new Date().toISOString()
  };
  const snapshot = snapshotItem({
    item_id: 'v1|1|0',
    marketplace: 'EBAY_NL',
    title: `STIHL ${PART}`,
    shipping_options: [{ shipToLocations: [] }],
    shipping_evidence: { browse_delivery: evidence }
  });
  assert.equal(snapshot.shipping_evidence.confirmed, true);
  assert.equal(snapshot.shipping_evidence.filter, 'deliveryCountry:NL');
  const shipping = evaluateShippingEvidence({
    shippingOptions: snapshot.shipping_options,
    browseDeliveryEvidence: snapshot.shipping_evidence
  });
  assert.equal(shipping.status, SHIPPING_STATUS.CONFIRMED, 'the recorded NL filter answer stays valid evidence');
});

test('empty shipToLocations stays unknown, never "does not ship"', () => {
  const shipping = evaluateShippingEvidence({ shippingOptions: [{ shipToLocations: [] }] });
  assert.equal(shipping.status, SHIPPING_STATUS.UNKNOWN);
  assert.equal(shipping.confirmed_to_nl, false);
});

test('a calculated-shipping estimate for NL is NL delivery evidence', () => {
  // What eBay actually returns for calculated shipping: no shipToLocations, but
  // shipToLocationUsedForEstimate states the destination it priced.
  const shipping = evaluateShippingEvidence({
    itemDetailShippingOptions: [{
      type: 'Standard Shipping',
      shippingCost: { value: '15.75', currency: 'EUR' },
      shipToLocationUsedForEstimate: { postalCode: '1017AB', country: 'NL' }
    }]
  });
  assert.equal(shipping.status, SHIPPING_STATUS.CONFIRMED);
  assert.equal(shipping.shipping_cost_nl, 15.75);
  assert.deepEqual(shipping.evidence.destinations, ['NL']);
});

test('an estimate for another country does not prove NL delivery', () => {
  const shipping = evaluateShippingEvidence({
    shippingOptions: [{
      type: 'Standard Shipping',
      shippingCost: { value: '9.00', currency: 'EUR' },
      shipToLocationUsedForEstimate: { country: 'DE' }
    }]
  });
  assert.equal(shipping.status, SHIPPING_STATUS.DOES_NOT_SHIP);
  assert.equal(shipping.confirmed_to_nl, false);
});

test('the snapshot keeps the estimate destination for offline recovery', () => {
  const snapshot = snapshotItem({
    item_id: 'v1|2|0',
    marketplace: 'EBAY_NL',
    title: `STIHL ${PART}`,
    shipping_options: [{
      shippingCost: { value: '15.75', currency: 'EUR' },
      shipToLocationUsedForEstimate: { postalCode: '1017AB', country: 'NL' }
    }]
  });
  const shipping = evaluateShippingEvidence({ shippingOptions: snapshot.shipping_options });
  assert.equal(shipping.status, SHIPPING_STATUS.CONFIRMED);
});

test('a French seller aspect MPN corroborates the exact part number', () => {
  const identity = classifyOffer({
    targetPart: PART,
    title: 'Ensemble Buse ULV Originale STIHL SR430 SR450 42440071022',
    mpn: '',
    aspects: [{ name: 'Numéro de pièce fabricant', value: '4244-007-1022' }],
    catalogModels: ['SR 450']
  });
  assert.equal(identity.match_type, MATCH_TYPES.EXACT_PART_NUMBER_WITH_CORROBORATION);
  assert.equal(identity.status, 'ACTIVE');
});
