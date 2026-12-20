#!/usr/bin/env node
/**
 * scripts/phase130_checkpoint_review_recovery.mjs
 *
 * Phase 130 — automatic evidence completion for REVIEW candidates stored in
 * the Phase 130 live acquisition checkpoints. No new Browse searches: only
 * missing getItem PRODUCT details are fetched once through the shared evidence
 * registry, then the existing engine re-adjudicates both NL and DE delivery.
 * Existing ACTIVE offers are untouched; ACCEPT only.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { ReviewEvidenceBatch } from '../src/affiliate/ReviewEvidenceBatch.js';
import { saveEbayOfferStoreStreaming, loadEbayStoreSummary } from '../src/affiliate/EbayOfferStore.js';

const CAMPAIGN = '5339245312';
if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (process.env.EBAY_EPN_CAMPAIGN_ID !== CAMPAIGN) {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312 for publication.');
  process.exit(2);
}

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const eq = args.find(a => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
};
const CHECKPOINT_DIR = path.resolve(projectRoot, argValue('checkpoints', 'output/phase130/live_checkpoints'));
const SELECTION_PATH = path.resolve(projectRoot, argValue('selection', 'output/phase130/growth_selection.json'));
const OUT_PATH = path.resolve(projectRoot, argValue('out', 'output/phase130/checkpoint_review_recovery.json'));
const RUN_STORE_PATH = path.resolve(projectRoot, argValue('run-store', 'output/phase130/run_store_checkpoint_review.json'));
const MAX_GET_ITEMS = Math.max(0, Number(argValue('max-get-items', '180')) || 180);
const RESERVE_CALLS = Math.max(0, Number(argValue('reserve', '120')) || 120);
const MARKET_FILTER = argValue('marketplace', 'ALL').toUpperCase();
const ONLY_UNENRICHED = argValue('only-unenriched', 'false') === 'true';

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
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');

const selection = readJson(SELECTION_PATH, { selected: [] });
const selectedByPart = new Map((selection.selected || []).map(row => [norm(row.part_number), row]));
const catalog = readJson(path.join(projectRoot, 'data', 'parts_catalog.json'), { parts: [] });
const catalogByPart = new Map((catalog.parts || []).map(row => [norm(row.part_number), row]));

const candidatesByPart = new Map();
const inputKeys = new Set();
let reviewEntriesSeen = 0;
for (const fileName of (fs.existsSync(CHECKPOINT_DIR) ? fs.readdirSync(CHECKPOINT_DIR).filter(n => n.endsWith('.json')).sort() : [])) {
  const checkpoint = readJson(path.join(CHECKPOINT_DIR, fileName));
  if (!checkpoint) continue;
  const part = norm(checkpoint.part_number || fileName.replace(/\.json$/, ''));
  if (!part) continue;
  for (const candidate of (Array.isArray(checkpoint.candidates?.review) ? checkpoint.candidates.review : [])) {
    reviewEntriesSeen += 1;
    const marketplace = String(candidate.marketplace || candidate.marketplaceId || '').toUpperCase();
    const itemId = String(candidate.item_id || candidate.itemId || '');
    if (!itemId || !marketplace) continue;
    if (MARKET_FILTER !== 'ALL' && marketplace !== MARKET_FILTER) continue;
    if (ONLY_UNENRICHED && candidate.enrichment?.attempted === true) continue;
    const key = `${part}|${marketplace}|${itemId}`;
    if (inputKeys.has(key)) continue;
    inputKeys.add(key);
    if (!candidatesByPart.has(part)) candidatesByPart.set(part, []);
    candidatesByPart.get(part).push({
      ...candidate,
      part_number: part,
      item_id: itemId,
      marketplace,
      marketplaceId: marketplace,
      source: 'PHASE130_LIVE_CHECKPOINT_REVIEW'
    });
  }
}

const candidates = [...candidatesByPart.entries()].map(([part, existing]) => {
  const sel = selectedByPart.get(part) || {};
  const cat = catalogByPart.get(part) || {};
  const models = [...new Set([
    ...(Array.isArray(sel.models) ? sel.models : []),
    ...(Array.isArray(sel.checkpoint_parts?.models) ? sel.checkpoint_parts.models : []),
    ...existing.flatMap(offer => (Array.isArray(offer.model_compatibility) ? offer.model_compatibility : []))
  ].filter(Boolean))];
  return {
    part_number: part,
    description: [cat.part_name || sel.part_name, cat.part_name_normalized || sel.part_name_normalized].filter(Boolean).join(' '),
    category: '',
    models,
    existing
  };
});

const apiClient = new EbayBrowseApiClient();
const preflight = apiClient.preflight();
if (!preflight.ready) {
  console.error('eBay preflight not ready:', JSON.stringify(preflight));
  process.exit(2);
}
const evidenceRegistry = new EbayEvidenceRegistry({ path: path.join(projectRoot, 'data', 'affiliate', 'ebay_evidence_registry.json') });
const engine = new EbayHighVolumeEngine({
  apiClient,
  marketplaces: ['EBAY_NL', 'EBAY_DE'],
  vendors: ['ALL'],
  batchDelayMs: 0,
  enrich: false,
  maxEnrichments: 0,
  evidenceRegistry
});
const batch = new ReviewEvidenceBatch({ engine, evidenceRegistry, batchDelayMs: 250, evaluateBothMarkets: true });

const quotaBefore = await apiClient.getRateLimitQuota();
const remainingBefore = quotaBefore.search_quota?.remaining ?? null;
const safeGetItemBudget = quotaBefore.blocked === true || remainingBefore == null
  ? 0
  : Math.max(0, Math.min(MAX_GET_ITEMS, remainingBefore - RESERVE_CALLS));
const startedAt = new Date().toISOString();
const result = await batch.run(candidates, { live: true, allowSearchFallback: false, maxGetItems: safeGetItemBudget });
const quotaAfter = await apiClient.getRateLimitQuota();
const finishedAt = new Date().toISOString();
if ((result.get_item_network_calls || 0) > 0) evidenceRegistry.save();

const accepted = (result.accepted || []).map(offer => ({
  ...offer,
  part_number: norm(offer.part_number),
  marketplace: String(offer.marketplace || offer.marketplaceId || '').toUpperCase(),
  marketplaceId: String(offer.marketplace || offer.marketplaceId || '').toUpperCase(),
  source: 'PHASE130_CHECKPOINT_REVIEW_RECOVERY'
}));
let storeWrite = null;
if (accepted.length > 0) {
  storeWrite = saveEbayOfferStoreStreaming(RUN_STORE_PATH, accepted, { campaignId: CAMPAIGN });
}
const runStoreSummary = loadEbayStoreSummary(RUN_STORE_PATH, { includeRows: false });

const output = {
  schema_version: 'phase130-checkpoint-review-recovery-v1',
  phase: '130',
  generated_at: new Date().toISOString(),
  started_at: startedAt,
  finished_at: finishedAt,
  input: {
    checkpoints: path.relative(projectRoot, CHECKPOINT_DIR),
    marketplace_filter: MARKET_FILTER,
    only_unenriched: ONLY_UNENRICHED,
    review_entries_seen: reviewEntriesSeen,
    parts_with_candidates: candidates.length,
    deduped_part_marketplace_item_keys: inputKeys.size,
    max_get_items: MAX_GET_ITEMS,
    safe_get_item_budget: safeGetItemBudget
  },
  preflight,
  quota_before: quotaBefore,
  quota_after: quotaAfter,
  calls_this_run: {
    get_item_requests: result.get_item_requests || 0,
    get_item_network_calls: result.get_item_network_calls || 0
  },
  stats: {
    processed_candidates: result.processed_candidates,
    unique_items: result.unique_items,
    get_item_requests: result.get_item_requests,
    get_item_network_calls: result.get_item_network_calls,
    get_item_reused: result.get_item_reused,
    deferred_get_items: result.deferred_get_items,
    evidence_completed: result.evidence_completed,
    item_unavailable: result.item_unavailable,
    search_fallbacks: result.search_fallbacks
  },
  blocker_counts: result.blocker_counts || {},
  reason_counts: result.reason_counts || {},
  identity_blockers: result.identity_blockers || {},
  shipping_blockers: result.shipping_blockers || {},
  accepted_count: accepted.length,
  accepted_parts: [...new Set(accepted.map(offer => offer.part_number))].length,
  accepted_by_marketplace: accepted.reduce((acc, offer) => {
    acc[offer.marketplace] = (acc[offer.marketplace] || 0) + 1;
    return acc;
  }, {}),
  accepted,
  needs_evidence: result.needs_evidence || [],
  rejected: result.rejected || [],
  diagnostics: result.diagnostics || [],
  per_part: result.per_part || [],
  run_store: {
    path: path.relative(projectRoot, RUN_STORE_PATH),
    active_offers: runStoreSummary.active,
    active_parts: runStoreSummary.activeParts.size,
    write: storeWrite
  }
};
writeJson(OUT_PATH, output);
console.log(JSON.stringify({
  out: path.relative(projectRoot, OUT_PATH),
  input: output.input,
  stats: output.stats,
  accepted_count: output.accepted_count,
  accepted_parts: output.accepted_parts,
  accepted_by_marketplace: output.accepted_by_marketplace,
  accepted: accepted.map(offer => ({
    part_number: offer.part_number,
    marketplace: offer.marketplace,
    item_id: offer.item_id,
    match_type: offer.match_type,
    ships_to_nl: offer.ships_to_nl,
    ships_to_de: offer.ships_to_de
  })),
  quota_remaining_before: quotaBefore.search_quota?.remaining ?? null,
  quota_remaining_after: quotaAfter.search_quota?.remaining ?? null,
  run_store: output.run_store
}, null, 2));
