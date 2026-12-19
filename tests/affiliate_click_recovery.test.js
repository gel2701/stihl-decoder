/**
 * Phase 127 — Affiliate Click Recovery & Conversion Optimization.
 *
 * Regression coverage for the verified click-route and measurement fixes:
 *  - search fallbacks on part pages are hidden for marketplaces with a direct
 *    offer and collapsed behind "Meer zoekopties" otherwise;
 *  - multi-marketplace model rows collapse search-only fallbacks behind a
 *    real <details> element while verified direct buttons stay visible;
 *  - automated browsers mark clicks as test and never fire GA affiliate_click;
 *  - the first-party summary deduplicates the `_spec` companion event;
 *  - model buy routes prefer maintenance parts from existing model relations.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { renderMultiMarketplaceButtonsHtml } from '../src/components/MarketplaceButtons.js';
import { renderPartDetailPageHtml } from '../src/components/PartDetailPageTemplate.js';
import { renderPartsDiscoveryPageHtml } from '../src/components/PartsDiscoveryPageTemplate.js';
import { collectGermanBuyableParts } from '../src/components/de/GermanPages.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { prioritizeMaintenanceParts } from '../src/parts/MaintenancePartPriority.js';
import { summarizeOutboundClicks } from '../src/analytics/AffiliateClickIntegrity.js';
import { PRIMARY_ORIGIN } from '../src/config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));

function withEnv(vars, fn) {
  const previous = {};
  for (const [key, value] of Object.entries(vars)) {
    previous[key] = process.env[key];
    if (value === undefined || value === null) delete process.env[key];
    else process.env[key] = String(value);
  }
  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function anchor(href) {
  return { url: href, href };
}

test('127.1 multi-marketplace direct buttons stay visible and other-provider search fallback is collapsed', () => {
  const offers = {
    direct_offers: [
      {
        provider: 'ebay',
        marketplace: 'ebay.nl',
        url: 'https://www.ebay.nl/itm/123456789012?campid=5339245312',
        is_direct: true,
        offer_type: 'DIRECT_EBAY_ITEM',
        cta_label: 'Koop bij eBay.nl'
      }
    ],
    search_offers: [
      {
        provider: 'amazon',
        marketplace: 'amazon.nl',
        url: 'https://www.amazon.nl/s?k=STIHL+00004007000&tag=srihldecoder2-21',
        is_direct: false,
        offer_type: 'SEARCH_LINK',
        cta_label: 'Zoek op Amazon'
      }
    ]
  };
  const nlHtml = renderMultiMarketplaceButtonsHtml(offers, { partNumber: '00004007000', locale: 'nl-NL' });
  const visible = nlHtml.split('<details')[0];
  assert.ok(visible.includes('https://www.ebay.nl/itm/123456789012'), 'The verified direct offer must be visible');
  assert.ok(visible.includes('data-offer-group="direct"'), 'Direct offer group must render');
  assert.ok(!visible.includes('data-offer-group="search"'), 'Search fallback may not compete with the direct button above the fold');
  assert.ok(nlHtml.includes('<details'), 'Search fallback must be placed in a collapsible block');
  assert.ok(nlHtml.includes('data-search-options="collapsed"'), 'Collapsible search block must be explicit');
  assert.ok(!/<details[^>]*\bopen\b/i.test(nlHtml), 'Search fallback block must start collapsed');
  assert.ok(nlHtml.includes('Meer zoekopties (+1)'), 'Summary must explain there is one secondary search option');
  assert.ok(nlHtml.includes('data-offer-group="search"'), 'Search links stay available inside the collapsible block');
  assert.ok(nlHtml.includes('data-offer-type="SEARCH_LINK"'), 'Search fallback keeps its search label');
  assert.ok(nlHtml.indexOf('<details') > nlHtml.indexOf('https://www.ebay.nl/itm/123456789012'), 'Direct buy button must come before the search fallback block');

  const deHtml = renderMultiMarketplaceButtonsHtml(offers, { partNumber: '00004007000', locale: 'de-DE' });
  assert.ok(deHtml.includes('Weitere Suchoptionen (+1)'), 'German summary must use German copy');
  assert.ok(deHtml.includes('<details'), 'German search fallback must also be collapsible');
});

test('127.2 search-only offer rows remain directly visible without a collapsible wrapper', () => {
  const offers = {
    direct_offers: [],
    search_offers: [
      { provider: 'amazon', marketplace: 'amazon.nl', url: 'https://www.amazon.nl/s?k=STIHL+00004007000&tag=srihldecoder2-21', is_direct: false, offer_type: 'SEARCH_LINK', cta_label: 'Zoek op Amazon' },
      { provider: 'ebay', marketplace: 'ebay.nl', url: 'https://www.ebay.nl/sch/i.html?_nkw=STIHL+00004007000&campid=5339245312', is_direct: false, offer_type: 'SEARCH_LINK', cta_label: 'Bekijk aanbiedingen op eBay' }
    ]
  };
  const html = renderMultiMarketplaceButtonsHtml(offers, { partNumber: '00004007000', locale: 'nl-NL' });
  assert.ok(!html.includes('<details'), 'A search-only part has no direct route to collapse behind');
  assert.ok(html.includes('Zoek op Amazon'), 'Search fallback stays visible when it is the only route');
  assert.ok(html.includes('Bekijk aanbiedingen op eBay'), 'Second search fallback stays visible');
});

test('127.3 part detail hides same-market search fallbacks and collapses remaining fallback when a direct offer exists', () => {
  const partNumber = '00004007000';
  const resolved = PartCatalogResolver.resolvePartNumber(partNumber, database);
  assert.ok(resolved, 'Fixture part must resolve in the catalog');
  const directAmazonNl = {
    provider: 'amazon',
    marketplace: 'amazon.nl',
    url: 'https://www.amazon.nl/dp/B001RM8J76?tag=srihldecoder2-21',
    is_direct: true,
    is_verified: true,
    match_type: 'MANUAL_ASIN',
    offer_type: 'MANUAL_ASIN',
    cta_label: 'Bekijk origineel product op Amazon',
    asin: 'B001RM8J76'
  };

  withEnv({
    AFFILIATE_ENABLED: 'true',
    AMAZON_AFFILIATE_ENABLED: 'true',
    AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21',
    AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21'
  }, () => {
    const htmlNl = renderPartDetailPageHtml({ ...resolved, offers: [directAmazonNl] }, database, PRIMARY_ORIGIN);
    const visibleNl = htmlNl.split('<details')[0];
    assert.ok(visibleNl.includes('data-offer-group') || visibleNl.includes('Direct bestellen'), 'Direct buy area must render');
    assert.ok(visibleNl.includes('https://www.amazon.nl/dp/B001RM8J76?tag=srihldecoder2-21'), 'Verified Amazon.nl direct link must be visible');
    assert.ok(!htmlNl.includes('Zoek dit onderdeel op Amazon.nl'), 'Amazon.nl search fallback must be removed when Amazon.nl has a direct offer');
    assert.ok(htmlNl.includes('data-search-options="collapsed"'), 'Amazon.de search fallback must be collapsed behind search options');
    assert.ok(htmlNl.includes('Meer zoekopties (+1)'), 'Collapsed block must say there is one secondary search option');
    const detailsBlock = htmlNl.slice(htmlNl.indexOf('<details'));
    assert.ok(detailsBlock.includes('Zoek dit onderdeel op Amazon.de'), 'Amazon.de fallback stays reachable for visitors who want another marketplace');
    assert.ok(!/<details[^>]*\bopen\b/i.test(htmlNl), 'Fallback details block must start closed');
    assert.ok(htmlNl.indexOf('Direct bestellen') < htmlNl.indexOf('<details'), 'Direct buying must appear before secondary search options');

    const directAmazonDe = {
      ...directAmazonNl,
      marketplace: 'amazon.de',
      asin: 'B001RM8J77',
      url: 'https://www.amazon.de/dp/B001RM8J77?tag=srihldecode00-21'
    };
    const htmlBoth = renderPartDetailPageHtml({ ...resolved, offers: [directAmazonNl, directAmazonDe] }, database, PRIMARY_ORIGIN);
    assert.ok(!htmlBoth.includes('Zoek dit onderdeel op Amazon.nl'), 'No NL search fallback when both Amazon markets have direct offers');
    assert.ok(!htmlBoth.includes('Zoek dit onderdeel op Amazon.de'), 'No DE search fallback when both Amazon markets have direct offers');
    assert.ok(!htmlBoth.includes('data-search-options="collapsed"'), 'No empty search-options block when both marketplaces are covered');
  });
});

test('127.4 Amazon search-only part keeps the visible fallback navigation', () => {
  const partNumber = '11270201216';
  const resolved = PartCatalogResolver.resolvePartNumber(partNumber, database) || { part_number: partNumber };
  withEnv({
    AFFILIATE_ENABLED: 'true',
    AMAZON_AFFILIATE_ENABLED: 'true',
    AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21',
    AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21'
  }, () => {
    const html = renderPartDetailPageHtml({ ...resolved, offers: [] }, database, PRIMARY_ORIGIN);
    assert.ok(html.includes('Zoek dit onderdeel op Amazon.nl'), 'Search fallback must stay visible when there is no direct offer');
    assert.ok(html.includes('Zoek dit onderdeel op Amazon.de'), 'Second marketplace search fallback stays visible when there is no direct offer');
    assert.ok(!html.includes('data-search-options="collapsed"'), 'Search-only page must not hide its only purchase route');
  });
});

test('127.5 automated clicks are marked as test, carry the reason, and never fire GA affiliate_click', () => {
  const partsHtml = renderPartsDiscoveryPageHtml('bougie', database, PRIMARY_ORIGIN);
  const scriptMatch = partsHtml.match(/<script>\s*(\(function\(\) \{[\s\S]*?window\.handleAffiliateClick[\s\S]*?\}\)\(\);)\s*<\/script>/);
  assert.ok(scriptMatch, 'Parts discovery page must contain its affiliate click handler');
  const beacons = [];
  const gtagCalls = [];
  const sendBeacon = (url, blob) => {
    beacons.push({ url, payload: JSON.parse(blob.parts.join('')) });
    return true;
  };
  const sandbox = {
    window: {
      location: { search: '', pathname: '/onderdelen/' },
      __stihlTestMode: false,
      gtag: (...args) => gtagCalls.push(args),
      stihlAffiliateEventParams: () => ({ provider: 'amazon', marketplace: 'amazon.nl' })
    },
    localStorage: { getItem: () => 'granted' },
    document: { visibilityState: 'visible', hidden: false },
    navigator: { webdriver: true, userAgent: 'Mozilla/5.0 HeadlessChrome/120', sendBeacon },
    Blob: class Blob {
      constructor(parts) { this.parts = parts; }
    },
    setTimeout: () => {}
  };
  vm.runInNewContext(scriptMatch[1], sandbox);
  const element = { href: 'https://www.amazon.nl/dp/B001RM8J76?tag=srihldecoder2-21', dataset: {} };
  sandbox.window.handleAffiliateClick(element, { preventDefault() {} }, {
    provider: 'amazon',
    marketplace: 'amazon.nl',
    part_number: '00004007000',
    offer_type: 'MANUAL_ASIN',
    link_type: 'DIRECT_OFFER',
    product_verified: true
  });
  assert.equal(beacons.length, 1, 'The first-party beacon still records the test click for diagnostics');
  assert.equal(beacons[0].payload.is_test, 1, 'WebDriver click must be stored with is_test=1');
  assert.equal(beacons[0].payload.automation_reason, 'WEBDRIVER_FLAG', 'Automation reason must be included');
  assert.equal(beacons[0].payload.visibility_state, 'visible', 'Visibility state must be included');
  assert.equal(gtagCalls.length, 0, 'GA affiliate_click must not fire for an automated click');

  const siteAnalytics = fs.readFileSync(path.join(rootDir, 'src', 'components', 'SiteAnalytics.js'), 'utf8');
  assert.ok(siteAnalytics.includes('WEBDRIVER_FLAG'), 'Global click handler must detect WebDriver');
  assert.ok(siteAnalytics.includes('automation_reason'), 'Global click handler must send automation_reason');
  assert.ok(siteAnalytics.includes('visibility_state'), 'Global click handler must send visibility_state');
  assert.ok(siteAnalytics.includes('if (!isTest && !testMode && typeof window.gtag'), 'Global GA event must be guarded by isTest');
  for (const file of ['PartDetailPageTemplate.js', 'ModelPartsPageTemplate.js', 'PartsDiscoveryPageTemplate.js']) {
    const source = fs.readFileSync(path.join(rootDir, 'src', 'components', file), 'utf8');
    assert.ok(source.includes('if (!isTest && window.__stihlTestMode !== true'), `${file} must guard GA affiliate_click with isTest`);
  }
});

test('127.6 summarizeOutboundClicks deduplicates the _spec companion and reports direct/search splits', () => {
  const meta = {
    provider: 'amazon',
    marketplace: 'amazon.nl',
    link_type: 'DIRECT_OFFER',
    offer_type: 'MANUAL_ASIN',
    part_number: '00004007000',
    model: 'ms-250',
    page_type: 'part_detail',
    placement: 'primary'
  };
  const rows = [
    { event_type: 'affiliate_click', event_id: 'aff_real_1', is_test: 0, metadata_json: JSON.stringify(meta) },
    { event_type: 'amazon_verified_product_click', event_id: 'aff_real_1_spec', is_test: 0, metadata_json: JSON.stringify(meta) },
    { event_type: 'affiliate_click', event_id: 'aff_test_1', is_test: 1, metadata_json: JSON.stringify({ ...meta, automation_reason: 'WEBDRIVER_FLAG' }) },
    { event_type: 'amazon_verified_product_click', event_id: 'aff_test_1_spec', is_test: 1, metadata_json: JSON.stringify({ ...meta, automation_reason: 'WEBDRIVER_FLAG' }) },
    { event_type: 'amazon_search_fallback_click', event_id: 'legacy_spec', is_test: 0, metadata_json: JSON.stringify({ ...meta, link_type: 'SEARCH_FALLBACK', offer_type: 'SEARCH_LINK', placement: 'part_detail_search' }) },
    { event_type: 'page_view', event_id: 'pv_1', is_test: 0, metadata_json: '{}' }
  ];
  const summary = summarizeOutboundClicks(rows);
  assert.equal(summary.events_considered, 5, 'Only outbound click rows are considered');
  assert.equal(summary.deduplicated_companion_events, 2, 'Both primary+companion pairs must be deduplicated');
  assert.equal(summary.outbound_clicks, 2, 'One real click plus one legacy specific click remain');
  assert.equal(summary.excluded.test_or_automated, 1, 'The test click is excluded once, not twice');
  assert.ok(summary.by_link_type.some(entry => entry.key === 'DIRECT_OFFER' && entry.count === 1), 'Direct click split must be present');
  assert.ok(summary.by_link_type.some(entry => entry.key === 'SEARCH_FALLBACK' && entry.count === 1), 'Search fallback split must be present');
  assert.ok(summary.by_provider_and_link_type.some(entry => entry.key === 'amazon:DIRECT_OFFER' && entry.count === 1), 'Provider/type split must be present');
  assert.ok(summary.by_model.some(entry => entry.key === 'ms-250' && entry.count === 2), 'Model split must be present');
  assert.ok(summary.by_page_type.some(entry => entry.key === 'part_detail' && entry.count === 2), 'Page type split must be present');
  assert.ok(summary.by_market.some(entry => entry.key === 'NL' && entry.count === 2), 'Market split must be present');
});

test('127.7 model buy route prioritizes maintenance parts from verified model relations', () => {
  const parts = [
    { part_number: '1', part_name: 'Motorcarter' },
    { part_number: '2', part_name: 'Bougie Bosch WSR6F' },
    { part_number: '3', part_name: 'Startkoord 3 x 800 mm' },
    { part_number: '4', part_name: 'Onderhoudsset 6 (luchtfilter, bougie, filter)' },
    { part_number: '2', part_name: 'Dubbele bougie' }
  ];
  const ordered = prioritizeMaintenanceParts(parts);
  assert.deepEqual(ordered.map(p => p.part_number), ['4', '2', '3', '1'], 'Maintenance kits and components come first, duplicates are removed');
  assert.equal(ordered.length, 4, 'Duplicate part numbers may not enter the route twice');

  const model = database.models.find(m => m.slug === 'ms-170');
  assert.ok(model, 'MS 170 must exist in the database');
  const calls = [];
  const offers = collectGermanBuyableParts(model, database, 6, ({ partNumber }) => {
    calls.push(partNumber);
    return {
      direct_offers: [{
        provider: 'amazon',
        marketplace: 'amazon.de',
        url: `https://www.amazon.de/dp/B00TEST${String(calls.length).padStart(4, '0')}?tag=srihldecode00-21`,
        is_direct: true,
        offer_type: 'DIRECT_ASIN',
        asin: `B00TEST${String(calls.length).padStart(4, '0')}`,
        ships_to_de: true,
        shipping_to_de_status: 'SHIPS_TO_DE_CONFIRMED'
      }],
      search_offers: [],
      needs_evidence: []
    };
  });
  assert.equal(offers.length, 6, 'Buy route must still fill six verified slots');
  assert.ok(calls.length <= 60, 'Offer lookups must stay bounded by the existing scan limit');
  assert.ok(/Service Kit/i.test(offers[0].partLabel), 'Maintenance kit with highest priority must lead the buy route');
  assert.ok(offers.slice(0, 5).every(row => /service kit|spark plug|filter|carbur|vergaser|start|seil|wartungsset|onderhoudsset/i.test(row.partLabel)), 'Maintenance items must fill the first five buy-route slots');
});
