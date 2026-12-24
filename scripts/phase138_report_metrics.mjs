#!/usr/bin/env node
/**
 * scripts/phase138_report_metrics.mjs
 *
 * Phase 138 — derives the measured before/after KPI set from the preserved
 * Phase 138 evidence files. Read-only: writes only
 * output/phase138/report_metrics.json.
 */

import fs from 'node:fs';
import path from 'node:path';
import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const outDir = path.join(projectRoot, 'output', 'phase138');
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
const acquisition = readJson(o('live/ebay_acquisition.json'), {});
const remainingRun = readJson(o('live_remaining/ebay_acquisition.json'), null);
const expansion = readJson(o('expansion_live/ebay_acquisition.json'), null);
const expansion2 = readJson(o('expansion_live2/ebay_acquisition.json'), null);
const expansion3 = readJson(o('expansion_live3/ebay_acquisition.json'), null);
const recovery = readJson(o('ledger_recovery.json'), {});
const recovery2 = readJson(o('ledger_recovery2.json'), {});
const receipt = readJson(o('ebay_import_receipt.json'), {});
const receiptExpansion = readJson(o('ebay_import_receipt_expansion.json'), {});
const verification = readJson(o('production_verification.json'), null);
const ledgerReconcile = readJson(o('ledger_reconcile.json'), {});
const ledgerReconcile1 = readJson(o('ledger_reconcile_import1.json'), {});
const ledgerDecisions1 = readJson(o('ledger_decisions_import1.json'), {});
const reviewLedgerLive = readJson(o('review_ledger_import.json'), {});
const reviewLedgerExpansion = readJson(o('review_ledger_import_expansion.json'), {});
const reviewLedgerExpansion2 = readJson(o('review_ledger_import_expansion2.json'), {});
const knowledge = readJson(o('knowledge_evidence_overlap.json'), {});
const archiveBeforeSummary = readJson(o('archive_before_summary.json'), null);
const archiveAfterDoc = readJson(p('data/affiliate/ebay_offers.json'), { offers: [] });
const ledger = readJson(p('data/affiliate/needs_evidence_candidates.json'), { items: {} });
const gsc = readJson(p('output/phase119/gsc_priority.json'), { candidates: [] });
const openSelection = readJson(o('open_checkpoint_selection.json'), { selected: [] });
const expansionSelection = readJson(o('expansion_selection.json'), { selected: [] });
const expansionSelection2 = readJson(o('expansion_selection2.json'), { selected: [] });
const expansionSelection3 = readJson(o('expansion_selection3.json'), { selected: [] });
const quotaStart = readJson(o('quota_at_start.json'), null);
const quotaAfter = readJson(o('quota_after.json'), null);
const commercialValidation = readJson(o('commercial_validation.json'), null);
const buyableAfter = readJson(o('buyable_after.json'), null);
const coverageAfter = readJson(o('coverage_after.json'), null);
const versionAfter = readJson(o('version_after.json'), null);

const browseRemaining = (doc) => (doc?.browse || []).find((row) => String(row.api || '').toLowerCase() === 'browse')?.remaining ?? null;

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

const baselineParts = new Set((baselineBuyable.buyable_part_numbers || []).map(norm).filter(Boolean));
const afterParts = buyableAfter ? new Set((buyableAfter.buyable_part_numbers || []).map(norm).filter(Boolean)) : null;
const baselineDelivery = new Map();
for (const [part, markets] of Object.entries(baselineBuyable.delivery_markets_by_part || {})) {
  baselineDelivery.set(norm(part), new Set((Array.isArray(markets) ? markets : []).map((m) => String(m).toLowerCase())));
}
const importedSeen = new Set();
const importedRows = [...(receipt.imported || []), ...(receiptExpansion.imported || [])].filter((row) => {
  const key = `${norm(row.part_number)}|${normMarketplace(row.marketplace)}|${row.item_id}`;
  if (importedSeen.has(key)) return false;
  importedSeen.add(key);
  return true;
});
const measurements = [...(receipt.classifications || []), ...(receiptExpansion.classifications || [])];
const newParts = new Set();
const archiveByKey = new Map();
for (const offer of (archiveAfterDoc.offers || [])) {
  if (String(offer.status || '').toUpperCase() !== 'ACTIVE') continue;
  archiveByKey.set(`${norm(offer.part_number)}|${normMarketplace(offer.marketplace)}|${offer.item_id}`, offer);
}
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

const ledgerItems = Object.values(ledger.items || {});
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
  const openParts = new Set(ledgerItems
    .filter((item) => String(item.recovery?.status || 'OPEN').toUpperCase() === 'OPEN')
    .map((item) => norm(item.part_number)).filter(Boolean));
  c.open_unique_parts = openParts.size;
  return c;
})();
const ledgerMarkerCount = (marker) => ledgerItems.filter((item) => JSON.stringify(item).includes(marker)).length;

const gscMissingBefore = (gsc.candidates || []).filter((row) => !baselineParts.has(norm(row.part_number))).length;
const gscMissingAfter = afterParts ? (gsc.candidates || []).filter((row) => !afterParts.has(norm(row.part_number))).length : null;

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
  batches_run: (doc.batches_run || []).map((batch) => ({
    batch_id: batch.batch_id,
    parts_processed: batch.parts_processed,
    calls_this_batch: batch.calls_this_batch,
    quota_remaining_after: batch.quota_remaining_after,
    decisions: batch.decisions
  }))
} : null;

const liveRun = acquisitionRow(acquisition);
const remainingRunRow = acquisitionRow(remainingRun);
const expansionRun = acquisitionRow(expansion);
const expansionRun2 = acquisitionRow(expansion2);
const expansionRun3 = acquisitionRow(expansion3);
const totalCalls = (liveRun?.calls?.total ?? 0) + (remainingRunRow?.calls?.total ?? 0) + (expansionRun?.calls?.total ?? 0)
  + (expansionRun2?.calls?.total ?? 0) + (expansionRun3?.calls?.total ?? 0)
  + (recovery.calls_this_run?.get_item_network_calls ?? recovery.stats?.get_item_network_calls ?? 0)
  + (recovery2.calls_this_run?.get_item_network_calls ?? recovery2.stats?.get_item_network_calls ?? 0);
const totalAcceptOffers = (liveRun?.active_offers_count ?? 0) + (remainingRunRow?.active_offers_count ?? 0)
  + (expansionRun?.active_offers_count ?? 0) + (expansionRun2?.active_offers_count ?? 0) + (expansionRun3?.active_offers_count ?? 0)
  + (recovery.accepted_count ?? 0) + (recovery2.accepted_count ?? 0);
const totalNewParts = newParts.size;
const totalNewOffers = importedRows.length;

const expansionLiveDir = o('expansion_live/live_checkpoints');
const completedInDir = (dir) => fs.existsSync(dir)
  ? fs.readdirSync(dir).filter((name) => name.endsWith('.json')).map((name) => readJson(path.join(dir, name)))
    .filter((cp) => cp?.complete === true).length
  : 0;
const expansionCompleted = completedInDir(expansionLiveDir)
  + completedInDir(o('expansion_live2/live_checkpoints'))
  + completedInDir(o('expansion_live3/live_checkpoints'));

const quotaStartRemaining = browseRemaining(quotaStart) ?? liveRun?.quota_before ?? null;
const quotaAfterAll = browseRemaining(quotaAfter) ?? expansionRun3?.quota_after ?? recovery2.quota_after?.search_quota?.remaining ?? null;
const quotaDeltaUsed = quotaStartRemaining != null && quotaAfterAll != null ? quotaStartRemaining - quotaAfterAll : null;
const quotaOverhead = quotaDeltaUsed != null ? quotaDeltaUsed - totalCalls : null;

const distinctImportedListings = new Set(importedRows.map((row) => numericItem(row.item_id)).filter(Boolean)).size;

const metrics = {
  schema_version: 'phase138-report-metrics-v1',
  phase: '138',
  generated_at: new Date().toISOString(),
  attribution_note: 'Baseline is de productiecommit a85136b0 (15383dce-basis, inclusief gelijktijdige PR #485/#486). Gelijktijdige PR #487 (instructievideo zaagketting) is vóór onze deploy gemerged en wijzigt geen affiliate-aanbiedingen of aantallen. Alle groei hieronder is de eigen add-only import van Fase 138, gemeten tegen de productiebaseline van 18.409 ACTIVE / 8.227 unieke koopbare onderdelen.',
  concurrent_changes: {
    phase_485_486: 'Instructievideo serienummer (al in baseline a85136b0)',
    phase_487: 'Instructievideo zaagketting (#487, 9186a69e): video-component en analytics, geen affiliate-aanbiedingen; vóór eigen deploy gemerged',
    own_change_commit: 'eb78bdd1389a8c3a46ef7f1056f9e1dff65ff83b',
    own_change_files: 'data/affiliate/ebay_offers.json, needs_evidence_candidates.json, ebay_evidence_registry.json + scripts/phase138_*'
  },
  before: {
    production_commit: baselineVersion.commit || null,
    active_offers_total: baselineBuyable.active_offers_total ?? null,
    amazon_active_offers: baselineBuyable.amazon_active_offers_count ?? baselineCoverage.amazon?.active_offers ?? null,
    ebay_active_offers: baselineBuyable.ebay_active_offers_count ?? baselineCoverage.ebay?.store_active_offers ?? null,
    unique_buyable_parts: baselineBuyable.unique_parts_count ?? baselineParts.size,
    nl_buyable_parts: baselineBuyable.nl_unique_parts_count ?? null,
    de_buyable_parts: baselineBuyable.de_unique_parts_count ?? null,
    both_markets_parts: baselineBuyable.both_markets_parts_count ?? null,
    gsc_top500_without_buy_link: gscMissingBefore,
    ledger: { open: 1344, recovered: 606, rejected: 55, total: 2005, open_unique_parts: 808 },
    open_ebay_checkpoints: openSelection.selected_count ?? 202,
    archive: archiveBeforeSummary ? {
      active_offers: archiveBeforeSummary.active_offers,
      active_parts: archiveBeforeSummary.active_parts
    } : null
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
    gsc_top500_without_buy_link: gscMissingAfter,
    ledger: ledgerCounts,
    open_ebay_checkpoints: expansionRun3 ? (expansionRun3.open_checkpoints ?? null) : null,
    archive: sumArchive(archiveAfterDoc)
  } : null,
  delta: buyableAfter ? {
    active_offers_total: (buyableAfter.active_offers_total ?? 0) - (baselineBuyable.active_offers_total ?? 0),
    amazon_active_offers: (buyableAfter.amazon_active_offers_count ?? 0) - (baselineBuyable.amazon_active_offers_count ?? 0),
    ebay_active_offers: (buyableAfter.ebay_active_offers_count ?? 0) - (baselineBuyable.ebay_active_offers_count ?? 0),
    unique_buyable_parts: (buyableAfter.unique_parts_count ?? 0) - (baselineBuyable.unique_parts_count ?? 0),
    nl_buyable_parts: (buyableAfter.nl_unique_parts_count ?? 0) - (baselineBuyable.nl_unique_parts_count ?? 0),
    de_buyable_parts: (buyableAfter.de_unique_parts_count ?? 0) - (baselineBuyable.de_unique_parts_count ?? 0),
    gsc_top500_without_buy_link: gscMissingAfter != null ? gscMissingAfter - gscMissingBefore : null
  } : null,
  acquisition: {
    live_open_checkpoint_resume: liveRun,
    live_remaining_two_checkpoints: remainingRunRow,
    expansion_priority_d: expansionRun,
    expansion_priority_d_part2: expansionRun2,
    expansion_priority_d_part3: expansionRun3,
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
    ledger_evidence_recovery_after_expansion: {
      stats: recovery2.stats || null,
      accepted_count: recovery2.accepted_count ?? null,
      accepted_parts: recovery2.accepted_parts ?? 0,
      accepted_by_marketplace: recovery2.accepted_by_marketplace || {},
      rejected_count: (recovery2.rejected || []).length,
      quota_before: recovery2.quota_before?.search_quota?.remaining ?? null,
      quota_after: recovery2.quota_after?.search_quota?.remaining ?? null,
      blocker_counts: recovery2.blocker_counts || {}
    },
    calls_total_phase138: totalCalls,
    accept_offers_measured_total: totalAcceptOffers,
    quota_start_remaining: quotaStartRemaining,
    quota_after_all: quotaAfterAll,
    quota_delta_used: quotaDeltaUsed,
    non_evidence_quota_overhead: quotaOverhead,
    quota_overhead_note: 'Bevat een dubbel gestarte recoverypoging (109 handmatige calls + afgebroken timeoutpoging) en snapshot-afronding; de reserve van 300 is gerespecteerd (eindstand 330 remaining).'
  },
  import: {
    first_import: {
      counts: receipt.counts || null,
      import: receipt.import || null,
      duplicate_offers_skipped: receipt.duplicate_offers_skipped ?? null
    },
    expansion_import: {
      counts: receiptExpansion.counts || null,
      import: receiptExpansion.import || null,
      duplicate_offers_skipped: receiptExpansion.duplicate_offers_skipped ?? null
    },
    archive_before_import: archiveBeforeSummary ? {
      active: archiveBeforeSummary.active_offers,
      nl_marketplace_offers: archiveBeforeSummary.nl_marketplace_offers,
      de_marketplace_offers: archiveBeforeSummary.de_marketplace_offers,
      active_parts: archiveBeforeSummary.active_parts
    } : null,
    archive_after: sumArchive(archiveAfterDoc),
    classifications: measurements.reduce((acc, row) => { acc[row.classification] = (acc[row.classification] || 0) + 1; return acc; }, {}),
    imported_rows: totalNewOffers,
    new_unique_parts_against_baseline: totalNewParts,
    new_buyable_parts_archive_delta: sumArchive(archiveAfterDoc).active_parts - (archiveBeforeSummary?.active_parts ?? 0),
    first_nl_parts: firstNl.size,
    first_de_parts: firstDe.size
  },
  per_unit: (() => {
    const newPartsProduction = metricsDeltaUnique();
    const newOffersProduction = metricsDeltaActive();
    return {
      productive_api_calls: totalCalls,
      quota_delta_calls: quotaDeltaUsed,
      new_buyable_parts_production: newPartsProduction,
      new_active_offers_production: newOffersProduction,
      archive_rows_imported: totalNewOffers,
      api_calls_per_new_buyable_part: newPartsProduction > 0 ? Number((totalCalls / newPartsProduction).toFixed(2)) : null,
      quota_calls_per_new_buyable_part: quotaDeltaUsed != null && newPartsProduction > 0 ? Number((quotaDeltaUsed / newPartsProduction).toFixed(2)) : null,
      api_calls_per_new_active_offer: newOffersProduction > 0 ? Number((totalCalls / newOffersProduction).toFixed(2)) : null,
      quota_calls_per_new_active_offer: quotaDeltaUsed != null && newOffersProduction > 0 ? Number((quotaDeltaUsed / newOffersProduction).toFixed(2)) : null,
      new_active_offers_per_100_calls: totalCalls > 0 ? Number(((newOffersProduction / totalCalls) * 100).toFixed(2)) : null,
      archive_rows_per_100_calls: totalCalls > 0 ? Number(((totalNewOffers / totalCalls) * 100).toFixed(2)) : null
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
    const productionDelta = metricsDeltaActive();
    return {
      archive_rows_imported: totalNewOffers,
      distinct_imported_listings: distinctImportedListings,
      distinct_listings_checked_on_pages: ids.length,
      publicly_visible_distinct_listings: visibleDistinct,
      suppressed_commercial_duplicate_distinct: duplicateDistinct,
      suppressed_alternative_display_cap_distinct: capDistinct,
      not_publicly_reachable_distinct: unreachableDistinct,
      production_active_offer_delta: productionDelta,
      difference_production_delta_minus_visible_distinct: productionDelta - visibleDistinct,
      archive_rows_not_in_production_active_delta: totalNewOffers - productionDelta,
      note: 'Van de 407 geïmporteerde archiefrijen zijn er 22 een tweede-marktplaatskopie van dezelfde listing (385 unieke listings). Daarvan zijn 380 op ten minste één marktpagina zichtbaar, 3 onderdrukt als commercieel duplicaat en 2 buiten de bestaande alternatieven-cap. Productie-ACTIVE steeg netto met 379: 28 archiefrijen verhoogden de teller niet (bestaande/gebundelde records in de persistente productiestore, die 2.511 ACTIVE-records buiten het repo-archief bevat); er is geen nieuwe listing onverklaard niet bereikbaar.'
    };
  })(),
  checkpoints: {
    resumed_open_before: openSelection.selected_count ?? null,
    resumed_completed: liveRun?.completed_checkpoints ?? null,
    expansion_selected: expansionSelection.selected_count ?? null,
    expansion_completed: expansionCompleted,
    expansion_open_after: expansionRun3?.open_checkpoints ?? null,
    remaining_two_completed: remainingRunRow?.completed_checkpoints ?? null,
    remaining_two_open_after: remainingRunRow?.open_checkpoints ?? null
  },
  ledger: {
    before: { open: 1344, recovered: 606, rejected: 55, total: 2005, open_unique_parts: 808 },
    after: ledgerCounts,
    review_ledger_import_live: {
      imported: reviewLedgerLive.imported ?? null,
      merged_existing: reviewLedgerLive.merged_existing ?? null,
      imported_parts: reviewLedgerLive.imported_parts ?? null,
      imported_by_marketplace: reviewLedgerLive.imported_by_marketplace ?? null
    },
    review_ledger_import_expansion: {
      imported: reviewLedgerExpansion.imported ?? null,
      merged_existing: reviewLedgerExpansion.merged_existing ?? null,
      imported_parts: reviewLedgerExpansion.imported_parts ?? null,
      imported_by_marketplace: reviewLedgerExpansion.imported_by_marketplace ?? null
    },
    review_ledger_import_expansion2: {
      imported: reviewLedgerExpansion2.imported ?? null,
      merged_existing: reviewLedgerExpansion2.merged_existing ?? null,
      imported_parts: reviewLedgerExpansion2.imported_parts ?? null,
      imported_by_marketplace: reviewLedgerExpansion2.imported_by_marketplace ?? null
    },
    review_candidates_added_total: (reviewLedgerLive.imported ?? 0) + (reviewLedgerExpansion.imported ?? 0) + (reviewLedgerExpansion2.imported ?? 0),
    review_candidates_merged_existing_total: (reviewLedgerLive.merged_existing ?? 0) + (reviewLedgerExpansion.merged_existing ?? 0) + (reviewLedgerExpansion2.merged_existing ?? 0),
    reconcile: {
      first_pass_newly_recovered: ledgerReconcile1.newly_recovered ?? null,
      second_pass_newly_recovered: ledgerReconcile.newly_recovered ?? null,
      newly_recovered_total: (ledgerReconcile1.newly_recovered ?? 0) + (ledgerReconcile.newly_recovered ?? 0),
      already_recovered: ledgerReconcile.already_recovered ?? null
    },
    decisions: {
      first_pass_accepted_recovered: ledgerDecisions1.accepted_recovered_applied ?? null,
      first_pass_rejected: ledgerDecisions1.rejected_applied ?? null,
      second_pass_accepted_recovered: (ledgerMarkerCount('PHASE138_EVIDENCE_ACCEPTED') - (ledgerDecisions1.accepted_recovered_applied ?? 0)),
      second_pass_rejected: (ledgerMarkerCount('PHASE138_ENGINE_PROVEN_CONFLICT') - (ledgerDecisions1.rejected_applied ?? 0)),
      accepted_recovered_applied_total: ledgerMarkerCount('PHASE138_EVIDENCE_ACCEPTED'),
      rejected_applied_total: ledgerMarkerCount('PHASE138_ENGINE_PROVEN_CONFLICT'),
      ledger_marker_notes: { accepted: 'PHASE138_EVIDENCE_ACCEPTED', rejected: 'PHASE138_ENGINE_PROVEN_CONFLICT' },
      note: 'Het laatste apply-bestand (ledger_decisions.json) is een idempotente hercontrole met 0/0; de totalen zijn geteld uit de ledger-markeringen en de eerste-pass-output.'
    }
  },
  knowledge_evidence_overlap: knowledge.open_ledger || null,
  commercial_validation: commercialValidation ? {
    passed: commercialValidation.passed === true,
    imported_rows: commercialValidation.imported_rows ?? null,
    unique_parts: commercialValidation.unique_parts ?? null,
    by_marketplace: commercialValidation.by_marketplace || {},
    by_identity_match_type: commercialValidation.by_identity_match_type || {},
    by_brand_class: commercialValidation.by_brand_class || {},
    with_identity_corroboration: commercialValidation.with_identity_corroboration ?? null,
    with_confirmed_nl_delivery: commercialValidation.with_confirmed_nl_delivery ?? null,
    with_confirmed_de_delivery: commercialValidation.with_confirmed_de_delivery ?? null,
    with_affiliate_parameters_valid: commercialValidation.with_affiliate_parameters_valid ?? null,
    with_canonical_catalog_part: commercialValidation.with_canonical_catalog_part ?? null,
    failures: commercialValidation.failures || []
  } : null,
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
  } : null
};
function metricsDeltaUnique() {
  return ((buyableAfter?.unique_parts_count ?? 0) - (baselineBuyable.unique_parts_count ?? 0));
}
function metricsDeltaActive() {
  return ((buyableAfter?.active_offers_total ?? 0) - (baselineBuyable.active_offers_total ?? 0));
}
writeJson(o('report_metrics.json'), metrics);
console.log(JSON.stringify({
  out: 'output/phase138/report_metrics.json',
  before: metrics.before,
  after: metrics.after,
  delta: metrics.delta,
  import: metrics.import,
  per_unit: metrics.per_unit,
  public_reachability: metrics.public_reachability,
  checkpoints: metrics.checkpoints,
  ledger: { after: metrics.ledger.after, reconcile: metrics.ledger.reconcile, decisions: metrics.ledger.decisions },
  commercial_validation: metrics.commercial_validation,
  acquisition: { calls_total: metrics.acquisition.calls_total_phase138, accept_offers: metrics.acquisition.accept_offers_measured_total, quota_start: metrics.acquisition.quota_start_remaining, quota_after_all: metrics.acquisition.quota_after_all, overhead: metrics.acquisition.non_evidence_quota_overhead },
  verify: metrics.production_verification ? { passed: metrics.production_verification.overall_passed, summary: metrics.production_verification.page_check_summary } : null
}, null, 2));
