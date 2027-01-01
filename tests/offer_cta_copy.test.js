import test from 'node:test';
import assert from 'node:assert/strict';

import {
  directOfferCtaLabel,
  productLabelForOffer,
  productLabelMetaForOffer,
  searchOfferCtaLabel
} from '../src/affiliate/OfferCtaCopy.js';
import { renderMultiMarketplaceButtonsHtml } from '../src/components/MarketplaceButtons.js';
import { renderPartDetailPageHtml } from '../src/components/PartDetailPageTemplate.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { localizePassportHubHtmlDe } from '../src/components/de/GermanPassportLocalizer.js';

const amazonDp = (marketplace, asin, tag) => ['https://www.' + marketplace, 'dp', asin + '?tag=' + tag].join('/');
const AMAZON_DIRECT = amazonDp('amazon.nl', 'B0TESTNL001', 'srihldecoder2-21');
const EBAY_DIRECT = 'https://www.ebay.nl/itm/400708060362?campid=5339245312';

function directAmazon(overrides = {}) {
  return {
    provider: 'amazon',
    marketplace: 'amazon.nl',
    asin: 'B0TESTNL001',
    url: AMAZON_DIRECT,
    is_direct: true,
    is_verified: true,
    offer_type: 'DIRECT_ASIN',
    match_type: 'MANUAL_ASIN',
    oem_brand_classification: 'MANUFACTURER_AFTERMARKET',
    brand: 'Bosch',
    is_genuine_oem: false,
    package_class: 'SINGLE_UNIT',
    title: 'Bosch luchtfilter',
    ...overrides
  };
}

function directEbay(overrides = {}) {
  return {
    provider: 'ebay',
    marketplace: 'ebay.nl',
    item_id: 'v1|400708060362|0',
    url: EBAY_DIRECT,
    is_direct: true,
    is_verified: true,
    offer_type: 'DIRECT_EBAY_ITEM',
    match_type: 'EXACT_MPN',
    oem_brand_classification: 'MANUFACTURER_AFTERMARKET',
    brand: 'Bosch',
    is_genuine_oem: false,
    package_class: 'SINGLE_UNIT',
    title: 'Bosch filter',
    ...overrides
  };
}

test('OfferCtaCopy: direct CTAs are neutral and exact in NL and DE', () => {
  assert.equal(directOfferCtaLabel(directEbay(), 'nl-NL'), 'Koop bij eBay');
  assert.equal(directOfferCtaLabel(directAmazon(), 'nl-NL'), 'Koop bij Amazon');
  assert.equal(directOfferCtaLabel(directEbay(), 'de-DE'), 'Kaufen bei eBay');
  assert.equal(directOfferCtaLabel(directAmazon(), 'de-DE'), 'Kaufen bei Amazon');
  assert.equal(directOfferCtaLabel({ provider: 'bol' }, 'nl-NL'), 'Koop bij Bol');
  assert.equal(directOfferCtaLabel({ provider: 'bol' }, 'de-DE'), 'Kaufen bei Bol');

  // OEM and aftermarket share the same direct button text.
  const genuine = directAmazon({ oem_brand_classification: 'GENUINE_STIHL', brand: 'STIHL', is_genuine_oem: true });
  assert.equal(directOfferCtaLabel(genuine, 'nl-NL'), 'Koop bij Amazon');
  assert.equal(directOfferCtaLabel(genuine, 'de-DE'), 'Kaufen bei Amazon');

  // Complete maintenance sets keep a clear specific indication.
  const kit = directAmazon({ package_class: 'SERVICE_KIT' });
  assert.equal(directOfferCtaLabel(kit, 'nl-NL'), 'Koop bij Amazon');
  assert.equal(directOfferCtaLabel(kit, 'de-DE'), 'Kaufen bei Amazon');
  assert.equal(directOfferCtaLabel(directEbay({ package_class: 'SERVICE_KIT' }), 'nl-NL'), 'Koop bij eBay');
  assert.equal(directOfferCtaLabel({ provider: 'bol', package_class: 'SERVICE_KIT' }, 'nl-NL'), 'Koop bij Bol');
});

test('OfferCtaCopy: search fallbacks stay recognisable as search in NL and DE', () => {
  assert.equal(searchOfferCtaLabel({ provider: 'amazon' }, 'nl-NL'), 'Zoek onderdeel op Amazon');
  assert.equal(searchOfferCtaLabel({ provider: 'ebay' }, 'nl-NL'), 'Zoek onderdeel op eBay');
  assert.equal(searchOfferCtaLabel({ provider: 'amazon' }, 'de-DE'), 'Teil bei Amazon suchen');
  assert.equal(searchOfferCtaLabel({ provider: 'ebay' }, 'de-DE'), 'Teil bei eBay suchen');
  assert.equal(searchOfferCtaLabel({ provider: 'bol' }, 'nl-NL'), 'Zoek onderdeel op Bol.com');
  assert.equal(searchOfferCtaLabel({ provider: 'bol' }, 'de-DE'), 'Teil bei Bol.com suchen');
});

test('OfferCtaCopy: product labels show Origineel STIHL, Aftermarket or Onderhoudsset separately', () => {
  assert.equal(productLabelForOffer(directAmazon({ oem_brand_classification: 'GENUINE_STIHL', brand: 'STIHL', is_genuine_oem: true }), 'nl-NL'), 'Origineel STIHL');
  assert.equal(productLabelForOffer(directAmazon(), 'nl-NL'), 'Aftermarket');
  assert.equal(productLabelForOffer(directAmazon({ package_class: 'SERVICE_KIT' }), 'nl-NL'), 'Onderhoudsset');
  assert.equal(productLabelMetaForOffer(directAmazon(), 'nl-NL').code, 'AFTERMARKET');
  assert.equal(productLabelForOffer(directAmazon({ oem_brand_classification: 'GENUINE_STIHL', brand: 'STIHL', is_genuine_oem: true }), 'de-DE'), 'Original STIHL');
  assert.equal(productLabelForOffer(directAmazon({ package_class: 'SERVICE_KIT' }), 'de-DE'), 'Wartungsset');
});

test('MarketplaceButtons NL: neutral direct buttons, separate product label and search fallback', () => {
  const html = renderMultiMarketplaceButtonsHtml({
    direct_offers: [
      directAmazon(),
      directEbay(),
      directAmazon({
        marketplace: 'amazon.de',
        asin: 'B0TESTDE001',
        url: amazonDp('amazon.de', 'B0TESTDE001', 'srihldecode00-21'),
        oem_brand_classification: 'GENUINE_STIHL',
        brand: 'STIHL',
        is_genuine_oem: true
      })
    ],
    search_offers: []
  }, { partNumber: '11231201612' });

  assert.ok(html.includes('Bekijk koopopties (3)'), 'Multiple suitable offers collapse into one compact summary');
  assert.ok(html.includes('data-compact-buy-details="true"'));
  assert.ok(html.includes('data-provider-chip="amazon"'));
  assert.ok(html.includes('data-provider-chip="ebay"'));
  assert.ok(html.includes('Koop bij Amazon'));
  assert.ok(html.includes('Koop bij eBay'));
  assert.ok(html.includes('data-product-label="Aftermarket"'));
  assert.ok(html.includes('data-product-label="Origineel STIHL"'));
  assert.ok(!html.includes('Bekijk passend alternatief'));
  assert.ok(!html.includes('Bekijk origineel product'));
  assert.ok(html.includes('flex-wrap'));
  assert.ok(html.includes('min-h-[44px]'));
  assert.ok(html.includes(AMAZON_DIRECT));
  assert.ok(html.includes(EBAY_DIRECT));
  // Every partner has at most one primary offer in the grouped panel.
  assert.equal((html.match(/data-compact-partner-group=/g) || []).length, 2);

  const searchOnly = renderMultiMarketplaceButtonsHtml({
    direct_offers: [],
    search_offers: [
      { provider: 'amazon', marketplace: 'amazon.nl', url: 'https://www.amazon.nl/s?k=STIHL+1123+120+1612', is_direct: false, offer_type: 'SEARCH_LINK' },
      { provider: 'ebay', marketplace: 'ebay.nl', url: 'https://www.ebay.nl/sch/i.html?_nkw=STIHL+1123+120+1612', is_direct: false, offer_type: 'SEARCH_LINK' }
    ]
  }, { partNumber: '11231201612' });
  assert.ok(searchOnly.includes('Zoek onderdeel op Amazon'));
  assert.ok(searchOnly.includes('Zoek onderdeel op eBay'));
  assert.ok(!searchOnly.includes('Bekijk onderdeel op'));
  assert.ok(!searchOnly.includes('data-product-label'));
});

test('MarketplaceButtons DE: exact German direct, service-kit and search copy plus product labels', () => {
  const html = renderMultiMarketplaceButtonsHtml({
    direct_offers: [
      directEbay({
        marketplace: 'ebay.de',
        item_id: 'v1|400708060362|1',
        url: 'https://www.ebay.de/itm/400708060362?campid=5339245312',
        oem_brand_classification: 'GENUINE_STIHL',
        brand: 'STIHL',
        is_genuine_oem: true
      }),
      directAmazon({
        marketplace: 'amazon.de',
        url: amazonDp('amazon.de', 'B0TESTDE001', 'srihldecode00-21'),
        package_class: 'SERVICE_KIT'
      })
    ],
    search_offers: []
  }, { locale: 'de-DE', partNumber: '11231201612' });

  assert.ok(html.includes('Kaufoptionen ansehen (2)'), 'German multi-offer summary is compact and localised');
  assert.ok(html.includes('Kaufen bei eBay'));
  assert.ok(html.includes('Kaufen bei Amazon'));
  assert.ok(html.includes('data-product-label="Original STIHL"'));
  assert.ok(html.includes('data-product-label="Wartungsset"'));
  assert.ok(!html.includes('Bekijk '));
  assert.ok(!html.includes('Koop bij '));
  assert.ok(!html.includes('Passende Alternative'));
  assert.ok(!html.includes('Originalprodukt'));
  assert.ok(html.includes('flex-wrap'));
  assert.ok(html.includes('min-h-[44px]'));

  const searchOnly = renderMultiMarketplaceButtonsHtml({
    direct_offers: [],
    search_offers: [
      { provider: 'amazon', marketplace: 'amazon.de', url: 'https://www.amazon.de/s?k=STIHL+1123+120+1612', is_direct: false, offer_type: 'SEARCH_LINK' },
      { provider: 'ebay', marketplace: 'ebay.de', url: 'https://www.ebay.de/sch/i.html?_nkw=STIHL+1123+120+1612', is_direct: false, offer_type: 'SEARCH_LINK' }
    ]
  }, { locale: 'de-DE', partNumber: '11231201612' });
  assert.ok(searchOnly.includes('Teil bei Amazon suchen'));
  assert.ok(searchOnly.includes('Teil bei eBay suchen'));
  assert.ok(!searchOnly.includes('data-product-label'));
});

test('PartDetailPageTemplate NL: direct verified cards and quick-buy use new copy and keep product labels', () => {
  const html = renderPartDetailPageHtml({
    part_number: '11231201612',
    part_name: 'Luchtfilter',
    fitment_count: 1,
    compatible_models: [],
    fitments: [],
    offers: [
      directAmazon({
        display_title_nl: 'Bosch passend luchtfilter – 1123 120 1612',
        shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED',
        ships_to_nl: true
      }),
      directAmazon({
        marketplace: 'amazon.de',
        asin: 'B0TESTDE001',
        url: amazonDp('amazon.de', 'B0TESTDE001', 'srihldecode00-21'),
        oem_brand_classification: 'GENUINE_STIHL',
        brand: 'STIHL',
        is_genuine_oem: true,
        display_title_nl: 'Origineel STIHL luchtfilter – 1123 120 1612',
        shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED',
        ships_to_nl: true
      })
    ]
  }, null, 'https://www.stihldecoder.nl');

  assert.ok(html.includes('Bekijk koopopties (2)'), 'Two direct quick-buy offers collapse into one compact control');
  assert.ok(html.includes('Koop bij Amazon'));
  assert.ok(html.includes('data-product-label="Aftermarket"'));
  assert.ok(html.includes('data-product-label="Origineel STIHL"'));
  assert.ok(!html.includes('Bekijk passend alternatief'));
  assert.ok(!html.includes('Bekijk origineel product'));
  assert.ok(html.includes('rel="sponsored nofollow noopener"'));
  assert.ok(html.includes('min-h-[44px]'));
  assert.ok(html.includes('flex-wrap'));
  assert.ok(html.includes('w-full sm:w-auto'), 'Quick-buy buttons stay full-width on mobile and auto-width on desktop');
  assert.ok(html.includes(AMAZON_DIRECT), 'Affiliate destination stays unchanged');
});

test('VerifiedOfferRegistry taxonomy exposes neutral label and separate product label', () => {
  const genuine = VerifiedOfferRegistry.getTaxonomyDisplayMeta({
    part_number: '11231201612',
    marketplace: 'amazon.de',
    oem_brand_classification: 'GENUINE_STIHL',
    brand: 'STIHL',
    product_title: 'Original STIHL Luftfilter 1123 120 1612'
  });
  assert.equal(genuine.label, 'Koop bij Amazon');
  assert.equal(genuine.product_label, 'Origineel STIHL');

  const kit = VerifiedOfferRegistry.getTaxonomyDisplayMeta({
    part_number: '00000000001',
    marketplace: 'amazon.nl',
    oem_brand_classification: 'GENUINE_STIHL',
    brand: 'STIHL',
    product_title: 'STIHL Service Kit 11'
  });
  assert.equal(kit.label, 'Koop bij Amazon');
  assert.equal(kit.product_label, 'Onderhoudsset');
});

test('German passport localizer maps the neutral client fallback copy to German', () => {
  const localized = localizePassportHubHtmlDe(`<script>const a = 'Koop bij Amazon'; const b = 'Koop bij eBay'; const c = 'Koop bij Bol'; const d = 'Koop bij ' + providerLabel;</script>`);
  assert.ok(localized.includes("'Kaufen bei Amazon'"));
  assert.ok(localized.includes("'Kaufen bei eBay'"));
  assert.ok(localized.includes("'Kaufen bei Bol'"));
  assert.ok(localized.includes("'Kaufen bei ' + providerLabel"));
});
