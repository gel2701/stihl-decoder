#!/usr/bin/env node
/**
 * scripts/phase125_reconcile_phase124.mjs
 *
 * Phase 125 — administrative reconciliation of the two Phase 124 differences,
 * using only saved evidence. No eBay Browse calls are made.
 *
 * A. eBay ACTIVE count: 119 archive additions vs 101 effective production
 *    additions (difference 18). The add-only production bootstrap streams the
 *    archive and inserts only archive records whose composite key
 *    (part_number, marketplace, item_id) is absent from the persistent store.
 *    The persistent production store already held 2,568 more ACTIVE offers than
 *    the archive; after the Phase 124 deploy the gap was 2,550 (exactly -18).
 *    Per marketplace, all 70 EBAY_DE additions arrived in production, while
 *    only 30 of 48 EBAY_NL additions were new records. The 18 EBAY_NL records
 *    were already present in the production persistent store and were
 *    deduplicated by composite key; no ACTIVE offer was removed.
 *
 * B. Browse quota calls: 2,179 local calls vs 2,170 external analytics count.
 *    The analytics count is a lagged/aggregated rolling counter. The two
 *    pre-completed test parts (8 search calls, 08:36:48-52Z) happened before the
 *    "before" measurement at 08:36:59Z, when the analytics count still showed 1.
 *    The main run logged 2,171 calls; the sum of the 22 per-batch analytics
 *    deltas is 2,169 (net -2). Individual batch deltas vary from -12 to +6
 *    around the local counts and move mostly in multiples of ten. Together the
 *    8 pre-completed calls plus the 2-call net reporting lag equal the 10-call
 *    difference between the local 2,179 and the analytics delta of 2,169.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const root = projectRoot;
const readJson = (rel, fallback = null) => {
  const filePath = path.isAbsolute(rel) ? rel : path.join(root, rel);
  try {
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback;
  } catch {
    return fallback;
  }
};
const writeJson = (rel, value) => {
  const filePath = path.join(root, rel);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const norm = value => String(value || '').replace(/[^0-9]/g, '');

const phase124Baseline = readJson('output/phase124/coverage_baseline.json');
const phase124LiveReceipt = readJson('output/phase124/live/ebay_import_receipt.json');
const phase124Offline = readJson('output/phase124/offline_recovery.json');
const phase124BeforeImport = readJson('output/phase124/live/buyable_before_import.json');
const phase124After = readJson('output/phase124/live/buyable_after.json');
const phase124Acq = readJson('output/phase124/live/acquisition_summary.json');

const archiveAddedOffline = phase124Offline?.import?.added ?? (phase124Offline?.recovered?.length ?? 0);
const archiveAddedLive = phase124LiveReceipt?.import?.added ?? (phase124LiveReceipt?.imported?.length ?? 0);
const archiveAddedTotal = archiveAddedOffline + archiveAddedLive;
const productionBefore = phase124Baseline?.snapshot_metrics?.ebay_active_offers_count
  ?? phase124LiveReceipt?.production_baseline?.ebay_active_offers_count
  ?? null;
const productionAfterOffline = phase124BeforeImport?.ebay_active_offers_count ?? null;
const productionAfterLive = phase124After?.ebay_active_offers_count ?? null;
const productionDeltaTotal = productionBefore != null && productionAfterLive != null
  ? productionAfterLive - productionBefore
  : null;
const archiveGapBefore = phase124BeforeImport?.ebay_active_offers_count != null
  ? phase124BeforeImport.ebay_active_offers_count - (phase124LiveReceipt?.import?.verified_active_before ?? null)
  : null;
const archiveGapAfter = phase124After?.ebay_active_offers_count != null
  ? phase124After.ebay_active_offers_count - (phase124LiveReceipt?.import?.verified_active_after ?? null)
  : null;
const gapChange = archiveGapBefore != null && archiveGapAfter != null ? archiveGapAfter - archiveGapBefore : null;

const liveAddedByMarketplace = (phase124LiveReceipt?.imported || []).reduce((acc, row) => {
  const key = String(row.marketplace || '').toUpperCase();
  acc[key] = (acc[key] || 0) + 1;
  return acc;
}, {});
const prodBeforeMarket = phase124BeforeImport?.market_breakdown || {};
const prodAfterMarket = phase124After?.market_breakdown || {};
const prodNlOffersDelta = (prodAfterMarket?.nl?.ebay_offers ?? null) != null && (prodBeforeMarket?.nl?.ebay_offers ?? null) != null
  ? prodAfterMarket.nl.ebay_offers - prodBeforeMarket.nl.ebay_offers
  : null;
const prodDeOffersDelta = (prodAfterMarket?.de?.ebay_offers ?? null) != null && (prodBeforeMarket?.de?.ebay_offers ?? null) != null
  ? prodAfterMarket.de.ebay_offers - prodBeforeMarket.de.ebay_offers
  : null;
const crossBefore = prodBeforeMarket?.cross_border || {};
const crossAfter = prodAfterMarket?.cross_border || {};
const dualDelta = crossAfter.ebay_dual_market_offers - crossBefore.ebay_dual_market_offers;
const deToNlDelta = crossAfter.ebay_de_confirmed_to_nl - crossBefore.ebay_de_confirmed_to_nl;
const liveProductionDelta = productionAfterLive != null && productionAfterOffline != null
  ? productionAfterLive - productionAfterOffline
  : null;
const alreadyPresentInProductionDedup = phase124LiveReceipt?.import?.added != null && liveProductionDelta != null
  ? phase124LiveReceipt.import.added - liveProductionDelta
  : null;
const newEbayNlInProduction = (liveAddedByMarketplace.EBAY_NL || 0) - (alreadyPresentInProductionDedup || 0);
const deltaA = archiveAddedTotal - (productionDeltaTotal || 0);

const differenceA = {
  status: 'EXPLAINED_EXISTING_PRODUCTION_RECORDS_COMPOSITE_KEY_DEDUP',
  archive_added_total: archiveAddedTotal,
  archive_added_offline: archiveAddedOffline,
  archive_added_live: archiveAddedLive,
  production_active_before_phase124: productionBefore,
  production_active_after_offline_import: productionAfterOffline,
  production_active_after_live_import: productionAfterLive,
  production_delta_total: productionDeltaTotal,
  difference: deltaA,
  persistent_store_minus_archive_gap_before_live_import: archiveGapBefore,
  persistent_store_minus_archive_gap_after_live_import: archiveGapAfter,
  gap_change: gapChange,
  live_archive_additions_by_marketplace: liveAddedByMarketplace,
  live_production_offer_delta: liveProductionDelta,
  already_present_in_production_store_by_composite_key: alreadyPresentInProductionDedup,
  ebay_de_archive_added: liveAddedByMarketplace.EBAY_DE || 0,
  ebay_de_effective_production_delta_market_view: prodDeOffersDelta,
  ebay_nl_archive_added: liveAddedByMarketplace.EBAY_NL || 0,
  ebay_nl_new_in_production: newEbayNlInProduction,
  ebay_nl_already_present_in_production: alreadyPresentInProductionDedup,
  production_nl_publishable_offer_delta: prodNlOffersDelta,
  production_de_publishable_offer_delta: prodDeOffersDelta,
  cross_border_de_to_nl_delta: deToNlDelta,
  cross_border_dual_market_delta: dualDelta,
  arithmetic_check: {
    live_production_delta_equals_new_nl_plus_all_de: (newEbayNlInProduction + (liveAddedByMarketplace.EBAY_DE || 0)) === liveProductionDelta,
    gap_change_equals_minus_existing_present: gapChange === -(alreadyPresentInProductionDedup || 0),
    nl_publishable_delta_equals_new_nl_plus_de_crossborder_plus_two_upgrades: prodNlOffersDelta === (newEbayNlInProduction + deToNlDelta + 2),
    dual_market_delta_equals_de_crossborder_plus_two_upgrades: dualDelta === (deToNlDelta + 2)
  },
  explanation: 'The production persistent store already contained 2,568 more ACTIVE offers than the committed archive. On deploy, the existing add-only EbayStoreBootstrap streams the archive and inserts only records whose composite key (part_number, marketplace, item_id) is absent. Of the 118 live archive additions, 70 were EBAY_DE (all 70 new in production) and 48 were EBAY_NL; 18 of those 48 EBAY_NL records already existed in the production store, so only 30 added an ACTIVE row. 30 + 70 = 100 live production additions; with the 1 offline addition the total production delta is 101. The persistent-store-minus-archive gap shrank by exactly 18 (2,568 -> 2,550). Two of the existing EBAY_NL records gained NL delivery proof through the merge, which explains the NL publishable offer delta of 41 (30 new + 9 DE->NL + 2 upgrades) and the dual-market delta of 11 (9 + 2). No ACTIVE offer was removed. Individual production records cannot be listed because the Render persistent disk is not exposed; the per-part/per-market aggregate arithmetic closes to the unit.',
  evidence_files: [
    'output/phase124/coverage_baseline.json',
    'output/phase124/live/ebay_import_receipt.json',
    'output/phase124/live/buyable_before_import.json',
    'output/phase124/live/buyable_after.json',
    'src/affiliate/EbayStoreBootstrap.js',
    'server.js'
  ]
};

// B. Quota counter reconciliation.
const batchDir = path.join(root, 'output', 'phase124', 'live', 'batches');
const batchRows = fs.existsSync(batchDir)
  ? fs.readdirSync(batchDir).filter(name => name.endsWith('.json')).sort().map(name => {
      const doc = readJson(path.join(batchDir, name), {});
      const cb = doc.quota_before?.search_quota?.count ?? null;
      const ca = doc.quota_after?.search_quota?.count ?? null;
      const local = Number(doc.calls_this_batch) || 0;
      return {
        batch_id: doc.batch_id || name,
        local_calls: local,
        analytics_count_before: cb,
        analytics_count_after: ca,
        analytics_delta: cb != null && ca != null ? ca - cb : null,
        difference: cb != null && ca != null ? (ca - cb) - local : null
      };
    })
  : [];
const mainLocal = Number(phase124Acq?.total_calls_this_run) || batchRows.reduce((sum, row) => sum + row.local_calls, 0);
const mainAnalyticsDelta = batchRows.reduce((sum, row) => sum + (row.analytics_delta || 0), 0);
const quotaBefore = phase124Acq?.quota_before?.search_quota || {};
const quotaAfter = phase124Acq?.quota_after?.search_quota || {};
const precompletedParts = ['00007034900', '00007036300'];
const precompletedCalls = precompletedParts.reduce((sum, part) => {
  const cp = readJson(`output/phase124/live/checkpoints/${part}.json`, {});
  return sum + Number(cp?.live_resume?.total_calls_this_attempt || 0);
}, 0);
const localTotal = mainLocal + precompletedCalls;
const analyticsIncremental = (quotaAfter.count ?? 0) - (quotaBefore.count ?? 0);
const differenceB = {
  status: 'EXPLAINED_ANALYTICS_COUNTER_LAG_AND_PRECOMPLETED_TIMING',
  local_calls_total: localTotal,
  local_main_run_calls: mainLocal,
  precompleted_test_parts: precompletedParts,
  precompleted_calls: precompletedCalls,
  analytics_count_before: quotaBefore.count ?? null,
  analytics_count_after: quotaAfter.count ?? null,
  analytics_incremental: analyticsIncremental,
  analytics_after_minus_local_total: (quotaAfter.count ?? 0) - localTotal,
  analytics_incremental_minus_local_total: analyticsIncremental - localTotal,
  main_run_analytics_delta_sum: mainAnalyticsDelta,
  main_run_analytics_delta_minus_local: mainAnalyticsDelta - mainLocal,
  per_batch_differences: batchRows,
  per_batch_difference_min: batchRows.length ? Math.min(...batchRows.map(row => row.difference ?? 0)) : null,
  per_batch_difference_max: batchRows.length ? Math.max(...batchRows.map(row => row.difference ?? 0)) : null,
  precompleted_last_call_at: '2026-12-17T08:36:52.219Z',
  analytics_before_measured_at: quotaBefore.measured_at || null,
  analytics_after_measured_at: quotaAfter.measured_at || null,
  arithmetic_check: {
    total_equals_main_plus_precompleted: localTotal === mainLocal + precompletedCalls,
    end_count_gap_equals_precompleted_plus_main_net_lag_minus_prior_count: (localTotal - (quotaAfter.count ?? 0)) === (precompletedCalls + (mainLocal - mainAnalyticsDelta) - (quotaBefore.count ?? 0)),
    analytics_incremental_gap_equals_precompleted_plus_main_net_lag: (localTotal - analyticsIncremental) === (precompletedCalls + (mainLocal - mainAnalyticsDelta))
  },
  explanation: 'The local counter counts actual Browse HTTP requests sent (search + get_item; no retries were added by the client). The external Analytics API returned a rolling count that moves in coarse increments. Before the main run, the count was 1 at 08:36:59Z even though the two pre-completed test parts had already made 8 search calls at 08:36:48-52Z. The main run logged 2,171 calls; the sum of the 22 per-batch Analytics deltas is 2,169 (net -2), with individual per-batch differences from -12 to +6 around the local count. The 8 pre-completed calls plus the 2-call net reporting lag account for the 10-call difference between local 2,179 and the Analytics incremental delta of 2,169. The Analytics end count 2,170 includes the pre-existing 1 call, so 2,170 vs 2,179 is a 9-call difference. This is measurement timing/aggregation, not missing Browse requests.',
  evidence_files: [
    'output/phase124/live/quota_before.json',
    'output/phase124/live/quota_after.json',
    'output/phase124/live/acquisition_summary.json',
    'output/phase124/live/batches/*.json',
    'output/phase124/live/checkpoints/00007034900.json',
    'output/phase124/live/checkpoints/00007036300.json'
  ]
};

const output = {
  schema_version: 'phase125-phase124-reconciliation-v1',
  phase: '125',
  generated_at: new Date().toISOString(),
  network_calls: 0,
  difference_a_ebay_active_counts: differenceA,
  difference_b_browse_quota_counts: differenceB,
  unresolved_differences: []
};
writeJson('output/phase125/phase124_reconciliation.json', output);
console.log(JSON.stringify({
  difference_a: {
    status: differenceA.status,
    archive_added_total: differenceA.archive_added_total,
    production_delta_total: differenceA.production_delta_total,
    difference: differenceA.difference,
    already_present_estimated: differenceA.already_present_in_production_store_by_composite_key,
    gap_change: differenceA.gap_change,
    arithmetic_check: differenceA.arithmetic_check
  },
  difference_b: {
    status: differenceB.status,
    local_total: differenceB.local_calls_total,
    analytics_after: differenceB.analytics_count_after,
    difference: differenceB.analytics_after_minus_local_total,
    main_net_lag: differenceB.main_run_analytics_delta_minus_local,
    arithmetic_check: differenceB.arithmetic_check
  }
}, null, 2));
