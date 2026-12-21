#!/usr/bin/env node
/**
 * scripts/build_wave7_seo_expansion.mjs
 *
 * Wave 7 — Controlled SEO Expansion on High-Quality, Commercially Valuable,
 * Machine-Compatible Dutch Part Pages (target >= 2,500 total indexable pages).
 *
 * Strictly enforces H1-H7 quality gates:
 *   - Canonical catalog part number (11 digits)
 *   - Fits >= 1 published model with renderable parts page (0 orphan indexation)
 *   - Valid clean Dutch technical name (no ENCODING_UNRESOLVED, no MISSING, no generic fallback
 *     "Onderdeel xxxx xxx xxxx", no retailer spam, passes NON_NL check)
 *   - Commercially active direct offer on Amazon (NL/DE ACTIVE) or eBay (NL/DE ACTIVE / live snapshot)
 *   - Deduplicated against all 843 Pilot + Wave 1-4 cohorts (preserves existing cohorts intact)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { PartNameNormalizer } from '../src/parts/PartNameNormalizer.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { resolveRuntimeActiveAmazonOffers } from '../src/databaseMonitor.js';
import { loadEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';
import { SERVICE_KITS_REGISTRY } from '../src/data/serviceKitsRegistry.js';
import {
  getPreWave7IndexablePartsSet,
  resetRegistryCache,
  getAllIndexablePartsList,
  MAX_WAVE7_COHORT_SIZE
} from '../src/seo/PartIndexationRegistry.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const NON_NL_RE = /\b(?:screw|nut|bolt|washer|plate|cover|housing|holder|bracket|lever|shaft|pin|bushing|bush|sleeve|spring|seal|gasket|hose|pipe|cable|wire|switch|handle|guard|shield|plug|cap|tank|valve|pump|gear|wheel|roller|bearing|clutch|brake|bar|chain|blade|head|line|spool|clamp|hook|arm|rod|support|spacer|collar|insert|guide|rail|body|box|case|knob|grip|button|coil|fan|impeller|baffle|deflector|duct|tube|nozzle|jet|needle|float|bowl|throttle|choke(?!-as\b)|primer|bulb|boot|damper|buffer|mount|strap|harness|belt|pulley|sprocket|hub|flange|axle|tire|tyre|seat|chute|catcher|bag|auger|bit|tool|wrench|spanner|key|gauge|tester|manual|instruction|terminal|fuse|relay|battery|charger|engine|cylinder|piston|crankcase|crankshaft|flywheel|ignition|carburetor|carburettor|muffler|exhaust|starter|manifold|schraube|mutter|scheibe|deckel|gehäuse|halter|hebel|welle|stift|buchse|hülse|feder|dichtung|schlauch|schalter|griff|schutz|stecker|stopfen|ventil|pumpe|rad|kupplung|bremse|schiene|kette|messer|kopf|faden|satz|klemme|haken|stange|stütze|kasten|düse|nadel|vergaser|auspuff|zylinder|kolben|kurbelwelle|anwerfer|zündspule|zündkerze|assembly|assy)\b/i;
const GENERIC_HARDWARE_REGEX = /^(?:[a-z\-]+\s+){0,3}(?:screws?|bolts?|nuts?|washers?|rivets?|pins?|circlips?|e-clips?|snap rings?|o-rings?|grommets?|caps?|sleeves?|balls?|keys?|plugs?|clips?|clamps?|spacers?|bushings?|retaining rings?)\b|^kraagschroef$/i;
const HISTORICAL_NON_INDEXABLE_CONTROLS = new Set(['11210071001', '11270201216', '90223410980', '92143200700', '00000071043', '11171229000', '42411226600', '11280201250']);
const ghsPilotSample = readJson('output/phase58a/GHS_NEW_PARTS.json', null);
if (Array.isArray(ghsPilotSample)) {
  for (const s of ghsPilotSample.slice(0, 10)) {
    const pn = PartNormalizer.normalizePartNumber(s?.part_number);
    if (pn) HISTORICAL_NON_INDEXABLE_CONTROLS.add(pn);
  }
}
const WEAR_PRIORITY_RE = /\b(?:carburateur|carburett?or|membraan|diaphragm|reparatieset|repair\s*kit|luchtfilter|air\s*filter|brandstoffilter|fuel\s*filter|bougie|spark\s*plug|zuiger|piston|cilinder|cylinder|zuigerveer|piston\s*ring|keerring|oil\s*seal|krukas|crankshaft|lagers?|bearing|koppeling|clutch|koppelingstrommel|kettingwiel|sprocket|ontstekings|ignition|repeteerstarter|recoil|startkoord|starter|oliepomp|oil\s*pump|demper|buffer|brandstofslang|slang|maaimes|maaikop|zaagblad|zaagketting|service\s*kit|onderhouds?set)\b/i;

function readJson(relPath, fb = null) {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, relPath), 'utf8'));
  } catch {
    return fb;
  }
}

function writeJsonAtomic(relPath, data) {
  const full = path.join(ROOT, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  const tmp = `${full}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2).replace(/\r\n/g, '\n') + '\n', 'utf8');
  fs.renameSync(tmp, full);
}

async function fetchLiveBuyableParts() {
  try {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 5000);
    const res = await fetch('https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json', { signal: c.signal });
    clearTimeout(t);
    if (!res.ok) return new Set();
    const doc = await res.json();
    return new Set((doc?.buyable_part_numbers || []).map(p => PartNormalizer.normalizePartNumber(p)).filter(Boolean));
  } catch {
    return new Set();
  }
}

async function main() {
  const targetTotal = Math.max(2500, Number(process.argv.includes('--target') ? process.argv[process.argv.indexOf('--target') + 1] : 2750));
  const useLive = !process.argv.includes('--no-live');
  const incremental = process.argv.includes('--incremental');

  const stihlDb = readJson('data/stihl_database.json', { models: [] });
  const catalog = readJson('data/parts_catalog.json', { parts: [] });
  const amazonDoc = readJson('data/affiliate/verified_amazon_registry.json', { offers: [] });
  const ebayDoc = loadEbayOfferStore(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'));
  const liveBuyable = useLive ? await fetchLiveBuyableParts() : new Set();

  const activeAmazon = resolveRuntimeActiveAmazonOffers(amazonDoc.offers || []);
  const activeAmazonByPn = new Set(activeAmazon.map(o => PartNormalizer.normalizePartNumber(o.part_number)).filter(Boolean));
  const activeEbayByPn = new Set((ebayDoc.offers || []).filter(o => o.status === 'ACTIVE').map(o => PartNormalizer.normalizePartNumber(o.part_number)).filter(Boolean));
  const buyableAll = new Set([...activeAmazonByPn, ...activeEbayByPn, ...liveBuyable]);

  // GSC query prioritization
  const gscBaseline = readJson('data/seo/keyword_baseline.json', null);
  const gscParts = new Set();
  for (const row of (gscBaseline?.top_queries || gscBaseline?.queries || [])) {
    const m = String(row.query || '').replace(/[\s\-]/g, '').match(/\b\d{11}\b/);
    if (m) gscParts.add(m[0]);
  }
  const kitParts = new Set((SERVICE_KITS_REGISTRY?.kits || []).map(k => PartNormalizer.normalizePartNumber(k.part_number)).filter(Boolean));

  // Published models that render real parts pages
  const publishedIds = new Set();
  for (const m of (stihlDb.models || [])) {
    if (m.data_status === 'EVIDENCE_STORE_LINKED') continue;
    if (!PartCatalogResolver.hasPartsForModel(m, stihlDb)) continue;
    publishedIds.add((m.slug || m.id).toLowerCase().replace(/[^a-z0-9]+/g, '_'));
  }

  const db = new Database(path.join(ROOT, 'data', 'stihl_database.db'), { readonly: true });
  const fitRows = db.prepare(`
    SELECT part_number, canonical_model_id, section_name
    FROM model_part_fitments
  `).all();
  db.close();

  const partFitStats = new Map();
  for (const row of fitRows) {
    const pn = PartNormalizer.normalizePartNumber(row.part_number);
    if (!pn) continue;
    let st = partFitStats.get(pn);
    if (!st) {
      st = { allModels: new Set(), pubModels: new Set(), sections: new Set(), fitCount: 0 };
      partFitStats.set(pn, st);
    }
    st.fitCount++;
    if (row.canonical_model_id) {
      st.allModels.add(row.canonical_model_id);
      if (publishedIds.has(row.canonical_model_id)) st.pubModels.add(row.canonical_model_id);
    }
    if (row.section_name && !['Unresolved Diagram Section', 'Algemene sectie', 'general_unresolved'].includes(row.section_name)) {
      st.sections.add(row.section_name);
    }
  }

  const preWave7Set = getPreWave7IndexablePartsSet();
  const maxNewAllowed = Math.min(MAX_WAVE7_COHORT_SIZE, Math.max(0, targetTotal - preWave7Set.size));

  const rejected = {
    NOT_BUYABLE: 0,
    NO_PUBLISHED_MODEL: 0,
    GENERIC_HARDWARE_OR_CONTROL: 0,
    UNRESOLVED_OR_FALLBACK_NAME: 0,
    NON_DUTCH_NAME: 0
  };
  const candidates = [];

  for (const p of (catalog.parts || [])) {
    const pn = PartNormalizer.normalizePartNumber(p.part_number);
    if (!pn || preWave7Set.has(pn)) continue;

    if (!buyableAll.has(pn)) { rejected.NOT_BUYABLE++; continue; }
    const st = partFitStats.get(pn);
    if (!st || st.pubModels.size === 0) { rejected.NO_PUBLISHED_MODEL++; continue; }
    if (HISTORICAL_NON_INDEXABLE_CONTROLS.has(pn) || GENERIC_HARDWARE_REGEX.test(p.part_name || '')) {
      rejected.GENERIC_HARDWARE_OR_CONTROL++;
      continue;
    }

    const cleanName = PartNameNormalizer.normalizeDisplayName(p.part_name, pn);
    const quality = PartNameNormalizer.assessQuality(p.part_name, pn);
    if (!cleanName || quality === 'ENCODING_UNRESOLVED' || quality === 'MISSING' || /^Onderdeel \d{4} \d{3} \d{4}$/.test(cleanName)) {
      rejected.UNRESOLVED_OR_FALLBACK_NAME++;
      continue;
    }
    if (NON_NL_RE.test(cleanName)) {
      rejected.NON_DUTCH_NAME++;
      continue;
    }

    const hasAmazon = activeAmazonByPn.has(pn);
    const hasEbay = activeEbayByPn.has(pn) || liveBuyable.has(pn);
    const isKit = kitParts.has(pn);
    const isGsc = gscParts.has(pn);
    const isWear = WEAR_PRIORITY_RE.test(cleanName) || WEAR_PRIORITY_RE.test(p.part_name || '');
    const score =
      (isKit ? 600 : 0) +
      (isGsc ? 400 : 0) +
      (hasAmazon && hasEbay ? 250 : 120) +
      (isWear ? 150 : 0) +
      Math.min(st.sections.size, 8) * 30 +
      Math.min(st.pubModels.size, 25) * 12 +
      Math.min(st.fitCount, 50) * 2;

    candidates.push({
      part_number: pn,
      part_number_display: p.part_number_display || PartNormalizer.formatPartNumber(pn),
      clean_name: cleanName,
      enabled: true,
      source_cohort: 'WAVE7_SEO_EXPANSION',
      wave_identifier: 'wave7',
      seo_tier: score >= 500 ? 'SEO_TIER_A' : 'SEO_TIER_B',
      commercial_tier: (hasAmazon && hasEbay) ? 'COM_DUAL_BUYABLE' : 'COM_SINGLE_BUYABLE',
      published_model_count: st.pubModels.size,
      total_model_count: st.allModels.size,
      section_count: st.sections.size,
      buyable_providers: [
        ...(hasAmazon ? ['amazon'] : []),
        ...(hasEbay ? ['ebay'] : [])
      ],
      score
    });
  }

  candidates.sort((a, b) => b.score - a.score || b.published_model_count - a.published_model_count || a.part_number.localeCompare(b.part_number));
  const selected = candidates.slice(0, maxNewAllowed);

  // Phase 130: opt-in incremental mode. Existing enabled Wave 7 entries stay
  // untouched; only new catalog parts that pass the exact same H1-H7 gates are
  // appended, within the existing cohort ceiling. Default behaviour unchanged.
  let finalSelected = selected;
  let incrementalStats = null;
  if (incremental) {
    const existingDoc = readJson('data/seo/part_indexation_wave7.json', { parts: [] });
    const existingParts = Array.isArray(existingDoc?.parts)
      ? existingDoc.parts.filter(p => p && p.enabled === true)
      : [];
    const existingSet = new Set(existingParts
      .map(p => PartNormalizer.normalizePartNumber(p.part_number))
      .filter(Boolean));
    const capacity = Math.max(0, MAX_WAVE7_COHORT_SIZE - existingParts.length);
    const newParts = candidates
      .filter(c => !existingSet.has(c.part_number))
      .slice(0, capacity);
    finalSelected = [...existingParts, ...newParts];
    incrementalStats = {
      existing_preserved: existingParts.length,
      new_added: newParts.length,
      capacity,
      new_parts: newParts.map(p => p.part_number)
    };
  }

  const wave7Doc = {
    schema_version: 'wave7-seo-indexation-v1',
    generated_at: new Date().toISOString(),
    gates_enforced: [
      'CANONICAL_CATALOG_11_DIGIT',
      'PUBLISHED_MODEL_FITMENT >= 1 (ZERO_ORPHANS)',
      'DIRECT_ACTIVE_OFFER_AMAZON_OR_EBAY',
      'PURE_DUTCH_TERMINOLOGY_NON_NL_CLEAN',
      'ZERO_ENCODING_UNRESOLVED'
    ],
    pre_wave7_count: preWave7Set.size,
    eligible_candidates_total: candidates.length,
    selected_count: finalSelected.length,
    projected_total_indexable: preWave7Set.size + finalSelected.length,
    rejected_summary: rejected,
    ...(incrementalStats ? { incremental: incrementalStats } : {}),
    parts: finalSelected
  };

  writeJsonAtomic('data/seo/part_indexation_wave7.json', wave7Doc);
  resetRegistryCache();
  const finalAll = getAllIndexablePartsList();

  const summary = {
    pre_wave7_count: preWave7Set.size,
    eligible_candidates_total: candidates.length,
    wave7_added_count: finalSelected.length,
    final_total_indexable_parts: finalAll.length,
    live_buyable_snapshot_count: liveBuyable.size,
    rejected,
    ...(incrementalStats ? { incremental: incrementalStats } : {})
  };
  writeJsonAtomic('output/wave7/WAVE7_SEO_EXPANSION_REPORT.json', summary);
  console.log('✅ Wave 7 SEO Expansion complete:', JSON.stringify(summary, null, 2));
}

main().catch(err => {
  console.error('❌ Wave 7 SEO Expansion failed:', err);
  process.exit(1);
});
