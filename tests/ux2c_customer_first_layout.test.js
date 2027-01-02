/**
 * UX-2C — Customer-first page layout contracts.
 *
 * Covers:
 *  - machine page order: parts search + interactive finder before featured offers;
 *  - consistent compact buy-option counts (central count helper) and explanation;
 *  - top-aligned part cards with full-width buy panel;
 *  - NL/DE translation of remaining English diagram section groups;
 *  - GSC statistics moved to the protected admin dashboard, SEO content kept;
 *  - compact collapsible source information on public model pages.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PRIMARY_ORIGIN } from '../src/config.js';
import { renderModelPageHtml } from '../src/components/ModelPageTemplate.js';
import { renderModelPartsPageHtml } from '../src/components/ModelPartsPageTemplate.js';
import { renderGermanModelPage, renderGermanModelPartsPage } from '../src/components/de/GermanPages.js';
import {
  renderCompactBuyOptionsHtml,
  countCompactBuyOptions
} from '../src/components/MarketplaceButtons.js';
import { localizePartSectionName } from '../src/parts/PartSectionLabels.js';
import {
  renderModelSearchIntentBlockHtml,
  renderAdminGscSearchIntentSectionHtml
} from '../src/components/ModelSearchIntentBlock.js';
import { renderInternalQualityDashboardHtml } from '../src/components/InternalQualityDashboardTemplate.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
const ms260 = database.models.find((model) => model.slug === 'ms-260') || database.models.find((model) => model.model_name === 'MS 260');

function directOffer({ provider = 'amazon', marketplace = 'amazon.nl', id = 'B0TEST00001', extra = {} } = {}) {
  const url = provider === 'ebay'
    ? `https://www.${marketplace}/itm/${id}?campid=5339245312`
    : (provider === 'bol'
      ? 'https://partner.bol.com/click/click?p=2&t=url&s=1573864&f=TXL&url=https%3A%2F%2Fwww.bol.com%2Fnl%2Fp%2Ftest%2F'
      : `https://www.${marketplace}/dp/${id}?tag=${marketplace === 'amazon.de' ? 'srihldecode00-21' : 'srihldecoder2-21'}`);
  return {
    provider,
    marketplace,
    display_marketplace: marketplace,
    asin: provider === 'amazon' ? id : null,
    item_id: provider === 'ebay' ? id : null,
    bol_product_id: provider === 'bol' ? id : null,
    offer_id: id,
    url,
    brand: 'STIHL',
    oem_brand_classification: 'GENUINE_STIHL',
    is_genuine_oem: true,
    title: `Testoffer ${id}`,
    raw_product_title: `Testoffer ${id}`,
    is_direct: true,
    is_verified: true,
    match_type: 'MANUAL_ASIN',
    offer_type: provider === 'ebay' ? 'DIRECT_EBAY_ITEM' : (provider === 'bol' ? 'DIRECT_BOL_ITEM' : 'DIRECT_ASIN'),
    package_class: 'SINGLE_UNIT',
    ships_to_nl: true,
    ...extra
  };
}

test('UX-2C.1 central count matches the compact renderer after deduplication and locale text', () => {
  const amazon = directOffer({ id: 'B0DUPLICATE1' });
  const amazonPrimary = directOffer({ id: 'B0AMAZON001' });
  const multi = {
    direct_offers: [
      amazonPrimary,
      directOffer({ provider: 'ebay', marketplace: 'ebay.nl', id: '123456789012' }),
      directOffer({ provider: 'bol', marketplace: 'bol.com', id: '9300000172424720' }),
      { ...amazonPrimary },
      { ...amazon }
    ],
    search_offers: [
      directOffer({ provider: 'amazon', marketplace: 'amazon.nl', id: 'B0SEARCH001', extra: { is_direct: false, match_type: 'SEARCH_LINK', offer_type: 'SEARCH_LINK' } })
    ]
  };

  const count = countCompactBuyOptions(multi, { locale: 'nl-NL' });
  const html = renderCompactBuyOptionsHtml(multi, { partNumber: '00004007000', locale: 'nl-NL' });
  assert.equal(count, 4, 'Primary offers plus the distinct Amazon alternative remain after identical-copy deduplication');
  assert.ok(html.includes(`Bekijk koopopties (${count})`), 'Summary uses the central count');
  assert.ok(html.includes(`data-compact-offer-count="${count}"`), 'Attribute uses the central count');
  assert.equal((html.match(/data-compact-partner-group=/g) || []).length, 3, 'One partner group per provider after deduplication');
  assert.equal((html.match(/data-offer-group="alternatives"/g) || []).length, 1, 'Distinct Amazon alternative is grouped as one extra offer');

  const deHtml = renderCompactBuyOptionsHtml({
    direct_offers: [
      directOffer({ provider: 'amazon', marketplace: 'amazon.de', id: 'B0DEDUP001' }),
      directOffer({ provider: 'amazon', marketplace: 'amazon.de', id: 'B0DEDUP001' })
    ],
    search_offers: []
  }, { partNumber: '00004007000', locale: 'de-DE' });
  assert.equal(countCompactBuyOptions({ direct_offers: [directOffer({ provider: 'amazon', marketplace: 'amazon.de', id: 'B0DEDUP001' })], search_offers: [] }, { locale: 'de-DE' }), 1);
  assert.ok(deHtml.includes('Kaufen bei Amazon'));
});

test('UX-2C.2 MS 260 maintenance highlight and catalog row use identical buy-option counts and explain market/dedupe', () => {
  const html = renderModelPartsPageHtml(ms260, database, PRIMARY_ORIGIN);
  assert.ok(html.includes('data-offer-count-note="true"'), 'Maintenance selection explains market filtering and deduplication');
  assert.ok(html.includes('andere markt') && html.includes('ontdubbelde'), 'Note explains other markets and deduplication');
  assert.ok(html.includes('de catalogusrij gebruikt exact dezelfde telling'), 'Note states both surfaces share the same count');

  const jumpCounts = new Map();
  for (const match of html.matchAll(/href="#diagram-part-(\d+)"[^>]*data-maintenance-buy-jump="true"[^>]*data-offer-count="(\d+)"/g)) {
    jumpCounts.set(match[1], match[2]);
  }
  assert.ok(jumpCounts.size >= 1, 'At least one maintenance buy jump is rendered with a count');
  for (const [partNumber, jumpCount] of jumpCounts.entries()) {
    const rowMatch = html.match(new RegExp(`id="diagram-part-${partNumber}"[\\s\\S]*?data-compact-offer-count="(\\d+)"`));
    assert.ok(rowMatch, `Catalog row exists for ${partNumber}`);
    assert.equal(jumpCount, rowMatch[1], `Maintenance count equals compact component count for ${partNumber}`);
  }
  if (jumpCounts.has('00004007000')) {
    const rowMatch = html.match(/id="diagram-part-00004007000"[\s\S]*?data-compact-offer-count="(\d+)"/);
    assert.equal(jumpCounts.get('00004007000'), rowMatch[1], 'Example part 00004007000 has consistent counts');
  }
});

test('UX-2C.3 NL machine page places search and interactive finder before featured offers', () => {
  const html = renderModelPageHtml(ms260, database, PRIMARY_ORIGIN);
  const posSearch = html.indexOf('data-model-commercial-actions');
  const posForm = html.indexOf('data-model-parts-search-form');
  const posFinder = html.indexOf('data-parts-visual-finder="true"');
  const posBuyable = html.indexOf('data-nl-model-buyable');
  const posBol = html.indexOf('data-nl-model-bol-offers');
  assert.ok(posSearch > 0 && posForm > posSearch, 'Parts search form is present on the machine page');
  assert.ok(posFinder > posForm, 'Interactive finder is present after the search block');
  assert.ok(posBuyable > posFinder, 'Featured buyable parts come after the finder');
  assert.ok(posBol > posBuyable, 'Featured Bol model offers come after the finder');
  assert.ok(html.includes('data-visual-page-type="model_page"'), 'Finder records its model page context');
  assert.ok(html.includes('Bekijk onderdeel en koopopties →'), 'Finder links to part and buy options on the parts page');
  assert.ok(html.includes(`/kettingzagen/ms-260/onderdelen/#diagram-part-`), 'Finder links to an existing part row');
});

test('UX-2C.4 DE machine page has the same customer-first order (search + finder before featured offers)', () => {
  const offer = directOffer({ provider: 'amazon', marketplace: 'amazon.de', id: 'B0TESTDE01', extra: { ships_to_de: true, delivery_basis: 'ACTUAL_DELIVERY_EVIDENCE' } });
  const html = renderGermanModelPage(ms260, database, {
    resolveOffers: () => ({ direct_offers: [offer], search_offers: [], needs_evidence: [] })
  });
  const posSearch = html.indexOf('data-de-model-commercial-actions');
  const posForm = html.indexOf('data-de-model-parts-search-form');
  const posFinder = html.indexOf('data-parts-visual-finder="true"');
  const posBuyable = html.indexOf('data-de-model-buyable');
  assert.ok(posSearch > 0 && posForm > posSearch, 'German parts search form is present');
  assert.ok(posFinder > posForm, 'German interactive finder is present');
  assert.ok(posBuyable > posFinder, 'German featured buyable offers come after the finder');
  assert.ok(html.includes('Teil und Kaufoptionen ansehen →'), 'German finder links to part and buy options');
  assert.ok(html.includes(`/de/kettingzagen/ms-260/ersatzteile/#diagram-part-`), 'German finder links to an existing part row');
});

test('UX-2C.5 part cards are top-aligned and the opened buy panel spans the full card width', () => {
  const single = renderCompactBuyOptionsHtml({ direct_offers: [directOffer({ id: 'B0SINGLE001' })], search_offers: [] }, { partNumber: '00004007000', locale: 'nl-NL' });
  const multi = renderCompactBuyOptionsHtml({
    direct_offers: [
      directOffer({ id: 'B0MULTI0001' }),
      directOffer({ provider: 'ebay', marketplace: 'ebay.nl', id: '123456789013' })
    ],
    search_offers: []
  }, { partNumber: '00004007000', locale: 'nl-NL' });
  const searchOnly = renderCompactBuyOptionsHtml({
    direct_offers: [],
    search_offers: [directOffer({ provider: 'amazon', marketplace: 'amazon.nl', id: 'B0SEARCH002', extra: { is_direct: false, match_type: 'SEARCH_LINK', offer_type: 'SEARCH_LINK' } })]
  }, { partNumber: '00004007000', locale: 'nl-NL' });

  for (const html of [single, multi, searchOnly]) {
    assert.ok(html.includes('flex w-full flex-col'), 'Compact component root spans full width');
    assert.ok(html.includes('items-start'), 'Compact component is top-aligned');
  }
  assert.ok(multi.includes('w-full') && multi.includes('data-compact-buy-panel="true"'), 'Buy panel has full width');
  assert.ok(multi.includes('mt-1.5 w-full rounded-lg'), 'Panel wrapper is full width');

  const html = renderModelPartsPageHtml(ms260, database, PRIMARY_ORIGIN);
  assert.ok(html.includes('<table class="parts-card-table w-full text-left text-xs">'), 'Semantic table becomes card grid');
  assert.ok(html.includes('parts-card-row'), 'Rows are card rows');
  for (const cell of ['pc-pos', 'pc-num', 'pc-desc', 'pc-qty', 'pc-buy']) {
    assert.ok(html.includes(cell), `Card cell ${cell} exists`);
  }
  assert.ok(html.includes('grid-template-areas: "pos num desc qty" "buy buy buy buy"'), 'Desktop grid puts buy below top-aligned fields across full width');
  assert.ok(html.includes('align-items: start'), 'Card cells are top-aligned');
  assert.ok(html.includes('grid-template-areas: "pos num qty" "desc desc desc" "buy buy buy"'), 'Mobile grid stacks fields and full-width buy area');
  assert.ok(html.includes('<div data-diagram-part-buy="true" class="flex w-full min-w-0 flex-col items-stretch gap-1.5">'), 'Buy cell wrapper is full width and top-aligned');
  assert.ok(!html.includes('<div data-diagram-part-buy="true" class="inline-flex flex-col items-end'), 'No right-aligned inline buy column remains');

  const deParts = renderGermanModelPartsPage(ms260, database, {});
  assert.ok(deParts.includes('data-diagram-part-buy="true" class="w-full space-y-2"'), 'German part cards also use a full-width buy cell');
});

test('UX-2C.6 remaining English section groups are translated to Dutch and German', () => {
  const expected = [
    ['Model Parts Breakdown', 'Modelonderdelen', 'Modell-Teileübersicht'],
    ['Crankcase', 'Carter', 'Kurbelgehäuse'],
    ['Oil Pump', 'Oliepomp', 'Ölpumpe'],
    ['Muffler', 'Demper', 'Schalldämpfer'],
    ['Chain Brake', 'Kettingrem', 'Kettenbremse'],
    ['Tank Housing', 'Tankbehuizing', 'Tankgehäuse'],
    ['Air Filter - Throttle Control', 'Luchtfilter - Gasbediening', 'Luftfilter - Gassteuerung'],
    ['Rewind Starter', 'Trekstarter', 'Seilzugstarter'],
    ['Carburetor WT-426', 'Carburateur WT-426', 'Vergaser WT-426'],
    ['AV System - Handle Bar', 'AV-systeem - Handgreep', 'AV-System - Griffbügel'],
    ['Gear Head - Deflector', 'Tandwielkast - Afschermkap', 'Getriebekopf - Ablenkschild'],
    ['Service Kits', 'Servicekits', 'Service-Kits'],
    ['Transport Guard', 'Transportbescherming', 'Transportschutz'],
    ['Fuel Tank', 'Brandstoftank', 'Kraftstofftank'],
    ['Wiring Harness', 'Kabelboom', 'Kabelbaum'],
    ['Chain Sprocket Cover', 'Kettingwielkap', 'Kettenraddeckel']
  ];
  for (const [raw, nl, de] of expected) {
    assert.equal(localizePartSectionName(raw, 'nl-NL'), nl, `${raw} NL`);
    assert.equal(localizePartSectionName(raw, 'de-DE'), de, `${raw} DE`);
  }
  assert.equal(localizePartSectionName('FUEL TANK', 'nl-NL'), 'Brandstoftank', 'Capitalisation is preserved');
  assert.equal(localizePartSectionName('', 'nl-NL', 'Algemene onderdelen'), 'Algemene onderdelen');
  assert.equal(localizePartSectionName('Unresolved Diagram Section', 'de-DE', 'Allgemeine Ersatzteile'), 'Allgemeine Ersatzteile');
  assert.equal(localizePartSectionName('FS 400', 'nl-NL'), 'FS 400', 'Model codes stay untouched');
  assert.equal(localizePartSectionName('Carburetor C1Q-S118A', 'de-DE'), 'Vergaser C1Q-S118A', 'Carburetor codes stay untouched');

  const nlParts = renderModelPartsPageHtml(ms260, database, PRIMARY_ORIGIN);
  const deParts = renderGermanModelPartsPage(ms260, database, {});
  const englishLeaks = ['Model Parts Breakdown', 'Crankcase', 'Oil Pump', 'Muffler', 'Chain Brake', 'Air Filter - Throttle Control', 'Rewind Starter', 'Carburetor WT-426'];
  for (const leak of englishLeaks) {
    assert.ok(!nlParts.includes(`<span>${leak}</span>`), `NL parts page does not show English group ${leak}`);
    assert.ok(!nlParts.includes(`Sectie: ${leak}`), `NL maintenance card does not show English group ${leak}`);
    assert.ok(!deParts.includes(`data-de-parts-section="${leak}"`), `DE parts page does not show English group ${leak}`);
    assert.ok(!deParts.includes(`<option value="${leak}">`), `DE filter does not show English group ${leak}`);
  }
  assert.ok(nlParts.includes('data-offer-count-note="true"'), 'NL page renders the maintenance selection');
  assert.ok(nlParts.includes('Carter') || nlParts.includes('Oliepomp') || nlParts.includes('Luchtfilter'), 'NL page shows translated groups');
  assert.ok(deParts.includes('Kurbelgehäuse') || deParts.includes('Ölpumpe') || deParts.includes('Vergaser'), 'DE page shows translated groups');
});

test('UX-2C.7 internal GSC statistics move to the admin dashboard; public SEO content stays', () => {
  const nlModel = renderModelPageHtml(ms260, database, PRIMARY_ORIGIN);
  const deModel = renderGermanModelPage(ms260, database, {});
  for (const html of [nlModel, deModel]) {
    assert.ok(!html.includes('data-search-intent-block'), 'Public machine page has no GSC intent block');
    assert.ok(!html.includes('Gemeten zoekvraag'), 'Public machine page has no measured GSC query heading');
  }
  // Existing SEO content remains present on the public page.
  assert.ok(nlModel.includes('data-knowledge-answer="phase104"'), 'Public answer-first knowledge answer is kept');
  assert.ok(nlModel.includes('FAQPage'), 'FAQ structured data is kept');
  assert.ok(nlModel.includes('data-model-section-card'), 'Model section preview remains');
  assert.ok(nlModel.includes('data-source-status-collapsible="true"'), 'Source info is embedded for SEO');
  assert.ok(!/<details[^>]*data-source-status-collapsible[^>]*\bopen\b/i.test(nlModel), 'Source info is collapsed by default');
  assert.ok(nlModel.includes('data-knowledge-details="true"'), 'Detailed source rows are collapsible');
  assert.ok(!/<details[^>]*data-knowledge-details[^>]*\bopen\b/i.test(nlModel), 'Knowledge details are collapsed by default');
  assert.ok(nlModel.includes('data-knowledge-row="source"') || nlModel.includes('data-knowledge-row="parts"'), 'Knowledge rows remain in the DOM');
  assert.ok(deModel.includes('data-de-model-evidence="true"'), 'German evidence block is collapsible');
  assert.ok(!/<details[^>]*data-de-model-evidence[^>]*\bopen\b/i.test(deModel), 'German evidence block is collapsed by default');

  const adminSection = renderAdminGscSearchIntentSectionHtml();
  assert.ok(adminSection.includes('data-admin-gsc-search-intent="true"'), 'Admin GSC section renders');
  assert.ok(adminSection.includes('Alleen intern') && adminSection.includes('noindex'), 'Admin section is marked internal');
  assert.ok(adminSection.includes('Google Search Console'), 'Admin section names GSC');
  assert.ok(adminSection.includes('318'), 'Admin section shows all visible queries');
  assert.ok(adminSection.includes('1.090'), 'Admin section shows visible impressions');
  assert.ok(adminSection.includes('data-admin-gsc-model='), 'Admin section groups by model');
  assert.ok(renderModelSearchIntentBlockHtml({ model_name: 'MS 210', slug: 'ms-210' }).includes('data-search-intent-block="phase104b"'), 'Existing exported contract stays available for internal/tests');

  const dashboard = renderInternalQualityDashboardHtml({
    generated_at: new Date().toISOString(),
    total_parts_catalog_count: 1,
    models_with_parts: 0,
    priority_models_summary: [],
    top_20_improvement_opportunities: [],
    fs460_deep_dive: null
  }, PRIMARY_ORIGIN);
  assert.ok(dashboard.includes('data-admin-gsc-search-intent="true"'), 'Quality dashboard embeds the GSC overview');
  assert.ok(dashboard.includes('<meta name="robots" content="noindex, nofollow">'), 'Dashboard remains noindex');
});

test('UX-2C.8 translations cover all section names produced by the fitment resolver', () => {
  const fitmentPath = path.join(rootDir, 'data', 'model_part_fitments.json');
  if (!fs.existsSync(fitmentPath)) return;
  const raw = JSON.parse(fs.readFileSync(fitmentPath, 'utf8'));
  const rows = Array.isArray(raw) ? raw : (raw.fitments || raw.rows || []);
  const names = new Set();
  for (const row of rows) {
    if (row.section_name) names.add(row.section_name);
    for (const sec of row.resolved_sections || []) {
      if (sec.section_name) names.add(sec.section_name);
    }
  }
  const allowedEnglish = new Set(['FS 400']);
  for (const name of names) {
    if (!name || allowedEnglish.has(name)) continue;
    for (const locale of ['nl-NL', 'de-DE']) {
      const label = localizePartSectionName(name, locale);
      assert.ok(label && label.trim().length > 0, `${name} has a ${locale} label`);
      assert.ok(!/(?:^|\W)(Crankcase|Cylinder|Muffler|Rewind|Carburetor|Carb|Clutch|Brake|Tank Housing|Air Filter|Oil Pump|Gear Head|Gear Housing|Wiring Harness|Chain Sprocket|Throttle Control|Deflector|Transport Guard|Handle Bar|Shroud|Cover|Tightening Torques|Service Kits)(?:\W|$)/i.test(label), `${name} has no untranslated English group word in ${locale}: ${label}`);
    }
  }
});
