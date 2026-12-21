#!/usr/bin/env node
/**
 * scripts/phase125_build_live_results.mjs
 *
 * Phase 125 — builds the machine-readable results for the Wave 5 live
 * acquisition and its post-deploy production verification.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { loadEbayOfferStore, loadEbayStoreSummary, ebayOfferKey } from '../src/affiliate/EbayOfferStore.js';

const baseDir = path.join(projectRoot, 'output', 'phase125');
const liveDir = path.join(baseDir, 'live');
const readJson = (filePath, fallback = null) => {
  try {
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback;
  } catch {
    return fallback;
  }
};
const writeJson = (filePath, value) => fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
const norm = value => String(value || '').replace(/[^0-9]/g, '');

const acquisition = readJson(path.join(liveDir, 'acquisition_summary.json'));
const checkpointAfter = readJson(path.join(liveDir, 'checkpoint_index_after.json'));
const receipt = readJson(path.join(liveDir, 'ebay_import_receipt.json'));
const productionChecks = readJson(path.join(liveDir, 'production_checks.json'));
const coverageAfter = readJson(path.join(liveDir, 'coverage_after.json'));
const versionAfter = readJson(path.join(liveDir, 'version_after.json'));
const buyableBeforeImport = readJson(path.join(liveDir, 'buyable_before_import.json'));
const buyableAfter = readJson(path.join(liveDir, 'buyable_after.json'));
const baselineCoverage = readJson(path.join(baseDir, 'coverage_baseline.json'));
const offlineRecovery = readJson(path.join(baseDir, 'offline_recovery.json'));
const workstockSummary = readJson(path.join(baseDir, 'workstock_summary.json'));
const recoveryStock = readJson(path.join(baseDir, 'recovery_stock.json'));
const reviewReevaluation = readJson(path.join(baseDir, 'review_reevaluation.json'));

const batchFiles = fs.readdirSync(path.join(liveDir, 'batches')).filter(name => name.endsWith('.json'));
const batchDocs = batchFiles.map(name => readJson(path.join(liveDir, 'batches', name))).filter(Boolean)
  .sort((a, b) => (a.batch_number || 0) - (b.batch_number || 0));

const archive = loadEbayOfferStore(path.join(projectRoot, 'data', 'affiliate', 'ebay_offers.json'));
const archiveByKey = new Map((archive.offers || []).map(offer => [
  ebayOfferKey(offer.item_id, offer.marketplace, offer.part_number),
  offer
]));
const archiveSummary = loadEbayStoreSummary(path.join(projectRoot, 'data', 'affiliate', 'ebay_offers.json'), { includeRows: false });

const baselineDelivery = buyableBeforeImport?.delivery_markets_by_part || {};
const baselineNl = new Set();
const baselineDe = new Set();
for (const [part, markets] of Object.entries(baselineDelivery)) {
  const key = norm(part);
  const set = new Set((Array.isArray(markets) ? markets : []).map(value => String(value).toLowerCase()));
  if (set.has('nl')) baselineNl.add(key);
  if (set.has('de')) baselineDe.add(key);
}

const productionCheckByKey = new Map((productionChecks?.checks || []).map(row => [
  `${norm(row.part_number)}|${String(row.marketplace || '').toUpperCase()}|${row.item_id}`,
  row
]));
const candidates = [];
const seenCandidateKeys = new Set();
for (const doc of batchDocs) {
  for (const partResult of (doc.part_results || [])) {
    for (const offer of (partResult.active_candidates || [])) {
      const part = norm(offer.part_number || partResult.part_number);
      const marketplace = String(offer.marketplace || offer.marketplaceId || '').toUpperCase();
      const key = `${part}|${marketplace}|${offer.item_id}`;
      if (!part || !marketplace || !offer.item_id || seenCandidateKeys.has(key)) continue;
      seenCandidateKeys.add(key);
      const record = archiveByKey.get(ebayOfferKey(offer.item_id, marketplace, part)) || {};
      const shipsToNl = record.ships_to_nl === true;
      const shipsToDe = record.ships_to_de === true
        && record.shipping_evidence_de?.confirmed === true
        && Boolean(record.affiliate_url_de);
      const imported = (receipt.imported || []).some(row => (
        norm(row.part_number) === part
        && String(row.marketplace || '').toUpperCase() === marketplace
        && row.item_id === offer.item_id
      ));
      const firstNl = imported && shipsToNl && !baselineNl.has(part);
      const firstDe = imported && shipsToDe && !baselineDe.has(part);
      const firstCombined = imported && !baselineNl.has(part) && !baselineDe.has(part) && (firstNl || firstDe);
      candidates.push({
        part_number: part,
        phase125_group: partResult.phase125_group || null,
        phase125_rank: partResult.rank ?? null,
        marketplace,
        item_id: offer.item_id,
        title: offer.title || record.title || '',
        match_type: offer.match_type || record.match_type || null,
        decision: 'ACCEPT',
        active_status: 'ACTIVE',
        ships_to_nl: shipsToNl,
        ships_to_de: shipsToDe,
        shipping_nl_decision: record.shipping_status || offer.shipping_nl_decision || null,
        shipping_de_decision: record.shipping_status_de || offer.shipping_de_decision || null,
        shipping_nl_evidence: record.shipping_evidence || offer.shipping_nl_evidence || null,
        shipping_de_evidence: record.shipping_evidence_de || offer.shipping_de_evidence || null,
        affiliate_url: record.affiliate_url || offer.affiliate_url || null,
        affiliate_url_de: record.affiliate_url_de || null,
        brand: record.brand || offer.brand || null,
        seller_name: record.seller_name || offer.seller_name || null,
        imported_into_archive: imported,
        first_nl_buy_opportunity: firstNl,
        first_de_buy_opportunity: firstDe,
        first_combined_buy_opportunity: firstCombined,
        production_check: productionCheckByKey.get(key) || null
      });
    }
  }
}
// Include offline-recovered stored offers as ACCEPT candidates of this phase.
for (const row of (offlineRecovery?.recovered || [])) {
  const part = norm(row.part_number);
  const marketplace = String(row.marketplace || '').toUpperCase();
  const key = `${part}|${marketplace}|${row.item_id}`;
  if (!part || !marketplace || !row.item_id || seenCandidateKeys.has(key)) continue;
  seenCandidateKeys.add(key);
  const record = archiveByKey.get(ebayOfferKey(row.item_id, marketplace, part)) || {};
  const shipsToNl = record.ships_to_nl === true;
  const shipsToDe = record.ships_to_de === true
    && record.shipping_evidence_de?.confirmed === true
    && Boolean(record.affiliate_url_de);
  const imported = (receipt.imported || []).some(item => (
    norm(item.part_number) === part
    && String(item.marketplace || '').toUpperCase() === marketplace
    && item.item_id === row.item_id
  ));
  const firstNl = imported && shipsToNl && !baselineNl.has(part);
  const firstDe = imported && shipsToDe && !baselineDe.has(part);
  const firstCombined = imported && !baselineNl.has(part) && !baselineDe.has(part) && (firstNl || firstDe);
  candidates.push({
    part_number: part,
    phase125_group: null,
    phase125_rank: null,
    marketplace,
    item_id: row.item_id,
    title: row.title || record.title || '',
    match_type: row.match_type || record.match_type || null,
    decision: 'ACCEPT',
    active_status: 'ACTIVE',
    ships_to_nl: shipsToNl,
    ships_to_de: shipsToDe,
    shipping_nl_decision: record.shipping_status || row.shipping_nl_decision || null,
    shipping_de_decision: record.shipping_status_de || row.shipping_de_decision || null,
    shipping_nl_evidence: record.shipping_evidence || null,
    shipping_de_evidence: record.shipping_evidence_de || null,
    affiliate_url: record.affiliate_url || null,
    affiliate_url_de: record.affiliate_url_de || null,
    brand: record.brand || row.brand || null,
    seller_name: record.seller_name || row.seller_name || null,
    source: 'PHASE125_OFFLINE_STORED_CANDIDATE',
    imported_into_archive: imported,
    first_nl_buy_opportunity: firstNl,
    first_de_buy_opportunity: firstDe,
    first_combined_buy_opportunity: firstCombined,
    production_check: productionCheckByKey.get(key) || null
  });
}
candidates.sort((a, b) => a.part_number.localeCompare(b.part_number)
  || a.marketplace.localeCompare(b.marketplace)
  || String(a.item_id).localeCompare(String(b.item_id)));

const importedRows = (receipt.imported || []).map(row => {
  const part = norm(row.part_number);
  const marketplace = String(row.marketplace || '').toUpperCase();
  const record = archiveByKey.get(ebayOfferKey(row.item_id, marketplace, part)) || {};
  return {
    ...row,
    part_number: part,
    marketplace,
    ships_to_nl: record.ships_to_nl === true,
    ships_to_de: record.ships_to_de === true
      && record.shipping_evidence_de?.confirmed === true
      && Boolean(record.affiliate_url_de),
    new_part: row.new_part === true,
    production_check: productionCheckByKey.get(`${part}|${marketplace}|${row.item_id}`) || null
  };
});
const upgradeRows = (receipt.phase125_live_active_country_upgrades?.upgrades || []).map(row => {
  const part = norm(row.part_number);
  const marketplace = String(row.marketplace || '').toUpperCase();
  const record = archiveByKey.get(ebayOfferKey(row.item_id, marketplace, part)) || {};
  return {
    ...row,
    part_number: part,
    marketplace,
    ships_to_nl: record.ships_to_nl === true,
    ships_to_de: record.ships_to_de === true
      && record.shipping_evidence_de?.confirmed === true
      && Boolean(record.affiliate_url_de),
    production_check: productionCheckByKey.get(`${part}|${marketplace}|${row.item_id}`) || null
  };
});

const firstNlParts = [...new Set(candidates.filter(row => row.first_nl_buy_opportunity).map(row => row.part_number))];
const firstDeParts = [...new Set(candidates.filter(row => row.first_de_buy_opportunity).map(row => row.part_number))];
const firstCombinedParts = [...new Set(candidates.filter(row => row.first_combined_buy_opportunity).map(row => row.part_number))];
const precompletedRows = batchDocs.flatMap(doc => (doc.part_results || [])
  .filter(row => row.skipped === 'CHECKPOINT_ALREADY_COMPLETE'));
const precompletedParts = precompletedRows.map(row => norm(row.part_number));
const precompletedCalls = precompletedParts.reduce((sum, part) => {
  const checkpoint = readJson(path.join(liveDir, 'checkpoints', `${part}.json`));
  return sum + Number(checkpoint?.live_resume?.total_calls_this_attempt || 0);
}, 0);
const upgradeFirstNl = upgradeRows.filter(row => row.adds_nl && !baselineNl.has(row.part_number)).map(row => row.part_number);
const upgradeFirstDe = upgradeRows.filter(row => row.adds_de && !baselineDe.has(row.part_number)).map(row => row.part_number);
for (const part of upgradeFirstNl) if (!firstNlParts.includes(part)) firstNlParts.push(part);
for (const part of upgradeFirstDe) if (!firstDeParts.includes(part)) firstDeParts.push(part);
for (const row of upgradeRows) {
  if (!baselineNl.has(row.part_number) && !baselineDe.has(row.part_number) && (row.adds_nl || row.adds_de)) {
    if (!firstCombinedParts.includes(row.part_number)) firstCombinedParts.push(row.part_number);
  }
}

const beforeSnapshotMetrics = buyableBeforeImport ? {
  generated_at: buyableBeforeImport.generatedAt || null,
  unique_parts_count: buyableBeforeImport.unique_parts_count ?? null,
  nl_unique_parts_count: buyableBeforeImport.nl_unique_parts_count ?? null,
  de_unique_parts_count: buyableBeforeImport.de_unique_parts_count ?? null,
  ebay_active_offers_count: buyableBeforeImport.ebay_active_offers_count ?? null,
  ebay_active_parts_count: buyableBeforeImport.ebay_active_parts_count ?? null,
  amazon_active_offers_count: buyableBeforeImport.amazon_active_offers_count ?? null,
  amazon_active_parts_count: buyableBeforeImport.amazon_active_parts_count ?? null
} : null;
const afterSnapshotMetrics = productionChecks ? {
  generated_at: buyableAfter?.generatedAt || null,
  unique_parts_count: buyableAfter?.unique_parts_count ?? null,
  nl_unique_parts_count: buyableAfter?.nl_unique_parts_count ?? null,
  de_unique_parts_count: buyableAfter?.de_unique_parts_count ?? null,
  ebay_active_offers_count: buyableAfter?.ebay_active_offers_count ?? null,
  ebay_active_parts_count: buyableAfter?.ebay_active_parts_count ?? null,
  amazon_active_offers_count: buyableAfter?.amazon_active_offers_count ?? null,
  amazon_active_parts_count: buyableAfter?.amazon_active_parts_count ?? null
} : null;
const amazonUnchanged = beforeSnapshotMetrics && afterSnapshotMetrics
  ? beforeSnapshotMetrics.amazon_active_offers_count === afterSnapshotMetrics.amazon_active_offers_count
    && beforeSnapshotMetrics.amazon_active_parts_count === afterSnapshotMetrics.amazon_active_parts_count
  : null;

const summary = {
  quota_before_live: {
    measured_at: acquisition?.quota_before?.measured_at || null,
    search_remaining: acquisition?.quota_before?.search_quota?.remaining ?? null,
    search_limit: acquisition?.quota_before?.search_quota?.limit ?? null,
    search_count: acquisition?.quota_before?.search_quota?.count ?? null,
    reset: acquisition?.quota_before?.search_quota?.reset ?? null
  },
  quota_after_live: {
    measured_at: acquisition?.quota_after?.measured_at || null,
    search_remaining: acquisition?.quota_after?.search_quota?.remaining ?? null,
    search_limit: acquisition?.quota_after?.search_quota?.limit ?? null,
    search_count: acquisition?.quota_after?.search_quota?.count ?? null,
    reset: acquisition?.quota_after?.search_quota?.reset ?? null
  },
  reserve_calls: acquisition?.reserve_calls ?? 120,
  calls_this_run: acquisition?.calls_this_run || {},
  total_calls_this_run: acquisition?.total_calls_this_run ?? 0,
  precompleted_before_full_run: {
    parts: precompletedParts.length,
    part_numbers: precompletedParts,
    calls: precompletedCalls
  },
  total_live_api_calls_all_processed_parts: (acquisition?.total_calls_this_run ?? 0) + precompletedCalls,
  batches_completed: batchDocs.length,
  batch_size_max: acquisition?.batch_size_max ?? 25,
  parts_pending_at_start: acquisition?.parts_pending_at_start ?? 541,
  completed_live_checkpoints: checkpointAfter?.completed_live_checkpoints ?? null,
  remaining_pending_checkpoints: checkpointAfter?.remaining_pending_checkpoints ?? null,
  decisions: acquisition?.decisions || {},
  accept_counts: {
    accepted_offers_total: candidates.length,
    accepted_ebay_nl: candidates.filter(row => row.marketplace === 'EBAY_NL').length,
    accepted_ebay_de: candidates.filter(row => row.marketplace === 'EBAY_DE').length,
    accepted_nl_delivery: candidates.filter(row => row.ships_to_nl).length,
    accepted_de_delivery: candidates.filter(row => row.ships_to_de).length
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
  active_country_upgrades: upgradeRows.length,
  active_country_upgrade_rows: upgradeRows,
  first_nl_buy_opportunities: firstNlParts.length,
  first_de_buy_opportunities: firstDeParts.length,
  first_combined_buy_opportunities: firstCombinedParts.length,
  first_nl_parts: firstNlParts,
  first_de_parts: firstDeParts,
  first_combined_parts: firstCombinedParts,
  coverage_before_live: baselineCoverage?.strict_measured || null,
  coverage_after_live: coverageAfter?.strict_measured || null,
  coverage_after_source: coverageAfter ? 'production_snapshot' : 'projected_from_archive',
  archive: {
    active_before: receipt?.archive?.active_before ?? null,
    active_after_import: receipt?.archive?.active_after ?? null,
    active_after: archiveSummary.active,
    nl_before: receipt?.archive?.nl_before ?? null,
    nl_after: archiveSummary.nl,
    de_before: receipt?.archive?.de_before ?? null,
    de_after: archiveSummary.de,
    active_parts: archiveSummary.activeParts.size
  },
  import_receipt: {
    counts: receipt?.counts || null,
    import: receipt?.import || null,
    archive: receipt?.archive || null
  },
  production_verification: productionChecks ? {
    production_commit: productionChecks.production_commit || null,
    snapshot_generated_at: productionChecks.snapshot_generated_at || null,
    checked: productionChecks.checked,
    passed: productionChecks.passed,
    failed: productionChecks.failed,
    retention_checked: productionChecks.retention?.checked ?? 0,
    retention_passed: productionChecks.retention?.passed ?? 0,
    retention_failed: productionChecks.retention?.failed ?? 0
  } : null,
  snapshot_before_import: beforeSnapshotMetrics,
  snapshot_after: afterSnapshotMetrics,
  amazon_unchanged: amazonUnchanged,
  checkpoint_index_after: {
    source_pending_checkpoints: checkpointAfter?.source_pending_checkpoints ?? null,
    completed_live_checkpoints: checkpointAfter?.completed_live_checkpoints ?? null,
    remaining_pending_checkpoints: checkpointAfter?.remaining_pending_checkpoints ?? null
  },
  stopped_reason: acquisition?.stopped_reason ?? null,
  workstock: {
    selected: workstockSummary?.summary?.workstock_count ?? null,
    groups_selected: workstockSummary?.summary?.groups_selected ?? null,
    eligible_parts: workstockSummary?.summary?.eligible_parts ?? null,
    exclusions: workstockSummary?.exclusions ?? null,
    offline_recovered_parts: offlineRecovery?.recovered?.map(row => norm(row.part_number)) ?? [],
    offline_recovered_offers: offlineRecovery?.recovered?.length ?? 0,
    pending_live_checkpoints_start: workstockSummary?.pending_live_checkpoints ?? null
  },
  review_reevaluation: {
    network_calls: reviewReevaluation?.network_calls ?? 0,
    stored_candidates_evaluated: reviewReevaluation?.workstock_stored_candidates?.candidates_evaluated ?? 0,
    decisions: reviewReevaluation?.workstock_stored_candidates?.decisions ?? {},
    new_evidence_accepts: reviewReevaluation?.workstock_stored_candidates?.accepted_candidates?.length ?? 0,
    recovery_stock: recoveryStock || null
  }
};

const output = {
  schema_version: 'phase125-ebay-dual-market-wave5-results-v1',
  phase: '125',
  generated_at: new Date().toISOString(),
  production_commit_verified: versionAfter?.commit || productionChecks?.production_commit || null,
  summary,
  candidates,
  imported: importedRows,
  batches: batchDocs.map(doc => ({
    batch_id: doc.batch_id,
    batch_number: doc.batch_number,
    parts_requested: doc.parts_requested,
    parts_processed: doc.parts_processed,
    skipped_complete: doc.skipped_complete,
    stopped_reason: doc.stopped_reason,
    calls_this_batch: doc.calls_this_batch,
    quota_remaining_after: doc.quota_remaining_after,
    active_offers_this_batch: doc.active_offers_this_batch,
    decisions: doc.decisions
  })),
  checkpoints: checkpointAfter
};
writeJson(path.join(baseDir, 'live_results.json'), output);
writeJson(path.join(baseDir, 'phase125_results.json'), output);
console.log(JSON.stringify({
  quota_before: summary.quota_before_live.search_remaining,
  quota_after: summary.quota_after_live.search_remaining,
  calls_this_run: summary.calls_this_run,
  total_calls_this_run: summary.total_calls_this_run,
  batches: summary.batches_completed,
  parts_pending_at_start: summary.parts_pending_at_start,
  completed_live_checkpoints: summary.completed_live_checkpoints,
  remaining_pending_checkpoints: summary.remaining_pending_checkpoints,
  decisions: summary.decisions,
  imported_counts: summary.imported_counts,
  active_country_upgrades: summary.active_country_upgrades,
  first_nl: summary.first_nl_buy_opportunities,
  first_de: summary.first_de_buy_opportunities,
  first_combined: summary.first_combined_buy_opportunities,
  coverage_before_live: summary.coverage_before_live,
  coverage_after_live: summary.coverage_after_live,
  archive: summary.archive,
  production_verification: summary.production_verification,
  amazon_unchanged: summary.amazon_unchanged,
  candidates_total: candidates.length
}, null, 2));
