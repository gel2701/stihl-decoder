/**
 * Phase 104 — GSC Keyword Intelligence for STIHLDecoder.nl
 *
 * Bron van waarheid: `data/gsc/phase104_keyword_baseline.json`. Daarin staat de
 * bevestigde GSC-baseline (2–29 november 2026) plus de bevestigde zoekwoorden.
 * Per zoekwoord zijn geen losse vertoningen/klikken bekend; die worden dus nooit
 * verzonnen maar blijven `null` (NOT_MEASURED).
 *
 * Regels:
 * - Schrijfvarianten van hetzelfde model worden gegroepeerd; verschillende machines
 *   (MS 200 vs MS 200 T, MS 201 vs MS 201 T/TC) worden nooit samengevoegd.
 * - Zoekintentie bepaalt de bestemmingspagina; er worden geen aparte pagina's per
 *   schrijfwijze gemaakt en geen verborgen zoekwoorden of meta-keywords gebruikt.
 * - Metingen zonder bewijs blijven NOT_MEASURED, nooit 0.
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
  UNKNOWN: 'Onbekend'
});

// Volgorde is bewust: specifiekere intenties eerst, zodat "onderdelen tekening"
// niet als catalogus en "serienummer" niet als productiejaar wordt gelezen.
const INTENT_RULES_FULL = Object.freeze([
  { intent: SEARCH_INTENTS.SERIAL_NUMBER, pattern: /\b(serienummer|serie\s*nummer|serial(?:\s*number)?|serienr)\b/i },
  { intent: SEARCH_INTENTS.PARTS_DIAGRAM, pattern: /\b(tekening|exploded|parts\s*diagram|diagram|schema|schematic|tekeningen)\b/i },
  { intent: SEARCH_INTENTS.PART_NUMBER_LOOKUP, pattern: /\b(part\s*number|parts\s*lookup|onderdeelnummer|onderdeel\s*nummer|part\s*lookup|opzoeken|ketting)\b/i },
  { intent: SEARCH_INTENTS.PARTS_CATALOG, pattern: /\b(onderdelenlijst|onderdelen\s*catalogus|onderdelen|parts|catalogus|webshop)\b/i },
  { intent: SEARCH_INTENTS.REPAIR, pattern: /\b(repar|revisie|carburateur|carburetor|probleem|storing|defect)\b/i },
  { intent: SEARCH_INTENTS.MAINTENANCE, pattern: /\b(onderhoud|service|smeren|afstellen)\b/i },
  { intent: SEARCH_INTENTS.TECHNICAL_SPECIFICATIONS, pattern: /\b(specs|specificaties?|technische\s*daten|technical\s*data|gewicht|vermogen|cilinderinhoud|toerental|cc|kw)\b/i },
  { intent: SEARCH_INTENTS.PRODUCTION_YEAR, pattern: /\b(bouwjaar|productiejaar|jaar\s*van\s*bouw|production\s*year|generatie|revisiejaar)\b/i },
  { intent: SEARCH_INTENTS.TRANSACTIONAL, pattern: /\b(kopen|bestellen|bestel|prijs|te\s*koop|in\s*winkelwagen)\b/i },
  { intent: SEARCH_INTENTS.COMMERCIAL, pattern: /\b(aanbieding|goedkoop|korting|deal|shop)\b/i }
]);

const MODEL_TOKEN_PATTERN = /\b(ms|br|fs|bg|bga|fse|ts|hs|ht|km|sp|sr|re|se|rb|fr|bt)\s*-?\s*(\d{2,3})\s*-?\s*([a-z]{1,2})?\b/;

// Intensies waarbij de onderdelenpagina (en niet de modelpagina) het antwoord is.
const PARTS_TARGET_INTENTS = Object.freeze([
  SEARCH_INTENTS.PARTS_CATALOG,
  SEARCH_INTENTS.PARTS_DIAGRAM,
  SEARCH_INTENTS.PART_NUMBER_LOOKUP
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
      model_registry: Array.isArray(parsed.model_registry) ? parsed.model_registry : []
    };
  } catch {
    baselineCache = {
      schema_version: '1.0.0',
      phase: '104',
      property: 'sc-domain:stihldecoder.nl',
      source: 'NOT_MEASURED',
      measurement: null,
      priority_models: { P1: [], P2: [], P3: [] },
      model_registry: [],
      queries: []
    };
  }
  return baselineCache;
}

export function resetKeywordBaselineCache() {
  baselineCache = null;
}

export function extractModelToken(query) {
  const normalized = normalizeQueryKey(query);
  const match = MODEL_TOKEN_PATTERN.exec(normalized);
  if (!match) return null;
  const family = match[1].toUpperCase();
  const number = match[2];
  const variant = match[3] ? match[3].toUpperCase() : null;
  return {
    family,
    number,
    variant,
    baseModel: `${family} ${number}`,
    model: variant ? `${family} ${number} ${variant}` : `${family} ${number}`
  };
}

export function classifySearchIntent(query) {
  const normalized = normalizeQueryKey(query);
  if (!normalized) {
    return { intent: SEARCH_INTENTS.UNKNOWN, confidence: 'LOW', signals: ['EMPTY_QUERY'] };
  }

  const signals = [];
  for (const rule of INTENT_RULES_FULL) {
    if (rule.pattern.test(normalized)) {
      signals.push(rule.intent);
    }
  }

  const modelToken = extractModelToken(query);
  if (signals.length === 0) {
    if (modelToken) {
      return {
        intent: SEARCH_INTENTS.MODEL_IDENTIFICATION,
        confidence: 'MEDIUM',
        signals: ['MODEL_TOKEN'],
        modelToken
      };
    }
    const hasStihl = /\bstihl\b/i.test(query);
    return {
      intent: hasStihl ? SEARCH_INTENTS.MODEL_IDENTIFICATION : SEARCH_INTENTS.UNKNOWN,
      confidence: hasStihl ? 'LOW' : 'LOW',
      signals: hasStihl ? ['BRAND_ONLY'] : [],
      modelToken
    };
  }

  // Meerdere intenties: de eerste regel in INTENT_RULES_FULL wint, maar de
  // zekerheid zakt wanneer er meer dan één intentie-signaal is.
  const intent = signals[0];
  const confidence = signals.length === 1 ? 'HIGH' : 'MEDIUM';
  return { intent, confidence, signals, modelToken };
}

export function resolveCanonicalModel(query, baseline = loadKeywordBaseline()) {
  const token = extractModelToken(query);
  if (!token) return null;

  const registry = baseline.model_registry || [];
  const exact = registry.find((entry) => {
    const entryVariant = entry.variant || null;
    return entry.model === token.model && entryVariant === token.variant;
  });
  if (exact) {
    return { ...exact, resolution: 'EXACT_MODEL_AND_VARIANT' };
  }

  if (token.variant === null) {
    const baseEntry = registry.find((entry) => entry.model === token.baseModel);
    if (baseEntry) {
      return { ...baseEntry, resolution: 'BASE_MODEL' };
    }
  }

  // Geen basis model gevonden: het variantmodel wordt niet met het basismodel
  // samengevoegd, want dat zijn verschillende machines.
  return {
    model: token.model,
    category: null,
    variant: token.variant,
    resolution: 'UNKNOWN_MODEL_IN_REGISTRY'
  };
}

export function buildModelTargetUrl(modelEntry) {
  if (!modelEntry || !modelEntry.model) return null;
  const slug = modelEntry.model.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const category = modelEntry.category;
  if (!category) return null;
  return `/${category}/${slug}/`;
}

export function buildModelPartsTargetUrl(modelEntry) {
  const modelUrl = buildModelTargetUrl(modelEntry);
  return modelUrl ? `${modelUrl}onderdelen/` : null;
}

/**
 * Bouwt de volledige keywordmapping met de verplichte velden. Per zoekwoord worden
 * geen losse GSC-metrieken verzonnen: die zijn `null` (NOT_MEASURED) tenzij de
 * baseline ze werkelijk bevat.
 */
export function buildKeywordMapping(baseline = loadKeywordBaseline()) {
  const measurement = baseline.measurement || null;
  const rows = (baseline.queries || []).map((entry) => {
    const classification = classifySearchIntent(entry.query);
    const modelEntry = entry.model
      ? (baseline.model_registry || []).find((registered) => registered.model === entry.model) || null
      : resolveCanonicalModel(entry.query, baseline);
    const intent = entry.search_intent || classification.intent;
    // Onderdelengerelateerde intenties wijzen altijd naar de bestaande onderdelenpagina,
    // zodat de linktekst en de bestemming altijd overeenkomen.
    const targetUrl = entry.target
      || (PARTS_TARGET_INTENTS.includes(intent) && modelEntry ? buildModelPartsTargetUrl(modelEntry) : null)
      || (modelEntry ? buildModelTargetUrl(modelEntry) : null);

    return {
      query: entry.query,
      query_key: normalizeQueryKey(entry.query),
      canonical_model: modelEntry ? modelEntry.model : entry.model || null,
      model_variant: entry.variant || (modelEntry ? modelEntry.variant : null) || null,
      target_url: targetUrl,
      target_intent: intent,
      intent_label: INTENT_LABELS[intent] || INTENT_LABELS.UNKNOWN,
      intent_confidence: classification.confidence,
      intent_signals: classification.signals,
      language_signal: entry.language_signal || 'NL',
      impressions: Number.isFinite(entry.impressions) ? entry.impressions : null,
      clicks: Number.isFinite(entry.clicks) ? entry.clicks : null,
      ctr: Number.isFinite(entry.ctr) ? entry.ctr : null,
      average_position: Number.isFinite(entry.average_position) ? entry.average_position : null,
      measurement_start: measurement ? measurement.start : null,
      measurement_end: measurement ? measurement.end : null,
      priority: entry.priority || null,
      source: entry.source || baseline.source || 'MEASURED_GSC',
      implementation_status: targetUrl ? 'WIRED_TO_EXISTING_PAGE' : 'NEEDS_TARGET'
    };
  });

  return {
    schema_version: '1.0.0',
    phase: '104',
    property: baseline.property || null,
    measurement,
    rows
  };
}

/**
 * Detecteert keyword cannibalization.
 *
 * Cannibalization is hier: dezelfde genormaliseerde zoekvraag die naar meer dan één
 * doel-URL wijst, of hetzelfde model binnen dezelfde zoekintentie dat naar meer dan
 * één doel-URL wijst. Een modelpagina plus de bijbehorende onderdelenpagina is
 * bewust geen cannibalization: dat zijn twee intenties met twee eigen pagina's.
 */
export function detectCannibalization(mapping = buildKeywordMapping()) {
  const byQuery = new Map();
  const byModelIntent = new Map();

  for (const row of mapping.rows) {
    if (!row.target_url) continue;
    if (!byQuery.has(row.query_key)) byQuery.set(row.query_key, new Set());
    byQuery.get(row.query_key).add(row.target_url);

    if (row.canonical_model) {
      const groupKey = `${row.canonical_model}::${row.target_intent}`;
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
    query_conflicts: queryConflicts,
    model_conflicts: modelConflicts,
    cannibalization_detected: queryConflicts.length > 0 || modelConflicts.length > 0
  };
}

export function getMeasuredQueriesForModel(modelName) {
  if (!modelName) return [];
  const baseline = loadKeywordBaseline();
  const rows = buildKeywordMapping(baseline).rows;
  return rows.filter((row) => row.canonical_model === modelName);
}

export function getSearchIntentSignalsForModel(modelName) {
  const rows = getMeasuredQueriesForModel(modelName);
  if (rows.length === 0) {
    return {
      model: modelName,
      queries: [],
      intents: [],
      primaryIntent: null,
      status: 'NOT_MEASURED'
    };
  }

  const intentCounts = new Map();
  for (const row of rows) {
    intentCounts.set(row.target_intent, (intentCounts.get(row.target_intent) || 0) + 1);
  }
  const intents = [...intentCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([intent, count]) => ({ intent, label: INTENT_LABELS[intent] || intent, count }));

  return {
    model: modelName,
    queries: rows,
    intents,
    primaryIntent: intents[0] ? intents[0].intent : null,
    status: 'MEASURED_GSC'
  };
}

/**
 * Wekelijks overzicht van verbeterkansen. Alleen wat aantoonbaar uit de baseline
 * volgt; per-zoekwoord vertoningen, CTR en posities zijn NOT_MEASURED zolang de
 * GSC-export die niet per zoekwoord levert.
 */
export function buildWeeklyDigest(mapping = buildKeywordMapping(), options = {}) {
  const rows = mapping.rows;
  const baseline = loadKeywordBaseline();
  const cannibalization = detectCannibalization(mapping);

  const byIntent = new Map();
  for (const row of rows) {
    byIntent.set(row.target_intent, (byIntent.get(row.target_intent) || 0) + 1);
  }

  const commercialRows = rows.filter((row) => row.target_intent === SEARCH_INTENTS.COMMERCIAL
    || row.target_intent === SEARCH_INTENTS.TRANSACTIONAL);
  const partsRows = rows.filter((row) => row.target_intent === SEARCH_INTENTS.PARTS_CATALOG
    || row.target_intent === SEARCH_INTENTS.PARTS_DIAGRAM
    || row.target_intent === SEARCH_INTENTS.PART_NUMBER_LOOKUP);

  const priorityModels = baseline.priority_models || {};
  const coverage = [];
  for (const tier of ['P1', 'P2', 'P3']) {
    for (const model of priorityModels[tier] || []) {
      const modelRows = rows.filter((row) => row.canonical_model === model);
      coverage.push({
        model,
        tier,
        query_count: modelRows.length,
        target_url: modelRows.find((row) => row.target_url)?.target_url || null,
        status: modelRows.length > 0 ? 'MAPPED_TO_EXISTING_PAGE' : 'NO_MEASURED_QUERY'
      });
    }
  }

  const perQueryMetricsAvailable = rows.some((row) => Number.isFinite(row.impressions));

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
      mapped_queries: rows.length,
      mapped_models: new Set(rows.map((row) => row.canonical_model).filter(Boolean)).size
    },
    per_query_metrics_available: perQueryMetricsAvailable,
    not_measured: perQueryMetricsAvailable
      ? []
      : ['per-zoekwoord vertoningen', 'per-zoekwoord klikken', 'per-zoekwoord CTR', 'per-zoekwoord gemiddelde positie', 'zoekwoorden op positie 11–20', 'nieuwe versus dalende zoekwoorden'],
    intent_breakdown: [...byIntent.entries()].map(([intent, count]) => ({
      intent,
      label: INTENT_LABELS[intent] || intent,
      count
    })),
    parts_catalog_queries: partsRows.map((row) => ({ query: row.query, target_url: row.target_url })),
    commercial_queries: commercialRows.map((row) => ({ query: row.query, target_url: row.target_url })),
    missing_buy_options: 'NOT_MEASURED',
    priority_model_coverage: coverage,
    cannibalization,
    recommendations: [
      'Gebruik de bestaande modelpagina en onderdelenpagina voor schrijfvarianten; maak geen aparte pagina per spelling.',
      'Houd MS 200, MS 200 T, MS 201, MS 201 T en MS 201 TC als afzonderlijke machines; voeg varianten niet samen.',
      'Modelpagina en onderdelenpagina blijven twee intentionele doelen; alleen botsingen binnen dezelfde zoekintentie gelden als cannibalization.',
      'Werk per-zoekwoord metrieken bij zodra de GSC-export die per zoekwoord levert; tot die tijd blijven ze NOT_MEASURED.'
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
    unique_queries_visible: measurement.unique_queries_visible
  };
}
