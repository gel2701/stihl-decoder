#!/usr/bin/env node
/**
 * scripts/phase124_build_results.mjs
 *
 * Phase 124 — builds the machine-readable results list and final metrics for
 * PHASE124_DUAL_MARKET_EXPANSION_REPORT.md.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { loadEbayOfferStore, loadEbayStoreSummary, ebayOfferKey } from '../src/affiliate/EbayOfferStore.js';

const outDir = path.join(projectRoot, 'output', 'phase124');
const readJson = (filePath, fallback = null) => {
  try {
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback;
  } catch {
    return fallback;
  }
};
const writeJson = (filePath, value) => fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
const norm = value => String(value || '').replace(/[^0-9]/g, '');

const baseline = readJson(path.join(outDir, 'coverage_baseline.json'));
const beforeSnapshot = readJson(path.join(outDir, 'buyable_before.json'));
const afterSnapshot = readJson(path.join(outDir, 'buyable_after.json'));
const coverageAfter = readJson(path.join(outDir, 'coverage_after.json'));
const versionBefore = readJson(path.join(outDir, 'production_before_version.json'));
const quotaBefore = readJson(path.join(outDir, 'quota_before.json'));
const quotaAfter = readJson(path.join(outDir, 'quota_after.json'));
const quotaGate = readJson(path.join(outDir, 'quota_gate.json'));
const workResume = readJson(path.join(outDir, 'workstock_resume.json'));
const reevaluation = readJson(path.join(outDir, 'review_reevaluation.json'));
const receipt = readJson(path.join(outDir, 'ebay_import_receipt.json'));
const offlineRecovery = readJson(path.join(outDir, 'offline_recovery.json'));
const productionChecks = readJson(path.join(outDir, 'production_checks.json'));
const checkpointIndex = readJson(path.join(outDir, 'checkpoint_index.json'));

const baselineDelivery = beforeSnapshot?.delivery_markets_by_part || {};
const baselineNl = new Set();
const baselineDe = new Set();
for (const [part, markets] of Object.entries(baselineDelivery)) {
  const key = norm(part);
  const set = new Set((Array.isArray(markets) ? markets : []).map(value => String(value).toLowerCase()));
  if (set.has('nl')) baselineNl.add(key);
  if (set.has('de')) baselineDe.add(key);
}

const archive = loadEbayOfferStore(path.join(projectRoot, 'data', 'affiliate', 'ebay_offers.json'));
const archiveByKey = new Map();
for (const offer of archive.offers || []) {
  const key = ebayOfferKey(offer.item_id, offer.marketplace, offer.part_number);
  if (key) archiveByKey.set(key, offer);
}
const archiveSummary = loadEbayStoreSummary(path.join(projectRoot, 'data', 'affiliate', 'ebay_offers.json'), { includeRows: false });
const receiptByKey = new Map((receipt.classifications || []).map(row => [
  `${norm(row.part_number)}|${String(row.marketplace).toUpperCase()}|${row.item_id}`,
  row
]));
const importedKeySet = new Set((receipt.imported || []).map(row => (
  `${norm(row.part_number)}|${String(row.marketplace).toUpperCase()}|${row.item_id}`
)));
const productionCheckByKey = new Map((productionChecks?.checks || []).map(row => [
  `${norm(row.part_number)}|${String(row.marketplace).toUpperCase()}|${row.item_id}`,
  row
]));
const workstockByPart = new Map((workResume.rows || []).map(row => [row.part_number, row]));

const candidates = [];
const seen = new Set();
for (const row of (reevaluation.workstock_stored_candidates?.per_candidate || [])) {
  const part = norm(row.part_number);
  const marketplace = String(row.marketplace || '').toUpperCase();
  const key = `${part}|${marketplace}|${row.item_id}`;
  if (seen.has(key)) continue;
  seen.add(key);
  const archiveRecord = archiveByKey.get(ebayOfferKey(row.item_id, marketplace, part)) || null;
  const active = archiveRecord && String(archiveRecord.status || '').toUpperCase() === 'ACTIVE';
  const imported = importedKeySet.has(key);
  const classification = receiptByKey.get(key) || null;
  const activeStatus = active
    ? 'ACTIVE'
    : (row.decision === 'REJECT' ? 'REJECTED' : 'NEEDS_EVIDENCE');
  const record = archiveRecord || {};
  const nlOfferActive = active && record.ships_to_nl === true;
  const deOfferActive = active && record.ships_to_de === true
    && Boolean(record.shipping_evidence_de?.confirmed === true)
    && Boolean(record.affiliate_url_de);
  const firstNl = nlOfferActive && !baselineNl.has(part);
  const firstDe = deOfferActive && !baselineDe.has(part);
  const firstCombined = !baselineNl.has(part) && !baselineDe.has(part) && (firstNl || firstDe);
  candidates.push({
    part_number: part,
    marketplace,
    item_id: row.item_id,
    title: row.title,
    decision: row.decision,
    product_identity_proof: row.product_identity_proof,
    shipping_nl_decision: record.shipping_nl_decision || row.shipping_nl_decision,
    shipping_de_decision: record.shipping_de_decision || row.shipping_de_decision,
    shipping_nl_evidence: record.shipping_evidence || row.shipping_nl_evidence || null,
    shipping_de_evidence: record.shipping_evidence_de || row.shipping_de_evidence || null,
    ships_to_nl: record.ships_to_nl === true,
    ships_to_de: record.ships_to_de === true,
    active_status: activeStatus,
    first_blocking_step: row.first_blocking_step || null,
    reason_codes: row.reason_codes || [],
    evidence_gaps: row.evidence_gaps || [],
    affiliate_url: record.affiliate_url || row.affiliate_url || null,
    detail_source: row.detail_source,
    source: 'PHASE124_OFFLINE_STORED_CANDIDATE',
    commercial_priority: row.commercial_priority || null,
    imported_into_archive: imported,
    imported_classification: classification ? classification.classification : null,
    imported_reason: classification ? classification.reason : null,
    first_nl_buy_opportunity: firstNl,
    first_de_buy_opportunity: firstDe,
    first_combined_buy_opportunity: firstCombined,
    production_check: productionCheckByKey.get(key) || null
  });
}
candidates.sort((a, b) => a.part_number.localeCompare(b.part_number)
  || a.marketplace.localeCompare(b.marketplace)
  || String(a.item_id).localeCompare(String(b.item_id)));

const activeCandidates = candidates.filter(row => row.active_status === 'ACTIVE');
const firstNlParts = [...new Set(candidates.filter(row => row.first_nl_buy_opportunity).map(row => row.part_number))];
const firstDeParts = [...new Set(candidates.filter(row => row.first_de_buy_opportunity).map(row => row.part_number))];
const firstCombinedParts = [...new Set(candidates.filter(row => row.first_combined_buy_opportunity).map(row => row.part_number))];

let finalCoverage = coverageAfter?.strict_measured || null;
let coverageSource = coverageAfter ? 'production_snapshot' : 'projected_from_archive';
if (!finalCoverage) {
  const nlAfter = new Set(baselineNl);
  const deAfter = new Set(baselineDe);
  for (const row of (receipt.imported || [])) {
    const record = archiveByKey.get(ebayOfferKey(row.item_id, row.marketplace, norm(row.part_number)));
    if (!record || String(record.status || '').toUpperCase() !== 'ACTIVE') continue;
    if (record.ships_to_nl === true) nlAfter.add(norm(row.part_number));
    if (record.ships_to_de === true && record.shipping_evidence_de?.confirmed === true && record.affiliate_url_de) {
      deAfter.add(norm(row.part_number));
    }
  }
  const catalogCount = baseline.canonical_parts || 18480;
  finalCoverage = {
    nl_total: nlAfter.size,
    de_total: deAfter.size,
    combined_total: new Set([...nlAfter, ...deAfter]).size,
    both_count: [...nlAfter].filter(part => deAfter.has(part)).length,
    nl_only_count: [...nlAfter].filter(part => !deAfter.has(part)).length,
    de_only_count: [...deAfter].filter(part => !nlAfter.has(part)).length,
    neither_count: Math.max(0, catalogCount - new Set([...nlAfter, ...deAfter]).size)
  };
}
const snapshotAfterMetrics = afterSnapshot ? {
  generated_at: afterSnapshot.generatedAt || null,
  unique_parts_count: afterSnapshot.unique_parts_count ?? null,
  nl_unique_parts_count: afterSnapshot.nl_unique_parts_count ?? null,
  de_unique_parts_count: afterSnapshot.de_unique_parts_count ?? null,
  both_markets_parts_count: afterSnapshot.both_markets_parts_count ?? null,
  nl_only_parts_count: afterSnapshot.nl_only_parts_count ?? null,
  de_only_parts_count: afterSnapshot.de_only_parts_count ?? null,
  ebay_active_offers_count: afterSnapshot.ebay_active_offers_count ?? null,
  ebay_active_parts_count: afterSnapshot.ebay_active_parts_count ?? null,
  amazon_active_offers_count: afterSnapshot.amazon_active_offers_count ?? null,
  amazon_active_parts_count: afterSnapshot.amazon_active_parts_count ?? null,
  active_offers_total: afterSnapshot.active_offers_total ?? null
} : null;
const amazonUnchanged = afterSnapshot
  ? beforeSnapshot.amazon_active_offers_count === afterSnapshot.amazon_active_offers_count
    && beforeSnapshot.amazon_active_parts_count === afterSnapshot.amazon_active_parts_count
  : null;

const importedRows = (receipt.imported || []).map(row => {
  const record = archiveByKey.get(ebayOfferKey(row.item_id, row.marketplace, norm(row.part_number))) || {};
  return {
    ...row,
    part_number: norm(row.part_number),
    marketplace: String(row.marketplace || '').toUpperCase(),
    ships_to_nl: record.ships_to_nl === true,
    ships_to_de: record.ships_to_de === true && record.shipping_evidence_de?.confirmed === true && Boolean(record.affiliate_url_de),
    new_part: row.new_part === true
  };
});

const summary = {
  quota_before_phase: {
    search_remaining: quotaBefore?.search_quota?.remaining ?? null,
    search_limit: quotaBefore?.search_quota?.limit ?? null,
    search_count: quotaBefore?.search_quota?.count ?? null,
    reset: quotaBefore?.search_quota?.reset ?? null
  },
  quota_after: quotaAfter ? {
    search_remaining: quotaAfter?.search_quota?.remaining ?? null,
    search_limit: quotaAfter?.search_quota?.limit ?? null,
    search_count: quotaAfter?.search_quota?.count ?? null,
    reset: quotaAfter?.search_quota?.reset ?? null
  } : null,
  quota_gate: quotaGate,
  browse_api_calls_total: 0,
  browse_api_calls_breakdown: {
    search_calls: 0,
    get_item_calls: 0,
    get_items_calls: 0,
    review_get_item_calls: 0,
    note: 'Quota analytics check only; no Browse search or item call was made because remaining 70 is below the 120 safety reserve.'
  },
  live_researched_parts: 0,
  calls_per_live_researched_part: null,
  workstock: {
    remaining_at_start: workResume.remaining_at_start,
    remaining_reclassified_live: workResume.remaining_reclassified_live,
    previously_researched_parts: workResume.phase123_researched_parts,
    previously_researched_skipped: workResume.previously_researched_skipped,
    previously_deferred_quota: workResume.previously_deferred_quota,
    stored_candidate_parts: workResume.stored_candidate_parts,
    offline_evaluated_parts: workResume.stored_candidate_parts,
    offline_recovered_parts: workResume.offline_recovered_parts,
    new_parts_processed_live: 0,
    remaining_unprocessed_parts: workResume.pending_live_acquisition_parts,
    remaining_unprocessed_by_group: workResume.pending_live_acquisition_by_group,
    batches: 0,
    batch_size_max: 25,
    pending_checkpoints: checkpointIndex?.phase124_pending_checkpoints ?? workResume.pending_live_acquisition_parts,
    phase123_complete_checkpoints: checkpointIndex?.phase123_complete_checkpoints ?? workResume.phase123_researched_parts
  },
  review_reevaluation: {
    network_calls: reevaluation.network_calls ?? 0,
    registry_reuse_count: reevaluation.registery_reuse_count ?? 0,
    parts_with_candidates: reevaluation.workstock_stored_candidates?.parts_with_candidates ?? 0,
    candidates_evaluated: reevaluation.workstock_stored_candidates?.candidates_evaluated ?? 0,
    decisions: reevaluation.workstock_stored_candidates?.decisions ?? {},
    accepted_candidates: reevaluation.workstock_stored_candidates?.accepted_candidates ?? [],
    phase123_carryover_grouping: reevaluation.phase123_carryover_grouping ?? null,
    previous_review_round_reevaluated: 0
  },
  accept_counts: {
    accepted_offers_total: activeCandidates.length + candidates.filter(row => row.decision === 'ACCEPT' && row.active_status !== 'ACTIVE').length,
    accepted_ebay_nl: candidates.filter(row => row.decision === 'ACCEPT' && row.marketplace === 'EBAY_NL').length,
    accepted_ebay_de: candidates.filter(row => row.decision === 'ACCEPT' && row.marketplace === 'EBAY_DE').length,
    accepted_nl_delivery: activeCandidates.filter(row => row.ships_to_nl).length,
    accepted_de_delivery: activeCandidates.filter(row => row.ships_to_de).length
  },
  imported_counts: {
    imported_total: importedRows.length,
    new_active_nl: importedRows.filter(row => row.ships_to_nl).length,
    new_active_de: importedRows.filter(row => row.ships_to_de).length,
    new_active_offers_ebay_nl: importedRows.filter(row => row.marketplace === 'EBAY_NL').length,
    new_active_offers_ebay_de: importedRows.filter(row => row.marketplace === 'EBAY_DE').length,
    new_parts: importedRows.filter(row => row.new_part).length,
    extra_offers_on_buyable_parts: importedRows.filter(row => !row.new_part).length
  },
  first_nl_buy_opportunities: firstNlParts.length,
  first_de_buy_opportunities: firstDeParts.length,
  first_combined_buy_opportunities: firstCombinedParts.length,
  first_nl_parts: firstNlParts,
  first_de_parts: firstDeParts,
  first_combined_parts: firstCombinedParts,
  active_country_upgrades: 0,
  coverage_before: baseline.strict_measured,
  coverage_after: finalCoverage,
  coverage_after_source: coverageSource,
  archive: {
    active_before: receipt.archive?.active_before ?? null,
    active_after: archiveSummary.active,
    nl_before: receipt.archive?.nl_before ?? null,
    nl_after: archiveSummary.nl,
    de_before: receipt.archive?.de_before ?? null,
    de_after: archiveSummary.de,
    active_parts: archiveSummary.activeParts?.size ?? null
  },
  amazon_unchanged: amazonUnchanged,
  offline_recovery: {
    network_calls: 0,
    recovered_parts: offlineRecovery?.recovered?.map(row => row.part_number) ?? [],
    imported: offlineRecovery?.import ?? null,
    archive: offlineRecovery?.archive ?? null,
    no_duplicate_active: offlineRecovery?.import?.added === 1
  },
  production_verification: productionChecks ? {
    checked: productionChecks.checked,
    passed: productionChecks.passed,
    failed: productionChecks.failed,
    nl_pages_checked: productionChecks.nl_pages_checked,
    de_pages_checked: productionChecks.de_pages_checked,
    retention: productionChecks.retention || null
  } : null,
  snapshot_after: snapshotAfterMetrics,
  checkpoint_index: {
    phase123_complete_checkpoints: checkpointIndex?.phase123_complete_checkpoints ?? null,
    phase124_pending_checkpoints: checkpointIndex?.phase124_pending_checkpoints ?? null
  }
};

const output = {
  schema_version: 'phase124-ebay-dual-market-v1',
  phase: '124',
  generated_at: new Date().toISOString(),
  baseline: {
    production_commit: versionBefore?.commit || null,
    snapshot_generated_at: beforeSnapshot?.generatedAt || null,
    strict_measured: baseline.strict_measured,
    snapshot_metrics: baseline.snapshot_metrics
  },
  summary,
  review_recovery: {
    carryover_grouping: reevaluation.phase123_carryover_grouping || null,
    stored_candidates: {
      parts_with_candidates: reevaluation.workstock_stored_candidates?.parts_with_candidates ?? 0,
      candidates_evaluated: reevaluation.workstock_stored_candidates?.candidates_evaluated ?? 0,
      decisions: reevaluation.workstock_stored_candidates?.decisions ?? {},
      accepted_candidates: reevaluation.workstock_stored_candidates?.accepted_candidates ?? []
    }
  },
  import_receipt: {
    counts: receipt.counts,
    import: receipt.import,
    archive: receipt.archive,
    imported: importedRows
  },
  candidates,
  workstock_resume: workResume.rows,
  checkpoints: checkpointIndex
};
writeJson(path.join(outDir, 'phase124_results.json'), output);

const reportSummary = {
  quota_before: summary.quota_before_phase.search_remaining,
  quota_after: summary.quota_after?.search_remaining ?? null,
  quota_decision: quotaGate.decision,
  browse_calls: summary.browse_api_calls_total,
  live_researched_parts: summary.live_researched_parts,
  offline_evaluated_parts: summary.workstock.offline_evaluated_parts,
  offline_recovered_parts: summary.workstock.offline_recovered_parts,
  remaining_unprocessed_parts: summary.workstock.remaining_unprocessed_parts,
  remaining_unprocessed_by_group: summary.workstock.remaining_unprocessed_by_group,
  review_decisions: summary.review_reevaluation.decisions,
  imported_counts: summary.imported_counts,
  first_nl: summary.first_nl_buy_opportunities,
  first_de: summary.first_de_buy_opportunities,
  first_combined: summary.first_combined_buy_opportunities,
  coverage_before: summary.coverage_before,
  coverage_after: summary.coverage_after,
  coverage_after_source: summary.coverage_after_source,
  archive: summary.archive,
  production_verification: summary.production_verification,
  amazon_unchanged: summary.amazon_unchanged,
  candidates_total: candidates.length
};
console.log(JSON.stringify(reportSummary, null, 2));
