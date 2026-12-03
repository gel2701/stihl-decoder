#!/usr/bin/env node
/**
 * scripts/phase103_amazon_build_queue.mjs
 *
 * Amazon Phase 103 — Evidence-to-Activation & First Buy Links Queue Builder
 *
 * Builds:
 *   1. output/phase103_amazon/PHASE103_BASELINE.json (reproducible verified baseline)
 *   2. output/phase103_amazon/evidence_dossiers_274.json (detailed evidence dossier per open
 *      zero-link NEEDS_EVIDENCE candidate: MPN, component_type, models, candidate ASINs,
 *      existing independent evidence, exact missing proof, and next concrete action)
 *   3. output/phase103_amazon/queue.json:
 *        - Priority A (274 zero-link open NEEDS_EVIDENCE parts + remaining 578 NE slots)
 *          ordered so single-gap & alternate-ASIN candidates run first, zero duplicate queries!
 *        - Priority B (250 additional zero-link GSC candidates sourced from phase104b
 *          impressions/queries, phase104c uncovered priority_model work queues &
 *          gsc_part_numbers, multi-model fitments >= 2, and unsearched query routes)
 *   4. Initial persistent output/phase103_amazon/evidence_ledger.json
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
const OUT103 = path.join(ROOT, 'output', 'phase103_amazon');
fs.mkdirSync(OUT103, { recursive: true });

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

const REPAIR_RE = /\b(carburet+or|carburateur|vergaser|ignition|coil|module|ontsteking|z[uü]ndspule|spark\s*plug|air\s*filter|fuel\s*filter|oil\s*filter|filter|gasket|pakking|dichtung|seal|oliekeerring|starter|recoil|rewind|trekstarter|clutch|koppeling|oil\s*pump|oliepomp|cylinder|cilinder|piston|zuiger|ring|sprocket|muffler|uitlaat|chain\s*brake|tensioner|av\s*buffer|annular\s*buffer|intake|manifold|crankshaft|flywheel|hose|slang|spring|veer|diaphragm|membran|membraan|handle|bar|blade|head|service\s*kit|maintenance\s*kit|bearing|lager|screw|bolt|nut)\b/i;

function classifyComponentType(partName) {
  const n = String(partName || '').toLowerCase();
  if (/carburet+or|carburateur/.test(n)) return 'CARBURETOR';
  if (/ignition|coil|module|spark plug/.test(n)) return 'IGNITION';
  if (/filter/.test(n)) return 'FILTER';
  if (/gasket|seal/.test(n)) return 'GASKET_SEAL';
  if (/starter|recoil|rewind|pawl|rope/.test(n)) return 'STARTER';
  if (/clutch|sprocket|drum/.test(n)) return 'CLUTCH_DRIVE';
  if (/oil pump|worm gear/.test(n)) return 'OIL_PUMP';
  if (/cylinder|piston|crankshaft|flywheel/.test(n)) return 'ENGINE_CORE';
  if (/muffler|exhaust/.test(n)) return 'EXHAUST';
  if (/hose|tank|cap|vent|manifold|intake/.test(n)) return 'FUEL_INTAKE';
  if (/handle|brake|guard|buffer|housing|cover/.test(n)) return 'CHASSIS_CONTROLS';
  if (/bar|chain|blade|head|spool/.test(n)) return 'CUTTING_ATTACHMENT';
  return 'OEM_HARDWARE_COMPONENT';
}

function buildNovelQueries(pn, formatted, partName, alreadyTried = []) {
  const triedSet = new Set((alreadyTried || []).map(q => String(q).trim().toLowerCase()));
  const shortComp = String(partName || '')
    .replace(/\bSTIHL\b/gi, '')
    .replace(/\b\d{4}[\s.-]?\d{3}[\s.-]?\d{4}\b/g, '')
    .replace(/\b(?:MS|FS|BR|BG|HS|TS|HT|BT|HL|KM|MSA|FSA|HSA|BGA)\s*\d{2,3}[A-Z-]*/gi, '')
    .replace(/[^A-Za-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .slice(0, 3)
    .join(' ');

  const candidates = [
    pn,
    formatted,
    shortComp ? `${formatted} ${shortComp}` : `STIHL ${formatted}`,
    `STIHL ${pn}`,
    shortComp ? `STIHL ${pn} ${shortComp}` : `"${formatted}"`,
    `"${pn}"`,
    `Stihl Ersatzteil ${formatted}`
  ];
  const novel = [];
  for (const q of candidates) {
    const clean = String(q || '').trim();
    if (clean && !triedSet.has(clean.toLowerCase()) && !novel.includes(clean)) {
      novel.push(clean);
    }
  }
  return novel;
}

function main() {
  const reg = readOpt('data/affiliate/verified_amazon_registry.json', { offers: [] });
  const eb = loadEbayOfferStore(path.join(ROOT, 'data/affiliate/ebay_offers.json'));
  const catalogDoc = readOpt('data/parts_catalog.json', { parts: [] });
  const catalog = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
  const p102Act = readOpt('output/phase102_amazon/PHASE102_ACTIVATION.json', {});
  const p102Queue = readOpt('output/phase102_amazon/queue.json', {});
  const p101B = readOpt('output/phase101_amazon/batches/batch_search_expand_310_180_amazon.de.json', { needs_evidence: [] });
  const p102B = readOpt('output/phase102_amazon/batches/batch_search_group_a_reserve_0_200_amazon.de.json', { needs_evidence: [] });
  const ghsRecords = readOpt('data/sources/ghs_stihl_source_ledger.json', { records: [] }).records || [];
  const p94Dossiers = readOpt('output/phase94/evidence_enrichment.json', { dossiers: {} }).dossiers || {};
  const p104b = readOpt('reports/phase104b_gsc_analysis.json', { priority_model_coverage: [] });
  const p104c = readOpt('reports/phase104c_affiliate_coverage.json', { priority_models: [], gsc_part_numbers: [] });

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

  // GSC Demand Scores from Phase 104B + 104C + 104
  const gscModelWeight = new Map();
  for (const row of (p104b.priority_model_coverage || [])) {
    const k = modelKey(row.model);
    const tierBonus = row.tier === 'P1' ? 400 : (row.tier === 'P2' ? 250 : 140);
    gscModelWeight.set(k, tierBonus + Number(row.impressions || 0) + Number(row.query_count || 0) * 5);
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
  const gscDirectPartSearchSet = new Set(
    (p104c.gsc_part_numbers || []).filter(x => !x.any_buy_option).map(x => norm(x.part_number))
  );

  // Merged search, check, & dealer caches across all prior phases
  const shNl = {}, shDe = {}, ckNl = {}, ckDe = {}, dealerMerged = {};
  for (const ph of ['phase87','phase87_1','phase87_2','phase87_3','phase88','phase89','phase90','phase92','phase93','phase94','phase95','phase100_amazon','phase101_amazon','phase102_amazon']) {
    Object.assign(shNl, readOpt(`output/${ph}/search_hits_amazon_nl.json`, {}));
    Object.assign(shDe, readOpt(`output/${ph}/search_hits_amazon_de.json`, {}));
    Object.assign(ckNl, readOpt(`output/${ph}/product_checks_amazon_nl.json`, {}));
    Object.assign(ckDe, readOpt(`output/${ph}/product_checks_amazon_de.json`, {}));
    Object.assign(dealerMerged, readOpt(`output/${ph}/dealer_corroboration.json`, {}));
  }

  // =========================================================================
  // 1. Reconstruct open 578 NEEDS_EVIDENCE slots (exactly matching Phase 102's pool)
  // =========================================================================
  const p102ScopeParts = new Set([
    ...(p101B.needs_evidence || []).map(x => norm(x.part_number)),
    ...(p102Queue.group_a_zero_link || []).map(x => norm(x.part_number)),
    ...(p102Queue.group_a_reserve || []).map(x => norm(x.part_number)),
    ...(p102Queue.group_b_recovery || []).map(x => norm(x.part_number)),
    ...(p102Queue.group_b_reserve || []).map(x => norm(x.part_number))
  ]);

  const neEntries = [];
  const openSlotSet = new Set();
  const neByPart = new Map();
  for (const x of (p102B.needs_evidence || [])) {
    const pn = norm(x.part_number);
    const key = `${pn}|${x.mkt}`;
    if (!pn || !catalogParts.has(pn) || amSlots.has(key) || !p102ScopeParts.has(pn)) continue;
    openSlotSet.add(key);
    neEntries.push({ ...x, part_number: pn });
    if (!neByPart.has(pn)) neByPart.set(pn, []);
    neByPart.get(pn).push(x);
  }

  // Build full Evidence Dossiers for the exact open zero-link NEEDS_EVIDENCE parts (274!)
  const priorityADossiers = [];
  const dpActionsDe = new Map();
  const dpActionsNl = new Map();

  for (const [pn, entries] of neByPart.entries()) {
    if (combParts.has(pn)) continue; // Zero-link Priority A ONLY!
    const pName = catalogNames.get(pn) || '';
    const formatted = formatPart(pn);
    const models = [...(partModels.get(pn) || [])];
    const deHits = (shDe[pn]?.hits || []).filter(h => !h.sponsored && /^B[0-9A-Z]{9}$/.test(h.asin));
    const nlHits = (shNl[pn]?.hits || []).filter(h => !h.sponsored && /^B[0-9A-Z]{9}$/.test(h.asin));

    const candDe = deHits.map(h => h.asin);
    const candNl = nlHits.map(h => h.asin);
    const allCandAsins = [...new Set([...candDe, ...candNl, ...entries.map(e => e.asin).filter(Boolean)])];

    // Identify unchecked non-multipack alternate ASINs already sitting in search caches
    const uncheckedAltDe = deHits
      .filter(h => !ckDe[h.asin] && !STRONG_MULTIPACK_RE.test(h.title || ''))
      .map(h => ({ asin: h.asin, title: h.title, mpnInTitle: digits(h.title).includes(pn) }));
    const uncheckedAltNl = nlHits
      .filter(h => !ckNl[h.asin] && !STRONG_MULTIPACK_RE.test(h.title || ''))
      .map(h => ({ asin: h.asin, title: h.title, mpnInTitle: digits(h.title).includes(pn) }));

    // Cross-marketplace ASINs (checked on one marketplace, missing on the other)
    for (const a of allCandAsins) {
      if (!ckDe[a] && /^B[0-9A-Z]{9}$/.test(a)) {
        const hasTitleMpn = uncheckedAltDe.some(x => x.asin === a && x.mpnInTitle) || candNl.includes(a);
        const w = (hasTitleMpn ? 800 : 300) + (models.length * 5);
        if (!dpActionsDe.has(a) || w > dpActionsDe.get(a).weight) {
          dpActionsDe.set(a, { asin: a, mkt: 'amazon.de', part_number: pn, reason: uncheckedAltDe.some(x => x.asin === a) ? 'ALT_SEARCH_HIT_DP' : 'CROSS_MKT_DP', weight: w });
        }
      }
      if (!ckNl[a] && /^B[0-9A-Z]{9}$/.test(a)) {
        const hasTitleMpn = uncheckedAltNl.some(x => x.asin === a && x.mpnInTitle) || candDe.includes(a);
        const w = (hasTitleMpn ? 800 : 300) + (models.length * 5);
        if (!dpActionsNl.has(a) || w > dpActionsNl.get(a).weight) {
          dpActionsNl.set(a, { asin: a, mkt: 'amazon.nl', part_number: pn, reason: uncheckedAltNl.some(x => x.asin === a) ? 'ALT_SEARCH_HIT_DP' : 'CROSS_MKT_DP', weight: w });
        }
      }
    }

    const triedDe = shDe[pn]?.queries_tried || (shDe[pn]?.query ? [shDe[pn].query] : []);
    const triedNl = shNl[pn]?.queries_tried || (shNl[pn]?.query ? [shNl[pn].query] : []);
    const novelQueriesDe = buildNovelQueries(pn, formatted, pName, triedDe);
    const novelQueriesNl = buildNovelQueries(pn, formatted, pName, triedNl);

    const reasons = [...new Set(entries.map(e => e.reason || 'MISSING_INDEPENDENT_MPN_EVIDENCE'))];
    const missingProofs = [];
    if (uncheckedAltDe.length > 0 || uncheckedAltNl.length > 0) missingProofs.push('UNCHECKED_ALTERNATE_ASIN_SPECS');
    if (reasons.some(r => r.startsWith('BAD_OR_MISSING_BRAND'))) missingProofs.push('NON_GENERIC_BRAND_LISTING');
    if (reasons.includes('MISSING_INDEPENDENT_MPN_EVIDENCE')) missingProofs.push('EXACT_MPN_ON_DP_PAGE');
    if (!shNl[pn]) missingProofs.push('AMAZON_NL_SEARCH_UNTRIED');
    if (novelQueriesDe.length > 0) missingProofs.push('NOVEL_COMPONENT_QUERY_DE');

    let nextAction = 'NO_REMAINING_ACTION_WAIT_NEW_SOURCE';
    if (uncheckedAltDe.length > 0 || uncheckedAltNl.length > 0) nextAction = 'CHECK_ALTERNATE_DP_ASINS';
    else if (!shNl[pn]) nextAction = 'SEARCH_AMAZON_NL_FULL_LADDER';
    else if (novelQueriesDe.length > 0 || novelQueriesNl.length > 0) nextAction = 'SEARCH_NOVEL_OEM_COMPONENT_QUERIES';

    const gscScore = models.reduce((mx, m) => Math.max(mx, gscModelWeight.get(m) || 0), 0);
    const singleGapPriority =
      (uncheckedAltDe.some(x => x.mpnInTitle) || uncheckedAltNl.some(x => x.mpnInTitle) ? 1000 : 0) +
      (!shNl[pn] ? 500 : 0) +
      (uncheckedAltDe.length + uncheckedAltNl.length > 0 ? 350 : 0) +
      (reasons.includes('NOT_LISTED_HTTP_200') ? 250 : 0) +
      (ghsMap.has(pn) || p94Dossiers[pn] || dealerMerged[pn] ? 150 : 0) +
      gscScore +
      Math.min(models.length * 10, 120);

    priorityADossiers.push({
      part_number: pn,
      part_number_formatted: formatted,
      part_name: pName,
      component_type: classifyComponentType(pName),
      models,
      gsc_score: gscScore,
      candidate_asins_nl: candNl.slice(0, 8),
      candidate_asins_de: candDe.slice(0, 8),
      unchecked_alt_asins_de: uncheckedAltDe.map(x => x.asin).slice(0, 4),
      unchecked_alt_asins_nl: uncheckedAltNl.map(x => x.asin).slice(0, 4),
      independent_evidence: {
        ghs_url: ghsMap.get(pn) || p94Dossiers[pn]?.ghs_source_url || null,
        dealer_catalog: Boolean(dealerMerged[pn]?.hits?.length),
        ebay_gtins: [...(ebGtins.get(pn) || [])]
      },
      searched_de_before: Boolean(shDe[pn]),
      searched_nl_before: Boolean(shNl[pn]),
      tried_queries_de: triedDe,
      tried_queries_nl: triedNl,
      novel_queries_de: novelQueriesDe,
      novel_queries_nl: novelQueriesNl,
      block_reasons: reasons,
      missing_proof: missingProofs,
      next_verification_action: nextAction,
      single_gap_priority: singleGapPriority
    });
  }
  priorityADossiers.sort((a, b) => b.single_gap_priority - a.single_gap_priority || a.part_number.localeCompare(b.part_number));

  // =========================================================================
  // 2. Prioriteit B — 250 aanvullende GSC-kandidaten zonder kooplink
  // =========================================================================
  const prioASet = new Set(priorityADossiers.map(x => x.part_number));
  const prioBScored = [];
  for (const pn of catalogParts) {
    if (combParts.has(pn) || prioASet.has(pn)) continue;
    const pName = catalogNames.get(pn) || '';
    if (!pName || /^\d{4}\s/.test(pName) || /\uFFFD/.test(pName)) continue;
    const mods = partModels.get(pn);
    if (!mods || mods.size === 0) continue;

    // Avoid re-searching parts already exhaustively searched on BOTH marketplaces
    const unsearchedDe = !shDe[pn];
    const unsearchedNl = !shNl[pn];
    if (!unsearchedDe && !unsearchedNl) continue;

    let gscScore = 0;
    let prioModHits = 0;
    for (const m of mods) {
      const w = gscModelWeight.get(m) || 0;
      if (w > 0) prioModHits++;
      if (w > gscScore) gscScore = w;
    }
    const isDirectGscPart = gscDirectPartSearchSet.has(pn);
    const isGscWorkQueue = gscUncoveredWorkSet.has(pn);
    const isRepair = REPAIR_RE.test(pName);
    const hasGhs = ghsMap.has(pn) || Boolean(p94Dossiers[pn]);

    const score =
      (isDirectGscPart ? 1500 : 0) +
      (isGscWorkQueue ? 500 : 0) +
      gscScore +
      (mods.size >= 2 ? 220 + Math.min(mods.size * 14, 180) : 0) +
      (isRepair ? 260 : 0) +
      (unsearchedDe && unsearchedNl ? 180 : 90) +
      (hasGhs ? 130 : 0) +
      (prioModHits * 35);

    const formatted = formatPart(pn);
    prioBScored.push({
      part_number: pn,
      part_number_formatted: formatted,
      part_name: pName,
      component_type: classifyComponentType(pName),
      models: [...mods],
      model_count: mods.size,
      gsc_direct_query: isDirectGscPart,
      gsc_priority_workqueue: isGscWorkQueue,
      gsc_score: gscScore,
      is_repair: isRepair,
      has_ghs_evidence: hasGhs,
      unsearched_de: unsearchedDe,
      unsearched_nl: unsearchedNl,
      score: Math.round(score),
      queries: buildNovelQueries(pn, formatted, pName, [])
    });
  }
  prioBScored.sort((a, b) => b.score - a.score || a.part_number.localeCompare(b.part_number));
  const priorityB = prioBScored.slice(0, 250);
  const priorityBReserve = prioBScored.slice(250, 450);

  // Build baseline & initial persistent Evidence Ledger
  const baseline = {
    phase: '103_amazon',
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
    open_needs_evidence_slots: openSlotSet.size,
    open_zero_link_needs_evidence_parts: priorityADossiers.length,
    phase102_reference_check: {
      expected_amazon_active: p102Act.after?.amazon_active_total || 3258,
      matches_live: amActive.length === (p102Act.after?.amazon_active_total || 3258)
    }
  };

  const ledger = {
    phase: '103_amazon',
    updated_at: new Date().toISOString(),
    blocked_routes: {},
    parts: {}
  };
  for (const d of priorityADossiers) {
    ledger.parts[d.part_number] = {
      group: 'PRIORITY_A_274',
      checked_asins_de: d.candidate_asins_de.filter(a => Boolean(ckDe[a])),
      checked_asins_nl: d.candidate_asins_nl.filter(a => Boolean(ckNl[a])),
      alt_asins_found_de: d.candidate_asins_de,
      alt_asins_found_nl: d.candidate_asins_nl,
      completed_queries_de: d.tried_queries_de,
      completed_queries_nl: d.tried_queries_nl,
      missing_proof: d.missing_proof,
      status: 'PENDING_VERIFICATION'
    };
  }
  for (const b of priorityB) {
    ledger.parts[b.part_number] = {
      group: 'PRIORITY_B_250',
      checked_asins_de: [],
      checked_asins_nl: [],
      alt_asins_found_de: [],
      alt_asins_found_nl: [],
      completed_queries_de: [],
      completed_queries_nl: [],
      missing_proof: ['INITIAL_GSC_SEARCH'],
      status: 'PENDING_SEARCH'
    };
  }

  const dpListDe = [...dpActionsDe.values()].sort((a, b) => b.weight - a.weight);
  const dpListNl = [...dpActionsNl.values()].sort((a, b) => b.weight - a.weight);

  const queueDoc = {
    phase: '103_amazon',
    generated_at: new Date().toISOString(),
    baseline,
    summary: {
      priority_a_zero_link_count: priorityADossiers.length,
      priority_a_unchecked_dp_de: dpListDe.length,
      priority_a_unchecked_dp_nl: dpListNl.length,
      priority_a_unsearched_nl: priorityADossiers.filter(d => !d.searched_nl_before).length,
      priority_a_with_novel_queries_de: priorityADossiers.filter(d => d.novel_queries_de.length > 0).length,
      priority_b_gsc_count: priorityB.length,
      priority_b_direct_gsc_parts: priorityB.filter(b => b.gsc_direct_query).length,
      priority_b_workqueue_parts: priorityB.filter(b => b.gsc_priority_workqueue).length,
      priority_b_reserve_count: priorityBReserve.length,
      open_needs_evidence_slots: openSlotSet.size
    },
    priority_a_dp_de: dpListDe,
    priority_a_dp_nl: dpListNl,
    priority_a_search_nl: priorityADossiers.filter(d => !d.searched_nl_before || d.novel_queries_nl.length > 0),
    priority_a_search_de: priorityADossiers.filter(d => d.novel_queries_de.length > 0),
    priority_b_gsc: priorityB,
    priority_b_reserve: priorityBReserve
  };

  writeJsonAtomic(path.join(OUT103, 'PHASE103_BASELINE.json'), baseline);
  writeJsonAtomic(path.join(OUT103, 'evidence_dossiers_274.json'), {
    phase: '103_amazon',
    generated_at: new Date().toISOString(),
    count: priorityADossiers.length,
    dossiers: priorityADossiers
  });
  writeJsonAtomic(path.join(OUT103, 'queue.json'), queueDoc);
  writeJsonAtomic(path.join(OUT103, 'evidence_ledger.json'), ledger);

  console.log('Phase 103 Baseline:', JSON.stringify(baseline, null, 2));
  console.log('Phase 103 Queue Summary:', JSON.stringify(queueDoc.summary, null, 2));
}

main();
