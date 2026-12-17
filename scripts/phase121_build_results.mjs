#!/usr/bin/env node
/**
 * scripts/phase121_build_results.mjs
 *
 * Builds the machine-readable Phase 121 result list from the persisted batch
 * documents, the Phase 120 workstock, the import receipt and the archive.
 * No network calls and no new scoring: it only joins measured results.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const root = projectRoot;
const readJson = relativePath => JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8'));
const writeJson = (relativePath, value) => {
  const target = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const norm = value => String(value || '').replace(/[^0-9]/g, '');

const workstock = readJson('output/phase120/commercial_workstock.json');
const receipt = readJson('output/phase121/ebay_import_receipt.json');
const snapshot = readJson('output/phase121/buyable_before.json');
const archive = readJson('data/affiliate/ebay_offers.json');
const registry = readJson('data/affiliate/verified_amazon_registry.json');
const phase117 = readJson('output/phase117/phase117_candidate_results.json');

const batchDir = path.join(root, 'output/phase121/batches');
const batchFiles = fs.readdirSync(batchDir).filter(name => /^batch_\d+\.json$/.test(name)).sort();
const batches = batchFiles.map(name => JSON.parse(fs.readFileSync(path.join(batchDir, name), 'utf8')));
const partResults = new Map();
for (const batch of batches) {
  for (const row of batch.part_results) partResults.set(norm(row.part_number), { ...row, batch_id: batch.batch_id });
}

const importedByPart = new Map(receipt.imported.map(row => [norm(row.part_number), row]));
const archiveByPart = new Map();
for (const offer of archive.offers) {
  const part = norm(offer.part_number);
  if (!importedByPart.has(part)) continue;
  if (!archiveByPart.has(part)) archiveByPart.set(part, []);
  archiveByPart.get(part).push(offer);
}

const productionBuyable = new Set((snapshot.buyable_part_numbers || []).map(norm).filter(Boolean));
const productionMarketplaces = snapshot.marketplace_by_part || {};

const modelCoverage = {};
for (const row of workstock.candidates) {
  const part = norm(row.part_number);
  if (!importedByPart.has(part)) continue;
  const family = row.gsc_model_context?.model_family || 'ONBEKEND';
  if (!modelCoverage[family]) {
    modelCoverage[family] = {
      model_family: family,
      gsc_impressions: row.gsc_model_context?.impressions ?? null,
      gsc_clicks: row.gsc_model_context?.clicks ?? null,
      new_first_buy_links: 0,
      part_numbers: []
    };
  }
  modelCoverage[family].new_first_buy_links += 1;
  modelCoverage[family].part_numbers.push(part);
}

const parts = workstock.candidates
  .slice()
  .sort((a, b) => a.rank - b.rank)
  .map(row => {
    const part = norm(row.part_number);
    const result = partResults.get(part) || {};
    const imported = importedByPart.get(part) || null;
    const stored = archiveByPart.get(part) || [];
    const activeCandidates = (result.active_candidates || []).map(candidate => ({
      marketplace: candidate.marketplace,
      item_id: candidate.item_id,
      source: candidate.source || 'PHASE121_EBAY_SEARCH',
      evidence_status: 'ACCEPT',
      activation_status: imported ? 'ACTIVE_IN_ARCHIVE' : 'ACCEPT_NOT_IMPORTED',
      blocking_reason: null,
      match_type: candidate.match_type,
      brand: candidate.brand,
      title: candidate.title,
      affiliate_url: candidate.affiliate_url,
      shipping_status: candidate.shipping_status,
      ships_to_nl: candidate.ships_to_nl
    }));
    const reviewCandidates = (result.review_candidates || []).map(candidate => ({
      marketplace: candidate.marketplace,
      item_id: candidate.item_id,
      source: 'PHASE121_EBAY_SEARCH',
      evidence_status: 'NEEDS_EVIDENCE',
      activation_status: 'REVIEW',
      blocking_reason: candidate.first_blocking_step || (candidate.reason_codes || []).join(',') || null,
      match_type: candidate.match_type,
      brand: candidate.brand,
      title: candidate.title,
      reason_codes: candidate.reason_codes || [],
      evidence_gaps: candidate.evidence_gaps || []
    }));
    const rejectedCandidates = (result.rejected_candidates || []).map(candidate => ({
      marketplace: candidate.marketplace,
      item_id: candidate.item_id,
      source: 'PHASE121_EBAY_SEARCH',
      evidence_status: 'REJECTED',
      activation_status: 'REJECTED',
      blocking_reason: candidate.primary_reason || (candidate.reason_codes || []).join(',') || null,
      match_type: candidate.match_type || null,
      brand: candidate.brand || null,
      title: candidate.title || '',
      reason_codes: candidate.reason_codes || []
    }));
    const reusedCandidates = (result.reused_existing_candidates || []).map(candidate => ({
      marketplace: candidate.marketplace,
      item_id: candidate.item_id,
      source: 'PHASE120_NEEDS_EVIDENCE_LEDGER',
      evidence_status: candidate.decision === 'ACCEPT' ? 'ACCEPT' : (candidate.decision === 'REJECT' ? 'REJECTED' : 'NEEDS_EVIDENCE'),
      activation_status: candidate.decision === 'ACCEPT' ? 'ACTIVE_IN_ARCHIVE' : (candidate.decision === 'REJECT' ? 'REJECTED' : 'REVIEW'),
      blocking_reason: candidate.first_blocking_step || (candidate.reason_codes || []).join(',') || null,
      match_type: candidate.match_type || null,
      title: candidate.title || '',
      reason_codes: candidate.reason_codes || []
    }));
    const firstBuyLink = Boolean(imported);
    const blockingReason = firstBuyLink
      ? null
      : (result.status === 'REVIEW'
        ? (reviewCandidates[0]?.blocking_reason || 'NEEDS_EVIDENCE')
        : result.status === 'REJECT'
          ? (rejectedCandidates[0]?.blocking_reason || 'REJECTED')
          : result.status || 'NOT_PROCESSED');
    return {
      part_number: part,
      rank: row.rank,
      gsc_category: row.gsc_category,
      part_description: row.part_description,
      part_category: row.part_category,
      compatible_models: row.compatible_models || [],
      gsc_model_context: row.gsc_model_context || null,
      first_party_signals: row.first_party_signals || null,
      baseline_buy_coverage: row.current_buy_coverage || null,
      acquisition_status: result.status || null,
      batch_id: result.batch_id || null,
      api_calls: result.api_calls ?? 0,
      reused_existing_candidates_count: (result.reused_existing_candidates || []).length,
      first_buy_link: firstBuyLink,
      marketplace: imported?.marketplace || null,
      item_id: imported?.item_id || null,
      asin: null,
      source: imported ? 'PHASE121_EBAY_SEARCH' : null,
      evidence_status: imported ? 'ACCEPT' : (result.status === 'REVIEW' ? 'NEEDS_EVIDENCE' : (result.status === 'REJECT' ? 'REJECTED' : 'NO_ACCEPTED_CANDIDATE')),
      activation_status: imported ? 'ACTIVE_IN_ARCHIVE' : (result.status === 'REVIEW' ? 'REVIEW' : (result.status === 'REJECT' ? 'REJECTED' : 'NOT_ACTIVATED')),
      blocking_reason: blockingReason,
      production_check: {
        status: 'PENDING_DEPLOY',
        http_status: null,
        direct_buy_link_visible: null,
        checked_at: null
      },
      gsc_or_click_priority: {
        gsc_category: row.gsc_category,
        gsc_impressions: row.gsc_impressions ?? null,
        gsc_clicks: row.gsc_clicks ?? null,
        part_clicks: row.first_party_signals?.part_clicks ?? 0,
        search_link_clicks: row.first_party_signals?.search_link_clicks ?? 0,
        direct_product_clicks: row.first_party_signals?.direct_product_clicks ?? 0,
        model_family: row.gsc_model_context?.model_family || null
      },
      candidates: [...activeCandidates, ...reviewCandidates, ...rejectedCandidates, ...reusedCandidates],
      stored_archive_offers: stored.map(offer => ({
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

const amazonCandidates = [];
const seenAmazon = new Set();
for (const candidate of phase117.candidates || []) {
  const part = norm(candidate.part_number);
  if (!workstock.candidates.some(row => norm(row.part_number) === part)) continue;
  const key = `${part}|${candidate.marketplace}|${candidate.asin}`;
  if (seenAmazon.has(key)) continue;
  seenAmazon.add(key);
  amazonCandidates.push({
    part_number: part,
    marketplace: candidate.marketplace,
    asin: candidate.asin,
    source: 'PHASE117_EVIDENCE_ARCHIVE',
    evidence_status: candidate.evidence_status,
    activation_status: candidate.activated ? 'ACTIVE' : 'NOT_ACTIVATED',
    blocking_reason: (candidate.reasons || []).join(',') || null,
    first_buy_link: false,
    production_check: { status: 'NOT_ACTIVE_IN_PRODUCTION', http_status: null, direct_buy_link_visible: false, checked_at: null },
    gsc_or_click_priority: (() => {
      const row = workstock.candidates.find(item => norm(item.part_number) === part);
      return {
        gsc_category: row?.gsc_category || null,
        gsc_impressions: row?.gsc_impressions ?? null,
        gsc_clicks: row?.gsc_clicks ?? null,
        part_clicks: row?.first_party_signals?.part_clicks ?? 0,
        search_link_clicks: row?.first_party_signals?.search_link_clicks ?? 0,
        direct_product_clicks: row?.first_party_signals?.direct_product_clicks ?? 0,
        model_family: row?.gsc_model_context?.model_family || null
      };
    })()
  });
}
for (const offer of registry.offers || []) {
  const part = norm(offer.part_number);
  if (!workstock.candidates.some(row => norm(row.part_number) === part)) continue;
  if (offer.status === 'ACTIVE') continue;
  const key = `${part}|${offer.marketplace}|${offer.asin}`;
  if (seenAmazon.has(key)) continue;
  seenAmazon.add(key);
  amazonCandidates.push({
    part_number: part,
    marketplace: offer.marketplace,
    asin: offer.asin,
    source: 'VERIFIED_AMAZON_REGISTRY',
    evidence_status: offer.evidence_classification || offer.status,
    activation_status: offer.status,
    blocking_reason: offer.status_reason || offer.status,
    first_buy_link: false,
    production_check: { status: 'NOT_ACTIVE_IN_PRODUCTION', http_status: null, direct_buy_link_visible: false, checked_at: null },
    gsc_or_click_priority: (() => {
      const row = workstock.candidates.find(item => norm(item.part_number) === part);
      return {
        gsc_category: row?.gsc_category || null,
        gsc_impressions: row?.gsc_impressions ?? null,
        gsc_clicks: row?.gsc_clicks ?? null,
        part_clicks: row?.first_party_signals?.part_clicks ?? 0,
        search_link_clicks: row?.first_party_signals?.search_link_clicks ?? 0,
        direct_product_clicks: row?.first_party_signals?.direct_product_clicks ?? 0,
        model_family: row?.gsc_model_context?.model_family || null
      };
    })()
  });
}

const decisionCounts = {};
for (const row of partResults.values()) decisionCounts[row.status] = (decisionCounts[row.status] || 0) + 1;
const totalCalls = batches.reduce((sum, batch) => sum + batch.api_calls_this_run, 0);
const reused = batches.reduce((sum, batch) => sum + batch.reused_existing_candidates, 0);
const activeOffers = batches.reduce((sum, batch) => sum + batch.active_offers_this_batch, 0);
const activeParts = batches.reduce((sum, batch) => sum + batch.active_parts_this_batch, 0);

const results = {
  schema_version: 'phase121-first-buy-link-results-v1',
  phase: '121',
  generated_at: new Date().toISOString(),
  baseline: {
    production_commit: 'e501e46da9a7eeafb754eb53810175f9e3d653d1',
    canonical_parts: 18480,
    amazon_active: 3600,
    amazon_active_nl: 1638,
    amazon_active_de: 1962,
    amazon_unique_parts: 2180,
    ebay_active: 13654,
    ebay_unique_parts: 6073,
    combined_unique_buyable_parts: 7546,
    parts_without_buy_link: 10934,
    workstock_parts: 250,
    workstock_categories: { A: 2, B: 0, C: 248 }
  },
  summary: {
    workstock_parts_processed: partResults.size,
    batches: batches.length,
    batch_size_max: 25,
    ebay_api_calls: totalCalls,
    ebay_quota_remaining_before: batches[0]?.quota_remaining_before ?? null,
    ebay_quota_remaining_after: batches[batches.length - 1]?.quota_remaining_after ?? null,
    existing_ebay_candidates_reused: reused,
    existing_ebay_candidates_reused_active: batches.reduce((sum, batch) => sum + batch.reused_existing_active, 0),
    new_ebay_active_offers: activeOffers,
    new_ebay_active_parts: activeParts,
    new_ebay_ready_offers: activeOffers,
    new_ebay_ready_parts: activeParts,
    new_amazon_asins: 0,
    new_amazon_ready: 0,
    new_amazon_active_nl: 0,
    new_amazon_active_de: 0,
    new_unique_ebay_parts: receipt.import.expected_new_production_parts,
    new_unique_amazon_parts: 0,
    new_first_direct_buy_links: receipt.import.expected_new_production_parts,
    new_reachable_direct_buy_links: receipt.import.expected_new_production_parts,
    archive_active_before: receipt.archive.active_before,
    archive_active_after: receipt.archive.active_after,
    archive_nl_before: receipt.archive.nl_before,
    archive_nl_after: receipt.archive.nl_after,
    archive_de_before: receipt.archive.de_before,
    archive_de_after: receipt.archive.de_after,
    decisions: decisionCounts,
    production_expected: {
      amazon_active: 3600,
      amazon_active_nl: 1638,
      amazon_active_de: 1962,
      ebay_active: 13671,
      ebay_unique_parts: 6090,
      combined_unique_buyable_parts: 7563,
      parts_without_buy_link: 10917
    }
  },
  model_coverage: Object.values(modelCoverage).sort((a, b) => b.new_first_buy_links - a.new_first_buy_links || a.model_family.localeCompare(b.model_family)),
  imported_offers: receipt.imported.map(row => ({
    part_number: row.part_number,
    marketplace: row.marketplace,
    item_id: row.item_id,
    source: 'PHASE121_EBAY_SEARCH',
    evidence_status: 'ACCEPT',
    activation_status: 'ACTIVE_IN_ARCHIVE',
    blocking_reason: null,
    first_buy_link: true,
    production_check: { status: 'PENDING_DEPLOY', http_status: null, direct_buy_link_visible: null, checked_at: null },
    gsc_or_click_priority: (() => {
      const workstockRow = workstock.candidates.find(item => norm(item.part_number) === row.part_number);
      return {
        gsc_category: workstockRow?.gsc_category || null,
        gsc_impressions: workstockRow?.gsc_impressions ?? null,
        gsc_clicks: workstockRow?.gsc_clicks ?? null,
        part_clicks: workstockRow?.first_party_signals?.part_clicks ?? 0,
        search_link_clicks: workstockRow?.first_party_signals?.search_link_clicks ?? 0,
        direct_product_clicks: workstockRow?.first_party_signals?.direct_product_clicks ?? 0,
        model_family: workstockRow?.gsc_model_context?.model_family || null
      };
    })(),
    affiliate_url: row.affiliate_url,
    seller_name: row.seller_name,
    brand: row.brand
  })),
  amazon_candidates: amazonCandidates,
  parts
};

writeJson('output/phase121/phase121_results.json', results);
console.log(JSON.stringify({
  parts: results.parts.length,
  imported_offers: results.imported_offers.length,
  amazon_candidates: results.amazon_candidates.length,
  summary: results.summary,
  model_coverage: results.model_coverage
}, null, 2));
