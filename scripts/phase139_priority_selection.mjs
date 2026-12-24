#!/usr/bin/env node
/**
 * scripts/phase139_priority_selection.mjs
 *
 * Phase 139 — GSC-priority re-check selection (no network calls).
 *
 * The 319 GSC top-500 parts without a production buy link were all searched on
 * 2026-12-20 with the formatted OEM number on both marketplaces and both
 * delivery countries. Of those, 156 are proven conflicts (REJECT), 107 have no
 * listing and 56 have REVIEW candidates with missing listing-bound evidence.
 * This script selects the REVIEW and NO_LISTING_FOUND parts for one fresh live
 * re-check of the same proven exact query plan (new listings only), using the
 * existing resumable search and immutable new checkpoints. Proven conflicts
 * and previously completed evidence are not re-searched.
 *
 * Output: output/phase139/gsc_selection.json + output/phase139/gsc_checkpoints/
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { buildQueryPlan, createPartLedger } from '../src/affiliate/EbayPlannedSearch.js';

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const eq = args.find(a => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
};

const ANALYSIS_PATH = path.resolve(projectRoot, argValue('analysis', 'output/phase139/gsc_workstock_analysis.json'));
const BUYABLE_PATH = path.resolve(projectRoot, argValue('buyable', 'output/phase139/buyable_before.json'));
const GSC_PRIORITY_PATH = path.resolve(projectRoot, argValue('priority', 'output/phase119/gsc_priority.json'));
const CHECKPOINT_DIR = path.resolve(projectRoot, argValue('checkpoints', 'output/phase139/gsc_checkpoints'));
const OUT_PATH = path.resolve(projectRoot, argValue('out', 'output/phase139/gsc_selection.json'));
const DECISIONS = new Set(String(argValue('decisions', 'REVIEW,NO_LISTING_FOUND'))
  .split(',').map(v => v.trim().toUpperCase()).filter(Boolean));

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

const analysis = readJson(ANALYSIS_PATH);
if (!analysis || !Array.isArray(analysis.parts)) throw new Error('Phase 139 GSC analysis missing.');
const buyable = readJson(BUYABLE_PATH, { buyable_part_numbers: [] });
const priority = readJson(GSC_PRIORITY_PATH, { candidates: [] });
const buyableSet = new Set((buyable.buyable_part_numbers || []).map(norm).filter(Boolean));
const priorityByPart = new Map((priority.candidates || []).map(row => [norm(row.part_number), row]));

const targets = [
  { marketplace: 'EBAY_NL', deliveryCountry: 'NL', ledgerKey: 'EBAY_NL:NL' },
  { marketplace: 'EBAY_NL', deliveryCountry: 'DE', ledgerKey: 'EBAY_NL:DE' },
  { marketplace: 'EBAY_DE', deliveryCountry: 'DE', ledgerKey: 'EBAY_DE:DE' },
  { marketplace: 'EBAY_DE', deliveryCountry: 'NL', ledgerKey: 'EBAY_DE:NL' }
];

const selected = [];
const skipped = { already_buyable: 0, decision_not_selected: 0, missing_checkpoint: 0 };
fs.mkdirSync(CHECKPOINT_DIR, { recursive: true });

for (const row of analysis.parts) {
  const part = norm(row.part_number);
  if (!part) continue;
  if (buyableSet.has(part)) {
    skipped.already_buyable += 1;
    continue;
  }
  const decision = String(row.checkpoint?.decision || '').toUpperCase();
  if (!DECISIONS.has(decision)) {
    skipped.decision_not_selected += 1;
    continue;
  }
  const prio = priorityByPart.get(part) || {};
  const models = [...new Set([
    ...(Array.isArray(prio.models) ? prio.models : []),
    ...(Array.isArray(prio.model_families) ? prio.model_families : []),
    ...(Array.isArray(row.model_families) ? row.model_families : [])
  ].filter(Boolean))];
  const description = [row.part_name, row.part_name_normalized].filter(Boolean).join(' ');
  const rationale = `GSC top-500 demand without a production buy link (rank ${row.rank}, ${row.impressions} impressions); fresh new-listing re-check after previous ${decision}`;
  selected.push({
    part_number: part,
    part_name: row.part_name || null,
    part_name_normalized: row.part_name_normalized || null,
    gsc_rank: row.rank,
    gsc_impressions: row.impressions,
    gsc_clicks: row.clicks,
    gsc_average_position: prio.average_position ?? null,
    gsc_queries: prio.gsc_queries ?? null,
    model_families: Array.isArray(row.model_families) ? row.model_families : [],
    models,
    priority_band: 'A',
    focus_model: null,
    commercial_relevance: prio.commercial_relevance ?? null,
    rationale,
    previous_checkpoint: row.checkpoint ? {
      dir: row.checkpoint.dir,
      decision: row.checkpoint.decision,
      updated_at: row.checkpoint.updated_at,
      plans: row.checkpoint.plans
    } : null,
    checkpoint_parts: { description, category: '', models }
  });

  const checkpointPath = path.join(CHECKPOINT_DIR, `${part}.json`);
  if (!fs.existsSync(checkpointPath)) {
    const plan = buildQueryPlan(part, { maxQueries: 1 });
    const ledger = createPartLedger(part, { targets, plan });
    const checkpoint = {
      ...ledger,
      phase130_rank: row.rank,
      phase130_impressions: row.impressions,
      phase130_clicks: row.clicks,
      phase130_priority_band: 'A',
      phase130_focus_model: null,
      phase130_rationale: rationale,
      phase130_selected_at: new Date().toISOString(),
      phase139_gsc_recheck: true,
      phase139_previous_decision: decision,
      status: 'PLANNED_PHASE139',
      complete: false,
      decision: null
    };
    writeJson(checkpointPath, checkpoint);
  }
}

selected.sort((a, b) => Number(a.gsc_rank || 0) - Number(b.gsc_rank || 0));
const output = {
  schema_version: 'phase139-gsc-priority-selection-v1',
  phase: '139',
  generated_at: new Date().toISOString(),
  inputs: {
    analysis: path.relative(projectRoot, ANALYSIS_PATH),
    buyable: path.relative(projectRoot, BUYABLE_PATH),
    priority: path.relative(projectRoot, GSC_PRIORITY_PATH)
  },
  selection_policy: 'GSC top-500 parts without a production buy link whose prior checkpoint is REVIEW or NO_LISTING_FOUND; exact formatted OEM number on both marketplaces and both delivery countries; immutable new checkpoints; REJECT conflicts excluded.',
  decisions_selected: [...DECISIONS],
  selected_count: selected.length,
  skipped,
  checkpoint_dir: path.relative(projectRoot, CHECKPOINT_DIR),
  checkpoint_files_count: fs.readdirSync(CHECKPOINT_DIR).filter(name => name.endsWith('.json')).length,
  selected
};
writeJson(OUT_PATH, output);
console.log(JSON.stringify({
  out: path.relative(projectRoot, OUT_PATH),
  selected_count: output.selected_count,
  skipped: output.skipped,
  checkpoint_dir: output.checkpoint_dir,
  checkpoint_files_count: output.checkpoint_files_count
}, null, 2));
