import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  getPartAffiliateOffers,
  getPartAffiliateOffer,
  resolvePurchaseOffer
} from '../src/search/IntelligentPartsSearchEngine.js';
import { EbayAffiliateProvider } from '../src/affiliate/EbayAffiliateProvider.js';
import { validateEbayAffiliateUrl } from '../src/affiliate/EbayOfferStore.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { renderMultiMarketplaceButtonsHtml } from '../src/components/MarketplaceButtons.js';
import { renderModelPartsPageHtml } from '../src/components/ModelPartsPageTemplate.js';
import { renderPartsDiscoveryPageHtml } from '../src/components/PartsDiscoveryPageTemplate.js';
import { getDirectPartsForModel } from '../src/parts/DirectPartsEngine.js';
import { PRIMARY_ORIGIN } from '../src/config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf-8'));

function withEnv(vars, fn) {
  const prev = {};
  for (const [k, v] of Object.entries(vars)) {
    prev[k] = process.env[k];
    if (v === undefined || v === null) {
      delete process.env[k];
    } else {
      process.env[k] = String(v);
    }
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
  }
}

function makeAmazonRecord(partNumber, asin, marketplace, status = 'ACTIVE', shippingStatus = 'SHIPS_TO_NL_CONFIRMED') {
  const tag = marketplace === 'amazon.de' ? 'srihldecode00-21' : 'srihldecoder2-21';
  return {
    part_number: partNumber,
    part_number_formatted: `${partNumber.slice(0, 4)} ${partNumber.slice(4, 7)} ${partNumber.slice(7)}`,
    asin,
    marketplace,
    affiliate_tag: tag,
    manufacturer: marketplace === 'amazon.de' ? 'Sägenspezi' : 'Bosch Automotive Aftermarket',
    manufacturer_part_number: 'MPN-TEST-001',
    brand: marketplace === 'amazon.de' ? 'Sägenspezi' : 'Bosch',
    product_title: `Test onderdeel voor STIHL ${partNumber}`,
    package_quantity: 1,
    oem_brand_classification: 'OEM_SUPPLIER_EQUIVALENT',
    status,
    shipping_to_nl_status: shippingStatus,
    shipping_checked_at: '2026-11-17',
    shipping_evidence_url: `https://${marketplace}/product/${asin}`,
    shipping_evidence_description: 'Gecontroleerde levering naar Nederland (1017AB).',
    kill_switch_id: `KILL_PILOT_${partNumber}`,
    kill_switch_active: false,
    verifiable_evidence_sources: [
      {
        type: 'EXTERNAL_CATALOG',
        url: `https://www.motointegrator.de/artikel/test-${asin.toLowerCase()}`,
        title: 'External Catalog',
        claim: `Bevestigt 1-op-1 ASIN ${asin} voor STIHL ${partNumber}`,
        retrieved_at: '2026-11-01'
      }
    ],
    compatibility_proof: `Direct equivalent for STIHL ${partNumber}, compatible with MS 260.`,
    asin_product_identity_proof: `Bevestigt 1-op-1 ASIN ${asin} als authentieke eenheid voor ${partNumber}.`,
    independent_evidence_url: `https://www.motointegrator.de/artikel/test-${asin.toLowerCase()}`,
    direct_affiliate_url: `https://${marketplace}/dp/${asin}?tag=${tag}`,
    search_fallback_url: `https://${marketplace}/s?k=STIHL+${partNumber}&tag=${tag}`,
    verification_date: '2026-11-01',
    gate_1_technical: { status: 'PASS', passed: true, errors: [] },
    gate_2_product: { status: 'PASS', passed: true, errors: [] },
    updated_at: '2026-11-11T21:40:49.529Z'
  };
}

function makeRegistry(records) {
  const reg = new VerifiedOfferRegistry();
  reg.productionActivationAllowed = true;
  reg.loadFromFile = () => {};
  reg.offers.clear();
  reg.partIndex.clear();
  for (const rec of records) {
    const norm = rec.part_number;
    const key = `${norm}::${rec.marketplace}::${rec.asin}`;
    reg.offers.set(key, rec);
    if (!reg.partIndex.has(norm)) reg.partIndex.set(norm, []);
    reg.partIndex.get(norm).push(rec);
  }
  return reg;
}

function makeMockEbayProvider(offersByPart = {}, enabled = true) {
  const provider = new EbayAffiliateProvider();
  provider.isEnabled = () => enabled;
  provider.getOffers = ({ canonicalPartNumber }) => {
    if (!enabled) return [];
    return offersByPart[canonicalPartNumber] || [];
  };
  return provider;
}

function makeEbayOffer(partNumber, itemId = 'v1|123456789012|0', marketplace = 'ebay.nl') {
  return {
    provider: 'ebay',
    marketplace,
    item_id: itemId,
    url: `https://www.ebay.nl/itm/123456789012?mkcid=1&mkrid=1346-53482-19255-0&campid=5339245312`,
    affiliate_url: `https://www.ebay.nl/itm/123456789012?mkcid=1&mkrid=1346-53482-19255-0&campid=5339245312`,
    ships_to_nl: true,
    shipping_status: 'SHIPS_TO_NL_CONFIRMED',
    last_shipping_verified: '2026-11-11T21:40:49.529Z',
    seller_name: 'chainsaw_direct',
    item_price: 19.95,
    currency: 'EUR',
    is_direct: true
  };
}

test('1. Multi-marketplace: alleen Amazon.nl ACTIVE', () => {
  const part = '11231602050';
  const registry = makeRegistry([makeAmazonRecord(part, 'B001234567', 'amazon.nl')]);
  const ebay = makeMockEbayProvider({}, true);

  withEnv({
    AFFILIATE_ENABLED: 'true',
    AMAZON_AFFILIATE_ENABLED: 'true',
    AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21',
    AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21',
    EBAY_ENABLED: 'true',
    EBAY_AFFILIATE_ENABLED: 'true',
    EBAY_EPN_CAMPAIGN_ID: '5339245312'
  }, () => {
    const res = getPartAffiliateOffers(part, 'Koppelingsveer', { verifiedRegistry: registry, ebayProvider: ebay });
    assert.equal(res.direct_offers.length, 1);
    assert.equal(res.direct_offers[0].marketplace, 'amazon.nl');
    assert.equal(res.direct_offers[0].label, 'Koop bij Amazon.nl');
    assert.deepEqual(res.search_offers.map(o => o.label), ['Zoek op Amazon.de', 'Zoek op eBay.nl']);
  });
});

test('2. Multi-marketplace: alleen Amazon.de ACTIVE', () => {
  const part = '11231602050';
  const registry = makeRegistry([makeAmazonRecord(part, 'B00DE12345', 'amazon.de')]);
  const ebay = makeMockEbayProvider({}, true);

  withEnv({
    AFFILIATE_ENABLED: 'true',
    AMAZON_AFFILIATE_ENABLED: 'true',
    AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21',
    AMAZON_ASSOCIATE_TAG_DE: null,
    EBAY_ENABLED: 'true',
    EBAY_AFFILIATE_ENABLED: 'true',
    EBAY_EPN_CAMPAIGN_ID: '5339245312'
  }, () => {
    const res = getPartAffiliateOffers(part, 'Koppelingsveer', { verifiedRegistry: registry, ebayProvider: ebay });
    assert.equal(res.direct_offers.length, 1);
    assert.equal(res.direct_offers[0].marketplace, 'amazon.de');
    assert.equal(res.direct_offers[0].label, 'Koop bij Amazon.de');
    assert.deepEqual(res.search_offers.map(o => o.label), ['Zoek op Amazon.nl', 'Zoek op eBay.nl']);
  });
});

test('3. Multi-marketplace: alleen eBay.nl ACTIVE', () => {
  const part = '00006421223';
  const registry = makeRegistry([]);
  const ebay = makeMockEbayProvider({ [part]: [makeEbayOffer(part)] }, true);

  withEnv({
    AFFILIATE_ENABLED: 'true',
    AMAZON_AFFILIATE_ENABLED: 'true',
    AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21',
    AMAZON_ASSOCIATE_TAG_DE: null,
    EBAY_ENABLED: 'true',
    EBAY_AFFILIATE_ENABLED: 'true',
    EBAY_EPN_CAMPAIGN_ID: '5339245312'
  }, () => {
    const res = getPartAffiliateOffers(part, 'Kettingwiel', { verifiedRegistry: registry, ebayProvider: ebay });
    assert.equal(res.direct_offers.length, 1);
    assert.equal(res.direct_offers[0].marketplace, 'ebay.nl');
    assert.equal(res.direct_offers[0].label, 'Koop bij eBay.nl');
    assert.deepEqual(res.search_offers.map(o => o.label), ['Zoek op Amazon.nl']);
  });
});

test('4. Multi-marketplace: Amazon.nl + Amazon.de ACTIVE', () => {
  const part = '11231602050';
  const registry = makeRegistry([
    makeAmazonRecord(part, 'B00DE12345', 'amazon.de'),
    makeAmazonRecord(part, 'B00NL12345', 'amazon.nl')
  ]);
  const ebay = makeMockEbayProvider({}, true);

  withEnv({
    AFFILIATE_ENABLED: 'true',
    AMAZON_AFFILIATE_ENABLED: 'true',
    AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21',
    EBAY_ENABLED: 'true',
    EBAY_AFFILIATE_ENABLED: 'true',
    EBAY_EPN_CAMPAIGN_ID: '5339245312'
  }, () => {
    const res = getPartAffiliateOffers(part, 'Koppelingsveer', { verifiedRegistry: registry, ebayProvider: ebay });
    assert.deepEqual(res.direct_offers.map(o => o.label), ['Koop bij Amazon.nl', 'Koop bij Amazon.de']);
    assert.deepEqual(res.search_offers.map(o => o.label), ['Zoek op eBay.nl']);
  });
});

test('5. Multi-marketplace: Amazon.nl + eBay.nl ACTIVE', () => {
  const part = '00006421223';
  const registry = makeRegistry([makeAmazonRecord(part, 'B00NL12345', 'amazon.nl')]);
  const ebay = makeMockEbayProvider({ [part]: [makeEbayOffer(part)] }, true);

  withEnv({
    AFFILIATE_ENABLED: 'true',
    AMAZON_AFFILIATE_ENABLED: 'true',
    AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21',
    AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21',
    EBAY_ENABLED: 'true',
    EBAY_AFFILIATE_ENABLED: 'true',
    EBAY_EPN_CAMPAIGN_ID: '5339245312'
  }, () => {
    const res = getPartAffiliateOffers(part, 'Kettingwiel', { verifiedRegistry: registry, ebayProvider: ebay });
    assert.deepEqual(res.direct_offers.map(o => o.label), ['Koop bij Amazon.nl', 'Koop bij eBay.nl']);
    assert.deepEqual(res.search_offers.map(o => o.label), ['Zoek op Amazon.de']);
  });
});

test('6. Multi-marketplace: alle 3 ACTIVE (Amazon.nl + Amazon.de + eBay.nl)', () => {
  const part = '00006421223';
  const registry = makeRegistry([
    makeAmazonRecord(part, 'B00DE12345', 'amazon.de'),
    makeAmazonRecord(part, 'B00NL12345', 'amazon.nl')
  ]);
  const ebay = makeMockEbayProvider({
    [part]: [
      makeEbayOffer(part, 'v1|111|0', 'ebay.nl'),
      makeEbayOffer(part, 'v1|111|0', 'ebay.nl') // duplicate item_id must be deduplicated
    ]
  }, true);

  withEnv({
    AFFILIATE_ENABLED: 'true',
    AMAZON_AFFILIATE_ENABLED: 'true',
    AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21',
    AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21',
    EBAY_ENABLED: 'true',
    EBAY_AFFILIATE_ENABLED: 'true',
    EBAY_EPN_CAMPAIGN_ID: '5339245312'
  }, () => {
    const res = getPartAffiliateOffers(part, 'Kettingwiel', { verifiedRegistry: registry, ebayProvider: ebay });
    assert.equal(res.direct_marketplace_count, 3);
    assert.deepEqual(res.direct_offers.map(o => o.label), [
      'Koop bij Amazon.nl',
      'Koop bij Amazon.de',
      'Koop bij eBay.nl'
    ]);
    assert.equal(res.search_offers.length, 0);
  });
});

test('7. Multi-marketplace: geen directe aanbieding, alleen geldige zoekfallbacks', () => {
  const part = '11231602050';
  const registry = makeRegistry([]);
  const ebay = makeMockEbayProvider({}, true);

  withEnv({
    AFFILIATE_ENABLED: 'true',
    AMAZON_AFFILIATE_ENABLED: 'true',
    AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21',
    AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21',
    EBAY_ENABLED: 'true',
    EBAY_AFFILIATE_ENABLED: 'true',
    EBAY_EPN_CAMPAIGN_ID: '5339245312'
  }, () => {
    const res = getPartAffiliateOffers(part, 'Koppelingsveer', { verifiedRegistry: registry, ebayProvider: ebay });
    assert.equal(res.direct_offers.length, 0);
    assert.equal(res.has_direct_offers, false);
    assert.deepEqual(res.search_offers.map(o => o.label), [
      'Zoek op Amazon.nl',
      'Zoek op Amazon.de',
      'Zoek op eBay.nl'
    ]);
    const ebaySearch = res.search_offers.find(o => o.marketplace === 'ebay.nl');
    assert.ok(ebaySearch.url.includes('https://www.ebay.nl/sch/i.html'));
    assert.ok(ebaySearch.url.includes('campid=5339245312'));
    assert.ok(ebaySearch.url.includes('1123+160+2050') || ebaySearch.url.includes('1123%20160%202050'));
    assert.equal(ebaySearch.is_direct, false);

    const html = renderMultiMarketplaceButtonsHtml(res, { partNumber: part });
    assert.ok(!html.includes('data-offer-group="direct"'));
    assert.ok(html.includes('data-offer-group="search"'));
    assert.ok(!html.includes('Directe Koop'));
  });
});

test('8. Amazon.de zonder bevestigde NL-verzending wordt geblokkeerd', () => {
  const part = '11231602050';
  const registry = makeRegistry([
    makeAmazonRecord(part, 'B00DE99999', 'amazon.de', 'ACTIVE', 'SHIPPING_UNKNOWN'),
    makeAmazonRecord(part, 'B00DE88888', 'amazon.de', 'ACTIVE', 'DOES_NOT_SHIP_TO_NL')
  ]);
  const ebay = makeMockEbayProvider({}, false);

  withEnv({
    AFFILIATE_ENABLED: 'true',
    AMAZON_AFFILIATE_ENABLED: 'true',
    AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21',
    EBAY_ENABLED: 'false'
  }, () => {
    const res = getPartAffiliateOffers(part, 'Koppelingsveer', { verifiedRegistry: registry, ebayProvider: ebay });
    assert.equal(res.direct_offers.length, 0);
    assert.ok(!res.direct_offers.some(o => o.marketplace === 'amazon.de'));
  });
});

test('9. Inactieve of afgekeurde aanbieding verschijnt nooit als directe koop', () => {
  const part = '11231602050';
  const registry = makeRegistry([
    makeAmazonRecord(part, 'B00NL11111', 'amazon.nl', 'ASIN_IDENTITY_UNVERIFIED'),
    makeAmazonRecord(part, 'B00NL22222', 'amazon.nl', 'INCORRECT_MATCH_CONFIRMED'),
    makeAmazonRecord(part, 'B00NL33333', 'amazon.nl', 'PART_COMPATIBILITY_ONLY')
  ]);
  const ebay = makeMockEbayProvider({}, false);

  withEnv({
    AFFILIATE_ENABLED: 'true',
    AMAZON_AFFILIATE_ENABLED: 'true',
    AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21',
    EBAY_ENABLED: 'false'
  }, () => {
    const res = getPartAffiliateOffers(part, 'Koppelingsveer', { verifiedRegistry: registry, ebayProvider: ebay });
    assert.equal(res.direct_offers.length, 0);
  });
});

test('10. Ontbrekende EPN-configuratie geeft geen affiliate eBay-zoekfallback', () => {
  const part = '11231602050';
  const registry = makeRegistry([]);
  const ebay = new EbayAffiliateProvider();

  withEnv({
    AFFILIATE_ENABLED: 'true',
    AMAZON_AFFILIATE_ENABLED: 'true',
    AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21',
    EBAY_ENABLED: 'true',
    EBAY_AFFILIATE_ENABLED: 'true',
    EBAY_EPN_CAMPAIGN_ID: undefined
  }, () => {
    const res = getPartAffiliateOffers(part, 'Koppelingsveer', { verifiedRegistry: registry, ebayProvider: ebay });
    assert.ok(!res.search_offers.some(o => o.provider === 'ebay'));
  });

  withEnv({
    AFFILIATE_ENABLED: 'true',
    AMAZON_AFFILIATE_ENABLED: 'true',
    AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21',
    EBAY_ENABLED: 'false',
    EBAY_AFFILIATE_ENABLED: 'true',
    EBAY_EPN_CAMPAIGN_ID: '5339245312'
  }, () => {
    const res = getPartAffiliateOffers(part, 'Koppelingsveer', { verifiedRegistry: registry, ebayProvider: ebay });
    assert.ok(!res.search_offers.some(o => o.provider === 'ebay'));
  });
});

test('11. Kill-switches blokkeren aanbiedingen per provider, globaal en per onderdeel', () => {
  const part = '11231602050';
  const registry = makeRegistry([makeAmazonRecord(part, 'B00NL12345', 'amazon.nl')]);
  const ebay = makeMockEbayProvider({ [part]: [makeEbayOffer(part)] }, true);

  withEnv({ AFFILIATE_ENABLED: 'false' }, () => {
    const res = getPartAffiliateOffers(part, 'Koppelingsveer', { verifiedRegistry: registry, ebayProvider: ebay });
    assert.equal(res.direct_offers.length, 0);
    assert.equal(res.search_offers.length, 0);
  });

  withEnv({
    AFFILIATE_ENABLED: 'true',
    AMAZON_AFFILIATE_ENABLED: 'false',
    EBAY_ENABLED: 'true',
    EBAY_AFFILIATE_ENABLED: 'true',
    EBAY_EPN_CAMPAIGN_ID: '5339245312'
  }, () => {
    const res = getPartAffiliateOffers(part, 'Koppelingsveer', { verifiedRegistry: registry, ebayProvider: ebay });
    assert.deepEqual(res.direct_offers.map(o => o.provider), ['ebay']);
    assert.ok(!res.search_offers.some(o => o.provider === 'amazon'));
  });

  withEnv({
    AFFILIATE_ENABLED: 'true',
    AMAZON_AFFILIATE_ENABLED: 'true',
    AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21',
    EBAY_ENABLED: 'true',
    EBAY_AFFILIATE_ENABLED: 'false',
    EBAY_EPN_CAMPAIGN_ID: '5339245312'
  }, () => {
    const res = getPartAffiliateOffers(part, 'Koppelingsveer', { verifiedRegistry: registry, ebayProvider: makeMockEbayProvider({ [part]: [makeEbayOffer(part)] }, false) });
    assert.ok(!res.direct_offers.some(o => o.provider === 'ebay'));
    assert.ok(!res.search_offers.some(o => o.provider === 'ebay'));
  });

  registry.deactivateOffer(part, 'Kill switch test');
  withEnv({
    AFFILIATE_ENABLED: 'true',
    AMAZON_AFFILIATE_ENABLED: 'true',
    AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21'
  }, () => {
    const res = getPartAffiliateOffers(part, 'Koppelingsveer', { verifiedRegistry: registry, ebayProvider: ebay });
    assert.ok(!res.direct_offers.some(o => o.provider === 'amazon'));
  });
});

test('12. Affiliate clicktracking en responsieve kaartmarkup in templates', () => {
  const part = '00006421223';
  const registry = makeRegistry([
    makeAmazonRecord(part, 'B00NL12345', 'amazon.nl'),
    makeAmazonRecord(part, 'B00DE12345', 'amazon.de')
  ]);
  const ebay = makeMockEbayProvider({ [part]: [makeEbayOffer(part)] }, true);

  withEnv({
    AFFILIATE_ENABLED: 'true',
    AMAZON_AFFILIATE_ENABLED: 'true',
    AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21',
    EBAY_ENABLED: 'true',
    EBAY_AFFILIATE_ENABLED: 'true',
    EBAY_EPN_CAMPAIGN_ID: '5339245312'
  }, () => {
    const res = getPartAffiliateOffers(part, 'Kettingwiel', { verifiedRegistry: registry, ebayProvider: ebay });
    const cardHtml = renderMultiMarketplaceButtonsHtml(res, {
      partNumber: part,
      trackingMode: 'handleAffiliateClick',
      compact: false
    });
    assert.ok(cardHtml.includes('data-part-number="00006421223"'));
    assert.ok(cardHtml.includes('data-provider="amazon"'));
    assert.ok(cardHtml.includes('data-provider="ebay"'));
    assert.ok(cardHtml.includes('data-marketplace="amazon.nl"'));
    // Phase 118: the verified Amazon.de offer stays reachable as a compact
    // alternative under the Amazon.nl primary button, never as a duplicate primary.
    assert.ok(cardHtml.includes('data-offer-group="alternatives"'), 'Extra verified buy options render in a compact alternatives row');
    assert.ok(cardHtml.includes('data-marketplace="amazon.de"'), 'Verified Amazon.de offer stays reachable as alternative');
    assert.ok(cardHtml.includes('data-product-label="Aftermarket"'), 'Alternative keeps a separate Aftermarket product label');
    assert.ok(cardHtml.includes('Koop bij Amazon'), 'Direct and alternative buttons use the uniform partner CTA');
    assert.ok(res.direct_offers.some(o => o.marketplace === 'amazon.de'), 'Underlying Amazon.de offer stays intact in direct_offers');
    assert.ok(cardHtml.includes('data-marketplace="ebay.nl"'));
    assert.ok(cardHtml.includes('handleAffiliateClick'));
    assert.ok(cardHtml.includes('flex-wrap'));
    assert.ok(cardHtml.includes('min-h-[44px]'));
    assert.ok(cardHtml.includes('Bekijk koopopties (3)'), 'All verified direct offers collapse behind one summary');
    assert.ok(cardHtml.includes('Koop bij eBay'));

    // Also test visual separation when both direct and search offers exist
    const mixed = {
      direct_offers: [res.direct_offers[0]],
      search_offers: [{
        type: 'SEARCH_FALLBACK',
        provider: 'ebay',
        marketplace: 'ebay.nl',
        display_marketplace: 'eBay.nl',
        url: 'https://www.ebay.nl/sch/i.html?_nkw=STIHL+0000+642+1223&mkevt=1&mkcid=1&mkrid=1346-53482-19255-0&campid=5339245312&toolid=10049',
        label: 'Zoek op eBay.nl',
        is_direct: false,
        offer_type: 'SEARCH_LINK'
      }]
    };
    const mixedHtml = renderMultiMarketplaceButtonsHtml(mixed, { partNumber: part });
    assert.ok(mixedHtml.includes('data-offer-group="direct"'));
    assert.ok(mixedHtml.includes('data-offer-group="search"'));
    assert.ok(mixedHtml.includes('Zoek onderdeel op eBay'));
  });
});

test('13. Regressie: ModelPartsPageTemplate, PartsDiscoveryPageTemplate en DirectPartsEngine gebruiken multi-marketplace knoppen', () => {
  const model = database.models.find(m => m.slug === 'ms-260' || m.model_name === 'MS 260');
  assert.ok(model, 'MS 260 model must exist');

  withEnv({
    AFFILIATE_ENABLED: 'true',
    AMAZON_AFFILIATE_ENABLED: 'true',
    AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21',
    EBAY_ENABLED: 'true',
    EBAY_AFFILIATE_ENABLED: 'true',
    EBAY_EPN_CAMPAIGN_ID: '5339245312'
  }, () => {
    const modelHtml = renderModelPartsPageHtml(model, database, PRIMARY_ORIGIN);
    assert.ok(modelHtml.includes('data-multi-marketplace-buttons="true"'));
    assert.ok(modelHtml.includes('Koop bij eBay') || modelHtml.includes('Zoek onderdeel op eBay'), 'Model parts page keeps eBay buy/search copy');
    assert.ok(modelHtml.includes('Zoek onderdeel op Amazon') || modelHtml.includes('Koop bij Amazon'), 'Model parts page keeps Amazon buy/search copy');

    const discoveryHtml = renderPartsDiscoveryPageHtml('11231602050', database, PRIMARY_ORIGIN);
    assert.ok(discoveryHtml.includes('data-multi-marketplace-buttons="true"'));
    assert.ok(discoveryHtml.includes('Koop bij eBay') || discoveryHtml.includes('Zoek onderdeel op eBay'), 'Discovery page keeps eBay buy/search copy');

    const directResult = getDirectPartsForModel(model, database);
    assert.ok(directResult.parts.length > 0);
    assert.ok(directResult.parts[0].purchase_offers);
    assert.ok(Array.isArray(directResult.parts[0].purchase_offers.direct_offers));
    assert.ok(Array.isArray(directResult.parts[0].purchase_offers.search_offers));
  });
});

test('14. eBay.de aanbieding wordt gelabeld als Koop bij eBay.de en nooit als eBay.nl', () => {
  const part = '11231602050';
  const registry = makeRegistry([]);
  const ebay = makeMockEbayProvider({
    [part]: [makeEbayOffer(part, 'v1|999888777666|0', 'ebay.de')]
  }, true);

  withEnv({
    AFFILIATE_ENABLED: 'true',
    AMAZON_AFFILIATE_ENABLED: 'true',
    AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21',
    EBAY_ENABLED: 'true',
    EBAY_AFFILIATE_ENABLED: 'true',
    EBAY_EPN_CAMPAIGN_ID: '5339245312'
  }, () => {
    const res = getPartAffiliateOffers(part, 'Koppelingsveer', { verifiedRegistry: registry, ebayProvider: ebay });
    const ebayDe = res.direct_offers.find(o => o.provider === 'ebay');
    assert.ok(ebayDe, 'eBay.de offer must be present');
    assert.equal(ebayDe.marketplace, 'ebay.de');
    assert.equal(ebayDe.display_marketplace, 'eBay.de');
    assert.equal(ebayDe.label, 'Koop bij eBay.de');
    assert.ok(!res.direct_offers.some(o => o.label === 'Koop bij eBay.nl'));
    assert.ok(res.search_offers.some(o => o.label === 'Zoek op eBay.nl'));
  });
});

test('15. eBay-zoekaffiliate-URL voldoet aan EPN-spec en validateEbayAffiliateUrl', () => {
  const ebay = new EbayAffiliateProvider();
  withEnv({
    EBAY_ENABLED: 'true',
    EBAY_AFFILIATE_ENABLED: 'true',
    EBAY_EPN_CAMPAIGN_ID: '5339245312'
  }, () => {
    const offer = ebay.buildSearchOffer({ canonicalPartNumber: '11231602050', partName: 'Koppelingsveer' });
    assert.ok(offer, 'buildSearchOffer must return offer when EPN is configured');
    const check = validateEbayAffiliateUrl(offer.url, '5339245312');
    assert.equal(check.valid, true, `URL must pass validateEbayAffiliateUrl: ${check.reason || ''}`);
    const parsed = new URL(offer.url);
    assert.equal(parsed.hostname, 'www.ebay.nl');
    assert.equal(parsed.pathname, '/sch/i.html');
    assert.equal(parsed.searchParams.get('mkevt'), '1');
    assert.equal(parsed.searchParams.get('mkcid'), '1');
    assert.equal(parsed.searchParams.get('mkrid'), '1346-53482-19255-0');
    assert.equal(parsed.searchParams.get('campid'), '5339245312');
    assert.equal(parsed.searchParams.get('toolid'), '10049');
  });
});

test('16. Backward compatibility: getPartAffiliateOffer behoudt oorspronkelijke contract', () => {
  assert.equal(getPartAffiliateOffer, resolvePurchaseOffer);
  const offer = getPartAffiliateOffer('11231602050', 'Koppelingsveer');
  assert.ok(offer);
  assert.equal(typeof offer.url, 'string');
  assert.equal(typeof offer.type, 'string');
  assert.equal(typeof offer.is_direct, 'boolean');
  assert.ok(Array.isArray(offer.offers));
});

test('17. UI-hiërarchie: compacte koopknop, aanbiedingen per partner gegroepeerd en geen Unresolved Diagram Section', () => {
  const mkAmzUrl = (asin) => ['https://www.amazon.nl', 'dp', asin].join('/');
  const oneDirect = renderMultiMarketplaceButtonsHtml({
    direct_offers: [{ provider: 'amazon', marketplace: 'amazon.nl', display_marketplace: 'Amazon.nl', url: mkAmzUrl('B00NL12345'), is_direct: true }],
    search_offers: []
  }, { partNumber: '00006421223' });
  assert.ok(oneDirect.includes('mp-btn'), 'Single direct offer uses the central marketplace button');
  assert.ok(oneDirect.includes('data-provider="amazon"'));
  assert.ok(!oneDirect.includes('bg-orange-600'), 'Old STIHL-orange buy button styling is gone');
  assert.ok(oneDirect.includes('Koop bij Amazon'), 'Single direct offer shows the immediate partner CTA');
  assert.ok(!oneDirect.includes('<details'), 'Single direct offer must not render a collapsible <details> block');

  const multiDirect = renderMultiMarketplaceButtonsHtml({
    direct_offers: [
      { provider: 'amazon', marketplace: 'amazon.nl', display_marketplace: 'Amazon.nl', url: mkAmzUrl('B00NL12345'), is_direct: true },
      { provider: 'ebay', marketplace: 'ebay.nl', display_marketplace: 'eBay.nl', url: 'https://www.ebay.nl/itm/123456', is_direct: true }
    ],
    search_offers: [
      { provider: 'amazon', marketplace: 'amazon.de', display_marketplace: 'Amazon.de', url: 'https://www.amazon.de/s?k=00006421223', is_direct: false }
    ]
  }, { partNumber: '00006421223' });
  // Multiple verified offers collapse behind one summary; provider chips stay compact and visible.
  const multiVisible = multiDirect.split('data-compact-buy-panel="true"')[0];
  assert.ok(multiVisible.includes('Bekijk koopopties (2)'), 'Default summary states the number of buy options');
  assert.ok(multiVisible.includes('data-provider-chip="amazon"'));
  assert.ok(multiVisible.includes('data-provider-chip="ebay"'));
  assert.ok(multiDirect.includes('data-compact-buy-details="true"'));
  assert.ok(!/<details[^>]*\bopen\b/i.test(multiDirect), 'Buy options stay collapsed until requested');
  assert.ok(!multiDirect.includes('Zoek onderdeel op Amazon'), 'Search fallback is omitted when provider already has direct offer');
  assert.ok(multiDirect.includes('Koop bij Amazon'), 'Amazon direct offer stays available in the panel');
  assert.ok(multiDirect.includes('Koop bij eBay'), 'eBay direct offer stays available next to Amazon');
  assert.ok(!multiDirect.includes('Meer koopopties'), 'No legacy more-offers label');
  assert.equal((multiDirect.match(/data-offer-group="direct"/g) || []).length, 1);
  assert.equal((multiDirect.match(/data-compact-partner-group="(?:amazon|ebay)"/g) || []).length, 2);
  assert.equal((multiDirect.match(/data-provider="(?:amazon|ebay)"/g) || []).length, 2);

  const searchOnly = renderMultiMarketplaceButtonsHtml({
    direct_offers: [],
    search_offers: [
      { provider: 'amazon', marketplace: 'amazon.nl', display_marketplace: 'Amazon.nl', url: 'https://www.amazon.nl/s?k=00006421223', is_direct: false },
      { provider: 'ebay', marketplace: 'ebay.nl', display_marketplace: 'eBay.nl', url: 'https://www.ebay.nl/sch/i.html?_nkw=00006421223', is_direct: false }
    ]
  }, { partNumber: '00006421223' });
  assert.ok(!searchOnly.includes('bg-orange-600'), 'Search-only fallback must not use primary orange buy button styling');
  assert.ok(!searchOnly.includes('<details'), 'Search-only fallback is directly visible');
  assert.ok(searchOnly.includes('Zoek onderdeel op Amazon'));
  assert.ok(searchOnly.includes('Zoek onderdeel op eBay'));

  const ms260 = database.models.find(m => m.slug === 'ms-260' || m.model_name === 'MS 260');
  const modelHtml = renderModelPartsPageHtml(ms260, database, PRIMARY_ORIGIN);
  assert.ok(!modelHtml.includes('Unresolved Diagram Section'), 'ModelPartsPageTemplate must never leak Unresolved Diagram Section');

  const discoveryHtml = renderPartsDiscoveryPageHtml('kettingwiel', database, PRIMARY_ORIGIN);
  assert.ok(!discoveryHtml.includes('Unresolved Diagram Section'), 'PartsDiscoveryPageTemplate must never leak Unresolved Diagram Section');
});

test('18. Beide marketplaces met een ACTIVE direct aanbod staan compact gegroepeerd en behouden tracking', () => {
  const part = '11231602050';
  const registry = makeRegistry([makeAmazonRecord(part, 'B00NL12345', 'amazon.nl')]);
  const ebay = makeMockEbayProvider({ [part]: [makeEbayOffer(part)] }, true);

  withEnv({
    AFFILIATE_ENABLED: 'true',
    AMAZON_AFFILIATE_ENABLED: 'true',
    AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21',
    AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21',
    EBAY_ENABLED: 'true',
    EBAY_AFFILIATE_ENABLED: 'true',
    EBAY_EPN_CAMPAIGN_ID: '5339245312'
  }, () => {
    const res = getPartAffiliateOffers(part, 'Koppelingsveer', { verifiedRegistry: registry, ebayProvider: ebay });
    const cardHtml = renderMultiMarketplaceButtonsHtml(res, { partNumber: part });
    const visible = cardHtml.split('data-compact-buy-panel="true"')[0];

    assert.ok(visible.includes('Bekijk koopopties (2)'), 'Both offers sit behind one compact summary');
    assert.ok(visible.includes('data-provider-chip="amazon"') && visible.includes('data-provider-chip="ebay"'));
    assert.ok(cardHtml.includes('Koop bij Amazon'));
    assert.ok(cardHtml.includes('Koop bij eBay'));
    assert.ok(cardHtml.includes('data-product-label="Aftermarket"'), 'Product label stays visible next to the buy options');
    assert.equal((cardHtml.match(/data-provider="(?:amazon|ebay)"/g) || []).length, 2);

    // Both direct offers and the summary keep the full 44px mobile tap target.
    assert.ok((cardHtml.match(/min-h-\[44px\]/g) || []).length >= 3);

    // Tracking still resolves the real marketplace/provider per button.
    assert.ok(cardHtml.includes('data-provider="amazon"'));
    assert.ok(cardHtml.includes('data-provider="ebay"'));
    assert.ok(cardHtml.includes('data-marketplace="ebay.nl"'));
    assert.ok(cardHtml.includes('handleAffiliateClick'));

    // Amazon.nl keeps its NL tag, eBay keeps EPN campaign 5339245312.
    assert.ok(cardHtml.includes('tag=srihldecoder2-21'));
    assert.ok(cardHtml.includes('campid=5339245312'));
  });
});

test('19. Alleen eBay direct: eBay zichtbaar, Amazon als geconsolideerde zoekopdracht', () => {
  const part = '11231602050';
  const registry = makeRegistry([]);
  const ebay = makeMockEbayProvider({ [part]: [makeEbayOffer(part)] }, true);

  withEnv({
    AFFILIATE_ENABLED: 'true',
    AMAZON_AFFILIATE_ENABLED: 'true',
    AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21',
    EBAY_ENABLED: 'true',
    EBAY_AFFILIATE_ENABLED: 'true',
    EBAY_EPN_CAMPAIGN_ID: '5339245312'
  }, () => {
    const res = getPartAffiliateOffers(part, 'Koppelingsveer', { verifiedRegistry: registry, ebayProvider: ebay });
    const cardHtml = renderMultiMarketplaceButtonsHtml(res, { partNumber: part });
    const visible = cardHtml.split('data-compact-buy-panel="true"')[0];

    assert.ok(visible.includes('Koop bij eBay'), 'Single direct offer shows the immediate eBay CTA');
    assert.ok(!visible.includes('Koop bij Amazon'));
    assert.ok(cardHtml.includes('Zoek onderdeel op Amazon'));
    assert.ok(cardHtml.includes('data-offer-type="SEARCH_LINK"'), 'Search fallbacks must stay labelled as search links');
  });
});

test('20. Wave 6C Productieregister: 1123 120 1612 & 1123 120 1613 geconsolideerd en defecte ASINs geblokkeerd', () => {
  const liveRegistry = new VerifiedOfferRegistry();
  liveRegistry.productionActivationAllowed = true;
  withEnv({
    AFFILIATE_ENABLED: 'true',
    AMAZON_AFFILIATE_ENABLED: 'true',
    AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21',
    AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21',
    EBAY_ENABLED: 'true',
    EBAY_AFFILIATE_ENABLED: 'true',
    EBAY_EPN_CAMPAIGN_ID: '5339245312'
  }, () => {
    const res1612 = getPartAffiliateOffers('11231201612', 'Luchtfilter', { verifiedRegistry: liveRegistry });
    assert.ok(res1612.direct_offers.some(o => o.asin === 'B007TK18ZU'), 'B007TK18ZU moet actief zijn voor 1123 120 1612');
    assert.ok(!res1612.direct_offers.some(o => o.asin === 'B0DPKJSV2N'), 'B0DPKJSV2N moet geblokkeerd zijn');
    const html1612 = renderMultiMarketplaceButtonsHtml(res1612, { partNumber: '11231201612' });
    assert.ok(html1612.includes('Koop bij Amazon'));
    assert.ok(html1612.includes('data-product-label="Origineel STIHL"'));
    assert.ok(html1612.includes('B007TK18ZU'));

    const res1613 = getPartAffiliateOffers('11231201613', 'Luchtfilter (vilt)', { verifiedRegistry: liveRegistry });
    assert.ok(res1613.direct_offers.some(o => o.asin === 'B0CLF1NVZL'), 'B0CLF1NVZL moet actief zijn voor 1123 120 1613');
    assert.ok(res1613.direct_offers.some(o => o.asin === 'B00NXZNTTI'), 'B00NXZNTTI moet actief zijn voor 1123 120 1613');
    assert.ok(!res1613.direct_offers.some(o => o.asin === 'B0DPCHJ2TD'), 'B0DPCHJ2TD moet geblokkeerd zijn');
    const html1613 = renderMultiMarketplaceButtonsHtml(res1613, { partNumber: '11231201613' });
    assert.ok(html1613.includes('data-product-label="Origineel STIHL"'), 'OEM DE label stays visible alongside NL Aftermarket');
    assert.ok(html1613.includes('data-product-label="Aftermarket"'), 'Aftermarket NL label stays visible');
    assert.ok(html1613.includes('Koop bij Amazon'), 'Both direct buttons use the uniform partner CTA');
  });
});
