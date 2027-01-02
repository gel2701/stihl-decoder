/**
 * UX-2A — Compact commerce cards
 *
 * Locks the central compact buy component and its sitewide contract:
 *  - one suitable direct offer -> direct "Koop bij Amazon/eBay/Bol" (DE: "Kaufen bei ...")
 *  - multiple suitable offers -> one collapsed "Bekijk koopopties (N)" summary,
 *    compact provider chips and partner groups with at most one primary per partner;
 *  - all distinct ACTIVE offers stay in the DOM with their original affiliate URL,
 *    tracking attributes and telemetry fields;
 *  - presentation-only ranking/deduplication never removes a valid offer;
 *  - page-level dedupe replaces a repeated buy component with a neutral jump link;
 *  - search-only fallbacks stay visible, grey and clearly marked as search.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderCompactBuyOptionsHtml } from '../src/components/MarketplaceButtons.js';
import { renderModelPageHtml } from '../src/components/ModelPageTemplate.js';
import { getDirectPartsForModel } from '../src/parts/DirectPartsEngine.js';
import { PRIMARY_ORIGIN } from '../src/config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));

function withEnv(vars, fn) {
  const prev = {};
  for (const [key, value] of Object.entries(vars)) {
    prev[key] = process.env[key];
    if (value === undefined || value === null) delete process.env[key];
    else process.env[key] = String(value);
  }
  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const OFFER_ENV = {
  AFFILIATE_ENABLED: 'true',
  AMAZON_AFFILIATE_ENABLED: 'true',
  AMAZON_DIRECT_ASIN_ENABLED: 'true',
  AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21',
  AMAZON_ASSOCIATE_TAG_NL: 'srihldecoder2-21',
  AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21',
  EBAY_ENABLED: 'true',
  EBAY_AFFILIATE_ENABLED: 'true',
  EBAY_EPN_CAMPAIGN_ID: '5339245312',
  DE_INDEX_APPROVED: 'true'
};

function directOffer({
  provider = 'amazon',
  marketplace = provider === 'ebay' ? 'ebay.nl' : (provider === 'bol' ? 'bol.com' : 'amazon.nl'),
  id = 'B0TEST0001',
  url,
  brand = 'Bosch',
  classification = 'MANUFACTURER_AFTERMARKET',
  genuine = false,
  verified = true,
  extra = {}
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
    brand,
    oem_brand_classification: classification,
    is_genuine_oem: genuine,
    title: `Testoffer ${id}`,
    display_title_nl: `Testoffer ${id}`,
    raw_product_title: `Testoffer ${id}`,
    is_direct: true,
    is_verified: verified,
    match_type: verified ? 'MANUAL_ASIN' : 'SEARCH_LINK',
    offer_type: provider === 'ebay' ? 'DIRECT_EBAY_ITEM' : (provider === 'bol' ? 'DIRECT_BOL_ITEM' : 'DIRECT_ASIN'),
    ships_to_nl: true,
    shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED',
    ...extra
  };
}

test('UX-2A.1 one suitable direct offer shows the immediate partner CTA in NL and DE', () => {
  const nl = renderCompactBuyOptionsHtml({
    direct_offers: [directOffer({ provider: 'amazon', id: 'B0SINGLE001' })],
    search_offers: []
  }, { partNumber: '11231602050', locale: 'nl-NL', trackingMode: 'handleAffiliateClick' });

  assert.ok(nl.includes('Koop bij Amazon'));
  assert.ok(!nl.includes('<details'), 'A single suitable offer must not be hidden behind a toggle');
  assert.ok(nl.includes('data-compact-mode="single"'));
  assert.ok(nl.includes('data-offer-group="direct"'));
  assert.ok(nl.includes('ref=sponsored') === false);
  assert.ok(nl.includes('rel="sponsored nofollow noopener"'));
  assert.ok(nl.includes('tag=srihldecoder2-21'), 'Amazon.nl tag stays untouched');
  assert.ok(nl.includes('min-h-[44px]'), 'Tap target is at least 44px');
  assert.ok(nl.includes('w-full sm:w-auto'), 'Primary action is full-width on mobile');
  assert.match(nl, /<a [^>]*data-provider="amazon"[^>]*class="[^"]*\bmp-btn\b[^"]*"/, 'The single primary action uses the central marketplace button');
  assert.ok(!nl.includes('bg-orange-600'), 'Marketplace buttons no longer use the old STIHL-orange styling');

  for (const [provider, expected] of [['ebay', 'Koop bij eBay'], ['bol', 'Koop bij Bol']]) {
    const html = renderCompactBuyOptionsHtml({
      direct_offers: [directOffer({ provider, marketplace: provider === 'ebay' ? 'ebay.nl' : 'bol.com', id: provider === 'ebay' ? 'v1|123456789012|0' : '9300000172424720' })],
      search_offers: []
    }, { partNumber: '11231602050', locale: 'nl-NL' });
    assert.ok(html.includes(expected), `${provider} single offer shows the exact partner label`);
    assert.ok(!html.includes('<details'));
    if (provider === 'ebay') assert.ok(html.includes('campid=5339245312'));
    if (provider === 'bol') {
      assert.ok(html.includes('partner.bol.com/click/click'));
      assert.ok(html.includes('s=1573864'));
      assert.ok(html.includes('f=TXL'));
    }
  }

  const de = renderCompactBuyOptionsHtml({
    direct_offers: [directOffer({ provider: 'amazon', marketplace: 'amazon.de', id: 'B0DESINGLE1' })],
    search_offers: []
  }, { partNumber: '11231602050', locale: 'de-DE' });
  assert.ok(de.includes('Kaufen bei Amazon'));
  assert.ok(de.includes('tag=srihldecode00-21'));
  assert.ok(!de.includes('Koop bij '), 'German page never carries Dutch CTA copy');
});

test('UX-2A.2 multiple offers collapse into one summary, partner groups and collapsible more-offers', () => {
  const amazonLow = directOffer({
    provider: 'amazon', marketplace: 'amazon.nl', id: 'B0AMZLOW01', verified: false,
    extra: { item_price: 1, price: 1, is_verified: false, match_type: 'SEARCH_LINK' }
  });
  const amazonOem = directOffer({
    provider: 'amazon', marketplace: 'amazon.de', id: 'B0AMZOEM01', brand: 'STIHL',
    classification: 'GENUINE_STIHL', genuine: true
  });
  const ebay = directOffer({ provider: 'ebay', id: 'v1|123456789012|0', brand: 'STIHL', genuine: true, classification: 'GENUINE_STIHL' });
  const bol = directOffer({ provider: 'bol', id: '9300000172424720', brand: 'Aftermarket' });
  const duplicate = { ...amazonOem };

  const html = renderCompactBuyOptionsHtml({
    direct_offers: [amazonLow, amazonOem, duplicate, ebay, bol],
    search_offers: []
  }, { partNumber: '00006421223', locale: 'nl-NL', trackingMode: 'handleAffiliateClick' });

  assert.ok(html.includes('Bekijk koopopties (4)'), 'Identical duplicate is collapsed before counting, all distinct offers are counted');
  assert.ok(html.includes('data-compact-buy-details="true"'));
  assert.ok(!/<details[^>]*\bopen\b/i.test(html), 'Offer panel is closed by default');
  for (const provider of ['amazon', 'ebay', 'bol']) {
    assert.ok(html.includes(`data-provider-chip="${provider}"`), `Compact chip for ${provider}`);
    assert.ok(html.includes(`data-compact-partner-group="${provider}"`), `Partner group for ${provider}`);
  }
  assert.equal((html.match(/data-compact-partner-group=/g) || []).length, 3, 'One group per affiliate partner');
  assert.equal((html.match(/data-compact-buy-summary="true"/g) || []).length, 1, 'One default primary summary');

  const visible = html.split('data-compact-buy-panel="true"')[0];
  assert.equal((visible.match(/mp-summary-btn/g) || []).length, 1, 'Only the multi-marketplace summary is visible while closed');
  assert.ok(!visible.includes('B0AMZOEM01'), 'Offers are not rendered above the fold when collapsed');
  assert.equal((html.match(/mp-summary-btn/g) || []).length, 1, 'Exactly one multi-marketplace summary control');
  assert.equal((html.match(/\bmp-btn\b/g) || []).length, 4, 'One central marketplace button per distinct offer');
  assert.ok(!html.includes('bg-orange-600'), 'Old per-partner orange styling is gone');

  // Every distinct offer stays in the DOM with its original destination and tags.
  for (const token of ['B0AMZLOW01', 'B0AMZOEM01', '123456789012', '9300000172424720']) {
    assert.ok(html.includes(token), `Offer remains reachable: ${token}`);
  }
  assert.equal((html.match(/data-marketplace="amazon.de"/g) || []).length, 1, 'Duplicate copy is rendered once');
  assert.ok(html.includes('tag=srihldecoder2-21'));
  assert.ok(html.includes('tag=srihldecode00-21'));
  assert.ok(html.includes('campid=5339245312'));
  assert.ok(html.includes('partner.bol.com/click/click'));
  assert.ok(html.includes('s=1573864'));

  // The genuine, verified OEM Amazon.de offer outranks the unverified NL offer with unverified price.
  const amazonGroupStart = html.indexOf('data-compact-partner-group="amazon"');
  const amazonGroup = html.slice(amazonGroupStart, html.indexOf('data-compact-partner-group="ebay"', amazonGroupStart));
  assert.ok(amazonGroup.indexOf('B0AMZOEM01') > -1);
  assert.ok(amazonGroup.indexOf('B0AMZOEM01') < amazonGroup.indexOf('B0AMZLOW01'), 'Proven compatibility ranks before an unverified offer');
  assert.ok(amazonGroup.includes('data-partner-more-offers="amazon"'));
  assert.ok(amazonGroup.includes('Meer aanbiedingen (1)'), 'Second Amazon offer sits behind a per-partner more-offers option');
  assert.ok(amazonGroup.includes('data-offer-group="alternatives"'));
  assert.ok(!amazonGroup.includes('€1'), 'Unverified price is never presented as a reliable price');

  // Tracking metadata remains present for every anchor.
  assert.equal((html.match(/rel="sponsored nofollow noopener"/g) || []).length, 4);
  assert.equal((html.match(/handleAffiliateClick\(this, event/g) || []).length, 4);
  assert.ok(html.includes("offer_id: 'B0AMZOEM01'"));
  assert.ok(html.includes("link_type: 'DIRECT_OFFER'"));
  assert.ok(html.includes('min-h-[44px]'));

  const de = renderCompactBuyOptionsHtml({
    direct_offers: [
      directOffer({ provider: 'amazon', marketplace: 'amazon.de', id: 'B0DE1' }),
      directOffer({ provider: 'ebay', marketplace: 'ebay.de', id: 'v1|999|0' })
    ],
    search_offers: []
  }, { partNumber: '11231602050', locale: 'de-DE' });
  assert.ok(de.includes('Kaufoptionen ansehen (2)'));
  assert.ok(de.includes('Kaufen bei Amazon') && de.includes('Kaufen bei eBay'));
  assert.ok(de.includes('Verfügbare Anbieter'));
  assert.ok(!de.includes('Koop bij '));
  assert.ok(!de.includes('Bekijk koopopties'));
});

test('UX-2A.3 search-only fallbacks stay visible, grey and never look like direct buy offers', () => {
  const html = renderCompactBuyOptionsHtml({
    direct_offers: [],
    search_offers: [
      { provider: 'amazon', marketplace: 'amazon.nl', url: 'https://www.amazon.nl/s?k=STIHL+00006421223&tag=srihldecoder2-21', is_direct: false, offer_type: 'SEARCH_LINK' },
      { provider: 'ebay', marketplace: 'ebay.nl', url: 'https://www.ebay.nl/sch/i.html?_nkw=STIHL+00006421223&campid=5339245312', is_direct: false, offer_type: 'SEARCH_LINK' }
    ]
  }, { partNumber: '00006421223', locale: 'nl-NL' });

  assert.ok(!html.includes('<details'), 'Search-only part stays directly visible');
  assert.ok(!html.includes('bg-orange-600'), 'Search fallbacks never use primary orange');
  assert.equal((html.match(/\bmp-btn\b/g) || []).length, 2, 'Search fallbacks also use the central marketplace button');
  assert.ok(html.includes('data-compact-mode="search"'));
  assert.ok(html.includes('Zoek onderdeel op Amazon'));
  assert.ok(html.includes('Zoek onderdeel op eBay'));
  assert.ok(!html.includes('Bekijk koopopties'));
  assert.ok(!html.includes('Koop bij '));
});

test('UX-2A.4 page-level dedupe renders one buy component per part and neutral jump links after it', () => {
  const offers = {
    direct_offers: [
      directOffer({ provider: 'amazon', id: 'B0DEDUPE01' }),
      directOffer({ provider: 'ebay', id: 'v1|777777777777|0' })
    ],
    search_offers: []
  };
  const registry = new Set();
  const first = renderCompactBuyOptionsHtml(offers, { partNumber: '11231602050', locale: 'nl-NL', dedupeRegistry: registry, dedupeKey: '11231602050' });
  const second = renderCompactBuyOptionsHtml(offers, { partNumber: '11231602050', locale: 'nl-NL', dedupeRegistry: registry, dedupeKey: '11231602050' });
  const third = renderCompactBuyOptionsHtml(offers, { partNumber: '11231602050', locale: 'nl-NL', dedupeRegistry: registry, dedupeKey: '11231602050' });

  assert.ok(first.includes('id="koopopties-11231602050"'), 'First occurrence owns the component id');
  assert.ok(first.includes('Bekijk koopopties (2)'));
  assert.equal(registry.size, 1);
  assert.ok(!second.includes('data-compact-buy-options'), 'Later occurrence must not repeat the buy component');
  assert.ok(second.includes('data-compact-buy-deduped="true"'));
  assert.ok(second.includes('href="#koopopties-11231602050"'));
  assert.ok(second.includes('Koopopties (2) →'));
  assert.ok(!second.includes('bg-orange-600'), 'Jump link stays neutral');
  assert.ok(!third.includes('data-compact-buy-options'));
  assert.ok(third.includes('href="#koopopties-11231602050"'));

  const deRegistry = new Set();
  renderCompactBuyOptionsHtml(offers, { partNumber: '11231602050', locale: 'de-DE', dedupeRegistry: deRegistry, dedupeKey: '11231602050' });
  const deSecond = renderCompactBuyOptionsHtml(offers, { partNumber: '11231602050', locale: 'de-DE', dedupeRegistry: deRegistry, dedupeKey: '11231602050' });
  assert.ok(deSecond.includes('Kaufoptionen (2) →'));
  assert.ok(deSecond.includes('data-compact-buy-deduped="true"'));
});

test('UX-2A.5 DirectPartsEngine exposes compact buy HTML for serial-number and direct-parts cards', () => {
  const model = database.models.find((m) => m.slug === 'ms-260' || m.model_name === 'MS 260');
  assert.ok(model, 'MS 260 model must exist');

  withEnv(OFFER_ENV, () => {
    const result = getDirectPartsForModel(model, {}, database);
    assert.ok(result.available && result.parts.length > 0);
    const withOffers = result.parts.filter((part) => part.purchase_offers_html);
    assert.ok(withOffers.length > 0, 'Direct parts expose central compact buy markup');
    for (const part of withOffers) {
      assert.ok(part.purchase_offers_html.includes('data-compact-buy-options="true"'));
      assert.ok(
        part.purchase_offers_html.includes('Koop bij Amazon')
        || part.purchase_offers_html.includes('Koop bij eBay')
        || part.purchase_offers_html.includes('Koop bij Bol')
        || part.purchase_offers_html.includes('Bekijk koopopties')
        || part.purchase_offers_html.includes('Zoek onderdeel op'),
        `Part ${part.part_number} keeps a clear buy or search action`
      );
      assert.ok(!part.purchase_offers_html.includes('Bekijk op Amazon.nl'), 'Old bulk direct CTA is gone');
      if (part.purchase_label) {
        assert.ok(
          part.purchase_label.startsWith('Koop bij ') || part.purchase_label.startsWith('Zoek ') || part.purchase_label.startsWith('Bekijk koopopties'),
          `Part ${part.part_number} purchase label stays a clear buy or search action`
        );
      }
    }
  });
});

test('UX-2A.6 MS 260 model page contains no duplicate buy components and every dedupe link resolves', () => {
  const model = database.models.find((m) => m.slug === 'ms-260' || m.model_name === 'MS 260');
  assert.ok(model, 'MS 260 model must exist');

  withEnv(OFFER_ENV, () => {
    const html = renderModelPageHtml(model, database, PRIMARY_ORIGIN);
    const rootIds = [...html.matchAll(/id="(koopopties-[^"]+)"/g)].map((match) => match[1]);
    assert.equal(new Set(rootIds).size, rootIds.length, 'Each part has at most one buy component with an id');
    const dedupeLinks = [...html.matchAll(/href="#(koopopties-[^"]+)"/g)].map((match) => match[1]);
    for (const target of dedupeLinks) {
      assert.ok(rootIds.includes(target), `Dedupe link #${target} points at an existing buy component`);
    }
    assert.ok(dedupeLinks.length > 0, 'Repeated part cards on MS 260 render a neutral jump link instead of a second component');
    assert.ok(html.includes('Koop bij Amazon') || html.includes('Koop bij eBay') || html.includes('Koop bij Bol') || html.includes('Bekijk koopopties'), 'Default visible buy action uses compact copy');
    assert.ok(!html.includes('Bekijk op Amazon.nl'), 'Legacy bulk CTA copy is gone');
  });
});
