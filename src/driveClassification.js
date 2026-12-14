/**
 * Safe categorical classification only. This module never returns technical specifications.
 */

import { ModelFamilyDriveRegistry } from './ModelFamilyDriveRegistry.js';
import { resolveMachineEligibility, MACHINE_ELIGIBILITY } from './ModelMachineEligibilityRegistry.js';

const PREFIX_CLASSIFICATIONS = {
  MSA: { machine_type: 'CHAINSAW', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' },
  MSE: { machine_type: 'CHAINSAW', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  MS: { machine_type: 'CHAINSAW', power_source: 'PETROL', drive_type: 'PETROL_2STROKE' },
  BGA: { machine_type: 'BLOWER', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' },
  BGE: { machine_type: 'BLOWER', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  BRA: { machine_type: 'BLOWER', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' },
  BR: { machine_type: 'BLOWER', power_source: 'PETROL', drive_type: 'PETROL_OTHER' },
  BG: { machine_type: 'BLOWER', power_source: 'PETROL', drive_type: 'PETROL_OTHER' },
  BE: { machine_type: 'BLOWER', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  FSA: { machine_type: 'BRUSHCUTTER', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' },
  FSE: { machine_type: 'BRUSHCUTTER', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  FE: { machine_type: 'BRUSHCUTTER', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  FR: { machine_type: 'BRUSHCUTTER', power_source: 'PETROL', drive_type: 'PETROL_2STROKE' },
  FC: { machine_type: 'EDGER', power_source: 'PETROL', drive_type: 'PETROL_2STROKE' },
  FS: { machine_type: 'BRUSHCUTTER', power_source: 'PETROL', drive_type: 'PETROL_OTHER' },
  HSA: { machine_type: 'HEDGE_TRIMMER', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' },
  HSE: { machine_type: 'HEDGE_TRIMMER', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  HLA: { machine_type: 'HEDGE_TRIMMER', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' },
  HLE: { machine_type: 'HEDGE_TRIMMER', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  HS: { machine_type: 'HEDGE_TRIMMER', power_source: 'PETROL', drive_type: 'PETROL_OTHER' },
  HTA: { machine_type: 'POLE_PRUNER', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' },
  HT: { machine_type: 'POLE_PRUNER', power_source: 'PETROL', drive_type: 'PETROL_OTHER' },
  GTA: { machine_type: 'PRUNER', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' },
  ASA: { machine_type: 'SECATEUR', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' },
  TSA: { machine_type: 'CUT_OFF_MACHINE', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' },
  TS: { machine_type: 'CUT_OFF_MACHINE', power_source: 'PETROL', drive_type: 'PETROL_OTHER' },
  GS: { machine_type: 'CONCRETE_CUTTER', power_source: 'PETROL', drive_type: 'PETROL_2STROKE' },
  KMA: { machine_type: 'KOMBI', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' },
  KME: { machine_type: 'KOMBI', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  KM: { machine_type: 'KOMBI', power_source: 'PETROL', drive_type: 'PETROL_OTHER' },
  HL: { machine_type: 'HEDGE_TRIMMER', power_source: 'PETROL', drive_type: 'PETROL_OTHER' },
  BT: { machine_type: 'EARTH_AUGER', power_source: 'PETROL', drive_type: 'PETROL_2STROKE' },
  SR: { machine_type: 'SPRAYER_BLOWER', power_source: 'PETROL', drive_type: 'PETROL_2STROKE' },
  SP: { machine_type: 'HARVESTER', power_source: 'PETROL', drive_type: 'PETROL_2STROKE' },
  SHA: { machine_type: 'SHREDDER_VAC', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' },
  SHE: { machine_type: 'SHREDDER_VAC', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  SH: { machine_type: 'SHREDDER_VAC', power_source: 'PETROL', drive_type: 'PETROL_2STROKE' },
  SEA: { machine_type: 'VACUUM', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' },
  SE: { machine_type: 'VACUUM', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  SGA: { machine_type: 'SPRAYER', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' },
  SPA: { machine_type: 'HARVESTER', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' },
  REA: { machine_type: 'PRESSURE_WASHER', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' },
  RE: { machine_type: 'PRESSURE_WASHER', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  RB: { machine_type: 'PRESSURE_WASHER', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  RMA: { machine_type: 'LAWN_MOWER', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' },
  RME: { machine_type: 'LAWN_MOWER', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  RMI: { machine_type: 'ROBOTIC_MOWER', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' },
  RM: { machine_type: 'LAWN_MOWER', power_source: 'PETROL', drive_type: 'PETROL_OTHER' },
  RLE: { machine_type: 'SCARIFIER', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  RL: { machine_type: 'SCARIFIER', power_source: 'PETROL', drive_type: 'PETROL_OTHER' },
  MB: { machine_type: 'LAWN_MOWER', power_source: 'PETROL', drive_type: 'PETROL_OTHER' },
  MA: { machine_type: 'LAWN_MOWER', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' },
  ME: { machine_type: 'LAWN_MOWER', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  MI: { machine_type: 'ROBOTIC_MOWER', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' },
  MM: { machine_type: 'MULTITOOL', power_source: 'PETROL', drive_type: 'PETROL_2STROKE' },
  MH: { machine_type: 'TILLER', power_source: 'PETROL', drive_type: 'PETROL_OTHER' },
  MT: { machine_type: 'RIDE_ON_MOWER', power_source: 'PETROL', drive_type: 'PETROL_OTHER' },
  RT: { machine_type: 'RIDE_ON_MOWER', power_source: 'PETROL', drive_type: 'PETROL_OTHER' },
  GHE: { machine_type: 'SHREDDER', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  GB: { machine_type: 'SHREDDER', power_source: 'PETROL', drive_type: 'PETROL_OTHER' },
  GE: { machine_type: 'SHREDDER', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  KA: { machine_type: 'HARVESTER', power_source: 'PETROL', drive_type: 'PETROL_2STROKE' },
  KW: { machine_type: 'SWEEPER', power_source: 'PETROL', drive_type: 'PETROL_2STROKE' },
  WP: { machine_type: 'WATER_PUMP', power_source: 'PETROL', drive_type: 'PETROL_OTHER' },
  VH: { machine_type: 'TILLER', power_source: 'PETROL', drive_type: 'PETROL_OTHER' },
  TE: { machine_type: 'BRUSHCUTTER', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  LE: { machine_type: 'SCARIFIER', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  MVC: { machine_type: 'POWERHEAD', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' },
  MVP: { machine_type: 'POWERHEAD', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' },
  HEL: { machine_type: 'HEDGE_TRIMMER', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  HE: { machine_type: 'HEDGE_TRIMMER', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  HTE: { machine_type: 'POLE_PRUNER', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  ES: { machine_type: 'BLOWER', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  EC: { machine_type: 'EDGER', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' },
  HB: { machine_type: 'TILLER', power_source: 'PETROL', drive_type: 'PETROL_OTHER' },
  LB: { machine_type: 'SCARIFIER', power_source: 'PETROL', drive_type: 'PETROL_OTHER' },
  GH: { machine_type: 'SHREDDER', power_source: 'PETROL', drive_type: 'PETROL_OTHER' },
  BC: { machine_type: 'TILLER', power_source: 'PETROL', drive_type: 'PETROL_2STROKE' },
  KR: { machine_type: 'KOMBI', power_source: 'PETROL', drive_type: 'PETROL_2STROKE' },
  MC: { machine_type: 'CUTTER', power_source: 'PETROL', drive_type: 'PETROL_2STROKE' },
  MR: { machine_type: 'RIDE_ON_MOWER', power_source: 'PETROL', drive_type: 'PETROL_OTHER' },
  KGA: { machine_type: 'SWEEPER', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' },
  KG: { machine_type: 'SWEEPER', power_source: 'MANUAL', drive_type: 'MANUAL' },
  IMOW: { machine_type: 'ROBOTIC_MOWER', power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' }
};

const KNOWN_4MIX_MODELS = new Set([
  'FS 87', 'FS 89', 'FS 90', 'FS 91', 'FS 100', 'FS 110', 'FS 111', 'FS 130', 'FS 131', 'FS 310', 'FS 311',
  'FC 90', 'FC 91', 'FC 95', 'FC 96', 'FC 100', 'FC 110', 'FC 111',
  'FR 130', 'FR 131',
  'HL 90', 'HL 91', 'HL 92', 'HL 94', 'HL 95', 'HL 100',
  'HT 100', 'HT 101', 'HT 102', 'HT 103', 'HT 130', 'HT 131', 'HT 132', 'HT 133',
  'KM 90', 'KM 100', 'KM 110', 'KM 111', 'KM 130', 'KM 131',
  'BT 130', 'BT 131',
  'BR 500', 'BR 550', 'BR 600', 'BR 700'
]);

const HANDHELD_2STROKE_PREFIXES = new Set([
  'MS', 'FS', 'FR', 'FC', 'BG', 'BR', 'SH', 'SR', 'SP', 'BT', 'HS', 'HT', 'KM', 'HL', 'MM', 'TS', 'GS', 'KA', 'KW'
]);

const DISPLAY_LABELS = {
  PETROL_2STROKE: 'Benzine (2-takt)',
  PETROL_4MIX: 'Benzine (4-MIX)',
  PETROL_OTHER: 'Benzine',
  BATTERY_ELECTRIC: 'Accu-aandrijving',
  CORDED_ELECTRIC: 'Elektrische aandrijving',
  MANUAL: 'Handmatige aandrijving',
  UNKNOWN: 'Niet vastgesteld'
};

function isNumericPetrolChainsaw(text) {
  const cleaned = String(text || '').toUpperCase().replace(/^STIHL\s+/, '').trim();
  return /^(?:0(?:0[89]|[1-8]\d|90)|08S?)(?:\b|\s|-|AV|E|L|Q|W|S|SUPER|MAGNUM|$)/.test(cleaned);
}

function isLegacyCordedChainsaw(text) {
  const cleaned = String(text || '').toUpperCase().replace(/^STIHL\s+/, '').trim();
  return /^E\s*(?:10|14|20|30|140|160|180|200|220)(?:\b|\s|-|[A-Z]|$)/.test(cleaned);
}

function extractBaseModelCode(text) {
  const cleaned = String(text || '').toUpperCase().replace(/^STIHL\s+/, '').replace(/\s+/g, ' ').trim();
  const match = cleaned.match(/^([A-Z]{2,3}\s*\d{2,4})/);
  return match ? match[1].replace(/\s+/, ' ') : null;
}

function getPrefix(...values) {
  const text = values.filter(Boolean).map((value) => String(value).toUpperCase().replace(/^STIHL\s+/, '').trim()).join(' ');
  const alphaPrefix = Object.keys(PREFIX_CLASSIFICATIONS).sort((left, right) => right.length - left.length)
    .find((prefix) => new RegExp(`^${prefix}(?:\\b|\\s|\\d|-|$|[^A-Z])`).test(text)) || null;
  if (alphaPrefix) return alphaPrefix;
  if (isLegacyCordedChainsaw(text)) return '__CORDED_E__';
  if (isNumericPetrolChainsaw(text)) return '__NUMERIC_0XX__';
  return null;
}

function resolvePrefixClassification(prefix, rawText = '') {
  if (!prefix) return null;
  if (prefix === '__NUMERIC_0XX__') {
    return { machine_type: 'CHAINSAW', power_source: 'PETROL', drive_type: 'PETROL_2STROKE' };
  }
  if (prefix === '__CORDED_E__') {
    return { machine_type: 'CHAINSAW', power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' };
  }
  const baseCode = extractBaseModelCode(rawText);
  if ((baseCode && KNOWN_4MIX_MODELS.has(baseCode)) || /\b4-MIX\b/i.test(rawText)) {
    return { ...PREFIX_CLASSIFICATIONS[prefix], power_source: 'PETROL', drive_type: 'PETROL_4MIX' };
  }
  if (/\b2-MIX\b|\b2-TAKT\b/i.test(rawText)) {
    return { ...PREFIX_CLASSIFICATIONS[prefix], power_source: 'PETROL', drive_type: 'PETROL_2STROKE' };
  }
  return PREFIX_CLASSIFICATIONS[prefix] || null;
}

function fromFuelType(model = {}) {
  const fuelType = String(model.fuel_type || model.basic_classification?.fuel_type || '').toUpperCase();
  const powerSource = String(model.power_source || model.basic_classification?.power_source || '').toUpperCase();
  const engineType = String(model.engine_type || model.basic_classification?.engine_type || '').toUpperCase();
  const fuelLabel = String(model.fuel_type_label || '');
  const modelText = String(model.model_name || model.slug || '');
  const baseCode = extractBaseModelCode(modelText);

  if (fuelType === 'PETROL_4MIX' || engineType === 'STIHL_4_MIX' || /4-MIX/i.test(fuelLabel) || (baseCode && KNOWN_4MIX_MODELS.has(baseCode))) {
    return { power_source: 'PETROL', drive_type: 'PETROL_4MIX' };
  }
  if (fuelType === 'PETROL_2STROKE' || fuelType === 'PETROL_OIL_MIX' || engineType === 'COMBUSTION_2_STROKE' || /2-takt|2-mix/i.test(fuelLabel)) {
    return { power_source: 'PETROL', drive_type: 'PETROL_2STROKE' };
  }
  if (fuelType.startsWith('BATTERY') || powerSource === 'BATTERY' || /\baccu\b/i.test(fuelLabel)) {
    return { power_source: 'BATTERY', drive_type: 'BATTERY_ELECTRIC' };
  }
  if (fuelType.startsWith('ELECTRIC') || fuelType === 'MAINS_ELECTRIC' || fuelType === 'CORDED_ELECTRIC' || powerSource === 'ELECTRIC' || powerSource === 'ELECTRIC_CORDED' || /elektrisch|230\s*v/i.test(fuelLabel)) {
    return { power_source: 'ELECTRIC_CORDED', drive_type: 'CORDED_ELECTRIC' };
  }
  if (fuelType === 'PETROL' || powerSource === 'GASOLINE' || powerSource === 'PETROL' || /benzine/i.test(fuelLabel)) {
    const pfx = getPrefix(modelText);
    if (pfx === '__NUMERIC_0XX__' || (pfx && HANDHELD_2STROKE_PREFIXES.has(pfx))) {
      return { power_source: 'PETROL', drive_type: 'PETROL_2STROKE' };
    }
    return { power_source: 'PETROL', drive_type: 'PETROL_OTHER' };
  }
  return null;
}

function unknownClassification(conflictStatus = 'NONE') {
  return {
    machine_type: 'UNKNOWN',
    power_source: 'UNKNOWN',
    drive_type: 'UNKNOWN',
    display_label: DISPLAY_LABELS.UNKNOWN,
    evidence: 'UNKNOWN',
    confidence: 'UNKNOWN',
    conflict_status: conflictStatus,
    source_basis: null,
    engine_technology: null,
    engine_technology_label: null,
    engine_technology_evidence: 'UNKNOWN'
  };
}

function buildClassification(base, evidence, confidence, sourceBasis, seriesName = '') {
  const subjectText = `${seriesName || ''} ${sourceBasis || ''}`.trim();
  const hasMTronicSeriesSignal = (evidence === 'SERIES_DERIVED' || evidence === 'EXACT_MODEL_PROPERTY' || evidence === 'USER_CONFIRMED_PROPERTY' || evidence === 'PREFIX_DERIVED' || evidence === 'FAMILY_RULE_DERIVED') &&
    /(?:^|\s)C-M(?:\b|\s|$)|\bM-TRONIC\b/i.test(subjectText);
  const hasInjectionSignal = /\b(?:MS|TS)\s*500\s*i\b|\b500i\b/i.test(subjectText);
  const has4MixSignal = base.drive_type === 'PETROL_4MIX';

  const engineTechnology = hasInjectionSignal
    ? 'INJECTION'
    : hasMTronicSeriesSignal
      ? 'M_TRONIC'
      : has4MixSignal
        ? 'STIHL_4_MIX'
        : null;
  const engineTechnologyLabel = hasInjectionSignal
    ? 'STIHL Injection'
    : hasMTronicSeriesSignal
      ? 'M-Tronic'
      : has4MixSignal
        ? 'STIHL 4-MIX'
        : null;

  return {
    machine_type: base.machine_type || 'UNKNOWN',
    power_source: base.power_source || 'UNKNOWN',
    drive_type: base.drive_type || 'UNKNOWN',
    display_label: DISPLAY_LABELS[base.drive_type] || DISPLAY_LABELS.UNKNOWN,
    evidence,
    confidence,
    conflict_status: 'NONE',
    source_basis: sourceBasis,
    engine_technology: engineTechnology,
    engine_technology_label: engineTechnologyLabel,
    engine_technology_evidence: engineTechnology ? evidence : 'UNKNOWN'
  };
}

/**
 * Resolve only categorical machine attributes. Exact technical evidence is intentionally out of scope.
 */
export function resolveMachineClassification({
  identityStatus = 'MODEL_NOT_IDENTIFIED',
  exactModel = null,
  confirmedModel = null,
  resolvedModel = null,
  probableModelSeries = null,
  modelKey = null,
  category = null,
  modelPrefix = null,
  seriesClassification = null
} = {}) {
  // Phase 56L.1 & 56N: Attachment / Non-Machine Safety Gate - Unpowered attachments and accessories have no power source
  const candidate = exactModel || confirmedModel || resolvedModel || modelKey || probableModelSeries;
  if (candidate && ModelFamilyDriveRegistry.isAttachmentDesignation(candidate)) {
    return unknownClassification();
  }
  if (candidate && typeof candidate === 'string') {
    const elig = resolveMachineEligibility(candidate);
    if (elig.eligibility === MACHINE_ELIGIBILITY.UNPOWERED_ATTACHMENT || elig.eligibility === MACHINE_ELIGIBILITY.NON_MACHINE_NOISE) {
      return unknownClassification();
    }
  }

  const modelObj = exactModel || (identityStatus === 'USER_CONFIRMED_MODEL' ? confirmedModel : null);
  const exactBase = modelObj ? fromFuelType(modelObj) : null;
  const exactPrefix = getPrefix(modelObj?.model_name, resolvedModel, modelKey, modelPrefix);
  const exactPrefixInfo = resolvePrefixClassification(exactPrefix, modelObj?.model_name || resolvedModel || modelKey || '');
  if (exactBase) {
    const evidenceType = identityStatus === 'USER_CONFIRMED_MODEL' ? 'USER_CONFIRMED_PROPERTY' : 'EXACT_MODEL_PROPERTY';
    return buildClassification(
      { ...exactPrefixInfo, ...exactBase },
      evidenceType,
      'SUPPORTED',
      modelObj.model_name || modelKey,
      resolvedModel || modelKey || modelObj.model_name || ''
    );
  }

  const rawText = [probableModelSeries, resolvedModel, modelKey, modelPrefix].filter(Boolean).join(' ');
  const seriesPrefix = getPrefix(probableModelSeries, resolvedModel, modelKey, modelPrefix);
  const prefixBase = resolvePrefixClassification(seriesPrefix, rawText);
  if (identityStatus === 'PROBABLE_MODEL_SERIES' && probableModelSeries) {
    if (seriesClassification) {
      const explicit = {
        machine_type: seriesClassification.machine_type || prefixBase?.machine_type || 'UNKNOWN',
        power_source: seriesClassification.power_source || 'UNKNOWN',
        drive_type: seriesClassification.drive_type || 'UNKNOWN'
      };
      if (prefixBase && (explicit.power_source !== prefixBase.power_source || explicit.drive_type !== prefixBase.drive_type)) {
        return unknownClassification('CONFLICTED');
      }
      return buildClassification(explicit, 'SERIES_DERIVED', 'SUPPORTED_ESTIMATE', probableModelSeries, probableModelSeries);
    }
    if (prefixBase) {
      return buildClassification(prefixBase, 'SERIES_DERIVED', 'SUPPORTED_ESTIMATE', probableModelSeries, probableModelSeries);
    }
  }

  if ((identityStatus === 'EXACT_MODEL_IDENTIFIED' || identityStatus === 'USER_CONFIRMED_MODEL') && prefixBase) {
    return buildClassification(
      prefixBase,
      identityStatus === 'USER_CONFIRMED_MODEL' ? 'USER_CONFIRMED_PROPERTY' : 'PREFIX_DERIVED',
      'SUPPORTED',
      resolvedModel || modelKey || seriesPrefix,
      resolvedModel || modelKey || ''
    );
  }

  // Phase 56L: Fallback to verified model-family drive resolution
  const candidateModel = modelObj || resolvedModel || modelKey || probableModelSeries;
  if (candidateModel && (identityStatus !== 'MODEL_NOT_IDENTIFIED' || modelObj)) {
    const familyRes = ModelFamilyDriveRegistry.resolveDriveType(candidateModel);
    if (familyRes.resolution === 'FAMILY_RULE' || familyRes.resolution === 'EXPLICIT_MODEL') {
      const driveTypeMapped = familyRes.drive_type === 'PETROL'
        ? (prefixBase?.drive_type || 'PETROL_OTHER')
        : (familyRes.drive_type === 'BATTERY'
          ? 'BATTERY_ELECTRIC'
          : (familyRes.drive_type === 'MAINS_ELECTRIC' ? 'CORDED_ELECTRIC' : 'UNKNOWN'));
      const powerSourceMapped = familyRes.drive_type === 'PETROL'
        ? 'PETROL'
        : (familyRes.drive_type === 'BATTERY'
          ? 'BATTERY'
          : (familyRes.drive_type === 'MAINS_ELECTRIC' ? 'ELECTRIC_CORDED' : 'UNKNOWN'));
      const isExplicitModel = familyRes.resolution === 'EXPLICIT_MODEL';

      return buildClassification(
        {
          machine_type: familyRes.machine_type || prefixBase?.machine_type || 'UNKNOWN',
          power_source: powerSourceMapped,
          drive_type: driveTypeMapped
        },
        isExplicitModel ? 'EXACT_MODEL_PROPERTY' : 'FAMILY_RULE_DERIVED',
        'SUPPORTED',
        typeof candidateModel === 'string' ? candidateModel : candidateModel.model_name || modelKey,
        typeof candidateModel === 'string' ? candidateModel : candidateModel.model_name || modelKey || ''
      );
    }
  }

  if (prefixBase && identityStatus !== 'MODEL_NOT_IDENTIFIED') {
    return buildClassification(prefixBase, 'PREFIX_DERIVED', 'SUPPORTED_ESTIMATE', resolvedModel || modelKey || seriesPrefix, resolvedModel || modelKey || '');
  }

  return unknownClassification();
}

export function getClassificationContextLabel(classification = {}) {
  if (classification?.evidence === 'SERIES_DERIVED') return '≈ Afgeleid van waarschijnlijke modelreeks';
  if (classification?.evidence === 'PREFIX_DERIVED') return '≈ Afgeleid van modelaanduiding';
  if (classification?.evidence === 'FAMILY_RULE_DERIVED') return '≈ Afgeleid van geverifieerde modelfamilie';
  return null;
}

export const REPAIR_DRIVE_PROFILES = Object.freeze({
  PETROL_2STROKE: 'PETROL_2STROKE',
  PETROL_4MIX: 'PETROL_4MIX',
  M_TRONIC: 'M_TRONIC',
  BATTERY_REMOVABLE: 'BATTERY_REMOVABLE',
  BATTERY_INTEGRATED: 'BATTERY_INTEGRATED',
  CORDED_ELECTRIC: 'CORDED_ELECTRIC',
  MANUAL: 'MANUAL',
  UNKNOWN: 'UNKNOWN'
});

const INTEGRATED_BATTERY_MODEL_REGEX = /\b(?:HSA\s*(?:25|26|30|40|45)|FSA\s*(?:30|45)|BGA\s*(?:30|45))\b/i;

export function resolveRepairDriveProfile(model = null, technicalSpecs = {}) {
  if (!model || typeof model !== 'object') {
    return {
      profile: REPAIR_DRIVE_PROFILES.UNKNOWN,
      classification: unknownClassification(),
      label_nl: 'Onbekende aandrijving',
      label_de: 'Unbekannter Antrieb',
      isPetrol: false,
      isMTronic: false,
      isFourMix: false,
      isBattery: false,
      isIntegratedBattery: false,
      isRemovableBattery: false,
      isCordedElectric: false,
      isManual: false,
      isUnknown: true
    };
  }

  const modelName = String(model.model_name || model.slug || '');
  const classification = resolveMachineClassification({
    exactModel: model,
    modelKey: modelName,
    modelPrefix: getPrefix(modelName),
    identityStatus: 'EXACT_MODEL_IDENTIFIED'
  });

  const batterySystem = String(technicalSpecs?.battery_system || model.battery_system || '').trim().toUpperCase();
  const engineTech = String(
    technicalSpecs?.engine_technology ||
    model.engine_technology ||
    classification.engine_technology ||
    ''
  ).trim().toUpperCase();

  let profile = REPAIR_DRIVE_PROFILES.UNKNOWN;

  if (classification.power_source === 'MANUAL' || classification.drive_type === 'MANUAL' || /\bKG\s*\d{3}\b/i.test(modelName)) {
    profile = REPAIR_DRIVE_PROFILES.MANUAL;
  } else if (classification.power_source === 'ELECTRIC_CORDED' || classification.drive_type === 'CORDED_ELECTRIC') {
    profile = REPAIR_DRIVE_PROFILES.CORDED_ELECTRIC;
  } else if (classification.power_source === 'BATTERY' || classification.drive_type === 'BATTERY_ELECTRIC') {
    if (batterySystem === 'AI' || INTEGRATED_BATTERY_MODEL_REGEX.test(modelName)) {
      profile = REPAIR_DRIVE_PROFILES.BATTERY_INTEGRATED;
    } else {
      profile = REPAIR_DRIVE_PROFILES.BATTERY_REMOVABLE;
    }
  } else if (classification.power_source === 'PETROL') {
    if (engineTech === 'M_TRONIC' || /\bC-?M\b|\bM-?TRONIC\b/i.test(modelName)) {
      profile = REPAIR_DRIVE_PROFILES.M_TRONIC;
    } else if (classification.drive_type === 'PETROL_4MIX' || engineTech === 'STIHL_4_MIX') {
      profile = REPAIR_DRIVE_PROFILES.PETROL_4MIX;
    } else {
      profile = REPAIR_DRIVE_PROFILES.PETROL_2STROKE;
    }
  }

  const LABELS = {
    PETROL_2STROKE: { nl: 'Benzine (2-takt)', de: 'Benzin (2-Takt)' },
    PETROL_4MIX: { nl: 'Benzine (4-MIX)', de: 'Benzin (4-MIX)' },
    M_TRONIC: { nl: 'Benzine (M-Tronic)', de: 'Benzin (M-Tronic)' },
    BATTERY_REMOVABLE: { nl: 'Accu (uitneembaar)', de: 'Akku (Wechselakku)' },
    BATTERY_INTEGRATED: { nl: 'Accu (geïntegreerd)', de: 'Akku (integrierter Akku)' },
    CORDED_ELECTRIC: { nl: 'Elektrisch (230V)', de: 'Elektro (230V-Netz)' },
    MANUAL: { nl: 'Handgereedschap', de: 'Handgerät' },
    UNKNOWN: { nl: 'Onbekende aandrijving', de: 'Unbekannter Antrieb' }
  };

  return {
    profile,
    classification,
    label_nl: LABELS[profile].nl,
    label_de: LABELS[profile].de,
    isPetrol: profile === REPAIR_DRIVE_PROFILES.PETROL_2STROKE || profile === REPAIR_DRIVE_PROFILES.PETROL_4MIX || profile === REPAIR_DRIVE_PROFILES.M_TRONIC,
    isMTronic: profile === REPAIR_DRIVE_PROFILES.M_TRONIC,
    isFourMix: profile === REPAIR_DRIVE_PROFILES.PETROL_4MIX,
    isBattery: profile === REPAIR_DRIVE_PROFILES.BATTERY_REMOVABLE || profile === REPAIR_DRIVE_PROFILES.BATTERY_INTEGRATED,
    isIntegratedBattery: profile === REPAIR_DRIVE_PROFILES.BATTERY_INTEGRATED,
    isRemovableBattery: profile === REPAIR_DRIVE_PROFILES.BATTERY_REMOVABLE,
    isCordedElectric: profile === REPAIR_DRIVE_PROFILES.CORDED_ELECTRIC,
    isManual: profile === REPAIR_DRIVE_PROFILES.MANUAL,
    isUnknown: profile === REPAIR_DRIVE_PROFILES.UNKNOWN
  };
}
