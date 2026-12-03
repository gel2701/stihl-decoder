#!/usr/bin/env node
/**
 * scripts/phase102_amazon_build_queue.mjs
 *
 * Amazon Phase 102 — First Purchase Links & Evidence Recovery Queue Builder
 *
 * Priorities:
 *   1. Group A (300+ parts with ZERO purchase link: neither ACTIVE Amazon nor ACTIVE eBay)
 *      - Grounded 11-digit canonical parts on STIHL models (GSC P1/P2/P3 + priority models)
 *      - Ranked by search demand, model missing-purchase-coverage, high-value repair category
 *        (carburetors, ignition, filters, gaskets, starters, clutches, oil pumps), and
 *        available local GHS/archive evidence
 *      - Skips parts already exhaustively searched on BOTH marketplaces unless unsearched queries remain
 *   2. Group B (100+ highest-probability recoverable NEEDS_EVIDENCE candidates from the
 *      346 open slots in output/phase101_amazon/batches/*)
 *      - Prioritizes single-gap candidates, zero-link NEEDS_EVIDENCE parts, blocked amazon.nl
 *        retry_dp checks, cross-marketplace (.nl vs .de) unchecked ASINs, and alternate search hits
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
const OUT102 = path.join(ROOT, 'output', 'phase102_amazon');
fs.mkdirSync(OUT102, { recursive: true });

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

// Priority repair categories highlighted in Phase 102 brief + core wear parts
const TOP_REPAIR_RE = /\b(carburet+or|carburateur|vergaser|ignition|coil|module|ontsteking|z[uü]ndspule|z[uü]ndmodul|spark\s*plug|air\s*filter|fuel\s*filter|oil\s*filter|filter|gasket|pakking|dichtung|seal|oliekeerring|wellendichtring|starter|recoil|rewind|trekstarter|anwerfer|clutch|koppeling|kupplung|oil\s*pump|oliepomp|[oö]lpumpe)\b/i;
const SECONDARY_WEAR_RE = /\b(cylinder|cilinder|piston|zuiger|ring|sprocket|kettingwiel|kettenrad|muffler|uitlaat|auspuff|chain\s*brake|tensioner|av\s*buffer|annular\s*buffer|intake|manifold|crankshaft|flywheel|hose|slang|spring|veer|diaphragm|membran|membraan|handle|bar|blade|head|service\s*kit|maintenance\s*kit)\b/i;

const KNOWN_OEM_MANUFACTURERS = [
  ['Zama', /\b(?:carburet+or|carburateur|vergaser|diaphragm|membran|repair\s*kit)\b/i],
  ['Walbro', /\b(?:carburet+or|carburateur|vergaser|diaphragm|membran)\b/i],
  ['Tillotson', /\b(?:carburet+or|carburateur|vergaser|diaphragm)\b/i],
  ['NGK', /\b(?:spark\s*plug|bougie|z[uü]ndkerze)\b/i],
  ['Bosch', /\b(?:spark\s*plug|bougie|ignition|coil)\b/i],
  ['Mahle', /\b(?:cylinder|cilinder|piston|zuiger)\b/i],
  ['Oregon', /\b(?:bar|guide\s*bar|chain|ketting|sprocket|zaagblad)\b/i]
];

function extractShortComponentTerm(partName) {
  const clean = String(partName || '')
    .replace(/\bSTIHL\b/gi, '')
    .replace(/\b\d{4}[\s.-]?\d{3}[\s.-]?\d{4}\b/g, '')
    .replace(/\b(?:MS|FS|BR|BG|HS|TS|HT|BT|HL|KM|MSA|FSA|HSA|BGA)\s*\d{2,3}[A-Z-]*/gi, '')
    .replace(/[^A-Za-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.split(' ').slice(0, 3).join(' ').trim();
}

function buildSearchLadder(pn, formatted, partName, ebBrand = null, ebGtins = []) {
  const shortComp = extractShortComponentTerm(partName);
  const queries = [
    pn,                                          // 1. Exact STIHL-onderdeelnummer (zonder spaties)
    formatted,                                   // 2. Onderdeelnummer met spaties
    shortComp ? `${formatted} ${shortComp}` : `STIHL ${formatted}` // 3. OEM-nummer met officiële onderdeelnaam
  ];
  // 4. Bekende fabrikant- of EAN/GTIN-variant
  let fourth = null;
  if (ebGtins.length > 0) {
    fourth = ebGtins[0];
  } else if (ebBrand) {
    fourth = `${formatted} ${ebBrand}`;
  } else {
    for (const [mfg, re] of KNOWN_OEM_MANUFACTURERS) {
      if (re.test(partName || '')) {
        fourth = `${formatted} ${mfg}`;
        break;
      }
    }
  }
  if (!fourth) fourth = `STIHL ${pn}`;
  const dedup = [];
  for (const q of [...queries, fourth]) {
    const t = String(q || '').trim();
    if (t && !dedup.includes(t)) dedup.push(t);
  }
  return dedup;
}

function main() {
  const reg = readOpt('data/affiliate/verified_amazon_registry.json', { offers: [] });
  const eb = loadEbayOfferStore(path.join(ROOT, 'data/affiliate/ebay_offers.json'));
  const catalogDoc = readOpt('data/parts_catalog.json', { parts: [] });
  const catalog = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
  const gsc104 = readOpt('data/gsc/phase104_keyword_baseline.json', { priority_models: {} });
  const p81 = readOpt('output/phase81/PHASE81_PRIORITY_MODELS.json', {});
  const ghsRecords = readOpt('data/sources/ghs_stihl_source_ledger.json', { records: [] }).records || [];
  const p94Dossiers = readOpt('output/phase94/evidence_enrichment.json', { dossiers: {} }).dossiers || {};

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

  const ghsParts = new Set(ghsRecords.map(r => norm(r.part_number || r.mpn)).filter(Boolean));

  const catalogParts = new Set();
  const catalogNames = new Map();
  for (const p of catalog) {
    const pn = norm(p.part_number);
    if (!pn || !/^\d{11}$/.test(pn)) continue;
    catalogParts.add(pn);
    catalogNames.set(pn, p.part_name || '');
  }

  // Build unified GSC priority score per model from phase104 P1/P2/P3 + phase81
  const modelKey = s => String(s || '').toLowerCase().replace(/^stihl[_\s-]+/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const gscScoreByModel = new Map();
  const priorityModelKeys = new Set();

  for (const [tier, weight] of [['P1', 300], ['P2', 200], ['P3', 130]]) {
    for (const m of (gsc104.priority_models?.[tier] || [])) {
      const k = modelKey(m);
      priorityModelKeys.add(k);
      gscScoreByModel.set(k, Math.max(gscScoreByModel.get(k) || 0, weight));
    }
  }
  for (const item of (p81.models || p81.priority_models || [])) {
    const k = modelKey(item?.canonical_model_id || item?.id || item?.model_name);
    if (k) {
      priorityModelKeys.add(k);
      gscScoreByModel.set(k, Math.max(gscScoreByModel.get(k) || 0, Number(item.clicks || item.impressions || item.priority_score || 60)));
    }
  }
  for (const m of ['ms_170', 'ms_180', 'ms_230', 'ms_250', 'ms_260', 'ms_261', 'ms_361', 'ms_362', 'ms_440', 'ms_441', 'ms_461', 'ms_661', 'fs_55', 'fs_350', 'bg_86', 'br_600', 'ts_420']) {
    priorityModelKeys.add(m);
    if (!gscScoreByModel.has(m)) gscScoreByModel.set(m, 120);
  }

  // Fitment graph & per-model missing purchasable parts count
  const db = new Database(path.join(ROOT, 'data/stihl_database.db'), { readonly: true });
  const fitRows = db.prepare('SELECT DISTINCT canonical_model_id, part_number FROM model_part_fitments').all();
  db.close();

  const partModels = new Map();
  const partPriorityModels = new Map();
  const modelMissingCombCount = new Map();
  for (const f of fitRows) {
    const pn = norm(f.part_number);
    if (!pn || !catalogParts.has(pn)) continue;
    const mid = modelKey(f.canonical_model_id);
    if (!partModels.has(pn)) partModels.set(pn, new Set());
    partModels.get(pn).add(mid);
    if (priorityModelKeys.has(mid)) {
      if (!partPriorityModels.has(pn)) partPriorityModels.set(pn, new Set());
      partPriorityModels.get(pn).add(mid);
    }
    if (!combParts.has(pn)) {
      modelMissingCombCount.set(mid, (modelMissingCombCount.get(mid) || 0) + 1);
    }
  }

  // Load read-only merged search & check caches (phase87..95, phase100_amazon, phase101_amazon)
  const shNl = {}, shDe = {}, ckNl = {}, ckDe = {};
  for (const ph of ['phase87', 'phase87_1', 'phase87_2', 'phase87_3', 'phase88', 'phase89', 'phase90', 'phase92', 'phase93', 'phase94', 'phase95', 'phase100_amazon', 'phase101_amazon']) {
    Object.assign(shNl, readOpt(`output/${ph}/search_hits_amazon_nl.json`, {}));
    Object.assign(shDe, readOpt(`output/${ph}/search_hits_amazon_de.json`, {}));
    Object.assign(ckNl, readOpt(`output/${ph}/product_checks_amazon_nl.json`, {}));
    Object.assign(ckDe, readOpt(`output/${ph}/product_checks_amazon_de.json`, {}));
  }

  // =========================================================================
  // 1. Collect ALL open NEEDS_EVIDENCE slots from output/phase101_amazon/batches/*
  // =========================================================================
  const b101Dir = path.join(ROOT, 'output/phase101_amazon/batches');
  const neLatest = readOpt('output/phase101_amazon/batches/batch_search_expand_310_180_amazon.de.json', null)
    || readOpt('output/phase101_amazon/batches/batch_search_expand_130_180_amazon.de.json', { needs_evidence: [] });

  const neEntries = [];
  const openNeSlots = new Set();
  for (const x of (neLatest.needs_evidence || [])) {
    const pn = norm(x.part_number);
    if (!pn || !catalogParts.has(pn) || amSlots.has(`${pn}|${x.mkt}`)) continue;
    openNeSlots.add(`${pn}|${x.mkt}`);
    neEntries.push({ ...x, part_number: pn });
  }
  // Check any earlier phase101 batch entries not superseded
  if (fs.existsSync(b101Dir)) {
    for (const f of fs.readdirSync(b101Dir).filter(x => x.endsWith('.json'))) {
      const b = readOpt(`output/phase101_amazon/batches/${f}`, {});
      for (const x of (b.needs_evidence || [])) {
        const pn = norm(x.part_number);
        if (!pn || !catalogParts.has(pn) || amSlots.has(`${pn}|${x.mkt}`)) continue;
        if (!neEntries.some(e => e.part_number === pn && e.mkt === x.mkt && e.asin === x.asin)) {
          openNeSlots.add(`${pn}|${x.mkt}`);
          neEntries.push({ ...x, part_number: pn });
        }
      }
    }
  }

  // Identify recoverable /dp/ retries (especially amazon.nl interrupted at B0CHB9HGB8 + cross-mkt ASINs!)
  const retryDpNl = new Map();
  const retryDpDe = new Map();
  const groupBMap = new Map();

  for (const x of neEntries) {
    const pn = x.part_number;
    const ck = (x.mkt === 'amazon.de' ? ckDe : ckNl)[x.asin];
    const otherMkt = x.mkt === 'amazon.de' ? 'amazon.nl' : 'amazon.de';
    const otherCk = (otherMkt === 'amazon.de' ? ckDe : ckNl)[x.asin];
    const otherSlotMissing = !amSlots.has(`${pn}|${otherMkt}`);

    const isRetryReason = ['NOT_LISTED_HTTP_200', 'TRANSIENT_FETCH_ERROR', 'OUT_OF_STOCK_OR_NO_BUYBOX'].includes(x.reason) || /^BAD_OR_MISSING_BRAND:/.test(x.reason || '');
    const zeroSpecs = ck && (ck.techSpecs || '').length === 0;
    const nlWasNeverChecked = x.mkt === 'amazon.nl' && (!ck || !ck.checked_at || ck.checked_at < '2026-12-01');

    // Also queue ASIN on alternate marketplace if ASIN not yet /dp/-checked there (single missing gap!)
    if (x.asin && /^B[0-9A-Z]{9}$/.test(x.asin)) {
      if (isRetryReason || zeroSpecs || nlWasNeverChecked) {
        const targetMap = x.mkt === 'amazon.de' ? retryDpDe : retryDpNl;
        if (!targetMap.has(x.asin)) {
          targetMap.set(x.asin, {
            asin: x.asin,
            mkt: x.mkt,
            part_number: pn,
            reason: isRetryReason ? x.reason : (zeroSpecs ? 'ZERO_SPECS_EARLY_CACHE' : 'UNCHECKED_NL_DP'),
            is_zero_link: !combParts.has(pn),
            weight: (!combParts.has(pn) ? 500 : 0) + (x.mkt === 'amazon.nl' ? 300 : 100) + (isRetryReason ? 200 : 100)
          });
        }
      }
      if (otherSlotMissing && !otherCk) {
        const altMap = otherMkt === 'amazon.de' ? retryDpDe : retryDpNl;
        if (!altMap.has(x.asin)) {
          altMap.set(x.asin, {
            asin: x.asin,
            mkt: otherMkt,
            part_number: pn,
            reason: 'CROSS_MARKETPLACE_ASIN_CHECK',
            is_zero_link: !combParts.has(pn),
            weight: (!combParts.has(pn) ? 600 : 200) + 150
          });
        }
      }
    }

    if (!groupBMap.has(pn)) {
      const pName = catalogNames.get(pn) || '';
      const formatted = formatPart(pn);
      const prioMods = [...(partPriorityModels.get(pn) || [])];
      const maxGsc = prioMods.reduce((mx, m) => Math.max(mx, gscScoreByModel.get(m) || 0), 0);
      const hasZeroLink = !combParts.has(pn);
      const ebList = ebByPart.get(pn) || [];
      const ebBrand = ebList.map(b => b.brand).find(b => b && b.toUpperCase() !== 'STIHL' && !/generic|unbranded|markenlos/i.test(b)) || null;
      const gtinArr = [...(ebGtins.get(pn) || [])];
      const uncheckedAltDe = (shDe[pn]?.hits || []).filter(h => !h.sponsored && /^B[0-9A-Z]{9}$/.test(h.asin) && !ckDe[h.asin] && !STRONG_MULTIPACK_RE.test(h.title || '')).map(h => h.asin);
      const uncheckedAltNl = (shNl[pn]?.hits || []).filter(h => !h.sponsored && /^B[0-9A-Z]{9}$/.test(h.asin) && !ckNl[h.asin] && !STRONG_MULTIPACK_RE.test(h.title || '')).map(h => h.asin);

      const singleGapScore =
        (hasZeroLink ? 600 : 100) +
        (ghsParts.has(pn) || Boolean(p94Dossiers[pn]) ? 220 : 0) +
        (!shNl[pn] ? 200 : 0) +
        (!shDe[pn] ? 180 : 0) +
        (uncheckedAltNl.length > 0 || uncheckedAltDe.length > 0 ? 180 : 0) +
        (gtinArr.length > 0 ? 150 : 0) +
        Math.min(maxGsc, 300) +
        (TOP_REPAIR_RE.test(pName) ? 140 : (SECONDARY_WEAR_RE.test(pName) ? 70 : 0)) +
        Math.min((partModels.get(pn) || new Set()).size * 4, 80);

      groupBMap.set(pn, {
        part_number: pn,
        part_number_formatted: formatted,
        part_name: pName,
        group: 'B_NEEDS_EVIDENCE',
        has_any_purchase_link: !hasZeroLink,
        has_ebay_offer: ebParts.has(pn),
        has_amazon_offer: amParts.has(pn),
        need_nl: !amSlots.has(`${pn}|amazon.nl`),
        need_de: !amSlots.has(`${pn}|amazon.de`),
        has_ghs_evidence: ghsParts.has(pn),
        has_p94_dossier: Boolean(p94Dossiers[pn]),
        ebay_gtins: gtinArr,
        unchecked_alt_asins_de: uncheckedAltDe.slice(0, 4),
        unchecked_alt_asins_nl: uncheckedAltNl.slice(0, 4),
        priority_models: prioMods,
        gsc_score: maxGsc,
        model_count: (partModels.get(pn) || new Set()).size,
        reasons: new Set(),
        single_gap_score: singleGapScore,
        queries: buildSearchLadder(pn, formatted, pName, ebBrand, gtinArr)
      });
    }
    groupBMap.get(pn).reasons.add(x.reason || 'NEEDS_EVIDENCE');
  }

  const groupBAll = [...groupBMap.values()]
    .map(r => ({ ...r, reasons: [...r.reasons] }))
    .sort((a, b) => b.single_gap_score - a.single_gap_score || a.part_number.localeCompare(b.part_number));

  const groupB = groupBAll.slice(0, 120); // Top 120 recoverable candidates (exceeds >=100 requirement cleanly)
  const groupBReserve = groupBAll.slice(120);

  // =========================================================================
  // 2. Group A — 300 ZERO-LINK parts (neither ACTIVE Amazon nor ACTIVE eBay)
  // =========================================================================
  const groupBSet = new Set(groupB.map(x => x.part_number));
  const zeroScored = [];
  for (const pn of catalogParts) {
    if (combParts.has(pn) || groupBSet.has(pn)) continue;
    const pName = catalogNames.get(pn) || '';
    if (!pName || /^\d{4}\s/.test(pName) || /\uFFFD/.test(pName)) continue;
    const mods = partModels.get(pn);
    if (!mods || mods.size === 0) continue;

    // Require either DE or NL search to be genuinely unsearched OR unsearched with repair-oriented multi-query
    const unsearchedDe = !shDe[pn];
    const unsearchedNl = !shNl[pn];
    if (!unsearchedDe && !unsearchedNl) continue;

    const prioMods = [...(partPriorityModels.get(pn) || [])];
    const maxGsc = prioMods.reduce((mx, m) => Math.max(mx, gscScoreByModel.get(m) || 0), 0);
    const maxModelMissing = [...mods].reduce((mx, m) => Math.max(mx, modelMissingCombCount.get(m) || 0), 0);
    const isTopRepair = TOP_REPAIR_RE.test(pName);
    const isSecondaryWear = !isTopRepair && SECONDARY_WEAR_RE.test(pName);
    const hasGhs = ghsParts.has(pn);
    const isUnsearchedBoth = unsearchedDe && unsearchedNl;

    const score =
      (isTopRepair ? 650 : (isSecondaryWear ? 300 : 0)) +
      (unsearchedDe ? 140 : 0) +
      (unsearchedNl ? 110 : 0) +
      (maxGsc > 0 ? 120 + Math.min(maxGsc, 300) : 0) +
      (prioMods.length > 0 ? 110 + Math.min(prioMods.length * 18, 90) : 0) +
      Math.min(maxModelMissing / 4, 120) +
      (hasGhs ? 95 : 0) +
      Math.min(mods.size * 5, 80);

    zeroScored.push({
      pn,
      pName,
      score,
      isTopRepair,
      isSecondaryWear,
      prioMods,
      maxGsc,
      maxModelMissing,
      hasGhs,
      unsearchedDe,
      unsearchedNl,
      modsCount: mods.size
    });
  }

  zeroScored.sort((a, b) => b.score - a.score || a.pn.localeCompare(b.pn));

  const groupA = zeroScored.slice(0, 300).map(it => {
    const formatted = formatPart(it.pn);
    return {
      part_number: it.pn,
      part_number_formatted: formatted,
      part_name: it.pName,
      group: 'A_ZERO_LINK',
      is_top_repair: it.isTopRepair,
      is_secondary_wear: it.isSecondaryWear,
      has_ghs_evidence: it.hasGhs,
      unsearched_de: it.unsearchedDe,
      unsearched_nl: it.unsearchedNl,
      need_nl: true,
      need_de: true,
      priority_models: it.prioMods,
      gsc_score: it.maxGsc,
      model_missing_demand: it.maxModelMissing,
      model_count: it.modsCount,
      score: Math.round(it.score * 10) / 10,
      queries: buildSearchLadder(it.pn, formatted, it.pName, null, [])
    };
  });

  const groupAReserve = zeroScored.slice(300, 500).map(it => {
    const formatted = formatPart(it.pn);
    return {
      part_number: it.pn,
      part_number_formatted: formatted,
      part_name: it.pName,
      group: 'A_ZERO_LINK_RESERVE',
      is_top_repair: it.isTopRepair,
      has_ghs_evidence: it.hasGhs,
      unsearched_de: it.unsearchedDe,
      unsearched_nl: it.unsearchedNl,
      need_nl: true,
      need_de: true,
      priority_models: it.prioMods,
      gsc_score: it.maxGsc,
      model_count: it.modsCount,
      score: Math.round(it.score * 10) / 10,
      queries: buildSearchLadder(it.pn, formatted, it.pName, null, [])
    };
  });

  // Also keep eBay-only high-value GSC parts as Group C fallback ONLY AFTER Group A + Group B
  const groupC = [];
  for (const pn of ebParts) {
    if (amParts.has(pn) || groupBMap.has(pn)) continue;
    const pName = catalogNames.get(pn) || '';
    if (!pName) continue;
    if (shNl[pn] && shDe[pn]) continue;
    const prioMods = [...(partPriorityModels.get(pn) || [])];
    const maxGsc = prioMods.reduce((mx, m) => Math.max(mx, gscScoreByModel.get(m) || 0), 0);
    if (maxGsc === 0 && !TOP_REPAIR_RE.test(pName)) continue;
    const formatted = formatPart(pn);
    const ebList = ebByPart.get(pn) || [];
    const ebBrand = ebList.map(b => b.brand).find(b => b && b.toUpperCase() !== 'STIHL' && !/generic|unbranded|markenlos/i.test(b)) || null;
    const gtinArr = [...(ebGtins.get(pn) || [])];
    groupC.push({
      part_number: pn,
      part_number_formatted: formatted,
      part_name: pName,
      group: 'C_EBAY_ONLY_EXPANSION',
      has_ebay_offer: true,
      ebay_gtins: gtinArr,
      priority_models: prioMods,
      gsc_score: maxGsc,
      score: maxGsc + (gtinArr.length ? 150 : 0) + (TOP_REPAIR_RE.test(pName) ? 100 : 0),
      queries: buildSearchLadder(pn, formatted, pName, ebBrand, gtinArr)
    });
  }
  groupC.sort((a, b) => b.score - a.score || a.part_number.localeCompare(b.part_number));

  const baseline = {
    phase: '102_amazon',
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
      unique_parts: combParts.size,
      catalog_11digit_parts: catalogParts.size,
      zero_link_parts: [...catalogParts].filter(pn => !combParts.has(pn)).length
    },
    open_needs_evidence_slots: openNeSlots.size,
    open_needs_evidence_entries: neEntries.length
  };

  const dpNlList = [...retryDpNl.values()].sort((a, b) => b.weight - a.weight);
  const dpDeList = [...retryDpDe.values()].sort((a, b) => b.weight - a.weight);

  const queueDoc = {
    phase: '102_amazon',
    generated_at: new Date().toISOString(),
    baseline,
    summary: {
      group_a_zero_link_count: groupA.length,
      group_a_top_repair_count: groupA.filter(x => x.is_top_repair).length,
      group_a_gsc_priority_count: groupA.filter(x => x.priority_models.length > 0).length,
      group_a_unsearched_both_count: groupA.filter(x => x.unsearched_de && x.unsearched_nl).length,
      group_a_reserve_count: groupAReserve.length,
      group_b_recovery_count: groupB.length,
      group_b_zero_link_count: groupB.filter(x => !x.has_any_purchase_link).length,
      group_b_reserve_count: groupBReserve.length,
      total_primary_queue: groupA.length + groupB.length,
      retry_dp_nl: dpNlList.length,
      retry_dp_de: dpDeList.length,
      group_c_ebay_only_count: Math.min(groupC.length, 100)
    },
    group_a_zero_link: groupA,
    group_a_reserve: groupAReserve,
    group_b_recovery: groupB,
    group_b_reserve: groupBReserve,
    retry_dp_nl: dpNlList,
    retry_dp_de: dpDeList,
    group_c_ebay_only: groupC.slice(0, 100)
  };

  writeJsonAtomic(path.join(OUT102, 'PHASE102_BASELINE.json'), baseline);
  writeJsonAtomic(path.join(OUT102, 'queue.json'), queueDoc);
  console.log('Phase 102 Baseline:', JSON.stringify(baseline, null, 2));
  console.log('Phase 102 Queue Summary:', JSON.stringify(queueDoc.summary, null, 2));
}

main();
