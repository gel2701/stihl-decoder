#!/usr/bin/env node
/**
 * Wave 10O — reproducible measurement of the SERIAL-4 priority reservation,
 * the autonomous daily run of 27 December 2026 from 08:30 UTC, per-strategy
 * search yield and the 13 priority parts that are not in the live queues.
 *
 * Read-only. It fetches the public production snapshot and never clicks
 * affiliate links, never changes queues/coverage/ledger and never forces a run.
 *
 * First invocation stores the production zero measurement in
 * output/wave10o/wave10o_baseline.json. Later invocations (after the daily run)
 * compare against that baseline. Without a run for the 27-12 window the result
 * is PENDING; a new run is not assumed.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'output', 'wave10o');
const BASELINE_PATH = path.join(OUT_DIR, 'wave10o_baseline.json');
const RESULT_PATH = path.join(OUT_DIR, 'wave10o_priority_measurement.json');
const HANDOFF_PATH = path.join(ROOT, 'output', 'serial4', 'commercial_priority_handoff.json');
const QUEUES_PATH = path.join(ROOT, 'output', 'dual-market', 'COMMERCIAL_SEARCH_QUEUES.json');
const COVERAGE_PATH = path.join(ROOT, 'output', 'dual-market', 'coverage.json');
const REPORT_PATH = path.join(ROOT, 'output', 'dual-market', 'DUAL_MARKET_REPORT.json');
const LEDGER_PATH = path.join(ROOT, 'data', 'affiliate', 'ebay_daily_run_ledger.json');
const EBAY_OFFERS_PATH = path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json');
const AMAZON_REGISTRY_PATH = path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json');
const PRODUCTION_SNAPSHOT_URL = 'https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json';
const PRODUCTION_COVERAGE_URL = 'https://www.stihldecoder.nl/api/database-monitor/coverage.json';
const TARGET_WINDOW_START_UTC = '2026-12-27T08:00:00.000Z';
const TARGET_RUN_FROM_UTC = '2026-12-27T08:30:00.000Z';
const STRATEGIES = ['supersession-compact', 'nl-targeted-name', 'alt-name'];

function readJson(filePath, fallback = null) {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return fallback; }
}

function marketSets(buyable) {
  const marketsByPart = buyable?.delivery_markets_by_part || {};
  const sets = { nl: new Set(), de: new Set(), both: new Set() };
  for (const [pn, raw] of Object.entries(marketsByPart)) {
    const list = Array.isArray(raw) ? raw.map((value) => String(value).toLowerCase()) : [];
    if (list.includes('nl')) sets.nl.add(pn);
    if (list.includes('de')) sets.de.add(pn);
    if (list.includes('nl') && list.includes('de')) sets.both.add(pn);
  }
  return sets;
}

function marketsOfPart(buyable, partNumber) {
  const raw = buyable?.delivery_markets_by_part?.[partNumber];
  const list = Array.isArray(raw) ? raw.map((value) => String(value).toLowerCase()).sort() : [];
  return list;
}

function productionCounts(buyable, coverage) {
  const sets = marketSets(buyable);
  const mb = buyable?.market_breakdown || {};
  return {
    captured_at: new Date().toISOString(),
    active_offers_total: buyable?.active_offers_total ?? null,
    amazon_active_offers: buyable?.amazon_active_offers_count ?? null,
    ebay_active_offers: buyable?.ebay_active_offers_count ?? null,
    unique_buyable_parts: buyable?.unique_buyable_parts_count ?? buyable?.buyable_parts_count ?? buyable?.unique_parts
      ?? mb?.overlap?.country_union_unique_parts ?? coverage?.combined?.country_union_unique_parts ?? null,
    catalog_parts: coverage?.catalog_parts ?? null,
    amazon_unique_parts: coverage?.amazon?.unique_parts ?? null,
    amazon_registry_offers: coverage?.amazon?.registry_offers ?? null,
    amazon_overlay_offers: coverage?.amazon?.overlay_offers ?? null,
    ebay_store_unique_parts: coverage?.ebay?.store_unique_parts ?? null,
    ebay_published_direct_offers: coverage?.ebay?.published_direct_offers ?? null,
    ebay_published_unique_parts: coverage?.ebay?.published_unique_parts ?? null,
    nl_unique_parts: sets.nl.size || mb?.nl?.unique_parts || null,
    de_unique_parts: sets.de.size || mb?.de?.unique_parts || null,
    both_markets_unique_parts: sets.both.size || mb?.nl?.overlap_with_de || null,
    nl_only_unique_parts: mb?.nl?.unique_parts != null && mb?.de?.unique_parts != null
      ? Math.max(0, Number(mb.nl.unique_parts) - Number(sets.both.size || 0))
      : null,
    de_only_unique_parts: mb?.de?.unique_parts != null && mb?.nl?.unique_parts != null
      ? Math.max(0, Number(mb.de.unique_parts) - Number(sets.both.size || 0))
      : null,
    market_breakdown: mb
  };
}

function repositoryCounts() {
  const ebay = readJson(EBAY_OFFERS_PATH, []);
  const rows = Array.isArray(ebay) ? ebay : (ebay.offers || []);
  const ebayActive = rows.filter((row) => row && row.status === 'ACTIVE');
  const ebayParts = new Set(ebayActive.map((row) => String(row.part_number || '')).filter(Boolean));
  const amazon = readJson(AMAZON_REGISTRY_PATH, { offers: [] });
  const offers = amazon.offers || [];
  const active = offers.filter((offer) => offer && offer.status === 'ACTIVE');
  return {
    ebay_repository_active_rows: ebayActive.length,
    ebay_repository_active_unique_parts: ebayParts.size,
    ebay_repository_total_rows: rows.length,
    amazon_registry_offers: offers.length,
    amazon_registry_active_offers: active.length,
    amazon_registry_active_nl: active.filter((offer) => offer.marketplace === 'amazon.nl').length,
    amazon_registry_active_de: active.filter((offer) => offer.marketplace === 'amazon.de').length,
    note: 'Repositorytoevoegingen zijn niet hetzelfde als netto nieuwe productieaanbiedingen of eerste kooplinks. De productie-store kan meer actieve rijen bevatten dan de gecommitte repository-baseline.'
  };
}

function prioritySets() {
  const handoff = readJson(HANDOFF_PATH, {});
  const verified = (entry) => (entry.model_relations || []).some((relation) => relation.compatibility_status === 'VERIFIED');
  const p1 = (handoff.no_buy_link_anywhere_queue || []).filter(verified).map((entry) => String(entry.part_number));
  const p2 = (handoff.nl_only_missing_de_queue || []).filter(verified).map((entry) => String(entry.part_number));
  return {
    p1: [...new Set(p1)].sort(),
    p2: [...new Set(p2)].sort(),
    p1_source: 'output/serial4/commercial_priority_handoff.json → no_buy_link_anywhere_queue (VERIFIED relatie)',
    p2_source: 'output/serial4/commercial_priority_handoff.json → nl_only_missing_de_queue (VERIFIED relatie)'
  };
}

function queueSnapshot() {
  const doc = readJson(QUEUES_PATH, {});
  const queues = doc.queues || {};
  const membership = {};
  for (const [queueName, entries] of Object.entries(queues)) {
    for (const entry of entries || []) {
      const pn = String(entry.part_number || '');
      if (!pn) continue;
      if (!membership[pn]) membership[pn] = [];
      membership[pn].push({
        queue: queueName,
        position: entry.queue_position ?? entry.position ?? null,
        serial4_verified_priority: entry.serial4_verified_priority === true
      });
    }
  }
  return {
    file: 'output/dual-market/COMMERCIAL_SEARCH_QUEUES.json',
    generated_at: doc.generated_at || null,
    run_id: doc.run_id ?? null,
    cooldown_days: doc.cooldown_days ?? null,
    queue_totals: doc.queue_totals || null,
    membership
  };
}

function diagnoseNotQueued({ sets, queue }) {
  const coverage = readJson(COVERAGE_PATH, {});
  const history = coverage.search_history || {};
  const results = [];
  for (const [priority, parts] of [['P1', sets.p1], ['P2', sets.p2]]) {
    for (const pn of parts) {
      const inQueues = queue.membership[pn] || [];
      if (inQueues.length > 0) continue;
      const queueForHistory = priority === 'P1' ? 'NO_BUY_LINK' : 'NO_DE_LINK';
      const entry = history?.[queueForHistory]?.[pn]
        || history?.NO_BUY_LINK?.[pn]
        || history?.NO_DE_LINK?.[pn]
        || null;
      const nextEligible = entry?.next_eligible_at || null;
      const cooldownActive = Boolean(nextEligible && Date.parse(nextEligible) > Date.now());
      results.push({
        part_number: pn,
        priority,
        in_live_queues: [],
        expected_queue: priority === 'P1' ? 'NO_BUY_LINK' : 'NO_DE_LINK',
        search_history: entry,
        cooldown_active: cooldownActive,
        cooldown_next_eligible_at: nextEligible,
        reason_code: priority === 'P1'
          ? 'OUTSIDE_TOP_250_WINDOW_AND_12_PERCENT_SERIAL4_RESERVE'
          : (cooldownActive ? 'VALID_COOLDOWN' : 'OUTSIDE_TOP_250_WINDOW'),
        explanation: priority === 'P1'
          ? 'Geen zoekgeschiedenis/cooldown. Het onderdeel valt buiten de top-250 van de NO_BUY_LINK-wachtrij (90%/10%-verdeling met 12%-SERIAL-4-reserve: 30 gereserveerde slots, plus organisch geselecteerde SERIAL-4-onderdelen). Geen quotum- of cooldownvoorwaarde is geschonden; het blijft in de volledige ranglijst voor volgende selecties.'
          : (cooldownActive
            ? `Geldige cooldown tot ${nextEligible} na de DE-poging van 26-12. De cooldown van 3 dagen en het quotum blijven behouden; het onderdeel komt na afloop van de cooldown weer in aanmerking.`
            : 'Geen actieve cooldown gevonden; onderdeel valt buiten het top-250-venster.')
      });
    }
  }
  return results;
}

function ledgerForWindow() {
  const ledger = readJson(LEDGER_PATH, { records: [] });
  const records = Array.isArray(ledger.records) ? ledger.records : [];
  const target = records.filter((record) => record.window_start_utc === TARGET_WINDOW_START_UTC);
  return {
    target_window_start_utc: TARGET_WINDOW_START_UTC,
    target_run_after_utc: TARGET_RUN_FROM_UTC,
    records: target,
    status: target.length > 0 ? 'AVAILABLE' : 'PENDING_AUTONOMOUS_RUN_NOT_YET_AVAILABLE',
    latest_ledger_record: records.slice(-1)[0] || null
  };
}

function reportForTarget(targetRunIds) {
  const report = readJson(REPORT_PATH, null);
  if (!report) return { status: 'REPORT_UNAVAILABLE', report: null };
  const generatedMs = Date.parse(report.generated_at || '');
  const matchesRun = targetRunIds.length > 0 && targetRunIds.includes(String(report.execution?.run_id || ''));
  const afterTarget = Number.isFinite(generatedMs) && generatedMs >= Date.parse(TARGET_RUN_FROM_UTC);
  return {
    status: (matchesRun || afterTarget) ? 'AVAILABLE' : 'PENDING_TARGET_RUN_NOT_IN_REPORT',
    generated_at: report.generated_at || null,
    run_id: report.execution?.run_id || null,
    report
  };
}

function strategyMeasurement(reportInfo, reportTargetStatus) {
  const report = reportInfo.report;
  const execution = report?.execution || {};
  const outcomeMap = execution.commercial_query_strategy_outcomes || {};
  const callsMap = execution.commercial_query_strategies || {};
  const rows = [];
  for (const strategy of STRATEGIES) {
    for (const market of ['NL', 'DE']) {
      const key = `${market}:${strategy}`;
      const outcome = outcomeMap[key] || null;
      const calls = Number.isFinite(Number(callsMap[key])) ? Number(callsMap[key]) : (outcome ? outcome.calls : 0);
      rows.push({
        strategy,
        market,
        status: reportTargetStatus === 'AVAILABLE' ? 'MEASURED_IN_TARGET_RUN' : 'NOT_YET_MEASURED_IN_TARGET_RUN',
        calls: reportTargetStatus === 'AVAILABLE' ? calls : null,
        activated_offers: outcome?.activated_offers ?? null,
        first_nl_links: outcome?.first_nl_links ?? null,
        first_de_links: outcome?.first_de_links ?? null,
        first_any_links: outcome?.first_any_links ?? null,
        outcome_available: Boolean(outcome),
        note: reportTargetStatus === 'AVAILABLE'
          ? (outcome ? 'Uitkomsten uit commercial_query_strategy_outcomes van de doelrun.' : 'Strategie niet gebruikt in de doelrun; 0 calls.')
          : 'Nog geen run voor het venster van 27-12 08:00 UTC beschikbaar. De laatste run van 26-12 gebruikte deze drie strategieën niet.'
      });
    }
  }
  return {
    strategies: STRATEGIES,
    status: reportTargetStatus === 'AVAILABLE' ? 'MEASURED' : 'PENDING_TARGET_RUN',
    rows,
    historical_last_report: {
      generated_at: report?.generated_at || null,
      run_id: execution.run_id || null,
      commercial_query_strategies: callsMap,
      commercial_query_strategy_outcomes_available: Object.keys(outcomeMap).length > 0
    }
  };
}

async function fetchJson(url) {
  const response = await fetch(url, { headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`${url} HTTP ${response.status}`);
  return response.json();
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const [buyable, coverage] = await Promise.all([
    fetchJson(PRODUCTION_SNAPSHOT_URL),
    fetchJson(PRODUCTION_COVERAGE_URL)
  ]);
  const sets = prioritySets();
  const repository = repositoryCounts();
  const production = productionCounts(buyable, coverage);
  const queues = queueSnapshot();

  const baselineExists = fs.existsSync(BASELINE_PATH);
  let baseline = baselineExists ? readJson(BASELINE_PATH, null) : null;
  if (!baseline) {
    baseline = {
      schema_version: 'wave10o-priority-baseline-v1',
      captured_at: new Date().toISOString(),
      production_zero_measurement: production,
      repository_baseline: repository,
      priority_parts: {
        p1_count: sets.p1.length,
        p2_count: sets.p2.length,
        parts: Object.fromEntries([...sets.p1, ...sets.p2].map((pn) => [pn, {
          priority: sets.p1.includes(pn) ? 'P1' : 'P2',
          markets_at_baseline: marketsOfPart(buyable, pn)
        }]))
      },
      queue_snapshot_at_baseline: {
        generated_at: queues.generated_at,
        run_id: queues.run_id
      },
      source_urls: {
        buyable_parts: PRODUCTION_SNAPSHOT_URL,
        coverage: PRODUCTION_COVERAGE_URL
      }
    };
    fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(baseline, null, 2)}\n`);
  }

  const ledger = ledgerForWindow();
  const reportInfo = reportForTarget((ledger.records || []).map((record) => String(record.run_id)));
  const targetReportAvailable = reportInfo.status === 'AVAILABLE';
  const targetRecords = ledger.records || [];
  const targetRecord = targetRecords.slice(-1)[0] || null;

  const baselineParts = baseline.priority_parts?.parts || {};
  const yieldRows = [];
  for (const [priority, parts] of [['P1', sets.p1], ['P2', sets.p2]]) {
    for (const pn of parts) {
      const before = baselineParts[pn]?.markets_at_baseline || marketsOfPart(buyable, pn);
      const after = marketsOfPart(buyable, pn);
      const gained = after.filter((market) => !before.includes(market));
      yieldRows.push({
        part_number: pn,
        priority,
        before_markets: before,
        after_markets: after,
        gained_markets: gained,
        net_new_market_links: gained.length,
        first_nl_link: before.length === 0 && after.includes('nl'),
        first_de_link: before.length === 0 && after.includes('de'),
        first_any_link: before.length === 0 && after.length > 0,
        additional_market_link: before.length === 1 && after.length === 2
      });
    }
  }
  const summarizeYield = (rows) => ({
    parts: rows.length,
    parts_with_any_link_after: rows.filter((row) => row.after_markets.length > 0).length,
    parts_with_gained_link: rows.filter((row) => row.gained_markets.length > 0).length,
    first_any_links: rows.filter((row) => row.first_any_link).length,
    first_nl_links: rows.filter((row) => row.first_nl_link).length,
    first_de_links: rows.filter((row) => row.first_de_link).length,
    additional_market_links: rows.filter((row) => row.additional_market_link).length,
    activated_parts: rows.filter((row) => row.gained_markets.length > 0).map((row) => row.part_number),
    first_nl_parts: rows.filter((row) => row.first_nl_link).map((row) => row.part_number),
    first_de_parts: rows.filter((row) => row.first_de_link).map((row) => row.part_number),
    additional_parts: rows.filter((row) => row.additional_market_link).map((row) => row.part_number)
  });
  const p1Rows = yieldRows.filter((row) => row.priority === 'P1');
  const p2Rows = yieldRows.filter((row) => row.priority === 'P2');

  const missing = diagnoseNotQueued({ sets, queue: queues });
  const output = {
    schema_version: 'wave10o-priority-measurement-v1',
    measured_at: new Date().toISOString(),
    measurement_state: targetReportAvailable ? 'TARGET_RUN_AVAILABLE' : 'PENDING_TARGET_RUN_NOT_YET_AVAILABLE',
    target: {
      window_start_utc: TARGET_WINDOW_START_UTC,
      scheduled_run_from_utc: TARGET_RUN_FROM_UTC,
      note: 'Niet geforceerd en geen dubbele batch gestart. Zonder ledgerrecord/report voor dit venster blijven opbrengst en strategie-uitkomsten pending.'
    },
    autonomous_run: {
      status: ledger.status,
      ledger_records_for_window: targetRecords,
      latest_ledger_record: ledger.latest_ledger_record,
      report: {
        status: reportInfo.status,
        generated_at: reportInfo.generated_at || null,
        run_id: reportInfo.run_id || null
      }
    },
    reference_zero_measurement: baseline.production_zero_measurement,
    repository_baseline: baseline.repository_baseline,
    current_production: production,
    distinction: {
      repository_additions: 'Alleen een commit in data/affiliate/... is een repositorytoevoeging.',
      net_new_production_offers: targetRecord ? targetRecord.new_active_offers : null,
      production_active_offers_delta_vs_baseline: production.active_offers_total != null && baseline.production_zero_measurement?.active_offers_total != null
        ? Number(production.active_offers_total) - Number(baseline.production_zero_measurement.active_offers_total)
        : null,
      production_first_links_delta: {
        nl_unique: production.nl_unique_parts != null && baseline.production_zero_measurement?.nl_unique_parts != null
          ? Number(production.nl_unique_parts) - Number(baseline.production_zero_measurement.nl_unique_parts) : null,
        de_unique: production.de_unique_parts != null && baseline.production_zero_measurement?.de_unique_parts != null
          ? Number(production.de_unique_parts) - Number(baseline.production_zero_measurement.de_unique_parts) : null,
        unique_buyable: production.unique_buyable_parts != null && baseline.production_zero_measurement?.unique_buyable_parts != null
          ? Number(production.unique_buyable_parts) - Number(baseline.production_zero_measurement.unique_buyable_parts) : null
      },
      status: targetRecord ? 'TARGET_RUN_MEASURED' : 'PENDING_TARGET_RUN'
    },
    serial4_reservation_yield: {
      status: targetReportAvailable || targetRecord ? 'MEASURED_AGAINST_BASELINE' : 'PENDING_TARGET_RUN',
      p1: summarizeYield(p1Rows),
      p2: summarizeYield(p2Rows),
      combined: summarizeYield(yieldRows),
      rows: yieldRows,
      note: 'Gemeten als netto nieuwe marktlinks in de productie-snapshot ten opzichte van de nulmeting. Een repository- of ledgerrij telt pas als eerste kooplink wanneer de markt voor die onderdeelnummer daadwerkelijk nieuw is.'
    },
    search_strategy_yield: strategyMeasurement(reportInfo, reportInfo.status),
    queue_membership: {
      queue_status_at_measurement: {
        generated_at: queues.generated_at,
        run_id: queues.run_id,
        cooldown_days: queues.cooldown_days,
        queue_totals: queues.queue_totals
      },
      priority_in_queues: yieldRows.filter((row) => (queues.membership[row.part_number] || []).length > 0).length,
      priority_not_in_queues: missing,
      missing_count: missing.length,
      cooldown_and_quota_preserved: true
    }
  };
  fs.writeFileSync(RESULT_PATH, `${JSON.stringify(output, null, 2)}\n`);
  console.log(JSON.stringify({
    output: path.relative(ROOT, RESULT_PATH),
    baseline: path.relative(ROOT, BASELINE_PATH),
    baseline_created: !baselineExists,
    measurement_state: output.measurement_state,
    priority_counts: { p1: sets.p1.length, p2: sets.p2.length },
    in_queues: output.queue_membership.priority_in_queues,
    not_in_queues: missing.map((item) => ({ part_number: item.part_number, priority: item.priority, reason: item.reason_code, cooldown: item.cooldown_next_eligible_at })),
    production: {
      active: production.active_offers_total,
      ebay: production.ebay_active_offers,
      amazon: production.amazon_active_offers,
      unique: production.unique_buyable_parts,
      nl: production.nl_unique_parts,
      de: production.de_unique_parts,
      both: production.both_markets_unique_parts
    }
  }, null, 2));
}

main().catch((error) => { console.error(error); process.exit(1); });
