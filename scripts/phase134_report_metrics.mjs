#!/usr/bin/env node
/**
 * scripts/phase134_report_metrics.mjs
 *
 * Phase 134 — derives KPI before/after, per-batch production yield and the
 * final checkpoint state from the preserved Phase 134 evidence files.
 * Read-only: writes only output/phase134/report_metrics.json.
 */

import fs from 'node:fs';
import path from 'node:path';
import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const outDir = path.join(projectRoot, 'output', 'phase134');
const readJson = (filePath, fallback = null) => {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return fallback; }
};
const writeJson = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');
const normMarketplace = (value) => String(value || '').toUpperCase();

const baselineBuyable = readJson(path.join(outDir, 'buyable_before.json'), {});
const baselineCoverage = readJson(path.join(outDir, 'coverage_before.json'), {});
const archiveBefore = readJson(path.join(outDir, 'archive_before.json'), {});
const receipt = readJson(path.join(outDir, 'ebay_import_receipt.json'), {});
const acquisition = readJson(path.join(outDir, 'ebay_acquisition.json'), {});
const verification = readJson(path.join(outDir, 'production_verification.json'), null);
const ledgerImport = readJson(path.join(outDir, 'review_ledger_import.json'), {});
const selection = readJson(path.join(projectRoot, 'output', 'phase132', 'phase132_batch_selection.json'), { selected: [] });
const ledger = readJson(path.join(projectRoot, 'data', 'affiliate', 'needs_evidence_candidates.json'), { items: {} });
const archiveAfterDoc = readJson(path.join(projectRoot, 'data', 'affiliate', 'ebay_offers.json'), { offers: [] });
const archiveAfterOffers = (archiveAfterDoc.offers || []).filter((o) => String(o.status || '').toUpperCase() === 'ACTIVE');

const baselineParts = new Set((baselineBuyable.buyable_part_numbers || []).map(norm));
const baselineDelivery = new Map();
for (const [part, markets] of Object.entries(baselineBuyable.delivery_markets_by_part || {})) {
  baselineDelivery.set(norm(part), new Set((Array.isArray(markets) ? markets : []).map((m) => String(m).toLowerCase())));
}
const baselineMarketplaces = new Map();
for (const [part, markets] of Object.entries(baselineBuyable.marketplace_by_part || {})) {
  baselineMarketplaces.set(norm(part), new Set((Array.isArray(markets) ? markets : []).map((m) => String(m).toLowerCase())));
}

const archiveByKey = new Map();
for (const offer of archiveAfterOffers) {
  archiveByKey.set(`${norm(offer.part_number)}|${normMarketplace(offer.marketplace)}|${offer.item_id}`, offer);
}

const liveDir = path.join(outDir, 'live_checkpoints');
const liveFiles = fs.existsSync(liveDir) ? fs.readdirSync(liveDir).filter((f) => f.endsWith('.json')) : [];
const liveByPart = new Map();
for (const file of liveFiles) {
  const cp = readJson(path.join(liveDir, file));
  if (cp?.part_number) liveByPart.set(norm(cp.part_number), cp);
}
const selectedParts = (selection.selected || []).map((row) => norm(row.part_number)).filter(Boolean);
const completedParts = selectedParts.filter((part) => liveByPart.get(part)?.complete === true);
const openParts = selectedParts.filter((part) => liveByPart.get(part)?.complete !== true);

// Imported rows mapped to the live batch/checkpoint that produced the ACCEPT.
const importedRows = receipt.imported || [];
const measurements = receipt.classifications || [];
const classificationByPart = new Map();
for (const row of measurements) {
  const part = norm(row.part_number);
  if (!classificationByPart.has(part)) classificationByPart.set(part, []);
  classificationByPart.get(part).push(row);
}
const duplicateRows = receipt.duplicate_offers || [];
const duplicateByPart = new Map();
for (const row of duplicateRows) {
  const part = norm(row.part_number);
  duplicateByPart.set(part, (duplicateByPart.get(part) || 0) + 1);
}

const batchDir = path.join(outDir, 'batches');
const batchFiles = fs.existsSync(batchDir) ? fs.readdirSync(batchDir).filter((f) => /^batch_\d+\.json$/.test(f)).sort() : [];
const batchSummaries = [];
for (const file of batchFiles) {
  const batch = readJson(path.join(batchDir, file), {});
  const parts = batch.part_results || [];
  const processed = parts.filter((p) => !p.skipped && p.status !== 'DEFERRED_QUOTA' && p.api_calls > 0);
  const partSet = new Set(processed.map((p) => norm(p.part_number)));
  const searchCalls = parts.reduce((n, p) => n + Number(p.search_calls || 0), 0);
  const getItemCalls = parts.reduce((n, p) => n + Number(p.get_item_calls || 0), 0);
  const acceptOffers = parts.reduce((n, p) => n + (p.active_candidates || []).length, 0);
  const reviewCandidates = parts.reduce((n, p) => n + (p.review_candidates || []).length, 0);
  const rejectedMatches = parts.reduce((n, p) => n + Number(p.rejected_count || 0), 0);
  const decisions = batch.decisions || {};
  const importedForBatch = importedRows.filter((row) => partSet.has(norm(row.part_number)));
  const newParts = [...new Set(importedForBatch.filter((row) => row.new_part).map((row) => norm(row.part_number)))];
  const newNlParts = new Set();
  const newDeParts = new Set();
  const extraOffers = [];
  for (const row of importedForBatch) {
    const part = norm(row.part_number);
    const offer = archiveByKey.get(`${part}|${normMarketplace(row.marketplace)}|${row.item_id}`);
    const baselineMarkets = baselineDelivery.get(part) || new Set();
    if (offer?.ships_to_nl === true && !baselineMarkets.has('nl')) newNlParts.add(part);
    if (offer?.ships_to_de === true && !baselineMarkets.has('de')) newDeParts.add(part);
    if (!row.new_part) extraOffers.push(row);
  }
  let alreadyActive = 0;
  let needsEvidence = 0;
  let rejectedClassification = 0;
  let duplicatesSkipped = 0;
  for (const part of partSet) {
    for (const row of classificationByPart.get(part) || []) {
      if (row.classification === 'ALREADY_ACTIVE') alreadyActive += 1;
      else if (row.classification === 'NEEDS_EVIDENCE') needsEvidence += 1;
      else if (row.classification === 'REJECTED') rejectedClassification += 1;
    }
    duplicatesSkipped += duplicateByPart.get(part) || 0;
  }
  const calls = Number(batch.calls_this_batch || 0);
  const per100 = (value) => calls > 0 ? Number(((value / calls) * 100).toFixed(2)) : null;
  batchSummaries.push({
    batch_id: batch.batch_id || file.replace('.json', ''),
    parts_requested: batch.parts_requested ?? null,
    parts_investigated: processed.length,
    unique_parts_investigated: partSet.size,
    skipped_complete: batch.skipped_complete ?? 0,
    stopped_reason: batch.stopped_reason || null,
    search_calls: searchCalls,
    get_item_get_items_calls: getItemCalls,
    api_calls: calls,
    accept_parts: decisions.ACCEPT || 0,
    accept_offers: acceptOffers,
    review_parts: decisions.REVIEW || 0,
    review_candidates: reviewCandidates,
    rejected_parts: decisions.REJECT || 0,
    rejected_matches: rejectedMatches,
    no_listing_found: decisions.NO_LISTING_FOUND || 0,
    errors: decisions.ERROR || 0,
    deferred_quota: decisions.DEFERRED_QUOTA || 0,
    new_active_imported: importedForBatch.length,
    new_unique_buyable_parts: newParts.length,
    new_nl_buyable_parts: newNlParts.size,
    new_de_buyable_parts: newDeParts.size,
    extra_offers_on_existing_parts: extraOffers.length,
    duplicates_same_seller_skipped: duplicatesSkipped,
    already_active_or_slot_filled: alreadyActive,
    import_needs_evidence: needsEvidence,
    import_rejected: rejectedClassification,
    quota_remaining_before: batch.quota_remaining_before ?? null,
    quota_remaining_after: batch.quota_remaining_after ?? null,
    new_active_per_100_calls: per100(importedForBatch.length),
    new_unique_parts_per_100_calls: per100(newParts.length),
    new_nl_parts_per_100_calls: per100(newNlParts.size)
  });
}

const totalCalls = acquisition.calls_this_invocation || {
  search: batchSummaries.reduce((n, b) => n + b.search_calls, 0),
  get_item: batchSummaries.reduce((n, b) => n + b.get_item_get_items_calls, 0),
  get_items: 0,
  total: batchSummaries.reduce((n, b) => n + b.api_calls, 0)
};
const totalActive = importedRows.length;
const totalNewParts = [...new Set(importedRows.filter((r) => r.new_part).map((r) => norm(r.part_number)))];
const totalNewNl = new Set();
const totalNewDe = new Set();
for (const row of importedRows) {
  const part = norm(row.part_number);
  const offer = archiveByKey.get(`${part}|${normMarketplace(row.marketplace)}|${row.item_id}`);
  const baselineMarkets = baselineDelivery.get(part) || new Set();
  if (offer?.ships_to_nl === true && !baselineMarkets.has('nl')) totalNewNl.add(part);
  if (offer?.ships_to_de === true && !baselineMarkets.has('de')) totalNewDe.add(part);
}
const ledgerStatuses = { open: 0, recovered: 0, rejected: 0, stale: 0, total: 0 };
for (const item of Object.values(ledger.items || {})) {
  const status = String(item.recovery?.status || 'OPEN').toUpperCase();
  if (status === 'RECOVERED') ledgerStatuses.recovered += 1;
  else if (status === 'REJECTED') ledgerStatuses.rejected += 1;
  else if (status === 'STALE') ledgerStatuses.stale += 1;
  else ledgerStatuses.open += 1;
  ledgerStatuses.total += 1;
}

const gsc = readJson(path.join(projectRoot, 'output', 'phase119', 'gsc_priority.json'), { candidates: [] });
const afterKpi = verification?.kpi_after || null;
const afterParts = afterKpi && verification ? new Set((readJson(path.join(outDir, 'buyable_after.json'), {}).buyable_part_numbers || []).map(norm)) : null;
const gscMissingBefore = (gsc.candidates || []).filter((row) => !baselineParts.has(norm(row.part_number))).length;
const gscMissingAfter = afterParts ? (gsc.candidates || []).filter((row) => !afterParts.has(norm(row.part_number))).length : null;
const archiveAfter = receipt.archive_after || receipt.archive_after_upgrades || null;

const kpi = {
  schema_version: 'phase134-kpi-before-after-v1',
  phase: '134',
  generated_at: new Date().toISOString(),
  before: {
    active_offers_total: baselineBuyable.active_offers_total ?? null,
    ebay_active_offers: baselineBuyable.ebay_active_offers_count ?? null,
    amazon_active_offers: baselineBuyable.amazon_active_offers_count ?? null,
    unique_buyable_parts: baselineParts.size,
    nl_buyable_parts: baselineBuyable.nl_unique_parts_count ?? null,
    de_buyable_parts: baselineBuyable.de_unique_parts_count ?? null,
    gsc_top500_without_buy_link: gscMissingBefore,
    open_needs_evidence: 1091,
    completed_ebay_checkpoints: 1014 - (selection.selected_count || 1014),
    open_ebay_checkpoints: selection.selected_count || 1014
  },
  after: afterKpi ? {
    active_offers_total: afterKpi.active_offers_total,
    ebay_active_offers: afterKpi.ebay_active_offers_count,
    amazon_active_offers: afterKpi.amazon_active_offers_count,
    unique_buyable_parts: afterKpi.unique_parts_count,
    nl_buyable_parts: afterKpi.nl_unique_parts_count,
    de_buyable_parts: afterKpi.de_unique_parts_count,
    gsc_top500_without_buy_link: gscMissingAfter,
    open_needs_evidence: ledgerStatuses.open,
    completed_ebay_checkpoints: completedParts.length,
    open_ebay_checkpoints: openParts.length
  } : null,
  archive: {
    before: archiveBefore,
    after: archiveAfter,
    target_archive_active: archiveAfter?.active ?? null,
    imported_rows: totalActive,
    imported_new_parts: totalNewParts.length,
    imported_new_nl_parts: totalNewNl.size,
    imported_new_de_parts: totalNewDe.size
  },
  acquisition: {
    calls_total: totalCalls.total ?? 0,
    calls_search: totalCalls.search ?? 0,
    calls_get_item: (totalCalls.get_item ?? 0) + (totalCalls.get_items ?? 0),
    calls_get_items: totalCalls.get_items ?? 0,
    parts_investigated: batchSummaries.reduce((n, b) => n + b.unique_parts_investigated, 0),
    accept_parts: batchSummaries.reduce((n, b) => n + b.accept_parts, 0),
    accept_offers: batchSummaries.reduce((n, b) => n + b.accept_offers, 0),
    review_candidates: batchSummaries.reduce((n, b) => n + b.review_candidates, 0),
    rejected_matches: batchSummaries.reduce((n, b) => n + b.rejected_matches, 0),
    no_listing_found_parts: batchSummaries.reduce((n, b) => n + b.no_listing_found, 0),
    quota_before: acquisition.quota_before?.search_quota?.remaining ?? null,
    quota_after: acquisition.quota_after?.search_quota?.remaining ?? null,
    quota_reset: acquisition.quota_after?.search_quota?.reset ?? acquisition.quota_before?.search_quota?.reset ?? null,
    new_active_per_100_calls: totalCalls.total ? Number(((totalActive / totalCalls.total) * 100).toFixed(2)) : null,
    new_unique_parts_per_100_calls: totalCalls.total ? Number(((totalNewParts.length / totalCalls.total) * 100).toFixed(2)) : null,
    new_nl_parts_per_100_calls: totalCalls.total ? Number(((totalNewNl.size / totalCalls.total) * 100).toFixed(2)) : null
  },
  checkpoints: {
    total: selectedParts.length,
    completed: completedParts.length,
    open: openParts.length,
    live_checkpoint_files: liveFiles.length,
    completed_live_files: [...liveByPart.values()].filter((cp) => cp.complete === true).length
  },
  review_ledger: {
    import_summary: {
      seen_review_entries: ledgerImport.seen_review_entries ?? null,
      imported: ledgerImport.imported ?? null,
      imported_parts: ledgerImport.imported_parts ?? null,
      merged_existing: ledgerImport.merged_existing ?? null,
      imported_by_marketplace: ledgerImport.imported_by_marketplace ?? null
    },
    statuses: ledgerStatuses
  },
  receipt: {
    counts: receipt.counts || null,
    import: receipt.import || null,
    duplicate_offers_skipped: receipt.duplicate_offers_skipped ?? null
  },
  production_verification: verification ? {
    overall_passed: verification.overall_passed,
    failures: verification.failures,
    productie: verification.productie,
    before_after_delta: verification.before_after_delta,
    sitemap_read_only: verification.sitemap_read_only,
    baseline_preservation: verification.baseline_preservation,
    imported_offers: verification.imported_offers,
    page_check_summary: verification.page_check_summary,
    amazon_continuous: verification.amazon_continuous
  } : null,
  batches: batchSummaries
};
writeJson(path.join(outDir, 'report_metrics.json'), kpi);
writeJson(path.join(outDir, 'batch_summary.json'), { schema_version: 'phase134-batch-summary-v1', phase: '134', generated_at: kpi.generated_at, batches: batchSummaries, totals: kpi.acquisition });
console.log(JSON.stringify({
  out: 'output/phase134/report_metrics.json',
  before: kpi.before,
  after: kpi.after,
  acquisition: kpi.acquisition,
  checkpoints: kpi.checkpoints,
  ledger: kpi.review_ledger,
  receipt: kpi.receipt,
  batches: batchSummaries.map((b) => ({
    batch: b.batch_id, parts: b.parts_investigated, calls: b.api_calls, accept: b.accept_parts,
    accept_offers: b.accept_offers, review: b.review_candidates, rejected: b.rejected_matches,
    no_listing: b.no_listing_found, new_active: b.new_active_imported,
    new_parts: b.new_unique_buyable_parts, new_nl: b.new_nl_buyable_parts, quota_after: b.quota_remaining_after
  })),
  verify: kpi.production_verification ? { passed: kpi.production_verification.overall_passed, delta: kpi.production_verification.before_after_delta, pages: kpi.production_verification.page_check_summary } : null
}, null, 2));
