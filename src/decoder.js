/**
 * Core STIHL Code & Serial Number Decoder Engine for STIHLDecoder.nl
 * Phase 35C.4.3.2.1 fail-closed technicalSpecs contract
 */

import { sanitizeModelSpecifications, normalizeCategorySlug } from './categoryWhitelist.js';
import { normalizeModelQuery, findModelInDatabase } from './modelNormalizer.js';
import { findModelIdentity } from './modelIdentityIndex.js';
import { resolveModelRelationship } from './modelRelationships.js';
import { StihlRangeResolver } from './StihlRangeResolver.js';
import { OfficialSerialRangeResolver } from './OfficialSerialRangeResolver.js';
import { SerialChronologyResolver } from './SerialChronologyResolver.js';
import { OfficialSerialAnchorResolver } from './OfficialSerialAnchorResolver.js';
import { OfficialSerialAliasResolver } from './OfficialSerialAliasResolver.js';
import { getModelVerificationSummary } from './canonicalData.js';
import { resolveMachineClassification } from './driveClassification.js';
import { decodeStihlVariant } from './VariantIntelligence.js';
import {
  resolveTechnicalFields,
  buildSeparatedEvidenceStatuses,
  RESOLUTION_TIERS
} from './TechnicalFieldResolver.js';
import {
  buildPublicEvidenceFields,
  buildPublicEvidenceFieldMap,
  buildPublicEvidenceMeta,
  buildPublicSourceSummary,
  findPublicEvidenceModel,
  flattenPublicFactValue,
  getPreferredPublicFact,
  getSingleValuePublicFact,
  TECHNICAL_PUBLIC_FIELDS
} from './publicEvidence.js';
import { buildSafeTechnicalPreview } from './SafeTechnicalPreviewResolver.js';
import { resolvePlantRecord } from './plantResolver.js';
import { PartCatalogResolver } from './parts/PartCatalogResolver.js';
import { getDirectPartsForModel } from './parts/DirectPartsEngine.js';
import { getSafeModelPath, getSafeModelPartsPath } from './publicationRules.js';
import {
  searchIntelligentModels,
  VERIFIED_AUXILIARY_MODELS,
  SEARCH_INTENTS,
  MATCH_TYPES
} from './search/IntelligentSearchEngine.js';

function buildTechnicalSpecsFromPublicEvidence(modelKey, database) {
  const fieldMap = buildPublicEvidenceFieldMap(modelKey, database);
  const technicalSpecs = {};
  const publicEvidenceFields = buildPublicEvidenceFields(modelKey, database);
  const publicFacts = [];

  for (const [field, records] of Object.entries(fieldMap)) {
    const fact = getPreferredPublicFact(records);
    if (!fact || !fact.display_eligible) continue;
    const singleValueFact = getSingleValuePublicFact(records);
    if (singleValueFact) {
      technicalSpecs[field] = flattenPublicFactValue(singleValueFact.normalized_value);
    }
    publicFacts.push({
      field,
      value: publicEvidenceFields[field]?.value ?? null,
      meta: buildPublicEvidenceMeta(fact)
    });
  }

  return { technicalSpecs, publicFacts, publicEvidenceFields };
}

function buildDisplayTechnicalSpecs(modelKey, database, category, modelName) {
  const overlaySpecs = buildTechnicalSpecsFromPublicEvidence(modelKey, database);
  return {
    ...overlaySpecs,
    technicalSpecs: sanitizeModelSpecifications(overlaySpecs.technicalSpecs, category, modelName)
  };
}

function buildModelAssist(identityStatus, rangeMatch, probableModelSeries, database) {
  if (identityStatus !== 'PROBABLE_MODEL_SERIES' || !rangeMatch) {
    return {
      available: false,
      series: probableModelSeries || null,
      candidates: []
    };
  }

  const models = Array.isArray(database.models) ? database.models : [];

  // 1. Determine explicitly supported candidate model IDs
  // If candidate_model_ids is provided, it is authoritative.
  // Otherwise fall back to model_id if present.
  let explicitCandidateIds = [];
  if (Array.isArray(rangeMatch.candidate_model_ids) && rangeMatch.candidate_model_ids.length > 0) {
    explicitCandidateIds = rangeMatch.candidate_model_ids;
  } else if (rangeMatch.model_id) {
    explicitCandidateIds = [rangeMatch.model_id];
  }

  const candidatesFound = [];
  for (const candidateId of explicitCandidateIds) {
    const m = models.find((mod) => mod.id === candidateId || mod.slug === candidateId);
    if (m && !candidatesFound.some((c) => c.slug === m.slug)) {
      candidatesFound.push(m);
    }
  }

  const isSupportedRange = rangeMatch.range_semantic_level === 'SUPPORTED_MODEL_SERIES_RANGE'
    && rangeMatch.evidence_level === 'LEVEL_B_SUPPORTED_SERIAL_RANGE';

  // 2. Format valid candidates
  const validCandidates = [];
  for (const m of candidatesFound) {
    const cat = m.category_slug || m.category || 'kettingzagen';
    const specs = buildDisplayTechnicalSpecs(m.slug, database, cat, m.model_name);
    const hasSpecs = Object.keys(specs.technicalSpecs || {}).length > 0;
    validCandidates.push({
      slug: m.slug,
      name: m.model_name,
      confirm_name: m.model_name,
      display_name: isSupportedRange ? (rangeMatch.official_model_name || m.model_name) : m.model_name,
      official_model_name: isSupportedRange ? (rangeMatch.official_model_name || null) : null,
      suggested_variant: isSupportedRange ? (rangeMatch.variant || null) : null,
      variant_unconfirmed: isSupportedRange ? Boolean(rangeMatch.variant_unconfirmed) : false,
      is_range_suggestion: isSupportedRange,
      range_id: isSupportedRange ? (rangeMatch.range_id || null) : null,
      category: cat,
      hasSpecs: Boolean(hasSpecs)
    });
  }

  // 3. Authoritative display identity: MUST NOT be overwritten from candidate list
  const displaySeries = rangeMatch.range_display_name || rangeMatch.model_name || probableModelSeries || null;

  return {
    available: validCandidates.length > 0,
    series: displaySeries,
    candidates: validCandidates,
    ...(isSupportedRange
      ? {
          isRangeSuggestion: true,
          supportedRangeId: rangeMatch.range_id || null,
          individualOfficialVerification: false,
          suggestionOnly: true,
          rangeOnlyModel: Boolean(rangeMatch.canonical_model_linked === false),
          rangeOnlyModelName: rangeMatch.canonical_model_linked === false ? rangeMatch.official_model_name : null
        }
      : {})
  };
}

function isExactModelMatch(inputQuery, model) {
  if (!model) return false;
  const normalized = normalizeModelQuery(inputQuery);
  const cleanCanonical = String(normalized.canonicalQuery || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
  const cleanBase = String(normalized.baseModel || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
  const rawModelName = String(model.model_name || '').toUpperCase();
  const modelName = rawModelName.replace(/[^A-Z0-9]/gi, '');
  const modelSlug = String(model.slug || model.id || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();

  // Exact match by model name
  if (modelName === cleanCanonical) return true;

  // Sub-part match for legacy slashed names e.g. "MS 200 / 020 T"
  if (rawModelName.includes('/')) {
    const parts = rawModelName.split('/').map((p) => p.replace(/[^A-Z0-9]/gi, '').trim());
    if (parts.includes(cleanCanonical) || parts.includes(cleanBase)) return true;
  }

  // If canonical model specifies advanced variant (e.g. C-M, C-EM, TC-M), do NOT match base or different variant query
  const hasAdvancedVariant = rawModelName.includes('C-M') || rawModelName.includes('C-EM') || rawModelName.includes('TC-M');
  const queryHasAdvancedVariant = (normalized.variant || '').includes('C-M') || (normalized.variant || '').includes('C-EM') || (normalized.variant || '').includes('TC-M');

  if (hasAdvancedVariant && !queryHasAdvancedVariant) {
    return false;
  }

  if (normalized.variant) {
    return modelName === cleanCanonical || (modelSlug === cleanCanonical && !hasAdvancedVariant);
  }

  return modelName === cleanCanonical || modelSlug === cleanCanonical || modelName === cleanBase || modelSlug === cleanBase;
}

function formatPartNumber(partStr) {
  const digits = String(partStr || '').replace(/\D/g, '');
  if (digits.length !== 11) return digits;
  return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
}

function buildPartFamilyIdentity(familyCode, database = {}) {
  const models = Array.isArray(database.models)
    ? database.models.filter((model) => String(model.series_code || '') === String(familyCode))
    : [];
  const relatedModels = [...new Set(models.map((model) => String(model.model_name || '').trim()).filter(Boolean))];
  const categories = [...new Set(models.map((model) => model.category || model.category_slug).filter(Boolean))];
  const category = categories.length === 1 ? categories[0] : (categories[0] || 'Onbekend');
  const familyInfo = database.part_family_prefixes ? database.part_family_prefixes[familyCode] : null;
  const groupLabel = relatedModels.length > 0
    ? `${relatedModels.slice(0, 4).join(' / ')} familie`
    : `STIHL familiecode ${familyCode}`;

  return {
    familyCode,
    familyLabel: 'STIHL onderdeelreeks / familiecode',
    category,
    relatedModels,
    modelGroup: groupLabel,
    explanation: familyInfo?.note
      || `Code ${familyCode} duidt een STIHL onderdeelreeks of machinefamilie aan en bewijst geen exact model of exacte technische specificaties.`
  };
}

export function decodeStihlCode(inputStr, database = {}, options = {}) {
  if (!inputStr || typeof inputStr !== 'string') {
    return { success: false, error: 'Ongeldige invoer.' };
  }

  const trimmed = inputStr.trim();
  const stripped = trimmed.replace(/^STIHL[\s_\-]+/i, '').trim();
  const cleaned = stripped.replace(/[^A-Za-z0-9]/g, '');

  // 1. Strict Part Number check: 11 digits (with or without spaces/hyphens)
  if (cleaned.length === 11 && /^\d+$/.test(cleaned)) {
    return analyzePartNumber(cleaned, database);
  }

  // 2. Historical relationship models (026, 036, 044, 046, 066, 020 T)
  if (resolveModelRelationship(stripped)) {
    return analyzeModelQuery(stripped, database, options);
  }

  // 2. Strict Serial Number check: 9 digits (or 8-10 digit serial candidate)
  const isNumericSerialCandidate = /^\d{8,10}$/.test(cleaned);
  const officialAnchor = isNumericSerialCandidate
    ? OfficialSerialAnchorResolver.resolve(cleaned, database, options)
    : null;
  const officialAlias = (!officialAnchor && isNumericSerialCandidate)
    ? OfficialSerialAliasResolver.resolve(cleaned, database, options)
    : null;
  const targetAnchor = officialAlias
    ? OfficialSerialAnchorResolver.resolve(officialAlias.official_serial_number, database, options)
    : null;

  // Counterfeit Rule Evaluation (Only applicable to 9-digit serial numbers that are
  // not official anchors, official aliases, or covered by a supported official range).
  // Leading-zero serials inside supported ranges are backed by positive official
  // control points and must not be rejected by the heuristic leading-zero rule.
  const supportedRangePrecheck = (!officialAnchor && !officialAlias && cleaned.length === 9 && /^\d{9}$/.test(cleaned))
    ? OfficialSerialRangeResolver.resolve(cleaned, database, options)
    : null;
  let counterfeitEvaluation = null;
  if (!officialAnchor && !officialAlias && !supportedRangePrecheck && cleaned.length === 9 && database.counterfeit_rules && Array.isArray(database.counterfeit_rules)) {
    for (const rule of database.counterfeit_rules) {
      const regex = new RegExp(rule.pattern_regex, 'i');
      if (regex.test(cleaned)) {
        counterfeitEvaluation = {
          isCounterfeit: true,
          riskLevel: rule.risk_level || 'SUSPECT_SERIAL',
          reason: rule.reason
        };
        break;
      }
    }
  }

  if (cleaned.length === 9 && counterfeitEvaluation && counterfeitEvaluation.isCounterfeit) {
    return {
      success: false,
      isCounterfeit: true,
      riskLevel: counterfeitEvaluation.riskLevel,
      reason: counterfeitEvaluation.reason,
      error: counterfeitEvaluation.reason
    };
  }

  if (/^\d+$/.test(cleaned)) {
    if (officialAlias && targetAnchor) {
      return analyzeSerialNumber(officialAlias.official_serial_number, database, null, {
        ...options,
        inputSerial: cleaned,
        officialAlias,
        targetAnchor
      });
    }
    if (cleaned.length === 9 || ((cleaned.length === 8 || cleaned.length === 10) && (options.confirmedModel || options.userConfirmedModel || options.allowVariableLength))) {
      return analyzeSerialNumber(cleaned, database, counterfeitEvaluation, options);
    }
    // Check if it's an ambiguous short numeric model query (like 260 or 261)
    if (cleaned.length <= 4) {
      const intelligent = searchIntelligentModels(cleaned, database, options);
      if (intelligent.isAmbiguous && intelligent.candidates.length > 0) {
        return {
          success: true,
          type: 'MODEL_DISAMBIGUATION',
          input: inputStr,
          query: inputStr,
          message: intelligent.message,
          candidates: intelligent.candidates.map(c => {
            const dp = getDirectPartsForModel(c.model_name, {}, database);
            return {
              model_name: c.model_name,
              category: c.category,
              category_slug: c.category_slug,
              slug: c.slug,
              variant: c.variant,
              match_type: c.match_type,
              match_label: c.match_label,
              explanation: c.explanation,
              canonical_model_path: c.slug ? `/${c.category_slug || 'kettingzagen'}/${c.slug}/` : null,
              canonical_parts_path: dp.available ? dp.canonical_parts_path : null,
              has_direct_parts: Boolean(dp.available && dp.parts && dp.parts.length > 0)
            };
          })
        };
      }
      // Phase 64: legacy numeric model designations (e.g. 025) must resolve as
      // models when an exact verified identity exists, instead of failing as a
      // malformed serial number.
      if (intelligent.exactMatch) {
        return analyzeModelQuery(stripped, database, options);
      }
    }
    return {
      success: false,
      error: `Invoer bevat ${cleaned.length} cijfers. Veel STIHL machines gebruiken een 9-cijferige reeks, maar controleer altijd het typeplaatje en de context van de machine.`
    };
  }

  const digitCount = (cleaned.match(/\d/g) || []).length;
  const isAlphaNumCandidate = !/[\/\s\-]/.test(stripped) && /^[A-Z0-9]{8,10}$/i.test(cleaned) && /[A-Z]/i.test(cleaned) && digitCount >= 6;
  if (isAlphaNumCandidate) {
    return analyzeSerialNumber(cleaned.toUpperCase(), database, counterfeitEvaluation, { ...options, isAlphanumeric: true });
  }

  // 3. Intelligent Model Search
  const intelligent = searchIntelligentModels(stripped, database, options);

  // If query is ambiguous (e.g. "MS 26") -> Return Disambiguation response
  if (intelligent.isAmbiguous && intelligent.candidates.length > 0) {
    return {
      success: true,
      type: 'MODEL_DISAMBIGUATION',
      input: inputStr,
      query: inputStr,
      message: intelligent.message,
      candidates: intelligent.candidates.map(c => {
        const dp = getDirectPartsForModel(c.model_name, {}, database);
        return {
          model_name: c.model_name,
          category: c.category,
          category_slug: c.category_slug,
          slug: c.slug,
          variant: c.variant,
          match_type: c.match_type,
          match_label: c.match_label,
          explanation: c.explanation,
          canonical_model_path: c.slug ? `/${c.category_slug || 'kettingzagen'}/${c.slug}/` : null,
          canonical_parts_path: dp.available ? dp.canonical_parts_path : null,
          has_direct_parts: Boolean(dp.available && dp.parts && dp.parts.length > 0)
        };
      })
    };
  }

  // If exact match found (including documented variants, aliases, typo-recovery, or unconfirmed-variant base fallback)
  if (intelligent.exactMatch) {
    const em = intelligent.exactMatch;
    const decodeOptions = {
      ...options,
      typoNotice: intelligent.typoNotice || null,
      matchedModelName: em.model_name,
      variantUnconfirmed: Boolean(em.variantUnconfirmed),
      variantConfirmed: em.variantConfirmed !== false,
      enteredVariant: em.enteredVariant || null,
      variantSuffix: em.variantSuffix || null,
      userInput: inputStr
    };
    return analyzeModelQuery(em.enteredVariant || em.model_name, database, decodeOptions);
  }

  // If near suggestions exist (e.g. MS 2500 -> suggests MS 250)
  if (intelligent.suggestions && intelligent.suggestions.length > 0) {
    return {
      success: false,
      status: 'NOT_FOUND',
      type: 'MODEL_DECODE',
      input: inputStr,
      error: intelligent.message || `Geen exact model gevonden voor "${inputStr}". Bedoelde je wellicht: ${intelligent.suggestions.map(s => s.model_name).join(', ')}?`,
      suggestions: intelligent.suggestions.map(s => s.model_name),
      suggestionDetails: intelligent.suggestions.map(s => ({
        model_name: s.model_name,
        category: s.category,
        category_slug: s.category_slug,
        slug: s.slug,
        variant: s.variant,
        explanation: s.explanation,
        canonical_model_path: s.slug ? `/${s.category_slug || 'kettingzagen'}/${s.slug}/` : null
      }))
    };
  }

  return analyzeModelQuery(stripped, database, options);
}

export function analyzeModelQuery(modelStr, database, options = {}) {
  const norm = normalizeModelQuery(modelStr);
  const relationship = resolveModelRelationship(modelStr);
  const publicEvidenceMatch = findPublicEvidenceModel(norm.canonicalQuery || modelStr, database)
    || (norm.baseModel && norm.baseModel !== norm.canonicalQuery ? findPublicEvidenceModel(norm.baseModel, database) : null);

  // STRICT RULE: If relationship exists, do NOT inherit matchedModelSpec from the successor/related model!
  let matchedModelSpec = null;
  let variantMatchesDocumented = false;
  let aliasMatched = false;
  let variantUnconfirmed = Boolean(options.variantUnconfirmed);

  if (!relationship) {
    const dbModels = database.models || [];
    const cleanQueryStr = (norm.canonicalQuery || modelStr).replace(/[^A-Z0-9]/gi, '').toUpperCase();
    // Priority 0: Exact canonical model name (including auxiliary canonical variants like HS 81 R, HS 81 T, MS 261 VW)
    const exactDbModel = dbModels.find((m) => isExactModelMatch(modelStr, m));
    const exactAuxModel = !exactDbModel
      ? VERIFIED_AUXILIARY_MODELS.find((m) => m.model_name.replace(/[^A-Z0-9]/gi, '').toUpperCase() === cleanQueryStr)
      : null;

    if (exactAuxModel && !options.variantUnconfirmed) {
      variantMatchesDocumented = true;
      matchedModelSpec = {
        model_name: exactAuxModel.model_name,
        slug: exactAuxModel.slug,
        category: exactAuxModel.category,
        category_slug: exactAuxModel.category_slug,
        series_code: exactAuxModel.series_code,
        fuel_type: exactAuxModel.fuel_type || null,
        fuel_type_label: exactAuxModel.fuel_type_label,
        data_status: 'EVIDENCE_STORE_LINKED',
        basic_classification: {
          brand: 'STIHL',
          product_category: exactAuxModel.category,
          product_type: exactAuxModel.category,
          machine_form: exactAuxModel.machine_form || 'HANDHELD',
          power_source: exactAuxModel.power_source || 'GASOLINE',
          engine_type: exactAuxModel.engine_type || 'COMBUSTION_2_STROKE',
          fuel_type: 'PETROL_OIL_MIX',
          primary_function: exactAuxModel.category === 'Bosmaaier' ? 'MOWING_CLEARING' : 'SAWING',
          evidence_status: { product_category: 'EXISTING_CANONICAL_SUPPORTED' },
          core5_completeness: 5,
          deep_specs_available_for_later: false,
          notes: exactAuxModel.explanation
        }
      };
    } else if (options.matchedModelName) {
      matchedModelSpec = findModelInDatabase(options.matchedModelName, dbModels, database.aliases);
    }
    if (!matchedModelSpec) {
      const candidate = exactDbModel || findModelInDatabase(modelStr, dbModels, database.aliases);
      if (candidate) {
        const exactCanonical = isExactModelMatch(modelStr, candidate);
        const cleanQuery = (norm.canonicalQuery || modelStr).replace(/[^A-Z0-9]/gi, '').toUpperCase();
        const inVariants = Array.isArray(candidate.variants) && candidate.variants.some(
          (v) => String(v).replace(/[^A-Z0-9]/gi, '').toUpperCase() === cleanQuery
        );
        const inAliases = (Array.isArray(candidate.aliases) && candidate.aliases.some(
          (a) => String(a).replace(/[^A-Z0-9]/gi, '').toUpperCase() === cleanQuery
        )) || Boolean(database.aliases && (database.aliases[norm.canonicalQuery] || database.aliases[cleanQuery]));

        if (exactCanonical) {
          matchedModelSpec = candidate;
          if (norm.variant) variantMatchesDocumented = true;
        } else if (inVariants) {
          matchedModelSpec = candidate;
          variantMatchesDocumented = true;
        } else if (inAliases) {
          matchedModelSpec = candidate;
          aliasMatched = true;
        } else if (norm.variant && norm.baseModel) {
          const baseExact = isExactModelMatch(norm.baseModel, candidate);
          if (baseExact) {
            matchedModelSpec = candidate;
            variantUnconfirmed = true;
          }
        }
      }
    } else if (norm.variant && !exactAuxModel) {
      const cleanQuery = (norm.canonicalQuery || modelStr).replace(/[^A-Z0-9]/gi, '').toUpperCase();
      variantMatchesDocumented = Array.isArray(matchedModelSpec.variants) && matchedModelSpec.variants.some(
        (v) => String(v).replace(/[^A-Z0-9]/gi, '').toUpperCase() === cleanQuery
      );
      const exactCanonical = isExactModelMatch(modelStr, matchedModelSpec);
      if (exactCanonical) {
        variantMatchesDocumented = true;
      } else if (!variantMatchesDocumented && !options.variantConfirmed) {
        variantUnconfirmed = true;
      }
    }
  }

  // Support verified auxiliary models (e.g. FS 450, MS 261 VW)
  if (!relationship && !matchedModelSpec) {
    const cleanQ = (norm.canonicalQuery || modelStr).replace(/[^A-Z0-9]/gi, '').toUpperCase();
    const cleanBase = (norm.baseModel || modelStr).replace(/[^A-Z0-9]/gi, '').toUpperCase();
    // Phase 64: prefer exact variant identity (e.g. HS 81 R) over base model match
    const aux = VERIFIED_AUXILIARY_MODELS.find(m => {
      const mClean = m.model_name.replace(/[^A-Z0-9]/gi, '').toUpperCase();
      return mClean === cleanQ;
    }) || VERIFIED_AUXILIARY_MODELS.find(m => {
      const mClean = m.model_name.replace(/[^A-Z0-9]/gi, '').toUpperCase();
      return mClean === cleanBase;
    });
    if (aux) {
      matchedModelSpec = {
        model_name: aux.model_name,
        slug: aux.slug,
        category: aux.category,
        category_slug: aux.category_slug,
        series_code: aux.series_code,
        fuel_type: aux.fuel_type || null,
        fuel_type_label: aux.fuel_type_label,
        data_status: 'EVIDENCE_STORE_LINKED',
        basic_classification: {
          brand: 'STIHL',
          product_category: aux.category,
          product_type: aux.category,
          machine_form: aux.machine_form || 'HANDHELD',
          power_source: aux.power_source || 'GASOLINE',
          engine_type: aux.engine_type || 'COMBUSTION_2_STROKE',
          fuel_type: 'PETROL_OIL_MIX',
          primary_function: aux.category === 'Bosmaaier' ? 'MOWING_CLEARING' : 'SAWING',
          evidence_status: {
            product_category: 'EXISTING_CANONICAL_SUPPORTED',
            product_type: 'PREFIX_HINT_ONLY',
            machine_form: 'PRODUCT_KNOWLEDGE',
            power_source: 'PRODUCT_KNOWLEDGE',
            engine_type: 'PRODUCT_KNOWLEDGE',
            fuel_type: 'PRODUCT_KNOWLEDGE',
            primary_function: 'PREFIX_HINT_ONLY'
          },
          core5_completeness: 5,
          deep_specs_available_for_later: false,
          notes: aux.explanation
        }
      };
    }
  }

  const indexedIdentity = !relationship && !matchedModelSpec && !publicEvidenceMatch
    ? findModelIdentity(modelStr, database)
    : null;
  const hasResolvedModel = Boolean(relationship || matchedModelSpec || publicEvidenceMatch || indexedIdentity);
  const prefixCode = norm.prefix || (relationship ? '0' : null);
  const prefixMeaning = database.prefixes ? database.prefixes[prefixCode] : null;

  if (!hasResolvedModel) {
    return {
      success: false,
      status: 'NOT_FOUND',
      type: 'MODEL_DECODE',
      input: modelStr,
      error: 'Onbekend STIHL model of zoekterm. Voeg het exacte model van het typeplaatje toe voor technische specificaties.'
    };
  }

  const overlayModel = publicEvidenceMatch?.model || null;
  const overlayModelKey = publicEvidenceMatch?.key || null;
  // Prefix-based category resolution (Defaults to UNKNOWN, NEVER to Kettingzaag)
  let category = 'UNKNOWN';
  if (relationship) {
    category = relationship.category;
  } else if (matchedModelSpec) {
    category = matchedModelSpec.category || matchedModelSpec.category_slug;
  } else if (overlayModel?.category) {
    category = overlayModel.category;
  } else if (indexedIdentity?.category) {
    category = indexedIdentity.category;
  } else if (norm.prefix === 'BR' || norm.prefix === 'BG' || norm.prefix === 'SH') {
    category = 'Bladblazer';
  } else if (norm.prefix === 'FS' || norm.prefix === 'FR') {
    category = 'Bosmaaier';
  } else if (norm.prefix === 'HS' || norm.prefix === 'HLA') {
    category = 'Heggenschaar';
  } else if (norm.prefix === 'TS') {
    category = 'Doorslijper';
  } else if (norm.prefix === 'MS') {
    category = 'Kettingzaag';
  }

  const resolvedModelName = relationship
    ? relationship.model_name
    : (matchedModelSpec
      ? matchedModelSpec.model_name
      : (overlayModel?.model_name || indexedIdentity?.model_name || norm.canonicalQuery));
  const hasVerifiedFieldSources = Boolean(
    matchedModelSpec?.field_sources &&
    matchedModelSpec?.provenance?.verification_status === 'OFFICIAL_TS_DATA_AND_CATALOG'
  );
  const specsTarget = overlayModelKey || ((matchedModelSpec?.specs_verified || hasVerifiedFieldSources) ? matchedModelSpec : null);
  const overlaySpecs = specsTarget
    ? buildDisplayTechnicalSpecs(specsTarget, database, category, resolvedModelName)
    : { technicalSpecs: {}, publicFacts: [], publicEvidenceFields: {} };

  const basicClassification = matchedModelSpec?.basic_classification || overlayModel?.basic_classification || null;
  const verification = matchedModelSpec ? getModelVerificationSummary(matchedModelSpec) : null;
  const driveClassification = resolveMachineClassification({
    identityStatus: matchedModelSpec ? 'EXACT_MODEL_IDENTIFIED' : 'MODEL_NOT_IDENTIFIED',
    exactModel: matchedModelSpec,
    modelKey: resolvedModelName,
    category,
    modelPrefix: norm.prefix
  });
  const isLinkedModel = matchedModelSpec && (matchedModelSpec.data_status === 'EVIDENCE_STORE_LINKED');
  const enteredVariant = options.enteredVariant || (norm.variant ? norm.canonicalQuery : null);
  const variantSuffix = options.variantSuffix || (norm.variant || null);
  const modelResolution = variantUnconfirmed
    ? 'VARIANT_UNCONFIRMED'
    : (matchedModelSpec && !isLinkedModel)
      ? 'EXACT_CANONICAL'
      : (overlayModelKey || isLinkedModel || aliasMatched)
        ? 'VERIFIED_ALIAS'
        : relationship
          ? 'RELATED_MODEL_NO_SPEC_ATTACH'
          : indexedIdentity
            ? 'EXACT_IDENTITY_ONLY'
            : 'UNKNOWN';

  const identityStatus = variantUnconfirmed
    ? 'VARIANT_UNCONFIRMED'
    : ((matchedModelSpec || overlayModelKey || indexedIdentity || relationship) ? 'MODEL_CONFIRMED' : 'UNKNOWN');

  const resolvedFields = resolveTechnicalFields({
    variant: enteredVariant || resolvedModelName,
    model: resolvedModelName,
    baseModel: matchedModelSpec?.model_name || norm.baseModel || resolvedModelName,
    resolvedModel: resolvedModelName,
    model_slug: matchedModelSpec?.slug || overlayModel?.slug || null,
    exactModelObj: matchedModelSpec || overlayModel,
    identityStatus,
    modelIdentityStatus: identityStatus,
    modelResolution,
    category,
    prefixCode,
    driveClassification,
    publicEvidenceFields: overlaySpecs.publicEvidenceFields,
    publicEvidenceFacts: overlaySpecs.publicFacts
  }, database);

  const mergedTechnicalSpecs = Object.keys(resolvedFields.technicalSpecs || {}).length > 0
    ? sanitizeModelSpecifications(resolvedFields.technicalSpecs, category, resolvedModelName)
    : overlaySpecs.technicalSpecs;
  const effectivePublicEvidenceFields = Object.keys(resolvedFields.publicEvidenceFields || {}).length > 0
    ? resolvedFields.publicEvidenceFields
    : overlaySpecs.publicEvidenceFields;
  const effectivePublicFacts = Array.isArray(resolvedFields.publicFacts) && resolvedFields.publicFacts.length > 0
    ? resolvedFields.publicFacts
    : overlaySpecs.publicFacts;
  const publicSourceSummary = resolvedFields.publicSourceSummary || (specsTarget ? buildPublicSourceSummary(specsTarget, database) : null);
  const sourceStatus = resolvedFields.revisionAmbiguity
    ? 'OFFICIAL_CONFLICTED'
    : (publicSourceSummary?.primaryStatus || (verification ? verification.dataStatus : 'PRIMARY_SOURCE_PENDING'));
  const sourceStatusLabel = resolvedFields.revisionAmbiguity
    ? 'Bronstatus: Meerdere officiële motorrevisies gedocumenteerd (kies uitvoering of serienummer)'
    : (publicSourceSummary?.display_fact_count
      ? `Bronstatus: ${publicSourceSummary.summaryLabel}`
      : (resolvedFields.hasVerifiedSpecs
        ? (resolvedFields.resolutionTier === RESOLUTION_TIERS.SECONDARY_ARCHIVE_SUPPORTED
          ? 'Bronstatus: Technische gegevens uit onafhankelijk archief / secundaire bron (geen STIHL-bron)'
          : resolvedFields.resolutionTier === RESOLUTION_TIERS.OFFICIAL_THIRD_PARTY_HOSTED
            ? 'Bronstatus: Officiële STIHL-handleiding gekoppeld (extern documentarchief)'
            : resolvedFields.resolutionTier === RESOLUTION_TIERS.SERIES_VERIFIED
              ? 'Bronstatus: Serie-/catalogusregistratie gekoppeld'
              : 'Bronstatus: Officiële STIHL-documentatie gekoppeld')
        : (verification
          ? `Bronstatus: ${verification.badgeLabel}`
          : 'Bronstatus: Nog niet betrouwbaar gedocumenteerd')));
  const resolvedSeriesCode = relationship
    ? relationship.series_code
    : (resolvedFields.seriesCode || (matchedModelSpec ? matchedModelSpec.series_code : null));
  const modelEvidenceStatuses = buildSeparatedEvidenceStatuses({
    modelIdentityStatus: identityStatus,
    identityStatus,
    technicalSpecs: mergedTechnicalSpecs
  }, resolvedFields);

  const dbModelsList = database.models || [];
  const canonicalModelObj = matchedModelSpec || (resolvedModelName ? findModelInDatabase(resolvedModelName, dbModelsList, database.aliases) : null);
  const candidateSlug = canonicalModelObj?.slug ? String(canonicalModelObj.slug).toLowerCase() : null;
  const canonicalRouteModel = (candidateSlug
    ? dbModelsList.find((m) => {
        const s = (m.slug || m.id?.replace(/_/g, '-') || '').toLowerCase();
        return s === candidateSlug || s.replace(/^stihl-/, '') === candidateSlug;
      })
    : null)
    || findModelInDatabase(resolvedModelName, dbModelsList, database.aliases)
    || (norm.baseModel && norm.baseModel !== resolvedModelName ? findModelInDatabase(norm.baseModel, dbModelsList, database.aliases) : null);
  const canonicalModelPath = canonicalRouteModel ? getSafeModelPath(canonicalRouteModel) : null;
  const hasCatalogParts = canonicalRouteModel ? PartCatalogResolver.hasPartsForModel(canonicalRouteModel, database) : false;
  const canonicalPartsPath = (canonicalRouteModel && hasCatalogParts) ? getSafeModelPartsPath(canonicalRouteModel) : null;
  const directPartsCandidate = getDirectPartsForModel(canonicalModelObj || resolvedModelName, {}, database);
  const directParts = (directPartsCandidate && directPartsCandidate.available && directPartsCandidate.parts && directPartsCandidate.parts.length > 0)
    ? directPartsCandidate
    : null;

  const variantNotice = variantUnconfirmed
    ? `Basismodel STIHL ${resolvedModelName} herkend; de opgegeven uitvoering "${enteredVariant || variantSuffix}" staat niet afzonderlijk bevestigd in onze documentatie. Alleen de bevestigde gegevens van het basismodel worden getoond.`
    : null;

  return {
    success: true,
    type: 'MODEL_DECODE',
    input: options.userInput || modelStr,
    prefixCode,
    prefixMeaning: prefixMeaning || 'STIHL Machinetype Aanduiding',
    category,
    model: resolvedModelName,
    baseModel: resolvedModelName,
    normalized_model: resolvedModelName,
    enteredVariant,
    variantSuffix,
    variantConfirmed: !variantUnconfirmed && Boolean(variantMatchesDocumented || !norm.variant),
    variantUnconfirmed,
    variantNotice,
    identityStatus,
    passportEligible: Boolean(resolvedModelName),
    variants: Array.isArray(canonicalModelObj?.variants) ? canonicalModelObj.variants : [],
    aliases: Array.isArray(canonicalModelObj?.aliases) ? canonicalModelObj.aliases : [],
    seriesCode: resolvedSeriesCode,
    canonicalModelPath,
    canonicalPartsPath,
    directParts,
    modelSlug: canonicalModelObj?.slug || null,
    categorySlug: canonicalModelObj?.category_slug || null,
    sourceStatus,
    sourceStatusLabel,
    driveClassification,
    fuel_type: driveClassification.drive_type,
    fuel_type_label: driveClassification.display_label,
    hasPrimaryDoc: Boolean((verification && verification.hasPrimaryDocument) || publicSourceSummary?.has_primary_document),
    confidenceLabel: variantUnconfirmed
      ? 'Basismodel herkend (uitvoering niet afzonderlijk bevestigd)'
      : (matchedModelSpec || overlayModelKey || indexedIdentity ? 'Exact model gevonden' : 'Gerelateerde modelverwijzing'),
    modelResolution,
    publicEvidenceSummary: publicSourceSummary,
    publicEvidenceFields: effectivePublicEvidenceFields,
    publicEvidenceFacts: effectivePublicFacts,
    relationship: relationship ? {
      type: relationship.relationship_type,
      relatedModel: relationship.related_model_name,
      confidence: relationship.confidence || 'HIGH',
      specInheritance: relationship.spec_inheritance || false,
      notes: relationship.notes
    } : null,
    technicalSpecs: mergedTechnicalSpecs,
    revisionAmbiguity: resolvedFields.revisionAmbiguity || null,
    revisionOptions: resolvedFields.revisionOptions || null,
    revisionSummary: resolvedFields.revisionSummary || null,
    fieldResolution: {
      tier: resolvedFields.resolutionTier,
      fields: resolvedFields.fieldProvenance
    },
    evidenceStatuses: modelEvidenceStatuses,
    variantIntelligence: resolvedModelName
      ? decodeStihlVariant(
          variantUnconfirmed ? resolvedModelName : (enteredVariant || canonicalModelObj?.model_name || resolvedModelName),
          canonicalModelObj || { category, model_name: resolvedModelName }
        )
      : null,
    safeTechnicalPreview: { available: false, mode: 'PROBABLE_SERIES_PREVIEW', fields: [] },
    basic_classification: basicClassification,
    typoNotice: options.typoNotice || null
  };
}

export function analyzeSerialNumber(serialStr, database, counterfeitEvaluation, options = {}) {
  const factoryDigit = serialStr.charAt(0);
  let factoryData;
  if (factoryDigit === '8') {
    // Factory code 8 fail-closed: without verified primary document, country, location, and details remain null
    factoryData = {
      code: '8',
      country: null,
      location: null,
      details: null,
      confidence: 'UNVERIFIED',
      sourceStatus: 'UNVERIFIED',
      sourceRef: null
    };
  } else {
    const plantRecord = resolvePlantRecord(database, factoryDigit);
    const isLocationVerified = plantRecord && (plantRecord.location || plantRecord.plant_location || plantRecord.facility);
    const factoryLocation = isLocationVerified ? (plantRecord.location || plantRecord.plant_location || plantRecord.facility) : null;
    factoryData = plantRecord ? {
      code: factoryDigit,
      country: plantRecord.country || plantRecord.country_name || null,
      location: factoryLocation,
      details: plantRecord.details || plantRecord.notes || 'Afgeleide STIHL fabriekscode-indicatie',
      confidence: isLocationVerified ? 'LOW' : 'UNVERIFIED',
      sourceStatus: isLocationVerified ? (plantRecord.source_status || 'DERIVED_FROM_FACTORY_DIGIT') : 'UNVERIFIED',
      derivedFromDigit: Boolean(isLocationVerified),
      individuallyVerified: false,
      sourceRef: isLocationVerified ? (plantRecord.source_ref || null) : null
    } : {
      code: factoryDigit,
      country: null,
      location: null,
      details: null,
      confidence: 'UNKNOWN',
      sourceStatus: 'UNVERIFIED',
      sourceRef: null
    };
  }

  const isAlphanumeric = Boolean(options.isAlphanumeric || !/^\d+$/.test(serialStr));
  const numericSerial = parseInt(serialStr, 10);
  const historicalRangeMatch = (!isAlphanumeric && /^\d{8,10}$/.test(serialStr)) ? StihlRangeResolver.resolve(numericSerial, factoryDigit, database) : null;
  const officialAnchor = options.targetAnchor || ((!isAlphanumeric && /^\d{8,10}$/.test(serialStr))
    ? OfficialSerialAnchorResolver.resolve(serialStr, database, options)
    : null);

  let anchorCanonicalModel = null;
  if (officialAnchor) {
    if (officialAnchor.canonical_model_id && Array.isArray(database?.models)) {
      anchorCanonicalModel = database.models.find(m => m.id === officialAnchor.canonical_model_id);
    }
    if (!anchorCanonicalModel && officialAnchor.model_name && Array.isArray(database?.models)) {
      anchorCanonicalModel = findModelInDatabase(officialAnchor.model_name, database.models);
    }
  }

  let modelData = null;
  const confirmedModelInput = options.confirmedModel || options.userConfirmedModel || null;
  const confirmedModel = confirmedModelInput ? findModelInDatabase(confirmedModelInput, database.models || [], database.aliases) : null;
  if (confirmedModelInput && !confirmedModel) {
    return { success: false, status: 'MODEL_CONFIRMATION_REQUIRED', error: 'Het opgegeven model is niet exact herkend. Kies een model uit de lijst.' };
  }

  const resolvedSupportedRange = (!isAlphanumeric && /^\d{9}$/.test(serialStr))
    ? OfficialSerialRangeResolver.resolve(serialStr, database, options)
    : null;
  const supportedRangeSuggestion = (!officialAnchor && !confirmedModel) ? resolvedSupportedRange : null;
  // Priority: official anchor > explicit user confirmation > supported range suggestion > historical production period > factory code.
  const rangeMatch = supportedRangeSuggestion || historicalRangeMatch;
  const isSupportedRangeMatch = Boolean(supportedRangeSuggestion && supportedRangeSuggestion.range_semantic_level === 'SUPPORTED_MODEL_SERIES_RANGE');

  const rangeVariantUnconfirmed = Boolean(confirmedModel && options.rangeVariantUnconfirmed);
  const rangeSuggestedVariant = rangeVariantUnconfirmed
    ? String(options.rangeVariant || options.rangeSuggestedVariant || resolvedSupportedRange?.official_model_name || '').trim() || null
    : null;
  const serialVariantUnconfirmed = rangeVariantUnconfirmed;
  const serialVariantNotice = serialVariantUnconfirmed
    ? `Basismodel STIHL ${confirmedModel.model_name} bevestigd; de voorgestelde uitvoering "${rangeSuggestedVariant || 'onbekend'}" staat niet afzonderlijk bevestigd in onze documentatie. Alleen de bevestigde gegevens van het basismodel worden getoond.`
    : null;

  if (officialAnchor) {
    modelData = anchorCanonicalModel || {
      id: officialAnchor.canonical_model_id || null,
      model_name: officialAnchor.model_name,
      category: officialAnchor.category,
      category_slug: officialAnchor.category?.toLowerCase() || 'kettingzagen'
    };
  } else if (confirmedModel) {
    modelData = confirmedModel;
  }

  const isHistoricalOnly = rangeMatch && rangeMatch.range_semantic_level === 'HISTORICAL_PRODUCTION_RANGE';

  const rawProbableSeries = (officialAnchor || isHistoricalOnly)
    ? null
    : (rangeMatch ? (rangeMatch.range_display_name || rangeMatch.model_name || rangeMatch.generation || null) : null);

  const rawIdentityStatus = officialAnchor
    ? 'EXACT_MODEL_IDENTIFIED'
    : (modelData
      ? (confirmedModel ? 'USER_CONFIRMED_MODEL' : 'EXACT_MODEL_IDENTIFIED')
      : (rawProbableSeries
        ? 'PROBABLE_MODEL_SERIES'
        : 'MODEL_NOT_IDENTIFIED'));

  const identitySource = officialAnchor
    ? 'OFFICIAL_STIHL_LOOKUP'
    : (confirmedModel
      ? 'USER_INPUT'
      : (isSupportedRangeMatch
        ? 'OFFICIAL_STIHL_SERIAL_RANGE_SUGGESTION'
        : (rangeMatch ? 'SERIAL_RANGE' : 'SERIAL_FORMAT')));

  const modelAssist = officialAnchor
    ? { available: false, series: null, candidates: [] }
    : buildModelAssist(rawIdentityStatus, rangeMatch, rawProbableSeries, database);

  const probableModelSeries = rawProbableSeries;
  const identityStatus = rawIdentityStatus;
  const isModelConfirmedOrIdentified = Boolean(officialAnchor || identityStatus === 'EXACT_MODEL_IDENTIFIED' || identityStatus === 'USER_CONFIRMED_MODEL');

  const modelName = officialAnchor
    ? officialAnchor.model_name
    : (modelData
      ? modelData.model_name
      : (probableModelSeries || 'Nog niet definitief bevestigd'));

  const resolvedModelName = officialAnchor
    ? officialAnchor.model_name
    : (modelData ? modelData.model_name : (probableModelSeries || null));

  const exactModel = officialAnchor
    ? officialAnchor.model_name
    : (identityStatus === 'EXACT_MODEL_IDENTIFIED' ? (modelData ? modelData.model_name : null) : null);

  const rangeDirectModel = rangeMatch?.model_id && Array.isArray(database.models)
    ? database.models.find(m => m.id === rangeMatch.model_id)
    : null;

  const category = officialAnchor
    ? (officialAnchor.category || (anchorCanonicalModel ? (anchorCanonicalModel.category || anchorCanonicalModel.category_slug) : 'Kettingzaag'))
    : (modelData
      ? (modelData.category || modelData.category_slug)
      : (rangeDirectModel ? (rangeDirectModel.category || rangeDirectModel.category_slug) : (rangeMatch?.category || (rangeMatch ? 'STIHL Machine' : 'Onbekend'))));

  const overlayModelKey = officialAnchor
    ? (anchorCanonicalModel?.slug || anchorCanonicalModel?.model_name || null)
    : (modelData ? (modelData.slug || modelData.model_name) : null);

  const overlaySpecs = overlayModelKey
    ? buildDisplayTechnicalSpecs(overlayModelKey, database, category, modelName)
    : { technicalSpecs: {}, publicFacts: [], publicEvidenceFields: {} };

  const estimatedYears = rangeMatch?.yearRangeFormatted || null;
  const generation = officialAnchor
    ? (rangeMatch?.generation || `${officialAnchor.model_name} (officiële registratie)`)
    : (rangeMatch ? rangeMatch.generation : (modelData ? `${modelData.model_name} (seriereferentie)` : 'Niet vastgesteld'));

  const stopHelingUrl = `https://www.stopheling.nl/nl/zoeken?q=${encodeURIComponent(serialStr)}`;

  const basicClassification = (anchorCanonicalModel || modelData)?.basic_classification || null;
  const verification = (anchorCanonicalModel || modelData) ? getModelVerificationSummary(anchorCanonicalModel || modelData) : null;
  const driveClassification = resolveMachineClassification({
    identityStatus,
    exactModel: identityStatus === 'EXACT_MODEL_IDENTIFIED' ? (anchorCanonicalModel || modelData) : null,
    confirmedModel: confirmedModel,
    resolvedModel: resolvedModelName,
    probableModelSeries,
    modelKey: modelName,
    category
  });

  const resolvedSerialFields = isModelConfirmedOrIdentified
    ? resolveTechnicalFields({
        variant: exactModel || resolvedModelName || modelName,
        model: modelName,
        baseModel: (anchorCanonicalModel || modelData)?.model_name || resolvedModelName,
        resolvedModel: resolvedModelName,
        model_slug: (anchorCanonicalModel || modelData)?.slug || null,
        serialNumber: serialStr,
        cleanedSerial: serialStr,
        exactModelObj: anchorCanonicalModel || modelData || null,
        identityStatus,
        modelIdentityStatus: identityStatus,
        category,
        driveClassification,
        publicEvidenceFields: overlaySpecs.publicEvidenceFields,
        publicEvidenceFacts: overlaySpecs.publicFacts
      }, database)
    : null;

  const mergedSerialSpecs = isModelConfirmedOrIdentified && resolvedSerialFields && Object.keys(resolvedSerialFields.technicalSpecs || {}).length > 0
    ? sanitizeModelSpecifications(resolvedSerialFields.technicalSpecs, category, modelName)
    : overlaySpecs.technicalSpecs;
  const effectiveSerialPublicFields = isModelConfirmedOrIdentified && resolvedSerialFields && Object.keys(resolvedSerialFields.publicEvidenceFields || {}).length > 0
    ? resolvedSerialFields.publicEvidenceFields
    : overlaySpecs.publicEvidenceFields;
  const effectiveSerialPublicFacts = isModelConfirmedOrIdentified && resolvedSerialFields && Array.isArray(resolvedSerialFields.publicFacts) && resolvedSerialFields.publicFacts.length > 0
    ? resolvedSerialFields.publicFacts
    : overlaySpecs.publicFacts;
  const publicSourceSummary = resolvedSerialFields?.publicSourceSummary || (overlayModelKey ? buildPublicSourceSummary(overlayModelKey, database) : null);
  const sourceStatus = officialAnchor
    ? 'OFFICIAL_STIHL_LOOKUP'
    : (isSupportedRangeMatch
      ? 'SUPPORTED_STIHL_SERIAL_RANGE'
      : (isModelConfirmedOrIdentified && publicSourceSummary?.display_fact_count
        ? publicSourceSummary.primaryStatus
        : (verification
          ? verification.dataStatus
          : 'PRIMARY_SOURCE_PENDING')));

  const sourceStatusLabel = officialAnchor
    ? 'Bronstatus: Officiële MY STIHL productlookup'
    : (isSupportedRangeMatch
      ? 'Bronstatus: Onderbouwde STIHL-serienummerreeks (geen individuele STIHL-verificatie)'
      : (isModelConfirmedOrIdentified && publicSourceSummary?.display_fact_count
        ? `Bronstatus: ${publicSourceSummary.summaryLabel}`
        : (verification
          ? `Bronstatus: ${verification.badgeLabel}`
          : 'Bronstatus: Nog niet betrouwbaar gedocumenteerd')));

  // Serial ranges support a production-period indication only. Technical claims
  // must come through the field-level public evidence gate, never range metadata.
  const productionPeriod = {
    yearStart: rangeMatch?.yearStart ?? null,
    yearEnd: rangeMatch?.yearEnd ?? null,
    yearRangeFormatted: estimatedYears,
    generation: rangeMatch?.generation || generation,
    confidence: officialAnchor ? 'MEDIUM' : (rangeMatch?.confidence || 'UNKNOWN'),
    ...(isSupportedRangeMatch
      ? { seriesSummary: 'Onderbouwde reeksmatch op basis van officiële controlepunten. Geen exact bouwjaar of productiekenmerken afgeleid uit de reeks; individuele uitvoering is niet bevestigd.' }
      : (identityStatus === 'PROBABLE_MODEL_SERIES'
        ? { seriesSummary: 'Breakpoint-gebaseerde indicatie van de modelreeks; exacte technische uitvoering is niet bevestigd.' }
        : (officialAnchor && rangeMatch ? { seriesSummary: 'Productieperiode ontleend aan historische fabrieksreeks; model officieel bevestigd door STIHL.' } : {})))
  };

  const chronologyAnchors = options.anchors || database.serial_chronology_anchors || database.chronology_anchors || null;
  const chronologyResult = SerialChronologyResolver.resolve(serialStr, {
    anchors: chronologyAnchors,
    plantCode: factoryDigit
  });

  const production = (chronologyResult.status === 'ESTIMATED' || chronologyResult.status === 'EXACT')
    ? {
        status: chronologyResult.status,
        year: chronologyResult.estimatedYear,
        yearRange: chronologyResult.yearRange,
        confidence: chronologyResult.confidence,
        method: chronologyResult.method,
        explanation: chronologyResult.explanation,
        provenance: chronologyResult.provenance
      }
    : {
        status: 'UNKNOWN',
        year: null,
        yearRange: null,
        confidence: 'NONE',
        method: 'NONE',
        explanation: 'Geen productiejaar beschikbaar zonder betrouwbare bronverankering.',
        provenance: null
      };

  const rangeEvidenceClass = officialAnchor ? 'OFFICIAL_STIHL_LOOKUP' : (rangeMatch?.range_evidence_class || null);
  const rangeSemanticLevel = officialAnchor ? 'OFFICIAL_PRODUCT_IDENTITY' : (rangeMatch?.range_semantic_level || null);
  const resolutionLevel = officialAnchor
    ? 'OFFICIAL_STIHL_LOOKUP'
    : (confirmedModel
      ? 'USER_CONFIRMED_MODEL'
      : (isSupportedRangeMatch
        ? 'SUPPORTED_SERIAL_RANGE_SUGGESTION'
        : (rangeMatch?.model_id
          ? (rangeEvidenceClass === 'PRIMARY_DOCUMENTED'
              ? 'PRIMARY_VERIFIED_SERIAL_RANGE'
              : (rangeSemanticLevel === 'MODEL_FAMILY_RANGE' ? 'MODEL_FAMILY_RANGE' : 'HISTORICAL_SERIAL_RANGE'))
          : 'FORMAT_ONLY')));

  const serialAnchorSeriesCode = officialAnchor
    ? (resolvedSerialFields?.seriesCode || officialAnchor.series_code || anchorCanonicalModel?.series_code || null)
    : (rangeMatch?.range_id || (rangeMatch?.model_id ? database.models?.find((m) => m.id === rangeMatch.model_id)?.series_code : null));
  const resolvedTopSeriesCode = isModelConfirmedOrIdentified
    ? (resolvedSerialFields?.seriesCode || officialAnchor?.series_code || anchorCanonicalModel?.series_code || modelData?.series_code || null)
    : null;

  const safeTechnicalPreview = buildSafeTechnicalPreview(
    {
      modelIdentityStatus: identityStatus,
      resolvedModel: resolvedModelName,
      probableModelSeries,
      model: modelName,
      serialResolution: {
        rangeModelId: officialAnchor ? (officialAnchor.canonical_model_id || null) : (rangeMatch?.model_id || null),
        level: resolutionLevel
      },
      seriesCode: serialAnchorSeriesCode,
      category,
      driveClassification,
      fuel_type_label: driveClassification.display_label
    },
    database
  );

  const inputSerial = options.inputSerial || serialStr;
  const officialSerialNumber = officialAnchor ? (officialAnchor.serial_number || serialStr) : (serialStr.length === 9 ? serialStr : null);
  const inputAliasMatched = Boolean(options.officialAlias);
  const inputAliasType = options.officialAlias ? options.officialAlias.alias_type : null;
  const aliasSource = options.officialAlias ? options.officialAlias.source : null;
  const targetPartsModel = anchorCanonicalModel || confirmedModel;
  const targetHasParts = targetPartsModel ? PartCatalogResolver.hasPartsForModel(targetPartsModel, database) : false;
  const anchorCanonicalPartsPath = (targetPartsModel && targetHasParts)
    ? getSafeModelPartsPath(targetPartsModel)
    : null;
  const directParts = (targetPartsModel && targetHasParts)
    ? getDirectPartsForModel(targetPartsModel, {}, database)
    : null;
  const anchorCanonicalModelPath = anchorCanonicalModel
    ? getSafeModelPath(anchorCanonicalModel)
    : (confirmedModel ? getSafeModelPath(confirmedModel) : null);

  return {
    success: true,
    status: 'FORMAT_VALIDATED',
    type: 'SERIAL_NUMBER',
    input: inputSerial,
    cleaned: inputSerial,
    inputSerial,
    officialSerialNumber,
    inputAliasMatched,
    inputAliasType,
    aliasSource,
    factory: factoryData,
    model: modelName,
    resolvedModel: resolvedModelName,
    confirmedModel: confirmedModel ? confirmedModel.model_name : null,
    modelSlug: targetPartsModel?.slug || null,
    model_slug: targetPartsModel?.slug || null,
    categorySlug: targetPartsModel?.category_slug || null,
    exactModel,
    seriesCode: resolvedTopSeriesCode,
    canonicalModelPath: anchorCanonicalModelPath,
    canonicalPartsPath: anchorCanonicalPartsPath,
    directParts,
    identityStatus,
    identitySource,
    modelIdentityStatus: identityStatus,
    modelIdentitySource: identitySource,
    candidateModelIds: officialAnchor
      ? (officialAnchor.canonical_model_id ? [officialAnchor.canonical_model_id] : [])
      : (rangeMatch?.candidate_model_ids || []),
    officialAnchor: officialAnchor ? {
      source: officialAnchor.source,
      verificationStatus: officialAnchor.verification_status,
      verifiedAt: officialAnchor.verification_date || officialAnchor.verified_at || null,
      evidenceCapture: officialAnchor.evidence_capture || null,
      sourceUrl: officialAnchor.source_url || null,
      officialProductText: officialAnchor.official_product_text || null,
      canonicalModelId: officialAnchor.canonical_model_id || null,
      modelName: officialAnchor.model_name
    } : null,
    serialResolution: {
      level: resolutionLevel,
      confidence: officialAnchor ? 'HIGH' : (confirmedModel ? 'USER_CONFIRMED' : (rangeMatch?.confidence || 'LOW')),
      confidenceReason: officialAnchor
        ? 'Serienummer is geverifieerd via officiële MY STIHL productlookup.'
        : (rangeMatch?.confidence_reason || null),
      individualOfficialVerification: Boolean(officialAnchor),
      suggestionOnly: isSupportedRangeMatch,
      rangeEvidenceClass: rangeEvidenceClass,
      rangeSemanticLevel: rangeSemanticLevel,
      sourceStatus: officialAnchor ? 'OFFICIAL_STIHL_LOOKUP' : (rangeMatch?.source_status || (rangeMatch ? 'HISTORICAL_REPOSITORY_VERIFIED' : null)),
      rangeModelId: officialAnchor ? (officialAnchor.canonical_model_id || null) : (rangeMatch?.model_id || null),
      rangeId: officialAnchor ? 'official_serial_anchor' : (rangeMatch?.range_id || null),
      rangeDisplayName: officialAnchor ? officialAnchor.model_name : (rangeMatch?.range_display_name || rangeMatch?.model_name || null),
      candidateModelIds: officialAnchor
        ? (officialAnchor.canonical_model_id ? [officialAnchor.canonical_model_id] : [])
        : (rangeMatch?.candidate_model_ids || []),
      matchType: officialAnchor ? 'OFFICIAL_ANCHOR_MATCH' : (rangeMatch?.match_type || (rangeMatch ? 'UNIQUE_RANGE_MATCH' : 'NONE')),
      matchReason: officialAnchor
        ? 'Serienummer officieel geïdentificeerd via MY STIHL productlookup.'
        : (rangeMatch?.matchReason || (rangeMatch ? 'Serienummer valt binnen een bekende historische modelreeks.' : 'Alleen fabriekscode-indicatie')),
      rangeMatches: officialAnchor ? [] : (rangeMatch?.rangeMatches || (rangeMatch ? [rangeMatch] : [])),
      serialFormat: {
        status: isAlphanumeric ? 'FORMAT_ONLY' : 'SERIAL_FORMAT_RECOGNIZED',
        chronologyCompatible: isAlphanumeric ? 'NO' : (rangeMatch || officialAnchor ? 'YES' : 'NO')
      },
      nextActions: officialAnchor
        ? ['Model en uitvoering officieel geverifieerd via STIHL administratie.']
        : ((modelData && !confirmedModel)
          ? ['Controleer het typeplaatje en STIHL voor bevestiging.']
          : confirmedModel
            ? [
                resolvedSerialFields?.resolutionTier === RESOLUTION_TIERS.SECONDARY_ARCHIVE_SUPPORTED
                  ? 'Model bevestigd door gebruiker. Aanwezige specificaties komen uit onafhankelijke/secundaire bronnen (geen officiële STIHL-documentatie).'
                  : resolvedSerialFields?.resolutionTier === RESOLUTION_TIERS.OFFICIAL_THIRD_PARTY_HOSTED
                    ? 'Model bevestigd door gebruiker. Technische specificaties komen uit een officiële STIHL-handleiding (gehost via extern documentarchief).'
                    : 'Model bevestigd door gebruiker. Technische specificaties gekoppeld uit officiële bronnen.'
              ]
            : ['Weet je welk model dit is? Vul het model van het typeplaatje in voor volledige specificaties.'])
    },
    modelAssistAvailable: !officialAnchor && !confirmedModel && (!modelData || identityStatus !== 'EXACT_MODEL_IDENTIFIED'),
    modelAssist,
    probableModelSeries,
    production,
    chronology: chronologyResult,
    productionChronology: chronologyResult,
    userProvidedYear: options.userProvidedYear ?? null,
    userProvidedYearStatus: options.userProvidedYear ? 'USER_PROVIDED_YEAR' : null,
    userProvidedContext: options.userProvidedYear ? {
      year: options.userProvidedYear,
      status: 'USER_PROVIDED_YEAR'
    } : null,
    identityLabel: officialAnchor
      ? 'Door STIHL geïdentificeerd model'
      : (identityStatus === 'EXACT_MODEL_IDENTIFIED'
        ? 'Geïdentificeerd model'
        : (identityStatus === 'USER_CONFIRMED_MODEL'
          ? 'Model bevestigd door gebruiker'
          : (isSupportedRangeMatch
            ? 'Onderbouwde serienummerreeks (modelsuggestie)'
            : (rangeMatch?.range_semantic_level === 'HISTORICAL_PRODUCTION_RANGE'
              ? 'Historische serienummerreeks'
              : (identityStatus === 'PROBABLE_MODEL_SERIES'
                ? 'Waarschijnlijke modelreeks'
                : 'Modelidentificatie'))))),
    category,
    productionPeriod,
    estimatedYears,
    generation,
    confidence: officialAnchor ? 'HIGH' : (confirmedModel ? 'HIGH' : (rangeMatch ? (rangeMatch.confidence || 'MEDIUM') : 'LOW')),
    confidenceLabel: officialAnchor
      ? 'Exact model geïdentificeerd (officiële STIHL registratie)'
      : (identityStatus === 'EXACT_MODEL_IDENTIFIED'
        ? 'Exact model geïdentificeerd'
        : (identityStatus === 'USER_CONFIRMED_MODEL'
          ? 'Model door gebruiker bevestigd'
          : (isSupportedRangeMatch
            ? 'Onderbouwde modelsuggestie (geen individuele STIHL-verificatie)'
            : (rangeMatch ? (rangeMatch.range_semantic_level === 'HISTORICAL_PRODUCTION_RANGE' ? 'Historische productieperiode-indicatie' : 'Breakpoint-gebaseerde indicatie') : 'Fabriekscode-indicatie')))),
    sourceStatus,
    sourceStatusLabel,
    driveClassification,
    fuel_type: driveClassification.drive_type,
    fuel_type_label: driveClassification.display_label,
    hasPrimaryDoc: Boolean((verification && verification.hasPrimaryDocument) || publicSourceSummary?.has_primary_document),
    publicEvidenceSummary: isModelConfirmedOrIdentified ? publicSourceSummary : null,
    publicEvidenceFields: isModelConfirmedOrIdentified ? effectiveSerialPublicFields : {},
    publicEvidenceFacts: isModelConfirmedOrIdentified ? effectiveSerialPublicFacts : [],
    technicalSpecs: isModelConfirmedOrIdentified
      ? mergedSerialSpecs
      : {},
    revisionAmbiguity: isModelConfirmedOrIdentified ? (resolvedSerialFields?.revisionAmbiguity || null) : null,
    revisionOptions: isModelConfirmedOrIdentified ? (resolvedSerialFields?.revisionOptions || null) : null,
    revisionSummary: isModelConfirmedOrIdentified ? (resolvedSerialFields?.revisionSummary || null) : null,
    fieldResolution: resolvedSerialFields ? {
      tier: resolvedSerialFields.resolutionTier,
      fields: resolvedSerialFields.fieldProvenance
    } : null,
    evidenceStatuses: buildSeparatedEvidenceStatuses({
      cleanedSerial: serialStr,
      modelIdentityStatus: identityStatus,
      identitySource,
      officialAnchorSource: officialAnchor?.source || null,
      evidenceCapture: officialAnchor?.evidence_capture || null,
      verificationDate: officialAnchor?.verification_date || officialAnchor?.verified_at || null,
      estimatedYears,
      factory: factoryData,
      technicalSpecs: isModelConfirmedOrIdentified ? mergedSerialSpecs : {}
    }, resolvedSerialFields),
    safeTechnicalPreview,
    variantIntelligence: isModelConfirmedOrIdentified ? decodeStihlVariant(confirmedModel || exactModel || resolvedModel || modelName, modelData || {}) : null,
    basic_classification: isModelConfirmedOrIdentified ? basicClassification : null,
    counterfeitCheck: counterfeitEvaluation || { isCounterfeit: false, riskLevel: 'LOW', reason: 'Geen risico gedetecteerd.' },
    notes: officialAnchor
      ? `Serienummer officieel geïdentificeerd als ${officialAnchor.model_name} via officiële MY STIHL productlookup.`
      : (isSupportedRangeMatch
        ? `Serienummer valt binnen een onderbouwde STIHL-serienummerreeks voor ${rangeMatch.official_model_name}. Dit is een modelsuggestie op basis van officiële controlepunten en geen individuele STIHL-verificatie. Exacte uitvoering en bouwjaar zijn niet bevestigd.`
        : (!rangeMatch
        ? 'Productieperiode nog niet uit dit serienummer afgeleid. Vul het model van het typeplaatje in voor een completer resultaat.'
        : (identityStatus === 'PROBABLE_MODEL_SERIES'
          ? (rangeMatch.range_semantic_level === 'HISTORICAL_PRODUCTION_RANGE'
            ? `Serienummer valt binnen een historische fabrieksreeks (${estimatedYears}). Exact model en uitvoering zijn nog niet definitief bevestigd.`
            : `Serienummer valt binnen een bekende reeks en geeft een breakpoint-gebaseerde indicatie (${estimatedYears}). Exact model en uitvoering zijn nog niet definitief bevestigd.`)
          : (rangeMatch ? `Serienummer valt binnen een bekende reeks en geeft een breakpoint-gebaseerde indicatie (${estimatedYears}).` : (factoryData.country ? `Serienummerformaat gevalideerd op fabriekscode ${factoryDigit} (${factoryData.country}).` : `Serienummerformaat gevalideerd op fabriekscode ${factoryDigit}.`))))),
    supportedRange: (!officialAnchor && resolvedSupportedRange?.supportedRange) ? resolvedSupportedRange.supportedRange : null,
    supportedRangeMatchType: !officialAnchor ? (resolvedSupportedRange?.match_type || null) : null,
    individualOfficialVerification: Boolean(officialAnchor),
    suggestionOnly: isSupportedRangeMatch,
    ...(serialVariantUnconfirmed
      ? {
          enteredVariant: rangeSuggestedVariant,
          variantUnconfirmed: true,
          variantNotice: serialVariantNotice
        }
      : {}),
    stopHelingUrl,
    stopHelingTip: "Controleer bij aankoop van een gebruikte machine of het serienummer als gestolen staat geregistreerd."
  };
}

export function analyzePartNumber(partStr, database) {
  const familyCode = partStr.substring(0, 4);
  const familyIdentity = buildPartFamilyIdentity(familyCode, database);
  const catalogPart = PartCatalogResolver.resolvePartNumber(partStr, database);

  if (!catalogPart && !familyIdentity.relatedModels.length && !database.part_family_prefixes?.[familyCode]) {
    return {
      success: false,
      status: 'NOT_FOUND',
      type: 'PART_NUMBER',
      input: partStr,
      error: `Onbekende STIHL onderdeelreeks of nummer (${partStr}). Voeg een bekend model of onderdeelnummer toe.`
    };
  }

  const partName = catalogPart?.part_name || null;
  const compatibleModels = catalogPart?.compatible_models || [];
  const fitmentCount = catalogPart?.fitment_count || 0;

  return {
    success: true,
    type: 'PART_NUMBER',
    input: partStr,
    cleaned: partStr,
    formattedPartNo: formatPartNumber(partStr),
    familyCode,
    familyDetails: familyIdentity,
    isWarning: true,
    modelGroup: familyIdentity.modelGroup,
    matchedModel: null,
    category: familyIdentity.category,
    catalogPart: catalogPart ? {
      part_number: catalogPart.part_number,
      part_number_display: catalogPart.part_number_display,
      part_name: catalogPart.part_name,
      part_name_normalized: catalogPart.part_name_normalized,
      source_count: catalogPart.source_count,
      fitment_count: catalogPart.fitment_count,
      compatible_models: catalogPart.compatible_models,
      fitments: catalogPart.fitments
    } : null,
    part_name: partName,
    compatible_models: compatibleModels,
    fitment_count: fitmentCount,
    technicalSpecs: {},
    safeTechnicalPreview: { available: false, mode: 'PROBABLE_SERIES_PREVIEW', fields: [] },
    machineType: null,
    displacement: null,
    power: null,
    era: null,
    warning: `Dit is een 11-cijferig STIHL onderdeelnummer (Teilenummer). Het eerste gedeelte (${familyCode}) is een familiecode en geen exact modelbewijs.`,
    warningMessage: `Dit 11-cijferige nummer hoort bij een STIHL onderdeelreeks. Familiecode ${familyCode} kan meerdere verwante modellen omvatten en identificeert niet automatisch de exacte machine.`,
    advice: 'Zoek het unieke serienummer op het typeplaatje of carter om de complete machine apart te controleren.'
  };
}

export { resolvePlantRecord };
