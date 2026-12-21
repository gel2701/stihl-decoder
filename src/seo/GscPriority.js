/**
 * src/seo/GscPriority.js
 *
 * Phase 119 — deterministic GSC-driven commercial prioritisation.
 *
 * This module reads only measured GSC rows (source = GSC_EXPORT) and links
 * existing model-family landing pages to canonical STIHL parts through the
 * canonical fitments. It never invents impressions, clicks, positions or
 * landing-page sessions: rows without finite measured values are ignored and
 * the output states explicitly which data is NOT_MEASURED.
 *
 * Scoring is intentionally small and reproducible (0–100):
 *   demand          45  measured impressions relative to the candidate set
 *   clicks          20  measured organic clicks relative to the candidate set
 *   position        10  better average position = more points
 *   commercial      10  query intent commercial relevance (HIGH/MEDIUM/LOW)
 *   missing link    10  candidate has no direct Amazon/eBay buy link
 *   technical info   5  existing catalog/fitment technical metadata present
 */

import { PartNormalizer } from '../parts/PartNormalizer.js';
import { parseModelName } from './KeywordIntelligence.js';

export const GSC_PRIORITY_SCHEMA = 'phase119-gsc-priority-v1';

export const PRIORITY_WEIGHTS = Object.freeze({
  demand: 45,
  clicks: 20,
  position: 10,
  commercial: 10,
  missing_buy_link: 10,
  technical_info: 5
});

const COMMERCIAL_SCORES = Object.freeze({ HIGH: 10, MEDIUM: 6, LOW: 2 });
const COMMERCIAL_RANK = Object.freeze({ HIGH: 3, MEDIUM: 2, LOW: 1 });

const clean = value => (typeof value === 'string' ? value.trim() : '');
const finiteNumber = value => typeof value === 'number' && Number.isFinite(value);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function normalizePartKey(value) {
  const normalized = PartNormalizer.normalizePartNumber(value);
  return /^[0-9]{11}$/.test(normalized) ? normalized : null;
}

export function normalizeFamilyName(value) {
  const normalized = clean(value).replace(/\s+/g, ' ').toUpperCase();
  return normalized || null;
}

function familyKey(family) {
  return normalizeFamilyName(family) || '';
}

function familyAlnum(family) {
  return familyKey(family).replace(/[^A-Z0-9]/g, '');
}

/**
 * Builds canonical model id aliases for a model family. Fitments use compact
 * ids such as `ms_261`, while the model database uses `stihl_ms_261_cm`.
 * Family names are the common key; canonical ids are matched by exact alias
 * plus a conservative prefix pattern for real variant ids.
 */
export function buildFamilyAliasIndex(baseline, databaseModels = []) {
  const map = new Map(); // canonical id -> Set<family>
  const add = (canonicalId, family) => {
    const id = clean(canonicalId).toLowerCase();
    const fam = normalizeFamilyName(family);
    if (!id || !fam) return;
    if (!map.has(id)) map.set(id, new Set());
    map.get(id).add(fam);
  };

  for (const family of baseline?.model_families || []) {
    const fam = normalizeFamilyName(family?.family);
    if (!fam) continue;
    add(familyKey(fam).replace(/\s+/g, '_').toLowerCase(), fam);
    for (const page of family.pages || []) {
      if (clean(page?.slug)) add(clean(page.slug).replace(/-/g, '_').toLowerCase(), fam);
      if (clean(page?.model)) {
        const parsed = parseModelName(page.model);
        if (parsed?.family) add(parsed.family.replace(/\s+/g, '_').toLowerCase(), fam);
      }
    }
  }

  for (const model of databaseModels || []) {
    if (!model || typeof model !== 'object') continue;
    const parsed = parseModelName(model.model_name || '');
    const fam = normalizeFamilyName(parsed?.family || model.model_name);
    if (!fam) continue;
    const rawId = clean(model.id).replace(/^stihl_/i, '').toLowerCase();
    if (rawId) add(rawId, fam);
    const slug = clean(model.slug).toLowerCase();
    if (slug) add(slug.replace(/-/g, '_'), fam);
    add(familyAlnum(fam).toLowerCase().replace(/^([a-z]+)(\d+)$/, '$1_$2'), fam);
  }

  return map;
}

export function familyMatchesForCanonicalId(canonicalId, measuredFamilies, aliasIndex) {
  const id = clean(canonicalId).toLowerCase();
  if (!id) return [];
  const found = new Set();
  for (const family of aliasIndex.get(id) || []) {
    if (measuredFamilies.has(family)) found.add(family);
  }
  if (found.size > 0) return [...found];

  // Real fitment tables contain variant ids such as ms261c_be or fs_261_0.
  // Match those only against measured families and only at a safe boundary.
  for (const family of measuredFamilies) {
    const pattern = familyMatchPattern(family);
    if (pattern && pattern.test(id)) found.add(family);
  }
  return [...found];
}

const familyPatternCache = new Map();
function familyMatchPattern(family) {
  if (familyPatternCache.has(family)) return familyPatternCache.get(family);
  const match = /^([A-Z]+)\s*(\d{2,4})$/.exec(family);
  let pattern = null;
  if (match) {
    const prefix = match[1].toLowerCase();
    const number = match[2];
    pattern = new RegExp(`^${prefix}[_-]?${number}(?:$|[_-]|[a-z])`, 'i');
  } else if (/^\d{2,4}$/.test(family)) {
    pattern = new RegExp(`^${family}(?:$|[_-])`, 'i');
  }
  familyPatternCache.set(family, pattern);
  return pattern;
}

function validMeasuredRow(row, baselineSource) {
  if (!row || typeof row !== 'object') return false;
  const source = clean(row.source || baselineSource);
  if (source !== 'GSC_EXPORT') return false;
  if (!clean(row.query)) return false;
  if (!finiteNumber(row.impressions) || !finiteNumber(row.clicks)) return false;
  if (row.impressions < 0 || row.clicks < 0) return false;
  return true;
}

function aggregateQueryRows(rows) {
  let impressions = 0;
  let clicks = 0;
  let positionWeight = 0;
  let weightedPosition = 0;
  let commercialRank = 0;
  let firstStart = null;
  let lastEnd = null;
  for (const row of rows) {
    impressions += row.impressions;
    clicks += row.clicks;
    if (finiteNumber(row.average_position) && row.average_position > 0) {
      const weight = row.impressions > 0 ? row.impressions : 1;
      weightedPosition += row.average_position * weight;
      positionWeight += weight;
    }
    const relevance = String(row.commercial_relevance || 'LOW').toUpperCase();
    commercialRank = Math.max(commercialRank, COMMERCIAL_RANK[relevance] || 0);
    if (clean(row.measurement_start) && (!firstStart || row.measurement_start < firstStart)) firstStart = row.measurement_start;
    if (clean(row.measurement_end) && (!lastEnd || row.measurement_end > lastEnd)) lastEnd = row.measurement_end;
  }
  const commercialRelevance = Object.keys(COMMERCIAL_RANK).find(key => COMMERCIAL_RANK[key] === commercialRank) || 'LOW';
  return {
    impressions,
    clicks,
    ctr: impressions > 0 ? clicks / impressions : null,
    average_position: positionWeight > 0 ? weightedPosition / positionWeight : null,
    commercial_relevance: commercialRelevance,
    query_count: rows.length,
    measurement_start: firstStart,
    measurement_end: lastEnd
  };
}

function topQueries(rows, limit = 5) {
  return [...rows]
    .sort((a, b) => (b.impressions - a.impressions) || (b.clicks - a.clicks) || String(a.query).localeCompare(String(b.query)))
    .slice(0, limit)
    .map(row => ({
      query: row.query,
      impressions: row.impressions,
      clicks: row.clicks,
      average_position: finiteNumber(row.average_position) ? row.average_position : null,
      model_family: normalizeFamilyName(row.model_family),
      part_number: normalizePartKey(row.part_number),
      target_url: row.target_url || null,
      commercial_relevance: row.commercial_relevance || null
    }));
}

export function computeCandidateScore({
  impressions = 0,
  clicks = 0,
  averagePosition = null,
  commercialRelevance = 'LOW',
  missingDirectBuyLink = true,
  technicalInfoScore = 0
} = {}, maxima = {}) {
  const maxImpressions = Math.max(1, Number(maxima.maxImpressions) || 0);
  const maxClicks = Math.max(1, Number(maxima.maxClicks) || 0);
  const demandScore = clamp((Number(impressions) || 0) / maxImpressions, 0, 1) * PRIORITY_WEIGHTS.demand;
  const clickScore = clamp((Number(clicks) || 0) / maxClicks, 0, 1) * PRIORITY_WEIGHTS.clicks;
  const pos = finiteNumber(averagePosition) && averagePosition > 0 ? averagePosition : null;
  const positionScore = pos === null ? 0 : clamp((21 - pos) / 2, 0, PRIORITY_WEIGHTS.position);
  const commercialScore = COMMERCIAL_SCORES[String(commercialRelevance || 'LOW').toUpperCase()] ?? 0;
  const missingBuyLinkScore = missingDirectBuyLink ? PRIORITY_WEIGHTS.missing_buy_link : 0;
  const technicalScore = clamp(Number(technicalInfoScore) || 0, 0, PRIORITY_WEIGHTS.technical_info);
  const total = demandScore + clickScore + positionScore + commercialScore + missingBuyLinkScore + technicalScore;
  return {
    total: Math.round(total * 100) / 100,
    breakdown: {
      demand: Math.round(demandScore * 100) / 100,
      clicks: Math.round(clickScore * 100) / 100,
      position: Math.round(positionScore * 100) / 100,
      commercial: commercialScore,
      missing_buy_link_bonus: missingBuyLinkScore,
      technical_info: Math.round(technicalScore * 100) / 100
    }
  };
}

function technicalInfoFor(part, catalogEntry, fitmentInfo) {
  const partName = clean(catalogEntry?.part_name_normalized || catalogEntry?.part_name);
  const germanName = clean(catalogEntry?.part_name_de);
  const sourceCount = Math.max(
    Number(catalogEntry?.source_count) || 0,
    Array.isArray(catalogEntry?.sources) ? catalogEntry.sources.length : 0,
    fitmentInfo?.sources?.size || 0
  );
  const hasName = partName.length >= 2;
  const hasGermanName = germanName.length >= 2;
  const hasMultipleSources = sourceCount >= 2;
  const hasResolvedSection = Boolean(fitmentInfo?.hasResolvedSection);
  const hasDiagramOrContext = (fitmentInfo?.diagramPositions?.size || 0) > 0 || (fitmentInfo?.sections?.size || 0) >= 2;
  const checks = [hasName, hasGermanName, hasMultipleSources, hasResolvedSection, hasDiagramOrContext];
  return {
    has_name: hasName,
    has_german_name: hasGermanName,
    has_multiple_sources: hasMultipleSources,
    source_count: sourceCount,
    has_resolved_section: hasResolvedSection,
    has_diagram_or_context: hasDiagramOrContext,
    score: checks.filter(Boolean).length
  };
}

/**
 * Pure prioritisation function. All inputs are explicit, so tests can verify
 * the exact formula and verify that missing GSC rows never produce candidates.
 */
export function prioritizeGscParts({
  baseline,
  mappingRows = [],
  databaseModels = [],
  catalogParts = [],
  fitments = [],
  buyablePartNumbers = [],
  limit = 500,
  generatedAt = new Date().toISOString(),
  snapshotMeta = {}
} = {}) {
  const baselineSource = clean(baseline?.source);
  const gscAvailable = baselineSource === 'GSC_EXPORT';
  const measuredRows = [];
  let skippedUnmeasured = 0;
  let skippedUnmapped = 0;
  for (const row of Array.isArray(mappingRows) ? mappingRows : []) {
    if (!validMeasuredRow(row, baselineSource)) {
      skippedUnmeasured += 1;
      continue;
    }
    if (!clean(row.target_url) && !clean(row.model_family) && !normalizePartKey(row.part_number)) {
      skippedUnmapped += 1;
      continue;
    }
    measuredRows.push(row);
  }

  const exactPartRows = new Map();
  const familyRows = new Map();
  for (const row of measuredRows) {
    const exactPart = normalizePartKey(row.part_number);
    const family = normalizeFamilyName(row.model_family);
    if (exactPart && !family) {
      if (!exactPartRows.has(exactPart)) exactPartRows.set(exactPart, []);
      exactPartRows.get(exactPart).push(row);
      continue;
    }
    if (family) {
      if (!familyRows.has(family)) familyRows.set(family, []);
      familyRows.get(family).push(row);
      continue;
    }
    if (exactPart) {
      if (!exactPartRows.has(exactPart)) exactPartRows.set(exactPart, []);
      exactPartRows.get(exactPart).push(row);
    }
  }

  const familyStats = new Map();
  for (const [family, rows] of familyRows.entries()) {
    familyStats.set(family, { family, rows, ...aggregateQueryRows(rows) });
  }
  const exactStats = new Map();
  for (const [part, rows] of exactPartRows.entries()) {
    exactStats.set(part, { part, rows, ...aggregateQueryRows(rows) });
  }

  const catalogByPart = new Map();
  for (const part of Array.isArray(catalogParts) ? catalogParts : []) {
    const key = normalizePartKey(part?.part_number);
    if (key) catalogByPart.set(key, part);
  }
  const buyable = new Set();
  for (const raw of Array.isArray(buyablePartNumbers) ? buyablePartNumbers : []) {
    const part = normalizePartKey(raw);
    if (part) buyable.add(part);
  }

  const measuredFamilies = new Set(familyStats.keys());
  const aliasIndex = buildFamilyAliasIndex(baseline, databaseModels);

  const familyModels = new Map();
  const addModelToFamily = (family, name) => {
    const fam = normalizeFamilyName(family);
    const modelName = clean(name);
    if (!fam || !modelName) return;
    if (!familyModels.has(fam)) familyModels.set(fam, new Set());
    familyModels.get(fam).add(modelName);
  };
  for (const model of databaseModels || []) {
    const parsed = parseModelName(model?.model_name || '');
    if (parsed?.family) addModelToFamily(parsed.family, model.model_name);
  }
  for (const family of baseline?.model_families || []) {
    for (const page of family.pages || []) addModelToFamily(family.family, page.model);
  }

  const partFamilies = new Map();
  const partFitments = new Map();
  const familyCandidateParts = new Map();
  for (const fitment of Array.isArray(fitments) ? fitments : []) {
    const part = normalizePartKey(fitment?.part_number);
    if (!part || !catalogByPart.has(part) || buyable.has(part)) continue;
    const families = familyMatchesForCanonicalId(fitment?.canonical_model_id, measuredFamilies, aliasIndex);
    if (families.length === 0) continue;

    if (!partFitments.has(part)) {
      partFitments.set(part, {
        hasResolvedSection: false,
        sections: new Set(),
        diagramPositions: new Set(),
        sources: new Set()
      });
    }
    const info = partFitments.get(part);
    const section = clean(fitment.section_name || fitment.section_key);
    const unresolved = !section || /unresolved/i.test(section) || /^general_unresolved$/i.test(section);
    if (section) info.sections.add(section);
    if (!unresolved) info.hasResolvedSection = true;
    if (clean(fitment.diagram_position)) info.diagramPositions.add(clean(fitment.diagram_position));
    if (clean(fitment.source_id)) info.sources.add(clean(fitment.source_id));

    if (!partFamilies.has(part)) partFamilies.set(part, new Set());
    for (const family of families) {
      partFamilies.get(part).add(family);
      if (!familyCandidateParts.has(family)) familyCandidateParts.set(family, new Set());
      familyCandidateParts.get(family).add(part);
    }
  }

  const exactPartsWithoutCatalog = [];
  const candidateParts = new Set();
  for (const part of partFamilies.keys()) candidateParts.add(part);
  for (const part of exactStats.keys()) {
    if (!catalogByPart.has(part)) {
      exactPartsWithoutCatalog.push(part);
      continue;
    }
    if (!buyable.has(part)) candidateParts.add(part);
  }

  const candidates = [];
  for (const part of candidateParts) {
    if (buyable.has(part)) continue;
    const catalogEntry = catalogByPart.get(part);
    if (!catalogEntry) continue;
    const families = [...(partFamilies.get(part) || [])].filter(f => familyStats.has(f)).sort();
    const exact = exactStats.get(part) || null;
    const rows = [];
    const seenQueries = new Set();
    for (const row of [...(exact?.rows || []), ...families.flatMap(f => familyStats.get(f).rows)]) {
      const qKey = `${String(row.query).toLowerCase()}|${row.part_number || ''}|${row.model_family || ''}`;
      if (seenQueries.has(qKey)) continue;
      seenQueries.add(qKey);
      rows.push(row);
    }
    const metrics = aggregateQueryRows(rows);
    const technicalInfo = technicalInfoFor(part, catalogEntry, partFitments.get(part));
    const modelNames = new Set();
    for (const family of families) {
      for (const name of familyModels.get(family) || []) modelNames.add(name);
    }
    candidates.push({
      part_number: part,
      part_number_display: catalogEntry.part_number_display || PartNormalizer.formatPartNumber(part),
      part_name: catalogEntry.part_name || null,
      part_name_normalized: catalogEntry.part_name_normalized || null,
      model_families: families,
      models: [...modelNames].sort(),
      gsc_queries: rows.length,
      top_queries: topQueries(rows),
      impressions: metrics.impressions,
      clicks: metrics.clicks,
      ctr: metrics.ctr,
      average_position: metrics.average_position,
      commercial_relevance: metrics.commercial_relevance,
      measurement_start: metrics.measurement_start,
      measurement_end: metrics.measurement_end,
      has_direct_buy_link: false,
      exact_part_search_query: Boolean(exact),
      missing_buy_link_bonus: PRIORITY_WEIGHTS.missing_buy_link,
      technical_info: technicalInfo,
      source_row_count: rows.length
    });
  }

  const maxImpressions = candidates.reduce((max, item) => Math.max(max, item.impressions), 0);
  const maxClicks = candidates.reduce((max, item) => Math.max(max, item.clicks), 0);
  for (const item of candidates) {
    const score = computeCandidateScore({
      impressions: item.impressions,
      clicks: item.clicks,
      averagePosition: item.average_position,
      commercialRelevance: item.commercial_relevance,
      missingDirectBuyLink: true,
      technicalInfoScore: item.technical_info.score
    }, { maxImpressions, maxClicks });
    item.score = score.total;
    item.score_breakdown = score.breakdown;
  }

  candidates.sort((a, b) => (
    (b.score - a.score)
    || (b.impressions - a.impressions)
    || (b.clicks - a.clicks)
    || a.part_number.localeCompare(b.part_number)
  ));

  const prioritized = candidates.slice(0, Math.max(0, Number(limit) || 0)).map((item, index) => ({
    rank: index + 1,
    ...item
  }));
  const prioritizedSet = new Map(prioritized.map(item => [item.part_number, item]));

  const modelsCoverage = [...familyStats.values()]
    .sort((a, b) => (b.impressions - a.impressions) || a.family.localeCompare(b.family))
    .map(stat => {
      const familyParts = familyCandidateParts.get(stat.family) || new Set();
      const prioritizedForFamily = [...familyParts]
        .map(part => prioritizedSet.get(part))
        .filter(Boolean)
        .sort((a, b) => a.rank - b.rank);
      return {
        model_family: stat.family,
        models: [...(familyModels.get(stat.family) || [])].sort(),
        queries: stat.query_count,
        impressions: stat.impressions,
        clicks: stat.clicks,
        ctr: stat.ctr,
        average_position: stat.average_position,
        commercial_relevance: stat.commercial_relevance,
        parts_without_buy_link_in_family: familyParts.size,
        prioritized_parts_count: prioritizedForFamily.length,
        top_prioritized_parts: prioritizedForFamily.slice(0, 5).map(item => ({
          rank: item.rank,
          part_number: item.part_number,
          part_name: item.part_name_normalized || item.part_name || null,
          impressions: item.impressions,
          clicks: item.clicks,
          score: item.score
        })),
        measurement_start: stat.measurement_start,
        measurement_end: stat.measurement_end
      };
    });

  const measurement = baseline?.measurement || {};
  let gscDays = null;
  if (clean(measurement.start) && clean(measurement.end)) {
    const startMs = Date.parse(measurement.start);
    const endMs = Date.parse(measurement.end);
    if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
      gscDays = Math.round((endMs - startMs) / 86400000) + 1;
    }
  }

  return {
    schema_version: GSC_PRIORITY_SCHEMA,
    phase: '119',
    generated_at: generatedAt,
    gsc: {
      data_available: gscAvailable && measuredRows.length > 0,
      live_api_available: false,
      live_api_status: 'NOT_AUTHORIZED_NO_CREDENTIALS',
      source: gscAvailable ? 'GSC_EXPORT' : 'NOT_AVAILABLE',
      source_file: baseline?.source_file || null,
      measurement_start: clean(measurement.start) || null,
      measurement_end: clean(measurement.end) || null,
      measurement_days: gscDays,
      comparison_period: null,
      comparison_status: 'NOT_MEASURED_ONLY_ONE_28_DAY_EXPORT_AVAILABLE',
      landing_pages_status: 'NOT_MEASURED_EXPORT_HAS_QUERY_DIMENSION_ONLY',
      property_totals: baseline?.measurement || null,
      query_rows_total: Array.isArray(mappingRows) ? mappingRows.length : 0,
      measured_rows_used: measuredRows.length,
      skipped_unmeasured_rows: skippedUnmeasured,
      skipped_unmapped_rows: skippedUnmapped,
      notes: [
        'Alleen werkelijk gemeten GSC_EXPORT-rijen zijn gebruikt; ontbrekende waarden zijn nooit geschat.',
        'Het beschikbare exportbestand bevat 28 dagen (2026-11-02 t/m 2026-11-29) met query-dimensie; 90-dagenvergelijking en landingspagina-sessies zijn daarom niet gemeten.',
        'Model-families zijn via canonieke fitments aan onderdelen gekoppeld; modelidentificatievragen zijn geen bewijs van een individuele machine.'
      ]
    },
    buyable_snapshot: {
      generated_at: snapshotMeta.generated_at || null,
      unique_parts_with_buy_link: buyable.size,
      source: snapshotMeta.source || null
    },
    scoring: {
      formula: 'score = 45*(impressions/maxImpressions) + 20*(clicks/maxClicks) + clamp((21-average_position)/2,0,10) + commercial(10/6/2) + 10(missing direct buy link) + technical_info(0..5)',
      max_score: 100,
      weights: PRIORITY_WEIGHTS,
      notes: [
        'Iedere kandidaat heeft geen directe Amazon- of eBay-kooplink en krijgt daardoor de volledige prioriteitsbonus van 10 punten.',
        'Technische informatie is afgeleid uit bestaande catalogusnamen, bronnen en canonieke fitment-secties; niets is aangevuld.',
        'Sortering is deterministisch: score, vertoningen, klikken, onderdeelnummer.'
      ]
    },
    summary: {
      gsc_families_measured: familyStats.size,
      gsc_families_with_fitments: [...familyStats.keys()].filter(f => (familyCandidateParts.get(f)?.size || 0) > 0).length,
      exact_part_queries_measured: exactStats.size,
      exact_part_queries_without_catalog: exactPartsWithoutCatalog.length,
      parts_with_measured_demand_and_no_buy_link: candidates.length,
      prioritized_count: prioritized.length,
      prioritized_limit: limit,
      max_candidate_impressions: maxImpressions,
      max_candidate_clicks: maxClicks
    },
    models_coverage: modelsCoverage,
    candidates: prioritized
  };
}
