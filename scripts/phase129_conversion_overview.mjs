#!/usr/bin/env node
/**
 * Phase 129 — reproducible affiliate conversion overview.
 *
 * Produces a stable, comparison-ready JSON baseline from explicit input files.
 * It makes no network calls, opens no affiliate links and never fabricates
 * missing official data: absent metrics stay null with an explicit status and
 * reason. First-party telemetry is diagnostic and is never presented as an
 * official human-click, visitor, order or commission count.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

export const SCHEMA_VERSION = 'phase129-conversion-overview-v1';
export const PHASE = '129';

export const DEFAULT_AMAZON_OVERVIEW_17DEC = Object.freeze({
  report_id: 'amazon_user_overview_2026-12-17',
  source_file: 'PHASE128_AFFILIATE_ATTRIBUTION_REVENUE_REPORT.md',
  source_section: 'A.1 (user-provided Amazon overview, 17 December 2026)',
  source_type: 'USER_PROVIDED_AMAZON_OVERVIEW_PERIOD_UNKNOWN',
  supplied_on: '2026-12-17',
  period: null,
  period_status: 'UNKNOWN',
  timezone_status: 'UNKNOWN',
  clicks_total: 1622,
  clicks_nl_tag: 1599,
  ordered_direct: 0,
  ordered_indirect: 2,
  shipped_items: null,
  commission_eur: 3.54,
  currency: 'EUR',
  note: 'Reporting period, timezone and export specification were not supplied. The overview probably repeats a period or cumulative stand with the same 2 orders and EUR 3.54 as 2 Nov–1 Dec 2026, but this is not proven.'
});

const WINDOW_KEYS = ['daily_24h', 'weekly_7d', 'window_28d', 'monthly_30d', 'window_90d', 'all_time'];

function toNumberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function round(value, digits = 4) {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function ratioPercent(numerator, denominator) {
  const n = toNumberOrNull(numerator);
  const d = toNumberOrNull(denominator);
  if (n === null || d === null || d <= 0) return null;
  return round((n / d) * 100, 4);
}

function revenuePer100(commission, clicks) {
  const c = toNumberOrNull(commission);
  const d = toNumberOrNull(clicks);
  if (c === null || d === null || d <= 0) return null;
  return round((c / d) * 100, 4);
}

function displayPath(filePath) {
  if (!filePath) return null;
  const abs = path.isAbsolute(filePath) ? filePath : path.resolve(process.cwd(), filePath);
  const rel = path.relative(ROOT, abs);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return rel.split(path.sep).join('/');
  }
  return String(filePath);
}

function normalizeNumberMap(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  return Object.fromEntries(
    Object.entries(input).map(([key, value]) => [key, toNumberOrNull(value) ?? 0])
  );
}

function buildAmazonPeriodReport(amazonReport, amazonReportPath) {
  const ref = amazonReport?.commercial_reference;
  if (!ref || typeof ref !== 'object') return null;
  const start = ref.period?.start || null;
  const end = ref.period?.end || null;
  if (!start || !end) return null;

  const clicks = toNumberOrNull(ref.clicks);
  const ordered = toNumberOrNull(ref.ordered);
  const shipped = toNumberOrNull(ref.shipped);
  const commission = toNumberOrNull(ref.commission_eur);

  return {
    report_id: `amazon_${start}_${end}`,
    source_file: displayPath(amazonReportPath || 'reports/phase106_operational_status.json'),
    source_type: 'OFFICIAL_AMAZON_ASSOCIATES_DASHBOARD_MANUAL_EXPORT',
    source_generated_at: amazonReport?.generated_at || null,
    period: { start, end, status: 'KNOWN' },
    period_status: 'KNOWN',
    clicks_total: clicks,
    clicks_by_tag: {
      nl_tag: null,
      de_tag: null,
      status: 'NOT_SPLIT_IN_SOURCE'
    },
    ordered_items: ordered,
    shipped_items: shipped,
    shipped_items_status: shipped === null
      ? 'NOT_PROVIDED_IN_SOURCE'
      : 'OFFICIAL_SHIPPED_ITEMS_NOT_CONFIRMED_QUALIFYING_SALES',
    commission_eur: commission,
    currency: ref.currency || 'EUR',
    conversion_ratio_pct: ratioPercent(ordered, clicks),
    conversion_ratio_reported_pct: toNumberOrNull(ref.conversion_percent),
    conversion_ratio_definition: 'official ordered items / official clicks * 100',
    revenue_per_100_clicks_eur: revenuePer100(commission, clicks),
    revenue_per_100_visitors_eur: null,
    revenue_per_100_visitors_status: 'NOT_MEASURABLE',
    revenue_per_100_visitors_reason: 'NO_ORGANIC_VISITOR_DENOMINATOR',
    traffic_attribution: ref.traffic_attribution || 'CROSS_SYSTEM_NOT_ATTRIBUTABLE',
    other_marketplace_status: {
      amazon_de: ref.amazon_de || 'NOT_MEASURED',
      ebay_nl: ref.ebay_nl || 'NOT_MEASURED',
      ebay_de: ref.ebay_de || 'NOT_MEASURED'
    },
    note: ref.note || null
  };
}

function buildAmazonOverview17Dec(overview, overviewPath) {
  if (!overview || typeof overview !== 'object') return null;

  const clicks = toNumberOrNull(overview.clicks_total ?? overview.clicks);
  const nlClicks = toNumberOrNull(overview.clicks_nl_tag);
  const orderedDirect = toNumberOrNull(overview.ordered_direct);
  const orderedIndirect = toNumberOrNull(overview.ordered_indirect);
  const orderedTotal = (orderedDirect !== null || orderedIndirect !== null)
    ? (orderedDirect || 0) + (orderedIndirect || 0)
    : toNumberOrNull(overview.ordered_total ?? overview.ordered);
  const shipped = toNumberOrNull(overview.shipped_items);
  const commission = toNumberOrNull(overview.commission_eur);
  const period = overview.period && typeof overview.period === 'object'
    ? { start: overview.period.start || null, end: overview.period.end || null, status: overview.period.status || 'UNKNOWN' }
    : { start: null, end: null, status: 'UNKNOWN' };
  const periodStatus = overview.period_status || period.status || 'UNKNOWN';

  return {
    report_id: overview.report_id || 'amazon_user_overview_2026-12-17',
    source_file: overviewPath
      ? displayPath(overviewPath)
      : (overview.source_file || 'PHASE128_AFFILIATE_ATTRIBUTION_REVENUE_REPORT.md'),
    source_section: overview.source_section || null,
    source_type: overview.source_type || 'USER_PROVIDED_AMAZON_OVERVIEW_PERIOD_UNKNOWN',
    supplied_on: overview.supplied_on || '2026-12-17',
    period,
    period_status: periodStatus,
    timezone_status: overview.timezone_status || 'UNKNOWN',
    clicks_total: clicks,
    clicks_by_tag: {
      nl_tag: nlClicks,
      other_or_untagged: null,
      status: nlClicks === null ? 'NOT_SPLIT_IN_SOURCE' : 'OTHER_OR_UNTAGGED_NOT_EXPLICIT_IN_SOURCE'
    },
    ordered_items: orderedTotal,
    ordered_items_direct: orderedDirect,
    ordered_items_indirect: orderedIndirect,
    shipped_items: shipped,
    shipped_items_status: shipped === null
      ? 'NOT_PROVIDED_IN_SOURCE'
      : 'OFFICIAL_SHIPPED_ITEMS_NOT_CONFIRMED_QUALIFYING_SALES',
    commission_eur: commission,
    currency: overview.currency || 'EUR',
    conversion_ratio_pct: ratioPercent(orderedTotal, clicks),
    conversion_ratio_nl_tag_pct: ratioPercent(orderedTotal, nlClicks),
    conversion_ratio_definition: 'official ordered items / official clicks * 100',
    revenue_per_100_clicks_eur: revenuePer100(commission, clicks),
    revenue_per_100_nl_tag_clicks_eur: revenuePer100(commission, nlClicks),
    revenue_per_100_visitors_eur: null,
    revenue_per_100_visitors_status: 'NOT_MEASURABLE',
    revenue_per_100_visitors_reason: 'NO_ORGANIC_VISITOR_DENOMINATOR',
    note: overview.note || null
  };
}

function buildFirstPartyClicks(summary) {
  const all = summary?.by_time_window?.all_time || {};
  const totals = summary?.totals || {};
  const windows = {};

  for (const key of WINDOW_KEYS) {
    const w = summary?.by_time_window?.[key];
    if (!w || typeof w !== 'object') {
      windows[key] = { status: 'NOT_AVAILABLE' };
      continue;
    }
    windows[key] = {
      real_events: toNumberOrNull(w.real_events),
      first_party_pageviews: toNumberOrNull(w.total_page_views),
      real_affiliate_clicks: toNumberOrNull(w.real_affiliate_clicks),
      direct_product_clicks: toNumberOrNull(w.direct_product_clicks),
      search_fallback_clicks: toNumberOrNull(w.search_fallback_clicks),
      clicks_per_first_party_pageview_pct: toNumberOrNull(w.ctr_pct),
      by_provider: normalizeNumberMap(w.by_provider),
      by_marketplace: normalizeNumberMap(w.by_marketplace),
      by_site_language: normalizeNumberMap(w.by_site_language),
      by_visitor_country: normalizeNumberMap(w.by_visitor_country)
    };
  }

  return {
    status: 'DIAGNOSTIC_ONLY_NOT_OFFICIAL_CLICK_OR_HUMAN_COUNT',
    caveat: 'First-party outbound click events are diagnostic. They are not an official marketplace click count, not unique human visitors and not sales.',
    historical_snapshot_note: 'The earlier 2,878-click first-party snapshot is historical diagnostics only and must not be presented as independently verified human clicks.',
    all_time: {
      real_affiliate_clicks: toNumberOrNull(totals.real_affiliate_clicks ?? all.real_affiliate_clicks),
      test_affiliate_clicks_excluded: toNumberOrNull(totals.test_affiliate_clicks),
      by_provider: normalizeNumberMap(all.by_provider),
      by_marketplace: normalizeNumberMap(all.by_marketplace),
      direct_product_clicks: toNumberOrNull(totals.direct_product_clicks ?? all.direct_product_clicks),
      search_fallback_clicks: toNumberOrNull(totals.search_link_clicks ?? all.search_fallback_clicks),
      first_party_pageviews: toNumberOrNull(all.total_page_views),
      clicks_per_first_party_pageview_pct: toNumberOrNull(all.ctr_pct),
      by_link_type_raw: summary?.real_clicks_breakdown?.by_link_type || null,
      classification_note: 'Direct versus search fallback uses link_type and product_verified; raw by_link_type can still contain UNKNOWN values.'
    },
    per_provider_direct_vs_search: {
      status: 'NOT_AVAILABLE_IN_AGGREGATED_SUMMARY',
      reason: 'The summary reports provider counts and total direct/search counts, not the provider x link-type cross-table.'
    },
    windows
  };
}

function buildCommercial(summary, amazonReports) {
  const confirmed = summary?.confirmed_commissions || {};
  const organic = summary?.organic_visitors || {};

  const amazon = amazonReports.length > 0
    ? {
        data_status: 'PARTIAL_OFFICIAL_DATA_AVAILABLE',
        reports: amazonReports,
        combined: {
          status: 'NOT_COMBINED',
          reason: amazonReports.some((report) => report.period_status === 'UNKNOWN')
            ? 'UNKNOWN_REPORTING_PERIOD_AND_POSSIBLE_OVERLAP'
            : 'MULTIPLE_REPORTS_USE_SEPARATE_PERIODS',
          clicks: null,
          ordered_items: null,
          shipped_items: null,
          commission_eur: null,
          conversion_ratio_pct: null,
          note: 'Official reports with unknown or separate reporting periods are never added or merged.'
        }
      }
    : {
        data_status: 'NOT_AVAILABLE',
        reason: 'NO_OFFICIAL_AMAZON_REPORT_INPUT',
        reports: [],
        combined: {
          status: 'NOT_COMBINED',
          reason: 'NO_AMAZON_REPORTS',
          clicks: null,
          ordered_items: null,
          shipped_items: null,
          commission_eur: null,
          conversion_ratio_pct: null,
          note: 'No official Amazon report was supplied as input.'
        }
      };

  const ebay = {
    data_status: 'NOT_AVAILABLE',
    reason: 'NO_OFFICIAL_EPN_EXPORT_IN_WORKSPACE',
    clicks: null,
    ordered_items: null,
    shipped_items: null,
    commission_eur: null,
    conversion_ratio_pct: null,
    revenue_per_100_clicks_eur: null,
    revenue_per_100_visitors_eur: null,
    note: 'No official eBay EPN clicks, transactions, shipped items or commissions report is available. No eBay sales figures are inferred from first-party clicks.'
  };

  const amazonMetrics = amazonReports.map((report) => ({
    report_id: report.report_id,
    period_status: report.period_status,
    revenue_per_100_clicks_eur: report.revenue_per_100_clicks_eur
  }));

  return {
    conversion_ratio_definition: 'official ordered items / official clicks * 100, calculated separately per report',
    per_marketplace: { amazon, ebay },
    comparison: {
      amazon_vs_ebay: {
        status: 'NOT_COMPARABLE',
        reason: 'NO_OFFICIAL_EBAY_DATA_AND_AMAZON_PERIODS_NOT_ALIGNED',
        conclusion: null,
        note: 'No conclusion about Amazon versus eBay is drawn. Official order counts are tiny and the available periods do not align.'
      }
    },
    revenue_per_100_visitors: {
      status: 'NOT_MEASURABLE',
      value_eur: null,
      reason: organic.organic_visitors === null || organic.organic_visitors === undefined
        ? 'NO_ORGANIC_VISITOR_DENOMINATOR_AND_NO_IMPORTED_OFFICIAL_COMMISSION_LEDGER'
        : 'NO_MEASURABLE_OFFICIAL_COMMISSION_FOR_VISITOR_WINDOW',
      organic_visitors_data_status: organic.data_status || 'NOT_MEASURED',
      organic_visitors: toNumberOrNull(organic.organic_visitors),
      imported_official_commission_available: Boolean(confirmed.available),
      first_party_pageviews_note: 'First-party pageviews are not organic visitors and are not used as denominator.',
      measurable_alternatives: {
        amazon_revenue_per_100_official_clicks_eur: amazonMetrics,
        note: 'Revenue per 100 official clicks is a click-based ratio, not revenue per visitor.'
      }
    }
  };
}

function buildPerformance(summary) {
  const models = Array.isArray(summary?.by_model_ctr) ? summary.by_model_ctr : [];
  const parts = Array.isArray(summary?.real_clicks_breakdown?.top_parts)
    ? summary.real_clicks_breakdown.top_parts
    : [];

  return {
    by_model: {
      status: 'FIRST_PARTY_DIAGNOSTIC_ONLY',
      official_data_status: 'NOT_ATTRIBUTABLE',
      reason: 'NO_OFFICIAL_SUBID_OR_MODEL_LEVEL_ORDER_REPORT',
      caveat: 'First-party views and clicks are diagnostic. Model labels may have historical variants, clicks per pageview is not conversion, and no orders or commissions are attributable.',
      total_rows: models.length,
      rows: models.map((row) => ({
        model: row?.model ?? null,
        first_party_views: toNumberOrNull(row?.views),
        first_party_clicks: toNumberOrNull(row?.clicks),
        first_party_clicks_per_pageview_pct: toNumberOrNull(row?.ctr_pct),
        official_orders: null,
        official_commission_eur: null,
        official_status: 'NOT_ATTRIBUTABLE'
      }))
    },
    by_part: {
      status: 'PARTIAL_FIRST_PARTY_DIAGNOSTIC_ONLY',
      official_data_status: 'NOT_ATTRIBUTABLE',
      reason: 'ONLY_TOP_15_FIRST_PARTY_PART_CLICK_COUNTS; NO_PAGEVIEW_DENOMINATOR; NO_OFFICIAL_ORDER_OR_COMMISSION_REPORT',
      caveat: 'Part click counts are first-party diagnostics only and do not identify human visitors, orders or commissions.',
      top_parts: parts.map((row) => ({
        part_number: row?.key ?? null,
        first_party_clicks: toNumberOrNull(row?.count),
        official_orders: null,
        official_commission_eur: null,
        official_status: 'NOT_ATTRIBUTABLE'
      }))
    }
  };
}

export function buildConversionOverview({
  summary,
  amazonReport = null,
  amazonOverview = DEFAULT_AMAZON_OVERVIEW_17DEC,
  summaryPath = null,
  amazonReportPath = null,
  amazonOverviewPath = null
} = {}) {
  if (!summary || typeof summary !== 'object') {
    throw new Error('buildConversionOverview requires an analytics summary object');
  }

  const periodReport = buildAmazonPeriodReport(amazonReport, amazonReportPath);
  const overviewReport = buildAmazonOverview17Dec(amazonOverview, amazonOverviewPath);
  const amazonReports = [periodReport, overviewReport].filter(Boolean);

  return {
    schema_version: SCHEMA_VERSION,
    phase: PHASE,
    generated_at: summary.generatedAt || null,
    generated_at_note: 'Equals the input analytics snapshot generatedAt so repeated runs on the same inputs are byte-identical.',
    provenance: {
      analytics_summary: {
        path: displayPath(summaryPath),
        schema_version: summary.schema_version || null,
        generated_at: summary.generatedAt || null,
        source: summary.source || null,
        telemetry_read: summary.telemetry_read || null
      },
      official_amazon_period: {
        path: displayPath(amazonReportPath),
        source: amazonReport?.commercial_reference?.source || null,
        report_generated_at: amazonReport?.generated_at || null
      },
      official_amazon_17dec_overview: {
        source_file: overviewReport?.source_file || null,
        source_section: overviewReport?.source_section || null,
        supplied_on: overviewReport?.supplied_on || null,
        period_status: overviewReport?.period_status || 'NOT_PROVIDED'
      },
      official_ebay: {
        status: 'NOT_AVAILABLE',
        reason: 'NO_OFFICIAL_EPN_EXPORT_IN_WORKSPACE'
      }
    },
    definitions: {
      first_party_click: 'Outbound affiliate click event in STIHLDecoder analytics (is_test excluded); diagnostic only, not an official marketplace click or human visitor count.',
      direct_vs_search: 'Direct product clicks versus search fallback clicks, classified from link_type and product_verified.',
      official_click: 'A click reported by Amazon Associates or eBay EPN for an affiliate tag.',
      official_order: 'An ordered item in an official marketplace report; not a unique buyer.',
      conversion_ratio: 'Official ordered items divided by official clicks for the same report period, times 100.',
      organic_visitor: 'A unique organic search session; not measured by first-party telemetry.',
      revenue_per_100_visitors: 'Official commission divided by measurable organic visitors, times 100.'
    },
    affiliate_clicks: {
      first_party_diagnostic: buildFirstPartyClicks(summary),
      official_per_marketplace: {
        amazon: {
          data_status: amazonReports.length > 0 ? 'PARTIAL_OFFICIAL_DATA_AVAILABLE' : 'NOT_AVAILABLE',
          reports: amazonReports.map((report) => ({
            report_id: report.report_id,
            period: report.period,
            period_status: report.period_status,
            clicks_total: report.clicks_total,
            clicks_by_tag: report.clicks_by_tag
          }))
        },
        ebay: {
          data_status: 'NOT_AVAILABLE',
          reason: 'NO_OFFICIAL_EPN_EXPORT_IN_WORKSPACE',
          clicks_total: null
        }
      }
    },
    commercial: buildCommercial(summary, amazonReports),
    performance: buildPerformance(summary),
    limitations: [
      'First-party telemetry measures outbound clicks and pageviews; it is not an official human-visitor, order or commission count.',
      'The 17 December 2026 Amazon overview has no reporting period. It is not proven to cover only 17 December and is never merged with the 2 Nov–1 Dec 2026 report.',
      'No official eBay EPN export is present; eBay clicks, orders, shipped items, commissions and conversion are NOT_AVAILABLE.',
      'No organic visitor denominator is available; revenue per 100 visitors is NOT_MEASURABLE.',
      'No official model-level or part-level order/commission report is available; per-model and per-part performance is first-party diagnostic only.',
      'Official order counts are tiny (two ordered items per Amazon report); no conclusion about Amazon versus eBay performance is drawn.'
    ]
  };
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const eq = token.indexOf('=');
    if (eq > 0) {
      args[token.slice(2, eq)] = token.slice(eq + 1);
    } else {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        args[token.slice(2)] = next;
        i += 1;
      } else {
        args[token.slice(2)] = true;
      }
    }
  }
  return args;
}

function readJsonFile(filePath) {
  const abs = path.isAbsolute(filePath) ? filePath : path.resolve(process.cwd(), filePath);
  return JSON.parse(fs.readFileSync(abs, 'utf8'));
}

export function runCli(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const summaryPath = args.summary || 'output/phase129/analytics_summary_before.json';
  const amazonReportPath = args['amazon-report'] || 'reports/phase106_operational_status.json';
  const amazonOverviewPath = args['amazon-overview'] || null;
  const outPath = args.out || 'output/phase129/conversion_overview_before.json';

  const summary = readJsonFile(summaryPath);
  const amazonReport = readJsonFile(amazonReportPath);
  const amazonOverview = amazonOverviewPath
    ? readJsonFile(amazonOverviewPath)
    : DEFAULT_AMAZON_OVERVIEW_17DEC;

  const overview = buildConversionOverview({
    summary,
    amazonReport,
    amazonOverview,
    summaryPath,
    amazonReportPath,
    amazonOverviewPath
  });

  const outAbs = path.isAbsolute(outPath) ? outPath : path.resolve(process.cwd(), outPath);
  fs.mkdirSync(path.dirname(outAbs), { recursive: true });
  fs.writeFileSync(outAbs, `${JSON.stringify(overview, null, 2)}\n`, 'utf8');
  return { overview, outPath: outAbs };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : null;
if (invokedPath && invokedPath === __filename) {
  const { outPath } = runCli();
  console.log(`Phase 129 conversion overview written to ${displayPath(outPath)}`);
}
