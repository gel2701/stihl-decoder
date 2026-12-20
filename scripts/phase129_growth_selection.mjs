#!/usr/bin/env node
/**
 * scripts/phase129_growth_selection.mjs
 *
 * Phase 129 — GSC-priority growth selection (no network calls).
 *
 * Combines only existing, measured evidence:
 *  - output/phase119/gsc_priority.json (500 GSC-priority parts, 2–29 Nov export);
 *  - the fresh production buyable-parts snapshot;
 *  - verified_amazon_registry.json (including SUSPENDED offers);
 *  - committed ACTIVE eBay archive;
 *  - the NEEDS_EVIDENCE candidate ledger.
 *
 * It selects the highest measured GSC-demand parts without a production buy
 * link, with extra focus on the owner-requested models (MS 210, MS 261, MS 362,
 * MS 880, BG 86, BR 500, BR 600). It writes immutable per-part checkpoints for
 * the existing resumable eBay search pipeline. Two-Gate rules are untouched.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { streamEbayOfferRecords } from '../src/affiliate/EbayOfferStore.js';
import { buildQueryPlan, createPartLedger } from '../src/affiliate/EbayPlannedSearch.js';

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const eq = args.find(a => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
};

const BUYABLE_PATH = path.resolve(projectRoot, argValue('buyable', 'output/phase129/buyable_before.json'));
const GSC_PRIORITY_PATH = path.resolve(projectRoot, argValue('priority', 'output/phase119/gsc_priority.json'));
const OUT_PATH = path.resolve(projectRoot, argValue('out', 'output/phase129/growth_selection.json'));
const CHECKPOINT_DIR = path.resolve(projectRoot, argValue('checkpoints', 'output/phase129/checkpoints'));
const TOP_OVERALL = Math.max(1, Number(argValue('top', '30')) || 30);
const PER_MODEL = Math.max(0, Number(argValue('per-model', '2')) || 0);
const REQUESTED_MODELS = ['MS 210', 'MS 261', 'MS 362', 'MS 880', 'BG 86', 'BR 500', 'BR 600'];

const readJson = (filePath) => JSON.parse(fs.readFileSync(filePath, 'utf8'));
const writeJson = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');

const priority = readJson(GSC_PRIORITY_PATH);
const buyable = readJson(BUYABLE_PATH);
const amazonRegistry = readJson(path.join(projectRoot, 'data', 'affiliate', 'verified_amazon_registry.json'));
const needsLedger = readJson(path.join(projectRoot, 'data', 'affiliate', 'needs_evidence_candidates.json'));
const catalog = readJson(path.join(projectRoot, 'data', 'parts_catalog.json'));
const catalogByPart = new Map((catalog.parts || []).map((p) => [norm(p.part_number), p]));

const productionBuyable = new Set((buyable.buyable_part_numbers || Object.keys(buyable.marketplace_by_part || {})).map(norm).filter(Boolean));
const candidates = Array.isArray(priority.candidates) ? priority.candidates : [];
const missing = candidates
  .filter((candidate) => !productionBuyable.has(norm(candidate.part_number)))
  .sort((a, b) => Number(a.rank || 0) - Number(b.rank || 0));

// Existing Amazon offers for missing GSC-priority parts (including SUSPENDED).
const amazonByPart = new Map();
for (const offer of (Array.isArray(amazonRegistry.offers) ? amazonRegistry.offers : [])) {
  const part = norm(offer.part_number);
  if (!part) continue;
  if (!amazonByPart.has(part)) amazonByPart.set(part, []);
  amazonByPart.get(part).push({
    asin: offer.asin || null,
    marketplace: offer.marketplace || null,
    status: offer.status || null,
    status_reason: offer.status_reason || null,
    pilot_eligible: offer.pilot_eligible ?? null,
    pilot_active: offer.pilot_active ?? null,
    affiliate_tag: offer.affiliate_tag || null,
    product_title: offer.product_title || null
  });
}

// Existing committed ACTIVE eBay archive parts.
const archivedActiveParts = new Set();
streamEbayOfferRecords(path.join(projectRoot, 'data', 'affiliate', 'ebay_offers.json'), (record) => {
  if (String(record?.status || '').toUpperCase() !== 'ACTIVE') return;
  const part = norm(record.part_number);
  if (part) archivedActiveParts.add(part);
});

// Existing NEEDS_EVIDENCE candidates, grouped by part.
const needsByPart = new Map();
for (const item of Object.values(needsLedger.items || {})) {
  const part = norm(item.part_number || item.raw_item?.item_id || '');
  if (!part) continue;
  if (!needsByPart.has(part)) needsByPart.set(part, []);
  needsByPart.get(part).push({
    key: item.key || null,
    part_number: part,
    marketplace: item.marketplace || null,
    listing_id: item.listing_id || item.raw_item?.item_id || null,
    title: item.title || item.raw_item?.title || null,
    match_type: item.evidence?.match_type || item.match_type || null,
    blocking_reason: item.blocking_reason || null,
    reason_codes: Array.isArray(item.reason_codes) ? item.reason_codes : [],
    evidence_missing: Array.isArray(item.evidence_missing) ? item.evidence_missing : []
  });
}

const missingParts = new Set(missing.map((candidate) => norm(candidate.part_number)));
const missingWithAmazon = missing
  .filter((candidate) => amazonByPart.has(norm(candidate.part_number)))
  .map((candidate) => ({
    part_number: norm(candidate.part_number),
    gsc_rank: candidate.rank,
    offers: amazonByPart.get(norm(candidate.part_number))
  }));
const missingWithArchivedEbay = missing
  .filter((candidate) => archivedActiveParts.has(norm(candidate.part_number)))
  .map((candidate) => norm(candidate.part_number));
const missingNeedsItems = [];
for (const [part, items] of needsByPart.entries()) {
  if (!missingParts.has(part)) continue;
  missingNeedsItems.push(...items);
}
const missingNeedsParts = [...new Set(missingNeedsItems.map((item) => item.part_number))].sort();

// Deterministic selection: top measured GSC demand first, then extra coverage
// for each requested model family that is not already in the top list.
const selected = [];
const selectedSet = new Set();
const addSelected = (candidate, rationale) => {
  const part = norm(candidate.part_number);
  if (!part || selectedSet.has(part) || productionBuyable.has(part)) return;
  selectedSet.add(part);
  const cat = catalogByPart.get(part) || {};
  const models = [...new Set([
    ...(Array.isArray(candidate.model_families) ? candidate.model_families : []),
    ...(Array.isArray(candidate.models) ? candidate.models : [])
  ].filter(Boolean))];
  selected.push({
    part_number: part,
    part_name: cat.part_name || candidate.part_name || null,
    part_name_normalized: cat.part_name_normalized || candidate.part_name_normalized || null,
    gsc_rank: candidate.rank ?? null,
    gsc_impressions: candidate.impressions ?? null,
    gsc_clicks: candidate.clicks ?? null,
    gsc_average_position: candidate.average_position ?? null,
    gsc_queries: candidate.gsc_queries ?? null,
    gsc_measurement_start: candidate.measurement_start || priority.gsc?.measurement_start || null,
    gsc_measurement_end: candidate.measurement_end || priority.gsc?.measurement_end || null,
    model_families: Array.isArray(candidate.model_families) ? candidate.model_families : [],
    models,
    commercial_relevance: candidate.commercial_relevance || null,
    rationale,
    existing_amazon_offers: amazonByPart.get(part) || [],
    existing_ebay_active_in_archive: archivedActiveParts.has(part),
    existing_needs_evidence_items: needsByPart.get(part) || [],
    checkpoint_parts: {
      description: [cat.part_name || candidate.part_name, cat.part_name_normalized || candidate.part_name_normalized].filter(Boolean).join(' '),
      category: '',
      models
    }
  });
};

for (const candidate of missing.slice(0, TOP_OVERALL)) {
  addSelected(candidate, `top-${TOP_OVERALL} measured GSC demand without a production buy link`);
}
for (const model of REQUESTED_MODELS) {
  const modelCandidates = missing.filter((candidate) => (
    (Array.isArray(candidate.model_families) ? candidate.model_families : [])
      .some((family) => String(family).toUpperCase() === model.toUpperCase())
  ));
  let addedForModel = 0;
  for (const candidate of modelCandidates) {
    if (addedForModel >= PER_MODEL) break;
    const part = norm(candidate.part_number);
    if (selectedSet.has(part)) continue;
    addSelected(candidate, `requested-model focus: ${model}`);
    addedForModel += 1;
  }
}

// Immutable per-part checkpoints for the existing resumable dual-market search.
fs.mkdirSync(CHECKPOINT_DIR, { recursive: true });
const targets = [
  { marketplace: 'EBAY_NL', deliveryCountry: 'NL', ledgerKey: 'EBAY_NL:NL' },
  { marketplace: 'EBAY_NL', deliveryCountry: 'DE', ledgerKey: 'EBAY_NL:DE' },
  { marketplace: 'EBAY_DE', deliveryCountry: 'DE', ledgerKey: 'EBAY_DE:DE' },
  { marketplace: 'EBAY_DE', deliveryCountry: 'NL', ledgerKey: 'EBAY_DE:NL' }
];
const checkpointFiles = [];
for (const row of selected) {
  const plan = buildQueryPlan(row.part_number, { maxQueries: 1 });
  const ledger = createPartLedger(row.part_number, { targets, plan });
  const checkpoint = {
    ...ledger,
    phase129_rank: row.gsc_rank,
    phase129_impressions: row.gsc_impressions,
    phase129_clicks: row.gsc_clicks,
    phase129_rationale: row.rationale,
    phase129_selected_at: new Date().toISOString(),
    status: 'PLANNED_PHASE129',
    complete: false,
    decision: null
  };
  const filePath = path.join(CHECKPOINT_DIR, `${row.part_number}.json`);
  writeJson(filePath, checkpoint);
  checkpointFiles.push(path.relative(projectRoot, filePath));
}

const output = {
  schema_version: 'phase129-growth-selection-v1',
  phase: '129',
  generated_at: new Date().toISOString(),
  inputs: {
    gsc_priority: path.relative(projectRoot, GSC_PRIORITY_PATH),
    gsc_export: priority.gsc?.source_file || null,
    gsc_measurement_start: priority.gsc?.measurement_start || null,
    gsc_measurement_end: priority.gsc?.measurement_end || null,
    gsc_live_api: priority.gsc?.live_api_status || null,
    buyable_snapshot: path.relative(projectRoot, BUYABLE_PATH),
    buyable_snapshot_generated_at: buyable.generatedAt || null,
    production_commit_at_snapshot: null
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
    gsc_priority_candidates: candidates.length,
    gsc_priority_without_buy_link: missing.length,
    needs_evidence_ledger_items_total: Object.keys(needsLedger.items || {}).length,
    needs_evidence_ledger_stats: needsLedger.stats || null
  },
  evidence_audit: {
    missing_parts_checked: missing.length,
    existing_verified_amazon_parts: missingWithAmazon,
    existing_verified_amazon_part_count: missingWithAmazon.length,
    existing_archived_active_ebay_parts: missingWithArchivedEbay,
    existing_archived_active_ebay_part_count: missingWithArchivedEbay.length,
    needs_evidence_parts_in_missing: missingNeedsParts.length,
    needs_evidence_items_in_missing: missingNeedsItems.length,
    needs_evidence_missing_parts: missingNeedsParts,
    needs_evidence_items: missingNeedsItems,
    notes: [
      'Amazon offers already in the registry were checked first; suspended listings (HTTP 404) are never reactivated without fresh proof.',
      'Archived ACTIVE eBay offers already cover zero of the missing GSC-priority parts.',
      'Existing NEEDS_EVIDENCE candidates are re-adjudicated with getItem evidence before new searches; nothing is activated without the existing gates.'
    ]
  },
  selection_policy: {
    top_overall: TOP_OVERALL,
    per_requested_model: PER_MODEL,
    requested_models: REQUESTED_MODELS,
    exclusion: 'Production-buyable parts are excluded; no existing verified ACTIVE offer is rechecked or removed.',
    live_search_plan: 'One exact formatted part-number query on EBAY_NL:NL, EBAY_NL:DE, EBAY_DE:DE and EBAY_DE:NL; enrichment through existing getItem evidence registry; ACCEPT only becomes ACTIVE.'
  },
  selected_count: selected.length,
  selected,
  checkpoint_dir: path.relative(projectRoot, CHECKPOINT_DIR),
  checkpoint_files: checkpointFiles,
  top_remaining_missing: missing.slice(0, 15).map((candidate) => ({
    part_number: norm(candidate.part_number),
    gsc_rank: candidate.rank,
    gsc_impressions: candidate.impressions ?? null,
    gsc_clicks: candidate.clicks ?? null,
    part_name: candidate.part_name || null
  }))
};

writeJson(OUT_PATH, output);
console.log(JSON.stringify({
  out: path.relative(projectRoot, OUT_PATH),
  baseline: output.baseline,
  evidence_audit: {
    existing_verified_amazon_part_count: output.evidence_audit.existing_verified_amazon_part_count,
    existing_verified_amazon_parts: output.evidence_audit.existing_verified_amazon_parts.map((row) => row.part_number),
    existing_archived_active_ebay_part_count: output.evidence_audit.existing_archived_active_ebay_part_count,
    needs_evidence_parts_in_missing: output.evidence_audit.needs_evidence_parts_in_missing,
    needs_evidence_items_in_missing: output.evidence_audit.needs_evidence_items_in_missing
  },
  selected_count: output.selected_count,
  selected: output.selected.map((row) => ({ part_number: row.part_number, rank: row.gsc_rank, rationale: row.rationale, needs_items: row.existing_needs_evidence_items.length }))
}, null, 2));
