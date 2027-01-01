/**
 * UX-2 — Commercial performance & behavioural measurement.
 * Reads captured production/GA4/Clarity evidence only. Does not send or
 * simulate affiliate clicks, test purchases or network requests.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'output', 'ux2');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(rootDir, rel), 'utf8'));

const analytics = readJson('output/ux2/analytics_prod_raw.json');
const clarity = readJson('output/ux2/clarity_prod_raw.json');
const clarityConnected = readJson('output/ux2/clarity_connected_evidence.json');
const buyable = readJson('output/ux2/buyable_prod_raw.json');
const coverage = readJson('output/ux2/coverage_prod.json');
let ga4 = null;
try { ga4 = readJson('output/ux2/ga4_evidence.json'); } catch { ga4 = null; }

const DEPLOYS = {
  ux1: '2026-12-31T21:37:34Z',
  ux1b: '2026-12-31T22:26:27Z',
  production_bol: '2027-01-01T17:32:25.112Z'
};
const MEASUREMENT_AT = '2027-01-01T17:34:00Z';
const hoursBetween = (a, b) => Number(((new Date(b) - new Date(a)) / 3600000).toFixed(2));

const latest = clarity.latest || {};
const overview = latest.overview || {};
const traffic = overview.Traffic || {};
const clarityProd = {
  source: 'production /api/database-monitor/clarity-summary.json',
  captured_at: latest.captured_at || clarity.last_success_at,
  window: latest.window || 'rolling_previous_72_hours_utc',
  window_hours: latest.window_hours || 72,
  rolling_window_overlaps_pre_deploy: true,
  sessions_in_window: traffic.totalSessionCount ?? null,
  bot_sessions_in_window: traffic.totalBotSessionCount ?? null,
  unique_users_in_window: traffic.distinctUserCount ?? null,
  dead_click_sessions_pct: overview.DeadClickCount?.sessionsWithMetricPercentage ?? null,
  dead_click_clicks: overview.DeadClickCount?.subTotal ?? null,
  quickback_sessions_pct: overview.QuickbackClick?.sessionsWithMetricPercentage ?? null,
  script_error_sessions_pct: overview.ScriptErrorCount?.sessionsWithMetricPercentage ?? null,
  average_scroll_depth: overview.ScrollDepth?.averageScrollDepth ?? null,
  data_state: latest.data_state || null,
  top_paths: latest.top_paths || null
};

const total = analytics.totals || {};
const win28 = analytics.by_time_window?.window_28d || {};
const win7 = analytics.by_time_window?.weekly_7d || {};
const win24 = analytics.by_time_window?.daily_24h || {};
const confirmed = analytics.confirmed_commissions || {};
const breakdown = analytics.real_clicks_breakdown || {};
const models = Array.isArray(analytics.by_model_ctr) ? analytics.by_model_ctr : [];
const modelsWithEnoughViews = models
  .filter(m => Number(m.views) >= 1000 && Number(m.clicks) > 0)
  .map(m => ({ model: m.model, views: Number(m.views), clicks: Number(m.clicks), ctr_pct: Number(m.ctr_pct) }))
  .sort((a, b) => b.ctr_pct - a.ctr_pct || b.clicks - a.clicks)
  .slice(0, 10);
const topModelsByClicks = [...models]
  .sort((a, b) => Number(b.clicks) - Number(a.clicks))
  .slice(0, 10)
  .map(m => ({ model: m.model, views: Number(m.views), clicks: Number(m.clicks), ctr_pct: m.ctr_pct }));

const ga4Events = ga4?.events_30_dec_2027_01_jan || {};
const ga4Sessions28d = ga4?.period?.recent_28d?.sessions ?? null;
const ga4Sessions3d = ga4?.period?.events_window_30d?.sessions ?? null;
const jan1Sessions = (ga4?.sessions_by_day || []).find(d => d.date === '2027-01-01')?.total ?? null;
const clicks28d = Number(win28.real_affiliate_clicks || 0);
const clicksPer100Sessions28d = ga4Sessions28d ? Number(((clicks28d / ga4Sessions28d) * 100).toFixed(2)) : null;
const searches = Number(ga4Events.parts_search?.events || 0);
const searchSuccess = Number(ga4Events.parts_search_success?.events || 0);
const searchNoResults = Number(ga4Events.parts_search_no_results?.events || 0);
const successRatePct = searches > 0 ? Number(((searchSuccess / searches) * 100).toFixed(2)) : null;
const buyOptionViews = Number(ga4Events.buy_options_view?.events || 0);
const buyOptionsPer100 = ga4Sessions3d !== null ? Number(((buyOptionViews / ga4Sessions3d) * 100).toFixed(2)) : null;

const UX1B_SNAPSHOT_CLICKS = 2904; // first-party snapshot captured 2026-12-31T22:33Z after UX-1B deploy
const currentTotalClicks = Number(total.real_affiliate_clicks || 0);

const metrics = {
  schema_version: 'ux2-conversion-metrics-v1',
  generated_at: new Date().toISOString(),
  measurement_at: MEASUREMENT_AT,
  timeline: {
    ux1_deploy: DEPLOYS.ux1,
    ux1b_deploy: DEPLOYS.ux1b,
    production_bol_deploy: DEPLOYS.production_bol,
    clarity_prod_snapshot: clarity.last_success_at || null,
    clarity_connected_capture: clarityConnected.captured_at || null,
    ga4_capture: ga4?.captured_at || null,
    hours_ux1b_to_measurement: hoursBetween(DEPLOYS.ux1b, MEASUREMENT_AT),
    hours_ux1b_to_clarity_prod_snapshot: clarity.last_success_at ? hoursBetween(DEPLOYS.ux1b, clarity.last_success_at) : null,
    note: 'Clarity rolling 72h-vensters (productie-snapshot 00:38Z en connected export 17:32Z) overlappen de UX-1/UX-1B-deploys; nieuwe post-deploy sessies zijn niet exact te isoleren.'
  },
  clarity: {
    production_snapshot: clarityProd,
    connected_72h_export: clarityConnected,
    post_deploy_session_count: {
      status: 'NOT_EXACTLY_SEPARABLE',
      evidence: {
        ga4_2027_01_01_partial_day_sessions: jan1Sessions,
        ga4_2026_12_31_sessions_including_pre_deploy: (ga4?.sessions_by_day || []).find(d => d.date === '2026-12-31')?.total ?? null,
        clarity_prod_window_sessions: clarityProd.sessions_in_window,
        clarity_connected_window_sessions: clarityConnected.totals?.sessions ?? null
      },
      upper_bound_after_ux1b: jan1Sessions,
      threshold_100_new_sessions_reached: false,
      conclusion: 'De 100-nieuwe-sessiesdrempel is niet gehaald. GA4 dagcijfers tonen 9 sessies op 1 januari (onvolledige dag tot 17:34Z); de Clarity-vensters bevatten ook pre-deploy sessies. Concrete dead-click-oorzaken zijn daarom direct aangepakt zonder op 100 sessies te wachten.'
    },
    concrete_issues_fixed: [
      'Onderdeelnamen in de visuele onderdelenzoeker zijn nu aanklikbaar naar de onderdeelpagina (voorheen statische tekst in het paneel).',
      'Uniformes koopknoppen voor Amazon, eBay en Bol.com; Bol.com is overal als Bol.com herkenbaar (inclusief voorraad-ID en kaarttekst).',
      'Zoek-only onderdeelpagina\'s gebruiken de kop "Zoek dit onderdeel online" in plaats van "Direct bestellen" wanneer er geen bevestigd direct aanbod is (geen misleidende affordance).',
      'Mobiele sticky koop-CTA op NL- en DE-onderdeelpagina\'s naar de koopopties of geschikte modellen.',
      'Positiediagram toont nu ook onderdeelnamen onder de genummerde posities en een hover/title-tooltip; geschikte modellen linken direct naar het positiediagram.',
      'Detailzoekresultaten tonen op desktop en in de exacte-matchbanner concrete modelnamen in plaats van alleen een aantal; enkelvoud/meervoud gecorrigeerd.',
      'DE-onderdeelpagina heeft een anker #kaufoptionen en mobiele sticky CTA voor NL/DE-pariteit.'
    ]
  },
  kpis: {
    affiliate_clicks_per_100_sessions: {
      window_28d: {
        affiliate_clicks_first_party: clicks28d,
        ga4_sessions_28d: ga4Sessions28d,
        clicks_per_100_sessions: clicksPer100Sessions28d,
        status: 'INDICATIVE_SOURCE_MIX',
        note: 'Eerste-partij affiliateklikken gedeeld door GA4-sessies (4 dec 2026–1 jan 2027). Bronnen verschillen; alleen indicatieve verhouding, geen bevestigde verkopen.'
      },
      clicks_since_ux1b_snapshot: Math.max(0, currentTotalClicks - UX1B_SNAPSHOT_CLICKS),
      baseline_ux1b_snapshot_clicks: UX1B_SNAPSHOT_CLICKS,
      current_total_clicks: currentTotalClicks,
      last_24h_clicks: Number(win24.real_affiliate_clicks || 0),
      last_7d_clicks: Number(win7.real_affiliate_clicks || 0)
    },
    buy_options_views_per_100_sessions: {
      ga4_buy_options_view_events_30dec_1jan: buyOptionViews,
      ga4_sessions_30dec_1jan: ga4Sessions3d,
      per_100_sessions: buyOptionsPer100,
      status: 'ZERO_OBSERVED_EVENTS',
      note: 'buy_options_view staat wel op de eerste-partij allowlist en in de partdetail-tracking, maar verscheen niet in de GA4-eventlijst en wordt niet als aparte teller in analytics-summary blootgesteld. Alleen 2 part_detail_view-events zijn waargenomen; conclusies over koopoptieweergaven zijn daarom beperkt.'
    },
    successful_part_searches: {
      ga4_window: '2026-12-30..2027-01-01',
      parts_search_events: searches,
      parts_search_sessions: ga4Events.parts_search?.sessions ?? null,
      parts_search_success_events: searchSuccess,
      parts_search_success_sessions: ga4Events.parts_search_success?.sessions ?? null,
      parts_search_no_results_events: searchNoResults,
      success_event_ratio_pct: successRatePct,
      first_party_real_decoder_uses_all_time: total.real_decoder_uses ?? null,
      first_party_real_decoder_uses_24h: win24.real_decoder_uses ?? null,
      note: 'Eventratio succes/alle parts_search-events in GA4; geen sessie-niveau conversie en kleine aantallen.'
    },
    interactive_parts_finder_usage: {
      parts_visual_type_click: ga4Events.parts_visual_type_click || null,
      parts_diagram_open: ga4Events.parts_diagram_open || null,
      parts_diagram_position_click: ga4Events.parts_diagram_position_click || null,
      part_detail_view: ga4Events.part_detail_view || null,
      window: '2026-12-30..2027-01-01'
    },
    conversion_by_model_market_partner: {
      affiliates_are_clicks_only: true,
      revenue_status: analytics.revenue_status || confirmed.revenue_status || 'UNKNOWN',
      confirmed_sales_status: confirmed.available === true ? 'AVAILABLE' : 'UNKNOWN_NO_REPORT',
      confirmed_sales: confirmed.confirmed_sales ?? null,
      confirmed_commission_eur: confirmed.confirmed_commission_eur ?? null,
      reports_imported: confirmed.reports_imported ?? 0,
      by_provider_all_time: breakdown.by_provider || {},
      by_marketplace_all_time: breakdown.by_marketplace || {},
      by_provider_28d: win28.by_provider || {},
      by_marketplace_28d: win28.by_marketplace || {},
      by_market_all_time: analytics.by_market || {},
      by_site_language_all_time: analytics.by_site_language || {},
      by_page_type_all_time: analytics.by_page_type || {},
      top_models_by_clicks: topModelsByClicks,
      top_models_by_ctr_min_1000_views: modelsWithEnoughViews,
      top_models_all_time_clicks: breakdown.top_models || [],
      top_pages_all_time_clicks: breakdown.top_pages || [],
      note: 'Alleen outbound affiliateklikken; confirmed_commissions.available=false, dus geen bevestigde verkopen of commissies. Modellen met extreem weinig views (zoals 0 views) zijn uit de CTR-top gefilterd; ruwe by_model_ctr staat in output/ux2/analytics_prod_raw.json.'
    }
  },
  current_buyable_inventory: {
    generated_at: buyable.generatedAt,
    unique_parts: buyable.unique_parts_count,
    nl_parts: buyable.nl_unique_parts_count,
    de_parts: buyable.de_unique_parts_count,
    both_markets_parts: buyable.both_markets_parts_count,
    nl_only_parts: buyable.nl_only_parts_count,
    de_only_parts: buyable.de_only_parts_count,
    active_offers_total: buyable.active_offers_total,
    amazon_active_parts: buyable.amazon_active_parts_count,
    ebay_active_parts: buyable.ebay_active_parts_count,
    bol_active_parts: buyable.bol_active_parts_count,
    bol_active_offers: buyable.bol_active_offers_count,
    coverage_generated_at: coverage.generated_at || null,
    gsc_priority_coverage: coverage.gsc_priority_coverage || null
  },
  sources: {
    first_party_analytics: 'output/ux2/analytics_prod_raw.json',
    clarity_production_snapshot: 'output/ux2/clarity_prod_raw.json',
    clarity_connected_export: 'output/ux2/clarity_connected_evidence.json',
    ga4: 'output/ux2/ga4_evidence.json',
    buyable_snapshot: 'output/ux2/buyable_prod_raw.json',
    coverage: 'output/ux2/coverage_prod.json'
  }
};

fs.writeFileSync(path.join(outDir, 'conversion_metrics.json'), JSON.stringify(metrics, null, 2));
console.log(JSON.stringify({
  timeline: metrics.timeline,
  kpis: {
    clicks_per_100_sessions_28d: clicksPer100Sessions28d,
    clicks_since_ux1b_snapshot: metrics.kpis.affiliate_clicks_per_100_sessions.clicks_since_ux1b_snapshot,
    search_success_events: searchSuccess,
    search_success_ratio_pct: successRatePct,
    buy_options_events: buyOptionViews,
    threshold_100_reached: metrics.clarity.post_deploy_session_count.threshold_100_new_sessions_reached
  },
  current_buyable: metrics.current_buyable_inventory
}, null, 2));
