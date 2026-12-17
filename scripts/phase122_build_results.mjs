#!/usr/bin/env node
/**
 * scripts/phase122_build_results.mjs
 *
 * Builds the machine-readable Phase 122 result list from the persisted batch
 * documents, the review recovery output, the workstock, the import receipt and
 * the archive. No network calls and no new scoring: it only joins measured
 * results.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const root = projectRoot;
const readJson = relativePath => JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8'));
const exists = relativePath => fs.existsSync(path.join(root, relativePath));
const writeJson = (relativePath, value) => {
  const target = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const norm = value => String(value || '').replace(/[^0-9]/g, '');

const workstock = readJson('output/phase122/commercial_workstock.json');
const reviewRecovery = readJson('output/phase122/review_recovery.json');
const receipt = readJson('output/phase122/ebay_import_receipt.json');
const snapshotBefore = readJson('output/phase122/buyable_before.json');
const snapshotAfter = exists('output/phase122/buyable_after.json') ? readJson('output/phase122/buyable_after.json') : null;
const productionChecks = exists('output/phase122/production_checks.json') ? readJson('output/phase122/production_checks.json') : null;
const quotaAfterDoc = exists('output/phase122/quota_after.json') ? readJson('output/phase122/quota_after.json') : null;
const archive = readJson('data/affiliate/ebay_offers.json');
const phase121 = readJson('output/phase121/phase121_results.json');

const batchDir = path.join(root, 'output/phase122/batches');
const batchFiles = fs.existsSync(batchDir)
  ? fs.readdirSync(batchDir).filter(name => /^batch_\d+\.json$/.test(name)).sort()
  : [];
const batches = batchFiles.map(name => JSON.parse(fs.readFileSync(path.join(batchDir, name), 'utf8')));
const partResults = new Map();
for (const batch of batches) {
  for (const row of batch.part_results) partResults.set(norm(row.part_number), { ...row, batch_id: batch.batch_id });
}
const reusedActiveKeys = new Set();
for (const batch of batches) {
  for (const row of batch.part_results || []) {
    for (const candidate of row.active_candidates || []) {
      if (candidate.source === 'PHASE122_REUSED_NEEDS_EVIDENCE') {
        reusedActiveKeys.add(`${norm(row.part_number)}|${candidate.marketplace}|${candidate.item_id}`);
      }
    }
  }
}

const reviewByPart = new Map();
const addReview = (part, bucket, candidate) => {
  const key = norm(part);
  if (!reviewByPart.has(key)) reviewByPart.set(key, { accepted: [], needs_evidence: [], rejected: [] });
  reviewByPart.get(key)[bucket].push(candidate);
};
for (const candidate of reviewRecovery.accepted || []) addReview(candidate.part_number, 'accepted', candidate);
for (const candidate of reviewRecovery.needs_evidence || []) addReview(candidate.part_number, 'needs_evidence', candidate);
for (const candidate of reviewRecovery.rejected || []) addReview(candidate.part_number, 'rejected', candidate);

const importedByPart = new Map();
for (const row of receipt.imported || []) {
  const part = norm(row.part_number);
  if (!importedByPart.has(part)) importedByPart.set(part, []);
  importedByPart.get(part).push(row);
}
const archiveByPart = new Map();
for (const offer of archive.offers || []) {
  const part = norm(offer.part_number);
  if (!importedByPart.has(part)) continue;
  if (!archiveByPart.has(part)) archiveByPart.set(part, []);
  archiveByPart.get(part).push(offer);
}

const productionCheckByPart = new Map();
for (const row of productionChecks?.checks || []) productionCheckByPart.set(norm(row.part_number), row);

const priorityOf = row => ({
  category: row.phase122_category,
  category_label: row.phase122_category_label,
  rank: row.rank,
  gsc_category: row.gsc_category,
  gsc_impressions: row.gsc_impressions ?? null,
  gsc_clicks: row.gsc_clicks ?? null,
  part_clicks: row.first_party_signals?.part_clicks ?? 0,
  search_link_clicks: row.first_party_signals?.search_link_clicks ?? 0,
  direct_product_clicks: row.first_party_signals?.direct_product_clicks ?? 0,
  popular_machine_families: row.popular_machine_families || [],
  model_family: row.gsc_model_context?.model_family || null
});

const flatCandidates = [];
const parts = workstock.candidates
  .slice()
  .sort((a, b) => a.rank - b.rank)
  .map(row => {
    const part = norm(row.part_number);
    const result = partResults.get(part) || {};
    const review = reviewByPart.get(part) || { accepted: [], needs_evidence: [], rejected: [] };
    const importedRows = importedByPart.get(part) || [];
    const imported = importedRows[0] || null;
    const firstBuyLink = Boolean(imported && imported.new_part);
    const productionCheck = productionCheckByPart.get(part) || {
      status: 'PENDING_DEPLOY',
      http_status: null,
      direct_buy_link_visible: null,
      checked_at: null
    };

    const candidates = [];
    const seenCandidateKeys = new Set();
    const pushCandidate = (candidate) => {
      const candidateKey = `${candidate.marketplace || ''}|${candidate.item_id || ''}`;
      if (seenCandidateKeys.has(candidateKey)) return;
      seenCandidateKeys.add(candidateKey);
      const isFirstOffer = firstBuyLink && imported && candidate.item_id === imported.item_id && candidate.marketplace === imported.marketplace;
      const entry = {
        part_number: part,
        marketplace: candidate.marketplace || null,
        item_id: candidate.item_id || null,
        evidence_source: candidate.evidence_source || candidate.source || null,
        evidence_status: candidate.evidence_status || null,
        review_reason: candidate.review_reason || null,
        supplemented_evidence: candidate.supplemented_evidence || null,
        activation_status: candidate.activation_status || null,
        first_buy_link: Boolean(isFirstOffer),
        production_check: isFirstOffer ? productionCheck : {
          status: candidate.activation_status === 'ACTIVE_IN_ARCHIVE' ? 'EXTRA_OFFER_NOT_FIRST_LINK' : 'NOT_ACTIVE_IN_PRODUCTION',
          http_status: null,
          direct_buy_link_visible: false,
          checked_at: null
        },
        commercial_priority: priorityOf(row),
        match_type: candidate.match_type || null,
        title: candidate.title || '',
        reason_codes: candidate.reason_codes || [],
        evidence_gaps: candidate.evidence_gaps || [],
        affiliate_url: candidate.affiliate_url || null
      };
      candidates.push(entry);
      flatCandidates.push(entry);
    };

    for (const candidate of review.accepted) {
      pushCandidate({
        marketplace: candidate.marketplace,
        item_id: candidate.item_id,
        evidence_source: 'PHASE122_REVIEW_RECOVERY',
        evidence_status: 'ACCEPT',
        review_reason: null,
        supplemented_evidence: candidate.enrichment?.source || 'EBAY_GET_ITEM_PRODUCT_FIELDGROUP',
        activation_status: importedRows.some(r => r.item_id === candidate.item_id && r.marketplace === candidate.marketplace)
          ? 'ACTIVE_IN_ARCHIVE'
          : 'ACCEPT_NOT_IMPORTED',
        match_type: candidate.match_type,
        title: candidate.title,
        reason_codes: candidate.reason_codes || [],
        evidence_gaps: candidate.evidence_gaps || [],
        affiliate_url: candidate.affiliate_url
      });
    }
    for (const candidate of review.needs_evidence) {
      pushCandidate({
        marketplace: candidate.marketplace,
        item_id: candidate.item_id,
        evidence_source: 'PHASE122_REVIEW_RECOVERY',
        evidence_status: 'NEEDS_EVIDENCE',
        review_reason: candidate.first_blocking_step || (candidate.reason_codes || [])[0] || (candidate.evidence_gaps || [])[0] || 'NEEDS_EVIDENCE',
        supplemented_evidence: candidate.enrichment?.source || null,
        activation_status: 'REVIEW',
        match_type: candidate.match_type,
        title: candidate.title,
        reason_codes: candidate.reason_codes || [],
        evidence_gaps: candidate.evidence_gaps || [],
        affiliate_url: candidate.affiliate_url
      });
    }
    for (const candidate of review.rejected) {
      pushCandidate({
        marketplace: candidate.marketplace,
        item_id: candidate.item_id,
        evidence_source: 'PHASE122_REVIEW_RECOVERY',
        evidence_status: 'REJECTED',
        review_reason: candidate.primary_reason || (candidate.reason_codes || [])[0] || 'REJECTED',
        supplemented_evidence: null,
        activation_status: 'REJECTED',
        match_type: candidate.match_type || null,
        title: candidate.title || '',
        reason_codes: candidate.reason_codes || [],
        evidence_gaps: []
      });
    }
    for (const candidate of result.active_candidates || []) {
      pushCandidate({
        marketplace: candidate.marketplace,
        item_id: candidate.item_id,
        evidence_source: candidate.source || 'PHASE122_EBAY_SEARCH',
        evidence_status: 'ACCEPT',
        review_reason: null,
        supplemented_evidence: candidate.enrichment?.source || null,
        activation_status: importedRows.some(r => r.item_id === candidate.item_id && r.marketplace === candidate.marketplace)
          ? 'ACTIVE_IN_ARCHIVE'
          : 'ACCEPT_NOT_IMPORTED',
        match_type: candidate.match_type,
        title: candidate.title,
        reason_codes: [],
        evidence_gaps: [],
        affiliate_url: candidate.affiliate_url
      });
    }
    for (const candidate of result.review_candidates || []) {
      pushCandidate({
        marketplace: candidate.marketplace,
        item_id: candidate.item_id,
        evidence_source: 'PHASE122_EBAY_SEARCH',
        evidence_status: 'NEEDS_EVIDENCE',
        review_reason: candidate.first_blocking_step || (candidate.reason_codes || [])[0] || 'NEEDS_EVIDENCE',
        supplemented_evidence: candidate.enrichment?.source || null,
        activation_status: 'REVIEW',
        match_type: candidate.match_type,
        title: candidate.title,
        reason_codes: candidate.reason_codes || [],
        evidence_gaps: candidate.evidence_gaps || []
      });
    }
    for (const candidate of result.rejected_candidates || []) {
      pushCandidate({
        marketplace: candidate.marketplace,
        item_id: candidate.item_id,
        evidence_source: 'PHASE122_EBAY_SEARCH',
        evidence_status: 'REJECTED',
        review_reason: candidate.primary_reason || (candidate.reason_codes || [])[0] || 'REJECTED',
        supplemented_evidence: null,
        activation_status: 'REJECTED',
        match_type: candidate.match_type || null,
        title: candidate.title || '',
        reason_codes: candidate.reason_codes || [],
        evidence_gaps: []
      });
    }
    for (const candidate of result.reused_existing_candidates || []) {
      const decision = candidate.decision;
      pushCandidate({
        marketplace: candidate.marketplace,
        item_id: candidate.item_id,
        evidence_source: 'PHASE122_REUSED_NEEDS_EVIDENCE',
        evidence_status: decision === 'ACCEPT' ? 'ACCEPT' : (decision === 'REJECT' ? 'REJECTED' : 'NEEDS_EVIDENCE'),
        review_reason: decision === 'ACCEPT' ? null : (candidate.first_blocking_step || (candidate.reason_codes || [])[0] || 'NEEDS_EVIDENCE'),
        supplemented_evidence: candidate.evidence_reused_from_registry ? 'EBAY_EVIDENCE_REGISTRY' : null,
        activation_status: decision === 'ACCEPT'
          ? (importedRows.some(r => r.item_id === candidate.item_id && r.marketplace === candidate.marketplace) ? 'ACTIVE_IN_ARCHIVE' : 'ACCEPT_NOT_IMPORTED')
          : (decision === 'REJECT' ? 'REJECTED' : 'REVIEW'),
        match_type: candidate.match_type || null,
        title: candidate.title || '',
        reason_codes: candidate.reason_codes || [],
        evidence_gaps: []
      });
    }

    const status = firstBuyLink
      ? 'ACCEPT_IMPORTED'
      : (result.status || (review.accepted.length > 0 ? 'ACCEPT' : (review.needs_evidence.length > 0 ? 'REVIEW' : (review.rejected.length > 0 ? 'REJECT' : 'NOT_PROCESSED'))));
    const blockingReason = firstBuyLink
      ? null
      : (candidates.find(c => c.evidence_status === 'NEEDS_EVIDENCE')?.review_reason
        || candidates.find(c => c.evidence_status === 'REJECTED')?.review_reason
        || status);

    return {
      part_number: part,
      rank: row.rank,
      phase122_category: row.phase122_category,
      phase122_category_label: row.phase122_category_label,
      part_description: row.part_description,
      part_name: row.part_name,
      part_category: row.part_category,
      compatible_models: row.compatible_models || [],
      popular_machine_families: row.popular_machine_families || [],
      gsc_category: row.gsc_category,
      gsc_impressions: row.gsc_impressions ?? null,
      gsc_clicks: row.gsc_clicks ?? null,
      gsc_model_context: row.gsc_model_context || null,
      first_party_signals: row.first_party_signals || null,
      baseline_buy_coverage: row.current_buy_coverage || null,
      acquisition_status: status,
      batch_id: result.batch_id || null,
      api_calls: result.api_calls ?? 0,
      reused_existing_candidates_count: (result.reused_existing_candidates || []).length,
      first_buy_link: firstBuyLink,
      marketplace: imported?.marketplace || null,
      item_id: imported?.item_id || null,
      source: imported ? (review.accepted.some(c => c.item_id === imported.item_id)
        ? 'PHASE122_REVIEW_RECOVERY'
        : (reusedActiveKeys.has(`${part}|${imported.marketplace}|${imported.item_id}`) ? 'PHASE122_REUSED_NEEDS_EVIDENCE' : 'PHASE122_EBAY_SEARCH')) : null,
      evidence_status: firstBuyLink ? 'ACCEPT' : (status === 'REVIEW' ? 'NEEDS_EVIDENCE' : (status === 'REJECT' ? 'REJECTED' : 'NO_ACCEPTED_CANDIDATE')),
      activation_status: firstBuyLink ? 'ACTIVE_IN_ARCHIVE' : (status === 'REVIEW' ? 'REVIEW' : (status === 'REJECT' ? 'REJECTED' : 'NOT_ACTIVATED')),
      blocking_reason: blockingReason,
      production_check: productionCheck,
      commercial_priority: priorityOf(row),
      candidates,
      stored_archive_offers: (archiveByPart.get(part) || []).map(offer => ({
        item_id: offer.item_id,
        marketplace: offer.marketplace,
        match_type: offer.match_type,
        brand: offer.brand,
        status: offer.status,
        ships_to_nl: offer.ships_to_nl,
        shipping_status: offer.shipping_status,
        affiliate_url: offer.affiliate_url
      }))
    };
  });

// Include the Phase 121 REVIEW / NEEDS_EVIDENCE recovery candidates in the
// machine-readable candidate list as well. They are not part of the new 500
// workstock, but they are part of the Phase 122 result.
const workstockPartSet = new Set(workstock.candidates.map(row => norm(row.part_number)));
const flatCandidateKeys = new Set(flatCandidates.map(c => `${c.part_number}|${c.marketplace}|${c.item_id}`));
const phase121RowByPart = new Map((phase121.parts || []).map(row => [norm(row.part_number), row]));
const reviewPriority = (part) => {
  const row = phase121RowByPart.get(part) || {};
  return {
    category: 'REVIEW_RECOVERY',
    category_label: 'Fase 121 REVIEW / NEEDS_EVIDENCE herstel',
    rank: row.rank ?? null,
    gsc_category: row.gsc_category ?? null,
    gsc_impressions: row.gsc_impressions ?? null,
    gsc_clicks: row.gsc_clicks ?? null,
    part_clicks: row.first_party_signals?.part_clicks ?? 0,
    search_link_clicks: row.first_party_signals?.search_link_clicks ?? 0,
    direct_product_clicks: row.first_party_signals?.direct_product_clicks ?? 0,
    popular_machine_families: [],
    model_family: row.gsc_model_context?.model_family || null
  };
};
const addReviewCandidate = (candidate, bucket) => {
  const part = norm(candidate.part_number);
  if (workstockPartSet.has(part)) return;
  const key = `${part}|${candidate.marketplace}|${candidate.item_id}`;
  if (flatCandidateKeys.has(key)) return;
  flatCandidateKeys.add(key);
  const imported = (importedByPart.get(part) || []).find(row => row.item_id === candidate.item_id && row.marketplace === candidate.marketplace) || null;
  const isFirstOffer = Boolean(imported && imported.new_part);
  const productionCheck = productionCheckByPart.get(part) || {
    status: 'PENDING_DEPLOY',
    http_status: null,
    direct_buy_link_visible: null,
    checked_at: null
  };
  const entry = {
    part_number: part,
    marketplace: candidate.marketplace || null,
    item_id: candidate.item_id || null,
    evidence_source: 'PHASE122_REVIEW_RECOVERY',
    evidence_status: bucket === 'accepted' ? 'ACCEPT' : (bucket === 'rejected' ? 'REJECTED' : 'NEEDS_EVIDENCE'),
    review_reason: bucket === 'accepted'
      ? null
      : (candidate.first_blocking_step || candidate.primary_reason || (candidate.reason_codes || [])[0] || (candidate.evidence_gaps || [])[0] || 'NEEDS_EVIDENCE'),
    supplemented_evidence: bucket === 'accepted' ? (candidate.enrichment?.source || 'EBAY_GET_ITEM_PRODUCT_FIELDGROUP') : (candidate.enrichment?.source || null),
    activation_status: bucket === 'accepted'
      ? (imported ? 'ACTIVE_IN_ARCHIVE' : 'ACCEPT_NOT_IMPORTED')
      : (bucket === 'rejected' ? 'REJECTED' : 'REVIEW'),
    first_buy_link: isFirstOffer,
    production_check: isFirstOffer ? productionCheck : {
      status: bucket === 'accepted' && imported ? 'EXTRA_OFFER_NOT_FIRST_LINK' : 'NOT_ACTIVE_IN_PRODUCTION',
      http_status: null,
      direct_buy_link_visible: false,
      checked_at: null
    },
    commercial_priority: reviewPriority(part),
    match_type: candidate.match_type || null,
    title: candidate.title || '',
    reason_codes: candidate.reason_codes || [],
    evidence_gaps: candidate.evidence_gaps || [],
    affiliate_url: candidate.affiliate_url || null
  };
  flatCandidates.push(entry);
};
for (const candidate of reviewRecovery.accepted || []) addReviewCandidate(candidate, 'accepted');
for (const candidate of reviewRecovery.needs_evidence || []) addReviewCandidate(candidate, 'needs_evidence');
for (const candidate of reviewRecovery.rejected || []) addReviewCandidate(candidate, 'rejected');

const modelCoverage = {};
for (const row of workstock.candidates) {
  const part = norm(row.part_number);
  if (!importedByPart.has(part)) continue;
  const families = new Set([
    ...(row.popular_machine_families || []),
    ...(row.gsc_model_context?.model_family ? [row.gsc_model_context.model_family] : [])
  ]);
  for (const family of families) {
    if (!modelCoverage[family]) {
      modelCoverage[family] = {
        model_family: family,
        gsc_impressions: row.gsc_model_context?.model_family === family ? (row.gsc_model_context?.impressions ?? null) : null,
        gsc_clicks: row.gsc_model_context?.model_family === family ? (row.gsc_model_context?.clicks ?? null) : null,
        new_first_buy_links: 0,
        part_numbers: []
      };
    }
    modelCoverage[family].new_first_buy_links += 1;
    modelCoverage[family].part_numbers.push(part);
  }
}

const decisionCounts = {};
for (const row of partResults.values()) decisionCounts[row.status] = (decisionCounts[row.status] || 0) + 1;
const checkpointDir = path.join(root, 'output/phase122/checkpoints');
const checkpointFiles = fs.existsSync(checkpointDir)
  ? fs.readdirSync(checkpointDir).filter(name => name.endsWith('.json'))
  : [];
let totalSearchCalls = 0;
for (const name of checkpointFiles) {
  const ledger = JSON.parse(fs.readFileSync(path.join(checkpointDir, name), 'utf8'));
  for (const state of Object.values(ledger.marketplaces || {})) totalSearchCalls += Number(state.api_calls || 0);
}
const reused = batches.reduce((sum, batch) => sum + batch.reused_existing_candidates, 0);
const activeOffers = batches.reduce((sum, batch) => sum + batch.active_offers_this_batch, 0);
const activeParts = batches.reduce((sum, batch) => sum + batch.active_parts_this_batch, 0);
const partsProcessed = partResults.size;
const reviewQuotaUsed = (reviewRecovery.quota_before?.search_quota?.remaining ?? 0) - (reviewRecovery.quota_after?.search_quota?.remaining ?? 0);
const quotaAfterBatches = quotaAfterDoc?.search_quota?.remaining ?? batches[batches.length - 1]?.quota_remaining_after ?? null;
const batchQuotaUsed = quotaAfterBatches != null
  ? (reviewRecovery.quota_after?.search_quota?.remaining ?? 0) - quotaAfterBatches
  : 0;
const totalQuotaUsed = (reviewRecovery.quota_before?.search_quota?.remaining ?? 0) - (quotaAfterBatches ?? 0);
const batchActiveSources = {};
for (const batch of batches) {
  for (const row of batch.part_results || []) {
    for (const candidate of row.active_candidates || []) {
      const source = candidate.source || 'UNKNOWN';
      batchActiveSources[source] = (batchActiveSources[source] || 0) + 1;
    }
  }
}
const reviewAcceptedKeys = new Set((reviewRecovery.accepted || []).map(c => `${norm(c.part_number)}|${c.marketplace}|${c.item_id}`));
const reusedNeedsKeys = new Set();
for (const row of phase121.parts || []) {
  for (const candidate of row.candidates || []) {
    if (candidate.source === 'PHASE120_NEEDS_EVIDENCE_LEDGER') {
      reusedNeedsKeys.add(`${norm(row.part_number)}|${candidate.marketplace}|${candidate.item_id}`);
    }
  }
}
let reusedNeedsAccepted = 0;
let reusedNeedsRejected = 0;
let reusedNeedsStill = 0;
for (const key of reusedNeedsKeys) {
  if (reviewAcceptedKeys.has(key)) reusedNeedsAccepted += 1;
  else if ((reviewRecovery.rejected || []).some(c => `${norm(c.part_number)}|${c.marketplace}|${c.item_id}` === key)) reusedNeedsRejected += 1;
  else reusedNeedsStill += 1;
}
const reviewAcceptedOffers = (reviewRecovery.accepted || []).length;
const reviewAcceptedParts = new Set((reviewRecovery.accepted || []).map(c => norm(c.part_number))).size;
const searchAcceptedOffers = batchActiveSources.PHASE122_EBAY_SEARCH || 0;
const reusedActiveOffers = batchActiveSources.PHASE122_REUSED_NEEDS_EVIDENCE || 0;
const acceptedOffersTotal = reviewAcceptedOffers + activeOffers;
const importedActiveOffers = receipt.import.records_selected;
const importedActiveParts = receipt.import.unique_parts_selected;

const results = {
  schema_version: 'phase122-first-buy-link-wave2-results-v1',
  phase: '122',
  generated_at: new Date().toISOString(),
  baseline: {
    production_commit: 'c5309c54f6e131d8abc112eb3d1900c04bf50f66',
    snapshot_generated_at: snapshotBefore.generatedAt,
    canonical_parts: 18480,
    amazon_active: snapshotBefore.amazon_active_offers_count,
    amazon_unique_parts: snapshotBefore.amazon_active_parts_count,
    ebay_active: snapshotBefore.ebay_active_offers_count,
    ebay_unique_parts: snapshotBefore.ebay_active_parts_count,
    combined_unique_buyable_parts: snapshotBefore.unique_parts_count,
    parts_without_buy_link: 18480 - snapshotBefore.unique_parts_count,
    workstock_parts: workstock.candidates.length,
    workstock_categories: workstock.summary?.categories || null
  },
  review_recovery: {
    input: reviewRecovery.input,
    stats: reviewRecovery.stats,
    blocker_counts: reviewRecovery.blocker_counts,
    reason_counts: reviewRecovery.reason_counts,
    accepted_count: reviewRecovery.accepted_count,
    accepted_parts: reviewRecovery.accepted_parts,
    needs_evidence_count: (reviewRecovery.needs_evidence || []).length,
    rejected_count: (reviewRecovery.rejected || []).length,
    quota_before_remaining: reviewRecovery.quota_before?.search_quota?.remaining ?? null,
    quota_after_remaining: reviewRecovery.quota_after?.search_quota?.remaining ?? null,
    quota_used: reviewQuotaUsed,
    earlier_needs_evidence_candidates: reusedNeedsKeys.size,
    earlier_needs_evidence_accepted: reusedNeedsAccepted,
    earlier_needs_evidence_rejected: reusedNeedsRejected,
    earlier_needs_evidence_still_needs_evidence: reusedNeedsStill,
    review_candidates_accepted_offers: reviewAcceptedOffers,
    review_candidates_accepted_parts: reviewAcceptedParts
  },
  summary: {
    workstock_parts_processed: partsProcessed,
    batches: batches.length,
    batch_size_max: 25,
    ebay_search_calls: totalSearchCalls,
    ebay_get_item_calls: Math.max(0, totalQuotaUsed - totalSearchCalls),
    ebay_total_quota_calls_used: totalQuotaUsed,
    ebay_quota_remaining_before: reviewRecovery.quota_before?.search_quota?.remaining ?? null,
    ebay_quota_remaining_after: quotaAfterBatches,
    average_calls_per_part: partsProcessed > 0 ? Number((batchQuotaUsed / partsProcessed).toFixed(2)) : 0,
    average_search_calls_per_part: partsProcessed > 0 ? Number((totalSearchCalls / partsProcessed).toFixed(2)) : 0,
    existing_ebay_candidates_reused: reused,
    existing_ebay_candidates_reused_active: reusedActiveOffers,
    new_ebay_candidates: flatCandidates.length,
    new_ebay_accepted_offers: acceptedOffersTotal,
    new_ebay_active_offers: importedActiveOffers,
    new_ebay_active_parts: importedActiveParts,
    new_ebay_ready_offers: acceptedOffersTotal,
    new_ebay_ready_parts: importedActiveParts,
    new_ebay_search_accepted_offers: searchAcceptedOffers,
    new_ebay_reused_needs_evidence_active_offers: reusedActiveOffers,
    new_ebay_review_recovery_accepted_offers: reviewAcceptedOffers,
    new_ebay_extra_accepted_offers_not_imported: acceptedOffersTotal - importedActiveOffers,
    new_amazon_asins: 0,
    new_amazon_ready: 0,
    new_amazon_active_nl: 0,
    new_amazon_active_de: 0,
    new_unique_ebay_parts: importedActiveParts,
    new_unique_amazon_parts: 0,
    new_first_direct_buy_links: importedActiveParts,
    new_reachable_direct_buy_links: importedActiveParts,
    accept_offers_per_100_calls: totalQuotaUsed > 0 ? Number(((acceptedOffersTotal / totalQuotaUsed) * 100).toFixed(2)) : 0,
    new_first_buy_links_per_100_calls: totalQuotaUsed > 0 ? Number(((importedActiveParts / totalQuotaUsed) * 100).toFixed(2)) : 0,
    review_percentage: partsProcessed > 0 ? Number((((decisionCounts.REVIEW || 0) / partsProcessed) * 100).toFixed(1)) : 0,
    rejected_percentage: partsProcessed > 0 ? Number((((decisionCounts.REJECT || 0) / partsProcessed) * 100).toFixed(1)) : 0,
    archive_active_before: receipt.archive.active_before,
    archive_active_after: receipt.archive.active_after,
    archive_nl_before: receipt.archive.nl_before,
    archive_nl_after: receipt.archive.nl_after,
    archive_de_before: receipt.archive.de_before,
    archive_de_after: receipt.archive.de_after,
    decisions: decisionCounts,
    production_expected: snapshotAfter ? {
      amazon_active: snapshotAfter.amazon_active_offers_count,
      amazon_unique_parts: snapshotAfter.amazon_active_parts_count,
      ebay_active: snapshotAfter.ebay_active_offers_count,
      ebay_unique_parts: snapshotAfter.ebay_active_parts_count,
      combined_unique_buyable_parts: snapshotAfter.unique_parts_count,
      parts_without_buy_link: 18480 - snapshotAfter.unique_parts_count
    } : null
  },
  model_coverage: Object.values(modelCoverage).sort((a, b) => b.new_first_buy_links - a.new_first_buy_links || a.model_family.localeCompare(b.model_family)),
  imported_offers: (receipt.imported || []).map(row => ({
    part_number: row.part_number,
    marketplace: row.marketplace,
    item_id: row.item_id,
    source: reviewRecovery.accepted.some(c => c.part_number === row.part_number && c.item_id === row.item_id)
      ? 'PHASE122_REVIEW_RECOVERY'
      : (reusedActiveKeys.has(`${norm(row.part_number)}|${row.marketplace}|${row.item_id}`) ? 'PHASE122_REUSED_NEEDS_EVIDENCE' : 'PHASE122_EBAY_SEARCH'),
    evidence_status: 'ACCEPT',
    activation_status: 'ACTIVE_IN_ARCHIVE',
    blocking_reason: null,
    first_buy_link: row.new_part,
    production_check: productionCheckByPart.get(norm(row.part_number)) || {
      status: 'PENDING_DEPLOY',
      http_status: null,
      direct_buy_link_visible: null,
      checked_at: null
    },
    commercial_priority: priorityOf(workstock.candidates.find(item => norm(item.part_number) === norm(row.part_number)) || {}),
    affiliate_url: row.affiliate_url,
    seller_name: row.seller_name,
    brand: row.brand
  })),
  candidates: flatCandidates,
  parts
};

writeJson('output/phase122/phase122_results.json', results);
console.log(JSON.stringify({
  parts: results.parts.length,
  candidates: results.candidates.length,
  imported_offers: results.imported_offers.length,
  summary: results.summary,
  review_recovery: results.review_recovery,
  model_coverage: results.model_coverage
}, null, 2));
