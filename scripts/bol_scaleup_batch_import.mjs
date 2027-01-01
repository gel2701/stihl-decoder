/**
 * scripts/bol_scaleup_batch_import.mjs
 *
 * Resumable evaluator & additive store merger for the Bol Scale-Up round.
 * Reads:
 *   - output/bol/scaleup_target_plan.json
 *   - output/bol/scaleup_observed_candidates.json (observed Bol public page facts)
 *   - output/bol/scaleup_searched_batches.json (searched targets per batch)
 *   - output/bol/scaleup_prod_baseline_buyable.json
 *
 * Evaluates each candidate with BolOfferVerifier.evaluateBolCandidate(),
 * merges additively into data/affiliate/bol_offers.json via BolOfferStore,
 * and saves cumulative & per-batch progress to output/bol/scaleup_progress.json.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { evaluateBolCandidate, BOL_STATUSES } from '../src/affiliate/BolOfferVerifier.js';
import { loadBolOfferStore, mergeBolOffersIntoStore, saveBolOfferStore } from '../src/affiliate/BolOfferStore.js';
import { getBolOfferStorePath } from '../src/affiliate/AffiliateStoragePaths.js';
import { checkHistoricalMismatch } from '../src/affiliate/HistoricalMismatches.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const PLAN_PATH = path.join(ROOT, 'output/bol/scaleup_target_plan.json');
const CANDIDATES_PATH = path.join(ROOT, 'output/bol/scaleup_observed_candidates.json');
const SEARCHED_PATH = path.join(ROOT, 'output/bol/scaleup_searched_batches.json');
const BUYABLE_PATH = path.join(ROOT, 'output/bol/scaleup_prod_baseline_buyable.json');
const PROGRESS_PATH = path.join(ROOT, 'output/bol/scaleup_progress.json');
const CATALOG_PATH = path.join(ROOT, 'data/parts_catalog.json');

function loadCatalogIndex() {
  const raw = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
  const parts = Array.isArray(raw) ? raw : (raw.parts || Object.values(raw));
  const catalogPartSet = new Set();
  const catalogByPart = new Map();
  for (const row of parts) {
    const pn = PartNormalizer.normalizePartNumber(row.part_number);
    if (!pn) continue;
    catalogPartSet.add(pn);
    catalogByPart.set(pn, row);
  }
  return { catalogPartSet, catalogByPart };
}

function loadBaseline() {
  const bp = JSON.parse(fs.readFileSync(BUYABLE_PATH, 'utf8'));
  const anyBuyable = new Set((bp.buyable_part_numbers || []).map(x => PartNormalizer.normalizePartNumber(x)).filter(Boolean));
  const nlBuyable = new Set();
  for (const [pnRaw, mkts] of Object.entries(bp.delivery_markets_by_part || {})) {
    const pn = PartNormalizer.normalizePartNumber(pnRaw);
    if (pn && Array.isArray(mkts) && mkts.some(m => String(m).toUpperCase() === 'NL')) {
      nlBuyable.add(pn);
    }
  }
  return { anyBuyable, nlBuyable };
}

function main() {
  const plan = JSON.parse(fs.readFileSync(PLAN_PATH, 'utf8'));
  const candidatesRaw = fs.existsSync(CANDIDATES_PATH)
    ? JSON.parse(fs.readFileSync(CANDIDATES_PATH, 'utf8'))
    : { candidates: [] };
  const searchedRaw = fs.existsSync(SEARCHED_PATH)
    ? JSON.parse(fs.readFileSync(SEARCHED_PATH, 'utf8'))
    : { batches: {} };

  const { catalogPartSet, catalogByPart } = loadCatalogIndex();
  const baseline = loadBaseline();
  const storePath = getBolOfferStorePath();
  const initialStore = loadBolOfferStore(storePath);

  const initialActiveIds = new Set(
    (initialStore.offers || [])
      .filter(o => o && o.status === BOL_STATUSES.ACTIVE)
      .map(o => `${PartNormalizer.normalizePartNumber(o.part_number) || 'MODEL_COMPAT'}::${o.bol_product_id}`)
  );
  const initialActiveParts = new Set(
    (initialStore.offers || [])
      .filter(o => o && o.status === BOL_STATUSES.ACTIVE && o.part_number)
      .map(o => PartNormalizer.normalizePartNumber(o.part_number))
      .filter(Boolean)
  );

  // Deduplicate candidates by (normalized part_number || 'MODEL_COMPAT')::bol_product_id
  const dedupMap = new Map();
  for (const c of (candidatesRaw.candidates || [])) {
    if (!c || !c.bol_product_id) continue;
    const pn = PartNormalizer.normalizePartNumber(c.part_number);
    const key = `${pn || 'MODEL_COMPAT'}::${String(c.bol_product_id).trim()}`;
    dedupMap.set(key, { ...c, part_number: pn || null });
  }

  const evaluated = [];
  for (const raw of dedupMap.values()) {
    let record = evaluateBolCandidate(raw, { catalogPartSet, catalogByPart });
    if (raw.part_number) {
      const mismatch = checkHistoricalMismatch({
        partNumber: raw.part_number,
        title: raw.title || '',
        brand: raw.brand || '',
        gtin: raw.gtin || ''
      });
      if (mismatch && mismatch.mismatch && record.status !== BOL_STATUSES.REJECTED) {
        record = {
          ...record,
          status: BOL_STATUSES.REJECTED,
          product_match_status: 'CONFLICT',
          rejection_reasons: [...(record.rejection_reasons || []), `HISTORICAL_MISMATCH:${mismatch.reason || 'CONFIRMED'}`]
        };
      }
    }
    if (raw.is_bundle_mismatch && record.status === BOL_STATUSES.ACTIVE) {
      record = {
        ...record,
        status: BOL_STATUSES.NEEDS_EVIDENCE,
        product_match_status: 'NEEDS_EVIDENCE',
        missing_evidence: [...(record.missing_evidence || []), 'STANDALONE_PART_NOT_FOUND_ONLY_MULTIPART_KIT']
      };
    }
    evaluated.push({
      ...record,
      discovered_in_batch: raw.discovered_in_batch || null,
      target_keys: Array.isArray(raw.target_keys) ? raw.target_keys : [],
      package_contents: raw.package_contents || record.package_contents || null,
      technical_specs: raw.technical_specs || null,
      price_eur: raw.price_eur ?? null,
      seller_name: raw.seller_name || null
    });
  }

  const nowIso = new Date().toISOString();
  const merged = mergeBolOffersIntoStore(initialStore, evaluated, nowIso);
  saveBolOfferStore(merged.store, storePath);

  // Compute accurate counts against baseline snapshot & pre-scaleup store
  const postActiveOffers = (merged.store.offers || []).filter(o => o && o.status === BOL_STATUSES.ACTIVE);
  const newActiveOffers = evaluated.filter(o => {
    if (o.status !== BOL_STATUSES.ACTIVE) return false;
    const key = `${PartNormalizer.normalizePartNumber(o.part_number) || 'MODEL_COMPAT'}::${o.bol_product_id}`;
    return !initialActiveIds.has(key);
  });

  // Also read scaleup_progress baseline if already saved so cumulative counts stay accurate across sub-batches
  let baselineActiveKeys = initialActiveIds;
  if (fs.existsSync(PROGRESS_PATH)) {
    try {
      const prev = JSON.parse(fs.readFileSync(PROGRESS_PATH, 'utf8'));
      if (Array.isArray(prev.baseline_active_keys)) {
        baselineActiveKeys = new Set(prev.baseline_active_keys);
      }
    } catch { /* ignore */ }
  }

  const totalRoundNewActive = postActiveOffers.filter(o => {
    const key = `${PartNormalizer.normalizePartNumber(o.part_number) || 'MODEL_COMPAT'}::${o.bol_product_id}`;
    return !baselineActiveKeys.has(key);
  });

  const roundNewActiveOem = totalRoundNewActive.filter(o => Boolean(o.part_number && o.oem_equivalent_proven !== false));
  const roundNewModelOnly = totalRoundNewActive.filter(o => !o.part_number || o.oem_equivalent_proven === false);
  const firstEverBuyParts = [...new Set(roundNewActiveOem.map(o => PartNormalizer.normalizePartNumber(o.part_number)).filter(pn => pn && !baseline.anyBuyable.has(pn)))];
  const firstNlBuyParts = [...new Set(roundNewActiveOem.map(o => PartNormalizer.normalizePartNumber(o.part_number)).filter(pn => pn && !baseline.nlBuyable.has(pn)))];

  const batchStats = {};
  let totalResearchedTargets = 0;
  for (const [bId, bMeta] of Object.entries(searchedRaw.batches || {})) {
    const count = Number(bMeta.investigated_count || (Array.isArray(bMeta.target_keys) ? bMeta.target_keys.length : 0));
    totalResearchedTargets += count;
    const bCands = evaluated.filter(e => e.discovered_in_batch === bId);
    const bNewActive = totalRoundNewActive.filter(e => e.discovered_in_batch === bId);
    batchStats[bId] = {
      investigated_targets: count,
      unique_products_evaluated: bCands.length,
      new_active_in_round: bNewActive.length,
      active_oem: bNewActive.filter(o => Boolean(o.part_number && o.oem_equivalent_proven !== false)).length,
      active_model_only: bNewActive.filter(o => !o.part_number || o.oem_equivalent_proven === false).length,
      unavailable: bCands.filter(o => o.status === BOL_STATUSES.UNAVAILABLE).length,
      needs_evidence: bCands.filter(o => o.status === BOL_STATUSES.NEEDS_EVIDENCE).length,
      rejected: bCands.filter(o => o.status === BOL_STATUSES.REJECTED).length,
      search_queries_count: Array.isArray(bMeta.queries) ? bMeta.queries.length : 0
    };
  }

  const progress = {
    schema_version: 'bol-scaleup-progress-v1',
    updated_at: nowIso,
    baseline_active_keys: [...baselineActiveKeys],
    plan_total_targets: plan.summary.total_targets,
    researched_targets_total: totalResearchedTargets,
    unique_products_found_and_evaluated: evaluated.length,
    round_new_active_total: totalRoundNewActive.length,
    round_new_active_oem_count: roundNewActiveOem.length,
    round_new_active_model_only_count: roundNewModelOnly.length,
    first_buy_links_global_count: firstEverBuyParts.length,
    first_buy_links_global_parts: firstEverBuyParts,
    first_buy_links_nl_count: firstNlBuyParts.length,
    first_buy_links_nl_parts: firstNlBuyParts,
    status_breakdown_evaluated: {
      ACTIVE: evaluated.filter(o => o.status === BOL_STATUSES.ACTIVE).length,
      UNAVAILABLE: evaluated.filter(o => o.status === BOL_STATUSES.UNAVAILABLE).length,
      NEEDS_EVIDENCE: evaluated.filter(o => o.status === BOL_STATUSES.NEEDS_EVIDENCE).length,
      REJECTED: evaluated.filter(o => o.status === BOL_STATUSES.REJECTED).length
    },
    store_totals: {
      total_records: merged.store.offers.length,
      active_offers: postActiveOffers.length,
      added_this_run: merged.added,
      updated_this_run: merged.updated,
      deduplicated_this_run: merged.deduplicated
    },
    batches: batchStats
  };

  fs.writeFileSync(PROGRESS_PATH, JSON.stringify(progress, null, 2) + '\n');
  console.log('SCALEUP_PROGRESS:', JSON.stringify({
    researched_targets_total: progress.researched_targets_total,
    unique_products_evaluated: progress.unique_products_found_and_evaluated,
    round_new_active_total: progress.round_new_active_total,
    round_new_active_oem_count: progress.round_new_active_oem_count,
    round_new_active_model_only_count: progress.round_new_active_model_only_count,
    first_buy_links_global_count: progress.first_buy_links_global_count,
    first_buy_links_nl_count: progress.first_buy_links_nl_count,
    store_active: progress.store_totals.active_offers,
    batches: progress.batches
  }, null, 2));
}

main();
