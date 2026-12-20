#!/usr/bin/env node
/**
 * scripts/phase130_report_metrics.mjs
 *
 * Phase 130 — computes the reproducible report metrics from the Phase 130
 * output files and the fresh production snapshots. Offline; never opens an
 * affiliate link and never calls eBay.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const readJson = (rel, fallback = null) => {
  try {
    const filePath = path.isAbsolute(rel) ? rel : path.join(projectRoot, rel);
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback;
  } catch {
    return fallback;
  }
};
const writeJson = (rel, value) => {
  const filePath = path.join(projectRoot, rel);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const norm = value => String(value || '').replace(/[^0-9]/g, '');
const inc = (obj, key, amount = 1) => { obj[key] = (obj[key] || 0) + amount; };

const before = readJson('output/phase130/buyable_before.json', {});
const after = readJson('output/phase130/buyable_after.json', {});
const gsc = readJson('output/phase119/gsc_priority.json', { candidates: [] });
const selection = readJson('output/phase130/growth_selection.json', { selected: [] });
const ledger = readJson('data/affiliate/needs_evidence_candidates.json', { items: {}, stats: {} });
const receipt = readJson('output/phase130/ebay_import_receipt.json', { imported: [] });
const reviewRecovery = readJson('output/phase130/review_recovery.json', { stats: {}, input: {} });
const checkpointRecovery = readJson('output/phase130/checkpoint_review_recovery.json', { stats: {}, input: {} });
const reconciliation = readJson('output/phase130/ledger_reconcile.json', { newly_recovered: 0, ledger_after: {} });
const productionVerify = readJson('output/phase130/production_verification.json', { new_part_pages: [] });
const sitemapCheck = readJson('output/phase130/sitemap_indexation_check.json', {});
const wave7Report = readJson('output/wave7/WAVE7_SEO_EXPANSION_REPORT.json', {});

const beforeBuyable = new Set((before.buyable_part_numbers || []).map(norm).filter(Boolean));
const afterBuyable = new Set((after.buyable_part_numbers || []).map(norm).filter(Boolean));
const gscMissingBefore = (gsc.candidates || []).filter(c => !beforeBuyable.has(norm(c.part_number))).length;
const gscMissingAfter = (gsc.candidates || []).filter(c => !afterBuyable.has(norm(c.part_number))).length;

const checkpointDir = path.join(projectRoot, 'output', 'phase130', 'live_checkpoints');
const checkpointFiles = fs.existsSync(checkpointDir)
  ? fs.readdirSync(checkpointDir).filter(name => name.endsWith('.json')).sort()
  : [];
const checkpoints = checkpointFiles
  .map(name => readJson(path.join(checkpointDir, name)))
  .filter(Boolean);

const examinedParts = new Set();
const partsByBand = {};
const candidateMap = new Map();
const rejectedReasons = {};
const reusedEvidence = { acquisition: 0, review_recovery: 0, checkpoint_recovery: 0 };
const enrichedEvidence = { acquisition: 0, review_recovery: 0, checkpoint_recovery: 0 };
const calls = {
  search_nl: 0,
  search_de: 0,
  search_total: 0,
  get_item_acquisition: 0,
  get_item_review_recovery: 0,
  get_item_checkpoint_recovery: 0,
  total: 0
};
const targetStats = {};
const nlStatus = {
  no_suitable_offer_parts: 0,
  nl_unknown_candidates: 0,
  nl_excluded_candidates: 0,
  nl_confirmed_incomplete_candidates: 0,
  active_nl_offers: 0,
  active_de_only_offers: 0,
  active_nl_parts: 0,
  active_de_parts: 0
};
const activePartsNl = new Set();
const activePartsDe = new Set();

for (const cp of checkpoints) {
  const part = norm(cp.part_number);
  if (!part) continue;
  const band = cp.phase130_priority_band || 'A';
  if (cp.complete === true) examinedParts.add(part);
  const c = cp.candidates || {};
  const active = Array.isArray(c.active) ? c.active : [];
  const review = Array.isArray(c.review) ? c.review : [];
  const rejected = Array.isArray(c.rejected) ? c.rejected : [];
  if (cp.complete === true) {
    if (!partsByBand[band]) partsByBand[band] = new Set();
    partsByBand[band].add(part);
    if (active.length > 0 || review.length > 0) {
      // Part has at least one suitable offer (accepted or pending evidence).
    } else {
      nlStatus.no_suitable_offer_parts += 1;
    }
  }
  for (const offer of active) {
    const key = `${part}|${String(offer.marketplace || offer.marketplaceId || '').toUpperCase()}|${offer.item_id || offer.itemId}`;
    candidateMap.set(key, { part, decision: 'ACCEPT', marketplace: offer.marketplace || offer.marketplaceId });
  }
  for (const offer of review) {
    const key = `${part}|${String(offer.marketplace || offer.marketplaceId || '').toUpperCase()}|${offer.item_id || offer.itemId}`;
    candidateMap.set(key, { part, decision: 'REVIEW', marketplace: offer.marketplace || offer.marketplaceId });
    const shipNl = String(offer.shipping_nl_decision || offer.shipping_status || '').toUpperCase();
    if (shipNl === 'SHIPS_TO_NL_CONFIRMED' || shipNl === 'CONFIRMED') nlStatus.nl_confirmed_incomplete_candidates += 1;
    else if (shipNl === 'DOES_NOT_SHIP' || shipNl === 'SHIPS_TO_NL_EXCLUDED') nlStatus.nl_excluded_candidates += 1;
    else nlStatus.nl_unknown_candidates += 1;
  }
  for (const offer of rejected) {
    const key = `${part}|${String(offer.marketplace || offer.marketplaceId || '').toUpperCase()}|${offer.item_id || offer.itemId}`;
    if (!candidateMap.has(key)) candidateMap.set(key, { part, decision: 'REJECT', marketplace: offer.marketplace || offer.marketplaceId });
    for (const code of (offer.reason_codes || [offer.primary_reason || 'UNKNOWN'])) inc(rejectedReasons, code);
  }
  for (const offer of active) {
    if (offer.ships_to_nl === true) {
      nlStatus.active_nl_offers += 1;
      activePartsNl.add(part);
    } else {
      nlStatus.active_de_only_offers += 1;
    }
    if (offer.ships_to_de === true || offer.shipping_status_de === 'SHIPS_TO_DE_CONFIRMED') activePartsDe.add(part);
  }
  for (const [targetKey, state] of Object.entries(cp.marketplaces || {})) {
    if (!targetStats[targetKey]) targetStats[targetKey] = { done: 0, raw_results: 0, client_passed: 0 };
    targetStats[targetKey].raw_results += Number(state.raw_results || 0);
    targetStats[targetKey].client_passed += Number(state.client_passed || 0);
    for (const query of (state.planned_queries || [])) {
      if (query.status !== 'DONE') continue;
      targetStats[targetKey].done += 1;
      const marketplace = targetKey.split(':')[0];
      if (marketplace === 'EBAY_NL') calls.search_nl += 1;
      else if (marketplace === 'EBAY_DE') calls.search_de += 1;
    }
  }
  reusedEvidence.acquisition += Number(cp.phase130_live?.evidence_reused || 0);
  enrichedEvidence.acquisition += Number(cp.phase130_live?.evidence_enriched || 0);
  calls.get_item_acquisition += Number(cp.phase130_live?.get_item_calls || 0);
}
calls.search_total = calls.search_nl + calls.search_de;

const examinedByBand = Object.fromEntries(Object.entries(partsByBand).map(([band, set]) => [band, set.size]));
reusedEvidence.review_recovery = Number(reviewRecovery.stats?.get_item_reused || 0);
enrichedEvidence.review_recovery = Number(reviewRecovery.stats?.evidence_completed || 0);
calls.get_item_review_recovery = Number(reviewRecovery.stats?.get_item_network_calls || 0);
reusedEvidence.checkpoint_recovery = Number(checkpointRecovery.stats?.get_item_reused || 0);
enrichedEvidence.checkpoint_recovery = Number(checkpointRecovery.stats?.evidence_completed || 0);
calls.get_item_checkpoint_recovery = Number(checkpointRecovery.stats?.get_item_network_calls || 0);
calls.total = calls.search_total + calls.get_item_acquisition + calls.get_item_review_recovery + calls.get_item_checkpoint_recovery;

const imported = Array.isArray(receipt.imported) ? receipt.imported : [];
const importedParts = [...new Set(imported.map(row => norm(row.part_number)).filter(Boolean))];
const importedByMarketplace = {};
for (const row of imported) inc(importedByMarketplace, String(row.marketplace || '').toUpperCase());
const newBuyableParts = importedParts.filter(part => !beforeBuyable.has(part));
const newBuyableNl = newBuyableParts.filter(part => afterBuyable.has(part)); // detailed market split comes from production counts
const nlDelta = (after.nl_unique_parts_count ?? 0) - (before.nl_unique_parts_count ?? 0);
const deDelta = (after.de_unique_parts_count ?? 0) - (before.de_unique_parts_count ?? 0);

const pageChecks = Array.isArray(productionVerify.new_part_pages) ? productionVerify.new_part_pages : [];
const pageByUrl = new Map();
for (const check of pageChecks) {
  if (!check?.url) continue;
  const existing = pageByUrl.get(check.url);
  if (!existing || (check.passed && !check.noindex)) pageByUrl.set(check.url, check);
}
const uniqueImportedPages = [...pageByUrl.values()];
const passedUniqueImportedPages = uniqueImportedPages.filter(check => check.passed);
const indexableImportedPages = uniqueImportedPages.filter(check => check.passed && !check.noindex);
const noindexImportedPages = uniqueImportedPages.filter(check => check.noindex);
const indexableNlPages = indexableImportedPages.filter(check => !check.url.includes('/de/'));
const indexableDePages = indexableImportedPages.filter(check => check.url.includes('/de/'));

const candidateValues = [...candidateMap.values()];
const candidateDecisionCounts = {};
for (const row of candidateValues) inc(candidateDecisionCounts, row.decision);
const reviewCandidateCount = candidateValues.filter(row => row.decision === 'REVIEW').length;
const openLedgerAfter = ledger.stats?.open ?? null;
const ledgerAfter = reconciliation.ledger_after || ledger.stats || null;

const archive = readJson('data/affiliate/ebay_offers.json', { offers: [] });
const archiveByKey = new Map((archive.offers || []).filter(offer => offer.status === 'ACTIVE').map(offer => [
  `${norm(offer.part_number)}|${String(offer.marketplace || '').toUpperCase()}|${offer.item_id}`, offer
]));
const importedDelivery = { nl: 0, de: 0, both: 0, neither: 0 };
const newPartDelivery = { nl: 0, de: 0, both: 0, neither: 0 };
const extraDelivery = { nl: 0, de: 0, both: 0, neither: 0 };
for (const row of imported) {
  const part = norm(row.part_number);
  const offer = archiveByKey.get(`${part}|${String(row.marketplace || '').toUpperCase()}|${row.item_id}`);
  const nl = offer?.ships_to_nl === true;
  const de = offer?.ships_to_de === true;
  const bucket = nl && de ? 'both' : nl ? 'nl' : de ? 'de' : 'neither';
  importedDelivery[bucket] += 1;
  (beforeBuyable.has(part) ? extraDelivery : newPartDelivery)[bucket] += 1;
}
const readyRows = Array.isArray(receipt.classifications) ? receipt.classifications.filter(row => row.classification === 'READY_TO_ACTIVATE') : [];
const importedKeys = new Set(imported.map(row => `${norm(row.part_number)}|${String(row.marketplace || '').toUpperCase()}|${row.item_id}`));
const readyNotImported = readyRows.filter(row => !importedKeys.has(`${norm(row.part_number)}|${String(row.marketplace || '').toUpperCase()}|${row.item_id}`));
nlStatus.active_nl_parts = activePartsNl.size;
nlStatus.active_de_parts = activePartsDe.size;

const metrics = {
  schema_version: 'phase130-report-metrics-v1',
  phase: '130',
  generated_at: new Date().toISOString(),
  kpi: {
    active_offers_total: { before: before.active_offers_total ?? null, after: after.active_offers_total ?? null },
    amazon_active: { before: before.amazon_active_offers_count ?? null, after: after.amazon_active_offers_count ?? null },
    ebay_active: { before: before.ebay_active_offers_count ?? null, after: after.ebay_active_offers_count ?? null },
    unique_buyable_parts: { before: beforeBuyable.size, after: afterBuyable.size },
    nl_coverage: { before: before.nl_unique_parts_count ?? null, after: after.nl_unique_parts_count ?? null },
    de_coverage: { before: before.de_unique_parts_count ?? null, after: after.de_unique_parts_count ?? null },
    gsc_priority_without_buy_link: { before: gscMissingBefore, after: gscMissingAfter },
    open_needs_evidence: { before: 1600, after: openLedgerAfter },
    new_indexable_pages: {
      before: 0,
      after: wave7Report?.incremental?.new_added ?? sitemapCheck?.wave7?.new_added ?? null,
      wave7_incremental_new_added: wave7Report?.incremental?.new_added ?? sitemapCheck?.wave7?.new_added ?? null,
      wave7_added_within_phase130_new_parts: sitemapCheck?.wave7?.phase130_new_parts_added ?? null,
      imported_offer_page_checks: {
        offer_checks_total: pageChecks.length,
        offer_checks_passed: pageChecks.filter(check => check.passed).length,
        unique_pages_checked: uniqueImportedPages.length,
        unique_pages_passed: passedUniqueImportedPages.length,
        unique_indexable_pages: indexableImportedPages.length,
        unique_indexable_nl: indexableNlPages.length,
        unique_indexable_de: indexableDePages.length,
        unique_noindex_pages: noindexImportedPages.length,
        unique_noindex_nl: noindexImportedPages.filter(check => !check.url.includes('/de/')).length,
        unique_noindex_de: noindexImportedPages.filter(check => check.url.includes('/de/')).length,
        imported_item_visible_checks: productionVerify?.page_check_summary?.imported_item_visible_checks ?? null,
        imported_item_not_primary_checks: productionVerify?.page_check_summary?.imported_item_not_primary_checks?.length ?? null
      },
      sitemap: sitemapCheck?.phase130_new_buyable_parts ? {
        phase130_new_buyable_parts: sitemapCheck.phase130_new_buyable_parts.total,
        in_nl_sitemap: sitemapCheck.phase130_new_buyable_parts.in_nl_sitemap,
        in_de_sitemap: sitemapCheck.phase130_new_buyable_parts.in_de_sitemap,
        in_neither_sitemap: sitemapCheck.phase130_new_buyable_parts.in_neither_sitemap,
        wave7_added: sitemapCheck.wave7.new_added,
        wave7_added_in_nl_sitemap: sitemapCheck.wave7.in_nl_sitemap,
        wave7_added_in_de_sitemap: sitemapCheck.wave7.in_de_sitemap,
        nl_sitemap_unique_parts: sitemapCheck.sitemaps?.nl?.unique_parts ?? null,
        de_sitemap_unique_parts: sitemapCheck.sitemaps?.de?.unique_parts ?? null
      } : null
    }
  },
  acquisition: {
    selection_selected: selection.selected_count ?? (selection.selected || []).length,
    selection_priority_a: selection.priority_a_count ?? null,
    selection_priority_d: selection.priority_d_count ?? null,
    examined_unique_parts_completed: examinedParts.size,
    examined_by_band: examinedByBand,
    checkpoint_files: checkpoints.length,
    complete_checkpoints: checkpoints.filter(cp => cp.complete === true).length,
    incomplete_checkpoints: checkpoints.filter(cp => cp.complete !== true).length,
    unique_candidates_considered: candidateValues.length,
    candidate_decisions: candidateDecisionCounts,
    reused_evidence: reusedEvidence,
    automatically_completed_evidence: enrichedEvidence,
    api_calls: calls,
    api_calls_per_marketplace: {
      EBAY_NL_search: calls.search_nl,
      EBAY_DE_search: calls.search_de,
      get_item_total: calls.get_item_acquisition + calls.get_item_review_recovery + calls.get_item_checkpoint_recovery
    },
    target_stats: targetStats,
    active_offers_per_100_calls: calls.total > 0 ? Number((imported.length / calls.total * 100).toFixed(2)) : null,
    rejected_reason_counts: rejectedReasons,
    remaining_open_candidates: {
      ledger_open_after: openLedgerAfter,
      phase130_review_candidates: reviewCandidateCount,
      phase130_checkpoint_review_recovery_accepted: checkpointRecovery.accepted_count ?? 0,
      phase130_ledger_review_recovery_accepted: reviewRecovery.accepted_count ?? 0
    }
  },
  import: {
    measured_offers: receipt.counts?.measured_offers ?? null,
    imported_offers: imported.length,
    imported_unique_parts: importedParts.length,
    new_buyable_parts: newBuyableParts.length,
    imported_by_marketplace: importedByMarketplace,
    counts: receipt.counts || null,
    ready_not_imported_one_first_offer_policy: readyNotImported.length,
    ready_not_imported_parts: new Set(readyNotImported.map(row => norm(row.part_number))).size,
    imported_delivery_markets: importedDelivery,
    new_part_delivery_markets: newPartDelivery,
    extra_offer_delivery_markets: extraDelivery
  },
  markets: {
    production_counts: {
      before: {
        nl_unique: before.nl_unique_parts_count ?? null,
        de_unique: before.de_unique_parts_count ?? null,
        both: before.both_markets_parts_count ?? null,
        nl_only: before.nl_only_parts_count ?? null,
        de_only: before.de_only_parts_count ?? null
      },
      after: {
        nl_unique: after.nl_unique_parts_count ?? null,
        de_unique: after.de_unique_parts_count ?? null,
        both: after.both_markets_parts_count ?? null,
        nl_only: after.nl_only_parts_count ?? null,
        de_only: after.de_only_parts_count ?? null
      },
      delta: { nl_unique: nlDelta, de_unique: deDelta }
    },
    nl_five_statuses: nlStatus,
    delivery_split_imported_offers: importedDelivery,
    delivery_split_new_part_offers: newPartDelivery,
    delivery_split_extra_offers: extraDelivery,
    live_checkpoint_parts: { total: checkpoints.length, with_active_offer: checkpoints.filter(cp => (cp.candidates?.active || []).length > 0).length, review_only: checkpoints.filter(cp => (cp.candidates?.active || []).length === 0 && (cp.candidates?.review || []).length > 0).length, no_suitable_offer: nlStatus.no_suitable_offer_parts },
    active_offer_parts: { nl: activePartsNl.size, de: activePartsDe.size },
    new_buyable_parts_with_nl_snapshot: newBuyableNl.length
  },
  ledger: {
    before_stats: { open: 1600, recovered: 120, rejected: 2, total: 1722 },
    after_stats: ledgerAfter,
    newly_recovered_this_phase: reconciliation.newly_recovered ?? 0
  },
  production_verification: {
    present: Boolean(productionVerify.generated_at),
    generated_at: productionVerify.generated_at ?? null,
    offer_page_checks_passed: productionVerify.new_part_pages_passed ?? null,
    offer_page_checks_total: productionVerify.new_part_pages_total ?? null,
    page_check_summary: productionVerify.page_check_summary ?? null,
    unique_imported_pages: uniqueImportedPages.length,
    unique_indexable_imported_pages: indexableImportedPages.map(check => ({ url: check.url, robots: check.robots, marketplace: check.marketplace })),
    page_failures: uniqueImportedPages.filter(check => !check.passed).map(check => ({ url: check.url, status: check.status, item_link_present: check.item_link_present, marketplace_badge_present: check.marketplace_badge_present }))
  },
  sitemap_indexation: sitemapCheck?.sitemaps ? sitemapCheck : null
};

writeJson('output/phase130/report_metrics.json', metrics);
console.log(JSON.stringify(metrics, null, 2));
