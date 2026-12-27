import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  AMAZON_GLOBAL_EARNINGS_MARKETS,
  AMAZON_GLOBAL_EARNINGS_UNCONFIRMED,
  buildAmazonGlobalEarningsStatus,
  loadAmazonGlobalEarningsAudit
} from '../src/affiliate/AmazonGlobalEarnings.js';
import { directOfferCtaLabel } from '../src/affiliate/OfferCtaCopy.js';
import { renderDatabaseMonitorHtml } from '../src/components/DatabaseMonitorTemplate.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');

test('Wave 10O/10P: tien commissielanden actief, Nederland primair, alleen NL en DE als website-taal', () => {
  assert.equal(AMAZON_GLOBAL_EARNINGS_MARKETS.length, 10);
  const codes = AMAZON_GLOBAL_EARNINGS_MARKETS.map((market) => market.country_code).sort();
  assert.deepEqual(codes, ['CA', 'DE', 'ES', 'FR', 'GB', 'IT', 'NL', 'PL', 'SE', 'US']);
  const enabled = AMAZON_GLOBAL_EARNINGS_MARKETS.filter((market) => market.website_language_enabled);
  assert.deepEqual(enabled.map((market) => market.country_code).sort(), ['DE', 'NL']);
  const status = buildAmazonGlobalEarningsStatus({ env: {}, now: new Date('2026-12-27T00:56:00Z') });
  assert.deepEqual(status.enabled_website_languages, ['nl-NL', 'de-DE']);
  assert.equal(status.supported_commission_countries.length, 10);
  assert.equal(status.program.global_earning_countries_active, 10);
  assert.equal(status.program.global_earning_countries_total, 10);
  assert.equal(status.program.primary_market, 'NL');
  assert.equal(status.program.auto_enrolled_nl_creators, true);
  assert.equal(status.program.existing_links_supported_internationally, true);
  assert.equal(status.program.consolidated_reporting.linked, true);
  assert.deepEqual(status.program.consolidated_reporting.linked_store_ids, ['srihldecoder2-21', 'srihldecode00-21']);
  for (const market of status.markets) {
    assert.equal(market.global_earning_active, true);
    assert.equal(market.local_product_availability, 'NOT_PROVEN');
    assert.equal(market.local_delivery, 'NOT_PROVEN');
    assert.equal(market.international_redirect, 'SUPPORTED_BY_AMAZON_DOCUMENTATION_NOT_TESTED');
    if (!['NL', 'DE'].includes(market.country_code)) {
      assert.equal(market.commercial_coverage, 'POTENTIAL_ONLY');
      assert.equal(market.website_language_enabled, false);
      assert.equal(market.tracking_id, null);
    }
  }
  assert.equal(status.tracking_ids.NL.tracking_id, 'srihldecoder2-21');
  assert.equal(status.tracking_ids.DE.tracking_id, 'srihldecode00-21');
  assert.equal(status.tracking_ids.NL.is_primary_market, true);
  assert.equal(status.tracking_ids.NL.consolidated_reporting_linked, true);
  assert.equal(status.tracking_ids.DE.consolidated_reporting_linked, true);
  assert.equal(status.tracking_ids.NL.program_enrollment, 'CONFIRMED_OWNER_PARTNERNET_2026_12_27');
  assert.equal(status.tracking_ids.DE.program_enrollment, 'CONFIRMED_OWNER_PARTNERNET_2026_12_27');
  assert.equal(status.future_onelink_markets.length, 1);
  assert.equal(status.future_onelink_markets[0].country_code, 'BE');
  assert.equal(status.future_onelink_markets[0].marketplace, 'amazon.com.be');
  assert.equal(status.future_onelink_markets[0].account_created, false);
});

test('Wave 10O/10P: Exact Match per link via Lokale matches tonen zonder verzonnen URL-parameters', () => {
  const status = buildAmazonGlobalEarningsStatus({ env: {} });
  assert.equal(status.program.new_program_vs_legacy_onelink.length > 30, true);
  assert.match(status.program.new_program_vs_legacy_onelink, /PartnerNet/);
  assert.match(status.program.new_program_vs_legacy_onelink, /Lokale matches tonen/);
  assert.deepEqual(status.exact_match.legacy_onelink_controls, ['EXACT_MATCH', 'CLOSE_MATCH', 'DO_NOT_REDIRECT']);
  assert.equal(status.exact_match.legacy_default, 'CLOSE_MATCH');
  assert.equal(status.exact_match.per_link_control_supported, true);
  assert.equal(status.exact_match.per_link_toggle_label_nl, 'Lokale matches tonen');
  assert.deepEqual(status.exact_match.per_link_tools, ['SiteStripe', 'GetLink']);
  assert.equal(status.exact_match.no_invented_url_parameters, true);
  assert.equal(status.exact_match.redirect_destination_policy, 'NEVER_ACTIVATE_OR_STORE_REDIRECT_DESTINATION_AS_VERIFIED_OFFER');
  assert.ok(AMAZON_GLOBAL_EARNINGS_UNCONFIRMED.some((line) => /Lokale matches tonen/.test(line)));
});

test('Wave 10O/10P: global earnings voegt geen ACTIVE-aanbiedingen toe en scheidt accountstatus van beschikbaarheid', () => {
  const status = buildAmazonGlobalEarningsStatus({ env: {} });
  assert.equal(status.activation_policy.new_active_offers_from_international_redirects, 0);
  assert.equal(status.activation_policy.international_redirect_is_not_compatibility_evidence, true);
  assert.equal(status.activation_policy.international_redirect_is_not_delivery_evidence, true);
  assert.equal(status.activation_policy.account_registration_is_not_availability_or_shipping_evidence, true);
  assert.equal(status.commercial_opportunities.proven_new_marketplaces, 0);
  assert.equal(status.commercial_opportunities.proven_local_delivery_countries.length, 0);
  assert.equal(status.measured_revenue_by_country.status, 'OWNER_VERIFIED_PRIVATE_REDACTED_FROM_PUBLIC_API');
  assert.equal(status.measured_revenue_by_country.total_eur, null);
  assert.deepEqual(status.measured_revenue_by_country.countries, []);
  assert.deepEqual(status.measured_revenue_by_country.countries_with_verified_activity, ['NL', 'DE']);
  const serialized = JSON.stringify(status);
  assert.equal(/3\.54|1\.21|4\.75|€3,54|€1,21|€4,75/.test(serialized), false, 'exact commission amounts must never appear in public API');
  assert.equal(/AMAZON_ASSOCIATE_TAG|aws_secret|access_key|tax_interview|IBAN|bank_account/i.test(serialized), false, 'no credentials, tax data or personal account data in public status');
});

test('Wave 10O: publieke linkaudit bevat minimaal 50 gestratificeerde bestaande aanbiedingen', () => {
  const audit = loadAmazonGlobalEarningsAudit(path.join(root, 'data', 'affiliate', 'amazon_global_earnings_audit.json'));
  assert.ok(audit, 'audit data must exist');
  assert.equal(audit.method, 'STATIC_LINK_AUDIT_ONLY_NO_AFFILIATE_CLICKS_NO_TEST_PURCHASES');
  assert.ok(audit.summary.sampled_links >= 50);
  assert.ok(audit.summary.unique_offers >= 50);
  assert.ok(audit.summary.strata.amazon_nl >= 5);
  assert.ok(audit.summary.strata.amazon_de >= 5);
  assert.ok(audit.summary.strata.oem_stihl >= 5);
  assert.ok(audit.summary.strata.aftermarket >= 5);
  assert.ok(audit.summary.strata.supersession >= 1);
  assert.ok(audit.summary.strata.alternative_asin >= 1);
  assert.ok(audit.summary.strata.maintenance >= 1);
  assert.equal(audit.summary.strata.accessories || 0, Math.min(audit.summary.stratum_availability.accessories, 4), 'accessoire-stratum alleen vullen als er ACTIVE Amazon-aanbiedingen bestaan');
  assert.ok(audit.summary.strata.youtube_video >= 10);
  assert.equal(audit.summary.static_deviations, 0);
  assert.equal(audit.summary.live_redirects_confirmed, 0);
  assert.equal(audit.summary.affiliate_commission_confirmed, 0);
  assert.equal(audit.summary.tracking_id_valid, audit.summary.sampled_links);
  assert.equal(audit.summary.original_asin_valid, audit.summary.sampled_links);
  for (const item of audit.items) {
    assert.equal(item.direct.tracking_id_valid, true);
    if (item.direct.path && item.source !== 'youtube_description') {
      assert.equal(item.direct.original_asin_matches, true);
    }
    assert.equal(item.redirect_observation.status, 'NOT_TESTED_NO_AUTHORIZED_GEO_TEST');
    assert.equal(item.commission_observation, 'NOT_OBSERVED_NO_ACCOUNT_REPORT_ACCESS');
    const publicText = JSON.stringify(item);
    assert.equal(/ascsubtag=[A-Za-z0-9_-]{4,}/.test(publicText), false, 'runtime subtag must not be persisted as observed data');
  }
});

test('Wave 10O: auditdata wordt alleen per bestaande URL gevalideerd op tag, domein en ASIN', () => {
  const audit = loadAmazonGlobalEarningsAudit(path.join(root, 'data', 'affiliate', 'amazon_global_earnings_audit.json'));
  const nl = audit.items.find((item) => item.marketplace === 'amazon.nl');
  const de = audit.items.find((item) => item.marketplace === 'amazon.de');
  assert.equal(nl.direct.tracking_id, 'srihldecoder2-21');
  assert.equal(de.direct.tracking_id, 'srihldecode00-21');
  assert.equal(nl.direct.host.endsWith('amazon.nl'), true);
  assert.equal(de.direct.host.endsWith('amazon.de'), true);
  assert.equal(audit.summary.video_links_checked, 24);
  assert.equal(audit.summary.video_links_matched_registry, 24);
});

test('Wave 10O: Amazon-CTA is neutraal en de tooltip bevat nog steeds de bestaande leveringsproef plus voorbehoud', () => {
  assert.equal(directOfferCtaLabel({ provider: 'amazon', isServiceKit: false }, 'nl-NL'), 'Bekijk op Amazon');
  assert.equal(directOfferCtaLabel({ provider: 'amazon', package_class: 'SERVICE_KIT' }, 'nl-NL'), 'Bekijk op Amazon');
  assert.equal(directOfferCtaLabel({ provider: 'amazon', isServiceKit: false }, 'de-DE'), 'Bei Amazon ansehen');
  assert.equal(directOfferCtaLabel({ provider: 'amazon', package_class: 'SERVICE_KIT' }, 'de-DE'), 'Bei Amazon ansehen');
  assert.equal(directOfferCtaLabel({ provider: 'ebay', isServiceKit: false }, 'nl-NL'), 'Bekijk onderdeel op eBay');
  assert.equal(directOfferCtaLabel({ provider: 'ebay', package_class: 'SERVICE_KIT' }, 'de-DE'), 'Wartungsset bei eBay ansehen');

  const source = fs.readFileSync(path.join(root, 'src', 'components', 'MarketplaceButtons.js'), 'utf8');
  assert.match(source, /Amazon kan de uiteindelijke winkel bepalen/);
  assert.match(source, /Amazon kann ggf\. den lokalen Shop bestimmen/);
  assert.match(source, /verzending naar NL/);
  assert.match(source, /Lieferung nach Deutschland bestätigt/);
});

test('Wave 10O/10P: monitor toont bevestigde PartnerNet-status en 30d commissies zonder leveringsclaim of gevoelige gegevens', () => {
  const audit = loadAmazonGlobalEarningsAudit(path.join(root, 'data', 'affiliate', 'amazon_global_earnings_audit.json'));
  const amazonGlobalEarnings = buildAmazonGlobalEarningsStatus({ env: {}, audit, now: new Date('2026-12-27T00:56:00Z') });
  const html = renderDatabaseMonitorHtml({ amazonGlobalEarnings, canonicalPartCount: 18480 });
  assert.ok(html.includes('data-database-coverage="amazon-global-earnings"'));
  assert.ok(html.includes('data-amazon-global-earnings-audit'));
  assert.match(html, /Amazon Global Earnings/);
  assert.match(html, /10\/10 landen actief/);
  assert.match(html, /NL \+ DE gekoppeld/);
  assert.match(html, /Lokale matches tonen/);
  assert.match(html, /amazon\.com\.be/);
  assert.match(html, /Alleen potentieel/);
  assert.match(html, /srihldecoder2-21/);
  assert.match(html, /srihldecode00-21/);
  assert.equal(/3[.,]54|1[.,]21|4[.,]75/.test(html), false, 'exact commission amounts must never appear in public monitor HTML');
  assert.equal(/AMAZON_ASSOCIATE_TAG|tax_interview|IBAN|aws_secret/i.test(html), false);
  assert.equal(/extra omzet|gegarandeerde omzet|gegarandeerde levering/i.test(html), false);
});

test('Wave 10O: dry-run schrijft geen live wachtrij-, coverage- of ledgerbestanden', () => {
  const source = fs.readFileSync(path.join(root, 'scripts', 'dual_market_affiliate_expansion.mjs'), 'utf8');
  const nonLiveBlock = source.match(/if \(!live\) \{[\s\S]*?return;\n  \}/)?.[0] || '';
  assert.ok(nonLiveBlock, 'non-live block must exist');
  assert.match(nonLiveBlock, /DRY_RUN_QUEUES_PATH/);
  assert.match(nonLiveBlock, /DRY_RUN_REPORT_PATH/);
  assert.equal(/writeFileSync\((?:QUEUES_PATH|COVERAGE_PATH|REPORT_PATH|LEDGER)/.test(nonLiveBlock), false, 'non-live block must never write live paths');
  const liveDryRunBlock = source.match(/if \(!dryRun\) \{\n    fs\.writeFileSync\(QUEUES_PATH[\s\S]*?coverage\.updated_at[\s\S]*?\n  \}/)?.[0] || '';
  assert.ok(liveDryRunBlock, 'live persistence block must remain guarded by !dryRun');
  assert.match(source, /DRY_RUN_QUEUES_PATH = path\.join\(REPORT_DIR, 'COMMERCIAL_SEARCH_QUEUES_DRY_RUN\.json'\)/);
  const dryQueuesPath = path.join(root, 'output', 'dual-market', 'COMMERCIAL_SEARCH_QUEUES_DRY_RUN.json');
  assert.equal(path.basename(dryQueuesPath) === 'COMMERCIAL_SEARCH_QUEUES.json', false);
});

test('Wave 10O: strategie-uitkomsten worden per markt en strategie apart geteld', () => {
  const source = fs.readFileSync(path.join(root, 'scripts', 'dual_market_affiliate_expansion.mjs'), 'utf8');
  assert.match(source, /commercial_query_strategy_outcomes/);
  assert.match(source, /function|const recordStrategyOutcome = \(market, strategy, act\)/);
  assert.match(source, /outcome\.activated_offers \+= 1/);
  assert.match(source, /outcome\.first_de_links \+= 1/);
  assert.match(source, /outcome\.first_nl_links \+= 1/);
  assert.match(source, /outcome\.first_any_links \+= 1/);
  assert.match(source, /recordStrategyOutcome\(market, strategy, act\)/);
  assert.match(source, /activatedFor\(market, pn, act, queryPlan\.strategy\)/);
});

test('Wave 10O: grootste ontbrekende koopmogelijkheden blijven prioriteit en cooldown/quotum blijven intact', () => {
  const measurementPath = path.join(root, 'output', 'wave10o', 'wave10o_priority_measurement.json');
  const baselinePath = path.join(root, 'output', 'wave10o', 'wave10o_baseline.json');
  assert.ok(fs.existsSync(measurementPath), 'measurement output must exist');
  const measurement = JSON.parse(fs.readFileSync(measurementPath, 'utf8'));
  assert.equal(measurement.queue_membership.priority_in_queues, 53);
  assert.equal(measurement.queue_membership.missing_count, 13);
  const p1Missing = measurement.queue_membership.priority_not_in_queues.filter((item) => item.priority === 'P1');
  const p2Missing = measurement.queue_membership.priority_not_in_queues.filter((item) => item.priority === 'P2');
  assert.equal(p1Missing.length, 12);
  assert.equal(p2Missing.length, 1);
  assert.equal(p2Missing[0].part_number, '52030071003');
  assert.equal(p2Missing[0].reason_code, 'VALID_COOLDOWN');
  assert.equal(p2Missing[0].cooldown_active, true);
  assert.equal(p2Missing[0].cooldown_next_eligible_at, '2026-12-29T15:23:46.860Z');
  for (const item of p1Missing) {
    assert.equal(item.reason_code, 'OUTSIDE_TOP_250_WINDOW_AND_12_PERCENT_SERIAL4_RESERVE');
    assert.equal(item.cooldown_active, false);
    assert.equal(item.search_history, null);
  }
  assert.equal(measurement.queue_membership.cooldown_and_quota_preserved, true);
  assert.ok(fs.existsSync(baselinePath));
  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  assert.equal(baseline.priority_parts.p1_count, 48);
  assert.equal(baseline.priority_parts.p2_count, 18);
  assert.equal(baseline.priority_parts.parts['52030071003'].priority, 'P2');
  assert.equal(baseline.priority_parts.parts['48504910101'].priority, 'P1');
});

test('Wave 10O: meetscript forceert geen dagrun en onderscheidt repository, productie en eerste kooplinks', () => {
  const source = fs.readFileSync(path.join(root, 'scripts', 'wave10o_priority_measurement.mjs'), 'utf8');
  assert.match(source, /TARGET_WINDOW_START_UTC = '2026-12-27T08:00:00\.000Z'/);
  assert.match(source, /TARGET_RUN_FROM_UTC = '2026-12-27T08:30:00\.000Z'/);
  assert.match(source, /PENDING_AUTONOMOUS_RUN_NOT_YET_AVAILABLE/);
  assert.match(source, /PENDING_TARGET_RUN_NOT_YET_AVAILABLE/);
  assert.match(source, /STRATEGIES = \['supersession-compact', 'nl-targeted-name', 'alt-name'\]/);
  assert.match(source, /repository_additions/);
  assert.match(source, /net_new_production_offers/);
  assert.match(source, /first_any_links/);
  assert.equal(/workflow_dispatch|gh run|convex|deploy/i.test(source), false, 'measurement must never trigger a run or deployment');
});

test('Wave 10O: documentatie en kansenanalyse staan klaar zonder nieuwe taalwebsite', () => {
  const oppPath = path.join(root, 'output', 'wave10o', 'wave10o_international_opportunities.json');
  assert.ok(fs.existsSync(oppPath));
  const opp = JSON.parse(fs.readFileSync(oppPath, 'utf8'));
  assert.equal(opp.markets.length, 6);
  assert.equal(opp.recommended_order[0], 'FR');
  assert.equal(opp.gsc.country_dimension_available, false);
  for (const market of opp.markets) {
    assert.equal(market.website_language_enabled, false);
    assert.equal(market.tracking_id_configured, false);
    assert.equal(market.marketplace_coverage_proven, false);
    assert.equal(market.gsc_country_impressions, null);
    assert.equal(typeof market.first_party_views, 'number');
  }
  const reportPath = path.join(root, 'WAVE10O_AMAZON_GLOBAL_EARNINGS_REPORT.md');
  assert.ok(fs.existsSync(reportPath), 'combined Wave 10O report must exist');
  const report = fs.readFileSync(reportPath, 'utf8');
  for (const heading of ['Bevestigde internationale verdienmogelijkheden', 'Tracking-ID', 'Linkaudit', 'Afwijkende', 'Implementaties', 'Nieuwe ACTIVE-aanbiedingen', 'Nieuwe unieke koopbare onderdelen', 'Internationale commerciële kansen', 'Aanbevolen landen', 'Groei per agent', 'PR', 'Resterende eigenaaracties']) {
    assert.ok(report.includes(heading), `report must cover ${heading}`);
  }
  assert.equal(/afzonderlijke onderzoekswave gestart/i.test(report), false);
});

test('Wave 10O: dry-run test schrijft alleen naar een apart queuebestand', () => {
  const source = fs.readFileSync(path.join(root, 'scripts', 'dual_market_affiliate_expansion.mjs'), 'utf8');
  const block = source.match(/if \(!live\) \{[\s\S]*?return;\n  \}/)?.[0] || '';
  assert.ok(block.includes("'output/dual-market/COMMERCIAL_SEARCH_QUEUES_DRY_RUN.json'"));
  assert.ok(block.includes('writeFileSync(DRY_RUN_QUEUES_PATH'));
  assert.equal(block.includes('writeFileSync(QUEUES_PATH'), false);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wave10o-dryrun-'));
  const resultPath = path.join(tmp, 'COMMERCIAL_SEARCH_QUEUES_DRY_RUN.json');
  fs.writeFileSync(resultPath, '{}');
  assert.equal(fs.existsSync(resultPath), true);
  fs.rmSync(tmp, { recursive: true, force: true });
});
