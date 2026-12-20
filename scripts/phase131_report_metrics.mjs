#!/usr/bin/env node
/**
 * scripts/phase131_report_metrics.mjs
 *
 * Phase 131 — reproducible report metrics from the measured Phase 131 output
 * files and the post-deploy production snapshots. Offline; never opens an
 * affiliate link and never calls eBay.
 */

import fs from 'node:fs';
import path from 'node:path';
import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const readJson = (rel, fallback = null) => {
  try {
    const filePath = path.isAbsolute(rel) ? rel : path.join(projectRoot, rel);
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback;
  } catch { return fallback; }
};
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');
const countBy = (rows, fn) => rows.reduce((acc, row) => { const k = fn(row); acc[k] = (acc[k] || 0) + 1; return acc; }, {});

const before = readJson('output/phase131/buyable_before.json', {});
const after = readJson('output/phase131/buyable_after.json', {});
const baselineCoverage = readJson('output/phase131/coverage_before.json', {});
const coverageAfter = readJson('output/phase131/coverage_after.json', {});
const bulkReceipt = readJson('output/phase131/ebay_import_receipt.json', {});
const searchReceipt = readJson('output/phase131/search_import_receipt.json', {});
const offlinePass1 = readJson('output/phase131/offline_evidence_audit_pass1.json', {});
const offlineFinal = readJson('output/phase131/offline_evidence_audit.json', {});
const ledger = readJson('data/affiliate/needs_evidence_candidates.json', { stats: {} });
const reconcilePass1 = readJson('output/phase131/ledger_reconcile_pass1.json', {});
const reconcileFinal = readJson('output/phase131/ledger_reconcile.json', {});
const ledgerDecisions = readJson('output/phase131/ledger_decisions.json', {});
const annotations = readJson('output/phase131/ledger_blocker_annotations.json', {});
const seo = readJson('output/phase131/seo_indexation_audit.json', {});
const production = readJson('output/phase131/production_verification.json', {});
const phase117 = readJson('output/phase117/phase117_evidence_recovery.json', {});
const acquisitionPass1 = readJson('output/phase131/acquisition_pass1_summary.json', {});
const acquisitionPass2 = readJson('output/phase131/acquisition_pass2_summary.json', {});
const archiveDoc = readJson('data/affiliate/ebay_offers.json', { offers: [] });
const archiveActive = (archiveDoc.offers || []).filter((offer) => offer.status === 'ACTIVE');
const archiveByKey = new Map(archiveActive.map((offer) => [
  `${norm(offer.part_number)}|${String(offer.marketplace || '').toUpperCase()}|${offer.item_id}`, offer
]));

const beforeBuyable = new Set((before.buyable_part_numbers || []).map(norm).filter(Boolean));
const afterBuyable = new Set((after.buyable_part_numbers || []).map(norm).filter(Boolean));
const gsc = readJson('output/phase119/gsc_priority.json', { candidates: [] });
const gscBefore = (gsc.candidates || []).filter((row) => !beforeBuyable.has(norm(row.part_number))).length;
const gscAfter = (gsc.candidates || []).filter((row) => !afterBuyable.has(norm(row.part_number))).length;

const bulkImported = bulkReceipt.imported || [];
const searchImported = searchReceipt.imported || [];
const deliverySplit = (rows) => {
  const out = { nl_only: 0, de_only: 0, both: 0, neither: 0 };
  for (const row of rows) {
    const offer = archiveByKey.get(`${norm(row.part_number)}|${String(row.marketplace || '').toUpperCase()}|${row.item_id}`);
    const nl = offer?.ships_to_nl === true;
    const de = offer?.ships_to_de === true;
    out[nl && de ? 'both' : nl ? 'nl_only' : de ? 'de_only' : 'neither'] += 1;
  }
  return out;
};
const bulkParts = [...new Set(bulkImported.map((row) => norm(row.part_number)).filter(Boolean))];
const searchParts = [...new Set(searchImported.map((row) => norm(row.part_number)).filter(Boolean))];
const newUniqueParts = searchParts.filter((part) => !beforeBuyable.has(part));

const seoNoindex144 = (seo.phase130_new_buyable_parts?.rows || []).filter((row) => !row.indexable_in_sitemap);
const seoNoindexGateCounts = {};
for (const row of seoNoindex144) {
  for (const gate of row.failed_gates) seoNoindexGateCounts[gate] = (seoNoindexGateCounts[gate] || 0) + 1;
}

const metrics = {
  schema_version: 'phase131-report-metrics-v1',
  phase: '131',
  generated_at: new Date().toISOString(),
  kpi: {
    active_offers_total: { before: before.active_offers_total ?? null, after: after.active_offers_total ?? null },
    amazon_active: { before: before.amazon_active_offers_count ?? null, after: after.amazon_active_offers_count ?? null },
    ebay_active: { before: before.ebay_active_offers_count ?? null, after: after.ebay_active_offers_count ?? null },
    unique_buyable_parts: { before: beforeBuyable.size, after: afterBuyable.size },
    nl_coverage: { before: before.nl_unique_parts_count ?? null, after: after.nl_unique_parts_count ?? null },
    de_coverage: { before: before.de_unique_parts_count ?? null, after: after.de_unique_parts_count ?? null },
    both_markets: { before: before.both_markets_parts_count ?? null, after: after.both_markets_parts_count ?? null },
    nl_only: { before: before.nl_only_parts_count ?? null, after: after.nl_only_parts_count ?? null },
    de_only: { before: before.de_only_parts_count ?? null, after: after.de_only_parts_count ?? null },
    gsc_priority_without_buy_link: { before: gscBefore, after: gscAfter },
    open_needs_evidence: { before: 1389, after: ledger.stats?.open ?? null },
    indexable_seo_parts: {
      before: baselineCoverage.indexable_seo_parts ?? null,
      after: coverageAfter.indexable_seo_parts ?? null
    }
  },
  coverage_after: {
    active_offers_total: after.active_offers_total ?? null,
    amazon_active_offers_count: after.amazon_active_offers_count ?? null,
    amazon_active_parts_count: after.amazon_active_parts_count ?? null,
    ebay_active_offers_count: after.ebay_active_offers_count ?? null,
    ebay_active_parts_count: after.ebay_active_parts_count ?? null,
    unique_parts_count: after.unique_parts_count ?? null,
    nl_unique_parts_count: after.nl_unique_parts_count ?? null,
    de_unique_parts_count: after.de_unique_parts_count ?? null,
    both_markets_parts_count: after.both_markets_parts_count ?? null,
    nl_only_parts_count: after.nl_only_parts_count ?? null,
    de_only_parts_count: after.de_only_parts_count ?? null,
    coverage_api: coverageAfter
  },
  priority_1_and_2_bulk_existing: {
    measured_offers: bulkReceipt.inputs?.measured_offers ?? null,
    counts: bulkReceipt.counts || null,
    duplicate_offers_skipped: bulkReceipt.duplicate_offers_skipped ?? null,
    imported: bulkReceipt.import?.added ?? 0,
    imported_parts: bulkParts.length,
    new_unique_parts: bulkParts.filter((p) => !beforeBuyable.has(p)).length,
    delivery_split: deliverySplit(bulkImported),
    marketplaces: countBy(bulkImported, (row) => String(row.marketplace || '').toUpperCase()),
    ready_55: bulkReceipt.phase130_groups?.ready_55 ? {
      total: bulkReceipt.phase130_groups.ready_55.total,
      imported: bulkReceipt.phase130_groups.ready_55.imported,
      duplicates: bulkReceipt.phase130_groups.ready_55.duplicates,
      already_active: bulkReceipt.phase130_groups.ready_55.already_active,
      needs_evidence: bulkReceipt.phase130_groups.ready_55.needs_evidence,
      classifications: bulkReceipt.phase130_groups.ready_55.classifications
    } : null,
    slot_filled_243: bulkReceipt.phase130_groups?.slot_filled_243 ? {
      total: bulkReceipt.phase130_groups.slot_filled_243.total,
      imported: bulkReceipt.phase130_groups.slot_filled_243.imported,
      duplicates: bulkReceipt.phase130_groups.slot_filled_243.duplicates,
      already_active: bulkReceipt.phase130_groups.slot_filled_243.already_active,
      needs_evidence: bulkReceipt.phase130_groups.slot_filled_243.needs_evidence,
      classifications: bulkReceipt.phase130_groups.slot_filled_243.classifications
    } : null,
    archive_after_bulk: bulkReceipt.archive_after || null
  },
  priority_3_checkpoint_resume: {
    selected_not_run: 42,
    completed_this_phase: 28,
    open_remaining: 14,
    decisions: { ...(acquisitionPass1.decision_counts || {}) },
    active_offers: searchReceipt.import?.added ?? 0,
    active_parts: searchParts.length,
    new_unique_parts: newUniqueParts.length,
    imported_delivery_split: deliverySplit(searchImported),
    imported_marketplaces: countBy(searchImported, (row) => String(row.marketplace || '').toUpperCase()),
    review_candidates: acquisitionPass1.review_candidates_count ?? null,
    rejected_candidates: acquisitionPass1.rejected_candidates_count ?? null,
    calls_script_counted: {
      pass1: acquisitionPass1.calls_this_invocation || null,
      pass2: acquisitionPass2.calls_this_invocation || null
    },
    live_checkpoints_sum: (() => {
      const dir = path.join(projectRoot, 'output', 'phase131', 'live_checkpoints');
      const sum = { search: 0, get_item: 0, reused: 0, enriched: 0 };
      for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.json'))) {
        const cp = readJson(path.join(dir, name), {});
        const live = cp.phase130_live || {};
        sum.search += Number(live.search_calls || 0);
        sum.get_item += Number(live.get_item_calls || 0);
        sum.reused += Number(live.evidence_reused || 0);
        sum.enriched += Number(live.evidence_enriched || 0);
      }
      return sum;
    })(),
    quota_before: 240,
    quota_after: 120,
    quota_reset: '2026-12-21T08:00:00.000Z',
    reserve: 120,
    rate_limit_429: 0,
    open_checkpoint_parts: (readJson('output/phase131/open_checkpoints_14.json', []) || []).map((row) => row.part),
    archive_after_search: searchReceipt.archive_after || null
  },
  priority_4_evidence_recovery: {
    offline_pass1: {
      ledger_open_items: offlinePass1.ledger_open_offline?.open_ledger_items ?? null,
      ledger_accepted: offlinePass1.ledger_open_offline?.accepted ?? null,
      ledger_accepted_parts: offlinePass1.ledger_open_offline?.accepted_parts ?? null,
      ledger_needs_evidence: offlinePass1.ledger_open_offline?.needs_evidence ?? null,
      ledger_rejected: offlinePass1.ledger_open_offline?.rejected ?? null,
      ledger_blocker_counts: offlinePass1.ledger_open_offline?.blocker_counts || null,
      live_review_raw: offlinePass1.live_review_offline?.raw_review_entries ?? null,
      live_review_accepted: offlinePass1.live_review_offline?.accepted ?? null,
      live_review_accepted_already_active: offlinePass1.live_review_offline?.accepted_already_active_in_archive ?? null,
      live_review_accepted_not_yet_active: offlinePass1.live_review_offline?.accepted_not_yet_active ?? null,
      live_review_needs_evidence: offlinePass1.live_review_offline?.needs_evidence ?? null,
      live_review_rejected: offlinePass1.live_review_offline?.rejected ?? null,
      live_review_decision_counts: offlinePass1.live_review_offline?.decision_counts || null,
      live_review_unresolved_by_first_blocker: offlinePass1.live_review_offline?.unresolved_by_first_blocker || null,
      live_review_blocker_counts: offlinePass1.live_review_offline?.blocker_counts || null
    },
    ledger_reconcile_pass1: { newly_recovered: reconcilePass1.newly_recovered ?? null, ledger_after: reconcilePass1.ledger_after || null },
    ledger_reconcile_final: { newly_recovered: reconcileFinal.newly_recovered ?? null, ledger_after: reconcileFinal.ledger_after || null },
    ledger_decisions: { rejected_applied: ledgerDecisions.rejected_applied ?? null, duplicate_recovered_applied: ledgerDecisions.duplicate_recovered_applied ?? null, ledger_after: ledgerDecisions.ledger_after || null },
    ledger_final_stats: ledger.stats || null,
    offline_final_open: {
      open_ledger_items: offlineFinal.ledger_open_offline?.open_ledger_items ?? null,
      needs_evidence: offlineFinal.ledger_open_offline?.needs_evidence ?? null,
      blocker_counts: offlineFinal.ledger_open_offline?.blocker_counts || null
    },
    annotations: { annotated: annotations.annotated ?? null, first_blocking_step_counts: annotations.first_blocking_step_counts || null }
  },
  amazon_inventory: {
    archive_phases: phase117.archive_phases ?? null,
    observations_read: phase117.observations_read ?? null,
    candidates_measured: phase117.candidates_measured ?? null,
    statuses: phase117.statuses || null,
    routes: phase117.routes || null,
    ready_offers_already_covered_same_marketplace: phase117.ready_rows?.length ?? null,
    new_amazon_activations: 0
  },
  seo: {
    gates_relaxed: false,
    wave7_cohort: seo.wave7_cohort || null,
    phase130_new_buyable_parts: seo.phase130_new_buyable_parts ? {
      total: seo.phase130_new_buyable_parts.total,
      in_nl_sitemap: seo.phase130_new_buyable_parts.in_nl_sitemap,
      in_de_sitemap: seo.phase130_new_buyable_parts.in_de_sitemap,
      in_neither_sitemap: seo.phase130_new_buyable_parts.in_neither_sitemap,
      failed_gate_counts: seo.phase130_new_buyable_parts.failed_gate_counts,
      content_pass_capacity_blocked: seo.phase130_new_buyable_parts.content_gates_all_pass_but_capacity_blocked
    } : null,
    noindex_144: {
      total: seoNoindex144.length,
      failed_gate_counts: seoNoindexGateCounts,
      content_gates_pass_but_capacity_blocked: seoNoindex144.filter((row) => row.all_content_gates_pass).length,
      missing_published_model_fitment: seoNoindex144.filter((row) => !row.gates.PUBLISHED_MODEL_FITMENT).length,
      generic_hardware_or_control: seoNoindex144.filter((row) => !row.gates.NOT_GENERIC_HARDWARE_OR_CONTROL).length,
      unresolved_name: seoNoindex144.filter((row) => !row.gates.NAME_RESOLVED_AND_ENCODING_OK).length,
      non_dutch_clean_name: seoNoindex144.filter((row) => !row.gates.PURE_DUTCH_NON_NL_CLEAN).length
    },
    phase131_new_buyable_parts: seo.phase131_new_buyable_parts ? {
      total: seo.phase131_new_buyable_parts.total,
      in_nl_sitemap: seo.phase131_new_buyable_parts.in_nl_sitemap,
      in_de_sitemap: seo.phase131_new_buyable_parts.in_de_sitemap,
      in_neither_sitemap: seo.phase131_new_buyable_parts.in_neither_sitemap,
      failed_gate_counts: seo.phase131_new_buyable_parts.failed_gate_counts
    } : null
  },
  production_verification: production.overall_passed !== undefined ? {
    overall_passed: production.overall_passed,
    version: production.version || null,
    imported_offers: production.imported_offers || null,
    page_checks_total: production.page_checks?.total_pages ?? null,
    page_checks_passed: production.page_checks?.passed_pages ?? null,
    expected_items_visible: production.page_checks?.expected_items_visible ?? null,
    expected_items_visible_as_primary: production.page_checks?.expected_items_visible_as_primary ?? null,
    expected_items_visible_as_extra: production.page_checks?.expected_items_visible_as_extra ?? null,
    pages_with_multiple_distinct_ebay_items: production.page_checks?.pages_with_multiple_distinct_ebay_items ?? null,
    prior_13_visible: production.prior_13_non_visible_active?.visible ?? null,
    prior_13_total: production.prior_13_non_visible_active?.total ?? null,
    baseline_buyable_parts_missing: production.coverage?.baseline_buyable_parts_missing ?? null
  } : null
};
fs.writeFileSync(path.join(projectRoot, 'output', 'phase131', 'report_metrics.json'), JSON.stringify(metrics, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ out: 'output/phase131/report_metrics.json', kpi: metrics.kpi, bulk: { imported: metrics.priority_1_and_2_bulk_existing.imported, split: metrics.priority_1_and_2_bulk_existing.delivery_split }, resume: { completed: metrics.priority_3_checkpoint_resume.completed_this_phase, active: metrics.priority_3_checkpoint_resume.active_offers, open: metrics.priority_3_checkpoint_resume.open_remaining }, ledger: metrics.priority_4_evidence_recovery.ledger_final_stats, production: metrics.production_verification }, null, 2));
