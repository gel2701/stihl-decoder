#!/usr/bin/env node
/**
 * scripts/phase125_preflight.mjs
 *
 * Phase 125 — eBay NL/DE Coverage Expansion, Wave 5.
 *
 * Read-only production/quota baseline, new 750-part workstock (excluding all
 * parts researched in Phase 121-124), offline reuse of stored NEEDS_EVIDENCE
 * candidates, separate review-recovery stock, and per-part/per-destination
 * checkpoints for the live eBay acquisition batches.
 *
 * No eBay Browse search or getItem calls are made here. Quota analytics are
 * read-only. No existing affiliate engine or registry is replaced.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { buildQueryPlan } from '../src/affiliate/EbayPlannedSearch.js';
import { saveEbayOfferStoreStreaming, loadEbayStoreSummary } from '../src/affiliate/EbayOfferStore.js';
import { detectPartTypes, partTypeLabel } from '../src/seo/PartTypeLexicon.js';

const CAMPAIGN = '5339245312';
const RESERVE_CALLS = 120;
const BASE = 'https://www.stihldecoder.nl';
const TARGET_WORKSTOCK = 750;

const outDir = path.join(projectRoot, 'output', 'phase125');
const liveDir = path.join(outDir, 'live');
const checkpointDir = path.join(outDir, 'checkpoints');
const batchDir = path.join(liveDir, 'batches');
const liveCheckpointDir = path.join(liveDir, 'checkpoints');
for (const dir of [outDir, liveDir, checkpointDir, batchDir, liveCheckpointDir]) {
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

if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (process.env.EBAY_EPN_CAMPAIGN_ID !== CAMPAIGN) {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312.');
  process.exit(2);
}

const fetchJson = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`);
  return response.json();
};

// 1. Live production baseline.
const version = await fetchJson(`${BASE}/api/version`);
const snapshot = await fetchJson(`${BASE}/api/database-monitor/buyable-parts.json`);
const coverage = await fetchJson(`${BASE}/api/database-monitor/coverage.json`);
writeJson(path.join(outDir, 'production_before_version.json'), version);
writeJson(path.join(outDir, 'buyable_before.json'), snapshot);
writeJson(path.join(outDir, 'coverage_public_before.json'), coverage);

const deliveryMarkets = snapshot.delivery_markets_by_part || {};
const nlBuyable = new Set();
const deBuyable = new Set();
for (const [part, markets] of Object.entries(deliveryMarkets)) {
  const key = norm(part);
  const set = new Set((Array.isArray(markets) ? markets : []).map(value => String(value).toLowerCase()));
  if (set.has('nl')) nlBuyable.add(key);
  if (set.has('de')) deBuyable.add(key);
}
const canonicalCatalog = readJson(path.join(projectRoot, 'data', 'parts_catalog.json')).parts || [];
const catalogPartSet = new Set(canonicalCatalog.map(part => norm(part.part_number)).filter(Boolean));
const baselineNlOnly = [...nlBuyable].filter(part => !deBuyable.has(part)).length;
const baselineDeOnly = [...deBuyable].filter(part => !nlBuyable.has(part)).length;

const coverageBaseline = {
  schema_version: 'phase125-coverage-baseline-v1',
  phase: '125',
  measured_at: new Date().toISOString(),
  snapshot_generated_at: snapshot.generatedAt || null,
  source: `${BASE}/api/database-monitor/buyable-parts.json`,
  production_commit: version.commit || null,
  canonical_parts: catalogPartSet.size,
  snapshot_metrics: {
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
  },
  strict_measured: {
    nl_total: nlBuyable.size,
    de_total: deBuyable.size,
    combined_total: new Set([...nlBuyable, ...deBuyable]).size,
    both_count: [...nlBuyable].filter(part => deBuyable.has(part)).length,
    nl_only_count: baselineNlOnly,
    de_only_count: baselineDeOnly,
    neither_count: [...catalogPartSet].filter(part => !nlBuyable.has(part) && !deBuyable.has(part)).length
  },
  monitor_markets: coverage.markets || null
};
writeJson(path.join(outDir, 'coverage_baseline.json'), coverageBaseline);

// 2. Live quota (read-only analytics; spends 0 Browse calls).
const apiClient = new EbayBrowseApiClient();
const preflight = apiClient.preflight();
if (!preflight.ready) {
  console.error('eBay preflight not ready:', JSON.stringify(preflight));
  process.exit(2);
}
const quotaBefore = await apiClient.getRateLimitQuota();
writeJson(path.join(outDir, 'quota_before.json'), quotaBefore);
const quotaRemaining = quotaBefore.search_quota?.remaining ?? null;
const usableSearchBudget = quotaRemaining == null || quotaBefore.blocked === true
  ? 0
  : Math.max(0, quotaRemaining - RESERVE_CALLS);
const quotaGate = {
  schema_version: 'phase125-quota-gate-v1',
  phase: '125',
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
  live_search_allowed: usableSearchBudget > 0,
  decision: usableSearchBudget > 0 ? 'LIVE_SEARCH_ALLOWED' : 'NO_LIVE_SEARCH_QUOTA_BELOW_RESERVE',
  http_429_observed: quotaBefore.http_status === 429 || quotaBefore.blocked === true,
  blocked: quotaBefore.blocked ?? null,
  marketplaces: ['EBAY_NL', 'EBAY_DE'],
  campaign_id: CAMPAIGN
};
writeJson(path.join(outDir, 'quota_gate.json'), quotaGate);

// 3. Exclusions: every part already researched/selected in Phase 121-124.
const phaseFiles = {
  phase121_results: 'output/phase121/phase121_results.json',
  phase122_results: 'output/phase122/phase122_results.json',
  phase122_workstock: 'output/phase122/commercial_workstock.json',
  phase123_results: 'output/phase123/phase123_results.json',
  phase123_workstock: 'output/phase123/commercial_workstock.json',
  phase124_results: 'output/phase124/phase124_results.json',
  phase124_workstock: 'output/phase124/workstock_resume.json',
  phase124_live_results: 'output/phase124/live_results.json'
};
const excludedByPhase = {};
const excludedParts = new Set();
const addExcluded = (phaseName, rawPart) => {
  const part = norm(rawPart);
  if (!part) return;
  if (!excludedParts.has(part)) {
    excludedByPhase[phaseName] = (excludedByPhase[phaseName] || 0) + 1;
    excludedParts.add(part);
  }
};
for (const row of (readJson(path.join(projectRoot, phaseFiles.phase121_results), {}).parts || [])) addExcluded('phase121', row.part_number);
for (const row of (readJson(path.join(projectRoot, phaseFiles.phase122_results), {}).parts || [])) addExcluded('phase122', row.part_number);
for (const row of (readJson(path.join(projectRoot, phaseFiles.phase122_workstock), {}).candidates || [])) addExcluded('phase122', row.part_number);
for (const row of (readJson(path.join(projectRoot, phaseFiles.phase123_results), {}).parts || [])) addExcluded('phase123', row.part_number);
for (const row of (readJson(path.join(projectRoot, phaseFiles.phase123_workstock), {}).candidates || [])) addExcluded('phase123', row.part_number);
for (const row of (readJson(path.join(projectRoot, phaseFiles.phase124_results), {}).candidates || [])) addExcluded('phase124', row.part_number);
for (const row of (readJson(path.join(projectRoot, phaseFiles.phase124_workstock), {}).rows || [])) addExcluded('phase124', row.part_number);
for (const row of (readJson(path.join(projectRoot, 'output/phase124/offline_recovery.json'), {}).recovered || [])) addExcluded('phase124', row.part_number);
for (const part of (readJson(path.join(projectRoot, 'output/phase124/checkpoint_index.json'), {}).phase124_pending_parts || [])) addExcluded('phase124', part);
for (const dir of [
  path.join(projectRoot, 'output/phase123/checkpoints'),
  path.join(projectRoot, 'output/phase124/checkpoints'),
  path.join(projectRoot, 'output/phase124/live/checkpoints')
]) {
  if (!fs.existsSync(dir)) continue;
  for (const name of fs.readdirSync(dir).filter(entry => entry.endsWith('.json'))) {
    addExcluded('checkpoint', name.replace(/\.json$/, ''));
  }
}

// 4. Existing commercial signals only (no new data source).
const catalogByPart = new Map(canonicalCatalog.map(part => [norm(part.part_number), part]));
const overview = readJson(path.join(projectRoot, 'output', 'phase120', 'affiliate_overview.json'), {});
const signalsByPart = new Map();
for (const row of (overview.part_signals || [])) {
  const part = norm(row.part_number);
  if (!part) continue;
  const current = signalsByPart.get(part) || {
    part_clicks: 0, direct_product_clicks: 0, search_link_clicks: 0,
    amazon_search_link_clicks: 0, ebay_search_link_clicks: 0,
    ebay_clicks: 0, other_clicks: 0, last_click_at: null
  };
  current.part_clicks += Number(row.clicks) || 0;
  current.direct_product_clicks += Number(row.direct_product_clicks) || 0;
  current.search_link_clicks += Number(row.search_link_clicks) || 0;
  current.amazon_search_link_clicks += Number(row.amazon_search_link_clicks) || 0;
  current.ebay_search_link_clicks += Number(row.ebay_search_link_clicks) || 0;
  current.ebay_clicks += Number(row.ebay_clicks) || 0;
  current.other_clicks += Number(row.other_clicks) || 0;
  if (row.last_click_at && (!current.last_click_at || row.last_click_at > current.last_click_at)) {
    current.last_click_at = row.last_click_at;
  }
  signalsByPart.set(part, current);
}

const gsc = readJson(path.join(projectRoot, 'output', 'phase120', 'gsc_demand_categories.json'), {});
const gscExactByPart = new Map();
const gscMatchedByPart = new Map();
const gscFamilyStats = new Map();
for (const row of (gsc.query_classification || [])) {
  if (row.category === 'A' && row.part_number) {
    const part = norm(row.part_number);
    const entry = gscExactByPart.get(part) || { impressions: 0, clicks: 0, queries: [] };
    entry.impressions += Number(row.impressions) || 0;
    entry.clicks += Number(row.clicks) || 0;
    if (row.query && !entry.queries.includes(row.query)) entry.queries.push(row.query);
    gscExactByPart.set(part, entry);
  }
  if (row.category === 'B' && Array.isArray(row.matched_part_numbers)) {
    for (const rawPart of row.matched_part_numbers) {
      const part = norm(rawPart);
      const entry = gscMatchedByPart.get(part) || { impressions: 0, clicks: 0, queries: [] };
      entry.impressions += Number(row.impressions) || 0;
      entry.clicks += Number(row.clicks) || 0;
      if (row.query && !entry.queries.includes(row.query)) entry.queries.push(row.query);
      gscMatchedByPart.set(part, entry);
    }
  }
  if (row.category === 'C' && row.model_family) {
    const family = String(row.model_family).trim();
    const entry = gscFamilyStats.get(family) || { model_family: family, impressions: 0, clicks: 0, queries: [] };
    entry.impressions += Number(row.impressions) || 0;
    entry.clicks += Number(row.clicks) || 0;
    if (row.query && !entry.queries.includes(row.query)) entry.queries.push(row.query);
    gscFamilyStats.set(family, entry);
  }
}

const POPULAR_FAMILIES = [
  'MS 170', 'MS 180', 'MS 200', 'MS 201', 'MS 210', 'MS 250',
  'MS 261', 'MS 362', 'MS 440', 'MS 461', 'FS 90', 'BG 86', 'BR 600'
];
const popularRank = new Map(POPULAR_FAMILIES.map((name, index) => [name.replace(/\s+/g, '').toUpperCase(), index]));
const popularDisplay = new Map(POPULAR_FAMILIES.map(name => [name.replace(/\s+/g, '').toUpperCase(), name]));
const database = readJson(path.join(projectRoot, 'data', 'stihl_database.json'), {});
const modelNameById = new Map();
for (const model of (database.models || [])) {
  const id = String(model.id || '').replace(/^stihl_/, '');
  if (id && model.model_name) modelNameById.set(id, model.model_name);
}
const fitmentsMeta = readJson(path.join(projectRoot, 'data', 'model_part_fitments.json'), {});
const modelsByPart = new Map();
for (const shardFile of (fitmentsMeta.shard_files || [])) {
  const text = zlib.gunzipSync(fs.readFileSync(path.join(projectRoot, 'data', shardFile))).toString('utf8');
  for (const line of text.split('\n')) {
    if (!line) continue;
    const row = JSON.parse(line);
    const part = norm(row.part_number);
    if (!part || !catalogByPart.has(part) || excludedParts.has(part) || (nlBuyable.has(part) && deBuyable.has(part))) continue;
    const baseId = String(row.canonical_model_id || '').split('_').slice(0, 2).join('_');
    const modelName = modelNameById.get(baseId);
    if (!modelName) continue;
    if (!modelsByPart.has(part)) modelsByPart.set(part, new Set());
    modelsByPart.get(part).add(modelName);
  }
}

function coverageGroup(part) {
  const nl = nlBuyable.has(part);
  const de = deBuyable.has(part);
  if (!nl && !de) return 'P0';
  if (nl && !de) return 'P1';
  if (!nl && de) return 'P2';
  return 'BOTH';
}

const rows = [];
for (const [part, entry] of catalogByPart.entries()) {
  if (excludedParts.has(part)) continue;
  const group = coverageGroup(part);
  if (group === 'BOTH') continue;
  const models = [...(modelsByPart.get(part) || [])].sort();
  const popularFamilies = [];
  for (const model of models) {
    const key = model.replace(/\s+/g, '').toUpperCase();
    if (popularRank.has(key)) popularFamilies.push(popularDisplay.get(key));
  }
  const signals = signalsByPart.get(part) || {
    part_clicks: 0, direct_product_clicks: 0, search_link_clicks: 0,
    amazon_search_link_clicks: 0, ebay_search_link_clicks: 0,
    ebay_clicks: 0, other_clicks: 0, last_click_at: null
  };
  const exact = gscExactByPart.get(part) || null;
  const matched = gscMatchedByPart.get(part) || null;
  const familyContexts = models
    .map(model => gscFamilyStats.get(model))
    .filter(Boolean)
    .sort((a, b) => b.impressions - a.impressions || a.model_family.localeCompare(b.model_family));
  const familyContext = familyContexts[0] || null;
  const partName = entry.part_name_normalized || entry.part_name || '';
  const partTypes = detectPartTypes([entry.part_name_normalized, entry.part_name, entry.part_name_de].filter(Boolean).join(' | '));
  const gscCategory = exact ? 'A' : (matched ? 'B' : (familyContext ? 'C' : null));
  const gscImpressions = exact ? exact.impressions : (matched ? matched.impressions : (familyContext ? familyContext.impressions : null));
  const gscClicks = exact ? exact.clicks : (matched ? matched.clicks : (familyContext ? familyContext.clicks : null));
  const gscQueries = exact ? exact.queries : (matched ? matched.queries : (familyContext ? familyContext.queries : []));
  const p3 = signals.search_link_clicks >= 2;
  const p4 = Boolean(gscCategory);
  rows.push({
    part_number: part,
    part_number_display: entry.part_number_display || part,
    part_name: entry.part_name || null,
    part_description: partName || entry.part_name || null,
    compatible_models: models,
    model_families: models,
    popular_machine_families: popularFamilies,
    part_category: partTypes.length > 0 ? partTypeLabel(partTypes[0]) : 'OVERIG',
    recognized_part_types: partTypes,
    gsc_category: gscCategory,
    gsc_impressions: gscImpressions,
    gsc_clicks: gscClicks,
    gsc_queries: gscQueries,
    gsc_model_context: familyContext ? {
      model_family: familyContext.model_family,
      impressions: familyContext.impressions,
      clicks: familyContext.clicks,
      queries: familyContext.queries.slice(0, 10),
      attribution: 'FAMILY_LEVEL_ONLY_NOT_PER_PART'
    } : null,
    first_party_signals: {
      ...signals,
      source: 'FIRST_PARTY_AFFILIATE_CLICK_AND_SAFE_SEARCH_EVENTS'
    },
    current_buy_coverage: {
      group,
      nl_buyable: nlBuyable.has(part),
      de_buyable: deBuyable.has(part),
      snapshot_generated_at: snapshot.generatedAt || null
    },
    missing_delivery_countries: group === 'P0' ? ['NL', 'DE'] : (group === 'P1' ? ['DE'] : ['NL']),
    signal_flags: { P3_repeated_search_clicks: p3, P4_gsc_demand: p4 },
    technical_info: {
      has_name: Boolean(entry.part_name),
      has_german_name: Boolean(entry.part_name_de),
      has_multiple_sources: Number(entry.source_count || 0) >= 2,
      source_count: Number(entry.source_count || 0),
      score: [Boolean(entry.part_name), Boolean(entry.part_name_de), Number(entry.source_count || 0) >= 2].filter(Boolean).length
    }
  });
}

const popularOrder = part => {
  const ranks = part.popular_machine_families.map(name => popularRank.get(name.replace(/\s+/g, '').toUpperCase())).filter(Number.isFinite);
  return ranks.length > 0 ? Math.min(...ranks) : 999;
};
const sortSignals = (a, b) => {
  const search = b.first_party_signals.search_link_clicks - a.first_party_signals.search_link_clicks;
  if (search !== 0) return search;
  const gscValue = (Number(b.gsc_impressions) || 0) - (Number(a.gsc_impressions) || 0);
  if (gscValue !== 0) return gscValue;
  const pop = popularOrder(a) - popularOrder(b);
  if (pop !== 0) return pop;
  const clicks = b.first_party_signals.part_clicks - a.first_party_signals.part_clicks;
  if (clicks !== 0) return clicks;
  const tech = (b.technical_info?.score || 0) - (a.technical_info?.score || 0);
  if (tech !== 0) return tech;
  return a.part_number.localeCompare(b.part_number);
};
const byGroup = { P0: [], P1: [], P2: [] };
for (const row of rows) byGroup[row.current_buy_coverage.group].push(row);
for (const list of Object.values(byGroup)) list.sort(sortSignals);

// 60% P0 / 30% P1 / 10% P2 target. Every currently DE-only part was already
// researched in Phase 121-124, so P2 eligible is 0 (or below 75). The shortfall
// is distributed over P0 and P1 in the same 60:30 ratio (2:1).
const p2Quota = Math.min(byGroup.P2.length, 75);
const shortfall = Math.max(0, 75 - p2Quota);
const p0Quota = Math.min(byGroup.P0.length, 450 + Math.round(shortfall * 2 / 3));
const p1Quota = Math.min(byGroup.P1.length, 225 + (shortfall - Math.round(shortfall * 2 / 3)));
const quotaByGroup = { P0: p0Quota, P1: p1Quota, P2: p2Quota };
const selected = [];
for (const group of ['P0', 'P1', 'P2']) {
  selected.push(...byGroup[group].slice(0, quotaByGroup[group]));
}
const ranked = selected.map((row, index) => ({
  rank: index + 1,
  ...row,
  phase125_priority: row.current_buy_coverage.group,
  phase125_priority_label: {
    P0: 'P0 — In geen van beide landen koopbaar',
    P1: 'P1 — Wel NL, niet DE',
    P2: 'P2 — Wel DE, niet NL'
  }[row.current_buy_coverage.group],
  secondary_priority: row.signal_flags.P3_repeated_search_clicks ? 'P3' : (row.signal_flags.P4_gsc_demand ? 'P4' : null)
}));

const workstock = {
  schema_version: 'phase125-commercial-workstock-v1',
  phase: '125',
  generated_at: new Date().toISOString(),
  buyable_snapshot: {
    generated_at: snapshot.generatedAt || null,
    unique_parts_with_buy_link: snapshot.unique_parts_count ?? null,
    nl_unique_parts: nlBuyable.size,
    de_unique_parts: deBuyable.size,
    production_commit: version.commit || null,
    source: `${BASE}/api/database-monitor/buyable-parts.json`
  },
  exclusions: {
    phase121_to_phase124_parts: excludedParts.size,
    by_phase: excludedByPhase,
    already_buyable_both_countries_excluded: catalogPartSet.size - rows.length - excludedParts.size,
    canonical_parts: catalogPartSet.size
  },
  priority: {
    P0: 'In geen van beide landen koopbaar (hoogste prioriteit)',
    P1: 'Wel NL, niet DE',
    P2: 'Wel DE, niet NL',
    P3: 'Herhaalde werkelijke zoeklinkklikken (secundair signaal)',
    P4: 'Relevante GSC-modellen (secundair signaal)'
  },
  summary: {
    workstock_target: TARGET_WORKSTOCK,
    workstock_count: ranked.length,
    groups_selected: {
      P0: ranked.filter(row => row.phase125_priority === 'P0').length,
      P1: ranked.filter(row => row.phase125_priority === 'P1').length,
      P2: ranked.filter(row => row.phase125_priority === 'P2').length
    },
    eligible_parts: {
      P0: byGroup.P0.length,
      P1: byGroup.P1.length,
      P2: byGroup.P2.length
    },
    selected_with_P3_repeated_clicks: ranked.filter(row => row.signal_flags.P3_repeated_search_clicks).length,
    selected_with_P4_gsc: ranked.filter(row => row.signal_flags.P4_gsc_demand).length
  },
  candidates: ranked
};
writeJson(path.join(outDir, 'commercial_workstock.json'), workstock);
writeJson(path.join(outDir, 'phase125_workstock_candidates.json'), {
  schema_version: 'phase125-workstock-candidates-v1',
  phase: '125',
  generated_at: workstock.generated_at,
  candidates: ranked
});

// 5. Reuse stored NEEDS_EVIDENCE candidates offline, only for selected parts.
const needsDoc = readJson(path.join(projectRoot, 'data', 'affiliate', 'needs_evidence_candidates.json'), { items: {} });
const storedByPart = new Map();
for (const stored of Object.values(needsDoc.items || {})) {
  const part = norm(stored.part_number);
  if (!part) continue;
  if (!storedByPart.has(part)) storedByPart.set(part, []);
  storedByPart.get(part).push(stored);
}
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
const rankedByPart = new Map(ranked.map(row => [row.part_number, row]));
const storedCandidates = [];
const offlineOffers = [];
for (const row of ranked) {
  const part = row.part_number;
  for (const stored of storedByPart.get(part) || []) {
    const raw = stored.raw_item || {};
    const itemId = raw.item_id || stored.listing_id;
    const detail = itemId ? evidenceRegistry.get(itemId) : null;
    const item = detail ? { ...raw, item_detail: detail } : raw;
    const knownPart = {
      part_number: part,
      description: `${row.part_description || ''} ${row.part_name || ''}`.trim(),
      category: row.part_category || '',
      models: Array.isArray(row.compatible_models) ? row.compatible_models : []
    };
    const classification = offlineEngine.classifyPart(part, [knownPart]);
    const verdict = offlineEngine.evaluateOffer(item, part, classification, { evaluateBothMarkets: true });
    const offer = verdict.decision === 'ACCEPT' ? verdict.offer : null;
    const candidate = {
      part_number: part,
      marketplace: String(stored.marketplace || raw.marketplace || '').toUpperCase(),
      item_id: itemId,
      title: raw.title || stored.title || '',
      mpn: raw.mpn || stored.evidence?.mpn || '',
      brand: raw.brand || stored.evidence?.brand || '',
      seller_name: raw.seller_name || '',
      price: raw.price?.value ?? stored.evidence?.price ?? null,
      currency: raw.price?.currency || stored.evidence?.currency || 'EUR',
      decision: verdict.decision,
      active_status: verdict.decision === 'ACCEPT'
        ? 'READY_FOR_IMPORT'
        : (verdict.decision === 'REJECT' ? 'REJECTED' : 'NEEDS_EVIDENCE'),
      first_blocking_step: verdict.first_blocking_step || null,
      reason_codes: verdict.reason_codes || [],
      evidence_gaps: verdict.evidence_gaps || [],
      match_type: verdict.match_type || null,
      product_identity_proof: {
        match_type: verdict.match_type || null,
        mpn: raw.mpn || '',
        brand: raw.brand || '',
        status: REGISTERED_MATCH_TYPES.has(verdict.match_type) && verdict.decision === 'ACCEPT' ? 'PROVEN' : 'NEEDS_EVIDENCE',
        product_evidence: offer?.evidence?.product || null
      },
      shipping_nl_decision: offer?.shipping_nl_decision || verdict.shipping?.shipping_nl_decision || stored.evidence?.shipping_status || (raw.shipping_evidence?.confirmed === true ? 'SHIPS_TO_NL_CONFIRMED' : 'SHIPPING_UNKNOWN'),
      shipping_de_decision: offer?.shipping_de_decision || verdict.shipping?.shipping_de_decision || ((raw.shipping_evidence_de?.delivery_country === 'DE' && raw.shipping_evidence_de?.confirmed === true) ? 'SHIPS_TO_DE_CONFIRMED' : 'SHIPPING_UNKNOWN'),
      shipping_nl_evidence: offer?.shipping_nl_evidence || raw.shipping_evidence || null,
      shipping_de_evidence: offer?.shipping_de_evidence || raw.shipping_evidence_de || null,
      ships_to_nl: offer?.ships_to_nl === true || raw.shipping_evidence?.confirmed === true,
      ships_to_de: offer?.ships_to_de === true,
      affiliate_url: offer?.affiliate_url || raw.affiliate_url || null,
      detail_source: detail ? 'EBAY_EVIDENCE_REGISTRY_REUSE' : 'STORED_CANDIDATE_RAW_ITEM',
      stored_original_evidence_at: stored.original_evidence_at || null,
      source: 'PHASE125_OFFLINE_STORED_CANDIDATE',
      commercial_priority: { group: row.phase125_priority, rank: row.rank }
    };
    storedCandidates.push(candidate);
    if (verdict.decision === 'ACCEPT' && offer) {
      offlineOffers.push({
        ...offer,
        part_number: part,
        marketplace: candidate.marketplace,
        marketplaceId: candidate.marketplace,
        decision: 'ACCEPT',
        status: 'ACTIVE',
        match_type: verdict.match_type,
        source: 'PHASE125_OFFLINE_STORED_CANDIDATE',
        commercial_priority: { group: row.phase125_priority, rank: row.rank }
      });
    }
  }
}
const offlineRecoveredParts = [...new Set(offlineOffers.map(row => norm(row.part_number)))];
const runStorePath = path.join(liveDir, 'run_store.json');
let offlineStoreWrite = { applied: false, reason: 'NO_OFFLINE_ACCEPT' };
if (offlineOffers.length > 0) {
  offlineStoreWrite = saveEbayOfferStoreStreaming(runStorePath, offlineOffers, { campaignId: CAMPAIGN });
}
const offlineStoreSummary = loadEbayStoreSummary(runStorePath, { includeRows: false });
const offlineRecovery = {
  schema_version: 'phase125-offline-recovery-v1',
  phase: '125',
  generated_at: new Date().toISOString(),
  network_calls: 0,
  recovered: offlineOffers.map(row => ({
    part_number: norm(row.part_number),
    marketplace: row.marketplace,
    item_id: row.item_id,
    title: row.title || '',
    match_type: row.match_type,
    brand: row.brand || '',
    seller_name: row.seller_name || '',
    ships_to_nl: row.ships_to_nl === true,
    ships_to_de: row.ships_to_de === true,
    shipping_nl_decision: row.shipping_nl_decision || null,
    shipping_de_decision: row.shipping_de_decision || null
  })),
  run_store_write: offlineStoreWrite,
  run_store: { path: path.relative(projectRoot, runStorePath), active: offlineStoreSummary.active, active_parts: offlineStoreSummary.activeParts.size }
};
writeJson(path.join(outDir, 'offline_recovery.json'), offlineRecovery);
const reviewReevaluation = {
  schema_version: 'phase125-review-reevaluation-v1',
  phase: '125',
  generated_at: new Date().toISOString(),
  network_calls: 0,
  registry_reuse_count: storedCandidates.filter(row => row.detail_source === 'EBAY_EVIDENCE_REGISTRY_REUSE').length,
  workstock_stored_candidates: {
    parts_with_candidates: new Set(storedCandidates.map(row => row.part_number)).size,
    candidates_evaluated: storedCandidates.length,
    decisions: storedCandidates.reduce((acc, row) => { acc[row.decision] = (acc[row.decision] || 0) + 1; return acc; }, {}),
    accepted_candidates: storedCandidates.filter(row => row.decision === 'ACCEPT').map(row => ({
      part_number: row.part_number,
      marketplace: row.marketplace,
      item_id: row.item_id,
      match_type: row.match_type,
      shipping_nl_decision: row.shipping_nl_decision,
      shipping_de_decision: row.shipping_de_decision
    })),
    per_candidate: storedCandidates
  }
};
writeJson(path.join(outDir, 'review_reevaluation.json'), reviewReevaluation);

// 6. Preserve the separate review/recovery stock without re-evaluation.
const reviewRecovery123 = readJson(path.join(projectRoot, 'output', 'phase123', 'review_recovery.json'), {});
const phase124LiveDirs = path.join(projectRoot, 'output', 'phase124', 'live', 'batches');
let phase124LiveReviewCandidates = 0;
let phase124LiveRejectedCandidates = 0;
const phase124ReviewByPart = new Map();
if (fs.existsSync(phase124LiveDirs)) {
  for (const file of fs.readdirSync(phase124LiveDirs).filter(name => name.endsWith('.json'))) {
    const doc = readJson(path.join(phase124LiveDirs, file), {});
    for (const partResult of (doc.part_results || [])) {
      const part = norm(partResult.part_number);
      for (const review of (partResult.review_candidates || [])) {
        phase124LiveReviewCandidates += 1;
        if (part) phase124ReviewByPart.set(part, (phase124ReviewByPart.get(part) || 0) + 1);
      }
      phase124LiveRejectedCandidates += (partResult.rejected || 0);
    }
  }
}
const recoveryStock = {
  schema_version: 'phase125-recovery-stock-v1',
  phase: '125',
  generated_at: new Date().toISOString(),
  note: 'Existing REVIEW / NEEDS_EVIDENCE candidates were not re-evaluated. Only stored candidates on the new selected workstock were evaluated offline (0 API calls).',
  phase123_review_recovery: {
    decisions: reviewRecovery123.decision_counts || null,
    candidates: Array.isArray(reviewRecovery123.per_candidate) ? reviewRecovery123.per_candidate.length : null
  },
  phase124_live_review_candidates: phase124LiveReviewCandidates,
  phase124_live_review_parts: phase124ReviewByPart.size,
  phase124_live_rejected_candidates: phase124LiveRejectedCandidates,
  stored_needs_evidence_ledger_total: Object.keys(needsDoc.items || {}).length,
  new_evidence_accepts_on_selected_workstock: offlineOffers.length,
  new_evidence_accept_parts: offlineRecoveredParts
};
writeJson(path.join(outDir, 'recovery_stock.json'), recoveryStock);

// 7. Per-part / per-destination checkpoints for live acquisition.
function targetsForGroup(group) {
  if (group === 'P1') {
    return [
      { marketplace: 'EBAY_NL', deliveryCountry: 'DE' },
      { marketplace: 'EBAY_DE', deliveryCountry: 'DE' }
    ];
  }
  if (group === 'P2') {
    return [
      { marketplace: 'EBAY_NL', deliveryCountry: 'NL' },
      { marketplace: 'EBAY_DE', deliveryCountry: 'NL' }
    ];
  }
  return [
    { marketplace: 'EBAY_NL', deliveryCountry: 'NL' },
    { marketplace: 'EBAY_NL', deliveryCountry: 'DE' },
    { marketplace: 'EBAY_DE', deliveryCountry: 'DE' },
    { marketplace: 'EBAY_DE', deliveryCountry: 'NL' }
  ];
}
const offlineRecoveredSet = new Set(offlineRecoveredParts);
const liveAllowed = quotaGate.live_search_allowed === true;
const pendingCheckpoints = [];
for (const row of ranked) {
  const part = row.part_number;
  if (offlineRecoveredSet.has(part)) continue;
  const plan = buildQueryPlan(part, { maxQueries: 1 });
  const targets = targetsForGroup(row.phase125_priority);
  const marketplaces = {};
  for (const target of targets) {
    const ledgerKey = `${target.marketplace}:${target.deliveryCountry}`;
    marketplaces[ledgerKey] = {
      planned_queries: plan.map(query => ({ query, status: 'OPEN', attempts: 0 })),
      answered_queries: [],
      open_queries: plan.length,
      api_calls: 0,
      raw_results: 0,
      client_passed: 0,
      client_rejected: 0,
      client_rejection_reasons: {},
      rejected_items: [],
      items_seen: 0,
      errors: [],
      last_error: null,
      last_attempt_at: null
    };
  }
  const now = new Date().toISOString();
  const checkpoint = {
    part_number: part,
    phase125_group: row.phase125_priority,
    phase125_priority_label: row.phase125_priority_label,
    phase125_rank: row.rank,
    current_buy_coverage: row.current_buy_coverage,
    missing_delivery_countries: row.missing_delivery_countries,
    planned_at: now,
    plan,
    marketplaces,
    candidates: { active: [], review: [], rejected: [] },
    complete: false,
    decision: null,
    mode: 'exact',
    status: liveAllowed ? 'PENDING_LIVE' : 'PENDING_QUOTA',
    quota_remaining_at_plan: quotaRemaining,
    quota_reset: quotaBefore.search_quota?.reset || null,
    note: liveAllowed
      ? 'Phase 125 preflight checkpoint ready for live acquisition; existing eBay infrastructure only.'
      : 'Quota at or below safety reserve; checkpoint saved for later resumption.',
    updated_at: now
  };
  writeJson(path.join(checkpointDir, `${part}.json`), checkpoint);
  pendingCheckpoints.push(part);
}

const checkpointIndex = {
  schema_version: 'phase125-checkpoint-index-v1',
  phase: '125',
  generated_at: new Date().toISOString(),
  selected_parts: ranked.length,
  offline_recovered_parts: offlineRecoveredParts,
  pending_live_checkpoints: pendingCheckpoints.length,
  pending_live_parts: pendingCheckpoints,
  checkpoint_dir: 'output/phase125/checkpoints',
  live_checkpoint_dir: 'output/phase125/live/checkpoints'
};
writeJson(path.join(outDir, 'checkpoint_index.json'), checkpointIndex);

const workstockSummary = {
  schema_version: 'phase125-workstock-summary-v1',
  phase: '125',
  generated_at: new Date().toISOString(),
  production_commit: version.commit || null,
  snapshot_generated_at: snapshot.generatedAt || null,
  baseline: coverageBaseline.strict_measured,
  quota_gate: quotaGate,
  exclusions: workstock.exclusions,
  summary: workstock.summary,
  offline_recovery: {
    stored_candidates_evaluated: storedCandidates.length,
    parts_with_stored_candidates: reviewReevaluation.workstock_stored_candidates.parts_with_candidates,
    decisions: reviewReevaluation.workstock_stored_candidates.decisions,
    recovered_offers: offlineOffers.length,
    recovered_parts: offlineRecoveredParts.length,
    recovered_part_numbers: offlineRecoveredParts
  },
  pending_live_checkpoints: pendingCheckpoints.length,
  pending_live_by_group: pendingCheckpoints.reduce((acc, part) => {
    const row = rankedByPart.get(part);
    const key = row?.phase125_priority || 'UNKNOWN';
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {})
};
writeJson(path.join(outDir, 'workstock_summary.json'), workstockSummary);

console.log(JSON.stringify({
  production_commit: version.commit || null,
  snapshot_generated_at: snapshot.generatedAt || null,
  baseline: coverageBaseline.strict_measured,
  quota: quotaGate,
  exclusions: workstock.exclusions,
  workstock: workstock.summary,
  offline_recovery: workstockSummary.offline_recovery,
  pending_live_checkpoints: pendingCheckpoints.length,
  pending_live_by_group: workstockSummary.pending_live_by_group
}, null, 2));
