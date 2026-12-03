/**
 * tests/phase105_affiliate_revenue.test.js
 *
 * Dekking voor Phase 105:
 * - click-integriteit: automatische browsers, crawlers, verborgen pagina's,
 *   dubbele klikken en ontbrekende consent worden nooit commerciële klikken;
 * - het lezen van een officiële Amazon Associates-export (kolommen, getallen,
 *   marketplace per tracking-ID, onbekende tags);
 * - conversie, commissie per klik en commissie per artikel uit gemeten tellers;
 * - de verkeersreconciliatie tussen Amazon-klikken en Google-organisch;
 * - activation-first prioritering zonder activatie;
 * - eerlijke marketplace-gereedheid (geen toegang claimen zonder bewijs).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CLICK_INTEGRITY,
  classifyAffiliateClick,
  detectAutomatedClient,
  summarizeOutboundClicks
} from '../src/analytics/AffiliateClickIntegrity.js';
import {
  computeConversionMetrics,
  parseAssociatesCsv,
  parseMarketplaceNumber,
  summarizeAssociatesReport
} from '../src/analytics/AmazonAssociatesReport.js';
import { buildCommercialPerformance } from '../src/analytics/CommercialPerformance.js';
import { PHASE105_START_ORDER, rankActivationPriorities } from '../src/analytics/ActivationPriority.js';
import { classifyEbayAccess, describeCreatorsReadiness, PARTNERSHIP_STATUS } from '../src/affiliate/PartnershipReadiness.js';
import { WHITELISTED_METADATA_KEYS } from '../src/components/AnalyticsTracker.js';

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

console.log('▶ Phase 105 — affiliate-omzet, klikintegriteit en gereedheid');

// ---------------------------------------------------------------------------
// 1. Click-integriteit
// ---------------------------------------------------------------------------
eq(classifyAffiliateClick({ consent: 'granted' }).classification, CLICK_INTEGRITY.HUMAN_OUTBOUND_CLICK, 'Consent + mens is een commerciële klik');
eq(classifyAffiliateClick({ consent: 'granted' }).commercial, true, 'Commerciële klik is commercieel');
eq(classifyAffiliateClick({ consent: null }).classification, CLICK_INTEGRITY.NO_CONSENT, 'Zonder consent geen meting');
eq(classifyAffiliateClick({ consent: 'granted', webdriver: true }).classification, CLICK_INTEGRITY.AUTOMATED_BROWSER, 'WebDriver is automatisch verkeer');
eq(classifyAffiliateClick({ consent: 'granted', webdriver: true }).trackable, false, 'WebDriver wordt niet gemeten als klik');
eq(classifyAffiliateClick({ consent: 'granted', userAgent: 'Mozilla/5.0 HeadlessChrome/120' }).classification, CLICK_INTEGRITY.AUTOMATION_USER_AGENT, 'HeadlessChrome is automatisch verkeer');
eq(classifyAffiliateClick({ consent: 'granted', userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1)' }).classification, CLICK_INTEGRITY.CRAWLER, 'Googlebot is een crawler');
eq(classifyAffiliateClick({ consent: 'granted', visibilityState: 'hidden' }).classification, CLICK_INTEGRITY.PREFETCH_OR_PRERENDER, 'Verborgen pagina is prefetch/prerender');
eq(classifyAffiliateClick({ consent: 'granted', duplicate: true }).classification, CLICK_INTEGRITY.DUPLICATE_CLICK, 'Dubbele klik wordt samengevoegd');
eq(classifyAffiliateClick({ consent: null, webdriver: true }).classification, CLICK_INTEGRITY.NO_CONSENT, 'Consent gaat voor automatiseringsdetectie');

eq(detectAutomatedClient({ userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/120' }).automated, false, 'Normale desktopbrowser is niet automatisch');
eq(detectAutomatedClient({ webdriver: true, visibilityState: 'hidden' }).reasons.length, 2, 'Meerdere automatiseringsredenen worden gemeld');

const storedEvents = [
  { event_type: 'affiliate_click', is_test: 1, metadata_json: JSON.stringify({ marketplace: 'amazon.nl' }) },
  { event_type: 'affiliate_click', is_test: 0, metadata_json: JSON.stringify({ marketplace: 'amazon.nl', provider: 'amazon', part_number: '00004007000', placement: 'verified_product_card', device_type: 'mobile' }) },
  { event_type: 'affiliate_click', is_test: 0, metadata_json: JSON.stringify({ marketplace: 'amazon.de', provider: 'amazon', part_number: '00004007001', automation_reason: 'WEBDRIVER_FLAG' }) },
  { event_type: 'ebay_verified_product_click', is_test: 0, metadata_json: JSON.stringify({ marketplace: 'ebay.nl', provider: 'ebay', part_number: '11231201613' }) },
  { event_type: 'page_view', is_test: 0, metadata_json: '{}' }
];
const outbound = summarizeOutboundClicks(storedEvents);
eq(outbound.outbound_clicks, 2, 'Alleen echte bezoekersklikken tellen');
eq(outbound.excluded.test_or_automated, 2, 'Test- en automatiseringsklikken worden uitgesloten');
eq(outbound.unique_parts_clicked, 2, 'Unieke geklikte onderdelen worden geteld');
eq(outbound.by_marketplace.length, 2, 'Klikken worden per marketplace gegroepeerd');
eq(outbound.by_marketplace.find((entry) => entry.key === 'amazon.nl').count, 1, 'Amazon.nl heeft één commerciële klik');
eq(outbound.data_status, 'MEASURED_FROM_STORED_EVENTS', 'Datastatus is expliciet');
eq(summarizeOutboundClicks([]).data_status, 'NO_EVENTS_AVAILABLE', 'Zonder events is de status expliciet leeg');

// ---------------------------------------------------------------------------
// 2. Officiële Associates-export lezen (fixture, geen echte verkoopcijfers)
// ---------------------------------------------------------------------------
eq(parseMarketplaceNumber('1.913'), 1913, 'Punt-duizendtal wordt als duizendtal gelezen');
eq(parseMarketplaceNumber('3,54'), 3.54, 'Komma-decimalen worden gelezen');
eq(parseMarketplaceNumber('€ 1.234,56'), 1234.56, 'Valutasymbool en duizendtal worden gestript');
eq(parseMarketplaceNumber('1,234.56'), 1234.56, 'Engelse notatie wordt gelezen');
eq(parseMarketplaceNumber(''), null, 'Leeg getal is null, geen 0');
eq(parseMarketplaceNumber('geen getal'), null, 'Niet-numeriek is null');

const fixtureCsv = [
  'Datum;Klikken;Besteld;Verzonden;Commissie;Tracking-ID',
  '2026-11-02;120;1;1;€ 1,77;srihldecoder2-21',
  '2026-11-03;80;0;0;€ 0,00;srihldecode00-21',
  '2026-11-04;5;0;0;€ 0,00;onbekende-tag-21'
].join('\n');
const parsed = parseAssociatesCsv(fixtureCsv);
eq(parsed.status, 'PARSED', 'Fixture-export wordt gelezen');
eq(parsed.rows.length, 3, 'Alle datarijen worden gelezen');
eq(parsed.rows[0].clicks, 120, 'Klikken worden per rij gelezen');
eq(parsed.rows[0].commission, 1.77, 'Commissie wordt per rij gelezen');

const summary = summarizeAssociatesReport(parsed.rows);
eq(summary.data_status, 'MEASURED_OFFICIAL_MARKETPLACE_REPORT', 'Samenvatting is een officiële meting');
eq(summary.totals.clicks, 205, 'Klikken worden opgeteld');
eq(summary.totals.ordered, 1, 'Besteld wordt opgeteld');
eq(summary.totals.shipped, 1, 'Verzonden wordt opgeteld');
close(summary.totals.commission, 1.77, 0.001, 'Commissie wordt opgeteld');
eq(summary.by_marketplace.length, 2, 'Twee bekende marketplaces');
eq(summary.by_marketplace.find((entry) => entry.marketplace === 'amazon.nl').clicks, 120, 'Amazon.nl krijgt de NL-tag');
eq(summary.by_marketplace.find((entry) => entry.marketplace === 'amazon.de').clicks, 80, 'Amazon.de krijgt de DE-tag');
eq(summary.unmapped_tracking_ids.length, 1, 'Onbekende tag wordt apart gehouden');
eq(summary.unmapped_tracking_ids[0], 'onbekende-tag-21', 'Onbekende tag wordt niet aan een marketplace toegeschreven');
eq(summary.period.start, '2026-11-02', 'Periode-start wordt gemeten');
eq(summary.period.end, '2026-11-04', 'Periode-eind wordt gemeten');

const missingColumns = parseAssociatesCsv('Datum;Klikken\n2026-11-02;1');
eq(missingColumns.status, 'MISSING_COLUMNS', 'Ontbrekende kolommen zijn een expliciete status');
eq(missingColumns.missing.includes('commission'), true, 'Ontbrekende commissiekolom wordt gemeld');
eq(parseAssociatesCsv('').status, 'EMPTY', 'Lege export is EMPTY');

// ---------------------------------------------------------------------------
// 3. Conversie uit gemeten tellers (baseline Amazon NL)
// ---------------------------------------------------------------------------
const baseline = JSON.parse(fs.readFileSync(path.join(rootDir, 'reports', 'phase105_commercial_baseline.json'), 'utf8'));
eq(baseline.marketplace, 'amazon.nl', 'Baseline is Amazon.nl');
eq(baseline.totals.clicks, 1913, 'Baseline: 1.913 klikken');
eq(baseline.totals.ordered, 2, 'Baseline: 2 besteld');
eq(baseline.totals.shipped, 2, 'Baseline: 2 verzonden');
close(baseline.totals.commission, 3.54, 0.001, 'Baseline: €3,54 commissie');
eq(baseline.other_marketplaces['amazon.de'], 'NOT_MEASURED', 'Amazon.de blijft NOT_MEASURED');
eq(baseline.other_marketplaces['ebay.nl'], 'NOT_MEASURED', 'eBay.nl blijft NOT_MEASURED');

const baselineMetrics = computeConversionMetrics({ clicks: 1913, ordered: 2, shipped: 2, commission: 3.54 });
eq(baselineMetrics.status, 'MEASURED', 'Conversie is meetbaar');
close(baselineMetrics.ordered_conversion_percent, 0.1045, 0.0001, 'Conversie is 2/1913');
close(baselineMetrics.commission_per_click, 0.001851, 0.000001, 'Commissie per klik is €0,001851');
close(baselineMetrics.commission_per_ordered_item, 1.77, 0.001, 'Commissie per artikel is €1,77');
eq(baselineMetrics.commission_per_shipped_item, 1.77, 'Commissie per verzonden artikel is €1,77');
eq(computeConversionMetrics({ clicks: 0, ordered: 0, shipped: 0, commission: 0 }).status, 'NOT_COMPUTABLE', 'Nul klikken geeft geen percentage');
eq(computeConversionMetrics({}).commission_per_click, null, 'Ontbrekende tellers geven null');

// ---------------------------------------------------------------------------
// 4. Verkeersreconciliatie
// ---------------------------------------------------------------------------
const associates = {
  data_status: 'MEASURED_OFFICIAL_MARKETPLACE_REPORT',
  period: baseline.period,
  totals: { clicks: 1913, ordered: 2, shipped: 2, commission: 3.54 },
  conversion: baselineMetrics,
  by_marketplace: [],
  unmapped_tracking_ids: []
};
const performance = buildCommercialPerformance({
  associates,
  outbound,
  organic: { clicks: 143, impressions: 4002 },
  coverage: { active_set: { canonical_parts: 18480, amazon_active: 3207, ebay_active: 7894, unique_parts_with_any_buy_option: 3353 }, priority_totals: { coverage_percent: 67.2 } },
  baseline: { source: baseline.source, marketplace: baseline.marketplace, period: baseline.period, totals: baseline.totals },
  environment: 'TEST'
});
eq(performance.monetization.registered_clicks, 1913, 'Marketplaceklikken komen uit de officiële rapportage');
eq(performance.monetization.data_status, 'MEASURED_OFFICIAL_MARKETPLACE_REPORT', 'Monetisatie is officieel gemeten');
eq(performance.traffic_reconciliation.data_status, 'CROSS_SYSTEM_NOT_ATTRIBUTABLE', 'Verschillende meetsystemen worden niet aan elkaar toegekend');
eq(performance.traffic_reconciliation.amazon_registered_clicks, 1913, 'Marketplaceklikken blijven apart gerapporteerd');
eq(performance.traffic_reconciliation.google_organic_clicks, 143, 'GSC-klikken blijven apart gerapporteerd');
eq(performance.traffic_reconciliation.google_organic_share_percent, null, 'Er wordt geen Google-organisch aandeel geclaimd');
eq(performance.traffic_reconciliation.other_sources_share_percent, null, 'Er wordt geen aandeel voor overige bronnen geclaimd');
eq(performance.traffic_reconciliation.other_sources_status, 'NOT_OBSERVABLE', 'Overige bronnen zijn niet toe te schrijven');
eq(performance.traffic_reconciliation.unattributable_categories.length, 4, 'Vier niet-observeerbare categorieën worden benoemd');
eq(performance.first_party_outbound_clicks.outbound_clicks, 2, 'Eigen klikmeting staat los van de marketplace');
eq(buildCommercialPerformance({}).monetization.data_status, 'NOT_MEASURED', 'Zonder export wordt niets geclaimd');

// ---------------------------------------------------------------------------
// 5. Activation-first prioritering (meten, niet activeren)
// ---------------------------------------------------------------------------
const models = [
  { model: 'MS 201', parts_total: 303, parts_without_buy_option: 225, coverage_percent: 25.7, work_queue_sample: ['00004007000', '00004007001'] },
  { model: 'MS 440', parts_total: 277, parts_without_buy_option: 40, coverage_percent: 85.6, work_queue_sample: ['00004007001', '00004007002'] },
  { model: 'MS 390', parts_total: 213, parts_without_buy_option: 21, coverage_percent: 90.1, work_queue_sample: ['00004007003'] }
];
const demand = {
  priority_model_coverage: [
    { model: 'MS 201', impressions: 58, query_count: 22 },
    { model: 'MS 440', impressions: 110, query_count: 9 },
    { model: 'MS 390', impressions: 12, query_count: 3 }
  ]
};
const priorities = rankActivationPriorities({ models, demand });
eq(priorities.measured_ranking[0].model, 'MS 201', 'Grootste gemeten gat maal vraag staat vooraan');
eq(priorities.measured_ranking[0].opportunity_score, 13050, 'Score is ontbrekende onderdelen maal vertoningen');
eq(priorities.measured_ranking[2].model, 'MS 390', 'Kleinste kans staat achteraan');
eq(priorities.part_work_queue.length, 4, 'Werkvoorraad is gededupliceerd');
eq(priorities.part_work_queue[0].part_number, '00004007000', 'Werkvoorraad begint bij het hoogst geprioriteerde model');
eq(priorities.part_work_queue[1].part_number, '00004007001', 'Werkvoorraad volgt de modelrangorde');
eq(priorities.part_work_queue[2].part_number, '00004007002', 'Reeds geplaatste onderdelen worden niet herhaald');
eq(priorities.activation.status, 'NOT_EXECUTED', 'Er is niets geactiveerd');
eq(priorities.activation.reason, 'NO_MARKETPLACE_ACCESS', 'De reden is expliciet');
eq(priorities.policy.gates_unchanged, true, 'Poorten blijven ongewijzigd');
eq(PHASE105_START_ORDER[0], 'MS 201', 'De gevraagde startvolgorde begint bij de MS 201-familie');
eq(priorities.measured_ranking.filter((entry) => entry.in_requested_start_order).length, 2, 'Startvolgorde wordt als eigenschap gerapporteerd');

// ---------------------------------------------------------------------------
// 6. Marketplace-gereedheid
// ---------------------------------------------------------------------------
eq(classifyEbayAccess({ enabled: false }).status, PARTNERSHIP_STATUS.NOT_ENABLED, 'Uitgeschakelde eBay is NOT_ENABLED');
eq(classifyEbayAccess({ enabled: true, ready: false, missing: ['EBAY_CLIENT_ID'] }).status, PARTNERSHIP_STATUS.BLOCKED_NO_CREDENTIALS, 'Ontbrekende credentials blokkeren');
eq(classifyEbayAccess({ enabled: true, ready: true, httpStatus: 200 }).status, PARTNERSHIP_STATUS.ACCESS_OK, 'HTTP 200 is bewezen toegang');
eq(classifyEbayAccess({ enabled: true, ready: true, httpStatus: 401 }).status, PARTNERSHIP_STATUS.INVALID_CREDENTIALS, 'HTTP 401 is ongeldige auth');
eq(classifyEbayAccess({ enabled: true, ready: true, httpStatus: 403 }).status, PARTNERSHIP_STATUS.ACCESS_FORBIDDEN, 'HTTP 403 is een toegangsprobleem');
eq(classifyEbayAccess({ enabled: true, ready: true, httpStatus: 429 }).status, PARTNERSHIP_STATUS.QUOTA_LIMITED, 'HTTP 429 is een quotumprobleem');
eq(classifyEbayAccess({ enabled: true, ready: true, authError: 'OAuth HTTP 403' }).status, PARTNERSHIP_STATUS.ACCESS_FORBIDDEN, '403 uit de client wordt herkend');

const creators = describeCreatorsReadiness({
  preflightNl: { status: { code: 'MISSING_ENV', missingEnvKeys: ['AMAZON_CREATORS_CLIENT_ID'] } },
  preflightDe: { status: { code: 'MISSING_ENV', missingEnvKeys: ['AMAZON_CREATORS_CLIENT_ID'] } },
  eligibility: { eligible: false, salesCount: 2, salesRequired: 3, salesRemaining: 1, reason: 'Onvoldoende kwalificerende verkopen.' }
});
eq(creators.status, PARTNERSHIP_STATUS.BLOCKED_NO_CREDENTIALS, 'Creators zonder credentials is geblokkeerd');
eq(creators.eligibility.eligible, false, 'Eligibility volgt de gemeten verkopen');
eq(creators.eligibility.artificial_purchases_used, false, 'Er zijn geen kunstmatige aankopen gebruikt');
eq(describeCreatorsReadiness({ preflightNl: { status: 'READY' }, preflightDe: { status: 'READY' } }).status, PARTNERSHIP_STATUS.READY_NOT_PROBED, 'Preflight is geen bewezen toegang');

// ---------------------------------------------------------------------------
// 7. Metadatabescherming en clientwaarschuwingen
// ---------------------------------------------------------------------------
ok(WHITELISTED_METADATA_KEYS.includes('offer_reference'), 'eBay-itemreferentie is whitelisted');
ok(WHITELISTED_METADATA_KEYS.includes('automation_reason'), 'Automatiseringsreden is whitelisted');
ok(!WHITELISTED_METADATA_KEYS.includes('ip'), 'IP-adressen zijn niet whitelisted');
ok(!WHITELISTED_METADATA_KEYS.includes('email'), 'E-mailadressen zijn niet whitelisted');

for (const template of ['PartDetailPageTemplate.js', 'ModelPartsPageTemplate.js']) {
  const source = fs.readFileSync(path.join(rootDir, 'src', 'components', template), 'utf8');
  ok(source.includes('WEBDRIVER_FLAG'), `${template} markeert WebDriver-verkeer`);
  ok(source.includes('automation_reason'), `${template} registreert de automatiseringsreden`);
  ok(source.includes('offer_reference'), `${template} registreert de marketplace-referentie`);
  ok(source.includes('is_test: isTest ? 1 : 0'), `${template} houdt de testmarkering`);
  if (template === 'PartDetailPageTemplate.js') {
    ok(source.includes("'ORIGINAL' : 'AFTERMARKET'"), 'Onderdeelpagina registreert origineel/aftermarket');
  }
}

console.log(`\n✅ Phase 105 — ${assertions} asserties geslaagd`);
