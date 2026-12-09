/**
 * Phase 104 — GEO knowledge, database monitor and GSC keyword intelligence.
 *
 * Deze suite controleert uitsluitend wat de modules echt doen:
 * - ontbrekend bewijs wordt "niet gedocumenteerd", nooit 0;
 * - alleen enkelvoudig bevestigde specificaties worden als feit getoond;
 * - het kennisblok en de categorie-antwoordblok bevatten echte interne links;
 * - de database monitor telt alleen werkelijke bestandsaantallen;
 * - zoekintentie, modelmapping (zonder machines samen te voegen) en
 *   cannibalization-detectie werken op de bevestigde GSC-baseline.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildModelKnowledge, renderModelKnowledgeBlockHtml } from '../src/components/ModelKnowledgeBlock.js';
import { renderModelSearchIntentBlockHtml } from '../src/components/ModelSearchIntentBlock.js';
import { collectDatabaseMonitorStats } from '../src/databaseMonitor.js';
import { renderDatabaseMonitorHtml } from '../src/components/DatabaseMonitorTemplate.js';
import { generateSitemapXml } from '../src/components/SitemapGenerator.js';
import {
  SEARCH_INTENTS,
  buildKeywordMapping,
  buildWeeklyDigest,
  classifySearchIntent,
  detectCannibalization,
  extractModelToken,
  getSearchIntentSignalsForModel,
  loadKeywordBaseline,
  normalizeQueryKey,
  resolveCanonicalModel
} from '../src/seo/KeywordIntelligence.js';

let assertions = 0;
function ok(condition, message) {
  assertions += 1;
  assert.ok(condition, message);
}
function eq(actual, expected, message) {
  assertions += 1;
  assert.strictEqual(actual, expected, message);
}

const baseModel = {
  id: 'stihl_ms_440',
  slug: 'ms-440',
  model_name: 'MS 440',
  category: 'Kettingzaag',
  category_slug: 'kettingzagen',
  series_code: '1128'
};

// 1. Leeg model levert geen blok.
eq(buildModelKnowledge(null, {}), null, 'Leeg model moet null opleveren');
eq(renderModelKnowledgeBlockHtml(null, {}), '', 'Leeg model moet geen HTML opleveren');

// 2. Model zonder bronbewijs: geen verzonnen specificaties, wel eerlijke status.
const noEvidence = buildModelKnowledge(baseModel, { models: [baseModel] });
ok(noEvidence.answer.includes('STIHL MS 440'), 'Antwoord moet het model noemen');
ok(noEvidence.answer.includes('nog geen technische specificatie'), 'Ontbrekend bewijs moet expliciet worden benoemd');
ok(!/\d+(?:[.,]\d+)?\s*cc/.test(noEvidence.answer), 'Geen verzonnen cilinderinhoud in het antwoord');
const productionRow = noEvidence.rows.find((row) => row.key === 'production');
eq(productionRow.value, 'Niet gedocumenteerd in de bronlaag', 'Productieperiode zonder bron is niet gedocumenteerd');
ok(noEvidence.notDocumented.includes('Productieperiode'), 'Ontbrekende productieperiode moet worden geregistreerd');
ok(noEvidence.rows.some((row) => row.key === 'serial' && row.value.includes('serienummer')), 'Serienummeruitleg moet aanwezig zijn');

// 3. Enkelvoudig bevestigde specificaties worden wél getoond.
const verifiedModel = {
  ...baseModel,
  specs_verified: true,
  field_sources: {
    displacement_cc: { value: 70.7, unit: 'cc', status: 'CANONICAL_VERIFIED' },
    power_kw: { value: 3.4, unit: 'kW', status: 'CANONICAL_VERIFIED' },
    weight_kg: { value: 6.4, unit: 'kg', status: 'OFFICIAL_CONFLICTED' }
  }
};
const verifiedKnowledge = buildModelKnowledge(verifiedModel, { models: [verifiedModel] });
ok(verifiedKnowledge.answer.includes('70.7 cc'), 'Bevestigde cilinderinhoud moet in het antwoord staan');
ok(verifiedKnowledge.answer.includes('3.4 kW'), 'Bevestigd vermogen moet in het antwoord staan');
ok(!verifiedKnowledge.answer.includes('6.4 kg'), 'Conflicterend gewicht mag niet als feit worden getoond');
ok(verifiedKnowledge.confirmedSpecs.every((spec) => spec.value.length > 0), 'Bevestigde specs hebben een waarde');

// 4. Onderdelen alleen wanneer ze werkelijk bestaan.
const withParts = buildModelKnowledge(baseModel, { models: [baseModel] }, { hasParts: true, sectionCount: 3, partCount: 12 });
ok(withParts.answer.includes('12 canonieke onderdelen'), 'Onderdelaantal moet uit de echte secties komen');
const partsLink = withParts.links.find((link) => link.href === '/kettingzagen/ms-440/onderdelen/');
ok(Boolean(partsLink), 'Kennisblok moet naar de bestaande onderdelenpagina linken');
ok(withParts.links.some((link) => link.href === '/methodologie/'), 'Kennisblok moet naar de methodologie linken');
ok(withParts.links.some((link) => link.href === '/bronnen/'), 'Kennisblok moet naar het bronnenoverzicht linken');

const html = renderModelKnowledgeBlockHtml(baseModel, { models: [baseModel] }, { hasParts: true, sectionCount: 2, partCount: 7 });
ok(html.includes('data-knowledge-answer="phase104"'), 'Kennisblok moet een machineleesbaar antwoord bevatten');
ok(html.includes('/kettingzagen/ms-440/onderdelen/'), 'Kennisblok moet interne links bevatten');
ok(!/Gegarandeerd passend op/.test(html), 'Geen verboden pasvormclaim');

// 5. Database monitor: alleen werkelijke aantallen.
const __p104Dir = path.dirname(fileURLToPath(import.meta.url));
const realAmazonRecordCount = JSON.parse(
  fs.readFileSync(path.resolve(__p104Dir, '../data/affiliate/verified_amazon_registry.json'), 'utf8')
).offers.length;
const monitorStats = collectDatabaseMonitorStats({ models: [baseModel] }, { cache: false });
eq(monitorStats.canonicalPartCount, 18480, 'Canonieke onderdelen moeten exact 18.480 zijn');
ok(
  monitorStats.verifiedAmazonOfferCount >= 3263 && monitorStats.verifiedAmazonOfferCount === realAmazonRecordCount,
  `Geverifieerde Amazon-records moeten gelijk zijn aan het echte registerbestand (${realAmazonRecordCount})`
);
const realEbayActiveCount = JSON.parse(
  fs.readFileSync(path.resolve(__p104Dir, '../data/affiliate/ebay_offers.json'), 'utf8')
).offers.filter((o) => o && o.status === 'ACTIVE').length;
ok(
  monitorStats.ebayActiveOffers >= 7894 && monitorStats.ebayActiveOffers === realEbayActiveCount,
  `Actieve eBay-aanbiedingen moeten gelijk zijn aan het echte eBay-register (${realEbayActiveCount})`
);
eq(monitorStats.modelPartFitmentCount, 181394, 'Model-onderdeelkoppelingen moeten exact 181.394 zijn');
ok(Number.isFinite(monitorStats.sitemapUrlCount) && monitorStats.sitemapUrlCount >= 800, 'Sitemap moet de structurele URL-set bevatten');
const sitemapXml = generateSitemapXml('https://www.stihldecoder.nl', { models: [baseModel] });
ok(sitemapXml.includes('https://www.stihldecoder.nl/database-monitor/'), 'Database Monitor moet in de sitemap staan');
ok(/^\d{4}-\d{2}-\d{2}$/.test(monitorStats.lastDataUpdate), 'Laatste gegevensupdate moet een echte datum zijn');
eq(Array.isArray(monitorStats.unavailable) ? monitorStats.unavailable.length : 0, 0, 'Alle bronnen moeten meetbaar zijn');

const monitorHtml = renderDatabaseMonitorHtml(monitorStats);
ok(monitorHtml.includes('18.480'), 'Monitor moet het onderdelaantal tonen');
ok(monitorHtml.includes('data-database-monitor-answer="phase104b"'), 'Monitor moet een antwoordblok hebben');
ok(monitorHtml.includes('"@type":"Dataset"'), 'Monitor moet Dataset-schema bevatten');

// 6. Zoekintentie.
eq(normalizeQueryKey('STIHL MS-440'), 'ms-440', 'Normalisatie moet merk en streepjes gelijktrekken');
eq(normalizeQueryKey('stihl  ms    440'), 'ms 440', 'Normalisatie moet witruimte samenvouwen');
eq(classifySearchIntent('stihl serienummer controleren').intent, SEARCH_INTENTS.SERIAL_NUMBER, 'Serienummer-intentie');
eq(classifySearchIntent('waar vind ik het serienummer').intent, SEARCH_INTENTS.SERIAL_NUMBER, 'Serienummervraag-intentie');
eq(classifySearchIntent('stihl onderdelen tekening').intent, SEARCH_INTENTS.PARTS_DIAGRAM, 'Tekening-intentie');
eq(classifySearchIntent('stihl onderdelen catalogus').intent, SEARCH_INTENTS.PARTS_CATALOG, 'Catalogus-intentie');
eq(classifySearchIntent('stihl parts lookup by serial number').intent, SEARCH_INTENTS.SERIAL_NUMBER, 'Serienummer gaat voor parts lookup');
eq(classifySearchIntent('stihl ms 880 technische daten').intent, SEARCH_INTENTS.TECHNICAL_SPECIFICATIONS, 'Specificatie-intentie');
eq(classifySearchIntent('stihl ms 440').intent, SEARCH_INTENTS.MODEL_IDENTIFICATION, 'Modelidentificatie-intentie');
eq(classifySearchIntent('xyz onbekend').intent, SEARCH_INTENTS.UNKNOWN, 'Onduidelijke zoekvraag is UNKNOWN');

// 7. Modelmapping voegt verschillende machines niet samen.
const token200 = extractModelToken('stihl ms200');
eq(token200.model, 'MS 200', 'MS200 moet MS 200 zijn');
const token200t = extractModelToken('stihl ms 200 t');
eq(token200t.model, 'MS 200 T', 'MS 200 T moet een eigen machine blijven');
const baseline = loadKeywordBaseline();
eq(resolveCanonicalModel('stihl ms 200', baseline).model, 'MS 200', 'Basisquery hoort bij MS 200');
eq(resolveCanonicalModel('stihl ms 200 t', baseline).model, 'MS 200 T', 'T-variant hoort bij MS 200 T');
eq(resolveCanonicalModel('stihl ms 201 tc', baseline).model, 'MS 201 TC', 'TC-variant hoort bij MS 201 TC');
eq(resolveCanonicalModel('stihl ms 201', baseline).model, 'MS 201', 'Basisquery hoort bij MS 201');

// 8. Mapping, intenties en cannibalization op de bevestigde baseline.
const mapping = buildKeywordMapping(baseline);
ok(mapping.rows.length > 0, 'Mapping moet rijen bevatten');
ok(mapping.rows.every((row) => row.measurement_start === '2026-11-02' && row.measurement_end === '2026-11-29'), 'Meetperiode moet de bevestigde periode zijn');
ok(mapping.rows.every((row) => !Number.isFinite(row.impressions) || row.impressions >= 0), 'Per-zoekwoord vertoningen mogen nooit negatief zijn');
eq(mapping.rows.reduce((total, row) => total + (row.impressions || 0), 0), 1090, 'Per-zoekwoord vertoningen moeten de gemeten 1.090 zijn');
ok(mapping.rows.every((row) => Boolean(row.query) && Boolean(row.target_intent)), 'Elke rij heeft query en intentie');
ok(mapping.rows.some((row) => row.source === 'GSC_EXPORT'), 'Bron moet de GSC-export zijn');
ok(mapping.rows.some((row) => row.target_url === '/onderdeelnummer/'), 'Cataloguszoekwoorden wijzen naar de onderdelenhub');
ok(mapping.rows.some((row) => row.target_url === '/kettingzagen/ms-440/'), 'MS 440-zoekwoorden wijzen naar de modelpagina');
ok(mapping.rows.some((row) => row.target_url === '/kettingzagen/ms-440/onderdelen/'), 'MS 440-onderdelen wijzen naar de onderdelenpagina');

const digest = buildWeeklyDigest(mapping);
eq(digest.per_query_metrics_available, true, 'Per-zoekwoord metrieken zijn beschikbaar in de volledige export');
eq(digest.totals.baseline_impressions, 4002, 'Baseline-vertoningen moeten 4.002 zijn');
eq(digest.totals.baseline_clicks, 143, 'Baseline-klikken moeten 143 zijn');
eq(digest.totals.observable_queries, 318, 'Baseline moet 318 zichtbare zoekvragen hebben');
ok(digest.not_measured.length > 0, 'Niet-gemeten signalen moeten expliciet worden benoemd');
const p1Coverage = digest.priority_model_coverage.filter((row) => row.tier === 'P1');
eq(p1Coverage.length, 7, 'Zeven P1-modellen moeten in de dekking staan');
eq(digest.cannibalization.query_conflicts.length, 0, 'Geen dubbele zoekvraag naar twee doelen');

// 9. Zoekintentieblok op de modelpagina.
const intentHtml = renderModelSearchIntentBlockHtml({ model_name: 'MS 440', slug: 'ms-440' });
ok(intentHtml.includes('data-search-intent-block="phase104b"'), 'Intentieblok moet aanwezig zijn voor een gemeten model');
ok(intentHtml.includes('zoekopdrachten') && intentHtml.includes('vertoningen'), 'Intentieblok moet gemeten zoekopdrachten en vertoningen benoemen');
eq(renderModelSearchIntentBlockHtml({ model_name: 'MS 9999' }), '', 'Model zonder meting levert geen intentieblok');
const signals = getSearchIntentSignalsForModel('MS 201 TC');
ok(signals.status === 'MEASURED_GSC' && signals.queries.length > 0, 'MS 201 TC heeft gemeten zoekopdrachten');

console.log(`✅ Phase 104: ${assertions} assertions passed`);
console.log('   - kennisblok: bewijs-only, ontbrekend = "niet gedocumenteerd"');
console.log(`   - database monitor: 18.480 onderdelen, ${realAmazonRecordCount} Amazon-records, 7.894 eBay-aanbiedingen`);
console.log('   - GSC: 4.002 vertoningen, 143 klikken, 318 zoekvragen met gemeten per-zoekwoord metrieken');
console.log('   - modelmapping zonder MS 200/MS 200 T of MS 201/MS 201 TC samen te voegen');
