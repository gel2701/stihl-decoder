#!/usr/bin/env node
/**
 * scripts/phase132_growth_selection.mjs
 *
 * Phase 132 — resumable high-volume growth selection (no network calls).
 *
 * Priority A: any remaining uninvestigated GSC top-500 part without a buy link
 * (Phase 132 verifies that all current 319 already have completed checkpoints;
 * existing checkpoints are excluded so no valid result is re-searched).
 * Priority D: uninvestigated non-buyable parts for the requested models
 * (MS 210, MS 261, MS 362, MS 440, MS 461, MS 500i, MS 660, MS 880,
 * BG 86, BR 500, BR 600, FS 240, FS 460), favouring named maintenance and wear
 * parts with a catalog description and cross-model fitment coverage. Existing
 * checkpoints from Phases 129–131 are excluded.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { buildQueryPlan, createPartLedger } from '../src/affiliate/EbayPlannedSearch.js';

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const eq = args.find(a => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
};

const BUYABLE_PATH = path.resolve(projectRoot, argValue('buyable', 'output/phase132/buyable_before.json'));
const GSC_PRIORITY_PATH = path.resolve(projectRoot, argValue('priority', 'output/phase119/gsc_priority.json'));
const OUT_PATH = path.resolve(projectRoot, argValue('out', 'output/phase132/growth_selection.json'));
const CHECKPOINT_DIR = path.resolve(projectRoot, argValue('checkpoints', 'output/phase132/checkpoints'));
const PHASE129_LIVE_DIR = path.resolve(projectRoot, argValue('phase129-checkpoints', 'output/phase129/live_checkpoints'));
const PHASE130_LIVE_DIR = path.resolve(projectRoot, argValue('phase130-checkpoints', 'output/phase130/live_checkpoints'));
const PHASE130_SOURCE_DIR = path.resolve(projectRoot, argValue('phase130-source-checkpoints', 'output/phase130/checkpoints'));
const PHASE131_LIVE_DIR = path.resolve(projectRoot, argValue('phase131-checkpoints', 'output/phase131/live_checkpoints'));
const PHASE132_LIVE_DIR = path.join(projectRoot, 'output', 'phase132', 'live_checkpoints');
// Phase 138: additional checkpoint directories whose parts already have a
// valid investigation result and must never be re-searched.
const EXTRA_CHECKPOINT_DIRS = String(argValue('extra-checkpoints', ''))
  .split(',').map(value => value.trim()).filter(Boolean)
  .map(value => path.resolve(projectRoot, value));
const MAX_D = Math.max(0, Number(argValue('max-d', '700')) || 700);
const PER_MODEL = Math.max(0, Number(argValue('per-model', '70')) || 70);
const CORE_REQUESTED_MODELS = ['ms_210', 'ms_261', 'ms_362', 'ms_440', 'ms_461', 'ms_500i', 'ms_660', 'ms_880', 'bg_86', 'br_500', 'br_600', 'fs_240', 'fs_460'];
const extraModelsArg = argValue('extra-models', '');
const EXTRA_MODELS = extraModelsArg
  ? String(extraModelsArg).split(',').map(value => value.trim().toLowerCase()).filter(Boolean)
  : [];
const REQUESTED_MODELS = [...new Set([...CORE_REQUESTED_MODELS, ...EXTRA_MODELS])];
const TARGET_PARTS = Math.max(1, Number(argValue('target', '1000')) || 1000);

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

const priority = readJson(GSC_PRIORITY_PATH);
const buyable = readJson(BUYABLE_PATH);
const catalog = readJson(path.join(projectRoot, 'data', 'parts_catalog.json'), { parts: [] });
const catalogByPart = new Map((catalog.parts || []).map(row => [norm(row.part_number), row]));
const productionBuyable = new Set((buyable.buyable_part_numbers || Object.keys(buyable.marketplace_by_part || {})).map(norm).filter(Boolean));
const gscCandidates = Array.isArray(priority?.candidates) ? priority.candidates : [];
if (!buyable || productionBuyable.size === 0) throw new Error('Fresh production buyable snapshot missing or empty.');
if (gscCandidates.length === 0) throw new Error('GSC priority candidates missing.');

const completedParts = new Set();
for (const dir of [PHASE129_LIVE_DIR, PHASE130_LIVE_DIR]) {
  if (!fs.existsSync(dir)) continue;
  for (const fileName of fs.readdirSync(dir)) {
    if (!fileName.endsWith('.json')) continue;
    const checkpoint = readJson(path.join(dir, fileName));
    if (checkpoint?.complete === true) completedParts.add(norm(checkpoint.part_number || fileName.replace(/\.json$/, '')));
  }
}
// Existing open Phase 130 checkpoints are also not selected again; the acquisition
// runner resumes them from the same checkpoint directory.
const existingPhase130 = new Set();
if (fs.existsSync(PHASE130_LIVE_DIR)) {
  for (const fileName of fs.readdirSync(PHASE130_LIVE_DIR)) {
    if (fileName.endsWith('.json')) existingPhase130.add(norm(fileName.replace(/\.json$/, '')));
  }
}
const existingPhase129Complete = new Set();
if (fs.existsSync(PHASE129_LIVE_DIR)) {
  for (const fileName of fs.readdirSync(PHASE129_LIVE_DIR)) {
    if (!fileName.endsWith('.json')) continue;
    const checkpoint = readJson(path.join(PHASE129_LIVE_DIR, fileName));
    if (checkpoint?.complete === true) existingPhase129Complete.add(norm(fileName.replace(/\.json$/, '')));
  }
}

// Existing Phase 130 source checkpoints and Phase 130–131 live checkpoints
// already contain a valid investigation result (completed or resumable open).
const existingAnyCheckpoint = new Set([...existingPhase129Complete, ...existingPhase130]);
for (const dir of [PHASE130_SOURCE_DIR, PHASE131_LIVE_DIR, PHASE132_LIVE_DIR, ...EXTRA_CHECKPOINT_DIRS]) {
  if (!fs.existsSync(dir)) continue;
  for (const fileName of fs.readdirSync(dir)) {
    if (fileName.endsWith('.json')) existingAnyCheckpoint.add(norm(fileName.replace(/\.json$/, '')));
  }
}

const selected = [];
const selectedSet = new Set();
const addSelected = (row) => {
  const part = norm(row.part_number);
  if (!part || selectedSet.has(part) || productionBuyable.has(part)) return false;
  selectedSet.add(part);
  const cat = catalogByPart.get(part) || {};
  const models = [...new Set((Array.isArray(row.models) ? row.models : []).filter(Boolean))];
  selected.push({
    part_number: part,
    part_name: cat.part_name || row.part_name || null,
    part_name_normalized: cat.part_name_normalized || row.part_name_normalized || null,
    gsc_rank: row.gsc_rank ?? null,
    gsc_impressions: row.gsc_impressions ?? null,
    gsc_clicks: row.gsc_clicks ?? null,
    gsc_average_position: row.gsc_average_position ?? null,
    gsc_queries: row.gsc_queries ?? null,
    model_families: row.model_families || [],
    models,
    priority_band: row.priority_band,
    focus_model: row.focus_model || null,
    commercial_relevance: row.commercial_relevance || null,
    rationale: row.rationale,
    checkpoint_parts: {
      description: [cat.part_name || row.part_name, cat.part_name_normalized || row.part_name_normalized].filter(Boolean).join(' '),
      category: '',
      models
    }
  });
  return true;
};

// Priority A: every remaining uninvestigated GSC top-500 part without a buy link.
const gscMissing = gscCandidates
  .filter(candidate => !productionBuyable.has(norm(candidate.part_number)))
  .filter(candidate => !existingAnyCheckpoint.has(norm(candidate.part_number)))
  .sort((a, b) => Number(a.rank || 0) - Number(b.rank || 0));
let priorityACount = 0;
for (const candidate of gscMissing) {
  const added = addSelected({
    ...candidate,
    gsc_rank: candidate.rank ?? candidate.gsc_rank ?? null,
    gsc_impressions: candidate.impressions ?? candidate.gsc_impressions ?? null,
    gsc_clicks: candidate.clicks ?? candidate.gsc_clicks ?? null,
    gsc_average_position: candidate.average_position ?? candidate.gsc_average_position ?? null,
    gsc_queries: candidate.gsc_queries ?? null,
    model_families: [...new Set([...(candidate.model_families || []), ...(candidate.models || [])])],
    models: [...new Set([...(candidate.model_families || []), ...(candidate.models || [])])],
    priority_band: 'A',
    rationale: `GSC top-500 demand without a production buy link (rank ${candidate.rank ?? '?'}, ${candidate.impressions ?? 0} impressions)`
  });
  if (added) priorityACount += 1;
}

// Priority D: model fitments outside the GSC top 500, including requested models.
const byModel = new Map(REQUESTED_MODELS.map(model => [model, new Set()]));
const partModels = new Map();
const allModelCounts = new Map();
const fitmentMeta = readJson(path.join(projectRoot, 'data', 'model_part_fitments.json'));
if (fitmentMeta && Array.isArray(fitmentMeta.shard_files)) {
  for (const shardFile of fitmentMeta.shard_files) {
    const shardPath = path.join(projectRoot, 'data', shardFile);
    if (!fs.existsSync(shardPath)) continue;
    const text = zlib.gunzipSync(fs.readFileSync(shardPath)).toString('utf8');
    for (const line of text.split('\n')) {
      if (!line) continue;
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        continue;
      }
      const part = norm(row.part_number);
      const model = String(row.canonical_model_id || '').toLowerCase();
      if (!part || !model) continue;
      if (!partModels.has(part)) partModels.set(part, new Set());
      partModels.get(part).add(model);
      allModelCounts.set(model, (allModelCounts.get(model) || 0) + 1);
      if (byModel.has(model)) byModel.get(model).add(part);
    }
  }
}

const wearPattern = /filter|bougie|spark|kette|chain|ketting|vergaser|carbur|starter|oil|olie|membrane|membraan|dichtung|gasket|seal|ring|riem|belt|naald|needle|klep|valve|zuiger|piston|cylinder|cilinder|krukas|crankshaft|bumper|guard|schiene|bar\b/i;
const priorityDUsedForModel = new Map();
let priorityDCount = 0;
for (const model of REQUESTED_MODELS) {
  const parts = [...(byModel.get(model) || [])]
    .filter(part => !productionBuyable.has(part))
    .filter(part => !selectedSet.has(part))
    .filter(part => !existingAnyCheckpoint.has(part))
    .filter(part => !existingPhase130.has(part))
    .map(part => {
      const cat = catalogByPart.get(part) || {};
      const name = `${cat.part_name || ''} ${cat.part_name_normalized || ''}`.trim();
      return {
        part,
        cat,
        name,
        hasCatalog: Boolean(name),
        wear: wearPattern.test(name),
        crossModels: (partModels.get(part) || new Set()).size,
        otherRequestedModels: [...(partModels.get(part) || [])].filter(m => m !== model)
      };
    })
    .sort((a, b) => (
      Number(b.hasCatalog) - Number(a.hasCatalog)
      || Number(b.wear) - Number(a.wear)
      || b.crossModels - a.crossModels
      || a.part.localeCompare(b.part)
    ));
  let addedForModel = 0;
  for (const row of parts) {
    if (priorityDCount >= MAX_D) break;
    if (addedForModel >= PER_MODEL) break;
    if (selectedSet.has(row.part)) continue;
    const added = addSelected({
      part_number: row.part,
      part_name: row.cat.part_name || null,
      part_name_normalized: row.cat.part_name_normalized || null,
      models: [...new Set([model, ...row.otherRequestedModels])],
      priority_band: 'D',
      focus_model: model,
      rationale: `Requested-model fitment focus ${model.toUpperCase()}${row.wear ? '; maintenance/wear part' : ''}${row.crossModels > 1 ? `; fits ${row.crossModels} requested models` : ''}`
    });
    if (added) {
      priorityDCount += 1;
      addedForModel += 1;
      priorityDUsedForModel.set(model, (priorityDUsedForModel.get(model) || 0) + 1);
    }
  }
}

// Priority D expansion: when the requested models have fewer than the queue
// target uninvestigated fitments, extend to other STIHL model fitments. Wear
// and maintenance parts with cross-model fitment are ranked first.
let priorityDFallbackCount = 0;
if (selected.length < TARGET_PARTS) {
  const fallbackParts = [];
  for (const [part, modelSet] of partModels) {
    if (productionBuyable.has(part) || existingAnyCheckpoint.has(part) || selectedSet.has(part)) continue;
    const cat = catalogByPart.get(part) || {};
    const name = `${cat.part_name || ''} ${cat.part_name_normalized || ''}`.trim();
    if (!name) continue;
    const models = [...modelSet].sort((a, b) => (allModelCounts.get(b) || 0) - (allModelCounts.get(a) || 0) || a.localeCompare(b));
    fallbackParts.push({ part, cat, models, wear: wearPattern.test(name), crossModels: models.length });
  }
  fallbackParts.sort((a, b) => (
    Number(b.wear) - Number(a.wear)
    || b.crossModels - a.crossModels
    || a.part.localeCompare(b.part)
  ));
  for (const row of fallbackParts) {
    if (selected.length >= TARGET_PARTS) break;
    const models = row.models.slice(0, 12);
    const focus = models[0] || null;
    const added = addSelected({
      part_number: row.part,
      part_name: row.cat.part_name || null,
      part_name_normalized: row.cat.part_name_normalized || null,
      models,
      priority_band: 'D',
      focus_model: focus,
      rationale: `Phase 132 expanded STIHL model-fitment queue${focus ? ` (${focus.toUpperCase()})` : ''}${row.wear ? '; maintenance/wear part' : ''}${row.crossModels > 1 ? `; fits ${row.crossModels} STIHL models` : ''}`
    });
    if (added) {
      priorityDCount += 1;
      priorityDFallbackCount += 1;
      priorityDUsedForModel.set(focus || 'other', (priorityDUsedForModel.get(focus || 'other') || 0) + 1);
    }
  }
}

// Create immutable search checkpoints for the existing resumable dual-market search.
fs.mkdirSync(CHECKPOINT_DIR, { recursive: true });
const targets = [
  { marketplace: 'EBAY_NL', deliveryCountry: 'NL', ledgerKey: 'EBAY_NL:NL' },
  { marketplace: 'EBAY_NL', deliveryCountry: 'DE', ledgerKey: 'EBAY_NL:DE' },
  { marketplace: 'EBAY_DE', deliveryCountry: 'DE', ledgerKey: 'EBAY_DE:DE' },
  { marketplace: 'EBAY_DE', deliveryCountry: 'NL', ledgerKey: 'EBAY_DE:NL' }
];
const checkpointFiles = [];
for (const row of selected) {
  const filePath = path.join(CHECKPOINT_DIR, `${row.part_number}.json`);
  if (fs.existsSync(filePath)) {
    checkpointFiles.push(path.relative(projectRoot, filePath));
    continue;
  }
  const plan = buildQueryPlan(row.part_number, { maxQueries: 1 });
  const ledger = createPartLedger(row.part_number, { targets, plan });
  const checkpoint = {
    ...ledger,
    phase130_rank: row.gsc_rank,
    phase130_impressions: row.gsc_impressions,
    phase130_clicks: row.gsc_clicks,
    phase130_priority_band: row.priority_band,
    phase130_focus_model: row.focus_model,
    phase130_rationale: row.rationale,
    phase130_selected_at: new Date().toISOString(),
    phase132_rank: row.gsc_rank,
    phase132_priority_band: row.priority_band,
    status: 'PLANNED_PHASE132',
    complete: false,
    decision: null
  };
  writeJson(filePath, checkpoint);
  checkpointFiles.push(path.relative(projectRoot, filePath));
}

const output = {
  schema_version: 'phase132-growth-selection-v1',
  phase: '132',
  generated_at: new Date().toISOString(),
  inputs: {
    gsc_priority: path.relative(projectRoot, GSC_PRIORITY_PATH),
    gsc_measurement_start: priority?.gsc?.measurement_start || null,
    gsc_measurement_end: priority?.gsc?.measurement_end || null,
    buyable_snapshot: path.relative(projectRoot, BUYABLE_PATH),
    buyable_snapshot_generated_at: buyable.generatedAt || null,
    phase129_completed_excluded: existingPhase129Complete.size,
    phase130_existing_excluded: existingPhase130.size,
    all_existing_checkpoints_excluded: existingAnyCheckpoint.size,
    model_fitments_shards: Array.isArray(fitmentMeta?.shard_files) ? fitmentMeta.shard_files.length : 0
  },
  baseline: {
    active_offers_total: buyable.active_offers_total ?? null,
    amazon_active_offers: buyable.amazon_active_offers_count ?? null,
    ebay_active_offers: buyable.ebay_active_offers_count ?? null,
    unique_buyable_parts: productionBuyable.size,
    nl_unique_parts: buyable.nl_unique_parts_count ?? null,
    de_unique_parts: buyable.de_unique_parts_count ?? null,
    both_markets_parts: buyable.both_markets_parts_count ?? null,
    nl_only_parts: buyable.nl_only_parts_count ?? null,
    de_only_parts: buyable.de_only_parts_count ?? null,
    gsc_priority_candidates: gscCandidates.length,
    gsc_priority_without_buy_link: gscCandidates.filter(c => !productionBuyable.has(norm(c.part_number))).length
  },
  selection_policy: {
    priority_a: 'All remaining uninvestigated GSC top-500 parts without a production buy link.',
    priority_d_max: MAX_D,
    priority_d_per_model: PER_MODEL,
    priority_d_target_parts: TARGET_PARTS,
    requested_models: CORE_REQUESTED_MODELS,
    extra_models: EXTRA_MODELS,
    exclusion: 'Production-buyable parts and existing Phase 129–131 checkpoints are excluded. No ACTIVE offer is rechecked or removed.',
    live_search_plan: 'One exact formatted part-number query on EBAY_NL:NL, EBAY_NL:DE, EBAY_DE:DE and EBAY_DE:NL; enrichment through the existing getItem evidence registry; ACCEPT only becomes ACTIVE through the existing importer.'
  },
  selected_count: selected.length,
  priority_a_count: priorityACount,
  priority_d_count: priorityDCount,
  priority_d_requested_models_count: priorityDCount - priorityDFallbackCount,
  priority_d_fallback_count: priorityDFallbackCount,
  priority_d_by_model: Object.fromEntries(priorityDUsedForModel),
  selected,
  checkpoint_dir: path.relative(projectRoot, CHECKPOINT_DIR),
  checkpoint_files_count: checkpointFiles.length
};
writeJson(OUT_PATH, output);
console.log(JSON.stringify({
  out: path.relative(projectRoot, OUT_PATH),
  baseline: output.baseline,
  selected_count: output.selected_count,
  priority_a_count: output.priority_a_count,
  priority_d_count: output.priority_d_count,
  priority_d_requested_models_count: output.priority_d_requested_models_count,
  priority_d_fallback_count: output.priority_d_fallback_count,
  priority_d_top_models: Object.entries(output.priority_d_by_model).sort((a, b) => b[1] - a[1]).slice(0, 12),
  sample_d: selected.filter(r => r.priority_band === 'D').slice(0, 5).map(r => ({ part: r.part_number, model: r.focus_model, name: r.part_name }))
}, null, 2));
