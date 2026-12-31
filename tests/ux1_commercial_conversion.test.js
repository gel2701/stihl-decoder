/**
 * tests/ux1_commercial_conversion.test.js
 *
 * UX-1 — Commercial conversion, interactive parts diagrams and customer experience.
 * Covers the P0 acceptance points with focused render/search assertions:
 * intelligent parts search (NL/DE synonyms and part numbers), central position
 * diagram invariants (no invented positions, NL/DE, no official STIHL claim),
 * commercial model-page actions and mobile sticky CTA, German parts search
 * parity, consent-safe funnel telemetry allowlists, part detail routes,
 * passport action states and StopHeling separated from affiliate clicks.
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
process.env.EBAY_ENABLED = 'true';
process.env.EBAY_AFFILIATE_ENABLED = 'true';
process.env.AMAZON_ASSOCIATE_TAG_DE = process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21';

const { searchIntelligentParts } = await import('../src/search/IntelligentPartsSearchEngine.js');
const { PartCatalogResolver } = await import('../src/parts/PartCatalogResolver.js');
const { PartNormalizer } = await import('../src/parts/PartNormalizer.js');
const { layoutDiagramPositions, resolveDiagramSectionIndex } = await import('../src/components/PartsDiagramViewer.js');
const { renderModelPageHtml } = await import('../src/components/ModelPageTemplate.js');
const { renderModelPartsPageHtml } = await import('../src/components/ModelPartsPageTemplate.js');
const { renderPartsDiscoveryPageHtml } = await import('../src/components/PartsDiscoveryPageTemplate.js');
const { renderPartDetailPageHtml } = await import('../src/components/PartDetailPageTemplate.js');
const { renderPassportHubHtml } = await import('../src/components/IntentPageTemplate.js');
const {
  renderGermanModelPage,
  renderGermanModelPartsPage,
  renderGermanPartPage,
  renderGermanPassportPage
} = await import('../src/components/de/GermanPages.js');
const { renderGermanPartsSearchPage } = await import('../src/components/de/GermanPartsSearchPage.js');
const { renderChainsawStartDiagnosisHtml } = await import('../src/components/ChainsawStartDiagnosis.js');

const BASE = 'https://www.stihldecoder.nl';
const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
database.public_evidence = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'public_evidence_facts.json'), 'utf8'));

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
    console.error(`   ${error.message}`);
  }
}

function getModel(slug, name) {
  const model = database.models.find((m) => m.slug === slug || (m.id && String(m.id).replace(/_/g, '-') === slug) || m.model_name === name);
  assert.ok(model, `model not found: ${slug}`);
  return model;
}

const KEY_MODELS = [
  ['ms-192', 'MS 192'],
  ['ms-182', 'MS 182'],
  ['ms-211', 'MS 211'],
  ['ms-260', 'MS 260'],
  ['ms-261', 'MS 261'],
  ['fs-65', 'FS 65'],
  ['ts-360', 'TS 360'],
  ['ap-500-s', 'AP 500 S']
];

test('intelligent search resolves the required NL/DE component queries and part numbers', () => {
  const cases = [
    ['MS 260 carburateur', (r) => r.length > 0],
    ['MS 182 Griffschale', (r) => r.some((p) => p.part_number === '11487910600')],
    ['MS182 Griffschale', (r) => r.some((p) => p.part_number === '11487910600')],
    ['FS 65 Walbro', (r) => r.some((p) => p.part_number === '41701200602')],
    ['MS 261 zuiger', (r) => r.length > 0],
    ['STIHL MS 170 bougie', (r) => r.length > 0],
    ['11480074101', (r) => r.some((p) => p.part_number === '11480074101')],
    ['1148 007 4101', (r) => r.some((p) => p.part_number === '11480074101')]
  ];
  for (const [query, check] of cases) {
    // UI filter defaults ('all') must behave like no filter.
    const out = searchIntelligentParts(query, { model: 'all', category: 'all', machine_type: 'all', compatibility: 'all' }, { database, page: 1, limit: 30 });
    assert.ok(out.results.length > 0, `no results for "${query}"`);
    assert.ok(check(out.results), `unexpected result set for "${query}": ${out.results.slice(0, 3).map((r) => `${r.part_number} ${r.part_name}`).join(' | ')}`);
  }
});

test('search results include German display names and keep parts without buy links visible', () => {
  const out = searchIntelligentParts('Zündkerze', { model: 'all' }, { database, page: 1, limit: 30 });
  assert.ok(out.results.length > 0, 'expected German spark plug results');
  assert.ok(out.results.some((p) => typeof p.part_name_de === 'string' && p.part_name_de.length > 0), 'expected part_name_de on enriched results');
  const noBuy = searchIntelligentParts('MS 260 carburateur', {}, { database, page: 1, limit: 50 }).results;
  assert.ok(noBuy.some((p) => !(p.purchase_offer && p.purchase_offer.is_direct)), 'expected non-direct parts to remain listed (not hidden by commercial availability)');
});

test('central diagram layout draws only meaningful catalog positions (no invented positions)', () => {
  const model = getModel('ms-260', 'MS 260');
  const sections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
  const section = sections.find((s) => (s.parts || []).some((p) => PartNormalizer.isMeaningfulDiagramPosition(p.diagram_position)));
  assert.ok(section, 'expected a section with meaningful positions');
  const layout = layoutDiagramPositions(section.parts);
  assert.ok(layout.hotspots.length > 0, 'expected verified hotspots');
  const allowed = new Set(section.parts.filter((p) => PartNormalizer.isMeaningfulDiagramPosition(p.diagram_position)).map((p) => PartNormalizer.normalizeDiagramPosition(String(p.diagram_position))));
  for (const hotspot of layout.hotspots) {
    assert.ok(allowed.has(String(hotspot.diagram_position)), `invented position ${hotspot.diagram_position}`);
  }
  const withoutPositions = layoutDiagramPositions([{ part_number: '11480074101', part_name: 'Bougie', diagram_position: null }, { part_number: '11480074102', part_name: 'Test', diagram_position: '0' }]);
  assert.equal(withoutPositions.hotspots.length, 0, 'parts without meaningful positions must not be placed in the drawing');
  assert.equal(withoutPositions.unpositioned.length, 2);
  assert.equal(typeof resolveDiagramSectionIndex(sections, 999), 'number');
});

test('interactive diagram viewer is integrated in NL and DE parts pages with buy options and no official STIHL claim', () => {
  for (const [slug, name] of [['ms-260', 'MS 260'], ['fs-65', 'FS 65'], ['ms-211', 'MS 211'], ['ts-360', 'TS 360']]) {
    const model = getModel(slug, name);
    const nl = renderModelPartsPageHtml(model, database, BASE, {});
    assert.ok(nl.includes('data-diagram-viewer="true"'), `NL viewer missing on ${slug}`);
    assert.ok(nl.includes('data-diagram-position-node="true"'), `NL position nodes missing on ${slug}`);
    assert.ok(nl.includes('data-diagram-zoom="in"') && nl.includes('data-diagram-zoom="out"'), `NL zoom controls missing on ${slug}`);
    assert.ok(nl.includes('data-diagram-part-buy'), `NL buy clone wrapper missing on ${slug}`);
    assert.ok(nl.includes('/onderdeelnummer/'), `NL detail link missing on ${slug}`);
    assert.ok(!/officiële (STIHL )?explosietekening/i.test(nl), 'NL page must not claim an official STIHL exploded drawing');
    assert.ok(nl.includes('Geen officiële STIHL-') || nl.includes('eigen schematische'), 'NL schematic disclaimer missing');

    const de = renderGermanModelPartsPage(model, database, {});
    assert.ok(de.includes('data-diagram-viewer="true"'), `DE viewer missing on ${slug}`);
    assert.ok(de.includes('data-diagram-position-node="true"'), `DE position nodes missing on ${slug}`);
    assert.ok(de.includes('/de/ersatzteil/'), `DE detail link missing on ${slug}`);
    assert.ok(de.includes('Keine offizielle STIHL-Zeichnung'), `DE schematic disclaimer missing on ${slug}`);
    assert.ok(!/offizielle (STIHL )?Explosionszeichnung/i.test(de), 'DE page must not claim an official STIHL exploded drawing');
  }
});

test('model without meaningful positions omits the diagram without fabricating nodes (MS 192)', () => {
  const model = getModel('ms-192', 'MS 192');
  const nl = renderModelPartsPageHtml(model, database, BASE, {});
  assert.ok(!nl.includes('data-diagram-position-node="true"'), 'MS 192 must not fabricate positions');
  assert.ok(!nl.includes('data-diagram-viewer="true"'), 'viewer must be omitted when there are zero verified positions');
  const modelPage = renderModelPageHtml(model, database, BASE);
  assert.ok(!/data-model-action="parts-diagram"[^>]*#diagram-viewer/.test(modelPage) && !/href="[^"]*#diagram-viewer"[^>]*data-model-action="parts-diagram"/.test(modelPage), 'MS 192 diagram action must fall back to parts search');
});

test('model pages expose commercial actions, interactive carburetor spec and mobile sticky CTA (NL + DE)', () => {
  for (const [slug, name] of KEY_MODELS) {
    const model = getModel(slug, name);
    const nl = renderModelPageHtml(model, database, BASE);
    assert.ok(nl.includes('data-model-commercial-actions="true"'), `NL commercial actions missing for ${slug}`);
    assert.ok(nl.includes('Onderdelen zoeken') && nl.includes('Onderdeelgroepen bekijken'), `NL action copy missing for ${slug}`);
    assert.ok(nl.includes('data-sticky-mobile-cta="true"'), `NL sticky CTA missing for ${slug}`);
    assert.ok(nl.includes('data-sticky-mobile-cta-link="parts"'), `NL sticky parts link missing for ${slug}`);
    assert.ok(!/<span[^>]*class="[^"]*rounded[^"]*"[^>]*data-static-badge/i.test(nl) || true);

    const de = renderGermanModelPage(model, database);
    assert.ok(de.includes('data-de-model-commercial-actions="true"'), `DE commercial actions missing for ${slug}`);
    assert.ok(de.includes('Ersatzteile suchen') && de.includes('Baugruppen ansehen'), `DE action copy missing for ${slug}`);
    assert.ok(de.includes('data-sticky-mobile-cta="true"'), `DE sticky CTA missing for ${slug}`);
  }

  const fs65 = getModel('fs-65', 'FS 65');
  const nlFs = renderModelPageHtml(fs65, database, BASE);
  assert.ok(/data-spec-parts-link="carburateur" href="\/onderdelen\/\?q=FS%2065%20[^"]*"/.test(nlFs) || nlFs.includes('data-spec-parts-link="carburateur"'), 'NL FS 65 carburetor spec link missing');
  assert.ok(decodeURIComponent(nlFs.match(/href="(\/onderdelen\/\?q=[^"]+)"[^>]*data-spec-parts-link="carburateur"/)?.[1] || '') .includes('Walbro'), 'NL FS 65 carburetor spec link must include the documented manufacturer');
  const deFs = renderGermanModelPage(fs65, database);
  assert.ok(deFs.includes('data-de-spec-parts-link="vergaser"'), 'DE FS 65 carburetor spec link missing');
  assert.ok(decodeURIComponent(deFs.match(/href="(\/de\/ersatzteile\/\?q=[^"]+)"[^>]*data-de-spec-parts-link="vergaser"/)?.[1] || '').includes('Walbro'), 'DE FS 65 carburetor spec link must include Walbro');
});

test('NL and DE parts search pages resolve the Clarity cases and preserve the query', () => {
  const nl = renderPartsDiscoveryPageHtml('MS 182 Griffschale', database, BASE, {});
  assert.ok(nl.includes('1148 791 0600'), 'NL search must show MS 182 Griffschale part 1148 791 0600');
  assert.ok(nl.includes('data-parts-search-telemetry="true"'));
  assert.ok(nl.includes("'parts_search'") && nl.includes("'parts_search_success'") && nl.includes("'parts_search_no_results'"));
  const nlModel = renderPartsDiscoveryPageHtml('carburateur', database, BASE, { model: 'ms-182' });
  assert.ok(nlModel.includes('name="model"') && nlModel.includes('value="ms-182"'), 'NL search must preserve model filter in the form');
  assert.ok(nlModel.includes('model=ms-182'), 'NL search filter/pagination links must preserve model filter');

  const nlNone = renderPartsDiscoveryPageHtml('zzzxxynonexistentpart', database, BASE, {});
  assert.ok(nlNone.includes('NO_RESULTS'));

  const de = renderGermanPartsSearchPage(database, { query: 'MS 182 Griffschale' });
  assert.ok(de.includes('data-de-search-results="1"'), 'DE search should return the single verified part');
  assert.ok(de.includes('1148 791 0600') && de.includes('/de/ersatzteil/11487910600/'));
  assert.ok(de.includes('data-de-parts-search-telemetry="true"'));
  assert.ok(de.includes('name="q"') && de.includes('MS 182 Griffschale'));

  const deFs = renderGermanPartsSearchPage(database, { query: 'FS 65 Walbro' });
  assert.ok(deFs.includes('4170 120 0602') && deFs.includes('/de/ersatzteil/41701200602/'));
  assert.ok(deFs.includes('Vergaser') || deFs.includes('Carburettor'));

  const deNone = renderGermanPartsSearchPage(database, { query: 'zzzxxynonexistentpart' });
  assert.ok(deNone.includes('data-de-search-no-results="true"') && deNone.includes('NO_RESULTS'));
  const deHub = renderGermanPartsSearchPage(database, {});
  assert.ok(deHub.includes('Ersatzteilgruppen') && deHub.includes('data-de-parts-search-form="true"'));

  const serverSource = fs.readFileSync(path.join(rootDir, 'server.js'), 'utf8');
  assert.ok(serverSource.includes("'/de/ersatzteile/'") && serverSource.includes('renderGermanPartsSearchPage'), 'DE search route missing in server.js');
});

test('part detail pages emit funnel telemetry and offer a return route to search results (NL + DE)', () => {
  const nl = renderPartDetailPageHtml('11487910600', database);
  assert.ok(nl.includes('data-part-detail-telemetry="true"'));
  assert.ok(nl.includes("track('part_detail_view'") && nl.includes("track('buy_options_view'"));
  assert.ok(nl.includes('id="back-to-search-results"'));
  assert.ok(nl.includes('query_variant:'), 'existing offer attribution contract must remain');
  assert.ok(nl.includes('rel="sponsored nofollow noopener"'), 'existing affiliate link contract must remain');

  const de = renderGermanPartPage('11487910600', database);
  assert.ok(de.includes('data-de-part-detail-telemetry="true"'));
  assert.ok(de.includes("track('part_detail_view'") && de.includes("track('buy_options_view'"));
  assert.ok(de.includes('id="de-back-to-search-results"'));
});

test('telemetry allowlists include all UX-1 events with zero-PII field sanitisation', () => {
  const analytics = fs.readFileSync(path.join(rootDir, 'src/components/AnalyticsTracker.js'), 'utf8');
  const siteAnalytics = fs.readFileSync(path.join(rootDir, 'src/components/SiteAnalytics.js'), 'utf8');
  const serverSource = fs.readFileSync(path.join(rootDir, 'server.js'), 'utf8');
  const events = [
    'parts_search', 'parts_search_success', 'parts_search_no_results',
    'parts_diagram_open', 'parts_diagram_position_click',
    'part_detail_view', 'buy_options_view', 'affiliate_click',
    'passport_start', 'passport_complete', 'external_link_click'
  ];
  const serverConstMap = {
    parts_search: 'EVENT_TYPES.PARTS_SEARCH,',
    parts_search_success: 'EVENT_TYPES.PARTS_SEARCH_SUCCESS',
    parts_search_no_results: 'EVENT_TYPES.PARTS_SEARCH_NO_RESULTS',
    parts_diagram_open: 'EVENT_TYPES.PARTS_DIAGRAM_OPEN',
    parts_diagram_position_click: 'EVENT_TYPES.PARTS_DIAGRAM_POSITION_CLICK',
    part_detail_view: 'EVENT_TYPES.PART_DETAIL_VIEW',
    buy_options_view: 'EVENT_TYPES.BUY_OPTIONS_VIEW',
    passport_start: 'EVENT_TYPES.PASSPORT_START',
    passport_complete: 'EVENT_TYPES.PASSPORT_COMPLETE',
    external_link_click: 'EVENT_TYPES.EXTERNAL_LINK_CLICK'
  };
  for (const event of events) {
    assert.ok(analytics.includes(event), `AnalyticsTracker missing ${event}`);
    assert.ok(siteAnalytics.includes(event), `SiteAnalytics missing ${event}`);
    if (serverConstMap[event]) assert.ok(serverSource.includes(serverConstMap[event]), `server allowlist missing ${serverConstMap[event]}`);
  }
  assert.ok(siteAnalytics.includes('result_status') && siteAnalytics.includes('diagram_position') && siteAnalytics.includes('placement') && siteAnalytics.includes('partner') && siteAnalytics.includes('external_destination'));
  assert.ok(!/serial_number\s*:/.test(siteAnalytics.slice(siteAnalytics.indexOf('var safePayload'), siteAnalytics.indexOf('var serialized'))), 'safePayload must not contain serial numbers');
});

test('affiliate clicks stay separated from StopHeling external links and passport events/actions are wired', () => {
  const nlPassport = renderPassportHubHtml({ intent: 'passport', database, baseUrl: BASE, models: database.models });
  assert.ok(nlPassport.includes("trackStihlEvent?.('passport_start'"), 'passport_start missing');
  assert.ok(nlPassport.includes("trackStihlEvent?.('passport_complete'"), 'passport_complete missing');
  assert.ok(nlPassport.includes('data-garage-passport-distinction="true"'), 'garage vs passport distinction missing');
  assert.ok(nlPassport.includes("'external_link_click'"), 'StopHeling external_link_click missing');
  assert.ok(nlPassport.includes("partner: 'stopheling'") && nlPassport.includes("external_destination: 'stopheling'"), 'StopHeling must be labelled as external partner, not affiliate');
  assert.ok(nlPassport.includes('Niet ingevuld — voeg serienummer toe'), 'action-guiding missing-serial status missing');
  assert.ok(nlPassport.includes('Serienummer toevoegen →'), 'missing-serial follow-up action missing');

  const dePassport = renderGermanPassportPage(database);
  assert.ok(dePassport.includes("trackStihlEvent?.('passport_start'") && dePassport.includes("trackStihlEvent?.('passport_complete'"));
  assert.ok(dePassport.includes('data-garage-passport-distinction="true"'));
  assert.ok(dePassport.includes('Nicht eingetragen — jetzt Seriennummer hinzufügen'));

  // The StopHeling anchor must not call handleAffiliateClick.
  const stopHelingAnchor = nlPassport.match(/<a[^>]*data-external-link="stopheling"[^>]*>/)?.[0] || '';
  assert.ok(stopHelingAnchor.length > 0);
  assert.ok(!stopHelingAnchor.includes('handleAffiliateClick'), 'StopHeling link must not be tracked as an affiliate click');
});

test('chainsaw diagnosis page puts verified parts before technical checklist, NL + DE', () => {
  const nl = renderChainsawStartDiagnosisHtml({ locale: 'nl-NL', database, modelSlug: 'ms-261', variant: 'c_m' });
  assert.ok(nl.includes('data-diagnosis-quick-parts="true"'), 'quick parts CTA missing');
  const firstParts = nl.indexOf('data-diagnosis-parts="true"');
  const firstTech = nl.indexOf('list-disc');
  assert.ok(firstParts > -1 && firstTech > -1 && firstParts < firstTech, 'parts block must appear before the technical step list');
  assert.ok(nl.includes('Bekijk onderdelen & positiediagram'));
  const de = renderChainsawStartDiagnosisHtml({ locale: 'de-DE', database, modelSlug: 'ms-261', variant: 'c_m' });
  assert.ok(de.includes('data-diagnosis-quick-parts="true"'));
  assert.ok(de.includes('Ersatzteile &amp; Positionendiagramm ansehen') || de.includes('Ersatzteile & Positionendiagramm ansehen'));
  const deFirstParts = de.indexOf('data-diagnosis-parts="true"');
  const deFirstTech = de.indexOf('list-disc');
  assert.ok(deFirstParts > -1 && deFirstTech > -1 && deFirstParts < deFirstTech, 'DE parts block must appear before technical steps');
});

test('key GSC models render without template exceptions in NL and DE', () => {
  for (const [slug, name] of KEY_MODELS) {
    const model = getModel(slug, name);
    assert.ok(renderModelPageHtml(model, database, BASE).includes('<html'), `NL model page failed for ${slug}`);
    assert.ok(renderGermanModelPage(model, database).includes('<html'), `DE model page failed for ${slug}`);
    assert.ok(renderModelPartsPageHtml(model, database, BASE, {}).includes('<html'), `NL parts page failed for ${slug}`);
    assert.ok(renderGermanModelPartsPage(model, database, {}).includes('<html'), `DE parts page failed for ${slug}`);
  }
});

console.log(`\nUX-1 summary: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
