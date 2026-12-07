#!/usr/bin/env node
/**
 * scripts/phase101_amazon_build_queue.mjs
 *
 * Amazon Phase 101 — Evidence Recovery & Direct Link Activation Queue Builder
 *
 * Selects:
 *   1. Pool R (Recovery): All 378 open NEEDS_EVIDENCE part+marketplace slots from
 *      output/phase100_amazon/batches/*.json, prioritizing:
 *        - NL-POSTAL-corrupted /DP/ checks (22)
 *        - NOT_LISTED_HTTP_200 / TRANSIENT / OOS / BAD_OR_MISSING_BRAND (78)
 *        - Zero-techSpecs /DP/ checks from early caches (50)
 *        - MISSING_INDEPENDENT_MPN_EVIDENCE parts with eBay GTIN/MPN or alternate
 *          ASIN / other-marketplace opportunities
 *   2. Pool P (Priority & Expansion):
 *        - 5 explicit prompt priority parts (11231200606, 42411402803, 11281401009,
 *          41801290901, 41400071060)
 *        - Remaining unsearched Reserve A (50) & Reserve B (80) from Phase 100
 *        - Additional top unsearched GSC-priority / key-model / eBay-only & zero-link parts
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { loadEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';
import { validateGtin } from '../src/affiliate/GtinValidator.js';
import { STRONG_MULTIPACK_RE } from './phase95_screener.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT101 = path.join(ROOT, 'output', 'phase101_amazon');
fs.mkdirSync(OUT101, { recursive: true });

const readOpt = (rel, fb = {}) => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')); } catch { return fb; }
};
const writeJsonAtomic = (file, value, indent = 2) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, indent).replace(/\r\n/g, '\n') + '\n', 'utf8');
  fs.renameSync(tmp, file);
};
const norm = p => PartNormalizer.normalizePartNumber(p);
const digits = s => String(s || '').replace(/[^0-9]/g, '');
const formatPart = p => {
  const m = String(p).match(/^(\d{4})(\d{3})(\d{4})$/);
  return m ? `${m[1]} ${m[2]} ${m[3]}` : String(p);
};

const PROMPT_PRIORITY_PARTS = [
  '11231200606',
  '42411402803',
  '11281401009',
  '41801290901',
  '41400071060'
];

const KEY_MODELS = new Set([
  'ms_170', 'ms_180', 'ms_230', 'ms_250', 'ms_260', 'ms_261',
  'ms_361', 'ms_362', 'ms_440', 'ms_441', 'ms_461', 'ms_661',
  'fs_55', 'fs_350', 'bg_86', 'br_600', 'ts_420'
]);
const WEAR_RE = /\b(carburet+or|carburateur|ignition|coil|module|ontsteking|cilinder|cylinder|piston|zuiger|piston ring|starter|recoil|rewind|trekstarter|clutch|koppeling|sprocket|oil pump|oliepomp|air filter|luchtfilter|fuel filter|brandstoffilter|pickup|crankshaft|krukas|flywheel|vliegwiel|muffler|uitlaat|chain brake|tensioner|av buffer|annular buffer|intake|manifold|gasket|pakking|seal|oliekeerring|hose|slang|bar|blade|head|service kit|maintenance kit|onderhoudsset)\b/i;

function main() {
  const reg = readOpt('data/affiliate/verified_amazon_registry.json', { offers: [] });
  const eb = loadEbayOfferStore(path.join(ROOT, 'data/affiliate/ebay_offers.json'));
  const catalogDoc = readOpt('data/parts_catalog.json', { parts: [] });
  const catalog = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
  const stihlDb = readOpt('data/stihl_database.json', { models: [] });

  const amActive = (reg.offers || []).filter(o => o.status === 'ACTIVE');
  const amNl = amActive.filter(o => (o.marketplace || 'amazon.nl') === 'amazon.nl');
  const amDe = amActive.filter(o => o.marketplace === 'amazon.de');
  const amParts = new Set(amActive.map(o => norm(o.part_number)).filter(Boolean));
  const amSlots = new Set(amActive.map(o => `${norm(o.part_number)}|${o.marketplace || 'amazon.nl'}`));

  const ebActive = (eb.offers || []).filter(o => o.status === 'ACTIVE');
  const ebByPart = new Map();
  const ebGtins = new Map();
  for (const o of ebActive) {
    const pn = norm(o.part_number);
    if (!pn) continue;
    if (!ebByPart.has(pn)) ebByPart.set(pn, []);
    ebByPart.get(pn).push(o);
    const g = String(o.gtin || '').replace(/\D/g, '');
    if (g && validateGtin(g).valid) {
      if (!ebGtins.has(pn)) ebGtins.set(pn, new Set());
      ebGtins.get(pn).add(g);
    }
  }
  const ebParts = new Set(ebByPart.keys());
  const combParts = new Set([...amParts, ...ebParts]);

  const catalogParts = new Set();
  const catalogNames = new Map();
  for (const p of catalog) {
    const pn = norm(p.part_number);
    if (!pn || !/^\d{11}$/.test(pn)) continue;
    catalogParts.add(pn);
    catalogNames.set(pn, p.part_name || '');
  }

  // Model & GSC metadata
  const db = new Database(path.join(ROOT, 'data/stihl_database.db'), { readonly: true });
  const fitRows = db.prepare('SELECT DISTINCT canonical_model_id, part_number, source_id FROM model_part_fitments').all();
  db.close();

  const p81 = readOpt('output/phase81/PHASE81_PRIORITY_MODELS.json', {});
  const gscScoreByModel = new Map();
  for (const item of (p81.models || p81.priority_models || [])) {
    const k = String(item?.canonical_model_id || item?.id || '').toLowerCase().replace(/^stihl_/, '');
    if (k) gscScoreByModel.set(k, Number(item.clicks || item.impressions || item.priority_score || 50));
  }

  const partModels = new Map();
  const partKeyModels = new Map();
  const partGscScore = new Map();
  const modelPartsAll = new Map();
  for (const f of fitRows) {
    const pn = norm(f.part_number);
    if (!pn || !catalogParts.has(pn)) continue;
    const mid = String(f.canonical_model_id || '').toLowerCase().replace(/^stihl_/, '');
    if (!modelPartsAll.has(mid)) modelPartsAll.set(mid, new Set());
    modelPartsAll.get(mid).add(pn);
    if (!partModels.has(pn)) partModels.set(pn, new Set());
    partModels.get(pn).add(mid);
    if (KEY_MODELS.has(mid)) {
      if (!partKeyModels.has(pn)) partKeyModels.set(pn, new Set());
      partKeyModels.get(pn).add(mid);
    }
    const g = gscScoreByModel.get(mid) || 0;
    if (g > (partGscScore.get(pn) || 0)) partGscScore.set(pn, g);
  }

  // Load merged caches read-only (phase87..95 + phase100_amazon)
  const shNl = {}, shDe = {}, ckNl = {}, ckDe = {};
  for (const ph of ['phase87', 'phase87_1', 'phase87_2', 'phase87_3', 'phase88', 'phase89', 'phase90', 'phase92', 'phase93', 'phase94', 'phase95', 'phase100_amazon']) {
    Object.assign(shNl, readOpt(`output/${ph}/search_hits_amazon_nl.json`, {}));
    Object.assign(shDe, readOpt(`output/${ph}/search_hits_amazon_de.json`, {}));
    Object.assign(ckNl, readOpt(`output/${ph}/product_checks_amazon_nl.json`, {}));
    Object.assign(ckDe, readOpt(`output/${ph}/product_checks_amazon_de.json`, {}));
  }

  // 1. Collect ALL open NEEDS_EVIDENCE from output/phase100_amazon/batches/*.json
  const batchDir = path.join(ROOT, 'output/phase100_amazon/batches');
  const neMap = new Map();
  for (const f of fs.readdirSync(batchDir).filter(x => x.endsWith('.json'))) {
    const b = readOpt(`output/phase100_amazon/batches/${f}`, {});
    for (const x of (b.needs_evidence || [])) {
      const pn = norm(x.part_number);
      if (!pn || amSlots.has(`${pn}|${x.mkt}`)) continue;
      neMap.set(`${pn}|${x.mkt}|${x.asin}`, { ...x, part_number: pn });
    }
  }

  const retryDpDe = new Map();
  const retryDpNl = new Map();
  const recoveryPartMap = new Map();

  for (const x of neMap.values()) {
    const pn = x.part_number;
    const ck = (x.mkt === 'amazon.de' ? ckDe : ckNl)[x.asin];
    const hasNlPostal = ck && /NL-POSTAL/.test(`${ck.title || ''} ${ck.description || ''} ${ck.techSpecs || ''}`);
    const hasZeroSpecs = ck && (ck.techSpecs || '').length === 0;
    const isRetryReason = ['NOT_LISTED_HTTP_200', 'TRANSIENT_FETCH_ERROR', 'OUT_OF_STOCK_OR_NO_BUYBOX'].includes(x.reason) || /^BAD_OR_MISSING_BRAND:/.test(x.reason || '');

    let prioReason = x.reason;
    let shouldRetryDp = false;
    if (hasNlPostal) { prioReason = 'NL_POSTAL_CORRUPTED_MPN'; shouldRetryDp = true; }
    else if (isRetryReason) { shouldRetryDp = true; }
    else if (hasZeroSpecs) { prioReason = 'ZERO_SPECS_EARLY_CACHE'; shouldRetryDp = true; }
    else if (ebGtins.has(pn)) { prioReason = 'HAS_EBAY_GTIN_CORROBORATION'; shouldRetryDp = false; }

    if (shouldRetryDp && x.asin && /^B[0-9A-Z]{9}$/.test(x.asin)) {
      const map = x.mkt === 'amazon.de' ? retryDpDe : retryDpNl;
      const prev = map.get(x.asin);
      const weight = hasNlPostal ? 1000 : (/^BAD_OR_MISSING_BRAND:/.test(x.reason || '') ? 800 : (x.reason === 'NOT_LISTED_HTTP_200' ? 700 : 500));
      if (!prev || weight > prev.weight) {
        map.set(x.asin, { asin: x.asin, mkt: x.mkt, part_number: pn, reason: prioReason, orig_reason: x.reason, weight });
      }
    }

    if (!recoveryPartMap.has(pn)) {
      recoveryPartMap.set(pn, {
        part_number: pn,
        part_number_formatted: formatPart(pn),
        part_name: catalogNames.get(pn) || '',
        source_pool: 'NEEDS_EVIDENCE_RECOVERY',
        need_nl: !amSlots.has(`${pn}|amazon.nl`),
        need_de: !amSlots.has(`${pn}|amazon.de`),
        has_ebay_offer: ebByPart.has(pn),
        ebay_gtins: [...(ebGtins.get(pn) || [])],
        gsc_score: partGscScore.get(pn) || 0,
        key_models: [...(partKeyModels.get(pn) || [])],
        model_count: (partModels.get(pn) || new Set()).size,
        reasons: new Set()
      });
    }
    recoveryPartMap.get(pn).reasons.add(prioReason);
  }

  const recoveryParts = [...recoveryPartMap.values()]
    .map(r => ({
      ...r,
      reasons: [...r.reasons],
      queries: [`"STIHL" "${r.part_number_formatted}"`, `STIHL ${r.part_number}`, r.part_number_formatted]
    }))
    .sort((a, b) => (b.ebay_gtins.length - a.ebay_gtins.length) || (b.gsc_score - a.gsc_score) || (b.model_count - a.model_count));

  // 2. Build Expansion + Priority Queue (5 explicit parts + remaining reserve_a/b + next unsearched GSC/eBay-only/0-link parts)
  const p100Queue = readOpt('output/phase100_amazon/queue.json', { reserve_a: [], reserve_b: [] });
  const chosenSet = new Set();
  const priorityCandidates = [];

  const pushPriorityPart = (pn, tierTag) => {
    pn = norm(pn);
    if (!pn || !catalogParts.has(pn) || chosenSet.has(pn)) return;
    if (amSlots.has(`${pn}|amazon.nl`) && amSlots.has(`${pn}|amazon.de`)) return;
    chosenSet.add(pn);
    const name = catalogNames.get(pn) || '';
    const formatted = formatPart(pn);
    const ebList = ebByPart.get(pn) || [];
    const ebBrand = ebList.map(x => x.brand).find(b => b && b.toUpperCase() !== 'STIHL' && !/generic|unbranded|markenlos/i.test(b));
    const queries = [formatted, `STIHL ${pn}`, `"${formatted}"`];
    if (ebBrand) queries.push(`${formatted} ${ebBrand}`);
    priorityCandidates.push({
      part_number: pn,
      part_number_formatted: formatted,
      part_name: name,
      tier: tierTag,
      has_ebay_offer: ebList.length > 0,
      ebay_gtins: [...(ebGtins.get(pn) || [])],
      has_amazon_offer: amParts.has(pn),
      need_nl: !amSlots.has(`${pn}|amazon.nl`),
      need_de: !amSlots.has(`${pn}|amazon.de`),
      cached_search_nl: Boolean(shNl[pn]),
      cached_search_de: Boolean(shDe[pn]),
      key_models: [...(partKeyModels.get(pn) || [])],
      gsc_score: partGscScore.get(pn) || 0,
      model_count: (partModels.get(pn) || new Set()).size,
      is_wear: WEAR_RE.test(name),
      queries
    });
  };

  for (const pn of PROMPT_PRIORITY_PARTS) pushPriorityPart(pn, 'PROMPT_PRIORITY_5');
  for (const x of (p100Queue.reserve_a || []).slice(150)) pushPriorityPart(x.part_number, 'PHASE100_RESERVE_A');
  for (const x of (p100Queue.reserve_b || []).slice(120)) pushPriorityPart(x.part_number, 'PHASE100_RESERVE_B');

  // Additional top unsearched eBay-only & GSC zero-link parts (200 eBay-only + 200 zero-link)
  const extraScored = [];
  for (const pn of catalogParts) {
    if (chosenSet.has(pn) || amParts.has(pn)) continue;
    const name = catalogNames.get(pn) || '';
    if (!name || /^\d{4}\s/.test(name) || /\uFFFD/.test(name)) continue;
    const mCount = (partModels.get(pn) || new Set()).size;
    if (mCount === 0) continue;
    const unsearchedDe = !shDe[pn];
    const unsearchedNl = !shNl[pn];
    if (!unsearchedDe && !unsearchedNl) continue;
    const gsc = partGscScore.get(pn) || 0;
    const keys = (partKeyModels.get(pn) || new Set()).size;
    const isWear = WEAR_RE.test(name);
    const hasEb = ebByPart.has(pn);
    const hasGtin = ebGtins.has(pn);
    const sc = (unsearchedDe ? 250 : 0) + (unsearchedNl ? 100 : 0) + (hasEb ? 120 : 0) + (hasGtin ? 90 : 0) + (keys ? 160 + keys * 20 : 0) + (gsc ? 80 + Math.min(gsc / 5, 60) : 0) + (isWear ? 110 : 0) + Math.min(mCount * 5, 80);
    extraScored.push({ pn, sc, hasEb });
  }
  extraScored.sort((a, b) => b.sc - a.sc || a.pn.localeCompare(b.pn));
  let addedEb = 0, addedZero = 0;
  for (const item of extraScored) {
    if (item.hasEb && addedEb < 180) { pushPriorityPart(item.pn, 'NEXT_EBAY_ONLY_GSC'); addedEb++; }
    else if (!item.hasEb && addedZero < 180) { pushPriorityPart(item.pn, 'NEXT_ZERO_LINK_GSC'); addedZero++; }
    if (addedEb >= 180 && addedZero >= 180) break;
  }

  const baseline = {
    phase: '101_amazon',
    generated_at: new Date().toISOString(),
    amazon: {
      active_total: amActive.length,
      active_nl: amNl.length,
      active_de: amDe.length,
      unique_parts: amParts.size
    },
    ebay: {
      active_total: ebActive.length,
      unique_parts: ebParts.size,
      ebay_parts_with_valid_gtin: ebGtins.size
    },
    combined: {
      unique_parts: combParts.size
    },
    open_needs_evidence_slots: new Set([...neMap.values()].map(x => `${x.part_number}|${x.mkt}`)).size,
    open_needs_evidence_entries: neMap.size
  };

  const dpDeList = [...retryDpDe.values()].sort((a, b) => b.weight - a.weight);
  const dpNlList = [...retryDpNl.values()].sort((a, b) => b.weight - a.weight);

  const queueDoc = {
    phase: '101_amazon',
    generated_at: new Date().toISOString(),
    baseline,
    summary: {
      retry_dp_de: dpDeList.length,
      retry_dp_nl: dpNlList.length,
      recovery_unique_parts: recoveryParts.length,
      recovery_with_ebay_gtin: recoveryParts.filter(x => x.ebay_gtins.length > 0).length,
      prompt_priority_count: priorityCandidates.filter(x => x.tier === 'PROMPT_PRIORITY_5').length,
      reserve_a_remaining_count: priorityCandidates.filter(x => x.tier === 'PHASE100_RESERVE_A').length,
      reserve_b_remaining_count: priorityCandidates.filter(x => x.tier === 'PHASE100_RESERVE_B').length,
      next_ebay_only_count: priorityCandidates.filter(x => x.tier === 'NEXT_EBAY_ONLY_GSC').length,
      next_zero_link_count: priorityCandidates.filter(x => x.tier === 'NEXT_ZERO_LINK_GSC').length,
      total_priority_candidates: priorityCandidates.length
    },
    retry_dp_de: dpDeList,
    retry_dp_nl: dpNlList,
    recovery_parts: recoveryParts,
    priority_candidates: priorityCandidates
  };

  writeJsonAtomic(path.join(OUT101, 'PHASE101_BASELINE.json'), baseline);
  writeJsonAtomic(path.join(OUT101, 'queue.json'), queueDoc);
  console.log('Phase 101 Baseline:', JSON.stringify(baseline, null, 2));
  console.log('Phase 101 Queue Summary:', JSON.stringify(queueDoc.summary, null, 2));
}

main();
