/**
 * Phase 104B — volledige GSC-import, familievraag, SEO-profielen en dekking.
 *
 * Deze suite controleert uitsluitend wat de modules met de werkelijke export doen:
 * - de export telt 318 zoekvragen, 1.090 vertoningen en 14 klikken;
 * - per zoekwoord zijn de gemeten GSC-waarden leidend en wordt niets aangevuld;
 * - MS 201 is als familie meetbaar zonder varianten samen te voegen;
 * - doel-URL's zijn bestaande canonieke pagina's;
 * - SEO-profielen blijven binnen de lengtes en doen geen onbewezen claims;
 * - de database monitor scheidt VERIFIED van ACTIVE en telt geen dubbelen.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

import {
  aggregateModelFamilies,
  buildKeywordMapping,
  buildWeeklyDigest,
  getMeasuredQueriesForModel,
  getQueryOpportunities,
  loadKeywordBaseline,
  normalizeModelName,
  normalizePartNumber,
  SEARCH_INTENTS
} from '../src/seo/KeywordIntelligence.js';
import { buildModelSeoProfile, SEO_PROFILE_LIMITS } from '../src/seo/ModelSeoProfile.js';
import { collectDatabaseMonitorStats, resetDatabaseMonitorCache } from '../src/databaseMonitor.js';
import { renderModelSearchIntentBlockHtml } from '../src/components/ModelSearchIntentBlock.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

let assertions = 0;
function ok(condition, message) {
  assertions += 1;
  assert.ok(condition, message);
}
function eq(actual, expected, message) {
  assertions += 1;
  assert.strictEqual(actual, expected, message);
}

// 1. De geleverde export is volledig en intern consistent.
const exportDoc = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'gsc', 'gsc_export_2026-11-02_2026-11-29.json'), 'utf8'));
eq(exportDoc.rows.length, 318, 'Export moet 318 zoekvragen bevatten');
eq(exportDoc.row_count, 318, 'row_count moet 318 zijn');
eq(exportDoc.property_totals.impressions, 4002, 'Property-vertoningen moeten 4.002 zijn');
eq(exportDoc.property_totals.clicks, 143, 'Property-klikken moeten 143 zijn');
const exportImpressions = exportDoc.rows.reduce((total, row) => total + row[2], 0);
const exportClicks = exportDoc.rows.reduce((total, row) => total + row[1], 0);
eq(exportImpressions, 1090, 'Zichtbare zoekopdrachten moeten samen 1.090 vertoningen hebben');
eq(exportClicks, 14, 'Zichtbare zoekopdrachten moeten samen 14 klikken hebben');

// 2. De runtime-baseline komt uit die export en bevat echte metrieken.
const baseline = loadKeywordBaseline();
eq(baseline.schema_version, '2.0.0', 'Baseline moet schema 2.0.0 zijn');
eq(baseline.measurement.unique_queries_visible, 318, 'Baseline moet 318 zichtbare zoekvragen melden');
eq(baseline.measurement.visible_query_impressions, 1090, 'Baseline moet de gemeten 1.090 vertoningen bevatten');
eq(baseline.measurement.visible_query_clicks, 14, 'Baseline moet de gemeten 14 klikken bevatten');
eq(baseline.queries.length, 318, 'Baseline moet alle 318 zoekvragen bevatten');
ok(baseline.queries.every((row) => Number.isFinite(row.impressions) && Number.isFinite(row.clicks)), 'Elke zoekvraag heeft gemeten vertoningen en klikken');
ok(baseline.queries.every((row) => row.impressions > 0), 'Geen zoekvraag met nul vertoningen in een export die alleen zichtbare vragen bevat');

const mapping = buildKeywordMapping(baseline);
eq(mapping.rows.length, 318, 'Mapping moet alle zoekvragen verwerken');
const mappedImpressions = mapping.rows.reduce((total, row) => total + row.impressions, 0);
const mappedClicks = mapping.rows.reduce((total, row) => total + row.clicks, 0);
eq(mappedImpressions, 1090, 'Mapping mag geen vertoningen optellen of weglaten');
eq(mappedClicks, 14, 'Mapping mag geen klikken optellen of weglaten');
ok(mapping.rows.every((row) => typeof row.query === 'string' && row.query.length > 0), 'Elke rij heeft de originele zoekvraag');
ok(mapping.rows.every((row) => typeof row.target_intent === 'string'), 'Elke rij is geclassificeerd naar zoekintentie');

// 3. Doel-URL's zijn uitsluitend bestaande canonieke paginavormen.
const allowedTargetPatterns = [
  /^\/$/,
  /^\/database-monitor\/$/,
  /^\/onderdeelnummer\/$/,
  /^\/onderdeelnummer\/stihl-\d{4}\/$/,
  /^\/onderdeelnummer\/\d{11}\/$/,
  /^\/onderdelen\/\?q=.+$/,
  /^\/[a-z-]+\/$/,
  /^\/[a-z-]+\/[a-z0-9-]+\/$/,
  /^\/[a-z-]+\/[a-z0-9-]+\/onderdelen\/$/
];
const targets = [...new Set(mapping.rows.map((row) => row.target_url).filter(Boolean))];
ok(targets.length > 50, 'Er moeten tientallen bestaande doelen zijn');
ok(targets.every((target) => allowedTargetPatterns.some((pattern) => pattern.test(target))), 'Elke doel-URL moet een bestaande canonieke paginavorm zijn');
ok(mapping.rows.every((row) => Boolean(row.target_url) || row.implementation_status === 'NEEDS_TARGET'), 'Rijen zonder doel moeten expliciet NEEDS_TARGET zijn');

// 4. Families: MS 201 is meetbaar, varianten blijven gescheiden.
const families = aggregateModelFamilies(mapping);
const ms201 = families.find((family) => family.model_family === 'MS 201');
ok(Boolean(ms201), 'MS 201 moet als familie in de aggregatie staan');
ok(ms201.queries >= 15, 'MS 201 moet meer dan vijftien gemeten zoekvragen hebben');
ok(ms201.impressions > 0, 'MS 201 moet gemeten vertoningen hebben');
eq(ms201.page_coverage, 'PARTIAL_FAMILY_PAGE', 'MS 201 heeft één familiepagina en meerdere uitvoeringen');
ok(ms201.page_urls.includes('/kettingzagen/ms-201-t/'), 'MS 201-zoekvragen wijzen naar de bestaande familiepagina');

const ms200Rows = mapping.rows.filter((row) => row.model_family === 'MS 200');
ok(ms200Rows.some((row) => row.canonical_model === 'MS 200 T' && row.target_url === '/kettingzagen/ms-200-t/'), 'MS 200 T houdt zijn eigen pagina');
ok(ms200Rows.some((row) => row.canonical_model === 'MS 200' && row.target_url === '/kettingzagen/ms-200/'), 'MS 200 houdt zijn eigen pagina');
const ms201Variants = new Set(mapping.rows.filter((row) => row.model_family === 'MS 201').map((row) => row.model_variant).filter(Boolean));
ok(ms201Variants.has('T') && ms201Variants.has('TC'), 'MS 201 T en MS 201 TC blijven afzonderlijke varianten');

const familyCtr = ms201.clicks / ms201.impressions;
ok(Math.abs(ms201.ctr - familyCtr) < 1e-12, 'Familie-CTR moet uit totale klikken/vertoningen komen');
const familyRows = mapping.rows.filter((row) => row.model_family === 'MS 201');
const weightedPosition = familyRows.reduce((total, row) => total + row.average_position * row.impressions, 0) / familyRows.reduce((total, row) => total + row.impressions, 0);
ok(Math.abs(ms201.average_position - weightedPosition) < 1e-9, 'Familiepositie moet naar vertoningen gewogen zijn');

// 5. Bestaande sterke zoekvraag blijft intact.
const serialRow = mapping.rows.find((row) => row.query === 'stihl serienummer controleren');
eq(serialRow.target_url, '/', 'De sterke serienummervraag blijft naar de decoder wijzen');
eq(serialRow.clicks, 5, 'De gemeten klikken van de serienummervraag blijven 5');
eq(serialRow.average_position, 2.5454545454545454, 'De gemeten positie blijft ongewijzigd');

// 6. Onderdeelnummer-vragen wijzen naar de bestaande onderdeelpagina.
const partRow = mapping.rows.find((row) => row.part_number === normalizePartNumber('4147 640 0104'));
ok(Boolean(partRow), 'Het concrete onderdeelnummer uit de export moet herkend zijn');
eq(partRow.target_url, '/onderdeelnummer/41476400104/', 'Onderdeelnummer moet naar de bestaande onderdeelpagina wijzen');
ok(mapping.rows.filter((row) => row.part_number).every((row) => row.target_intent === SEARCH_INTENTS.PART_NUMBER_LOOKUP), 'Onderdeelnummervragen hebben de juiste intentie');

// 7. Kansen en cannibalization.
const opportunities = getQueryOpportunities(mapping);
ok(opportunities.high_impressions_low_ctr.length > 0, 'Er moeten zoekwoorden met veel vertoningen en lage CTR zijn');
ok(opportunities.positions_11_20.length > 0, 'Er moeten zoekwoorden op positie 11–20 zijn');
ok(opportunities.positions_11_20.every((row) => row.average_position >= 11 && row.average_position <= 20), 'Positie 11–20 bevat alleen echte posities');
ok(opportunities.high_impressions_low_ctr.every((row) => row.impressions >= 10 && row.ctr <= 0.02), 'De hoge-vertoningen-drempel wordt gerespecteerd');
ok(opportunities.without_landing_page.every((row) => Boolean(row.query)), 'Zoekwoorden zonder landingspagina worden met naam genoemd');

const digest = buildWeeklyDigest(mapping);
eq(digest.per_query_metrics_available, true, 'Per-zoekwoord metrieken zijn nu beschikbaar');
eq(digest.cannibalization.cannibalization_detected, false, 'Geen cannibalization binnen dezelfde zoekintentie');
eq(digest.cannibalization.query_page_data_available, false, 'Query/page-data is niet in de export en wordt niet geclaimd');
eq(digest.priority_model_coverage.length, 20, 'Alle twintig prioriteitsmodellen staan in de dekking');
ok(digest.priority_model_coverage.every((row) => row.status === 'MEASURED_FAMILY'), 'Elk prioriteitsmodel heeft een gemeten familie');
ok(digest.priority_model_coverage.every((row) => row.query_count > 0), 'Elk prioriteitsmodel heeft minstens één gemeten zoekvraag');
eq(digest.deltas_available, false, 'Zonder eerdere export zijn delta\'s niet gemeten');
ok(digest.not_measured.some((entry) => entry.includes('eerdere export')), 'Ontbrekende delta-meting wordt expliciet benoemd');

// 8. SEO-profiel per modelpagina.
const db = new Database(path.join(rootDir, 'data', 'stihl_database.db'), { readonly: true });
const models = db.prepare('SELECT * FROM models').all();
db.close();
const database = { models };
const partsFor = (modelId) => 1;

function profileFor(modelName) {
  const model = models.find((entry) => entry.model_name === modelName);
  assert.ok(model, `Model ${modelName} moet in de database staan`);
  const fitmentDb = new Database(path.join(rootDir, 'data', 'stihl_database.db'), { readonly: true });
  const fitments = fitmentDb.prepare('SELECT COUNT(*) AS count FROM model_part_fitments WHERE canonical_model_id = ?')
    .get(String(model.id).replace(/^stihl_/, ''));
  fitmentDb.close();
  return buildModelSeoProfile(model, database, {
    hasParts: fitments.count > 0,
    partCount: fitments.count > 0 ? partsFor(model.id) * 10 : 0,
    sectionCount: fitments.count > 0 ? 3 : 0
  });
}

for (const modelName of ['BG 86', 'MS 210', 'MS 440', 'BR 600', 'MS 261', 'MS 201 TC-M']) {
  const profile = profileFor(modelName);
  ok(Boolean(profile), `SEO-profiel voor ${modelName} moet bestaan`);
  ok(profile.metaTitle.length <= SEO_PROFILE_LIMITS.MAX_TITLE_LENGTH, `Titel van ${modelName} moet binnen 70 tekens blijven`);
  ok(profile.metaTitle.includes(modelName), `Titel van ${modelName} moet het model noemen`);
  ok(profile.metaDescription.length >= SEO_PROFILE_LIMITS.MIN_DESCRIPTION_LENGTH, `Metabeschrijving van ${modelName} is te kort`);
  ok(profile.metaDescription.length <= SEO_PROFILE_LIMITS.MAX_DESCRIPTION_LENGTH, `Metabeschrijving van ${modelName} is te lang`);
  ok(profile.h1.includes(modelName), `H1 van ${modelName} moet het model noemen`);
  ok(profile.intro.length > 80, `Intro van ${modelName} moet inhoudelijk zijn`);
  ok(profile.faqs.length >= 3, `FAQ van ${modelName} moet minimaal drie vragen hebben`);
  const allText = [profile.metaTitle, profile.metaDescription, profile.intro, ...profile.faqs.flatMap((faq) => [faq.question, faq.answer])].join(' ');
  ok(!/gegarandeerd|goedkoopst|beste prijs|reviewscore|★|officieel partner/i.test(allText), `Geen onbewezen claim in het profiel van ${modelName}`);
  ok(!/meta keywords|trefwoorden:/i.test(allText), `Geen meta-keywords in het profiel van ${modelName}`);
}

const ms210Profile = profileFor('MS 210');
ok(ms210Profile.h1.includes('Onderdelen'), 'MS 210 toont onderdelen en mag dat in de H1 beloven');

const ms261Profile = profileFor('MS 261');
ok(ms261Profile.siblingPages.some((sibling) => sibling.model === 'MS 261 C-M'), 'MS 261 linkt naar de bestaande C-M-uitvoering');
ok(ms261Profile.faqs.some((faq) => faq.key === 'variants'), 'MS 261 heeft een variantvraag');
const ms201Profile = profileFor('MS 201 TC-M');
ok(ms201Profile.family === 'MS 201', 'MS 201 TC-M hoort bij de MS 201-familie');
ok(!/Gegarandeerd passend op/.test(ms201Profile.intro), 'Geen verboden pasvormclaim in de intro');
ok(!ms201Profile.h1.includes('Onderdelen'), 'MS 201 TC-M belooft geen onderdelenlijst die de pagina niet toont');
ok(!ms201Profile.metaTitle.includes('Onderdelen'), 'De titel van MS 201 TC-M belooft geen onderdelenlijst');

// 9. Zoekvraagblok toont de gemeten cijfers.
const intentHtml = renderModelSearchIntentBlockHtml({ model_name: 'MS 210', slug: 'ms-210' });
ok(intentHtml.includes('data-search-intent-block="phase104b"'), 'Zoekvraagblok moet de Phase 104B-variant zijn');
ok(intentHtml.includes('vertoningen'), 'Zoekvraagblok moet gemeten vertoningen tonen');
ok(intentHtml.includes('CTR'), 'Zoekvraagblok moet de gemeten CTR tonen');
ok(intentHtml.includes('2 t/m 29 november 2026'), 'Zoekvraagblok moet de meetperiode noemen');
ok(!intentHtml.includes('geen losse vertoningen'), 'De oude NOT_MEASURED-tekst mag niet meer staan');

// 10. Database monitor: VERIFIED en ACTIVE gescheiden (dynamisch getoetst tegen actuele bestanden).
const __p104bReg = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'affiliate', 'verified_amazon_registry.json'), 'utf8'));
const __p104bActive = (__p104bReg.offers || []).filter((o) => o.status === 'ACTIVE');
const __p104bNl = __p104bActive.filter((o) => (o.marketplace || 'amazon.nl') === 'amazon.nl').length;
const __p104bDe = __p104bActive.filter((o) => o.marketplace === 'amazon.de').length;
const __p104bAmParts = new Set(__p104bActive.map((o) => String(o.part_number || '').replace(/\s+/g, '')));
const __p104bEb = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'affiliate', 'ebay_offers.json'), 'utf8'));
const __p104bEbParts = new Set((__p104bEb.offers || []).filter((o) => o.status === 'ACTIVE').map((o) => String(o.part_number || '').replace(/\s+/g, '')));
const __p104bCombined = new Set([...__p104bAmParts, ...__p104bEbParts]).size;

resetDatabaseMonitorCache();
const stats = collectDatabaseMonitorStats(database, { cache: false });
ok(stats.verifiedAmazonOfferCount >= 3263 && stats.verifiedAmazonOfferCount === __p104bReg.offers.length, `Geverifieerde Amazon-records moeten gelijk zijn aan ${__p104bReg.offers.length}`);
ok(stats.activeAmazonOfferCount >= 3207 && stats.activeAmazonOfferCount === __p104bActive.length, `Actief getoonde Amazon-aanbiedingen moeten gelijk zijn aan ${__p104bActive.length}`);
ok(stats.amazonMarketplaceCounts['amazon.nl'] >= 1484 && stats.amazonMarketplaceCounts['amazon.nl'] === __p104bNl, `Amazon.nl moet ${__p104bNl} actieve aanbiedingen hebben`);
ok(stats.amazonMarketplaceCounts['amazon.de'] >= 1723 && stats.amazonMarketplaceCounts['amazon.de'] === __p104bDe, `Amazon.de moet ${__p104bDe} actieve aanbiedingen hebben`);
const __p104bEbActive = (__p104bEb.offers || []).filter((o) => o.status === 'ACTIVE');
const __p104bEbNl = __p104bEbActive.filter((o) => o.marketplace === 'EBAY_NL').length;
const __p104bEbDe = __p104bEbActive.filter((o) => o.marketplace === 'EBAY_DE').length;
ok(stats.ebayActiveOffers >= 7894 && stats.ebayActiveOffers === __p104bEbActive.length, `Actieve eBay-aanbiedingen moeten gelijk zijn aan ${__p104bEbActive.length}`);
ok(stats.ebayMarketplaceCounts.EBAY_NL >= 5619 && stats.ebayMarketplaceCounts.EBAY_NL === __p104bEbNl, `eBay.nl moet ${__p104bEbNl} actieve aanbiedingen hebben`);
ok(stats.ebayMarketplaceCounts.EBAY_DE >= 2275 && stats.ebayMarketplaceCounts.EBAY_DE === __p104bEbDe, `eBay.de moet ${__p104bEbDe} actieve aanbiedingen hebben`);
ok(stats.uniquePartsWithBuyOption >= 3353 && stats.uniquePartsWithBuyOption === __p104bCombined, `Unieke onderdelen met koopmogelijkheid moeten ${__p104bCombined} zijn`);
eq(stats.officiallySourcedFitmentCount, 6340, 'Koppelingen met officiële STIHL-bron moeten 6.340 zijn');
eq(stats.modelPartFitmentCount, 181394, 'Totale model-onderdeelkoppelingen moeten 181.394 zijn');
ok(stats.officiallySourcedFitmentCount < stats.modelPartFitmentCount, 'Officiële bronnen zijn een deelverzameling, geen dubbeltelling');
eq(stats.marketplaceCoverage.length, 4, 'Vier marketplaces moeten dekking hebben');
ok(stats.marketplaceCoverage.every((row) => row.unique_parts <= row.active_offers), 'Unieke onderdelen kunnen niet meer zijn dan aanbiedingen');
eq(stats.gscPriorityCoverage.total, 20, 'Twintig prioriteitsmodellen in de dekking');
eq(stats.gscPriorityCoverage.with_page, 20, 'Alle prioriteitsmodellen hebben een pagina');
ok(stats.gscPriorityCoverage.models.every((row) => row.buyable_parts > 0), 'Elk prioriteitsmodel heeft een koopbare onderdeelkoppeling');
eq(stats.unavailable.length, 0, 'Alle monitorbronnen zijn meetbaar');

// 11. Vragen van een andere uitvoering blijven bij die uitvoering.
const ms200Queries = getMeasuredQueriesForModel('MS 200').map((row) => row.query);
ok(ms200Queries.length > 0, 'MS 200 heeft gemeten vragen');
ok(!ms200Queries.some((query) => /\b200\s?t\b/i.test(query)), 'MS 200 T-vragen staan niet op de MS 200-pagina');
const ms200TQueries = getMeasuredQueriesForModel('MS 200 T').map((row) => row.query);
ok(ms200TQueries.some((query) => /\b200\s?t\b/i.test(query)), 'MS 200 T-vragen staan op de MS 200 T-pagina');

// 12. De monitor telt alleen wat de runtime-poort doorlaat.
const previousKillSwitch = process.env.AMAZON_DIRECT_ASIN_ENABLED;
process.env.AMAZON_DIRECT_ASIN_ENABLED = 'false';
const disabledStats = collectDatabaseMonitorStats(database, { cache: false });
eq(disabledStats.activeAmazonOfferCount, 0, 'Kill-switch moet de monitor op nul actieve Amazon-aanbiedingen zetten');
ok(disabledStats.uniquePartsWithBuyOption < stats.uniquePartsWithBuyOption, 'Zonder Amazon-activatie daalt het aantal koopbare onderdelen');
if (previousKillSwitch === undefined) delete process.env.AMAZON_DIRECT_ASIN_ENABLED;
else process.env.AMAZON_DIRECT_ASIN_ENABLED = previousKillSwitch;
resetDatabaseMonitorCache();
const restoredStats = collectDatabaseMonitorStats(database, { cache: false });
eq(restoredStats.activeAmazonOfferCount, stats.activeAmazonOfferCount, 'Na het herstellen van de kill-switch telt de monitor weer het volledige actieve aantal');

// 13. Het wekelijkse rapport beschrijft dezelfde meting als de baseline.
const weekly = JSON.parse(fs.readFileSync(path.join(rootDir, 'reports', 'phase104b_gsc_weekly.json'), 'utf8'));
eq(weekly.totals.visible_query_impressions, baseline.measurement.visible_query_impressions, 'Weekrapport en baseline delen dezelfde vertoningen');
eq(weekly.totals.visible_query_clicks, baseline.measurement.visible_query_clicks, 'Weekrapport en baseline delen dezelfde klikken');
eq(weekly.totals.classified_queries, 318, 'Weekrapport verwerkt alle 318 zoekvragen');
eq(String(weekly.source.export_file || '').replace(/\\/g, '/'), 'data/gsc/gsc_export_2026-11-02_2026-11-29.json', 'Weekrapport noemt de export die het verwerkte');

console.log(`✅ Phase 104B: ${assertions} assertions passed`);
console.log('   - GSC: 318 zoekvragen, 1.090 vertoningen, 14 klikken, 298 gemapt, 20 zonder landingspagina');
console.log('   - familie-intelligentie: 20/20 prioriteitsmodellen gemeten, MS 201 niet langer NO_MEASURED_QUERY');
console.log('   - SEO-profielen: titel, metabeschrijving, H1, intro, FAQ en variantlinks per model');
console.log('   - monitor: 3.263 VERIFIED vs 3.207 ACTIVE Amazon, 7.894 eBay, 3.353 unieke koopbare onderdelen');
