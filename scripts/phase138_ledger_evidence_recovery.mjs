#!/usr/bin/env node
/**
 * scripts/phase138_ledger_evidence_recovery.mjs
 *
 * Phase 138 — automatic evidence completion for the central NEEDS_EVIDENCE
 * ledger. Uses only the existing ReviewEvidenceBatch + EbayHighVolumeEngine:
 *  - no Browse search calls;
 *  - one getItem (PRODUCT field group) per unique marketplace+item that has
 *    no fresh record in the persistent evidence registry, bounded by the live
 *    quota reserve;
 *  - every candidate is re-adjudicated by the unchanged engine (Two-Gate and
 *    dual-market shipping rules);
 *  - ACCEPT offers are written to a measured run store for the existing
 *    add-only MeasuredOfferImporter; missing evidence stays OPEN.
 *
 * Priority order (measurement only, no new queue):
 *  1. parts without any buy option;
 *  2. parts without a buy option in the candidate's own market;
 *  3. GSC priority parts;
 *  4. consent-gated Machinegarage / Parts Watch demand (only when present);
 *  5. candidates with partially fresh stored evidence.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { ReviewEvidenceBatch } from '../src/affiliate/ReviewEvidenceBatch.js';
import { saveEbayOfferStoreStreaming, loadEbayStoreSummary } from '../src/affiliate/EbayOfferStore.js';
import { normalizeDemandScoreMap } from '../src/affiliate/UserDemandSignal.js';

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
const SELECTION_PATH = path.resolve(projectRoot, argValue('selection', 'output/phase132/phase132_batch_selection.json'));
const BUYABLE_PATH = path.resolve(projectRoot, argValue('buyable', 'output/phase138/buyable_before.json'));
const LEDGER_PATH = path.resolve(projectRoot, argValue('ledger', 'data/affiliate/needs_evidence_candidates.json'));
const OUT_PATH = path.resolve(projectRoot, argValue('out', 'output/phase138/ledger_recovery.json'));
const RUN_STORE_PATH = path.resolve(projectRoot, argValue('run-store', 'output/phase138/recovery/run_store_recovery.json'));
const DEMAND_PATH = path.resolve(projectRoot, argValue('demand', 'output/phase138/analytics_at_start.json'));
const MAX_GET_ITEMS = Math.max(0, Number(argValue('max-get-items', '1200')) || 1200);
const RESERVE_CALLS = Math.max(0, Number(argValue('reserve', '300')) || 300);
const TARGET_SCOPE = argValue('scope', 'open-all');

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
const needsLedger = readJson(LEDGER_PATH, { items: {} });
const priority = readJson(path.join(projectRoot, 'output', 'phase119', 'gsc_priority.json'), { candidates: [] });
const catalog = readJson(path.join(projectRoot, 'data', 'parts_catalog.json'), { parts: [] });
const buyable = readJson(BUYABLE_PATH, {});
const analytics = readJson(DEMAND_PATH, {});
const catalogByPart = new Map((catalog.parts || []).map((p) => [norm(p.part_number), p]));
const priorityByPart = new Map((priority.candidates || []).map((c) => [norm(c.part_number), c]));
const selectedByPart = new Map((selection.selected || []).map((row) => [norm(row.part_number), row]));
const productionBuyableSet = new Set((buyable.buyable_part_numbers || []).map(norm).filter(Boolean));
const deliveryMarkets = new Map();
for (const [part, markets] of Object.entries(buyable.delivery_markets_by_part || {})) {
  deliveryMarkets.set(norm(part), new Set((Array.isArray(markets) ? markets : []).map((m) => String(m).toLowerCase())));
}
const demandSource = analytics.user_demand_intelligence?.by_part;
const demandByPart = new Map();
for (const [key, score] of normalizeDemandScoreMap(demandSource || [])) {
  const part = norm(key);
  if (part) demandByPart.set(part, Math.max(0, Number(score) || 0));
}
const priorityRank = new Map((priority.candidates || []).map((c) => [norm(c.part_number), Number(c.rank) || 9999]));

const ledgerEntries = Object.values(needsLedger.items || {}).filter((item) => {
  const part = norm(item.part_number);
  if (!part) return false;
  const status = String(item.recovery?.status || 'OPEN').toUpperCase();
  if (status !== 'OPEN') return false;
  if (TARGET_SCOPE === 'open-all') return true;
  return !productionBuyableSet.has(part);
});

const evidenceRegistry = new EbayEvidenceRegistry({
  path: path.join(projectRoot, 'data', 'affiliate', 'ebay_evidence_registry.json')
});
// Freshness check that does not mutate the registry hit/miss statistics.
const freshEvidenceCache = new Map();
const hasFreshRegistryEvidence = (item) => {
  const itemId = item.listing_id || item.raw_item?.item_id || '';
  if (!itemId) return false;
  if (freshEvidenceCache.has(itemId)) return freshEvidenceCache.get(itemId);
  const record = evidenceRegistry.entry(itemId);
  const fetchedAt = Date.parse(record?.fetched_at || '');
  const fresh = Boolean(record && record.available !== false && Number.isFinite(fetchedAt)
    && (Date.now() - fetchedAt) <= evidenceRegistry.maxAgeMs);
  freshEvidenceCache.set(itemId, fresh);
  return fresh;
};

const rank = (item) => {
  const part = norm(item.part_number);
  const audience = String(item.marketplace || '').toUpperCase() === 'EBAY_DE' ? 'de' : 'nl';
  const markets = deliveryMarkets.get(part) || new Set();
  const noBuyOption = productionBuyableSet.has(part) ? 1 : 0;
  const noBuyInOwnMarket = markets.has(audience) ? 1 : 0;
  return {
    no_buy_option_tier: noBuyOption,
    own_market_tier: noBuyInOwnMarket,
    gsc_rank: priorityRank.get(part) ?? 9999,
    demand_score: demandByPart.get(part) || 0,
    partial_evidence_tier: hasFreshRegistryEvidence(item) ? 0 : 1
  };
};
ledgerEntries.sort((a, b) => {
  const ra = rank(a);
  const rb = rank(b);
  return ra.no_buy_option_tier - rb.no_buy_option_tier
    || ra.own_market_tier - rb.own_market_tier
    || ra.gsc_rank - rb.gsc_rank
    || rb.demand_score - ra.demand_score
    || ra.partial_evidence_tier - rb.partial_evidence_tier
    || norm(a.part_number).localeCompare(norm(b.part_number))
    || String(a.key).localeCompare(String(b.key));
});

const byPart = new Map();
const inputKeys = new Set();
for (const item of ledgerEntries) {
  const part = norm(item.part_number);
  if (!part) continue;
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
    model_compatibility: Array.isArray(item.model_compatibility) ? item.model_compatibility : (Array.isArray(raw.model_compatibility) ? raw.model_compatibility : []),
    ships_to_nl: raw.ships_to_nl === true || item.delivery?.nl === 'CONFIRMED' || item.evidence?.shipping_status === 'SHIPS_TO_NL_CONFIRMED' || item.shipping_evidence?.confirmed === true,
    shipping_status: raw.shipping_status || item.evidence?.shipping_status || item.shipping_status || undefined,
    shipping_evidence: raw.shipping_evidence || item.shipping_evidence || null,
    ships_to_de: raw.ships_to_de === true || item.delivery?.de === 'CONFIRMED' || item.evidence?.shipping_status_de === 'SHIPS_TO_DE_CONFIRMED' || item.shipping_evidence_de?.confirmed === true,
    shipping_status_de: raw.shipping_status_de || item.evidence?.shipping_status_de || item.shipping_status_de || undefined,
    shipping_evidence_de: raw.shipping_evidence_de || item.shipping_evidence_de || null,
    source: 'PHASE138_NEEDS_EVIDENCE_LEDGER'
  });
}

const candidates = [...byPart.entries()].map(([part, existing]) => {
  const sel = selectedByPart.get(part) || {};
  const prio = priorityByPart.get(part) || {};
  const cat = catalogByPart.get(part) || {};
  const ledgerModels = existing.flatMap(offer => (Array.isArray(offer.model_compatibility) ? offer.model_compatibility : []));
  const models = [...new Set([
    ...(Array.isArray(sel.models) ? sel.models : []),
    ...(Array.isArray(prio.model_families) ? prio.model_families : []),
    ...(Array.isArray(prio.models) ? prio.models : []),
    ...ledgerModels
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
const result = await batch.run(candidates, {
  live: true,
  allowSearchFallback: false,
  maxGetItems: safeGetItemBudget
});
const quotaAfter = await apiClient.getRateLimitQuota();
const finishedAt = new Date().toISOString();
if ((result.get_item_network_calls || 0) > 0) evidenceRegistry.save();

const accepted = (result.accepted || []).map((offer) => ({
  ...offer,
  part_number: norm(offer.part_number),
  marketplace: String(offer.marketplace || offer.marketplaceId || '').toUpperCase(),
  marketplaceId: String(offer.marketplace || offer.marketplaceId || '').toUpperCase(),
  source: 'PHASE138_LEDGER_EVIDENCE_RECOVERY'
}));

let storeWrite = null;
if (accepted.length > 0) {
  storeWrite = saveEbayOfferStoreStreaming(RUN_STORE_PATH, accepted, { campaignId: CAMPAIGN });
}
const runStoreSummary = loadEbayStoreSummary(RUN_STORE_PATH, { includeRows: false });

const rankingSummary = {
  open_ledger_items: ledgerEntries.length,
  parts_evaluated: candidates.length,
  parts_without_any_buy_option: [...new Set(ledgerEntries.filter((item) => !productionBuyableSet.has(norm(item.part_number))).map((item) => norm(item.part_number)))].length,
  parts_without_buy_in_own_market: [...new Set(ledgerEntries.filter((item) => {
    const markets = deliveryMarkets.get(norm(item.part_number)) || new Set();
    const audience = String(item.marketplace || '').toUpperCase() === 'EBAY_DE' ? 'de' : 'nl';
    return !markets.has(audience);
  }).map((item) => norm(item.part_number)))].length,
  gsc_priority_items: ledgerEntries.filter((item) => priorityRank.has(norm(item.part_number)) && priorityRank.get(norm(item.part_number)) < 9999).length,
  demand_items: ledgerEntries.filter((item) => (demandByPart.get(norm(item.part_number)) || 0) > 0).length,
  items_with_fresh_registry_evidence: ledgerEntries.filter((item) => hasFreshRegistryEvidence(item)).length
};

const output = {
  schema_version: 'phase138-ledger-evidence-recovery-v1',
  phase: '138',
  generated_at: new Date().toISOString(),
  started_at: startedAt,
  finished_at: finishedAt,
  input: {
    selection: path.relative(projectRoot, SELECTION_PATH),
    buyable: path.relative(projectRoot, BUYABLE_PATH),
    ledger: path.relative(projectRoot, LEDGER_PATH),
    scope: TARGET_SCOPE,
    deduped_part_marketplace_item_keys: inputKeys.size,
    max_get_items: MAX_GET_ITEMS,
    reserve_calls: RESERVE_CALLS,
    safe_get_item_budget: safeGetItemBudget,
    ranking: rankingSummary
  },
  preflight,
  quota_before: quotaBefore,
  quota_after: quotaAfter,
  calls_this_run: {
    get_item_requests: result.get_item_requests || 0,
    get_item_network_calls: result.get_item_network_calls || 0,
    primary_search_calls: apiClient.httpRequests.search || 0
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
  accepted: accepted.slice(0, 40).map((offer) => ({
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
