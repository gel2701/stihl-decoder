#!/usr/bin/env node
/**
 * scripts/phase131_offline_evidence_audit.mjs
 *
 * Phase 131 — offline re-adjudication of the open central NEEDS_EVIDENCE ledger
 * and the Phase 130 live REVIEW candidates with the existing persistent
 * evidence registry. No network calls, no search calls. Every verdict comes
 * from ReviewEvidenceBatch + EbayHighVolumeEngine under the unchanged Two-Gate
 * and dual-market shipping rules.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { ReviewEvidenceBatch } from '../src/affiliate/ReviewEvidenceBatch.js';
import { ebayOfferKey, loadEbayStoreSummary, saveEbayOfferStoreStreaming } from '../src/affiliate/EbayOfferStore.js';

const OUT_DIR = path.join(projectRoot, 'output', 'phase131');
const OUT_PATH = path.join(OUT_DIR, 'offline_evidence_audit.json');
const RECOVERY_STORE_PATH = path.join(OUT_DIR, 'run_store_offline_recovery.json');
const CAMPAIGN = '5339245312';
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');
const readJson = (filePath, fallback = null) => {
  try {
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback;
  } catch {
    return fallback;
  }
};
const writeJson = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
};

process.env.EBAY_ENABLED = process.env.EBAY_ENABLED || 'true';
process.env.EBAY_EPN_CAMPAIGN_ID = process.env.EBAY_EPN_CAMPAIGN_ID || CAMPAIGN;
if (process.env.EBAY_EPN_CAMPAIGN_ID !== CAMPAIGN) {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312.');
  process.exit(2);
}

const selection = readJson(path.join(projectRoot, 'output', 'phase130', 'growth_selection.json'), { selected: [] });
const selectedByPart = new Map((selection.selected || []).map((row) => [norm(row.part_number), row]));
const catalog = readJson(path.join(projectRoot, 'data', 'parts_catalog.json'), { parts: [] });
const catalogByPart = new Map((catalog.parts || []).map((row) => [norm(row.part_number), row]));
const priority = readJson(path.join(projectRoot, 'output', 'phase119', 'gsc_priority.json'), { candidates: [] });
const priorityByPart = new Map((priority.candidates || []).map((row) => [norm(row.part_number), row]));
const ledger = readJson(path.join(projectRoot, 'data', 'affiliate', 'needs_evidence_candidates.json'), { items: {} });

const apiClient = new EbayBrowseApiClient();
const preflight = apiClient.preflight();
if (!preflight.ready) {
  console.error('eBay preflight not ready:', JSON.stringify(preflight));
  process.exit(2);
}
const evidenceRegistry = new EbayEvidenceRegistry({
  path: path.join(projectRoot, 'data', 'affiliate', 'ebay_evidence_registry.json')
});
const engine = new EbayHighVolumeEngine({
  apiClient,
  marketplaces: ['EBAY_NL', 'EBAY_DE'],
  vendors: ['ALL'],
  batchDelayMs: 0,
  enrich: false,
  maxEnrichments: 0,
  evidenceRegistry
});
const batch = new ReviewEvidenceBatch({ engine, evidenceRegistry, batchDelayMs: 0, evaluateBothMarkets: true });

function toCandidate(part, existing, sourceRow = {}, priorityRow = {}) {
  const cat = catalogByPart.get(part) || {};
  const models = [...new Set([
    ...(Array.isArray(sourceRow.models) ? sourceRow.models : []),
    ...(Array.isArray(priorityRow.model_families) ? priorityRow.model_families : []),
    ...(Array.isArray(priorityRow.models) ? priorityRow.models : []),
    ...existing.flatMap((offer) => (Array.isArray(offer.model_compatibility) ? offer.model_compatibility : []))
  ].filter(Boolean))];
  return {
    part_number: part,
    description: [cat.part_name || priorityRow.part_name || sourceRow.part_name, cat.part_name_normalized || priorityRow.part_name_normalized || sourceRow.part_name_normalized].filter(Boolean).join(' '),
    category: '',
    models,
    existing
  };
}

const summarize = (result) => ({
  processed_candidates: result.processed_candidates,
  unique_items: result.unique_items,
  get_item_requests: result.get_item_requests,
  get_item_network_calls: result.get_item_network_calls,
  get_item_reused: result.get_item_reused,
  accepted: (result.accepted || []).length,
  accepted_parts: new Set((result.accepted || []).map((o) => norm(o.part_number))).size,
  needs_evidence: (result.needs_evidence || []).length,
  rejected: (result.rejected || []).length,
  blocker_counts: result.blocker_counts || {},
  reason_counts: result.reason_counts || {},
  identity_blockers: result.identity_blockers || {},
  shipping_blockers: result.shipping_blockers || {}
});

async function main() {
  // 1. Central ledger open entries with persistent registry evidence.
  const openItems = Object.values(ledger.items || {}).filter((item) => (
    String(item.recovery?.status || 'OPEN').toUpperCase() === 'OPEN'
  ));
  const ledgerByPart = new Map();
  for (const item of openItems) {
    const part = norm(item.part_number);
    const marketplace = String(item.marketplace || '').toUpperCase();
    const itemId = item.listing_id || item.raw_item?.item_id || null;
    if (!part || !marketplace || !itemId) continue;
    const raw = item.raw_item && typeof item.raw_item === 'object' ? item.raw_item : {};
    if (!ledgerByPart.has(part)) ledgerByPart.set(part, []);
    ledgerByPart.get(part).push({
      ...raw,
      item_id: itemId,
      itemId,
      marketplace,
      marketplaceId: marketplace,
      part_number: part,
      title: raw.title || item.title || '',
      mpn: raw.mpn || item.mpn || '',
      brand: raw.brand || item.brand || '',
      affiliate_url: raw.affiliate_url || raw.itemAffiliateWebUrl || item.affiliate_url || '',
      itemAffiliateWebUrl: raw.itemAffiliateWebUrl || raw.affiliate_url || item.affiliate_url || '',
      shipping_options: Array.isArray(raw.shipping_options) ? raw.shipping_options : [],
      model_compatibility: Array.isArray(item.model_compatibility) ? item.model_compatibility : [],
      ships_to_nl: raw.ships_to_nl === true || item.delivery?.nl === 'CONFIRMED',
      shipping_status: raw.shipping_status || item.evidence?.shipping_status || undefined,
      shipping_evidence: raw.shipping_evidence || item.shipping_evidence || null,
      ships_to_de: raw.ships_to_de === true || item.delivery?.de === 'CONFIRMED',
      shipping_status_de: raw.shipping_status_de || item.evidence?.shipping_status_de || undefined,
      shipping_evidence_de: raw.shipping_evidence_de || item.shipping_evidence_de || null,
      source: 'PHASE131_LEDGER_OPEN'
    });
  }
  const ledgerCandidates = [...ledgerByPart.entries()].map(([part, existing]) => (
    toCandidate(part, existing, selectedByPart.get(part) || {}, priorityByPart.get(part) || {})
  ));
  const ledgerResult = await batch.run(ledgerCandidates, { live: false, allowSearchFallback: false, maxGetItems: 0 });

  // 2. All Phase 130 live checkpoint REVIEW candidates (the raw 381).
  const checkpointDir = path.join(projectRoot, 'output', 'phase130', 'live_checkpoints');
  const reviewByPart = new Map();
  const rawReviewKeys = [];
  const seenRaw = new Set();
  for (const fileName of fs.readdirSync(checkpointDir).filter((name) => name.endsWith('.json')).sort()) {
    const checkpoint = readJson(path.join(checkpointDir, fileName));
    if (!checkpoint) continue;
    const part = norm(checkpoint.part_number || fileName.replace(/\.json$/, ''));
    if (!part) continue;
    for (const candidate of (Array.isArray(checkpoint.candidates?.review) ? checkpoint.candidates.review : [])) {
      const marketplace = String(candidate.marketplace || candidate.marketplaceId || '').toUpperCase();
      const itemId = String(candidate.item_id || candidate.itemId || '');
      if (!itemId || !marketplace) continue;
      const key = `${part}|${marketplace}|${itemId}`;
      if (seenRaw.has(key)) continue;
      seenRaw.add(key);
      rawReviewKeys.push({ part_number: part, marketplace, item_id: itemId, enrichment_attempted: candidate.enrichment?.attempted === true });
      if (!reviewByPart.has(part)) reviewByPart.set(part, []);
      reviewByPart.get(part).push({
        ...candidate,
        part_number: part,
        item_id: itemId,
        marketplace,
        marketplaceId: marketplace,
        model_compatibility: Array.isArray(candidate.model_compatibility) ? candidate.model_compatibility : [],
        source: 'PHASE131_LIVE_REVIEW_OFFLINE'
      });
    }
  }
  const reviewCandidates = [...reviewByPart.entries()].map(([part, existing]) => (
    toCandidate(part, existing, selectedByPart.get(part) || {}, priorityByPart.get(part) || {})
  ));
  const reviewResult = await batch.run(reviewCandidates, { live: false, allowSearchFallback: false, maxGetItems: 0 });

  const archivePath = path.join(projectRoot, 'data', 'affiliate', 'ebay_offers.json');
  const archiveSummary = loadEbayStoreSummary(archivePath, { includeRows: true });
  const activeKeySet = archiveSummary.activeKeys instanceof Set ? archiveSummary.activeKeys : new Set();
  const reviewAcceptedKeys = (reviewResult.accepted || []).map((offer) => ebayOfferKey(offer.item_id, offer.marketplace || offer.marketplaceId, norm(offer.part_number)));
  const reviewRejectedKeys = new Set((reviewResult.rejected || []).map((offer) => `${norm(offer.part_number)}|${String(offer.marketplace || '').toUpperCase()}|${offer.item_id}`));
  const reviewNeedsKeys = new Set((reviewResult.needs_evidence || []).map((offer) => `${norm(offer.part_number)}|${String(offer.marketplace || '').toUpperCase()}|${offer.item_id}`));
  let acceptedActive = 0;
  let acceptedNotActive = 0;
  for (const offer of (reviewResult.accepted || [])) {
    const key = ebayOfferKey(offer.item_id, offer.marketplace || offer.marketplaceId, norm(offer.part_number));
    if (activeKeySet.has(key)) acceptedActive += 1;
    else acceptedNotActive += 1;
  }

  const reviewStatusRows = rawReviewKeys.map((row) => {
    const key = `${row.part_number}|${row.marketplace}|${row.item_id}`;
    let status = 'NEEDS_EVIDENCE';
    if (reviewRejectedKeys.has(key)) status = 'REJECTED';
    else if (reviewNeedsKeys.has(key)) status = 'NEEDS_EVIDENCE';
    else if (reviewAcceptedKeys.includes(ebayOfferKey(row.item_id, row.marketplace, row.part_number))) status = 'ACCEPT';
    return { ...row, offline_decision: status };
  });
  const decisionCounts = {};
  for (const row of reviewStatusRows) decisionCounts[row.offline_decision] = (decisionCounts[row.offline_decision] || 0) + 1;

  const diagByKey = new Map((reviewResult.diagnostics || []).map((row) => [
    `${norm(row.part_number)}|${String(row.marketplace || '').toUpperCase()}|${row.item_id}`,
    row
  ]));
  const unresolvedReviewRows = (reviewResult.needs_evidence || []).map((offer) => {
    const part = norm(offer.part_number);
    const marketplace = String(offer.marketplace || offer.marketplaceId || '').toUpperCase();
    const diag = diagByKey.get(`${part}|${marketplace}|${offer.item_id}`) || {};
    return {
      part_number: part,
      marketplace,
      item_id: offer.item_id,
      reason_codes: offer.reason_codes || diag.reason_codes || [],
      first_blocking_step: diag.first_blocking_step || offer.first_blocking_step || offer.reason_codes?.[0] || 'UNKNOWN',
      evidence_gaps: diag.evidence_gaps || offer.evidence_gaps || []
    };
  });
  const unresolvedByReason = {};
  for (const row of unresolvedReviewRows) {
    const reason = row.first_blocking_step || 'UNKNOWN';
    unresolvedByReason[reason] = (unresolvedByReason[reason] || 0) + 1;
  }
  const unresolvedByMarketplace = {};
  for (const row of unresolvedReviewRows) {
    unresolvedByMarketplace[row.marketplace] = (unresolvedByMarketplace[row.marketplace] || 0) + 1;
  }

  // Persist every offline-accepted offer in a measured run store so the
  // existing add-only MeasuredOfferImporter can admit it in production.
  const acceptedLedger = (ledgerResult.accepted || []).map((offer) => ({
    ...offer,
    part_number: norm(offer.part_number),
    marketplace: String(offer.marketplace || offer.marketplaceId || '').toUpperCase(),
    marketplaceId: String(offer.marketplace || offer.marketplaceId || '').toUpperCase(),
    source: 'PHASE131_OFFLINE_LEDGER_RECOVERY'
  }));
  const acceptedReview = (reviewResult.accepted || []).map((offer) => ({
    ...offer,
    part_number: norm(offer.part_number),
    marketplace: String(offer.marketplace || offer.marketplaceId || '').toUpperCase(),
    marketplaceId: String(offer.marketplace || offer.marketplaceId || '').toUpperCase(),
    source: 'PHASE131_OFFLINE_LIVE_REVIEW_RECOVERY'
  }));
  const combinedAccepted = [...acceptedLedger, ...acceptedReview];
  let recoveryStore = null;
  if (combinedAccepted.length > 0) {
    const writeResult = saveEbayOfferStoreStreaming(RECOVERY_STORE_PATH, combinedAccepted, { campaignId: CAMPAIGN });
    const storeSummary = loadEbayStoreSummary(RECOVERY_STORE_PATH, { includeRows: true });
    recoveryStore = {
      path: path.relative(projectRoot, RECOVERY_STORE_PATH),
      write: writeResult,
      active: storeSummary.active,
      active_parts: storeSummary.activeParts.size
    };
  }

  const ledgerDiagByKey = new Map((ledgerResult.diagnostics || []).map((row) => [
    `${norm(row.part_number)}|${String(row.marketplace || '').toUpperCase()}|${row.item_id}`,
    row
  ]));
  const ledgerNeedsRows = (ledgerResult.needs_evidence || []).map((offer) => {
    const part = norm(offer.part_number);
    const marketplace = String(offer.marketplace || offer.marketplaceId || '').toUpperCase();
    const diag = ledgerDiagByKey.get(`${part}|${marketplace}|${offer.item_id}`) || {};
    return {
      part_number: part,
      marketplace,
      item_id: offer.item_id,
      reason_codes: offer.reason_codes || diag.reason_codes || [],
      first_blocking_step: diag.first_blocking_step || offer.first_blocking_step || 'UNKNOWN',
      evidence_gaps: diag.evidence_gaps || offer.evidence_gaps || []
    };
  });

  const output = {
    schema_version: 'phase131-offline-evidence-audit-v1',
    phase: '131',
    generated_at: new Date().toISOString(),
    affiliate_links_opened: false,
    network_calls: 0,
    preflight,
    recovery_store: recoveryStore,
    knowledge_bank: {
      access: 'ACCESS_UNAVAILABLE',
      workstation_path: 'C:\\Users\\GelliusSnippe\\.agents\\stihl-knowledge-bank',
      cloud_bundle: 'gel2701/stihl-knowledge-bank-derived',
      note: 'No fact imported; no fact invented to fill the gap.'
    },
    ledger_open_offline: {
      open_ledger_items: openItems.length,
      parts_evaluated: ledgerCandidates.length,
      ...summarize(ledgerResult),
      accepted_rows: (ledgerResult.accepted || []).map((offer) => ({
        part_number: norm(offer.part_number),
        marketplace: String(offer.marketplace || offer.marketplaceId || '').toUpperCase(),
        item_id: offer.item_id,
        ships_to_nl: offer.ships_to_nl === true,
        ships_to_de: offer.ships_to_de === true
      })),
      rejected_rows: (ledgerResult.rejected || []).map((offer) => ({
        part_number: norm(offer.part_number),
        marketplace: String(offer.marketplace || '').toUpperCase(),
        item_id: offer.item_id,
        reason_codes: offer.reason_codes || []
      })),
      needs_evidence_rows: ledgerNeedsRows
    },
    live_review_offline: {
      raw_review_entries: rawReviewKeys.length,
      parts_evaluated: reviewCandidates.length,
      ...summarize(reviewResult),
      accepted_already_active_in_archive: acceptedActive,
      accepted_not_yet_active: acceptedNotActive,
      decision_counts: decisionCounts,
      unresolved_by_marketplace: unresolvedByMarketplace,
      unresolved_by_first_blocker: unresolvedByReason,
      unresolved_rows: unresolvedReviewRows,
      rejected_rows: (reviewResult.rejected || []).map((offer) => ({
        part_number: norm(offer.part_number),
        marketplace: String(offer.marketplace || '').toUpperCase(),
        item_id: offer.item_id,
        reason_codes: offer.reason_codes || []
      }))
    }
  };
  writeJson(OUT_PATH, output);
  console.log(JSON.stringify({
    out: path.relative(projectRoot, OUT_PATH),
    recovery_store: output.recovery_store,
    ledger_open_offline: {
      open_ledger_items: output.ledger_open_offline.open_ledger_items,
      parts_evaluated: output.ledger_open_offline.parts_evaluated,
      accepted: output.ledger_open_offline.accepted,
      accepted_parts: output.ledger_open_offline.accepted_parts,
      needs_evidence: output.ledger_open_offline.needs_evidence,
      rejected: output.ledger_open_offline.rejected,
      blocker_counts: output.ledger_open_offline.blocker_counts
    },
    live_review_offline: {
      raw_review_entries: output.live_review_offline.raw_review_entries,
      parts_evaluated: output.live_review_offline.parts_evaluated,
      accepted: output.live_review_offline.accepted,
      accepted_already_active_in_archive: output.live_review_offline.accepted_already_active_in_archive,
      accepted_not_yet_active: output.live_review_offline.accepted_not_yet_active,
      needs_evidence: output.live_review_offline.needs_evidence,
      rejected: output.live_review_offline.rejected,
      decision_counts: output.live_review_offline.decision_counts,
      unresolved_by_first_blocker: output.live_review_offline.unresolved_by_first_blocker,
      blocker_counts: output.live_review_offline.blocker_counts
    }
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
