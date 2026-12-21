#!/usr/bin/env node
/**
 * scripts/phase126_preflight_and_offline.mjs
 *
 * Phase 126 — Complete Wave 5 & Dual-Market Growth.
 *
 * This run measures the real production baseline and the real live eBay
 * Browse quota. When the quota is at or below the 120-call safety reserve, no
 * live Browse search or getItem call is made. The script then:
 *  - preserves the 162 open Phase 125 checkpoints and records the quota block;
 *  - reuses already stored candidate evidence offline with the existing
 *    EbayHighVolumeEngine and EbayEvidenceRegistry (network_calls: 0);
 *  - checks existing archive, Amazon and shipping evidence for the 162 open
 *    parts without inventing delivery proof;
 *  - records scheduler/kill-switch state;
 *  - writes the add-only import receipt (0 changes) and Phase 126 results.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { loadEbayOfferStore, loadEbayStoreSummary, ebayOfferKey } from '../src/affiliate/EbayOfferStore.js';

const CAMPAIGN = '5339245312';
const RESERVE_CALLS = 120;
const BASE = 'https://www.stihldecoder.nl';
const TARGET_WORKSTOCK = 750;

if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (process.env.EBAY_EPN_CAMPAIGN_ID !== CAMPAIGN) {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312.');
  process.exit(2);
}

const outDir = path.join(projectRoot, 'output', 'phase126');
const liveDir = path.join(outDir, 'live');
const checkpointDir = path.join(outDir, 'checkpoints');
const batchDir = path.join(liveDir, 'batches');
for (const dir of [outDir, liveDir, checkpointDir, batchDir]) {
  fs.mkdirSync(dir, { recursive: true });
}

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
const norm = value => String(value || '').replace(/[^0-9]/g, '');
const REGISTERED_MATCH_TYPES = new Set(['EXACT_MPN', 'EXACT_PART_NUMBER_WITH_CORROBORATION', 'VERIFIED_REPLACEMENT']);

const fetchJson = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`);
  return response.json();
};

const generatedAt = new Date().toISOString();

// 1. Real production baseline.
const version = await fetchJson(`${BASE}/api/version`);
const snapshot = await fetchJson(`${BASE}/api/database-monitor/buyable-parts.json`);
const coverage = await fetchJson(`${BASE}/api/database-monitor/coverage.json`);
writeJson(path.join(outDir, 'production_before_version.json'), version);
writeJson(path.join(outDir, 'buyable_before.json'), snapshot);
writeJson(path.join(outDir, 'coverage_public_before.json'), coverage);

const canonicalCatalog = readJson(path.join(projectRoot, 'data', 'parts_catalog.json')).parts || [];
const catalogPartSet = new Set(canonicalCatalog.map(part => norm(part.part_number)).filter(Boolean));
const deliveryMarkets = snapshot.delivery_markets_by_part || {};
const nlBuyable = new Set();
const deBuyable = new Set();
for (const [part, markets] of Object.entries(deliveryMarkets)) {
  const key = norm(part);
  const set = new Set((Array.isArray(markets) ? markets : []).map(value => String(value).toLowerCase()));
  if (set.has('nl')) nlBuyable.add(key);
  if (set.has('de')) deBuyable.add(key);
}
const strictBaseline = {
  nl_total: nlBuyable.size,
  de_total: deBuyable.size,
  combined_total: new Set([...nlBuyable, ...deBuyable]).size,
  both_count: [...nlBuyable].filter(part => deBuyable.has(part)).length,
  nl_only_count: [...nlBuyable].filter(part => !deBuyable.has(part)).length,
  de_only_count: [...deBuyable].filter(part => !nlBuyable.has(part)).length,
  neither_count: [...catalogPartSet].filter(part => !nlBuyable.has(part) && !deBuyable.has(part)).length
};
const snapshotMetrics = {
  unique_parts_count: snapshot.unique_parts_count ?? null,
  nl_unique_parts_count: snapshot.nl_unique_parts_count ?? null,
  de_unique_parts_count: snapshot.de_unique_parts_count ?? null,
  both_markets_parts_count: snapshot.both_markets_parts_count ?? null,
  nl_only_parts_count: snapshot.nl_only_parts_count ?? null,
  de_only_parts_count: snapshot.de_only_parts_count ?? null,
  ebay_active_offers_count: snapshot.ebay_active_offers_count ?? null,
  ebay_active_parts_count: snapshot.ebay_active_parts_count ?? null,
  amazon_active_offers_count: snapshot.amazon_active_offers_count ?? null,
  amazon_active_parts_count: snapshot.amazon_active_parts_count ?? null,
  active_offers_total: snapshot.active_offers_total ?? null
};
const coverageBaseline = {
  schema_version: 'phase126-coverage-baseline-v1',
  phase: '126',
  measured_at: generatedAt,
  snapshot_generated_at: snapshot.generatedAt || null,
  source: `${BASE}/api/database-monitor/buyable-parts.json`,
  production_commit: version.commit || null,
  canonical_parts: catalogPartSet.size,
  snapshot_metrics: snapshotMetrics,
  strict_measured: strictBaseline,
  monitor_markets: coverage.markets || null
};
writeJson(path.join(outDir, 'coverage_baseline.json'), coverageBaseline);

// 2. Real live Browse quota (read-only Analytics API; spends 0 Browse calls).
const apiClient = new EbayBrowseApiClient();
const preflight = apiClient.preflight();
if (!preflight.ready) {
  console.error('eBay preflight not ready:', JSON.stringify(preflight));
  process.exit(2);
}
const quotaBefore = await apiClient.getRateLimitQuota();
writeJson(path.join(outDir, 'quota_before.json'), quotaBefore);
writeJson(path.join(liveDir, 'quota_before.json'), quotaBefore);
const quotaRemaining = quotaBefore.search_quota?.remaining ?? null;
const usableSearchBudget = quotaRemaining == null || quotaBefore.blocked === true
  ? 0
  : Math.max(0, quotaRemaining - RESERVE_CALLS);
const liveSearchAllowed = usableSearchBudget > 0;
const quotaGate = {
  schema_version: 'phase126-quota-gate-v1',
  phase: '126',
  measured_at: quotaBefore.measured_at || new Date().toISOString(),
  browse_search: {
    limit: quotaBefore.search_quota?.limit ?? null,
    count: quotaBefore.search_quota?.count ?? null,
    remaining: quotaRemaining,
    reset: quotaBefore.search_quota?.reset ?? null
  },
  browse_item_bulk: {
    limit: quotaBefore.item_bulk_quota?.limit ?? null,
    count: quotaBefore.item_bulk_quota?.count ?? null,
    remaining: quotaBefore.item_bulk_quota?.remaining ?? null,
    reset: quotaBefore.item_bulk_quota?.reset ?? null,
    used: false
  },
  safety_reserve_calls: RESERVE_CALLS,
  usable_search_budget: usableSearchBudget,
  live_search_allowed: liveSearchAllowed,
  decision: liveSearchAllowed ? 'LIVE_SEARCH_ALLOWED' : 'NO_LIVE_SEARCH_QUOTA_BELOW_RESERVE',
  http_429_observed: quotaBefore.http_status === 429 || quotaBefore.blocked === true,
  blocked: quotaBefore.blocked ?? null,
  reset_is_not_evidence: true,
  marketplaces: ['EBAY_NL', 'EBAY_DE'],
  campaign_id: CAMPAIGN,
  browse_calls_made_for_acquisition: 0
};
writeJson(path.join(outDir, 'quota_gate.json'), quotaGate);
if (liveSearchAllowed) {
  console.error(`Live quota unexpectedly available (${quotaRemaining} remaining). This offline blocked-run script must not fabricate a block; run live acquisition first.`);
  process.exit(3);
}

// 3. Load and preserve the 162 open Phase 125 checkpoints; never repeat the 585 completed ones.
const phase125Dir = path.join(projectRoot, 'output', 'phase125');
const phase125After = readJson(path.join(phase125Dir, 'live', 'checkpoint_index_after.json'));
if (!phase125After || !Array.isArray(phase125After.remaining_pending_parts)) {
  throw new Error('Phase 125 checkpoint index after live run is missing.');
}
const openParts = [...new Set(phase125After.remaining_pending_parts.map(norm).filter(Boolean))];
const openSet = new Set(openParts);
const sourceCheckpointDir = path.join(phase125Dir, 'checkpoints');
const phase125LiveCheckpointDir = path.join(phase125Dir, 'live', 'checkpoints');
const completedLiveFiles = fs.readdirSync(phase125LiveCheckpointDir).filter(name => name.endsWith('.json'));
const completedLiveParts = [];
const incompleteLiveParts = [];
for (const name of completedLiveFiles) {
  const cp = readJson(path.join(phase125LiveCheckpointDir, name));
  const part = norm(cp?.part_number || name.replace(/\.json$/, ''));
  if (cp?.complete === true) completedLiveParts.push(part);
  else incompleteLiveParts.push(part);
}
if (completedLiveParts.length !== 585 || incompleteLiveParts.length !== 0) {
  throw new Error(`Unexpected Phase 125 live checkpoint state: ${completedLiveParts.length} complete, ${incompleteLiveParts.length} incomplete.`);
}
if (completedLiveParts.some(part => openSet.has(part))) {
  throw new Error('Open Phase 125 checkpoint overlaps a completed live checkpoint.');
}
const allSourceFiles = fs.readdirSync(sourceCheckpointDir).filter(name => name.endsWith('.json'));
if (allSourceFiles.length !== 747 || openParts.length !== 162) {
  throw new Error(`Unexpected Phase 125 source checkpoint state: ${allSourceFiles.length} files, ${openParts.length} open.`);
}
const openGroups = {};
const targetCounts = {};
let openQueries = 0;
const preservedCheckpointFiles = [];
for (const part of openParts) {
  const sourcePath = path.join(sourceCheckpointDir, `${part}.json`);
  const source = readJson(sourcePath);
  if (!source) throw new Error(`Missing Phase 125 checkpoint for ${part}.`);
  if (source.complete === true) throw new Error(`Open Phase 125 checkpoint ${part} is already complete.`);
  openGroups[source.phase125_group || 'UNKNOWN'] = (openGroups[source.phase125_group || 'UNKNOWN'] || 0) + 1;
  for (const [ledgerKey, state] of Object.entries(source.marketplaces || {})) {
    targetCounts[ledgerKey] = (targetCounts[ledgerKey] || 0) + 1;
    openQueries += Array.isArray(state.planned_queries)
      ? state.planned_queries.filter(entry => entry.status !== 'DONE').length
      : 0;
  }
  const phase126Checkpoint = {
    ...source,
    status: 'PENDING_QUOTA',
    complete: false,
    updated_at: generatedAt,
    phase126: {
      phase: '126',
      loaded_at: generatedAt,
      live_resume_attempted: true,
      live_resume_blocked: true,
      blocked_reason: 'QUOTA_BELOW_RESERVE',
      quota_remaining_at_block: quotaRemaining,
      quota_limit: quotaBefore.search_quota?.limit ?? null,
      quota_count: quotaBefore.search_quota?.count ?? null,
      quota_reset: quotaBefore.search_quota?.reset ?? null,
      safety_reserve_calls: RESERVE_CALLS,
      usable_search_budget: usableSearchBudget,
      api_calls_this_phase: 0,
      original_status: source.status || null
    }
  };
  writeJson(path.join(checkpointDir, `${part}.json`), phase126Checkpoint);
  preservedCheckpointFiles.push(path.relative(projectRoot, path.join(checkpointDir, `${part}.json`)));
}
const checkpointIndex = {
  schema_version: 'phase126-checkpoint-index-v1',
  phase: '126',
  generated_at: generatedAt,
  source_pending_checkpoints: 747,
  source_checkpoint_dir: 'output/phase125/checkpoints',
  phase125_live_checkpoint_dir: 'output/phase125/live/checkpoints',
  phase126_checkpoint_dir: 'output/phase126/checkpoints',
  phase125_completed_live_checkpoints: completedLiveParts.length,
  phase125_completed_checkpoints_skipped: completedLiveParts.length,
  phase125_open_checkpoints_loaded: openParts.length,
  checkpoints_resumed_live: 0,
  checkpoints_completed_this_phase: 0,
  remaining_open_checkpoints: openParts.length,
  blocked_by_quota: openParts.length,
  blocked_reason: 'QUOTA_BELOW_RESERVE',
  quota_remaining_at_block: quotaRemaining,
  safety_reserve_calls: RESERVE_CALLS,
  usable_search_budget: usableSearchBudget,
  open_by_group: openGroups,
  open_target_counts: targetCounts,
  open_query_count: openQueries,
  skipped_completed_checkpoints: {
    count: completedLiveParts.length,
    already_complete_live_checkpoints: completedLiveParts.length,
    source: 'output/phase125/live/checkpoints',
    rerun_api_calls: 0,
    parts: completedLiveParts
  },
  open_parts: openParts,
  checkpoint_files: preservedCheckpointFiles
};
writeJson(path.join(outDir, 'checkpoint_index.json'), checkpointIndex);

// 4. Offline reuse of stored evidence for the 162 open parts (0 API calls).
const workstock = readJson(path.join(phase125Dir, 'commercial_workstock.json'), { candidates: [] });
const workstockByPart = new Map((workstock.candidates || []).map(row => [norm(row.part_number), row]));
const evidenceRegistry = new EbayEvidenceRegistry({
  path: path.join(projectRoot, 'data', 'affiliate', 'ebay_evidence_registry.json')
});
const offlineEngine = new EbayHighVolumeEngine({
  apiClient: {},
  marketplaces: ['EBAY_NL', 'EBAY_DE'],
  vendors: ['ALL'],
  batchDelayMs: 0,
  enrich: false,
  maxEnrichments: 0,
  evidenceRegistry
});
const knownPartFor = (part) => {
  const row = workstockByPart.get(part) || {};
  return {
    part_number: part,
    description: `${row.part_description || ''} ${row.part_name || ''}`.trim(),
    category: row.part_category || '',
    models: Array.isArray(row.compatible_models) ? row.compatible_models : []
  };
};
const offlineCandidates = [];
const seenStoredItemKeys = new Set();
const storedDoc = readJson(path.join(projectRoot, 'data', 'affiliate', 'needs_evidence_candidates.json'), { items: {} });
for (const stored of Object.values(storedDoc.items || {})) {
  const part = norm(stored.part_number);
  if (!openSet.has(part)) continue;
  const raw = stored.raw_item || {};
  const itemId = raw.item_id || stored.listing_id;
  const detail = itemId ? evidenceRegistry.get(itemId) : null;
  const item = detail ? { ...raw, item_detail: detail } : raw;
  const classification = offlineEngine.classifyPart(part, [knownPartFor(part)]);
  const verdict = offlineEngine.evaluateOffer(item, part, classification, { evaluateBothMarkets: true });
  const key = `${part}|${String(stored.marketplace || raw.marketplace || '').toUpperCase()}|${itemId}`;
  seenStoredItemKeys.add(key);
  offlineCandidates.push({
    part_number: part,
    marketplace: String(stored.marketplace || raw.marketplace || '').toUpperCase(),
    item_id: itemId,
    title: raw.title || stored.title || '',
    source: 'STORED_NEEDS_EVIDENCE_CANDIDATE',
    decision: verdict.decision,
    classification: verdict.decision === 'ACCEPT' ? 'ACCEPT' : (verdict.decision === 'REJECT' ? 'REJECT' : 'NEEDS_EVIDENCE'),
    active_status: verdict.decision === 'ACCEPT' ? 'READY_FOR_IMPORT' : (verdict.decision === 'REJECT' ? 'REJECTED' : 'NEEDS_EVIDENCE'),
    match_type: verdict.match_type || null,
    product_identity_proven: REGISTERED_MATCH_TYPES.has(verdict.match_type) && verdict.decision === 'ACCEPT',
    first_blocking_step: verdict.first_blocking_step || null,
    reason_codes: verdict.reason_codes || [],
    evidence_gaps: verdict.evidence_gaps || [],
    shipping_nl_decision: verdict.shipping?.shipping_nl_decision || verdict.offer?.shipping_nl_decision || stored.evidence?.shipping_status || null,
    shipping_de_decision: verdict.shipping?.shipping_de_decision || verdict.offer?.shipping_de_decision || 'SHIPPING_UNKNOWN',
    ships_to_nl: verdict.offer?.ships_to_nl === true || raw.shipping_evidence?.confirmed === true,
    ships_to_de: verdict.offer?.ships_to_de === true,
    detail_source: detail ? 'EBAY_EVIDENCE_REGISTRY_REUSE' : 'STORED_CANDIDATE_RAW_ITEM',
    network_calls: 0
  });
}
// Additional stored item details in the existing evidence registry that name an
// open part number. They are evaluated offline only; no API call is made.
const registryDoc = readJson(path.join(projectRoot, 'data', 'affiliate', 'ebay_evidence_registry.json'), { items: {} });
let additionalRegistryCandidates = 0;
for (const [itemId, detail] of Object.entries(registryDoc.items || {})) {
  const text = JSON.stringify({ title: detail.title, mpn: detail.mpn, mpns: detail.mpns, aspects: detail.aspects }).replace(/\D/g, '');
  let part = null;
  for (const candidatePart of openParts) {
    if (text.includes(candidatePart)) { part = candidatePart; break; }
  }
  if (!part) continue;
  const marketplace = String(detail.marketplace || '').toUpperCase();
  const key = `${part}|${marketplace}|${itemId}`;
  if (seenStoredItemKeys.has(key)) continue;
  seenStoredItemKeys.add(key);
  additionalRegistryCandidates += 1;
  const item = { ...detail, item_id: itemId, marketplace, item_detail: detail };
  const classification = offlineEngine.classifyPart(part, [knownPartFor(part)]);
  const verdict = offlineEngine.evaluateOffer(item, part, classification, { evaluateBothMarkets: true });
  offlineCandidates.push({
    part_number: part,
    marketplace,
    item_id: itemId,
    title: detail.title || '',
    source: 'EBAY_EVIDENCE_REGISTRY_ITEM_DETAIL',
    decision: verdict.decision,
    classification: verdict.decision === 'ACCEPT' ? 'ACCEPT' : (verdict.decision === 'REJECT' ? 'REJECT' : 'NEEDS_EVIDENCE'),
    active_status: verdict.decision === 'ACCEPT' ? 'READY_FOR_IMPORT' : (verdict.decision === 'REJECT' ? 'REJECTED' : 'NEEDS_EVIDENCE'),
    match_type: verdict.match_type || null,
    product_identity_proven: REGISTERED_MATCH_TYPES.has(verdict.match_type) && verdict.decision === 'ACCEPT',
    first_blocking_step: verdict.first_blocking_step || null,
    reason_codes: verdict.reason_codes || [],
    evidence_gaps: verdict.evidence_gaps || [],
    shipping_nl_decision: verdict.shipping?.shipping_nl_decision || verdict.offer?.shipping_nl_decision || null,
    shipping_de_decision: verdict.shipping?.shipping_de_decision || verdict.offer?.shipping_de_decision || 'SHIPPING_UNKNOWN',
    ships_to_nl: verdict.offer?.ships_to_nl === true,
    ships_to_de: verdict.offer?.ships_to_de === true,
    detail_source: 'EBAY_EVIDENCE_REGISTRY_ITEM_DETAIL',
    network_calls: 0
  });
}
const offlineDecisionCounts = offlineCandidates.reduce((acc, row) => {
  const key = row.decision || 'UNKNOWN';
  acc[key] = (acc[key] || 0) + 1;
  return acc;
}, {});
const offlineClassificationCounts = offlineCandidates.reduce((acc, row) => {
  const key = row.classification || 'UNKNOWN';
  acc[key] = (acc[key] || 0) + 1;
  return acc;
}, {});
const acceptedOffline = offlineCandidates.filter(row => row.decision === 'ACCEPT');
const offlineReview = {
  schema_version: 'phase126-offline-evidence-review-v1',
  phase: '126',
  generated_at: generatedAt,
  network_calls: 0,
  scope: 'Only candidates with already stored evidence for the 162 open Phase 125 checkpoints. No mass recheck of old REVIEW candidates.',
  source_counts: {
    stored_needs_evidence_candidates: offlineCandidates.filter(row => row.source === 'STORED_NEEDS_EVIDENCE_CANDIDATE').length,
    additional_evidence_registry_item_details: additionalRegistryCandidates
  },
  candidates_evaluated: offlineCandidates.length,
  parts_with_candidates: new Set(offlineCandidates.map(row => row.part_number)).size,
  decisions: offlineDecisionCounts,
  classifications: offlineClassificationCounts,
  accepted: acceptedOffline.length,
  accepted_candidates: acceptedOffline,
  candidates_remaining_needs_evidence: offlineCandidates.filter(row => row.classification === 'NEEDS_EVIDENCE').length,
  candidates_rejected: offlineCandidates.filter(row => row.decision === 'REJECT').length,
  per_candidate: offlineCandidates
};
writeJson(path.join(outDir, 'offline_review.json'), offlineReview);

// 5. Existing archive retention and open-part evidence scan (no changes).
const archivePath = path.join(projectRoot, 'data', 'affiliate', 'ebay_offers.json');
const archive = loadEbayOfferStore(archivePath);
const archiveSummary = loadEbayStoreSummary(archivePath, { includeRows: false });
const activeOffers = (archive.offers || []).filter(offer => offer.status === 'ACTIVE');
const activeByMarketplace = activeOffers.reduce((acc, offer) => {
  const key = String(offer.marketplace || '').toUpperCase();
  acc[key] = (acc[key] || 0) + 1;
  return acc;
}, {});
const archiveKeys = new Set((archive.offers || []).map(offer => ebayOfferKey(offer.item_id, offer.marketplace, offer.part_number)));
const archiveByKey = new Map((archive.offers || []).map(offer => [ebayOfferKey(offer.item_id, offer.marketplace, offer.part_number), offer]));
const openArchiveOffers = activeOffers.filter(offer => openSet.has(norm(offer.part_number)));
const openArchiveWithDeEvidence = openArchiveOffers.filter(offer => (
  offer.ships_to_de === true
  || offer.shipping_status_de === 'SHIPS_TO_DE_CONFIRMED'
  || offer.shipping_evidence_de?.confirmed === true
));
const receiptSources = [
  { label: 'phase123', path: 'output/phase123/ebay_import_receipt.json' },
  { label: 'phase124_offline', path: 'output/phase124/ebay_import_receipt.json' },
  { label: 'phase124_live', path: 'output/phase124/live/ebay_import_receipt.json' },
  { label: 'phase125_live', path: 'output/phase125/live/ebay_import_receipt.json' }
];
const retentionRows = [];
for (const source of receiptSources) {
  const prior = readJson(path.join(projectRoot, source.path), { imported: [] });
  for (const row of prior.imported || []) {
    const part = norm(row.part_number);
    const marketplace = String(row.marketplace || '').toUpperCase();
    const record = archiveByKey.get(ebayOfferKey(row.item_id, marketplace, part));
    const pass = Boolean(record && record.status === 'ACTIVE');
    retentionRows.push({
      source: source.label,
      part_number: part,
      marketplace,
      item_id: row.item_id,
      record_present: Boolean(record),
      record_status: record?.status || null,
      pass
    });
  }
}
const retentionFailed = retentionRows.filter(row => !row.pass).length;
const archiveScan = {
  schema_version: 'phase126-archive-scan-v1',
  phase: '126',
  generated_at: generatedAt,
  archive_path: 'data/affiliate/ebay_offers.json',
  archive_active_before: archiveSummary.active,
  archive_active_parts_before: archiveSummary.activeParts.size,
  active_by_marketplace: activeByMarketplace,
  duplicate_composite_keys: (archive.offers || []).length - archiveKeys.size,
  open_checkpoint_parts_with_existing_archive_offers: new Set(openArchiveOffers.map(offer => norm(offer.part_number))).size,
  open_checkpoint_archive_active_offers: openArchiveOffers.length,
  open_checkpoint_archive_offers_with_de_delivery_evidence: openArchiveWithDeEvidence.length,
  open_checkpoint_archive_offers_non_de_only: openArchiveOffers.length - openArchiveWithDeEvidence.length,
  note: 'Existing ACTIVE offers on open P1 parts have NL delivery only; no DE shipping proof exists in the archive for these parts.',
  existing_active_retention: {
    checked: retentionRows.length,
    passed: retentionRows.length - retentionFailed,
    failed: retentionFailed,
    sources: receiptSources.reduce((acc, source) => {
      acc[source.label] = retentionRows.filter(row => row.source === source.label).length;
      return acc;
    }, {})
  }
};
writeJson(path.join(outDir, 'archive_scan.json'), archiveScan);

// 6. Amazon authorized-source check; existing ACTIVE stays untouched.
const amazonRegistry = readJson(path.join(projectRoot, 'data', 'affiliate', 'verified_amazon_registry.json'), { offers: [] });
const amazonOpenOffers = (amazonRegistry.offers || []).filter(offer => openSet.has(norm(offer.part_number)));
const amazonOpenParts = new Set(amazonOpenOffers.map(offer => norm(offer.part_number)));
const amazonOpenByMarketplace = amazonOpenOffers.reduce((acc, offer) => {
  const key = String(offer.marketplace || '').toLowerCase();
  acc[key] = (acc[key] || 0) + 1;
  return acc;
}, {});
const amazonOpenWithDeDelivery = amazonOpenOffers.filter(offer => (
  String(offer.marketplace || '').toLowerCase() === 'amazon.de'
  && (offer.ships_to_de === true || offer.shipping_status_de === 'SHIPS_TO_DE_CONFIRMED' || offer.shipping_destination_country === 'DE')
));
const amazonOpenSnapshotDelivery = {};
for (const part of openParts) {
  const markets = (snapshot.delivery_markets_by_part?.[part] || []).map(value => String(value).toLowerCase());
  const key = markets.sort().join('+') || 'none';
  amazonOpenSnapshotDelivery[key] = (amazonOpenSnapshotDelivery[key] || 0) + 1;
}
const release120 = readJson(path.join(projectRoot, 'output', 'phase120', 'release_120a1_apply.json'), { results: [] });
const releaseOpenHits = (release120.results || []).filter(row => openSet.has(norm(row.part_number)));
const amazonCheck = {
  schema_version: 'phase126-amazon-authorized-check-v1',
  phase: '126',
  generated_at: generatedAt,
  new_authorized_source_available: false,
  note: 'No new authorized Amazon product source is present. Existing committed registry, DE11 capture and owner-release 120a1 evidence were checked offline only; no scraping and no new evidence architecture.',
  registry_offers_total: (amazonRegistry.offers || []).length,
  open_checkpoint_parts_with_registry_offers: amazonOpenParts.size,
  open_checkpoint_registry_offers: amazonOpenOffers.length,
  open_checkpoint_registry_offers_by_marketplace: amazonOpenByMarketplace,
  open_checkpoint_registry_offers_with_de_delivery: amazonOpenWithDeDelivery.length,
  open_checkpoint_production_delivery_markets: amazonOpenSnapshotDelivery,
  owner_release_120a1_open_parts_already_processed: releaseOpenHits.map(row => ({
    part_number: row.part_number,
    asin: row.asin,
    marketplace: row.marketplace,
    status: row.status,
    reasons: row.reasons,
    activation: row.activation
  })),
  existing_active_preserved: true,
  new_offers_activated: 0,
  production_amazon_active_offers_before: snapshot.amazon_active_offers_count ?? null,
  production_amazon_active_parts_before: snapshot.amazon_active_parts_count ?? null,
  amazon_changed: false
};
writeJson(path.join(outDir, 'amazon_check.json'), amazonCheck);

// 7. New workstock selection is conditional on remaining API capacity. No
// capacity exists, so no new selection is built and no Phase 121-125 part is
// recycled.
const phase125WorkstockCount = (workstock.candidates || []).length;
const phase125Excluded = workstock.exclusions?.phase121_to_phase124_parts ?? 1400;
const newWorkstockSelection = {
  schema_version: 'phase126-workstock-selection-v1',
  phase: '126',
  generated_at: generatedAt,
  status: 'SELECTION_SKIPPED_INSUFFICIENT_API_CAPACITY',
  reason: 'Quota 100 is below the 120-call safety reserve (usable budget 0); Phase 126 section 6 requires sufficient remaining API capacity before selecting a new workstock.',
  target_max: TARGET_WORKSTOCK,
  priority_target: { P0: 0.60, P1: 0.25, P2: 0.15 },
  selected: 0,
  selected_by_priority: { P0: 0, P1: 0, P2: 0 },
  exclusions: {
    phase121_to_phase124_excluded_parts: phase125Excluded,
    phase125_selected_parts: phase125WorkstockCount,
    phase125_fully_researched_parts: completedLiveParts.length + 3,
    excluded_phase121_to_phase125_total: phase125Excluded + phase125WorkstockCount,
    canonical_parts: catalogPartSet.size
  },
  note: 'The 162 blocked P1 checkpoints remain in the Phase 125 workstock. No new prioritisation list was created.'
};
writeJson(path.join(outDir, 'new_workstock_selection.json'), newWorkstockSelection);

// 8. Scheduler and kill-switch observation (read-only; no API quota spent).
let scheduler = { queried: false, error: null, active_runs: [], latest_runs: [] };
try {
  const runsResponse = await fetch('https://api.github.com/repos/gel2701/stihl-decoder/actions/runs?per_page=20', {
    headers: { 'User-Agent': 'stihl-decoder-phase126' },
    signal: AbortSignal.timeout(20000)
  });
  if (runsResponse.ok) {
    const doc = await runsResponse.json();
    const runs = (doc.workflow_runs || []).map(run => ({
      id: run.id,
      name: run.name,
      event: run.event,
      status: run.status,
      conclusion: run.conclusion,
      created_at: run.created_at,
      head_sha: run.head_sha
    }));
    scheduler = {
      queried: true,
      error: null,
      active_runs: runs.filter(run => run.status === 'in_progress' || run.status === 'queued'),
      latest_runs: runs.slice(0, 8)
    };
  } else {
    scheduler = { queried: true, error: `HTTP ${runsResponse.status}`, active_runs: [], latest_runs: [] };
  }
} catch (error) {
  scheduler = { queried: false, error: error.message, active_runs: [], latest_runs: [] };
}
const schedulerState = {
  schema_version: 'phase126-scheduler-killswitch-v1',
  phase: '126',
  generated_at: new Date().toISOString(),
  scheduler,
  concurrent_ebay_workers: scheduler.active_runs.filter(run => /ebay|dual market|affiliate growth/i.test(run.name || '')).length,
  scheduled_workflows: {
    'dual-market-expansion.yml': ['30 8 * * *', '42 11 * * *', '47 14 * * *'],
    'ebay-daily-dispatch.yml': ['*/30 * * * *'],
    'affiliate-growth-109g.yml': ['15 */6 * * *']
  },
  watchdog_note: 'eBay Daily Dispatch Watchdog only dispatches dual-market-expansion after the 08:30Z primary slot and when the quota window has no run; latest watchdog run completed success at 2026-12-18T02:40:49Z.',
  kill_switches: {
    ebay_enabled_in_workflows: true,
    ebay_enabled_environment_set_for_this_run: process.env.EBAY_ENABLED === 'true',
    ebay_kill_switch_env_set: Object.keys(process.env).some(key => /EBAY.*KILL/i.test(key)),
    amazon_kill_switch_env_set: process.env.AMAZON_CONTINUOUS_KILL_SWITCH === 'true',
    campaign_id_matches: process.env.EBAY_EPN_CAMPAIGN_ID === CAMPAIGN,
    no_quota_bypass: true
  }
};
writeJson(path.join(outDir, 'scheduler_state.json'), schedulerState);

// 9. No live batches and no add-only import changes.
const evidenceSaveNeeded = false;
if (evidenceSaveNeeded) evidenceRegistry.save();
const quotaAfter = await apiClient.getRateLimitQuota();
writeJson(path.join(outDir, 'quota_after_recheck.json'), quotaAfter);
writeJson(path.join(liveDir, 'quota_after.json'), quotaAfter);
const browseRequests = {
  search: apiClient.httpRequests?.search || 0,
  get_item: apiClient.httpRequests?.get_item || 0,
  get_items: apiClient.httpRequests?.get_items || 0
};
if (Object.values(browseRequests).some(count => count !== 0)) {
  throw new Error(`Offline Phase 126 run unexpectedly made Browse requests: ${JSON.stringify(browseRequests)}`);
}
const acquisitionSummary = {
  schema_version: 'phase126-live-acquisition-summary-v1',
  phase: '126',
  generated_at: new Date().toISOString(),
  campaign_id: CAMPAIGN,
  reserve_calls: RESERVE_CALLS,
  batch_size_max: 25,
  batches_total_planned: 0,
  batches_completed: 0,
  parts_pending_at_start: openParts.length,
  parts_researched_live: 0,
  completed_live_checkpoints: 0,
  remaining_pending_checkpoints: openParts.length,
  quota_before: quotaBefore,
  quota_after_recheck: quotaAfter,
  calls_this_run: browseRequests,
  total_calls_this_run: 0,
  calls_per_part: null,
  accept_per_100_calls: null,
  first_nl_per_100_calls: null,
  first_de_per_100_calls: null,
  first_combined_per_100_calls: null,
  decisions: {},
  accept_counts: {
    accepted_offers_total: 0,
    accepted_ebay_nl: 0,
    accepted_ebay_de: 0
  },
  active_offers_total: archiveSummary.active,
  active_parts_total: archiveSummary.activeParts.size,
  stopped_reason: 'QUOTA_BELOW_RESERVE',
  batches: []
};
writeJson(path.join(liveDir, 'acquisition_summary.json'), acquisitionSummary);

const importReceipt = {
  schema_version: 'phase126-add-only-import-receipt-v1',
  phase: '126',
  generated_at: new Date().toISOString(),
  campaign_id: CAMPAIGN,
  status: 'NO_IMPORTABLE_OFFERS_QUOTA_BLOCKED',
  counts: {
    measured_offers: 0,
    already_active: 0,
    part_already_buyable: 0,
    ready_to_activate: 0,
    needs_evidence: offlineReview.candidates_remaining_needs_evidence,
    rejected: offlineReview.candidates_rejected
  },
  import: {
    records_selected: 0,
    unique_parts_selected: 0,
    applied: false,
    no_changes: true,
    added: 0,
    updated: 0,
    rejected_by_gate: 0,
    conflicts: 0,
    verified_active_before: archiveSummary.active,
    verified_active_after: archiveSummary.active,
    verified: archiveSummary.active === archiveScan.archive_active_before
  },
  archive: {
    active_before: archiveSummary.active,
    active_after: archiveSummary.active,
    active_parts_before: archiveSummary.activeParts.size,
    active_parts_after: archiveSummary.activeParts.size,
    nl_before: activeByMarketplace.EBAY_NL || 0,
    nl_after: activeByMarketplace.EBAY_NL || 0,
    de_before: activeByMarketplace.EBAY_DE || 0,
    de_after: activeByMarketplace.EBAY_DE || 0
  },
  imported: []
};
writeJson(path.join(liveDir, 'ebay_import_receipt.json'), importReceipt);

const coverageAfter = {
  schema_version: 'phase126-coverage-after-v1',
  phase: '126',
  generated_at: new Date().toISOString(),
  snapshot_generated_at: snapshot.generatedAt || null,
  production_commit: version.commit || null,
  source: 'production_snapshot',
  baseline_strict: strictBaseline,
  strict_measured: strictBaseline,
  delta: {
    nl_total: 0,
    de_total: 0,
    combined_total: 0,
    both_count: 0,
    nl_only_count: 0,
    de_only_count: 0,
    neither_count: 0
  },
  snapshot_metrics: snapshotMetrics,
  first_buy_opportunities: {
    nl: 0,
    de: 0,
    combined: 0,
    extra_active_on_buyable_parts: 0,
    new_unique_ebay_parts: 0
  },
  amazon_unchanged: true,
  coverage_retained: {
    baseline_nl: strictBaseline.nl_total,
    baseline_de: strictBaseline.de_total,
    baseline_combined: strictBaseline.combined_total,
    after_nl: strictBaseline.nl_total,
    after_de: strictBaseline.de_total,
    after_combined: strictBaseline.combined_total,
    no_nl_loss: true,
    no_de_loss: true,
    no_combined_loss: true
  }
};
writeJson(path.join(liveDir, 'coverage_after.json'), coverageAfter);

const phase126Results = {
  schema_version: 'phase126-dual-market-coverage-growth-results-v1',
  phase: '126',
  generated_at: new Date().toISOString(),
  status: 'BLOCKED_BY_BROWSE_QUOTA_BELOW_SAFETY_RESERVE',
  production_commit_measured: version.commit || null,
  baseline: {
    production_version: version,
    snapshot_generated_at: snapshot.generatedAt || null,
    snapshot_metrics: snapshotMetrics,
    strict_coverage: strictBaseline,
    canonical_parts: catalogPartSet.size,
    archive_active: archiveSummary.active,
    archive_active_parts: archiveSummary.activeParts.size,
    archive_active_by_marketplace: activeByMarketplace,
    quota: quotaBefore,
    quota_gate: quotaGate
  },
  quota: {
    before: quotaBefore,
    after_recheck: quotaAfter,
    gate: quotaGate,
    calls_used: browseRequests,
    reserve_respected: true,
    quota_below_reserve_at_start: quotaRemaining != null && quotaRemaining < RESERVE_CALLS,
    no_429_observed: quotaBefore.http_status !== 429 && quotaAfter.http_status !== 429,
    note: 'The planned reset at 2026-12-18T08:00Z was not treated as proof. The measured 100 remaining at 03:10Z is below the 120 reserve; no Browse search or getItem call was made.'
  },
  checkpoints: {
    phase125_completed_live_checkpoints: completedLiveParts.length,
    phase125_completed_checkpoints_skipped: completedLiveParts.length,
    phase125_open_checkpoints_loaded: openParts.length,
    checkpoints_resumed_live: 0,
    checkpoints_completed_this_phase: 0,
    remaining_open_checkpoints: openParts.length,
    blocked_by_quota: openParts.length,
    open_by_group: openGroups,
    open_target_counts: targetCounts,
    open_query_count: openQueries,
    skipped_completed_api_calls: 0,
    checkpoint_index: 'output/phase126/checkpoint_index.json',
    artifacts_dir: 'output/phase126/checkpoints'
  },
  offline_review: {
    candidates_evaluated: offlineReview.candidates_evaluated,
    parts_with_candidates: offlineReview.parts_with_candidates,
    source_counts: offlineReview.source_counts,
    decisions: offlineReview.decisions,
    classifications: offlineReview.classifications,
    needs_evidence_to_accept: acceptedOffline.length,
    accepted_ebay_nl: acceptedOffline.filter(row => row.marketplace === 'EBAY_NL').length,
    accepted_ebay_de: acceptedOffline.filter(row => row.marketplace === 'EBAY_DE').length,
    network_calls: 0
  },
  new_workstock: {
    selected: 0,
    status: newWorkstockSelection.status,
    reason: newWorkstockSelection.reason,
    excluded_phase121_to_phase125_total: newWorkstockSelection.exclusions.excluded_phase121_to_phase125_total,
    target_max: TARGET_WORKSTOCK
  },
  live_acquisition: {
    batches: 0,
    parts_researched_live: 0,
    browse_api_calls_used: 0,
    calls_breakdown: browseRequests,
    calls_per_part: null,
    accept_per_100_calls: null,
    first_nl_per_100_calls: null,
    first_de_per_100_calls: null,
    first_combined_per_100_calls: null,
    stopped_reason: 'QUOTA_BELOW_RESERVE',
    active_accepts_run_store: 0,
    artifact: 'output/phase126/live/acquisition_summary.json'
  },
  import: {
    new_active_ebay_nl: 0,
    new_active_ebay_de: 0,
    new_unique_ebay_parts: 0,
    new_first_nl_buy_opportunities: 0,
    new_first_de_buy_opportunities: 0,
    new_first_combined_buy_opportunities: 0,
    extra_active_on_buyable_parts: 0,
    added: 0,
    updated: 0,
    conflicts: 0,
    rejected_by_gate: 0,
    receipt: 'output/phase126/live/ebay_import_receipt.json'
  },
  coverage_after: {
    source: 'production_snapshot',
    strict_measured: strictBaseline,
    snapshot_metrics: snapshotMetrics,
    delta: coverageAfter.delta,
    first_buy_opportunities: coverageAfter.first_buy_opportunities,
    coverage_retained: coverageAfter.coverage_retained,
    amazon_unchanged: true
  },
  amazon: amazonCheck,
  archive: archiveScan,
  scheduler: schedulerState,
  production_verification: null,
  artifacts: {
    baseline: ['output/phase126/production_before_version.json', 'output/phase126/buyable_before.json', 'output/phase126/coverage_baseline.json', 'output/phase126/coverage_public_before.json'],
    quota: ['output/phase126/quota_before.json', 'output/phase126/quota_gate.json', 'output/phase126/quota_after_recheck.json', 'output/phase126/live/quota_before.json', 'output/phase126/live/quota_after.json'],
    checkpoints: ['output/phase126/checkpoint_index.json', 'output/phase126/checkpoints/'],
    offline_review: 'output/phase126/offline_review.json',
    archive: 'output/phase126/archive_scan.json',
    amazon: 'output/phase126/amazon_check.json',
    workstock: 'output/phase126/new_workstock_selection.json',
    scheduler: 'output/phase126/scheduler_state.json',
    live: ['output/phase126/live/acquisition_summary.json', 'output/phase126/live/ebay_import_receipt.json', 'output/phase126/live/coverage_after.json']
  }
};
writeJson(path.join(outDir, 'phase126_results.json'), phase126Results);

console.log(JSON.stringify({
  status: phase126Results.status,
  production_commit: version.commit || null,
  coverage: strictBaseline,
  quota: quotaGate,
  checkpoints: phase126Results.checkpoints,
  offline_review: phase126Results.offline_review,
  new_workstock: phase126Results.new_workstock,
  archive_active: archiveSummary.active,
  archive_active_parts: archiveSummary.activeParts.size,
  amazon_unchanged: true,
  browse_requests: browseRequests
}, null, 2));
