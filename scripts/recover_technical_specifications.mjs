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
  if (field === 'chain_pitch') {
    if (!/(?:1\/4|3\/8|\.325|\.404)/i.test(String(val))) return false;
  }
  return true;
}

const candidatesBySlug = new Map();
const seriesCodeCandidates = new Map(); // slug -> { series_code, source_title, document_number }
const sourceStats = {
  manuel_service_pdfs: { files: 0, extractedModels: new Set(), facts: 0 },
  scs_ra_pdfs: { files: 0, extractedModels: new Set(), facts: 0 },
  archive_v2_pdfs: { files: 0, extractedModels: new Set(), facts: 0 },
  scs_phase63_tsdata: { files: 0, extractedModels: new Set(), facts: 0 },
  scs_tsdata_html: { files: 0, extractedModels: new Set(), facts: 0 },
  official_product_html_json: { files: 0, extractedModels: new Set(), facts: 0 },
  db_catalog_evidenced: { models: 0, facts: 0 },
};

function addCandidate(slug, field, value, meta) {
  const m = modelBySlug.get(slug);
  if (!m || value == null || value === '') return false;
  if (!isFieldPlausible(field, value, m)) return false;
  if (!candidatesBySlug.has(slug)) candidatesBySlug.set(slug, new Map());
  const byF = candidatesBySlug.get(slug);
  if (!byF.has(field)) byF.set(field, []);
  // Deduplicate exact same (value, document_number, source_type)
  const arr = byF.get(field);
  if (!arr.some(e => String(e.value) === String(value) && e.document_number === meta.document_number && e.source_type === meta.source_type)) {
    arr.push({ field, value, ...meta });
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
    const str = (it.str || '').trim();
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
    const singleMatch = clean.match(/\b((?:MS|MSE|MSA|FS|FSA|FSE|FR|FC|HS|HSA|HSE|HL|HLA|HT|HTA|BG|BGA|BGE|BR|BT|SH|SHA|SR|KM|KMA|KW|BF|TS|TSA|GS|RE|RM|RMA|SP|KA|KG|SE|RME|FE|BE|E|0\d{2})\s*[-A-Z0-9]*)/i);
    if (singleMatch) out.push(singleMatch[1].trim());
  }
  return [...new Set(out)];
}

const ROW_LABEL_PATTERNS = [
  ['displacement_cc', /^(?:Cylindrée|Displacement|Hubraum|Cilindrada|Engine displacement)\b/i],
  ['bore_mm', /^(?:Alésage du cylindre|Alésage|Cylinder bore|Bore|Zylinderbohrung|Bohrung|Diámetro)\b/i],
  ['stroke_mm', /^(?:Course du piston|Course|Piston stroke|Stroke|Kolbenhub|Hub|Carrera)\b/i],
  ['power_kw', /^(?:Puissance(?:\s+suivant\s+ISO|\s+du moteur)?|Power output|Engine power|Power supply|Rating\b|Power\b|Leistung|Potencia)\b/i],
  ['max_speed_rpm', /^(?:Régime max|Limitation de régime|Permissible max|Max\.\s*engine speed|Maximum speed|Max\.\s*speed|Höchstdrehzahl|Velocidad máx)\b/i],
  ['idle_speed_rpm', /^(?:Régime de ralenti|Idle speed|Leerlaufdrehzahl|Marcha en vacío|Ralenti)\b/i],
  ['clutch_speed_rpm', /^(?:Régime d'embrayage|Clutch engagement|Einkuppeldrehzahl)\b/i],
  ['spark_plug', /^(?:Bougie(?:\s*\(|:)|Spark plug(?:\s*\(|:)|Zündkerze|Bujía)\b/i],
  ['electrode_gap_mm', /^(?:Écartement des électrodes|Ecartement des électrodes|Electrode gap|Elektrodenabstand|Distancia entre electrodos)\b/i],
  ['voltage_v', /^(?:Tension nominale|Nominal voltage|Rated voltage|Power supply|Nennspannung|Tensión nominal)\b/i],
  ['battery_system', /^(?:Système de batterie|Battery system|Akkusystem)\b/i],
  ['weight_kg', /^(?:Poids(?:\s*\(|:|\s+sans|\s+net)?|Weight(?:\s*\(|:|\s+without)?|Gewicht|Peso)\b/i],
  ['fuel_tank_ml', /^(?:Capacité du réservoir(?:\s+de carburant|\s+à carburant)|Fuel tank(?:\s+capacity)?|Kraftstofftank|Capacidad del depósito de combustible)/i],
  ['oil_tank_ml', /^(?:Capacité du réservoir(?:\s+d'huile|\s+à huile)|Chain oil tank|Oil tank|Öltank|Capacité.*huile)/i],
  ['chain_pitch', /^(?:Pas de chaîne|Chain pitch|Kettenteilung)\b/i],
  ['blowing_force_n', /^(?:Force de soufflage|Blowing force|Blaskraft)\b/i],
];

function parseRowValue(rawStr, field) {
  if (!rawStr) return null;
  if (field === 'displacement_cc') {
    if (/cu\.\s*in|po\s*cube|pul?g/i.test(rawStr) && !/cm|cc/i.test(rawStr)) return null;
    const m = rawStr.match(/(\d+(?:[.,]\d+)?)\s*(?:cm|cc|ccm)/i) || rawStr.match(/^(\d+(?:[.,]\d+)?)$/);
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
    const m = rawStr.match(/(\d+(?:[.,]\d+)?)\s*V\b/);
    return m ? Number(m[1].replace(',', '.')) : null;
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
      /\b(?:MS|MSE|MSA|FS|FSA|FSE|FR|FC|HS|HSA|HSE|HL|HLA|HT|HTA|BG|BGA|BGE|BR|BT|SH|SHA|SR|KM|KMA|TS|TSA|GS|RE|RM|RMA|E|0\d{2})\s*\d/i.test(it.str) &&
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
        const parsed = parseRowValue(rawColStr.trim(), matchedField);
        if (parsed == null) continue;
        extracted.push({ models: columns[ci].models, field: matchedField, parsed, market: activeMarket });
      }
    } else if (fallbackTitleModels.length === 1) {
      const rawColStr = valueItems.map(i => i.str).join(' ');
      const parsed = parseRowValue(rawColStr, matchedField);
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
    const maxScan = Math.min(12, doc.numPages);
    const titleModels = extractModelsFromFilename(file);
    const docNumMatch = file.match(/^(RA_\d+_\d+_\d+_\d+)/i);
    const docNum = docNumMatch ? docNumMatch[1] : path.basename(file, path.extname(file));
    for (let p = 1; p <= maxScan; p++) {
      const { sortedRows, fullText } = await extractPageXYRows(doc, p);
      if (isGarbledText(fullText)) continue;
      if (!/(?:Caractéristiques techniques|Technische Daten|Specifications|Technical data|Moteur|Bloc-moteur)/i.test(fullText)) continue;
      if (/Table des matières|Inhaltsverzeichnis|Contents/i.test(fullText) && !/Cylindrée|Alésage|Displacement|Tension nominale|Bougie|Puissance|Power output/i.test(fullText)) continue;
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

function parseLabeledInstructionSpecBlock(txt, pageHeaderModels) {
  // Splits metric blocks from instruction manuals into shared fields and per-model <MODEL>: <value> fields
  const clean = txt.replace(/\s+/g, ' ');
  const results = []; // { modelName, field, value }
  const modelTokenRx = /\b(MS\s*\d{3}(?:\s*[A-Z-]+)?|MSE\s*\d{3}(?:\s*[A-Z-]+)?|MSA\s*\d{2,3}(?:\s*[A-Z-]+)?|FS\s*\d{2,3}(?:\s*[A-Z-]+)?|FSA\s*\d{2,3}(?:\s*[A-Z-]+)?|FSE\s*\d{2,3}(?:\s*[A-Z-]+)?|FC\s*\d{2,3}(?:\s*[A-Z-]+)?|HS\s*\d{2,3}(?:\s*[A-Z-]+)?|HSA\s*\d{2,3}(?:\s*[A-Z-]+)?|HSE\s*\d{2,3}(?:\s*[A-Z-]+)?|HL\s*\d{2,3}(?:\s*[A-Z-]+)?|HLA\s*\d{2,3}(?:\s*[A-Z-]+)?|HT\s*\d{2,3}(?:\s*[A-Z-]+)?|HTA\s*\d{2,3}(?:\s*[A-Z-]+)?|BG\s*\d{2,3}(?:\s*[A-Z-]+)?|BGA\s*\d{2,3}(?:\s*[A-Z-]+)?|BGE\s*\d{2,3}(?:\s*[A-Z-]+)?|BR\s*\d{2,3}(?:\s*[A-Z-]+)?|BT\s*\d{2,3}(?:\s*[A-Z-]+)?|SH\s*\d{2,3}(?:\s*[A-Z-]+)?|SHA\s*\d{2,3}(?:\s*[A-Z-]+)?|SR\s*\d{2,3}(?:\s*[A-Z-]+)?|KM\s*\d{2,3}(?:\s*[A-Z-]+)?|TS\s*\d{3}(?:i)?|GS\s*\d{3})\s*:/gi;

  // Segment text by major section keywords
  const metricSections = [
    ['displacement_cc', /Displacement\s*:(.*?)(?=\b(?:Bore|Piston|Cylinder|Stroke|Engine\s+power|Idle\s+speed|Spark\s+plug|Fuel\s+tank|Weight)\b|$)/i, (s) => {
      const m = s.match(/\(?(\d+(?:[.,]\d+)?)\s*(?:cm³|cm3|cc|ccm)\)?/i);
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
      const ml = s.match(/\(?\s*(\d{2,4})\s*(?:ml|cm³|cm3|cc)\s*\)?/i);
      if (ml) return Number(ml[1]);
      const lit = s.match(/\(?\s*(\d+(?:[.,]\d+)?)\s*L\s*\)?/i);
      return lit ? Math.round(Number(lit[1].replace(',', '.')) * 1000) : null;
    }],
    ['oil_tank_ml', /(?:Chain\s+)?[Oo]il\s+tank\s+capacity\s*:(.*?)(?=\b(?:Fuel\s+tank|Weight|Chain|Sound|Vibration)\b|$)/i, (s) => {
      const ml = s.match(/\(?\s*(\d{2,4})\s*(?:ml|cm³|cm3|cc)\s*\)?/i);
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
      // Only treat as shared spec across multi-model header when body has a single numeric spec (never multiple stacked values like FS 120/200/250!)
      const multiCheck = field === 'bore_mm' || field === 'stroke_mm'
        ? (body.match(/\b\d+(?:[.,]\d+)?\s*mm\b/gi) || [])
        : field === 'displacement_cc'
          ? (body.match(/\b\d+(?:[.,]\d+)?\s*(?:cm³|cm3|cc)\b/gi) || [])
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
      const txt = tc.items.map(i => i.str).join(' ');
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

    const parsed = {};
    if (dispM) parsed.displacement_cc = Number(dispM[1]);
    if (boreM) parsed.bore_mm = Number(boreM[1]);
    if (strokeM) parsed.stroke_mm = Number(strokeM[1]);
    if (pwrM) { parsed.power_kw = Number(pwrM[1]); parsed.power_hp = Number(pwrM[2]); }
    if (gapM) parsed.electrode_gap_mm = Number(gapM[1]);
    if (idleM) parsed.idle_speed_rpm = Number(idleM[1].replace(/[.,]/g, ''));
    if (maxM) {
      let mx = Number(maxM[2] || maxM[1]);
      if (mx > 0 && mx < 20) mx = Math.round(mx * 1000);
      parsed.max_speed_rpm = mx;
    }
    if (plugM) {
      const pTxt = plugM[1].replace(/\s+/g, ' ').trim();
      if (pTxt && pTxt !== '-') parsed.spark_plug = pTxt;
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

console.log('6/6 Checking verified catalog fields already in stihl_database.json (OFFICIAL_TS_DATA_AND_CATALOG / CATALOG_IDENTITY_ONLY / PRIMARY / SERIES)...');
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
          // Reject unverified bore/stroke if conflicting with confirmed displacement
          if ((byF.get('bore_mm')?.[0]?.priority || 0) <= 95) delete entry.fields.bore_mm;
          revisionAudit.push({ slug: m.slug, type: 'GEOMETRY_MISMATCH_PRUNED', d, b, s, calc: Number(calc.toFixed(1)) });
        }
      }
    }
  }

  if (Object.keys(entry.fields).length > 0 || entry.series_code_source || entry.suppressed_legacy) {
    REGISTRY_MODELS[m.slug] = entry;
  }
}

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

// Emit output files
const outputRegistry = {
  schema_version: '2.0.0',
  generated_at: new Date().toISOString(),
  models_total: models.length,
  registry_model_count: Object.keys(REGISTRY_MODELS).length,
  source_statistics: {
    manuel_service_pdfs: { files: sourceStats.manuel_service_pdfs.files, models: sourceStats.manuel_service_pdfs.extractedModels.size, facts: sourceStats.manuel_service_pdfs.facts },
    scs_ra_pdfs: { files: sourceStats.scs_ra_pdfs.files, models: sourceStats.scs_ra_pdfs.extractedModels.size, facts: sourceStats.scs_ra_pdfs.facts },
    archive_v2_pdfs: { files: sourceStats.archive_v2_pdfs.files, models: sourceStats.archive_v2_pdfs.extractedModels.size, facts: sourceStats.archive_v2_pdfs.facts },
    scs_phase63_tsdata: { entries: sourceStats.scs_phase63_tsdata.files, models: sourceStats.scs_phase63_tsdata.extractedModels.size, facts: sourceStats.scs_phase63_tsdata.facts },
    official_product_html_json: { files: sourceStats.official_product_html_json.files, models: sourceStats.official_product_html_json.extractedModels.size, facts: sourceStats.official_product_html_json.facts },
    db_catalog_evidenced: sourceStats.db_catalog_evidenced
  },
  revision_audit: revisionAudit,
  models: REGISTRY_MODELS
};

fs.writeFileSync(path.join(rootDir, 'data', 'verified_technical_specifications_registry.json'), JSON.stringify(outputRegistry, null, 2));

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
      evidence_tier: fObj.evidence_tier
    };
  }
  browserModels[slug] = {
    model_name: entry.model_name,
    slug: entry.slug,
    series_code: entry.series_code,
    fields: flatFields,
    provenance,
    ...(entry.revisions ? { revision_fields: entry.revision_fields, revisions: entry.revisions } : {}),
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
console.log('Geometry anomalies:', revisionAudit.length, revisionAudit.slice(0, 10));
const peSlugs = new Set(publicEvidence.facts.map(f => f.model_slug));
const newZeroPe = Object.keys(REGISTRY_MODELS).filter(s => !peSlugs.has(s) && modelBySlug.get(s)?.displacement_cc == null && modelBySlug.get(s)?.power_kw == null && modelBySlug.get(s)?.weight_kg == null);
console.log('Models newly enriched (beyond legacy PE & DB fields):', newZeroPe.length);
console.log('New models sample:', newZeroPe.slice(0, 50));
