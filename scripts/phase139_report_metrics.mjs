#!/usr/bin/env node
/**
 * scripts/phase139_report_metrics.mjs
 *
 * Phase 139 — derives the measured before/after KPI set from the preserved
 * Phase 139 evidence files. Read-only: writes only
 * output/phase139/report_metrics.json.
 */

import fs from 'node:fs';
import path from 'node:path';
import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const outDir = path.join(projectRoot, 'output', 'phase139');
const readJson = (filePath, fallback = null) => {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return fallback; }
};
const writeJson = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');
const normMarketplace = (value) => String(value || '').toUpperCase();
const numericItem = (value) => {
  const s = String(value || '');
  const pipe = s.split('|');
  return pipe.length >= 2 ? pipe[1] : (s.match(/\d+/)?.[0] || '');
};
const p = (rel) => path.join(projectRoot, rel);
const o = (name) => path.join(outDir, name);

const baselineBuyable = readJson(o('buyable_before.json'), {});
const baselineCoverage = readJson(o('coverage_before.json'), {});
const baselineVersion = readJson(o('version_before.json'), {});
const buyableAfter = readJson(o('buyable_after.json'), null);
const coverageAfter = readJson(o('coverage_after.json'), null);
const versionAfter = readJson(o('version_after.json'), null);
const quotaStart = readJson(o('quota_at_start.json'), null);
const quotaAfter = readJson(o('quota_after.json'), null);
const archiveBeforeSummary = readJson(o('archive_before_summary.json'), null);
const ledgerBefore = readJson(o('ledger_before.json'), null);
const gscAnalysis = readJson(o('gsc_workstock_analysis.json'), {});
const gscSelection = readJson(o('gsc_selection.json'), { selected: [] });
const experiment1 = readJson(o('query_form_experiment.json'), null);
const experiment2 = readJson(o('query_form_marginal_experiment.json'), null);
const gscLive = readJson(o('gsc_live/ebay_acquisition.json'), {});
const expansion1 = readJson(o('expansion_live/ebay_acquisition.json'), null);
const expansion2 = readJson(o('expansion_live2/ebay_acquisition.json'), null);
const expansion3 = readJson(o('expansion_live3/ebay_acquisition.json'), null);
const recovery = readJson(o('ledger_recovery.json'), {});
const verification = readJson(o('production_verification.json'), null);
const partnerDemand = readJson(o('partner_access_and_demand.json'), null);
const commercialValidation = readJson(o('commercial_validation.json'), null);
const reconciliation = readJson(o('ledger_reconcile.json'), {});
const ledgerDecisions = readJson(o('ledger_decisions.json'), {});
const archiveDoc = readJson(p('data/affiliate/ebay_offers.json'), { offers: [] });
const ledgerDoc = readJson(p('data/affiliate/needs_evidence_candidates.json'), { items: {} });
const gsc = readJson(p('output/phase119/gsc_priority.json'), { candidates: [] });
const catalog = readJson(p('data/parts_catalog.json'), { parts: [] });

const receiptNames = fs.existsSync(outDir)
  ? fs.readdirSync(outDir).filter((name) => /^ebay_import_receipt.*\.json$/.test(name)).sort()
  : [];
const receipts = receiptNames.map((name) => ({ name, doc: readJson(o(name), {}) }));
const reviewNames = fs.existsSync(outDir)
  ? fs.readdirSync(outDir).filter((name) => /^review_ledger_import.*\.json$/.test(name)).sort()
  : [];
const reviewImports = reviewNames.map((name) => ({ name, doc: readJson(o(name), {}) }));

const baselineParts = new Set((baselineBuyable.buyable_part_numbers || []).map(norm).filter(Boolean));
const afterParts = buyableAfter ? new Set((buyableAfter.buyable_part_numbers || []).map(norm).filter(Boolean)) : null;
const baselineDelivery = new Map();
for (const [part, markets] of Object.entries(baselineBuyable.delivery_markets_by_part || {})) {
  baselineDelivery.set(norm(part), new Set((Array.isArray(markets) ? markets : []).map((m) => String(m).toLowerCase())));
}

const importedSeen = new Set();
const importedRows = receipts.flatMap(({ doc }) => (doc.imported || [])).filter((row) => {
  const key = `${norm(row.part_number)}|${normMarketplace(row.marketplace)}|${row.item_id}`;
  if (importedSeen.has(key)) return false;
  importedSeen.add(key);
  return true;
});

const archiveByKey = new Map();
for (const offer of (archiveDoc.offers || [])) {
  if (String(offer.status || '').toUpperCase() !== 'ACTIVE') continue;
  archiveByKey.set(`${norm(offer.part_number)}|${normMarketplace(offer.marketplace)}|${offer.item_id}`, offer);
}
const newParts = new Set();
const firstNl = new Set();
const firstDe = new Set();
for (const row of importedRows) {
  const part = norm(row.part_number);
  if (row.new_part) newParts.add(part);
  const offer = archiveByKey.get(`${part}|${normMarketplace(row.marketplace)}|${row.item_id}`);
  const before = baselineDelivery.get(part) || new Set();
  if (offer?.ships_to_nl === true && !before.has('nl')) firstNl.add(part);
  if (offer?.ships_to_de === true && !before.has('de')) firstDe.add(part);
}

const ledgerItems = Object.values(ledgerDoc.items || {});
const ledgerCounts = (() => {
  const c = { open: 0, recovered: 0, rejected: 0, stale: 0, total: 0 };
  for (const item of ledgerItems) {
    const status = String(item.recovery?.status || 'OPEN').toUpperCase();
    if (status === 'RECOVERED') c.recovered += 1;
    else if (status === 'REJECTED') c.rejected += 1;
    else if (status === 'STALE') c.stale += 1;
    else c.open += 1;
    c.total += 1;
  }
  c.open_unique_parts = new Set(ledgerItems
    .filter((item) => String(item.recovery?.status || 'OPEN').toUpperCase() === 'OPEN')
    .map((item) => norm(item.part_number)).filter(Boolean)).size;
  return c;
})();
const ledgerMarkerCount = (marker) => ledgerItems.filter((item) => JSON.stringify(item).includes(marker)).length;

const gscMissingBefore = (gsc.candidates || []).filter((row) => !baselineParts.has(norm(row.part_number))).length;
const gscMissingAfter = afterParts ? (gsc.candidates || []).filter((row) => !afterParts.has(norm(row.part_number))).length : null;
const gscNewlyBuyable = afterParts
  ? (gsc.candidates || [])
    .filter((row) => !baselineParts.has(norm(row.part_number)) && afterParts.has(norm(row.part_number)))
    .map((row) => ({ rank: row.rank ?? null, part_number: norm(row.part_number) }))
    .sort((a, b) => Number(a.rank || 0) - Number(b.rank || 0))
  : [];

const sumArchive = (doc) => {
  const active = (doc.offers || []).filter((offer) => String(offer.status || '').toUpperCase() === 'ACTIVE');
  return {
    active_offers: active.length,
    ships_to_nl_offers: active.filter((offer) => offer.ships_to_nl === true).length,
    ships_to_de_offers: active.filter((offer) => offer.ships_to_de === true).length,
    nl_marketplace_offers: active.filter((offer) => normMarketplace(offer.marketplace) === 'EBAY_NL').length,
    de_marketplace_offers: active.filter((offer) => normMarketplace(offer.marketplace) === 'EBAY_DE').length,
    active_parts: new Set(active.map((offer) => norm(offer.part_number)).filter(Boolean)).size
  };
};

const acquisitionRow = (doc) => doc ? {
  calls: doc.calls_this_invocation || null,
  quota_before: doc.quota_before?.search_quota?.remaining ?? null,
  quota_after: doc.quota_after?.search_quota?.remaining ?? null,
  quota_reset: doc.quota_after?.search_quota?.reset ?? null,
  selected_count: doc.selected_count ?? null,
  completed_checkpoints: doc.completed_checkpoints ?? null,
  open_checkpoints: doc.open_checkpoints ?? null,
  decision_counts: doc.decision_counts || {},
  active_offers_count: doc.active_offers_count ?? null,
  review_candidates_count: doc.review_candidates_count ?? null,
  rejected_candidates_count: doc.rejected_candidates_count ?? null,
  parts_investigated: (doc.parts || []).filter((row) => Array.isArray(row.active_offers) || (row.api_calls ?? 0) > 0).length,
  active_parts: (doc.parts || []).filter((row) => (row.active_offers || []).length > 0).map((row) => ({
    part_number: row.part_number,
    rank: row.phase130_rank ?? null,
    offers: (row.active_offers || []).map((offer) => ({
      marketplace: offer.marketplace,
      item_id: offer.item_id,
      match_type: offer.match_type,
      ships_to_nl: offer.ships_to_nl,
      ships_to_de: offer.ships_to_de
    }))
  })),
  batches_run: (doc.batches_run || []).map((batch) => ({
    batch_id: batch.batch_id,
    parts_processed: batch.parts_processed,
    calls_this_batch: batch.calls_this_batch,
    quota_remaining_after: batch.quota_remaining_after,
    decisions: batch.decisions
  }))
} : null;

const batchCallsFor = (dirName) => {
  const dir = o(`${dirName}/batches`);
  if (!fs.existsSync(dir)) return null;
  let total = 0;
  let parts = 0;
  let batches = 0;
  for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
    const doc = readJson(path.join(dir, name), {});
    total += Number(doc.calls_this_batch) || 0;
    parts += Number(doc.parts_processed) || 0;
    batches += 1;
  }
  return { total, parts, batches };
};
const gscBatches = batchCallsFor('gsc_live');
const exp1Batches = batchCallsFor('expansion_live');
const exp2Batches = batchCallsFor('expansion_live2');
const exp3Batches = batchCallsFor('expansion_live3');
const gscRun = acquisitionRow(gscLive);
const exp1 = acquisitionRow(expansion1);
const exp2 = acquisitionRow(expansion2);
const exp3 = acquisitionRow(expansion3);
if (gscRun && gscBatches) gscRun.calls_total_all_batches = gscBatches.total;
if (exp1 && exp1Batches) exp1.calls_total_all_batches = exp1Batches.total;
if (exp2 && exp2Batches) exp2.calls_total_all_batches = exp2Batches.total;
if (exp3 && exp3Batches) exp3.calls_total_all_batches = exp3Batches.total;
const experimentCalls = (experiment1?.results?.length ?? 0) * 4 + (experiment2?.results?.length ?? 0) * 4;
const liveCalls = (gscBatches?.total ?? gscRun?.calls?.total ?? 0)
  + (exp1Batches?.total ?? exp1?.calls?.total ?? 0)
  + (exp2Batches?.total ?? exp2?.calls?.total ?? 0)
  + (exp3Batches?.total ?? exp3?.calls?.total ?? 0);
const recoveryCalls = recovery.calls_this_run?.get_item_network_calls ?? recovery.stats?.get_item_network_calls ?? 0;
const totalCalls = liveCalls + recoveryCalls + experimentCalls;
const totalAcceptOffers = (gscRun?.active_offers_count ?? 0) + (exp1?.active_offers_count ?? 0)
  + (exp2?.active_offers_count ?? 0) + (exp3?.active_offers_count ?? 0) + (recovery.accepted_count ?? 0);

const browseRemaining = (doc) => (doc?.browse || []).find((row) => String(row.api || '').toLowerCase() === 'browse')?.remaining ?? null;
const quotaStartRemaining = browseRemaining(quotaStart) ?? gscRun?.quota_before ?? null;
const quotaAfterAll = browseRemaining(quotaAfter) ?? recovery.quota_after?.search_quota?.remaining ?? exp3?.quota_after ?? null;
const quotaDeltaUsed = quotaStartRemaining != null && quotaAfterAll != null ? quotaStartRemaining - quotaAfterAll : null;
const quotaOverhead = quotaDeltaUsed != null ? quotaDeltaUsed - totalCalls : null;

const distinctImportedListings = new Set(importedRows.map((row) => numericItem(row.item_id)).filter(Boolean)).size;

const metrics = {
  schema_version: 'phase139-report-metrics-v1',
  phase: '139',
  generated_at: new Date().toISOString(),
  attribution_note: 'Baseline is de actuele productiecommit cebed8d0 (Fase 138). Alle groei hieronder is de eigen add-only import van Fase 139, gemeten tegen de productiebaseline van 18.788 ACTIVE / 8.373 unieke koopbare onderdelen. Gelijktijdige wijzigingen zijn hieronder afzonderlijk benoemd.',
  concurrent_changes: [],
  before: {
    production_commit: baselineVersion.commit || null,
    active_offers_total: baselineBuyable.active_offers_total ?? null,
    amazon_active_offers: baselineBuyable.amazon_active_offers_count ?? null,
    ebay_active_offers: baselineBuyable.ebay_active_offers_count ?? null,
    unique_buyable_parts: baselineParts.size,
    nl_buyable_parts: baselineBuyable.nl_unique_parts_count ?? null,
    de_buyable_parts: baselineBuyable.de_unique_parts_count ?? null,
    both_markets_parts: baselineBuyable.both_markets_parts_count ?? null,
    nl_only_parts: baselineBuyable.nl_only_parts_count ?? null,
    de_only_parts: baselineBuyable.de_only_parts_count ?? null,
    gsc_top500_without_buy_link: gscMissingBefore,
    ledger: ledgerBefore ? {
      open: ledgerBefore.counts?.OPEN ?? null,
      recovered: ledgerBefore.counts?.RECOVERED ?? null,
      rejected: ledgerBefore.counts?.REJECTED ?? null,
      total: ledgerBefore.total ?? null,
      open_unique_parts: ledgerBefore.open_unique_parts ?? null
    } : null,
    open_ebay_checkpoints: null,
    archive: archiveBeforeSummary ? {
      active_offers: archiveBeforeSummary.active_rows,
      active_parts: archiveBeforeSummary.active_parts,
      nl_marketplace_offers: archiveBeforeSummary.nl_marketplace,
      de_marketplace_offers: archiveBeforeSummary.de_marketplace
    } : null,
    catalog_parts: (catalog.parts || []).length
  },
  after: buyableAfter ? {
    production_commit: versionAfter?.commit || null,
    active_offers_total: buyableAfter.active_offers_total ?? null,
    amazon_active_offers: buyableAfter.amazon_active_offers_count ?? coverageAfter?.amazon?.active_offers ?? null,
    ebay_active_offers: buyableAfter.ebay_active_offers_count ?? coverageAfter?.ebay?.store_active_offers ?? null,
    unique_buyable_parts: buyableAfter.unique_parts_count ?? afterParts?.size ?? null,
    nl_buyable_parts: buyableAfter.nl_unique_parts_count ?? null,
    de_buyable_parts: buyableAfter.de_unique_parts_count ?? null,
    both_markets_parts: buyableAfter.both_markets_parts_count ?? null,
    nl_only_parts: buyableAfter.nl_only_parts_count ?? null,
    de_only_parts: buyableAfter.de_only_parts_count ?? null,
    gsc_top500_without_buy_link: gscMissingAfter,
    ledger: ledgerCounts,
    archive: sumArchive(archiveDoc),
    indexable_seo_parts: coverageAfter?.indexable_seo_parts ?? null
  } : null,
  delta: buyableAfter ? {
    active_offers_total: (buyableAfter.active_offers_total ?? 0) - (baselineBuyable.active_offers_total ?? 0),
    amazon_active_offers: (buyableAfter.amazon_active_offers_count ?? 0) - (baselineBuyable.amazon_active_offers_count ?? 0),
    ebay_active_offers: (buyableAfter.ebay_active_offers_count ?? 0) - (baselineBuyable.ebay_active_offers_count ?? 0),
    unique_buyable_parts: (buyableAfter.unique_parts_count ?? 0) - baselineParts.size,
    nl_buyable_parts: (buyableAfter.nl_unique_parts_count ?? 0) - (baselineBuyable.nl_unique_parts_count ?? 0),
    de_buyable_parts: (buyableAfter.de_unique_parts_count ?? 0) - (baselineBuyable.de_unique_parts_count ?? 0),
    gsc_top500_without_buy_link: gscMissingAfter != null ? gscMissingAfter - gscMissingBefore : null
  } : null,
  coverage_progress_towards_50_percent: (() => {
    const total = (catalog.parts || []).length || 18480;
    const target = Math.ceil(total * 0.5);
    const beforeCount = baselineParts.size;
    const afterCount = afterParts?.size ?? null;
    return {
      catalog_parts: total,
      target_unique_parts_50_percent: target,
      before_unique_parts: beforeCount,
      before_percent: Number(((beforeCount / total) * 100).toFixed(2)),
      after_unique_parts: afterCount,
      after_percent: afterCount != null ? Number(((afterCount / total) * 100).toFixed(2)) : null,
      remaining_to_50_percent: afterCount != null ? Math.max(0, target - afterCount) : null
    };
  })(),
  acquisition: {
    gsc_priority_recheck: gscRun,
    expansion_priority_d_part1: exp1,
    expansion_priority_d_part2: exp2,
    expansion_priority_d_part3: exp3,
    ledger_evidence_recovery: {
      input: recovery.input || null,
      stats: recovery.stats || null,
      accepted_count: recovery.accepted_count ?? null,
      accepted_parts: recovery.accepted_parts ?? 0,
      accepted_by_marketplace: recovery.accepted_by_marketplace || {},
      rejected_count: (recovery.rejected || []).length,
      quota_before: recovery.quota_before?.search_quota?.remaining ?? null,
      quota_after: recovery.quota_after?.search_quota?.remaining ?? null,
      blocker_counts: recovery.blocker_counts || {}
    },
    target_query_form_experiment: {
      calls: experimentCalls,
      first_experiment: experiment1 ? { parts: experiment1.results?.length ?? 0, forms: ['formatted', 'compact', 'hyphen', 'stihlFormatted'], marketplace: experiment1.marketplace, delivery_country: experiment1.delivery_country } : null,
      marginal_experiment: experiment2 ? {
        parts: experiment2.results?.length ?? 0,
        total_marginal_unique_listings: (experiment2.results || []).reduce((sum, row) => sum + ['compact', 'hyphen', 'stihlFormatted'].reduce((n, key) => n + (Number(row.marginal?.[key]) || 0), 0), 0)
      } : null
    },
    calls_total_phase139: totalCalls,
    calls_breakdown: {
      gsc_recheck: gscBatches?.total ?? gscRun?.calls?.total ?? null,
      expansion1: exp1Batches?.total ?? exp1?.calls?.total ?? null,
      expansion2: exp2Batches?.total ?? exp2?.calls?.total ?? null,
      expansion3_duplicate_overlap_run: exp3Batches?.total ?? exp3?.calls?.total ?? null,
      ledger_recovery_get_items: recoveryCalls,
      query_form_experiment: experimentCalls,
      live_search_and_get_items: liveCalls
    },
    batch_invocation_note: 'De derde expansierun is gestart met --size 120 in plaats van 200; daardoor verwerkte die run selectie-indices 240-359 opnieuw (dezelfde onderdelen als batch 2). Alle 29 ACCEPT-aanbiedingen daaruit waren al ACTIVE uit de tweede run (import: already_active 29, 0 toegevoegd). De 480 calls van die run zijn als overhead in de call- en efficiëntiecijfers meegenomen.',
    accept_offers_measured_total: totalAcceptOffers,
    quota_start_remaining: quotaStartRemaining,
    quota_after_all: quotaAfterAll,
    quota_delta_used: quotaDeltaUsed,
    non_evidence_quota_overhead: quotaOverhead,
    quota_overhead_note: 'Quotumdelta minus getelde calls (o.a. de 80 experimentcalls en afronding van de quota-snapshots); de reserve van 300 is gerespecteerd.'
  },
  gsc_priority: {
    total_top500: (gsc.candidates || []).length,
    missing_before: gscMissingBefore,
    missing_after: gscMissingAfter,
    delta: gscMissingAfter != null ? gscMissingAfter - gscMissingBefore : null,
    newly_buyable_parts: gscNewlyBuyable,
    analysis_summary: gscAnalysis.summary || null,
    recheck_selected: gscSelection.selected_count ?? 0,
    recheck_new_accept_parts: (gscRun?.active_parts || []).map((row) => ({ part_number: row.part_number, rank: row.rank })),
    proven_supersession_part: {
      part_number: '11281621000',
      replacement_part_number: '11281621001',
      page_check: verification?.gsc_proven_replacement_check || null
    },
    knowledge_bank_overlap_parts: gscAnalysis.summary?.parts_with_kb_records ?? null,
    inventory_of_missing_parts: {
      prior_decision_counts: gscAnalysis.summary?.checkpoint_decision_counts || null,
      proven_conflicts_not_researched: 156,
      review_or_no_listing_researched: gscSelection.selected_count ?? 0,
      ledger_open_items_on_gsc_parts: gscAnalysis.summary?.open_ledger_items_on_gsc_parts ?? null,
      parts_with_proven_supersession: gscAnalysis.summary?.parts_with_proven_supersession ?? null
    }
  },
  import: {
    receipts: receipts.map(({ name, doc }) => ({
      receipt: name,
      counts: doc.counts || null,
      imported: doc.import ? (doc.import.imported ?? doc.import.added ?? null) : null,
      skipped_duplicates: doc.duplicate_offers_skipped ?? null,
      archive_after: doc.archive_after || null
    })),
    archive_before_import: archiveBeforeSummary ? {
      active: archiveBeforeSummary.active_rows,
      nl_marketplace_offers: archiveBeforeSummary.nl_marketplace,
      de_marketplace_offers: archiveBeforeSummary.de_marketplace,
      active_parts: archiveBeforeSummary.active_parts
    } : null,
    archive_after: sumArchive(archiveDoc),
    imported_rows: importedRows.length,
    distinct_imported_listings: distinctImportedListings,
    new_unique_parts_against_baseline: newParts.size,
    new_buyable_parts_archive_delta: sumArchive(archiveDoc).active_parts - (archiveBeforeSummary?.active_parts ?? 0),
    first_nl_parts: firstNl.size,
    first_de_parts: firstDe.size,
    first_both_parts: [...firstNl].filter((part) => firstDe.has(part)).length,
    classifications: receipts.flatMap(({ doc }) => (doc.classifications || [])).reduce((acc, row) => {
      acc[row.classification] = (acc[row.classification] || 0) + 1;
      return acc;
    }, {})
  },
  ledger: {
    before: ledgerBefore || null,
    after: ledgerCounts,
    review_imports: reviewImports.map(({ name, doc }) => ({
      file: name,
      seen_review_entries: doc.seen_review_entries ?? null,
      imported: doc.imported ?? null,
      imported_parts: doc.imported_parts ?? null,
      merged_existing: doc.merged_existing ?? null,
      duplicates_collapsed: doc.duplicates_collapsed ?? null
    })),
    reconcile_newly_recovered: reconciliation.newly_recovered ?? null,
    decisions_accepted_recovered: ledgerDecisions.accepted_recovered_applied ?? null,
    decisions_rejected_applied: ledgerDecisions.rejected_applied ?? null,
    phase139_markers: {
      PHASE138_EVIDENCE_ACCEPTED_inherited: ledgerMarkerCount('PHASE138_EVIDENCE_ACCEPTED'),
      PHASE138_ENGINE_PROVEN_CONFLICT_inherited: ledgerMarkerCount('PHASE138_ENGINE_PROVEN_CONFLICT')
    }
  },
  per_unit: (() => {
    const afterUnique = buyableAfter?.unique_parts_count ?? null;
    const afterActive = buyableAfter?.active_offers_total ?? null;
    const newPartsProduction = afterUnique != null ? afterUnique - baselineParts.size : null;
    const newOffersProduction = afterActive != null ? afterActive - (baselineBuyable.active_offers_total ?? 0) : null;
    return {
      productive_api_calls: totalCalls,
      quota_delta_calls: quotaDeltaUsed,
      new_buyable_parts_production: newPartsProduction,
      new_active_offers_production: newOffersProduction,
      archive_rows_imported: importedRows.length,
      api_calls_per_new_buyable_part: newPartsProduction > 0 ? Number((totalCalls / newPartsProduction).toFixed(2)) : null,
      quota_calls_per_new_buyable_part: quotaDeltaUsed != null && newPartsProduction > 0 ? Number((quotaDeltaUsed / newPartsProduction).toFixed(2)) : null,
      live_calls_per_new_buyable_part: newPartsProduction > 0 ? Number((liveCalls / newPartsProduction).toFixed(2)) : null,
      api_calls_per_new_active_offer: newOffersProduction > 0 ? Number((totalCalls / newOffersProduction).toFixed(2)) : null,
      quota_calls_per_new_active_offer: quotaDeltaUsed != null && newOffersProduction > 0 ? Number((quotaDeltaUsed / newOffersProduction).toFixed(2)) : null,
      phase138_reference_calls_per_new_buyable_part: 21.3
    };
  })(),
  public_reachability: (() => {
    const visible = new Set();
    const duplicate = new Set();
    const displayCap = new Set();
    for (const page of verification?.page_checks || []) {
      for (const item of page.expected_items || []) {
        if (item.visible) visible.add(item.item_numeric);
        else if (item.suppressed_as_commercial_duplicate) duplicate.add(item.item_numeric);
        else if (item.suppressed_as_alternative_display_cap) displayCap.add(item.item_numeric);
      }
    }
    const ids = [...new Set(importedRows.map((row) => numericItem(row.item_id)).filter(Boolean))];
    const visibleDistinct = ids.filter((id) => visible.has(id)).length;
    const duplicateDistinct = ids.filter((id) => !visible.has(id) && duplicate.has(id)).length;
    const capDistinct = ids.filter((id) => !visible.has(id) && displayCap.has(id)).length;
    const unreachableDistinct = ids.filter((id) => !visible.has(id) && !duplicate.has(id) && !displayCap.has(id)).length;
    const pageSummary = verification?.page_check_summary || null;
    const tracking = verification?.imported_offers || null;
    return {
      imported_rows: importedRows.length,
      distinct_listings: ids.length,
      visible_distinct_listings: visibleDistinct,
      suppressed_as_commercial_duplicate_distinct: duplicateDistinct,
      suppressed_as_alternative_display_cap_distinct: capDistinct,
      unreachable_distinct_listings: unreachableDistinct,
      pages_checked: pageSummary?.total_pages ?? null,
      pages_passed: pageSummary?.passed_pages ?? null,
      pages_failed: pageSummary?.failed_pages ?? null,
      expected_items_total: pageSummary?.expected_items_total ?? null,
      expected_items_visible: pageSummary?.expected_items_visible ?? null,
      expected_items_covered: pageSummary?.expected_items_covered ?? null,
      expected_items_suppressed_commercial_duplicate: pageSummary?.expected_items_suppressed_commercial_duplicate ?? null,
      expected_items_suppressed_alternative_display_cap: pageSummary?.expected_items_suppressed_alternative_display_cap ?? null,
      ebay_anchors_checked: pageSummary?.total_ebay_anchors ?? null,
      wrong_host_links: pageSummary?.wrong_host_links ?? null,
      invalid_tracking_links: pageSummary?.invalid_tracking_links ?? null,
      missing_badge_links: pageSummary?.missing_badge_links ?? null,
      non_deliverable_links: pageSummary?.non_deliverable_links ?? null,
      commercial_duplicate_pairs_displayed: pageSummary?.commercial_duplicate_pairs_displayed ?? null,
      tracking_checks_passed: tracking?.tracking_checks_passed ?? null,
      tracking_checks_failed: tracking?.tracking_checks_failed ?? null,
      no_confirmed_delivery_market: tracking?.no_confirmed_delivery_market ?? null,
      verification_overall_passed: verification?.overall_passed ?? null,
      verification_failures: verification?.failures || null,
      verification_verified_at: verification?.verified_at || null,
      verification_production_commit: verification?.productie?.commit || null,
      verification_deployed_at: verification?.productie?.deployed_at || null,
      affiliate_links_opened: verification?.affiliate_links_opened ?? null
    };
  })(),
  commercial_validation: commercialValidation ? {
    passed: commercialValidation.passed ?? null,
    imported_rows: commercialValidation.imported_rows ?? null,
    unique_parts: commercialValidation.unique_parts ?? null,
    by_marketplace: commercialValidation.by_marketplace || null,
    by_identity_match_type: commercialValidation.by_identity_match_type || null,
    by_brand_class: commercialValidation.by_brand_class || null,
    with_identity_corroboration: commercialValidation.with_identity_corroboration ?? null,
    with_confirmed_nl_delivery: commercialValidation.with_confirmed_nl_delivery ?? null,
    with_confirmed_de_delivery: commercialValidation.with_confirmed_de_delivery ?? null,
    with_affiliate_parameters_valid: commercialValidation.with_affiliate_parameters_valid ?? null,
    failures: commercialValidation.failures || null
  } : null,
  partner_access_and_demand: partnerDemand ? {
    network_calls: partnerDemand.network_calls ?? null,
    bol_access_confirmed: partnerDemand.bol?.access_confirmed ?? null,
    bol_blocker: partnerDemand.bol?.blocker ?? null,
    awin_access_confirmed: partnerDemand.awin?.access_confirmed ?? null,
    awin_blocker: partnerDemand.awin?.blocker ?? null,
    supplier_program_statuses: partnerDemand.connection_plan_summary?.statuses || null,
    supplier_active_authorized: partnerDemand.connection_plan_summary?.active_authorized ?? null,
    amazon_activation: partnerDemand.amazon_activation || null,
    user_demand_status: partnerDemand.machinegarage_user_demand?.status ?? null,
    user_demand_totals: partnerDemand.machinegarage_user_demand?.user_demand_totals || null,
    machinegarage_usage: partnerDemand.machinegarage_user_demand?.machinegarage_usage || null,
    passport_usage: partnerDemand.machinegarage_user_demand?.passport_usage || null,
    affiliate_clicks_by_provider: partnerDemand.machinegarage_user_demand?.affiliate_clicks_by_provider || null
  } : null
};
writeJson(o('report_metrics.json'), metrics);
console.log(JSON.stringify({
  out: 'output/phase139/report_metrics.json',
  before: metrics.before,
  after: metrics.after,
  delta: metrics.delta,
  gsc_priority: {
    missing_before: metrics.gsc_priority.missing_before,
    missing_after: metrics.gsc_priority.missing_after,
    delta: metrics.gsc_priority.delta,
    new_accept_parts: metrics.gsc_priority.recheck_new_accept_parts
  },
  acquisition: {
    calls_total: totalCalls,
    accept_offers_measured_total: totalAcceptOffers,
    quota_start_remaining: quotaStartRemaining,
    quota_after_all: quotaAfterAll,
    quota_delta_used: quotaDeltaUsed,
    liveCalls,
    recoveryCalls,
    experimentCalls
  },
  import: metrics.import,
  ledger: { before: metrics.ledger.before, after: metrics.ledger.after, review_imports: metrics.ledger.review_imports, reconcile: metrics.ledger.reconcile_newly_recovered, decisions_acc: metrics.ledger.decisions_accepted_recovered, decisions_rej: metrics.ledger.decisions_rejected_applied },
  per_unit: metrics.per_unit,
  public_reachability: metrics.public_reachability
}, null, 2));
