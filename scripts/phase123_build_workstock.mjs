#!/usr/bin/env node
/**
 * scripts/phase123_build_workstock.mjs
 *
 * Phase 123 — measured NL/DE coverage baseline and Wave 3 workstock.
 *
 * - Fetches the live production buyable-parts snapshot and stores it as
 *   output/phase123/buyable_before.json.
 * - Measures NL and DE coverage separately from delivery_markets_by_part.
 * - Excludes the 750 already researched Phase 121 + Phase 122 parts.
 * - Selects 650 new canonical parts: 500 P0 (no country) + 150 P1 (NL only)
 *   and any P2 (DE only), with P3 (repeated search-link clicks) and P4 (GSC
 *   demand) as secondary ordering signals.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { detectPartTypes, partTypeLabel } from '../src/seo/PartTypeLexicon.js';

const outDir = path.join(projectRoot, 'output', 'phase123');
fs.mkdirSync(outDir, { recursive: true });
const readJson = filePath => JSON.parse(fs.readFileSync(filePath, 'utf8'));
const writeJson = (filePath, value) => fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
const norm = value => String(value || '').replace(/[^0-9]/g, '');

const POPULAR_FAMILIES = [
  'MS 170', 'MS 180', 'MS 200', 'MS 201', 'MS 210', 'MS 250',
  'MS 261', 'MS 362', 'MS 440', 'MS 461', 'FS 90', 'BG 86', 'BR 600'
];
const popularRank = new Map(POPULAR_FAMILIES.map((name, index) => [name.replace(/\s+/g, '').toUpperCase(), index]));
const popularDisplay = new Map(POPULAR_FAMILIES.map(name => [name.replace(/\s+/g, '').toUpperCase(), name]));

// 1. Live production baseline.
const snapshotResponse = await fetch('https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json');
if (!snapshotResponse.ok) throw new Error(`buyable snapshot HTTP ${snapshotResponse.status}`);
const snapshot = await snapshotResponse.json();
writeJson(path.join(outDir, 'buyable_before.json'), snapshot);

const buyable = new Set((snapshot.buyable_part_numbers || []).map(norm).filter(Boolean));
const deliveryMarkets = snapshot.delivery_markets_by_part || {};
const nlBuyable = new Set();
const deBuyable = new Set();
for (const [part, markets] of Object.entries(deliveryMarkets)) {
  const key = norm(part);
  const set = new Set((Array.isArray(markets) ? markets : []).map(value => String(value).toLowerCase()));
  if (set.has('nl')) nlBuyable.add(key);
  if (set.has('de')) deBuyable.add(key);
}
const coverageBaseline = {
  schema_version: 'phase123-coverage-baseline-v1',
  phase: '123',
  measured_at: new Date().toISOString(),
  snapshot_generated_at: snapshot.generatedAt || null,
  source: 'https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json',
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
    amazon_active_parts_count: snapshot.amazon_active_parts_count ?? null
  },
  strict_measured: {
    nl_only_count: 0,
    de_only_count: 0,
    both_count: 0,
    neither_count: 0,
    nl_total: nlBuyable.size,
    de_total: deBuyable.size,
    combined_total: new Set([...nlBuyable, ...deBuyable]).size
  }
};
for (const part of buyable) {
  const nl = nlBuyable.has(part);
  const de = deBuyable.has(part);
  if (nl && de) coverageBaseline.strict_measured.both_count += 1;
  else if (nl) coverageBaseline.strict_measured.nl_only_count += 1;
  else if (de) coverageBaseline.strict_measured.de_only_count += 1;
}
const canonicalCatalog = readJson(path.join(projectRoot, 'data', 'parts_catalog.json')).parts || [];
const catalogPartSet = new Set(canonicalCatalog.map(part => norm(part.part_number)).filter(Boolean));
coverageBaseline.canonical_parts = catalogPartSet.size;
coverageBaseline.strict_measured.neither_count = [...catalogPartSet].filter(part => !nlBuyable.has(part) && !deBuyable.has(part)).length;
coverageBaseline.strict_measured.parts_without_any_buy_link = coverageBaseline.strict_measured.neither_count;
writeJson(path.join(outDir, 'coverage_baseline.json'), coverageBaseline);

// 2. Exclusions: Phase 121 and Phase 122 parts (750 total, never searched again).
const phase121 = readJson(path.join(projectRoot, 'output', 'phase121', 'phase121_results.json'));
const phase122 = readJson(path.join(projectRoot, 'output', 'phase122', 'phase122_results.json'));
const excludedParts = new Set();
for (const row of (phase121.parts || [])) {
  const part = norm(row.part_number);
  if (part) excludedParts.add(part);
}
for (const row of (phase122.parts || [])) {
  const part = norm(row.part_number);
  if (part) excludedParts.add(part);
}

// 3. Existing commercial signals only.
const catalog = readJson(path.join(projectRoot, 'data', 'parts_catalog.json')).parts || [];
const catalogByPart = new Map(catalog.map(part => [norm(part.part_number), part]));

const overview = readJson(path.join(projectRoot, 'output', 'phase120', 'affiliate_overview.json'));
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

const gsc = readJson(path.join(projectRoot, 'output', 'phase120', 'gsc_demand_categories.json'));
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

// 4. Fitments for popular-machine priority.
const database = readJson(path.join(projectRoot, 'data', 'stihl_database.json'));
const modelNameById = new Map();
for (const model of (database.models || [])) {
  const id = String(model.id || '').replace(/^stihl_/, '');
  if (id && model.model_name) modelNameById.set(id, model.model_name);
}
const fitmentsMeta = readJson(path.join(projectRoot, 'data', 'model_part_fitments.json'));
const modelsByPart = new Map();
for (const shardFile of (fitmentsMeta.shard_files || [])) {
  const text = zlib.gunzipSync(fs.readFileSync(path.join(projectRoot, 'data', shardFile))).toString('utf8');
  for (const line of text.split('\n')) {
    if (!line) continue;
    const row = JSON.parse(line);
    const part = norm(row.part_number);
    if (!part || !catalogByPart.has(part) || excludedParts.has(part) || nlBuyable.has(part) && deBuyable.has(part)) continue;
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
  return null;
}

const rows = [];
for (const [part, entry] of catalogByPart.entries()) {
  if (excludedParts.has(part)) continue;
  const group = coverageGroup(part);
  if (!group) continue; // already buyable in both countries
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

const groupOrder = { P0: 0, P1: 1, P2: 2 };
const popularOrder = part => {
  const ranks = part.popular_machine_families.map(name => popularRank.get(name.replace(/\s+/g, '').toUpperCase())).filter(Number.isFinite);
  return ranks.length > 0 ? Math.min(...ranks) : 999;
};
const sortSignals = (a, b) => {
  const search = b.first_party_signals.search_link_clicks - a.first_party_signals.search_link_clicks;
  if (search !== 0) return search;
  const gsc = (Number(b.gsc_impressions) || 0) - (Number(a.gsc_impressions) || 0);
  if (gsc !== 0) return gsc;
  const pop = popularOrder(a) - popularOrder(b);
  if (pop !== 0) return pop;
  const clicks = b.first_party_signals.part_clicks - a.first_party_signals.part_clicks;
  if (clicks !== 0) return clicks;
  const tech = (b.technical_info?.score || 0) - (a.technical_info?.score || 0);
  if (tech !== 0) return tech;
  return a.part_number.localeCompare(b.part_number);
};
for (const list of Object.values(rows.reduce((acc, row) => {
  const key = row.current_buy_coverage.group;
  if (!acc[key]) acc[key] = [];
  acc[key].push(row);
  return acc;
}, {}))) list.sort(sortSignals);

const byGroup = { P0: [], P1: [], P2: [] };
for (const row of rows) byGroup[row.current_buy_coverage.group].push(row);
const quotaByGroup = { P0: 500, P1: 150, P2: 50 };
const selected = [];
for (const group of ['P0', 'P1', 'P2']) {
  selected.push(...byGroup[group].slice(0, quotaByGroup[group]));
}
const ranked = selected.map((row, index) => ({
  rank: index + 1,
  ...row,
  phase123_priority: row.current_buy_coverage.group,
  phase123_priority_label: {
    P0: 'P0 — In geen van beide landen koopbaar',
    P1: 'P1 — Wel NL, niet DE',
    P2: 'P2 — Wel DE, niet NL'
  }[row.current_buy_coverage.group],
  secondary_priority: row.signal_flags.P3_repeated_search_clicks
    ? 'P3'
    : (row.signal_flags.P4_gsc_demand ? 'P4' : null)
}));

const workstock = {
  schema_version: 'phase123-commercial-workstock-v1',
  phase: '123',
  generated_at: new Date().toISOString(),
  buyable_snapshot: {
    generated_at: snapshot.generatedAt || null,
    unique_parts_with_buy_link: buyable.size,
    nl_unique_parts: nlBuyable.size,
    de_unique_parts: deBuyable.size,
    source: 'https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json'
  },
  exclusions: {
    phase121_and_phase122_parts: excludedParts.size,
    phase121_parts: (phase121.parts || []).length,
    phase122_parts: (phase122.parts || []).length,
    already_buyable_both_countries_excluded: [...buyable].filter(part => nlBuyable.has(part) && deBuyable.has(part)).length,
    canonical_parts: catalog.length
  },
  priority: {
    P0: 'In geen van beide landen koopbaar (hoogste prioriteit)',
    P1: 'Wel NL, niet DE',
    P2: 'Wel DE, niet NL',
    P3: 'Herhaalde werkelijke zoeklinkklikken (secundair signaal)',
    P4: 'Relevante GSC-modellen (secundair signaal)'
  },
  summary: {
    workstock_limit: 650,
    workstock_count: ranked.length,
    groups_selected: {
      P0: ranked.filter(row => row.phase123_priority === 'P0').length,
      P1: ranked.filter(row => row.phase123_priority === 'P1').length,
      P2: ranked.filter(row => row.phase123_priority === 'P2').length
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
writeJson(path.join(outDir, 'phase123_workstock_candidates.json'), {
  schema_version: 'phase123-workstock-candidates-v1',
  phase: '123',
  generated_at: workstock.generated_at,
  candidates: ranked
});

console.log(JSON.stringify({
  outputs: ['output/phase123/coverage_baseline.json', 'output/phase123/commercial_workstock.json'],
  baseline: coverageBaseline.strict_measured,
  snapshot_metrics: coverageBaseline.snapshot_metrics,
  summary: workstock.summary,
  top_10: ranked.slice(0, 10).map(row => ({
    rank: row.rank,
    part_number: row.part_number,
    priority: row.phase123_priority,
    secondary: row.secondary_priority,
    search_clicks: row.first_party_signals.search_link_clicks,
    gsc: row.gsc_category
  }))
}, null, 2));
