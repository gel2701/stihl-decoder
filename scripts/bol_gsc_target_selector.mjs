/**
 * scripts/bol_gsc_target_selector.mjs
 *
 * Selects up to 100 unresearched product targets for Bol Phase 2 discovery,
 * prioritized by the most recent GSC data (2026-11-02 to 2026-11-29) and
 * live production buyable-parts coverage:
 *   ~70% GSC priorities (Group 1: Zero-Buy -> Group 2: No-NL-Buy -> Group 3: Amazon/eBay without Bol)
 *   ~30% Other parts without any buy link (Group 4)
 *
 * Excludes already-researched Batch 1 targets, except 07815161331 (SynthPlus 1L)
 * which is explicitly queued for identity-proof re-investigation in Phase 2.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { searchIntelligentParts } from '../src/search/IntelligentPartsSearchEngine.js';
import { collectBuyablePartsSnapshot } from '../src/databaseMonitor.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const PROD_BUYABLE_CACHE = '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/3fa6a411-d50d-4e45-adb8-d5466bb47662/scratch/phase3_prod_before_buyable.json';
const OUTPUT_PATH = path.join(ROOT, 'output', 'bol', 'bol_phase3_targets_100.json');

const MAINTENANCE_KEYWORDS = [
  'luchtfilter', 'air filter', 'brandstoffilter', 'fuel filter', 'bougie', 'spark plug',
  'zaagketting', 'ketting', 'chain', 'zaagblad', 'guide bar', 'kettingwiel', 'sprocket',
  'carburateur', 'carburetor', 'membraan', 'pakking', 'gasket', 'starter', 'trekstater',
  'olie', 'oil', 'vet', 'grease', 'servicekit', 'service kit', 'maaikop', 'maaidraad',
  'trimmer', 'brandstofslang', 'impulse', 'zuiger', 'piston', 'cilinder', 'cylinder',
  'keerring', 'oil seal', 'lager', 'bearing', 'koppeling', 'clutch', 'bobine', 'ignition',
  'luchtfilterdeksel', 'tankdop', 'cap', 'dop', 'mes', 'blade', 'beschermkap'
];

function maintenanceScore(partName = '') {
  const lower = String(partName || '').toLowerCase();
  let score = 0;
  for (let i = 0; i < MAINTENANCE_KEYWORDS.length; i += 1) {
    if (lower.includes(MAINTENANCE_KEYWORDS[i])) {
      score += 10;
    }
  }
  return score;
}

function loadBuyableSnapshot() {
  if (fs.existsSync(PROD_BUYABLE_CACHE)) {
    return JSON.parse(fs.readFileSync(PROD_BUYABLE_CACHE, 'utf8'));
  }
  return collectBuyablePartsSnapshot();
}

function loadKnownEansByPart() {
  const eans = new Map();
  const addEan = (pnRaw, gtinRaw) => {
    const pn = PartNormalizer.normalizePartNumber(pnRaw);
    const gtin = String(gtinRaw || '').replace(/\D/g, '');
    if (!pn || gtin.length < 8 || gtin.length > 14) return;
    if (!eans.has(pn)) eans.set(pn, new Set());
    eans.get(pn).add(gtin);
  };

  try {
    const verified = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/affiliate/verified_offers.json'), 'utf8'));
    for (const row of (verified.offers || Object.values(verified))) {
      if (row && typeof row === 'object') {
        addEan(row.part_number || row.canonical_part_number, row.gtin || row.ean);
      }
    }
  } catch { /* optional */ }

  try {
    const ebay = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/affiliate/ebay_offers.json'), 'utf8'));
    for (const row of (ebay.offers || Object.values(ebay))) {
      if (row && typeof row === 'object') {
        addEan(row.part_number || row.canonical_part_number, row.gtin || row.ean);
      }
    }
  } catch { /* optional */ }

  return eans;
}

function main() {
  const snapshot = loadBuyableSnapshot();
  const buyableSet = new Set(
    (snapshot.buyable_part_numbers || []).map(x => PartNormalizer.normalizePartNumber(x)).filter(Boolean)
  );
  const deliveryMarkets = snapshot.delivery_markets_by_part || {};
  const marketplaceByPart = snapshot.marketplace_by_part || {};
  const nlBuyableSet = new Set();
  for (const [pnRaw, markets] of Object.entries(deliveryMarkets)) {
    const pn = PartNormalizer.normalizePartNumber(pnRaw);
    if (pn && Array.isArray(markets) && markets.some(m => String(m).toUpperCase() === 'NL')) {
      nlBuyableSet.add(pn);
    }
  }

  const bolStore = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/affiliate/bol_offers.json'), 'utf8'));
  const researchedSet = new Set(
    (bolStore.offers || []).map(o => PartNormalizer.normalizePartNumber(o.part_number)).filter(Boolean)
  );
  try {
    const phase2Targets = JSON.parse(fs.readFileSync(path.join(ROOT, 'output/bol/bol_phase2_targets_100.json'), 'utf8'));
    for (const t of (phase2Targets.targets || [])) {
      const pn = PartNormalizer.normalizePartNumber(t.part_number);
      if (pn) researchedSet.add(pn);
    }
  } catch { /* optional */ }
  const researchedBatch1 = researchedSet;

  const catalogRaw = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/parts_catalog.json'), 'utf8'));
  const catalogList = Array.isArray(catalogRaw) ? catalogRaw : (catalogRaw.parts || Object.values(catalogRaw));
  const catalogByPart = new Map();
  for (const row of catalogList) {
    const pn = PartNormalizer.normalizePartNumber(row.part_number);
    if (pn) catalogByPart.set(pn, row);
  }

  const gscBaseline = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/gsc/phase104_keyword_baseline.json'), 'utf8'));
  const knownEans = loadKnownEansByPart();

  // Aggregate GSC queries by part_number and by canonical_model
  const gscPartStats = new Map();
  const gscModelStats = new Map();

  for (const q of (gscBaseline.queries || [])) {
    const clicks = Number(q.clicks || 0);
    const impressions = Number(q.impressions || 0);
    if (q.part_number) {
      const pn = PartNormalizer.normalizePartNumber(q.part_number);
      if (pn && catalogByPart.has(pn)) {
        const cur = gscPartStats.get(pn) || { pn, clicks: 0, impressions: 0, queries: [] };
        cur.clicks += clicks;
        cur.impressions += impressions;
        cur.queries.push(q.query);
        gscPartStats.set(pn, cur);
      }
    }
    const model = q.canonical_model || q.model_family;
    if (model) {
      const cur = gscModelStats.get(model) || { model, clicks: 0, impressions: 0, queries: [] };
      cur.clicks += clicks;
      cur.impressions += impressions;
      cur.queries.push(q.query);
      gscModelStats.set(model, cur);
    }
  }

  const sortedGscParts = [...gscPartStats.values()].sort(
    (a, b) => (b.clicks - a.clicks) || (b.impressions - a.impressions)
  );
  const sortedGscModels = [...gscModelStats.values()].sort(
    (a, b) => (b.clicks - a.clicks) || (b.impressions - a.impressions)
  );

  // Build candidate pools for Group 1 (zero-buy), Group 2 (no-NL-buy), Group 3 (has NL buy, no Bol)
  const seen = new Set();
  const group1ZeroBuy = [];
  const group2NoNlBuy = [];
  const group3HasNlNoBol = [];

  const classifyAndPush = (pn, meta) => {
    if (!pn || !catalogByPart.has(pn) || seen.has(pn) || researchedBatch1.has(pn)) return;
    seen.add(pn);
    const row = catalogByPart.get(pn);
    const hasAnyBuy = buyableSet.has(pn);
    const hasNlBuy = nlBuyableSet.has(pn);
    const entry = {
      part_number: pn,
      part_number_display: row.part_number_display || pn,
      part_name: row.part_name_normalized || row.part_name || '',
      part_name_raw: row.part_name || '',
      known_eans: [...(knownEans.get(pn) || [])],
      existing_marketplaces: marketplaceByPart[pn] || [],
      existing_delivery_markets: deliveryMarkets[pn] || [],
      ...meta
    };
    if (!hasAnyBuy) {
      entry.priority_group = 'GSC_ZERO_BUY';
      group1ZeroBuy.push(entry);
    } else if (!hasNlBuy) {
      entry.priority_group = 'GSC_NO_NL_BUY';
      group2NoNlBuy.push(entry);
    } else {
      entry.priority_group = 'GSC_AMAZON_EBAY_NO_BOL';
      group3HasNlNoBol.push(entry);
    }
  };

  // 0. Explicitly queue 07815161331 first for SynthPlus identity re-investigation
  if (catalogByPart.has('07815161331')) {
    classifyAndPush('07815161331', {
      source_type: 'EXPLICIT_PHASE2_RECHECK',
      gsc_model: null,
      gsc_clicks: 0,
      gsc_impressions: 0,
      gsc_queries: []
    });
  }

  // 1. Direct GSC part-number queries
  for (const gp of sortedGscParts) {
    classifyAndPush(gp.pn, {
      source_type: 'GSC_PART_QUERY',
      gsc_model: null,
      gsc_clicks: gp.clicks,
      gsc_impressions: gp.impressions,
      gsc_queries: gp.queries.slice(0, 5)
    });
  }

  // 2. Top GSC models -> compatible maintenance & replacement parts
  for (const gm of sortedGscModels.slice(0, 35)) {
    const res = searchIntelligentParts(gm.model, { limit: 80 });
    const results = (res?.results || [])
      .filter(r => Array.isArray(r.compatible_models) && r.compatible_models.length > 0)
      .sort((a, b) => maintenanceScore(b.part_name) - maintenanceScore(a.part_name));

    let addedForModel = 0;
    for (const r of results) {
      if (addedForModel >= 6) break;
      const pn = PartNormalizer.normalizePartNumber(r.part_number);
      if (!pn || seen.has(pn) || researchedBatch1.has(pn)) continue;
      const beforeLen = group1ZeroBuy.length + group2NoNlBuy.length + group3HasNlNoBol.length;
      classifyAndPush(pn, {
        source_type: 'GSC_MODEL_COMPATIBLE_PART',
        gsc_model: gm.model,
        gsc_clicks: gm.clicks,
        gsc_impressions: gm.impressions,
        gsc_queries: gm.queries.slice(0, 3)
      });
      const afterLen = group1ZeroBuy.length + group2NoNlBuy.length + group3HasNlNoBol.length;
      if (afterLen > beforeLen) addedForModel += 1;
    }
  }

  // Select up to 70 GSC priority targets: Group 1 -> Group 2 -> Group 3
  const gscSelected = [
    ...group1ZeroBuy,
    ...group2NoNlBuy,
    ...group3HasNlNoBol
  ].slice(0, 70);

  // Group 4: Other non-GSC parts without any buy link (~30 targets, backfill if needed)
  const targetRemaining = 100 - gscSelected.length;
  const group4Pool = [];
  for (const row of catalogList) {
    const pn = PartNormalizer.normalizePartNumber(row.part_number);
    if (!pn || seen.has(pn) || researchedBatch1.has(pn) || buyableSet.has(pn)) continue;
    const score = maintenanceScore(row.part_name_normalized || row.part_name);
    if (score > 0 || knownEans.has(pn)) {
      group4Pool.push({
        part_number: pn,
        part_number_display: row.part_number_display || pn,
        part_name: row.part_name_normalized || row.part_name || '',
        part_name_raw: row.part_name || '',
        known_eans: [...(knownEans.get(pn) || [])],
        existing_marketplaces: [],
        existing_delivery_markets: [],
        priority_group: 'OTHER_ZERO_BUY',
        source_type: 'CATALOG_MAINTENANCE_ZERO_BUY',
        gsc_model: null,
        gsc_clicks: 0,
        gsc_impressions: 0,
        gsc_queries: [],
        _score: score + (knownEans.has(pn) ? 5 : 0)
      });
    }
  }
  group4Pool.sort((a, b) => b._score - a._score);
  const otherSelected = group4Pool.slice(0, targetRemaining).map(({ _score, ...rest }) => rest);

  const selected = [...gscSelected, ...otherSelected].slice(0, 100);

  const payload = {
    schema_version: 'bol-phase2-targets-v1',
    generated_at: new Date().toISOString(),
    gsc_measurement: {
      source_file: gscBaseline.source_file,
      start_date: gscBaseline.measurement?.start || '2026-11-02',
      end_date: gscBaseline.measurement?.end || '2026-11-29',
      imported_at: '2026-12-02'
    },
    counts: {
      total_selected: selected.length,
      gsc_total: gscSelected.length,
      gsc_zero_buy: gscSelected.filter(x => x.priority_group === 'GSC_ZERO_BUY').length,
      gsc_no_nl_buy: gscSelected.filter(x => x.priority_group === 'GSC_NO_NL_BUY').length,
      gsc_amazon_ebay_no_bol: gscSelected.filter(x => x.priority_group === 'GSC_AMAZON_EBAY_NO_BOL').length,
      other_zero_buy: otherSelected.length,
      pool_sizes: {
        group1_gsc_zero_buy: group1ZeroBuy.length,
        group2_gsc_no_nl_buy: group2NoNlBuy.length,
        group3_gsc_amazon_ebay_no_bol: group3HasNlNoBol.length,
        group4_other_zero_buy: group4Pool.length
      }
    },
    top_gsc_models_inspected: sortedGscModels.slice(0, 20).map(m => ({
      model: m.model,
      clicks: m.clicks,
      impressions: m.impressions
    })),
    top_gsc_parts_inspected: sortedGscParts.slice(0, 20).map(p => ({
      part_number: p.pn,
      clicks: p.clicks,
      impressions: p.impressions,
      has_any_buy: buyableSet.has(p.pn),
      has_nl_buy: nlBuyableSet.has(p.pn)
    })),
    targets: selected
  };

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(JSON.stringify(payload.counts, null, 2));
}

main();
