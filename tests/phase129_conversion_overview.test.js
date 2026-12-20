import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  SCHEMA_VERSION,
  buildConversionOverview,
  runCli
} from '../scripts/phase129_conversion_overview.mjs';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST_DIR, '..');
const SUMMARY_PATH = path.join(ROOT, 'output/phase129/analytics_summary_before.json');
const AMAZON_REPORT_PATH = path.join(ROOT, 'reports/phase106_operational_status.json');
const SCRIPT_PATH = path.join(ROOT, 'scripts/phase129_conversion_overview.mjs');

const summary = JSON.parse(fs.readFileSync(SUMMARY_PATH, 'utf8'));
const amazonReport = JSON.parse(fs.readFileSync(AMAZON_REPORT_PATH, 'utf8'));

function build(overrides = {}) {
  return buildConversionOverview({
    summary,
    amazonReport,
    summaryPath: 'output/phase129/analytics_summary_before.json',
    amazonReportPath: 'reports/phase106_operational_status.json',
    ...overrides
  });
}

function assertNoNonFiniteValues(value, trail = '$') {
  if (typeof value === 'number') {
    assert.ok(Number.isFinite(value), `${trail} must be finite`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertNoNonFiniteValues(entry, `${trail}[${index}]`));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      assertNoNonFiniteValues(entry, `${trail}.${key}`);
    }
  }
}

test('Phase 129 conversion overview — schema, provenance and snapshot context are stable', () => {
  const overview = build();
  assert.equal(overview.schema_version, SCHEMA_VERSION);
  assert.equal(overview.phase, '129');
  assert.equal(overview.generated_at, summary.generatedAt);
  assert.deepEqual(overview.provenance.analytics_summary.telemetry_read, summary.telemetry_read);
  assert.equal(overview.provenance.analytics_summary.path, 'output/phase129/analytics_summary_before.json');
  assert.equal(overview.provenance.official_amazon_period.path, 'reports/phase106_operational_status.json');
  assert.equal(overview.provenance.official_ebay.status, 'NOT_AVAILABLE');
  for (const key of ['affiliate_clicks', 'commercial', 'performance', 'limitations', 'definitions']) {
    assert.ok(key in overview, `missing top-level key ${key}`);
  }
  assertNoNonFiniteValues(overview);
});

test('Phase 129 conversion overview — first-party clicks stay diagnostic and match the snapshot', () => {
  const overview = build();
  const firstParty = overview.affiliate_clicks.first_party_diagnostic;
  assert.equal(firstParty.status, 'DIAGNOSTIC_ONLY_NOT_OFFICIAL_CLICK_OR_HUMAN_COUNT');
  assert.match(firstParty.caveat, /not an official marketplace click/i);
  assert.match(firstParty.caveat, /not unique human visitors/i);
  assert.equal(firstParty.historical_snapshot_note.includes('2,878'), true);
  assert.equal(firstParty.all_time.real_affiliate_clicks, summary.totals.real_affiliate_clicks);
  assert.equal(firstParty.all_time.direct_product_clicks, summary.totals.direct_product_clicks);
  assert.equal(firstParty.all_time.search_fallback_clicks, summary.totals.search_link_clicks);
  assert.deepEqual(firstParty.all_time.by_provider, summary.by_time_window.all_time.by_provider);
  assert.equal(firstParty.per_provider_direct_vs_search.status, 'NOT_AVAILABLE_IN_AGGREGATED_SUMMARY');
  for (const windowKey of ['daily_24h', 'weekly_7d', 'window_28d', 'monthly_30d', 'window_90d', 'all_time']) {
    assert.ok(firstParty.windows[windowKey], `missing window ${windowKey}`);
    assert.equal(firstParty.windows[windowKey].real_affiliate_clicks, summary.by_time_window[windowKey].real_affiliate_clicks);
  }
  assert.equal('human_clicks' in overview.affiliate_clicks, false);
});

test('Phase 129 conversion overview — official Amazon 2 Nov–1 Dec report keeps exact figures and derived ratios', () => {
  const overview = build();
  const amazon = overview.commercial.per_marketplace.amazon;
  assert.equal(amazon.data_status, 'PARTIAL_OFFICIAL_DATA_AVAILABLE');
  const report = amazon.reports.find((entry) => entry.report_id === 'amazon_2026-11-02_2026-12-01');
  assert.ok(report);
  assert.deepEqual(report.period, { start: '2026-11-02', end: '2026-12-01', status: 'KNOWN' });
  assert.equal(report.clicks_total, 1913);
  assert.equal(report.ordered_items, 2);
  assert.equal(report.shipped_items, 2);
  assert.equal(report.commission_eur, 3.54);
  assert.equal(report.conversion_ratio_pct, 0.1045);
  assert.equal(report.conversion_ratio_reported_pct, 0.1);
  assert.equal(report.revenue_per_100_clicks_eur, 0.185);
  assert.equal(report.revenue_per_100_visitors_eur, null);
  assert.equal(report.revenue_per_100_visitors_status, 'NOT_MEASURABLE');
  assert.equal(amazon.combined.status, 'NOT_COMBINED');
  assert.equal(amazon.combined.clicks, null);
  assert.equal(amazon.combined.commission_eur, null);
});

test('Phase 129 conversion overview — 17 December Amazon overview stays period-unknown and is never merged', () => {
  const overview = build();
  const amazon = overview.commercial.per_marketplace.amazon;
  assert.equal(amazon.reports.length, 2);
  const report = amazon.reports.find((entry) => entry.report_id === 'amazon_user_overview_2026-12-17');
  assert.ok(report);
  assert.deepEqual(report.period, { start: null, end: null, status: 'UNKNOWN' });
  assert.equal(report.period_status, 'UNKNOWN');
  assert.equal(report.timezone_status, 'UNKNOWN');
  assert.equal(report.clicks_total, 1622);
  assert.equal(report.clicks_by_tag.nl_tag, 1599);
  assert.equal(report.clicks_by_tag.other_or_untagged, null);
  assert.equal(report.ordered_items, 2);
  assert.equal(report.ordered_items_direct, 0);
  assert.equal(report.ordered_items_indirect, 2);
  assert.equal(report.shipped_items, null);
  assert.equal(report.shipped_items_status, 'NOT_PROVIDED_IN_SOURCE');
  assert.equal(report.commission_eur, 3.54);
  assert.equal(report.conversion_ratio_pct, 0.1233);
  assert.equal(report.revenue_per_100_clicks_eur, 0.2182);
  assert.match(report.note, /not proven/i);
  assert.equal(amazon.combined.reason, 'UNKNOWN_REPORTING_PERIOD_AND_POSSIBLE_OVERLAP');
  assert.equal(amazon.combined.clicks, null);
  assert.equal(amazon.combined.ordered_items, null);
});

test('Phase 129 conversion overview — eBay, visitor revenue and model/part attribution expose explicit missing-data statuses', () => {
  const overview = build();
  const ebay = overview.commercial.per_marketplace.ebay;
  assert.equal(ebay.data_status, 'NOT_AVAILABLE');
  assert.equal(ebay.reason, 'NO_OFFICIAL_EPN_EXPORT_IN_WORKSPACE');
  for (const key of ['clicks', 'ordered_items', 'shipped_items', 'commission_eur', 'conversion_ratio_pct', 'revenue_per_100_clicks_eur', 'revenue_per_100_visitors_eur']) {
    assert.equal(ebay[key], null, `${key} must stay null without official eBay data`);
  }

  const comparison = overview.commercial.comparison.amazon_vs_ebay;
  assert.equal(comparison.status, 'NOT_COMPARABLE');
  assert.equal(comparison.conclusion, null);
  assert.match(comparison.note, /No conclusion/i);

  const visitors = overview.commercial.revenue_per_100_visitors;
  assert.equal(visitors.status, 'NOT_MEASURABLE');
  assert.equal(visitors.value_eur, null);
  assert.match(visitors.reason, /NO_ORGANIC_VISITOR_DENOMINATOR/);
  assert.equal(visitors.organic_visitors, null);
  assert.ok(visitors.measurable_alternatives.amazon_revenue_per_100_official_clicks_eur.length >= 2);

  const byModel = overview.performance.by_model;
  assert.equal(byModel.status, 'FIRST_PARTY_DIAGNOSTIC_ONLY');
  assert.equal(byModel.official_data_status, 'NOT_ATTRIBUTABLE');
  assert.equal(byModel.total_rows, summary.by_model_ctr.length);
  assert.equal(byModel.rows.length, summary.by_model_ctr.length);
  assert.ok(byModel.rows.every((row) => row.official_orders === null && row.official_commission_eur === null && row.official_status === 'NOT_ATTRIBUTABLE'));

  const byPart = overview.performance.by_part;
  assert.equal(byPart.status, 'PARTIAL_FIRST_PARTY_DIAGNOSTIC_ONLY');
  assert.equal(byPart.official_data_status, 'NOT_ATTRIBUTABLE');
  assert.equal(byPart.top_parts.length, summary.real_clicks_breakdown.top_parts.length);
  assert.ok(byPart.top_parts.every((row) => row.official_orders === null && row.official_commission_eur === null && row.official_status === 'NOT_ATTRIBUTABLE'));
});

test('Phase 129 conversion overview — missing inputs fail safe with explicit nulls, never fabricated numbers', () => {
  const minimal = {
    schema_version: 'fixture',
    generatedAt: '2026-12-20T00:00:00.000Z',
    totals: {},
    by_time_window: { all_time: {} },
    by_model_ctr: [],
    real_clicks_breakdown: { top_parts: [] },
    confirmed_commissions: { available: false },
    organic_visitors: { data_status: 'NOT_MEASURED_NO_LIVE_ANALYTICS_SESSIONS', organic_visitors: null }
  };
  const overview = buildConversionOverview({
    summary: minimal,
    amazonReport: null,
    amazonOverview: null,
    summaryPath: 'fixture-summary.json'
  });
  assert.equal(overview.affiliate_clicks.first_party_diagnostic.all_time.real_affiliate_clicks, null);
  assert.equal(overview.commercial.per_marketplace.amazon.data_status, 'NOT_AVAILABLE');
  assert.equal(overview.commercial.per_marketplace.amazon.reason, 'NO_OFFICIAL_AMAZON_REPORT_INPUT');
  assert.deepEqual(overview.commercial.per_marketplace.amazon.reports, []);
  assert.equal(overview.commercial.per_marketplace.ebay.data_status, 'NOT_AVAILABLE');
  assert.equal(overview.commercial.revenue_per_100_visitors.status, 'NOT_MEASURABLE');
  assert.equal(overview.performance.by_model.total_rows, 0);
  assert.equal(overview.performance.by_part.top_parts.length, 0);
  assertNoNonFiniteValues(overview);
});

test('Phase 129 conversion overview — repeated runs on the same inputs are byte-identical', () => {
  const first = build();
  const second = build();
  assert.deepEqual(first, second);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase129-conversion-'));
  try {
    const outA = path.join(tmpDir, 'a.json');
    const outB = path.join(tmpDir, 'b.json');
    const run = (out) => spawnSync(process.execPath, [
      SCRIPT_PATH,
      '--summary', 'output/phase129/analytics_summary_before.json',
      '--amazon-report', 'reports/phase106_operational_status.json',
      '--out', out
    ], { cwd: ROOT, encoding: 'utf8' });
    const resultA = run(outA);
    assert.equal(resultA.status, 0, resultA.stderr || resultA.stdout);
    const resultB = run(outB);
    assert.equal(resultB.status, 0, resultB.stderr || resultB.stdout);
    const jsonA = fs.readFileSync(outA, 'utf8');
    const jsonB = fs.readFileSync(outB, 'utf8');
    assert.equal(jsonA, jsonB);
    assert.deepEqual(JSON.parse(jsonA), first);

    const direct = runCli([
      '--summary', 'output/phase129/analytics_summary_before.json',
      '--amazon-report', 'reports/phase106_operational_status.json',
      '--out', outA
    ]);
    assert.deepEqual(direct.overview, first);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
