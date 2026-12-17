#!/usr/bin/env node
/**
 * scripts/phase122_build_workstock.mjs
 *
 * Phase 122 — new commercial workstock (max 500 parts) for eBay first buy-link
 * expansion, wave 2. Reuses existing measured signals only:
 *  - current production buyable snapshot (parts with a direct buy link excluded)
 *  - Phase 121 completed parts (excluded; never searched again)
 *  - first-party affiliate/search-link clicks (affiliate_overview.json)
 *  - GSC A/B/C demand categories (phase120 gsc_demand_categories.json)
 *  - existing NEEDS_EVIDENCE candidates (reuse first)
 *  - catalog + fitments for concrete popular-machine parts
 *
 * No new scoring engine: the order is the explicit Phase 122 priority
 * A (repeated search-link clicks) -> B (exact part-number demand) ->
 * C (popular machines) -> D (other measured commercial potential).
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { detectPartTypes, partTypeLabel } from '../src/seo/PartTypeLexicon.js';

const outDir = path.join(projectRoot, 'output', 'phase122');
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

// 1. Live production baseline (public, zero-PII snapshot).
const snapshotResponse = await fetch('https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json');
if (!snapshotResponse.ok) throw new Error(`buyable snapshot HTTP ${snapshotResponse.status}`);
const snapshot = await snapshotResponse.json();
writeJson(path.join(outDir, 'buyable_before.json'), snapshot);
const buyable = new Set((snapshot.buyable_part_numbers || []).map(norm).filter(Boolean));

const phase121 = readJson(path.join(projectRoot, 'output', 'phase121', 'phase121_results.json'));
const phase121Parts = new Set((phase121.parts || []).map(row => norm(row.part_number)).filter(Boolean));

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

const needsDoc = readJson(path.join(projectRoot, 'data', 'affiliate', 'needs_evidence_candidates.json'));
const needsByPart = new Map();
for (const item of Object.values(needsDoc.items || {})) {
  const part = norm(item.part_number);
  if (!part) continue;
  if (!needsByPart.has(part)) needsByPart.set(part, []);
  needsByPart.get(part).push(item);
}

// 2. Fitments: concrete model relations for popular-machine priority.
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
    if (!part || !catalogByPart.has(part) || buyable.has(part) || phase121Parts.has(part)) continue;
    const baseId = String(row.canonical_model_id || '').split('_').slice(0, 2).join('_');
    const modelName = modelNameById.get(baseId);
    if (!modelName) continue;
    if (!modelsByPart.has(part)) modelsByPart.set(part, new Set());
    modelsByPart.get(part).add(modelName);
  }
}

// 3. Candidate rows for every eligible part (catalog, no buy link, not Phase 121).
const rows = [];
for (const [part, entry] of catalogByPart.entries()) {
  if (buyable.has(part) || phase121Parts.has(part)) continue;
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
  const needsItems = needsByPart.get(part) || [];
  const partName = entry.part_name_normalized || entry.part_name || '';
  const partTypes = detectPartTypes([entry.part_name_normalized, entry.part_name, entry.part_name_de].filter(Boolean).join(' | '));
  const gscCategory = exact ? 'A' : (matched ? 'B' : (familyContext ? 'C' : null));
  const gscImpressions = exact ? exact.impressions : (matched ? matched.impressions : (familyContext ? familyContext.impressions : null));
  const gscClicks = exact ? exact.clicks : (matched ? matched.clicks : (familyContext ? familyContext.clicks : null));
  const gscQueries = exact ? exact.queries : (matched ? matched.queries : (familyContext ? familyContext.queries : []));

  let category;
  if (signals.search_link_clicks >= 2) category = 'A';
  else if (exact) category = 'B';
  else if (popularFamilies.length > 0) category = 'C';
  else category = 'D';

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
    existing_needs_evidence_count: needsItems.length,
    existing_needs_evidence_items: needsItems.slice(0, 10).map(item => ({
      item_id: item.listing_id || item.raw_item?.item_id || null,
      marketplace: item.marketplace || null,
      blocking_reason: item.blocking_reason || null,
      title: item.title || ''
    })),
    phase122_category: category,
    phase122_category_label: {
      A: 'A — Herhaalde werkelijke zoeklinkklikken',
      B: 'B — Exacte onderdeelnummervraag',
      C: 'C — Concrete onderdelen voor populaire machines',
      D: 'D — Overige onderdelen met commercieel potentieel'
    }[category],
    current_buy_coverage: {
      has_direct_buy_link: false,
      snapshot_generated_at: snapshot.generatedAt || null,
      source: 'output/phase122/buyable_before.json (productie /api/database-monitor/buyable-parts.json)'
    },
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
const categoryOrder = { A: 0, B: 1, C: 2, D: 3 };
rows.sort((a, b) => {
  const cat = (categoryOrder[a.phase122_category] ?? 9) - (categoryOrder[b.phase122_category] ?? 9);
  if (cat !== 0) return cat;
  if (a.phase122_category === 'C') {
    const pop = popularOrder(a) - popularOrder(b);
    if (pop !== 0) return pop;
  }
  const needs = b.existing_needs_evidence_count - a.existing_needs_evidence_count;
  if (needs !== 0) return needs;
  const search = b.first_party_signals.search_link_clicks - a.first_party_signals.search_link_clicks;
  if (search !== 0) return search;
  const gscImpr = (Number(b.gsc_impressions) || 0) - (Number(a.gsc_impressions) || 0);
  if (gscImpr !== 0) return gscImpr;
  const clicks = b.first_party_signals.part_clicks - a.first_party_signals.part_clicks;
  if (clicks !== 0) return clicks;
  const tech = (b.technical_info?.score || 0) - (a.technical_info?.score || 0);
  if (tech !== 0) return tech;
  return a.part_number.localeCompare(b.part_number);
});

const selected = rows.slice(0, 500).map((row, index) => ({ rank: index + 1, ...row }));
const counts = { A: 0, B: 0, C: 0, D: 0 };
for (const row of selected) counts[row.phase122_category] += 1;

const workstock = {
  schema_version: 'phase122-commercial-workstock-v1',
  phase: '122',
  generated_at: new Date().toISOString(),
  buyable_snapshot: {
    generated_at: snapshot.generatedAt || null,
    unique_parts_with_buy_link: buyable.size,
    source: 'https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json'
  },
  exclusions: {
    phase121_completed_parts: phase121Parts.size,
    buyable_parts: buyable.size,
    canonical_parts: catalog.length
  },
  priority: {
    A: 'Herhaalde werkelijke zoeklinkklikken (search_link_clicks >= 2)',
    B: 'Exacte onderdeelnummervraag (GSC categorie A)',
    C: 'Concrete onderdelen voor populaire machines (fitments)',
    D: 'Overige onderdelen met gemeten commercieel potentieel'
  },
  summary: {
    workstock_limit: 500,
    workstock_count: selected.length,
    categories: counts,
    eligible_parts_without_buy_link: rows.length,
    popular_machine_parts_available: rows.filter(row => row.phase122_category === 'C').length,
    parts_with_existing_needs_evidence: selected.filter(row => row.existing_needs_evidence_count > 0).length,
    parts_with_search_link_clicks: selected.filter(row => row.first_party_signals.search_link_clicks > 0).length,
    parts_with_gsc_family_context: selected.filter(row => row.gsc_model_context).length
  },
  candidates: selected
};
writeJson(path.join(outDir, 'commercial_workstock.json'), workstock);
writeJson(path.join(outDir, 'phase122_workstock_candidates.json'), {
  schema_version: 'phase122-workstock-candidates-v1',
  phase: '122',
  generated_at: workstock.generated_at,
  candidates: selected
});

console.log(JSON.stringify({
  outputs: ['output/phase122/commercial_workstock.json', 'output/phase122/phase122_workstock_candidates.json'],
  summary: workstock.summary,
  top_10: selected.slice(0, 10).map(row => ({
    rank: row.rank,
    part_number: row.part_number,
    category: row.phase122_category,
    popular: row.popular_machine_families,
    search_clicks: row.first_party_signals.search_link_clicks,
    needs_evidence: row.existing_needs_evidence_count,
    gsc: row.gsc_category
  }))
}, null, 2));
