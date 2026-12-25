/**
 * Central Technical Field Resolver & Evidence Status Separation Layer
 *
 * Implements the 5-tier field resolution order per technical field:
 *   1. EXACT_VARIANT_VERIFIED  (official variant/revision manual record matched by variant & serial range)
 *   2. BASE_MODEL_VERIFIED     (proven non-conflicted shared base model evidence / central registry)
 *   3. SERIES_VERIFIED         (per-field evidenced series/catalog values demonstrably applicable to variant)
 *   4. CLASSIFICATION_RULES    (verified drive & machine family classification rules)
 *   5. UNKNOWN                 ('Niet vastgesteld')
 *
 * All model specifications, multi-revision definitions, and legacy suppression rules live
 * in data/verified_technical_specifications_registry.json (compiled into
 * src/data/verifiedTechSpecsRegistry.js for browser safety), never hardcoded here.
 *
 * Keeps evidence categories strictly separated across 5 dimensions:
 *   - DIRECT_OFFICIAL_STIHL
 *   - IMPORTED_MY_STIHL
 *   - MODEL_DOCUMENTATION
 *   - DERIVED_INFORMATION
 *   - USER_PROVIDED
 */

import {
  buildPublicEvidenceFields,
  buildPublicSourceSummary,
  getPublicEvidenceFactsForModel
} from './publicEvidence.js';
import { resolveMachineClassification } from './driveClassification.js';
import { resolveModelRelationship } from './modelRelationships.js';
import { VERIFIED_TECH_SPECS_REGISTRY } from './data/verifiedTechSpecsRegistry.js';
import { OFFICIAL_MANUAL_ENRICHMENT } from './data/officialManualsEnrichment.js';

export const RESOLUTION_TIERS = Object.freeze({
  EXACT_VARIANT_VERIFIED: 'EXACT_VARIANT_VERIFIED',
  BASE_MODEL_VERIFIED: 'BASE_MODEL_VERIFIED',
  OFFICIAL_THIRD_PARTY_HOSTED: 'OFFICIAL_THIRD_PARTY_HOSTED',
  SERIES_VERIFIED: 'SERIES_VERIFIED',
  SECONDARY_ARCHIVE_SUPPORTED: 'SECONDARY_ARCHIVE_SUPPORTED',
  CLASSIFICATION_RULES: 'CLASSIFICATION_RULES',
  UNKNOWN: 'UNKNOWN'
});

export const EVIDENCE_CATEGORIES = Object.freeze({
  DIRECT_OFFICIAL_STIHL: 'DIRECT_OFFICIAL_STIHL',
  IMPORTED_MY_STIHL: 'IMPORTED_MY_STIHL',
  MODEL_DOCUMENTATION: 'MODEL_DOCUMENTATION',
  OFFICIAL_THIRD_PARTY_HOSTED: 'OFFICIAL_THIRD_PARTY_HOSTED',
  INDEPENDENT_HISTORICAL_ARCHIVE: 'INDEPENDENT_HISTORICAL_ARCHIVE',
  RELIABLE_SECONDARY_SOURCE: 'RELIABLE_SECONDARY_SOURCE',
  COMMERCIAL_SUPPLIER: 'COMMERCIAL_SUPPLIER',
  DERIVED_INFORMATION: 'DERIVED_INFORMATION',
  USER_PROVIDED: 'USER_PROVIDED',
  EXTERNAL_CHECK: 'EXTERNAL_CHECK',
  UNKNOWN: 'UNKNOWN'
});

export const OFFICIAL_PRIMARY_TIERS = new Set([
  'OFFICIAL_WORKSHOP_MANUAL',
  'OFFICIAL_INSTRUCTION_MANUAL',
  'OFFICIAL_STIHL_MANUAL',
  'OFFICIAL_SCS_PRUFDATEN',
  'OFFICIAL_PRODUCT_PAGE'
]);

export const OFFICIAL_THIRD_PARTY_HOSTED_TIERS = new Set([
  'OFFICIAL_THIRD_PARTY_HOSTED_MANUAL'
]);

export const SECONDARY_ARCHIVE_TIERS = new Set([
  'INDEPENDENT_HISTORICAL_ARCHIVE',
  'RELIABLE_SECONDARY_SOURCE',
  'COMMERCIAL_SUPPLIER'
]);

export const SOURCE_CLASSIFICATIONS = Object.freeze({
  OFFICIAL_MANUFACTURER_DIRECT: 'OFFICIAL_MANUFACTURER_DIRECT',
  OFFICIAL_MANUFACTURER_THIRD_PARTY_HOSTED: 'OFFICIAL_MANUFACTURER_THIRD_PARTY_HOSTED',
  INDEPENDENT_HISTORICAL_ARCHIVE: 'INDEPENDENT_HISTORICAL_ARCHIVE',
  RELIABLE_SECONDARY_SOURCE: 'RELIABLE_SECONDARY_SOURCE',
  COMMERCIAL_SUPPLIER: 'COMMERCIAL_SUPPLIER',
  SERIES_OR_CATALOG_RECORD: 'SERIES_OR_CATALOG_RECORD',
  DERIVED_INFORMATION: 'DERIVED_INFORMATION',
  USER_PROVIDED: 'USER_PROVIDED'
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
  'max_speed_rpm',
  'max_engine_speed_rpm',
  'clutch_speed_rpm',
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
  'blowing_force_n',
  'sound_pressure_db',
  'sound_power_db',
  'vibration_left',
  'vibration_right',
  'battery_system',
  'voltage_v',
  'carburetor_type',
  'ignition_air_gap_mm',
  'starter_rope_spec',
  'torque_flywheel_nm',
  'torque_clutch_nm',
  'torque_cylinder_nm',
  'oil_pump_feed_rate',
  'drive_source',
  'drive_mechanism',
  'engine_type',
  'engine_configuration',
  'fuel_min_octane_ron',
  'fuel_max_ethanol_percent',
  'guide_bar_lengths_cm',
  'blade_length_mm',
  'air_velocity_m_s',
  'air_flow_m3_h'
]);

const COMBUSTION_ONLY_FIELDS = new Set([
  'displacement_cc',
  'bore_mm',
  'stroke_mm',
  'spark_plug',
  'electrode_gap_mm',
  'idle_speed_rpm',
  'max_speed_rpm',
  'max_engine_speed_rpm',
  'clutch_speed_rpm',
  'carb_h_setting',
  'carb_l_setting',
  'carb_la_setting',
  'oil_mix_ratio',
  'fuel_tank_ml',
  'fuel_tank_l',
  'carburetor_type',
  'ignition_air_gap_mm',
  'starter_rope_spec',
  'torque_flywheel_nm',
  'torque_clutch_nm',
  'torque_cylinder_nm',
  'oil_pump_feed_rate',
  'engine_configuration',
  'fuel_min_octane_ron',
  'fuel_max_ethanol_percent'
]);

const BATTERY_ONLY_FIELDS = new Set(['battery_system']);
const ELECTRIC_OR_BATTERY_VOLTAGE = new Set(['voltage_v']);
const CHAINSAW_ONLY_FIELDS = new Set(['chain_pitch', 'chain_gauge_mm', 'oil_tank_ml', 'oil_tank_l', 'oil_pump_feed_rate', 'guide_bar_lengths_cm']);
const HEDGE_TRIMMER_ONLY_FIELDS = new Set(['blade_length_mm']);
const BLOWER_ONLY_FIELDS = new Set(['air_velocity_m_s', 'air_flow_m3_h']);

const MANUAL_MODELS_BY_SLUG = OFFICIAL_MANUAL_ENRICHMENT?.models || {};
const MANUAL_MODELS_BY_KEY = new Map();
for (const entry of Object.values(MANUAL_MODELS_BY_SLUG)) {
  const key = normalizeCompactKey(entry.canonical_model_name || entry.canonical_model_slug || '');
  if (key) MANUAL_MODELS_BY_KEY.set(key, entry);
}

function getOfficialManualEntry({ variantName, baseModelName, slug, baseModelObj }) {
  const candidates = [slug, baseModelObj?.slug, variantName, baseModelName, baseModelObj?.model_name].filter(Boolean);
  for (const candidate of candidates) {
    const idKey = String(candidate).trim().toLowerCase();
    if (MANUAL_MODELS_BY_SLUG[idKey]) return MANUAL_MODELS_BY_SLUG[idKey];
    const compact = normalizeCompactKey(candidate);
    if (MANUAL_MODELS_BY_SLUG[compact]) return MANUAL_MODELS_BY_SLUG[compact];
    if (MANUAL_MODELS_BY_KEY.has(compact)) return MANUAL_MODELS_BY_KEY.get(compact);
  }
  return null;
}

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

function getRegistryModelsMap(database) {
  if (database?.verified_specifications?.models && typeof database.verified_specifications.models === 'object') {
    return database.verified_specifications.models;
  }
  return VERIFIED_TECH_SPECS_REGISTRY;
}

export function findRegistryEntry(variantName, baseModelName, slug, database = null) {
  const modelsMap = getRegistryModelsMap(database);
  if (!modelsMap) return null;
  if (slug && modelsMap[slug]) return modelsMap[slug];

  const candidates = [variantName, baseModelName].filter(Boolean);
  for (const candidate of candidates) {
    const norm = normalizeKey(candidate);
    const compact = normalizeCompactKey(candidate);
    const slugGuess = norm.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (modelsMap[slugGuess]) return modelsMap[slugGuess];
    for (const entry of Object.values(modelsMap)) {
      if (normalizeCompactKey(entry.model_name) === compact || normalizeCompactKey(entry.slug) === compact) {
        return entry;
      }
    }
  }
  return null;
}

/**
 * Resolves applicability of multi-revision specifications by explicit variant designation,
 * production serial number range, and documented revision metadata.
 */
function resolveApplicableRevisions(regEntry, { variantName, baseModelName, serialNumber } = {}) {
  if (!regEntry || !Array.isArray(regEntry.revisions) || regEntry.revisions.length === 0) {
    return { mode: 'NONE', selectedRevision: null, revisions: [], isAmbiguous: false };
  }

  const varNorm = normalizeKey(variantName);
  const baseNorm = normalizeKey(baseModelName || regEntry.model_name);
  const serialClean = String(serialNumber || '').replace(/\s+/g, '');
  const serialNum = /^\d{8,10}$/.test(serialClean) ? parseInt(serialClean, 10) : null;
  const hasDiscriminatingVariant = Boolean(varNorm && baseNorm && varNorm !== baseNorm);

  const matching = regEntry.revisions.filter((rev) => {
    const variantsList = Array.isArray(rev.applies_to_variants) ? rev.applies_to_variants.map(normalizeKey) : [];
    const exactVarMatch = hasDiscriminatingVariant && variantsList.some((v) => v === varNorm || normalizeCompactKey(v) === normalizeCompactKey(varNorm));

    if (hasDiscriminatingVariant) {
      if (variantsList.length > 0 && !exactVarMatch) {
        // Explicit discriminating variant (e.g. MS 260 C-B) excludes early base-only revision
        return false;
      }
      return exactVarMatch;
    }

    if (serialNum !== null) {
      if (rev.serial_min != null && serialNum < rev.serial_min) return false;
      if (rev.serial_max != null && serialNum > rev.serial_max) return false;
      return true;
    }

    return true;
  });

  if (matching.length === 1) {
    return {
      mode: 'UNIQUE_REVISION',
      selectedRevision: matching[0],
      revisions: regEntry.revisions,
      isAmbiguous: false
    };
  }

  if (matching.length > 1) {
    return {
      mode: 'REVISION_AMBIGUOUS',
      selectedRevision: null,
      revisions: matching,
      isAmbiguous: true
    };
  }

  // Fail closed to all documented revisions if an unknown custom variant matched neither
  return {
    mode: 'REVISION_AMBIGUOUS',
    selectedRevision: null,
    revisions: regEntry.revisions,
    isAmbiguous: regEntry.revisions.length > 1
  };
}

/**
 * Data-driven lookup for Mijn Machines / Passport UI, returning unambiguous series_code & fields
 * from the central verified technical specifications registry (never hardcoded in code).
 */
export function findPrimaryVariantSupplement(variantName, baseModelName, serialNumber = null, database = null) {
  const regEntry = findRegistryEntry(variantName, baseModelName, null, database);
  if (!regEntry) return null;
  const revState = resolveApplicableRevisions(regEntry, {
    variantName,
    baseModelName: baseModelName || regEntry.model_name,
    serialNumber
  });
  const fields = {};
  for (const [k, rawVal] of Object.entries(regEntry.fields || {})) {
    const val = (rawVal && typeof rawVal === 'object' && !Array.isArray(rawVal) && 'value' in rawVal) ? rawVal.value : rawVal;
    if (val !== undefined && val !== null && val !== '') fields[k] = val;
  }
  if (revState.mode === 'UNIQUE_REVISION' && revState.selectedRevision?.fields) {
    Object.assign(fields, revState.selectedRevision.fields);
    return {
      series_code: regEntry.series_code || null,
      source_document_id: revState.selectedRevision.source_document_id || null,
      source_title: revState.selectedRevision.source_title || null,
      fields
    };
  }
  if (revState.isAmbiguous && Array.isArray(regEntry.revision_fields)) {
    for (const rf of regEntry.revision_fields) delete fields[rf];
  }
  return Object.keys(fields).length > 0 || regEntry.series_code
    ? {
        series_code: regEntry.series_code || null,
        source_document_id: null,
        source_title: null,
        fields
      }
    : null;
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
  if (!isElectric && ELECTRIC_OR_BATTERY_VOLTAGE.has(field)) return false;

  if (CHAINSAW_ONLY_FIELDS.has(field)) {
    const allowsChain = catLower.includes('kettingzaag') ||
      catLower.includes('hoogsnoeier') ||
      catLower.includes('chainsaw') ||
      catLower.includes('pole pruner') ||
      driveClassification?.machine_type === 'CHAINSAW' ||
      driveClassification?.machine_type === 'POLE_PRUNER';
    if (!allowsChain) return false;
  }
  if (HEDGE_TRIMMER_ONLY_FIELDS.has(field)) {
    const allowsHedge = catLower.includes('heggenschaar') || catLower.includes('heggensnoeier') ||
      catLower.includes('hedge trimmer') || catLower.includes('hedge') ||
      driveClassification?.machine_type === 'HEDGE_TRIMMER';
    if (!allowsHedge) return false;
  }
  if (BLOWER_ONLY_FIELDS.has(field)) {
    const allowsBlower = catLower.includes('bladblazer') || catLower.includes('nevelspuit') ||
      catLower.includes('blower') || catLower.includes('sprayer') ||
      driveClassification?.machine_type === 'BLOWER' || driveClassification?.machine_type === 'SPRAYER_BLOWER';
    if (!allowsBlower) return false;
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
 * Resolves a machine's technical fields, series code, drive classification, revision state,
 * and per-field provenance using strict 5-tier precedence and fail-closed conflict checks.
 */
export function resolveTechnicalFields(context = {}, database = null, options = {}) {
  const identityStatus = context.modelIdentityStatus || context.identityStatus || null;
  const modelResolution = context.modelResolution || null;
  const variantName = context.variant || context.exactModel || context.model || context.resolvedModel || null;
  const baseModelObj = context.exactModelObj || context.modelObj || findModelInDb(database, context.baseModel || context.model_slug || variantName);
  const baseModelName = context.baseModel || baseModelObj?.model_name || context.resolvedModel || context.model || null;
  const modelSlug = context.model_slug || baseModelObj?.slug || null;
  const category = context.category || baseModelObj?.category || 'UNKNOWN';
  const serialNumber = context.serialNumber || context.cleanedSerial || context.machine?.serial_number || null;

  const hasPublicEvidence = Boolean(
    database?.public_evidence ||
    database?.verified_specifications ||
    options.useVerifiedRegistry ||
    (Array.isArray(context.publicEvidenceFacts) && context.publicEvidenceFacts.length > 0)
  );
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
  const regEntry = isGateBlocked || !hasPublicEvidence ? null : findRegistryEntry(variantName, baseModelName, modelSlug, database);
  const manualEntry = isGateBlocked || !hasPublicEvidence || options.includeOfficialManuals === false
    ? null
    : getOfficialManualEntry({ variantName, baseModelName, slug: modelSlug, baseModelObj });
  const revisionState = resolveApplicableRevisions(regEntry, {
    variantName,
    baseModelName,
    serialNumber
  });

  const seriesCode =
    context.seriesCode ||
    context.series_code ||
    regEntry?.series_code ||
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
      revisionAmbiguity: null,
      revisionOptions: null,
      revisionSummary: null,
      resolutionTier: identityStatus === 'PROBABLE_MODEL_SERIES' ? RESOLUTION_TIERS.CLASSIFICATION_RULES : RESOLUTION_TIERS.UNKNOWN,
      hasVerifiedSpecs: false
    };
  }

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

  const technicalSpecs = {};
  const fieldProvenance = {};
  const resolvedPublicFields = { ...(peFields || {}) };
  const resolvedPublicFacts = Array.isArray(publicFacts) ? [...publicFacts] : [];
  const suppressedFields = new Set(regEntry?.suppressed_legacy?.fields || []);
  const revisionFieldSet = new Set(regEntry?.revision_fields || []);

  // Remove any suppressed misattributed legacy PE fields so they cannot leak into specs or conflict views
  for (const supField of suppressedFields) {
    delete resolvedPublicFields[supField];
  }

  const recordProvenanceFact = (field, value, prov) => {
    const flatVal = flattenValue(value);
    if (flatVal == null || flatVal === '') return;
    const evTier = prov.evidenceTier || null;
    const isDirectOfficial = prov.tier === RESOLUTION_TIERS.EXACT_VARIANT_VERIFIED ||
      prov.tier === RESOLUTION_TIERS.BASE_MODEL_VERIFIED ||
      (evTier && OFFICIAL_PRIMARY_TIERS.has(evTier));
    const isThirdPartyOfficial = prov.tier === RESOLUTION_TIERS.OFFICIAL_THIRD_PARTY_HOSTED ||
      (evTier && OFFICIAL_THIRD_PARTY_HOSTED_TIERS.has(evTier));
    const isSecondaryArchive = prov.tier === RESOLUTION_TIERS.SECONDARY_ARCHIVE_SUPPORTED ||
      (evTier && SECONDARY_ARCHIVE_TIERS.has(evTier));

    const evidenceStatus = isDirectOfficial
      ? 'OFFICIAL_DOCUMENTED'
      : isThirdPartyOfficial
        ? 'OFFICIAL_THIRD_PARTY_HOSTED_MANUAL'
        : isSecondaryArchive
          ? (evTier || 'RELIABLE_SECONDARY_SOURCE')
          : 'SERIES_CATALOG_DOCUMENTED';

    const sourceClassification = prov.sourceClassification || (
      isDirectOfficial
        ? SOURCE_CLASSIFICATIONS.OFFICIAL_MANUFACTURER_DIRECT
        : isThirdPartyOfficial
          ? SOURCE_CLASSIFICATIONS.OFFICIAL_MANUFACTURER_THIRD_PARTY_HOSTED
          : evTier === 'INDEPENDENT_HISTORICAL_ARCHIVE'
            ? SOURCE_CLASSIFICATIONS.INDEPENDENT_HISTORICAL_ARCHIVE
            : evTier === 'COMMERCIAL_SUPPLIER'
              ? SOURCE_CLASSIFICATIONS.COMMERCIAL_SUPPLIER
              : isSecondaryArchive
                ? SOURCE_CLASSIFICATIONS.RELIABLE_SECONDARY_SOURCE
                : SOURCE_CLASSIFICATIONS.SERIES_OR_CATALOG_RECORD
    );

    technicalSpecs[field] = flatVal;
    fieldProvenance[field] = {
      ...prov,
      evidenceTier: evTier,
      sourceClassification,
      evidenceStatus
    };
    resolvedPublicFields[field] = {
      value: flatVal,
      evidence_status: evidenceStatus,
      source_classification: sourceClassification,
      evidence_tier: evTier,
      single_value_eligible: true,
      display_eligible: true,
      sourceDocumentId: prov.documentNumber || prov.seriesCode || null,
      sourceDocumentTitle: prov.source || null,
      sourcePage: prov.pdfPage || null,
      sourcePages: Array.isArray(prov.pdfPages) && prov.pdfPages.length > 0 ? prov.pdfPages : (prov.pdfPage ? [prov.pdfPage] : null),
      sourceLanguage: prov.documentLanguage || null,
      sourceRevision: prov.documentRevision || null
    };
    const factObj = {
      field,
      normalized_value: flatVal,
      public_evidence_status: evidenceStatus,
      evidence_status: evidenceStatus,
      source_classification: sourceClassification,
      evidence_tier: evTier,
      display_eligible: true,
      single_value_eligible: true,
      field_semantic_status: 'VALID',
      conflict_status: 'CLEAR',
      source_document_id: prov.documentNumber || null,
      source_document_title: prov.source || (isSecondaryArchive ? 'Onafhankelijk historisch archief / secundaire bron' : 'Officiële STIHL-bron'),
      printed_page: prov.pdfPage || null,
      document_language: prov.documentLanguage || null,
      document_revision: prov.documentRevision || null
    };
    const existingIdx = resolvedPublicFacts.findIndex((f) => f?.field === field);
    if (existingIdx >= 0) resolvedPublicFacts[existingIdx] = factObj;
    else resolvedPublicFacts.push(factObj);
  };

  for (const field of TECHNICAL_SPEC_KEYS) {
    if (!isFieldApplicableToMachine(field, { category, driveClassification })) {
      continue;
    }

    // Tier 0: Proven field correction from an official model-bound STIHL
    // manual (Fase HANDLEIDINGEN-2). Only a small, explicitly reasoned list of
    // corrections is published; it overrides a stale/conflicting baseline for
    // this single field while keeping the original page evidence.
    const manualCorrection = options.includeOfficialManuals === false ? null : manualEntry?.corrections?.[field];
    if (manualCorrection && manualCorrection.value !== undefined && manualCorrection.value !== null && manualCorrection.value !== '') {
      recordProvenanceFact(field, manualCorrection.value, {
        tier: RESOLUTION_TIERS.BASE_MODEL_VERIFIED,
        evidenceTier: 'OFFICIAL_STIHL_MANUAL',
        sourceClassification: SOURCE_CLASSIFICATIONS.OFFICIAL_MANUFACTURER_DIRECT,
        source: manualCorrection.document_title || 'Officiële STIHL-handleiding',
        documentNumber: manualCorrection.document_id || null,
        locator: `${manualCorrection.document_title || 'Officiële STIHL-handleiding'} — PDF p. ${manualCorrection.pdf_page}`,
        locatorUrl: manualCorrection.document_url || null,
        pdfPage: manualCorrection.pdf_page || null,
        pdfPages: manualCorrection.pdf_pages || (manualCorrection.pdf_page ? [manualCorrection.pdf_page] : null),
        documentLanguage: manualCorrection.document_language || null,
        documentRevision: manualCorrection.document_revision || null,
        correctionStatus: 'RESOLVED_CORRECTED',
        correctionReasonCode: manualCorrection.correction_reason_code || null,
        correctionReason: manualCorrection.correction_reason || null,
        correctionPreviousValue: manualCorrection.previous_value ?? null,
        correctionPreviousSource: manualCorrection.previous_source || null
      });
      continue;
    }

    const peField = suppressedFields.has(field) ? null : peFields[field];
    const isConflictedInPe = Boolean(peField && peField.evidence_status === 'OFFICIAL_CONFLICTED');

    // Tier 1A: Ambiguous multi-revision field -> preserve all documented revision alternatives, NEVER guess one!
    if (revisionState.isAmbiguous && revisionFieldSet.has(field)) {
      const optionsForField = revisionState.revisions
        .filter((rev) => rev.fields && rev.fields[field] !== undefined && rev.fields[field] !== null)
        .map((rev) => ({
          revisionId: rev.revision_id,
          label: rev.label,
          value: rev.fields[field],
          sourceLabel: rev.source_title,
          sourceDocumentId: rev.source_document_id,
          locator: rev.source_locator
        }));
      if (optionsForField.length >= 2) {
        fieldProvenance[field] = {
          tier: RESOLUTION_TIERS.UNKNOWN,
          status: 'OFFICIAL_REVISION_AMBIGUOUS',
          conflictingValues: optionsForField
        };
        resolvedPublicFields[field] = {
          evidence_status: 'OFFICIAL_CONFLICTED',
          revision_ambiguous: true,
          single_value_eligible: false,
          display_eligible: true,
          values: optionsForField
        };
        const conflictFact = {
          field,
          normalized_value: null,
          public_evidence_status: 'OFFICIAL_CONFLICTED',
          evidence_status: 'OFFICIAL_CONFLICTED',
          display_eligible: true,
          single_value_eligible: false,
          field_semantic_status: 'CONFLICTED',
          conflict_status: 'CONFLICTED',
          conflicting_values: optionsForField
        };
        const idx = resolvedPublicFacts.findIndex((f) => f?.field === field);
        if (idx >= 0) resolvedPublicFacts[idx] = conflictFact;
        else resolvedPublicFacts.push(conflictFact);
        continue;
      }
    }

    // Tier 1B: Unique matching official revision (e.g. MS 260 C-B / serial 161441572 -> ms260_late_50_2)
    if (revisionState.mode === 'UNIQUE_REVISION' && revisionState.selectedRevision?.fields?.[field] !== undefined) {
      const rev = revisionState.selectedRevision;
      recordProvenanceFact(field, rev.fields[field], {
        tier: RESOLUTION_TIERS.EXACT_VARIANT_VERIFIED,
        source: rev.source_title,
        documentNumber: rev.source_document_id,
        locator: rev.source_locator,
        revisionId: rev.revision_id
      });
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

function mapEvidenceTierToResolutionTier(evTier) {
  if (evTier && OFFICIAL_THIRD_PARTY_HOSTED_TIERS.has(evTier)) return RESOLUTION_TIERS.OFFICIAL_THIRD_PARTY_HOSTED;
  if (evTier && SECONDARY_ARCHIVE_TIERS.has(evTier)) return RESOLUTION_TIERS.SECONDARY_ARCHIVE_SUPPORTED;
  if (evTier === 'OFFICIAL_CATALOG_RECORD' || evTier === 'SERIES_CATALOG_DOCUMENTED') return RESOLUTION_TIERS.SERIES_VERIFIED;
  return RESOLUTION_TIERS.BASE_MODEL_VERIFIED;
}

    // Tier 2a: Proven non-conflicted public evidence single value
    if (peField && peField.single_value_eligible !== false && peField.value != null && peField.value !== '') {
      const flatPref = flattenValue(peField.value);
      if (flatPref != null && flatPref !== '') {
        const peTierStr = peField.evidence_tier || peField.evidence_status || peField.public_evidence_status || null;
        const mappedPeTier = mapEvidenceTierToResolutionTier(peTierStr);
        technicalSpecs[field] = flatPref;
        fieldProvenance[field] = {
          tier: mappedPeTier,
          evidence_tier: peTierStr,
          source_classification: peField.source_classification || null,
          source: peField.sourceDocumentTitle || peField.sourceDocumentId || (SECONDARY_ARCHIVE_TIERS.has(peTierStr) ? 'Secundaire technische bron' : 'Modeldocumentatie'),
          documentNumber: peField.sourceDocumentId || peField.publicationId || null
        };
        continue;
      }
    }

    const peFact = suppressedFields.has(field)
      ? null
      : publicFacts.find((f) => f.field === field && f.single_value_eligible !== false && f.conflict_status !== 'CONFLICTED' && f.field_semantic_status === 'VALID' && f.normalized_value != null);
    if (peFact) {
      const flat = flattenValue(peFact.normalized_value);
      if (flat != null && flat !== '') {
        const factTierStr = peFact.evidence_status || peFact.public_evidence_status || peFact.evidence_tier || null;
        const mappedFactTier = mapEvidenceTierToResolutionTier(factTierStr);
        technicalSpecs[field] = flat;
        fieldProvenance[field] = {
          tier: mappedFactTier,
          evidence_tier: factTierStr,
          source_classification: peFact.source_classification || null,
          source: peFact.source_document_title || peFact.source_document_id || (SECONDARY_ARCHIVE_TIERS.has(factTierStr) ? 'Secundaire technische bron' : 'Modeldocumentatie'),
          documentNumber: peFact.source_document_id || peFact.publication_id || null
        };
        continue;
      }
    }

    // Tier 2b: Central Verified Technical Specifications Registry (recovered workshop/instruction manuals, SCS, STIHL pages)
    // Supports both JSON schema (fields[f] = { value, source_title, ... }) and compact JS registry ({ fields[f], provenance[f] })
    const rawRegField = regEntry?.fields?.[field];
    const isRichRegObj = rawRegField && typeof rawRegField === 'object' && !Array.isArray(rawRegField) && ('value' in rawRegField);
    const regFieldVal = isRichRegObj ? rawRegField.value : rawRegField;
    const regFieldProv = isRichRegObj ? rawRegField : regEntry?.provenance?.[field];
    if (hasPublicEvidence && regFieldVal !== undefined && regFieldVal !== null && regFieldVal !== '' && regFieldProv) {
      const evTier = regFieldProv.evidence_tier || null;
      const mappedTier = mapEvidenceTierToResolutionTier(evTier);
      recordProvenanceFact(field, regFieldVal, {
        tier: mappedTier,
        evidenceTier: evTier,
        sourceClassification: regFieldProv.source_classification || null,
        source: regFieldProv.source_title || (SECONDARY_ARCHIVE_TIERS.has(evTier) ? 'Onafhankelijke secundaire bron' : 'Officiële STIHL-documentatie'),
        documentNumber: regFieldProv.document_number || null,
        locator: regFieldProv.locator || null
      });
      continue;
    }

    // Tier 2c: Official STIHL manual enrichment (Fase HANDLEIDINGEN-1).
    // Only reached when no higher/equal existing source filled this field, so
    // reliable existing facts are never overwritten. Values carry a direct PDF
    // page reference and document revision from the official manual.
    const manualField = options.includeOfficialManuals === false ? null : manualEntry?.fields?.[field];
    if (manualField && manualField.value !== undefined && manualField.value !== null && manualField.value !== '') {
      recordProvenanceFact(field, manualField.value, {
        tier: RESOLUTION_TIERS.BASE_MODEL_VERIFIED,
        evidenceTier: 'OFFICIAL_STIHL_MANUAL',
        sourceClassification: SOURCE_CLASSIFICATIONS.OFFICIAL_MANUFACTURER_DIRECT,
        source: manualField.document_title || 'Officiële STIHL-handleiding',
        documentNumber: manualField.document_id || null,
        locator: `${manualField.document_title || 'Officiële STIHL-handleiding'} — PDF p. ${manualField.pdf_page}`,
        locatorUrl: manualField.document_url || null,
        pdfPage: manualField.pdf_page || null,
        pdfPages: manualField.pdf_pages || (manualField.pdf_page ? [manualField.pdf_page] : null),
        documentLanguage: manualField.document_language || null,
        documentRevision: manualField.document_revision || null
      });
      continue;
    }

    // Tier 3: Per-field verified DB fields ONLY (no blind inheritance via generic model provenance!)
    const dbRawVal = baseModelObj?.[field];
    const fvEntry = baseModelObj?.field_verification?.[field];
    const fsEntry = baseModelObj?.field_sources?.[field];
    const hasFvProof = Boolean(fvEntry && typeof fvEntry === 'object' && fvEntry.verified !== false && (fvEntry.source || fvEntry.source_title || fvEntry.document_number));
    const hasFsProof = Boolean(fsEntry && ((typeof fsEntry === 'string' && fsEntry.trim().length > 0) || (typeof fsEntry === 'object' && fsEntry.verified !== false && (fsEntry.source_title || fsEntry.source || fsEntry.document_number))));
    const hasPerFieldDbProof = Boolean(hasFvProof || hasFsProof);
    const fvVal = fvEntry && typeof fvEntry === 'object' ? fvEntry.value : undefined;

    const valuesMatch = (a, b) => {
      if (a === undefined || a === null || a === '' || b === undefined || b === null || b === '') return true;
      const numA = typeof a === 'number' ? a : (typeof a === 'string' && /^-?\d+(?:[.,]\d+)?$/.test(a.trim()) ? Number(a.trim().replace(',', '.')) : NaN);
      const numB = typeof b === 'number' ? b : (typeof b === 'string' && /^-?\d+(?:[.,]\d+)?$/.test(b.trim()) ? Number(b.trim().replace(',', '.')) : NaN);
      if (Number.isFinite(numA) && Number.isFinite(numB)) return Math.abs(numA - numB) <= 1e-4;
      return String(a).replace(/\s+/g, ' ').trim().toUpperCase() === String(b).replace(/\s+/g, ' ').trim().toUpperCase();
    };

    if (hasFvProof && !valuesMatch(dbRawVal, fvVal)) {
      fieldProvenance[field] = {
        tier: RESOLUTION_TIERS.UNKNOWN,
        status: 'OFFICIAL_CONFLICTED',
        conflictingValues: [
          { label: 'Cataloguswaarde', value: dbRawVal },
          { label: fvEntry.source || fvEntry.source_title || 'Veldverificatie', value: fvVal }
        ]
      };
      continue;
    }

    const candidateDbVal = (fvVal !== undefined && fvVal !== null && fvVal !== '') ? fvVal : dbRawVal;
    const perFieldSource = (typeof fsEntry === 'string' ? fsEntry.trim() : (fsEntry?.source_title || fsEntry?.source)) || fvEntry?.source || fvEntry?.source_title || null;

    if (hasPublicEvidence && includeSeriesSpecs && hasPerFieldDbProof && perFieldSource && candidateDbVal !== undefined && candidateDbVal !== null && candidateDbVal !== '') {
      recordProvenanceFact(field, candidateDbVal, {
        tier: RESOLUTION_TIERS.SERIES_VERIFIED,
        source: perFieldSource,
        documentNumber: fvEntry?.document_number || fsEntry?.document_number || baseModelObj.provenance?.source_document_number || null
      });
    }
  }

  const proofEvTier = (p) => p?.evidenceTier || p?.evidence_tier || null;
  const nonManualProvenance = Object.values(fieldProvenance).filter((p) => proofEvTier(p) !== 'OFFICIAL_STIHL_MANUAL');
  const hasExistingDirectOfficialProof = nonManualProvenance.some((p) => p?.evidenceStatus === 'OFFICIAL_DOCUMENTED' || p?.evidenceStatus === 'CANONICAL_VERIFIED' || p?.tier === RESOLUTION_TIERS.EXACT_VARIANT_VERIFIED || p?.tier === RESOLUTION_TIERS.BASE_MODEL_VERIFIED);
  const hasExistingNonOfficialProof = nonManualProvenance.some((p) => p?.evidenceStatus === 'OFFICIAL_THIRD_PARTY_HOSTED_MANUAL' || p?.evidenceStatus === 'INDEPENDENT_HISTORICAL_ARCHIVE' || p?.evidenceStatus === 'RELIABLE_SECONDARY_SOURCE' || p?.evidenceStatus === 'COMMERCIAL_SUPPLIER' || p?.tier === RESOLUTION_TIERS.OFFICIAL_THIRD_PARTY_HOSTED || p?.tier === RESOLUTION_TIERS.SECONDARY_ARCHIVE_SUPPORTED);
  const preserveExistingNonOfficialSummary = !hasExistingDirectOfficialProof && hasExistingNonOfficialProof;
  const tiersUsed = new Set(Object.values(fieldProvenance).map((p) => p.tier));
  const summaryTiersUsed = preserveExistingNonOfficialSummary
    ? new Set(nonManualProvenance.map((p) => p.tier))
    : tiersUsed;
  const resolutionTier = summaryTiersUsed.has(RESOLUTION_TIERS.EXACT_VARIANT_VERIFIED)
    ? RESOLUTION_TIERS.EXACT_VARIANT_VERIFIED
    : summaryTiersUsed.has(RESOLUTION_TIERS.BASE_MODEL_VERIFIED)
      ? RESOLUTION_TIERS.BASE_MODEL_VERIFIED
      : summaryTiersUsed.has(RESOLUTION_TIERS.OFFICIAL_THIRD_PARTY_HOSTED)
        ? RESOLUTION_TIERS.OFFICIAL_THIRD_PARTY_HOSTED
        : summaryTiersUsed.has(RESOLUTION_TIERS.SERIES_VERIFIED)
          ? RESOLUTION_TIERS.SERIES_VERIFIED
          : summaryTiersUsed.has(RESOLUTION_TIERS.SECONDARY_ARCHIVE_SUPPORTED)
            ? RESOLUTION_TIERS.SECONDARY_ARCHIVE_SUPPORTED
            : (driveClassification?.drive_type && driveClassification.drive_type !== 'UNKNOWN'
              ? RESOLUTION_TIERS.CLASSIFICATION_RULES
              : RESOLUTION_TIERS.UNKNOWN);

  const docTitles = new Set(publicSourceSummary?.source_titles || []);
  const docLocators = new Set(publicSourceSummary?.source_locators || []);
  let primaryDocId = publicSourceSummary?.source_document_id || null;
  if (revisionState.selectedRevision) {
    docTitles.add(revisionState.selectedRevision.source_title);
    docLocators.add(revisionState.selectedRevision.source_locator);
    primaryDocId = revisionState.selectedRevision.source_document_id || primaryDocId;
  } else if (regEntry) {
    const provSource = regEntry.provenance || regEntry.fields || {};
    for (const p of Object.values(provSource)) {
      if (!p || typeof p !== 'object') continue;
      if (p.source_title) docTitles.add(p.source_title);
      if (p.locator) docLocators.add(p.locator);
      if (!primaryDocId && p.document_number) primaryDocId = p.document_number;
    }
  }

  const manualFieldEntries = manualEntry?.fields ? Object.values(manualEntry.fields) : [];
  for (const ev of manualFieldEntries) {
    if (ev.document_title) docTitles.add(ev.document_title);
    if (ev.document_title && ev.pdf_page) docLocators.add(`${ev.document_title} — PDF p. ${ev.pdf_page}`);
    if (!primaryDocId && ev.document_id) primaryDocId = ev.document_id;
  }
  const hasManualOfficialDoc = manualFieldEntries.length > 0;

  const provEntries = regEntry ? Object.values(regEntry.provenance || regEntry.fields || {}).filter((p) => p && typeof p === 'object') : [];
  const hasDirectOfficialRegDoc = provEntries.some((p) => p.evidence_tier && OFFICIAL_PRIMARY_TIERS.has(p.evidence_tier)) || (hasManualOfficialDoc && !preserveExistingNonOfficialSummary);
  const hasThirdPartyHostedRegDoc = provEntries.some((p) => p.evidence_tier && OFFICIAL_THIRD_PARTY_HOSTED_TIERS.has(p.evidence_tier));
  const hasSecondaryArchiveRegDoc = provEntries.some((p) => p.evidence_tier && SECONDARY_ARCHIVE_TIERS.has(p.evidence_tier));

  const fieldEntries = Object.values(resolvedPublicFields || {});
  const directOfficialCount = fieldEntries.filter((f) => f && (f.evidence_status === 'OFFICIAL_DOCUMENTED' || f.evidence_status === 'CANONICAL_VERIFIED')).length;
  const thirdPartyHostedCount = fieldEntries.filter((f) => f && f.evidence_status === 'OFFICIAL_THIRD_PARTY_HOSTED_MANUAL').length;
  const historicalArchiveCount = fieldEntries.filter((f) => f && f.evidence_status === 'INDEPENDENT_HISTORICAL_ARCHIVE').length;
  const reliableSecondaryCount = fieldEntries.filter((f) => f && (f.evidence_status === 'RELIABLE_SECONDARY_SOURCE' || f.evidence_status === 'COMMERCIAL_SUPPLIER')).length;
  const seriesCatalogCount = fieldEntries.filter((f) => f && f.evidence_status === 'SERIES_CATALOG_DOCUMENTED').length;
  const conflictedCount = fieldEntries.filter((f) => f && f.evidence_status === 'OFFICIAL_CONFLICTED').length;
  const totalDisplayCount = Math.max(
    publicSourceSummary?.display_fact_count || 0,
    fieldEntries.filter((f) => f && f.display_eligible).length
  );

  let resolvedPrimaryStatus = publicSourceSummary?.primaryStatus || 'UNKNOWN';
  let resolvedSummaryLabel = publicSourceSummary?.summaryLabel || 'Nog niet betrouwbaar gedocumenteerd';
  let resolvedBadgeLabel = publicSourceSummary?.badgeLabel || resolvedSummaryLabel;
  let resolvedSourceClass = SOURCE_CLASSIFICATIONS.SERIES_OR_CATALOG_RECORD;

  if (conflictedCount > 0 || publicSourceSummary?.primaryStatus === 'OFFICIAL_CONFLICTED') {
    resolvedPrimaryStatus = 'OFFICIAL_CONFLICTED';
    resolvedBadgeLabel = 'Bronverschil gevonden';
    resolvedSummaryLabel = publicSourceSummary?.summaryLabel || 'Meerdere gedocumenteerde waarden gevonden';
    resolvedSourceClass = SOURCE_CLASSIFICATIONS.OFFICIAL_MANUFACTURER_DIRECT;
  } else if ((!preserveExistingNonOfficialSummary && (directOfficialCount > 0 || hasDirectOfficialRegDoc)) || publicSourceSummary?.primaryStatus === 'CANONICAL_VERIFIED' || publicSourceSummary?.primaryStatus === 'OFFICIAL_DOCUMENTED' || revisionState.selectedRevision) {
    resolvedPrimaryStatus = publicSourceSummary?.primaryStatus === 'CANONICAL_VERIFIED' ? 'CANONICAL_VERIFIED' : 'OFFICIAL_DOCUMENTED';
    resolvedBadgeLabel = resolvedPrimaryStatus === 'CANONICAL_VERIFIED' ? 'Meerdere bronnen bevestigd' : 'Officiële STIHL-bron';
    resolvedSummaryLabel = publicSourceSummary?.display_fact_count
      ? publicSourceSummary.summaryLabel
      : (directOfficialCount === 1 ? '1 specificatie uit officiële STIHL-documentatie' : `${directOfficialCount} specificaties uit officiële STIHL-documentatie`);
    resolvedSourceClass = SOURCE_CLASSIFICATIONS.OFFICIAL_MANUFACTURER_DIRECT;
  } else if (thirdPartyHostedCount > 0 || hasThirdPartyHostedRegDoc) {
    resolvedPrimaryStatus = 'OFFICIAL_THIRD_PARTY_HOSTED_MANUAL';
    resolvedBadgeLabel = 'Officiële STIHL-handleiding (extern archief)';
    resolvedSummaryLabel = thirdPartyHostedCount === 1
      ? '1 specificatie uit officiële STIHL-handleiding (gehost via extern archief)'
      : `${thirdPartyHostedCount} specificaties uit officiële STIHL-handleiding (gehost via extern archief)`;
    resolvedSourceClass = SOURCE_CLASSIFICATIONS.OFFICIAL_MANUFACTURER_THIRD_PARTY_HOSTED;
  } else if (historicalArchiveCount > 0 || (hasSecondaryArchiveRegDoc && provEntries.some((p) => p.evidence_tier === 'INDEPENDENT_HISTORICAL_ARCHIVE'))) {
    resolvedPrimaryStatus = 'INDEPENDENT_HISTORICAL_ARCHIVE';
    resolvedBadgeLabel = 'Onafhankelijk historisch archief (geen STIHL-bron)';
    resolvedSummaryLabel = `${historicalArchiveCount} specificaties uit onafhankelijk historisch archief (geen officiële STIHL-bron)`;
    resolvedSourceClass = SOURCE_CLASSIFICATIONS.INDEPENDENT_HISTORICAL_ARCHIVE;
  } else if (reliableSecondaryCount > 0 || hasSecondaryArchiveRegDoc) {
    resolvedPrimaryStatus = 'RELIABLE_SECONDARY_SOURCE';
    resolvedBadgeLabel = 'Secundaire technische bron (geen STIHL-bron)';
    resolvedSummaryLabel = `${reliableSecondaryCount} specificaties uit secundaire technische bron (geen officiële STIHL-bron)`;
    resolvedSourceClass = SOURCE_CLASSIFICATIONS.RELIABLE_SECONDARY_SOURCE;
  } else if (seriesCatalogCount > 0) {
    resolvedPrimaryStatus = 'SERIES_CATALOG_DOCUMENTED';
    resolvedBadgeLabel = 'Serie-/catalogusregistratie';
    resolvedSummaryLabel = `${seriesCatalogCount} specificaties uit serie-/catalogusregistratie`;
    resolvedSourceClass = SOURCE_CLASSIFICATIONS.SERIES_OR_CATALOG_RECORD;
  }

  const hasVerifiedPrimaryDocument = Boolean(
    publicSourceSummary?.has_primary_document ||
    revisionState.selectedRevision ||
    hasDirectOfficialRegDoc ||
    hasThirdPartyHostedRegDoc
  );

  const enrichedSourceSummary = (docTitles.size > 0 || publicSourceSummary || totalDisplayCount > 0)
    ? {
        ...(publicSourceSummary || {}),
        primaryStatus: resolvedPrimaryStatus,
        badgeLabel: resolvedBadgeLabel,
        summaryLabel: resolvedSummaryLabel,
        source_classification: resolvedSourceClass,
        display_fact_count: totalDisplayCount,
        official_documented_count: directOfficialCount,
        third_party_hosted_official_count: thirdPartyHostedCount,
        secondary_archive_count: historicalArchiveCount + reliableSecondaryCount,
        has_primary_document: hasVerifiedPrimaryDocument,
        has_direct_official_document: Boolean(publicSourceSummary?.has_primary_document || revisionState.selectedRevision || hasDirectOfficialRegDoc),
        has_third_party_hosted_official: Boolean(thirdPartyHostedCount > 0 || hasThirdPartyHostedRegDoc),
        has_secondary_archive: Boolean(historicalArchiveCount > 0 || reliableSecondaryCount > 0 || hasSecondaryArchiveRegDoc),
        source_document_id: primaryDocId,
        source_titles: [...docTitles].slice(0, 6),
        source_locators: [...docLocators].slice(0, 6)
      }
    : null;

  const revisionOptions = regEntry?.revisions
    ? regEntry.revisions.map((r) => ({
        revisionId: r.revision_id,
        label: r.label,
        description: r.description,
        sourceDocumentId: r.source_document_id,
        sourceTitle: r.source_title,
        fields: r.fields,
        selected: revisionState.selectedRevision?.revision_id === r.revision_id
      }))
    : null;

  let revisionSummary = null;
  if (revisionState.isAmbiguous && revisionOptions?.length > 1) {
    const revLabels = revisionOptions.map((r) => r.label).join(' of ');
    revisionSummary = `Voor de ${baseModelName || regEntry.model_name} zijn meerdere officiële motorrevisies gedocumenteerd (${revLabels}). Kies de exacte uitvoering of vul het serienummer in om de juiste revisie vast te stellen.`;
  } else if (revisionState.selectedRevision && regEntry?.revisions?.length > 1) {
    revisionSummary = `${revisionState.selectedRevision.label} geselecteerd op basis van uitvoering/serienummer. In de ${baseModelName || regEntry.model_name}-reeks zijn meerdere officiële motorrevisies gedocumenteerd.`;
  }

  return {
    technicalSpecs,
    seriesCode,
    driveClassification,
    publicEvidenceFields: resolvedPublicFields,
    publicFacts: resolvedPublicFacts,
    publicSourceSummary: enrichedSourceSummary,
    fieldProvenance,
    revisionAmbiguity: revisionState.isAmbiguous ? {
      baseModel: baseModelName || regEntry.model_name,
      ambiguousFields: regEntry.revision_fields || [],
      explanation: revisionSummary,
      options: revisionOptions
    } : null,
    revisionOptions,
    revisionSummary,
    repairIntelligence: regEntry?.repair_intelligence || null,
    resolutionTier,
    hasVerifiedSpecs: Object.keys(technicalSpecs).length > 0
  };
}

/**
 * Produces strictly separated evidence statuses across all independent dimensions
 * and distinguishes:
 *   1. Direct official STIHL verification
 *   2. Imported MY STIHL capture (screenshot / screen text + original verification date)
 *   3. Official STIHL model documentation
 *   4. Derived rule information (digit factory location, breakpoint year, prefix drive)
 *   5. User-provided context (purchase year, manual model selection, StopHeling check)
 */
export function buildSeparatedEvidenceStatuses(data = {}, resolved = null) {
  const hasSerial = Boolean(data.cleanedSerial || data.serialNumber || data.machine?.serial_number);
  const serialStatusRaw = data.serial_status || data.serialVerificationStatus || data.verification?.serial_verification_status || (hasSerial ? (data.identitySource === 'OFFICIAL_STIHL_LOOKUP' || data.modelIdentitySource === 'OFFICIAL_STIHL_LOOKUP' ? 'SERIAL_OFFICIALLY_VERIFIED' : 'SERIAL_UNVERIFIED') : 'SERIAL_NOT_PROVIDED');
  const identityStatusRaw = data.modelIdentityStatus || data.identityStatus || data.identity?.identity_status || 'MODEL_NOT_IDENTIFIED';
  const identitySourceRaw = data.modelIdentitySource || data.identitySource || data.identity?.identity_source || null;
  const evidenceCapture = data.evidenceCapture || data.evidence_capture || data.verification?.evidence_capture || data.identity?.evidence_capture || null;
  const verificationDate = data.verificationDate || data.verification_date || data.officialAnchor?.verifiedAt || data.identity?.verified_at || null;
  const officialAnchorSource = data.officialAnchorSource || data.officialAnchor?.source || data.source || null;

  const isSerialOfficial = serialStatusRaw === 'SERIAL_OFFICIALLY_VERIFIED' || identitySourceRaw === 'OFFICIAL_STIHL_LOOKUP';
  const isImportedMyStihl = Boolean(
    isSerialOfficial && (
      evidenceCapture === 'USER_SUPPLIED_MY_STIHL_SCREENSHOT' ||
      evidenceCapture === 'USER_SUPPLIED_MY_STIHL_SCREEN_TEXT' ||
      officialAnchorSource === 'MY_STIHL'
    )
  );
  const serialEvidenceCategory = !isSerialOfficial
    ? (hasSerial ? EVIDENCE_CATEGORIES.DERIVED_INFORMATION : EVIDENCE_CATEGORIES.UNKNOWN)
    : (isImportedMyStihl ? EVIDENCE_CATEGORIES.IMPORTED_MY_STIHL : EVIDENCE_CATEGORIES.DIRECT_OFFICIAL_STIHL);

  const isModelRecognized = identityStatusRaw === 'EXACT_MODEL_IDENTIFIED' || identityStatusRaw === 'MODEL_CONFIRMED' || identityStatusRaw === 'USER_CONFIRMED_MODEL';
  const hasSpecs = Boolean(resolved?.hasVerifiedSpecs || (data.technicalSpecs && Object.keys(data.technicalSpecs).length > 0));
  const hasRevisionAmbiguity = Boolean(resolved?.revisionAmbiguity || data.revisionAmbiguity);
  const tier = resolved?.resolutionTier || (hasSpecs ? RESOLUTION_TIERS.BASE_MODEL_VERIFIED : RESOLUTION_TIERS.UNKNOWN);

  const estimatedYears = data.estimatedYears || data.productionPeriod || null;
  // Only a declared build year counts here. The purchase year must never be
  // used as a build year.
  const ownerYear = data.ownerDeclaredYear || data.owner_declared_year || data.build_year ||
    data.machine?.owner_declared_year || data.machine?.build_year || null;
  const factoryCountry = data.factory?.country || data.plantInfo?.country || null;
  const factoryLocation = data.factory?.location || data.plantInfo?.location || null;
  const factoryCode = data.factory?.code || data.plantInfo?.code || null;
  const individuallyVerifiedFactory = Boolean(data.factory?.individuallyVerified === true);
  const rawFactoryStatus = data.factory?.sourceStatus;
  const hasDerivedPlant = Boolean(factoryCountry && factoryCountry !== 'Onbekend' && !String(factoryCountry).toLowerCase().includes('niet bevestigd'));
  const factoryStatus = individuallyVerifiedFactory && rawFactoryStatus === 'ESTABLISHED'
    ? 'ESTABLISHED'
    : (hasDerivedPlant ? 'DERIVED_FROM_FACTORY_DIGIT' : 'UNVERIFIED');

  const stopHelingChecked = Boolean(data.stopHelingCheckedByUser || data.stopheling_checked_by_user || data.stopHelingStatus === 'USER_CHECKED_NO_RECORD');

  const serialLabel = isSerialOfficial
    ? (isImportedMyStihl
        ? `Geïmporteerd MY STIHL-bewijs (${evidenceCapture === 'USER_SUPPLIED_MY_STIHL_SCREENSHOT' ? 'screenshot-opname' : 'schermtekst'}${verificationDate ? `, gecontroleerd op ${verificationDate}` : ''})`
        : `Directe officiële STIHL-verificatie${verificationDate ? ` (${verificationDate})` : ''}`)
    : hasSerial
      ? 'Geen officiële serienummer-modelkoppeling; wel geldig serienummerformaat'
      : 'Geen serienummer opgegeven';

  const modelIdLabel = isSerialOfficial
    ? (isImportedMyStihl
        ? `Exact model bevestigd via geïmporteerd MY STIHL-bewijs${verificationDate ? ` (${verificationDate})` : ''}`
        : 'Exact model herkend via directe officiële STIHL-verificatie')
    : identityStatusRaw === 'EXACT_MODEL_IDENTIFIED' || identityStatusRaw === 'MODEL_CONFIRMED'
      ? 'Model herkend in catalogus (modeldocumentatie)'
      : identityStatusRaw === 'USER_CONFIRMED_MODEL'
        ? 'Model opgegeven / bevestigd door gebruiker'
        : identityStatusRaw === 'PROBABLE_MODEL_SERIES'
          ? 'Waarschijnlijke modelreeks (afgeleid uit serienummerreeks, niet bevestigd)'
          : 'Niet vastgesteld';

  return {
    modelIdentification: {
      code: identityStatusRaw,
      evidenceCategory: isSerialOfficial
        ? serialEvidenceCategory
        : identityStatusRaw === 'USER_CONFIRMED_MODEL'
          ? EVIDENCE_CATEGORIES.USER_PROVIDED
          : identityStatusRaw === 'PROBABLE_MODEL_SERIES'
            ? EVIDENCE_CATEGORIES.DERIVED_INFORMATION
            : isModelRecognized
              ? EVIDENCE_CATEGORIES.MODEL_DOCUMENTATION
              : EVIDENCE_CATEGORIES.UNKNOWN,
      verified: isModelRecognized,
      label: modelIdLabel
    },
    serialVerification: {
      code: isSerialOfficial ? 'SERIAL_OFFICIALLY_VERIFIED' : (hasSerial ? 'SERIAL_FORMAT_VALIDATED_NO_MODEL_PROOF' : 'SERIAL_NOT_PROVIDED'),
      evidenceCategory: serialEvidenceCategory,
      verified: isSerialOfficial,
      source: officialAnchorSource,
      evidenceCapture,
      verificationDate,
      label: serialLabel
    },
    technicalData: {
      code: hasRevisionAmbiguity ? 'REVISION_AMBIGUOUS' : (hasSpecs ? tier : 'NO_VERIFIED_SPECS'),
      evidenceCategory: hasRevisionAmbiguity
        ? EVIDENCE_CATEGORIES.MODEL_DOCUMENTATION
        : hasSpecs
          ? (tier === RESOLUTION_TIERS.SECONDARY_ARCHIVE_SUPPORTED
            ? (resolved?.publicSourceSummary?.primaryStatus === 'INDEPENDENT_HISTORICAL_ARCHIVE'
              ? EVIDENCE_CATEGORIES.INDEPENDENT_HISTORICAL_ARCHIVE
              : EVIDENCE_CATEGORIES.RELIABLE_SECONDARY_SOURCE)
            : tier === RESOLUTION_TIERS.OFFICIAL_THIRD_PARTY_HOSTED
              ? EVIDENCE_CATEGORIES.OFFICIAL_THIRD_PARTY_HOSTED
              : EVIDENCE_CATEGORIES.MODEL_DOCUMENTATION)
          : EVIDENCE_CATEGORIES.UNKNOWN,
      hasSpecs,
      hasRevisionAmbiguity,
      tier,
      sourceClassification: resolved?.publicSourceSummary?.source_classification || null,
      label: hasRevisionAmbiguity
        ? 'Meerdere officiële motorrevisies gedocumenteerd — kies uitvoering of vul serienummer in'
        : hasSpecs
          ? (tier === RESOLUTION_TIERS.EXACT_VARIANT_VERIFIED
            ? 'Officiële variant- en revisiedocumentatie gekoppeld (onafhankelijk van serienummerbewijs)'
            : tier === RESOLUTION_TIERS.BASE_MODEL_VERIFIED
              ? 'Bewezen officiële modeldocumentatie gekoppeld (onafhankelijk van serienummerbewijs)'
              : tier === RESOLUTION_TIERS.OFFICIAL_THIRD_PARTY_HOSTED
                ? 'Officiële STIHL-handleiding gekoppeld via extern documentarchief (onafhankelijk van serienummerbewijs)'
                : tier === RESOLUTION_TIERS.SECONDARY_ARCHIVE_SUPPORTED
                  ? (resolved?.publicSourceSummary?.primaryStatus === 'INDEPENDENT_HISTORICAL_ARCHIVE'
                    ? 'Technische gegevens uit onafhankelijk historisch archief (geen officiële STIHL-bron)'
                    : 'Technische gegevens uit secundaire technische bron (geen officiële STIHL-bron)')
                  : 'Bewezen serie- en catalogusgegevens gekoppeld')
          : 'Geen volledige technische specificaties beschikbaar'
    },
    productionYear: {
      code: estimatedYears && estimatedYears !== 'UNKNOWN' && !String(estimatedYears).includes('Niet afleidbaar')
        ? 'BREAKPOINT_ESTIMATED'
        : (ownerYear ? 'OWNER_DECLARED_ONLY' : 'UNKNOWN'),
      evidenceCategory: estimatedYears && estimatedYears !== 'UNKNOWN' && !String(estimatedYears).includes('Niet afleidbaar')
        ? EVIDENCE_CATEGORIES.DERIVED_INFORMATION
        : (ownerYear ? EVIDENCE_CATEGORIES.USER_PROVIDED : EVIDENCE_CATEGORIES.UNKNOWN),
      verified: false,
      label: estimatedYears && estimatedYears !== 'UNKNOWN' && !String(estimatedYears).includes('Niet afleidbaar')
        ? `${estimatedYears} (afgeleide indicatie op basis van serienummerreeks)`
        : (ownerYear ? `Aankoopjaar ${ownerYear} (gebruikersopgave, geen fabrieksbouwjaar)` : 'Niet vastgesteld')
    },
    factoryLocation: {
      code: factoryStatus,
      evidenceCategory: factoryStatus === 'ESTABLISHED'
        ? EVIDENCE_CATEGORIES.DIRECT_OFFICIAL_STIHL
        : (factoryStatus === 'DERIVED_FROM_FACTORY_DIGIT' ? EVIDENCE_CATEGORIES.DERIVED_INFORMATION : EVIDENCE_CATEGORIES.UNKNOWN),
      verified: factoryStatus === 'ESTABLISHED',
      label: factoryStatus === 'ESTABLISHED' && factoryCountry
        ? `${factoryLocation ? `${factoryLocation}, ` : ''}${factoryCountry}`
        : factoryStatus === 'DERIVED_FROM_FACTORY_DIGIT' && factoryCountry
          ? `${factoryLocation ? `${factoryLocation}, ` : ''}${factoryCountry} (afgeleid van fabriekscode ${factoryCode || '1-5'}, niet individueel bevestigd)`
          : (factoryCode ? `Fabriekscode ${factoryCode} — locatie niet bevestigd` : 'Niet vastgesteld')
    },
    stopHeling: {
      code: stopHelingChecked ? 'USER_CHECKED_EXTERNAL' : 'EXTERNAL_CHECK_AVAILABLE',
      evidenceCategory: stopHelingChecked ? EVIDENCE_CATEGORIES.USER_PROVIDED : EVIDENCE_CATEGORIES.EXTERNAL_CHECK,
      verified: false,
      url: 'https://www.stopheling.nl/',
      checkedByUser: stopHelingChecked,
      label: stopHelingChecked
        ? 'Zelf gecontroleerd door gebruiker op StopHeling.nl (gebruikersopgave, geen garantie)'
        : 'Niet automatisch gecontroleerd — controleer zelf via StopHeling.nl',
      disclaimer: 'Een negatieve zoekuitslag op StopHeling is geen garantie dat de machine niet gestolen is.'
    }
  };
}
