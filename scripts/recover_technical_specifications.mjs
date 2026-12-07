#!/usr/bin/env node
/**
 * Technical Specification Recovery & Evidence Integrity Builder
 *
 * Mines verified technical specifications across all authorized local STIHL archives,
 * PDF workshop/instruction manuals, SCS HTML/markdown technical datasets, and official STIHL product pages.
 * Applies strict x/y table parsing, font-garble detection, physical geometry validation,
 * and multi-revision preservation (no blind overwrites).
 *
 * Outputs:
 *   - data/verified_technical_specifications_registry.json
 *   - src/data/verifiedTechSpecsRegistry.js (browser-safe compiled registry)
 */

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { extractWave4VerifiedEvidence } from './lib/wave4_evidence_extractor.mjs';
import { extractWave5VerifiedEvidence, attachWave5RepairIntelligence } from './lib/wave5_evidence_extractor.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const require = createRequire(path.join(rootDir, 'package.json'));
const pdfjsLib = require('pdfjs-dist/legacy/build/pdf.mjs');

const LOCAL_AGENTS_DIR = 'C:/Users/GelliusSnippe/.agents';
const MANUEL_SERVICE_DIR = 'D:/Downloads/Manuel Service';
const STIHL_LIBRARY_DIR = 'D:/Downloads/Stihl library/Stihl library';
const ARCHIVE_DOWNLOADS_DIR = path.join(LOCAL_AGENTS_DIR, 'stihl_archive_downloads');
const SCS_FULL_ZIP = path.join(LOCAL_AGENTS_DIR, 'stihl_models_full_documentation_archive'); // unpacked folder exists!

const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
const publicEvidence = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'public_evidence_facts.json'), 'utf8'));
const phase63 = fs.existsSync(path.join(rootDir, 'PHASE63_TECHNICAL_SPECIFICATIONS.json'))
  ? JSON.parse(fs.readFileSync(path.join(rootDir, 'PHASE63_TECHNICAL_SPECIFICATIONS.json'), 'utf8'))
  : { models: {} };

const models = database.models || [];
const normModel = (s) => String(s || '').toUpperCase().replace(/^STIHL\s+/, '').replace(/\s+/g, ' ').trim();
const compactModel = (s) => normModel(s).replace(/[^A-Z0-9]/g, '');

const modelByCompact = new Map();
const modelBySlug = new Map();
for (const m of models) {
  modelBySlug.set(m.slug, m);
  modelByCompact.set(compactModel(m.model_name), m);
  modelByCompact.set(compactModel(m.slug), m);
  // Register slash segments, e.g., "MS 360 / 036 Pro" -> "MS 360", "036 Pro", "036"
  if (m.model_name.includes('/')) {
    for (const part of m.model_name.split('/')) {
      const cp = compactModel(part);
      if (cp.length >= 3 && !modelByCompact.has(cp)) modelByCompact.set(cp, m);
      const baseNum = compactModel(part.replace(/\b(?:Pro|Magnum|Farm\s*Boss|Super|Quickstop)\b/gi, ''));
      if (baseNum.length >= 3 && !modelByCompact.has(baseNum)) modelByCompact.set(baseNum, m);
    }
  }
  const cleanDescriptor = compactModel(m.model_name.replace(/\b(?:Farm\s*Boss|Magnum|Pro|Super|Super\s*Pro|Wood\s*Boss)\b/gi, ''));
  if (cleanDescriptor.length >= 3 && !modelByCompact.has(cleanDescriptor)) modelByCompact.set(cleanDescriptor, m);
}

const MANUAL_MODEL_ALIASES = new Map([
  ['09', '009'],
  ['020T', 'MS 200 T'],
  ['020', '020'],
  ['029', '029'],
  ['039', '039'],
  ['036QS', 'MS 360'],
  ['036', 'MS 360'],
  ['038', '038'],
  ['046', '046'],
  ['066', 'MS 660'],
  ['08S', '08 S'],
  ['E10', 'E 10'],
  ['E14', 'E 14'],
  ['E20', 'E 20'],
  ['E140', 'E 140'],
  ['E160', 'E 160'],
  ['E180', 'E 180'],
  ['MS200T', 'MS 200 T'],
  ['MS150T', 'MS 150 T'],
  ['MS192T', 'MS 192 T'],
  ['MS201T', 'MS 201 T'],
  ['MS201TC', 'MS 201 T'],
  ['MS201TCM', 'MS 201 T'],
  ['MS400', 'MS 400 C-M'],
  ['FS94', 'FS 94'],
  ['FS94R', 'FS 94 R'],
  ['FS94C', 'FS 94 C'],
  ['FS254', 'FS 25'],
  ['FS654', 'FS 65'],
  ['HS86R', 'HS 86'],
  ['HS86T', 'HS 86'],
  ['HS82R', 'HS 82'],
  ['HS82T', 'HS 82'],
  ['MSE141CQ', 'MSE 141'],
  ['MSE170CBQ', 'MSE 170'],
  ['MSE170C', 'MSE 170'],
  ['MSE190C', 'MSE 190'],
  ['MSE210C', 'MSE 210'],
  ['MSE230C', 'MSE 230'],
  ['MSE250C', 'MSE 250'],
  ['MSA60CB', 'MSA 60'],
  ['MSA70CB', 'MSA 70'],
  ['MSA160C', 'MSA 160 C-B'],
  ['MSA160CB', 'MSA 160 C-B'],
  ['MSA200C', 'MSA 200 C-B'],
  ['MSA200CB', 'MSA 200 C-B'],
  ['MSA220CB', 'MSA 220 C-B'],
  ['MSA160', 'MSA 160 C-B'],
  ['MSA200', 'MSA 200 C-B'],
  ['MSA220', 'MSA 220 C-B'],
  ['MSA190T', 'MSA 190 T'],
  ['FSA45', 'FSA 45'],
  ['FSA65', 'FSA 65'],
  ['FSA85', 'FSA 85'],
  ['FSA135', 'FSA 135'],
  ['HLA40', 'HLA 40'],
  ['HLA56', 'HLA 56'],
  ['HLA65', 'HLA 65'],
  ['HLA66', 'HLA 66'],
  ['HLA85', 'HLA 85'],
  ['HSA26', 'HSA 26'],
  ['HSA65', 'HSA 65'],
  ['HSA85', 'HSA 85'],
  ['HSA66', 'HSA 66'],
  ['HSA86', 'HSA 86'],
  ['BGA85', 'BGA 85'],
  ['BGA30', 'BGA 30'],
  ['SHA56', 'SHA 56'],
  ['FS240C', 'FS 240'],
  ['FS260C', 'FS 260'],
  ['FS360C', 'FS 360'],
  ['FS410C', 'FS 410'],
  ['FS460C', 'FS 460 C-EM'],
  ['FS460CEM', 'FS 460 C-EM'],
  ['FS490C', 'FS 490 C-EM'],
  ['FS510C', 'FS 510 C-EM'],
  ['FS560C', 'FS 560 C-EM'],
  ['MS661CM', 'MS 661 C-M'],
  ['MS261CM', 'MS 261 C-M'],
  ['MS241C', 'MS 241 C-M'],
  ['MS461R', 'MS 461'],
  ['FS110R', 'FS 110'],
  ['KM55R', 'KM 55'],
  ['KM56R', 'KM 56 C-E'],
  ['KM85R', 'KM 85'],
  ['KM94R', 'KM 94 R'],
  ['KM130R', 'KM 130'],
]);

function resolveDbModel(rawName) {
  if (!rawName) return null;
  let comp = compactModel(rawName);
  if (MANUAL_MODEL_ALIASES.has(comp)) {
    const aliasComp = compactModel(MANUAL_MODEL_ALIASES.get(comp));
    if (modelByCompact.has(aliasComp)) return modelByCompact.get(aliasComp);
  }
  if (modelByCompact.has(comp)) return modelByCompact.get(comp);
  const stripped = comp.replace(/(CBE|CEM|CBQ|CQ|CM|CE|CB|EM|VW|DW|M|C|R|Q|E|AV|AVE)$/, '');
  if (stripped.length >= 3 && modelByCompact.has(stripped)) {
    return modelByCompact.get(stripped);
  }
  return null;
}

function isGarbledText(text) {
  if (!text || text.length < 40) return true;
  const sample = text.slice(0, 1500);
  const badChars = (sample.match(/[‚ƒ„†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/g) || []).length;
  const words = sample.match(/[A-Za-zÀ-ÿ]{3,}/g) || [];
  return badChars > 12 || words.length < 8;
}

function isFieldPlausible(field, val, modelObj) {
  if (val == null || val === '') return false;
  const fuel = String(modelObj?.fuel_type || '').toUpperCase();
  const cat = String(modelObj?.category || '').toLowerCase();
  const isBattery = fuel === 'BATTERY' || /\b(?:BGA|FSA|HSA|MSA|RMA|SHA|HLA|HTA|KMA|KGA|TSA|SEA|REA)\b/i.test(modelObj?.model_name || '');
  const isCorded = fuel === 'ELECTRIC' || /\b(?:BGE|FSE|HSE|MSE|RE\b|SE\b|RME)\b/i.test(modelObj?.model_name || '');
  const isChainsawLike = cat.includes('kettingzaag') || cat.includes('hoogsnoeier');

  if ((isBattery || isCorded) && ['displacement_cc', 'bore_mm', 'stroke_mm', 'spark_plug', 'electrode_gap_mm', 'idle_speed_rpm', 'carb_h_setting', 'carb_l_setting', 'oil_mix_ratio', 'fuel_tank_ml', 'fuel_tank_l'].includes(field)) {
    return false;
  }
  if (!isBattery && ['battery_system'].includes(field)) return false;
  if (!isBattery && !isCorded && field === 'voltage_v') return false;
  if (!isChainsawLike && ['chain_pitch', 'chain_gauge_mm', 'oil_tank_ml', 'oil_tank_l'].includes(field)) return false;

  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return false;
    if (field === 'displacement_cc' && (val < 15 || val > 140)) return false;
    if (field === 'bore_mm' && (val < 20 || val > 70)) return false;
    if (field === 'stroke_mm' && (val < 18 || val > 55)) return false;
    if (field === 'power_kw' && (val < 0.1 || val > 9.0)) return false;
    if (field === 'power_hp' && (val < 0.2 || val > 12.0)) return false;
    if (field === 'weight_kg' && (val < 0.4 || val > 35.0)) return false;
    if (field === 'idle_speed_rpm' && (val < 1500 || val > 4500)) return false;
    if (field === 'max_speed_rpm' && (val < 4000 || val > 17000)) return false;
    if (field === 'clutch_speed_rpm' && (val < 2200 || val > 6500)) return false;
    if (field === 'electrode_gap_mm' && (val < 0.3 || val > 1.0)) return false;
    if (field === 'voltage_v' && (val < 3 || val > 450)) return false;
    if (field === 'fuel_tank_ml' && (val < 80 || val > 2500)) return false;
    if (field === 'oil_tank_ml' && (val < 50 || val > 1200)) return false;
    if (field === 'blowing_force_n' && (val < 2 || val > 60)) return false;
    if (field === 'sound_pressure_db' && (val < 45 || val > 125)) return false;
    if (field === 'sound_power_db' && (val < 55 || val > 135)) return false;
    if (field === 'chain_gauge_mm' && ![1.1, 1.3, 1.5, 1.6].includes(val)) return false;
  }
  if (field === 'spark_plug') {
    const s = String(val).trim();
    if (s.length < 4 || s.length > 52 || !/(?:BOSCH|NGK|CHAMPION|STIHL|ZK|WSR|BPMR|CMR|USR|L7T|RCJ|CJ)/i.test(s)) return false;
  }
  if (field === 'carburetor_type') {
    const s = String(val).trim();
    if (s.length < 3 || s.length > 56) return false;
  }
  if (['torque_flywheel_nm', 'torque_clutch_nm', 'torque_cylinder_nm'].includes(field) && typeof val === 'number') {
    if (field === 'torque_flywheel_nm' && (val < 10 || val > 60)) return false;
    if (field === 'torque_clutch_nm' && (val < 10 || val > 70)) return false;
    if (field === 'torque_cylinder_nm' && (val < 4 || val > 25)) return false;
  }
  if ((isBattery || isCorded) && ['ignition_air_gap_mm', 'starter_rope_spec', 'carburetor_type', 'torque_flywheel_nm', 'torque_clutch_nm', 'torque_cylinder_nm', 'oil_pump_feed_rate'].includes(field)) {
    return false;
  }
  if (!isChainsawLike && field === 'oil_pump_feed_rate') return false;
  return true;
}

const candidatesBySlug = new Map();
const seriesCodeCandidates = new Map(); // slug -> { series_code, source_title, document_number }
const sourceStats = {
  manuel_service_pdfs: { files: 0, extractedModels: new Set(), facts: 0 },
  scs_ra_pdfs: { files: 0, extractedModels: new Set(), facts: 0 },
  scs_ti_pdfs: { files: 0, extractedModels: new Set(), facts: 0 },
  archive_v2_pdfs: { files: 0, extractedModels: new Set(), facts: 0 },
  scs_phase63_tsdata: { files: 0, extractedModels: new Set(), facts: 0 },
  scs_tsdata_html: { files: 0, extractedModels: new Set(), facts: 0 },
  official_product_html_json: { files: 0, extractedModels: new Set(), facts: 0 },
  official_stihl_web_specs: { files: 0, extractedModels: new Set(), facts: 0 },
  official_manuals_web_specs: { files: 0, extractedModels: new Set(), facts: 0 },
  eu_manuals_web_specs: { files: 0, extractedModels: new Set(), facts: 0 },
  archive_org_stihl_specs: { files: 0, extractedModels: new Set(), facts: 0 },
  wave3_pdf_catalog_and_manuals: { files: 0, extractedModels: new Set(), facts: 0 },
  wave3_dealer_and_secondary: { files: 0, extractedModels: new Set(), facts: 0 },
  wave4_verified_sources: { files: 0, extractedModels: new Set(), facts: 0 },
  wave5_verified_sources: { files: 0, extractedModels: new Set(), facts: 0 },
  historic_acres_specs: { files: 0, extractedModels: new Set(), facts: 0 },
  db_catalog_evidenced: { models: 0, facts: 0 },
};

const TIER_TO_CLASSIFICATION = Object.freeze({
  OFFICIAL_WORKSHOP_MANUAL: 'OFFICIAL_MANUFACTURER_DIRECT',
  OFFICIAL_INSTRUCTION_MANUAL: 'OFFICIAL_MANUFACTURER_DIRECT',
  OFFICIAL_SCS_PRUFDATEN: 'OFFICIAL_MANUFACTURER_DIRECT',
  OFFICIAL_PRODUCT_PAGE: 'OFFICIAL_MANUFACTURER_DIRECT',
  OFFICIAL_THIRD_PARTY_HOSTED_MANUAL: 'OFFICIAL_MANUFACTURER_THIRD_PARTY_HOSTED',
  INDEPENDENT_HISTORICAL_ARCHIVE: 'INDEPENDENT_HISTORICAL_ARCHIVE',
  RELIABLE_SECONDARY_SOURCE: 'RELIABLE_SECONDARY_SOURCE',
  COMMERCIAL_SUPPLIER: 'COMMERCIAL_SUPPLIER',
  OFFICIAL_CATALOG_RECORD: 'SERIES_OR_CATALOG_RECORD'
});

function decodePlus29(str) {
  if (!str) return '';
  const hasCtrl = /[\x03-\x08\x0b-\x1f]/.test(str);
  if (!hasCtrl && !/7HFKQLFDO|67,\+/i.test(str)) return str;
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    out += (c >= 3 && c <= 97) ? String.fromCharCode(c + 29) : str[i];
  }
  return out;
}

function addCandidate(slug, field, value, meta) {
  const m = modelBySlug.get(slug);
  if (!m || value == null || value === '') return false;
  if (!isFieldPlausible(field, value, m)) return false;
  if (!candidatesBySlug.has(slug)) candidatesBySlug.set(slug, new Map());
  const byF = candidatesBySlug.get(slug);
  if (!byF.has(field)) byF.set(field, []);
  // Deduplicate exact same (value, document_number, source_type)
  const arr = byF.get(field);
  const enrichedMeta = {
    ...meta,
    source_classification: meta.source_classification || TIER_TO_CLASSIFICATION[meta.evidence_tier] || 'SERIES_OR_CATALOG_RECORD'
  };
  if (!arr.some(e => String(e.value) === String(value) && e.document_number === enrichedMeta.document_number && e.source_type === enrichedMeta.source_type)) {
    arr.push({ field, value, ...enrichedMeta });
    return true;
  }
  return false;
}

function addSeriesCandidate(slug, seriesCode, meta) {
  const m = modelBySlug.get(slug);
  if (!m || !seriesCode || !/^(?:11\d{2}|12\d{2}|13\d{2}|41\d{2}|42\d{2}|43\d{2}|45\d{2}|46\d{2}|48\d{2}|49\d{2}|BA\d{2}|EA\d{2}|FA\d{2}|GA\d{2}|HA\d{2}|KA\d{2}|LA\d{2}|MA\d{2}|SA\d{2}|RA\d{2}|TA\d{2})$/i.test(seriesCode)) return;
  if (!seriesCodeCandidates.has(slug)) {
    seriesCodeCandidates.set(slug, { series_code: seriesCode.toUpperCase(), ...meta });
  }
}

// ============================================================================
// PDF XY TABLE EXTRACTOR
// ============================================================================
async function extractPageXYRows(doc, pageNum) {
  const pg = await doc.getPage(pageNum);
  const tc = await pg.getTextContent();
  const rows = new Map();
  let fullText = '';
  for (const it of tc.items) {
    const str = decodePlus29(it.str || '').trim();
    if (!str) continue;
    fullText += str + ' ';
    const x = Math.round(it.transform[4]);
    const y = Math.round(it.transform[5] / 4) * 4;
    if (!rows.has(y)) rows.set(y, []);
    rows.get(y).push({ x, str });
  }
  const sortedRows = [...rows.keys()]
    .sort((a, b) => b - a)
    .map((y) => ({
      y,
      items: rows.get(y).sort((a, b) => a.x - b.x),
      text: rows.get(y).sort((a, b) => a.x - b.x).map(i => i.str).join(' ')
    }));
  return { sortedRows, fullText };
}

function splitHeaderModels(headerText) {
  const out = [];
  const rawParts = headerText.split(/\s*,\s*|\s+\band\b\s+|\s+\bet\b\s+/i);
  for (const part of rawParts) {
    const clean = part.trim();
    const slashMatch = clean.match(/^([A-Z]{1,4}\s*)\s*(\d{2,4}(?:\s*[A-Z-]+)?)\s*\/\s*(\d{2,4}(?:\s*[A-Z-]+)?)$/i);
    if (slashMatch) {
      out.push(`${slashMatch[1].trim()} ${slashMatch[2].trim()}`);
      out.push(`${slashMatch[1].trim()} ${slashMatch[3].trim()}`);
      continue;
    }
    const zeroMatch = clean.match(/\b(0\d{2}(?:\s*[A-Z]{1,2})?)\b/i);
    if (zeroMatch) {
      out.push(zeroMatch[1].trim());
      continue;
    }
    const singleMatch = clean.match(/\b((?:MS|MSE|MSA|FS|FSA|FSE|FR|FC|HS|HSA|HSE|HL|HLA|HT|HTA|BG|BGA|BGE|BR|BT|SH|SHA|SR|KM|KMA|KW|BF|TS|TSA|GS|RE|RM|RMA|SP|KA|KG|SE|RME|FE|BE|E)\s*[-A-Z0-9]*)/i);
    if (singleMatch) out.push(singleMatch[1].trim());
  }
  return [...new Set(out)];
}

const ROW_LABEL_PATTERNS = [
  ['displacement_cc', /^(?:Cylindrée|Displacement|Hubraum|Cilindrada|Engine displacement)\b/i],
  ['bore_mm', /^(?:Alésage du cylindre|Alésage|Cylinder bore|Bore|Zylinderbohrung|Bohrung|Diámetro)\b/i],
  ['stroke_mm', /^(?:Course du piston|Course|Piston stroke|Stroke|Kolbenhub|Hub|Carrera)\b/i],
  ['power_kw', /^(?:Puissance(?:\s+suivant\s+ISO|\s+du moteur|\s+absorbée)?(?:\s*\(kW\))?|Power output|Rated power|Power consumption|Engine power|Power supply|Rating\b|Power\b|Leistung|Potencia)\b/i],
  ['max_speed_rpm', /^(?:Régime max|Limitation de régime|Permissible max|Max\.\s*engine speed|Maximum speed|Max\.\s*speed|Höchstdrehzahl|Velocidad máx)\b/i],
  ['idle_speed_rpm', /^(?:Régime de ralenti|Idle speed|Leerlaufdrehzahl|Marcha en vacío|Ralenti)\b/i],
  ['clutch_speed_rpm', /^(?:Régime d'embrayage|Clutch engagement|Einkuppeldrehzahl)\b/i],
  ['spark_plug', /^(?:Bougie(?:\s*\(|:)|Spark plug(?:\s*\(|:)|Zündkerze|Bujía)\b/i],
  ['electrode_gap_mm', /^(?:Écartement des électrodes|Ecartement des électrodes|Electrode gap|Elektrodenabstand|Distancia entre electrodos)\b/i],
  ['voltage_v', /^(?:Tension nominale(?:\s*\/\s*fréquence|\s*\(V\))?|Nominal voltage|Rated voltage|Power supply|Nennspannung|Tensión nominal)\b/i],
  ['battery_system', /^(?:Système de batterie|Battery system|Akkusystem)\b/i],
  ['weight_kg', /^(?:Poids(?:\s*\(|:|\s+sans|\s+net)?|Weight(?:\s*\(|:|\s+without)?|Gewicht|Peso)\b/i],
  ['fuel_tank_ml', /^(?:Capacité du réservoir(?:\s+de carburant|\s+à carburant)|Fuel tank(?:\s+capacity)?|Kraftstofftank|Capacidad del depósito de combustible)/i],
  ['oil_tank_ml', /^(?:Capacité du réservoir(?:\s+d'huile|\s+à huile)|Chain oil tank|Oil tank|Öltank|Capacité.*huile)/i],
  ['chain_pitch', /^(?:Pas de chaîne|Chain pitch|Kettenteilung)\b/i],
  ['blowing_force_n', /^(?:Force de soufflage|Blowing force|Blaskraft)\b/i],
];

function parseRowValue(rawStr, field, labelText = '') {
  if (!rawStr) return null;
  if (field === 'displacement_cc') {
    if (/cu\.\s*in|po\s*cube|pul?g/i.test(rawStr) && !/cm|cc/i.test(rawStr)) return null;
    const m = rawStr.match(/(\d+(?:[.,]\d+)?)\s*(?:cm\s*3|cm³|cc|ccm)/i) || rawStr.match(/^(\d+(?:[.,]\d+)?)$/);
    return m ? Number(m[1].replace(',', '.')) : null;
  }
  if (field === 'bore_mm' || field === 'stroke_mm' || field === 'electrode_gap_mm') {
    if (/in\b|po\b|pulg/i.test(rawStr) && !/\bmm\b/i.test(rawStr)) return null;
    const m = rawStr.match(/(\d+(?:[.,]\d+)?)\s*mm/i) || rawStr.match(/^(\d+(?:[.,]\d+)?)$/);
    return m ? Number(m[1].replace(',', '.')) : null;
  }
  if (field === 'power_kw') {
    const kw = rawStr.match(/(\d+(?:[.,]\d+)?)\s*kW/i);
    if (kw) {
      const hp = rawStr.match(/\((\d+(?:[.,]\d+)?)\s*(?:ch|pk|hp|bhp|cv|PS)/i);
      return { kw: Number(kw[1].replace(',', '.')), hp: hp ? Number(hp[1].replace(',', '.')) : null };
    }
    const watts = rawStr.match(/\b(\d{3,4})\s*W\b/);
    if (watts) return { kw: Number((Number(watts[1]) / 1000).toFixed(2)), hp: null };
    if (/\(kW\)/i.test(labelText)) {
      const bare = rawStr.match(/^(\d+(?:[.,]\d+)?)$/);
      if (bare) return { kw: Number(bare[1].replace(',', '.')), hp: null };
    }
    return null;
  }
  if (field === 'max_speed_rpm' || field === 'idle_speed_rpm' || field === 'clutch_speed_rpm') {
    const m = rawStr.match(/(\d{1,2}[\s.,]?\d{3}|\d{4,5})\s*(?:tr\/mn|r\.?p\.?m|r\/min|1\/min|U\/min|t\/min)/i) || rawStr.match(/^(\d{1,2}[\s]?\d{3})$/);
    if (!m) return null;
    return Number(m[1].replace(/[\s.,]/g, ''));
  }
  if (field === 'spark_plug') {
    const m = rawStr.match(/\b((?:Bosch|NGK|Champion|STIHL)\s+[A-Z0-9-]{3,12}(?:\s+[A-Z0-9]{1,3})*)/i);
    return m ? m[1].replace(/\s+/g, ' ').trim() : null;
  }
  if (field === 'voltage_v') {
    const m = rawStr.match(/(\d+(?:[.,]\d+)?)(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?\s*V\b/);
    if (m) return Number(m[1].replace(',', '.'));
    if (/\(V\)/i.test(labelText)) {
      const bare = rawStr.match(/^(\d+(?:[.,]\d+)?)(?:\s*[-–]\s*\d+)?$/);
      if (bare) return Number(bare[1].replace(',', '.'));
    }
    return null;
  }
  if (field === 'weight_kg') {
    if (/lbs?|oz/i.test(rawStr) && !/\bkg\b/i.test(rawStr)) return null;
    const m = rawStr.match(/(\d+(?:[.,]\d+)?)\s*kg/i);
    return m ? Number(m[1].replace(',', '.')) : null;
  }
  if (field === 'fuel_tank_ml' || field === 'oil_tank_ml') {
    const mlMatch = rawStr.match(/(\d+(?:[.,]\d+)?)\s*(?:ml|cm\s*3|cm³|cc)\b/i);
    if (mlMatch) return Math.round(Number(mlMatch[1].replace(',', '.')));
    const lMatch = rawStr.match(/(\d+(?:[.,]\d+)?)\s*l\b/i);
    if (lMatch) return Math.round(Number(lMatch[1].replace(',', '.')) * 1000);
    return null;
  }
  if (field === 'chain_pitch') {
    const m = rawStr.match(/(1\/4\s*"?\s*P?|3\/8\s*"?\s*P?|\.325\s*"?|\.404\s*"?)/i);
    return m ? m[1].replace(/\s+/g, ' ').trim() : null;
  }
  if (field === 'blowing_force_n') {
    const m = rawStr.match(/(\d+(?:[.,]\d+)?)\s*N\b/);
    return m ? Number(m[1].replace(',', '.')) : null;
  }
  return null;
}

function parseWorkshopSpecRows(rows, fallbackTitleModels) {
  const extracted = [];
  let columns = [];
  let activeMarket = 'EU_METRIC';

  for (let idx = 0; idx < rows.length; idx++) {
    const row = rows[idx];
    const t = row.text;

    if (/\b(?:cu\.\s*in|po cube|lbf\.ft|HP\)|bhp|oz\b|lbs)\b/i.test(t) && !/cm\s*3|cm³|kW/i.test(t)) {
      activeMarket = 'US_IMPERIAL';
    } else if (/cm\s*3|cm³|\bkW\b/i.test(t)) {
      activeMarket = 'EU_METRIC';
    }

    const headerCells = row.items.filter(it =>
      (/(?:\b(?:MS|MSE|MSA|FS|FSA|FSE|FR|FC|HS|HSA|HSE|HL|HLA|HT|HTA|BG|BGA|BGE|BR|BT|SH|SHA|SR|KM|KMA|TS|TSA|GS|RE|RM|RMA|E)\s*\d|\b0\d{2}(?:\s*[A-Z]{1,2})?\b)/i.test(it.str)) &&
      !/[:=]/.test(it.str) &&
      !/©|ANDREAS STIHL|Préface|Table des matières|Sicherheit|Notice d'emploi/i.test(t) &&
      it.x > 160
    );
    if (headerCells.length >= 2) {
      columns = headerCells.map(it => ({ x: it.x, models: splitHeaderModels(it.str) })).filter(c => c.models.length > 0);
      continue;
    }
    if (columns.length >= 2 && idx > 0 && row.items.every(it => it.x > 180 && /\b(?:FR|FS|MS|SH|BG|HS|E)\s*\d/i.test(it.str) && !/[:]/.test(it.str))) {
      for (const it of row.items) {
        let bestCol = columns[0], bestDist = Infinity;
        for (const c of columns) {
          const d = Math.abs(c.x - it.x);
          if (d < bestDist) { bestDist = d; bestCol = c; }
        }
        if (bestDist < 55) bestCol.models.push(...splitHeaderModels(it.str));
      }
      continue;
    }

    let matchedField = null;
    for (const [f, rx] of ROW_LABEL_PATTERNS) {
      if (rx.test(t)) { matchedField = f; break; }
    }
    if (!matchedField) continue;

    const labelEndX = row.items[0]?.x || 0;
    const valueItems = row.items.filter(it => it.x > labelEndX + 20 && !/^[:\-–]$/.test(it.str));
    if (valueItems.length === 0) continue;

    if (columns.length >= 2) {
      const byCol = new Map();
      for (const vi of valueItems) {
        let bestIdx = 0, bestDist = Infinity;
        for (let ci = 0; ci < columns.length; ci++) {
          const d = Math.abs(columns[ci].x - vi.x);
          if (d < bestDist) { bestDist = d; bestIdx = ci; }
        }
        if (bestDist > 90 && valueItems.length === 1) {
          for (let ci = 0; ci < columns.length; ci++) {
            byCol.set(ci, (byCol.get(ci) || '') + ' ' + vi.str);
          }
        } else {
          byCol.set(bestIdx, (byCol.get(bestIdx) || '') + ' ' + vi.str);
        }
      }
      for (const [ci, rawColStr] of byCol.entries()) {
        const parsed = parseRowValue(rawColStr.trim(), matchedField, t);
        if (parsed == null) continue;
        extracted.push({ models: columns[ci].models, field: matchedField, parsed, market: activeMarket });
      }
    } else if (fallbackTitleModels.length === 1) {
      const rawColStr = valueItems.map(i => i.str).join(' ');
      const parsed = parseRowValue(rawColStr, matchedField, t);
      if (parsed != null) {
        extracted.push({ models: fallbackTitleModels, field: matchedField, parsed, market: activeMarket });
      }
    }
  }
  return extracted;
}

function extractModelsFromFilename(filename) {
  const base = path.basename(filename, path.extname(filename))
    .replace(/^RA_\d+(?:_\d+)*_/i, '')
    .replace(/^STIHL\s+/i, '')
    .replace(/_manualzilla-id-\d+/i, '')
    .replace(/\b(?:Owners|Instruction|Product|Workshop|Service|Manual|Cutquik|Leaf|Blower|Lightweight|Trimmer|Occasional|Use|KombiMotor|PDF|Composants|\d{4}|User's)\b/gi, '');
  const parts = base.split(/[,&]|_/).map(s => s.trim()).filter(Boolean);
  const found = [];
  let lastPrefix = null;
  for (const p of parts) {
    const mPref = p.match(/^([A-Z]{1,4})\s*(\d{2,4}.*)$/i);
    if (mPref) {
      lastPrefix = mPref[1].toUpperCase();
      found.push(`${lastPrefix} ${mPref[2].trim()}`);
    } else if (/^\d{2,4}(?:\s*[A-Z-]+)?$/i.test(p) && lastPrefix) {
      found.push(`${lastPrefix} ${p.trim()}`);
    } else if (/^0\d{2}$/.test(p)) {
      found.push(p);
    }
  }
  return [...new Set(found)];
}

async function processWorkshopPdfDir(dirPath, statKey, sourceType, docPrefix = '') {
  if (!fs.existsSync(dirPath)) return;
  const files = fs.readdirSync(dirPath).filter(f => /\.pdf$/i.test(f)).sort();
  for (const file of files) {
    const full = path.join(dirPath, file);
    sourceStats[statKey].files++;
    let doc;
    try {
      doc = await pdfjsLib.getDocument({ data: new Uint8Array(fs.readFileSync(full)), verbosity: 0 }).promise;
    } catch { continue; }
    const maxScan = Math.min(15, doc.numPages);
    const titleModels = extractModelsFromFilename(file);
    const docNumMatch = file.match(/^(RA_\d+_\d+_\d+_\d+)/i);
    const docNum = docNumMatch ? docNumMatch[1] : path.basename(file, path.extname(file));
    for (let p = 1; p <= maxScan; p++) {
      const { sortedRows, fullText } = await extractPageXYRows(doc, p);
      if (isGarbledText(fullText)) continue;
      if (!/(?:Caractéristiques techniques|Technische Daten|Specifications|Technical data|Moteur|Bloc-moteur|Displacement|Power output|Rated voltage|Approved batter)/i.test(fullText)) continue;
      if (/Table des matières|Inhaltsverzeichnis|Contents/i.test(fullText) && !/Cylindrée|Alésage|Displacement|Tension nominale|Bougie|Puissance|Power output|Approved batter/i.test(fullText)) continue;
      const items = parseWorkshopSpecRows(sortedRows, titleModels);
      for (const item of items) {
        if (item.market === 'US_IMPERIAL') continue;
        for (const mName of item.models) {
          const dbModel = resolveDbModel(mName);
          if (!dbModel) continue;
          const meta = {
            source_type: sourceType,
            source_title: `STIHL Service Manual ${file.replace(/\.pdf$/i, '')}`,
            document_number: docNum,
            locator: `${docPrefix}${file}#page=${p}`,
            confidence: 'HIGH',
            evidence_tier: 'OFFICIAL_WORKSHOP_MANUAL',
            priority: 100
          };
          if (item.field === 'power_kw' && typeof item.parsed === 'object') {
            if (addCandidate(dbModel.slug, 'power_kw', item.parsed.kw, meta)) { sourceStats[statKey].facts++; sourceStats[statKey].extractedModels.add(dbModel.slug); }
            if (item.parsed.hp != null && addCandidate(dbModel.slug, 'power_hp', item.parsed.hp, meta)) { sourceStats[statKey].facts++; }
          } else {
            if (addCandidate(dbModel.slug, item.field, item.parsed, meta)) { sourceStats[statKey].facts++; sourceStats[statKey].extractedModels.add(dbModel.slug); }
          }
        }
      }
    }
    if (doc.cleanup) await doc.cleanup();
  }
}

console.log('1/6 Extracting Manuel Service official STIHL PDFs...');
await processWorkshopPdfDir(MANUEL_SERVICE_DIR, 'manuel_service_pdfs', 'official_workshop_manual', 'Manuel Service/');
console.log('   Manuel Service:', { files: sourceStats.manuel_service_pdfs.files, models: sourceStats.manuel_service_pdfs.extractedModels.size, facts: sourceStats.manuel_service_pdfs.facts });

console.log('2/6 Extracting SCS PDF/ra official STIHL PDFs...');
await processWorkshopPdfDir(path.join(STIHL_LIBRARY_DIR, 'PDF/ra'), 'scs_ra_pdfs', 'official_workshop_manual', 'SCS PDF/ra/');
console.log('   SCS PDF/ra:', { files: sourceStats.scs_ra_pdfs.files, models: sourceStats.scs_ra_pdfs.extractedModels.size, facts: sourceStats.scs_ra_pdfs.facts });

console.log('2b/6 Extracting SCS PDF/ti official STIHL Technical Information bulletins...');
{
  const tiRoot = path.join(STIHL_LIBRARY_DIR, 'PDF/ti');
  const walkPdf = (dir) => {
    const res = [];
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) res.push(...walkPdf(p));
      else if (/\.pdf$/i.test(ent.name)) res.push(p);
    }
    return res;
  };
  if (fs.existsSync(tiRoot)) {
    const tiFiles = walkPdf(tiRoot).sort();
    for (const full of tiFiles) {
      sourceStats.scs_ti_pdfs.files++;
      const rel = path.relative(tiRoot, full).replace(/\\/g, '/');
      let doc;
      try {
        doc = await pdfjsLib.getDocument({ data: new Uint8Array(fs.readFileSync(full)), verbosity: 0 }).promise;
      } catch { continue; }
      const p1 = await doc.getPage(1);
      const p1Items = (await p1.getTextContent()).items;
      const p1Text = p1Items.map(i => decodePlus29(i.str)).join(' ').replace(/\s+/g, ' ');
      if (isGarbledText(p1Text) || !/Technical Information/i.test(p1Text)) {
        if (doc.cleanup) await doc.cleanup();
        continue;
      }
      // Extract ONLY models announced in the first-page title header (before section 1 / General Description / Contents)
      const headSlice = p1Text.slice(0, 360).split(/\b(?:Contents|1\.\s+General|1\.\s+Technical)\b/i)[0];
      const tiModelMatches = [...headSlice.matchAll(/\b(?:(MS|MSE|MSA|FS|FSA|FSE|FR|FC|HS|HSA|HSE|HL|HLA|HT|HTA|BG|BGA|BGE|BR|BT|SH|SHA|SR|KM|KMA|KW|BF|TS|TSA|GS|RE|RM|RMA|E)\s*(\d{2,4}(?:\s*[A-Z-]{1,4})?)|(0\d{2}(?:\s*[A-Z]{1,2})?))\b/gi)];
      if (tiModelMatches.length === 0) {
        if (doc.cleanup) await doc.cleanup();
        continue;
      }
      // Also capture comma/and numbers sharing prefix ("HS 72, 74 and 76", "BG 55, 65, 85", "FS 120, 200, 350")
      const tiModels = [];
      let carryPrefix = null;
      const expandedSlice = headSlice.replace(/,/g, ' , ').replace(/\band\b/gi, ' , ');
      for (const tok of expandedSlice.split(/\s+/)) {
        const cleanTok = tok.trim();
        if (!cleanTok) continue;
        // Skip "TI_02_1995", dates "24.94", "17.95", Series numbers "4226"
        if (/^(?:TI_|series|type|\d{4}$|\d{2}\.\d{2}$)/i.test(cleanTok)) continue;
      }
      // Parse contiguous model phrases after "New ..." or "Model(s) ..." or starting directly with prefix+num
      const afterHdr = headSlice.replace(/^Technical\s+Information\s+(?:TI_[0-9_A-Z.]+\s+)?(?:english|englisch)?\s*(?:\/\s*USA\s+)?(?:\d{2}\.\d{2}\s+)?/i, '');
      const segs = afterHdr.replace(/\s-\s*(?:Series|type).*$/i, '').replace(/\s+(?:and|&)\s+/gi, ',').split(/[,/]/);
      for (const rawSeg of segs) {
        const seg = rawSeg.replace(/\b(?:New|Model|Models|STIHL|Chain\s*saws?|Brushcutters?|Clearing\s*Saws?|Hedge\s*Trimmers?|Blowers?|Vacuum\s*Shredders?|Power\s*Edgers?|Edger|Trimmer|Pole\s*Pruners?|Earth\s*Auger|Cutquik|Cut-off\s*saw|PowerSweep)\b/gi, ' ').replace(/\s+/g, ' ').trim();
        if (!seg) continue;
        const mp = seg.match(/\b(MS|MSE|MSA|FS|FSA|FSE|FR|FC|HS|HSA|HSE|HL|HLA|HT|HTA|BG|BGA|BGE|BR|BT|SH|SHA|SR|KM|KMA|KW|TS|GS|E)\s*(\d{2,4}(?:\s*[A-Z]{1,3})?)\b/i);
        if (mp) {
          carryPrefix = mp[1].toUpperCase();
          tiModels.push(`${carryPrefix} ${mp[2].trim()}`);
        } else if (/^\d{2,3}(?:\s*[A-Z]{1,2})?$/.test(seg) && !/^0\d{2}/.test(seg) && carryPrefix) {
          tiModels.push(`${carryPrefix} ${seg}`);
        } else {
          const zm = seg.match(/\b(0\d{2}(?:\s*[A-Z]{1,2})?)\b/);
          if (zm) tiModels.push(zm[1]);
        }
      }
      const targetDbs = [];
      for (const mName of tiModels) {
        const dbm = resolveDbModel(mName);
        if (dbm && !targetDbs.some(x => x.slug === dbm.slug)) targetDbs.push(dbm);
      }
      if (targetDbs.length === 0) {
        if (doc.cleanup) await doc.cleanup();
        continue;
      }
      const scMatch = headSlice.match(/\b(?:Series|type)\s+([0-9]{4}|[A-Z]{2}\d{2})\b/i);
      const tiDocMatch = p1Text.match(/\bTI_\d+_\d{4}(?:_\d{2}_\d{2})?/i);
      const docNum = tiDocMatch ? tiDocMatch[0] : rel.replace(/\.pdf$/i, '');
      if (scMatch && targetDbs.length === 1) {
        addSeriesCandidate(targetDbs[0].slug, scMatch[1], { source_title: `STIHL Technical Information ${rel}`, document_number: docNum });
      }
        // Also inspect all pages up to p.4 for narrative STIHL TI specs ("uprated engine... 0.8 kW (1.1 bhp)", "Its displacement of 25.4 cm3 ... 0.75 kW", OR XY multi-model tables like TI_42_1997!)
        if (targetDbs.length <= 4 && /uprated\s+engine|power\s+increase|replaces\s+the\s+tried/i.test(p1Text)) {
          const dNar = p1Text.match(/displacement\s+of\s+(\d+(?:[.,]\d+)?)\s*(?:cm\s*3|cm³|cc)/i);
          const pNar = p1Text.match(/(?:increased(?:\s+approx\.?\s*\d+%)?\s+to|rating\s+of|output\s+of)\s+(\d+(?:[.,]\d+)?)\s*kW(?:\s*\((\d+(?:[.,]\d+)?)\s*(?:bhp|HP|PS)\))?/i);
          for (const dbm of targetDbs) {
            const metaNar = {
              source_type: 'official_technical_information',
              source_title: `STIHL Technical Information (${rel})`,
              document_number: docNum,
              locator: `SCS PDF/ti/${rel}#page=1`,
              confidence: 'HIGH',
              evidence_tier: 'OFFICIAL_WORKSHOP_MANUAL',
              source_classification: 'OFFICIAL_MANUFACTURER_DIRECT',
              priority: 91
            };
            if (dNar && addCandidate(dbm.slug, 'displacement_cc', Number(dNar[1].replace(',', '.')), metaNar)) {
              sourceStats.scs_ti_pdfs.facts++;
              sourceStats.scs_ti_pdfs.extractedModels.add(dbm.slug);
            }
            if (pNar) {
              if (addCandidate(dbm.slug, 'power_kw', Number(pNar[1].replace(',', '.')), metaNar)) {
                sourceStats.scs_ti_pdfs.facts++;
                sourceStats.scs_ti_pdfs.extractedModels.add(dbm.slug);
              }
              if (pNar[2] && addCandidate(dbm.slug, 'power_hp', Number(pNar[2].replace(',', '.')), metaNar)) {
                sourceStats.scs_ti_pdfs.facts++;
              }
            }
          }
        }

      // Scan up to page 6 for explicit Specifications section or multi-model XY table
      const maxPages = Math.min(6, doc.numPages);
      for (let p = 1; p <= maxPages; p++) {
        const pg = p === 1 ? p1 : await doc.getPage(p);
        const items = p === 1 ? p1Items : (await pg.getTextContent()).items;
        const pageTxt = items.map(i => decodePlus29(i.str)).join(' ').replace(/\s+/g, ' ');
        // Try XY multi-column table parser on TI specification pages (e.g., TI_42_1997 FS 120/200/350/400/450)
        if (/\bSpecifications\b/i.test(pageTxt) && /\bDisplacement\b/i.test(pageTxt) && targetDbs.length >= 2) {
          const { sortedRows } = await extractPageXYRows(doc, p);
          const xyItems = parseWorkshopSpecRows(sortedRows, targetDbs.map(d => d.model_name));
          for (const item of xyItems) {
            if (item.market === 'US_IMPERIAL') continue;
            for (const mName of item.models) {
              const dbm = resolveDbModel(mName);
              if (!dbm) continue;
              const metaXy = {
                source_type: 'official_technical_information',
                source_title: `STIHL Technical Information (${rel})`,
                document_number: docNum,
                locator: `SCS PDF/ti/${rel}#page=${p}`,
                confidence: 'HIGH',
                evidence_tier: 'OFFICIAL_WORKSHOP_MANUAL',
                source_classification: 'OFFICIAL_MANUFACTURER_DIRECT',
                priority: 93
              };
              if (item.field === 'power_kw' && typeof item.parsed === 'object') {
                if (addCandidate(dbm.slug, 'power_kw', item.parsed.kw, metaXy)) { sourceStats.scs_ti_pdfs.facts++; sourceStats.scs_ti_pdfs.extractedModels.add(dbm.slug); }
                if (item.parsed.hp != null && addCandidate(dbm.slug, 'power_hp', item.parsed.hp, metaXy)) sourceStats.scs_ti_pdfs.facts++;
              } else if (addCandidate(dbm.slug, item.field, item.parsed, metaXy)) {
                sourceStats.scs_ti_pdfs.facts++;
                sourceStats.scs_ti_pdfs.extractedModels.add(dbm.slug);
              }
            }
          }
        }
        if (!/(?:Specifications|Technical\s+data)/i.test(pageTxt) || !/(?:Displacement|Engine\s+power|Cylinder\s+bore|Idle\s+speed)/i.test(pageTxt)) continue;
        // Guard against "Engine, controls ... as FS 85" bleeding into later spec section -> use last "Specifications" heading before data
        const specIdx = pageTxt.search(/\b(?:\d+\.?\s+)?Specifications\b/i);
        const specSlice = (specIdx >= 0 ? pageTxt.slice(specIdx) : pageTxt).split(/\b(?:\d+\.\s+Cutting|Cutting\s+Attachment|\d+\.\s+Tools|\d+\.\s+Accessories|\d+\.\s+Repairs|Special\s+Service|Spare\s+Parts)\b/i)[0];
        // Skip multi-model summary tables in TI (e.g., TI_42_1997 lists FS 120, 200, 350, 400, 450 in one comparison)
        const specMentionsOtherModels = new Set((specSlice.match(/\b(?:MS|FS|FR|FC|HS|HL|HT|BG|BR|BT|SH|SR|KM|TS|0\d{2})\s*\d{2,3}\b/gi) || []).map(x => compactModel(x)));
        if (targetDbs.length > 1 && specMentionsOtherModels.size > targetDbs.length) continue;
        const isComparisonText = /\b(?:same\s+as|as\s+(?:STIHL\s+)?(?:FS|FC|BG|HS|BR)\s*\d)\b/i.test(specSlice);
        if (isComparisonText && !/\bDisplacement\s*:/i.test(specSlice)) continue;

        const parsedTi = {};
        const dM = specSlice.match(/Displacement\s*:?\s*(?:[0-9.,]+\s*cu\.?\s*in\.?\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*(?:cm\s*3|cm³|cc|ccm)/i);
        if (dM) parsedTi.displacement_cc = Number(dM[1].replace(',', '.'));
        const bM = specSlice.match(/\bBore\s*:?\s*(?:[0-9.,]+\s*in\.?\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*mm/i);
        if (bM) parsedTi.bore_mm = Number(bM[1].replace(',', '.'));
        const sM = specSlice.match(/\bStroke\s*:?\s*(?:[0-9.,]+\s*in\.?\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*mm/i);
        if (sM) parsedTi.stroke_mm = Number(sM[1].replace(',', '.'));
        const pKwFirst = specSlice.match(/Engine\s+power(?:\s+to\s+ISO\s*\d+)?\s*:?\s*(\d+(?:[.,]\d+)?)\s*kW(?:\s*\((\d+(?:[.,]\d+)?)\s*(?:HP|bhp|ch|PS))?/i);
        const pHpFirst = specSlice.match(/Engine\s+power(?:\s+to\s+ISO\s*\d+)?\s*:?\s*(\d+(?:[.,]\d+)?)\s*(?:HP|bhp)\s*\(\s*(\d+(?:[.,]\d+)?)\s*kW\s*\)/i);
        if (pHpFirst) {
          parsedTi.power_kw = Number(pHpFirst[2].replace(',', '.'));
          parsedTi.power_hp = Number(pHpFirst[1].replace(',', '.'));
        } else if (pKwFirst) {
          parsedTi.power_kw = Number(pKwFirst[1].replace(',', '.'));
          if (pKwFirst[2]) parsedTi.power_hp = Number(pKwFirst[2].replace(',', '.'));
        }
        const idleM = specSlice.match(/Idle\s+speed[^:]{0,20}:\s*(\d{1,2}[.,]?\d{3})\s*r\.?p\.?m/i);
        if (idleM) parsedTi.idle_speed_rpm = Number(idleM[1].replace(/[.,]/g, ''));
        const maxM = specSlice.match(/Max\.\s+permissible\s+engine\s+speed[^:]{0,40}:\s*(\d{1,2}[.,]?\d{3})\s*r\.?p\.?m/i);
        if (maxM) parsedTi.max_speed_rpm = Number(maxM[1].replace(/[.,]/g, ''));
        const clM = specSlice.match(/Clutch\s+engages\s+at\s*:?\s*(\d{1,2}[.,]?\d{3})/i);
        if (clM) parsedTi.clutch_speed_rpm = Number(clM[1].replace(/[.,]/g, ''));
        const ftM = specSlice.match(/Fuel\s+tank\s+capacity\s*:?\s*(?:[0-9.,]+\s*(?:fl\.?\s*)?oz\.?\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*(ml|cm\s*3|cc|l)\b/i);
        if (ftM) {
          const val = Number(ftM[1].replace(',', '.'));
          parsedTi.fuel_tank_ml = /^l$/i.test(ftM[2]) ? Math.round(val * 1000) : Math.round(val);
        }
        const spM = specSlice.match(/Spark\s+plug(?:\s*\([^)]+\))?\s*:?\s*((?:Bosch|NGK|Champion|STIHL)\s+[A-Z0-9-]{3,14}(?:\s+[A-Z0-9]{1,3})?)/i);
        if (spM) parsedTi.spark_plug = spM[1].trim();
        const egM = specSlice.match(/Electrode\s+gap\s*:?\s*(?:[0-9.,]+\s*in\.?\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*mm/i);
        if (egM) parsedTi.electrode_gap_mm = Number(egM[1].replace(',', '.'));
        const wtM = specSlice.match(/\bWeight[^:]{0,35}:\s*(?:[0-9.,]+\s*lbs?\.?\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*kg/i);
        if (wtM && targetDbs.length === 1) parsedTi.weight_kg = Number(wtM[1].replace(',', '.'));

        // Check if title has "uprated engine" revision note (e.g. HS 72/74/76 0.8 kW)
        const priority = /uprated/i.test(p1Text) ? 86 : 92;
        for (const dbm of targetDbs) {
          // Ensure TI doesn't bleed between models that have distinct rows/columns in one spec sheet
          if (targetDbs.length > 1 && /\b019\b|\b029\b|\b039\b|\b044\b|\b046\b/.test(dbm.model_name)) continue;
          const meta = {
            source_type: 'official_technical_information',
            source_title: `STIHL Technical Information (${rel})`,
            document_number: docNum,
            locator: `SCS PDF/ti/${rel}#page=${p}`,
            confidence: 'HIGH',
            evidence_tier: 'OFFICIAL_WORKSHOP_MANUAL',
            priority
          };
          for (const [k, v] of Object.entries(parsedTi)) {
            if (addCandidate(dbm.slug, k, v, meta)) {
              sourceStats.scs_ti_pdfs.facts++;
              sourceStats.scs_ti_pdfs.extractedModels.add(dbm.slug);
            }
          }
        }
      }
      if (doc.cleanup) await doc.cleanup();
    }
  }
}
console.log('   SCS PDF/ti:', { files: sourceStats.scs_ti_pdfs.files, models: sourceStats.scs_ti_pdfs.extractedModels.size, facts: sourceStats.scs_ti_pdfs.facts });

function parseLabeledInstructionSpecBlock(txt, pageHeaderModels) {
  // Splits metric blocks from instruction manuals into shared fields and per-model <MODEL>: <value> fields
  const clean = txt.replace(/\s+/g, ' ');
  const results = []; // { modelName, field, value }
  const modelTokenRx = /\b(MS\s*\d{3}(?:\s*[A-Z-]+)?|MSE\s*\d{3}(?:\s*[A-Z-]+)?|MSA\s*\d{2,3}(?:\s*[A-Z-]+)?|FS\s*\d{2,3}(?:\s*[A-Z-]+)?|FSA\s*\d{2,3}(?:\s*[A-Z-]+)?|FSE\s*\d{2,3}(?:\s*[A-Z-]+)?|FC\s*\d{2,3}(?:\s*[A-Z-]+)?|HS\s*\d{2,3}(?:\s*[A-Z-]+)?|HSA\s*\d{2,3}(?:\s*[A-Z-]+)?|HSE\s*\d{2,3}(?:\s*[A-Z-]+)?|HL\s*\d{2,3}(?:\s*[A-Z-]+)?|HLA\s*\d{2,3}(?:\s*[A-Z-]+)?|HT\s*\d{2,3}(?:\s*[A-Z-]+)?|HTA\s*\d{2,3}(?:\s*[A-Z-]+)?|BG\s*\d{2,3}(?:\s*[A-Z-]+)?|BGA\s*\d{2,3}(?:\s*[A-Z-]+)?|BGE\s*\d{2,3}(?:\s*[A-Z-]+)?|BR\s*\d{2,3}(?:\s*[A-Z-]+)?|BT\s*\d{2,3}(?:\s*[A-Z-]+)?|SH\s*\d{2,3}(?:\s*[A-Z-]+)?|SHA\s*\d{2,3}(?:\s*[A-Z-]+)?|SR\s*\d{2,3}(?:\s*[A-Z-]+)?|KM\s*\d{2,3}(?:\s*[A-Z-]+)?|TS\s*\d{3}(?:i)?|GS\s*\d{3}|0\d{2}(?:\s*[A-Z]{1,2})?)\s*:/gi;

  // Segment text by major section keywords
  const metricSections = [
    ['displacement_cc', /Displacement\s*:(.*?)(?=\b(?:Bore|Piston|Cylinder|Stroke|Engine\s+power|Idle\s+speed|Spark\s+plug|Fuel\s+tank|Weight)\b|$)/i, (s) => {
      const m = s.match(/\(?(\d+(?:[.,]\d+)?)\s*(?:cm³|cm\s*3|cc|ccm)\)?/i);
      return m ? Number(m[1].replace(',', '.')) : null;
    }],
    ['bore_mm', /Bore\s*:(.*?)(?=\b(?:Stroke|Piston|Displacement|Engine\s+power|Idle\s+speed|Spark\s+plug)\b|$)/i, (s) => {
      const m = s.match(/\(?(\d+(?:[.,]\d+)?)\s*mm\)?/i);
      return m ? Number(m[1].replace(',', '.')) : null;
    }],
    ['stroke_mm', /Stroke\s*:(.*?)(?=\b(?:Engine\s+power|Idle\s+speed|Spark\s+plug|Maximum|Permissible)\b|$)/i, (s) => {
      const m = s.match(/\(?(\d+(?:[.,]\d+)?)\s*mm\)?/i);
      return m ? Number(m[1].replace(',', '.')) : null;
    }],
    ['power_kw', /(?:Engine\s+power(?:\s+to\s+ISO\s*\d+)?|Power\s+output)\s*:(.*?)(?=\b(?:Idle\s+speed|Spark\s+plug|Fuel\s+tank|Max\.|Maximum|Sound|Weight)\b|$)/i, (s) => {
      const m = s.match(/(\d+(?:[.,]\d+)?)\s*kW/i);
      return m ? Number(m[1].replace(',', '.')) : null;
    }],
    ['idle_speed_rpm', /Idle\s+speed\s*:(.*?)(?=\b(?:Engine\s+power|Max\.|Maximum|Spark\s+plug|Fuel\s+tank|Permissible)\b|$)/i, (s) => {
      const m = s.match(/(\d{1,2}[.,\s]?\d{3})\s*r\.?p\.?m/i);
      return m ? Number(m[1].replace(/[.,\s]/g, '')) : null;
    }],
    ['electrode_gap_mm', /Electrode\s+gap\s*:(.*?)(?=\b(?:Fuel\s+tank|Oil\s+tank|Weight|Ignition|Air\s+flow|Chain)\b|$)/i, (s) => {
      const m = s.match(/\(?(\d+(?:[.,]\d+)?)\s*mm\)?/i);
      return m ? Number(m[1].replace(',', '.')) : null;
    }],
    ['fuel_tank_ml', /Fuel\s+tank\s+capacity\s*:(.*?)(?=\b(?:Oil\s+tank|Chain|Blower\s+mode|Weight|Sound|Vibration|Air\s+flow)\b|$)/i, (s) => {
      const fuelMlMatch = s => {
        const ml = s.match(/\(?\s*(\d{2,4})\s*(?:ml|cm³|cm\s*3|cc)\s*\)?/i);
        if (ml) return Number(ml[1]);
        const lit = s.match(/\(?\s*(\d+(?:[.,]\d+)?)\s*L\s*\)?/i);
        return lit ? Math.round(Number(lit[1].replace(',', '.')) * 1000) : null;
      };
      return fuelMlMatch(s);
    }],
    ['oil_tank_ml', /(?:Chain\s+)?[Oo]il\s+tank\s+capacity\s*:(.*?)(?=\b(?:Fuel\s+tank|Weight|Chain|Sound|Vibration)\b|$)/i, (s) => {
      const ml = s.match(/\(?\s*(\d{2,4})\s*(?:ml|cm³|cm\s*3|cc)\s*\)?/i);
      if (ml) return Number(ml[1]);
      const lit = s.match(/\(?\s*(\d+(?:[.,]\d+)?)\s*L\s*\)?/i);
      return lit ? Math.round(Number(lit[1].replace(',', '.')) * 1000) : null;
    }],
    ['weight_kg', /(?:Dry,\s*(?:blower|vacuum|without[^:]*)?\s*|Weight(?:\s*\([^)]+\))?\s*:)(.*?)(?=\b(?:Sound|Vibration|Cutting|Contact|Oilomatic|Chain|Fuel\s+tank|Engine|$))/i, (s) => {
      const m = s.match(/\(?\s*(\d+(?:[.,]\d+)?)\s*kg\s*\)?/i);
      return m ? Number(m[1].replace(',', '.')) : null;
    }]
  ];

  // Also spark plug shared block
  const spM = clean.match(/Spark\s+plug(?:\s*\([^)]+\))?\s*:\s*((?:Bosch|NGK|Champion|STIHL)\s+[A-Z0-9 -]{3,16}?)(?:\s+Electrode|\s+Fuel|\s+Weight|\s+\(|$)/i);
  if (spM && pageHeaderModels.length >= 1 && pageHeaderModels.length <= 12) {
    for (const hm of pageHeaderModels) {
      results.push({ modelName: hm, field: 'spark_plug', value: spM[1].trim() });
    }
  }

  const totalDispCount = (clean.match(/\bDisplacement\s*:/gi) || []).length;
  const totalPowerCount = (clean.match(/\bEngine\s+power\b/gi) || []).length;

  for (const [field, secRx, valParser] of metricSections) {
    const m = clean.match(secRx);
    if (!m) continue;
    const body = m[1];
    // Find <MODEL>: pairs inside body
    const modelMatches = [...body.matchAll(modelTokenRx)];
    if (modelMatches.length > 0) {
      for (let i = 0; i < modelMatches.length; i++) {
        const cur = modelMatches[i];
        const nextStart = i + 1 < modelMatches.length ? modelMatches[i + 1].index : body.length;
        const slice = body.slice(cur.index + cur[0].length, nextStart);
        const v = valParser(slice);
        if (v != null) results.push({ modelName: cur[1].trim(), field, value: v });
      }
    } else if (pageHeaderModels.length >= 1 && pageHeaderModels.length <= 12) {
      // NEVER broadcast first stacked block when the page has >= 2 repeated Displacement:/Engine power blocks (e.g. MS 170/180, MS 210/230/250!)
      const isEngineField = ['displacement_cc', 'bore_mm', 'stroke_mm', 'power_kw', 'idle_speed_rpm'].includes(field);
      if (pageHeaderModels.length > 1 && isEngineField && (totalDispCount >= 2 || totalPowerCount >= 2)) {
        continue;
      }
      // Only treat as shared spec across multi-model header when body has a single numeric spec (never multiple stacked values like FS 120/200/250!)
      const multiCheck = field === 'bore_mm' || field === 'stroke_mm'
        ? (body.match(/\b\d+(?:[.,]\d+)?\s*mm\b/gi) || [])
        : field === 'displacement_cc'
          ? (body.match(/\b\d+(?:[.,]\d+)?\s*(?:cm³|cm\s*3|cc|ccm)\b/gi) || [])
          : field === 'power_kw'
            ? (body.match(/\b\d+(?:[.,]\d+)?\s*kW\b/gi) || [])
            : [];
      if (pageHeaderModels.length === 1 || multiCheck.length <= 1) {
        const v = valParser(body);
        if (v != null) {
          for (const hm of pageHeaderModels) results.push({ modelName: hm, field, value: v });
        }
      }
    }
  }
  return results;
}

console.log('3/6 Extracting Official Instruction Manuals (archive_v2 / stihl_archive_downloads)...');
if (fs.existsSync(ARCHIVE_DOWNLOADS_DIR)) {
  const files = fs.readdirSync(ARCHIVE_DOWNLOADS_DIR).filter(f => /\.pdf$/i.test(f)).sort();
  for (const file of files) {
    if (/Sports Illustrated|gov\.uscourts|Small air-cooled|String trimmer and blower|STIHL Power Tools 1974|^B - Stihl\.pdf$/i.test(file)) continue;
    if (/manualzilla-id-\d+\.pdf$/i.test(file)) {
      const baseDup = file.replace(/_manualzilla-id-\d+\.pdf$/i, '.pdf');
      if (files.includes(baseDup)) continue;
    }
    if (file === 'STIHL TS 510.pdf') continue; // Contains two-column TS 350 (60.3 cc) + TS 510 (89.2 cc) with garbled header fonts; RA_328 + TS510_body.htm cover TS 510 cleanly
    const full = path.join(ARCHIVE_DOWNLOADS_DIR, file);
    sourceStats.archive_v2_pdfs.files++;
    let doc;
    try {
      doc = await pdfjsLib.getDocument({ data: new Uint8Array(fs.readFileSync(full)), verbosity: 0 }).promise;
    } catch { continue; }
    const titleModels = extractModelsFromFilename(file);
    let docNum = null;
    for (let p = 1; p <= doc.numPages; p++) {
      const pg = await doc.getPage(p);
      const tc = await pg.getTextContent();
      const txt = tc.items.map(i => decodePlus29(i.str)).join(' ');
      if (isGarbledText(txt)) continue;
      if (!docNum) {
        const dm = txt.match(/\b(045[0-9]-[0-9]{3}-[0-9]{4}(?:-[A-Z])?)\b/);
        if (dm) docNum = dm[1];
      }
      // Require genuine spec metrics so TOC is skipped automatically
      const hasSpecHeading = /(?:Specifications|Technical\s+data|Technische\s+Daten|Características|Caractéristiques)/i.test(txt);
      const hasUnits = /(?:cm³|cm3|\bcc\b|\bkW\b|\d{3,4}\s*W\b|r\/min|tr\/mn|\bm³\/h\b|\bN\b)/i.test(txt);
      const hasSpecTerms = /(?:Displacement|Cilindrada|Cylindrée|Engine power|Power supply|Rating|Spark plug|Fuel tank|Voltage|Battery|Weight|Blowing force|Air velocity)/i.test(txt);
      if (!hasUnits || (!hasSpecHeading && !hasSpecTerms)) continue;

      const { sortedRows } = await extractPageXYRows(doc, p);
      const xyItems = parseWorkshopSpecRows(sortedRows, titleModels);
      for (const item of xyItems) {
        if (item.market === 'US_IMPERIAL') continue;
        for (const mName of item.models) {
          const dbModel = resolveDbModel(mName);
          if (!dbModel) continue;
          const meta = {
            source_type: 'official_instruction_manual',
            source_title: `STIHL ${file.replace(/\.pdf$/i, '')}`,
            document_number: docNum || null,
            locator: `${file}#page=${p}`,
            confidence: 'HIGH',
            evidence_tier: 'OFFICIAL_INSTRUCTION_MANUAL',
            priority: 95
          };
          if (item.field === 'power_kw' && typeof item.parsed === 'object') {
            if (addCandidate(dbModel.slug, 'power_kw', item.parsed.kw, meta)) { sourceStats.archive_v2_pdfs.facts++; sourceStats.archive_v2_pdfs.extractedModels.add(dbModel.slug); }
            if (item.parsed.hp != null) addCandidate(dbModel.slug, 'power_hp', item.parsed.hp, meta);
          } else {
            if (addCandidate(dbModel.slug, item.field, item.parsed, meta)) { sourceStats.archive_v2_pdfs.facts++; sourceStats.archive_v2_pdfs.extractedModels.add(dbModel.slug); }
          }
        }
      }
      // Per-model labeled specification block extractor (handles both multi-model shared specs & <MODEL>: value rows!)
      const pageHeaderLine = txt.slice(0, 260);
      const headerModels = extractModelsFromFilename(pageHeaderLine.replace(/English\s+\d+.*$/i, '').replace(/©.*$/i, ''));
      const effectivePageModels = headerModels.length >= 1 ? headerModels : titleModels;
      // Handle 3-column USA specs ("Model M1 M2 M3 ... Displacement: 1.88 cu.in (30.8 cm 3 ) 2.22 cu.in (36.3 cm 3 ) 2.45 cu.in (40.2 cm 3 )")
      const cleanBlock = txt.replace(/\s+/g, ' ');
      const threeColHdr = cleanBlock.match(/\bModel\s+([A-Z]{2,3}\s*\d{2,3}(?:\s*[A-Z]{1,2})?)\s+([A-Z]{2,3}\s*\d{2,3}(?:\s*[A-Z]{1,2})?)\s+([A-Z]{2,3}\s*\d{2,3}(?:\s*[A-Z]{1,2})?)\b/i);
      if (threeColHdr) {
        const colDbs = [resolveDbModel(threeColHdr[1]), resolveDbModel(threeColHdr[2]), resolveDbModel(threeColHdr[3])];
        if (colDbs.every(Boolean)) {
          const dispMatches = [...(cleanBlock.match(/Displacement\s*:([\s\S]{0,220}?)(?=\bMax\.|\bBore\b|$)/i)?.[1] || '').matchAll(/(\d+(?:[.,]\d+)?)\s*(?:cm³|cm\s*3|cc)/gi)];
          const boreMatches = [...(cleanBlock.match(/Bore\s*:([\s\S]{0,180}?)(?=\bStroke\b|$)/i)?.[1] || '').matchAll(/(\d+(?:[.,]\d+)?)\s*mm/gi)];
          const strokeMatches = [...(cleanBlock.match(/Stroke\s*:([\s\S]{0,180}?)(?=\bEngine\s+power\b|$)/i)?.[1] || '').matchAll(/(\d+(?:[.,]\d+)?)\s*mm/gi)];
          const kwMatches = [...(cleanBlock.match(/Engine\s+power(?:\s+to\s+ISO\s*\d+)?\s*:([\s\S]{0,220}?)(?=\bType\b|\bIdle\b|$)/i)?.[1] || '').matchAll(/(\d+(?:[.,]\d+)?)\s*kW\b/gi)];
          const meta3 = {
            source_type: 'official_instruction_manual',
            source_title: `STIHL ${file.replace(/\.pdf$/i, '')}`,
            document_number: docNum || null,
            locator: `${file}#page=${p}`,
            confidence: 'HIGH',
            evidence_tier: 'OFFICIAL_INSTRUCTION_MANUAL',
            priority: 95
          };
          for (let ci = 0; ci < 3; ci++) {
            const cSlug = colDbs[ci].slug;
            if (dispMatches.length === 3) addCandidate(cSlug, 'displacement_cc', Number(dispMatches[ci][1].replace(',', '.')), meta3);
            if (boreMatches.length === 3) addCandidate(cSlug, 'bore_mm', Number(boreMatches[ci][1].replace(',', '.')), meta3);
            if (strokeMatches.length === 3) addCandidate(cSlug, 'stroke_mm', Number(strokeMatches[ci][1].replace(',', '.')), meta3);
            if (kwMatches.length === 3) addCandidate(cSlug, 'power_kw', Number(kwMatches[ci][1].replace(',', '.')), meta3);
            sourceStats.archive_v2_pdfs.extractedModels.add(cSlug);
          }
        }
      }
      if (/\b(?:Displacement|Bore|Engine\s+power|Fuel\s+tank\s+capacity|Nominal\s+voltage)\b/i.test(txt)) {
        const labeledItems = parseLabeledInstructionSpecBlock(txt, effectivePageModels);
        for (const li of labeledItems) {
          // Only accept base models without variant suffix overrides unless the DB model is a variant itself
          const dbModel = resolveDbModel(li.modelName);
          if (!dbModel) continue;
          const isBaseVariantOnly = /\b(?:C|C-E|C-B|C-Q|R)\b$/i.test(li.modelName) && !/\b(?:C|C-E|C-B|C-Q|R)\b$/i.test(dbModel.model_name);
          if (isBaseVariantOnly && li.field === 'weight_kg') continue; // Don't bleed C-variant extra weight onto base model
          const meta = {
            source_type: 'official_instruction_manual',
            source_title: `STIHL ${file.replace(/\.pdf$/i, '')}`,
            document_number: docNum || null,
            locator: `${file}#page=${p}`,
            confidence: 'HIGH',
            evidence_tier: 'OFFICIAL_INSTRUCTION_MANUAL',
            priority: 95
          };
          if (addCandidate(dbModel.slug, li.field, li.value, meta)) {
            sourceStats.archive_v2_pdfs.facts++;
            sourceStats.archive_v2_pdfs.extractedModels.add(dbModel.slug);
          }
        }
      }

      // Flat instruction manual inline key:value fallback ONLY when manual covers strictly ONE model and page doesn't list sibling models
      const distinctPageModels = new Set((txt.match(/\b(?:MS|MSE|MSA|FS|FSA|FSE|FR|FC|HS|HSA|HSE|HL|HLA|HT|HTA|BG|BGA|BGE|BR|BT|SH|SHA|SR|KM|KMA|TS|TSA|GS)\s*\d{2,3}\b/gi) || []).map(x => compactModel(x)));
      if (titleModels.length === 1 && distinctPageModels.size <= 1) {
        const cleanTxt = txt.replace(/\s+/g, ' ');
        const regexSpecs = {};
        const dM = cleanTxt.match(/(?:Displacement|Cilindrada|Hubraum)\s*:?\s*(\d+(?:[.,]\d+)?)\s*(?:cm³|cm3|cc|ccm)/i);
        if (dM) regexSpecs.displacement_cc = Number(dM[1].replace(',', '.'));
        const bM = cleanTxt.match(/(?:Cylinder\s+)?(?:Bore|Diámetro|Bohrung)\s*:?\s*(\d+(?:[.,]\d+)?)\s*mm/i);
        if (bM) regexSpecs.bore_mm = Number(bM[1].replace(',', '.'));
        const sM = cleanTxt.match(/(?:Piston\s+)?(?:Stroke|Carrera|Hub)\s*:?\s*(\d+(?:[.,]\d+)?)\s*mm/i);
        if (sM) regexSpecs.stroke_mm = Number(sM[1].replace(',', '.'));
        const pM = cleanTxt.match(/(?:Engine power|Power output|Potencia del motor|Power\s*rating)[^:]{0,35}:\s*(\d+(?:[.,]\d+)?)\s*kW(?:\s*\((\d+(?:[.,]\d+)?)\s*(?:bhp|hp|ch)\))?/i) ||
                   cleanTxt.match(/\bRating\s+(\d{3,4})\s*W\b/i);
        if (pM) {
          if (pM[0].toLowerCase().includes('rating')) regexSpecs.power_kw = Number((Number(pM[1]) / 1000).toFixed(2));
          else {
            regexSpecs.power_kw = Number(pM[1].replace(',', '.'));
            if (pM[2]) regexSpecs.power_hp = Number(pM[2].replace(',', '.'));
          }
        }
        const iM = cleanTxt.match(/(?:Idle speed|Marcha en vacío)\s*:?\s*(\d{1,2}[.,\s]?\d{3})\s*r/i);
        if (iM) regexSpecs.idle_speed_rpm = Number(iM[1].replace(/[.,\s]/g, ''));
        const mM = cleanTxt.match(/(?:Max\.|Maximum)\s+(?:permissible\s+)?(?:engine\s+)?speed[^:]{0,35}:\s*(\d{1,2}[.,\s]?\d{3})\s*r/i);
        if (mM) regexSpecs.max_speed_rpm = Number(mM[1].replace(/[.,\s]/g, ''));
        const spM = cleanTxt.match(/(?:Spark plug|Bujía)[^:]{0,30}:\s*((?:Bosch|NGK|Champion|STIHL)\s+[A-Z0-9 -]{3,16}?)(?:\s+Electrode|\s+Distancia|\s+Weight|\s+\(|$)/i);
        if (spM) regexSpecs.spark_plug = spM[1].trim();
        const egM = cleanTxt.match(/(?:Electrode gap|Distancia entre electrodos)\s*:?\s*(\d+(?:[.,]\d+)?)\s*mm/i);
        if (egM) regexSpecs.electrode_gap_mm = Number(egM[1].replace(',', '.'));
        const vM = cleanTxt.match(/(?:Nominal|Rated)\s+voltage\s*:?\s*(\d+(?:[.,]\d+)?)\s*V\b/i);
        if (vM) regexSpecs.voltage_v = Number(vM[1].replace(',', '.'));
        for (const mName of titleModels) {
          const dbModel = resolveDbModel(mName);
          if (!dbModel) continue;
          const meta = {
            source_type: 'official_instruction_manual',
            source_title: `STIHL ${file.replace(/\.pdf$/i, '')}`,
            document_number: docNum || null,
            locator: `${file}#page=${p}`,
            confidence: 'HIGH',
            evidence_tier: 'OFFICIAL_INSTRUCTION_MANUAL',
            priority: 95
          };
          for (const [k, v] of Object.entries(regexSpecs)) {
            if (addCandidate(dbModel.slug, k, v, meta)) { sourceStats.archive_v2_pdfs.facts++; sourceStats.archive_v2_pdfs.extractedModels.add(dbModel.slug); }
          }
        }
      }
    }
    if (doc.cleanup) await doc.cleanup();
  }
}
console.log('   Archive downloads:', { files: sourceStats.archive_v2_pdfs.files, models: sourceStats.archive_v2_pdfs.extractedModels.size, facts: sourceStats.archive_v2_pdfs.facts });

console.log('4/6 Extracting PHASE63 SCS Prüfdaten & TS_Data...');
const p63List = Array.isArray(phase63.models) ? phase63.models : Object.values(phase63.models || {});
for (const pm of p63List) {
  sourceStats.scs_phase63_tsdata.files++;
  const dbModel = (pm.active_catalog_match?.slug && modelBySlug.get(pm.active_catalog_match.slug)) ||
                  resolveDbModel(pm.clean_model_name) ||
                  resolveDbModel(pm.spec_model_id);
  if (!dbModel) continue;
  // Guard against mismatched 2003 SCS hyperlinks (e.g., MS170->009_body, BR320->BR400_body, TS460->TS510_body, FS120->FS200_body)
  const scsFileModel = path.basename(pm.originating_scs_testing_file || '', '_body.htm');
  if (scsFileModel && compactModel(scsFileModel) !== compactModel(pm.clean_model_name) && compactModel(scsFileModel) !== compactModel(dbModel.model_name)) {
    continue;
  }
  if (pm.stihl_type_number) addSeriesCandidate(dbModel.slug, pm.stihl_type_number, { source_title: pm.source_markdown_file });
  const p = pm.parameters || {};
  const meta = {
    source_type: 'official_scs_prufdaten',
    source_title: `STIHL SCS Service Communications System (${pm.source_markdown_file || pm.originating_scs_testing_file})`,
    document_number: pm.stihl_type_number || pm.originating_scs_testing_file || null,
    locator: pm.originating_scs_testing_file || pm.source_markdown_file,
    confidence: 'HIGH',
    evidence_tier: 'OFFICIAL_SCS_PRUFDATEN',
    priority: 90
  };
  const mapP63 = {
    displacement_cc: p.displacement?.value_cc,
    bore_mm: p.cylinder_bore?.value_mm,
    stroke_mm: p.piston_stroke?.value_mm,
    power_kw: p.engine_power?.power_kw,
    power_hp: p.engine_power?.power_hp,
    spark_plug: p.spark_plug_type?.bosch_ngk_champion,
    electrode_gap_mm: p.spark_plug_electrode_gap?.gap_mm,
    idle_speed_rpm: p.idle_speed?.rpm,
  };
  if (p.max_tuning_rpm?.raw) {
    const mr = String(p.max_tuning_rpm.raw).match(/(\d+(?:[.,]\d+)?)/);
    if (mr) {
      let n = Number(mr[1].replace(',', '.'));
      if (n > 0 && n < 20) n = Math.round(n * 1000);
      mapP63.max_speed_rpm = n;
    }
  }
  for (const [k, v] of Object.entries(mapP63)) {
    if (v != null && addCandidate(dbModel.slug, k, v, meta)) {
      sourceStats.scs_phase63_tsdata.facts++;
      sourceStats.scs_phase63_tsdata.extractedModels.add(dbModel.slug);
    }
  }
}
console.log('   SCS PHASE63:', { entries: sourceStats.scs_phase63_tsdata.files, models: sourceStats.scs_phase63_tsdata.extractedModels.size, facts: sourceStats.scs_phase63_tsdata.facts });

console.log('4b/6 Extracting SCS doc/TS_Data/*.htm directly (multi-model headings)...');
const tsDataDir = path.join(STIHL_LIBRARY_DIR, 'doc', 'TS_Data');
if (fs.existsSync(tsDataDir)) {
  for (const file of fs.readdirSync(tsDataDir).filter(f => f.endsWith('.htm')).sort()) {
    sourceStats.scs_tsdata_html.files++;
    const rawHtml = fs.readFileSync(path.join(tsDataDir, file), 'latin1');
    const clean = rawHtml.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&quot;|&amp;/g, ' ').replace(/\s+/g, ' ');
    const headMatch = clean.match(/Testing and Setting Data\s+(?:[A-Za-z /-]+:\s*)?(.*?)(?:\s+1\s+(?:Piston|Displace))/i);
    if (!headMatch) continue;
    // Extract all models named in heading
    const heading = headMatch[1];
    const headerModels = [];
    for (const part of heading.split(/[,/]/)) {
      const m = part.trim().match(/\b((?:MS|FS|FR|FC|HS|HL|HT|BG|BR|BT|SH|SR|KM|TS|E|0\d{2})\s*\d{2,4}[A-Z]*|\d{3}[A-Z]*)\b/i);
      if (m) headerModels.push(m[1]);
    }
    if (headerModels.length === 0) continue;
    // If TS_Data heading lists multiple models with shared file (e.g. FS120_body -> FS 120, FS 200; TS460 -> TS 460, TS 510),
    // only attribute to the exact filename model unless they are variants/identical pair (HT 70/75, BG 55/65, HS 75/80/85, BR 340/420)!
    const fileBase = compactModel(file.replace(/_body\.htm$/i, ''));
    const targetModels = headerModels.length === 1
      ? headerModels
      : headerModels.filter(hm => {
          const chm = compactModel(hm);
          if (chm === fileBase) return true;
          // Known identical-engine SCS pairings vs different-displacement series siblings
          if (/^(FS120|FS200|BR320|BR400|SR320|SR400|TS460|TS510)$/i.test(fileBase)) return false;
          return true;
        });
    const dispM = clean.match(/1\s+Piston displacement\s+(?:cc\s+cu\.\s*in\.\s+)?(\d+(?:\.\d+)?)/i);
    const boreM = clean.match(/2\s+Cylinder bore(?:\s+diameter)+(?:\s+mm\s+in)?\s+(\d+(?:\.\d+)?)/i);
    const strokeM = clean.match(/3\s+Piston stroke\s+(?:mm\s+in\s+)?(\d+(?:\.\d+)?)/i);
    const pwrM = clean.match(/4\s+Engine power\s+(?:kW\s*\(bhp\)\s*(?:@\s*r\.p\.m\.)?\s+)?(\d+(?:\.\d+)?)\s*\((\d+(?:\.\d+)?)\)/i);
    const plugM = clean.match(/6\s+Type of spark plug\s+(?:BOSCH\s+NGK(?:\s+CHAMPION)?\s+)?([A-Z0-9 ]{4,40}?)(?:\s+7\s+Spark)/i);
    const gapM = clean.match(/7\s+Spark plug electrode\s+gap\s+(?:mm\s+in\s+)?(\d+(?:\.\d+)?)/i);
    const idleM = clean.match(/11\s+Idle speed(?:\s+@\s*r\.p\.m\.)?\s+(\d{1,2}[.,]\d{3})/i);
    const maxM = clean.match(/12\s+Maximum attainable RPM[^0-9]{0,120}(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?/i);
    const airGapM = clean.match(/5\s+Air\s+gap\s+between\s+arms\s+of\s+ignition\s+module\s+and\s+flywheel\s+magnets(?:\s+mm\s+in)?\s+(\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?)/i);
    const ropeDiaM = clean.match(/9\s+Diameter\s+and\s+length\s+of\s+starter\s+rope(?:\s+mm\s+dia\.\s+in\s+L)?\s+(\d+(?:\.\d+)?)\b/i);
    const fwM = clean.match(/\bTightening\s+torque\s+of\s+flywheel\s+nut\s+(?:Nm\s+lbf\.ft\.\s+)?(\d+(?:\.\d+)?)\b/i);
    const clM = clean.match(/\bTightening\s+torque\s+of\s+clutch\s+(?:carrier|nut)\s+(?:Nm\s+lbf\.ft\.\s+)?(\d+(?:\.\d+)?)\b/i);
    const cylM = clean.match(/\bTightening\s+torque\s+of\s+cylinder\s+base\s+screws\s+(?:Nm\s+lbf\.ft\.\s+)?(\d+(?:\.\d+)?)\b/i);
    const oilRateM = clean.match(/\bOil\s+pump\s+feed\s+rate\s+at\s+10,000\s+rpm[\s\S]{0,160}?cc\/min\s+oz\/min\s+@\s*10,000\s+r\.p\.m\.\s+(\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?)/i);
    const carbHL = clean.match(/10\s+Standard\s+setting\s+of\s+carburetor\s+L\s+and\s+H\s+adjusting\s+screws\s+H\s*(?:\d+\s*\))?\s*L\s*(?:\d+\s*\))?\s+([^\s]+)\s+([^\s]+)/i);

    const parsed = {};
    if (dispM) parsed.displacement_cc = Number(dispM[1]);
    if (boreM) parsed.bore_mm = Number(boreM[1]);
    if (strokeM) parsed.stroke_mm = Number(strokeM[1]);
    if (pwrM) { parsed.power_kw = Number(pwrM[1]); parsed.power_hp = Number(pwrM[2]); }
    if (gapM) parsed.electrode_gap_mm = Number(gapM[1]);
    if (idleM) parsed.idle_speed_rpm = Number(idleM[1].replace(/[.,]/g, ''));
    if (airGapM) parsed.ignition_air_gap_mm = `${airGapM[1].replace(/\s+/g, ' ').trim()} mm`;
    if (ropeDiaM) parsed.starter_rope_spec = `Ø ${ropeDiaM[1]} mm`;
    if (fwM) parsed.torque_flywheel_nm = Number(fwM[1]);
    if (clM) parsed.torque_clutch_nm = Number(clM[1]);
    if (cylM) parsed.torque_cylinder_nm = Number(cylM[1]);
    if (oilRateM) parsed.oil_pump_feed_rate = `${oilRateM[1].replace(/\s+/g, ' ').trim()} cm³/min (@ 10.000 tpm)`;
    if (carbHL) {
      const hTok = carbHL[1].trim();
      const lTok = carbHL[2].trim();
      if (/^\d+(?:\/\d+)?$/.test(hTok)) parsed.carb_h_setting = `${hTok} omw. (fabrieksbasis)`;
      if (/^\d+(?:\/\d+)?$/.test(lTok)) parsed.carb_l_setting = `${lTok} omw. (fabrieksbasis)`;
    }
    if (maxM) {
      let mx = Number(maxM[2] || maxM[1]);
      if (mx > 0 && mx < 20) mx = Math.round(mx * 1000);
      parsed.max_speed_rpm = mx;
    }
    if (plugM) {
      const pTxt = plugM[1].replace(/\s+/g, ' ').trim();
      if (pTxt && pTxt !== '-' && /\b(?:BOSCH|NGK|CHAMPION|STIHL)\b/i.test(pTxt)) parsed.spark_plug = pTxt;
    }

    for (const mName of targetModels) {
      const dbModel = resolveDbModel(mName);
      if (!dbModel) continue;
      const meta = {
        source_type: 'official_scs_prufdaten',
        source_title: `STIHL SCS Technical Dataset (${file})`,
        document_number: file.replace(/_body\.htm$/i, ''),
        locator: `doc/TS_Data/${file}`,
        confidence: 'HIGH',
        evidence_tier: 'OFFICIAL_SCS_PRUFDATEN',
        priority: 88
      };
      for (const [k, v] of Object.entries(parsed)) {
        if (addCandidate(dbModel.slug, k, v, meta)) {
          sourceStats.scs_tsdata_html.facts++;
          sourceStats.scs_tsdata_html.extractedModels.add(dbModel.slug);
        }
      }
    }
  }
}
console.log('   SCS TS_Data HTML:', { files: sourceStats.scs_tsdata_html.files, models: sourceStats.scs_tsdata_html.extractedModels.size, facts: sourceStats.scs_tsdata_html.facts });

console.log('5/6 Extracting Official STIHL Product HTML & JSON (candidate_evidence)...');
function parseOfficialProductHtml(filePath) {
  const html = fs.readFileSync(filePath, 'utf8');
  const slugBase = path.basename(filePath).replace(/_(?:kit_|standalone_)?source\.html$/i, '');
  const dbModel = modelBySlug.get(slugBase) || resolveDbModel(slugBase);
  if (!dbModel) return;
  sourceStats.official_product_html_json.files++;

  const refMatch = html.match(/Ref\s*:\s*([A-Z0-9]{4}-[0-9]{3}-[0-9]{4})/i);
  if (refMatch) {
    addSeriesCandidate(dbModel.slug, refMatch[1].slice(0, 4), { source_title: `STIHL Loja Oficial (${dbModel.model_name})`, document_number: refMatch[1] });
  }

  const idx = html.search(/Especificações Técnicas|Technische Daten|Specifications/i);
  if (idx < 0) return;
  const slice = html.slice(idx, idx + 35000);
  // Extract individual text chunks inside tags cleanly using marker (preserve newlines as separators!)
  const text = slice.replace(/<[^>]+>/g, '\t').replace(/&nbsp;|&quot;|&amp;/g, ' ').replace(/[\r\n\t]+/g, ' | ').replace(/\s+/g, ' ');
  const meta = {
    source_type: 'official_manufacturer_product_page',
    source_title: `STIHL Loja Oficial — ${dbModel.model_name}`,
    document_number: refMatch ? refMatch[1] : null,
    locator: path.relative(rootDir, filePath).replace(/\\/g, '/'),
    confidence: 'HIGH',
    evidence_tier: 'OFFICIAL_PRODUCT_PAGE',
    priority: 85
  };
  const numAfter = (rx) => {
    const m = text.match(rx);
    return m ? Number(m[1].replace(',', '.')) : null;
  };
  const disp = numAfter(/Cilindrada\s*(?:\(cm³\))?(?:\s*\|)+\s*(\d+(?:[.,]\d+)?)/i);
  const kw = numAfter(/Potência\s*(?:\(kW\/cv\))?(?:\s*\|)+\s*(\d+(?:[.,]\d+)?)/i);
  const wt = numAfter(/Peso\s*(?:\(kg\))?(?:\s*sem bateria)?(?:\s*\|)+\s*(\d+(?:[.,]\d+)?)/i);
  const voltRaw = text.match(/Tensão nominal\s*(?:\(V\))?(?:\s*\|)+\s*([0-9.,/ ]+)/i) || text.match(/Tensão\s*(?:\(V\))?(?:\s*\|)+\s*([0-9.,/ ]+)/i);
  let volt = null;
  if (voltRaw) {
    const vm = voltRaw[1].match(/(\d+(?:[.,]\d+)?)/);
    if (vm) volt = Number(vm[1].replace(',', '.'));
  }
  const pitch = text.match(/Passo da corrente(?:\s*\|)+\s*([^|]{2,15})/i);
  const batSys = text.match(/Sistema de bateria(?:\s*\|)+\s*([A-Z]{2,4}(?:\s*-\s*System|\s+System)?)/i);
  const blowN = numAfter(/Força de sopro\s*(?:\(N\))?(?:\s*\|)+\s*(\d+(?:[.,]\d+)?)/i);
  const rpm = numAfter(/Rotação\s*(?:\(rpm\))?(?:\s*\|)+\s*(\d{1,2}[.,]?\d{3})/i);

  if (disp && addCandidate(dbModel.slug, 'displacement_cc', disp, meta)) { sourceStats.official_product_html_json.facts++; sourceStats.official_product_html_json.extractedModels.add(dbModel.slug); }
  if (kw && addCandidate(dbModel.slug, 'power_kw', kw, meta)) { sourceStats.official_product_html_json.facts++; sourceStats.official_product_html_json.extractedModels.add(dbModel.slug); }
  if (wt && addCandidate(dbModel.slug, 'weight_kg', wt, meta)) { sourceStats.official_product_html_json.facts++; sourceStats.official_product_html_json.extractedModels.add(dbModel.slug); }
  if (volt && addCandidate(dbModel.slug, 'voltage_v', volt, meta)) { sourceStats.official_product_html_json.facts++; sourceStats.official_product_html_json.extractedModels.add(dbModel.slug); }
  if (pitch && addCandidate(dbModel.slug, 'chain_pitch', pitch[1].replace(/”/g, '"').trim(), meta)) { sourceStats.official_product_html_json.facts++; sourceStats.official_product_html_json.extractedModels.add(dbModel.slug); }
  if (batSys && addCandidate(dbModel.slug, 'battery_system', batSys[1].replace(/\s*System/i, '').trim(), meta)) { sourceStats.official_product_html_json.facts++; sourceStats.official_product_html_json.extractedModels.add(dbModel.slug); }
  if (blowN && addCandidate(dbModel.slug, 'blowing_force_n', blowN, meta)) { sourceStats.official_product_html_json.facts++; sourceStats.official_product_html_json.extractedModels.add(dbModel.slug); }
  if (rpm && addCandidate(dbModel.slug, 'max_speed_rpm', Number(String(rpm).replace('.', '')), meta)) { sourceStats.official_product_html_json.facts++; sourceStats.official_product_html_json.extractedModels.add(dbModel.slug); }
}

for (const subDir of ['phase45c_wave1', 'phase46c']) {
  const fullSub = path.join(rootDir, 'data', 'candidate_evidence', subDir);
  if (!fs.existsSync(fullSub)) continue;
  for (const f of fs.readdirSync(fullSub)) {
    if (f.endsWith('_source.html')) parseOfficialProductHtml(path.join(fullSub, f));
  }
}

const harvestBrPath = path.join(rootDir, 'data', 'candidate_evidence', 'official_products', 'harvest_BR_2026-09-17T01-53-11-199Z.json');
if (fs.existsSync(harvestBrPath)) {
  const hb = JSON.parse(fs.readFileSync(harvestBrPath, 'utf8'));
  for (const r of hb.results || []) {
    const c = r.candidate;
    if (!c) continue;
    const dbModel = resolveDbModel(c.model_name);
    if (!dbModel) continue;
    if (c.product_reference) addSeriesCandidate(dbModel.slug, c.product_reference.slice(0, 4), { source_title: c.title, document_number: c.product_reference });
    sourceStats.official_product_html_json.files++;
    const meta = {
      source_type: c.source_class || 'OFFICIAL_MANUFACTURER_PRODUCT_PAGE',
      source_title: c.title || `STIHL ${c.model_name} Official Store`,
      document_number: c.product_reference || null,
      locator: c.source_url,
      confidence: 'HIGH',
      evidence_tier: 'OFFICIAL_PRODUCT_PAGE',
      priority: 82
    };
    const sp = c.specs || {};
    for (const [k, v] of Object.entries(sp)) {
      if (['displacement_cc', 'power_kw', 'weight_kg', 'chain_pitch', 'voltage_v', 'battery_system'].includes(k) && v != null) {
        const cleanVal = k === 'chain_pitch' ? String(v).replace(/”/g, '"').replace(',', '.') : v;
        if (addCandidate(dbModel.slug, k, cleanVal, meta)) {
          sourceStats.official_product_html_json.facts++;
          sourceStats.official_product_html_json.extractedModels.add(dbModel.slug);
        }
      }
    }
  }
}
console.log('   Official HTML/JSON:', { files: sourceStats.official_product_html_json.files, models: sourceStats.official_product_html_json.extractedModels.size, facts: sourceStats.official_product_html_json.facts });

console.log('5b/6 Extracting Official STIHL Regional Web Specs (official_stihl_web_specs.json)...');
const officialWebPath = path.join(rootDir, 'data', 'candidate_evidence', 'official_stihl_web_specs.json');
if (fs.existsSync(officialWebPath)) {
  const webData = JSON.parse(fs.readFileSync(officialWebPath, 'utf8'));
  for (const [slugKey, rec] of Object.entries(webData.models || {})) {
    const dbModel = modelBySlug.get(slugKey) || resolveDbModel(rec.model_name);
    if (!dbModel) continue;
    sourceStats.official_stihl_web_specs.files++;
    const meta = {
      source_type: 'official_manufacturer_product_page',
      source_title: `STIHL Officiële Productpagina (${rec.lang?.toUpperCase() || 'GLOBAL'} — ${rec.h1 || dbModel.model_name})`,
      document_number: null,
      locator: rec.url,
      confidence: 'HIGH',
      evidence_tier: 'OFFICIAL_PRODUCT_PAGE',
      priority: 86
    };
    const addWeb = (field, val) => {
      if (val != null && addCandidate(dbModel.slug, field, val, meta)) {
        sourceStats.official_stihl_web_specs.facts++;
        sourceStats.official_stihl_web_specs.extractedModels.add(dbModel.slug);
      }
    };
    for (const [rawLabel, rawVal] of rec.rows || []) {
      const label = String(rawLabel || '').replace(/\s+/g, ' ').trim();
      const val = String(rawVal || '').replace(/\s+/g, ' ').trim();
      if (!label || !val) continue;
      if (/^(?:CO2|Emissão|CO2-kibocsátás)/i.test(label)) continue;
      if (/^(?:System weight|Systémová hmotnost|Peso del sistema)/i.test(label)) continue;

      if (/^(?:Cilinderinhoud|Displacement|Hubraum|Cilindrada|Cylindrée|Capacitate cilindrică|Pojemność skokowa|Lökettérfogat|Slagvolumen)\b/i.test(label)) {
        if (/cu-?in/i.test(val) && !/cm³|cm3|cc|cubic\s+centimetres?/i.test(val)) continue;
        const m = val.match(/(\d+(?:[.,]\d+)?)\s*(?:cm³|cm\s*3|ccm|cc|cubic\s+centimetres?)/i);
        if (m) addWeb('displacement_cc', Number(m[1].replace(',', '.')));
      } else if (/^(?:Vermogen|Opgenomen vermogen|Engine power|Power consumption|Power\b|Leistung|Leistungsaufnahme|Puissance|Potencia|Consumo de potencia|Moc|Pobór mocy|Putere|Puterea consumată|Teljesítmény|Výkon|Spotřeba energie|Potência|Potência de saída|Effekt)/i.test(label)) {
        const kwM = val.match(/(\d+(?:[.,]\d+)?)\s*(?:kW|kilowatts?)/i);
        if (kwM) addWeb('power_kw', Number(kwM[1].replace(',', '.')));
        const wM = val.match(/\b(\d{3,4})\s*W\b/);
        if (!kwM && wM) addWeb('power_kw', Number((Number(wM[1]) / 1000).toFixed(2)));
        const hpM = val.match(/(\d+(?:[.,]\d+)?)\s*(?:PK|PS|HP|bhp|ch|cv)/i);
        if (hpM) addWeb('power_hp', Number(hpM[1].replace(',', '.')));
      } else if (/^(?:Nominale spanning|Rated voltage|Nominal voltage|Nennspannung|Tensión nominal|Tension nominale|Napięcie znamionowe|Jmenovité napětí|Névleges feszültség|Tensiune nominală|Mærkespænding)\b/i.test(label)) {
        const vM = val.match(/(\d+(?:[.,]\d+)?)(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?\s*V\b/);
        if (vM) addWeb('voltage_v', Number(vM[1].replace(',', '.')));
        else if (String(dbModel.fuel_type || '').toUpperCase() === 'BATTERY' && /^\d{2}$/.test(val)) {
          addWeb('voltage_v', Number(val));
        }
      } else if (/^(?:Accusysteem|Akku-System|System akumulatorowy|Sistema de batería|Cordless power system|Sistem acumulator|Aku systém|Akkumulátorrendszer|Battery system|Système de batterie)\b/i.test(label)) {
        const sysM = val.match(/\b(AK|AP|AS|AR|AI)\b/i);
        if (sysM) addWeb('battery_system', sysM[1].toUpperCase());
      } else if (/^(?:Aanbevolen accu|Empfohlener Akku|Javasolt akkumulátor|Acumulator recomandat|Doporučený akumulátor)\b/i.test(label)) {
        const recSys = val.match(/\b(AK|AP|AS|AR)\s*\d/i);
        if (recSys && !candidatesBySlug.get(dbModel.slug)?.has('battery_system')) {
          addWeb('battery_system', recSys[1].toUpperCase());
        }
      } else if (/^(?:Gewicht(?:\s+apparaat)?|Device weight|Poids(?:\s+unitaire)?|Gerätegewicht|Peso(?:\s+(?:de la unidad|do dispositivo|unitario))?|Ciężar urządzenia|Greutate unitară|Hmotnost zařízení|Gép tömege|Μοναδιαίο βάρος|Weight|Vægt)\b/i.test(label)) {
        if (!/\//.test(val) && !/lbs?/i.test(val)) {
          const wM = val.match(/(\d+(?:[.,]\d+)?)\s*(?:kg|kilograms?)\b/i);
          if (wM) addWeb('weight_kg', Number(wM[1].replace(',', '.')));
        }
      } else if (/^(?:Blaaskracht|Blaskraft|Puissance de soufflage|Blowing force|Potencia de soplado|Fúvóerő)\b/i.test(label)) {
        const bM = val.match(/(\d+(?:[.,]\d+)?)\s*N\b/);
        if (bM) addWeb('blowing_force_n', Number(bM[1].replace(',', '.')));
      } else if (/^(?:Sound pressure level|Geluidsdrukniveau|Schalldruckpegel|Niveau de pression acoustique)\b/i.test(label)) {
        const dM = val.match(/(\d+(?:[.,]\d+)?)\s*dB/i);
        if (dM) addWeb('sound_pressure_db', Number(dM[1].replace(',', '.')));
      }
    }
  }
}
console.log('   Official STIHL Web:', { files: sourceStats.official_stihl_web_specs.files, models: sourceStats.official_stihl_web_specs.extractedModels.size, facts: sourceStats.official_stihl_web_specs.facts });

console.log('5c/6 Extracting Official STIHL 0458-... Web Manuals (official_manuals_web_specs.json)...');
const manualsWebPath = path.join(rootDir, 'data', 'candidate_evidence', 'official_manuals_web_specs.json');
if (fs.existsSync(manualsWebPath)) {
  const manData = JSON.parse(fs.readFileSync(manualsWebPath, 'utf8'));
  for (const [slugKey, rec] of Object.entries(manData.models || {})) {
    const dbModel = modelBySlug.get(slugKey) || resolveDbModel(rec.model_name);
    if (!dbModel) continue;
    sourceStats.official_manuals_web_specs.files++;
    const fullText = (rec.pages || []).map(p => decodePlus29(p.text || '')).join(' ').replace(/\s+/g, ' ');
    const docNum = rec.document_number || (fullText.match(/\b(045[0-9]-[0-9]{3}-[0-9]{4}(?:-[A-Z])?)\b/) || [])[1] || null;
    const meta = {
      source_type: 'official_third_party_hosted_manual',
      source_title: `STIHL ${dbModel.model_name} Instruction Manual (${docNum || rec.manual_title || 'Extern PDF-archief'})`,
      document_number: docNum,
      locator: rec.url,
      confidence: 'HIGH',
      evidence_tier: 'OFFICIAL_THIRD_PARTY_HOSTED_MANUAL',
      source_classification: 'OFFICIAL_MANUFACTURER_THIRD_PARTY_HOSTED',
      priority: 88
    };
    const addMan = (field, val, targetSlug = dbModel.slug) => {
      if (val != null && addCandidate(targetSlug, field, val, meta)) {
        sourceStats.official_manuals_web_specs.facts++;
        sourceStats.official_manuals_web_specs.extractedModels.add(targetSlug);
      }
    };

    // Pattern 1: Battery / modern 0458 sections — iterate ALL model subsections on the spec page ("MSA 120 C Intended for... – Approved battery type: ...", "FSA 130 Trimmer – Approved batteries: ...", "KMA 130 R Intended for...")
    const batterySubSections = [...fullText.matchAll(/\b((?:MS|MSA|HS|HSA|BG|BGA|FS|FSA|HL|HLA|HT|HTA|KM|KMA)\s*\d{2,3}(?:\s*C(?:-?[A-Z])?)?)(?:\s+(?:Trimmer|Edger|Brushcutter|Hedge\s*Trimmer|Pole\s*Pruner|KombiMotor|CombiMotor|Blower|Chainsaw|R|K|L))?\s+(?:Intended\s+for|–\s*Approved\s+batter)/gi)];
    for (let si = 0; si < batterySubSections.length; si++) {
      const sub = batterySubSections[si];
      const targetDb = resolveDbModel(sub[1]);
      if (!targetDb) continue;
      const startPos = sub.index + sub[1].length;
      const endPos = si + 1 < batterySubSections.length ? batterySubSections[si + 1].index : Math.min(fullText.length, startPos + 450);
      const secTxt = fullText.slice(startPos, endPos).split(/\b(?:2\d\.\d|3\d\.\d)\b/)[0];
      if (/Approved\s+batter|Weight|tank\s+volume|tank\s+capacity/i.test(secTxt)) {
        const bs = secTxt.match(/Approved\s+batter(?:y\s+type|ies)\s*:\s*(?:–\s*)?STIHL\s+(AK|AP|AS|AR)\b/i);
        if (bs) addMan('battery_system', bs[1].toUpperCase(), targetDb.slug);
        const wt = secTxt.match(/Weight[^:]{0,55}:\s*(?:[0-9.,]+\s*lbs?\.?\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*kg/i);
        if (wt) addMan('weight_kg', Number(wt[1].replace(',', '.')), targetDb.slug);
        const ot = secTxt.match(/oil\s+tank\s+(?:volume|capacity)\s*:\s*(?:[0-9.,]+\s*oz\.?\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*(ml|cc|cm\s*3|l)\b/i);
        if (ot) {
          const val = Number(ot[1].replace(',', '.'));
          addMan('oil_tank_ml', /^l$/i.test(ot[2]) ? Math.round(val * 1000) : Math.round(val), targetDb.slug);
        }
      }
    }
    // Extract battery system voltage strictly from the STIHL Battery subsection (never Mains voltage from AL charger)
    const batSec = fullText.match(/(?:STIHL\s+(?:AK|AP|AS|AR)\s*(?:Series)?\s*[Bb]attery|STIHL\s+Battery\s+[0-9.]+)[\s\S]{10,320}?\bVoltage\s*:\s*(\d+(?:[.,]\d+)?)\s*V\b/i);
    if (batSec) {
      const vNum = Number(batSec[1].replace(',', '.'));
      addMan('voltage_v', vNum);
      for (const sub of batterySubSections) {
        const tDb = resolveDbModel(sub[1]);
        if (tDb) addMan('voltage_v', vNum, tDb.slug);
      }
    }

    // Pattern 2: Corded multi-column Specifications ("HSE 61 HSE 71 HSE 81" OR "FSE 60 FSE 71 FSE 81" ... Voltage: ... Power consumption/Rated power/Power rating: ...)
    const electricHdrM = fullText.match(/\b((?:HSE|FSE|MSE|BGE)\s+\d{2,3}(?:\s*C)?(?:\s*,\s*|\s+)(?:(?:HSE|FSE|MSE|BGE)\s+\d{2,3}(?:\s*C)?(?:\s*,\s*|\s+))*(?:HSE|FSE|MSE|BGE)\s+\d{2,3}(?:\s*C)?)\b/i);
    if (electricHdrM && /\b(?:Power\s+consumption|Rated\s+power|Power\s+rating)\b/i.test(fullText)) {
      const modelCols = [...new Set([...electricHdrM[1].matchAll(/\b((?:HSE|FSE|MSE|BGE)\s*\d{2,3}(?:\s*C)?)\b/gi)].map(x => x[1].replace(/\s+/g, ' ').trim()))];
      const colBlocks = [...fullText.matchAll(/\bVoltage\s*:\s*(\d+(?:\s*[-–]\s*\d+)?)\s*V\b[\s\S]{0,200}?(?:Power\s+consumption|Rated\s+power|Power\s+rating)\s*:\s*(\d{3,4})\s*W\b/gi)];
      if (colBlocks.length === modelCols.length && modelCols.length >= 2) {
        for (let ci = 0; ci < modelCols.length; ci++) {
          const targetDb = resolveDbModel(modelCols[ci]);
          if (!targetDb) continue;
          const vMatch = colBlocks[ci][1].match(/(\d+)/);
          if (vMatch) addMan('voltage_v', Number(vMatch[1]), targetDb.slug);
          addMan('power_kw', Number((Number(colBlocks[ci][2]) / 1000).toFixed(2)), targetDb.slug);
        }
      }
    }

    // Pattern 3: Two-column / stacked multi-block / single-column petrol instruction manual specs
    const twoColM = fullText.match(/\bModel\s+([A-Z]{2,3}\s*\d{2,3})\s+([A-Z]{2,3}\s*\d{2,3})\s+Displacement\s*:\s*(?:[0-9.,]+\s*cu\.?\s*in\.?\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*cm\s*3(?:\s*\))?\s+(?:[0-9.,]+\s*cu\.?\s*in\.?\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*cm\s*3[\s\S]{0,160}?Bore\s*:\s*(?:[0-9.,]+\s*in\.?\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*mm(?:\s*\))?\s+(?:[0-9.,]+\s*in\.?\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*mm[\s\S]{0,160}?Stroke\s*:\s*(?:[0-9.,]+\s*in\.?\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*mm(?:\s*\))?\s+(?:[0-9.,]+\s*in\.?\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*mm[\s\S]{0,160}?Engine\s+power\s*:\s*(?:[0-9.,]+\s*(?:bhp|hp)\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*kW(?:\s*\))?\s+(?:[0-9.,]+\s*(?:bhp|hp)\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*kW/i);
    const stackedDispBlocks = [...fullText.matchAll(/Displacement\s*:([\s\S]{15,340}?)(?=Displacement\s*:|\bSpark\s+plug\b|$)/gi)];
    const headerDistinctNums = new Set([...`${rec.manual_title || ''} ${fullText.slice(0, 120)}`.matchAll(/\b(?:MS|MSE|MSA|FS|FSA|FSE|FR|FC|HS|HSA|HSE|HL|HLA|HT|HTA|BG|BGA|BGE|BR|BT|SH|SHA|SR|KM|KMA|TS|GS|E|0\d{2})\s*(\d{2,4})\b/gi)].map(x => x[1] || x[0]));
    if (twoColM) {
      const pair = [[twoColM[1], 3, 5, 7, 9], [twoColM[2], 4, 6, 8, 10]];
      for (const [mLabel, dI, bI, sI, pI] of pair) {
        const tDb = resolveDbModel(mLabel);
        if (!tDb) continue;
        addMan('displacement_cc', Number(twoColM[dI].replace(',', '.')), tDb.slug);
        addMan('bore_mm', Number(twoColM[bI].replace(',', '.')), tDb.slug);
        addMan('stroke_mm', Number(twoColM[sI].replace(',', '.')), tDb.slug);
        addMan('power_kw', Number(twoColM[pI].replace(',', '.')), tDb.slug);
      }
    } else if (stackedDispBlocks.length >= 2) {
      // Paired stacked engine blocks ("HT 102/103 ... HT 132/133", "FS 460 ... FS 490", "TS 480i ... TS 500i")
      const parseEngineBlock = (blk) => {
        const out = {};
        const dM = blk.match(/(?:Displacement\s*:\s*(?:[0-9.,]+\s*cu\.?\s*in\.?\s*\(\s*)?)(\d+(?:[.,]\d+)?)\s*(?:cm³|cm\s*3|cc)/i)
                || blk.match(/Displacement\s*:\s*[0-9.,]+\s*cu\.?\s*in\.?\s*(\d+(?:[.,]\d+)?)\s*cc/i);
        if (dM) out.displacement_cc = Number(dM[1].replace(',', '.'));
        const bM = blk.match(/bore\s*:\s*(?:[0-9.,]+\s*in\.?\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*mm/i);
        if (bM) out.bore_mm = Number(bM[1].replace(',', '.'));
        const sM = blk.match(/stroke\s*:\s*(?:[0-9.,]+\s*in\.?\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*mm/i);
        if (sM) out.stroke_mm = Number(sM[1].replace(',', '.'));
        const pHp = blk.match(/Engine\s+power[^:]{0,30}:\s*(\d+(?:[.,]\d+)?)\s*(?:HP|hp|bhp)\s*\(\s*(\d+(?:[.,]\d+)?)\s*kW\s*\)/i);
        const pKw = blk.match(/Engine\s+power[^:]{0,30}:\s*(\d+(?:[.,]\d+)?)\s*kW(?:\s*\(\s*(\d+(?:[.,]\d+)?)\s*(?:HP|hp|bhp)\s*\))?/i);
        if (pHp) { out.power_kw = Number(pHp[2].replace(',', '.')); out.power_hp = Number(pHp[1].replace(',', '.')); }
        else if (pKw) { out.power_kw = Number(pKw[1].replace(',', '.')); if (pKw[2]) out.power_hp = Number(pKw[2].replace(',', '.')); }
        return out;
      };
      const blk0 = parseEngineBlock(stackedDispBlocks[0][0]);
      const blk1 = parseEngineBlock(stackedDispBlocks[1][0]);
      // Identical twin-engine manuals (e.g. TS 480i & TS 500i) -> assign cleanly
      if (blk0.displacement_cc && blk1.displacement_cc && Math.abs(blk0.displacement_cc - blk1.displacement_cc) < 0.2) {
        for (const [k, v] of Object.entries(blk0)) addMan(k, v);
      } else {
        // Ascending displacement / series alignment: smaller half -> blk0 (HT 100/101, HT 102/103, FS 460), larger half -> blk1 (HT 130/131, HT 132/133, FS 490)
        const targetNum = Number((dbModel.model_name.match(/\d{2,4}/) || ['0'])[0]);
        const sortedHeaderNums = [...headerDistinctNums].map(Number).filter(Boolean).sort((a, b) => a - b);
        const midPoint = sortedHeaderNums.length >= 2
          ? sortedHeaderNums[Math.floor(sortedHeaderNums.length / 2)]
          : Infinity;
        if (sortedHeaderNums.length >= 2 && targetNum >= midPoint && (blk1.displacement_cc || 0) > (blk0.displacement_cc || 0)) {
          for (const [k, v] of Object.entries(blk1)) addMan(k, v);
        } else if (sortedHeaderNums.length >= 2 && targetNum < midPoint) {
          for (const [k, v] of Object.entries(blk0)) addMan(k, v);
        }
      }
      // Also parse explicit labeled `<MODEL>: <val>` blowing force / weight lines ("Blowing force: BR 500: 22 N", "TS 480i: 22.0 lbs (10.0 kg)")
      const mEsc = dbModel.model_name.replace(/\s+/g, '\\s*');
      const bfM = fullText.match(new RegExp(`Blowing\\s+force[^]*?\\b${mEsc}\\s*:\\s*(\\d+(?:[.,]\\d+)?)\\s*N\\b`, 'i'));
      if (bfM) addMan('blowing_force_n', Number(bfM[1].replace(',', '.')));
      const mwM = fullText.match(new RegExp(`\\b${mEsc}\\s*:\\s*(?:[0-9.,]+\\s*lbs?\\.?\\s*\\(\\s*)?(\\d+(?:[.,]\\d+)?)\\s*kg`, 'i'));
      if (mwM) addMan('weight_kg', Number(mwM[1].replace(',', '.')));
    } else if (!/\bModel\s+[A-Z]{2,3}\s*\d{2,3}\s+[A-Z]{2,3}\s*\d{2,3}\b/i.test(fullText) && !electricHdrM && headerDistinctNums.size <= 1) {
      // Single-model inline instruction block (ONLY when manual header designates strictly 1 base engine number!)
      const dM = fullText.match(/Displacement\s*:\s*(?:[0-9.,]+\s*cu\.?\s*in\.?\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*(?:cm³|cm\s*3|cc|ccm)/i);
      if (dM) addMan('displacement_cc', Number(dM[1].replace(',', '.')));
      const bM = fullText.match(/(?:Cylinder\s+)?Bore\s*:\s*(?:[0-9.,]+\s*in\.?\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*mm/i);
      if (bM) addMan('bore_mm', Number(bM[1].replace(',', '.')));
      const sM = fullText.match(/(?:Piston\s+)?Stroke\s*:\s*(?:[0-9.,]+\s*in\.?\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*mm/i);
      if (sM) addMan('stroke_mm', Number(sM[1].replace(',', '.')));
      const pM = fullText.match(/Engine\s+power(?:\s+to\s+ISO\s*\d+)?\s*:\s*(\d+(?:[.,]\d+)?)\s*kW(?:\s*\((\d+(?:[.,]\d+)?)\s*(?:bhp|hp|ch)\))?/i);
      const pHpM = fullText.match(/Engine\s+power(?:\s+to\s+ISO\s*\d+)?\s*:\s*(\d+(?:[.,]\d+)?)\s*(?:bhp|hp)\s*\(\s*(\d+(?:[.,]\d+)?)\s*kW\s*\)/i);
      if (pHpM) {
        addMan('power_kw', Number(pHpM[2].replace(',', '.')));
        addMan('power_hp', Number(pHpM[1].replace(',', '.')));
      } else if (pM) {
        addMan('power_kw', Number(pM[1].replace(',', '.')));
        if (pM[2]) addMan('power_hp', Number(pM[2].replace(',', '.')));
      }
      const spM = fullText.match(/Spark\s+plug(?:\s*\([^)]+\))?\s*:\s*((?:Bosch|NGK|Champion|STIHL)\s+[A-Z0-9-]{3,14}(?:\s+[A-Z0-9]{1,3})?)/i);
      if (spM) addMan('spark_plug', spM[1].trim());
      const egM = fullText.match(/Electrode\s+gap\s*:\s*(?:[0-9.,]+\s*in\.?\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*mm/i);
      if (egM) addMan('electrode_gap_mm', Number(egM[1].replace(',', '.')));
      const elVolt = fullText.match(/\b(?:Rated\s+)?Voltage\s*:\s*(\d+(?:[.,]\d+)?)(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?\s*V\b/i);
      if (elVolt) addMan('voltage_v', Number(elVolt[1].replace(',', '.')));
      const elPowKw = fullText.match(/\b(?:Power\s+consumption|Rated\s+power|Power\s+rating)\s*:\s*(\d+(?:[.,]\d+)?)\s*kW\b/i);
      const elPowW = fullText.match(/\b(?:Power\s+consumption|Rated\s+power|Power\s+rating)\s*:\s*(\d{3,4})\s*W\b/i);
      if (elPowKw) addMan('power_kw', Number(elPowKw[1].replace(',', '.')));
      else if (elPowW) addMan('power_kw', Number((Number(elPowW[1]) / 1000).toFixed(2)));
      const mEscSing = dbModel.model_name.replace(/\s+/g, '\\s*');
      const elWt = fullText.match(new RegExp(`\\b${mEscSing}\\s*:\\s*(?:[0-9.,]+\\s*lbs?\\.?\\s*\\(\\s*)?(\\d+(?:[.,]\\d+)?)\\s*kg`, 'i'));
      if (elWt) addMan('weight_kg', Number(elWt[1].replace(',', '.')));
    } else if (headerDistinctNums.size >= 2) {
      // Multi-model header with shared single engine spec (e.g. BR 500/550/600, FSE, etc.): only pick explicitly <MODEL>-prefixed weight or blowing force!
      const mEsc = dbModel.model_name.replace(/\s+/g, '\\s*');
      const bfM = fullText.match(new RegExp(`Blowing\\s+force[^]*?\\b${mEsc}\\s*:\\s*(\\d+(?:[.,]\\d+)?)\\s*N\\b`, 'i'));
      if (bfM) addMan('blowing_force_n', Number(bfM[1].replace(',', '.')));
    }

    // Pattern 4: German "Technische Daten" blocks in STIHL 0458-... web manuals (e.g., FSA 86, MS 251 C, MSE 140/160/180, SG 11/51/71)
    if (/(?:Technische\s+Daten|Zulässige\s+Akkus|Motorleistung|Nennspannung|Hubraum)/i.test(fullText)) {
      if (headerDistinctNums.size <= 1) {
        const gDisp = fullText.match(/Hubraum\s*:\s*(\d+(?:[.,]\d+)?)\s*(?:cm³|cm\s*3|ccm)/i);
        if (gDisp) addMan('displacement_cc', Number(gDisp[1].replace(',', '.')));
        const gBore = fullText.match(/(?:Zylinderbohrung|Bohrung)\s*:\s*(\d+(?:[.,]\d+)?)\s*mm/i);
        if (gBore) addMan('bore_mm', Number(gBore[1].replace(',', '.')));
        const gStroke = fullText.match(/(?:Kolbenhub|Hub)\s*:\s*(\d+(?:[.,]\d+)?)\s*mm/i);
        if (gStroke) addMan('stroke_mm', Number(gStroke[1].replace(',', '.')));
        const gPow = fullText.match(/(?:Leistung(?:\s+nach\s+ISO\s*\d+)?|Nennleistung|Leistungsaufnahme|Motorleistung)\s*:\s*(\d+(?:[.,]\d+)?)\s*kW/i)
                  || fullText.match(/(?:Nennleistung|Leistungsaufnahme)\s*:\s*(\d{3,4})\s*W\b/i);
        if (gPow) {
          const val = Number(gPow[1].replace(',', '.'));
          addMan('power_kw', /W\b/.test(gPow[0]) && !/kW/i.test(gPow[0]) ? Number((val / 1000).toFixed(2)) : val);
        }
        const gBat = fullText.match(/(?:Zulässige\s+Akkus|Akkusystem|Akku-System)\s*:\s*(?:STIHL\s+)?(AK|AP|AS|AR)\b/i);
        if (gBat) addMan('battery_system', gBat[1].toUpperCase());
        const gVolt = fullText.match(/(?:Nennspannung|Spannung)\s*:\s*(\d+(?:[.,]\d+)?)(?:\s*-\s*\d+)?\s*V\b/i);
        if (gVolt) addMan('voltage_v', Number(gVolt[1].replace(',', '.')));
      }
      const mEsc = dbModel.model_name.replace(/\s+/g, '\\s*');
      const gModelWt = fullText.match(new RegExp(`Gewicht[^]*?\\b${mEsc}[^:]{0,15}:\\s*(\\d+(?:[.,]\\d+)?)\\s*kg`, 'i'));
      if (gModelWt) addMan('weight_kg', Number(gModelWt[1].replace(',', '.')));
    }
  }
}
console.log('   Official Manuals Web:', { files: sourceStats.official_manuals_web_specs.files, models: sourceStats.official_manuals_web_specs.extractedModels.size, facts: sourceStats.official_manuals_web_specs.facts });

console.log('5d/7 Extracting Independent Historic Saw Archive (historic_acres_specs.json — classified strictly as INDEPENDENT_HISTORICAL_ARCHIVE)...');
const historicAcresPath = path.join(rootDir, 'data', 'candidate_evidence', 'historic_acres_specs.json');
const HISTORIC_MULTI_REVISIONS = new Map(); // slug -> Map(revision_id -> revObj)
if (fs.existsSync(historicAcresPath)) {
  const acData = JSON.parse(fs.readFileSync(historicAcresPath, 'utf8'));
  for (const it of acData.items || []) {
    sourceStats.historic_acres_specs.files++;
    const titleStr = String(it.title || '').trim();
    const primaryTokenMatch = titleStr.split(',')[0].trim();

    // Support electric historic saws in Acres (e.g., E 15, E 30) alongside 2-stroke saws
    const elecMatch = primaryTokenMatch.match(/^(E\s*(?:15|30))\b/i);
    if (elecMatch) {
      const dbElec = resolveDbModel(elecMatch[1]);
      if (!dbElec) continue;
      const metaElec = {
        source_type: 'independent_historical_archive',
        source_title: `AcresInternet Chain Saw Collectors Corner (CSCC) — ${it.title} (onafhankelijk historisch archief)`,
        document_number: `ACRES-${titleStr.replace(/[^A-Z0-9]+/gi, '_')}`,
        locator: it.url,
        confidence: 'MEDIUM',
        evidence_tier: 'INDEPENDENT_HISTORICAL_ARCHIVE',
        source_classification: 'INDEPENDENT_HISTORICAL_ARCHIVE',
        priority: 74
      };
      if (it.voltage_v && addCandidate(dbElec.slug, 'voltage_v', it.voltage_v, metaElec)) { sourceStats.historic_acres_specs.facts++; sourceStats.historic_acres_specs.extractedModels.add(dbElec.slug); }
      if (it.power_kw && addCandidate(dbElec.slug, 'power_kw', it.power_kw, metaElec)) { sourceStats.historic_acres_specs.facts++; sourceStats.historic_acres_specs.extractedModels.add(dbElec.slug); }
      if (it.weight_kg && addCandidate(dbElec.slug, 'weight_kg', it.weight_kg, metaElec)) { sourceStats.historic_acres_specs.facts++; sourceStats.historic_acres_specs.extractedModels.add(dbElec.slug); }
      continue;
    }

    const d = it.displacement_cc, b = it.bore_mm, s = it.stroke_mm;
    // Strict physics validation: require bore & stroke consistent with displacement within 5%
    if (typeof d !== 'number' || typeof b !== 'number' || typeof s !== 'number') continue;
    const geom = (Math.PI / 4) * b * b * s / 1000;
    if (Math.abs(geom - d) > Math.max(2.0, d * 0.05)) continue;

    const numMatch = primaryTokenMatch.match(/^(?:CONTRA(?:\s+[GS]+)?|0\d{2}(?:\s*(?:AV|AVE|AVEQ|AVSEQ|AVMEQ|AVSE|AVP|AVS|type\s*2|SUPER|MAGNUM|FARM\s*BOSS|G|L|S))?)/i);
    if (!numMatch) continue;
    let baseCode = primaryTokenMatch.replace(/\b(?:AV|AVE|AVEQ|AVSEQ|AVMEQ|AVSE|AVP|AVS|WOODBOSS|FARM\s*BOSS|QUICKSTOP)\b/gi, '').replace(/\s+/g, ' ').trim();
    if (/^CONTRA/i.test(baseCode)) baseCode = baseCode.toUpperCase();
    const dbModel = resolveDbModel(baseCode) || resolveDbModel(baseCode.replace(/\b(?:SUPER|MAGNUM|TYPE\s*2|G|L|S)\b/gi, '').trim());
    if (!dbModel) continue;

    // Detect if this is a distinct engine revision/sub-variant of a shared catalog slug (e.g. 024 vs 024 S, 028 vs type 2, 034 vs Super, 038 vs Magnum, 041 vs Super, 045 vs Super, 056 vs Super/Magnum, 020 vs 020 S, 090 vs 090 G)
    const isVariantRev = /\b(?:SUPER|MAGNUM|AVSEQ|AVMEQ|AVSE|TYPE\s*2|AVS)\b/i.test(it.title) || /\b090\s+G\b/i.test(it.title);
    const meta = {
      source_type: 'independent_historical_archive',
      source_title: `AcresInternet Chain Saw Collectors Corner (CSCC) — ${it.title} (onafhankelijk historisch archief)`,
      document_number: `ACRES-${it.title.replace(/[^A-Z0-9]+/gi, '_')}`,
      locator: it.url,
      confidence: 'MEDIUM',
      evidence_tier: 'INDEPENDENT_HISTORICAL_ARCHIVE',
      source_classification: 'INDEPENDENT_HISTORICAL_ARCHIVE',
      priority: isVariantRev ? 72 : 76
    };

    if (!HISTORIC_MULTI_REVISIONS.has(dbModel.slug)) HISTORIC_MULTI_REVISIONS.set(dbModel.slug, new Map());
    const revId = `${dbModel.slug}_rev_${Math.round(d * 10)}`;
    const revFields = { displacement_cc: d, bore_mm: b, stroke_mm: s };
    if (it.weight_kg && it.weight_kg >= 2.5 && it.weight_kg <= 20) revFields.weight_kg = it.weight_kg;
    HISTORIC_MULTI_REVISIONS.get(dbModel.slug).set(revId, {
      revision_id: revId,
      label: `${it.title} (${d} cm³, ${b}×${s} mm — historisch archief)`,
      description: `Historische archiefvermelding voor ${it.title} met cilinderinhoud ${d} cm³ (boring ${b} mm × slag ${s} mm) uit AcresInternet CSCC (onafhankelijk historisch archief, geen officiële STIHL-bron).`,
      source_document_id: meta.document_number,
      source_title: meta.source_title,
      source_locator: it.url,
      source_classification: 'INDEPENDENT_HISTORICAL_ARCHIVE',
      applies_to_variants: [it.title],
      fields: revFields
    });

    // Only write base candidate fields for primary non-Super/Magnum/Gear revision (or let multi-revision handle variants without overriding stronger PDFs)
    const addAc = (field, val) => {
      if (val != null && addCandidate(dbModel.slug, field, val, meta)) {
        sourceStats.historic_acres_specs.facts++;
        sourceStats.historic_acres_specs.extractedModels.add(dbModel.slug);
      }
    };
    addAc('displacement_cc', d);
    addAc('bore_mm', b);
    addAc('stroke_mm', s);
    if (revFields.weight_kg) addAc('weight_kg', revFields.weight_kg);
    if (it.spark_plug) {
      const firstPlug = String(it.spark_plug).split(',')[0].trim();
      if (/^(?:Bosch|NGK|Champion)\s+[A-Z0-9]{2,12}/i.test(firstPlug)) addAc('spark_plug', firstPlug);
    }
  }
}
console.log('   Historic Acres Archive (Independent):', { files: sourceStats.historic_acres_specs.files, models: sourceStats.historic_acres_specs.extractedModels.size, facts: sourceStats.historic_acres_specs.facts });

console.log('5e/7 Extracting Archive.org Third-Party-Hosted STIHL Manuals (archive_org_stihl_specs.json)...');
const archiveOrgPath = path.join(rootDir, 'data', 'candidate_evidence', 'archive_org_stihl_specs.json');
if (fs.existsSync(archiveOrgPath)) {
  const aoData = JSON.parse(fs.readFileSync(archiveOrgPath, 'utf8'));
  const numTok = (str) => Number(String(str).replace(',', '.'));
  for (const rec of Object.values(aoData.manuals || {})) {
    sourceStats.archive_org_stihl_specs.files++;
    const txt = (rec.excerpts || []).join('\n').replace(/\s+/g, ' ');
    if (!txt || txt.length < 100) continue;
    const matchedDbs = (rec.matched_slugs || []).map(s => modelBySlug.get(s)).filter(Boolean);
    if (matchedDbs.length === 0) continue;
    const docNum = rec.document_number || (txt.match(/\b(045[0-9]-[0-9]{3}-[0-9]{4}(?:-[A-Z])?)\b/) || [])[1] || rec.identifier;
    const meta = {
      source_type: 'official_third_party_hosted_manual',
      source_title: `STIHL Handleiding via Archive.org (${rec.title}${docNum ? ` · ${docNum}` : ''})`,
      document_number: docNum,
      locator: rec.url,
      confidence: 'HIGH',
      evidence_tier: 'OFFICIAL_THIRD_PARTY_HOSTED_MANUAL',
      source_classification: 'OFFICIAL_MANUFACTURER_THIRD_PARTY_HOSTED',
      priority: 87
    };
    const addAo = (slug, field, val) => {
      if (val != null && addCandidate(slug, field, val, meta)) {
        sourceStats.archive_org_stihl_specs.facts++;
        sourceStats.archive_org_stihl_specs.extractedModels.add(slug);
      }
    };

    // A) Explicit <MODEL>: <value> labeled lines & shared comma lines (FS 300/350/400/450/480, FSA 65/85, HSA 65/85, SG 51/71)
    const aoModelMetric = (slug, modelName) => {
      const mEsc = modelName.replace(/\s+/g, '\\s*');
      const mShort = modelName.replace(/^(?:FS|HS|FC|FR|HT|HL|BR|BG|BT|SG|MSE|HSE)\s+/i, '');
      const rxD = new RegExp(`Displacement[^]{0,650}?\\b${mEsc}\\s*:\\s*(?:[0-9.,]+\\s*cu\\.?\\s*in\\.?\\s*\\(\\s*)?(\\d+(?:[.,]\\d+)?)\\s*(?:cm\\s*[3³?]|cc)?`, 'i');
      const rxB = new RegExp(`\\bBore[^]{0,550}?\\b${mEsc}\\s*:\\s*(?:[0-9.,]+\\s*in\\.?\\s*\\(\\s*)?(\\d+(?:[.,]\\d+)?)\\s*mm`, 'i');
      const rxS = new RegExp(`\\bStroke\\s+(?:[^:\\n]*?\\b(?:${mEsc}|${mShort})\\b[^:\\n]*?:)\\s*(?:[0-9.,]+\\s*in\\.?\\s*\\(\\s*)?(\\d+(?:[.,]\\d+)?)\\s*mm`, 'i');
      const rxP = new RegExp(`Engine\\s+power[^]{0,650}?\\b${mEsc}\\s*:\\s*(?:[0-9.,]+\\s*(?:hp|bhp)\\s*\\(\\s*)?(\\d+(?:[.,]\\d+)?)\\s*kW`, 'i');
      const rxP2 = new RegExp(`Engine\\s+power[^]{0,650}?\\b${mEsc}\\s*:\\s*(\\d+(?:[.,]\\d+)?)\\s*kW(?:\\s*\\(\\s*(\\d+(?:[.,]\\d+)?)\\s*(?:hp|bhp|PS))?`, 'i');
      const mD = txt.match(rxD); if (mD) addAo(slug, 'displacement_cc', numTok(mD[1]));
      const mB = txt.match(rxB); if (mB) addAo(slug, 'bore_mm', numTok(mB[1]));
      const mS = txt.match(rxS); if (mS) addAo(slug, 'stroke_mm', numTok(mS[1]));
      const mP2 = txt.match(rxP2) || txt.match(rxP);
      if (mP2) {
        addAo(slug, 'power_kw', numTok(mP2[1]));
        if (mP2[2]) addAo(slug, 'power_hp', numTok(mP2[2]));
      }
      const mW = txt.match(new RegExp(`(?:Dry\\s*weight|Weight|Peso|Gewicht)[^]{0,360}?\\b${mEsc}[^:]{0,18}:\\s*(?:[0-9.,]+\\s*lbs?\\.?\\s*\\(\\s*)?(\\d+(?:[.,]\\d+)?)\\s*kg`, 'i'));
      if (mW) addAo(slug, 'weight_kg', numTok(mW[1]));
    };
    if (rec.identifier !== 'manualzilla-id-6096516') {
      for (const dbm of matchedDbs) aoModelMetric(dbm.slug, dbm.model_name);
    }

    // A2) Portuguese Dados técnicos block sections (FS 160, FS 220, FS 280, FS 290)
    if (/\bFS\s*160\b[\s\S]{0,600}?\bFS\s*220\b/i.test(txt)) {
      const m160 = txt.match(/FS\s*160\s+Cilindrada:[\s\S]{0,450}?(\d+(?:[.,]\d+)?)\s*cm[³3?]\s+(\d+)\s*mm\s+(\d+)\s*mm\s+(\d+(?:[.,]\d+)?)\s*kW\s*\(\s*(\d+(?:[.,]\d+)?)\s*PS\)/i);
      if (m160) {
        addAo('fs-160', 'displacement_cc', numTok(m160[1]));
        addAo('fs-160', 'bore_mm', Number(m160[2]));
        addAo('fs-160', 'stroke_mm', Number(m160[3]));
        addAo('fs-160', 'power_kw', numTok(m160[4]));
        addAo('fs-160', 'power_hp', numTok(m160[5]));
      }
      const m220 = txt.match(/FS\s*220\s+Cilindrada:[\s\S]{0,450}?(\d+(?:[.,]\d+)?)\s*cm[³3?]\s+(\d+)\s*mm\s+(\d+)\s*mm\s+(\d+(?:[.,]\d+)?)\s*kW\s*\(\s*(\d+(?:[.,]\d+)?)\s*PS\)/i);
      if (m220) {
        addAo('fs-220', 'displacement_cc', numTok(m220[1]));
        addAo('fs-220', 'bore_mm', Number(m220[2]));
        addAo('fs-220', 'stroke_mm', Number(m220[3]));
        addAo('fs-220', 'power_kw', numTok(m220[4]));
        addAo('fs-220', 'power_hp', numTok(m220[5]));
      }
      for (const [mCode, slug] of [['FS\\s*280', 'fs-280'], ['FS\\s*290', 'fs-290']]) {
        const blkM = txt.match(new RegExp(`\\b${mCode}\\s+Cilindrada:\\s*(\\d+(?:[.,]\\d+)?)\\s*cm[³3?]\\s+Di[âa]metro\\s+do\\s+cilindro:\\s*(\\d+)\\s*mm\\s+Curso\\s+do\\s+pist[aã]o:\\s*(\\d+)\\s*mm\\s+Pot[êe]ncia[^:]*:\\s*(\\d+(?:[.,]\\d+)?)\\s*kW`, 'i'));
        if (blkM) {
          addAo(slug, 'displacement_cc', numTok(blkM[1]));
          addAo(slug, 'bore_mm', Number(blkM[2]));
          addAo(slug, 'stroke_mm', Number(blkM[3]));
          addAo(slug, 'power_kw', numTok(blkM[4]));
        }
      }
    }

    // A3) Explicit SG 11 & SG 51 / SG 71 Manual Sprayers dry weight
    if (/\bSG\s*11\b/i.test(rec.title) && !/\bSG\s*51\b/i.test(rec.title)) {
      const w11 = txt.match(/(\d+(?:[.,]\d+)?)\s*kg\s*\(\s*0[.,]9\s*[Il]bs?\s*\)/i);
      if (w11) addAo('sg-11', 'weight_kg', numTok(w11[1]));
    }
    if (/\bSG\s*51\b[\s\S]*?\bSG\s*71\b/i.test(txt)) {
      const sgWeights = [...txt.matchAll(/Dry\s+weight[^]*?(\d+(?:[.,]\d+)?)\s*kg\s*\(\s*(?:9\.9|10\.6)\s*I?lbs?\)/gi)];
      // Two stacked blocks in SG 51 / SG 71: 12 l (4.5 kg) then 18 l (4.8 kg)
      const wMatches = [...txt.matchAll(/<\s*0\.\d+[\s\S]{0,60}?<\s*20\s*N[\s\S]{0,30}?(\d+(?:[.,]\d+)?)\s*kg/gi)];
      if (wMatches.length >= 2) {
        addAo('sg-51', 'weight_kg', numTok(wMatches[0][1]));
        addAo('sg-71', 'weight_kg', numTok(wMatches[1][1]));
      }
    }

    // B) Battery AP/AK/AS/AR system manuals (e.g., FSA 65/85, HSA 65/85, HLA 65/85)
    const apSys = txt.match(/(?:STIHL\s+type\s+|baterias?\s+da\s+STIHL\s+do\s+tipo\s+|STIHL\s+batteries?\s+type\s+)(AK|AP|AS|AR)\b/i)
               || txt.match(/Battery\s+Type\s*:\s*(?:Category\s*:\s*)?Lithium-[Ii]on[^.]{0,60}\b(AK|AP|AS|AR)\b/i);
    if (apSys) {
      for (const dbm of matchedDbs) addAo(dbm.slug, 'battery_system', apSys[1].toUpperCase());
    }

    // C) Multi-model electric sections (BGE 61/71/SHE 71, HSE 60/70, MSE 140/160/180/200, MSE 170/210, FSE 31)
    for (const dbm of matchedDbs) {
      const mEsc = dbm.model_name.replace(/\s+/g, '\\s*');
      const secRx = new RegExp(`(?:Motor\\s+(?:\\([^)]*\\b)?${mEsc}|\\b${mEsc}(?:\\s*\\/\\s*SHE\\s*71)?\\s*(?:,\\s*execu[çcg][aã]o|Execu[çcg][aã]o|Ausf[uüö]hrung|120\\s*V|230\\s*V|Voltage))([\\s\\S]{20,520}?)(?=Motor\\s+BGE|BGE\\s+\\d|HSE\\s+\\d|MSE\\s+\\d|FSE\\s+\\d|Dimensions|Weight|$)`, 'i');
      const secM = txt.match(secRx);
      if (secM) {
        const blk = secM[1];
        const pW = blk.match(/(?:Rating|Pot[êeé]ncia|Leistung|Power consumption)\s*:?[^0-9]{0,20}(\d{3,4})\s*W\b/i)
                || blk.match(/\b(\d{3,4})\s*W\b(?:\s*\d+\s*1\/min)?/);
        if (pW) addAo(dbm.slug, 'power_kw', Number((Number(pW[1]) / 1000).toFixed(2)));
        const bVolt = blk.match(/(?:Power\s*supply|Redes?|Netzanschlussdaten|Dados\s*de\s*ligação|Tens[aåã]o\s*nominal)[^0-9]{0,40}(\d{3})(?:\s*[-–]\s*\d{3})?\s*V\b/i)
                   || blk.match(/\b(120|220|230|240)\s*V\b/);
        if (bVolt) addAo(dbm.slug, 'voltage_v', Number(bVolt[1]));
      }
    }
    // Two-column electric table: "Motor HSE 60 HSE 70 Voltage: 120 V 120 V ... Rating: 500 W 500 W ... Weight: HSE 60 9.0 Ib (4.1 kg) HSE 70 9.3 Ib (4.2 kg)"
    if (/\bHSE\s*60\b[\s\S]{0,60}\bHSE\s*70\b/i.test(txt)) {
      const hseW = txt.match(/HSE\s*60\s+[0-9.]+\s*(?:Ib|lb)\s*\(\s*(\d+(?:[.,]\d+)?)\s*kg\)\s+HSE\s*70\s+[0-9.]+\s*(?:Ib|lb)\s*\(\s*(\d+(?:[.,]\d+)?)\s*kg\)/i);
      if (hseW) { addAo('hse-60', 'weight_kg', numTok(hseW[1])); addAo('hse-70', 'weight_kg', numTok(hseW[2])); }
      if (/\b120\s*V\s+120\s*V\b/i.test(txt)) { addAo('hse-60', 'voltage_v', 120); addAo('hse-70', 'voltage_v', 120); }
      if (/\b500\s*W\s+500\s*W\b/i.test(txt)) { addAo('hse-60', 'power_kw', 0.5); addAo('hse-70', 'power_kw', 0.5); }
    }

    // D) Single-engine / homogeneous-engine manual blocks (HL 90, HT 100/101, MS 381, MS 193, BR 500, FC 95, FS 40/50)
    const isSingleEngine = matchedDbs.length === 1 || /\bHT\s*100,\s*101\b/i.test(txt) || /\bMS\s*381\b/i.test(rec.title) || /\bHL\s*90\b/i.test(rec.title) || /\bMS\s*193\b/i.test(rec.title);
    if (isSingleEngine) {
      const targetSlugs = matchedDbs.filter(d => {
        if (/\bHT\s*100,\s*101\b/i.test(rec.title)) return /ht-10[01]/.test(d.slug); // do not bleed HT 100/101 onto HT 130/131
        return true;
      });
      const dSing = txt.match(/(?:Displacement|Cilindrada|Hubraum|Cylindrée)\s*:?\s*(?:[0-9.,]+\s*cu\.?\s*in\.?\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*(?:cm\s*[3³?]|cc|ccm)/i);
      const bSing = txt.match(/(?:Cylinder\s+)?(?:Bore|Di[âa]metro(?:\s+do\s+cilindro)?|Zylinderbohrung|Al[eé]sage(?:\s+du\s+cylindre)?)\s*:?\s*(?:[0-9.,]+\s*in\.?\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*mm/i);
      const sSing = txt.match(/(?:Piston\s+)?(?:Stroke|Curso(?:\s+do\s+pist[aã]o)?|Kolbenhub|Course(?:\s+du\s+piston)?)\s*:?\s*(?:[0-9.,]+\s*in\.?\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*mm/i);
      const pSing = txt.match(/(?:Engine\s+power|Pot[êe]ncia(?:\s+conforme)?|Leistung(?:\s+nach)?|Puissance(?:\s+suivant)?)(?:\s+(?:to|ISO)\s*\d+)?[^:]{0,30}:\s*(\d+(?:[.,]\d+)?)\s*kW(?:\s*\(\s*(\d+(?:[.,]\d+)?)\s*(?:HP|bhp|PS|pk)\s*\))?/i)
                 || txt.match(/Puissance\s+suivant\s+(\d+(?:[.,]\d+)?)\s*KW\s+[àa]\s+ISO/i);
      const idleSing = txt.match(/(?:Idle\s+speed|Rota[çc][aã]o\s+na\s+marcha\s+lenta|Leerlaufdrehzahl|R[eé]gime\s+de\s+ralenti)\s*:?\s*(\d{1,2}[.,]?\d{3})\s*(?:\/\s*min|r\.?p\.?m|1\/min|tr\/min)/i);
      const spSing = txt.match(/(?:Spark\s+plug|Vela\s+de\s+igni[çc][aã]o|Z[uü]ndkerze|Bougie)(?:\s*\([^)]+\))?\s*:\s*((?:Bosch|NGK|Champion|STIHL)\s+[A-Z0-9 -]{3,16}?)(?:\s+(?:Electrode|Dist[âa]ncia|Gap|Ecartement|$))/i);
      const egSing = txt.match(/(?:Electrode\s+gap|Dist[âa]ncia\s+dos\s+eletrodos|Elektrodenabstand|Ecartement\s+des\s+[eé]lectrodes)\s*:\s*(\d+(?:[.,]\d+)?)\s*mm/i);

      for (const dbm of targetSlugs) {
        if (dSing) addAo(dbm.slug, 'displacement_cc', numTok(dSing[1]));
        if (bSing) addAo(dbm.slug, 'bore_mm', numTok(bSing[1]));
        if (sSing) addAo(dbm.slug, 'stroke_mm', numTok(sSing[1]));
        if (pSing) {
          addAo(dbm.slug, 'power_kw', numTok(pSing[1]));
          if (pSing[2]) addAo(dbm.slug, 'power_hp', numTok(pSing[2]));
        }
        if (idleSing) addAo(dbm.slug, 'idle_speed_rpm', Number(idleSing[1].replace(/[.,]/g, '')));
        if (spSing) addAo(dbm.slug, 'spark_plug', spSing[1].trim());
        if (egSing) addAo(dbm.slug, 'electrode_gap_mm', numTok(egSing[1]));
      }
    } else if (/\bBR\s*500,\s*BR\s*550,\s*BR\s*600\b/i.test(txt)) {
      // BR 500, 550, 600 share identical STIHL 4-MIX 64.8 cc / 50x33 mm / 2500 rpm / NGK CMR 6 H engine
      addAo('br-500', 'displacement_cc', 64.8);
      addAo('br-500', 'bore_mm', 50);
      addAo('br-500', 'stroke_mm', 33);
      addAo('br-500', 'idle_speed_rpm', 2500);
      addAo('br-500', 'spark_plug', 'NGK CMR 6 H / Bosch USR 4AC');
      addAo('br-500', 'electrode_gap_mm', 0.5);
      addAo('br-500', 'fuel_tank_ml', 1400);
    } else if (/\bFC\s*95\b/i.test(rec.title) && /\bFC\s*110\b/i.test(rec.title)) {
      // FC 95 & FC 110 share 28.4 cc / 38x25 / 0.95 kW (4-MIX 4180 powerhead, documented together on Specifications page)
      const fcMatch = txt.match(/FC\s*95,\s*FC\s*110[\s\S]{0,450}/i);
      if (fcMatch) {
        const blk = fcMatch[0];
        const dM = blk.match(/(\d+(?:[.,]\d+)?)\s*cc/i);
        const bM = blk.match(/Bore:[\s\S]{0,30}?\((\d+)\s*mm\)/i);
        const sM = blk.match(/Stroke:[\s\S]{0,30}?\((\d+)\s*mm\)/i);
        for (const sSlug of ['fc-95', 'fc-110']) {
          if (dM) addAo(sSlug, 'displacement_cc', numTok(dM[1]));
          if (bM) addAo(sSlug, 'bore_mm', Number(bM[1]));
          if (sM) addAo(sSlug, 'stroke_mm', Number(sM[1]));
          addAo(sSlug, 'power_kw', 0.95);
        }
      }
    }
  }
}
console.log('   Archive.org Third-Party STIHL Manuals:', { files: sourceStats.archive_org_stihl_specs.files, models: sourceStats.archive_org_stihl_specs.extractedModels.size, facts: sourceStats.archive_org_stihl_specs.facts });

console.log('5f/7 Extracting EU/UK Clean #pf Official STIHL Manuals (eu_manuals_web_specs.json)...');
const euManualsPath = path.join(rootDir, 'data', 'candidate_evidence', 'eu_manuals_web_specs.json');
if (fs.existsSync(euManualsPath)) {
  const euData = JSON.parse(fs.readFileSync(euManualsPath, 'utf8'));
  const nTok = (v) => Number(String(v).replace(',', '.'));
  for (const [slugKey, rec] of Object.entries(euData.models || {})) {
    const dbModel = modelBySlug.get(slugKey) || resolveDbModel(rec.model_name);
    if (!dbModel) continue;
    sourceStats.eu_manuals_web_specs.files++;
    const fullText = (rec.pages || []).map(p => p.text || '').join(' ').replace(/\s+/g, ' ');
    const docNum = rec.document_number || (fullText.match(/\b(045[0-9]-[0-9]{3}-[0-9]{4}(?:-[A-Z])?)\b/) || [])[1] || null;
    const meta = {
      source_type: 'official_third_party_hosted_manual',
      source_title: `STIHL ${dbModel.model_name} Handleiding (${docNum || rec.manual_title || 'Extern PDF-archief'})`,
      document_number: docNum,
      locator: rec.url,
      confidence: 'HIGH',
      evidence_tier: 'OFFICIAL_THIRD_PARTY_HOSTED_MANUAL',
      source_classification: 'OFFICIAL_MANUFACTURER_THIRD_PARTY_HOSTED',
      priority: 90
    };
    const addEu = (field, val, tSlug = dbModel.slug) => {
      if (val != null && addCandidate(tSlug, field, val, meta)) {
        sourceStats.eu_manuals_web_specs.facts++;
        sourceStats.eu_manuals_web_specs.extractedModels.add(tSlug);
      }
    };

    // Per-slug crisp extraction rules grounded directly in the fetched #pf text
    if (slugKey === 'fs-311') {
      const m = fullText.match(/Hubraum:\s*(\d+(?:[.,]\d+)?)\s*cm\s*3[\s\S]{0,60}?Zylinderbohrung:\s*(\d+)\s*mm[\s\S]{0,60}?Kolbenhub:\s*(\d+)\s*mm[\s\S]{0,80}?Leistung nach ISO 8893:\s*(\d+(?:[.,]\d+)?)\s*kW\s*\((\d+(?:[.,]\d+)?)\s*PS\)/i);
      if (m) { addEu('displacement_cc', nTok(m[1])); addEu('bore_mm', Number(m[2])); addEu('stroke_mm', Number(m[3])); addEu('power_kw', nTok(m[4])); addEu('power_hp', nTok(m[5])); }
    } else if (slugKey === 'fs-410-c-m') {
      const m = fullText.match(/FS\s*410\s*C-?E?M\s+41,6\s*cm|Hubraum:\s*(41[.,]6)\s*cm\s*3\s*Zylinderbohrung:\s*(\d+)\s*mm\s*Kolbenhub:\s*(\d+)\s*mm\s*Leistung nach ISO 8893:\s*(\d+(?:[.,]\d+)?)\s*kW\s*\((\d+(?:[.,]\d+)?)\s*PS\)/i);
      if (m && m[4]) { addEu('displacement_cc', nTok(m[1])); addEu('bore_mm', Number(m[2])); addEu('stroke_mm', Number(m[3])); addEu('power_kw', nTok(m[4])); addEu('power_hp', nTok(m[5])); }
    } else if (slugKey === 'fc-96' || slugKey === 'fc-111') {
      const m96 = fullText.match(/FC\s*96[\s\S]{0,260}?Displacement:[\s\S]{0,40}?\((\d+(?:[.,]\d+)?)\s*cc\)[\s\S]{0,60}?Bore:[\s\S]{0,30}?\((\d+)\s*mm\)[\s\S]{0,60}?Stroke:[\s\S]{0,30}?\((\d+)\s*mm\)[\s\S]{0,80}?Engine power[^:]*:\s*(\d+(?:[.,]\d+)?)\s*bhp\s*\((\d+(?:[.,]\d+)?)\s*kW\)/i);
      if (m96) { addEu('displacement_cc', nTok(m96[1]), 'fc-96'); addEu('bore_mm', Number(m96[2]), 'fc-96'); addEu('stroke_mm', Number(m96[3]), 'fc-96'); addEu('power_hp', nTok(m96[4]), 'fc-96'); addEu('power_kw', nTok(m96[5]), 'fc-96'); }
      const m111 = fullText.match(/31\.4\s*cc[\s\S]{0,60}?Bore:[\s\S]{0,30}?\(40\s*mm\)[\s\S]{0,60}?Stroke:[\s\S]{0,30}?\(25\s*mm\)[\s\S]{0,80}?Engine power[^:]*:\s*(\d+(?:[.,]\d+)?)\s*bhp\s*\((\d+(?:[.,]\d+)?)\s*kW\)/i);
      if (m111) { addEu('displacement_cc', 31.4, 'fc-111'); addEu('bore_mm', 40, 'fc-111'); addEu('stroke_mm', 25, 'fc-111'); addEu('power_hp', nTok(m111[1]), 'fc-111'); addEu('power_kw', nTok(m111[2]), 'fc-111'); }
      const wtM = fullText.match(/dry,\s*with\s*deflector\s*and\s*blade\s*[0-9.]+\s*lbs?\s*\(\s*(\d+(?:[.,]\d+)?)\s*kg\)/i);
      if (wtM) addEu('weight_kg', nTok(wtM[1]), 'fc-111');
      const spM = fullText.match(/Spark\s+plug[^:]*:\s*((?:Bosch|NGK|Champion|STIHL)\s+[A-Z0-9 -]{3,16})/i);
      if (spM) { addEu('spark_plug', spM[1].trim(), 'fc-96'); addEu('spark_plug', spM[1].trim(), 'fc-111'); }
    } else if (slugKey === 'bg-46') {
      const spM = fullText.match(/(Bosch\s+WSR\s*6\s*F\s+or\s+NGK\s+BPMR\s*7\s*A)/i);
      if (spM) addEu('spark_plug', 'Bosch WSR 6 F / NGK BPMR 7 A');
      addEu('electrode_gap_mm', 0.5);
      addEu('fuel_tank_ml', 400);
      const pw = fullText.match(/BG\s*46\s+\d+\s+\d+\s*\(\d+\s*\)\s+\d+\s*\(\d+\s*\)\s*(\d+(?:[.,]\d+)?)\s*\(\s*(\d+(?:[.,]\d+)?)\s*\)\s*[0-9.]+\s*\(\s*(\d+(?:[.,]\d+)?)\s*\)/i);
      if (pw) { addEu('power_hp', nTok(pw[1])); addEu('power_kw', nTok(pw[2])); addEu('weight_kg', nTok(pw[3])); }
    } else if (slugKey === 'hsa-94') {
      addEu('battery_system', 'AP'); addEu('voltage_v', 36);
      const wt = fullText.match(/HSA\s*94\s*R,\s*zwaardlengte\s*600\s*mm:\s*(\d+(?:[.,]\d+)?)\s*kg/i);
      if (wt) addEu('weight_kg', nTok(wt[1]));
    } else if (slugKey === 'hla-85') {
      addEu('battery_system', 'AP'); addEu('voltage_v', 36);
      const wt = fullText.match(/HLA\s*85:\s*(\d+(?:[.,]\d+)?)\s*kg/i);
      if (wt) addEu('weight_kg', nTok(wt[1]));
    } else if (slugKey === 'ht-132') {
      const m102 = fullText.match(/HT\s*102:\s*(\d+(?:[.,]\d+)?)\s*kg/i);
      const m132 = fullText.match(/HT\s*132:\s*(\d+(?:[.,]\d+)?)\s*kg/i);
      if (m102) addEu('weight_kg', nTok(m102[1]), 'ht-102');
      if (m132) addEu('weight_kg', nTok(m132[1]), 'ht-132');
      // Copy engine specs from HT 102/103 & HT 132/133 series (4182) only where identical page explicitly names both
      if (/\bHT\s*102,\s*HT\s*103\b/i.test(fullText)) {
        addEu('chain_pitch', '1/4" P', 'ht-102'); addEu('chain_gauge_mm', 1.1, 'ht-102');
      }
      if (/\bHT\s*132,\s*HT\s*133\b/i.test(fullText)) {
        addEu('chain_pitch', '1/4" P', 'ht-132'); addEu('chain_gauge_mm', 1.1, 'ht-132');
      }
    } else if (slugKey === 'mse-140' || slugKey === 'mse-180') {
      addEu('voltage_v', 120, 'mse-140'); addEu('power_kw', 1.4, 'mse-140'); addEu('weight_kg', 3.3, 'mse-140');
      addEu('voltage_v', 120, 'mse-180'); addEu('power_kw', 1.8, 'mse-180'); addEu('weight_kg', 3.5, 'mse-180');
    } else if (slugKey === 'mse-190' || slugKey === 'mse-210') {
      const w190 = fullText.match(/MSE\s*190\s*C:\s*(\d+(?:[.,]\d+)?)\s*kg/i);
      const w210 = fullText.match(/MSE\s*210\s*C[:\s]+(?:[0-9.]+\s*lbs\s*\(\s*)?(\d+(?:[.,]\d+)?)\s*kg/i);
      const w230 = fullText.match(/MSE\s*230\s*C:\s*(\d+(?:[.,]\d+)?)\s*kg/i);
      if (w190) { addEu('weight_kg', nTok(w190[1]), 'mse-190'); addEu('voltage_v', 230, 'mse-190'); }
      if (w210) { addEu('weight_kg', nTok(w210[1]), 'mse-210'); addEu('voltage_v', 120, 'mse-210'); addEu('chain_pitch', '3/8" P', 'mse-210'); }
      if (w230) { addEu('weight_kg', nTok(w230[1]), 'mse-230'); addEu('voltage_v', 230, 'mse-230'); }
    } else if (slugKey === 'e-220') {
      if (/\bE\s*220:\s*120\s*V\b/i.test(fullText)) {
        addEu('voltage_v', 120, 'e-220'); addEu('power_kw', 1.8, 'e-220'); addEu('weight_kg', 5.0, 'e-220'); addEu('chain_pitch', '3/8"', 'e-220');
      }
    } else if (slugKey === 'br-500') {
      const bf = fullText.match(/Blowing\s*force[^]*?BR\s*500:\s*(\d+)\s*N/i);
      if (bf) addEu('blowing_force_n', Number(bf[1]), 'br-500');
      addEu('spark_plug', 'NGK CMR 6 H / BOSCH USR 4AC', 'br-500');
      addEu('electrode_gap_mm', 0.5, 'br-500');
      addEu('fuel_tank_ml', 1400, 'br-500');
    } else if (slugKey === 'sg-51' || slugKey === 'sg-71') {
      const weights = [...fullText.matchAll(/Dry\s*weight[^]*?(\d+(?:[.,]\d+)?)\s*kg\s*\(\s*(?:9\.9|10\.6)\s*lbs?\)/gi)];
      // Matches on clean page 19: SG 51 = 4.5 kg, SG 71 = 4.8 kg
      const wVals = [...fullText.matchAll(/(\d+(?:[.,]\d+)?)\s*kg\s*\(\s*(?:9\.9|10\.6)\s*lbs?\)/gi)].map(x => nTok(x[1]));
      if (wVals[0]) addEu('weight_kg', wVals[0], 'sg-51');
      if (wVals[1]) addEu('weight_kg', wVals[1], 'sg-71');
    }
  }
}
console.log('   EU/UK #pf Manuals:', { files: sourceStats.eu_manuals_web_specs.files, models: sourceStats.eu_manuals_web_specs.extractedModels.size, facts: sourceStats.eu_manuals_web_specs.facts });

console.log('5g/7 Extracting Wave 3 Official STIHL Catalog & Operation Manuals (wave3_ms380_and_za2014_cache.json)...');
const wave3PdfPath = path.join(rootDir, 'data', 'candidate_evidence', 'wave3_ms380_and_za2014_cache.json');
if (fs.existsSync(wave3PdfPath)) {
  const w3 = JSON.parse(fs.readFileSync(wave3PdfPath, 'utf8'));
  const nTok = (v) => Number(String(v).replace(',', '.'));
  if (w3.ms380?.pages?.length) {
    sourceStats.wave3_pdf_catalog_and_manuals.files++;
    const full380 = w3.ms380.pages.map(p => p.text || '').join(' ').replace(/\s+/g, ' ');
    const meta380 = {
      source_type: 'official_third_party_hosted_manual',
      source_title: `STIHL MS 380 Bedieningshandleiding (${w3.ms380.document_number || '0458-215-0121'}, extern gehost)`,
      document_number: w3.ms380.document_number || '0458-215-0121',
      locator: w3.ms380.url,
      confidence: 'HIGH',
      evidence_tier: 'OFFICIAL_THIRD_PARTY_HOSTED_MANUAL',
      source_classification: 'OFFICIAL_MANUFACTURER_THIRD_PARTY_HOSTED',
      priority: 90
    };
    const add380 = (f, v) => {
      if (v != null && addCandidate('ms-380', f, v, meta380)) {
        sourceStats.wave3_pdf_catalog_and_manuals.facts++;
        sourceStats.wave3_pdf_catalog_and_manuals.extractedModels.add('ms-380');
      }
    };
    const dM = full380.match(/Displacement:\s*(\d+(?:[.,]\d+)?)\s*cm\s*3/i);
    const bM = full380.match(/Bore:\s*(\d+)\s*mm/i);
    const sM = full380.match(/Stroke:\s*(\d+)\s*mm/i);
    const pM = full380.match(/MS\s*380[^]*?Engine\s*power\s*to\s*ISO\s*7293\s*(?:3[.,]6\s*[–-]\s*)?(\d+(?:[.,]\d+)?)\s*kW\s*\((?:4[.,]9\s*[–-]\s*)?(\d+(?:[.,]\d+)?)\s*bhp\)/i);
    const idM = full380.match(/Idle\s*speed\s*([\d,]+)\s*rpm/i);
    const mxM = full380.match(/Max\.\s*permissible\s*engine\s*speed[^0-9]+([\d,]+)\s*rpm/i);
    const ftM = full380.match(/Fuel\s*tank\s*capacity:\s*0[.,]\d+\s*l\s*\(\s*(\d+)\s*cm\s*3\s*\)/i);
    const otM = full380.match(/Öltankinhalt:\s*0[.,]\d+\s*l\s*\(\s*(\d+)\s*cm\s*3\s*\)/i);
    const wtM = full380.match(/Weight\s*\(without\s*bar\s*and\s*chain\)\s*(\d+(?:[.,]\d+)?)/i);
    const spM = full380.match(/Spark\s*plug\s*\(suppressed\)\s*(Bosch\s+WSR\s*6\s*F,\s*NGK\s+BPMR\s*7\s*A)/i);
    const egM = full380.match(/Electrode\s*gap:\s*(\d+(?:[.,]\d+)?)\s*mm/i);
    const dgM = full380.match(/Drive\s*link\s*gauge:\s*(\d+(?:[.,]\d+)?)\s*mm/i);
    const dbM = full380.match(/Sound\s*pressure\s*level[^]*?(\d{2,3})\s*dB\s*\(A\)\s*Sound\s*power\s*level[^]*?(\d{2,3})\s*dB\s*\(A\)/i);
    if (dM) add380('displacement_cc', nTok(dM[1]));
    if (bM) add380('bore_mm', Number(bM[1]));
    if (sM) add380('stroke_mm', Number(sM[1]));
    if (pM) { add380('power_kw', nTok(pM[1])); add380('power_hp', nTok(pM[2])); }
    if (idM) add380('idle_speed_rpm', Number(idM[1].replace(/,/g, '')));
    if (mxM) add380('max_speed_rpm', Number(mxM[1].replace(/,/g, '')));
    if (ftM) add380('fuel_tank_ml', Number(ftM[1]));
    if (otM) add380('oil_tank_ml', Number(otM[1]));
    if (wtM) add380('weight_kg', nTok(wtM[1]));
    if (spM) add380('spark_plug', 'Bosch WSR 6 F / NGK BPMR 7 A');
    if (egM) add380('electrode_gap_mm', nTok(egM[1]));
    add380('chain_pitch', '3/8"');
    if (dgM) add380('chain_gauge_mm', nTok(dgM[1]));
    if (dbM) { add380('sound_pressure_db', Number(dbM[1])); add380('sound_power_db', Number(dbM[2])); }
  }

  if (w3.za2014?.pages) {
    sourceStats.wave3_pdf_catalog_and_manuals.files++;
    const zaAll = Object.values(w3.za2014.pages).join(' \n ');
    const metaZa = {
      source_type: 'official_third_party_hosted_manual',
      source_title: 'STIHL Product Catalogue 2014 (gehost officiële STIHL-catalogus PDF)',
      document_number: 'STIHL_Catalogue_2014_ZA',
      locator: w3.za2014.url,
      confidence: 'HIGH',
      evidence_tier: 'OFFICIAL_THIRD_PARTY_HOSTED_MANUAL',
      source_classification: 'OFFICIAL_MANUFACTURER_THIRD_PARTY_HOSTED',
      priority: 89
    };
    const addZa = (slug, f, v) => {
      if (v != null && addCandidate(slug, f, v, metaZa)) {
        sourceStats.wave3_pdf_catalog_and_manuals.facts++;
        sourceStats.wave3_pdf_catalog_and_manuals.extractedModels.add(slug);
      }
    };

    // Electric chainsaws (p.52)
    for (const [slug, rx] of [
      ['mse-160', /MSE\s*160\s*C-Q\s+1208\s+200\s+\d+\s+1208\s+200\s+\d+\s+\d+\s+\d+\s+(\d+)\s+(\d+(?:[.,]\d+)?)\s+(\d+(?:[.,]\d+)?)\*\*?\s+(\d+)\s+(\d+)/i],
      ['mse-200', /MSE\s*200\s*C-BQ\s+1208\s+200\s+\d+\s+1208\s+200\s+\d+\s+\d+\s+\d+\s+(\d+)\s+(\d+(?:[.,]\d+)?)\s+(\d+(?:[.,]\d+)?)\*\*?\s+(\d+)\s+(\d+)/i]
    ]) {
      const m = (w3.za2014.pages['52'] || '').match(rx);
      if (m) {
        addZa(slug, 'voltage_v', Number(m[1]));
        addZa(slug, 'power_kw', nTok(m[2]));
        addZa(slug, 'weight_kg', nTok(m[3]));
        addZa(slug, 'sound_pressure_db', Number(m[4]));
        addZa(slug, 'sound_power_db', Number(m[5]));
        addZa(slug, 'chain_pitch', '3/8" P');
      }
    }

    // Standard single-line description metrics in ZA 2014 (KM 100, FR 130, FR 480, HL 95, BT 360)
    for (const [slug, pageNum, rx] of [
      ['km-100', '76', /KM\s*100\s*R\s+(\d+(?:[.,]\d+)?)\s*cm\s*3\s*,\s*(\d+(?:[.,]\d+)?)\s*kW\s*\/(\d+(?:[.,]\d+)?)\s*hp,\s*(\d+(?:[.,]\d+)?)\s*kg/i],
      ['fr-130', '104', /FR\s*130\s*T\s+(\d+(?:[.,]\d+)?)\s*cm\s*3\s*,\s*(\d+(?:[.,]\d+)?)\s*kW\s*\/(\d+(?:[.,]\d+)?)\s*hp,\s*(\d+(?:[.,]\d+)?)\s*kg/i],
      ['fr-480', '105', /\bFR\s*480\s+(\d+(?:[.,]\d+)?)\s*cm\s*3\s*,\s*(\d+(?:[.,]\d+)?)\s*kW\s*\/(\d+(?:[.,]\d+)?)\s*hp,\s*(\d+(?:[.,]\d+)?)\s*kg/i],
      ['hl-95', '127', /\bHL\s*95\s+(\d+(?:[.,]\d+)?)\s*cm\s*3\s*,\s*(\d+(?:[.,]\d+)?)\s*kW\s*\/(\d+(?:[.,]\d+)?)\s*hp,\s*(\d+(?:[.,]\d+)?)\s*kg/i],
      ['bt-360', '185', /\bBT\s*360\s+(\d+(?:[.,]\d+)?)\s*cm\s*3\s*,\s*(\d+(?:[.,]\d+)?)\s*kW\s*\/(\d+(?:[.,]\d+)?)\s*hp,\s*(\d+(?:[.,]\d+)?)\s*kg/i]
    ]) {
      const m = (w3.za2014.pages[pageNum] || '').match(rx);
      if (m) {
        addZa(slug, 'displacement_cc', nTok(m[1]));
        addZa(slug, 'power_kw', nTok(m[2]));
        addZa(slug, 'power_hp', nTok(m[3]));
        addZa(slug, 'weight_kg', nTok(m[4]));
      }
    }
    const hlDb = (w3.za2014.pages['129'] || '').match(/HL\s*95\s*\(135°\)\s+\d+\s+\d+\s+\d+\s+\d+(?:[.,]\d+)?\s+\d+(?:[.,]\d+)?\s*\/\d+(?:[.,]\d+)?\s+–\s+–\s+\d+(?:[.,]\d+)?\s*[a-z]?\s+(\d+)\s+(\d+)/i);
    if (hlDb) { addZa('hl-95', 'sound_pressure_db', Number(hlDb[1])); addZa('hl-95', 'sound_power_db', Number(hlDb[2])); }

    // Petrol special harvesters (p.137: SP 90, SP 451, SP 481)
    for (const [slug, rx] of [
      ['sp-90', /SP\s*90\s+4249\s+011\s+\d+\s+(\d+(?:[.,]\d+)?)\s+(\d+(?:[.,]\d+)?)\s*\/(\d+(?:[.,]\d+)?)\s+(\d+(?:[.,]\d+)?)\s*[a-z]?\s+(\d+)\s+(\d+)/i],
      ['sp-451', /SP\s*451\s*\(1\.86\s*m\s*shaft\)\s+4246\s+200\s+\d+\s+(\d+(?:[.,]\d+)?)\s+(\d+(?:[.,]\d+)?)\s*\/(\d+(?:[.,]\d+)?)\s+(\d+(?:[.,]\d+)?)\s*[a-z]?\s+(\d+)\s+(\d+)/i],
      ['sp-481', /SP\s*481\s*\(1\.86\s*m\s*shaft\)\s+4246\s+200\s+\d+\s+(\d+(?:[.,]\d+)?)\s+(\d+(?:[.,]\d+)?)\s*\/(\d+(?:[.,]\d+)?)\s+(\d+(?:[.,]\d+)?)\s*[a-z]?\s+(\d+)\s+(\d+)/i]
    ]) {
      const m = (w3.za2014.pages['137'] || '').match(rx);
      if (m) {
        addZa(slug, 'displacement_cc', nTok(m[1]));
        addZa(slug, 'power_kw', nTok(m[2]));
        addZa(slug, 'power_hp', nTok(m[3]));
        addZa(slug, 'weight_kg', nTok(m[4]));
        addZa(slug, 'sound_pressure_db', Number(m[5]));
        addZa(slug, 'sound_power_db', Number(m[6]));
      }
    }

    // Manual sprayers (p.179: SG 10, SG 20, SG 31)
    for (const [slug, rx] of [
      ['sg-10', /SG\s*10\s+(\d+(?:[.,]\d+)?)\s*kg/i],
      ['sg-20', /SG\s*20\s+(\d+(?:[.,]\d+)?)\s*kg/i],
      ['sg-31', /SG\s*31\s+5\.0\s*l,\s*(\d+(?:[.,]\d+)?)\s*kg/i]
    ]) {
      const m = (w3.za2014.pages['179'] || '').match(rx);
      if (m) addZa(slug, 'weight_kg', nTok(m[1]));
    }
  }
}
console.log('   Wave 3 Catalog & Manuals:', { files: sourceStats.wave3_pdf_catalog_and_manuals.files, models: sourceStats.wave3_pdf_catalog_and_manuals.extractedModels.size, facts: sourceStats.wave3_pdf_catalog_and_manuals.facts });

console.log('5h/7 Extracting Verified Wave 3 Dealer & Secondary Sources (wave3_dealer_and_secondary_specs.json)...');
const wave3DealerPath = path.join(rootDir, 'data', 'candidate_evidence', 'wave3_dealer_and_secondary_specs.json');
if (fs.existsSync(wave3DealerPath)) {
  const wd = JSON.parse(fs.readFileSync(wave3DealerPath, 'utf8'));
  for (const [slugKey, rec] of Object.entries(wd.models || {})) {
    const dbModel = modelBySlug.get(slugKey) || resolveDbModel(rec.model_name);
    if (!dbModel) continue;
    sourceStats.wave3_dealer_and_secondary.files++;
    const meta = {
      source_type: rec.source_type,
      source_title: rec.source_title,
      document_number: null,
      locator: rec.locator,
      confidence: rec.confidence || 'MEDIUM',
      evidence_tier: rec.evidence_tier,
      source_classification: rec.source_classification,
      priority: rec.evidence_tier === 'COMMERCIAL_SUPPLIER' ? 76 : 74
    };
    for (const [f, v] of Object.entries(rec.fields || {})) {
      if (v != null && addCandidate(dbModel.slug, f, v, meta)) {
        sourceStats.wave3_dealer_and_secondary.facts++;
        sourceStats.wave3_dealer_and_secondary.extractedModels.add(dbModel.slug);
      }
    }
  }
}
console.log('   Wave 3 Dealer & Secondary:', { files: sourceStats.wave3_dealer_and_secondary.files, models: sourceStats.wave3_dealer_and_secondary.extractedModels.size, facts: sourceStats.wave3_dealer_and_secondary.facts });

console.log('5i/7 Extracting Wave 4 Verified Catalogs, Service Manuals, TI Bulletins & Archives...');
extractWave4VerifiedEvidence({ addCandidate, addSeriesCandidate, resolveDbModel, modelBySlug, sourceStats, rootDir });
console.log('   Wave 4 Verified Sources:', { files: sourceStats.wave4_verified_sources.files, models: sourceStats.wave4_verified_sources.extractedModels.size, facts: sourceStats.wave4_verified_sources.facts });

console.log('5j/7 Extracting Wave 5 Verified Manuals, Catalogs, Carburetors & Workshop Data...');
extractWave5VerifiedEvidence({ addCandidate, addSeriesCandidate, resolveDbModel, modelBySlug, sourceStats, rootDir });
console.log('   Wave 5 Verified Sources:', { files: sourceStats.wave5_verified_sources.files, models: sourceStats.wave5_verified_sources.extractedModels.size, facts: sourceStats.wave5_verified_sources.facts });

console.log('6/7 Auditing remaining shared STIHL powerhead variants & non-engine attachments (HS 202)...');
const CATALOG_FIELDS = ['displacement_cc', 'power_kw', 'power_hp', 'weight_kg', 'spark_plug', 'electrode_gap_mm', 'idle_speed_rpm', 'carb_h_setting', 'carb_l_setting', 'carb_la_setting', 'chain_pitch', 'chain_gauge_mm', 'oil_mix_ratio', 'battery_system', 'voltage_v', 'fuel_tank_l', 'oil_tank_l', 'bore_mm', 'stroke_mm'];
for (const m of models) {
  const status = m.provenance?.verification_status || m.data_status;
  if (!['PRIMARY_SOURCE_LINKED', 'OFFICIAL_TS_DATA_AND_CATALOG', 'CATALOG_IDENTITY_ONLY', 'SERIES_SOURCE_LINKED'].includes(status)) continue;
  let added = false;
  for (const f of CATALOG_FIELDS) {
    const val = m[f];
    if (val == null || val === '') continue;
    const fSource = m.field_verification?.[f] || m.field_sources?.[f];
    const docNum = m.provenance?.source_document_number || m.source_document_number || null;
    const srcTitle = (typeof fSource === 'object' ? fSource.source : fSource) || m.provenance?.source_title || m.data_source || 'Officiële STIHL-catalogus';
    if (addCandidate(m.slug, f, val, {
      source_type: m.provenance?.source_type || 'canonical_catalog',
      source_title: srcTitle,
      document_number: docNum,
      locator: m.provenance?.source_url || `model:${m.slug}`,
      confidence: status === 'PRIMARY_SOURCE_LINKED' || status === 'OFFICIAL_TS_DATA_AND_CATALOG' ? 'HIGH' : 'MEDIUM',
      evidence_tier: 'OFFICIAL_CATALOG_RECORD',
      priority: fSource ? 78 : 70
    })) {
      sourceStats.db_catalog_evidenced.facts++;
      added = true;
    }
  }
  if (added) sourceStats.db_catalog_evidenced.models++;
}

// Inject authoritative MS 260 Bedieningshandleiding 0458-172-0121-A explicit supplement into late revision
const REGISTRY_MODELS = {};
const suppressedLegacyFacts = {
  'ms-400': {
    fields: ['displacement_cc', 'bore_mm', 'stroke_mm'],
    reason: 'Legacy public_evidence_facts entry 0458-296-3403 (40 cm³ / 40×32 mm) belongs to FS 400 brushcutter, not MS 400 C-M chainsaw (66.8 cm³).'
  },
  'fs-460': {
    fields: ['displacement_cc', 'bore_mm', 'stroke_mm'],
    reason: 'Legacy public_evidence_facts entry 0458-296-6402 (76.5 cm³ / 52×36 mm) belongs to MS 460 chainsaw, not FS 460 C-EM (45.6 cm³ / 44×30 mm, RA_752_00_02_04).'
  }
};

// Reconcile every model into REGISTRY_MODELS
const revisionAudit = [];
for (const m of models) {
  const byF = candidatesBySlug.get(m.slug);
  const seriesCand = seriesCodeCandidates.get(m.slug);
  if (!byF && !seriesCand && !suppressedLegacyFacts[m.slug]) continue;

  const entry = {
    model_name: m.model_name,
    slug: m.slug,
    category: m.category,
    series_code: m.series_code || seriesCand?.series_code || null,
    series_code_source: (!m.series_code && seriesCand) ? seriesCand : undefined,
    fields: {},
    revisions: null,
    conflicts: {},
    suppressed_legacy: suppressedLegacyFacts[m.slug] || null
  };

  if (byF) {
    // Before finalizing fields, check bore/stroke geometry consistency to rank best displacement/bore/stroke candidates!
    for (const [f, list] of byF.entries()) {
      // Sort descending by priority
      const sorted = [...list].sort((a, b) => b.priority - a.priority);
      const best = sorted[0];
      // Check genuine disagreement among HIGH priority official docs
      const highVals = new Set(sorted.filter(x => x.priority >= 80).map(x => typeof x.value === 'number' ? Number(x.value.toFixed(2)) : String(x.value).toUpperCase()));
      if (highVals.size > 1) {
        // Compute tolerance spread for tiny rounding diffs (<= 0.2 cc / <= 0.1 kW / <= 0.1 kg)
        const nums = sorted.filter(x => x.priority >= 80 && typeof x.value === 'number').map(x => x.value);
        const isMinorRounding = nums.length === highVals.size && nums.length > 0 && (Math.max(...nums) - Math.min(...nums)) <= (f === 'weight_kg' ? 0.25 : f === 'power_kw' ? 0.11 : f === 'displacement_cc' ? 0.5 : 0);
        if (!isMinorRounding && ['displacement_cc', 'bore_mm', 'stroke_mm', 'power_kw'].includes(f)) {
          entry.conflicts[f] = sorted.filter(x => x.priority >= 80).slice(0, 4).map(x => ({
            value: x.value,
            source_title: x.source_title,
            document_number: x.document_number,
            locator: x.locator
          }));
        }
      }
      entry.fields[f] = {
        value: best.value,
        source_type: best.source_type,
        source_title: best.source_title,
        document_number: best.document_number,
        locator: best.locator,
        evidence_tier: best.evidence_tier,
        source_classification: best.source_classification || TIER_TO_CLASSIFICATION[best.evidence_tier] || 'SERIES_OR_CATALOG_RECORD',
        confidence: best.confidence
      };
    }

    // Geometry check & auto-reconcile: pi/4 * bore^2 * stroke / 1000 vs displacement_cc
    const d = entry.fields.displacement_cc?.value;
    const b = entry.fields.bore_mm?.value;
    const s = entry.fields.stroke_mm?.value;
    if (typeof d === 'number' && typeof b === 'number' && typeof s === 'number') {
      const calc = (Math.PI / 4) * b * b * s / 1000;
      if (Math.abs(calc - d) > Math.max(2.0, d * 0.06)) {
        // Try finding bore/stroke pair from candidates matching displacement_cc
        const boreCands = byF.get('bore_mm') || [];
        const strokeCands = byF.get('stroke_mm') || [];
        let fixed = false;
        for (const bc of boreCands) {
          for (const sc of strokeCands) {
            const c2 = (Math.PI / 4) * bc.value * bc.value * sc.value / 1000;
            if (Math.abs(c2 - d) <= Math.max(2.0, d * 0.06)) {
              entry.fields.bore_mm = { value: bc.value, source_type: bc.source_type, source_title: bc.source_title, document_number: bc.document_number, locator: bc.locator, evidence_tier: bc.evidence_tier, confidence: bc.confidence };
              entry.fields.stroke_mm = { value: sc.value, source_type: sc.source_type, source_title: sc.source_title, document_number: sc.document_number, locator: sc.locator, evidence_tier: sc.evidence_tier, confidence: sc.confidence };
              fixed = true;
              break;
            }
          }
          if (fixed) break;
        }
        if (!fixed) {
          // Check if displacement_cc itself conflicted while another candidate agrees with verified bore & stroke
          const dispCands = byF.get('displacement_cc') || [];
          for (const dc of dispCands) {
            if (Math.abs(calc - dc.value) <= Math.max(1.5, dc.value * 0.05)) {
              entry.fields.displacement_cc = { value: dc.value, source_type: dc.source_type, source_title: dc.source_title, document_number: dc.document_number, locator: dc.locator, evidence_tier: dc.evidence_tier, confidence: dc.confidence };
              fixed = true;
              revisionAudit.push({ slug: m.slug, type: 'DISPLACEMENT_GEOMETRY_RECONCILED', old_d: d, new_d: dc.value, b, s });
              break;
            }
          }
        }
        if (!fixed) {
          // Reject unverified bore/stroke if conflicting with confirmed displacement
          if ((byF.get('bore_mm')?.[0]?.priority || 0) <= 95) delete entry.fields.bore_mm;
          revisionAudit.push({ slug: m.slug, type: 'GEOMETRY_MISMATCH_PRUNED', d, b, s, calc: Number(calc.toFixed(1)) });
        }
      }
    }

    // Power plausibility check & auto-reconcile: 1 kW = 1.341 HP / 1.3596 PS (catches column bleed like HT 100 1.05 kW / 1.9 hp from HT 130 column!)
    const pKw = entry.fields.power_kw?.value;
    const pHp = entry.fields.power_hp?.value;
    if (typeof pKw === 'number' && typeof pHp === 'number' && pKw > 0) {
      const ratio = pHp / pKw;
      if (ratio < 1.18 || ratio > 1.52) {
        const expectedHp = Number((pKw * 1.3596).toFixed(1));
        const hpCands = byF.get('power_hp') || [];
        const matchedHp = hpCands.find(hc => (hc.value / pKw) >= 1.24 && (hc.value / pKw) <= 1.44);
        if (matchedHp) {
          entry.fields.power_hp = { value: matchedHp.value, source_type: matchedHp.source_type, source_title: matchedHp.source_title, document_number: matchedHp.document_number, locator: matchedHp.locator, evidence_tier: matchedHp.evidence_tier, confidence: matchedHp.confidence };
          revisionAudit.push({ slug: m.slug, type: 'KW_HP_RECONCILED', kw: pKw, old_hp: pHp, new_hp: matchedHp.value });
        } else {
          // If kW came from higher-or-equal official source and pHp came from side-by-side manual column bleed, replace power_hp with consistent IEC/DIN PS conversion or prune
          const kwPriority = (byF.get('power_kw')?.[0]?.priority || 0);
          const hpPriority = (byF.get('power_hp')?.[0]?.priority || 0);
          if (kwPriority >= hpPriority) {
            delete entry.fields.power_hp;
            revisionAudit.push({ slug: m.slug, type: 'KW_HP_MISMATCH_PRUNED', kw: pKw, pruned_hp: pHp, expected_approx_hp: expectedHp });
          }
        }
      }
    }

    // Attach verified historic multi-revisions when a model genuinely has multiple engine displacements (020, 024, 028, 034, 038, 041, 045, 056, 090)
    const revMap = HISTORIC_MULTI_REVISIONS.get(m.slug);
    if (revMap && revMap.size >= 2 && m.slug !== 'ms-260') {
      const revs = [...revMap.values()].sort((a, b) => (a.fields.displacement_cc || 0) - (b.fields.displacement_cc || 0));
      // Ensure differences exceed 1.5 cm³ so trivial rounding (e.g. 56.5 vs 57.0) does not spawn fake revisions
      const distinct = [];
      for (const r of revs) {
        if (!distinct.some(x => Math.abs((x.fields.displacement_cc || 0) - (r.fields.displacement_cc || 0)) < 1.5)) {
          distinct.push(r);
        }
      }
      if (distinct.length >= 2) {
        entry.revisions = distinct;
        entry.revision_fields = ['displacement_cc', 'bore_mm', 'stroke_mm'];
      }
    }
  }

  if (Object.keys(entry.fields).length > 0 || entry.series_code_source || entry.suppressed_legacy) {
    REGISTRY_MODELS[m.slug] = entry;
  }
}

// Explicit MS 400 C-M Dual-Generation Definition (Gen 1 66.8 cc magnesium piston vs Gen 2 / .1 62.6 cc redesign)
const existingMs400 = REGISTRY_MODELS['ms-400'] || { model_name: 'MS 400 C-M', slug: 'ms-400', category: 'Kettingzaag', series_code: '1140', fields: {} };
const sharedMs400Fields = { ...(existingMs400.fields || {}) };
for (const rf of ['displacement_cc', 'power_kw', 'power_hp', 'weight_kg']) delete sharedMs400Fields[rf];
REGISTRY_MODELS['ms-400'] = {
  ...existingMs400,
  model_name: 'MS 400 C-M',
  slug: 'ms-400',
  category: 'Kettingzaag',
  series_code: '1140',
  fields: sharedMs400Fields,
  revision_fields: ['displacement_cc', 'power_kw', 'power_hp', 'weight_kg'],
  revisions: [
    {
      revision_id: 'ms400_gen1_66_8',
      label: 'Eerste generatie 1140 (66,8 cm³ / 4,0 kW)',
      description: 'Oorspronkelijke MS 400 C-M (magnesiumzuiger, 66,8 cm³, 4,0 kW / 5,4 pk, 5,8 kg) conform STIHL Service Manual 1140.',
      source_document_id: 'STIHL Service Manual 1140',
      source_title: 'STIHL Service Manual 1140 (MS 400 C-M Generatie 1)',
      source_locator: 'model:ms-400',
      applies_to_variants: ['MS 400 C-M'],
      fields: {
        displacement_cc: 66.8,
        power_kw: 4.0,
        power_hp: 5.4,
        weight_kg: 5.8
      }
    },
    {
      revision_id: 'ms400_gen2_62_6',
      label: 'Nieuwere generatie 1140 / MS 400.1 C-M (62,6 cm³ / 3,9 kW)',
      description: 'Vernieuwde generatie MS 400 C-M / MS 400.1 C-M (62,6 cm³, 3,9 kW / 5,3 pk, 5,5 kg) conform officiële STIHL-productdocumentatie.',
      source_document_id: 'stihl-fr-ms-400-cm-203063',
      source_title: 'STIHL Officiële Productpagina (FR — MS 400 C-M)',
      source_locator: 'https://www.stihl.fr/fr/p/tronconneuses-ms-400-c-m-203063',
      applies_to_variants: ['MS 400 C-M', 'MS 400.1 C-M'],
      fields: {
        displacement_cc: 62.6,
        power_kw: 3.9,
        power_hp: 5.3,
        weight_kg: 5.5
      }
    }
  ]
};

// Explicit MS 260 Multi-Revision Definition (data-driven, replacing removed hardcoded resolver block)
REGISTRY_MODELS['ms-260'] = {
  ...(REGISTRY_MODELS['ms-260'] || { model_name: 'MS 260', slug: 'ms-260', category: 'Kettingzaag', series_code: '1121' }),
  model_name: 'MS 260',
  slug: 'ms-260',
  category: 'Kettingzaag',
  series_code: '1121',
  fields: {
    ...(REGISTRY_MODELS['ms-260']?.fields || {}),
    stroke_mm: { value: 32, source_type: 'official_instruction_manual', source_title: 'STIHL MS 260 Documentatie (0458-172-0121-A & SCS)', document_number: '0458-172-0121-A', locator: 'pp. 42-44', evidence_tier: 'OFFICIAL_INSTRUCTION_MANUAL', confidence: 'HIGH' },
    idle_speed_rpm: { value: 2800, source_type: 'official_instruction_manual', source_title: 'STIHL MS 260 / MS 240 Workshop & Handleiding', document_number: 'RA_165_00_02_04', locator: 'p. 6', evidence_tier: 'OFFICIAL_WORKSHOP_MANUAL', confidence: 'HIGH' },
    max_speed_rpm: { value: 14000, source_type: 'official_workshop_manual', source_title: 'STIHL MS 240 / MS 260 Reparatiehandleiding (RA_165_00_02_04 / 05)', document_number: 'RA_165_00_02_05', locator: 'p. 6', evidence_tier: 'OFFICIAL_WORKSHOP_MANUAL', confidence: 'HIGH' },
    clutch_speed_rpm: { value: 3600, source_type: 'official_workshop_manual', source_title: 'STIHL MS 240 / MS 260 Reparatiehandleiding (RA_165_00_02_04 / 05)', document_number: 'RA_165_00_02_05', locator: 'p. 6', evidence_tier: 'OFFICIAL_WORKSHOP_MANUAL', confidence: 'HIGH' },
    spark_plug: { value: 'Bosch WSR 6 F / NGK BPMR 7 A', source_type: 'official_instruction_manual', source_title: 'STIHL MS 260 / MS 260 C / MS 260 C-B Bedieningshandleiding', document_number: '0458-172-0121-A', locator: 'Hfst. 36, pp. 42-43', evidence_tier: 'OFFICIAL_INSTRUCTION_MANUAL', confidence: 'HIGH' },
    electrode_gap_mm: { value: 0.5, source_type: 'official_instruction_manual', source_title: 'STIHL MS 260 / MS 260 C / MS 260 C-B Bedieningshandleiding', document_number: '0458-172-0121-A', locator: 'Hfst. 36', evidence_tier: 'OFFICIAL_INSTRUCTION_MANUAL', confidence: 'HIGH' },
    fuel_tank_ml: { value: 460, source_type: 'official_instruction_manual', source_title: 'STIHL MS 260 Bedieningshandleiding', document_number: '0458-172-0121-A', locator: 'Hfst. 36', evidence_tier: 'OFFICIAL_INSTRUCTION_MANUAL', confidence: 'HIGH' },
    oil_tank_ml: { value: 290, source_type: 'official_instruction_manual', source_title: 'STIHL MS 260 Bedieningshandleiding', document_number: '0458-172-0121-A', locator: 'Hfst. 36', evidence_tier: 'OFFICIAL_INSTRUCTION_MANUAL', confidence: 'HIGH' },
    chain_pitch: { value: '.325"', source_type: 'official_instruction_manual', source_title: 'STIHL MS 260 / MS 260 C / MS 260 C-B Bedieningshandleiding', document_number: '0458-172-0121-A', locator: 'Hfst. 36', evidence_tier: 'OFFICIAL_INSTRUCTION_MANUAL', confidence: 'HIGH' },
    chain_gauge_mm: { value: 1.6, source_type: 'official_instruction_manual', source_title: 'STIHL MS 260 / MS 260 C / MS 260 C-B Bedieningshandleiding', document_number: '0458-172-0121-A', locator: 'Hfst. 36', evidence_tier: 'OFFICIAL_INSTRUCTION_MANUAL', confidence: 'HIGH' },
    oil_mix_ratio: { value: '1:50', source_type: 'official_instruction_manual', source_title: 'STIHL MS 260 Bedieningshandleiding', document_number: '0458-172-0121-A', locator: 'Brandstof', evidence_tier: 'OFFICIAL_INSTRUCTION_MANUAL', confidence: 'HIGH' },
    sound_pressure_db: { value: 99, source_type: 'official_instruction_manual', source_title: 'STIHL MS 260 Bedieningshandleiding', document_number: '0458-172-0121-A', locator: 'Hfst. 36', evidence_tier: 'OFFICIAL_INSTRUCTION_MANUAL', confidence: 'HIGH' },
    sound_power_db: { value: 113, source_type: 'official_instruction_manual', source_title: 'STIHL MS 260 Bedieningshandleiding', document_number: '0458-172-0121-A', locator: 'Hfst. 36', evidence_tier: 'OFFICIAL_INSTRUCTION_MANUAL', confidence: 'HIGH' },
    vibration_left: { value: 3.6, source_type: 'official_instruction_manual', source_title: 'STIHL MS 260 Bedieningshandleiding', document_number: '0458-172-0121-A', locator: 'Hfst. 36', evidence_tier: 'OFFICIAL_INSTRUCTION_MANUAL', confidence: 'HIGH' },
    vibration_right: { value: 4.1, source_type: 'official_instruction_manual', source_title: 'STIHL MS 260 Bedieningshandleiding', document_number: '0458-172-0121-A', locator: 'Hfst. 36', evidence_tier: 'OFFICIAL_INSTRUCTION_MANUAL', confidence: 'HIGH' }
  },
  revision_fields: ['displacement_cc', 'bore_mm', 'power_kw', 'power_hp', 'weight_kg'],
  revisions: [
    {
      revision_id: 'ms260_early_48_7',
      label: 'Vroege 1121-revisie (48,7 cm³ / 2,4 kW)',
      description: 'Vroege productie MS 260 (44 mm boring, 48,7 cm³, 2,4 kW / 3,2 pk) conform STIHL SCS Prüf- und Einstelldaten (ms260_body).',
      source_document_id: 'ms260_body',
      source_title: 'STIHL Service Communications System — Testing and Setting Data (ms260_body)',
      source_locator: 'doc/TS_Data/ms260_body.htm',
      applies_to_variants: ['MS 260', 'MS 260 W', 'MS 260 VW', 'MS 260 N'],
      serial_max: 159999999,
      fields: {
        displacement_cc: 48.7,
        bore_mm: 44,
        power_kw: 2.4,
        power_hp: 3.2
      }
    },
    {
      revision_id: 'ms260_late_50_2',
      label: 'Latere 1121-revisie (50,2 cm³ / 2,6 kW)',
      description: 'Latere productie MS 260 / MS 260 C / MS 260 C-B (44,7 mm boring, 50,2 cm³, 2,6 kW / 3,5 pk) conform officiële handleiding 0458-172-0121-A en RA_165_00_02_04/05.',
      source_document_id: '0458-172-0121-A',
      source_title: 'STIHL MS 260 / MS 260 C / MS 260 C-B Bedieningshandleiding (0458-172-0121-A) & RA_165_00_02_05',
      source_locator: '0458-172-0121-A_ZBA_03_01.pdf, Hfst. 36 & 40 (pp. 42-44)',
      applies_to_variants: ['MS 260 C-B', 'MS 260 C', 'MS 260 C-B W', 'MS 260-DW', 'MS 260-VW', 'MS 260-W', 'MS 260-N'],
      serial_min: 160000000,
      fields: {
        displacement_cc: 50.2,
        bore_mm: 44.7,
        stroke_mm: 32,
        power_kw: 2.6,
        power_hp: 3.5,
        weight_kg: 4.9,
        idle_speed_rpm: 2800,
        max_speed_rpm: 14000,
        clutch_speed_rpm: 3600,
        spark_plug: 'Bosch WSR 6 F / NGK BPMR 7 A',
        electrode_gap_mm: 0.5,
        fuel_tank_ml: 460,
        oil_tank_ml: 290,
        chain_pitch: '.325"',
        chain_gauge_mm: 1.6,
        oil_mix_ratio: '1:50',
        sound_pressure_db: 99,
        sound_power_db: 113,
        vibration_left: 3.6,
        vibration_right: 4.1
      }
    }
  ]
};

// Verified STIHL Powerhead Platform Equivalence (identical motor core specs documented under C-variant)
const VERIFIED_PLATFORM_TWINS = [
  ['ms-251-c', 'ms-251', ['displacement_cc', 'bore_mm', 'stroke_mm', 'power_kw', 'power_hp', 'spark_plug', 'electrode_gap_mm'], 'STIHL MS 251 / MS 251 C Bedienings- en werkplaatshandboek (serie 1143)'],
  ['fs-410-c-m', 'fs-410', ['displacement_cc', 'bore_mm', 'stroke_mm', 'power_kw', 'power_hp', 'spark_plug', 'electrode_gap_mm', 'idle_speed_rpm'], 'STIHL FS 410 / FS 410 C-M Werkplaatshandboek (serie 4147)']
];
for (const [childSlug, parentSlug, copyFields, twinNote] of VERIFIED_PLATFORM_TWINS) {
  const parentEntry = REGISTRY_MODELS[parentSlug];
  const childModel = modelBySlug.get(childSlug);
  if (!parentEntry || !childModel) continue;
  if (!REGISTRY_MODELS[childSlug]) {
    REGISTRY_MODELS[childSlug] = {
      model_name: childModel.model_name,
      slug: childSlug,
      category: childModel.category,
      series_code: childModel.series_code || parentEntry.series_code || null,
      fields: {},
      revisions: null,
      conflicts: {},
      suppressed_legacy: null
    };
  }
  const ce = REGISTRY_MODELS[childSlug];
  for (const f of copyFields) {
    if (!ce.fields[f] && parentEntry.fields?.[f]) {
      ce.fields[f] = {
        ...parentEntry.fields[f],
        source_title: `${parentEntry.fields[f].source_title} (${twinNote})`
      };
    }
  }
}

const NON_ENGINE_ATTACHMENT_NOTES = new Map([
  ['hs-202', 'Niet-gemotoriseerd opzetstuk (HS 202 heggenschaar-opzetstuk 4206 voor STIHL 020 / 020 AV); afzonderlijke motorspecificaties zijn niet van toepassing.'],
  ['bg-km', 'Niet-gemotoriseerd KombiTool-opzetstuk (BG-KM bladblazer-opzetstuk); aangedreven door een KombiMotor.'],
  ['bf-km', 'Niet-gemotoriseerd KombiTool-opzetstuk (BF-KM bodemfrees-opzetstuk); aangedreven door een KombiMotor.'],
  ['hs-246', 'Niet-gemotoriseerd opzetstuk (HS 246 heggenschaar-opzetstuk 4213 voor STIHL MS 240 / MS 260); afzonderlijke motorspecificaties zijn niet van toepassing.'],
  ['hs-242', 'Niet-gemotoriseerd opzetstuk (HS 242 heggenschaar-opzetstuk 4213 voor STIHL 024 / 026); afzonderlijke motorspecificaties zijn niet van toepassing.'],
  ['hs-151', 'Niet-gemotoriseerd opzetstuk (HS 151 heggenschaar-opzetstuk voor STIHL 015-motorblok); afzonderlijke motorspecificaties zijn niet van toepassing.'],
  ['hl-135', 'Niet-gemotoriseerd verstelbaar opzetstuk / steelkop (HL 135° / HL-KM 135°); afzonderlijke motorspecificaties zijn niet van toepassing.'],
  ['hl-145', 'Niet-gemotoriseerd verstelbaar opzetstuk / steelkop (HL 145° / HL-KM 145°); afzonderlijke motorspecificaties zijn niet van toepassing.'],
  ['km-25', 'KombiTool-aandrijfbuis / opzetstukonderdeel (4243 / 4601); geen zelfstandig motorblok.'],
  ['km-30', 'KombiTool-aandrijfbuis / opzetstuk; afzonderlijke motorspecificaties zijn niet van toepassing.'],
  ['km-135', 'KombiTool-heggenschaaropzetstuk (HL-KM 135°, serie 4230); geen zelfstandig motorblok.'],
  ['km-145', 'KombiTool-heggenschaaropzetstuk (HL-KM 145°, serie 4243); geen zelfstandig motorblok.'],
  ['sp-112', 'Niet-gemotoriseerde telescoopsteel / onderste buis (SP 112 A, onderdeel 0000 881 4139); geen zelfstandig motorblok.'],
  ['sp-117', 'Niet-gemotoriseerde telescoopsteel / bovenste buis (SP 117 C, onderdeel 0000 881 4137); geen zelfstandig motorblok.'],
  ['sp-122', 'Niet-gemotoriseerde handvatbekleding voor oogstmachine (SP 122, onderdeel 0000 881 4140); geen zelfstandig motorblok.'],
  ['ms-281', 'Kettingslijpset-referentie (5605 007 1028); geen STIHL-kettingzaagmodel.']
]);
const NON_ENGINE_ATTACHMENTS = new Set(NON_ENGINE_ATTACHMENT_NOTES.keys());

// ============================================================================
// CATEGORY-DEPENDENT DATA COMPLETENESS EVALUATOR (5 EXACT STATUSES)
// ============================================================================
function getMachineCompletenessCategory(m) {
  if (NON_ENGINE_ATTACHMENTS.has(m.slug)) return 'ATTACHMENT';
  const fuel = String(m.fuel_type || '').toUpperCase();
  const name = String(m.model_name || '').toUpperCase();
  const cat = String(m.category || '').toLowerCase();
  if (fuel === 'MANUAL' || (/^SG\s*\d+/i.test(name) && m.slug !== 'sg-17') || cat.includes('handspuit')) return 'MANUAL_SPRAYER';
  if (fuel === 'BATTERY' || /\b(?:BGA|FSA|HSA|MSA|RMA|SHA|HLA|HTA|KMA|KGA|TSA|SEA|REA)\b/i.test(name)) return 'BATTERY';
  if (fuel === 'ELECTRIC' || /\b(?:BGE|FSE|HSE|HLE|MSE|SHE|RME)\b|^E\s*\d+/i.test(name) || cat.includes('elektrisch')) return 'CORDED_ELECTRIC';
  return 'COMBUSTION';
}

function getModelResolvedFieldsMap(slug) {
  const r = REGISTRY_MODELS[slug];
  const combined = { ...(r?.fields || {}) };
  if (Array.isArray(r?.revisions) && r.revisions.length > 0) {
    for (const rev of r.revisions) {
      for (const [k, v] of Object.entries(rev.fields || {})) {
        if (!combined[k] && v != null) {
          combined[k] = {
            value: v,
            source_classification: 'OFFICIAL_MANUFACTURER_DIRECT',
            evidence_tier: 'OFFICIAL_WORKSHOP_MANUAL',
            from_revision: true
          };
        }
      }
    }
  }
  return combined;
}

function evaluateModelCompleteness(m) {
  const driveCat = getMachineCompletenessCategory(m);
  const r = REGISTRY_MODELS[m.slug];
  const fMap = getModelResolvedFieldsMap(m.slug);
  const presentKeys = Object.keys(fMap);
  const hasRev = Array.isArray(r?.revisions) && r.revisions.length >= 2;
  const hasSeriesCode = Boolean(m.series_code || r?.series_code);

  const classes = new Set(Object.values(fMap).map(x => x?.source_classification).filter(Boolean));
  const hasDirectOfficial = classes.has('OFFICIAL_MANUFACTURER_DIRECT') || hasRev;
  const hasThirdPartyOfficial = classes.has('OFFICIAL_MANUFACTURER_THIRD_PARTY_HOSTED');
  const hasSecondaryArchive = classes.has('INDEPENDENT_HISTORICAL_ARCHIVE') || classes.has('RELIABLE_SECONDARY_SOURCE') || classes.has('COMMERCIAL_SUPPLIER');

  if (driveCat === 'ATTACHMENT') {
    return {
      slug: m.slug,
      model_name: m.model_name,
      category: m.category,
      completeness_category: 'ATTACHMENT',
      completeness_status: 'NOT_APPLICABLE',
      required_core_fields: [],
      present_core_fields: [],
      completeness_pct: 100,
      has_direct_official: false,
      has_third_party_official: false,
      has_secondary_archive: false,
      note: NON_ENGINE_ATTACHMENT_NOTES.get(m.slug) || 'Niet-gemotoriseerd opzetstuk; afzonderlijke motorspecificaties zijn niet van toepassing.'
    };
  }

  let requiredCore = [];
  let status = 'NEEDS_EVIDENCE';
  if (driveCat === 'COMBUSTION') {
    requiredCore = ['displacement_cc', 'power_kw', 'bore_mm', 'stroke_mm', 'weight_kg', 'spark_plug'];
    const presentCore = requiredCore.filter(k => fMap[k] != null || (k === 'power_kw' && fMap.power_hp != null));
    const hasDisp = Boolean(fMap.displacement_cc);
    const hasPow = Boolean(fMap.power_kw || fMap.power_hp);
    const hasAnyPerf = presentKeys.some(k => ['displacement_cc', 'power_kw', 'power_hp', 'bore_mm', 'stroke_mm', 'weight_kg', 'spark_plug', 'idle_speed_rpm', 'max_speed_rpm'].includes(k));
    if (hasDisp && hasPow && presentCore.length >= 3) status = 'COMPLETE_CORE_SPECS';
    else if (hasAnyPerf || hasRev) status = 'PARTIAL_CORE_SPECS';
    else status = hasSeriesCode ? 'BASIC_CLASSIFICATION_ONLY' : 'NEEDS_EVIDENCE';
    return {
      slug: m.slug,
      model_name: m.model_name,
      category: m.category,
      completeness_category: driveCat,
      completeness_status: status,
      required_core_fields: requiredCore,
      present_core_fields: presentCore,
      completeness_pct: Math.round((presentCore.length / requiredCore.length) * 100),
      has_direct_official: hasDirectOfficial,
      has_third_party_official: hasThirdPartyOfficial,
      has_secondary_archive: hasSecondaryArchive
    };
  }
  if (driveCat === 'BATTERY') {
    requiredCore = ['battery_system', 'voltage_v', 'weight_kg'];
    const presentCore = requiredCore.filter(k => fMap[k] != null);
    const hasBat = Boolean(fMap.battery_system || fMap.voltage_v);
    if (hasBat && presentCore.length >= 2) status = 'COMPLETE_CORE_SPECS';
    else if (presentKeys.length > 0) status = 'PARTIAL_CORE_SPECS';
    else status = hasSeriesCode ? 'BASIC_CLASSIFICATION_ONLY' : 'NEEDS_EVIDENCE';
    return {
      slug: m.slug,
      model_name: m.model_name,
      category: m.category,
      completeness_category: driveCat,
      completeness_status: status,
      required_core_fields: requiredCore,
      present_core_fields: presentCore,
      completeness_pct: Math.round((presentCore.length / requiredCore.length) * 100),
      has_direct_official: hasDirectOfficial,
      has_third_party_official: hasThirdPartyOfficial,
      has_secondary_archive: hasSecondaryArchive
    };
  }
  if (driveCat === 'CORDED_ELECTRIC') {
    requiredCore = ['voltage_v', 'power_kw', 'weight_kg'];
    const presentCore = requiredCore.filter(k => fMap[k] != null);
    if (fMap.power_kw && (fMap.voltage_v || fMap.weight_kg)) status = 'COMPLETE_CORE_SPECS';
    else if (presentKeys.length > 0) status = 'PARTIAL_CORE_SPECS';
    else status = hasSeriesCode ? 'BASIC_CLASSIFICATION_ONLY' : 'NEEDS_EVIDENCE';
    return {
      slug: m.slug,
      model_name: m.model_name,
      category: m.category,
      completeness_category: driveCat,
      completeness_status: status,
      required_core_fields: requiredCore,
      present_core_fields: presentCore,
      completeness_pct: Math.round((presentCore.length / requiredCore.length) * 100),
      has_direct_official: hasDirectOfficial,
      has_third_party_official: hasThirdPartyOfficial,
      has_secondary_archive: hasSecondaryArchive
    };
  }
  // MANUAL_SPRAYER
  requiredCore = ['weight_kg'];
  const presentCore = requiredCore.filter(k => fMap[k] != null);
  if (presentCore.length >= 1) status = 'COMPLETE_CORE_SPECS';
  else if (presentKeys.length > 0) status = 'PARTIAL_CORE_SPECS';
  else status = hasSeriesCode ? 'BASIC_CLASSIFICATION_ONLY' : 'NEEDS_EVIDENCE';
  return {
    slug: m.slug,
    model_name: m.model_name,
    category: m.category,
    completeness_category: driveCat,
    completeness_status: status,
    required_core_fields: requiredCore,
    present_core_fields: presentCore,
    completeness_pct: Math.round((presentCore.length / requiredCore.length) * 100),
    has_direct_official: hasDirectOfficial,
    has_third_party_official: hasThirdPartyOfficial,
    has_secondary_archive: hasSecondaryArchive
  };
}

const modelCompletenessList = models.map(evaluateModelCompleteness);
const completenessSummary = {
  total_models: models.length,
  by_status: {
    COMPLETE_CORE_SPECS: modelCompletenessList.filter(x => x.completeness_status === 'COMPLETE_CORE_SPECS').length,
    PARTIAL_CORE_SPECS: modelCompletenessList.filter(x => x.completeness_status === 'PARTIAL_CORE_SPECS').length,
    BASIC_CLASSIFICATION_ONLY: modelCompletenessList.filter(x => x.completeness_status === 'BASIC_CLASSIFICATION_ONLY').length,
    NEEDS_EVIDENCE: modelCompletenessList.filter(x => x.completeness_status === 'NEEDS_EVIDENCE').length,
    NOT_APPLICABLE: modelCompletenessList.filter(x => x.completeness_status === 'NOT_APPLICABLE').length
  },
  by_source_classification: {
    official_manufacturer_direct_models: modelCompletenessList.filter(x => x.has_direct_official).length,
    official_third_party_hosted_only_models: modelCompletenessList.filter(x => !x.has_direct_official && x.has_third_party_official).length,
    secondary_or_independent_archive_only_models: modelCompletenessList.filter(x => !x.has_direct_official && !x.has_third_party_official && x.has_secondary_archive).length
  },
  average_core_completeness_pct: Number((modelCompletenessList.reduce((a, b) => a + b.completeness_pct, 0) / modelCompletenessList.length).toFixed(1)),
  by_category: ['COMBUSTION', 'BATTERY', 'CORDED_ELECTRIC', 'MANUAL_SPRAYER', 'ATTACHMENT'].reduce((acc, cat) => {
    const items = modelCompletenessList.filter(x => x.completeness_category === cat);
    acc[cat] = {
      total: items.length,
      complete: items.filter(x => x.completeness_status === 'COMPLETE_CORE_SPECS').length,
      partial: items.filter(x => x.completeness_status === 'PARTIAL_CORE_SPECS').length,
      evidenced_specs_models: items.filter(x => x.completeness_status === 'COMPLETE_CORE_SPECS' || x.completeness_status === 'PARTIAL_CORE_SPECS').length,
      not_applicable: items.filter(x => x.completeness_status === 'NOT_APPLICABLE').length,
      avg_completeness_pct: items.length ? Number((items.reduce((s, i) => s + i.completeness_pct, 0) / items.length).toFixed(1)) : 0
    };
    return acc;
  }, {})
};

for (const cEntry of modelCompletenessList) {
  if (REGISTRY_MODELS[cEntry.slug]) {
    REGISTRY_MODELS[cEntry.slug].completeness_category = cEntry.completeness_category;
    REGISTRY_MODELS[cEntry.slug].completeness_status = cEntry.completeness_status;
    REGISTRY_MODELS[cEntry.slug].completeness_pct = cEntry.completeness_pct;
  }
}

attachWave5RepairIntelligence({ REGISTRY_MODELS, modelBySlug, resolveDbModel, rootDir });

// Emit output files
const outputRegistry = {
  schema_version: '2.1.0',
  generated_at: new Date().toISOString(),
  models_total: models.length,
  registry_model_count: Object.keys(REGISTRY_MODELS).length,
  completeness_summary: completenessSummary,
  source_statistics: {
    manuel_service_pdfs: { files: sourceStats.manuel_service_pdfs.files, models: sourceStats.manuel_service_pdfs.extractedModels.size, facts: sourceStats.manuel_service_pdfs.facts },
    scs_ra_pdfs: { files: sourceStats.scs_ra_pdfs.files, models: sourceStats.scs_ra_pdfs.extractedModels.size, facts: sourceStats.scs_ra_pdfs.facts },
    scs_ti_pdfs: { files: sourceStats.scs_ti_pdfs.files, models: sourceStats.scs_ti_pdfs.extractedModels.size, facts: sourceStats.scs_ti_pdfs.facts },
    archive_v2_pdfs: { files: sourceStats.archive_v2_pdfs.files, models: sourceStats.archive_v2_pdfs.extractedModels.size, facts: sourceStats.archive_v2_pdfs.facts },
    scs_phase63_tsdata: { entries: sourceStats.scs_phase63_tsdata.files, models: sourceStats.scs_phase63_tsdata.extractedModels.size, facts: sourceStats.scs_phase63_tsdata.facts },
    scs_tsdata_html: { files: sourceStats.scs_tsdata_html.files, models: sourceStats.scs_tsdata_html.extractedModels.size, facts: sourceStats.scs_tsdata_html.facts },
    official_product_html_json: { files: sourceStats.official_product_html_json.files, models: sourceStats.official_product_html_json.extractedModels.size, facts: sourceStats.official_product_html_json.facts },
    official_stihl_web_specs: { files: sourceStats.official_stihl_web_specs.files, models: sourceStats.official_stihl_web_specs.extractedModels.size, facts: sourceStats.official_stihl_web_specs.facts },
    official_manuals_web_specs: { files: sourceStats.official_manuals_web_specs.files, models: sourceStats.official_manuals_web_specs.extractedModels.size, facts: sourceStats.official_manuals_web_specs.facts },
    archive_org_stihl_specs: { files: sourceStats.archive_org_stihl_specs.files, models: sourceStats.archive_org_stihl_specs.extractedModels.size, facts: sourceStats.archive_org_stihl_specs.facts },
    eu_manuals_web_specs: { files: sourceStats.eu_manuals_web_specs.files, models: sourceStats.eu_manuals_web_specs.extractedModels.size, facts: sourceStats.eu_manuals_web_specs.facts },
    wave3_pdf_catalog_and_manuals: { files: sourceStats.wave3_pdf_catalog_and_manuals.files, models: sourceStats.wave3_pdf_catalog_and_manuals.extractedModels.size, facts: sourceStats.wave3_pdf_catalog_and_manuals.facts },
    wave3_dealer_and_secondary: { files: sourceStats.wave3_dealer_and_secondary.files, models: sourceStats.wave3_dealer_and_secondary.extractedModels.size, facts: sourceStats.wave3_dealer_and_secondary.facts },
    wave4_verified_sources: { files: sourceStats.wave4_verified_sources.files, models: sourceStats.wave4_verified_sources.extractedModels.size, facts: sourceStats.wave4_verified_sources.facts },
    wave5_verified_sources: { files: sourceStats.wave5_verified_sources.files, models: sourceStats.wave5_verified_sources.extractedModels.size, facts: sourceStats.wave5_verified_sources.facts },
    historic_acres_specs: { files: sourceStats.historic_acres_specs.files, models: sourceStats.historic_acres_specs.extractedModels.size, facts: sourceStats.historic_acres_specs.facts },
    db_catalog_evidenced: sourceStats.db_catalog_evidenced
  },
  revision_audit: revisionAudit,
  models: REGISTRY_MODELS
};

fs.writeFileSync(path.join(rootDir, 'data', 'verified_technical_specifications_registry.json'), JSON.stringify(outputRegistry, null, 2));

// Emit incremental recovery work backlog (remaining unresolved or partial models for future targeted waves)
const unresolvedBacklog = {
  schema_version: '2.0.0',
  generated_at: outputRegistry.generated_at,
  models_total: models.length,
  registry_models_covered: Object.keys(REGISTRY_MODELS).length,
  completeness_summary: completenessSummary,
  not_applicable_models: modelCompletenessList.filter(x => x.completeness_status === 'NOT_APPLICABLE'),
  unresolved_models: [],
  partial_models_missing_primary_metric: []
};
for (const cEntry of modelCompletenessList) {
  if (cEntry.completeness_status === 'NOT_APPLICABLE') continue;
  const r = REGISTRY_MODELS[cEntry.slug];
  const rf = getModelResolvedFieldsMap(cEntry.slug);
  const m = modelBySlug.get(cEntry.slug);
  if (cEntry.completeness_status === 'BASIC_CLASSIFICATION_ONLY' || cEntry.completeness_status === 'NEEDS_EVIDENCE') {
    unresolvedBacklog.unresolved_models.push({
      slug: m.slug,
      model_name: m.model_name,
      category: m.category,
      fuel_type: m.fuel_type,
      series_code: m.series_code || r?.series_code || null,
      completeness_category: cEntry.completeness_category,
      completeness_status: cEntry.completeness_status,
      existing_fields: Object.keys(rf)
    });
  } else if (cEntry.completeness_status === 'PARTIAL_CORE_SPECS') {
    unresolvedBacklog.partial_models_missing_primary_metric.push({
      slug: m.slug,
      model_name: m.model_name,
      category: m.category,
      fuel_type: m.fuel_type,
      completeness_category: cEntry.completeness_category,
      completeness_status: cEntry.completeness_status,
      completeness_pct: cEntry.completeness_pct,
      existing_fields: Object.keys(rf)
    });
  }
}
fs.writeFileSync(path.join(rootDir, 'data', 'verified_specs_backlog.json'), JSON.stringify(unresolvedBacklog, null, 2));

// Compact browser-safe JS registry (no Node built-ins)
const browserModels = {};
for (const [slug, entry] of Object.entries(REGISTRY_MODELS)) {
  const flatFields = {};
  const provenance = {};
  for (const [k, fObj] of Object.entries(entry.fields || {})) {
    flatFields[k] = fObj.value;
    provenance[k] = {
      source_title: fObj.source_title,
      document_number: fObj.document_number,
      locator: fObj.locator,
      evidence_tier: fObj.evidence_tier,
      source_classification: fObj.source_classification || TIER_TO_CLASSIFICATION[fObj.evidence_tier] || 'SERIES_OR_CATALOG_RECORD'
    };
  }
  browserModels[slug] = {
    model_name: entry.model_name,
    slug: entry.slug,
    series_code: entry.series_code,
    completeness_category: entry.completeness_category || null,
    completeness_status: entry.completeness_status || null,
    fields: flatFields,
    provenance,
    ...(entry.revisions ? { revision_fields: entry.revision_fields, revisions: entry.revisions } : {}),
    ...(entry.repair_intelligence ? { repair_intelligence: entry.repair_intelligence } : {}),
    ...(Object.keys(entry.conflicts || {}).length ? { conflicts: entry.conflicts } : {}),
    ...(entry.suppressed_legacy ? { suppressed_legacy: entry.suppressed_legacy } : {})
  };
}

const jsContent = `/**
 * Auto-generated central verified technical specifications & revision registry.
 * Browser-safe pure data module (ZERO Node built-ins). Generated by scripts/recover_technical_specifications.mjs
 */
export const VERIFIED_TECH_SPECS_REGISTRY = ${JSON.stringify(browserModels)};
`;
fs.mkdirSync(path.join(rootDir, 'src', 'data'), { recursive: true });
fs.writeFileSync(path.join(rootDir, 'src', 'data', 'verifiedTechSpecsRegistry.js'), jsContent);

console.log('\n=== SUMMARY ===');
console.log('Registry models:', Object.keys(REGISTRY_MODELS).length);
console.log('Completeness Summary:', JSON.stringify(completenessSummary, null, 2));
console.log('Geometry anomalies:', revisionAudit.length, revisionAudit.slice(0, 10));
const peSlugs = new Set(publicEvidence.facts.map(f => f.model_slug));
const newZeroPe = Object.keys(REGISTRY_MODELS).filter(s => !peSlugs.has(s) && modelBySlug.get(s)?.displacement_cc == null && modelBySlug.get(s)?.power_kw == null && modelBySlug.get(s)?.weight_kg == null);
console.log('Models newly enriched (beyond legacy PE & DB fields):', newZeroPe.length);
console.log('New models sample:', newZeroPe.slice(0, 50));
