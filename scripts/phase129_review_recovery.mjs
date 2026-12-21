#!/usr/bin/env node
/**
 * scripts/phase129_review_recovery.mjs
 *
 * Phase 129 — automatic evidence completion for existing NEEDS_EVIDENCE
 * candidates that belong to GSC-priority parts without a production buy link.
 *
 * Uses the existing ReviewEvidenceBatch and EbayHighVolumeEngine:
 *  - no Browse search calls;
 *  - one getItem (PRODUCT field group) per unique marketplace+item when the
 *    stored evidence registry has no detail yet;
 *  - persistent evidence registry and per-run cache;
 *  - every candidate is re-adjudicated by the existing engine. ACCEPT only.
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
const SELECTION_PATH = path.resolve(projectRoot, argValue('selection', 'output/phase129/growth_selection.json'));
const OUT_PATH = path.resolve(projectRoot, argValue('out', 'output/phase129/review_recovery.json'));
const RUN_STORE_PATH = path.resolve(projectRoot, argValue('run-store', 'output/phase129/run_store_review.json'));
const MAX_GET_ITEMS = Math.max(0, Number(argValue('max-get-items', '250')) || 250);

const readJson = (filePath) => JSON.parse(fs.readFileSync(filePath, 'utf8'));
const writeJson = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');

const selection = readJson(SELECTION_PATH);
const needsLedger = readJson(path.join(projectRoot, 'data', 'affiliate', 'needs_evidence_candidates.json'));
const priority = readJson(path.join(projectRoot, 'output', 'phase119', 'gsc_priority.json'));
const catalog = readJson(path.join(projectRoot, 'data', 'parts_catalog.json'));
const catalogByPart = new Map((catalog.parts || []).map((p) => [norm(p.part_number), p]));
const priorityByPart = new Map((priority.candidates || []).map((c) => [norm(c.part_number), c]));

const targetParts = new Set((selection.evidence_audit?.needs_evidence_missing_parts || []).map(norm).filter(Boolean));
const selectedByPart = new Map((selection.selected || []).map((row) => [norm(row.part_number), row]));

const byPart = new Map();
const inputKeys = new Set();
for (const item of Object.values(needsLedger.items || {})) {
  const part = norm(item.part_number);
  if (!part || !targetParts.has(part)) continue;
  const marketplace = String(item.marketplace || '').toUpperCase();
  const itemId = item.listing_id || item.raw_item?.item_id || null;
  if (!marketplace || !itemId) continue;
  const key = `${part}|${marketplace}|${itemId}`;
  if (inputKeys.has(key)) continue;
  inputKeys.add(key);
  if (!byPart.has(part)) byPart.set(part, []);
  const raw = item.raw_item && typeof item.raw_item === 'object' ? item.raw_item : {};
  byPart.get(part).push({
    ...raw,
    item_id: itemId,
    itemId,
    marketplace,
    marketplaceId: marketplace,
    title: raw.title || item.title || '',
    mpn: raw.mpn || item.mpn || '',
    brand: raw.brand || item.brand || '',
    affiliate_url: raw.affiliate_url || raw.itemAffiliateWebUrl || item.affiliate_url || '',
    itemAffiliateWebUrl: raw.itemAffiliateWebUrl || raw.affiliate_url || item.affiliate_url || '',
    shipping_options: Array.isArray(raw.shipping_options) ? raw.shipping_options : (Array.isArray(item.shipping_options) ? item.shipping_options : []),
    source: 'PHASE129_NEEDS_EVIDENCE_LEDGER'
  });
}

const candidates = [...byPart.entries()].map(([part, existing]) => {
  const sel = selectedByPart.get(part) || {};
  const prio = priorityByPart.get(part) || {};
  const cat = catalogByPart.get(part) || {};
  const models = [...new Set([
    ...(Array.isArray(sel.models) ? sel.models : []),
    ...(Array.isArray(prio.model_families) ? prio.model_families : []),
    ...(Array.isArray(prio.models) ? prio.models : [])
  ].filter(Boolean))];
  return {
    part_number: part,
    description: [cat.part_name || prio.part_name || sel.part_name, cat.part_name_normalized || prio.part_name_normalized || sel.part_name_normalized]
      .filter(Boolean).join(' '),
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
const batch = new ReviewEvidenceBatch({ engine, evidenceRegistry, batchDelayMs: 0 });

const quotaBefore = await apiClient.getRateLimitQuota();
const startedAt = new Date().toISOString();
const result = await batch.run(candidates, {
  live: true,
  allowSearchFallback: false,
  maxGetItems: MAX_GET_ITEMS
});
const quotaAfter = await apiClient.getRateLimitQuota();
const finishedAt = new Date().toISOString();
evidenceRegistry.save();

const accepted = (result.accepted || []).map((offer) => ({
  ...offer,
  part_number: norm(offer.part_number),
  marketplace: String(offer.marketplace || offer.marketplaceId || '').toUpperCase(),
  marketplaceId: String(offer.marketplace || offer.marketplaceId || '').toUpperCase(),
  source: 'PHASE129_REVIEW_RECOVERY'
}));

let storeWrite = null;
if (accepted.length > 0) {
  storeWrite = saveEbayOfferStoreStreaming(RUN_STORE_PATH, accepted, { campaignId: CAMPAIGN });
}
const runStoreSummary = loadEbayStoreSummary(RUN_STORE_PATH, { includeRows: false });

const output = {
  schema_version: 'phase129-review-recovery-v1',
  phase: '129',
  generated_at: new Date().toISOString(),
  started_at: startedAt,
  finished_at: finishedAt,
  input: {
    selection: path.relative(projectRoot, SELECTION_PATH),
    target_parts: targetParts.size,
    parts_with_candidates: candidates.length,
    deduped_part_marketplace_item_keys: inputKeys.size,
    max_get_items: MAX_GET_ITEMS
  },
  preflight,
  quota_before: quotaBefore,
  quota_after: quotaAfter,
  calls_this_run: {
    get_item_requests: result.get_item_requests || 0,
    get_item_network_calls: result.get_item_network_calls || 0,
    primary_search_calls: (apiClient.httpRequests.search || 0) - 0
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
  accepted_parts: [...new Set(accepted.map((offer) => offer.part_number))].length,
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
  accepted: accepted.map((offer) => ({
    part_number: offer.part_number,
    marketplace: offer.marketplace,
    item_id: offer.item_id,
    match_type: offer.match_type,
    title: offer.title,
    ships_to_nl: offer.ships_to_nl,
    ships_to_de: offer.ships_to_de
  })),
  quota_remaining_before: quotaBefore.search_quota?.remaining ?? null,
  quota_remaining_after: quotaAfter.search_quota?.remaining ?? null,
  run_store: output.run_store
}, null, 2));
