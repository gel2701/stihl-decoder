#!/usr/bin/env node
/**
 * scripts/phase137_demand_priority.mjs
 *
 * Read-only Phase 137 report: combines the existing affiliate worklist
 * (needs_evidence_candidates.json) with the measured, consent-gated User
 * Demand signal from the existing analytics summary. It does not add a queue,
 * does not call a marketplace and does not change any offer.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { normalizeDemandScoreMap, userDemandScoreBoost } from '../src/affiliate/UserDemandSignal.js';

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const eq = args.find(a => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
};

const BASE_URL = String(argValue('base', 'https://www.stihldecoder.nl')).replace(/\/+$/, '');
const OUT_PATH = path.resolve(projectRoot, argValue('out', 'output/phase137/demand_priority_report.json'));
const TOP = Math.max(1, Math.min(200, Number(argValue('top', '25')) || 25));

function readJson(filePath, fallback) {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return fallback; }
}

const candidatesDoc = readJson(path.join(projectRoot, 'data', 'affiliate', 'needs_evidence_candidates.json'), null);
if (!candidatesDoc || typeof candidatesDoc.items !== 'object') {
  console.error('needs_evidence_candidates.json is missing or invalid.');
  process.exit(2);
}

const items = Object.values(candidatesDoc.items || {});
const openItems = items.filter((item) => item?.recovery?.status === 'OPEN');
const recoveredItems = items.filter((item) => item?.recovery?.status !== 'OPEN' && item?.recovery?.status !== 'REJECTED' && item?.recovery?.status !== undefined);
const rejectedItems = items.filter((item) => item?.recovery?.status === 'REJECTED');

const byMarketplace = {};
const openByPart = new Map();
for (const item of openItems) {
  const mkt = item.marketplace || 'UNKNOWN';
  byMarketplace[mkt] = (byMarketplace[mkt] || 0) + 1;
  const part = String(item.part_number || '').trim();
  if (!/^\d{11}$/.test(part)) continue;
  if (!openByPart.has(part)) {
    openByPart.set(part, { part_number: part, open_items: 0, marketplaces: [], models: [] });
  }
  const entry = openByPart.get(part);
  entry.open_items += 1;
  if (item.marketplace && !entry.marketplaces.includes(item.marketplace)) entry.marketplaces.push(item.marketplace);
  for (const model of Array.isArray(item.model_compatibility) ? item.model_compatibility : []) {
    if (model && !entry.models.includes(model)) entry.models.push(model);
  }
}

let demandSummary = null;
let demandFetchError = null;
try {
  const res = await fetch(`${BASE_URL}/api/database-monitor/analytics-summary.json`, {
    headers: { Accept: 'application/json', 'User-Agent': 'stihldecoder-phase137-report/1.0' }
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  demandSummary = await res.json();
} catch (error) {
  demandFetchError = String(error?.message || error);
}

const demandIntel = demandSummary?.user_demand_intelligence || null;
const demandMap = normalizeDemandScoreMap(demandIntel?.by_part || demandIntel?.signals || []);
const boosted = [];
for (const entry of openByPart.values()) {
  const score = Math.max(0, Number(demandMap.get(entry.part_number)) || 0);
  boosted.push({
    ...entry,
    user_demand_score: score,
    demand_boost: userDemandScoreBoost(demandMap, entry.part_number),
    existing_state: 'NEEDS_EVIDENCE'
  });
}
boosted.sort((a, b) => b.demand_boost - a.demand_boost
  || b.user_demand_score - a.user_demand_score
  || b.open_items - a.open_items
  || a.part_number.localeCompare(b.part_number));

const demandParts = new Set(demandMap.keys());
const intersection = boosted.filter((entry) => demandParts.has(entry.part_number));

const report = {
  schema_version: 'phase137-demand-priority-v1',
  generated_at: new Date().toISOString(),
  base_url: BASE_URL,
  existing_worklist: {
    source: 'data/affiliate/needs_evidence_candidates.json',
    total_items: items.length,
    open_needs_evidence_items: openItems.length,
    recovered_or_evidence_present_items: recoveredItems.length,
    rejected_items: rejectedItems.length,
    open_unique_parts: openByPart.size,
    open_by_marketplace: byMarketplace,
    state_mapping: {
      OPEN: 'NEEDS_EVIDENCE',
      REJECTED: 'REJECTED',
      other: 'existing evidence state preserved (never downgraded)'
    }
  },
  user_demand: {
    status: demandIntel?.status || (demandFetchError ? 'NOT_OBSERVABLE' : 'NO_PRODUCTION_DEMAND_YET'),
    fetch_error: demandFetchError,
    totals: demandIntel?.totals || null,
    demand_parts: demandParts.size,
    open_worklist_parts_with_demand: intersection.length
  },
  prioritized_existing_candidates: boosted.slice(0, TOP),
  policy: {
    separate_queue_created: false,
    demand_source: 'consent-gated analytics_events; is_test and bot/automation excluded; deduped per day/action/part/model/market',
    activation_rules: 'unchanged Two-Gate, production admission and marketplace caps; missing evidence stays NEEDS_EVIDENCE',
    live_calls_made_by_this_script: 0
  }
};

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
fs.writeFileSync(OUT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({
  out: OUT_PATH,
  open_needs_evidence: openItems.length,
  open_unique_parts: openByPart.size,
  demand_status: report.user_demand.status,
  demand_parts: demandParts.size,
  demand_overlap: intersection.length
}));
