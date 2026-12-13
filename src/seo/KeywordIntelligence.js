/**
 * Phase 104B — GSC search intelligence for STIHLDecoder.nl
 *
 * Bron van waarheid: `data/gsc/gsc_export_2026-11-02_2026-11-29.json` (volledige
 * export, 318 zichtbare zoekopdrachten) en de daaruit gegenereerde baseline
 * `data/gsc/phase104_keyword_baseline.json` (schema 2.0.0).
 *
 * Regels:
 * - Per zoekwoord zijn de werkelijk gemeten vertoningen, klikken, CTR en positie
 *   leidend; ontbrekende waarden blijven `null` (NOT_MEASURED) en worden nooit 0.
 * - Schrijfvarianten van hetzelfde model wijzen naar dezelfde bestaande pagina;
 *   verschillende machines (MS 200 vs MS 200 T, MS 201 vs MS 201 T/TC) houden hun
 *   eigen technische identiteit en eigen compatibiliteitsbewijs.
 * - Zoekvragen worden op familieniveau geaggregeerd voor dekking en prioritering,
 *   maar een familie-aggregatie wordt nooit als variantbewijs gebruikt.
 * - Er worden geen pagina's per schrijfwijze, geen meta-keywords en geen verborgen
 *   zoekwoorden gemaakt; elke zoekvraag wijst naar een bestaande canonieke URL of
 *   wordt expliciet als "geen passende landingspagina" gerapporteerd.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASELINE_PATH = 'data/gsc/phase104_keyword_baseline.json';

export const SEARCH_INTENTS = Object.freeze({
  MODEL_IDENTIFICATION: 'MODEL_IDENTIFICATION',
  SERIAL_NUMBER: 'SERIAL_NUMBER',
  PRODUCTION_YEAR: 'PRODUCTION_YEAR',
  TECHNICAL_SPECIFICATIONS: 'TECHNICAL_SPECIFICATIONS',
  PART_NUMBER_LOOKUP: 'PART_NUMBER_LOOKUP',
  PARTS_CATALOG: 'PARTS_CATALOG',
  PARTS_DIAGRAM: 'PARTS_DIAGRAM',
  REPAIR: 'REPAIR',
  MAINTENANCE: 'MAINTENANCE',
  COMMERCIAL: 'COMMERCIAL',
  TRANSACTIONAL: 'TRANSACTIONAL',
  CATEGORY_OVERVIEW: 'CATEGORY_OVERVIEW',
  DATABASE_COVERAGE: 'DATABASE_COVERAGE',
  UNKNOWN: 'UNKNOWN'
});

export const INTENT_LABELS = Object.freeze({
  MODEL_IDENTIFICATION: 'Modelidentificatie',
  SERIAL_NUMBER: 'Serienummer',
  PRODUCTION_YEAR: 'Productiejaar',
  TECHNICAL_SPECIFICATIONS: 'Technische specificaties',
  PART_NUMBER_LOOKUP: 'Onderdeelnummer opzoeken',
  PARTS_CATALOG: 'Onderdelencatalogus',
  PARTS_DIAGRAM: 'Onderdelentekening',
  REPAIR: 'Reparatie',
  MAINTENANCE: 'Onderhoud',
  COMMERCIAL: 'Commercieel',
  TRANSACTIONAL: 'Transactie',
  CATEGORY_OVERVIEW: 'Categorieoverzicht',
  DATABASE_COVERAGE: 'Databasedekking',
  UNKNOWN: 'Onbekend'
});

export const COMMERCIAL_RELEVANCE = Object.freeze({
  HIGH: 'HIGH',
  MEDIUM: 'MEDIUM',
  LOW: 'LOW'
});

/**
 * Commerciële relevantie is een eigenschap van de zoekvraag, niet van het model.
 * Onderdelen zoeken en onderdeelnummers opzoeken zijn direct commercieel; een
 * serienummervraag is dat niet, ook al staat er een modelnaam in.
 */
export function commercialRelevanceFor(intent, targetUrl = null) {
  switch (intent) {
    case SEARCH_INTENTS.PART_NUMBER_LOOKUP:
    case SEARCH_INTENTS.PARTS_CATALOG:
    case SEARCH_INTENTS.PARTS_DIAGRAM:
    case SEARCH_INTENTS.COMMERCIAL:
    case SEARCH_INTENTS.TRANSACTIONAL:
      return COMMERCIAL_RELEVANCE.HIGH;
    case SEARCH_INTENTS.TECHNICAL_SPECIFICATIONS:
    case SEARCH_INTENTS.REPAIR:
    case SEARCH_INTENTS.MAINTENANCE:
    case SEARCH_INTENTS.CATEGORY_OVERVIEW:
      return COMMERCIAL_RELEVANCE.MEDIUM;
    case SEARCH_INTENTS.MODEL_IDENTIFICATION:
      return targetUrl ? COMMERCIAL_RELEVANCE.MEDIUM : COMMERCIAL_RELEVANCE.LOW;
    default:
      return COMMERCIAL_RELEVANCE.LOW;
  }
}

// Volgorde is bewust: specifiekere intenties eerst, zodat "onderdelen tekening"
// niet als catalogus en "serienummer" niet als productiejaar wordt gelezen.
const INTENT_RULES_FULL = Object.freeze([
  { intent: SEARCH_INTENTS.SERIAL_NUMBER, pattern: /\b(serienummer|serie\s*nummer|seriennummer|serial(?:\s*number)?|serienr)\b/i },
  { intent: SEARCH_INTENTS.PARTS_DIAGRAM, pattern: /\b(tekening|tekeningen|exploded|parts\s*diagram|diagram|schema|schematic|vue\s*eclatee|ersatzteile|delekatalog|teilekatalog)\b/i },
  { intent: SEARCH_INTENTS.PART_NUMBER_LOOKUP, pattern: /\b(part\s*number|parts\s*lookup|onderdeelnummer|onderdeel\s*nummer|part\s*lookup|opzoeken|ketting)\b/i },
  { intent: SEARCH_INTENTS.PARTS_CATALOG, pattern: /\b(onderdelenlijst|onderdelen\s*catalogus|onderdelen|parts|catalogus|webshop|deler|dele|reserveonderdelen)\b/i },
  { intent: SEARCH_INTENTS.REPAIR, pattern: /\b(repar|revisie|carburateur|carburetor|probleem|storing|defect)\b/i },
  { intent: SEARCH_INTENTS.MAINTENANCE, pattern: /\b(onderhoud|service|smeren|afstellen)\b/i },
  { intent: SEARCH_INTENTS.TECHNICAL_SPECIFICATIONS, pattern: /\b(specs|specificaties?|technische\s*daten|technical\s*data|technische\s*gegevens|gewicht|vermogen|cilinderinhoud|toerental|cc|kw)\b/i },
  { intent: SEARCH_INTENTS.PRODUCTION_YEAR, pattern: /\b(bouwjaar|baujahr|productiejaar|jaar\s*van\s*bouw|production\s*year|generatie|leeftijd|hoe\s*oud)\b/i },
  { intent: SEARCH_INTENTS.TRANSACTIONAL, pattern: /\b(kopen|bestellen|bestel|prijs|te\s*koop|in\s*winkelwagen)\b/i },
  { intent: SEARCH_INTENTS.COMMERCIAL, pattern: /\b(aanbieding|goedkoop|korting|deal|shop)\b/i },
  { intent: SEARCH_INTENTS.DATABASE_COVERAGE, pattern: /\b(database|dekking|coverage)\b/i }
]);

// Modelnamen zoals ze in de database staan: MS 210, BR 600, FS 100, MS 201 TC-M.
const MODEL_FAMILY_PATTERN = /^(MS|MSA|BR|BGA|BGE|FS|FSA|FSE|BG|SH|HS|HSA|HSE|HT|HL|HLA|KM|SP|SR|BT|TS|TSA|RE|SE|RB|FR)\s?(\d{2,4})(?:\s*([A-Z0-9][A-Z0-9\s-]*))?$/;

// Zoekvragen schrijven modellen ook aaneen (ms200t) of omgekeerd (201t stihl).
const MODEL_FORWARD_PATTERN = /\b(msa|ms|br|bga|bge|fs|fsa|fse|bg|sh|hs|hsa|hse|ht|hl|hla|km|sp|sr|bt|ts|tsa|re|se|rb|fr)\s*-?\s*(\d{2,4})\s*-?\s*([a-z]{0,3})(?![a-z0-9])/;
const MODEL_REVERSED_PATTERN = /\b(\d{2,4})\s*-?\s*([a-z]{0,3})\s+(msa|ms|br|bga|bge|fs|fsa|fse|bg|sh|hs|hsa|hse|ht|hl|hla|km|sp|sr|bt|ts|tsa|re|se|rb|fr)\b/;
const BARE_NUMBER_PATTERN = /\b(\d{2,4})\s*-?\s*([a-z]{0,3})\s+stihl\b/;
const BARE_NUMBER_ONLY_PATTERN = /^\s*(\d{2,4})\s*-?\s*([a-z]{0,3})\s*$/;
const MODEL_GLUED_PATTERN = /\b(msa|ms|br|bga|bge|fs|fsa|fse|bg|sh|hs|hsa|hse|ht|hl|hla|km|sp|sr|bt|ts|tsa)(\d{2,4})([a-z]{0,3})\b/;
const PART_NUMBER_PATTERN = /\b(\d{4})[\s-]?(\d{3})[\s-]?(\d{4})(?:\s*([a-z]))?\b/;
const BRAND_TYPO_PATTERN = /\bsthil{1,2}\b/g;
const SERIES_CODE_PATTERN = /\b(\d{4})(?:\s*\/\s*\d{2}|[\s-]\d{2,3})?\b/;

const CATEGORY_QUERY_RULES = Object.freeze([
  { pattern: /kettingzaag|chainsaw|motorsaege|motorsäge|ms\s*series/i, category_slug: 'kettingzagen' },
  { pattern: /bosmaaier|trimmer|freischneider/i, category_slug: 'bosmaaiers' },
  { pattern: /bladblazer|laubblaser|rugblazer|blazer/i, category_slug: 'bladblazers' },
  { pattern: /heggenschaar|heckenschere/i, category_slug: 'heggenscharen' },
  { pattern: /doorslijper|trennschleifer/i, category_slug: 'doorslijpers' },
  { pattern: /nevelspuit|spritzgeraet/i, category_slug: 'nevelspuiten' }
]);

// Intensies waarbij de onderdelenpagina (en niet de modelpagina) het antwoord is.
const PARTS_TARGET_INTENTS = Object.freeze([
  SEARCH_INTENTS.PARTS_CATALOG,
  SEARCH_INTENTS.PARTS_DIAGRAM,
  SEARCH_INTENTS.PART_NUMBER_LOOKUP
]);

// Vragen die geen landingspagina verdienen (ruis, losse woorden, verkeerde spelling
// zonder meetbare vraag) worden niet geforceerd gemapt.
const NOISE_PATTERNS = Object.freeze([
  /^(ja|nee|graag|ok|oke|weet je het zeker|hoezo)$/i,
  /^(bouwjaar|baujahr|leeftijd)$/i
]);

let baselineCache = null;

function stripDiacritics(value) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function normalizeQueryKey(query) {
  if (typeof query !== 'string') return '';
  return stripDiacritics(query)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\bstihl\b/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s*-\s*/g, '-')
    .trim();
}

export function normalizeModelName(value) {
  if (typeof value !== 'string') return '';
  return value.toUpperCase().replace(/\s+/g, ' ').trim();
}

export function normalizePartNumber(value) {
  if (typeof value !== 'string') return null;
  const digits = value.replace(/[^0-9]/g, '');
  if (digits.length < 9 || digits.length > 11) return null;
  return digits.padStart(11, '0');
}

/**
 * Bepaalt familie, basismodel en variant uit een canonieke modelnaam.
 * "MS 201 TC-M" → { family: 'MS 201', variant: 'TC-M' }.
 */
export function parseModelName(modelName) {
  const normalized = normalizeModelName(modelName);
  if (!normalized) return null;
  const primary = normalized.split('/')[0].trim();
  // Oude modelnamen bestaan alleen uit cijfers (026, 017, 020).
  if (/^\d{2,4}$/.test(primary)) {
    return { model: primary, family: primary, number: primary, prefix: null, variant: null };
  }
  const match = MODEL_FAMILY_PATTERN.exec(primary);
  if (!match) return null;
  const family = `${match[1]} ${match[2]}`;
  const variant = match[3] ? match[3].replace(/\s+/g, ' ').trim() : null;
  return {
    model: primary,
    family,
    number: match[2],
    prefix: match[1],
    variant: variant || null
  };
}

/**
 * Leest de bevestigde baseline. Eén keer per proces; `{ force: true }` voor tests.
 */
export function loadKeywordBaseline(options = {}) {
  if (baselineCache && !options.force) return baselineCache;
  try {
    const raw = fs.readFileSync(path.join(ROOT_DIR, BASELINE_PATH), 'utf8');
    const parsed = JSON.parse(raw);
    baselineCache = {
      ...parsed,
      queries: Array.isArray(parsed.queries) ? parsed.queries : [],
      model_registry: Array.isArray(parsed.model_registry) ? parsed.model_registry : [],
      model_families: Array.isArray(parsed.model_families) ? parsed.model_families : []
    };
  } catch {
    baselineCache = {
      schema_version: '2.0.0',
      phase: '104b',
      property: 'sc-domain:stihldecoder.nl',
      source: 'NOT_MEASURED',
      measurement: null,
      priority_models: { P1: [], P2: [], P3: [] },
      model_registry: [],
      model_families: [],
      queries: []
    };
  }
  return baselineCache;
}

export function resetKeywordBaselineCache() {
  baselineCache = null;
}

/**
 * Leest een modeltoken uit de zoekvraag. Geeft de schrijfwijze terug, niet de
 * bevestigde machine: die resolutie gebeurt tegen de modelregistry.
 */
export function extractModelToken(query) {
  if (typeof query !== 'string' || !query.trim()) return null;
  const brandFixed = query.toLowerCase().replace(BRAND_TYPO_PATTERN, 'stihl');
  const normalized = normalizeQueryKey(brandFixed);
  if (!normalized) return null;

  const glued = MODEL_GLUED_PATTERN.exec(normalized);
  if (glued) {
    const family = glued[1].toUpperCase();
    const number = glued[2];
    const variant = glued[3] ? glued[3].toUpperCase() : null;
    return { family, number, variant, baseModel: `${family} ${number}`, model: variant ? `${family} ${number} ${variant}` : `${family} ${number}`, form: 'GLUED' };
  }

  const forward = MODEL_FORWARD_PATTERN.exec(normalized);
  if (forward) {
    const family = forward[1].toUpperCase();
    const number = forward[2];
    const variant = forward[3] ? forward[3].toUpperCase() : null;
    return { family, number, variant, baseModel: `${family} ${number}`, model: variant ? `${family} ${number} ${variant}` : `${family} ${number}`, form: 'FORWARD' };
  }

  const reversed = MODEL_REVERSED_PATTERN.exec(normalized);
  if (reversed) {
    const number = reversed[1];
    const variant = reversed[2] ? reversed[2].toUpperCase() : null;
    const family = reversed[3].toUpperCase();
    return { family, number, variant, baseModel: `${family} ${number}`, model: variant ? `${family} ${number} ${variant}` : `${family} ${number}`, form: 'REVERSED' };
  }

  const brandNumber = /\bstihl\s+(\d{2,4})\b(?:\s*([a-z]{0,3})\b)?/.exec(brandFixed);
  if (brandNumber) {
    const number = brandNumber[1];
    const variant = brandNumber[2] ? brandNumber[2].toUpperCase() : null;
    return { family: null, number, variant, baseModel: null, model: null, form: 'BARE_NUMBER' };
  }

  const bare = BARE_NUMBER_PATTERN.exec(normalized);
  if (bare) {
    const number = bare[1];
    const variant = bare[2] ? bare[2].toUpperCase() : null;
    return { family: null, number, variant, baseModel: null, model: null, form: 'BARE_NUMBER' };
  }

  const bareOnly = BARE_NUMBER_ONLY_PATTERN.exec(normalized);
  if (bareOnly && bareOnly[1].length >= 2) {
    const number = bareOnly[1];
    const variant = bareOnly[2] ? bareOnly[2].toUpperCase() : null;
    return { family: null, number, variant, baseModel: null, model: null, form: 'BARE_NUMBER' };
  }

  return null;
}

/**
 * Resolutie van een zoekvraag naar de bevestigde modelfamilie en het canonieke
 * model. Een kale modelnummer-vraag ("stihl 210") wordt alleen toegewezen wanneer
 * precies één familie in de registry dat nummer heeft; anders blijft die UNKNOWN.
 */
export function resolveCanonicalModel(query, baseline = loadKeywordBaseline()) {
  const token = extractModelToken(query);
  if (!token) return null;

  const registry = baseline.model_registry || [];
  const families = baseline.model_families || [];

  if (token.form === 'BARE_NUMBER') {
    const candidates = families.filter((family) => (family.number || String(family.family).split(' ').pop()) === token.number);
    if (candidates.length !== 1) {
      return {
        model: null,
        family: null,
        variant: null,
        resolution: candidates.length === 0 ? 'UNKNOWN_MODEL_IN_REGISTRY' : 'AMBIGUOUS_FAMILY',
        candidates: candidates.map((family) => family.family)
      };
    }
    const family = candidates[0];
    const baseEntry = registry.find((entry) => entry.model === family.family);
    return {
      ...(baseEntry || {}),
      model: token.variant ? `${family.family} ${token.variant}` : family.family,
      family: family.family,
      variant: token.variant,
      unresolved_variant: Boolean(token.variant),
      page_model: baseEntry ? baseEntry.page_model : null,
      resolution: token.variant ? 'BARE_NUMBER_FAMILY_WITH_VARIANT' : 'BARE_NUMBER_UNIQUE_FAMILY',
      candidates: [family.family]
    };
  }

  const wanted = token.model;
  const exact = registry.find((entry) => normalizeModelName(entry.model) === normalizeModelName(wanted));
  if (exact) {
    return { ...exact, resolution: 'EXACT_MODEL_AND_VARIANT' };
  }

  if (token.variant === null) {
    const familyEntry = registry.find((entry) => normalizeModelName(entry.model) === normalizeModelName(token.baseModel));
    if (familyEntry) {
      return { ...familyEntry, resolution: 'BASE_MODEL' };
    }
  }

  // Variant die niet in de registry staat maar wel bij een bekende familie hoort:
  // blijft een eigen machine, zonder samengevoegd te worden met de basis.
  const family = families.find((entry) => entry.family === token.baseModel);
  if (family) {
    return {
      model: wanted,
      family: token.baseModel,
      variant: token.variant,
      page_model: family.page_model || null,
      page_slug: family.page_slug || null,
      category: family.category_slug || null,
      resolution: 'VARIANT_WITHOUT_OWN_PAGE'
    };
  }

  return {
    model: wanted,
    family: token.baseModel,
    variant: token.variant,
    page_model: null,
    page_slug: null,
    category: null,
    resolution: 'UNKNOWN_MODEL_IN_REGISTRY'
  };
}

export function buildModelTargetUrl(modelEntry) {
  if (!modelEntry || !modelEntry.model) return null;
  const slug = modelEntry.page_slug
    || modelEntry.model.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const category = modelEntry.category || modelEntry.category_slug;
  if (!category) return null;
  return `/${category}/${slug}/`;
}

export function buildModelPartsTargetUrl(modelEntry) {
  if (!modelEntry || modelEntry.parts_available !== true) return null;
  const modelUrl = buildModelTargetUrl(modelEntry);
  return modelUrl ? `${modelUrl}onderdelen/` : null;
}

function buildCategoryTargetUrl(query) {
  for (const rule of CATEGORY_QUERY_RULES) {
    if (rule.pattern.test(query)) return { category_slug: rule.category_slug, target: `/${rule.category_slug}/` };
  }
  return null;
}

function isNoiseQuery(query) {
  const normalized = normalizeQueryKey(query);
  if (!normalized) return true;
  return NOISE_PATTERNS.some((pattern) => pattern.test(normalized) || pattern.test(query.trim()));
}

export function classifySearchIntent(query) {
  const normalized = normalizeQueryKey(query);
  if (!normalized) {
    return { intent: SEARCH_INTENTS.UNKNOWN, confidence: 'LOW', signals: ['EMPTY_QUERY'] };
  }

  const partNumber = typeof query === 'string' ? PART_NUMBER_PATTERN.exec(query) : null;
  const modelToken = extractModelToken(query);
  const signals = [];
  for (const rule of INTENT_RULES_FULL) {
    if (rule.pattern.test(normalized)) signals.push(rule.intent);
  }

  if (partNumber) {
    // Een volledig 11-cijferig onderdeelnummer is altijd een onderdeelvraag, ook
    // wanneer het cijferblok toevallig op een modelnummer lijkt.
    return {
      intent: SEARCH_INTENTS.PART_NUMBER_LOOKUP,
      confidence: 'HIGH',
      signals: ['PART_NUMBER_PATTERN', ...signals],
      modelToken,
      partNumber: normalizePartNumber(partNumber[0])
    };
  }

  if (signals.length === 0) {
    if (modelToken) {
      return { intent: SEARCH_INTENTS.MODEL_IDENTIFICATION, confidence: 'MEDIUM', signals: ['MODEL_TOKEN'], modelToken };
    }
    const category = buildCategoryTargetUrl(query);
    if (category) {
      return { intent: SEARCH_INTENTS.CATEGORY_OVERVIEW, confidence: 'MEDIUM', signals: ['CATEGORY_TERM'], categorySlug: category.category_slug };
    }
    return {
      intent: SEARCH_INTENTS.UNKNOWN,
      confidence: 'LOW',
      signals: isNoiseQuery(query) ? ['NOISE_QUERY'] : [],
      modelToken
    };
  }

  const intent = signals[0];
  const confidence = signals.length === 1 ? 'HIGH' : 'MEDIUM';
  return { intent, confidence, signals, modelToken };
}

/**
 * Bouwt de volledige keywordmapping met de werkelijk gemeten GSC-metrieken.
 * Doel-URL's komen uitsluitend uit bestaande canonieke pagina's (model,
 * onderdelen, categorie, onderdeelnummer, database monitor) of blijven leeg.
 */
export function buildKeywordMapping(baseline = loadKeywordBaseline()) {
  const measurement = baseline.measurement || null;
  const rows = (baseline.queries || []).map((entry) => {
    const classification = classifySearchIntent(entry.query);
    const resolved = entry.model_family || entry.model || entry.canonical_model
      ? null
      : resolveCanonicalModel(entry.query, baseline);
    const family = entry.model_family || (resolved ? resolved.family : null);
    const canonicalModel = entry.canonical_model || entry.model || (resolved ? resolved.model : null);
    const variant = entry.model_variant ?? entry.variant ?? (resolved ? resolved.variant : null);
    const pageModel = entry.page_model ?? (resolved ? resolved.page_model : null);
    const intent = entry.search_intent || classification.intent;

    let targetUrl = entry.target || null;
    let targetSource = targetUrl ? 'EXPLICIT' : null;

    if (!targetUrl && classification.partNumber) {
      const partTarget = baseline.part_numbers ? baseline.part_numbers[classification.partNumber] : null;
      if (partTarget) {
        targetUrl = partTarget;
        targetSource = 'PART_PAGE';
      }
    }
    if (!targetUrl && classification.categorySlug && intent === SEARCH_INTENTS.CATEGORY_OVERVIEW) {
      targetUrl = `/${classification.categorySlug}/`;
      targetSource = 'CATEGORY_PAGE';
    }

    const modelEntry = {
      model: canonicalModel,
      family,
      variant,
      page_model: pageModel,
      page_slug: entry.page_slug || (resolved ? resolved.page_slug : null),
      category: entry.category || entry.category_slug || (resolved ? resolved.category : null),
      parts_available: entry.parts_available ?? (resolved ? resolved.parts_available : false)
    };

    if (!targetUrl && modelEntry.model) {
      if (PARTS_TARGET_INTENTS.includes(intent)) {
        targetUrl = buildModelPartsTargetUrl(modelEntry) || buildModelTargetUrl(modelEntry);
        targetSource = targetUrl && targetUrl.includes('/onderdelen/') ? 'MODEL_PARTS_PAGE' : 'MODEL_PAGE';
      } else {
        targetUrl = buildModelTargetUrl(modelEntry);
        targetSource = targetUrl ? 'MODEL_PAGE' : null;
      }
    }

    return {
      query: entry.query,
      query_key: normalizeQueryKey(entry.query),
      model_family: family,
      canonical_model: canonicalModel,
      model_variant: variant || null,
      page_model: pageModel || null,
      model_page_url: entry.page_url || (modelEntry.page_slug ? buildModelTargetUrl(modelEntry) : null),
      parts_page_url: entry.parts_page_url || buildModelPartsTargetUrl(modelEntry),
      parts_available: Boolean(modelEntry.parts_available),
      part_number: entry.part_number || classification.partNumber || null,
      target_url: targetUrl,
      target_source: targetSource,
      target_intent: intent,
      intent_label: INTENT_LABELS[intent] || INTENT_LABELS.UNKNOWN,
      commercial_relevance: commercialRelevanceFor(intent, targetUrl),
      intent_confidence: classification.confidence,
      intent_signals: classification.signals,
      language_signal: entry.language_signal || 'NL',
      impressions: Number.isFinite(entry.impressions) ? entry.impressions : null,
      clicks: Number.isFinite(entry.clicks) ? entry.clicks : null,
      ctr: Number.isFinite(entry.ctr) ? entry.ctr : null,
      average_position: Number.isFinite(entry.average_position) ? entry.average_position : null,
      priority: entry.priority || null,
      measurement_start: measurement ? measurement.start : null,
      measurement_end: measurement ? measurement.end : null,
      source: entry.source || baseline.source || 'GSC_EXPORT',
      implementation_status: targetUrl ? 'WIRED_TO_EXISTING_PAGE' : 'NEEDS_TARGET'
    };
  });

  return {
    schema_version: '2.0.0',
    phase: '104b',
    property: baseline.property || null,
    measurement,
    rows
  };
}

function sumMetrics(rows) {
  const impressions = rows.reduce((total, row) => total + (Number.isFinite(row.impressions) ? row.impressions : 0), 0);
  const clicks = rows.reduce((total, row) => total + (Number.isFinite(row.clicks) ? row.clicks : 0), 0);
  const weighted = rows.reduce((total, row) => (
    Number.isFinite(row.average_position) && Number.isFinite(row.impressions)
      ? total + row.average_position * row.impressions
      : total
  ), 0);
  return {
    impressions,
    clicks,
    ctr: impressions > 0 ? clicks / impressions : null,
    average_position: impressions > 0 ? weighted / impressions : null
  };
}

/**
 * Aggregeert gemeten zoekvraag op familieniveau. De uitkomst is expliciet een
 * meetaggregatie: zij zegt niets over technische compatibiliteit tussen varianten.
 */
export function aggregateModelFamilies(mapping = buildKeywordMapping()) {
  const groups = new Map();
  for (const row of mapping.rows) {
    const key = row.model_family || row.canonical_model || null;
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }

  return [...groups.entries()].map(([family, rows]) => {
    const metrics = sumMetrics(rows);
    const variants = [...new Set(rows.map((row) => row.model_variant).filter(Boolean))];
    const models = [...new Set(rows.map((row) => row.canonical_model).filter(Boolean))];
    const pages = [...new Set(rows.map((row) => row.model_page_url).filter(Boolean))];
    const intents = new Map();
    for (const row of rows) intents.set(row.target_intent, (intents.get(row.target_intent) || 0) + 1);
    return {
      model_family: family,
      queries: rows.length,
      impressions: metrics.impressions,
      clicks: metrics.clicks,
      ctr: metrics.ctr,
      average_position: metrics.average_position,
      variants,
      models,
      page_urls: pages,
      has_page: pages.length > 0,
      page_coverage: pages.length === 0 ? 'NO_PAGE' : (variants.length > 1 || models.length > 1 ? 'PARTIAL_FAMILY_PAGE' : 'OWN_PAGE'),
      primary_intent: [...intents.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null,
      top_queries: [...rows]
        .sort((a, b) => (b.impressions || 0) - (a.impressions || 0))
        .slice(0, 5)
        .map((row) => ({ query: row.query, impressions: row.impressions, clicks: row.clicks, average_position: row.average_position }))
    };
  }).sort((a, b) => b.impressions - a.impressions);
}

/**
 * Detecteert keyword cannibalization.
 *
 * Cannibalization is hier: dezelfde genormaliseerde zoekvraag die naar meer dan één
 * doel-URL wijst, of hetzelfde model binnen dezelfde zoekintentie dat naar meer dan
 * één doel-URL wijst. Een modelpagina plus de bijbehorende onderdelenpagina is
 * bewust geen cannibalization: dat zijn twee intenties met twee eigen pagina's.
 *
 * Echte query/page-data (welke URL bij welke zoekvraag werkelijk vertoond werd) zit
 * niet in deze export; daarom is dit een doel-URL-analyse en geen bewijs van
 * daadwerkelijke cannibalization.
 */
export function detectCannibalization(mapping = buildKeywordMapping()) {
  const byQuery = new Map();
  const byModelIntent = new Map();

  for (const row of mapping.rows) {
    if (!row.target_url) continue;
    if (!byQuery.has(row.query_key)) byQuery.set(row.query_key, new Set());
    byQuery.get(row.query_key).add(row.target_url);

    const modelKey = row.canonical_model;
    if (modelKey) {
      const groupKey = `${modelKey}::${row.target_intent}`;
      if (!byModelIntent.has(groupKey)) byModelIntent.set(groupKey, new Set());
      byModelIntent.get(groupKey).add(row.target_url);
    }
  }

  const queryConflicts = [...byQuery.entries()]
    .filter(([, targets]) => targets.size > 1)
    .map(([queryKey, targets]) => ({ query_key: queryKey, targets: [...targets] }));

  const modelConflicts = [...byModelIntent.entries()]
    .filter(([, targets]) => targets.size > 1)
    .map(([groupKey, targets]) => {
      const [model, intent] = groupKey.split('::');
      return { model, intent, targets: [...targets] };
    });

  return {
    basis: 'TARGET_URL_ANALYSIS',
    query_page_data_available: false,
    query_conflicts: queryConflicts,
    model_conflicts: modelConflicts,
    cannibalization_detected: queryConflicts.length > 0 || modelConflicts.length > 0
  };
}

export function getMeasuredQueriesForModel(modelName) {
  if (!modelName) return [];
  const baseline = loadKeywordBaseline();
  const rows = buildKeywordMapping(baseline).rows;
  const wanted = normalizeModelName(modelName);
  // Alleen vragen die aan dít model of aan dít paginamodel zijn toegewezen.
  // De familie is een meetaggregaat: een vraag over MS 200 T hoort niet als
  // bewijs of CTA op de pagina van de MS 200 te belanden.
  return rows.filter((row) => (
    normalizeModelName(row.page_model || '') === wanted
    || normalizeModelName(row.canonical_model || '') === wanted
  ));
}

export function getSearchIntentSignalsForModel(modelName) {
  const rows = getMeasuredQueriesForModel(modelName);
  if (rows.length === 0) {
    return { model: modelName, queries: [], intents: [], primaryIntent: null, status: 'NOT_MEASURED' };
  }

  const intentCounts = new Map();
  for (const row of rows) {
    intentCounts.set(row.target_intent, (intentCounts.get(row.target_intent) || 0) + 1);
  }
  const intents = [...intentCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([intent, count]) => ({ intent, label: INTENT_LABELS[intent] || intent, count }));

  const metrics = sumMetrics(rows);
  const families = [...new Set(rows.map((row) => row.model_family).filter(Boolean))];

  return {
    model: modelName,
    queries: rows,
    intents,
    primaryIntent: intents[0] ? intents[0].intent : null,
    families,
    metrics,
    status: 'MEASURED_GSC'
  };
}

/**
 * Concrete verbeterkansen op basis van de individuele GSC-metrieken.
 * Drempels zijn expliciet en niet aan cijfers opgehangen die de export niet levert.
 */
export function getQueryOpportunities(mapping = buildKeywordMapping(), options = {}) {
  const highImpressionThreshold = Number.isFinite(options.highImpressions) ? options.highImpressions : 10;
  const lowCtrThreshold = Number.isFinite(options.lowCtr) ? options.lowCtr : 0.02;
  const rows = mapping.rows;

  const highImpressionsLowCtr = rows
    .filter((row) => (row.impressions || 0) >= highImpressionThreshold && (row.ctr ?? 1) <= lowCtrThreshold)
    .sort((a, b) => (b.impressions || 0) - (a.impressions || 0))
    .map((row) => ({ query: row.query, impressions: row.impressions, clicks: row.clicks, ctr: row.ctr, average_position: row.average_position, target_url: row.target_url }));

  const positionsElevenToTwenty = rows
    .filter((row) => Number.isFinite(row.average_position) && row.average_position >= 11 && row.average_position <= 20)
    .sort((a, b) => (b.impressions || 0) - (a.impressions || 0))
    .map((row) => ({ query: row.query, impressions: row.impressions, average_position: row.average_position, target_url: row.target_url }));

  const positionsFourToTwenty = rows
    .filter((row) => Number.isFinite(row.average_position) && row.average_position >= 4 && row.average_position <= 20)
    .sort((a, b) => (b.impressions || 0) - (a.impressions || 0))
    .map((row) => ({ query: row.query, clicks: row.clicks, impressions: row.impressions, ctr: row.ctr, average_position: row.average_position, target_url: row.target_url, intent: row.target_intent }));

  const withoutLandingPage = rows
    .filter((row) => !row.target_url)
    .sort((a, b) => (b.impressions || 0) - (a.impressions || 0))
    .map((row) => ({ query: row.query, impressions: row.impressions, average_position: row.average_position, intent: row.target_intent }));

  const partsQueries = rows.filter((row) => (
    row.target_intent === SEARCH_INTENTS.PARTS_CATALOG
    || row.target_intent === SEARCH_INTENTS.PARTS_DIAGRAM
    || row.target_intent === SEARCH_INTENTS.PART_NUMBER_LOOKUP
  ));

  const repairQueries = rows.filter((row) => row.target_intent === SEARCH_INTENTS.REPAIR || row.target_intent === SEARCH_INTENTS.MAINTENANCE);

  const partNumberQueries = rows.filter((row) => Boolean(row.part_number));

  const commercialQueries = rows.filter((row) => row.commercial_relevance === 'HIGH');

  return {
    high_impressions_low_ctr: highImpressionsLowCtr,
    positions_4_20: positionsFourToTwenty,
    positions_11_20: positionsElevenToTwenty,
    without_landing_page: withoutLandingPage,
    parts_queries: partsQueries.map((row) => ({ query: row.query, impressions: row.impressions, target_url: row.target_url, intent: row.target_intent })),
    repair_queries: repairQueries.map((row) => ({ query: row.query, impressions: row.impressions, target_url: row.target_url, intent: row.target_intent })),
    part_number_queries: partNumberQueries.map((row) => ({ query: row.query, part_number: row.part_number, impressions: row.impressions, target_url: row.target_url })),
    commercial_queries: commercialQueries.map((row) => ({ query: row.query, impressions: row.impressions, target_url: row.target_url, intent: row.target_intent })),
    thresholds: { high_impressions: highImpressionThreshold, low_ctr: lowCtrThreshold }
  };
}

/**
 * Wekelijks overzicht van verbeterkansen op basis van de werkelijke export.
 * Vergelijking met een vorige periode is alleen mogelijk wanneer er een eerdere
 * export bestaat; zonder die export blijft het delta-signaal NOT_MEASURED.
 */
export function buildWeeklyDigest(mapping = buildKeywordMapping(), options = {}) {
  const rows = mapping.rows;
  const baseline = loadKeywordBaseline();
  const cannibalization = detectCannibalization(mapping);
  const opportunities = getQueryOpportunities(mapping, options);
  const families = aggregateModelFamilies(mapping);

  const byIntent = new Map();
  for (const row of rows) {
    byIntent.set(row.target_intent, (byIntent.get(row.target_intent) || 0) + 1);
  }

  const measured = sumMetrics(rows);
  const priorityModels = baseline.priority_models || {};
  const coverage = [];
  const familyByName = new Map(families.map((family) => [family.model_family, family]));

  for (const tier of ['P1', 'P2', 'P3']) {
    for (const model of priorityModels[tier] || []) {
      const family = familyByName.get(model);
      const modelRows = rows.filter((row) => row.model_family === model || row.canonical_model === model);
      const pageUrls = [...new Set(modelRows.map((row) => row.model_page_url).filter(Boolean))];
      coverage.push({
        model,
        tier,
        query_count: modelRows.length,
        impressions: family ? family.impressions : sumMetrics(modelRows).impressions,
        clicks: family ? family.clicks : sumMetrics(modelRows).clicks,
        ctr: family ? family.ctr : sumMetrics(modelRows).ctr,
        average_position: family ? family.average_position : sumMetrics(modelRows).average_position,
        page_urls: pageUrls,
        page_coverage: family ? family.page_coverage : (pageUrls.length > 0 ? 'OWN_PAGE' : 'NO_PAGE'),
        target_url: pageUrls[0] || null,
        status: modelRows.length > 0 ? 'MEASURED_FAMILY' : 'NO_MEASURED_QUERY'
      });
    }
  }

  const previous = baseline.previous_measurement || null;
  const deltasAvailable = Boolean(previous && Number.isFinite(previous.impressions));

  return {
    generated_at: (options.now instanceof Date ? options.now : new Date()).toISOString(),
    property: mapping.property,
    measurement: mapping.measurement,
    totals: {
      baseline_impressions: mapping.measurement ? mapping.measurement.impressions : null,
      baseline_clicks: mapping.measurement ? mapping.measurement.clicks : null,
      baseline_ctr: mapping.measurement ? mapping.measurement.ctr : null,
      baseline_average_position: mapping.measurement ? mapping.measurement.average_position : null,
      observable_queries: mapping.measurement ? mapping.measurement.unique_queries_visible : null,
      visible_query_impressions: measured.impressions,
      visible_query_clicks: measured.clicks,
      visible_query_ctr: measured.ctr,
      visible_query_average_position: measured.average_position,
      classified_queries: rows.length,
      mapped_queries: rows.filter((row) => Boolean(row.target_url)).length,
      queries_without_target: rows.filter((row) => !row.target_url).length,
      mapped_models: new Set(rows.filter((row) => row.target_url).map((row) => row.canonical_model).filter(Boolean)).size,
      mapped_families: new Set(rows.filter((row) => row.target_url).map((row) => row.model_family).filter(Boolean)).size,
      family_rollups: families.length
    },
    per_query_metrics_available: rows.some((row) => Number.isFinite(row.impressions)),
    deltas_available: deltasAvailable,
    not_measured: [
      ...(deltasAvailable ? [] : ['nieuwe versus dalende zoekwoorden (geen eerdere export)']),
      'daadwerkelijke query/page-vertoningen (niet in de export)',
      'conversies en omzet per zoekwoord',
      'directe koopmogelijkheden per zoekwoord'
    ],
    intent_breakdown: [...byIntent.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([intent, count]) => ({ intent, label: INTENT_LABELS[intent] || intent, count })),
    families,
    opportunities,
    parts_catalog_queries: opportunities.parts_queries,
    commercial_queries: opportunities.commercial_queries,
    missing_buy_options: 'NOT_MEASURED',
    priority_model_coverage: coverage,
    cannibalization,
    recommendations: [
      'Werk per prioriteitsmodel de title, metabeschrijving en het antwoordblok bij op de gemeten zoekvraag; maak geen pagina per schrijfwijze.',
      'Houd MS 200, MS 200 T, MS 201, MS 201 T en MS 201 TC als afzonderlijke machines; familiecijfers zijn meetaggregaten, geen compatibiliteitsbewijs.',
      'Onderdeelnummer-vragen horen op de bestaande onderdeelpagina van dat nummer, niet op een modelpagina.',
      'Los zoekvragen zonder landingspagina op met bestaande pagina\'s of laat ze expliciet staan; geen doorway-pagina\'s.',
      'Werk per-zoekwoord metrieken bij met een nieuwe export; zonder export blijven delta\'s NOT_MEASURED.'
    ]
  };
}

export function describeBaselineMeasurement() {
  const baseline = loadKeywordBaseline();
  const measurement = baseline.measurement;
  if (!measurement) {
    return { status: 'NOT_MEASURED', property: baseline.property || null };
  }
  return {
    status: 'MEASURED_GSC',
    property: baseline.property,
    start: measurement.start,
    end: measurement.end,
    impressions: measurement.impressions,
    clicks: measurement.clicks,
    ctr: measurement.ctr,
    average_position: measurement.average_position,
    unique_queries_visible: measurement.unique_queries_visible,
    visible_query_impressions: measurement.visible_query_impressions ?? null,
    visible_query_clicks: measurement.visible_query_clicks ?? null
  };
}
