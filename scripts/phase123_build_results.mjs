#!/usr/bin/env node
/**
 * scripts/phase123_build_results.mjs
 *
 * Phase 123 — builds the machine-readable results list and final metrics for
 * PHASE123_EBAY_NL_DE_FIRST_BUY_LINK_WAVE3_REPORT.md.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { loadEbayOfferStore, loadEbayStoreSummary, ebayOfferKey } from '../src/affiliate/EbayOfferStore.js';

const outDir = path.join(projectRoot, 'output', 'phase123');
const readJson = (filePath, fallback = null) => {
  try {
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback;
  } catch {
    return fallback;
  }
};
const writeJson = (filePath, value) => fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
const norm = value => String(value || '').replace(/[^0-9]/g, '');
const REGISTERED = new Set(['EXACT_MPN', 'EXACT_PART_NUMBER_WITH_CORROBORATION', 'VERIFIED_REPLACEMENT']);

const baseline = readJson(path.join(outDir, 'coverage_baseline.json'));
const beforeSnapshot = readJson(path.join(outDir, 'buyable_before.json'));
const afterSnapshot = readJson(path.join(outDir, 'buyable_after.json'));
const workstock = readJson(path.join(outDir, 'commercial_workstock.json'));
const review = readJson(path.join(outDir, 'review_recovery.json'));
const receipt = readJson(path.join(outDir, 'ebay_import_receipt.json'));
const productionChecks = readJson(path.join(outDir, 'production_checks.json'));
const coverageAfter = readJson(path.join(outDir, 'coverage_after.json'));
const quotaBefore = readJson(path.join(outDir, 'quota_before.json'));
const quotaAfter = readJson(path.join(outDir, 'quota_after.json'));
const runStore = readJson(path.join(outDir, 'run_store.json'), { offers: [] });
const recoveryNl = readJson(path.join(outDir, 'recovery_nl_00001903421.json'), null);
const workstockByPart = new Map((workstock.candidates || []).map(row => [row.part_number, row]));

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
  `${row.part_number}|${row.marketplace}|${row.item_id}`,
  row
]));
const productionCheckByKey = new Map((productionChecks?.checks || []).map(row => [
  `${norm(row.part_number)}|${String(row.marketplace).toUpperCase()}|${row.item_id}`,
  row
]));
const archiveRecordFor = (part, marketplace, itemId) => archiveByKey.get(ebayOfferKey(itemId, marketplace, norm(part))) || null;
const runStoreByPartItem = new Map((runStore.offers || []).map(offer => [
  `${norm(offer.part_number)}|${offer.item_id}`,
  offer
]));

const batchDir = path.join(outDir, 'batches');
const batchDocs = fs.existsSync(batchDir)
  ? fs.readdirSync(batchDir).filter(name => name.endsWith('.json')).sort().map(name => readJson(path.join(batchDir, name)))
  : [];
const partResultsByPart = new Map();
for (const doc of batchDocs) {
  for (const row of (doc?.part_results || [])) {
    if (row.status === 'DEFERRED_QUOTA') continue;
    const existing = partResultsByPart.get(row.part_number);
    if (!existing || (row.total_calls || 0) > (existing.total_calls || 0) || row.active > 0) {
      partResultsByPart.set(row.part_number, row);
    }
  }
}
const researchedParts = [...partResultsByPart.keys()];
const batchesCount = batchDocs.length;

// Reconstruct valid acquisition API calls from checkpoints and quota delta.
const checkpointDir = path.join(outDir, 'checkpoints');
let validSearchCalls = 0;
const checkpointFiles = fs.existsSync(checkpointDir)
  ? fs.readdirSync(checkpointDir).filter(name => name.endsWith('.json'))
  : [];
for (const file of checkpointFiles) {
  const doc = readJson(path.join(checkpointDir, file), {});
  for (const state of Object.values(doc.marketplaces || {})) {
    validSearchCalls += Number(state.api_calls) || 0;
  }
}
const quotaRemainingStart = review?.quota_before?.search_quota?.remaining ?? quotaBefore?.search_quota?.remaining ?? null;
const quotaRemainingDirectStart = review?.quota_before?.search_quota?.remaining ?? null;
const quotaRemainingAfter = quotaAfter?.search_quota?.remaining ?? null;
const totalQuotaDelta = quotaRemainingStart != null && quotaRemainingAfter != null
  ? quotaRemainingStart - quotaRemainingAfter
  : null;
const liveStartDelta = quotaRemainingDirectStart != null && quotaRemainingAfter != null
  ? quotaRemainingDirectStart - quotaRemainingAfter
  : null;
const reviewGetItemCalls = Number(review?.stats?.get_item_network_calls || 0);
const supersededCalls = 51; // first P0 exploration before destination-aware fix (50 search + 1 get_item)
const validAcquisitionCalls = liveStartDelta != null
  ? Math.max(0, liveStartDelta - reviewGetItemCalls - supersededCalls)
  : null;
const validGetItemCalls = validAcquisitionCalls != null
  ? Math.max(0, validAcquisitionCalls - validSearchCalls)
  : (partResultsByPart.size > 0 ? [...partResultsByPart.values()].reduce((sum, row) => sum + (Number(row.get_item_calls) || 0), 0) : 0);

function partPriority(part) {
  const row = workstockByPart.get(part);
  return row ? {
    group: row.phase123_priority,
    label: row.phase123_priority_label,
    rank: row.rank,
    secondary: row.secondary_priority,
    gsc_category: row.gsc_category,
    search_link_clicks: row.first_party_signals?.search_link_clicks ?? 0
  } : { group: null, label: null, rank: null, secondary: null, gsc_category: null, search_link_clicks: 0 };
}

const candidateMap = new Map();
const addCandidate = (record) => {
  const key = `${norm(record.part_number)}|${String(record.marketplace || '').toUpperCase()}|${record.item_id}`;
  const existing = candidateMap.get(key);
  candidateMap.set(key, existing ? { ...existing, ...record } : record);
};

// Review-recovered candidates (all evaluated candidates, including NEEDS_EVIDENCE).
for (const row of (review?.per_candidate || [])) {
  const key = `${norm(row.part_number)}|${String(row.marketplace).toUpperCase()}|${row.item_id}`;
  const archiveRecord = archiveRecordFor(row.part_number, row.marketplace, row.item_id);
  const active = archiveRecord && String(archiveRecord.status || '').toUpperCase() === 'ACTIVE';
  addCandidate({
    part_number: norm(row.part_number),
    marketplace: String(row.marketplace).toUpperCase(),
    item_id: row.item_id,
    title: row.title,
    product_identity_proof: {
      match_type: row.match_type,
      mpn: row.mpn || '',
      brand: row.brand || '',
      status: active ? 'PROVEN' : 'NEEDS_EVIDENCE'
    },
    shipping_nl_decision: row.shipping_nl_decision,
    shipping_de_decision: row.shipping_de_decision,
    shipping_nl_evidence: row.shipping_nl_evidence,
    shipping_de_evidence: row.shipping_de_evidence,
    active_status: active ? 'ACTIVE' : (row.decision === 'REJECT' ? 'REJECTED' : 'NEEDS_EVIDENCE'),
    first_nl_buy_opportunity: false,
    first_de_buy_opportunity: false,
    first_combined_buy_opportunity: false,
    production_check: productionCheckByKey.get(key) || null,
    commercial_priority: { group: 'REVIEW_RECOVERY', rank: row.commercial_priority?.rank ?? null, category: row.commercial_priority?.category ?? null },
    source: 'PHASE123_REVIEW_RECOVERY',
    reason_codes: row.reason_codes || [],
    detail_source: row.detail_source
  });
}

// Acquisition active and review candidates.
for (const row of partResultsByPart.values()) {
  for (const bucket of [row.active_candidates || [], row.review_candidates || []]) {
    for (const offer of bucket) {
      const part = norm(row.part_number);
      const canonicalOffer = runStoreByPartItem.get(`${part}|${offer.item_id}`) || null;
      const marketplace = canonicalOffer
        ? String(canonicalOffer.marketplace || '').toUpperCase()
        : String(offer.marketplace || offer.marketplaceId || '').toUpperCase();
      const key = `${part}|${marketplace}|${offer.item_id}`;
      const archiveRecord = archiveRecordFor(part, marketplace, offer.item_id);
      const active = archiveRecord && String(archiveRecord.status || '').toUpperCase() === 'ACTIVE';
      const imported = (receipt.imported || []).some(item => `${norm(item.part_number)}|${String(item.marketplace).toUpperCase()}|${item.item_id}` === key);
      const classification = receiptByKey.get(key) || null;
      let activeStatus = 'NEEDS_EVIDENCE';
      if (active) activeStatus = imported ? 'ACTIVE' : 'ACTIVE_EXISTING';
      else if (offer.decision === 'ACCEPT' || offer.match_type) {
        activeStatus = classification?.classification === 'PART_ALREADY_BUYABLE'
          ? `ACCEPT_NOT_ACTIVE_${classification.reason || 'SLOT_BLOCKED'}`
          : (offer.reason_codes?.length ? 'NEEDS_EVIDENCE' : 'ACCEPT_NOT_ACTIVE');
      }
      const nlOfferActive = active && archiveRecord.ships_to_nl === true;
      const deOfferActive = active && archiveRecord.ships_to_de === true
        && Boolean(archiveRecord.shipping_evidence_de && archiveRecord.shipping_evidence_de.confirmed === true)
        && Boolean(archiveRecord.affiliate_url_de);
      const firstNl = nlOfferActive && !baselineNl.has(part);
      const firstDe = deOfferActive && !baselineDe.has(part);
      const firstCombined = !baselineNl.has(part) && !baselineDe.has(part) && (firstNl || firstDe);
      addCandidate({
        part_number: part,
        marketplace,
        item_id: offer.item_id,
        title: offer.title || '',
        product_identity_proof: {
          match_type: offer.match_type || null,
          mpn: offer.mpn || '',
          brand: offer.brand || '',
          status: REGISTERED.has(offer.match_type) ? 'PROVEN' : 'NEEDS_EVIDENCE',
          product_evidence: offer.evidence?.product || null
        },
        shipping_nl_decision: archiveRecord?.shipping_nl_decision
          || (archiveRecord ? (archiveRecord.ships_to_nl === true ? 'SHIPS_TO_NL_CONFIRMED' : (archiveRecord.shipping_status || 'SHIPPING_UNKNOWN')) : (offer.shipping_nl_decision || null)),
        shipping_de_decision: archiveRecord?.shipping_de_decision
          || (archiveRecord ? (archiveRecord.ships_to_de === true ? 'SHIPS_TO_DE_CONFIRMED' : (archiveRecord.shipping_status_de || 'SHIPPING_UNKNOWN')) : (offer.shipping_de_decision || null)),
        shipping_nl_evidence: archiveRecord?.shipping_evidence || offer.shipping_nl_evidence || null,
        shipping_de_evidence: archiveRecord?.shipping_evidence_de || offer.shipping_de_evidence || null,
        active_status: activeStatus,
        first_nl_buy_opportunity: firstNl,
        first_de_buy_opportunity: firstDe,
        first_combined_buy_opportunity: firstCombined,
        production_check: productionCheckByKey.get(key) || null,
        commercial_priority: partPriority(part),
        source: 'PHASE123_EBAY_SEARCH',
        reason_codes: offer.reason_codes || [],
        evidence_gaps: offer.evidence_gaps || [],
        affiliate_url: offer.affiliate_url || null,
        imported_into_archive: imported
      });
    }
  }
}

// Include all imported/archived run-store offers that might not be in batch docs.
for (const offer of (runStore.offers || [])) {
  const part = norm(offer.part_number);
  const marketplace = String(offer.marketplace || '').toUpperCase();
  const key = `${part}|${marketplace}|${offer.item_id}`;
  if (candidateMap.has(key)) continue;
  const archiveRecord = archiveRecordFor(part, marketplace, offer.item_id);
  const active = archiveRecord && String(archiveRecord.status || '').toUpperCase() === 'ACTIVE';
  const imported = (receipt.imported || []).some(item => `${norm(item.part_number)}|${String(item.marketplace).toUpperCase()}|${item.item_id}` === key);
  const nlOfferActive = active && archiveRecord.ships_to_nl === true;
  const deOfferActive = active && archiveRecord.ships_to_de === true
    && Boolean(archiveRecord.shipping_evidence_de && archiveRecord.shipping_evidence_de.confirmed === true)
    && Boolean(archiveRecord.affiliate_url_de);
  const firstNl = nlOfferActive && !baselineNl.has(part);
  const firstDe = deOfferActive && !baselineDe.has(part);
  const firstCombined = !baselineNl.has(part) && !baselineDe.has(part) && (firstNl || firstDe);
  addCandidate({
    part_number: part,
    marketplace,
    item_id: offer.item_id,
    title: offer.title || '',
    product_identity_proof: {
      match_type: offer.match_type || null,
      mpn: offer.mpn || '',
      brand: offer.brand || '',
      status: REGISTERED.has(offer.match_type) ? 'PROVEN' : 'NEEDS_EVIDENCE'
    },
    shipping_nl_decision: offer.shipping_nl_decision || archiveRecord?.shipping_nl_decision
      || (archiveRecord ? (archiveRecord.ships_to_nl === true ? 'SHIPS_TO_NL_CONFIRMED' : (archiveRecord.shipping_status || 'SHIPPING_UNKNOWN')) : null),
    shipping_de_decision: offer.shipping_de_decision || archiveRecord?.shipping_de_decision
      || (archiveRecord ? (archiveRecord.ships_to_de === true ? 'SHIPS_TO_DE_CONFIRMED' : (archiveRecord.shipping_status_de || 'SHIPPING_UNKNOWN')) : null),
    shipping_nl_evidence: offer.shipping_nl_evidence || archiveRecord?.shipping_evidence || null,
    shipping_de_evidence: offer.shipping_de_evidence || archiveRecord?.shipping_evidence_de || null,
    active_status: active ? (imported ? 'ACTIVE' : 'ACTIVE_EXISTING') : 'ACCEPT_NOT_ACTIVE',
    first_nl_buy_opportunity: firstNl,
    first_de_buy_opportunity: firstDe,
    first_combined_buy_opportunity: firstCombined,
    production_check: productionCheckByKey.get(key) || null,
    commercial_priority: partPriority(part),
    source: offer.source || 'PHASE123_RUN_STORE',
    reason_codes: offer.reason_codes || [],
    affiliate_url: offer.affiliate_url || null,
    imported_into_archive: imported
  });
}

const candidates = [...candidateMap.values()].sort((a, b) =>
  a.part_number.localeCompare(b.part_number)
  || a.marketplace.localeCompare(b.marketplace)
  || String(a.item_id).localeCompare(String(b.item_id)));

// New country-level opportunities from actually active archived offers.
const activeByPart = new Map();
for (const row of candidates) {
  if (!['ACTIVE', 'ACTIVE_EXISTING'].includes(row.active_status)) continue;
  const key = `${row.part_number}|${row.marketplace}|${row.item_id}`;
  const record = archiveRecordFor(row.part_number, row.marketplace, row.item_id);
  if (!record || String(record.status || '').toUpperCase() !== 'ACTIVE') continue;
  const entry = activeByPart.get(row.part_number) || { nl: false, de: false, offers: [] };
  if (record.ships_to_nl === true) entry.nl = true;
  if (record.ships_to_de === true && record.shipping_evidence_de?.confirmed === true && record.affiliate_url_de) entry.de = true;
  entry.offers.push(row.item_id);
  activeByPart.set(row.part_number, entry);
}
const newFirstParts = [];
for (const row of candidates) {
  if (!row.first_nl_buy_opportunity && !row.first_de_buy_opportunity) continue;
  if (!newFirstParts.some(item => item.part_number === row.part_number)) {
    newFirstParts.push({
      part_number: row.part_number,
      first_nl: row.first_nl_buy_opportunity,
      first_de: row.first_de_buy_opportunity,
      first_combined: row.first_combined_buy_opportunity
    });
  }
}
const newFirstNl = newFirstParts.filter(row => row.first_nl);
const newFirstDe = newFirstParts.filter(row => row.first_de);
const newFirstCombined = newFirstParts.filter(row => row.first_combined);

// Projected or measured coverage after.
let finalCoverage = coverageAfter?.strict_measured || null;
if (!finalCoverage) {
  const nlAfter = new Set(baselineNl);
  const deAfter = new Set(baselineDe);
  const phaseImportedRows = [
    ...(receipt.imported || []),
    ...((recoveryNl?.active || []).map(row => ({
      part_number: row.part_number,
      marketplace: 'EBAY_DE',
      item_id: row.item_id
    })))
  ];
  for (const offer of phaseImportedRows) {
    const key = `${norm(offer.part_number)}|${String(offer.marketplace).toUpperCase()}|${offer.item_id}`;
    const record = archiveRecordFor(offer.part_number, offer.marketplace, offer.item_id);
    if (!record || String(record.status || '').toUpperCase() !== 'ACTIVE') continue;
    if (record.ships_to_nl === true) nlAfter.add(norm(offer.part_number));
    if (record.ships_to_de === true && record.shipping_evidence_de?.confirmed === true && record.affiliate_url_de) deAfter.add(norm(offer.part_number));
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

const newPartsForModels = newFirstCombined.map(row => row.part_number);
const modelMap = new Map();
for (const part of newPartsForModels) {
  const row = workstockByPart.get(part);
  if (!row) continue;
  const models = Array.isArray(row.compatible_models) ? row.compatible_models : [];
  for (const model of models) {
    const entry = modelMap.get(model) || { model, new_parts_count: 0, parts: [] };
    entry.new_parts_count += 1;
    entry.parts.push(part);
    modelMap.set(model, entry);
  }
}
const modelCoverage = {
  new_parts: newPartsForModels,
  by_model: [...modelMap.values()].sort((a, b) => b.new_parts_count - a.new_parts_count || a.model.localeCompare(b.model)),
  note: 'Only models with fitment rows for the new first-buyable parts; no GSC API calls were made.'
};

const activeStatusCounts = candidates.reduce((acc, row) => {
  const key = row.active_status || 'UNKNOWN';
  acc[key] = (acc[key] || 0) + 1;
  return acc;
}, {});
const activeOffers = candidates.filter(row => ['ACTIVE', 'ACTIVE_EXISTING'].includes(row.active_status));
const importedCounts = {
  imported_total: (receipt.imported || []).length,
  new_active_nl: (receipt.imported || []).filter(row => {
    const rec = archiveRecordFor(row.part_number, row.marketplace, row.item_id);
    return rec?.ships_to_nl === true;
  }).length,
  new_active_de: (receipt.imported || []).filter(row => {
    const rec = archiveRecordFor(row.part_number, row.marketplace, row.item_id);
    return rec?.ships_to_de === true && rec?.shipping_evidence_de?.confirmed === true && Boolean(rec?.affiliate_url_de);
  }).length,
  new_active_offers_ebay_nl: (receipt.imported || []).filter(row => String(row.marketplace).toUpperCase() === 'EBAY_NL').length,
  new_active_offers_ebay_de: (receipt.imported || []).filter(row => String(row.marketplace).toUpperCase() === 'EBAY_DE').length,
  new_parts: (receipt.imported || []).filter(row => row.new_part === true).length,
  extra_offers_on_buyable_parts: (receipt.imported || []).filter(row => row.new_part === false).length
};
const acceptCounts = {
  accepted_offers_total: (runStore.offers || []).length,
  accepted_ebay_nl: (runStore.offers || []).filter(row => String(row.marketplace).toUpperCase() === 'EBAY_NL').length,
  accepted_ebay_de: (runStore.offers || []).filter(row => String(row.marketplace).toUpperCase() === 'EBAY_DE').length,
  accepted_nl_delivery: (runStore.offers || []).filter(row => row.ships_to_nl === true).length,
  accepted_de_delivery: (runStore.offers || []).filter(row => row.ships_to_de === true).length
};
const reviewCandidates = review?.per_candidate || [];
const reviewProof = {
  evaluated: reviewCandidates.length,
  accept: reviewCandidates.filter(row => row.decision === 'ACCEPT').length,
  needs_evidence: reviewCandidates.filter(row => row.decision === 'REVIEW').length,
  rejected: reviewCandidates.filter(row => row.decision === 'REJECT').length,
  with_nl_confirmed: reviewCandidates.filter(row => row.shipping_nl_decision === 'SHIPS_TO_NL_CONFIRMED').length,
  with_de_confirmed: reviewCandidates.filter(row => row.shipping_de_decision === 'SHIPS_TO_DE_CONFIRMED').length,
  new_get_item_requests: review?.stats?.get_item_network_calls ?? 0,
  reused_from_registry: review?.stats?.get_item_already_in_registry_reused ?? 0
};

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

const summary = {
  quota_before_phase: {
    search_remaining: quotaBefore?.search_quota?.remaining ?? null,
    search_limit: quotaBefore?.search_quota?.limit ?? null,
    search_count: quotaBefore?.search_quota?.count ?? null,
    reset: quotaBefore?.search_quota?.reset ?? null
  },
  quota_before_first_live_call: {
    search_remaining: quotaRemainingDirectStart,
    search_limit: review?.quota_before?.search_quota?.limit ?? null,
    search_count: review?.quota_before?.search_quota?.count ?? null
  },
  quota_after: {
    search_remaining: quotaRemainingAfter,
    search_limit: quotaAfter?.search_quota?.limit ?? null,
    search_count: quotaAfter?.search_quota?.count ?? null,
    reset: quotaAfter?.search_quota?.reset ?? null
  },
  quota_used_this_phase: liveStartDelta ?? totalQuotaDelta,
  review: reviewProof,
  workstock_selected: workstock.summary?.workstock_count ?? 0,
  workstock_groups: workstock.summary?.groups_selected ?? {},
  new_parts_researched: researchedParts.length,
  batches: batchesCount,
  batch_size_max: 25,
  browse_api_calls_total: liveStartDelta ?? totalQuotaDelta,
  browse_api_calls_breakdown: {
    review_get_item_calls: reviewGetItemCalls,
    superseded_first_p0_attempt_calls: supersededCalls,
    acquisition_search_calls: validSearchCalls,
    acquisition_get_item_calls: validGetItemCalls,
    valid_acquisition_calls: validAcquisitionCalls
  },
  calls_per_researched_part: researchedParts.length > 0 && validAcquisitionCalls != null
    ? Number((validAcquisitionCalls / researchedParts.length).toFixed(2))
    : null,
  accept_counts: acceptCounts,
  imported_counts: importedCounts,
  first_nl_buy_opportunities: newFirstNl.length,
  first_de_buy_opportunities: newFirstDe.length,
  first_combined_buy_opportunities: newFirstCombined.length,
  first_nl_parts: newFirstNl,
  first_de_parts: newFirstDe,
  first_combined_parts: newFirstCombined,
  coverage_before: baseline.strict_measured,
  coverage_after: finalCoverage,
  coverage_after_source: coverageAfter ? 'production_snapshot' : 'projected_from_archive',
  amazon_unchanged: beforeSnapshot && afterSnapshot
    ? beforeSnapshot.amazon_active_offers_count === afterSnapshot.amazon_active_offers_count
      && beforeSnapshot.amazon_active_parts_count === afterSnapshot.amazon_active_parts_count
    : null,
  archive: {
    active_before: receipt.import?.verified_active_before ?? null,
    active_after: archiveSummary.active,
    nl_before: receipt.archive?.nl_before ?? null,
    nl_after: archiveSummary.nl,
    de_before: receipt.archive?.de_before ?? null,
    de_after: archiveSummary.de,
    nl_unique_parts: archiveSummary.activeParts?.size ?? null
  },
  active_country_upgrades: receipt.phase123_active_country_upgrades?.write ?? null,
  production_verification: productionChecks ? {
    checked: productionChecks.checked,
    passed: productionChecks.passed,
    failed: productionChecks.failed,
    nl_pages_checked: productionChecks.nl_pages_checked,
    de_pages_checked: productionChecks.de_pages_checked,
    nl_expected_visible: productionChecks.nl_expected_visible,
    de_expected_visible: productionChecks.de_expected_visible
  } : null,
  snapshot_after: snapshotAfterMetrics,
  model_coverage: modelCoverage,
  active_status_counts: activeStatusCounts,
  recovery_nl: recoveryNl ? {
    part_number: recoveryNl.part_number,
    item_id: recoveryNl.active?.[0]?.item_id ?? null,
    decision: recoveryNl.decision,
    network_calls: 1,
    quota_before_remaining: recoveryNl.quota_before_remaining,
    quota_after_remaining: recoveryNl.quota_after_remaining,
    ships_to_nl: recoveryNl.active?.[0]?.ships_to_nl === true,
    ships_to_de: recoveryNl.active?.[0]?.ships_to_de === true,
    note: 'One EBAY_DE deliveryCountry=NL search; product detail reused from evidence registry; both market proofs kept separate.'
  } : null
};

const parts = researchedParts.map(part => {
  const row = partResultsByPart.get(part);
  const partCandidates = candidates.filter(candidate => candidate.part_number === part);
  return {
    part_number: part,
    rank: row.rank,
    phase123_priority: row.phase123_priority,
    phase123_priority_label: row.phase123_priority_label,
    part_description: row.part_description,
    status: row.status,
    baseline_nl_buyable: row.baseline_nl_buyable,
    baseline_de_buyable: row.baseline_de_buyable,
    search_targets: row.search_targets,
    active_candidates: partCandidates.filter(candidate => candidate.active_status === 'ACTIVE'),
    review_candidates: partCandidates.filter(candidate => candidate.active_status === 'NEEDS_EVIDENCE'),
    first_nl_buy_opportunity: partCandidates.some(candidate => candidate.first_nl_buy_opportunity),
    first_de_buy_opportunity: partCandidates.some(candidate => candidate.first_de_buy_opportunity),
    first_combined_buy_opportunity: partCandidates.some(candidate => candidate.first_combined_buy_opportunity),
    commercial_priority: partPriority(part)
  };
});

const output = {
  schema_version: 'phase123-ebay-nl-de-wave3-v1',
  phase: '123',
  generated_at: new Date().toISOString(),
  baseline: {
    production_commit: '9c17893b6fb48a637de4295b24630a724fc5e9e1',
    snapshot_generated_at: beforeSnapshot?.generatedAt || null,
    strict_measured: baseline.strict_measured,
    snapshot_metrics: baseline.snapshot_metrics
  },
  summary,
  review_recovery: {
    input: review?.input,
    stats: review?.stats,
    decision_counts: review?.decision_counts,
    reason_counts: review?.reason_counts
  },
  batch_documents: batchDocs.map(doc => ({
    batch_id: doc?.batch_id,
    group: doc?.phase123_group,
    parts_requested: doc?.parts_requested,
    parts_processed: doc?.parts_processed,
    active_offers_this_batch: doc?.active_offers_this_batch,
    decisions: doc?.part_results?.reduce((acc, row) => { const key = row.status || 'UNKNOWN'; acc[key] = (acc[key] || 0) + 1; return acc; }, {})
  })),
  import_receipt: {
    counts: receipt.counts,
    import: receipt.import,
    archive: receipt.archive,
    active_country_upgrades: receipt.phase123_active_country_upgrades
  },
  candidates,
  parts
};
writeJson(path.join(outDir, 'phase123_results.json'), output);

const reportSummary = {
  quota_before: summary.quota_before_first_live_call.search_remaining,
  quota_after: summary.quota_after.search_remaining,
  quota_used: summary.quota_used_this_phase,
  browse_calls: summary.browse_api_calls_total,
  calls_breakdown: summary.browse_api_calls_breakdown,
  calls_per_part: summary.calls_per_researched_part,
  review: summary.review,
  researched_parts: summary.new_parts_researched,
  batches: summary.batches,
  accept_counts: summary.accept_counts,
  imported_counts: summary.imported_counts,
  first_nl: summary.first_nl_buy_opportunities,
  first_de: summary.first_de_buy_opportunities,
  first_combined: summary.first_combined_buy_opportunities,
  coverage_before: summary.coverage_before,
  coverage_after: summary.coverage_after,
  coverage_after_source: summary.coverage_after_source,
  archive: summary.archive,
  production_verification: summary.production_verification,
  active_status_counts: summary.active_status_counts,
  candidates_total: candidates.length
};
console.log(JSON.stringify(reportSummary, null, 2));
