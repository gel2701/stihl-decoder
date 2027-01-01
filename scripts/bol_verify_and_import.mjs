/**
 * scripts/bol_verify_and_import.mjs
 *
 * Stage 3 of the repeatable Bol workflow:
 *   Stage 1: Target selection (scripts/bol_gsc_target_selector.mjs -> output/bol/bol_phase2_targets_100.json)
 *   Stage 2: Resumable source-evidence ledger (data/affiliate/bol_discovery_candidates.json)
 *   Stage 3: Two-Gate verification, deduplication, and additive store import (this script)
 *
 * Evaluates candidates via BolOfferVerifier.evaluateBolCandidate(), enforces
 * bundle/kit mismatch protection when a standalone part is matched only to a
 * multi-part kit listing, deduplicates by (part_number, bol_product_id) & EAN,
 * merges additively into data/affiliate/bol_offers.json, and writes a detailed
 * Phase 2 report to output/bol/bol_discovery_batch2_report.json.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { evaluateBolCandidate, BOL_STATUSES } from '../src/affiliate/BolOfferVerifier.js';
import { loadBolOfferStore, mergeBolOffersIntoStore, saveBolOfferStore } from '../src/affiliate/BolOfferStore.js';
import { getBolOfferStorePath } from '../src/affiliate/AffiliateStoragePaths.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const TARGETS_PATH = path.join(ROOT, 'output', 'bol', 'bol_phase3_targets_100.json');
const LEDGER_PATH = path.join(ROOT, 'data', 'affiliate', 'bol_discovery_candidates.json');
const PROD_BUYABLE_CACHE = '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/3fa6a411-d50d-4e45-adb8-d5466bb47662/scratch/phase3_prod_before_buyable.json';
const REPORT_PATH = path.join(ROOT, 'output', 'bol', 'bol_discovery_batch3_report.json');

function loadCatalogIndex() {
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/parts_catalog.json'), 'utf8'));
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

function loadBeforeCoverage() {
  if (!fs.existsSync(PROD_BUYABLE_CACHE)) {
    return { anyBuyable: new Set(), nlBuyable: new Set(), bolActive: new Set() };
  }
  const snap = JSON.parse(fs.readFileSync(PROD_BUYABLE_CACHE, 'utf8'));
  const anyBuyable = new Set((snap.buyable_part_numbers || []).map(x => PartNormalizer.normalizePartNumber(x)).filter(Boolean));
  const nlBuyable = new Set();
  for (const [pnRaw, markets] of Object.entries(snap.delivery_markets_by_part || {})) {
    const pn = PartNormalizer.normalizePartNumber(pnRaw);
    if (pn && Array.isArray(markets) && markets.some(m => String(m).toUpperCase() === 'NL')) nlBuyable.add(pn);
  }
  const bolActive = new Set();
  for (const [pnRaw, providers] of Object.entries(snap.marketplace_by_part || {})) {
    const pn = PartNormalizer.normalizePartNumber(pnRaw);
    if (pn && Array.isArray(providers) && providers.includes('bol')) bolActive.add(pn);
  }
  return { anyBuyable, nlBuyable, bolActive };
}

function main() {
  const targetsData = JSON.parse(fs.readFileSync(TARGETS_PATH, 'utf8'));
  const ledgerData = JSON.parse(fs.readFileSync(LEDGER_PATH, 'utf8'));
  const { catalogPartSet, catalogByPart } = loadCatalogIndex();
  const before = loadBeforeCoverage();

  const targetByPart = new Map();
  for (const t of (targetsData.targets || [])) {
    const pn = PartNormalizer.normalizePartNumber(t.part_number);
    if (pn) targetByPart.set(pn, t);
  }

  const storePath = getBolOfferStorePath();
  const existingStore = loadBolOfferStore(storePath);
  const existingActiveSet = new Set(
    (existingStore.offers || [])
      .filter(o => o && o.status === BOL_STATUSES.ACTIVE)
      .map(o => PartNormalizer.normalizePartNumber(o.part_number))
      .filter(Boolean)
  );

  const evaluated = [];
  const candidatesByPart = new Map();

  for (const rawCandidate of (ledgerData.candidates || [])) {
    const pn = PartNormalizer.normalizePartNumber(rawCandidate.part_number);
    if (!pn) continue;
    const targetMeta = targetByPart.get(pn);

    let record = evaluateBolCandidate(
      {
        ...rawCandidate,
        part_number: pn,
        compatible_models: targetMeta?.gsc_model ? [targetMeta.gsc_model] : []
      },
      { catalogPartSet, catalogByPart }
    );

    // Bundle/kit safety check: do not activate a 7-piece carburetor kit as a standalone fuel filter
    if (rawCandidate.is_bundle_mismatch && record.status === BOL_STATUSES.ACTIVE) {
      record = {
        ...record,
        status: BOL_STATUSES.NEEDS_EVIDENCE,
        product_match_status: 'NEEDS_EVIDENCE',
        missing_evidence: [...(record.missing_evidence || []), 'STANDALONE_PART_NOT_FOUND_ONLY_MULTIPART_KIT']
      };
    }

    evaluated.push({
      ...record,
      evidence_notes: rawCandidate.evidence_notes || null,
      priority_group: targetMeta?.priority_group || null,
      gsc_model: targetMeta?.gsc_model || null
    });
    candidatesByPart.set(pn, record);
  }

  const nowIso = new Date().toISOString();
  const mergeResult = mergeBolOffersIntoStore(existingStore, evaluated, nowIso);
  saveBolOfferStore(mergeResult.store, storePath);

  const activeRecords = evaluated.filter(r => r.status === BOL_STATUSES.ACTIVE);
  const newlyActivated = activeRecords.filter(r => !existingActiveSet.has(r.part_number));
  const firstEverBuyParts = newlyActivated.filter(r => !before.anyBuyable.has(r.part_number));
  const firstNlBuyParts = newlyActivated.filter(r => !before.nlBuyable.has(r.part_number));

  const report = {
    schema_version: 'bol-phase2-report-v1',
    generated_at: nowIso,
    gsc_measurement: targetsData.gsc_measurement,
    counts: {
      unique_targets_researched: targetsData.targets.length,
      bol_candidates_found: evaluated.length,
      targets_without_bol_search_result: targetsData.targets.length - candidatesByPart.size,
      new_active_bol_links: newlyActivated.length,
      first_ever_buy_parts_count: firstEverBuyParts.length,
      first_nl_buy_parts_count: firstNlBuyParts.length,
      unavailable_count: evaluated.filter(r => r.status === BOL_STATUSES.UNAVAILABLE).length,
      needs_evidence_count: evaluated.filter(r => r.status === BOL_STATUSES.NEEDS_EVIDENCE).length,
      rejected_count: evaluated.filter(r => r.status === BOL_STATUSES.REJECTED).length,
      store_total_offers: mergeResult.store.offers.length,
      store_total_active: mergeResult.store.offers.filter(o => o && o.status === BOL_STATUSES.ACTIVE).length
    },
    store_merge: {
      added: mergeResult.added,
      updated: mergeResult.updated,
      deduplicated: mergeResult.deduplicated
    },
    newly_activated_offers: newlyActivated.map(r => ({
      part_number: r.part_number,
      bol_product_id: r.bol_product_id,
      title: r.title,
      brand: r.brand,
      origin_type: r.origin_type,
      priority_group: r.priority_group,
      gsc_model: r.gsc_model,
      is_first_ever_buy_link: !before.anyBuyable.has(r.part_number),
      is_first_nl_buy_link: !before.nlBuyable.has(r.part_number),
      product_url: r.product_url,
      affiliate_url: r.affiliate_url
    })),
    open_and_unavailable_candidates: evaluated
      .filter(r => r.status !== BOL_STATUSES.ACTIVE)
      .map(r => ({
        part_number: r.part_number,
        bol_product_id: r.bol_product_id,
        status: r.status,
        product_match_status: r.product_match_status,
        availability_status: r.availability_status,
        missing_evidence: r.missing_evidence,
        evidence_notes: r.evidence_notes
      }))
  };

  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report.counts, null, 2));
}

main();
