/**
 * UI-UPDATE — Marketplace-specific buy buttons (NL + DE).
 *
 * Locks the central marketplace button styling:
 *  - one central CSS implementation (.mp-btn / .mp-chip) with the required
 *    Amazon, Bol.com and eBay house colours;
 *  - colours are selected automatically from data-provider/data-marketplace;
 *  - eBay gets the white button, four-colour border and four-colour wordmark;
 *  - visible NL/DE CTA copy, affiliate URLs, tracking attributes and offer
 *    order stay unchanged;
 *  - every buy-button implementation (central component, part page, guides,
 *    Mijn Garage / maintenance / service kits, homepage search results, German
 *    pages) uses the central styling.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderCompactBuyOptionsHtml, renderMarketplaceLabelHtml, marketplaceKeyFor } from '../src/components/MarketplaceButtons.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const stylesCss = fs.readFileSync(path.join(rootDir, 'css', 'styles.css'), 'utf8');
const builtCss = fs.readFileSync(path.join(rootDir, 'css', 'tailwind.css'), 'utf8');
const partDetailSource = fs.readFileSync(path.join(rootDir, 'src', 'components', 'PartDetailPageTemplate.js'), 'utf8');
const guideSource = fs.readFileSync(path.join(rootDir, 'src', 'components', 'GuidePageTemplate.js'), 'utf8');
const intentSource = fs.readFileSync(path.join(rootDir, 'src', 'components', 'IntentPageTemplate.js'), 'utf8');
const indexSource = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');

function directOffer({
  provider = 'amazon',
  marketplace = provider === 'ebay' ? 'ebay.nl' : (provider === 'bol' ? 'bol.com' : 'amazon.nl'),
  id = 'B0TEST0001',
  url
} = {}) {
  const baseUrl = url || (
    provider === 'ebay'
      ? `https://www.${marketplace}/itm/${id}?campid=5339245312`
      : (provider === 'bol'
        ? 'https://partner.bol.com/click/click?p=2&t=url&s=1573864&f=TXL&url=https%3A%2F%2Fwww.bol.com%2Fnl%2Fp%2Ftest%2F&subid=test'
        : `https://www.${marketplace}/dp/${id}?tag=${marketplace === 'amazon.de' ? 'srihldecode00-21' : 'srihldecoder2-21'}`)
  );
  return {
    provider,
    marketplace,
    display_marketplace: marketplace,
    asin: provider === 'amazon' ? id : null,
    item_id: provider === 'ebay' ? id : null,
    bol_product_id: provider === 'bol' ? id : null,
    offer_id: id,
    url: baseUrl,
    brand: 'Bosch',
    is_direct: true,
    is_verified: true,
    match_type: provider === 'bol' || provider === 'ebay' ? 'DIRECT_OFFER' : 'MANUAL_ASIN',
    offer_type: provider === 'ebay' ? 'DIRECT_EBAY_ITEM' : (provider === 'bol' ? 'DIRECT_BOL_ITEM' : 'DIRECT_ASIN'),
    ships_to_nl: true,
    shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED'
  };
}

test('UI marketplace CSS: central .mp-btn with exact Amazon, Bol.com and eBay house colours', () => {
  const expectedVars = [
    ['--mp-amazon-bg', '#FF9900', '#f90'],
    ['--mp-amazon-text', '#111111', '#111'],
    ['--mp-bol-bg', '#0000A4', '#0000a4'],
    ['--mp-bol-text', '#FFFFFF', '#fff'],
    ['--mp-ebay-red', '#E53238', '#e53238'],
    ['--mp-ebay-blue', '#0064D2', '#0064d2'],
    ['--mp-ebay-yellow', '#F5AF02', '#f5af02'],
    ['--mp-ebay-green', '#86B817', '#86b817'],
    ['--mp-ebay-bg', '#FFFFFF', '#fff'],
    ['--mp-ebay-text', '#111111', '#111']
  ];
  for (const [name, sourceHex, builtHex] of expectedVars) {
    assert.ok(stylesCss.includes(`${name}: ${sourceHex}`), `${name} must be ${sourceHex} in the central source CSS`);
    assert.ok(builtCss.includes(`${name}:${builtHex}`), `${name} must survive the CSS build (${sourceHex})`);
  }
  for (const css of [stylesCss, builtCss]) {
    const flat = css.replace(/["']/g, '');
    assert.match(flat, /conic-gradient\(from 0deg, var\(--mp-ebay-red\) 0deg 90deg, var\(--mp-ebay-blue\) 90deg 180deg, var\(--mp-ebay-yellow\) 180deg 270deg, var\(--mp-ebay-green\) 270deg 360deg\)/, 'eBay border must run red, blue, yellow, green in order');
    assert.ok(flat.includes('.mp-btn[data-provider=amazon]') && flat.includes('.mp-btn[data-provider=bol]') && flat.includes('.mp-btn[data-provider=ebay]'), 'House colours must be selected from the existing marketplace identification');
    assert.ok(flat.includes('.mp-btn:focus-visible') && flat.includes(':active') && flat.includes(':hover'), 'Hover, focus and active states must exist centrally');
    assert.ok(flat.includes('min-height: 44px') || flat.includes('min-height:44px'), 'Touch target must be at least 44px');
    assert.ok(flat.includes('.mp-ebay-e') && flat.includes('.mp-ebay-b') && flat.includes('.mp-ebay-a') && flat.includes('.mp-ebay-y'), 'eBay wordmark must use the four house colours per letter');
  }
  const mpSection = stylesCss.slice(stylesCss.indexOf('Marketplace buy buttons'));
  assert.ok(mpSection.length > 0);
  assert.ok(!/url\s*\(/.test(mpSection), 'Marketplace styling must not depend on external images or scripts');
});

test('UI marketplace component: automatic provider key and eBay four-colour label', () => {
  assert.equal(marketplaceKeyFor({ provider: 'amazon', marketplace: 'amazon.nl' }), 'amazon');
  assert.equal(marketplaceKeyFor({ provider: 'bol', marketplace: 'bol.com' }), 'bol');
  assert.equal(marketplaceKeyFor({ provider: 'ebay', marketplace: 'ebay.de' }), 'ebay');
  assert.equal(marketplaceKeyFor({ marketplace: 'ebay.nl' }), 'ebay');

  const ebay = renderMarketplaceLabelHtml('Koop bij eBay', { provider: 'ebay', marketplace: 'ebay.nl' });
  assert.ok(ebay.includes('class="mp-ebay-name"'));
  assert.ok(ebay.includes('<span class="mp-ebay-e">e</span><span class="mp-ebay-b">B</span><span class="mp-ebay-a">a</span><span class="mp-ebay-y">y</span>'));
  const amazon = renderMarketplaceLabelHtml('Koop bij Amazon', { provider: 'amazon', marketplace: 'amazon.nl' });
  assert.equal(amazon, 'Koop bij Amazon');
});

test('UI marketplace component: single direct offers NL and DE keep copy, URL and tracking; use central classes', () => {
  const nlAmazon = renderCompactBuyOptionsHtml({
    direct_offers: [directOffer({ provider: 'amazon', id: 'B0SINGLE001' })],
    search_offers: []
  }, { partNumber: '11231602050', locale: 'nl-NL', trackingMode: 'handleAffiliateClick' });
  assert.ok(nlAmazon.includes('class="w-full sm:w-auto px-3 py-2 text-xs min-h-[44px] mp-btn font-semibold"'), 'Amazon button uses central .mp-btn');
  assert.ok(nlAmazon.includes('🛒 Koop bij Amazon'));
  assert.ok(nlAmazon.includes('data-provider="amazon"') && nlAmazon.includes('data-marketplace="amazon.nl"'));
  assert.ok(nlAmazon.includes('https://www.amazon.nl/dp/B0SINGLE001?tag=srihldecoder2-21'), 'Amazon affiliate URL/tag stays untouched');
  assert.ok(nlAmazon.includes('rel="sponsored nofollow noopener"'));
  assert.ok(nlAmazon.includes('title="Koop bij Amazon (amazon.nl)"'));
  assert.ok(!nlAmazon.includes('bg-orange-600'), 'Old STIHL-orange buy styling is gone');

  const nlBol = renderCompactBuyOptionsHtml({
    direct_offers: [directOffer({ provider: 'bol', id: '9300000172424720' })],
    search_offers: []
  }, { partNumber: '11231602050', locale: 'nl-NL' });
  assert.ok(nlBol.includes('Koop bij Bol'));
  assert.ok(nlBol.includes('data-provider="bol"') && nlBol.includes('data-marketplace="bol.com"'));
  assert.ok(nlBol.includes('https://partner.bol.com/click/click?p=2&amp;t=url&amp;s=1573864'), 'Bol affiliate URL stays untouched');
  assert.ok(nlBol.includes('Bol.com'), 'Bol.com marketplace name is visible');
  assert.ok(nlBol.includes('mp-btn'));

  const nlEbay = renderCompactBuyOptionsHtml({
    direct_offers: [directOffer({ provider: 'ebay', id: 'v1|123456789012|0' })],
    search_offers: []
  }, { partNumber: '11231602050', locale: 'nl-NL' });
  assert.ok(nlEbay.includes('🛒 Koop bij <span class="mp-ebay-name">'));
  assert.ok(nlEbay.includes('title="Koop bij eBay (ebay.nl)"'), 'Accessible CTA copy is preserved');
  assert.ok(nlEbay.includes('data-provider="ebay"') && nlEbay.includes('data-marketplace="ebay.nl"'));
  assert.ok(nlEbay.includes('itm/v1|123456789012|0') && nlEbay.includes('campid=5339245312'), 'eBay URL and tracking stay untouched');

  const deEbay = renderCompactBuyOptionsHtml({
    direct_offers: [directOffer({ provider: 'ebay', marketplace: 'ebay.de', id: 'v1|999|0' })],
    search_offers: []
  }, { partNumber: '11231602050', locale: 'de-DE' });
  assert.ok(deEbay.includes('🛒 Kaufen bei <span class="mp-ebay-name">'), 'German CTA text is preserved');
  assert.ok(deEbay.includes('data-marketplace="ebay.de"'));
  assert.ok(deEbay.includes('mp-btn'));

  const deAmazon = renderCompactBuyOptionsHtml({
    direct_offers: [directOffer({ provider: 'amazon', marketplace: 'amazon.de', id: 'B0DE000001' })],
    search_offers: []
  }, { partNumber: '11231602050', locale: 'de-DE' });
  assert.ok(deAmazon.includes('🛒 Kaufen bei Amazon'));
  assert.ok(deAmazon.includes('mp-btn') && deAmazon.includes('data-marketplace="amazon.de"'));
  assert.ok(deAmazon.includes('tag=srihldecode00-21'), 'German Amazon tag stays untouched');
});

test('UI marketplace component: multi-offer groups, provider chips and search-only fallbacks use the central styling', () => {
  const multi = renderCompactBuyOptionsHtml({
    direct_offers: [
      directOffer({ provider: 'amazon', marketplace: 'amazon.nl', id: 'B0MULTI001' }),
      directOffer({ provider: 'ebay', marketplace: 'ebay.nl', id: 'v1|555|0' }),
      directOffer({ provider: 'bol', marketplace: 'bol.com', id: '9300000172424720' })
    ],
    search_offers: []
  }, { partNumber: '11231602050', locale: 'nl-NL', trackingMode: 'handleAffiliateClick' });

  assert.ok(multi.includes('class="mp-summary-btn'), 'Summary control is centrally styled');
  assert.equal((multi.match(/\bmp-btn\b/g) || []).length, 3, 'Every direct partner offer uses .mp-btn');
  for (const key of ['amazon', 'ebay', 'bol']) {
    assert.ok(multi.includes(`class="mp-chip inline-flex`), 'Provider chips are centrally styled');
    assert.ok(multi.includes(`data-provider-chip="${key}"`));
  }
  assert.equal((multi.match(/data-compact-partner-group=/g) || []).length, 3, 'Offer grouping and order stay unchanged');
  assert.ok(multi.includes('Bekijk koopopties (3)'), 'Existing summary copy stays unchanged');
  assert.ok(!multi.includes('bg-orange-600'), 'No scattered old button colours remain');
  assert.ok(!multi.includes('bg-gray-900 hover:bg-gray-800 text-gray-100 border border-gray-700'), 'No scattered old neutral button colours remain');

  const searchOnly = renderCompactBuyOptionsHtml({
    direct_offers: [],
    search_offers: [
      { provider: 'amazon', marketplace: 'amazon.nl', url: 'https://www.amazon.nl/s?k=STIHL+00006421223&tag=srihldecoder2-21', is_direct: false, offer_type: 'SEARCH_LINK' },
      { provider: 'ebay', marketplace: 'ebay.nl', url: 'https://www.ebay.nl/sch/i.html?_nkw=STIHL+00006421223&campid=5339245312', is_direct: false, offer_type: 'SEARCH_LINK' }
    ]
  }, { partNumber: '00006421223', locale: 'nl-NL' });
  assert.equal((searchOnly.match(/\bmp-btn\b/g) || []).length, 2, 'Search fallbacks also get marketplace house colours');
  assert.ok(searchOnly.includes('data-provider="amazon"') && searchOnly.includes('data-provider="ebay"'));
  assert.ok(searchOnly.includes('Zoek onderdeel op Amazon'));
  assert.ok(searchOnly.includes('title="Zoek onderdeel op eBay'), 'Search-only eBay label keeps its accessible copy');
  assert.ok(searchOnly.includes('data-compact-mode="search"'));
});

test('UI marketplace wiring: part pages, guides, garage/service kits, homepage results and German localisation use one central styling', () => {
  assert.ok(partDetailSource.includes("from './MarketplaceButtons.js'") && partDetailSource.includes('renderMarketplaceLabelHtml'));
  assert.ok((partDetailSource.match(/\bmp-btn\b/g) || []).length >= 5, 'Every custom part-page buy anchor uses .mp-btn');
  assert.ok(!partDetailSource.includes('bg-amber-600/90 hover:bg-amber-500'), 'Replacement offer styling is centralised');
  assert.ok(!partDetailSource.includes('bg-gray-800 hover:bg-gray-700'), 'Verified/search card styling is centralised');
  assert.ok(!partDetailSource.includes('focus:ring-orange-500'), 'Old buy-button focus rings are centralised');

  assert.ok(guideSource.includes('renderMarketplaceLabelHtml') && guideSource.includes('class="mp-btn'), 'Guide offer CTA uses the central button');
  assert.ok(!guideSource.includes('bg-orange-600 hover:bg-orange-500 text-white font-bold text-xs'), 'Guide CTA no longer has scattered styling');

  assert.ok(intentSource.includes('setMarketplaceButtonLabel'), 'Garage/service-kit labels use the shared eBay wordmark helper');
  assert.ok((intentSource.match(/\bmp-btn\b/g) || []).length >= 3, 'All dynamic garage, repair and service-kit buy anchors use .mp-btn');
  assert.ok(!intentSource.includes('bg-orange-600 hover:bg-orange-500 text-white border border-orange-500/80 text-2xs'), 'Garage buy anchors no longer use scattered styling');
  assert.ok(!intentSource.includes('inline-flex items-center gap-1 px-2 py-1 rounded bg-blue-600/20 hover:bg-blue-600 text-blue-300'), 'Non-Amazon offer anchors no longer use old blue styling');

  assert.ok(indexSource.includes('function marketplaceLabelHtml'), 'Homepage search results use the shared eBay wordmark helper');
  assert.ok((indexSource.match(/\bmp-btn\b/g) || []).length >= 2, 'Homepage dynamic buy anchors use .mp-btn');
  assert.ok(!indexSource.includes('bg-orange-600 hover:bg-orange-500 border-orange-500/80'), 'Homepage buy anchors no longer use scattered styling');
  assert.ok(!indexSource.includes("text-gray-400 hover:text-gray-200 bg-gray-950 hover:bg-gray-800/80 border-gray-800"), 'Homepage secondary anchors no longer use scattered styling');

  const localizer = fs.readFileSync(path.join(rootDir, 'src', 'components', 'de', 'GermanPassportLocalizer.js'), 'utf8');
  for (const literal of ["'Koop bij Amazon'", "'Koop bij eBay'", "'Koop bij Bol'", "'Koop bij ' + providerLabel"]) {
    assert.ok(localizer.includes(literal), `German localisation mapping for ${literal} stays intact`);
  }
});
