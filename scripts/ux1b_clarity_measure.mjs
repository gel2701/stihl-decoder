/**
 * UX-1B — Clarity and conversion measurement.
 *
 * Captures the production deployment as the measurement moment and compares:
 *  - Microsoft Clarity aggregate friction metrics (pre-deployment baseline vs
 *    latest available production snapshot / fresh connected-app export);
 *  - first-party consent-safe telemetry totals (analytics-summary endpoint).
 *
 * Honest gate: a broader comparison needs at least 100 NEW sessions after the
 * deployment moment. Clarity's export window is a rolling 72h/24h window and
 * contains no deployment split; the production scheduler collects once per UTC
 * day. When the new-session threshold is not met, the script reports
 * INSUFFICIENT_POST_DEPLOY_SESSIONS and never invents a comparison.
 *
 * Optional network reads (both read-only production JSON endpoints):
 *   UX1B_FETCH_PRODUCTION=1 node scripts/ux1b_clarity_measure.mjs
 * Default: reads saved snapshots in output/ux1b/.
 * Output: output/ux1b/clarity_measure.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'output', 'ux1b');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(rootDir, rel), 'utf8'));
const fetchJson = async (url) => {
  const res = await fetch(url, { headers: { 'User-Agent': 'stihl-ux1b-measure/1.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
};

const BASE = 'https://www.stihldecoder.nl';
const deployment = readJson('output/ux1b/deployment_moment.json');
const clarityBefore = readJson('output/ux1b/clarity_before.json');
const analyticsBefore = readJson('output/ux1b/analytics_before.json');
const clarityToolExport = fs.existsSync(path.join(outDir, 'clarity_export_24h_after_ux1.json'))
  ? readJson('output/ux1b/clarity_export_24h_after_ux1.json') : null;

let clarityProd = null;
let analyticsProd = null;
if (process.env.UX1B_FETCH_PRODUCTION === '1') {
  clarityProd = await fetchJson(`${BASE}/api/database-monitor/clarity-summary.json`);
  analyticsProd = await fetchJson(`${BASE}/api/database-monitor/analytics-summary.json`);
  fs.writeFileSync(path.join(outDir, 'clarity_prod_snapshot.json'), `${JSON.stringify(clarityProd, null, 2)}\n`);
  fs.writeFileSync(path.join(outDir, 'analytics_prod_snapshot.json'), `${JSON.stringify(analyticsProd, null, 2)}\n`);
}
if (!clarityProd && fs.existsSync(path.join(outDir, 'clarity_after_ux1.json'))) clarityProd = readJson('output/ux1b/clarity_after_ux1.json');
if (!analyticsProd && fs.existsSync(path.join(outDir, 'analytics_after_ux1.json'))) analyticsProd = readJson('output/ux1b/analytics_after_ux1.json');

const metric = (overview, name) => overview?.[name] || null;
const overviewBefore = clarityBefore?.latest?.overview || {};
const sessionsBefore = overviewBefore.Traffic?.totalSessionCount ?? overviewBefore.DeadClickCount?.sessionsCount ?? null;
const deadBefore = metric(overviewBefore, 'DeadClickCount')?.sessionsWithMetricPercentage ?? null;
const quickBefore = metric(overviewBefore, 'QuickbackClick')?.sessionsWithMetricPercentage ?? null;
const capturedBefore = clarityBefore?.latest?.captured_at || clarityBefore?.last_success_at || null;

const prodCaptured = clarityProd?.latest?.captured_at || clarityProd?.last_success_at || null;
const prodOverview = clarityProd?.latest?.overview || {};
const prodSessions = prodOverview.Traffic?.totalSessionCount ?? prodOverview.DeadClickCount?.sessionsCount ?? null;
const prodPostDeploy = Boolean(prodCaptured && deployment.deployed_at && Date.parse(prodCaptured) > Date.parse(deployment.deployed_at));
const prodSessionsPostDeploy = prodPostDeploy ? prodSessions : 0;

// Aggregate the fresh connected-app export (rolling window, no deploy split).
let toolExportSummary = null;
if (clarityToolExport?.response_data) {
  const map = {};
  for (const row of clarityToolExport.response_data) map[row.metricName] = row.information?.[0] || null;
  const sessions = map.Traffic?.totalSessionCount ?? null;
  toolExportSummary = {
    captured_at: clarityToolExport.captured_at,
    numOfDays: clarityToolExport.numOfDays,
    sessions_in_window: sessions,
    sessions_after_deploy: null,
    dead_clicks_pct: map.DeadClickCount?.sessionsWithMetricPercentage ?? null,
    quick_backs_pct: map.QuickbackClick?.sessionsWithMetricPercentage ?? null,
    script_errors_pct: map.ScriptErrorCount?.sessionsWithMetricPercentage ?? null,
    note: 'Rolling venster over de laatste 24 uur; bevat sessies van vóór de deploy en kan niet op het deploy-tijdstip worden gesplitst.'
  };
}

const tBefore = analyticsBefore?.totals || {};
const tAfter = analyticsProd?.totals || {};
const analyticsDelta = analyticsProd ? {
  before_generated_at: analyticsBefore?.generatedAt || null,
  after_generated_at: analyticsProd.generatedAt || null,
  before_totals: {
    total_events: tBefore.total_events ?? null,
    real_affiliate_clicks: tBefore.real_affiliate_clicks ?? null,
    real_model_page_views: tBefore.real_model_page_views ?? null,
    real_model_parts_page_views: tBefore.real_model_parts_page_views ?? null,
    real_part_page_views: tBefore.real_part_page_views ?? null,
    real_decoder_uses: tBefore.real_decoder_uses ?? null
  },
  after_totals: {
    total_events: tAfter.total_events ?? null,
    real_affiliate_clicks: tAfter.real_affiliate_clicks ?? null,
    real_model_page_views: tAfter.real_model_page_views ?? null,
    real_model_parts_page_views: tAfter.real_model_parts_page_views ?? null,
    real_part_page_views: tAfter.real_part_page_views ?? null,
    real_decoder_uses: tAfter.real_decoder_uses ?? null
  },
  delta_since_baseline_capture: {
    total_events: (tAfter.total_events ?? 0) - (tBefore.total_events ?? 0),
    real_affiliate_clicks: (tAfter.real_affiliate_clicks ?? 0) - (tBefore.real_affiliate_clicks ?? 0),
    real_model_parts_page_views: (tAfter.real_model_parts_page_views ?? 0) - (tBefore.real_model_parts_page_views ?? 0),
    real_decoder_uses: (tAfter.real_decoder_uses ?? 0) - (tBefore.real_decoder_uses ?? 0)
  },
  caveat: 'Delta sinds de baseline-opname (21:31Z) loopt deels vóór de deploy (21:37Z) en is geen zuivere post-deploy conversiemeting.'
} : null;

const thresholdMet = prodPostDeploy && prodSessionsPostDeploy >= 100;
const requiredPostDeploySessions = 100;
const remaining = Math.max(0, requiredPostDeploySessions - (prodSessionsPostDeploy || 0));
const measurement = {
  schema_version: 'ux1b-clarity-measure-v1',
  generated_at: new Date().toISOString(),
  deployment_moment: {
    release: deployment.release,
    commit: deployment.commit,
    deployed_at: deployment.deployed_at,
    verified_at: deployment.verified_at || null
  },
  clarity_pre_deploy: {
    captured_at: capturedBefore,
    window_hours: clarityBefore?.latest?.window_hours ?? null,
    sessions: sessionsBefore,
    dead_clicks_pct: deadBefore,
    quick_backs_pct: quickBefore,
    script_errors_pct: metric(overviewBefore, 'ScriptErrorCount')?.sessionsWithMetricPercentage ?? null
  },
  clarity_production_snapshot: clarityProd ? {
    captured_at: prodCaptured,
    last_success_at: clarityProd.last_success_at || null,
    window_hours: clarityProd.latest?.window_hours ?? null,
    sessions: prodSessions,
    is_after_deploy: prodPostDeploy,
    sessions_after_deploy: prodSessionsPostDeploy,
    dead_clicks_pct: metric(prodOverview, 'DeadClickCount')?.sessionsWithMetricPercentage ?? null,
    quick_backs_pct: metric(prodOverview, 'QuickbackClick')?.sessionsWithMetricPercentage ?? null,
    note: prodPostDeploy ? null : 'Productie-Clarity-sync is nog niet na de deploy uitgevoerd (dagelijkse sync).'
  } : null,
  clarity_connected_app_export: toolExportSummary,
  first_party_analytics: analyticsDelta,
  broad_comparison: {
    required_new_sessions: requiredPostDeploySessions,
    new_sessions_after_deploy: prodSessionsPostDeploy,
    remaining_sessions_needed: remaining,
    status: thresholdMet ? 'READY_FOR_FIRST_BROAD_COMPARISON' : 'INSUFFICIENT_POST_DEPLOY_SESSIONS',
    targets: { dead_clicks_below_pct: 10, quick_backs_below_pct: 15, affiliate_clicks: 'MEASURABLE_INCREASE' },
    metrics_to_report_once_ready: [
      'parts_diagram_open (viewergebruik)',
      'parts_diagram_position_click (positieklikken)',
      'parts_visual_type_click (onderdeeltype-pilot)',
      'parts_search / parts_search_success (geslaagde zoekopdrachten)',
      'buy_options_view (bezoeken koopopties)',
      'affiliate_click (werkelijke affiliateklikken; gescheiden van externe links)',
      'by_model_ctr en by_page_type (conversie per model en paginatype)',
      'Clarity DeadClickCount en QuickbackClick per 72-uursvenster'
    ],
    next_action: thresholdMet
      ? 'Rapporteer de eerste brede vergelijking op basis van clarity_production_snapshot en analytics_prod_snapshot.'
      : 'Wacht op de volgende Clarity-dagelijkse sync en/of minimaal 100 nieuwe sessies na het deployment_moment; voer dit script opnieuw uit. Rapporteer tot die tijd geen post-deploy Clarity-conclusies.'
  }
};

fs.writeFileSync(path.join(outDir, 'clarity_measure.json'), `${JSON.stringify(measurement, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({
  deployment_moment: measurement.deployment_moment,
  pre: measurement.clarity_pre_deploy,
  prod_snapshot: measurement.clarity_production_snapshot,
  app_export: measurement.clarity_connected_app_export,
  analytics_delta: measurement.first_party_analytics?.delta_since_baseline_capture,
  broad_comparison: measurement.broad_comparison
}, null, 2));
