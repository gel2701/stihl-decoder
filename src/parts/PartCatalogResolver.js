import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

import { PartNormalizer, FITMENT_SCOPES } from './PartNormalizer.js';
import { SectionNormalizer } from './SectionNormalizer.js';
import { PartNameNormalizer } from './PartNameNormalizer.js';
import { SectionResolutionRegistry } from './SectionResolutionRegistry.js';
import { isPartIndexable, getIndexablePartEntry } from '../seo/PartIndexationRegistry.js';
import { normalizeModelQuery } from '../modelNormalizer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const defaultPartsPath = path.resolve(__dirname, '..', '..', 'data', 'parts_catalog.json');
const defaultFitmentsPath = path.resolve(__dirname, '..', '..', 'data', 'model_part_fitments.json');
const defaultConfigurationsPath = path.resolve(__dirname, '..', '..', 'data', 'parts_model_configurations.json');
const defaultSupersessionsPath = path.resolve(__dirname, '..', '..', 'data', 'parts_supersessions.json');
const defaultFitmentModelIndexPath = path.resolve(__dirname, '..', '..', 'data', 'fitment_model_index.json');
const defaultVariantsPath = path.resolve(__dirname, '..', '..', 'data', 'parts_model_variants.json');
const defaultSerial2AssocPath = path.resolve(__dirname, '..', '..', 'data', 'serial2_model_part_associations.json');

/**
 * Lightweight precomputed index of canonical model IDs with verified renderable catalog parts or configurations.
 * Prevents synchronous decompression of 110MB+ fitment shards during cold homepage and serial decodes.
 */
export const RENDERABLE_CATALOG_MODELS = new Set([
  "009", "017", "018", "026", "036", "044", "046", "088",
  "bg_56", "bg_66", "bg_86", "bge_71",
  "br_420", "br_500", "br_550", "br_600", "br_700",
  "fr_410",
  "fs_100", "fs_120", "fs_131", "fs_200", "fs_251", "fs_350", "fs_38", "fs_410", "fs_460", "fs_490", "fs_55", "fs_80", "fs_85",
  "fsa_135", "fsa_45", "fse_60",
  "hla_56", "hla_66", "hos", "hs_45", "hse_52",
  "ms_162", "ms_170", "ms_172", "ms_180", "ms_182", "ms_200", "ms_201", "ms_210", "ms_212", "ms_230", "ms_250", "ms_251", "ms_260", "ms_261", "ms_270", "ms_280", "ms_290", "ms_310", "ms_311", "ms_340", "ms_341", "ms_360", "ms_361", "ms_362", "ms_390", "ms_440", "ms_441", "ms_460", "ms_461", "ms_462", "ms_661", "msa_190",
  "sh_56", "sh_86", "sha_56",
  "sr_430", "sr_450",
  "ts_410", "ts_420", "tsa_230",
  "ap_300_s", "ar_3000_l", "usg"
]);

try {
  if (fs.existsSync(defaultFitmentModelIndexPath)) {
    const idxDoc = JSON.parse(fs.readFileSync(defaultFitmentModelIndexPath, 'utf8'));
    if (Array.isArray(idxDoc.canonical_model_ids)) {
      for (const cid of idxDoc.canonical_model_ids) {
        if (cid) RENDERABLE_CATALOG_MODELS.add(cid);
      }
    }
  }
} catch (_) {
  // Fallback safely to static seed set
}

let cachedSerial2Associations = null;
let cachedSerial2AllCandidates = null;
function loadSerial2Associations() {
  if (cachedSerial2Associations !== null) return cachedSerial2Associations;
  cachedSerial2Associations = new Map();
  cachedSerial2AllCandidates = new Map();
  try {
    if (fs.existsSync(defaultSerial2AssocPath)) {
      const doc = JSON.parse(fs.readFileSync(defaultSerial2AssocPath, 'utf8'));
      const modelsObj = doc?.models || {};
      for (const [key, list] of Object.entries(modelsObj)) {
        if (!Array.isArray(list) || list.length === 0) continue;
        cachedSerial2AllCandidates.set(key, list);
        const verified = list.filter((item) => {
          if (!item) return false;
          if (item.compatibility_status) {
            return item.compatibility_status === 'VERIFIED' && item.fitment_scope === 'BASE_MODEL_CONFIRMED';
          }
          return item.fitment_scope === 'BASE_MODEL_CONFIRMED';
        });
        if (verified.length > 0) {
          cachedSerial2Associations.set(key, verified);
          RENDERABLE_CATALOG_MODELS.add(key);
        }
      }
    }
  } catch (_) {
    cachedSerial2Associations = new Map();
    cachedSerial2AllCandidates = new Map();
  }
  return cachedSerial2Associations;
}

let cachedPartsCatalog = null;
let cachedPartsMap = null;
let cachedFitments = null;
let cachedFitmentsByPartMap = null;
let cachedFitmentsByModelMap = null;
let cachedConfigurations = null;
let cachedSupersessionsMap = null;
let cachedVariantToBaseMap = null;
let cachedPartSummarySourceMap = null;
let cachedPartCompatSummaryMap = new Map();
let cachedVariantNames = null;

function loadDefaultSupersessionsData() {
  if (cachedSupersessionsMap === null) {
    cachedSupersessionsMap = new Map();
    try {
      if (fs.existsSync(defaultSupersessionsPath)) {
        const doc = JSON.parse(fs.readFileSync(defaultSupersessionsPath, 'utf8'));
        if (Array.isArray(doc.relations)) {
          for (const rel of doc.relations) {
            cachedSupersessionsMap.set(rel.from_part, rel);
          }
        }
      }
    } catch (e) {
      cachedSupersessionsMap = new Map();
    }
  }
}

/**
 * Returns the public, scope-compatible verified supersession for a part, so
 * the position viewer can show a replacement number without widening
 * compatibility beyond the relation's documented model scope.
 */
function resolvePublicSupersession(partNumber, canonicalModelId = null) {
  loadDefaultSupersessionsData();
  const rel = cachedSupersessionsMap?.get(partNumber) || null;
  if (!rel || !rel.public_active || !rel.to_part) return null;
  const scopeModels = Array.isArray(rel.scope?.model_ids) ? rel.scope.model_ids : [];
  if (canonicalModelId && scopeModels.length > 0) {
    const normalizeModel = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    const targetModel = normalizeModel(canonicalModelId);
    if (!scopeModels.some((id) => normalizeModel(id) === targetModel)) return null;
  }
  return {
    replaced_by: rel.to_part,
    relation: rel.relation || null,
    source_document: rel.source_document || null,
    source_id: rel.source_id || null
  };
}

function buildTechnicalProfile(part, fitments, compatibleModels) {
  loadDefaultSupersessionsData();
  const canonicalPartNo = part.part_number;
  const partNameRaw = part.part_name || '';
  const displayName = PartNameNormalizer.normalizeDisplayName(partNameRaw, canonicalPartNo);

  const qualityStatus = PartNameNormalizer.assessQuality(partNameRaw, canonicalPartNo);

  const meaningfulSections = new Set();
  const diagramContexts = [];
  const configs = new Set();

  for (const f of fitments) {
    const secState = SectionResolutionRegistry.resolveFitmentSections(f);
    for (const rs of secState.resolved_sections) {
      if (rs.section_name) {
        meaningfulSections.add(rs.section_name);
      }
    }
    if (f.configuration_key) {
      configs.add(f.configuration_key);
    }
    const pos = PartNormalizer.normalizeDiagramPosition(f.diagram_position);
    if (pos) {
      if (secState.resolved_sections.length > 0) {
        for (const rs of secState.resolved_sections) {
          diagramContexts.push({
            canonical_model_id: f.canonical_model_id,
            configuration_key: f.configuration_key || null,
            configuration_name: f.configuration_name || null,
            section_name: rs.section_name,
            diagram_position: pos
          });
        }
      } else {
        diagramContexts.push({
          canonical_model_id: f.canonical_model_id,
          configuration_key: f.configuration_key || null,
          configuration_name: f.configuration_name || null,
          section_name: secState.primary_section_canonical || f.section_name,
          diagram_position: pos
        });
      }
    }
  }

  const supersessionRel = cachedSupersessionsMap?.get(canonicalPartNo) || null;

  return {
    canonical_part_number: canonicalPartNo,
    display_name: displayName,
    part_name_raw: partNameRaw,
    name_quality_status: qualityStatus,
    quality_status: qualityStatus,
    model_count: compatibleModels.length,
    fitment_count: fitments.length,
    configuration_count: configs.size,
    sections: Array.from(meaningfulSections),
    canonical_sections: Array.from(meaningfulSections),
    has_meaningful_position: diagramContexts.length > 0,
    diagram_contexts: diagramContexts,
    supersession: supersessionRel ? {
      replaced_by: supersessionRel.to_part,
      relation: supersessionRel.relation,
      evidence_status: supersessionRel.evidence_status,
      source_id: supersessionRel.source_id,
      source_document: supersessionRel.source_document,
      provenance_status: supersessionRel.provenance_status || 'PROVENANCE_NOT_RECONFIRMED',
      applicability: supersessionRel.applicability || 'EVIDENCE_ONLY_SCOPE_UNRESOLVED',
      public_active: Boolean(supersessionRel.public_active),
      scope: supersessionRel.scope || {
        model_ids: [],
        variant_keys: [],
        configuration_keys: [],
        serial_condition: null
      },
      target_in_catalog: supersessionRel.target_in_catalog,
      active_in_catalog: supersessionRel.active_in_catalog
    } : null,
    evidence_summary: {
      sources: part.sources || ['sparepartsworld'],
      has_real_positions: diagramContexts.length > 0,
      has_canonical_section: meaningfulSections.size > 0
    }
  };
}

function readShardFile(filePath) {
  if (!fs.existsSync(filePath)) return [];
  if (filePath.endsWith('.gz')) {
    const raw = fs.readFileSync(filePath);
    const unzipped = zlib.gunzipSync(raw).toString('utf8');
    if (filePath.includes('.jsonl')) {
      const items = [];
      const lines = unzipped.split('\n');
      let lineNum = 0;
      for (const line of lines) {
        lineNum++;
        const trimmed = line.trim();
        if (trimmed) {
          try {
            items.push(JSON.parse(trimmed));
          } catch (err) {
            throw new Error(`Failed to parse JSONL in ${filePath} at line ${lineNum}: ${err.message}`);
          }
        }
      }
      return items;
    } else {
      const parsed = JSON.parse(unzipped);
      return Array.isArray(parsed.items) ? parsed.items : (Array.isArray(parsed.fitments) ? parsed.fitments : (Array.isArray(parsed.observations) ? parsed.observations : []));
    }
  } else {
    const content = fs.readFileSync(filePath, 'utf8');
    if (filePath.endsWith('.jsonl')) {
      const items = [];
      const lines = content.split('\n');
      let lineNum = 0;
      for (const line of lines) {
        lineNum++;
        const trimmed = line.trim();
        if (trimmed) {
          try {
            items.push(JSON.parse(trimmed));
          } catch (err) {
            throw new Error(`Failed to parse JSONL in ${filePath} at line ${lineNum}: ${err.message}`);
          }
        }
      }
      return items;
    }
    const doc = JSON.parse(content);
    return Array.isArray(doc.items) ? doc.items : (Array.isArray(doc.fitments) ? doc.fitments : (Array.isArray(doc.observations) ? doc.observations : []));
  }
}

function loadDefaultPartsData() {
  if (cachedPartsCatalog === null) {
    try {
      if (fs.existsSync(defaultPartsPath)) {
        const doc = JSON.parse(fs.readFileSync(defaultPartsPath, 'utf8'));
        cachedPartsCatalog = Array.isArray(doc.parts) ? doc.parts : [];
      } else {
        cachedPartsCatalog = [];
      }
    } catch (e) {
      cachedPartsCatalog = [];
    }
    cachedPartsMap = new Map();
    for (const p of cachedPartsCatalog) {
      cachedPartsMap.set(p.part_number, p);
    }
  }

  if (cachedFitments === null) {
    try {
      if (fs.existsSync(defaultFitmentsPath)) {
        const doc = JSON.parse(fs.readFileSync(defaultFitmentsPath, 'utf8'));
        if (Array.isArray(doc.fitments)) {
          cachedFitments = doc.fitments;
        } else if (Array.isArray(doc.shard_files)) {
          const dir = path.dirname(defaultFitmentsPath);
          const all = [];
          for (const sFile of doc.shard_files) {
            const sPath = path.join(dir, sFile);
            all.push(...readShardFile(sPath));
          }
          cachedFitments = all;
        } else {
          cachedFitments = [];
        }
      } else {
        cachedFitments = [];
      }
    } catch (e) {
      cachedFitments = [];
    }
    cachedFitmentsByPartMap = new Map();
    cachedFitmentsByModelMap = new Map();
    for (const f of cachedFitments) {
      if (!cachedFitmentsByPartMap.has(f.part_number)) {
        cachedFitmentsByPartMap.set(f.part_number, []);
      }
      cachedFitmentsByPartMap.get(f.part_number).push(f);

      const mKey = f.canonical_model_id;
      if (!cachedFitmentsByModelMap.has(mKey)) {
        cachedFitmentsByModelMap.set(mKey, []);
      }
      cachedFitmentsByModelMap.get(mKey).push(f);
    }

    const serial2Map = loadSerial2Associations();
    for (const [mKey, list] of serial2Map) {
      if (!cachedFitmentsByModelMap.has(mKey) || cachedFitmentsByModelMap.get(mKey).length === 0) {
        cachedFitmentsByModelMap.set(mKey, list);
      }
      for (const f of list) {
        if (!f || !f.part_number) continue;
        if (!cachedFitmentsByPartMap.has(f.part_number)) {
          cachedFitmentsByPartMap.set(f.part_number, []);
        }
        const existing = cachedFitmentsByPartMap.get(f.part_number);
        if (!existing.some((e) => e.canonical_model_id === f.canonical_model_id)) {
          existing.push(f);
        }
      }
    }
  }
}

function loadDefaultConfigurationsData() {
  if (cachedConfigurations === null) {
    try {
      if (fs.existsSync(defaultConfigurationsPath)) {
        const doc = JSON.parse(fs.readFileSync(defaultConfigurationsPath, 'utf8'));
        cachedConfigurations = Array.isArray(doc.configurations) ? doc.configurations : [];
      } else {
        cachedConfigurations = [];
      }
    } catch (e) {
      cachedConfigurations = [];
    }
  }
}

function normalizeModelKey(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

/**
 * Verified variant registry: maps a composed variant id (e.g. ms_201_t) to its
 * base family and explicit variant key. Source diagrams sometimes key parts per
 * variant id while every fitment is stored on the base family.
 */
function loadDefaultVariantData() {
  if (cachedVariantToBaseMap === null) {
    cachedVariantToBaseMap = new Map();
    try {
      if (fs.existsSync(defaultVariantsPath)) {
        const doc = JSON.parse(fs.readFileSync(defaultVariantsPath, 'utf8'));
        const variants = Array.isArray(doc) ? doc : (Array.isArray(doc.variants) ? doc.variants : []);
        for (const variant of variants) {
          const baseId = normalizeModelKey(variant.canonical_model_id);
          const variantKey = normalizeModelKey(variant.variant_key);
          if (!baseId || !variantKey || variantKey === 'base') continue;
          const composedId = `${baseId}_${variantKey}`;
          if (!cachedVariantToBaseMap.has(composedId)) {
            cachedVariantToBaseMap.set(composedId, { base_model_id: baseId, variant_key: variantKey });
          }
        }
      }
    } catch (_) {
      cachedVariantToBaseMap = new Map();
    }
  }
  return cachedVariantToBaseMap;
}

function resolveVariantFamilyEntry(rawValue) {
  const key = normalizeModelKey(rawValue);
  if (!key) return null;
  return loadDefaultVariantData().get(key) || null;
}

/**
 * Registered variant names: maps a composed variant id (e.g. ms_180_c_e) to the
 * variant name that the verified variant registry itself documents. Only entries
 * with an explicit variant name are returned, so a uitvoering label is never
 * derived from a slug or invented.
 */
function loadDefaultVariantNames() {
  if (cachedVariantNames === null) {
    cachedVariantNames = new Map();
    try {
      if (fs.existsSync(defaultVariantsPath)) {
        const doc = JSON.parse(fs.readFileSync(defaultVariantsPath, 'utf8'));
        const variants = Array.isArray(doc) ? doc : (Array.isArray(doc.variants) ? doc.variants : []);
        for (const variant of variants) {
          const baseId = normalizeModelKey(variant.canonical_model_id);
          const variantKey = normalizeModelKey(variant.variant_key);
          if (!baseId || !variantKey || variantKey === 'base') continue;
          const composedId = `${baseId}_${variantKey}`;
          if (variant.variant_name && !cachedVariantNames.has(composedId)) {
            cachedVariantNames.set(composedId, variant.variant_name);
          }
        }
      }
    } catch (_) {
      cachedVariantNames = new Map();
    }
  }
  return cachedVariantNames;
}

function filterFitmentsForModel(allModelFitments, variantKey, configurationKey) {
  const cleanVar = variantKey && variantKey !== 'base' ? variantKey.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') : null;
  const cleanCfg = configurationKey && configurationKey !== 'base' ? configurationKey.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') : null;

  return allModelFitments.filter(f => {
    const fVar = (f.variant_key || 'base').toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const fCfg = f.configuration_key ? f.configuration_key.toLowerCase().replace(/[^a-z0-9]+/g, '_') : null;

    if (cleanCfg) {
      // Configuration query: must match EXACT_CONFIGURATION and exact normalized configuration_key
      if (f.fitment_scope !== FITMENT_SCOPES.EXACT_CONFIGURATION) return false;
      if (!fCfg) return false;
      if (fCfg !== cleanCfg) return false;
      if (cleanVar && fVar !== cleanVar && fVar !== 'base') return false;
      return true;
    }

    if (cleanVar) {
      // Variant query: must match variant and not be restricted to a specific configuration
      if (fVar !== cleanVar) return false;
      if (fCfg && fCfg !== 'base') return false;
      return f.fitment_scope === FITMENT_SCOPES.EXACT_VARIANT || f.fitment_scope === FITMENT_SCOPES.MULTI_VARIANT_EXPLICIT;
    }

    // Base model query: only BASE_MODEL_CONFIRMED with no variant and no configuration
    if (fVar !== 'base') return false;
    if (fCfg && fCfg !== 'base') return false;
    return f.fitment_scope === FITMENT_SCOPES.BASE_MODEL_CONFIRMED;
  });
}

/**
 * Matches fitments for a model, variant and optional configuration. When the
 * source only registers parts per exact configuration (no variant-level rows),
 * those verified configuration fitments are the variant's catalog instead of an
 * empty list.
 */
function resolveMatchingFitments(allModelFitments, variantKey, configurationKey) {
  const matchingFitments = filterFitmentsForModel(allModelFitments, variantKey, configurationKey);
  if (matchingFitments.length > 0 || !variantKey || configurationKey) return matchingFitments;

  const cleanVar = normalizeModelKey(variantKey);
  if (!cleanVar) return matchingFitments;

  return allModelFitments.filter((f) => {
    const fitmentVar = (f.variant_key || 'base').toLowerCase().replace(/[^a-z0-9]+/g, '_');
    return fitmentVar === cleanVar && f.fitment_scope === FITMENT_SCOPES.EXACT_CONFIGURATION;
  });
}



export const MULTILINGUAL_TECHNICAL_SYNONYMS = {
  // Dutch -> English
  'carburateur': 'carburetor',
  'carburateurs': 'carburetor',
  'koppeling': 'clutch',
  'koppelingen': 'clutch',
  'bougie': 'spark plug',
  'bougies': 'spark plug',
  'luchtfilter': 'air filter',
  'luchtfilters': 'air filter',
  'brandstoffilter': 'fuel filter',
  'brandstoffilters': 'fuel filter',
  'benzinefilter': 'fuel filter',
  'benzinefilters': 'fuel filter',
  'oliefilter': 'oil filter',
  'oliefilters': 'oil filter',
  'oliepomp': 'oil pump',
  'oliepompen': 'oil pump',
  'zaagblad': 'guide bar',
  'zaagbladen': 'guide bar',
  'zwaard': 'guide bar',
  'zwaarden': 'guide bar',
  'zaagketting': 'chain',
  'zaagkettingen': 'chain',
  'ketting': 'chain',
  'kettingen': 'chain',
  'kettingwiel': 'sprocket',
  'kettingwielen': 'sprocket',
  'tandwiel': 'sprocket',
  'tandwielen': 'sprocket',
  'rondsel': 'sprocket',
  'startkoord': 'rope',
  'startkoorden': 'rope',
  'trekkoord': 'rope',
  'trekkoorden': 'rope',
  'starter': 'starter',
  'starters': 'starter',
  'trekstarter': 'starter',
  'handstarter': 'starter',
  'pakking': 'gasket',
  'pakkingen': 'gasket',
  'pakkingset': 'gasket set',
  'membraan': 'diaphragm',
  'membranen': 'diaphragm',
  'membraanset': 'diaphragm',
  'veer': 'spring',
  'veren': 'spring',
  'trekveer': 'spring',
  'cilinder': 'cylinder',
  'cilinders': 'cylinder',
  'cilinderset': 'cylinder',
  'zuiger': 'piston',
  'zuigers': 'piston',
  'zuigerveer': 'piston ring',
  'zuigerveren': 'piston ring',
  'uitlaat': 'muffler',
  'uitlaten': 'muffler',
  'demper': 'muffler',
  'dempers': 'muffler',
  'krukas': 'crankshaft',
  'krukassen': 'crankshaft',
  'kettingrem': 'chain brake',
  'remband': 'brake band',
  'ontsteking': 'ignition',
  'ontstekingsmodule': 'ignition module',
  'bobine': 'ignition module',
  'vliegwiel': 'flywheel',
  'kettingdeksel': 'clutch cover',
  'koppelingsdeksel': 'clutch cover',
  'handgreep': 'handle',
  'beugelgreep': 'handlebar',
  'handbeschermer': 'hand guard',
  'schakelaar': 'switch',
  'stopschakelaar': 'switch',
  'gashendel': 'throttle trigger',
  'gastrekker': 'throttle trigger',
  'tankdop': 'filler cap',
  'oliedop': 'oil cap',
  'benzinedop': 'fuel cap',
  'slang': 'hose',
  'brandstofslang': 'fuel hose',
  'olieslang': 'oil hose',
  'aanzuigslang': 'intake hose',
  'spruitstuk': 'manifold',
  'keerring': 'oil seal',
  'keerringen': 'oil seal',
  'oliekering': 'oil seal',
  'lager': 'bearing',
  'lagers': 'bearing',
  'kogellager': 'ball bearing',
  'naaldlager': 'needle bearing',

  // German -> English
  'vergaser': 'carburetor',
  'kupplung': 'clutch',
  'kupplungen': 'clutch',
  'fliehkraftkupplung': 'clutch',
  'zündkerze': 'spark plug',
  'zündkerzen': 'spark plug',
  'kerze': 'spark plug',
  'luftfilter': 'air filter',
  'kraftstofffilter': 'fuel filter',
  'benzinfilter': 'fuel filter',
  'kraftstoffschlauch': 'fuel hose',
  'benzinschlauch': 'fuel hose',
  'ölfilter': 'oil filter',
  'ölpumpe': 'oil pump',
  'ölpumpen': 'oil pump',
  'führungsschiene': 'guide bar',
  'führungsschienen': 'guide bar',
  'schwert': 'guide bar',
  'schwerter': 'guide bar',
  'sägekette': 'chain',
  'sägeketten': 'chain',
  'kette': 'chain',
  'ketten': 'chain',
  'kettenrad': 'sprocket',
  'ritzel': 'sprocket',
  'anwerfseil': 'rope',
  'starterseil': 'rope',
  'anwerfer': 'starter',
  'seilzugstarter': 'starter',
  'rückholfeder': 'rewind spring',
  'dichtung': 'gasket',
  'dichtungen': 'gasket',
  'dichtsatz': 'gasket set',
  'membran': 'diaphragm',
  'membrane': 'diaphragm',
  'membransatz': 'diaphragm',
  'feder': 'spring',
  'federn': 'spring',
  'zylinder': 'cylinder',
  'kolben': 'piston',
  'kolbenring': 'piston ring',
  'kolbenringe': 'piston ring',
  'auspuff': 'muffler',
  'schalldämpfer': 'muffler',
  'kurbelwelle': 'crankshaft',
  'kettenbremse': 'chain brake',
  'bremsband': 'brake band',
  'zündung': 'ignition',
  'zündspule': 'ignition module',
  'zündmodul': 'ignition module',
  'polrad': 'flywheel',
  'schwungrad': 'flywheel',
  'kettenraddeckel': 'clutch cover',
  'kupplungsdeckel': 'clutch cover',
  'griffrahmen': 'handle',
  'rohrgriff': 'handlebar',
  'handschutz': 'hand guard',
  'schalter': 'switch',
  'stoppschalter': 'switch',
  'gashebel': 'throttle trigger',
  'gasbetätigung': 'throttle trigger',
  'tankverschluss': 'filler cap',
  'tankdeckel': 'filler cap',
  'öldeckel': 'oil cap',
  'kraftstoffdeckel': 'fuel cap',
  'schlauch': 'hose',
  'ansaugstutzen': 'manifold',
  'krümmer': 'manifold',
  'wellendichtring': 'oil seal',
  'simmerring': 'oil seal',
  'wellendichtringe': 'oil seal',
  'kugellager': 'ball bearing',
  'nadellager': 'needle bearing',
  'rillenkugellager': 'grooved ball bearing',
  'ontstekingsspoel': 'ignition coil',
  'zündspule': 'ignition coil',
  'zundspule': 'ignition coil',
  'trekstarter': 'recoil starter',
  'repeteerstarter': 'recoil starter',
  'anwerfer': 'recoil starter',
  'seilzugstarter': 'recoil starter',
  'handstarter': 'rewind starter',
  'koppelingstrommel': 'clutch drum',
  'kupplungstrommel': 'clutch drum',
  'wormwiel': 'worm gear',
  'schnecke': 'worm gear',
  'inlaatspruitstuk': 'intake manifold',
  'ansaugstutzen': 'intake manifold',
  'starterklink': 'starter pawl',
  'sperrklinke': 'starter pawl',
  'kettingspanner': 'chain tensioner',
  'kettenspanner': 'chain tensioner',
  'zuigerset': 'piston kit',
  'kolbensatz': 'piston kit',
  'onderhoudsset': 'service kit',
  'kabelboom': 'wiring harness',
  'trillingsdemper': 'annular buffer',
  'oliekeerring': 'oil seal',
  'groefkogellager': 'grooved ball bearing',
  'regelmembraan': 'metering diaphragm',
  'pompmembraan': 'pump diaphragm',
  'cilinderpakking': 'cylinder gasket',
  'uitlaatpakking': 'muffler gasket',
  'drijfstang': 'connecting rod',
  'pleuel': 'connecting rod',
  'pleuelstange': 'connecting rod',
  // UX-1: German/English trade and manufacturer terms used by real visitors.
  'griffschale': 'handgreep-schaaldeel',
  'handgreep-schaaldeel': 'griffschale',
  'handgreepkap': 'handgreep',
  'griffgehaeuse': 'handgreephuis',
  // Carburetor manufacturers used in model specifications and visitor queries.
  'walbro': 'carburateur',
  'zama': 'carburateur',
  'tillotson': 'carburateur',
  'carburettor': 'carburateur',
  'carburetor': 'carburateur'
};

const SEARCH_EQUIVALENCE_CLUSTERS = [];
const TERM_TO_CLUSTER_MAP = new Map();

function buildSearchEquivalenceIndex() {
  if (SEARCH_EQUIVALENCE_CLUSTERS.length > 0) return;
  const glossaryTerms = typeof PartNameNormalizer.getGlossaryTerms === 'function' ? PartNameNormalizer.getGlossaryTerms() : [];
  const addDiacriticVariants = (s) => {
    const lc = String(s || '').trim().toLowerCase();
    if (!lc) return [];
    const plain = lc.replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss');
    return plain !== lc ? [lc, plain] : [lc];
  };

  for (const entry of glossaryTerms) {
    const cluster = new Set();
    for (const term of [entry.nl, ...(entry.en || []), ...(entry.de || [])]) {
      for (const variant of addDiacriticVariants(term)) {
        cluster.add(variant);
      }
    }
    const clusterArr = Array.from(cluster);
    if (clusterArr.length > 0) {
      SEARCH_EQUIVALENCE_CLUSTERS.push(clusterArr);
      for (const alias of clusterArr) {
        if (!TERM_TO_CLUSTER_MAP.has(alias)) {
          TERM_TO_CLUSTER_MAP.set(alias, clusterArr);
        }
        if (entry.en && entry.en[0] && !MULTILINGUAL_TECHNICAL_SYNONYMS[alias] && alias !== entry.en[0].toLowerCase()) {
          MULTILINGUAL_TECHNICAL_SYNONYMS[alias] = entry.en[0].toLowerCase();
        }
      }
    }
  }
}
buildSearchEquivalenceIndex();

function resolveEquivalentSearchTerms(componentTerm) {
  const clean = String(componentTerm || '').trim().toLowerCase();
  const plain = clean.replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss');
  const translated = MULTILINGUAL_TECHNICAL_SYNONYMS[clean] ||
    MULTILINGUAL_TECHNICAL_SYNONYMS[plain] ||
    (clean.split(/\s+/).map(t => MULTILINGUAL_TECHNICAL_SYNONYMS[t]).filter(Boolean)[0]) ||
    null;
  const directCluster = TERM_TO_CLUSTER_MAP.get(clean) ||
    TERM_TO_CLUSTER_MAP.get(plain) ||
    (translated ? TERM_TO_CLUSTER_MAP.get(translated.toLowerCase()) : null);
  const terms = new Set([clean]);
  if (translated) terms.add(translated.toLowerCase());
  if (directCluster) {
    for (const a of directCluster) terms.add(a);
  }
  // UX-1: expand cluster members for every term added above (for example
  // 'walbro' -> 'carburateur' -> carburetor/carburettor/vergaser).
  for (const term of Array.from(terms)) {
    const cluster = TERM_TO_CLUSTER_MAP.get(term);
    if (cluster) for (const alias of cluster) terms.add(alias);
  }
  return {
    translated,
    terms: Array.from(terms).filter(t => t.length >= 2)
  };
}

export class PartCatalogResolver {
  constructor(partsCatalog = null, fitments = null) {
    this.partsCatalog = Array.isArray(partsCatalog?.parts) ? partsCatalog.parts : (Array.isArray(partsCatalog) ? partsCatalog : null);
    if (Array.isArray(fitments?.fitments)) {
      this.fitments = fitments.fitments;
    } else if (Array.isArray(fitments?.items)) {
      this.fitments = fitments.items;
    } else if (Array.isArray(fitments)) {
      this.fitments = fitments;
    } else if (Array.isArray(fitments?.shard_files)) {
      const dir = path.dirname(defaultFitmentsPath);
      const all = [];
      for (const sFile of fitments.shard_files) {
        const sPath = path.join(dir, sFile);
        all.push(...readShardFile(sPath));
      }
      this.fitments = all;
    } else {
      this.fitments = null;
    }

    this._indexedPartsMap = null;
    this._indexedFitmentsByPart = null;
    this._indexedFitmentsByModel = null;
  }

  _ensureIndexed() {
    if (!this._indexedPartsMap && this.partsCatalog) {
      this._indexedPartsMap = new Map();
      for (const p of this.partsCatalog) {
        this._indexedPartsMap.set(p.part_number, p);
      }
    }
    if (!this._indexedFitmentsByPart && this.fitments) {
      this._indexedFitmentsByPart = new Map();
      this._indexedFitmentsByModel = new Map();
      for (const f of this.fitments) {
        if (!this._indexedFitmentsByPart.has(f.part_number)) {
          this._indexedFitmentsByPart.set(f.part_number, []);
        }
        this._indexedFitmentsByPart.get(f.part_number).push(f);

        const mKey = f.canonical_model_id;
        if (!this._indexedFitmentsByModel.has(mKey)) {
          this._indexedFitmentsByModel.set(mKey, []);
        }
        this._indexedFitmentsByModel.get(mKey).push(f);
      }
    }
  }

  resolvePartNumber(rawPartNumber, database = null) {
    if (database) {
      return PartCatalogResolver.resolvePartNumber(rawPartNumber, database);
    }
    const canonicalPartNo = PartNormalizer.normalizePartNumber(rawPartNumber);
    if (!canonicalPartNo) return { found: false, part_number: null, fitments: [] };

    if (this.partsCatalog && this.fitments) {
      this._ensureIndexed();
      const part = this._indexedPartsMap.get(canonicalPartNo);
      if (!part) return { found: false, part_number: null, fitments: [] };

      const fitments = this._indexedFitmentsByPart.get(canonicalPartNo) || [];
      const modelMap = new Map();
      for (const f of fitments) {
        const mId = f.canonical_model_id;
        if (!modelMap.has(mId)) {
          modelMap.set(mId, {
            model_id: mId,
            model_name: mId.replace(/_/g, ' ').toUpperCase(),
            variants: new Set(),
            configurations: new Set(),
            sections: new Set(),
            fitment_count: 0
          });
        }
        const mEntry = modelMap.get(mId);
        mEntry.fitment_count++;
        if (f.variant_key && f.variant_key !== 'base') mEntry.variants.add(f.variant_key);
        if (f.configuration_name) mEntry.configurations.add(f.configuration_name);
        const secState = SectionResolutionRegistry.resolveFitmentSections(f);
        for (const rs of secState.resolved_sections) {
          if (rs.section_name) mEntry.sections.add(rs.section_name);
        }
      }

      const compatibleModels = Array.from(modelMap.values()).map(m => ({
        model_id: m.model_id,
        model_name: m.model_name,
        variants: Array.from(m.variants),
        configurations: Array.from(m.configurations),
        sections: Array.from(m.sections),
        fitment_count: m.fitment_count
      }));

      const techProfile = buildTechnicalProfile(part, fitments, compatibleModels);

      return {
        found: true,
        part_number: part.part_number,
        part_number_display: part.part_number_display || PartNormalizer.formatPartNumber(part.part_number),
        part_name: part.part_name,
        part_name_normalized: part.part_name_normalized,
        source_count: part.source_count,
        fitment_count: fitments.length,
        compatible_models: compatibleModels,
        technical_profile: techProfile,
        fitments: fitments.map(f => {
          const secState = SectionResolutionRegistry.resolveFitmentSections(f);
          const isRealPos = PartNormalizer.isMeaningfulDiagramPosition(f.diagram_position);
          return {
            fitment_id: secState.fitment_id,
            canonical_model_id: f.canonical_model_id,
            variant_key: f.variant_key,
            configuration_key: f.configuration_key || null,
            configuration_name: f.configuration_name || null,
            fitment_scope: f.fitment_scope,
            section_key: secState.primary_section_key,
            section_name: secState.primary_section_canonical || f.section_name,
            section_name_raw: f.section_name,
            section_name_canonical: secState.primary_section_canonical,
            section_resolution_status: secState.status,
            section_resolution_rule: secState.resolution_rule,
            resolved_sections: secState.resolved_sections,
            diagram_position: isRealPos ? f.diagram_position : null,
            diagram_position_raw: f.diagram_position,
            has_meaningful_position: isRealPos,
            quantity: f.quantity,
            source_evidence_status: f.source_evidence_status,
            superseded_by: f.superseded_by || techProfile.supersession?.replaced_by || null
          };
        })
      };
    }

    const res = PartCatalogResolver.resolvePartNumber(rawPartNumber);
    if (!res) return { found: false, part_number: null, fitments: [] };
    return { found: true, ...res };
  }

  getPartsForModel(modelName, variantKey = null, configurationKey = null, database = null) {
    if (configurationKey && typeof configurationKey === 'object' && (configurationKey.parts || configurationKey.model_part_fitments)) {
      database = configurationKey;
      configurationKey = null;
    }
    if (database) {
      return PartCatalogResolver.getPartsForModel(modelName, variantKey, configurationKey, database);
    }
    if (this.partsCatalog && this.fitments) {
      if (!modelName) return [];
      const normId = PartCatalogResolver.resolveCanonicalModelId(modelName);
      this._ensureIndexed();
      const allModelFitments = this._indexedFitmentsByModel?.get(normId) || [];
      const matchingFitments = filterFitmentsForModel(allModelFitments, variantKey, configurationKey);
      return matchingFitments.map(f => {
        const part = this._indexedPartsMap?.get(f.part_number);
        return {
          part_number: f.part_number,
          part_number_display: PartNormalizer.formatPartNumber(f.part_number),
          part_name: part?.part_name || f.section_name,
          section_key: f.section_key,
          section_name: f.section_name,
          diagram_position: f.diagram_position,
          quantity: f.quantity,
          variant_key: f.variant_key,
          configuration_key: f.configuration_key || null,
          configuration_name: f.configuration_name || null,
          fitment_scope: f.fitment_scope,
          source_evidence_status: f.source_evidence_status
        };
      });
    }
    return PartCatalogResolver.getPartsForModel(modelName, variantKey, configurationKey);
  }

  /**
   * Resolves an 11-digit STIHL part number against the harvested catalog and fitment relationships.
   */
  static resolvePartNumber(rawPartNumber, database = null, options = {}) {
    const canonicalPartNo = PartNormalizer.normalizePartNumber(rawPartNumber);
    if (!canonicalPartNo) return null;

    if (database && Array.isArray(database.parts) && Array.isArray(database.model_part_fitments)) {
      const part = database.parts.find(p => p.part_number === canonicalPartNo);
      if (!part) return null;
      const fitments = database.model_part_fitments.filter(f => f.part_number === canonicalPartNo);
      const modelMap = new Map();
      for (const f of fitments) {
        const mId = f.canonical_model_id;
        if (!modelMap.has(mId)) {
          modelMap.set(mId, {
            model_id: mId,
            model_name: mId.replace(/_/g, ' ').toUpperCase(),
            variants: new Set(),
            configurations: new Set(),
            sections: new Set(),
            fitment_count: 0
          });
        }
        const mEntry = modelMap.get(mId);
        mEntry.fitment_count++;
        if (f.variant_key && f.variant_key !== 'base') mEntry.variants.add(f.variant_key);
        if (f.configuration_name) mEntry.configurations.add(f.configuration_name);
        const secState = SectionResolutionRegistry.resolveFitmentSections(f);
        for (const rs of secState.resolved_sections) {
          if (rs.section_name) mEntry.sections.add(rs.section_name);
        }
        if (secState.resolved_sections.length === 0 && f.section_name) {
          mEntry.sections.add(f.section_name);
        }
      }

      const compatibleModels = Array.from(modelMap.values()).map(m => ({
        model_id: m.model_id,
        model_name: m.model_name,
        variants: Array.from(m.variants),
        configurations: Array.from(m.configurations),
        sections: Array.from(m.sections),
        fitment_count: m.fitment_count
      }));

      const techProfile = buildTechnicalProfile(part, fitments, compatibleModels);

      return {
        part_number: part.part_number,
        part_number_display: part.part_number_display || PartNormalizer.formatPartNumber(part.part_number),
        part_name: part.part_name,
        part_name_normalized: part.part_name_normalized,
        source_count: part.source_count,
        fitment_count: fitments.length,
        compatible_models: compatibleModels,
        technical_profile: techProfile,
        fitments: fitments.map(f => {
          const secState = SectionResolutionRegistry.resolveFitmentSections(f);
          const isRealPos = PartNormalizer.isMeaningfulDiagramPosition(f.diagram_position);
          return {
            fitment_id: secState.fitment_id,
            canonical_model_id: f.canonical_model_id,
            variant_key: f.variant_key,
            configuration_key: f.configuration_key || null,
            configuration_name: f.configuration_name || null,
            fitment_scope: f.fitment_scope,
            section_key: secState.primary_section_key,
            section_name: secState.primary_section_canonical || f.section_name,
            section_name_raw: f.section_name,
            section_name_canonical: secState.primary_section_canonical,
            section_resolution_status: secState.status,
            section_resolution_rule: secState.resolution_rule,
            resolved_sections: secState.resolved_sections,
            diagram_position: isRealPos ? f.diagram_position : null,
            diagram_position_raw: f.diagram_position,
            has_meaningful_position: isRealPos,
            quantity: f.quantity,
            source_evidence_status: f.source_evidence_status,
            superseded_by: f.superseded_by || techProfile.supersession?.replaced_by || null
          };
        })
      };
    }

    loadDefaultPartsData();
    const part = cachedPartsMap?.get(canonicalPartNo);
    if (!part) return null;

    const fitments = cachedFitmentsByPartMap?.get(canonicalPartNo) || [];

    const modelMap = new Map();
    const fitmentSecStates = fitments.map((f) => {
      const mId = f.canonical_model_id;
      if (!modelMap.has(mId)) {
        modelMap.set(mId, {
          model_id: mId,
          model_name: mId.replace(/_/g, ' ').toUpperCase(),
          variants: new Set(),
          configurations: new Set(),
          sections: new Set(),
          fitment_count: 0
        });
      }
      const mEntry = modelMap.get(mId);
      mEntry.fitment_count++;
      if (f.variant_key && f.variant_key !== 'base') mEntry.variants.add(f.variant_key);
      if (f.configuration_name) mEntry.configurations.add(f.configuration_name);
      const secState = SectionResolutionRegistry.resolveFitmentSections(f);
      for (const rs of secState.resolved_sections) {
        if (rs.section_name) mEntry.sections.add(rs.section_name);
      }
      return secState;
    });

    const compatibleModels = Array.from(modelMap.values()).map(m => ({
      model_id: m.model_id,
      model_name: m.model_name,
      variants: Array.from(m.variants),
      configurations: Array.from(m.configurations),
      sections: Array.from(m.sections),
      fitment_count: m.fitment_count
    }));

    const techProfile = buildTechnicalProfile(part, fitments, compatibleModels);

    return {
      part_number: part.part_number,
      part_number_display: part.part_number_display || PartNormalizer.formatPartNumber(part.part_number),
      part_name: part.part_name,
      part_name_normalized: part.part_name_normalized,
      source_count: part.source_count,
      fitment_count: fitments.length,
      compatible_models: compatibleModels,
      technical_profile: techProfile,
      fitments: fitments.map((f, idx) => {
        const secState = fitmentSecStates[idx];
        const isRealPos = PartNormalizer.isMeaningfulDiagramPosition(f.diagram_position);
        return {
          fitment_id: secState.fitment_id,
          canonical_model_id: f.canonical_model_id,
          variant_key: f.variant_key,
          configuration_key: f.configuration_key || null,
          configuration_name: f.configuration_name || null,
          fitment_scope: f.fitment_scope,
          section_key: secState.primary_section_key,
          section_name: secState.primary_section_canonical || f.section_name,
          section_name_raw: f.section_name,
          section_name_canonical: secState.primary_section_canonical,
          section_resolution_status: secState.status,
          section_resolution_rule: secState.resolution_rule,
          resolved_sections: secState.resolved_sections,
          diagram_position: isRealPos ? f.diagram_position : null,
          diagram_position_raw: f.diagram_position,
          has_meaningful_position: isRealPos,
          quantity: f.quantity,
          source_evidence_status: f.source_evidence_status,
          superseded_by: f.superseded_by || techProfile.supersession?.replaced_by || null
        };
      })
    };
  }

  /**
   * Lightweight cached summary of compatible_models and primary section for default catalog parts.
   * Used by search result enrichment so listing cards avoid rebuilding full fitment + technical profiles.
   */
  static getPartCompatibilitySummary(rawPartNumber) {
    const canonicalPartNo = PartNormalizer.normalizePartNumber(rawPartNumber);
    if (!canonicalPartNo) return null;
    loadDefaultPartsData();
    if (cachedPartSummarySourceMap !== cachedFitmentsByPartMap) {
      cachedPartCompatSummaryMap = new Map();
      cachedPartSummarySourceMap = cachedFitmentsByPartMap;
    }
    if (cachedPartCompatSummaryMap.has(canonicalPartNo)) {
      return cachedPartCompatSummaryMap.get(canonicalPartNo);
    }
    const fitments = cachedFitmentsByPartMap?.get(canonicalPartNo) || [];
    const modelMap = new Map();
    let primarySection = null;
    for (const f of fitments) {
      const mId = f.canonical_model_id;
      if (!modelMap.has(mId)) {
        modelMap.set(mId, {
          model_id: mId,
          model_name: mId.replace(/_/g, ' ').toUpperCase(),
          variants: [],
          configurations: [],
          sections: [],
          fitment_count: 0,
          _v: new Set(),
          _c: new Set(),
          _s: new Set()
        });
      }
      const mEntry = modelMap.get(mId);
      mEntry.fitment_count++;
      if (f.variant_key && f.variant_key !== 'base') mEntry._v.add(f.variant_key);
      if (f.configuration_name) mEntry._c.add(f.configuration_name);
      const secState = SectionResolutionRegistry.resolveFitmentSections(f);
      for (const rs of secState.resolved_sections) {
        if (rs.section_name) {
          mEntry._s.add(rs.section_name);
          if (!primarySection) primarySection = rs.section_name;
        }
      }
    }
    const compatibleModels = Array.from(modelMap.values()).map(m => ({
      model_id: m.model_id,
      model_name: m.model_name,
      variants: Array.from(m._v),
      configurations: Array.from(m._c),
      sections: Array.from(m._s),
      fitment_count: m.fitment_count
    }));
    const summary = { compatible_models: compatibleModels, primary_section: primarySection };
    cachedPartCompatSummaryMap.set(canonicalPartNo, summary);
    return summary;
  }

  /**
   * Resolves a model name, slug, ID or model object to its canonical catalog fitment model ID (e.g. 'ms_200').
   */
  static resolveCanonicalModelId(modelInput, database = null) {
    if (!modelInput) return '';

    const hasFitments = (key) => {
      if (!key) return false;
      if (database && Array.isArray(database.model_part_fitments)) {
        if (database.model_part_fitments.some(f => f.canonical_model_id === key)) return true;
        return loadSerial2Associations().has(key);
      }
      if (cachedFitmentsByModelMap) {
        if (cachedFitmentsByModelMap.has(key)) return true;
      }
      return RENDERABLE_CATALOG_MODELS.has(key) || loadSerial2Associations().has(key);
    };

    // A composed variant id (e.g. ms_201_t) is not a fitment store of its own;
    // every verified fitment lives on the base family with an explicit variant
    // key. Resolve to the base family that actually holds fitments.
    const resolveBaseFamily = (key) => {
      const variantEntry = resolveVariantFamilyEntry(key);
      return variantEntry && hasFitments(variantEntry.base_model_id) ? variantEntry.base_model_id : null;
    };

    if (typeof modelInput === 'object') {
      const candidates = [
        modelInput.slug,
        modelInput.canonical_model_id,
        modelInput.model_name,
        modelInput.model_name && modelInput.model_name.includes('/') ? modelInput.model_name.split('/')[0].trim() : null,
        modelInput.model_name ? normalizeModelQuery(modelInput.model_name).baseModel : null,
        modelInput.id
      ].filter(Boolean);

      for (const cand of candidates) {
        const norm = normalizeModelKey(cand);
        const baseFamily = resolveBaseFamily(norm);
        if (baseFamily) return baseFamily;
        if (hasFitments(norm)) return norm;
      }
      return normalizeModelKey(modelInput.slug || modelInput.model_name || modelInput.id);
    }

    const directNorm = normalizeModelKey(modelInput);
    const directBaseFamily = resolveBaseFamily(directNorm);
    if (directBaseFamily) return directBaseFamily;
    if (hasFitments(directNorm)) return directNorm;
    if (directNorm.startsWith('stihl_') && hasFitments(directNorm.slice(6))) {
      return directNorm.slice(6);
    }

    // Check composite names with slash, e.g. "MS 200 / 020 T" -> "MS 200"
    if (String(modelInput).includes('/')) {
      const parts = String(modelInput).split('/');
      for (const p of parts) {
        const pNorm = normalizeModelKey(p);
        const pBaseFamily = resolveBaseFamily(pNorm);
        if (pBaseFamily) return pBaseFamily;
        if (hasFitments(pNorm)) return pNorm;
      }
    }

    // Check base model via normalizeModelQuery (e.g. "MS 261 C-M" -> "MS 261")
    const baseModel = normalizeModelQuery(String(modelInput)).baseModel;
    if (baseModel && baseModel !== modelInput) {
      const baseNorm = baseModel.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
      if (hasFitments(baseNorm)) return baseNorm;
    }

    // Check models registry if available
    const modelsRegistry = (database && Array.isArray(database.models)) ? database.models : null;
    if (modelsRegistry) {
      const inputStr = String(modelInput).toLowerCase();
      const match = modelsRegistry.find(m =>
        (m.model_name && m.model_name.toLowerCase() === inputStr) ||
        (m.slug && m.slug.toLowerCase() === inputStr) ||
        (m.id && m.id.toLowerCase() === inputStr) ||
        (m.model_name && m.model_name.toLowerCase().includes(inputStr))
      );
      if (match) {
        const cand = [
          match.slug,
          match.canonical_model_id,
          match.model_name && match.model_name.includes('/') ? match.model_name.split('/')[0].trim() : null,
          match.model_name ? normalizeModelQuery(match.model_name).baseModel : null,
          match.id
        ].filter(Boolean);
        for (const c of cand) {
          const norm = normalizeModelKey(c);
          const baseFamily = resolveBaseFamily(norm);
          if (baseFamily) return baseFamily;
          if (hasFitments(norm)) return norm;
        }
      }
    }

    return directNorm;
  }

  /**
   * Checks whether the catalog contains verified parts/fitments for a model that can be rendered on its parts page.
   * Avoids loading or decompressing the full fitment corpus during cold decodes.
   */
  static hasPartsForModel(modelInput, database = null) {
    if (!modelInput) return false;

    // If an in-memory database with fitments or configurations is provided, verify against it directly
    if (database && (Array.isArray(database.model_part_fitments) || Array.isArray(database.parts_model_configurations))) {
      const sections = PartCatalogResolver.getSectionsForModel(modelInput, null, null, database);
      if (sections && sections.length > 0) return true;
      const configs = PartCatalogResolver.getConfigurationsForModel(modelInput, database);
      return Boolean(configs && configs.length > 0);
    }

    // Otherwise use lightweight precomputed availability index without blocking event loop
    const normId = PartCatalogResolver.resolveCanonicalModelId(modelInput, database);
    return RENDERABLE_CATALOG_MODELS.has(normId);
  }

  /**
   * Returns the verified production variants (uitvoeringen) of a model family
   * that have verified fitments and a registered variant name.
   *
   * Alleen varianten uit de bestaande variantregistry komen terug: er wordt geen
   * variantcompatibiliteit afgeleid uit een slug of modelnaam en geen variant
   * verzonnen. Een variant die de pagina zelf al is (bijv. ms-201-t) wordt
   * overgeslagen, zodat de eigen weergave niet dubbel verschijnt.
   */
  static getVerifiedVariantsForModel(modelInput, database = null) {
    if (!modelInput) return [];
    const variantNames = loadDefaultVariantNames();
    if (variantNames.size === 0) return [];

    const normId = PartCatalogResolver.resolveCanonicalModelId(modelInput, database);
    if (!normId) return [];
    const ownVariantKey = PartCatalogResolver.resolveVariantKey(modelInput, database);

    loadDefaultPartsData();
    const modelFitments = (database && Array.isArray(database.model_part_fitments))
      ? database.model_part_fitments.filter(f => f.canonical_model_id === normId)
      : (cachedFitmentsByModelMap?.get(normId) || []);

    const variants = new Map();
    for (const fitment of modelFitments) {
      const variantKey = normalizeModelKey(fitment.variant_key);
      if (!variantKey || variantKey === 'base') continue;
      if (ownVariantKey && variantKey === ownVariantKey) continue;
      const scopeIsVariant = fitment.fitment_scope === FITMENT_SCOPES.EXACT_VARIANT
        || fitment.fitment_scope === FITMENT_SCOPES.MULTI_VARIANT_EXPLICIT;
      // A source that only registers parts per exact configuration (for example
      // the MS 201 T Tophandle diagram) still documents a verified uitvoering:
      // the variant-level catalog resolves those configuration rows through
      // resolveMatchingFitments(), so the uitvoering is not derived from a slug.
      const scopeIsConfigurationOnly = fitment.fitment_scope === FITMENT_SCOPES.EXACT_CONFIGURATION
        && Boolean(fitment.configuration_key);
      if (!scopeIsVariant && !scopeIsConfigurationOnly) continue;
      const variantName = variantNames.get(`${normId}_${variantKey}`);
      if (!variantName) continue;
      if (!variants.has(variantKey)) {
        variants.set(variantKey, {
          variant_key: variantKey,
          variant_name: variantName,
          display_label: variantName,
          part_count: 0
        });
      }
      variants.get(variantKey).part_count += 1;
    }

    return Array.from(variants.values());
  }

  /**
   * Derives the verified variant key encoded in a model name, slug, id or model
   * object (e.g. "MS 201 TC-M" -> "tc_m") using the variant registry.
   */
  static resolveVariantKey(modelInput, database = null) {
    if (!modelInput) return null;
    const candidates = typeof modelInput === 'object'
      ? [modelInput.model_name, modelInput.slug, modelInput.canonical_model_id, modelInput.id]
      : [modelInput];
    for (const candidate of candidates) {
      const entry = resolveVariantFamilyEntry(candidate);
      if (entry && entry.variant_key) return entry.variant_key;
    }
    return null;
  }

  /**
   * Retrieves all verified parts and diagram sections for a specific model ID and optional variant/configuration.
   */
  static getPartsForModel(modelId, variantKey = null, configurationKey = null, database = null) {
    if (!modelId) return [];

    if (configurationKey && typeof configurationKey === 'object' && (configurationKey.parts || configurationKey.model_part_fitments)) {
      database = configurationKey;
      configurationKey = null;
    }

    loadDefaultPartsData();
    const normId = PartCatalogResolver.resolveCanonicalModelId(modelId, database);
    const explicitVariantKey = Boolean(variantKey);
    const inferredVariantKey = variantKey || PartCatalogResolver.resolveVariantKey(modelId, database);
    const resolveFitments = (allModelFitments) => {
      const baseMatched = resolveMatchingFitments(allModelFitments, variantKey, configurationKey);
      const matched = resolveMatchingFitments(allModelFitments, inferredVariantKey, configurationKey);
      if (matched.length === 0) return baseMatched;
      if (!inferredVariantKey || configurationKey || explicitVariantKey) return matched;
      // Keep the base-family catalog that was already public on this page and
      // add the variant's own verified rows; never hide a verified part.
      const combined = [...matched];
      for (const fitment of baseMatched) {
        if (!combined.includes(fitment)) combined.push(fitment);
      }
      return combined;
    };

    if (database && Array.isArray(database.parts) && Array.isArray(database.model_part_fitments)) {
      const partsMap = new Map(database.parts.map(p => [p.part_number, p]));
      let allModelFitments = database.model_part_fitments.filter(f => f.canonical_model_id === normId);
      if (allModelFitments.length === 0) {
        allModelFitments = loadSerial2Associations().get(normId) || [];
      }
      const matchingFitments = resolveFitments(allModelFitments);

      return matchingFitments.map(f => {
        const part = partsMap.get(f.part_number);
        const secState = SectionResolutionRegistry.resolveFitmentSections(f);
        const isRealPos = PartNormalizer.isMeaningfulDiagramPosition(f.diagram_position);
        const indexEntry = getIndexablePartEntry(f.part_number);
        const supersession = resolvePublicSupersession(f.part_number, normId);
        return {
          fitment_id: secState.fitment_id,
          part_number: f.part_number,
          part_number_display: PartNormalizer.formatPartNumber(f.part_number),
          part_name: part ? PartNameNormalizer.normalizeDisplayName(part.part_name, f.part_number) : (secState.primary_section_canonical || f.section_name),
          part_name_raw: part?.part_name || f.section_name,
          section_key: secState.primary_section_key,
          section_name: secState.primary_section_canonical || f.section_name,
          section_name_raw: f.section_name,
          section_resolution_status: secState.status,
          section_resolution_rule: secState.resolution_rule,
          resolved_sections: secState.resolved_sections,
          diagram_position: isRealPos ? f.diagram_position : null,
          diagram_position_raw: f.diagram_position,
          has_meaningful_position: isRealPos,
          quantity: f.quantity,
          variant_key: f.variant_key,
          configuration_key: f.configuration_key || null,
          configuration_name: f.configuration_name || null,
          fitment_scope: f.fitment_scope,
          source_evidence_status: f.source_evidence_status,
          superseded_by: f.superseded_by || supersession?.replaced_by || null,
          supersession_source_document: supersession?.source_document || null,
          is_indexable: Boolean(indexEntry),
          seo_tier: indexEntry?.seo_tier || null,
          commercial_tier: indexEntry?.commercial_tier || null,
          source_cohort: indexEntry?.source_cohort || null,
          wave_identifier: indexEntry?.wave_identifier || null
        };
      });
    }

    const rawSlug = String(modelId || '').trim().toLowerCase().replace(/^stihl_/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    const baseFitments = cachedFitmentsByModelMap?.get(normId) || [];
    const extraSerial2 = (rawSlug && rawSlug !== normId) ? (loadSerial2Associations().get(rawSlug) || []) : [];
    const allModelFitments = extraSerial2.length > 0
      ? [...baseFitments, ...extraSerial2.filter((s) => !baseFitments.some((b) => b.part_number === s.part_number))]
      : baseFitments;
    const matchingFitments = resolveFitments(allModelFitments);

    return matchingFitments.map(f => {
      const part = cachedPartsMap?.get(f.part_number);
      const secState = SectionResolutionRegistry.resolveFitmentSections(f);
      const isRealPos = PartNormalizer.isMeaningfulDiagramPosition(f.diagram_position);
      const indexEntry = getIndexablePartEntry(f.part_number);
      const supersession = resolvePublicSupersession(f.part_number, normId);
      return {
        fitment_id: secState.fitment_id,
        part_number: f.part_number,
        part_number_display: PartNormalizer.formatPartNumber(f.part_number),
        part_name: part ? PartNameNormalizer.normalizeDisplayName(part.part_name, f.part_number) : (secState.primary_section_canonical || f.section_name),
        part_name_raw: part?.part_name || f.section_name,
        section_key: secState.primary_section_key,
        section_name: secState.primary_section_canonical || f.section_name,
        section_name_raw: f.section_name,
        section_resolution_status: secState.status,
        section_resolution_rule: secState.resolution_rule,
        resolved_sections: secState.resolved_sections,
        diagram_position: isRealPos ? f.diagram_position : null,
        diagram_position_raw: f.diagram_position,
        has_meaningful_position: isRealPos,
        quantity: f.quantity,
        variant_key: f.variant_key,
        configuration_key: f.configuration_key || null,
        configuration_name: f.configuration_name || null,
        fitment_scope: f.fitment_scope,
        source_evidence_status: f.source_evidence_status,
        superseded_by: f.superseded_by || supersession?.replaced_by || null,
        supersession_source_document: supersession?.source_document || null,
        is_indexable: Boolean(indexEntry),
        seo_tier: indexEntry?.seo_tier || null,
        commercial_tier: indexEntry?.commercial_tier || null,
        source_cohort: indexEntry?.source_cohort || null,
        wave_identifier: indexEntry?.wave_identifier || null
      };
    });
  }

  /**
   * Retrieves all available physical configurations for a model with Dutch display labels and part counts.
   */
  static getConfigurationsForModel(modelId, database = null) {
    if (!modelId) return [];
    loadDefaultPartsData();
    const normId = PartCatalogResolver.resolveCanonicalModelId(modelId, database);
    const inferredVariantKey = PartCatalogResolver.resolveVariantKey(modelId, database);

    let modelConfigs = [];
    if (database && Array.isArray(database.parts_model_configurations)) {
      modelConfigs = database.parts_model_configurations.filter(c => (c.canonical_model_id || '').toLowerCase().replace(/[^a-z0-9]+/g, '_') === normId);
    } else {
      loadDefaultConfigurationsData();
      if (cachedConfigurations) {
        modelConfigs = cachedConfigurations.filter(c => (c.canonical_model_id || '').toLowerCase().replace(/[^a-z0-9]+/g, '_') === normId);
      }
    }

    loadDefaultPartsData();
    const modelFitments = (database && Array.isArray(database.model_part_fitments))
      ? database.model_part_fitments.filter(f => f.canonical_model_id === normId)
      : (cachedFitmentsByModelMap?.get(normId) || []);
    const fitments = inferredVariantKey
      ? modelFitments.filter(f => (f.variant_key || 'base').toLowerCase().replace(/[^a-z0-9]+/g, '_') === inferredVariantKey)
      : modelFitments;

    const configMap = new Map();
    for (const f of fitments) {
      if (f.configuration_key && f.configuration_key !== 'base') {
        const key = f.configuration_key.toLowerCase().replace(/[^a-z0-9]+/g, '_');
        if (!configMap.has(key)) {
          const registered = modelConfigs.find(c => (c.configuration_key || '').toLowerCase().replace(/[^a-z0-9]+/g, '_') === key);
          const rawName = registered?.configuration_name || f.configuration_name || key.replace(/_/g, ' ');
          configMap.set(key, {
            configuration_key: key,
            configuration_name: rawName,
            display_label: PartCatalogResolver.formatConfigurationLabel(rawName, key),
            variant_key: f.variant_key || 'base',
            part_count: 0
          });
        }
        configMap.get(key).part_count++;
      }
    }

    return Array.from(configMap.values());
  }

  /**
   * Converts a configuration identifier/name into a user-friendly Dutch label.
   */
  static formatConfigurationLabel(rawName, key) {
    if (!rawName) return key || 'Standaard uitvoering';
    const clean = rawName.replace(/_/g, ' ').trim();
    if (clean.toLowerCase() === 'cordless') return 'Accu uitvoering (Basis)';
    if (clean.toLowerCase() === 'cordless hedge cutters') return 'Accu Stokheggenschaar';
    if (clean.toLowerCase() === 'pc') return 'iMOW PC uitvoering (Standaard)';
    if (clean.toLowerCase() === 'pc l') return 'iMOW PC-L uitvoering (Groot)';
    return clean.charAt(0).toUpperCase() + clean.slice(1);
  }

  /**
   * Groups parts for a model by diagram section.
   * Expands multi-section resolved fitments across their verified sections without duplicating the same part within a single section.
   */
  static getSectionsForModel(modelId, variantKey = null, configurationKey = null, database = null) {
    const parts = PartCatalogResolver.getPartsForModel(modelId, variantKey, configurationKey, database);
    const sectionMap = new Map();
    const seenInSection = new Map();

    for (const part of parts) {
      const targetSections = (Array.isArray(part.resolved_sections) && part.resolved_sections.length > 0)
        ? part.resolved_sections.map(rs => ({
            section_key: rs.section_key || 'algemeen',
            section_name: rs.section_name || 'Algemene Onderdelen'
          }))
        : [
            {
              section_key: part.section_key || 'algemeen',
              section_name: part.section_name || 'Algemene Onderdelen'
            }
          ];

      for (const ts of targetSections) {
        const sKey = ts.section_key;
        const sName = ts.section_name;
        if (!sectionMap.has(sKey)) {
          sectionMap.set(sKey, {
            section_key: sKey,
            section_name: sName,
            parts: []
          });
          seenInSection.set(sKey, new Set());
        }
        const dedupKey = `${part.part_number}::${part.diagram_position || ''}`;
        if (!seenInSection.get(sKey).has(dedupKey)) {
          seenInSection.get(sKey).add(dedupKey);
          sectionMap.get(sKey).parts.push({
            ...part,
            section_key: sKey,
            section_name: sName
          });
        }
      }
    }

    const sectionsList = Array.from(sectionMap.values());

    // Sort resolved canonical sections before Unresolved Diagram Section, and within each section prioritize verified COMMERCIAL_HIGH / COMMERCIAL_MEDIUM indexable parts
    function getPartPriority(p) {
      if (p.is_indexable && p.commercial_tier === 'COMMERCIAL_HIGH') return 0;
      if (p.is_indexable && p.commercial_tier === 'COMMERCIAL_MEDIUM') return 1;
      if (p.is_indexable) return 2;
      return 3;
    }

    for (const sec of sectionsList) {
      sec.parts.sort((a, b) => getPartPriority(a) - getPartPriority(b));
    }

    sectionsList.sort((a, b) => {
      const aUnres = (a.section_key === 'general_unresolved' || a.section_key === 'algemeen' || a.section_name === 'Unresolved Diagram Section') ? 1 : 0;
      const bUnres = (b.section_key === 'general_unresolved' || b.section_key === 'algemeen' || b.section_name === 'Unresolved Diagram Section') ? 1 : 0;
      return aUnres - bUnres;
    });

    return sectionsList;
  }

  /**
   * Resolves a user input or descriptive string into a single exact canonical configuration key.
   */
  static resolveConfigurationKey(canonicalModelId, variantKey, rawInput, database = null) {
    if (!rawInput) return null;
    const cleanInput = rawInput.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    if (!cleanInput || cleanInput === 'base') return null;

    const normModelId = (canonicalModelId || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    const normVarKey = variantKey && variantKey !== 'base' ? variantKey.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') : 'base';

    if (database && Array.isArray(database.parts_model_configurations)) {
      const match = database.parts_model_configurations.find(c => {
        const cModel = (c.canonical_model_id || '').toLowerCase().replace(/[^a-z0-9]+/g, '_');
        const cVar = (c.variant_key || 'base').toLowerCase().replace(/[^a-z0-9]+/g, '_');
        if (normModelId && cModel !== normModelId) return false;
        if (normVarKey && normVarKey !== 'base' && cVar !== normVarKey && cVar !== 'base') return false;

        const cCfgKey = (c.configuration_key || '').toLowerCase().replace(/[^a-z0-9]+/g, '_');
        const cCfgName = (c.configuration_name || '').toLowerCase().replace(/[^a-z0-9]+/g, '_');
        return cCfgKey === cleanInput || cCfgName === cleanInput;
      });
      if (match) {
        return match.configuration_key.toLowerCase().replace(/[^a-z0-9]+/g, '_');
      }
    }

    loadDefaultConfigurationsData();
    if (cachedConfigurations) {
      const match = cachedConfigurations.find(c => {
        const cModel = (c.canonical_model_id || '').toLowerCase().replace(/[^a-z0-9]+/g, '_');
        const cVar = (c.variant_key || 'base').toLowerCase().replace(/[^a-z0-9]+/g, '_');
        if (normModelId && cModel !== normModelId) return false;
        if (normVarKey && normVarKey !== 'base' && cVar !== normVarKey && cVar !== 'base') return false;

        const cCfgKey = (c.configuration_key || '').toLowerCase().replace(/[^a-z0-9]+/g, '_');
        const cCfgName = (c.configuration_name || '').toLowerCase().replace(/[^a-z0-9]+/g, '_');
        return cCfgKey === cleanInput || cCfgName === cleanInput;
      });
      if (match) {
        return match.configuration_key.toLowerCase().replace(/[^a-z0-9]+/g, '_');
      }
    }

    return cleanInput;
  }

  resolveConfigurationKey(canonicalModelId, variantKey, rawInput, database = null) {
    return PartCatalogResolver.resolveConfigurationKey(canonicalModelId, variantKey, rawInput, database);
  }

  getConfigurationsForModel(modelId, database = null) {
    return PartCatalogResolver.getConfigurationsForModel(modelId, database);
  }

  getSectionsForModel(modelId, variantKey = null, configurationKey = null, database = null) {
    return PartCatalogResolver.getSectionsForModel(modelId, variantKey, configurationKey, database);
  }

  hasPartsForModel(modelInput, database = null) {
    return PartCatalogResolver.hasPartsForModel(modelInput, database);
  }

  resolveCanonicalModelId(modelInput, database = null) {
    return PartCatalogResolver.resolveCanonicalModelId(modelInput, database);
  }

  /**
   * Fast text-based search across canonical parts catalog.
   * Segregates exact part number matches from substring name matches.
   *
   * @param {string} query
   * @param {number} [limit=30]
   * @returns {Array<Object>}
   */


  /**
   * Extracts model tokens and component keywords from a composite query.
   * E.g. "MS 261 carburateur" -> { raw_model: "MS 261", canonical_model_id: "ms_261", component_query: "carburateur" }
   */
  static extractModelAndComponent(query) {
    if (!query || typeof query !== 'string') return null;
    const clean = query.trim();
    // UX-1: recognise both "MS 260" and "MS260", device families such as AP/SP/REA
    // and the documented suffix variants (C-M, T, S, ...).
    const modelRegex = /\b((?:ms|fs|bg|br|ts|hs|sh|hl|ht|km|mm|bt|fr|re|se|gs|fsa|msa|hsa|bga|hla|tsa|sha|mse|hse|fse|ap|sp|rea|ar|bge|rma|kma)\s*[0-9]{2,3}(?:\s*(?:c-m|c-be|c-b|tc-m|magnum|pro|tx|rx|t|r|s|c))?|0[0-9]{2})\b/i;
    const match = clean.match(modelRegex);
    if (!match) return null;

    const rawModelStr = match[1].trim();
    // UX-1: strip the brand word so "STIHL MS 170 bougie" becomes component "bougie".
    const componentStr = clean.replace(match[0], '').replace(/^stihl\b/i, '').replace(/\s{2,}/g, ' ').trim();
    let canonicalModelId = rawModelStr.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    // UX-1: "ms182"/"ap500s" -> "ms_182"/"ap_500_s" so the model id matches the catalog.
    if (!canonicalModelId.includes('_')) {
      canonicalModelId = canonicalModelId.replace(/^([a-z]+)([0-9]+)([a-z0-9]*)$/, (_, prefix, digits, rest) => `${prefix}_${digits}${rest.length ? `_${rest.replace(/([a-z]+)([0-9]+)/g, '$1_$2')}` : ''}`);
    }
    const legacyAliases = {
      '026': 'ms_260',
      '020': 'ms_200',
      '020_t': 'ms_200_t',
      '021': 'ms_210',
      '023': 'ms_230',
      '025': 'ms_250',
      '036': 'ms_360',
      '044': 'ms_440',
      '046': 'ms_460',
      '066': 'ms_660',
      '088': 'ms_880',
      '029': 'ms_290',
      '034': 'ms_340',
      '038': 'ms_380',
      '039': 'ms_390'
    };
    if (legacyAliases[canonicalModelId]) {
      canonicalModelId = legacyAliases[canonicalModelId];
    }

    return {
      raw_model: rawModelStr,
      canonical_model_id: canonicalModelId,
      component_query: componentStr
    };
  }

  /**
   * Searches canonical parts by query with exact part number, component keywords,
   * multilingual Dutch and German synonyms, and model-specific scoping.
   *
   * @param {string} query
   * @param {number} [limit=30]
   * @param {Object} [options={}]
   * @param {string} [options.modelId]
   * @param {Object} [options.database]
   * @returns {Array<Object>}
   */
  /**
   * Generates helpful suggestions and "did you mean" terms for queries that yielded zero results.
   *
   * @param {string} query
   * @returns {Object} { suggestion: string|null, chips: Array<string> }
   */
  static getSearchSuggestions(query) {
    const defaultChips = ['Bougie', 'Luchtfilter', 'Carburateur', 'Zaagketting', 'Zaagblad', 'MS 261', 'MS 170', 'FS 55'];
    if (!query || typeof query !== 'string') {
      return { suggestion: null, chips: defaultChips.slice(0, 5) };
    }
    const clean = query.trim().toLowerCase();

    const knownTerms = [
      { term: 'carburateur', display: 'Carburateur', variants: ['carburetor', 'caburateur', 'carburator', 'vergaser'] },
      { term: 'bougie', display: 'Bougie', variants: ['bougi', 'boegie', 'sparkplug', 'spark plug', 'zundkerze', 'zündkerze'] },
      { term: 'luchtfilter', display: 'Luchtfilter', variants: ['luchtfiltre', 'luchtfiter', 'luftfilter', 'air filter', 'airfilter'] },
      { term: 'ketting', display: 'Ketting', variants: ['ketin', 'zaagketting', 'sagekette', 'sägekette', 'chain'] },
      { term: 'zaagblad', display: 'Zaagblad', variants: ['zaagblat', 'schwert', 'geleiderad', 'guide bar'] },
      { term: 'koppeling', display: 'Koppeling', variants: ['kopeling', 'kupplung', 'clutch'] },
      { term: 'oliepomp', display: 'Oliepomp', variants: ['olie pomp', 'olpumpe', 'ölpumpe', 'oil pump'] },
      { term: 'starter', display: 'Starter', variants: ['startkoord', 'anwerfer', 'recoil'] }
    ];

    function levDistance(a, b) {
      const m = a.length, n = b.length;
      const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
      for (let i = 0; i <= m; i++) dp[i][0] = i;
      for (let j = 0; j <= n; j++) dp[0][j] = j;
      for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
          const cost = a[i - 1] === b[j - 1] ? 0 : 1;
          dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
        }
      }
      return dp[m][n];
    }

    let bestSuggestion = null;
    let minDistance = 999;

    for (const item of knownTerms) {
      for (const variant of [item.term, ...item.variants]) {
        if (clean === variant) {
          bestSuggestion = item.display;
          minDistance = 0;
          break;
        }
        const dist = levDistance(clean, variant);
        if (dist <= 2 && dist < minDistance && clean.length >= 4) {
          minDistance = dist;
          bestSuggestion = item.display;
        }
      }
      if (minDistance === 0) break;
    }

    const chips = defaultChips.filter(c => !bestSuggestion || c.toLowerCase() !== bestSuggestion.toLowerCase()).slice(0, 5);

    return {
      suggestion: bestSuggestion,
      chips
    };
  }

  /**
   * Searches canonical parts by query with exact part number, component keywords,
   * multilingual Dutch and German synonyms, multi-factor relevance ranking, and model-specific scoping.
   *
   * @param {string} query
   * @param {number} [limit=30]
   * @param {Object} [options={}]
   * @param {string} [options.modelId]
   * @param {Object} [options.database]
   * @returns {Array<Object>}
   */
  static searchParts(query, limit = 30, options = {}) {
    loadDefaultPartsData();
    if (!query || typeof query !== 'string') return [];
    const qClean = query.trim().toLowerCase();
    if (qClean.length < 2) return [];

    const norm = PartNormalizer.normalizePartNumber(qClean);
    const results = [];
    const seen = new Set();

    // 1. Exact match priority
    if (norm && cachedPartsMap?.has(norm)) {
      const exact = cachedPartsMap.get(norm);
      results.push({ ...exact, is_exact: true, relevance_score: 1000 });
      seen.add(norm);
    }

    // 2. Check for joint model + component query or options.modelId
    const modelExtraction = PartCatalogResolver.extractModelAndComponent(qClean);
    const targetModelId = options.modelId
      ? options.modelId.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
      : (modelExtraction && modelExtraction.component_query ? modelExtraction.canonical_model_id : null);
    const componentTerm = options.modelId
      ? qClean
      : (modelExtraction && modelExtraction.component_query ? modelExtraction.component_query.toLowerCase() : qClean);

    // Resolve multilingual EN/DE/NL equivalence terms
    const { translated, terms: equivalentTerms } = resolveEquivalentSearchTerms(componentTerm);
    const termRegexes = equivalentTerms.map(t => {
      const esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return {
        term: t,
        leadWordRe: new RegExp(`^${esc}(?:\\s|$)`, 'i'),
        boundaryRe: new RegExp(`\\b${esc}\\b`, 'i')
      };
    });

    function scorePart(part, term, trans, isModel) {
      const nameRaw = (part._nameRawLower !== undefined)
        ? part._nameRawLower
        : (part._nameRawLower = (part.part_name || '').toLowerCase());
      const nameNl = (part._nameNlLower !== undefined)
        ? part._nameNlLower
        : (part._nameNlLower = (part.part_name_normalized || PartNameNormalizer.normalizeDisplayName(part.part_name, part.part_number) || '').toLowerCase());
      let score = 0;

      for (const { term: cand, leadWordRe, boundaryRe } of termRegexes) {
        const inRaw = nameRaw.includes(cand);
        const inNl = nameNl.includes(cand);
        if (!inRaw && !inNl) continue;
        let candScore = 0;
        if (nameRaw === cand || nameNl === cand) {
          candScore = 500;
        } else if ((inRaw && leadWordRe.test(nameRaw)) || (inNl && leadWordRe.test(nameNl))) {
          candScore = 320;
        } else if ((inRaw && nameRaw.startsWith(cand)) || (inNl && nameNl.startsWith(cand))) {
          candScore = 280;
        } else if ((inRaw && boundaryRe.test(nameRaw)) || (inNl && boundaryRe.test(nameNl))) {
          candScore = 200;
        } else {
          candScore = 80;
        }
        if (candScore > score) score = candScore;
      }

      if (score === 0) return 0;

      if (isModel) {
        score += 150;
      }

      const isHardwareSearch = /screw|schroef|schraube|nut|moer|mutter|washer|ring|scheibe|bolt|bout|rivet|klinknagel|bearing|lager|pin\b|pen\b|circlip|borgveer/i.test(term) ||
        (trans && /screw|nut|washer|bolt|rivet|bearing|pin|circlip/i.test(trans));
      if (!isHardwareSearch) {
        if (/^(pan head|hex|collar|self-tapping|spline|cheese head|countersunk|fillister|flat head|slotted)?\s*screw\b/i.test(nameRaw) ||
            /^(hex|lock|square|collar|flange)?\s*nut\b/i.test(nameRaw) ||
            /^(flat|spring|washer|circlip|snap ring)\b/i.test(nameRaw) ||
            /^(torxschroef|zelftappende|bolkopschroef|zeskantschroef|kraagschroef|zeskantmoer|kraagmoer|sluitring|borgveer|veerring)\b/i.test(nameNl)) {
          score -= 40;
        }
      }

      const modelCount = part.model_count || 1;
      score += Math.min(modelCount * 2, 40);

      return score;
    }

    if (targetModelId) {
      // Search parts specifically for this model
      const modelFitments = cachedFitmentsByModelMap?.get(targetModelId) || [];
      const modelPartNumbers = new Set(modelFitments.map(f => f.part_number));
      const modelCandidates = [];

      for (const pNo of modelPartNumbers) {
        if (seen.has(pNo)) continue;
        const p = cachedPartsMap?.get(pNo);
        if (!p) continue;
        const score = scorePart(p, componentTerm, translated, true);
        if (score > 0) {
          modelCandidates.push({
            part: p,
            score
          });
        }
      }

      if (modelCandidates.length > 0) {
        modelCandidates.sort((a, b) => b.score - a.score || a.part.part_number.localeCompare(b.part.part_number));
        for (const item of modelCandidates) {
          results.push({
            ...item.part,
            is_exact: false,
            matched_model: targetModelId,
            relevance_score: item.score
          });
          seen.add(item.part.part_number);
          if (results.length >= limit) break;
        }
        return results;
      }
    }

    // 3. Global text search across parts catalog with relevance ranking
    const globalCandidates = [];
    for (const p of cachedPartsCatalog || []) {
      if (seen.has(p.part_number)) continue;
      const score = scorePart(p, componentTerm, translated, false);
      if (score > 0) {
        globalCandidates.push({
          part: p,
          score
        });
      }
    }

    globalCandidates.sort((a, b) => b.score - a.score || a.part.part_number.localeCompare(b.part.part_number));

    for (const item of globalCandidates) {
      results.push({
        ...item.part,
        is_exact: false,
        relevance_score: item.score
      });
      seen.add(item.part.part_number);
      if (results.length >= limit) break;
    }

    return results;
  }

  static getSerial2CandidateAudit(modelInput) {
    loadSerial2Associations();
    const norm = String(modelInput || '').trim().toLowerCase().replace(/^stihl_/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    const list = cachedSerial2AllCandidates?.get(norm) || [];
    const counts = { total: list.length, VERIFIED: 0, NEEDS_EVIDENCE: 0, REJECTED: 0 };
    for (const item of list) {
      const st = item?.compatibility_status || (item?.fitment_scope === 'BASE_MODEL_CONFIRMED' ? 'VERIFIED' : 'NEEDS_EVIDENCE');
      counts[st] = (counts[st] || 0) + 1;
    }
    return { model_id: norm, counts, candidates: list };
  }
}
