#!/usr/bin/env node
/**
 * Phase 128 — Commercial model and KPI analysis.
 *
 * Combines only measured inputs: the saved GSC query export, GSC priority
 * output, canonical model fitments, production buyable snapshots and the
 * before/after attribution audits. Unknown commission attribution stays null.
 */

import fs from 'node:fs';
import readline from 'node:readline';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const getArg = (name, fallback = null) => {
  const hit = args.find(arg => arg.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const readJson = (rel) => JSON.parse(fs.readFileSync(path.isAbsolute(rel) ? rel : path.join(ROOT, rel), 'utf8'));

const BEFORE_AUDIT = getArg('before-audit', 'output/phase128/attribution_audit_before.json');
const AFTER_AUDIT = getArg('after-audit', 'output/phase128/attribution_audit_after.json');
const BUYABLE_BEFORE = getArg('buyable-before', 'output/phase128/coverage_public_before.json');
const BUYABLE_AFTER = getArg('buyable-after', '/tmp/buyable-parts-after.json');
const OUT_PATH = path.resolve(ROOT, getArg('out', 'output/phase128/commercial_analysis.json'));

const TARGET_MODELS = [
  { label: 'MS 170', fitment_ids: ['ms_170'] },
  { label: 'MS 200', fitment_ids: ['ms_200'] },
  { label: 'MS 230', fitment_ids: ['ms_230'] },
  { label: 'MS 250', fitment_ids: ['ms_250'] },
  { label: 'MS 261', fitment_ids: ['ms_261'] },
  { label: 'MS 440', fitment_ids: ['ms_440'] },
  { label: 'MS 461', fitment_ids: ['ms_461'] },
  { label: '044', fitment_ids: ['044'] },
  { label: '066', fitment_ids: ['066'] },
  { label: 'BR 500', fitment_ids: ['br_500'] },
  { label: 'BR 600', fitment_ids: ['br_600'] }
];

const norm = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

async function loadFitmentParts() {
  const manifest = readJson('data/model_part_fitments.json');
  const wanted = new Set(TARGET_MODELS.flatMap(m => m.fitment_ids));
  const map = new Map();
  for (const id of wanted) map.set(id, new Set());
  for (const rel of manifest.shard_files) {
    const stream = fs.createReadStream(path.join(ROOT, 'data', rel)).pipe(zlib.createGunzip());
    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line.trim()) continue;
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      if (!row?.canonical_model_id || !wanted.has(row.canonical_model_id) || !row.part_number) continue;
      map.get(row.canonical_model_id).add(String(row.part_number));
    }
  }
  return map;
}

function modelBuyableStats(model, fitmentParts, buyable) {
  const parts = new Set();
  for (const id of model.fitment_ids) for (const pn of (fitmentParts.get(id) || [])) parts.add(pn);
  const mktByPart = buyable.marketplace_by_part || {};
  const delivery = buyable.delivery_markets_by_part || {};
  const countMarketplace = (name) => Array.from(parts).filter(pn => (mktByPart[pn] || []).includes(name)).length;
  const countDelivery = (country) => Array.from(parts).filter(pn => (delivery[pn] || []).includes(country)).length;
  const buyableIds = Array.from(parts).filter(pn => Array.isArray(mktByPart[pn]) && mktByPart[pn].length > 0);
  return {
    fitment_parts_total: parts.size,
    buyable_any: buyableIds.length,
    buyable_nl: countDelivery('nl'),
    buyable_de: countDelivery('de'),
    buyable_amazon_nl: countMarketplace('amazon.nl'),
    buyable_amazon_de: countMarketplace('amazon.de'),
    buyable_ebay_nl: countMarketplace('ebay.nl'),
    buyable_ebay_de: countMarketplace('ebay.de'),
    parts_without_direct_buy: parts.size - buyableIds.length,
    direct_cover_pct: parts.size > 0 ? Number(((buyableIds.length / parts.size) * 100).toFixed(1)) : null
  };
}

function modelAnalytics(summary, label) {
  const target = norm(label);
  const matches = (summary?.by_model_ctr || []).filter(row => {
    const n = norm(row.model);
    return n === target || (target.length >= 3 && n.startsWith(target));
  });
  const totals = matches.reduce((acc, row) => {
    acc.views += Number(row.views || 0);
    acc.clicks += Number(row.clicks || 0);
    return acc;
  }, { views: 0, clicks: 0 });
  const labels = [...new Set(matches.map(row => String(row.model || '')))];
  return {
    views: totals.views,
    clicks: totals.clicks,
    ctr_pct: totals.views > 0 && labels.length <= 1 ? Number(((totals.clicks / totals.views) * 100).toFixed(2)) : null,
    matched_labels: labels,
    matched_rows: matches
  };
}

function pageMetrics(audit, label) {
  const m = audit?.models?.[label];
  if (!m) return null;
  const nl = m.nl || {};
  const de = m.de || {};
  const direct = Number(nl.direct || 0) + Number(de.direct || 0);
  const search = Number(nl.search || 0) + Number(de.search || 0);
  return {
    nl: { status: nl.status, direct_anchors: nl.direct, search_anchors: nl.search, top_slots_filled: nl.model_buyable_count, top_parts: nl.model_buyable_parts },
    de: { status: de.status, direct_anchors: de.direct, search_anchors: de.search, top_slots_filled: de.model_buyable_count, top_parts: de.model_buyable_parts },
    direct_anchor_share_pct: (direct + search) > 0 ? Number(((direct / (direct + search)) * 100).toFixed(1)) : null
  };
}

async function main() {
  const beforeAudit = readJson(BEFORE_AUDIT);
  const afterAudit = fs.existsSync(path.resolve(ROOT, AFTER_AUDIT)) ? readJson(AFTER_AUDIT) : null;
  const buyableBefore = readJson(BUYABLE_BEFORE);
  const buyableAfterRaw = fs.existsSync(BUYABLE_AFTER) ? readJson(BUYABLE_AFTER) : null;
  const buyableAfter = buyableAfterRaw || buyableBefore;
  const priority = readJson('output/phase119/gsc_priority.json');
  const gsc = readJson('data/gsc/gsc_export_2026-11-02_2026-11-29.json');
  const phase106 = readJson('reports/phase106_operational_status.json');
  const fitmentParts = await loadFitmentParts();
  const afterTelemetry = afterAudit?.telemetry || null;

  const officialAmazon = {
    period_2026_11_02_2026_12_01: {
      source: 'reports/phase106_operational_status.json#commercial_reference',
      clicks: phase106.commercial_reference?.clicks ?? null,
      ordered: phase106.commercial_reference?.ordered ?? null,
      commission_eur: phase106.commercial_reference?.commission_eur ?? null,
      amazon_de: phase106.commercial_reference?.amazon_de || 'NOT_MEASURED'
    },
    user_supplied_17_dec_report: {
      source: 'Phase 128 user-supplied report table; official export file and report period are not available in this workspace',
      report_date: '2026-12-17',
      report_period: 'NOT_PROVIDED',
      total_clicks: 1622,
      nl_tag_clicks: 1599,
      direct_orders: 0,
      indirect_orders: 2,
      commission_eur: 3.54,
      amazon_de: 'NOT_MEASURED'
    },
    derived_if_17_dec_is_one_report_total: {
      nl_tag_share_pct: Number(((1599 / 1622) * 100).toFixed(1)),
      orders_per_100_total_clicks: Number(((2 / 1622) * 100).toFixed(3)),
      orders_per_100_nl_tag_clicks: Number(((2 / 1599) * 100).toFixed(3)),
      commission_per_100_total_clicks_eur: Number(((3.54 / 1622) * 100).toFixed(2)),
      commission_per_order_eur: 1.77
    },
    definitions: {
      clicks: 'Officiële Amazon Associates-tagklikken zoals gerapporteerd; geen unieke bezoekers en niet gelijk aan geconsenteerde GA-events.',
      tag_filter: '1.599 van 1.622 klikken vallen onder NL-tag srihldecoder2-21; 23 onder een andere/ontbrekende tag.',
      orders: '0 directe en 2 indirecte bestellingen; indirect wil zeggen binnen de attributieperiode na een andere productklik.',
      report_period: 'Onbekend voor het 17-decemberoverzicht. Zelfde 2 bestellingen en €3,54 als de bekende 2 nov–1 dec rapportage maken een periode-aggregatie waarschijnlijk, maar dat is niet bewezen.',
      official_export_available: false
    }
  };

  const requestedModelGsc = TARGET_MODELS.map(model => {
    const row = (priority.models_coverage || []).find(m => m.model_family === model.label || (m.models || []).includes(model.label));
    let rawVisible = { queries: 0, impressions: 0, clicks: 0 };
    for (const q of gsc.rows || []) {
      const query = String(q[0] || '').toLowerCase();
      if (query.includes(model.label.toLowerCase())) {
        rawVisible.queries += 1;
        rawVisible.clicks += Number(q[1] || 0);
        rawVisible.impressions += Number(q[2] || 0);
      }
    }
    return {
      model: model.label,
      gsc_export_visible_rows: rawVisible,
      gsc_priority_model_coverage: row ? {
        queries: row.queries,
        impressions: row.impressions,
        clicks: row.clicks,
        ctr: row.ctr,
        average_position: row.average_position,
        commercial_relevance: row.commercial_relevance,
        parts_without_buy_link_in_family: row.parts_without_buy_link_in_family
      } : null,
      coverage_status: row ? 'MEASURED_IN_GSC_PRIORITY_MODEL_COVERAGE' : 'NOT_IN_GSC_PRIORITY_MODEL_COVERAGE_VISIBLE_EXPORT_ZERO_MATCHES'
    };
  });

  const models = TARGET_MODELS.map(model => {
    const gscRow = requestedModelGsc.find(r => r.model === model.label);
    const analyticsBefore = beforeAudit?.telemetry ? modelAnalytics(beforeAudit.telemetry, model.label) : { views: 0, clicks: 0, ctr_pct: null, matched_labels: [], matched_rows: [] };
    return {
      model: model.label,
      fitment_ids: model.fitment_ids,
      gsc: gscRow,
      coverage_before: modelBuyableStats(model, fitmentParts, buyableBefore),
      coverage_after: modelBuyableStats(model, fitmentParts, buyableAfter),
      page_links_before: pageMetrics(beforeAudit, model.label),
      page_links_after: afterAudit ? pageMetrics(afterAudit, model.label) : null,
      first_party_model_analytics_before_telemetry_fix: analyticsBefore,
      first_party_model_analytics_after_telemetry_fix: afterTelemetry ? modelAnalytics(afterTelemetry, model.label) : null,
      commission_attribution: {
        status: 'NOT_AVAILABLE_NO_MODEL_LEVEL_OFFICIAL_COMMISSION_DATA',
        confirmed_commission_eur: null
      }
    };
  });

  const allTimeBefore = beforeAudit?.telemetry?.by_time_window?.all_time || null;
  const allTimeAfter = afterTelemetry?.by_time_window?.all_time || null;
  const w28After = afterTelemetry?.by_time_window?.window_28d || null;
  const kpis = {
    organic_visitors: {
      status: 'NOT_MEASURED',
      value: null,
      reason: 'Geen live GA4/GSC-sessiekoppeling en geen export met landingspagina-sessies; de 17-december GA4-dag (18 sessies) is geen volledige organische bezoekreeks.'
    },
    affiliate_click_ratio: {
      status: 'NOT_COMPARABLE_WITH_ORGANIC_VISITORS',
      value: null,
      first_party_all_time_click_per_pageview_pct: allTimeAfter?.ctr_pct ?? null,
      first_party_28d_click_per_pageview_pct: w28After?.ctr_pct ?? null,
      note: 'Eigen paginaweergaven zijn geen organische bezoekerssessies; daarom niet als affiliateklikratio per organische bezoeker gepresenteerd.'
    },
    direct_buy_ratio: {
      status: 'MEASURED_FIRST_PARTY',
      before_telemetry_fix_all_time: allTimeBefore ? {
        direct: allTimeBefore.direct_product_clicks,
        search: allTimeBefore.search_fallback_clicks,
        total: allTimeBefore.real_affiliate_clicks,
        direct_share_pct: allTimeBefore.real_affiliate_clicks > 0 ? Number(((allTimeBefore.direct_product_clicks / allTimeBefore.real_affiliate_clicks) * 100).toFixed(2)) : null
      } : null,
      after_telemetry_fix_all_time: allTimeAfter ? {
        direct: allTimeAfter.direct_product_clicks,
        search: allTimeAfter.search_fallback_clicks,
        total: allTimeAfter.real_affiliate_clicks,
        direct_share_pct: allTimeAfter.real_affiliate_clicks > 0 ? Number(((allTimeAfter.direct_product_clicks / allTimeAfter.real_affiliate_clicks) * 100).toFixed(2)) : null
      } : null,
      after_telemetry_fix_28d: w28After ? {
        direct: w28After.direct_product_clicks,
        search: w28After.search_fallback_clicks,
        total: w28After.real_affiliate_clicks,
        direct_share_pct: w28After.real_affiliate_clicks > 0 ? Number(((w28After.direct_product_clicks / w28After.real_affiliate_clicks) * 100).toFixed(2)) : null
      } : null
    },
    marketplace_conversion: {
      phase106_2nov_1dec: {
        status: 'OFFICIAL_AGGREGATE_REPORTED',
        clicks: phase106.commercial_reference?.clicks ?? null,
        ordered: phase106.commercial_reference?.ordered ?? null,
        conversion_pct_derived: phase106.commercial_reference?.clicks ? Number(((phase106.commercial_reference.ordered / phase106.commercial_reference.clicks) * 100).toFixed(3)) : null
      },
      december_17_report: {
        status: 'OFFICIAL_AGGREGATE_REPORTED_PERIOD_UNKNOWN',
        total_clicks: 1622,
        nl_tag_clicks: 1599,
        indirect_orders: 2,
        conversion_pct_derived_total_clicks: Number(((2 / 1622) * 100).toFixed(3)),
        conversion_pct_derived_nl_tag_clicks: Number(((2 / 1599) * 100).toFixed(3))
      },
      ebay_epn: { status: 'NOT_AVAILABLE_NO_OFFICIAL_EPN_REPORT_IN_WORKSPACE' }
    },
    revenue_per_100_visitors: {
      status: 'NOT_MEASURABLE_NO_ORGANIC_VISITOR_DENOMINATOR',
      value_eur: null,
      official_commission_per_100_amazon_clicks_eur: {
        period_2nov_1dec: Number(((phase106.commercial_reference.commission_eur / phase106.commercial_reference.clicks) * 100).toFixed(2)),
        user_supplied_17_dec_report: Number(((3.54 / 1622) * 100).toFixed(2))
      }
    },
    revenue_per_model: { status: 'NOT_ATTRIBUTABLE_NO_OFFICIAL_MODEL_LEVEL_COMMISSION_DATA' },
    revenue_per_part: { status: 'NOT_ATTRIBUTABLE_NO_OFFICIAL_PART_LEVEL_COMMISSION_DATA' }
  };

  const ranking = (priority.models_coverage || [])
    .slice(0, 12)
    .map(m => ({
      model_family: m.model_family,
      impressions: m.impressions,
      clicks: m.clicks,
      ctr: m.ctr,
      commercial_relevance: m.commercial_relevance,
      parts_without_buy_link_in_family: m.parts_without_buy_link_in_family
    }));

  const beforeBuyableSet = new Set(buyableBefore.buyable_part_numbers || []);
  const afterBuyableSet = new Set(buyableAfter.buyable_part_numbers || []);
  const prioritized = priority.candidates || [];
  const unlinkedBefore = prioritized.filter(c => !beforeBuyableSet.has(c.part_number));
  const unlinkedAfter = prioritized.filter(c => !afterBuyableSet.has(c.part_number));
  const newlyLinked = prioritized.filter(c => !beforeBuyableSet.has(c.part_number) && afterBuyableSet.has(c.part_number));
  const candidateCounts = {
    prioritized_total: prioritized.length,
    prioritized_without_direct_buy_before: unlinkedBefore.length,
    prioritized_without_direct_buy_after_production_snapshot: unlinkedAfter.length,
    prioritized_newly_linked_after: newlyLinked.map(c => ({ part_number: c.part_number, rank: c.rank, part_name: c.part_name, models: c.model_families, impressions: c.impressions, clicks: c.clicks })),
    prioritized_unlinked_after_top10: unlinkedAfter.slice(0, 10).map(c => ({ part_number: c.part_number, rank: c.rank, part_name: c.part_name, models: c.model_families, impressions: c.impressions, clicks: c.clicks })),
    phase128_imported_active_parts: ['11411214730', '11456402050']
  };

  const output = {
    schema_version: 'phase128-commercial-analysis-v1',
    phase: 128,
    generated_at: new Date().toISOString(),
    official_amazon: officialAmazon,
    gsc_scope: {
      source: 'data/gsc/gsc_export_2026-11-02_2026-11-29.json',
      period: { start: gsc.start_date, end: gsc.end_date, days: 28 },
      dimension: 'query_only',
      landing_pages_available: false,
      property_totals: gsc.property_totals,
      visible_query_rows: gsc.row_count
    },
    internal_historical: {
      source: 'output/phase120/affiliate_overview.json',
      measurement_start: '2026-10-14',
      measurement_end: '2026-12-16',
      clicks: readJson('output/phase120/affiliate_overview.json').clicks,
      by_provider: readJson('output/phase120/affiliate_overview.json').by_provider,
      by_marketplace: readJson('output/phase120/affiliate_overview.json').by_marketplace,
      by_page_type: readJson('output/phase120/affiliate_overview.json').by_page_type,
      destination_analysis: readJson('output/phase120/affiliate_overview.json').destination_analysis,
      caveat: 'Bevat localhost-/testperiode tot 13 november; niet presenteren als onafhankelijk geverifieerde menselijke klikken.'
    },
    ranking_by_measured_gsc_impressions: ranking,
    requested_models: models,
    kpis,
    candidate_counts: candidateCounts,
    telemetry_reconciliation: {
      before_telemetry_fix: beforeAudit?.telemetry ? {
        source: beforeAudit.telemetry.source,
        generated_at: beforeAudit.telemetry.generated_at,
        total_events: beforeAudit.telemetry.totals?.total_events,
        real_affiliate_clicks: beforeAudit.telemetry.totals?.real_affiliate_clicks,
        direct_product_clicks: beforeAudit.telemetry.totals?.direct_product_clicks,
        search_link_clicks: beforeAudit.telemetry.totals?.search_link_clicks,
        telemetry_read: beforeAudit.telemetry.telemetry_read || null
      } : null,
      after_telemetry_fix: afterTelemetry ? {
        source: afterTelemetry.source,
        generated_at: afterTelemetry.generated_at,
        total_events: afterTelemetry.totals?.total_events,
        real_affiliate_clicks: afterTelemetry.totals?.real_affiliate_clicks,
        direct_product_clicks: afterTelemetry.totals?.direct_product_clicks,
        search_link_clicks: afterTelemetry.totals?.search_link_clicks,
        telemetry_read: afterTelemetry.telemetry_read || null
      } : null
    },
    attribution_before_after: {
      before: beforeAudit?.summary || null,
      after: afterAudit?.summary || null,
      before_commit: beforeAudit?.production_version?.commit || null,
      after_commit: afterAudit?.production_version?.commit || null,
      after_coverage: afterAudit?.coverage_summary || null,
      after_buyable_summary: afterAudit?.buyable_summary || null
    },
    limitations: [
      'Officiële Amazon PartnerNet- en eBay EPN-dagrapporten en commissie-exports zijn niet beschikbaar in de workspace.',
      'De rapportperiode van het gebruikersopgegeven 17-decemberoverzicht ontbreekt.',
      'Amazon- en eBay-commissies zijn niet betrouwbaar op model- of onderdeelniveau toe te rekenen.',
      'Organische bezoekerssessies per landingspagina ontbreken; GA4-dagtotalen zijn niet volledig en niet per model beschikbaar.',
      'Eerste-partijklikken zijn een diagnosebron, geen officiële omzet- of unieke-mensentelling; de historische 2.878 vallen deels samen met de localhost-testperiode.'
    ]
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(output, null, 2));
  console.log(JSON.stringify({
    output: path.relative(ROOT, OUT_PATH),
    after_audit_present: Boolean(afterAudit),
    telemetry_before: output.telemetry_reconciliation.before_telemetry_fix,
    telemetry_after: output.telemetry_reconciliation.after_telemetry_fix,
    attribution_before: beforeAudit?.summary ? {
      anchors: beforeAudit.summary.total_anchors,
      ready: beforeAudit.summary.attribution_ready
    } : null,
    attribution_after: afterAudit?.summary ? {
      anchors: afterAudit.summary.total_anchors,
      ready: afterAudit.summary.attribution_ready
    } : null,
    models: models.map(m => ({
      model: m.model,
      gsc_impressions: m.gsc.gsc_priority_model_coverage?.impressions ?? 0,
      gsc_clicks: m.gsc.gsc_priority_model_coverage?.clicks ?? 0,
      buyable_before: m.coverage_before.buyable_any,
      buyable_after: m.coverage_after.buyable_any,
      nl_before: m.coverage_before.buyable_nl,
      nl_after: m.coverage_after.buyable_nl,
      de_before: m.coverage_before.buyable_de,
      de_after: m.coverage_after.buyable_de
    }))
  }, null, 2));
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
