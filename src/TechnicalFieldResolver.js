/**
 * Central Technical Field Resolver & Evidence Status Separation Layer
 *
 * Implements the 5-tier field resolution order per technical field:
 *   1. EXACT_VARIANT_VERIFIED  (official variant/primary manual record)
 *   2. BASE_MODEL_VERIFIED     (proven non-conflicted shared base model evidence)
 *   3. SERIES_VERIFIED         (proven series / catalog specs demonstrably applicable to variant)
 *   4. CLASSIFICATION_RULES    (verified drive & machine family classification rules)
 *   5. UNKNOWN                 ('Niet vastgesteld')
 *
 * Keeps evidence categories strictly separated so an unverified serial number
 * never hides proven model technical specs, while model documentation never
 * upgrades individual serial verification status.
 */

import {
  buildPublicEvidenceFields,
  buildPublicSourceSummary,
  getPublicEvidenceFactsForModel
} from './publicEvidence.js';
import { resolveMachineClassification, getClassificationContextLabel } from './driveClassification.js';
import { resolveModelRelationship } from './modelRelationships.js';

export const RESOLUTION_TIERS = Object.freeze({
  EXACT_VARIANT_VERIFIED: 'EXACT_VARIANT_VERIFIED',
  BASE_MODEL_VERIFIED: 'BASE_MODEL_VERIFIED',
  SERIES_VERIFIED: 'SERIES_VERIFIED',
  CLASSIFICATION_RULES: 'CLASSIFICATION_RULES',
  UNKNOWN: 'UNKNOWN'
});

/**
 * Verified primary manual specifications not yet hashed into legacy public_evidence_facts.json.
 * Source: Official STIHL Bedieningshandleiding 0458-172-0121-A_ZBA_03_01.pdf
 *   - Chapter 36 Specifications (pp. 42-43): MS 260, MS 260 C
 *   - Chapter 40 EC Declaration of Conformity (p. 44): Series MS 260, MS 260 C, MS 260 C-B,
 *     MS 260 C-B W, MS 260-DW, MS 260-N, MS 260-W, MS 260-VW, Serial identification number: 1121,
 *     Displacement: 50.2 cm3
 */
export const VERIFIED_PRIMARY_MODEL_SUPPLEMENTS = Object.freeze({
  'MS 260 C-B': Object.freeze({
    baseModel: 'MS 260',
    series_code: '1121',
    category: 'Kettingzaag',
    source_document_id: '0458-172-0121-A',
    source_title: 'STIHL MS 260 / MS 260 C / MS 260 C-B Bedieningshandleiding (0458-172-0121-A)',
    source_locator: '0458-172-0121-A_ZBA_03_01.pdf, Hfst. 36 & 40 (pp. 42-44)',
    supersedes_early_revision: true,
    fields: Object.freeze({
      displacement_cc: 50.2,
      bore_mm: 44.7,
      stroke_mm: 32,
      power_kw: 2.6,
      power_hp: 3.5,
      idle_speed_rpm: 2800,
      weight_kg: 4.9,
      spark_plug: 'Bosch WSR 6 F / NGK BPMR 7 A',
      electrode_gap_mm: 0.5,
      fuel_tank_ml: 460,
      oil_tank_ml: 290,
      chain_pitch: '.325"',
      chain_gauge_mm: 1.6,
      sound_pressure_db: 99,
      sound_power_db: 113,
      vibration_left: 3.6,
      vibration_right: 4.1,
      oil_mix_ratio: '1:50'
    })
  }),
  'MS 260 C': Object.freeze({
    baseModel: 'MS 260',
    series_code: '1121',
    category: 'Kettingzaag',
    source_document_id: '0458-172-0121-A',
    source_title: 'STIHL MS 260 / MS 260 C Bedieningshandleiding (0458-172-0121-A)',
    source_locator: '0458-172-0121-A_ZBA_03_01.pdf, Hfst. 36 & 40 (pp. 42-44)',
    supersedes_early_revision: true,
    fields: Object.freeze({
      displacement_cc: 50.2,
      bore_mm: 44.7,
      stroke_mm: 32,
      power_kw: 2.6,
      power_hp: 3.5,
      idle_speed_rpm: 2800,
      weight_kg: 4.9,
      spark_plug: 'Bosch WSR 6 F / NGK BPMR 7 A',
      electrode_gap_mm: 0.5,
      fuel_tank_ml: 460,
      oil_tank_ml: 290,
      chain_pitch: '.325"',
      chain_gauge_mm: 1.6,
      sound_pressure_db: 99,
      sound_power_db: 113,
      vibration_left: 3.6,
      vibration_right: 4.1,
      oil_mix_ratio: '1:50'
    })
  }),
  'MS 260': Object.freeze({
    baseModel: 'MS 260',
    series_code: '1121',
    category: 'Kettingzaag',
    source_document_id: '0458-172-0121-A',
    source_title: 'STIHL MS 260 / MS 260 C Bedieningshandleiding (0458-172-0121-A)',
    source_locator: '0458-172-0121-A_ZBA_03_01.pdf, Hfst. 36 & 40 (pp. 42-44)',
    supersedes_early_revision: true,
    fields: Object.freeze({
      displacement_cc: 50.2,
      bore_mm: 44.7,
      stroke_mm: 32,
      power_kw: 2.6,
      power_hp: 3.5,
      idle_speed_rpm: 2800,
      weight_kg: 4.8,
      spark_plug: 'Bosch WSR 6 F / NGK BPMR 7 A',
      electrode_gap_mm: 0.5,
      fuel_tank_ml: 460,
      oil_tank_ml: 290,
      chain_pitch: '.325"',
      chain_gauge_mm: 1.6,
      sound_pressure_db: 99,
      sound_power_db: 111,
      vibration_left: 3.6,
      vibration_right: 4.1,
      oil_mix_ratio: '1:50'
    })
  })
});

export const TECHNICAL_SPEC_KEYS = Object.freeze([
  'displacement_cc',
  'bore_mm',
  'stroke_mm',
  'power_kw',
  'power_hp',
  'weight_kg',
  'spark_plug',
  'electrode_gap_mm',
  'idle_speed_rpm',
  'carb_h_setting',
  'carb_l_setting',
  'carb_la_setting',
  'chain_pitch',
  'chain_gauge_mm',
  'oil_mix_ratio',
  'fuel_tank_l',
  'oil_tank_l',
  'fuel_tank_ml',
  'oil_tank_ml',
  'sound_pressure_db',
  'sound_power_db',
  'vibration_left',
  'vibration_right',
  'battery_system',
  'voltage_v'
]);

const COMBUSTION_ONLY_FIELDS = new Set([
  'displacement_cc',
  'bore_mm',
  'stroke_mm',
  'spark_plug',
  'electrode_gap_mm',
  'idle_speed_rpm',
  'carb_h_setting',
  'carb_l_setting',
  'carb_la_setting',
  'oil_mix_ratio',
  'fuel_tank_ml'
]);

const BATTERY_ONLY_FIELDS = new Set(['battery_system', 'voltage_v']);
const CHAINSAW_ONLY_FIELDS = new Set(['chain_pitch', 'chain_gauge_mm', 'oil_tank_ml']);

function normalizeKey(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/^STIHL\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeCompactKey(value) {
  return normalizeKey(value).replace(/[^A-Z0-9]/g, '');
}

function flattenValue(value) {
  if (Array.isArray(value)) {
    const parts = value
      .map((item) => {
        if (item && typeof item === 'object') {
          return [item.manufacturer, item.model].filter(Boolean).join(' ').trim();
        }
        return item == null ? '' : String(item).trim();
      })
      .filter(Boolean);
    return parts.length > 0 ? parts.join(' / ') : null;
  }
  return value;
}

/**
 * Finds an official primary manual supplement by variant name first, then base model name.
 */
export function findPrimaryVariantSupplement(variantName, baseModelName) {
  const candidates = [variantName, baseModelName].filter(Boolean);
  for (const candidate of candidates) {
    const norm = normalizeKey(candidate);
    if (VERIFIED_PRIMARY_MODEL_SUPPLEMENTS[norm]) {
      return VERIFIED_PRIMARY_MODEL_SUPPLEMENTS[norm];
    }
    const compact = normalizeCompactKey(candidate);
    for (const [key, entry] of Object.entries(VERIFIED_PRIMARY_MODEL_SUPPLEMENTS)) {
      if (normalizeCompactKey(key) === compact) {
        return entry;
      }
    }
  }
  return null;
}

/**
 * Checks whether a given technical field is physically compatible with the machine's drive and category.
 */
export function isFieldApplicableToMachine(field, { category = '', driveClassification = null } = {}) {
  const catLower = String(category || '').toLowerCase();
  const isBattery = driveClassification?.power_source === 'BATTERY';
  const isCorded = driveClassification?.power_source === 'ELECTRIC_CORDED';
  const isElectric = isBattery || isCorded;

  if (isElectric && COMBUSTION_ONLY_FIELDS.has(field)) return false;
  if (!isBattery && BATTERY_ONLY_FIELDS.has(field)) return false;

  if (CHAINSAW_ONLY_FIELDS.has(field)) {
    const allowsChain = catLower.includes('kettingzaag') ||
      catLower.includes('hoogsnoeier') ||
      catLower.includes('chainsaw') ||
      catLower.includes('pole pruner') ||
      driveClassification?.machine_type === 'CHAINSAW' ||
      driveClassification?.machine_type === 'POLE_PRUNER';
    if (!allowsChain) return false;
  }

  return true;
}

function findModelInDb(database, query) {
  const models = Array.isArray(database?.models) ? database.models : [];
  if (!query || models.length === 0) return null;
  const norm = normalizeKey(query);
  const compact = normalizeCompactKey(query);
  return models.find((m) =>
    normalizeKey(m.model_name) === norm ||
    normalizeKey(m.slug) === norm ||
    normalizeCompactKey(m.model_name) === compact ||
    (Array.isArray(m.variants) && m.variants.some((v) => normalizeCompactKey(v) === compact))
  ) || null;
}

/**
 * Resolves a machine's technical fields, series code, drive classification, and per-field provenance
 * using strict 5-tier precedence and fail-closed conflict checks.
 */
export function resolveTechnicalFields(context = {}, database = null, options = {}) {
  const identityStatus = context.modelIdentityStatus || context.identityStatus || null;
  const modelResolution = context.modelResolution || null;
  const variantName = context.variant || context.exactModel || context.model || context.resolvedModel || null;
  const baseModelObj = context.exactModelObj || context.modelObj || findModelInDb(database, context.baseModel || context.model_slug || variantName);
  const baseModelName = context.baseModel || baseModelObj?.model_name || context.resolvedModel || context.model || null;
  const category = context.category || baseModelObj?.category || 'UNKNOWN';
  const hasPublicEvidence = Boolean(database?.public_evidence || (Array.isArray(context.publicEvidenceFacts) && context.publicEvidenceFacts.length > 0));
  const includeSeriesSpecs = options.includeSeriesSpecs !== undefined ? options.includeSeriesSpecs : hasPublicEvidence;

  const isGateBlocked =
    modelResolution === 'EXACT_IDENTITY_ONLY' ||
    identityStatus === 'MODEL_NOT_IDENTIFIED' ||
    identityStatus === 'PROBABLE_MODEL_SERIES' ||
    identityStatus === 'PART_NUMBER';

  const driveClassification = context.driveClassification && context.driveClassification.drive_type && context.driveClassification.drive_type !== 'UNKNOWN'
    ? context.driveClassification
    : resolveMachineClassification({
        identityStatus: isGateBlocked ? (identityStatus || 'MODEL_NOT_IDENTIFIED') : 'EXACT_MODEL_IDENTIFIED',
        exactModel: baseModelObj,
        modelKey: variantName || baseModelName,
        probableModelSeries: context.probableModelSeries,
        category,
        modelPrefix: context.prefixCode
      });

  const seriesRelationship = baseModelName ? resolveModelRelationship(baseModelName) : null;
  const variantSupplement = isGateBlocked ? null : findPrimaryVariantSupplement(variantName, baseModelName);
  const seriesCode =
    context.seriesCode ||
    context.series_code ||
    variantSupplement?.series_code ||
    baseModelObj?.series_code ||
    seriesRelationship?.series_code ||
    null;

  if (isGateBlocked) {
    return {
      technicalSpecs: {},
      seriesCode,
      driveClassification,
      publicEvidenceFields: {},
      publicFacts: [],
      publicSourceSummary: null,
      fieldProvenance: {},
      resolutionTier: identityStatus === 'PROBABLE_MODEL_SERIES' ? RESOLUTION_TIERS.CLASSIFICATION_RULES : RESOLUTION_TIERS.UNKNOWN,
      hasVerifiedSpecs: false
    };
  }

  // Tier 2: Public Evidence Facts (shared base/variant facts + conflict detection)
  const evidenceTargetKey = baseModelObj?.slug || baseModelObj?.model_name || baseModelName || variantName;
  const publicFacts = Array.isArray(context.publicEvidenceFacts) && context.publicEvidenceFacts.length > 0
    ? context.publicEvidenceFacts
    : (evidenceTargetKey && database?.public_evidence ? getPublicEvidenceFactsForModel(evidenceTargetKey, database) : []);
  const peFields = context.publicEvidenceFields && Object.keys(context.publicEvidenceFields).length > 0
    ? context.publicEvidenceFields
    : (evidenceTargetKey && database?.public_evidence ? buildPublicEvidenceFields(evidenceTargetKey, database) : {});
  const publicSourceSummary = evidenceTargetKey && database?.public_evidence
    ? buildPublicSourceSummary(evidenceTargetKey, database)
    : null;

  const verificationStatus = baseModelObj?.provenance?.verification_status || baseModelObj?.data_status || null;
  const allowDbBase = Boolean(
    hasPublicEvidence &&
    baseModelObj &&
    (verificationStatus === 'PRIMARY_SOURCE_LINKED' ||
     verificationStatus === 'OFFICIAL_TS_DATA_AND_CATALOG' ||
     baseModelObj.specs_verified === true ||
     (baseModelObj.field_sources && Object.keys(baseModelObj.field_sources).length > 0))
  );
  const allowDbSeries = Boolean(
    hasPublicEvidence &&
    includeSeriesSpecs &&
    baseModelObj &&
    (allowDbBase || verificationStatus === 'SERIES_SOURCE_LINKED' || verificationStatus === 'CATALOG_IDENTITY_ONLY' || verificationStatus === 'IMPORTED_EVIDENCED_MODEL' || verificationStatus === 'MULTI_SOURCE_CATALOG_VERIFIED')
  );

  const technicalSpecs = {};
  const fieldProvenance = {};
  const resolvedPublicFields = { ...(peFields || {}) };
  const resolvedPublicFacts = Array.isArray(publicFacts) ? [...publicFacts] : [];

  for (const field of TECHNICAL_SPEC_KEYS) {
    if (!isFieldApplicableToMachine(field, { category, driveClassification })) {
      continue;
    }

    const peField = peFields[field];
    const isConflictedInPe = peField && peField.evidence_status === 'OFFICIAL_CONFLICTED';

    // Tier 1: Exact variant verified primary supplement (may supersede legacy early revision when explicit)
    const tier1Val = variantSupplement?.fields?.[field];
    const canTier1Apply = tier1Val !== undefined && tier1Val !== null && (!isConflictedInPe || variantSupplement.supersedes_early_revision);
    if (canTier1Apply) {
      const flatTier1 = flattenValue(tier1Val);
      technicalSpecs[field] = flatTier1;
      fieldProvenance[field] = {
        tier: RESOLUTION_TIERS.EXACT_VARIANT_VERIFIED,
        source: variantSupplement.source_title,
        documentNumber: variantSupplement.source_document_id,
        locator: variantSupplement.source_locator
      };
      const tier1Fact = {
        field,
        normalized_value: flatTier1,
        public_evidence_status: 'OFFICIAL_DOCUMENTED',
        evidence_status: 'OFFICIAL_DOCUMENTED',
        display_eligible: true,
        single_value_eligible: true,
        field_semantic_status: 'VALID',
        conflict_status: 'CLEAR',
        source_document_id: variantSupplement.source_document_id,
        source_document_title: variantSupplement.source_title,
        printed_page: 42
      };
      const existingIdx = resolvedPublicFacts.findIndex((f) => f?.field === field);
      if (existingIdx >= 0) resolvedPublicFacts[existingIdx] = tier1Fact;
      else resolvedPublicFacts.push(tier1Fact);
      resolvedPublicFields[field] = {
        value: flatTier1,
        evidence_status: 'OFFICIAL_DOCUMENTED',
        display_eligible: true,
        sourceDocumentId: variantSupplement.source_document_id,
        printedPage: 42
      };
      continue;
    }

    // Preserve explicit public-evidence conflicts (e.g. 046 stroke_mm)
    if (isConflictedInPe) {
      fieldProvenance[field] = {
        tier: RESOLUTION_TIERS.UNKNOWN,
        status: 'OFFICIAL_CONFLICTED',
        conflictingValues: peField.values || []
      };
      continue;
    }

    // Tier 2a: Proven non-conflicted public evidence single value (preferred official manual fact first via peFields)
    if (peField && peField.single_value_eligible !== false && peField.value != null && peField.value !== '') {
      const flatPref = flattenValue(peField.value);
      if (flatPref != null && flatPref !== '') {
        technicalSpecs[field] = flatPref;
        fieldProvenance[field] = {
          tier: RESOLUTION_TIERS.BASE_MODEL_VERIFIED,
          source: peField.sourceDocumentTitle || peField.sourceDocumentId || 'Officiële documentatie',
          documentNumber: peField.sourceDocumentId || peField.publicationId || null
        };
        continue;
      }
    }

    const peFact = publicFacts.find((f) => f.field === field && f.single_value_eligible !== false && f.conflict_status !== 'CONFLICTED' && f.field_semantic_status === 'VALID' && f.normalized_value != null);
    if (peFact) {
      const flat = flattenValue(peFact.normalized_value);
      if (flat != null && flat !== '') {
        technicalSpecs[field] = flat;
        fieldProvenance[field] = {
          tier: RESOLUTION_TIERS.BASE_MODEL_VERIFIED,
          source: peFact.source_document_title || peFact.source_document_id || 'Officiële documentatie',
          documentNumber: peFact.source_document_id || peFact.publication_id || null
        };
        continue;
      }
    }

    // Tier 2b: Primary-source-linked / field_sources canonical database values
    const dbRawVal = baseModelObj?.[field];
    const fvEntry = baseModelObj?.field_verification?.[field];
    const fvVal = fvEntry && typeof fvEntry === 'object' ? fvEntry.value : undefined;
    const candidateDbVal = dbRawVal !== undefined && dbRawVal !== null && dbRawVal !== '' ? dbRawVal : fvVal;

    if (allowDbBase && candidateDbVal !== undefined && candidateDbVal !== null && candidateDbVal !== '') {
      technicalSpecs[field] = flattenValue(candidateDbVal);
      fieldProvenance[field] = {
        tier: RESOLUTION_TIERS.BASE_MODEL_VERIFIED,
        source: baseModelObj.provenance?.source_title || baseModelObj.data_source || 'Officiële STIHL-bron',
        documentNumber: baseModelObj.provenance?.source_document_number || null
      };
      continue;
    }

    // Tier 3: Proven series or catalog-linked model values (only when applicable to variant)
    if (allowDbSeries && candidateDbVal !== undefined && candidateDbVal !== null && candidateDbVal !== '') {
      technicalSpecs[field] = flattenValue(candidateDbVal);
      fieldProvenance[field] = {
        tier: RESOLUTION_TIERS.SERIES_VERIFIED,
        source: fvEntry?.source || baseModelObj.provenance?.source_title || baseModelObj.data_source || 'Serie- / catalogusbron',
        seriesCode
      };
    }
  }

  const tiersUsed = new Set(Object.values(fieldProvenance).map((p) => p.tier));
  const resolutionTier = tiersUsed.has(RESOLUTION_TIERS.EXACT_VARIANT_VERIFIED)
    ? RESOLUTION_TIERS.EXACT_VARIANT_VERIFIED
    : tiersUsed.has(RESOLUTION_TIERS.BASE_MODEL_VERIFIED)
      ? RESOLUTION_TIERS.BASE_MODEL_VERIFIED
      : tiersUsed.has(RESOLUTION_TIERS.SERIES_VERIFIED)
        ? RESOLUTION_TIERS.SERIES_VERIFIED
        : (driveClassification?.drive_type && driveClassification.drive_type !== 'UNKNOWN'
          ? RESOLUTION_TIERS.CLASSIFICATION_RULES
          : RESOLUTION_TIERS.UNKNOWN);

  const enrichedSourceSummary = variantSupplement
    ? {
        ...(publicSourceSummary || {}),
        has_primary_document: true,
        source_document_id: variantSupplement.source_document_id,
        source_titles: [...new Set([variantSupplement.source_title, ...(publicSourceSummary?.source_titles || [])])],
        source_locators: [...new Set([variantSupplement.source_locator, ...(publicSourceSummary?.source_locators || [])])]
      }
    : publicSourceSummary;

  return {
    technicalSpecs,
    seriesCode,
    driveClassification,
    publicEvidenceFields: resolvedPublicFields,
    publicFacts: resolvedPublicFacts,
    publicSourceSummary: enrichedSourceSummary,
    fieldProvenance,
    resolutionTier,
    hasVerifiedSpecs: Object.keys(technicalSpecs).length > 0
  };
}

/**
 * Produces strictly separated evidence statuses across the 6 independent dimensions:
 * Modelidentificatie, Serienummerverificatie, Technische modelgegevens,
 * Productiejaar, Productielocatie, and StopHeling-status.
 */
export function buildSeparatedEvidenceStatuses(data = {}, resolved = null) {
  const hasSerial = Boolean(data.cleanedSerial || data.serialNumber || data.machine?.serial_number);
  const serialStatusRaw = data.serial_status || data.serialVerificationStatus || data.verification?.serial_verification_status || (hasSerial ? (data.identitySource === 'OFFICIAL_STIHL_LOOKUP' || data.modelIdentitySource === 'OFFICIAL_STIHL_LOOKUP' ? 'SERIAL_OFFICIALLY_VERIFIED' : 'SERIAL_UNVERIFIED') : 'SERIAL_NOT_PROVIDED');
  const identityStatusRaw = data.modelIdentityStatus || data.identityStatus || data.identity?.identity_status || 'MODEL_NOT_IDENTIFIED';
  const identitySourceRaw = data.modelIdentitySource || data.identitySource || data.identity?.identity_source || null;

  const isSerialOfficial = serialStatusRaw === 'SERIAL_OFFICIALLY_VERIFIED' || identitySourceRaw === 'OFFICIAL_STIHL_LOOKUP';
  const isModelRecognized = identityStatusRaw === 'EXACT_MODEL_IDENTIFIED' || identityStatusRaw === 'MODEL_CONFIRMED' || identityStatusRaw === 'USER_CONFIRMED_MODEL';
  const hasSpecs = Boolean(resolved?.hasVerifiedSpecs || (data.technicalSpecs && Object.keys(data.technicalSpecs).length > 0));
  const tier = resolved?.resolutionTier || (hasSpecs ? RESOLUTION_TIERS.BASE_MODEL_VERIFIED : RESOLUTION_TIERS.UNKNOWN);

  const estimatedYears = data.estimatedYears || data.productionPeriod || null;
  const ownerYear = data.ownerDeclaredYear || data.owner_declared_year || data.purchaseYear || data.machine?.owner_declared_year || data.machine?.purchase_year || null;
  const factoryCountry = data.factory?.country || data.plantInfo?.country || null;
  const factoryLocation = data.factory?.location || data.plantInfo?.location || null;
  const factoryStatus = data.factory?.sourceStatus || (factoryCountry && factoryCountry !== 'Onbekend' && !String(factoryCountry).toLowerCase().includes('niet bevestigd') ? 'ESTABLISHED' : 'UNVERIFIED');

  const stopHelingChecked = Boolean(data.stopHelingCheckedByUser || data.stopheling_checked_by_user || data.stopHelingStatus === 'USER_CHECKED_NO_RECORD');

  return {
    modelIdentification: {
      code: identityStatusRaw,
      verified: isModelRecognized,
      label: isSerialOfficial
        ? 'Exact model herkend (officiële serienummerkoppeling)'
        : identityStatusRaw === 'EXACT_MODEL_IDENTIFIED' || identityStatusRaw === 'MODEL_CONFIRMED'
          ? 'Model herkend in catalogus'
          : identityStatusRaw === 'USER_CONFIRMED_MODEL'
            ? 'Model bevestigd door gebruiker'
            : identityStatusRaw === 'PROBABLE_MODEL_SERIES'
              ? 'Waarschijnlijke modelreeks (niet bevestigd)'
              : 'Niet vastgesteld'
    },
    serialVerification: {
      code: isSerialOfficial ? 'SERIAL_OFFICIALLY_VERIFIED' : (hasSerial ? 'SERIAL_FORMAT_VALIDATED_NO_MODEL_PROOF' : 'SERIAL_NOT_PROVIDED'),
      verified: isSerialOfficial,
      label: isSerialOfficial
        ? 'Serienummer-modelkoppeling officieel bevestigd'
        : hasSerial
          ? 'Geen officiële serienummer-modelkoppeling; wel geldig serienummerformaat'
          : 'Geen serienummer opgegeven'
    },
    technicalData: {
      code: hasSpecs ? tier : 'NO_VERIFIED_SPECS',
      hasSpecs,
      tier,
      label: hasSpecs
        ? (tier === RESOLUTION_TIERS.EXACT_VARIANT_VERIFIED
          ? 'Officiële variant- en modeldocumentatie gekoppeld'
          : tier === RESOLUTION_TIERS.BASE_MODEL_VERIFIED
            ? 'Bewezen modeldocumentatie gekoppeld (onafhankelijk van serienummerbewijs)'
            : 'Bewezen serie- en catalogusgegevens gekoppeld')
        : 'Geen volledige technische specificaties beschikbaar'
    },
    productionYear: {
      code: estimatedYears && estimatedYears !== 'UNKNOWN' && !String(estimatedYears).includes('Niet afleidbaar')
        ? 'BREAKPOINT_ESTIMATED'
        : (ownerYear ? 'OWNER_DECLARED_ONLY' : 'UNKNOWN'),
      verified: false,
      label: estimatedYears && estimatedYears !== 'UNKNOWN' && !String(estimatedYears).includes('Niet afleidbaar')
        ? `${estimatedYears} (indicatie op basis van serienummerreeks)`
        : (ownerYear ? `Aankoopjaar ${ownerYear} (eigen opgave, geen fabrieksbouwjaar)` : 'Niet vastgesteld')
    },
    factoryLocation: {
      code: factoryStatus,
      verified: factoryStatus === 'ESTABLISHED',
      label: factoryStatus === 'ESTABLISHED' && factoryCountry
        ? `${factoryLocation ? `${factoryLocation}, ` : ''}${factoryCountry}`
        : (data.factory?.code ? `Fabriekscode ${data.factory.code} — locatie niet bevestigd` : 'Niet vastgesteld')
    },
    stopHeling: {
      code: stopHelingChecked ? 'USER_CHECKED_EXTERNAL' : 'EXTERNAL_CHECK_AVAILABLE',
      verified: false,
      url: 'https://www.stopheling.nl/',
      checkedByUser: stopHelingChecked,
      label: stopHelingChecked
        ? 'Zelf gecontroleerd door gebruiker op StopHeling.nl (geen garantie)'
        : 'Niet automatisch gecontroleerd — controleer zelf via StopHeling.nl',
      disclaimer: 'Een negatieve zoekuitslag op StopHeling is geen garantie dat de machine niet gestolen is.'
    }
  };
}
