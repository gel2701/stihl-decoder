#!/usr/bin/env node
/**
 * scripts/phase104_amazon_build_queue.mjs
 *
 * Amazon Phase 104 — GSC-First Direct Buy Expansion Queue & Ledger Builder
 *
 * Builds:
 *   1. output/phase104_amazon/PHASE104_BASELINE.json
 *   2. output/phase104_amazon/queue.json:
 *        - Priority A: 400 new GSC zero-link parts (100% disjoint, unsearched or new route)
 *        - Priority A Reserve: 200 additional GSC zero-link parts
 *        - Priority B: up to 100 targeted open NEEDS_EVIDENCE recoveries with a concrete new lead
 *   3. output/phase104_amazon/evidence_ledger.json (central persistent ledger for all Phase 104 items
 *      + deferred remaining NEEDS_EVIDENCE backlog)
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
// Later Amazon phases reuse this engine by overriding the output directory, so every
// phase keeps its own queue, ledger, caches and batch reports without touching earlier ones.
const PHASE_OUT_DIR = process.env.AMAZON_PHASE_OUT_DIR || 'output/phase104_amazon';
const OUT104 = path.join(ROOT, PHASE_OUT_DIR);
const PHASE_NAME = process.env.AMAZON_PHASE_NAME || '104_amazon';
fs.mkdirSync(OUT104, { recursive: true });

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
const modelKey = s => String(s || '').toLowerCase().replace(/^stihl[_\s-]+/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

const REPAIR_RE = /\b(carburet+or|carburateur|vergaser|ignition|coil|module|ontsteking|z[uü]ndspule|spark\s*plug|air\s*filter|fuel\s*filter|oil\s*filter|filter|gasket|pakking|dichtung|seal|oliekeerring|starter|recoil|rewind|trekstarter|clutch|koppeling|oil\s*pump|oliepomp|cylinder|cilinder|piston|zuiger|sprocket|muffler|uitlaat|chain\s*brake|tensioner|av\s*buffer|annular\s*buffer|intake|manifold|crankshaft|flywheel|hose|slang|diaphragm|membran|membraan|handle|guide\s*bar|saw\s*chain|blade|trimmer\s*head|service\s*kit|maintenance\s*kit)\b/i;

const CAT_YIELD_BONUS = {
  CARBURETOR: 2600,
  IGNITION: 2400,
  FILTER: 2400,
  STARTER: 2300,
  ENGINE_CORE: 2200,
  CLUTCH_DRIVE: 2200,
  OIL_PUMP: 2200,
  EXHAUST: 2000,
  CUTTING_ATTACHMENT: 1850,
  GASKET_SEAL: 1700,
  FUEL_INTAKE: 1600,
  CHASSIS_CONTROLS: 950,
  HARDWARE_FASTENER: 0,
  OEM_HARDWARE_COMPONENT: 0
};

function classifyComponentType(partName) {
  const n = String(partName || '').toLowerCase();
  if (/carburet+or|carburateur|vergaser/.test(n)) return 'CARBURETOR';
  if (/ignition|coil|module|spark plug/.test(n)) return 'IGNITION';
  if (/filter/.test(n)) return 'FILTER';
  if (/gasket|seal/.test(n)) return 'GASKET_SEAL';
  if (/starter|recoil|rewind|pawl|rope/.test(n)) return 'STARTER';
  if (/clutch|sprocket|drum/.test(n)) return 'CLUTCH_DRIVE';
  if (/oil pump|worm gear/.test(n)) return 'OIL_PUMP';
  if (/cylinder|piston|crankshaft|flywheel/.test(n)) return 'ENGINE_CORE';
  if (/muffler|exhaust/.test(n)) return 'EXHAUST';
  if (/hose|tank|cap|vent|manifold|intake|fuel|impulse/.test(n)) return 'FUEL_INTAKE';
  if (/handle|brake|guard|buffer|housing|cover|shroud|switch|throttle/.test(n)) return 'CHASSIS_CONTROLS';
  if (/bar|chain|blade|head|spool/.test(n)) return 'CUTTING_ATTACHMENT';
  if (/screw|bolt|nut|washer|circlip|bearing|bushing|spring/.test(n)) return 'HARDWARE_FASTENER';
  return 'OEM_HARDWARE_COMPONENT';
}

function buildStrategyQueries({ pn, formatted, partName, topModel = null, replacementMpns = [], alreadyTried = [] }) {
  const triedSet = new Set((alreadyTried || []).map(q => String(q).trim().toLowerCase()));
  const shortComp = String(partName || '')
    .replace(/\bSTIHL\b/gi, '')
    .replace(/\b\d{4}[\s.-]?\d{3}[\s.-]?\d{4}\b/g, '')
    .replace(/\b(?:MS|FS|BR|BG|HS|TS|HT|BT|HL|KM|MSA|FSA|HSA|BGA)\s*\d{2,3}[A-Z-]*/gi, '')
    .replace(/[^A-Za-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .slice(0, 2)
    .join(' ');

  const raw = [
    { strategy: 'EXACT_MPN_FORMATTED', query: formatted },
    { strategy: 'EXACT_MPN_DIGITS', query: pn },
    { strategy: 'OEM_STIHL_FORMATTED', query: `STIHL ${formatted}` },
    { strategy: 'COMPONENT_SHORT', query: shortComp ? `${formatted} ${shortComp}` : '' },
    { strategy: 'MODEL_COMPONENT', query: topModel ? `STIHL ${topModel.replace(/_/g, ' ').toUpperCase()} ${formatted}` : '' }
  ];
  for (const rPn of replacementMpns) {
    raw.push({ strategy: 'REPLACEMENT_MPN', query: `STIHL ${formatPart(rPn)}` });
  }

  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const clean = String(item.query || '').trim();
    const low = clean.toLowerCase();
    if (!clean || triedSet.has(low) || seen.has(low)) continue;
    seen.add(low);
    out.push({ strategy: item.strategy, query: clean });
  }
  return out;
}

function main() {
  const reg = readOpt('data/affiliate/verified_amazon_registry.json', { offers: [] });
  const eb = loadEbayOfferStore(path.join(ROOT, 'data/affiliate/ebay_offers.json'));
  const catalogDoc = readOpt('data/parts_catalog.json', { parts: [] });
  const catalog = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
  const p103Act = readOpt('output/phase103_amazon/PHASE103_ACTIVATION.json', {});
  const ghsRecords = readOpt('data/sources/ghs_stihl_source_ledger.json', { records: [] }).records || [];
  const p94Dossiers = readOpt('output/phase94/evidence_enrichment.json', { dossiers: {} }).dossiers || {};
  const p104b = readOpt('reports/phase104b_gsc_analysis.json', { priority_model_coverage: [] });
  const p104c = readOpt('reports/phase104c_affiliate_coverage.json', { priority_models: [], gsc_part_numbers: [] });
  const gscBase = readOpt('data/gsc/phase104_keyword_baseline.json', { queries: [], part_numbers: [] });
  const supDoc = readOpt('data/parts_supersessions.json', { relations: [] });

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

  const ghsMap = new Map();
  for (const r of ghsRecords) {
    const pn = norm(r.part_number || r.mpn);
    if (pn && !ghsMap.has(pn)) ghsMap.set(pn, r.source_url || r.original_source_url || null);
  }

  // Proven replacement / supersession links
  const supLinks = new Map();
  for (const rel of (supDoc.relations || [])) {
    const f = norm(rel.from_part);
    const t = norm(rel.to_part);
    if (!f || !t || f === t) continue;
    if (!supLinks.has(f)) supLinks.set(f, []);
    if (!supLinks.has(t)) supLinks.set(t, []);
    supLinks.get(f).push({ part: t, status: rel.provenance_status, rel: 'SUPERSEDED_BY' });
    supLinks.get(t).push({ part: f, status: rel.provenance_status, rel: 'REPLACES' });
  }

  const catalogParts = new Set();
  const catalogNames = new Map();
  for (const p of catalog) {
    const pn = norm(p.part_number);
    if (!pn || !/^\d{11}$/.test(pn)) continue;
    catalogParts.add(pn);
    catalogNames.set(pn, p.part_name || '');
  }

  // Fitment graph
  const db = new Database(path.join(ROOT, 'data/stihl_database.db'), { readonly: true });
  const fitRows = db.prepare('SELECT DISTINCT canonical_model_id, part_number FROM model_part_fitments').all();
  db.close();

  const partModels = new Map();
  for (const f of fitRows) {
    const pn = norm(f.part_number);
    if (!pn || !catalogParts.has(pn)) continue;
    const mid = modelKey(f.canonical_model_id);
    if (!partModels.has(pn)) partModels.set(pn, new Set());
    partModels.get(pn).add(mid);
  }

  // GSC demand weights (P1/P2/P3 + BR 800 + MS 200 / 020 T focus + direct keyword queries)
  const gscModelWeight = new Map();
  for (const row of (p104b.priority_model_coverage || [])) {
    const k = modelKey(row.model);
    const tierBonus = row.tier === 'P1' ? 420 : (row.tier === 'P2' ? 270 : 150);
    const w = tierBonus + Number(row.impressions || 0) + Number(row.query_count || 0) * 6;
    gscModelWeight.set(k, w);
    // Explicitly bridge MS 200 / 020 T page variants to `020` fitment key
    if (k === 'ms_200') gscModelWeight.set('020', w);
  }
  const gscUncoveredWorkSet = new Set();
  for (const pm of (p104c.priority_models || [])) {
    const k = modelKey(pm.model);
    if (!gscModelWeight.has(k)) gscModelWeight.set(k, 160);
    for (const pn of (pm.work_queue_sample || [])) {
      const nPn = norm(pn);
      if (nPn) gscUncoveredWorkSet.add(nPn);
    }
  }
  const gscBaseParts = Array.isArray(gscBase.part_numbers)
    ? gscBase.part_numbers
    : Object.keys(gscBase.part_numbers || {});
  const gscDirectPartSearchSet = new Set([
    ...(p104c.gsc_part_numbers || []).filter(x => !x.any_buy_option).map(x => norm(x.part_number)),
    ...gscBaseParts.map(x => norm(typeof x === 'string' ? x : x.part_number)).filter(Boolean)
  ]);

  // Extract GSC model mentions & query impressions for finer ranking
  const modelQueryImpr = new Map();
  const gscQueries = Array.isArray(gscBase.queries) ? gscBase.queries : Object.values(gscBase.queries || {});
  for (const q of gscQueries) {
    const txt = String(q.query || '').toLowerCase();
    const m = txt.match(/\b(ms|fs|br|bg|hs|ts|ht|bt|hl|km)\s*(\d{2,3})\b/);
    if (m) {
      const mk = `${m[1]}_${m[2]}`;
      modelQueryImpr.set(mk, (modelQueryImpr.get(mk) || 0) + Number(q.impressions || 1));
    } else if (/\b020\b/.test(txt)) {
      modelQueryImpr.set('020', (modelQueryImpr.get('020') || 0) + Number(q.impressions || 1));
    }
  }

  // Merge all historical search/check/dealer caches through Phase 103
  const shNl = {}, shDe = {}, ckNl = {}, ckDe = {}, dealerMerged = {};
  const cachePhases = ['phase87', 'phase87_1', 'phase87_2', 'phase87_3', 'phase88', 'phase89', 'phase90', 'phase92', 'phase93', 'phase94', 'phase95', 'phase100_amazon', 'phase101_amazon', 'phase102_amazon', 'phase103_amazon', 'phase104_amazon'];
  for (const ph of cachePhases) {
    Object.assign(shNl, readOpt(`output/${ph}/search_hits_amazon_nl.json`, {}));
    Object.assign(shDe, readOpt(`output/${ph}/search_hits_amazon_de.json`, {}));
    Object.assign(ckNl, readOpt(`output/${ph}/product_checks_amazon_nl.json`, {}));
    Object.assign(ckDe, readOpt(`output/${ph}/product_checks_amazon_de.json`, {}));
    Object.assign(dealerMerged, readOpt(`output/${ph}/dealer_corroboration.json`, {}));
  }

  // =========================================================================
  // 1. Reconstruct open NEEDS_EVIDENCE pool & Priority B (max 100 targeted leads)
  // =========================================================================
  const batchesDir103 = path.join(ROOT, 'output', 'phase103_amazon', 'batches');
  const batchFiles103 = fs.existsSync(batchesDir103)
    ? fs.readdirSync(batchesDir103).filter(f => f.endsWith('.json'))
        .sort((a, b) => fs.statSync(path.join(batchesDir103, b)).mtimeMs - fs.statSync(path.join(batchesDir103, a)).mtimeMs)
    : [];
  const batchesDir104 = path.join(ROOT, 'output', 'phase104_amazon', 'batches');
  const batchFiles104 = fs.existsSync(batchesDir104)
    ? fs.readdirSync(batchesDir104).filter(f => f.endsWith('.json'))
        .sort((a, b) => fs.statSync(path.join(batchesDir104, b)).mtimeMs - fs.statSync(path.join(batchesDir104, a)).mtimeMs)
    : [];

  const openNeSlots = new Map();
  // Rebuild the open NEEDS_EVIDENCE pool from the newest recorded batches (Phase 104 newest,
  // then Phase 103/102) so a later phase continues the same backlog instead of re-deriving it.
  const neFiles = [
    ...batchFiles104.map(f => `output/phase104_amazon/batches/${f}`),
    ...batchFiles103.map(f => `output/phase103_amazon/batches/${f}`),
    'output/phase102_amazon/batches/batch_search_group_a_reserve_0_200_amazon.de.json'
  ];
  for (const rel of neFiles) {
    const doc = readOpt(rel, { needs_evidence: [] });
    for (const x of (doc.needs_evidence || [])) {
      const pn = norm(x.part_number);
      const mkt = x.mkt || 'amazon.de';
      const k = `${pn}|${mkt}`;
      if (!pn || !catalogParts.has(pn) || amSlots.has(k)) continue;
      if (!openNeSlots.has(k)) {
        openNeSlots.set(k, { ...x, part_number: pn, mkt });
      }
    }
  }
  const latestBatchDir = batchFiles104.length ? 'phase104_amazon' : 'phase103_amazon';
  const latestBatchFile = batchFiles104.length ? batchFiles104[0] : (batchFiles103[0] || null);
  const latest103Doc = latestBatchFile ? readOpt(`output/${latestBatchDir}/batches/${latestBatchFile}`, { needs_evidence: [] }) : { needs_evidence: [] };
  const latest103OpenSet = new Set();
  for (const x of (latest103Doc.needs_evidence || [])) {
    const pn = norm(x.part_number);
    const k = `${pn}|${x.mkt || 'amazon.de'}`;
    if (pn && !amSlots.has(k)) latest103OpenSet.add(k);
  }
  const openNeByPart = new Map();
  for (const item of openNeSlots.values()) {
    if (!openNeByPart.has(item.part_number)) openNeByPart.set(item.part_number, []);
    openNeByPart.get(item.part_number).push(item);
  }

  const neZeroLinkCount = new Set([...openNeSlots.values()].filter(s => !combParts.has(s.part_number)).map(s => s.part_number)).size;

  const prioBCandidates = [];
  const deferredNeParts = [];
  for (const [pn, slots] of openNeByPart.entries()) {
    const pName = catalogNames.get(pn) || '';
    const formatted = formatPart(pn);
    const models = [...(partModels.get(pn) || [])];
    const isZeroLink = !combParts.has(pn);
    const reasons = [...new Set(slots.map(s => s.reason || 'MISSING_INDEPENDENT_MPN_EVIDENCE'))];

    const hitsDe = (shDe[pn]?.hits || []).filter(h => !h.sponsored && /^B[0-9A-Z]{9}$/.test(h.asin));
    const hitsNl = (shNl[pn]?.hits || []).filter(h => !h.sponsored && /^B[0-9A-Z]{9}$/.test(h.asin));

    const uncheckedDe = hitsDe.filter(h => !ckDe[h.asin] && !STRONG_MULTIPACK_RE.test(h.title || ''))
      .map(h => ({ asin: h.asin, title: h.title || '', mpnInTitle: digits(h.title).includes(pn) }));
    const uncheckedNl = hitsNl.filter(h => !ckNl[h.asin] && !STRONG_MULTIPACK_RE.test(h.title || ''))
      .map(h => ({ asin: h.asin, title: h.title || '', mpnInTitle: digits(h.title).includes(pn) }));

    // Also include ONLY top 2 unchecked non-MPN fallback OR all exact-MPN unchecked ASINs so we don't repeat hopeless cards
    const exactUncheckedDe = uncheckedDe.filter(h => h.mpnInTitle).slice(0, 4);
    const exactUncheckedNl = uncheckedNl.filter(h => h.mpnInTitle).slice(0, 4);
    const stihlAltUncheckedDe = uncheckedDe.filter(h => !h.mpnInTitle && /\bstihl\b/i.test(h.title)).slice(0, 2);
    const stihlAltUncheckedNl = uncheckedNl.filter(h => !h.mpnInTitle && /\bstihl\b/i.test(h.title)).slice(0, 2);

    const unsearchedDe = !shDe[pn];
    const unsearchedNl = !shNl[pn];
    const supAlts = (supLinks.get(pn) || []).filter(s => s.status === 'PROVENANCE_RECONFIRMED').map(s => s.part);
    const hasNewIndepSource = supAlts.length > 0 || (ebGtins.has(pn) && slots.some(s => s.reason === 'MISSING_INDEPENDENT_MPN_EVIDENCE'));
    const hasTransient200 = slots.some(s => s.reason === 'NOT_LISTED_HTTP_200');

    // Only accept into Priority B if there is an actionable new lead!
    const hasConcreteLead =
      exactUncheckedDe.length > 0 ||
      exactUncheckedNl.length > 0 ||
      stihlAltUncheckedDe.length > 0 ||
      stihlAltUncheckedNl.length > 0 ||
      unsearchedDe ||
      unsearchedNl ||
      hasNewIndepSource ||
      hasTransient200;

    if (!hasConcreteLead) {
      deferredNeParts.push({ part_number: pn, reasons, zero_link: isZeroLink });
      continue;
    }

    // Prioritize zero-link first, exact MPN unchecked ASINs, unsearched cross-mkt, GSC model demand, repair category
    let gscScore = 0;
    for (const m of models) gscScore = Math.max(gscScore, gscModelWeight.get(m) || 0);
    const leadWeight =
      (isZeroLink ? 2000 : 200) +
      (exactUncheckedDe.length * 900) +
      (exactUncheckedNl.length * 900) +
      (unsearchedNl ? 500 : 0) +
      (unsearchedDe ? 450 : 0) +
      (supAlts.length ? 350 : 0) +
      (hasTransient200 ? 220 : 0) +
      (stihlAltUncheckedDe.length + stihlAltUncheckedNl.length > 0 ? 120 : 0) +
      (ghsMap.has(pn) || p94Dossiers[pn] || dealerMerged[pn] ? 100 : 0) +
      (REPAIR_RE.test(pName) ? 120 : 0) +
      Math.min(models.length * 10, 120) +
      gscScore;

    const topModel = models.find(m => gscModelWeight.has(m)) || models[0] || null;
    const triedDe = shDe[pn]?.queries_tried || (shDe[pn]?.query ? [shDe[pn].query] : []);
    const triedNl = shNl[pn]?.queries_tried || (shNl[pn]?.query ? [shNl[pn].query] : []);

    const leadTypes = [];
    if (exactUncheckedDe.length || exactUncheckedNl.length) leadTypes.push('UNCHECKED_EXACT_MPN_ALT_ASIN');
    else if (stihlAltUncheckedDe.length || stihlAltUncheckedNl.length) leadTypes.push('UNCHECKED_ALT_ASIN');
    if (unsearchedDe || unsearchedNl) leadTypes.push('UNSEARCHED_CROSS_MKT');
    if (supAlts.length) leadTypes.push('DOCUMENTED_SUPERSESSION');
    if (hasTransient200) leadTypes.push('HTTP_200_PARSE_RETRY');

    prioBCandidates.push({
      part_number: pn,
      part_number_formatted: formatted,
      part_name: pName,
      component_type: classifyComponentType(pName),
      group: 'PRIORITY_B_RECOVERY',
      zero_link: isZeroLink,
      models,
      gsc_score: gscScore,
      reasons,
      lead_types: leadTypes,
      lead_score: Math.round(leadWeight),
      unchecked_dp_de: [...exactUncheckedDe, ...stihlAltUncheckedDe].map(x => x.asin),
      unchecked_dp_nl: [...exactUncheckedNl, ...stihlAltUncheckedNl].map(x => x.asin),
      unsearched_de: unsearchedDe,
      unsearched_nl: unsearchedNl,
      replacement_mpns: supAlts,
      queries_de: buildStrategyQueries({ pn, formatted, partName: pName, topModel, replacementMpns: supAlts, alreadyTried: triedDe }),
      queries_nl: buildStrategyQueries({ pn, formatted, partName: pName, topModel, replacementMpns: supAlts, alreadyTried: triedNl })
    });
  }

  prioBCandidates.sort((a, b) => b.lead_score - a.lead_score || a.part_number.localeCompare(b.part_number));
  const priorityB = prioBCandidates.slice(0, 100);
  const prioBSelectedSet = new Set(priorityB.map(x => x.part_number));
  for (const rest of prioBCandidates.slice(100)) {
    deferredNeParts.push({ part_number: rest.part_number, reasons: rest.reasons, zero_link: rest.zero_link, deferred_below_cap_100: true });
  }

  // =========================================================================
  // 2. Priority A — 400 new GSC zero-link parts + 200 Reserve zero-link parts
  //    Preserve any Phase 104 already-searched Priority A items and fill remaining
  //    slots using adaptive high-yield category ranking (CARBURETOR/IGNITION/FILTER/
  //    STARTER/ENGINE_CORE/CUTTING_ATTACHMENT/FUEL_INTAKE/GASKET_SEAL first).
  // =========================================================================
  const prevQueue = readOpt('output/phase104_amazon/queue.json', {});
  const prevLedger = readOpt('output/phase104_amazon/evidence_ledger.json', { blocked_routes: {}, strategy_metrics: {}, category_metrics: {}, parts: {} });
  const sh104OwnDe = readOpt('output/phase104_amazon/search_hits_amazon_de.json', {});
  const sh104OwnNl = readOpt('output/phase104_amazon/search_hits_amazon_nl.json', {});
  const alreadySearchedPrioA = (prevQueue.priority_a_gsc_new || []).filter(x =>
    !combParts.has(x.part_number) && !prioBSelectedSet.has(x.part_number) && (sh104OwnDe[x.part_number] || sh104OwnNl[x.part_number])
  );
  const lockedPrioASet = new Set(alreadySearchedPrioA.map(x => x.part_number));

  const prioAScored = [];
  for (const pn of catalogParts) {
    if (combParts.has(pn) || prioBSelectedSet.has(pn) || lockedPrioASet.has(pn)) continue;
    const pName = catalogNames.get(pn) || '';
    if (!pName || /^\d{4}\s/.test(pName) || /\uFFFD/.test(pName) || /\bno longer available\b/i.test(pName)) continue;
    const mods = partModels.get(pn);
    if (!mods || mods.size === 0) continue;

    const supAlts = (supLinks.get(pn) || []).filter(s => s.status === 'PROVENANCE_RECONFIRMED').map(s => s.part);
    const unsearchedDe = !shDe[pn] && !sh104OwnDe[pn];
    const unsearchedNl = !shNl[pn] && !sh104OwnNl[pn];
    // Skip exhaustively searched parts unless a supersession lead or completely open route applies
    if (!unsearchedDe && !unsearchedNl && supAlts.length === 0) continue;

    let gscScore = 0;
    let prioModHits = 0;
    let queryImprSum = 0;
    let bestGscModel = null;
    for (const m of mods) {
      const w = gscModelWeight.get(m) || 0;
      if (w > 0) prioModHits++;
      if (w > gscScore) { gscScore = w; bestGscModel = m; }
      queryImprSum += (modelQueryImpr.get(m) || 0);
    }

    const isDirectGscPart = gscDirectPartSearchSet.has(pn);
    const isGscWorkQueue = gscUncoveredWorkSet.has(pn);
    const hasBr800 = mods.has('br_800');
    const hasMs200 = mods.has('ms_200') || mods.has('020');
    const isRepair = REPAIR_RE.test(pName);
    const compType = classifyComponentType(pName);
    const catBonus = CAT_YIELD_BONUS[compType] || 0;
    const hasGhs = ghsMap.has(pn) || Boolean(p94Dossiers[pn]);

    const score =
      catBonus +
      (isDirectGscPart ? 1800 : 0) +
      (isGscWorkQueue ? 550 : 0) +
      gscScore +
      Math.min(queryImprSum, 250) +
      (hasBr800 ? 220 : 0) +
      (hasMs200 ? 220 : 0) +
      (mods.size >= 2 ? 220 + Math.min(mods.size * 15, 210) : 0) +
      (isRepair ? 260 : 0) +
      (unsearchedDe && unsearchedNl ? 200 : 90) +
      (hasGhs ? 130 : 0) +
      (supAlts.length > 0 ? 150 : 0) +
      (prioModHits * 40);

    const formatted = formatPart(pn);
    const triedDe = shDe[pn]?.queries_tried || (shDe[pn]?.query ? [shDe[pn].query] : []);
    const triedNl = shNl[pn]?.queries_tried || (shNl[pn]?.query ? [shNl[pn].query] : []);

    prioAScored.push({
      part_number: pn,
      part_number_formatted: formatted,
      part_name: pName,
      component_type: compType,
      models: [...mods],
      model_count: mods.size,
      has_br_800: hasBr800,
      has_ms_200_020t: hasMs200,
      gsc_direct_query: isDirectGscPart,
      gsc_priority_workqueue: isGscWorkQueue,
      gsc_score: gscScore,
      is_repair: isRepair,
      has_ghs_evidence: hasGhs,
      replacement_mpns: supAlts,
      unsearched_de: unsearchedDe,
      unsearched_nl: unsearchedNl,
      score: Math.round(score),
      queries_de: buildStrategyQueries({ pn, formatted, partName: pName, topModel: bestGscModel, replacementMpns: supAlts, alreadyTried: triedDe }),
      queries_nl: buildStrategyQueries({ pn, formatted, partName: pName, topModel: bestGscModel, replacementMpns: supAlts, alreadyTried: triedNl })
    });
  }

  prioAScored.sort((a, b) => b.score - a.score || a.part_number.localeCompare(b.part_number));
  const neededFor400 = Math.max(0, 400 - alreadySearchedPrioA.length);
  const priorityA = [
    ...alreadySearchedPrioA.map(x => ({ ...x, group: 'PRIORITY_A_GSC_NEW' })),
    ...prioAScored.slice(0, neededFor400).map(x => ({ ...x, group: 'PRIORITY_A_GSC_NEW' }))
  ];
  const priorityAReserve = prioAScored.slice(neededFor400, neededFor400 + 200).map(x => ({ ...x, group: 'PRIORITY_A_GSC_RESERVE' }));

  // =========================================================================
  // 3. Baseline & Persistent Evidence Ledger
  // =========================================================================
  const baseline = {
    phase: PHASE_NAME,
    generated_at: new Date().toISOString(),
    amazon: {
      active_total: amActive.length,
      active_nl: amNl.length,
      active_de: amDe.length,
      unique_parts: amParts.size
    },
    ebay: {
      active_total: ebActive.length,
      unique_parts: ebParts.size
    },
    combined: {
      unique_parts: combParts.size,
      catalog_11digit_parts: catalogParts.size,
      zero_link_parts: [...catalogParts].filter(pn => !combParts.has(pn)).length
    },
    needs_evidence_backlog: {
      phase103_reported_open_slots: p103Act.after?.remaining_needs_evidence_slots || latest103OpenSet.size,
      reconstructed_open_slots_union: openNeSlots.size,
      reconstructed_zero_link_ne_parts: neZeroLinkCount
    },
    phase103_reference_check: {
      expected_amazon_active: p103Act.after?.amazon_active_total || 3279,
      expected_amazon_nl: p103Act.after?.amazon_nl_active || 1511,
      expected_amazon_de: p103Act.after?.amazon_de_active || 1768,
      expected_amazon_unique: p103Act.after?.amazon_unique_parts || 2014,
      expected_combined_unique: p103Act.after?.combined_unique_parts || 3395,
      expected_ebay_active: p103Act.after?.ebay_active || 7894,
      matches_live:
        amActive.length === (p103Act.after?.amazon_active_total || 3279) &&
        amNl.length === (p103Act.after?.amazon_nl_active || 1511) &&
        amDe.length === (p103Act.after?.amazon_de_active || 1768) &&
        amParts.size === (p103Act.after?.amazon_unique_parts || 2014) &&
        combParts.size === (p103Act.after?.combined_unique_parts || 3395) &&
        ebActive.length === (p103Act.after?.ebay_active || 7894)
    }
  };

  const ledger = {
    phase: PHASE_NAME,
    updated_at: new Date().toISOString(),
    blocked_routes: prevLedger.blocked_routes || {},
    strategy_metrics: prevLedger.strategy_metrics || {},
    category_metrics: prevLedger.category_metrics || {},
    parts: {}
  };
  for (const a of [...priorityA, ...priorityAReserve]) {
    const prevPart = prevLedger.parts?.[a.part_number];
    ledger.parts[a.part_number] = prevPart && prevPart.group === a.group
      ? prevPart
      : {
          group: a.group,
          component_type: a.component_type,
          zero_link_at_start: true,
          has_br_800: a.has_br_800,
          has_ms_200_020t: a.has_ms_200_020t,
          completed_queries_de: prevPart?.completed_queries_de || [],
          completed_queries_nl: prevPart?.completed_queries_nl || [],
          checked_asins_de: prevPart?.checked_asins_de || [],
          checked_asins_nl: prevPart?.checked_asins_nl || [],
          new_evidence_added: prevPart?.new_evidence_added || [],
          status: prevPart?.status || 'PENDING_SEARCH'
        };
  }
  for (const b of priorityB) {
    const prevPart = prevLedger.parts?.[b.part_number];
    ledger.parts[b.part_number] = prevPart && prevPart.group === b.group
      ? prevPart
      : {
          group: b.group,
          component_type: b.component_type,
          zero_link_at_start: b.zero_link,
          lead_types: b.lead_types,
          completed_queries_de: [],
          completed_queries_nl: [],
          checked_asins_de: [],
          checked_asins_nl: [],
          new_evidence_added: [],
          status: 'PENDING_RECOVERY'
        };
  }
  for (const d of deferredNeParts) {
    if (!ledger.parts[d.part_number]) {
      ledger.parts[d.part_number] = {
        group: 'DEFERRED_NEEDS_EVIDENCE',
        zero_link_at_start: d.zero_link,
        reasons: d.reasons,
        status: 'DEFERRED_NO_NEW_LEAD'
      };
    }
  }

  const summary = {
    priority_a_gsc_new_count: priorityA.length,
    priority_a_br800_count: priorityA.filter(x => x.has_br_800).length,
    priority_a_ms200_count: priorityA.filter(x => x.has_ms_200_020t).length,
    priority_a_direct_gsc_count: priorityA.filter(x => x.gsc_direct_query).length,
    priority_a_repair_count: priorityA.filter(x => x.is_repair).length,
    priority_a_reserve_count: priorityAReserve.length,
    priority_b_recovery_count: priorityB.length,
    priority_b_zero_link_count: priorityB.filter(x => x.zero_link).length,
    priority_b_unchecked_dp_de: priorityB.reduce((s, x) => s + x.unchecked_dp_de.length, 0),
    priority_b_unchecked_dp_nl: priorityB.reduce((s, x) => s + x.unchecked_dp_nl.length, 0),
    deferred_ne_parts_count: deferredNeParts.length
  };

  const queueDoc = {
    phase: PHASE_NAME,
    generated_at: new Date().toISOString(),
    baseline,
    summary,
    priority_a_gsc_new: priorityA,
    priority_a_reserve: priorityAReserve,
    priority_b_recovery: priorityB
  };

  writeJsonAtomic(path.join(OUT104, 'PHASE104_BASELINE.json'), baseline);
  writeJsonAtomic(path.join(OUT104, 'queue.json'), queueDoc);
  writeJsonAtomic(path.join(OUT104, 'evidence_ledger.json'), ledger);

  console.log('Phase 104 Baseline:', JSON.stringify(baseline, null, 2));
  console.log('Phase 104 Queue Summary:', JSON.stringify(summary, null, 2));
}

main();
