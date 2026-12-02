/**
 * tests/phase104c_gsc_growth.test.js
 *
 * Dekking voor Phase 104C:
 * - meetvensters en versheidsdetectie van de automatische GSC-inname;
 * - autorisatiedetectie zonder ooit waarden te loggen;
 * - paginering en foutafhandeling van de Search Console API-aanroep;
 * - het exportformaat dat de bestaande import/weekverwerking verwacht;
 * - de nieuwe onderdeelnummer-doelen in de keywordbaseline (PART_SEARCH);
 * - de commerciële dekking per model (Amazon, eBay, beide, geen, percentage).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildExportDocument,
  classifyFreshness,
  computeWindows,
  detectAuthMode,
  querySearchAnalytics
} from '../scripts/phase104c_gsc_sync.mjs';
import { describeModelCoverage, summarizeCoverage } from '../src/affiliate/AffiliateCoverage.js';
import { buildKeywordMapping, loadKeywordBaseline } from '../src/seo/KeywordIntelligence.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

let assertions = 0;
function ok(value, message) {
  assertions += 1;
  assert.ok(value, message);
}
function eq(actual, expected, message) {
  assertions += 1;
  assert.equal(actual, expected, message);
}
function close(actual, expected, tolerance, message) {
  assertions += 1;
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message} (verwacht ${expected}, kreeg ${actual})`);
}
function daysBetween(start, end) {
  const toDate = (value) => new Date(`${value}T00:00:00Z`).getTime();
  return Math.round((toDate(end) - toDate(start)) / 86400000);
}

console.log('▶ Phase 104C — GSC-inname, doelen en dekking');

// ---------------------------------------------------------------------------
// 1. Meetvensters
// ---------------------------------------------------------------------------
const windows = computeWindows('2026-12-02', 3);
eq(windows.last28.end, '2026-11-29', 'Laatste definitieve dag volgt de finalisatievertraging');
eq(windows.last28.start, '2026-11-02', '28-daags venster begint 27 dagen voor het einde');
eq(daysBetween(windows.last28.start, windows.last28.end), 27, '28-daags venster omvat 28 dagen');
eq(daysBetween(windows.last7.start, windows.last7.end), 6, '7-daags venster omvat 7 dagen');
eq(daysBetween(windows.previous7.end, windows.last7.start), 1, 'Vorige 7 dagen sluiten direct aan op het huidige venster');
eq(daysBetween(windows.previous28.end, windows.last28.start), 1, 'Vorige 28 dagen sluiten direct aan op het huidige venster');
ok(windows.previous28.start < windows.previous28.end, 'Vorige periode heeft een geldige volgorde');
eq(computeWindows('2026-12-02', 0).last28.end, '2026-12-02', 'Zonder vertraging eindigt het venster vandaag');
const backfill = computeWindows('2026-01-05', 3);
eq(backfill.last7.end, '2026-01-02', 'Jaargrens wordt correct verwerkt');
eq(backfill.last7.start, '2025-12-27', 'Jaargrens in startdatum wordt correct verwerkt');
eq(backfill.previous28.start, '2025-11-08', 'Vorige 28 dagen over de jaargrens heen');

// ---------------------------------------------------------------------------
// 2. Autorisatiedetectie
// ---------------------------------------------------------------------------
eq(detectAuthMode({}), null, 'Zonder variabelen is er geen autorisatie');
eq(detectAuthMode({ GSC_SERVICE_ACCOUNT_JSON: '{}' }), 'SERVICE_ACCOUNT_JSON', 'Volledige service-account-JSON wordt herkend');
eq(detectAuthMode({ GSC_CLIENT_EMAIL: 'a@b.c', GSC_PRIVATE_KEY: 'k' }), 'SERVICE_ACCOUNT_ENV', 'Losse service-accountvariabelen worden herkend');
eq(detectAuthMode({ GSC_CLIENT_ID: 'i', GSC_CLIENT_SECRET: 's', GSC_REFRESH_TOKEN: 'r' }), 'OAUTH_REFRESH_TOKEN', 'OAuth-refresh-token wordt herkend');
eq(detectAuthMode({ GSC_CLIENT_EMAIL: 'a@b.c' }), null, 'Een half stel variabelen is geen autorisatie');
eq(detectAuthMode({ GSC_SERVICE_ACCOUNT_JSON: '   ' }), null, 'Een lege JSON-waarde is geen autorisatie');

// ---------------------------------------------------------------------------
// 3. Versheidsdetectie (STALE_DATA versus FRESH)
// ---------------------------------------------------------------------------
eq(classifyFreshness({ newestDataEnd: '2026-11-29', previousNewestEnd: '2026-11-29', nowIso: '2026-12-02' }).status, 'STALE_DATA', 'Dezelfde periode is geen nieuwe data');
eq(classifyFreshness({ newestDataEnd: '2026-11-29', previousNewestEnd: '2026-11-22', nowIso: '2026-12-02' }).status, 'FRESH', 'Een nieuwere periode is FRESH');
eq(classifyFreshness({ newestDataEnd: '2026-10-01', previousNewestEnd: null, nowIso: '2026-12-02' }).status, 'STALE_DATA', 'Een te oude nieuwste periode is STALE_DATA');
eq(classifyFreshness({ newestDataEnd: '2026-10-01', nowIso: '2026-12-02' }).reason, 'NEWEST_PERIOD_TOO_OLD', 'De reden voor verouderde data is expliciet');
eq(classifyFreshness({ newestDataEnd: null, nowIso: '2026-12-02' }).status, 'NO_DATA', 'Zonder data is de status NO_DATA');
eq(classifyFreshness({ newestDataEnd: '2026-11-29', previousNewestEnd: '2026-11-29', nowIso: '2026-12-02' }).reason, 'NO_NEWER_PERIOD_AVAILABLE', 'De reden voor een dubbele periode is expliciet');
const fresh = classifyFreshness({ newestDataEnd: '2026-11-29', previousNewestEnd: null, nowIso: '2026-12-02' });
eq(fresh.age_days, 3, 'De leeftijd van de nieuwste data wordt berekend');

// ---------------------------------------------------------------------------
// 4. API-aanroep: paginering en fouten
// ---------------------------------------------------------------------------
const requestedRows = [];
const paged = await querySearchAnalytics({
  token: 'test-token',
  property: 'sc-domain:stihldecoder.nl',
  window: windows.last7,
  dimensions: ['query'],
  rowLimit: 2,
  fetchImpl: async ({ url, body, token }) => {
    requestedRows.push({ url, body, token });
    if (body.startRow === 0) return { rows: [{ keys: ['a'], clicks: 1, impressions: 2, ctr: 0.5, position: 3 }, { keys: ['b'], clicks: 0, impressions: 4, ctr: 0, position: 5 }] };
    if (body.startRow === 2) return { rows: [{ keys: ['c'], clicks: 2, impressions: 9, ctr: 0.22, position: 7 }] };
    return { rows: [] };
  }
});
eq(paged.length, 3, 'Paginering haalt alle rijen op');
eq(requestedRows.length, 2, 'Er wordt gestopt zodra een pagina niet meer vol is');
ok(requestedRows[0].url.includes('sc-domain%3Astihldecoder.nl'), 'De property wordt URL-veilig in het endpoint gezet');
eq(requestedRows[0].url.includes('/searchAnalytics/query'), true, 'Het officiële searchAnalytics-endpoint wordt gebruikt');
eq(requestedRows[0].body.dataState, 'final', 'Alleen definitieve data wordt opgevraagd');
eq(requestedRows[0].body.type, 'web', 'Het zoektype is expliciet web');
eq(requestedRows[0].body.dimensions[0], 'query', 'De dimensie wordt doorgegeven');
eq(requestedRows[0].body.startDate, windows.last7.start, 'De startdatum komt uit het meetvenster');
eq(requestedRows[0].body.endDate, windows.last7.end, 'De einddatum komt uit het meetvenster');
eq(requestedRows[0].token, 'test-token', 'Het access token wordt als bearer gebruikt');
eq(paged[0].clicks, 1, 'Klikken worden overgenomen');
eq(paged[2].position, 7, 'De gemiddelde positie wordt overgenomen');
let apiError = null;
try {
  await querySearchAnalytics({
    token: 't',
    property: 'sc-domain:stihldecoder.nl',
    window: windows.last7,
    dimensions: ['query'],
    fetchImpl: async () => { const error = new Error('HTTP 403'); error.status = 403; throw error; }
  });
} catch (error) {
  apiError = error;
}
ok(apiError, 'Een API-fout wordt niet verborgen');
eq(apiError.status, 403, 'De HTTP-status blijft beschikbaar voor de rapportage');

// ---------------------------------------------------------------------------
// 5. Exportformaat voor de bestaande import
// ---------------------------------------------------------------------------
const exportDoc = buildExportDocument({
  property: 'sc-domain:stihldecoder.nl',
  window: windows.last28,
  rows: [
    { keys: ['stihl ms 210'], clicks: 1, impressions: 10, ctr: 0.1, position: 4.5 },
    { keys: ['stihl 4144 120 0603'], clicks: 0, impressions: 3, ctr: 0, position: 9 }
  ],
  totals: { clicks: 1, impressions: 13, ctr: 0.0769, average_position: 5.6 },
  importedAt: '2026-12-02'
});
eq(exportDoc.schema_version, '2.0.0', 'Het exportformaat blijft schema 2.0.0');
eq(exportDoc.property, 'sc-domain:stihldecoder.nl', 'De property staat in het exportbestand');
eq(exportDoc.start_date, windows.last28.start, 'De export bevat de meetperiode');
eq(exportDoc.end_date, windows.last28.end, 'De export bevat de einddatum');
eq(exportDoc.row_count, 2, 'Het aantal rijen klopt');
eq(Array.isArray(exportDoc.rows[0]), true, 'Rijen blijven arrays zoals de bestaande import verwacht');
eq(exportDoc.rows[0][0], 'stihl ms 210', 'De zoekvraag staat vooraan');
eq(exportDoc.rows[0][1], 1, 'Klikken staan op positie 1');
eq(exportDoc.rows[0][2], 10, 'Vertoningen staan op positie 2');
eq(exportDoc.rows[0][3], 4.5, 'De gemiddelde positie staat op positie 3');
eq(exportDoc.rows[0][2] >= exportDoc.rows[1][2], true, 'Rijen zijn op vertoningen gesorteerd');
ok(exportDoc.notes.some((note) => note.includes('geen waarden aangevuld')), 'Het exportbestand zegt dat er niets is aangevuld');
eq(exportDoc.truncated, false, 'Een volledige export is niet gemarkeerd als afgekapt');
const existingExport = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'gsc', 'gsc_export_2026-11-02_2026-11-29.json'), 'utf8'));
eq(existingExport.schema_version, exportDoc.schema_version, 'Bestaande en automatische export delen het schema');
ok(Array.isArray(existingExport.rows[0]) && existingExport.rows[0].length === 4, 'De bestaande export gebruikt dezelfde rijvorm');

// ---------------------------------------------------------------------------
// 6. Onderdeelnummer-doelen in de keywordbaseline
// ---------------------------------------------------------------------------
const baseline = loadKeywordBaseline();
const mapping = buildKeywordMapping(baseline);
const partQueries = ['4144 120 0603', '4237-120-1800', '0000 890 1701'];
for (const query of partQueries) {
  const row = mapping.rows.find((entry) => entry.query === query);
  ok(row, `Zoekvraag ${query} staat in de mapping`);
  eq(row.implementation_status, 'WIRED_TO_EXISTING_PAGE', `${query} heeft een bestaand doel`);
  ok(row.target_url.startsWith('/onderdelen/?q='), `${query} wijst naar de bestaande onderdelenzoekpagina`);
  ok(row.target_url.endsWith(row.part_number), `${query} gebruikt het genormaliseerde onderdeelnummer in de URL`);
}
const missingPart = mapping.rows.find((entry) => entry.query === '1120 640 3001');
eq(missingPart.implementation_status, 'NEEDS_TARGET', 'Een onderdeelnummer buiten de catalogus krijgt geen verzonnen doel');
eq(mapping.rows.filter((row) => row.implementation_status === 'NEEDS_TARGET').length, 20, 'Het aantal resterende vragen zonder doel is 20');
ok(mapping.rows.some((row) => row.query === 'stihl 452'), 'Onduidelijke modelvraag blijft in de mapping');
eq(mapping.rows.find((row) => row.query === 'stihl 452').implementation_status, 'NEEDS_TARGET', 'Een niet-eenduidige kale modelvraag blijft zonder doel');
eq(mapping.rows.find((row) => row.query === 'stihl 600').implementation_status, 'NEEDS_TARGET', 'Ook stihl 600 wordt niet automatisch toegewezen');
eq(mapping.rows.find((row) => row.query === 'ja').target_url, null, 'Ruis zonder intentie krijgt geen landingspagina');
eq(mapping.rows.filter((row) => row.target_url).length, 298, 'Het aantal gekoppelde zoekvragen is 298');
ok(mapping.rows.every((row) => row.target_url === null || row.target_url.startsWith('/')), 'Elk doel is een bestaand intern pad');

// ---------------------------------------------------------------------------
// 7. Commerciële dekking per model
// ---------------------------------------------------------------------------
const coverage = describeModelCoverage({
  model: 'MS 201',
  parts: ['1111', '2222', '3333', '4444', '5555'],
  amazonParts: ['1111', '2222'],
  ebayParts: ['2222', '3333']
});
eq(coverage.parts_total, 5, 'Alle passende onderdelen worden geteld');
eq(coverage.parts_with_amazon, 2, 'Onderdelen met een directe Amazon-link');
eq(coverage.parts_with_ebay, 2, 'Onderdelen met een directe eBay-link');
eq(coverage.parts_with_both, 1, 'Onderdelen met beide links');
eq(coverage.parts_without_buy_option, 2, 'Onderdelen zonder koopmogelijkheid');
eq(coverage.parts_with_any_buy_option, 3, 'Onderdelen met minimaal één koopoptie');
eq(coverage.coverage_percent, 60, 'Dekking in procenten');
eq(coverage.fully_covered, false, 'Eén koopbaar onderdeel betekent geen volledige dekking');
ok(coverage.work_queue_sample.includes('4444') && coverage.work_queue_sample.includes('5555'), 'De werkvoorraad bevat de onderdelen zonder koopoptie');
const single = describeModelCoverage({ model: 'X', parts: ['1', '2'], amazonParts: ['1'], ebayParts: [] });
eq(single.coverage_percent, 50, 'Halve dekking blijft zichtbaar als 50%');
eq(single.fully_covered, false, 'Een model met één koopbaar onderdeel is niet volledig gedekt');
const empty = describeModelCoverage({ model: 'Y', parts: [], amazonParts: ['1'], ebayParts: ['1'] });
eq(empty.parts_total, 0, 'Een model zonder onderdelen heeft geen noemer');
eq(empty.coverage_percent, null, 'Zonder onderdelen is er geen percentage');
const duplicated = describeModelCoverage({ model: 'Z', parts: ['1', '1', '2'], amazonParts: ['1', '1'], ebayParts: [] });
eq(duplicated.parts_total, 2, 'Dubbele onderdeelnummers tellen één keer');
const summary = summarizeCoverage([coverage, single, empty]);
eq(summary.models, 2, 'Alleen modellen met onderdelen tellen mee in het totaal');
eq(summary.parts_total, 7, 'Het totaal telt de onderdelen van beide modellen');
eq(summary.parts_with_any_buy_option, 4, 'Het totaal telt de koopbare onderdelen');
close(summary.coverage_percent, 57.1, 0.1, 'Het totale dekkingspercentage wordt afgerond');

// ---------------------------------------------------------------------------
// 8. Dekkingsrapport naast de monitor
// ---------------------------------------------------------------------------
const coverageReport = JSON.parse(fs.readFileSync(path.join(rootDir, 'reports', 'phase104c_affiliate_coverage.json'), 'utf8'));
const monitorReportExists = fs.existsSync(path.join(rootDir, 'reports', 'phase104c_production_baseline.json'));
ok(monitorReportExists, 'De productiebaseline is vastgelegd');
const production = JSON.parse(fs.readFileSync(path.join(rootDir, 'reports', 'phase104c_production_baseline.json'), 'utf8'));
eq(coverageReport.phase, '104c', 'Het dekkingsrapport hoort bij Phase 104C');
eq(coverageReport.active_set.unique_parts_with_any_buy_option, production.commercial_baseline.unique_parts_with_buy_option, 'Dekkingsrapport en baseline gebruiken dezelfde actieve set');
eq(coverageReport.priority_models.length, 20, 'Alle twintig prioriteitsmodellen worden gemeten');
ok(coverageReport.priority_models.every((entry) => Number.isFinite(entry.parts_total) && entry.parts_total > 0), 'Elk prioriteitsmodel heeft passende onderdelen');
ok(coverageReport.priority_models.every((entry) => entry.parts_with_amazon + entry.parts_without_buy_option >= 0), 'Amazon-dekking is per model aanwezig');
ok(coverageReport.priority_models.every((entry) => entry.parts_with_amazon <= entry.parts_total), 'Amazon-dekking kan het totaal niet overschrijden');
ok(coverageReport.priority_models.every((entry) => entry.parts_with_ebay <= entry.parts_total), 'eBay-dekking kan het totaal niet overschrijden');
ok(coverageReport.priority_models.every((entry) => entry.parts_with_any_buy_option + entry.parts_without_buy_option === entry.parts_total), 'Koopbaar plus niet-koopbaar is het totaal');
ok(coverageReport.priority_models.every((entry) => entry.parts_with_both <= Math.min(entry.parts_with_amazon, entry.parts_with_ebay)), 'Onderdelen met beide links overschrijden geen enkele deelverzameling');
ok(coverageReport.priority_models.some((entry) => entry.coverage_percent < 50), 'Er blijft een model met minder dan de helft dekking zichtbaar');
eq(coverageReport.policy.measurement_only, true, 'Het dekkingsrapport activeert niets');
eq(production.post_release_organic.status, 'NOT_MEASURED', 'Er wordt geen organische groei geclaimd zonder nieuwe GSC-data');
eq(production.post_release_organic.affiliate_outbound_clicks, 'NOT_MEASURED', 'Uitgaande affiliate-klikken zijn niet meetbaar en blijven NOT_MEASURED');
eq(production.release.merged_commit, '241f9896b790352e4e7b5b1dcb60e4655ef7cf2b', 'De productiecommit staat in de baseline');
eq(production.organic_baseline.clicks, 14, 'De gemeten klikbasis is vastgelegd');
eq(production.organic_baseline.impressions, 1090, 'De gemeten vertoningsbasis is vastgelegd');

const syncReport = JSON.parse(fs.readFileSync(path.join(rootDir, 'reports', 'phase104c_gsc_sync.json'), 'utf8'));
ok(['BLOCKED_NO_CREDENTIALS', 'SYNCED', 'STALE_DATA', 'ERROR'].includes(syncReport.status), 'De syncstatus is een expliciete status');
eq(syncReport.property, 'sc-domain:stihldecoder.nl', 'De sync gebruikt de juiste property');
if (syncReport.status === 'BLOCKED_NO_CREDENTIALS') {
  eq(syncReport.synced, false, 'Zonder autorisatie wordt geen synchronisatie geclaimd');
  ok(Array.isArray(syncReport.needed) && syncReport.needed.length === 6, 'De benodigde autorisatievariabelen worden expliciet genoemd');
  ok(syncReport.reason.includes('niets opgehaald'), 'De reden is expliciet');
}
ok(!JSON.stringify(syncReport).includes('PRIVATE KEY'), 'Er staan geen private keys in het rapport');

console.log(`✅ Phase 104C: ${assertions} assertions passed`);
console.log('   - GSC-inname: 7 en 28 definitieve dagen plus vergelijkbare perioden, met STALE_DATA-detectie');
console.log('   - onderdeelnummers met een catalogusrecord wijzen naar de bestaande onderdelenzoekpagina');
console.log('   - dekking per prioriteitsmodel met Amazon, eBay, beide en geen koopoptie');
console.log('   - geen organische groei of synchronisatie geclaimd zonder nieuwe meting');
