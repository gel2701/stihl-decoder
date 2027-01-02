/**
 * tests/ux2_conversion_catalog.test.js
 *
 * UX-2 — Commercial conversion & visual parts catalog.
 * Locks uniform marketplace CTAs, mobile sticky buy route, search-only honesty,
 * duplicate-offer differentiation, model compatibility names, diagram links,
 * expanded first-party part-type illustrations and clickable panel names.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

process.env.DE_INDEX_APPROVED = 'true';
process.env.AFFILIATE_ENABLED = 'true';
process.env.AMAZON_AFFILIATE_ENABLED = 'true';
process.env.EBAY_ENABLED = 'false';
process.env.EBAY_AFFILIATE_ENABLED = 'false';

const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
database.public_evidence = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'public_evidence_facts.json'), 'utf8'));

const { directOfferCtaLabel, productLabelForOffer } = await import('../src/affiliate/OfferCtaCopy.js');
const { renderMultiMarketplaceButtonsHtml } = await import('../src/components/MarketplaceButtons.js');
const { renderPartDetailPageHtml } = await import('../src/components/PartDetailPageTemplate.js');
const { renderPartsDiscoveryPageHtml } = await import('../src/components/PartsDiscoveryPageTemplate.js');
const { renderPartsDiagramViewerHtml } = await import('../src/components/PartsDiagramViewer.js');
const {
  buildVisualPartGroups,
  renderPartsVisualFinderHtml,
  visualExcludeTypesForContext,
  VISUAL_PART_TYPES
} = await import('../src/components/PartsVisualFinder.js');
const { PartCatalogResolver } = await import('../src/parts/PartCatalogResolver.js');

const BASE = 'https://www.stihldecoder.nl';
const part = '00003503502';

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`✅ ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`❌ ${name}`);
    console.error(`   ${error.stack || error.message}`);
  }
}

function amazonDirect(asin, overrides = {}) {
  return {
    provider: 'amazon',
    marketplace: 'amazon.nl',
    asin,
    url: ['https://www.amazon.nl', 'dp', asin + '?tag=srihldecoder2-21'].join('/'),
    is_direct: true,
    is_verified: true,
    offer_type: 'DIRECT_ASIN',
    match_type: 'MANUAL_ASIN',
    oem_brand_classification: 'MANUFACTURER_AFTERMARKET',
    brand: 'Bosch',
    is_genuine_oem: false,
    package_class: 'SINGLE_UNIT',
    ships_to_nl: true,
    shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED',
    ...overrides
  };
}

test('UX-2.1 uniform direct CTA copy for Amazon, eBay and Bol.com in NL and DE', () => {
  assert.equal(directOfferCtaLabel({ provider: 'amazon' }, 'nl-NL'), 'Koop bij Amazon');
  assert.equal(directOfferCtaLabel({ provider: 'ebay' }, 'nl-NL'), 'Koop bij eBay');
  assert.equal(directOfferCtaLabel({ provider: 'bol' }, 'nl-NL'), 'Koop bij Bol');
  assert.equal(directOfferCtaLabel({ provider: 'amazon' }, 'de-DE'), 'Kaufen bei Amazon');
  assert.equal(directOfferCtaLabel({ provider: 'ebay' }, 'de-DE'), 'Kaufen bei eBay');
  assert.equal(directOfferCtaLabel({ provider: 'bol' }, 'de-DE'), 'Kaufen bei Bol');
  // Service kits keep their product label separate, with the same uniform CTA.
  assert.equal(directOfferCtaLabel({ provider: 'ebay', package_class: 'SERVICE_KIT' }, 'nl-NL'), 'Koop bij eBay');
  assert.equal(productLabelForOffer({ provider: 'ebay', package_class: 'SERVICE_KIT' }, 'nl-NL'), 'Onderhoudsset');
  assert.equal(directOfferCtaLabel({ provider: 'bol', package_class: 'SERVICE_KIT' }, 'nl-NL'), 'Koop bij Bol');
  assert.equal(productLabelForOffer({ provider: 'bol', package_class: 'SERVICE_KIT' }, 'de-DE'), 'Wartungsset');
});

test('UX-2.2 marketplace buttons keep all three partners recognisable and uniform', () => {
  const html = renderMultiMarketplaceButtonsHtml({
    direct_offers: [
      amazonDirect('B0TESTNL001'),
      {
        provider: 'ebay', marketplace: 'ebay.nl', item_id: 'v1|400708060362|0',
        url: 'https://www.ebay.nl/itm/400708060362?campid=5339245312',
        is_direct: true, is_verified: true, offer_type: 'DIRECT_EBAY_ITEM', brand: 'Bosch', package_class: 'SINGLE_UNIT'
      },
      {
        provider: 'bol', marketplace: 'bol.com', bol_product_id: '9300000172424720',
        url: 'https://partner.bol.com/click/click?p=1&t=url&s=1573864&f=TXL&url=https%3A%2F%2Fwww.bol.com%2Fnl%2Fp%2Ftest%2F&subid=test',
        is_direct: true, is_verified: true, offer_type: 'DIRECT_BOL_ITEM', brand: 'Bosch', package_class: 'SINGLE_UNIT'
      }
    ],
    search_offers: []
  }, { partNumber: part });

  assert.ok(html.includes('Bekijk koopopties (3)'), 'Multiple direct offers collapse into one default summary');
  for (const label of ['Koop bij Amazon', 'Koop bij eBay', 'Koop bij Bol']) {
    assert.ok(html.includes(label), `missing uniform CTA: ${label}`);
  }
  for (const provider of ['amazon', 'ebay', 'bol']) {
    assert.ok(html.includes(`data-provider="${provider}"`), `missing provider marker: ${provider}`);
    assert.ok(html.includes(`data-provider-chip="${provider}"`), `missing compact provider chip: ${provider}`);
    assert.ok(html.includes(`data-compact-partner-group="${provider}"`), `missing partner group: ${provider}`);
  }
  assert.ok(html.includes('Amazon.nl') && html.includes('data-marketplace="ebay.nl"'));
  assert.ok(html.includes('Koop bij Bol'));
  assert.ok(!html.includes('Bekijk onderdeel op eBay'));
  // One default summary control; every marketplace uses the central house-style button.
  const visible = html.split('data-compact-buy-panel="true"')[0];
  assert.equal((visible.match(/mp-summary-btn/g) || []).length, 1, 'Only the compact summary is visible by default');
  assert.equal((html.match(/mp-summary-btn/g) || []).length, 1, 'Exactly one summary control');
  assert.equal((html.match(/\bmp-btn\b/g) || []).length, 3, 'One central marketplace button per partner');
  assert.ok(!html.includes('bg-orange-600'), 'Old per-partner orange styling is gone');
  assert.ok((html.match(/min-h-\[44px\]/g) || []).length >= 4);
  assert.ok(!/<details[^>]*\bopen\b/i.test(html), 'Offer panel starts collapsed');
});

test('UX-2.3 part page without verified direct offer uses search heading and honest sticky CTA', () => {
  const html = renderPartDetailPageHtml({
    part_number: part,
    part_name: 'Zuigkop',
    fitments: [],
    compatible_models: [],
    offers: [{
      provider: 'amazon', marketplace: 'amazon.nl',
      url: 'https://www.amazon.nl/s?k=STIHL+00003503502',
      is_direct: false, offer_type: 'SEARCH_LINK', match_type: 'SEARCH_LINK'
    }]
  }, database, BASE);

  assert.ok(html.includes('data-quick-buy-mode="search"'));
  assert.ok(html.includes('Zoek dit onderdeel online'));
  assert.ok(!html.includes('<span class="text-sm font-bold text-white">Direct bestellen</span>'), 'search-only part must not promise direct ordering');
  assert.ok(html.includes('Zoek onderdeel op Amazon'));
  assert.ok(html.includes('data-sticky-mobile-buy="true"'));
  assert.ok(html.includes('Bekijk koopopties (1)'));
  assert.ok(html.includes('href="#zoek-online-heading"'));
});

test('UX-2.4 direct part page differentiates equal-marketplace offers and exposes sticky buy CTA', () => {
  const html = renderPartDetailPageHtml({
    part_number: part,
    part_name: 'Zuigkop',
    fitments: [],
    compatible_models: [],
    offers: [
      amazonDirect('B0TESTNL001', { brand: 'Bosch' }),
      amazonDirect('B0TESTNL002', {
        brand: 'STIHL',
        manufacturer: 'STIHL',
        oem_brand_classification: 'GENUINE_STIHL',
        is_genuine_oem: true
      })
    ]
  }, database, BASE);

  assert.ok(html.includes('data-quick-buy-mode="direct"'));
  assert.ok(html.includes('<span class="text-sm font-bold text-white">Direct bestellen</span>'));
  assert.ok(html.includes('data-offer-variant="true"'), 'same-marketplace buttons need an offer variant label');
  assert.ok(html.includes('· Bosch') && html.includes('· STIHL'));
  assert.ok(html.includes('data-product-label="Aftermarket"'));
  assert.ok(html.includes('data-product-label="Origineel STIHL"'));
  assert.ok(html.includes('data-sticky-mobile-buy="true"'));
  assert.ok(html.includes('href="#waar-te-koop-heading"'));
  assert.ok(html.includes('data-sticky-mobile-models-link="true"') || html.includes('Modellen'));
});

test('UX-2.5 part page links compatible models to the position diagram and makes model names clickable', () => {
  const resolved = PartCatalogResolver.resolvePartNumber(part, database);
  assert.ok(resolved && Array.isArray(resolved.compatible_models) && resolved.compatible_models.length > 0, 'sample part needs compatible models');
  const html = renderPartDetailPageHtml({ ...resolved, offers: [] }, database, BASE);
  assert.ok(html.includes('data-model-diagram-link="true"'), 'compatible model must link to the diagram when positions exist');
  assert.match(html, /href="[^"]+#diagram-viewer"[^>]*data-model-diagram-link="true"/);
  assert.ok(html.includes('Bekijk positiediagram →'));
  assert.ok(html.includes('data-sticky-mobile-buy="true"'));
  assert.ok(html.includes('Bekijk geschikte modellen'));
});

test('UX-2.6 part page renders Bol.com branding, CTA and ID', () => {
  const html = renderPartDetailPageHtml({
    part_number: part,
    part_name: 'Zuigkop',
    fitments: [],
    compatible_models: [],
    offers: [{
      provider: 'bol', marketplace: 'bol.com', bol_product_id: '9300000172424720',
      url: 'https://partner.bol.com/click/click?p=1&t=url&s=1573864&f=TXL&url=https%3A%2F%2Fwww.bol.com%2Fnl%2Fp%2Ftest%2F&subid=test',
      is_direct: true, is_verified: true, offer_type: 'DIRECT_BOL_ITEM',
      brand: 'Bosch', package_class: 'SINGLE_UNIT', title: 'Passend zuigkop', ships_to_nl: true
    }]
  }, database, BASE);
  assert.ok(html.includes('Koop bij Bol'));
  assert.ok(html.includes('Bol.com-ID: 9300000172424720 · Bol.com'));
  assert.ok(html.includes('Directe Link (Bol.com)'));
  assert.ok(html.includes('via Bol.com'));
  assert.ok(html.includes('partner.bol.com/click/click'));
  assert.ok(!html.includes('Bol-ID:'));
});

test('UX-2.7 search exact match and desktop results show concrete model names and correct singular/plural', () => {
  const resolved = PartCatalogResolver.resolvePartNumber('11231201612', database);
  const expectedModel = resolved?.compatible_models?.[0]?.model_name;
  const exactHtml = renderPartsDiscoveryPageHtml('11231201612', database, BASE);
  assert.ok(exactHtml.includes('Gedocumenteerd voor'));
  if (expectedModel) assert.ok(exactHtml.includes(expectedModel), 'exact-match banner must name compatible models');

  const searchHtml = renderPartsDiscoveryPageHtml('luchtfilter', database, BASE);
  const desktopStart = searchHtml.indexOf('overflow-x-auto hidden sm:block');
  assert.ok(desktopStart > 0, 'desktop table must render for luchtfilter results');
  const desktopTable = searchHtml.slice(desktopStart, desktopStart + 30000);
  assert.match(desktopTable, /\bmodel(?:len)?: [^<]*[A-Za-z]/, 'desktop table must show model names beside the count');
  assert.ok(!/>\s*1 modellen\s*</.test(desktopTable), 'singular must be "1 model"');
});

test('UX-2.8 visual finder matches the six added technical part types and excludes them on battery tools', () => {
  const ids = VISUAL_PART_TYPES.map(t => t.id);
  for (const id of ['piston', 'cylinder', 'clutch', 'oilpump', 'ignition', 'muffler']) {
    assert.ok(ids.includes(id), `missing new part type: ${id}`);
  }
  const parts = [
    { part_number: '10000000001', part_name_normalized: 'Zuiger' },
    { part_number: '10000000002', part_name_normalized: 'Cilinder' },
    { part_number: '10000000003', part_name_normalized: 'Koppeling' },
    { part_number: '10000000004', part_name_normalized: 'Oliepomp' },
    { part_number: '10000000005', part_name_normalized: 'Ontstekingsmodule' },
    { part_number: '10000000006', part_name_normalized: 'Uitlaatdemper' }
  ];
  const groups = buildVisualPartGroups(parts, 'nl-NL');
  const groupIds = groups.map(g => g.id);
  for (const id of ['piston', 'cylinder', 'clutch', 'oilpump', 'ignition', 'muffler']) {
    assert.ok(groupIds.includes(id), `new part type did not match: ${id}`);
  }
  const excluded = visualExcludeTypesForContext({ isBattery: true, categorySlug: 'kettingzagen' });
  for (const id of ['piston', 'cylinder', 'clutch', 'ignition', 'muffler']) {
    assert.ok(excluded.includes(id), `battery context must exclude ${id}`);
  }
  // A battery chainsaw still has an oil pump; only petrol-engine part types are suppressed.
  assert.ok(!excluded.includes('oilpump'), 'oil pump stays available for battery chainsaws');
  const batteryGroups = buildVisualPartGroups(parts, 'nl-NL', { excludeTypes: excluded });
  assert.deepEqual(batteryGroups.map(g => g.id), ['oilpump'], 'petrol part types must not show on battery tools');

  const finderHtml = renderPartsVisualFinderHtml({
    modelName: 'MS 460', modelSlug: 'ms-460',
    parts: [{ part_number: '11281621000', part_name_normalized: 'Luchtfilter' }],
    locale: 'nl-NL'
  });
  assert.ok(finderHtml.includes("nameLink.setAttribute('data-visual-panel-name', 'true')"), 'visual panel part name must be clickable');
  assert.ok(finderHtml.includes('technical') || finderHtml.includes('technische illustraties'));
  const script = finderHtml.match(/<script[^>]*data-parts-visual-finder-script[^>]*>([\s\S]*?)<\/script>/);
  assert.ok(script);
  assert.doesNotThrow(() => new Function(script[1]));
});

test('UX-2.9 position diagram nodes expose names in title and visible labels', () => {
  const html = renderPartsDiagramViewerHtml({
    modelName: 'MS 440', modelSlug: 'ms-440', locale: 'nl-NL',
    sections: [{
      section_name: 'Filters',
      parts: [{ part_number: '11281621000', part_name: 'Luchtfilter', part_name_normalized: 'Luchtfilter', diagram_position: '1' }]
    }]
  });
  assert.ok(html.includes('data-diagram-node-label="true"'), 'node name label missing');
  assert.ok(html.includes('<title>Positie 1: Luchtfilter'), 'node title tooltip missing');
  assert.ok(html.includes('>Luchtfilter</text>'), 'visible node label missing');
  const script = html.match(/<script[^>]*data-diagram-viewer[^>]*>([\s\S]*?)<\/script>/);
  if (script) assert.doesNotThrow(() => new Function(script[1]));
});

console.log(`\nUX-2 summary: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
