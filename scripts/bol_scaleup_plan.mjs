/**
 * scripts/bol_scaleup_plan.mjs
 *
 * Builds a deterministic, deduplicated, resumable 1,000-target acquisition plan
 * divided into 10 batches of 100 targets (`batch_01`..`batch_10`):
 *   - Batches 1..5 (500 targets): primary execution round
 *   - Batches 6..10 (500 targets): expansion reserve if < 50 ACTIVE after 500
 *
 * Target types:
 *   - PART_BACKLOG_RECHECK: existing Bol NEEDS_EVIDENCE / stale items
 *   - GSC_PART: UX-2 & GSC part targets (Priority 1 zero-buy -> Priority 2 no-NL -> Priority 3 missing Bol)
 *   - MODEL_PRODUCT_TYPE: UX-2 & GSC top models x commercial product types
 *   - CATALOG_MAINTENANCE_PART: high-fitment maintenance/wear OEM parts (zero-buy / no-NL first)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { searchIntelligentParts } from '../src/search/IntelligentPartsSearchEngine.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const BUYABLE_PATH = path.join(ROOT, 'output/bol/scaleup_prod_baseline_buyable.json');
const BOL_STORE_PATH = path.join(ROOT, 'data/affiliate/bol_offers.json');
const UX2_HANDOFF_PATH = path.join(ROOT, 'output/ux2/gsc_acquisition_handoff.json');
const GSC_BASELINE_PATH = path.join(ROOT, 'data/gsc/phase104_keyword_baseline.json');
const CATALOG_PATH = path.join(ROOT, 'data/parts_catalog.json');
const PLAN_OUT_PATH = path.join(ROOT, 'output/bol/scaleup_target_plan.json');

const MAINTENANCE_KEYWORDS = [
  ['luchtfilter', 25], ['air filter', 25], ['brandstoffilter', 25], ['fuel filter', 25],
  ['bougie', 25], ['spark plug', 25], ['zaagketting', 25], ['saw chain', 25],
  ['zaagblad', 22], ['guide bar', 22], ['carburateur', 24], ['carburetor', 24],
  ['service kit', 25], ['servicekit', 25], ['onderhoudsset', 25],
  ['maaikop', 22], ['mowing head', 22], ['autocut', 24], ['polycut', 24],
  ['kettingwiel', 20], ['sprocket', 20], ['trekstarter', 20], ['starter', 18],
  ['membraan', 18], ['diaphragm', 18], ['pakking', 16], ['gasket', 16],
  ['tankdop', 20], ['fuel cap', 20], ['olie', 16], ['vet', 16], ['grease', 16],
  ['bobine', 18], ['ignition', 18], ['koppeling', 18], ['clutch', 18],
  ['v-snaar', 20], ['riem', 18], ['belt', 18], ['mes', 18], ['blade', 18],
  ['zuiger', 16], ['piston', 16], ['cilinder', 16], ['cylinder', 16],
  ['brandstofslang', 18], ['fuel hose', 18], ['oliepomp', 16], ['oil pump', 16]
];

function scoreMaintenance(name = '') {
  const lower = String(name || '').toLowerCase();
  let score = 0;
  for (const [kw, pts] of MAINTENANCE_KEYWORDS) {
    if (lower.includes(kw)) score += pts;
  }
  return score;
}

function loadKnownEans() {
  const map = new Map();
  const add = (pnRaw, gtinRaw) => {
    const pn = PartNormalizer.normalizePartNumber(pnRaw);
    const gtin = String(gtinRaw || '').replace(/\D/g, '');
    if (!pn || gtin.length < 8 || gtin.length > 14) return;
    if (!map.has(pn)) map.set(pn, new Set());
    map.get(pn).add(gtin);
  };
  for (const rel of ['data/affiliate/verified_amazon_registry.json', 'data/affiliate/ebay_offers.json']) {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
      const rows = Array.isArray(data) ? data : (data.offers || Object.values(data));
      for (const r of rows) {
        if (r && typeof r === 'object') add(r.part_number || r.canonical_part_number, r.gtin || r.ean);
      }
    } catch { /* optional */ }
  }
  return map;
}

function main() {
  const buyable = JSON.parse(fs.readFileSync(BUYABLE_PATH, 'utf8'));
  const buyableSet = new Set((buyable.buyable_part_numbers || []).map(p => PartNormalizer.normalizePartNumber(p)).filter(Boolean));
  const deliv = buyable.delivery_markets_by_part || {};
  const mktMap = buyable.marketplace_by_part || {};
  const nlBuyableSet = new Set();
  for (const [pnRaw, mkts] of Object.entries(deliv)) {
    const pn = PartNormalizer.normalizePartNumber(pnRaw);
    if (pn && Array.isArray(mkts) && mkts.some(m => String(m).toUpperCase() === 'NL')) nlBuyableSet.add(pn);
  }

  const bolStore = JSON.parse(fs.readFileSync(BOL_STORE_PATH, 'utf8'));
  const activeBolParts = new Set();
  const activeBolIds = new Set();
  const backlogParts = [];
  for (const o of (bolStore.offers || [])) {
    if (!o) continue;
    const pn = PartNormalizer.normalizePartNumber(o.part_number);
    if (o.status === 'ACTIVE') {
      if (pn) activeBolParts.add(pn);
      if (o.bol_product_id) activeBolIds.add(String(o.bol_product_id));
    } else if (o.status === 'NEEDS_EVIDENCE' && pn) {
      backlogParts.push(o);
    }
  }

  const catalogRaw = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
  const catalogList = Array.isArray(catalogRaw) ? catalogRaw : (catalogRaw.parts || Object.values(catalogRaw));
  const catalogByPart = new Map();
  for (const r of catalogList) {
    const pn = PartNormalizer.normalizePartNumber(r.part_number);
    if (pn) catalogByPart.set(pn, r);
  }

  const knownEans = loadKnownEans();
  const ux2 = JSON.parse(fs.readFileSync(UX2_HANDOFF_PATH, 'utf8'));
  const gscBase = JSON.parse(fs.readFileSync(GSC_BASELINE_PATH, 'utf8'));

  const targets = [];
  const seenKeys = new Set();
  const addTarget = (t) => {
    if (targets.length >= 1000) return false;
    if (!t || !t.target_key || seenKeys.has(t.target_key)) return false;
    seenKeys.add(t.target_key);
    targets.push({ index: targets.length + 1, ...t });
    return true;
  };

  // 1. Existing Bol NEEDS_EVIDENCE backlog rechecks (high yield & already known Bol URLs)
  for (const o of backlogParts) {
    const pn = PartNormalizer.normalizePartNumber(o.part_number);
    if (activeBolParts.has(pn)) continue;
    addTarget({
      target_key: `PART:${pn}`,
      target_type: 'PART_BACKLOG_RECHECK',
      priority_tier: buyableSet.has(pn) ? (nlBuyableSet.has(pn) ? 3 : 2) : 1,
      part_number: pn,
      part_number_display: catalogByPart.get(pn)?.part_number_display || pn,
      part_name: catalogByPart.get(pn)?.part_name_normalized || o.product_type || '',
      existing_bol_product_id: o.bol_product_id,
      existing_product_url: o.product_url,
      missing_evidence: o.missing_evidence || [],
      known_eans: [...(knownEans.get(pn) || [])]
    });
  }

  // 2. UX-2 GSC part_targets missing Bol
  for (const p of (ux2.part_targets || [])) {
    const pn = PartNormalizer.normalizePartNumber(p.part_number);
    if (!pn || activeBolParts.has(pn)) continue;
    addTarget({
      target_key: `PART:${pn}`,
      target_type: 'UX2_GSC_PART',
      priority_tier: buyableSet.has(pn) ? (nlBuyableSet.has(pn) ? 3 : 2) : 1,
      part_number: pn,
      part_number_display: p.part_number_display || pn,
      part_name: p.part_name || '',
      gsc_impressions: p.impressions || 0,
      gsc_clicks: p.clicks || 0,
      compatible_models_sample: p.compatible_models_sample || [],
      known_eans: [...(knownEans.get(pn) || [])]
    });
  }

  // 3. GSC baseline part queries sorted by clicks, impressions, priority
  const gscPartStats = new Map();
  const gscModelStats = new Map();
  for (const q of (gscBase.queries || [])) {
    const clicks = Number(q.clicks || 0);
    const impressions = Number(q.impressions || 0);
    if (q.part_number) {
      const pn = PartNormalizer.normalizePartNumber(q.part_number);
      if (pn && catalogByPart.has(pn) && !activeBolParts.has(pn)) {
        const cur = gscPartStats.get(pn) || { pn, clicks: 0, impressions: 0 };
        cur.clicks += clicks;
        cur.impressions += impressions;
        gscPartStats.set(pn, cur);
      }
    }
    const model = q.canonical_model || q.model_family;
    if (model) {
      const cur = gscModelStats.get(model) || { model, clicks: 0, impressions: 0 };
      cur.clicks += clicks;
      cur.impressions += impressions;
      gscModelStats.set(model, cur);
    }
  }

  const gscPartsSorted = [...gscPartStats.values()].sort((a, b) => {
    const pa = buyableSet.has(a.pn) ? (nlBuyableSet.has(a.pn) ? 3 : 2) : 1;
    const pb = buyableSet.has(b.pn) ? (nlBuyableSet.has(b.pn) ? 3 : 2) : 1;
    if (pa !== pb) return pa - pb;
    return (b.clicks - a.clicks) || (b.impressions - a.impressions);
  });

  for (const gp of gscPartsSorted) {
    const row = catalogByPart.get(gp.pn);
    addTarget({
      target_key: `PART:${gp.pn}`,
      target_type: 'GSC_PART',
      priority_tier: buyableSet.has(gp.pn) ? (nlBuyableSet.has(gp.pn) ? 3 : 2) : 1,
      part_number: gp.pn,
      part_number_display: row?.part_number_display || gp.pn,
      part_name: row?.part_name_normalized || row?.part_name || '',
      gsc_clicks: gp.clicks,
      gsc_impressions: gp.impressions,
      known_eans: [...(knownEans.get(gp.pn) || [])]
    });
  }

  // 4. Collect Priority 1 & 2 maintenance/wear OEM parts for top GSC models first,
  //    then Priority 3 (top GSC models x commercial product types + remaining UX2/GSC),
  //    then Priority 4 (other models & maintenance parts).
  const ux2Models = [...new Set((ux2.model_coverage_targets || []).map(m => m.model_name.split(' / ')[0].trim()))];
  const gscModelsTop = [...gscModelStats.values()]
    .sort((a, b) => (b.clicks - a.clicks) || (b.impressions - a.impressions))
    .map(m => m.model);

  const CORE_MODELS = [
    ...ux2Models,
    ...gscModelsTop,
    'MS 170', 'MS 180', 'MS 181', 'MS 210', 'MS 211', 'MS 230', 'MS 231', 'MS 250', 'MS 251',
    'MS 260', 'MS 261', 'MS 271', 'MS 290', 'MS 291', 'MS 310', 'MS 311', 'MS 361', 'MS 362',
    'MS 390', 'MS 440', 'MS 460', 'MS 660', 'MS 880', 'MS 192 T', 'MS 200 T', 'MS 201 T',
    'MSA 120', 'MSA 140', 'FS 38', 'FS 40', 'FS 45', 'FS 50', 'FS 55', 'FS 56', 'FS 70',
    'FS 80', 'FS 85', 'FS 87', 'FS 90', 'FS 91', 'FS 94', 'FS 100', 'FS 110', 'FS 120',
    'FS 130', 'FS 131', 'FS 200', 'FS 240', 'FS 250', 'FS 300', 'FS 350', 'FS 360', 'FS 400',
    'FS 410', 'FS 450', 'FS 460', 'FS 480', 'HS 45', 'HS 56', 'HS 81', 'HS 82', 'HS 86',
    'BG 56', 'BG 66', 'BG 86', 'BR 350', 'BR 420', 'BR 430', 'BR 450', 'BR 500', 'BR 550',
    'BR 600', 'BR 700', 'BR 800', 'TS 400', 'TS 410', 'TS 420', 'TS 700', 'TS 800', 'KM 56', 'KM 130'
  ];
  const uniqueModels = [...new Set(CORE_MODELS.map(m => m.trim()).filter(Boolean))];

  const productTypesForModel = (model) => {
    const u = model.toUpperCase();
    if (u.startsWith('MSA')) return ['zaagketting', 'zaagblad', 'kettingwiel'];
    if (u.startsWith('MS')) return ['luchtfilter', 'carburateur', 'zaagketting', 'zaagblad', 'bougie', 'service kit', 'trekstarter', 'kettingwiel', 'tankdop'];
    if (u.startsWith('FS') || u.startsWith('KM')) return ['luchtfilter', 'carburateur', 'maaikop', 'maaidraad', 'bougie', 'service kit', 'brandstoffilter'];
    if (u.startsWith('HS')) return ['luchtfilter', 'carburateur', 'bougie', 'heggenschaar mes'];
    if (u.startsWith('BG') || u.startsWith('BR') || u.startsWith('SH')) return ['luchtfilter', 'carburateur', 'bougie', 'service kit', 'brandstoffilter'];
    if (u.startsWith('TS')) return ['luchtfilter', 'aandrijfriem', 'carburateur', 'bougie', 'service kit'];
    return ['luchtfilter', 'bougie', 'carburateur'];
  };

  // Gather maintenance parts for top models + catalog
  const modelPartCandidates = [];
  const seenCandidatePn = new Set();
  for (let mIdx = 0; mIdx < uniqueModels.slice(0, 55).length; mIdx += 1) {
    const model = uniqueModels[mIdx];
    const res = searchIntelligentParts(model, { limit: 60 });
    for (const r of (res?.results || [])) {
      const pn = PartNormalizer.normalizePartNumber(r.part_number);
      if (!pn || activeBolParts.has(pn) || seenKeys.has(`PART:${pn}`) || seenCandidatePn.has(pn)) continue;
      const mScore = scoreMaintenance(r.part_name || '');
      if (mScore <= 0) continue;
      seenCandidatePn.add(pn);
      const tier = buyableSet.has(pn) ? (nlBuyableSet.has(pn) ? 4 : 2) : 1;
      modelPartCandidates.push({
        pn,
        part_number_display: r.part_number_display || catalogByPart.get(pn)?.part_number_display || pn,
        part_name: r.part_name || catalogByPart.get(pn)?.part_name_normalized || '',
        model,
        modelRank: mIdx,
        mScore,
        fitments: Array.isArray(r.compatible_models) ? r.compatible_models.length : 1,
        tier
      });
    }
  }
  for (const row of catalogList) {
    const pn = PartNormalizer.normalizePartNumber(row.part_number);
    if (!pn || activeBolParts.has(pn) || seenKeys.has(`PART:${pn}`) || seenCandidatePn.has(pn)) continue;
    const mScore = scoreMaintenance(row.part_name_normalized || row.part_name || '');
    if (mScore < 20) continue;
    seenCandidatePn.add(pn);
    const tier = buyableSet.has(pn) ? (nlBuyableSet.has(pn) ? 4 : 2) : 1;
    modelPartCandidates.push({
      pn,
      part_number_display: row.part_number_display || pn,
      part_name: row.part_name_normalized || row.part_name || '',
      model: null,
      modelRank: 999,
      mScore,
      fitments: Number(row.compatible_models_count || row.fitment_count || 1),
      tier
    });
  }

  modelPartCandidates.sort((a, b) => (a.tier - b.tier) || (a.modelRank - b.modelRank) || (b.mScore - a.mScore) || (b.fitments - a.fitments));

  // Add top Priority 1 (zero-buy, cap 150) & Priority 2 (no-NL, cap 80) before Priority 3 Model x ProductType
  let p1Added = 0;
  let p2Added = 0;
  for (const c of modelPartCandidates) {
    if (c.tier === 1 && p1Added < 150) {
      if (addTarget({
        target_key: `PART:${c.pn}`,
        target_type: 'CATALOG_MAINTENANCE_PART',
        priority_tier: 1,
        part_number: c.pn,
        part_number_display: c.part_number_display,
        part_name: c.part_name,
        source_model: c.model,
        maintenance_score: c.mScore,
        existing_marketplaces: mktMap[c.pn] || [],
        known_eans: [...(knownEans.get(c.pn) || [])]
      })) p1Added += 1;
    } else if (c.tier === 2 && p2Added < 80) {
      if (addTarget({
        target_key: `PART:${c.pn}`,
        target_type: 'CATALOG_MAINTENANCE_PART',
        priority_tier: 2,
        part_number: c.pn,
        part_number_display: c.part_number_display,
        part_name: c.part_name,
        source_model: c.model,
        maintenance_score: c.mScore,
        existing_marketplaces: mktMap[c.pn] || [],
        known_eans: [...(knownEans.get(c.pn) || [])]
      })) p2Added += 1;
    }
  }

  // Priority 3: Top GSC models x commercial product types (first 240 in primary 500, rest in reserve)
  let mtCount = 0;
  for (const model of uniqueModels.slice(0, 65)) {
    for (const ptype of productTypesForModel(model)) {
      if (mtCount >= 260) break;
      if (addTarget({
        target_key: `MODEL_TYPE:${model}::${ptype}`,
        target_type: 'MODEL_PRODUCT_TYPE',
        priority_tier: 3,
        model_name: model,
        product_type_query: ptype,
        gsc_clicks: gscModelStats.get(model)?.clicks || 0,
        gsc_impressions: gscModelStats.get(model)?.impressions || 0
      })) mtCount += 1;
    }
    if (mtCount >= 260) break;
  }

  // Fill remainder up to 1000: remaining tier 1/2 parts, remaining model x product types, and tier 4 maintenance parts
  for (const c of modelPartCandidates) {
    if (targets.length >= 1000) break;
    addTarget({
      target_key: `PART:${c.pn}`,
      target_type: 'CATALOG_MAINTENANCE_PART',
      priority_tier: c.tier,
      part_number: c.pn,
      part_number_display: c.part_number_display,
      part_name: c.part_name,
      source_model: c.model,
      maintenance_score: c.mScore,
      existing_marketplaces: mktMap[c.pn] || [],
      known_eans: [...(knownEans.get(c.pn) || [])]
    });
  }

  for (const model of uniqueModels) {
    if (targets.length >= 1000) break;
    for (const ptype of productTypesForModel(model)) {
      if (targets.length >= 1000) break;
      addTarget({
        target_key: `MODEL_TYPE:${model}::${ptype}`,
        target_type: 'MODEL_PRODUCT_TYPE',
        priority_tier: 4,
        model_name: model,
        product_type_query: ptype,
        gsc_clicks: gscModelStats.get(model)?.clicks || 0,
        gsc_impressions: gscModelStats.get(model)?.impressions || 0
      });
    }
  }

  // Chunk into 10 resumable batches of 100
  const batches = [];
  for (let i = 0; i < targets.length; i += 100) {
    const idx = Math.floor(i / 100) + 1;
    batches.push({
      batch_id: `batch_${String(idx).padStart(2, '0')}`,
      batch_number: idx,
      role: idx <= 5 ? 'PRIMARY_500' : 'RESERVE_1000',
      size: Math.min(100, targets.length - i),
      targets: targets.slice(i, i + 100)
    });
  }

  const summary = {
    total_targets: targets.length,
    batches_count: batches.length,
    by_type: targets.reduce((acc, t) => { acc[t.target_type] = (acc[t.target_type] || 0) + 1; return acc; }, {}),
    by_priority_tier: targets.reduce((acc, t) => { acc[t.priority_tier] = (acc[t.priority_tier] || 0) + 1; return acc; }, {}),
    primary_500_breakdown: targets.slice(0, 500).reduce((acc, t) => { acc[t.target_type] = (acc[t.target_type] || 0) + 1; return acc; }, {}),
    primary_500_by_tier: targets.slice(0, 500).reduce((acc, t) => { acc[t.priority_tier] = (acc[t.priority_tier] || 0) + 1; return acc; }, {})
  };

  fs.writeFileSync(PLAN_OUT_PATH, JSON.stringify({ generated_at: new Date().toISOString(), summary, batches }, null, 2) + '\n');
  console.log('SCALEUP_PLAN_SUMMARY:', JSON.stringify(summary, null, 2));
}

main();
