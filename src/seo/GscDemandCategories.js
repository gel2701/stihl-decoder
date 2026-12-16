/**
 * src/seo/GscDemandCategories.js
 *
 * Phase 120 — separate measured GSC demand into three explicit categories:
 *
 *   A — exact canonical STIHL part-number demand. Strongest commercial signal.
 *   B — a named STIHL model plus a concrete part type (luchtfilter, carburateur,
 *       oliepomp, trekstarter, ketting, ...). Linked only to uncovered parts of
 *       that machine family whose canonical part name is that product type.
 *   C — general model demand (model name, "onderdelen", parts diagram, etc.).
 *       Kept at family level. Its impressions/clicks are NEVER attributed to
 *       each individual screw, ring or other part of the family.
 *
 * The original GSC export is read-only; every output keeps the measured row
 * values unchanged and labels any missing per-part metric as null.
 */

import { PartNormalizer } from '../parts/PartNormalizer.js';
import { parseModelName } from './KeywordIntelligence.js';
import {
  buildFamilyAliasIndex,
  familyMatchesForCanonicalId,
  normalizeFamilyName,
  normalizePartKey
} from './GscPriority.js';
import {
  detectPartTypes,
  partMatchesPartType,
  partTypeLabel,
  normalizePartTypeText
} from './PartTypeLexicon.js';

export const GSC_DEMAND_CATEGORIES_SCHEMA = 'phase120-gsc-demand-categories-v1';
export const COMMERCIAL_WORKSTOCK_SCHEMA = 'phase120-commercial-workstock-v1';

export const CATEGORY_LABELS = Object.freeze({
  A: 'A — Exacte onderdeelnummervraag',
  B: 'B — Concrete onderdeelintentie (model + onderdeeltype)',
  C: 'C — Algemene modelvraag (alleen familiecontext)'
});

export const WORKSTOCK_LIMIT = 250;

export const WORKSTOCK_WEIGHTS = Object.freeze({
  category_priority: Object.freeze({ A: 40, B: 25, C: 5 }),
  direct_demand: 25,
  first_party_signals: 20,
  missing_buy_link: 10,
  technical_info: 5
});

const clean = value => (typeof value === 'string' ? value.trim() : '');
const finiteNumber = value => typeof value === 'number' && Number.isFinite(value);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round2 = value => Math.round(value * 100) / 100;

function validMeasuredRow(row, baselineSource) {
  if (!row || typeof row !== 'object') return false;
  const source = clean(row.source || baselineSource);
  if (source !== 'GSC_EXPORT') return false;
  if (!clean(row.query)) return false;
  return finiteNumber(row.impressions) && finiteNumber(row.clicks) && row.impressions >= 0 && row.clicks >= 0;
}

function aggregateRows(rows) {
  let impressions = 0;
  let clicks = 0;
  let weightedPosition = 0;
  let positionWeight = 0;
  const queryKeys = new Set();
  for (const row of rows) {
    impressions += row.impressions;
    clicks += row.clicks;
    queryKeys.add(String(row.query));
    if (finiteNumber(row.average_position) && row.average_position > 0) {
      const weight = row.impressions > 0 ? row.impressions : 1;
      weightedPosition += row.average_position * weight;
      positionWeight += weight;
    }
  }
  return {
    query_rows: rows.length,
    unique_queries: queryKeys.size,
    impressions,
    clicks,
    average_position: positionWeight > 0 ? weightedPosition / positionWeight : null,
    queries: [...queryKeys].sort()
  };
}

function rowsKey(row, index) {
  return `${index}:${String(row.query).toLowerCase()}|${row.part_number || ''}|${row.model_family || ''}`;
}

export function extractCanonicalPartNumbersFromText(text) {
  const value = String(text || '');
  const found = new Set();
  for (const match of value.matchAll(/\b(\d{4})[\s.-]?(\d{3})[\s.-]?(\d{4})\b/g)) {
    const part = normalizePartKey(`${match[1]}${match[2]}${match[3]}`);
    if (part) found.add(part);
  }
  for (const match of value.matchAll(/\b(\d{11})\b/g)) {
    const part = normalizePartKey(match[1]);
    if (part) found.add(part);
  }
  return [...found];
}

function familyDisplayModelNames(familyModels, family) {
  return [...(familyModels.get(family) || [])].sort();
}

function buildFitmentContext({ baseline, databaseModels, fitments, catalogParts }) {
  const aliasIndex = buildFamilyAliasIndex(baseline, databaseModels);
  const catalogByPart = new Map();
  for (const part of Array.isArray(catalogParts) ? catalogParts : []) {
    const key = normalizePartKey(part?.part_number);
    if (key) catalogByPart.set(key, part);
  }

  const familyModels = new Map();
  const addModel = (family, name) => {
    const fam = normalizeFamilyName(family);
    const modelName = clean(name);
    if (!fam || !modelName) return;
    if (!familyModels.has(fam)) familyModels.set(fam, new Set());
    familyModels.get(fam).add(modelName);
  };
  for (const model of Array.isArray(databaseModels) ? databaseModels : []) {
    const parsed = parseModelName(model?.model_name || '');
    if (parsed?.family) addModel(parsed.family, model.model_name);
  }
  for (const family of baseline?.model_families || []) {
    for (const page of family.pages || []) addModel(family.family, page.model);
  }

  const knownFamilies = new Set();
  for (const families of aliasIndex.values()) for (const family of families) knownFamilies.add(family);

  const partInfo = new Map();
  const familyParts = new Map();
  for (const fitment of Array.isArray(fitments) ? fitments : []) {
    const part = normalizePartKey(fitment?.part_number);
    if (!part || !catalogByPart.has(part)) continue;
    if (!partInfo.has(part)) {
      partInfo.set(part, {
        sections: new Set(),
        hasResolvedSection: false,
        diagramPositions: new Set(),
        sources: new Set(),
        families: new Set()
      });
    }
    const info = partInfo.get(part);
    const section = clean(fitment.section_name || fitment.section_key);
    const unresolved = !section || /unresolved/i.test(section) || /^general_unresolved$/i.test(section);
    if (section) info.sections.add(section);
    if (!unresolved) info.hasResolvedSection = true;
    if (clean(fitment.diagram_position)) info.diagramPositions.add(clean(fitment.diagram_position));
    if (clean(fitment.source_id)) info.sources.add(clean(fitment.source_id));

    const canonicalId = clean(fitment.canonical_model_id).toLowerCase();
    const familiesForRow = new Set(aliasIndex.get(canonicalId) || []);
    if (familiesForRow.size === 0) {
      // Fitments can use safe variant ids (ms_261_c, fs_261_0). Reuse the
      // existing alias helper against the complete known family index.
      for (const family of familyMatchesForCanonicalId(canonicalId, knownFamilies, aliasIndex)) familiesForRow.add(family);
    }
    for (const family of familiesForRow) {
      info.families.add(family);
      if (!familyParts.has(family)) familyParts.set(family, new Set());
      familyParts.get(family).add(part);
    }
  }
  return { aliasIndex, catalogByPart, familyModels, partInfo, familyParts };
}

function partTextFor(catalogEntry) {
  return [
    catalogEntry?.part_name_normalized,
    catalogEntry?.part_name,
    catalogEntry?.part_name_de
  ].filter(Boolean).join(' | ');
}

function partCategoryFor(part, catalogEntry, info) {
  const types = detectPartTypes(partTextFor(catalogEntry));
  if (types.length > 0) return partTypeLabel(types[0]);
  if (info?.hasResolvedSection) {
    const resolved = [...info.sections].filter(section => !/unresolved/i.test(section)).sort((a, b) => a.localeCompare(b));
    if (resolved.length > 0) return resolved[0];
  }
  return 'OVERIG';
}

function technicalInfoFor(part, catalogEntry, info) {
  const partName = clean(catalogEntry?.part_name_normalized || catalogEntry?.part_name);
  const germanName = clean(catalogEntry?.part_name_de);
  const sourceCount = Math.max(
    Number(catalogEntry?.source_count) || 0,
    Array.isArray(catalogEntry?.sources) ? catalogEntry.sources.length : 0,
    info?.sources?.size || 0
  );
  const checks = {
    has_name: partName.length >= 2,
    has_german_name: germanName.length >= 2,
    has_multiple_sources: sourceCount >= 2,
    has_resolved_section: Boolean(info?.hasResolvedSection),
    has_diagram_or_context: (info?.diagramPositions?.size || 0) > 0 || (info?.sections?.size || 0) >= 2
  };
  return {
    ...checks,
    source_count: sourceCount,
    score: Object.values(checks).filter(Boolean).length
  };
}

function normalizeFirstPartyPartSignals(rows) {
  const map = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const part = normalizePartKey(row?.part_number);
    if (!part) continue;
    const existing = map.get(part) || {
      part_clicks: 0,
      direct_product_clicks: 0,
      search_link_clicks: 0,
      ebay_clicks: 0,
      other_clicks: 0,
      last_click_at: null,
      destination_search_term_clicks: 0,
      destination_search_terms: [],
      site_search_events: 0
    };
    existing.part_clicks += Number(row?.clicks) || 0;
    existing.direct_product_clicks += Number(row?.direct_product_clicks) || 0;
    existing.search_link_clicks += Number(row?.search_link_clicks) || 0;
    existing.ebay_clicks += Number(row?.ebay_clicks) || 0;
    existing.other_clicks += Number(row?.other_clicks) || 0;
    if (row?.last_click_at && (!existing.last_click_at || row.last_click_at > existing.last_click_at)) {
      existing.last_click_at = row.last_click_at;
    }
    map.set(part, existing);
  }
  return map;
}

function addDestinationSearchSignals(map, terms) {
  for (const item of Array.isArray(terms) ? terms : []) {
    const clicks = Number(item?.clicks) || 0;
    if (clicks <= 0) continue;
    const partNumbers = new Set([
      ...(Array.isArray(item?.part_numbers) ? item.part_numbers : []),
      ...extractCanonicalPartNumbersFromText(item?.term || '')
    ].map(normalizePartKey).filter(Boolean));
    for (const part of partNumbers) {
      if (!map.has(part)) map.set(part, {
        part_clicks: 0,
        direct_product_clicks: 0,
        search_link_clicks: 0,
        ebay_clicks: 0,
        other_clicks: 0,
        last_click_at: null,
        destination_search_term_clicks: 0,
        destination_search_terms: [],
        site_search_events: 0
      });
      const entry = map.get(part);
      entry.destination_search_term_clicks += clicks;
      if (item.term) entry.destination_search_terms.push({ term: item.term, clicks });
    }
  }
}

function addOnSiteSearchSignals(map, intents) {
  for (const item of Array.isArray(intents) ? intents : []) {
    const events = Number(item?.events ?? item?.searches ?? 0);
    if (events <= 0) continue;
    const partNumbers = new Set((Array.isArray(item?.matched_part_numbers) ? item.matched_part_numbers : []).map(normalizePartKey).filter(Boolean));
    for (const part of partNumbers) {
      if (!map.has(part)) map.set(part, {
        part_clicks: 0,
        direct_product_clicks: 0,
        search_link_clicks: 0,
        ebay_clicks: 0,
        other_clicks: 0,
        last_click_at: null,
        destination_search_term_clicks: 0,
        destination_search_terms: [],
        site_search_events: 0
      });
      map.get(part).site_search_events += events;
    }
  }
}

function candidateSummaryFor(part, existingCandidates, ebayReferences) {
  const rows = (existingCandidates.get(part) || []).map(row => ({
    source: row.source || 'EVIDENCE_ARCHIVE',
    asin: row.asin || null,
    marketplace: row.marketplace || null,
    status: row.status || null,
    reasons: Array.isArray(row.reasons) ? row.reasons.slice(0, 6) : [],
    observation_date: row.observation_date || null
  }));
  const ebay = ebayReferences.get(part) || null;
  if (ebay && ebay.offers_count > 0) {
    rows.push({
      source: 'EBAY_ACTIVE_INFORMATION_ONLY',
      role: 'IDENTITY_SUPPORT_ONLY_NOT_AMAZON_ASIN_PROOF',
      offers_count: ebay.offers_count,
      marketplaces: ebay.marketplaces || [],
      brands: ebay.brands || [],
      mpns: ebay.mpns || [],
      gtins: ebay.gtins || []
    });
  }
  return rows;
}

function missingEvidenceFor(part, existingCandidates, ebayReferences) {
  const rows = existingCandidates.get(part) || [];
  const missing = new Set();
  for (const row of rows) {
    for (const reason of Array.isArray(row.reasons) ? row.reasons : []) {
      if (reason) missing.add(String(reason).split(':')[0]);
    }
  }
  if (rows.length === 0) {
    missing.add('NO_EVALUATED_AMAZON_CANDIDATE_IN_AVAILABLE_SOURCES');
  }
  if (![...missing].some(reason => /SOURCE_UNAVAILABLE|NO_EVALUATED|AUTHORIZED/.test(reason))) {
    missing.add('NO_AUTHORIZED_AMAZON_LISTING_CAPTURE');
  }
  const ebay = ebayReferences.get(part);
  if (ebay && ebay.offers_count > 0) {
    missing.add('EBAY_DATA_DOES_NOT_PROVE_AMAZON_ASIN');
  }
  return [...missing];
}

function nextActionFor(part, displayPart, existingCandidates, ebayReferences) {
  const rows = existingCandidates.get(part) || [];
  if (rows.length > 0) {
    const first = rows[0];
    const reasons = Array.isArray(first.reasons) && first.reasons.length > 0 ? first.reasons.join('; ') : 'ontbrekend bewijs';
    return `Vul het ontbrekende bewijs voor bestaande kandidaat ${first.asin || 'zonder ASIN'} (${first.marketplace || 'marktplaats onbekend'}) aan: ${reasons}. Gebruik uitsluitend een geautoriseerde bron en activeer pas na Route A/B en Two-Gate.`;
  }
  const ebay = ebayReferences.get(part);
  if (ebay && ebay.offers_count > 0) {
    return `Gebruik de bestaande eBay-identiteit (${ebay.brands?.join(', ') || 'merk onbekend'}; MPN/GTIN indien vastgelegd) alleen als productidentiteitsondersteuning en verzamel via een geautoriseerde bron een Amazon.nl- of Amazon.de-vermelding voor ${displayPart}; leg titel, merk, producttype, ASIN en levering met datum vast.`;
  }
  return `Verzamel via een geautoriseerde bron (SiteStripe, Creators API of leveranciersfeed) een Amazon.nl- of Amazon.de-vermelding voor exact onderdeelnummer ${displayPart}; leg titel, merk, producttype, ASIN en levering NL/DE met datum vast.`;
}

/**
 * Build both the GSC A/B/C document and the commercial workstock (max 250).
 *
 * @param {Object} input
 */
export function buildSearchDemandAnalysis(input = {}) {
  const {
    baseline,
    mappingRows = [],
    databaseModels = [],
    catalogParts = [],
    fitments = [],
    buyablePartNumbers = [],
    firstPartyPartSignals = [],
    destinationSearchTerms = [],
    onSiteSearchIntents = [],
    existingCandidates = [],
    ebayReferences = [],
    limit = WORKSTOCK_LIMIT,
    generatedAt = new Date().toISOString(),
    snapshotMeta = {},
    workstockLimit = WORKSTOCK_LIMIT
  } = input;

  const baselineSource = clean(baseline?.source);
  const gscAvailable = baselineSource === 'GSC_EXPORT';
  const measuredRows = [];
  let skippedUnmeasured = 0;
  let skippedUnmapped = 0;
  for (let index = 0; index < (Array.isArray(mappingRows) ? mappingRows.length : 0); index += 1) {
    const row = mappingRows[index];
    if (!validMeasuredRow(row, baselineSource)) {
      skippedUnmeasured += 1;
      continue;
    }
    measuredRows.push({ ...row, _index: index });
  }

  const fitmentContext = buildFitmentContext({ baseline, databaseModels, fitments, catalogParts });
  const { catalogByPart, familyModels, partInfo, familyParts } = fitmentContext;
  const buyable = new Set();
  for (const raw of Array.isArray(buyablePartNumbers) ? buyablePartNumbers : []) {
    const part = normalizePartKey(raw);
    if (part) buyable.add(part);
  }

  const existingByPart = new Map();
  for (const row of Array.isArray(existingCandidates) ? existingCandidates : []) {
    const part = normalizePartKey(row?.part_number);
    if (!part) continue;
    if (!existingByPart.has(part)) existingByPart.set(part, []);
    existingByPart.get(part).push(row);
  }
  const ebayByPart = new Map();
  for (const row of Array.isArray(ebayReferences) ? ebayReferences : []) {
    const part = normalizePartKey(row?.part_number);
    if (part) ebayByPart.set(part, row);
  }

  const queryClassification = [];
  const aRowsByPart = new Map();
  const bRowsByPart = new Map();
  const cRowsByFamily = new Map();
  const bMatchedPartsByRow = [];
  const exactWithoutCatalog = [];
  let unlinkedGenericRows = 0;

  for (const row of measuredRows) {
    const query = String(row.query);
    const base = {
      row_index: row._index,
      query,
      impressions: row.impressions,
      clicks: row.clicks,
      average_position: finiteNumber(row.average_position) ? row.average_position : null,
      model_family: normalizeFamilyName(row.model_family),
      source: 'GSC_EXPORT',
      measurement_start: clean(row.measurement_start) || null,
      measurement_end: clean(row.measurement_end) || null
    };
    const exactPart = normalizePartKey(row.part_number);
    if (exactPart) {
      if (!catalogByPart.has(exactPart)) {
        exactWithoutCatalog.push(exactPart);
        queryClassification.push({ ...base, category: 'A_NOT_IN_CATALOG', part_number: exactPart, part_types: [], matched_part_numbers: [] });
        continue;
      }
      if (!aRowsByPart.has(exactPart)) aRowsByPart.set(exactPart, []);
      aRowsByPart.get(exactPart).push(row);
      queryClassification.push({ ...base, category: 'A', part_number: exactPart, part_types: [], matched_part_numbers: [exactPart] });
      continue;
    }

    const family = normalizeFamilyName(row.model_family);
    const partTypes = detectPartTypes(query);
    if (family && partTypes.length > 0) {
      const familySet = familyParts.get(family) || new Set();
      const matched = [];
      for (const part of familySet) {
        const entry = catalogByPart.get(part);
        const text = partTextFor(entry);
        if (partTypes.some(type => partMatchesPartType(text, type))) matched.push(part);
      }
      matched.sort();
      for (const part of matched) {
        if (!bRowsByPart.has(part)) bRowsByPart.set(part, []);
        bRowsByPart.get(part).push(row);
      }
      bMatchedPartsByRow.push({ query, model_family: family, part_types: partTypes, matched_part_numbers: matched });
      queryClassification.push({ ...base, category: 'B', part_number: null, part_types: partTypes, matched_part_numbers: matched });
      continue;
    }

    if (family) {
      if (!cRowsByFamily.has(family)) cRowsByFamily.set(family, []);
      cRowsByFamily.get(family).push(row);
      queryClassification.push({ ...base, category: 'C', part_number: null, part_types: partTypes, matched_part_numbers: [] });
      continue;
    }

    if (!clean(row.target_url) && !family && !exactPart) skippedUnmapped += 1;
    unlinkedGenericRows += 1;
    queryClassification.push({ ...base, category: 'UNLINKED', part_number: null, part_types: partTypes, matched_part_numbers: [] });
  }

  const cFamilyStats = new Map();
  for (const [family, rows] of cRowsByFamily.entries()) {
    cFamilyStats.set(family, { family, ...aggregateRows(rows) });
  }
  const cParts = new Map(); // part -> primary context
  for (const [family, stat] of cFamilyStats.entries()) {
    for (const part of familyParts.get(family) || []) {
      if (buyable.has(part)) continue;
      if (aRowsByPart.has(part) || bRowsByPart.has(part)) continue;
      if (!catalogByPart.has(part)) continue;
      if (!cParts.has(part)) cParts.set(part, []);
      cParts.get(part).push(stat);
    }
  }

  const aParts = new Map();
  for (const [part, rows] of aRowsByPart.entries()) {
    if (buyable.has(part)) continue;
    aParts.set(part, rows);
  }
  const bParts = new Map();
  for (const [part, rows] of bRowsByPart.entries()) {
    if (buyable.has(part)) continue;
    bParts.set(part, rows);
  }

  const allAssignedParts = new Map();
  for (const [part, rows] of aRowsByPart.entries()) allAssignedParts.set(part, 'A');
  for (const [part] of bRowsByPart.entries()) if (!allAssignedParts.has(part)) allAssignedParts.set(part, 'B');
  for (const [part] of cParts.entries()) if (!allAssignedParts.has(part)) allAssignedParts.set(part, 'C');

  const categorySummary = {
    A: {
      label: CATEGORY_LABELS.A,
      query_rows: queryClassification.filter(row => row.category === 'A').reduce((sum, row) => sum + 1, 0),
      ...aggregateRows(measuredRows.filter(row => aRowsByPart.has(normalizePartKey(row.part_number)))),
      parts_total: [...aRowsByPart.keys()].filter(part => catalogByPart.has(part)).length,
      parts_without_buy_link: aParts.size,
      parts_with_buy_link: [...aRowsByPart.keys()].filter(part => catalogByPart.has(part) && buyable.has(part)).length
    },
    B: {
      label: CATEGORY_LABELS.B,
      query_rows: queryClassification.filter(row => row.category === 'B').reduce((sum, row) => sum + 1, 0),
      ...aggregateRows(measuredRows.filter(row => {
        const family = normalizeFamilyName(row.model_family);
        return !normalizePartKey(row.part_number) && family && detectPartTypes(String(row.query)).length > 0;
      })),
      matched_parts_total: bRowsByPart.size,
      parts_without_buy_link: bParts.size,
      parts_with_buy_link: [...bRowsByPart.keys()].filter(part => buyable.has(part)).length,
      queries: queryClassification.filter(row => row.category === 'B').map(row => ({
        query: row.query,
        model_family: row.model_family,
        part_types: row.part_types,
        impressions: row.impressions,
        clicks: row.clicks,
        matched_part_numbers: row.matched_part_numbers
      }))
    },
    C: {
      label: CATEGORY_LABELS.C,
      query_rows: queryClassification.filter(row => row.category === 'C').reduce((sum, row) => sum + 1, 0),
      ...aggregateRows(measuredRows.filter(row => {
        const family = normalizeFamilyName(row.model_family);
        return !normalizePartKey(row.part_number) && family && detectPartTypes(String(row.query)).length === 0;
      })),
      model_families: cFamilyStats.size,
      parts_without_buy_link: cParts.size,
      attribution: 'FAMILY_LEVEL_ONLY_NOT_PER_PART',
      note: 'C-vertoningen en -klikken worden nooit aan ieder afzonderlijk onderdeel toegerekend; alleen gemeten familiecontext.'
    },
    A_EXACT_NOT_IN_CATALOG: {
      query_rows: queryClassification.filter(row => row.category === 'A_NOT_IN_CATALOG').reduce((sum, row) => sum + 1, 0),
      part_numbers: [...new Set(exactWithoutCatalog)].sort(),
      note: 'Exacte nummervragen zonder canoniek onderdeel in de 18.480-onderdelencatalogus; niet aan onderdelen gekoppeld.'
    },
    UNLINKED: {
      query_rows: unlinkedGenericRows,
      ...aggregateRows(measuredRows.filter(row => {
        const family = normalizeFamilyName(row.model_family);
        return !normalizePartKey(row.part_number) && !family;
      })),
      note: 'Algemene of informatieve vragen zonder exact onderdeelnummer of gekoppelde modelfamilie; niet aan onderdelen toegerekend.'
    }
  };

  const signalMap = normalizeFirstPartyPartSignals(firstPartyPartSignals);
  addDestinationSearchSignals(signalMap, destinationSearchTerms);
  addOnSiteSearchSignals(signalMap, onSiteSearchIntents);

  const workstockRows = [];
  const candidateRecords = [];
  for (const [part, category] of allAssignedParts.entries()) {
    const entry = catalogByPart.get(part);
    if (!entry) continue;
    const isUncovered = !buyable.has(part);
    if (!isUncovered) continue;
    const displayPart = entry.part_number_display || PartNormalizer.formatPartNumber(part);
    let directRows = [];
    if (category === 'A') directRows = aRowsByPart.get(part) || [];
    else if (category === 'B') directRows = bRowsByPart.get(part) || [];
    const directMetrics = directRows.length > 0 ? aggregateRows(directRows) : null;
    const contexts = category === 'C'
      ? (cParts.get(part) || []).slice().sort((a, b) => (b.impressions - a.impressions) || a.family.localeCompare(b.family))
      : [];
    const info = partInfo.get(part);
    const technical = technicalInfoFor(part, entry, info);
    const recognizedPartTypes = detectPartTypes(partTextFor(entry));
    const models = modelsForPart(part, category, cParts.get(part), info, familyModels);
    const familyContext = contexts.length > 0 ? {
      model_family: contexts[0].family,
      query_rows: contexts[0].query_rows,
      impressions: contexts[0].impressions,
      clicks: contexts[0].clicks,
      queries: contexts[0].queries,
      attribution: 'FAMILY_LEVEL_ONLY_NOT_PER_PART'
    } : null;
    const signals = signalMap.get(part) || {
      part_clicks: 0,
      direct_product_clicks: 0,
      search_link_clicks: 0,
      ebay_clicks: 0,
      other_clicks: 0,
      last_click_at: null,
      destination_search_term_clicks: 0,
      destination_search_terms: [],
      site_search_events: 0
    };
    const categorySources = [];
    if (aRowsByPart.has(part)) categorySources.push('A');
    if (bRowsByPart.has(part)) categorySources.push('B');
    if (cParts.has(part)) categorySources.push('C');
    const missingEvidence = missingEvidenceFor(part, existingByPart, ebayByPart);
    const candidatesAvailable = candidateSummaryFor(part, existingByPart, ebayByPart);
    candidateRecords.push({
      part_number: part,
      category,
      category_sources: categorySources,
      uncovered_before: true,
      direct_rows: directRows.length,
      family_context: familyContext,
      first_party_signals: signals
    });
    workstockRows.push({
      part_number: part,
      part_number_display: displayPart,
      part_name: entry.part_name || null,
      part_description: entry.part_name_normalized || entry.part_name || null,
      compatible_models: models.models,
      model_families: models.families,
      part_category: partCategoryFor(part, entry, info),
      recognized_part_types: recognizedPartTypes,
      gsc_category: category,
      gsc_category_label: CATEGORY_LABELS[category],
      gsc_categories_present: categorySources,
      demand_source: category === 'A'
        ? 'EXACT_PART_NUMBER_QUERY'
        : (category === 'B' ? 'MODEL_PLUS_PART_TYPE_QUERY' : 'MODEL_DEMAND_CONTEXT_ONLY'),
      gsc_impressions: directMetrics ? directMetrics.impressions : null,
      gsc_clicks: directMetrics ? directMetrics.clicks : null,
      gsc_average_position: directMetrics ? directMetrics.average_position : null,
      gsc_queries: directMetrics ? directMetrics.queries : [],
      gsc_model_context: familyContext,
      gsc_model_context_impressions: familyContext ? familyContext.impressions : null,
      first_party_signals: {
        part_clicks: signals.part_clicks,
        direct_product_clicks: signals.direct_product_clicks,
        search_link_clicks: signals.search_link_clicks,
        ebay_clicks: signals.ebay_clicks,
        other_clicks: signals.other_clicks,
        destination_search_term_clicks: signals.destination_search_term_clicks,
        destination_search_terms: signals.destination_search_terms.slice(0, 5),
        site_search_events: signals.site_search_events,
        last_click_at: signals.last_click_at,
        source: 'FIRST_PARTY_AFFILIATE_CLICK_AND_SAFE_SEARCH_EVENTS'
      },
      current_buy_coverage: {
        has_direct_buy_link: false,
        marketplaces: [],
        amazon_direct_link: false,
        ebay_direct_link: false,
        snapshot_generated_at: snapshotMeta.generated_at || null,
        source: snapshotMeta.source || null
      },
      available_product_candidates: candidatesAvailable,
      missing_evidence: missingEvidence,
      next_acquisition_action: nextActionFor(part, displayPart, existingByPart, ebayByPart),
      technical_info: technical,
      raw: {
        directRows,
        category,
        familyContextImpressions: familyContext ? familyContext.impressions : 0
      }
    });
  }

  const directDemandMax = workstockRows
    .filter(row => row.gsc_category === 'A' || row.gsc_category === 'B')
    .reduce((acc, row) => ({
      impressions: Math.max(acc.impressions, Number(row.gsc_impressions) || 0),
      clicks: Math.max(acc.clicks, Number(row.gsc_clicks) || 0)
    }), { impressions: 0, clicks: 0 });

  for (const row of workstockRows) {
    const directDemandScore = row.gsc_category === 'A' || row.gsc_category === 'B'
      ? (directDemandMax.impressions > 0 ? 15 * ((Number(row.gsc_impressions) || 0) / directDemandMax.impressions) : 0)
        + (directDemandMax.clicks > 0 ? 10 * ((Number(row.gsc_clicks) || 0) / directDemandMax.clicks) : 0)
      : 0;
    const fp = row.first_party_signals;
    const firstPartyRaw = (fp.part_clicks * 5)
      + (fp.destination_search_term_clicks * 3)
      + (fp.site_search_events * 2);
    const firstPartyScore = clamp(firstPartyRaw, 0, WORKSTOCK_WEIGHTS.first_party_signals);
    const categoryScore = WORKSTOCK_WEIGHTS.category_priority[row.gsc_category] || 0;
    const missingLinkScore = row.current_buy_coverage.has_direct_buy_link ? 0 : WORKSTOCK_WEIGHTS.missing_buy_link;
    const technicalScore = row.technical_info.score;
    const total = round2(categoryScore + directDemandScore + firstPartyScore + missingLinkScore + technicalScore);
    row.score = total;
    row.score_breakdown = {
      category_priority: categoryScore,
      direct_demand: round2(directDemandScore),
      first_party_signals: round2(firstPartyScore),
      missing_buy_link: missingLinkScore,
      technical_info: technicalScore,
      total
    };
    delete row.raw;
  }

  const CATEGORY_RANK = { A: 0, B: 1, C: 2 };
  workstockRows.sort((a, b) => {
    const categoryDiff = (CATEGORY_RANK[a.gsc_category] ?? 9) - (CATEGORY_RANK[b.gsc_category] ?? 9);
    if (categoryDiff !== 0) return categoryDiff;
    const scoreDiff = b.score - a.score;
    if (scoreDiff !== 0) return scoreDiff;
    if (a.gsc_category === 'C' && b.gsc_category === 'C') {
      const typeDiff = (b.recognized_part_types.length > 0 ? 1 : 0) - (a.recognized_part_types.length > 0 ? 1 : 0);
      if (typeDiff !== 0) return typeDiff;
    }
    const contextDiff = (Number(b.gsc_model_context_impressions) || 0) - (Number(a.gsc_model_context_impressions) || 0);
    if (contextDiff !== 0) return contextDiff;
    return a.part_number.localeCompare(b.part_number);
  });
  const workstockSlice = workstockRows.slice(0, Math.max(0, Number(workstockLimit) || WORKSTOCK_LIMIT)).map((row, index) => ({
    rank: index + 1,
    ...row
  }));
  const workstockSet = new Map(workstockSlice.map(row => [row.part_number, row]));
  const workstockCandidates = candidateRecords
    .filter(record => workstockSet.has(record.part_number))
    .map(record => ({ ...record, rank: workstockSet.get(record.part_number).rank }));

  const gscDocument = {
    schema_version: GSC_DEMAND_CATEGORIES_SCHEMA,
    phase: '120',
    generated_at: generatedAt,
    gsc: {
      data_available: gscAvailable && measuredRows.length > 0,
      source: gscAvailable ? 'GSC_EXPORT' : 'NOT_AVAILABLE',
      source_file: baseline?.source_file || null,
      property_totals: baseline?.measurement || null,
      measurement_start: clean(baseline?.measurement?.start) || null,
      measurement_end: clean(baseline?.measurement?.end) || null,
      measurement_days: Number.isFinite(Number(baseline?.measurement_days))
        ? Number(baseline.measurement_days)
        : (() => {
            const startMs = Date.parse(baseline?.measurement?.start || '');
            const endMs = Date.parse(baseline?.measurement?.end || '');
            return Number.isFinite(startMs) && Number.isFinite(endMs)
              ? Math.round((endMs - startMs) / 86400000) + 1
              : null;
          })(),
      original_data_unchanged: true,
      query_rows_total: Array.isArray(mappingRows) ? mappingRows.length : 0,
      measured_rows_used: measuredRows.length,
      skipped_unmeasured_rows: skippedUnmeasured,
      skipped_unmapped_rows: skippedUnmapped,
      live_api_status: 'NOT_AUTHORIZED_NO_CREDENTIALS',
      categories: categorySummary,
      notes: [
        'De oorspronkelijke GSC-export is ongewijzigd gelezen; alleen gemeten waarden zijn gebruikt.',
        'Categorie A is exacte canonieke onderdeelnummervraag; B is model + concreet onderdeeltype; C is algemene modelvraag.',
        'Categorie C wordt uitsluitend als familiecontext gerapporteerd en nooit per individueel onderdeel als directe vraag geteld.',
        'Exacte nummervragen zonder canoniek catalogusonderdeel zijn apart vermeld en niet verzonnen.'
      ]
    },
    category_summary: categorySummary,
    query_classification: queryClassification
  };
  const workstockDocument = {
    schema_version: COMMERCIAL_WORKSTOCK_SCHEMA,
    phase: '120',
    generated_at: generatedAt,
    buyable_snapshot: {
      generated_at: snapshotMeta.generated_at || null,
      unique_parts_with_buy_link: buyable.size,
      source: snapshotMeta.source || null
    },
    scoring: {
      formula: 'score = category_priority(A=40/B=25/C=5) + direct_demand(0..25 for A/B only) + first_party_signals(0..20) + missing_buy_link(10) + technical_info(0..5)',
      max_score: { A: 100, B: 85, C: 40 },
      weights: WORKSTOCK_WEIGHTS,
      notes: [
        'Categorie C krijgt geen directe GSC-vertoningen of -klikken per onderdeel; bij gelijke score worden eerst onderdelen met een herkenbaar onderdeeltype geordend, daarna deterministisch op gemeten familiecontext.',
        'Ontbrekende per-part data levert 0 punten op en verhoogt de score nooit.',
        'Alle werkvoorraadonderdelen hebben geen directe kooplink; de eerste-kooplinkbonus van 10 punten is daardoor volledig van toepassing.',
        'Eerste-partijsignalen zijn uitsluitend gemeten part- of zoektermklikken; modelklikken worden niet kunstmatig over alle onderdelen verspreid.'
      ]
    },
    summary: {
      workstock_limit: WORKSTOCK_LIMIT,
      workstock_requested: Number(workstockLimit) || WORKSTOCK_LIMIT,
      workstock_count: workstockSlice.length,
      priority_parts_without_buy_link: workstockSlice.filter(row => !row.current_buy_coverage.has_direct_buy_link).length,
      categories_in_workstock: {
        A: workstockSlice.filter(row => row.gsc_category === 'A').length,
        B: workstockSlice.filter(row => row.gsc_category === 'B').length,
        C: workstockSlice.filter(row => row.gsc_category === 'C').length
      },
      parts_with_first_party_signal: workstockSlice.filter(row => row.first_party_signals.part_clicks > 0 || row.first_party_signals.destination_search_term_clicks > 0 || row.first_party_signals.site_search_events > 0).length,
      gsc_category_parts_without_buy_link: {
        A: categorySummary.A.parts_without_buy_link,
        B: categorySummary.B.parts_without_buy_link,
        C: categorySummary.C.parts_without_buy_link
      },
      direct_demand_maxima: directDemandMax
    },
    candidates: workstockSlice
  };

  return {
    gscDocument,
    workstockDocument,
    workstockCandidates
  };
}

function modelsForPart(part, category, cContexts, info, familyModels) {
  const families = new Set();
  if (category === 'C' && Array.isArray(cContexts)) {
    for (const context of cContexts) if (context?.family) families.add(context.family);
  }
  for (const family of info?.families || []) families.add(family);
  const models = new Set();
  for (const family of families) {
    for (const name of familyDisplayModelNames(familyModels, family)) models.add(name);
  }
  return { families: [...families].sort(), models: [...models].sort() };
}
