#!/usr/bin/env node
/**
 * scripts/phase100_amazon_build_queue.mjs
 *
 * Phase 100 — Amazon.nl + Amazon.de Direct Affiliate Expansion Queue Builder
 *
 * Computes reproducible baseline metrics from the live Amazon/eBay registries,
 * parts catalog, SQLite fitments, and stored GSC priority archives, then selects
 * a prioritized 500-part primary queue (plus ranked backfill reserves):
 *   - Group A (250 parts): ACTIVE eBay offer(s), ZERO ACTIVE Amazon offers
 *   - Group B (250 parts): ZERO ACTIVE Amazon offers AND ZERO ACTIVE eBay offers
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { loadEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';
import { STRONG_MULTIPACK_RE } from './phase95_screener.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT100 = path.join(ROOT, 'output', 'phase100_amazon');
fs.mkdirSync(OUT100, { recursive: true });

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

const KEY_MODELS = [
  'ms_170', 'ms_180', 'ms_230', 'ms_250', 'ms_260', 'ms_261',
  'ms_361', 'ms_362', 'ms_440', 'ms_441', 'ms_461', 'ms_661',
  'fs_55', 'fs_350', 'bg_86', 'br_600', 'ts_420'
];
const KEY_MODEL_SET = new Set(KEY_MODELS);

const WEAR_RE = /\b(carburet+or|carburateur|ignition|coil|module|ontsteking|cilinder|cylinder|piston|zuiger|piston ring|starter|recoil|rewind|trekstarter|clutch|koppeling|sprocket|oil pump|oliepomp|air filter|luchtfilter|fuel filter|brandstoffilter|pickup|crankshaft|krukas|flywheel|vliegwiel|muffler|uitlaat|chain brake|tensioner|av buffer|annular buffer|intake|manifold|gasket|pakking|seal|oliekeerring|hose|slang|bar|blade|head|service kit|maintenance kit|onderhoudsset)\b/i;

function main() {
  const amazonReg = readOpt('data/affiliate/verified_amazon_registry.json', { offers: [] });
  const ebayStore = loadEbayOfferStore(path.join(ROOT, 'data/affiliate/ebay_offers.json'));
  const catalogDoc = readOpt('data/parts_catalog.json', { parts: [] });
  const catalog = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
  const stihlDb = readOpt('data/stihl_database.json', { models: [] });

  const amActive = (amazonReg.offers || []).filter(o => o.status === 'ACTIVE');
  const amNl = amActive.filter(o => (o.marketplace || 'amazon.nl') === 'amazon.nl');
  const amDe = amActive.filter(o => o.marketplace === 'amazon.de');
  const amParts = new Set(amActive.map(o => norm(o.part_number)).filter(Boolean));
  const amSlots = new Set(amActive.map(o => `${norm(o.part_number)}|${o.marketplace || 'amazon.nl'}`));

  const ebayActive = (ebayStore.offers || []).filter(o => o.status === 'ACTIVE');
  const ebayByPart = new Map();
  for (const o of ebayActive) {
    const pn = norm(o.part_number);
    if (!pn) continue;
    if (!ebayByPart.has(pn)) ebayByPart.set(pn, []);
    ebayByPart.get(pn).push(o);
  }
  const ebayParts = new Set(ebayByPart.keys());
  const combinedParts = new Set([...amParts, ...ebayParts]);
  const ebayOnlyParts = new Set([...ebayParts].filter(pn => !amParts.has(pn)));

  const catalogNames = new Map();
  const catalogParts = new Set();
  for (const p of catalog) {
    const pn = norm(p.part_number);
    if (!pn || !/^\d{11}$/.test(pn)) continue;
    catalogParts.add(pn);
    catalogNames.set(pn, p.part_name || '');
  }

  const db = new Database(path.join(ROOT, 'data/stihl_database.db'), { readonly: true });
  const fitsAll = db.prepare('SELECT DISTINCT canonical_model_id, part_number, source_id FROM model_part_fitments').all();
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
  const modelPartsNonGhs = new Map();

  for (const f of fitsAll) {
    const pn = norm(f.part_number);
    if (!pn || !catalogParts.has(pn)) continue;
    const mid = String(f.canonical_model_id || '').toLowerCase().replace(/^stihl_/, '');
    if (!modelPartsAll.has(mid)) modelPartsAll.set(mid, new Set());
    modelPartsAll.get(mid).add(pn);
    if (f.source_id !== 'ghs') {
      if (!modelPartsNonGhs.has(mid)) modelPartsNonGhs.set(mid, new Set());
      modelPartsNonGhs.get(mid).add(pn);
    }

    if (!partModels.has(pn)) partModels.set(pn, new Set());
    partModels.get(pn).add(mid);
    if (KEY_MODEL_SET.has(mid)) {
      if (!partKeyModels.has(pn)) partKeyModels.set(pn, new Set());
      partKeyModels.get(pn).add(mid);
    }
    const gsc = gscScoreByModel.get(mid) || 0;
    if (gsc > (partGscScore.get(pn) || 0)) partGscScore.set(pn, gsc);
  }

  let modelsAmNonGhs = 0, modelsAmAll = 0, modelsCombNonGhs = 0, modelsCombAll = 0, gscCoveredParts = 0, gscUncoveredParts = 0;
  for (const m of (stihlDb.models || [])) {
    const c = (m.slug || m.id).toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const alt = m.id.toLowerCase().replace(/^stihl_/, '');
    const sAll = modelPartsAll.get(c) || modelPartsAll.get(alt) || new Set();
    const sNg = modelPartsNonGhs.get(c) || modelPartsNonGhs.get(alt) || new Set();
    if ([...sAll].some(p => amParts.has(p))) modelsAmAll++;
    if ([...sNg].some(p => amParts.has(p))) modelsAmNonGhs++;
    if ([...sAll].some(p => combinedParts.has(p))) modelsCombAll++;
    if ([...sNg].some(p => combinedParts.has(p))) modelsCombNonGhs++;
  }

  const gscPriorityPartSet = new Set();
  for (const gid of gscScoreByModel.keys()) {
    for (const pn of (modelPartsAll.get(gid) || [])) gscPriorityPartSet.add(pn);
  }
  for (const pn of gscPriorityPartSet) {
    if (combinedParts.has(pn)) gscCoveredParts++;
    else gscUncoveredParts++;
  }

  // Load Phase 87..95 caches + evidence pools read-only
  const shNl = {}, shDe = {}, ckNl = {}, ckDe = {}, dealer = {};
  const PHASES = ['phase87', 'phase87_1', 'phase87_2', 'phase87_3', 'phase88', 'phase89', 'phase90', 'phase92', 'phase93', 'phase94', 'phase95'];
  for (const ph of PHASES) {
    Object.assign(shNl, readOpt(`output/${ph}/search_hits_amazon_nl.json`, {}));
    Object.assign(shDe, readOpt(`output/${ph}/search_hits_amazon_de.json`, {}));
    Object.assign(ckNl, readOpt(`output/${ph}/product_checks_amazon_nl.json`, {}));
    Object.assign(ckDe, readOpt(`output/${ph}/product_checks_amazon_de.json`, {}));
    Object.assign(dealer, readOpt(`output/${ph}/dealer_corroboration.json`, {}));
  }

  const pool93 = readOpt('output/phase93/needs_evidence_pool.json', { items: [] }).items || [];
  const pool93ByPart = new Map();
  for (const it of pool93) {
    const pn = norm(it.part_number);
    if (!pn || amSlots.has(`${pn}|${it.mkt || 'amazon.nl'}`)) continue;
    if (!pool93ByPart.has(pn)) pool93ByPart.set(pn, []);
    pool93ByPart.get(pn).push(it);
  }

  const enr94Dossiers = readOpt('output/phase94/evidence_enrichment.json', { dossiers: {} }).dossiers || {};
  const suspendedParts = new Set(
    (amazonReg.offers || []).filter(o => o.status === 'SUSPENDED' || o.status === 'RESEARCH_REQUIRED').map(o => norm(o.part_number))
  );

  // Also index Phase 95 open NEEDS_EVIDENCE slots per part
  const p95OpenReasonsByPart = new Map();
  const batchDir = path.join(ROOT, 'output/phase95/batches');
  if (fs.existsSync(batchDir)) {
    for (const f of fs.readdirSync(batchDir).filter(x => x.endsWith('.json'))) {
      const b = readOpt(`output/phase95/batches/${f}`, {});
      for (const ne of (b.needs_evidence || [])) {
        if (amSlots.has(`${ne.part_number}|${ne.mkt}`)) continue;
        if (!p95OpenReasonsByPart.has(ne.part_number)) p95OpenReasonsByPart.set(ne.part_number, new Set());
        p95OpenReasonsByPart.get(ne.part_number).add(`${ne.mkt}:${ne.reason}`);
      }
    }
  }

  const countCleanExactHits = (pn, shMap) => {
    const hits = (shMap[pn]?.hits || []).filter(h => {
      if (h.sponsored || !h.asin || !/^B[0-9A-Z]{9}$/.test(h.asin)) return false;
      if (!digits(h.title).includes(pn)) return false;
      if (STRONG_MULTIPACK_RE.test(h.title || '')) return false;
      return true;
    });
    return hits.length;
  };

  function buildCandidateRecord(pn, group) {
    const name = catalogNames.get(pn) || '';
    const models = [...(partModels.get(pn) || [])];
    const keyModels = [...(partKeyModels.get(pn) || [])];
    const gscScore = partGscScore.get(pn) || 0;
    const isWear = WEAR_RE.test(name);
    const neItems = pool93ByPart.get(pn) || [];
    const enr = enr94Dossiers[pn] || null;
    const hasDealer = Boolean(dealer[pn]?.hits?.length);
    const hasSearchNl = Boolean(shNl[pn]);
    const hasSearchDe = Boolean(shDe[pn]);
    const exactNl = countCleanExactHits(pn, shNl);
    const exactDe = countCleanExactHits(pn, shDe);
    const p95Reasons = [...(p95OpenReasonsByPart.get(pn) || [])];
    const hasRetryable200 = neItems.some(x => x.status === 'NEEDS_EVIDENCE' || (ckNl[x.asin]?.http_status === 200 && !ckNl[x.asin]?.listed) || (ckDe[x.asin]?.http_status === 200 && !ckDe[x.asin]?.listed));
    const ebayList = ebayByPart.get(pn) || [];
    const ebayFirst = ebayList[0] || null;

    // Score prioritizes actionable yield & commercial/GSC value without touching bad matches:
    // - Parts not yet searched on Amazon get a strong boost (fresh discovery vs already-exhausted parts!)
    // - Exact cached hits / NEEDS_EVIDENCE / archive evidence get high recovery score
    // - Key models (17 prompt models) + GSC priority models + wear parts get strong commercial boost
    let score = 0;
    if (!hasSearchNl && !hasSearchDe) score += 260;
    else if (!hasSearchNl || !hasSearchDe) score += 170;
    if (exactNl + exactDe > 0) score += 240 + Math.min((exactNl + exactDe) * 20, 80);
    if (neItems.length > 0) score += 120;
    if (hasRetryable200) score += 60;
    if (enr || hasDealer) score += 80;
    if (suspendedParts.has(pn)) score += 70;
    if (keyModels.length > 0) score += 180 + Math.min(keyModels.length * 25, 100);
    if (gscScore > 0) score += 90 + Math.min(Math.round(gscScore / 5), 60);
    if (isWear) score += 110;
    score += Math.min(models.length * 6, 90);
    if (/^\d{4}\s/.test(name) || !name || /\uFFFD/.test(name)) score -= 250; // Skip broken/unnamed catalog entries

    const formatted = formatPart(pn);
    const queries = [`STIHL ${formatted}`];
    if (ebayFirst?.brand && ebayFirst.brand.toUpperCase() !== 'STIHL' && !/generic|unbranded|markenlos/i.test(ebayFirst.brand)) {
      queries.push(`${formatted} ${ebayFirst.brand}`);
    }
    queries.push(formatted);

    return {
      part_number: pn,
      part_number_formatted: formatted,
      part_name: name,
      group,
      priority_score: score,
      key_models: keyModels,
      gsc_score: gscScore,
      model_count: models.length,
      is_wear: isWear,
      need_nl: !amSlots.has(`${pn}|amazon.nl`),
      need_de: !amSlots.has(`${pn}|amazon.de`),
      cached_search_nl: hasSearchNl,
      cached_search_de: hasSearchDe,
      exact_hits_nl: exactNl,
      exact_hits_de: exactDe,
      needs_evidence_slots: neItems.length,
      has_archive_or_dealer: Boolean(enr || hasDealer),
      phase95_blockers: p95Reasons,
      ebay_corroboration: ebayFirst ? {
        active_offers: ebayList.length,
        brands: [...new Set(ebayList.map(x => x.brand).filter(Boolean))],
        gtins: [...new Set(ebayList.map(x => x.gtin).filter(Boolean))],
        sample_title: String(ebayFirst.title || '').slice(0, 140)
      } : null,
      queries
    };
  }

  const allGroupA = [...ebayOnlyParts]
    .filter(pn => catalogParts.has(pn))
    .map(pn => buildCandidateRecord(pn, 'GROUP_A_EBAY_ONLY'))
    .filter(c => c.priority_score > 0)
    .sort((a, b) => b.priority_score - a.priority_score || b.model_count - a.model_count || a.part_number.localeCompare(b.part_number));

  const allGroupB = [...catalogParts]
    .filter(pn => !combinedParts.has(pn))
    .map(pn => buildCandidateRecord(pn, 'GROUP_B_ZERO_LINK'))
    .filter(c => c.model_count > 0 && c.priority_score >= 150) // must fit >= 1 model & be a meaningful/clean part
    .sort((a, b) => b.priority_score - a.priority_score || b.key_models.length - a.key_models.length || b.model_count - a.model_count || a.part_number.localeCompare(b.part_number));

  const groupA = allGroupA.slice(0, 250);
  const reserveA = allGroupA.slice(250, 450);
  const groupB = allGroupB.slice(0, 250);
  const reserveB = allGroupB.slice(250, 450);

  const baseline = {
    phase: '100',
    generated_at: new Date().toISOString(),
    amazon: {
      active_total: amActive.length,
      active_nl: amNl.length,
      active_de: amDe.length,
      unique_parts: amParts.size,
      models_covered_non_ghs: modelsAmNonGhs,
      models_covered_all_fitments: modelsAmAll,
      models_total: (stihlDb.models || []).length,
      suspended: (amazonReg.offers || []).filter(o => o.status === 'SUSPENDED').length,
      research_required: (amazonReg.offers || []).filter(o => o.status === 'RESEARCH_REQUIRED').length,
      verified_inactive: (amazonReg.offers || []).filter(o => o.status === 'VERIFIED').length
    },
    ebay: {
      active_total: ebayActive.length,
      unique_parts: ebayParts.size,
      ebay_only_parts: ebayOnlyParts.size
    },
    combined: {
      unique_parts: combinedParts.size,
      models_covered_non_ghs: modelsCombNonGhs,
      models_covered_all_fitments: modelsCombAll,
      catalog_parts: catalogParts.size,
      catalog_uncovered_parts: catalogParts.size - combinedParts.size,
      gsc_priority_models_count: gscScoreByModel.size,
      gsc_priority_parts_total: gscPriorityPartSet.size,
      gsc_priority_parts_uncovered: gscUncoveredParts
    },
    needs_evidence_pool_93_open: pool93ByPart.size,
    phase95_recoverable_remaining: 502
  };

  const queueDoc = {
    phase: '100',
    generated_at: new Date().toISOString(),
    baseline,
    summary: {
      primary_total: groupA.length + groupB.length,
      group_a_ebay_only_count: groupA.length,
      group_a_pool_eligible: allGroupA.length,
      group_a_unsearched_either_mkt: groupA.filter(x => !x.cached_search_nl || !x.cached_search_de).length,
      group_a_with_cached_exact_hits: groupA.filter(x => x.exact_hits_nl + x.exact_hits_de > 0).length,
      group_a_with_gsc_or_key_models: groupA.filter(x => x.gsc_score > 0 || x.key_models.length > 0).length,
      group_b_zero_link_count: groupB.length,
      group_b_pool_eligible: allGroupB.length,
      group_b_unsearched_either_mkt: groupB.filter(x => !x.cached_search_nl || !x.cached_search_de).length,
      group_b_with_cached_exact_hits: groupB.filter(x => x.exact_hits_nl + x.exact_hits_de > 0).length,
      group_b_with_key_models: groupB.filter(x => x.key_models.length > 0).length,
      group_b_with_gsc_models: groupB.filter(x => x.gsc_score > 0).length,
      reserve_a_count: reserveA.length,
      reserve_b_count: reserveB.length
    },
    group_a: groupA,
    group_b: groupB,
    reserve_a: reserveA,
    reserve_b: reserveB
  };

  writeJsonAtomic(path.join(OUT100, 'PHASE100_BASELINE.json'), baseline);
  writeJsonAtomic(path.join(OUT100, 'queue.json'), queueDoc);
  console.log('Baseline:', JSON.stringify(baseline, null, 2));
  console.log('Queue summary:', JSON.stringify(queueDoc.summary, null, 2));
}

main();
