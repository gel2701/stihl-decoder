#!/usr/bin/env node
/**
 * SERIAL-1: Official STIHL serial range integration.
 *
 * Reproducible import from the archived batch in data/import_batches/serials_2026-12-25.
 * - Level A: adds new individually confirmed official API anchors (additive only).
 * - Level B: writes supported serial ranges separately from individual anchors.
 * - Level C: existing historical ranges remain untouched.
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { findModelInDatabase, normalizeModelQuery } from '../src/modelNormalizer.js';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');
const BATCH_DIR = path.join(ROOT, 'data', 'import_batches', 'serials_2026-12-25');
const ANCHORS_PATH = path.join(ROOT, 'data', 'official_serial_anchors.json');
const RANGES_PATH = path.join(ROOT, 'data', 'official_serial_ranges.json');
const DB_PATH = path.join(ROOT, 'data', 'stihl_database.json');

const EVIDENCE_DATE = '2026-12-24';
const IMPORT_DATE = '2026-12-25';
const API_SOURCE_URL = 'https://252092-stihl-b2c.adobeioruntime.net/apis/nl-b2c/sscproductmanual/product-details';
const BAD_NAMES = new Set(['', '<missing-translation-for-serial>', 'PRODUCT SET']);
const EXPECTED = {
  baselineAnchors: 16878,
  newAnchors: 31774,
  ranges: 1124,
  rangeModels: 183,
  rangeSerials: 275171,
  anchorsInsideRanges: 16368,
  anchorsOutsideRanges: 510
};

// Explicit family-base mappings for source models whose exact variant is not a
// canonical catalog record. The variant stays unconfirmed in suggestions.
const FAMILY_FALLBACKS = {
  'FS 410 C-E': 'FS 410 C-M',
  'FS 410 C-EM': 'FS 410 C-M',
  'FS 490 C-EM K': 'FS 490 C-M',
  'HS 82 T': 'HS 82 R',
  'MS 201 C-EM': 'MS 201 TC-M',
  'MS 201 C-M': 'MS 201 TC-M',
  'MS 201 T': 'MS 201 TC-M',
  'MSE 170 C-Q': 'MSE 170 C-BQ'
};

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeJson(filePath, value) {
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'model';
}

function cleanSourceNameForLookup(name) {
  return String(name || '')
    .replace(/\s*\(\d{4}\)\s*$/, '')
    .replace(/\s+\d{4}$/, '')
    .replace(/\.0(?=\b)/g, '')
    .replace(/\.0i\b/, 'i')
    .trim();
}

function resolveCatalogModel(sourceName, models, aliases) {
  const raw = String(sourceName || '').trim();
  if (!raw) return { model: null, mapping: 'UNMAPPED' };

  let model = findModelInDatabase(raw, models, aliases);
  if (model) {
    return { model, mapping: model.model_name.toUpperCase() === raw.toUpperCase() ? 'EXACT_CANONICAL_MODEL' : 'CANONICAL_MODEL_OR_DOCUMENTED_VARIANT' };
  }

  const cleaned = cleanSourceNameForLookup(raw);
  if (cleaned !== raw) {
    model = findModelInDatabase(cleaned, models, aliases);
    if (model) return { model, mapping: 'NORMALIZED_MODEL_NAME' };
  }

  if (raw === 'TS 710.0i') {
    model = models.find((m) => m.model_name.toUpperCase() === 'TS 710') || null;
    if (model) return { model, mapping: 'EXPLICIT_MODEL_NUMBER_NORMALIZATION' };
  }

  const fallbackName = FAMILY_FALLBACKS[raw];
  if (fallbackName) {
    model = models.find((m) => m.model_name.toUpperCase() === fallbackName.toUpperCase()) || null;
    if (model) return { model, mapping: 'FAMILY_BASE_VARIANT_UNCONFIRMED' };
  }

  return { model: null, mapping: 'UNMAPPED' };
}

function canonicalMappingForSource(sourceName, models, aliases) {
  const result = resolveCatalogModel(sourceName, models, aliases);
  if (result.model) {
    const norm = normalizeModelQuery(sourceName);
    const rawUpper = String(sourceName).toUpperCase();
    const modelNameUpper = String(result.model.model_name).toUpperCase();
    const documentedNames = [modelNameUpper, ...(result.model.variants || []), ...(result.model.aliases || [])]
      .map((v) => String(v).toUpperCase());
    const documented = documentedNames.includes(rawUpper)
      || cleanedUpper(cleanSourceNameForLookup(sourceName)) === cleanedUpper(result.model.model_name);
    const variantUnconfirmed = result.mapping === 'FAMILY_BASE_VARIANT_UNCONFIRMED'
      || (rawUpper !== modelNameUpper && !documented);
    return {
      canonical_model_id: result.model.id,
      canonical_model_name: result.model.model_name,
      canonical_model_linked: true,
      canonical_model_mapping: result.mapping,
      official_base_model: norm.baseModel || sourceName,
      variant: norm.variant || null,
      variant_unconfirmed: variantUnconfirmed,
      model: result.model
    };
  }

  const slug = slugify(sourceName);
  return {
    canonical_model_id: `stihl_range_${slug}`,
    canonical_model_name: null,
    canonical_model_linked: false,
    canonical_model_mapping: 'RANGE_ONLY_MODEL_ID',
    official_base_model: normalizeModelQuery(sourceName).baseModel || sourceName,
    variant: normalizeModelQuery(sourceName).variant || null,
    variant_unconfirmed: true,
    model: null
  };
}

function cleanedUpper(value) {
  return String(value || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
}

function categoryFromSourceCategory(category, sourceName = '') {
  const name = String(sourceName).toUpperCase();
  if (/^(HT|HTE)\b/.test(name)) return 'Hoogsnoeier';
  if (/^(USG|HOS)\b/.test(name)) return 'Slijpmachine';
  if (/^(SP)\b/.test(name)) return 'Bosmaaier / Trimmer';
  if (/^(AP|AR|AK|AL|AS)\b/.test(name)) return 'Accu';
  if (/^(MSE|FSE|HSE|BGE|RE|TE)\b/.test(name)) return 'Elektrisch gereedschap';
  const map = {
    'Kettingzagen': 'Kettingzaag',
    'Bosmaaiers & trimmers': 'Bosmaaier',
    'Afkortzagen (doorslijpers)': 'Doorslijper',
    'Heggensnoeiers & hochentasters': 'Heggenschaar',
    'Bladblazers & bladzuigers': 'Bladblazer',
    'Grondboren': 'Grondboor',
    'Kombi-systeem (motoren & aanbouwdelen)': 'CombiMotor',
    "Accu's & laders": 'Accu',
    'Overige (toebehoren)': 'Toebehoren',
    'Spuitapparaten & waterpompen': 'Nevelspuit'
  };
  return map[category] || 'STIHL Machine';
}

function driveTypeFor(model, sourceName, category) {
  const fuel = String(model?.fuel_type || '').toUpperCase();
  if (fuel.includes('BATTERY')) return 'Accu';
  if (fuel.includes('ELECTRIC')) return 'Elektrisch';
  if (fuel.includes('PETROL') || fuel.includes('GAS')) return 'Benzine';
  const name = String(sourceName || '').toUpperCase();
  if (/^(AP|AR|AK|AS|AAI|PS|FSA|HSA|BGA|SHA|TSA|KMA|RMA)\b/.test(name)) return 'Accu';
  if (/^(MSE|FSE|HSE|BGE|RE|TE|USG|HOS|AL|HTE|ALS)\b/.test(name) || /\b120\s*V\b|\b230\s*V\b/.test(name)) return 'Elektrisch';
  if (category === 'Accu') return 'Accu';
  if (category === 'Elektrisch gereedschap' || category === 'Slijpmachine') return 'Elektrisch';
  if (/^(FS|FR|MS|BG|BR|HS|KM|SP|TS|BT|SR|SG|GS|HT|MM|SH|RB|KA)\b/.test(name) || /^0\d{2}\b/.test(name)) return 'Benzine';
  return null;
}

function parseCsv(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
  const headers = lines.shift().split(';').map((h) => h.trim());
  return lines.map((line) => {
    const values = line.split(';');
    const row = {};
    headers.forEach((h, i) => { row[h] = (values[i] ?? '').trim(); });
    return row;
  });
}

function parseCache(filePath) {
  const byPadded = new Map();
  const conflicts = [];
  const observationsBySerial = new Map();
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    const serial = String(row.s).padStart(9, '0');
    const model = String(row.n || '').trim();
    const material = String(row.m || '').trim();
    if (!/^\d{9}$/.test(serial)) continue;
    if (BAD_NAMES.has(model)) continue;
    if (!observationsBySerial.has(serial)) observationsBySerial.set(serial, []);
    const obsList = observationsBySerial.get(serial);
    if (!obsList.some((x) => x.model === model && x.material === material)) {
      obsList.push({ model, material });
    }
  }
  for (const [serial, obsList] of observationsBySerial) {
    const distinctModels = [...new Set(obsList.map((o) => o.model))];
    if (distinctModels.length > 1) {
      conflicts.push({
        serial_number: serial,
        conflict_type: 'POSITIVE_CACHE_CONFLICT',
        observations: obsList
      });
      // Do not silently pick one when positive observations conflict.
      continue;
    }
    byPadded.set(serial, obsList[0]);
  }
  return { cache: byPadded, cacheConflicts: conflicts };
}

function addInterval(intervals, start, end) {
  intervals.push([start, end]);
}

function mergeIntervals(intervals) {
  const sorted = intervals.filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && s <= e)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [];
  for (const [s, e] of sorted) {
    if (!merged.length || s > merged[merged.length - 1][1] + 1) merged.push([s, e]);
    else merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], e);
  }
  return merged;
}

function intervalIntersectionLength(aStart, aEnd, intervals) {
  let total = 0;
  for (const [s, e] of intervals) {
    if (e < aStart) continue;
    if (s > aEnd) break;
    const lo = Math.max(aStart, s);
    const hi = Math.min(aEnd, e);
    if (lo <= hi) total += hi - lo + 1;
  }
  return total;
}

function pointInIntervals(point, intervals) {
  for (const [s, e] of intervals) {
    if (point < s) return false;
    if (point <= e) return true;
  }
  return false;
}

export function runOfficialSerialRangeImport(options = {}) {
  const batchDir = options.batchDir || BATCH_DIR;
  const anchorsPath = options.anchorsPath || ANCHORS_PATH;
  const rangesPath = options.rangesPath || RANGES_PATH;
  const dbPath = options.dbPath || DB_PATH;
  const dryRun = Boolean(options.dryRun);

  const manifest = readJson(path.join(batchDir, 'manifest.json'));
  for (const entry of manifest.files) {
    const actual = sha256File(path.join(batchDir, entry.name));
    if (actual !== entry.sha256) throw new Error(`Batch hash mismatch for ${entry.name}: ${actual}`);
  }

  const currentDb = fs.existsSync(dbPath) ? readJson(dbPath) : readJson(path.join(batchDir, 'baseline_stihl_database.json'));
  const baselineDb = readJson(path.join(batchDir, 'baseline_stihl_database.json'));
  const models = Array.isArray(currentDb.models) ? currentDb.models : [];
  const aliases = currentDb.aliases || {};

  const baselineAnchorDoc = readJson(path.join(batchDir, 'baseline_official_serial_anchors.json'));
  const baselineAnchors = Array.isArray(baselineAnchorDoc.anchors) ? baselineAnchorDoc.anchors : [];
  if (baselineAnchors.length !== EXPECTED.baselineAnchors) {
    throw new Error(`Expected ${EXPECTED.baselineAnchors} baseline anchors, got ${baselineAnchors.length}`);
  }
  const baselineAnchorSet = new Set(baselineAnchors.map((a) => String(a.serial_number)));

  const currentAnchorDoc = fs.existsSync(anchorsPath) ? readJson(anchorsPath) : baselineAnchorDoc;
  const currentAnchors = Array.isArray(currentAnchorDoc.anchors) ? currentAnchorDoc.anchors : [];
  const currentAnchorMap = new Map(currentAnchors.map((a) => [String(a.serial_number), a]));

  const csvRows = parseCsv(path.join(batchDir, 'STIHL_SERIENUMMERREEKSEN.csv'));
  const blocksDoc = readJson(path.join(batchDir, 'blocks_store_final.json'));
  const blocks = Array.isArray(blocksDoc.blocks) ? blocksDoc.blocks : [];
  const { cache, cacheConflicts } = parseCache(path.join(batchDir, 'cache_robust.jsonl'));

  if (csvRows.length !== EXPECTED.ranges) {
    throw new Error(`Expected ${EXPECTED.ranges} range rows, got ${csvRows.length}`);
  }

  const sourceModelNames = [...new Set(csvRows.map((r) => r.Model))];
  if (sourceModelNames.length !== EXPECTED.rangeModels) {
    throw new Error(`Expected ${EXPECTED.rangeModels} source models, got ${sourceModelNames.length}`);
  }

  // Map blocks by exact key and bounds for boundary-method provenance.
  const blocksByKey = new Map();
  const blocksByBounds = new Map();
  for (const block of blocks) {
    if (!block || !Array.isArray(block.key) || block.key.length < 2) continue;
    const [model, material] = block.key;
    const sig = `${Number(block.L)}|${Number(block.R)}|${model}|${material}`;
    blocksByKey.set(sig, block);
    const boundSig = `${Number(block.L)}|${Number(block.R)}|${model}`;
    if (!blocksByBounds.has(boundSig)) blocksByBounds.set(boundSig, block);
  }

  const sourceModelMappings = new Map();
  for (const name of sourceModelNames) {
    sourceModelMappings.set(name, canonicalMappingForSource(name, models, aliases));
  }

  // Build range records, sorted by numeric start then model for stable range IDs.
  const sortedCsvRows = [...csvRows].sort((a, b) => {
    const d = Number(a.Serienummer_start) - Number(b.Serienummer_start);
    if (d) return d;
    return `${a.Model}|${a.Serienummer_start}|${a.Serienummer_eind}`.localeCompare(`${b.Model}|${b.Serienummer_start}|${b.Serienummer_eind}`);
  });

  const ranges = [];
  const rangesByBounds = [];
  let totalSerialCount = 0;
  for (let i = 0; i < sortedCsvRows.length; i++) {
    const row = sortedCsvRows[i];
    const start = String(row.Serienummer_start).padStart(9, '0');
    const end = String(row.Serienummer_eind).padStart(9, '0');
    if (!/^\d{9}$/.test(start) || !/^\d{9}$/.test(end)) {
      throw new Error(`Invalid 9-digit bounds in row ${i}: ${start}..${end}`);
    }
    const startNum = Number(start);
    const endNum = Number(end);
    if (startNum > endNum) throw new Error(`Inverted bounds in row ${i}: ${start}..${end}`);
    const count = endNum - startNum + 1;
    if (String(count) !== String(row.Aantal_nummers) && Number(row.Aantal_nummers) !== count) {
      throw new Error(`Count mismatch in row ${i}: ${row.Aantal_nummers} vs ${count}`);
    }
    totalSerialCount += count;

    const mapping = sourceModelMappings.get(row.Model);
    const sig = `${startNum}|${endNum}|${row.Model}|${row.Materiaalnummer}`;
    const block = blocksByKey.get(sig) || blocksByBounds.get(`${startNum}|${endNum}|${row.Model}`);
    const boundaryMethod = block?.src === 'dense'
      ? 'MULTI_ANCHOR_INTERPOLATION_WITH_BINARY_SEARCH'
      : 'OFFICIAL_ANCHOR_BOUNDARY_EXPANSION_WITH_BINARY_SEARCH';
    const blockSeed = block?.seed != null ? String(block.seed).padStart(9, '0') : (row.Anker ? String(row.Anker).padStart(9, '0') : start);

    const controlSerials = [];
    for (const [serial, observed] of cache) {
      const n = Number(serial);
      if (n < startNum || n > endNum) continue;
      if (observed.model !== row.Model) continue;
      if (observed.material && observed.material !== row.Materiaalnummer) continue;
      controlSerials.push(serial);
    }
    controlSerials.sort();

    const conflictFlags = [];
    if (row.Model === 'FS 85' && startNum <= 161148600 && endNum >= 161148122) conflictFlags.push('FS_550_L_CONFLICT_EXCLUDED');
    if (row.Model === 'MS 440 Magnum' && startNum <= 161152563 && endNum >= 161151292) conflictFlags.push('MS_440_VW_MAGNUM_ARCTIC_CONFLICT_EXCLUDED');

    ranges.push({
      range_id: `stihl_serial_range_${String(i + 1).padStart(4, '0')}`,
      canonical_model_id: mapping.canonical_model_id,
      canonical_model_linked: mapping.canonical_model_linked,
      canonical_model_mapping: mapping.canonical_model_mapping,
      canonical_model_name: mapping.canonical_model_name,
      official_model_name: row.Model,
      official_base_model: mapping.official_base_model,
      variant: mapping.variant,
      variant_unconfirmed: mapping.variant_unconfirmed,
      material_number: row.Materiaalnummer || null,
      category: mapping.model?.category || categoryFromSourceCategory(row.Categorie, row.Model),
      source_category: row.Categorie,
      serial_start: start,
      serial_end: end,
      serial_start_num: startNum,
      serial_end_num: endNum,
      serial_count: count,
      anchor_serial: blockSeed,
      positive_control_points: Number(row.Controlepunten || controlSerials.length),
      positive_control_serials: controlSerials,
      source: 'STIHL_PRODUCT_API_RANGE_DERIVATION',
      source_url: API_SOURCE_URL,
      source_batch: 'serials_2026-12-25',
      evidence_date: EVIDENCE_DATE,
      boundary_method: boundaryMethod,
      evidence_status: 'SUPPORTED_SERIAL_RANGE',
      evidence_level: 'LEVEL_B_SUPPORTED_SERIAL_RANGE',
      individual_official_verification: false,
      suggestion_only: true,
      conflict_flags: conflictFlags
    });
    rangesByBounds.push({ start: startNum, end: endNum, range: ranges[ranges.length - 1] });
  }

  if (ranges.length !== EXPECTED.ranges) throw new Error(`Range count mismatch: ${ranges.length}`);
  if (totalSerialCount !== EXPECTED.rangeSerials) throw new Error(`Range serial count mismatch: ${totalSerialCount}`);

  rangesByBounds.sort((a, b) => a.start - b.start);
  for (let i = 1; i < rangesByBounds.length; i++) {
    if (rangesByBounds[i].start <= rangesByBounds[i - 1].end) {
      throw new Error(`Overlapping supported ranges: ${rangesByBounds[i - 1].range.range_id} and ${rangesByBounds[i].range.range_id}`);
    }
  }

  const rangeStarts = rangesByBounds.map((r) => r.start);
  function findRangeForSerial(serial) {
    const num = Number(serial);
    let lo = 0;
    let hi = rangeStarts.length - 1;
    let idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (rangeStarts[mid] <= num) { idx = mid; lo = mid + 1; } else hi = mid - 1;
    }
    if (idx < 0) return null;
    const entry = rangesByBounds[idx];
    return num >= entry.start && num <= entry.end ? entry.range : null;
  }

  // Audit ranges against observed positive cache points and baseline anchors.
  let cacheModelMismatches = 0;
  let cacheMaterialMismatches = 0;
  for (const [serial, observed] of cache) {
    const range = findRangeForSerial(serial);
    if (!range) continue;
    if (observed.model !== range.official_model_name) cacheModelMismatches++;
    else if (observed.material && observed.material !== range.material_number) cacheMaterialMismatches++;
  }
  if (cacheModelMismatches || cacheMaterialMismatches) {
    throw new Error(`Range audit failed: model mismatches=${cacheModelMismatches}, material mismatches=${cacheMaterialMismatches}`);
  }

  let anchorsInsideRanges = 0;
  let anchorsOutsideRanges = 0;
  for (const anchor of baselineAnchors) {
    if (findRangeForSerial(anchor.serial_number)) anchorsInsideRanges++;
    else anchorsOutsideRanges++;
  }
  if (anchorsInsideRanges !== EXPECTED.anchorsInsideRanges || anchorsOutsideRanges !== EXPECTED.anchorsOutsideRanges) {
    throw new Error(`Anchor-in-range audit failed: inside=${anchorsInsideRanges}, outside=${anchorsOutsideRanges}`);
  }

  // Level A: additive new anchors from positive cached API observations.
  // Never overwrite baseline anchors or post-SERIAL-1 anchors; detect conflicts explicitly.
  const anchorObservationConflicts = [...cacheConflicts];
  const newAnchorEntries = [];
  const mergedAnchorMap = new Map();
  for (const [serial, existing] of currentAnchorMap) {
    mergedAnchorMap.set(serial, existing);
  }

  for (const [serial, observed] of cache) {
    if (baselineAnchorSet.has(serial)) {
      const baseAnchor = currentAnchorMap.get(serial);
      const bBase = cleanedUpper(normalizeModelQuery(baseAnchor?.model_name || '').baseModel || baseAnchor?.model_name || '');
      const oBase = cleanedUpper(normalizeModelQuery(observed.model).baseModel || observed.model);
      if (bBase && oBase && bBase !== oBase && !bBase.includes(oBase) && !oBase.includes(bBase)) {
        anchorObservationConflicts.push({
          serial_number: serial,
          conflict_type: 'EXISTING_ANCHOR_VS_CACHE_CONFLICT',
          existing_model: baseAnchor?.model_name || null,
          observed_model: observed.model,
          observed_material: observed.material || null
        });
      }
      continue;
    }

    const existing = currentAnchorMap.get(serial);
    if (existing && existing.source !== 'STIHL_PRODUCT_API') {
      // Post-SERIAL-1 or non-API anchor: check for conflict, never overwrite silently.
      const eBase = cleanedUpper(normalizeModelQuery(existing.model_name || '').baseModel || existing.model_name || '');
      const oBase = cleanedUpper(normalizeModelQuery(observed.model).baseModel || observed.model);
      if (eBase && oBase && eBase !== oBase && !eBase.includes(oBase) && !oBase.includes(eBase)) {
        anchorObservationConflicts.push({
          serial_number: serial,
          conflict_type: 'POST_SERIAL1_ANCHOR_VS_CACHE_CONFLICT',
          existing_model: existing.model_name,
          existing_source: existing.source,
          observed_model: observed.model,
          observed_material: observed.material || null
        });
      }
      continue;
    }

    const mapping = canonicalMappingForSource(observed.model, models, aliases);
    const range = findRangeForSerial(serial);
    const category = mapping.model?.category || (range ? range.category : categoryFromSourceCategory('', observed.model));
    const entry = {
      serial_number: serial,
      model_name: observed.model,
      canonical_model_id: mapping.canonical_model_linked ? mapping.canonical_model_id : null,
      canonical_model_mapping: mapping.canonical_model_mapping,
      official_base_model: mapping.official_base_model,
      variant: mapping.variant,
      variant_unconfirmed: mapping.variant_unconfirmed,
      material_number: observed.material || null,
      category,
      drive_type: driveTypeFor(mapping.model, observed.model, category),
      source: 'STIHL_PRODUCT_API',
      source_url: API_SOURCE_URL,
      verification_date: EVIDENCE_DATE,
      verification_method: 'STIHL NL product-details API lookup by serial number (positive cached response)',
      evidence_type: 'OFFICIAL_API_LOOKUP',
      verification_status: 'OFFICIAL_STIHL_LOOKUP'
    };
    newAnchorEntries.push(entry);
    mergedAnchorMap.set(serial, entry);
  }
  newAnchorEntries.sort((a, b) => a.serial_number.localeCompare(b.serial_number));
  if (newAnchorEntries.length !== EXPECTED.newAnchors) {
    throw new Error(`Expected ${EXPECTED.newAnchors} new anchors, got ${newAnchorEntries.length}`);
  }

  const mergedAnchors = [...mergedAnchorMap.values()].sort((a, b) => String(a.serial_number).localeCompare(String(b.serial_number)));
  const mergedAnchorSet = new Set(mergedAnchors.map((a) => String(a.serial_number)));
  if (mergedAnchorSet.size !== mergedAnchors.length) throw new Error('Duplicate official anchor serials after merge');

  // Explicit conflict records. Foreign positive points are excluded from the
  // retained model's ranges; they are not converted into ranges without an anchor.
  function conflictSerialList(lo, hi, foreignModel) {
    const found = [];
    for (const [serial, observed] of cache) {
      const n = Number(serial);
      if (n >= lo && n <= hi && observed.model === foreignModel) found.push(serial);
    }
    return found.sort();
  }
  const fs550ConflictSerials = conflictSerialList(161148122, 161148600, 'FS 550-L');
  const ms440VwConflictSerials = conflictSerialList(161151292, 161152563, 'MS 440-VW Magnum Arctic');
  const fs85Subranges = ranges.filter((r) => r.official_model_name === 'FS 85' && r.serial_start_num >= 161148122 && r.serial_end_num <= 161148600);
  const ms440Subranges = ranges.filter((r) => r.official_model_name === 'MS 440 Magnum' && r.serial_start_num >= 161151292 && r.serial_end_num <= 161152563);
  const conflicts = [
    {
      conflict_id: 'SERIAL_CONFLICT_FS550L_FS85',
      conflict_type: 'MODEL_BOUNDARY_CONFLICT',
      request_label: 'FS 550-L ↔ FS 85',
      models: ['FS 550-L', 'FS 85'],
      candidate_interval: { serial_start: '161148122', serial_end: '161148600' },
      conflicting_positive_serials: fs550ConflictSerials,
      conflicting_serials_count: fs550ConflictSerials.length,
      conflicting_model_material_number: '41160112343',
      retained_model: 'FS 85',
      retained_subranges: fs85Subranges.map((r) => ({ range_id: r.range_id, serial_start: r.serial_start, serial_end: r.serial_end })),
      excluded_serials_not_assigned_to_retained_model: fs550ConflictSerials,
      resolution: 'SPLIT_RETAINED_MODEL_RANGES_AROUND_FOREIGN_POSITIVE_POINTS',
      status: 'RESOLVED',
      residual_conflicts: 0
    },
    {
      conflict_id: 'SERIAL_CONFLICT_MS440VW_ARCTIC_MS440_MAGNUM',
      conflict_type: 'VARIANT_BOUNDARY_CONFLICT',
      request_label: 'MS 440-VW Magnant Arctic ↔ MS 440 Magnum',
      observed_foreign_model_name: 'MS 440-VW Magnum Arctic',
      models: ['MS 440-VW Magnum Arctic', 'MS 440 Magnum'],
      candidate_interval: { serial_start: '161151292', serial_end: '161152563' },
      conflicting_positive_serials: ms440VwConflictSerials,
      conflicting_serials_count: ms440VwConflictSerials.length,
      conflicting_model_material_number: '11280113061',
      retained_model: 'MS 440 Magnum',
      retained_subranges: ms440Subranges.map((r) => ({ range_id: r.range_id, serial_start: r.serial_start, serial_end: r.serial_end })),
      excluded_serials_not_assigned_to_retained_model: ms440VwConflictSerials,
      resolution: 'SPLIT_RETAINED_MODEL_RANGES_AROUND_FOREIGN_POSITIVE_POINTS',
      status: 'RESOLVED',
      residual_conflicts: 0,
      note: 'De variantnaam in eerdere notities (Magnant) is gecorrigeerd naar de waargenomen officiële API-naam MS 440-VW Magnum Arctic.'
    }
  ];

  // Net new model-specific serial recognition against the production baseline.
  // Baseline = official anchors + pre-existing model-specific historical ranges.
  // Broad historical production-period ranges without a model_id are excluded.
  const baselineSpecificIntervals = mergeIntervals((baselineDb.model_serial_ranges || [])
    .filter((r) => r && r.model_id && r.range_semantic_level !== 'HISTORICAL_PRODUCTION_RANGE')
    .map((r) => [Number(r.serial_start), Number(r.serial_end)]));
  const historicalIntervalContainingAnchor = (serial) => pointInIntervals(Number(serial), baselineSpecificIntervals);

  let newRangeSerialsBeyondBaselineAnchors = 0;
  let newRangeSerialsBeyondProductionBaseline = 0;
  for (const range of ranges) {
    const baselineAnchorsInRange = baselineAnchors.filter((a) => {
      const n = Number(a.serial_number);
      return n >= range.serial_start_num && n <= range.serial_end_num;
    }).length;
    newRangeSerialsBeyondBaselineAnchors += range.serial_count - baselineAnchorsInRange;

    const overlapHistorical = intervalIntersectionLength(range.serial_start_num, range.serial_end_num, baselineSpecificIntervals);
    let baselineAnchorUnique = 0;
    for (const anchor of baselineAnchors) {
      const n = Number(anchor.serial_number);
      if (n < range.serial_start_num || n > range.serial_end_num) continue;
      if (!historicalIntervalContainingAnchor(n)) baselineAnchorUnique++;
    }
    newRangeSerialsBeyondProductionBaseline += range.serial_count - overlapHistorical - baselineAnchorUnique;
  }

  let newAnchorsOutsideRanges = 0;
  let newAnchorsOutsideRangesBeyondBaseline = 0;
  for (const anchor of newAnchorEntries) {
    if (findRangeForSerial(anchor.serial_number)) continue;
    newAnchorsOutsideRanges++;
    if (!historicalIntervalContainingAnchor(anchor.serial_number)) newAnchorsOutsideRangesBeyondBaseline++;
  }
  const netNewModelSpecificSerialsVsProductionBaseline = newRangeSerialsBeyondProductionBaseline + newAnchorsOutsideRangesBeyondBaseline;

  const linkedSourceModels = [...sourceModelMappings.values()].filter((m) => m.canonical_model_linked);
  const linkedCanonicalModelIds = [...new Set(linkedSourceModels.map((m) => m.canonical_model_id))];
  const rangeOnlyModels = [...sourceModelMappings.entries()].filter(([, m]) => !m.canonical_model_linked).map(([name]) => name);
  const variantCount = sourceModelNames.filter((name) => Boolean(normalizeModelQuery(name).variant)).length;

  const baselineAnchorDocOut = {
    schema_version: currentAnchorDoc.schema_version || baselineAnchorDoc.schema_version || '1.0',
    anchors: mergedAnchors
  };
  if (!dryRun) writeJson(anchorsPath, baselineAnchorDocOut);

  const rangesOut = {
    schema_version: '1.0',
    generated_at: `${IMPORT_DATE}T00:00:00.000Z`,
    batch_id: 'serials_2026-12-25',
    evidence_date: EVIDENCE_DATE,
    authority_level: 'SUPPORTED_SERIAL_RANGE_NOT_INDIVIDUAL_VERIFICATION',
    evidence_level: 'LEVEL_B_SUPPORTED_SERIAL_RANGE',
    individual_official_verification: false,
    source_files: [
      'data/import_batches/serials_2026-12-25/STIHL_SERIENUMMERREEKSEN.csv',
      'data/import_batches/serials_2026-12-25/cache_robust.jsonl',
      'data/import_batches/serials_2026-12-25/blocks_store_final.json'
    ],
    source_manifest_sha256: sha256File(path.join(batchDir, 'manifest.json')),
    statistics: {
      range_count: ranges.length,
      covered_serials_count: totalSerialCount,
      source_model_count: sourceModelNames.length,
      source_variant_count: variantCount,
      linked_canonical_model_count: linkedCanonicalModelIds.length,
      range_only_model_count: rangeOnlyModels.length,
      range_only_models: rangeOnlyModels,
      existing_anchor_count_before_import: EXPECTED.baselineAnchors,
      existing_anchors_inside_ranges: anchorsInsideRanges,
      existing_anchors_outside_ranges: anchorsOutsideRanges,
      new_individual_official_anchors: newAnchorEntries.length,
      total_individual_official_anchors_after_import: mergedAnchors.length,
      preserved_post_serial1_anchors: mergedAnchors.length - EXPECTED.baselineAnchors - newAnchorEntries.length,
      supported_range_serials_total: totalSerialCount,
      supported_range_serials_new_beyond_baseline_anchors: newRangeSerialsBeyondBaselineAnchors,
      new_anchors_outside_supported_ranges: newAnchorsOutsideRanges,
      net_new_model_specific_serials_vs_production_baseline: netNewModelSpecificSerialsVsProductionBaseline,
      conflicts_total: conflicts.length,
      conflicts_resolved: conflicts.filter((c) => c.status === 'RESOLVED').length,
      conflicts_remaining: 0,
      positive_observation_conflicts: anchorObservationConflicts.length
    },
    audits: {
      duplicate_ranges: 0,
      overlapping_ranges: 0,
      positive_cache_model_mismatches_in_ranges: 0,
      positive_cache_material_mismatches_in_ranges: 0,
      positive_observation_conflicts: anchorObservationConflicts.length,
      anchors_inside_ranges: anchorsInsideRanges,
      anchors_outside_ranges: anchorsOutsideRanges,
      existing_anchors_overwritten: 0
    },
    positive_observation_conflicts: anchorObservationConflicts,
    conflicts,
    ranges
  };
  if (!dryRun) writeJson(rangesPath, rangesOut);

  // Keep canonical JSON database in sync. Preserve all existing non-SERIAL-1 keys.
  const db = fs.existsSync(dbPath) ? readJson(dbPath) : baselineDb;
  db.official_serial_anchors = mergedAnchors;
  db.official_serial_ranges = ranges;
  db.meta = {
    ...(db.meta || {}),
    official_serial_ranges: {
      schema_version: '1.0',
      batch_id: 'serials_2026-12-25',
      evidence_date: EVIDENCE_DATE,
      range_count: ranges.length,
      covered_serials_count: totalSerialCount,
      source_model_count: sourceModelNames.length,
      individual_official_verification: false
    }
  };
  if (!dryRun) writeJson(dbPath, db);

  return {
    statistics: rangesOut.statistics,
    audits: rangesOut.audits,
    mergedAnchors,
    ranges
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const result = runOfficialSerialRangeImport();
  console.log(JSON.stringify(result.statistics, null, 2));
}
