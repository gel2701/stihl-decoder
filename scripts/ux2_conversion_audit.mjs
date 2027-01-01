/**
 * UX-2 — GSC-driven commercial conversion audit.
 *
 * The latest live GSC sync attempt is blocked (no OAuth/service-account
 * credentials). This script uses the last final GSC export (2026-11-02 to
 * 2026-11-29) and enriches it with the current production buyability snapshot
 * and local catalog/fitment data. It makes no network requests and writes
 * only audit/handoff files under output/ux2/.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { getSafeModelPath } from '../src/publicationRules.js';
import { buildVisualPartGroups } from '../src/components/PartsVisualFinder.js';
import { PartNameNormalizer } from '../src/parts/PartNameNormalizer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'output', 'ux2');
fs.mkdirSync(outDir, { recursive: true });

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(rootDir, rel), 'utf8'));
const normDigits = (value) => String(value || '').replace(/\D/g, '');
const normKey = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
const formatPart = (digits) => digits.length === 11 ? `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}` : digits;

const database = readJson('data/stihl_database.json');
database.public_evidence = readJson('data/public_evidence_facts.json');
const partsCatalog = readJson('data/parts_catalog.json');
const gsc = readJson('data/gsc/gsc_export_2026-11-02_2026-11-29.json');
const buyable = readJson('output/ux2/buyable_prod_raw.json');
const coverage = readJson('output/ux2/coverage_prod.json');
let ga4Evidence = null;
try { ga4Evidence = readJson('output/ux2/ga4_evidence.json'); } catch { ga4Evidence = null; }

const catalogByPart = new Map();
for (const part of partsCatalog.parts || []) {
  const digits = normDigits(part.part_number);
  if (!digits) continue;
  catalogByPart.set(digits, {
    part_number: digits,
    part_number_display: part.part_number_display || formatPart(digits),
    part_name: part.part_name_de || part.part_name || part.part_name_normalized || '',
    part_name_nl: part.part_name_normalized || part.part_name || '',
    part_name_de: part.part_name_de || part.part_name || ''
  });
}

// Stream the sharded fitment store once: part -> models/positions, model -> parts.
const partModels = new Map();
const partPositionCount = new Map();
const modelParts = new Map();
const modelDisplayNames = new Map();
const modelKeyToModel = new Map();
for (const model of database.models || []) {
  const keys = new Set([
    normKey(model.slug),
    normKey(model.id),
    normKey(model.series_code),
    normKey(model.model_name),
    normKey(String(model.model_name || '').split('/')[0])
  ]);
  for (const key of keys) if (key) modelKeyToModel.set(key, model);
}
const fitmentManifest = readJson('data/model_part_fitments.json');
for (const shard of fitmentManifest.shards || []) {
  const shardPath = path.join(rootDir, 'data', shard.file_path);
  if (!fs.existsSync(shardPath)) continue;
  const text = zlib.gunzipSync(fs.readFileSync(shardPath)).toString('utf8');
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let rec;
    try { rec = JSON.parse(line); } catch { continue; }
    const pn = normDigits(rec.part_number);
    const cid = normKey(rec.canonical_model_id);
    if (!pn || !cid) continue;
    if (!partModels.has(pn)) partModels.set(pn, new Set());
    partModels.get(pn).add(cid);
    if (rec.diagram_position != null && String(rec.diagram_position).trim() !== '') {
      partPositionCount.set(pn, (partPositionCount.get(pn) || 0) + 1);
    }
    if (!modelParts.has(cid)) modelParts.set(cid, new Set());
    modelParts.get(cid).add(pn);
    if (!modelDisplayNames.has(cid)) {
      const linked = modelKeyToModel.get(cid);
      modelDisplayNames.set(cid, linked ? linked.model_name : String(rec.canonical_model_id || cid).toUpperCase().replace(/_/g, ' '));
    }
  }
}

// Model query alias index (longest alias wins).
const modelAliases = [];
for (const model of database.models || []) {
  const names = new Set([
    String(model.model_name || ''),
    String(model.model_name || '').split('/')[0],
    String(model.id || '').replace(/_/g, ' '),
    String(model.slug || '').replace(/-/g, ' ')
  ]);
  for (const raw of names) {
    const normalized = String(raw || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const compact = normalized.replace(/\s+/g, '');
    if (!/[0-9]/.test(compact) || compact.length < 3) continue;
    modelAliases.push({ model, normalized, compact });
  }
}
// Keep the longest alias for each compact spelling to avoid short-prefix matches.
const aliasByCompact = new Map();
for (const entry of modelAliases) {
  const prev = aliasByCompact.get(entry.compact);
  if (!prev || entry.normalized.length > prev.normalized.length) aliasByCompact.set(entry.compact, entry);
}
const sortedAliases = [...aliasByCompact.values()].sort((a, b) => b.normalized.length - a.normalized.length);

function matchModelInQuery(query) {
  const lower = String(query || '').toLowerCase();
  const spaced = ` ${lower.replace(/[^a-z0-9]+/g, ' ').trim()} `;
  const compactQuery = lower.replace(/[^a-z0-9]/g, '');
  for (const alias of sortedAliases) {
    if (spaced.includes(` ${alias.normalized} `)) return alias.model;
    // Compact match only as a contiguous model code, e.g. ms200 or 201t.
    if (alias.compact.length >= 4 && compactQuery.includes(alias.compact)) return alias.model;
  }
  return null;
}

const PART_EXACT_RE = /\b\d{11}\b/;
const PART_SPACED_RE = /\b\d{4}[\s-]\d{3}[\s-]\d{4}\b/;
const SERIES_RE = /\b\d{4}[\s-]\d{3}\b/;
const MODEL_CODE_RE = /\b(?:ms|fs|bg|br|ts|ht|sp|re|msa|bga|rma|km|hl|sh|ka)[\s-]?\d{2,3}[a-z]?\b/i;
const COMPONENT_RE = /\b(onderdelen|onderdelenlijst|onderdeel|ersatzteil|ersatzteile|teile|kette|ketting|zaagketting|sägekette|schwert|zaagblad|führungsschiene|guide\s*bar|schiene|filter|luchtfilter|luftfilter|brandstoffilter|benzinfilter|kerze|bougie|zündkerze|vergaser|carburetor|carburateur|zylinder|cilinder|kolben|zuiger|pumpe|pomp|membran|membraan|dichtung|pakking|schlauch|slang|starter|starter\s*seil|startkoord|spule|spoel|zündung|ontsteking|schraube|schroef|deckel|deksel|gehäuse|behuizing|kit|set|messer|mes|blatt|kupplung|koppeling|tank|griff|handgreep|bügel|beugel|oil|olie|schmier|smeer|auspuff|uitlaat|schalldämpfer|demper|mähblatt|maaiblad|sprocket|kettingwiel|kettenrad|pleuel|dichtungssatz|servicekit|wartungsset|onderhoudsset)\b/i;
const NON_COMMERCIAL_RE = /\b(serienummer|serial|serie\s*nummer|controleren|check|prüfen|pruefen|entschlüsseln|decoder|handbuch|handleiding|manual|anleitung|bedienungsanleitung|pdf|download|technische\s+daten|specs|gewicht|weight|leistung|drehzahl|baujahr|bj|unterschied|difference|vergleich|vs|error|fehler|probleem|problem)\b/i;
const GERMAN_RE = /\b(ersatzteil|ersatzteile|zylinder|kette|ketten|schwert|kerze|zündkerze|vergaser|führungsschiene|schalldämpfer|luftfilter|ölpumpe|oelpumpe|kupplung|kolben|dichtung|pumpe|teil|teile|kaufen|preis|säge|saege|für|fuer|und|mit|ohne|gebraucht)\b/i;

function classifyQuery(query) {
  const q = String(query || '').trim();
  const lower = q.toLowerCase();
  let exactDigits = null;
  const exactMatch = q.match(PART_EXACT_RE) || q.match(PART_SPACED_RE);
  if (exactMatch) exactDigits = normDigits(exactMatch[0]);
  if (exactDigits && exactDigits.length === 11) {
    return { intent: 'part_number', part_number: exactDigits, model: null, series: null, weight: 30 };
  }
  const seriesMatch = q.match(SERIES_RE);
  if (seriesMatch && !MODEL_CODE_RE.test(q.replace(seriesMatch[0], ' '))) {
    const series = normDigits(seriesMatch[0]).slice(0, 4);
    if (series.length === 4) return { intent: 'part_series', part_number: null, model: null, series, weight: 15 };
  }
  const model = matchModelInQuery(q);
  const genericModelWord = /\b(onderdelen|onderdelenlijst|ersatzteil|ersatzteile|teile|parts)\b/i.test(q);
  const hasComponent = COMPONENT_RE.test(q);
  if (model) {
    if (hasComponent && !genericModelWord) {
      return { intent: 'model_component', part_number: null, model, series: null, weight: 15 };
    }
    return { intent: 'model', part_number: null, model, series: null, weight: 20 };
  }
  if (MODEL_CODE_RE.test(q) && /\bstihl\b/i.test(lower)) {
    return { intent: 'model_unmatched', part_number: null, model: null, series: null, weight: 18 };
  }
  if (hasComponent && !NON_COMMERCIAL_RE.test(q)) {
    return { intent: 'component', part_number: null, model: null, series: null, weight: 10 };
  }
  if (/\bstihl\b/i.test(lower) && !NON_COMMERCIAL_RE.test(q) && /\b(kaufen|kopen|bestellen|preis|prijs|ersetzen|vervangen)\b/i.test(q)) {
    return { intent: 'component', part_number: null, model: null, series: null, weight: 8 };
  }
  return null;
}

const buyableSet = new Set((buyable.buyable_part_numbers || []).map(normDigits));
const marketplacesByPart = buyable.marketplace_by_part || {};
const NL_MARKETS = ['amazon.nl', 'ebay.nl', 'bol.com'];
const DE_MARKETS = ['amazon.de', 'ebay.de'];
const providerOf = (mkt) => String(mkt || '').toLowerCase().startsWith('ebay') ? 'ebay' : (String(mkt || '').toLowerCase().startsWith('bol') ? 'bol' : 'amazon');

function isGermanQuery(query) {
  return GERMAN_RE.test(String(query || '').toLowerCase());
}
function uniqueSorted(arr) {
  return [...new Set(arr.filter(Boolean))].sort();
}
function providersFromMarketplaces(mkts) {
  return uniqueSorted((mkts || []).map(providerOf));
}
function missingMarketplacesFor(mkts, lang) {
  const expected = lang === 'de' ? DE_MARKETS : NL_MARKETS;
  const existing = new Set((mkts || []).map(m => String(m).toLowerCase()));
  return expected.filter(m => !existing.has(m));
}
function missingProvidersFor(mkts, lang) {
  const expectedProviders = lang === 'de' ? ['amazon', 'ebay'] : ['amazon', 'ebay', 'bol'];
  const existing = new Set(providersFromMarketplaces(mkts));
  return expectedProviders.filter(p => !existing.has(p));
}
function modelCanonicalId(model) {
  const candidates = [normKey(model.slug), normKey(model.id), normKey(model.series_code), normKey(model.model_name)];
  for (const c of candidates) if (c && modelParts.has(c)) return c;
  return null;
}
function summarizeParts(partNumbers, lang) {
  const unique = uniqueSorted(partNumbers.map(normDigits).filter(Boolean));
  const buyableParts = unique.filter(pn => buyableSet.has(pn));
  const mkts = uniqueSorted(buyableParts.flatMap(pn => (marketplacesByPart[pn] || []).map(m => String(m).toLowerCase())));
  return {
    parts_count: unique.length,
    buyable_parts_count: buyableParts.length,
    buyable_share_pct: unique.length ? Number(((buyableParts.length / unique.length) * 100).toFixed(2)) : 0,
    marketplaces_present: mkts,
    providers_present: providersFromMarketplaces(mkts),
    missing_marketplaces: missingMarketplacesFor(mkts, lang),
    missing_providers: missingProvidersFor(mkts, lang),
    buyable_part_samples: buyableParts.slice(0, 5)
  };
}

function resolveRow(queryInfo) {
  const { query, clicks, impressions, avg_position: avgPosition } = queryInfo.raw;
  const cls = queryInfo.cls;
  const lang = isGermanQuery(query) ? 'de' : 'nl';
  const queryText = String(query);
  const row = {
    query: queryText,
    clicks,
    impressions,
    ctr_pct: impressions ? Number(((clicks / impressions) * 100).toFixed(2)) : 0,
    average_position: Number(Number(avgPosition || 0).toFixed(2)),
    intent: cls.intent,
    target_language: lang,
    priority_score: Number(((impressions * 10) + (clicks * 25) + (cls.weight || 0)).toFixed(2))
  };

  if (cls.intent === 'part_number') {
    const pn = cls.part_number;
    const catalogPart = catalogByPart.get(pn) || null;
    const resolved = PartCatalogResolver.resolvePartNumber(pn, database);
    const models = [...(partModels.get(pn) || [])].map(cid => modelDisplayNames.get(cid) || cid.toUpperCase().replace(/_/g, ' ')).sort();
    const mkts = (marketplacesByPart[pn] || []).map(m => String(m).toLowerCase());
    const buyableNow = mkts.length > 0;
    const positionCount = partPositionCount.get(pn) || 0;
    const rawName = catalogPart?.part_name || resolved?.part_name || resolved?.part_name_normalized || '';
    const partName = rawName ? (PartNameNormalizer.normalizeDisplayName(rawName, pn) || rawName) : '';
    row.part_number = pn;
    row.part_number_display = formatPart(pn);
    row.part_name = partName || null;
    row.landing_page = lang === 'de' ? `/de/ersatzteil/${pn}/` : `/onderdeelnummer/${pn}/`;
    row.commercial_route_url = row.landing_page;
    row.findable = Boolean(catalogPart || resolved);
    row.catalog_status = row.findable ? 'IN_CATALOG' : 'NOT_IN_CATALOG';
    row.compatible_models_count = models.length;
    row.compatible_models_sample = models.slice(0, 5);
    row.direct_buy = buyableNow;
    row.buyable_parts_count = buyableNow ? 1 : 0;
    row.marketplaces_present = mkts;
    row.providers_present = providersFromMarketplaces(mkts);
    row.missing_marketplaces = missingMarketplacesFor(mkts, lang);
    row.missing_providers = missingProvidersFor(mkts, lang);
    row.technical_data_readable = Boolean(partName && (models.length > 0 || resolved));
    row.technical_data_detail = `${partName || 'naam onbekend'}; ${models.length} gedocumenteerde model(len); ${positionCount} positie(s)`;
    row.faster_route_available = positionCount > 0 || models.length > 0;
    row.faster_route_detail = positionCount > 0
      ? `onderdeelpagina linkt naar positiediagram van ${models[0] || 'model'} (${positionCount} positie(s))`
      : (models.length > 0 ? 'onderdeelpagina linkt naar modelonderdelen' : 'geen positie/modelroute');
    row.alternatives_available = models.length > 1;
    row.acquisition_needed = !buyableNow || row.missing_marketplaces.length > 0;
    row.acquisition_priority = clicks > 0 ? 'HOOG' : (impressions >= 2 ? 'MIDDEL' : 'LAAG');
    return row;
  }

  if (cls.intent === 'part_series') {
    const series = cls.series;
    const results = PartCatalogResolver.searchParts(series, 150, { database }) || [];
    const partNumbers = results.map(p => p.part_number);
    const summary = summarizeParts(partNumbers, lang);
    row.part_series = series;
    row.landing_page = `/onderdeelnummer/stihl-${series}/`;
    row.commercial_route_url = `/onderdelen/?q=${encodeURIComponent(queryText)}`;
    row.findable = partNumbers.length > 0;
    row.catalog_status = row.findable ? 'IN_CATALOG' : 'NOT_IN_CATALOG';
    row.direct_buy = summary.buyable_parts_count > 0;
    Object.assign(row, summary);
    row.technical_data_readable = results.length > 0;
    row.technical_data_detail = `${results.length} onderdelen in serie ${series}`;
    row.faster_route_available = results.some(p => (partPositionCount.get(normDigits(p.part_number)) || 0) > 0);
    row.faster_route_detail = row.faster_route_available ? 'positiemaat beschikbaar via onderdeelpagina' : 'geen positie-informatie';
    row.alternatives_available = results.length > 1;
    row.acquisition_needed = results.length > 0 && (!row.direct_buy || summary.missing_marketplaces.length > 0);
    row.acquisition_priority = clicks > 0 ? 'HOOG' : (impressions >= 2 ? 'MIDDEL' : 'LAAG');
    return row;
  }

  if (cls.intent === 'model' || cls.intent === 'model_unmatched' || cls.intent === 'model_component') {
    const model = cls.model;
    if (model) {
      const basePath = getSafeModelPath(model) || `/${model.category_slug || 'modellen'}/${model.slug || model.id}/`;
      const modelPath = basePath.startsWith('/') ? basePath : `/${basePath}`;
      const localizedModelPath = lang === 'de' ? `/de${modelPath}` : modelPath;
      const cid = modelCanonicalId(model);
      let parts = [];
      try {
        parts = PartCatalogResolver.getPartsForModel(cid || normKey(model.slug), null, null, database) || [];
      } catch { parts = []; }
      if (parts.length === 0 && cid && modelParts.has(cid)) {
        parts = [...modelParts.get(cid)].map(pn => ({
          part_number: pn,
          part_name_normalized: catalogByPart.get(pn)?.part_name_nl || catalogByPart.get(pn)?.part_name || ''
        }));
      }
      const partNumbers = parts.map(p => p.part_number);
      const summary = summarizeParts(partNumbers, lang);
      const positioned = partNumbers.filter(pn => (partPositionCount.get(normDigits(pn)) || 0) > 0).length;
      const visualTypes = buildVisualPartGroups(parts.map(p => ({
        part_number: p.part_number,
        part_name_normalized: catalogByPart.get(normDigits(p.part_number))?.part_name_nl || p.part_name_normalized || p.part_name || ''
      })), lang === 'de' ? 'de-DE' : 'nl-NL');
      const specFields = ['displacement_cc', 'power_kw', 'power_hp', 'weight_kg', 'fuel_type', 'chain_pitch', 'oil_mix_ratio', 'voltage_v', 'battery_system']
        .filter(f => model[f] !== undefined && model[f] !== null && model[f] !== '');
      const isComponentScoped = cls.intent === 'model_component';
      row.model_name = model.model_name;
      row.model_slug = model.slug || model.id;
      row.landing_page = localizedModelPath;
      row.commercial_route_url = `${localizedModelPath}${localizedModelPath.endsWith('/') ? '' : '/'}onderdelen/${positioned > 0 ? '#diagram-viewer' : ''}`;
      if (isComponentScoped) {
        row.landing_page = lang === 'de'
          ? `/de/ersatzteile/?q=${encodeURIComponent(queryText)}`
          : `/onderdelen/?q=${encodeURIComponent(queryText)}`;
        row.commercial_route_url = row.landing_page;
      }
      row.findable = parts.length > 0;
      row.catalog_status = row.findable ? 'IN_CATALOG' : 'NOT_IN_CATALOG';
      row.model_parts_count = summary.parts_count;
      row.direct_buy = summary.buyable_parts_count > 0;
      Object.assign(row, summary);
      row.technical_data_readable = parts.length > 0 && (specFields.length > 0 || summary.parts_count > 0);
      row.technical_data_detail = `${summary.parts_count} onderdelen; ${specFields.length} modelspecificatie(s); ${positioned} onderdeel(en) met positie`;
      row.faster_route_available = positioned > 0 || visualTypes.length > 0;
      row.faster_route_detail = `diagramposities: ${positioned}; onderdeeltype-illustraties: ${visualTypes.length} (${visualTypes.map(g => g.label).slice(0, 5).join(', ')})`;
      row.alternatives_available = summary.parts_count > 1 || summary.buyable_parts_count > 1;
      row.acquisition_needed = (!row.findable) || summary.buyable_parts_count === 0 || (summary.buyable_share_pct < 50) || summary.missing_marketplaces.length > 0;
      row.acquisition_priority = clicks > 0 ? 'HOOG' : (impressions >= 10 ? 'HOOG' : (impressions >= 2 ? 'MIDDEL' : 'LAAG'));
      return row;
    }
  }

  // Component queries and unmatched model queries: treat the public parts search
  // as the landing route and check whether matching catalog parts are buyable.
  const searchQuery = String(queryText).replace(/\bstihl\b/ig, '').trim() || queryText;
  let results = [];
  try {
    results = PartCatalogResolver.searchParts(searchQuery, 40, { database }) || [];
  } catch { results = []; }
  const partNumbers = results.map(p => p.part_number);
  const summary = summarizeParts(partNumbers, lang);
  const positioned = partNumbers.filter(pn => (partPositionCount.get(normDigits(pn)) || 0) > 0).length;
  const visualTypes = buildVisualPartGroups(results.map(p => ({
    part_number: p.part_number,
    part_name_normalized: catalogByPart.get(normDigits(p.part_number))?.part_name_nl || p.part_name_normalized || p.part_name || ''
  })), lang === 'de' ? 'de-DE' : 'nl-NL');
  row.landing_page = lang === 'de'
    ? `/de/ersatzteile/?q=${encodeURIComponent(queryText)}`
    : `/onderdelen/?q=${encodeURIComponent(queryText)}`;
  row.commercial_route_url = row.landing_page;
  row.findable = results.length > 0;
  row.catalog_status = row.findable ? 'IN_CATALOG' : 'NOT_IN_CATALOG';
  row.direct_buy = summary.buyable_parts_count > 0;
  Object.assign(row, summary);
  row.technical_data_readable = results.length > 0 && results.some(p => p.part_name_normalized || p.part_name);
  row.technical_data_detail = `${results.length} zoekresultaten; voorbeeld: ${results.slice(0, 3).map(p => `${p.part_number} ${p.part_name_normalized || p.part_name || ''}`.trim()).join(' | ') || 'geen'}`;
  row.faster_route_available = positioned > 0 || visualTypes.length > 0 || summary.buyable_parts_count > 0;
  row.faster_route_detail = `posities: ${positioned}; onderdeeltype-illustraties: ${visualTypes.length}; direct koopbaar: ${summary.buyable_parts_count}`;
  row.alternatives_available = results.length > 1;
  row.acquisition_needed = (!row.findable) || summary.buyable_parts_count === 0 || (summary.buyable_share_pct < 50);
  row.acquisition_priority = clicks > 0 ? 'HOOG' : (impressions >= 10 ? 'HOOG' : (impressions >= 2 ? 'MIDDEL' : 'LAAG'));
  return row;
}

// 1. Classify all GSC rows and select the 100 most important commercial queries.
const allRows = (gsc.rows || []).map(([query, clicks, impressions, avg_position]) => {
  const raw = { query, clicks, impressions, avg_position };
  const cls = classifyQuery(query);
  return { raw, cls };
});
const commercialRows = allRows.filter(r => Boolean(r.cls));
commercialRows.sort((a, b) => {
  const score = (r) => (r.raw.impressions * 10) + (r.raw.clicks * 25) + (r.cls.weight || 0);
  return score(b) - score(a) || String(a.raw.query).localeCompare(String(b.raw.query));
});
const selected = commercialRows.slice(0, 100);
const audited = selected.map(resolveRow);

const intentCounts = {};
for (const row of audited) intentCounts[row.intent] = (intentCounts[row.intent] || 0) + 1;
const sum = (arr, key) => arr.reduce((n, r) => n + (Number(r[key]) || 0), 0);
const countBy = (arr, pred) => arr.filter(pred).length;
const providerTotals = {};
const providerBuyable = {};
for (const row of audited) {
  if (row.part_number) {
    for (const p of row.providers_present || []) providerBuyable[p] = (providerBuyable[p] || 0) + 1;
  }
}
const selectedClicks = sum(audited, 'clicks');
const selectedImpressions = sum(audited, 'impressions');
const ga4CrossCheck = ga4Evidence ? {
  source: ga4Evidence.source,
  period: ga4Evidence.period,
  top_organic_landing_pages: ga4Evidence.top_organic_landing_pages || [],
  note: ga4Evidence.note || 'GA4 is actuele cross-check voor vindbaarheid; GSC-queryselectie gebruikt de laatste beschikbare GSC-export.'
} : null;

const audit = {
  schema_version: 'ux2-gsc-conversion-audit-v1',
  generated_at: new Date().toISOString(),
  gsc: {
    export_file: 'data/gsc/gsc_export_2026-11-02_2026-11-29.json',
    period: `${gsc.start_date}..${gsc.end_date}`,
    data_state: gsc.data_state,
    property: gsc.property,
    source: gsc.source,
    live_sync_status: 'BLOCKED_NO_CREDENTIALS',
    live_sync_log: 'output/ux2/gsc_sync_attempt.log',
    live_sync_note: 'Actuele GSC-sync vereist GSC_SERVICE_ACCOUNT_JSON/GSC_CLIENT_EMAIL/GSC_PRIVATE_KEY of OAuth-refresh; die credentials zijn niet beschikbaar. Er zijn dus geen live GSC-cijfers gebruikt.',
    rows_total: gsc.row_count,
    commercial_candidates: commercialRows.length,
    selected_for_audit: selected.length,
    selected_clicks: selectedClicks,
    selected_impressions: selectedImpressions,
    property_totals: gsc.property_totals || null
  },
  current_production_cross_check: {
    buyable_snapshot_generated_at: buyable.generatedAt,
    buyable_unique_parts: buyable.unique_parts_count,
    amazon_active_parts: buyable.amazon_active_parts_count,
    ebay_active_parts: buyable.ebay_active_parts_count,
    bol_active_parts: buyable.bol_active_parts_count,
    coverage_generated_at: coverage.generated_at || null,
    ga4: ga4CrossCheck
  },
  summary: {
    audited_queries: audited.length,
    intents: intentCounts,
    findable: countBy(audited, r => r.findable),
    direct_buy_possible: countBy(audited, r => r.direct_buy),
    technical_data_readable: countBy(audited, r => r.technical_data_readable),
    faster_route_available: countBy(audited, r => r.faster_route_available),
    alternatives_available: countBy(audited, r => r.alternatives_available),
    acquisition_needed: countBy(audited, r => r.acquisition_needed),
    part_queries_with_direct_buy: countBy(audited.filter(r => r.part_number), r => r.direct_buy),
    part_queries_total: countBy(audited, r => Boolean(r.part_number)),
    part_provider_buyable_counts: providerBuyable
  },
  queries: audited
};

// 2. Acquisition handoff: deduplicated actionable targets, no register writes.
const partTargets = new Map();
for (const row of audited) {
  if (!row.part_number || !row.acquisition_needed) continue;
  const key = row.part_number;
  const existing = partTargets.get(key) || {
    part_number: key,
    part_number_display: row.part_number_display,
    part_name: row.part_name,
    catalog_status: row.catalog_status,
    gsc_queries: [],
    impressions: 0,
    clicks: 0,
    priority_score: 0,
    acquisition_priority: row.acquisition_priority,
    existing_marketplaces: [],
    existing_providers: [],
    missing_marketplaces: [],
    missing_providers: [],
    target_languages: [],
    landing_pages: [],
    compatible_models_count: row.compatible_models_count || 0,
    compatible_models_sample: row.compatible_models_sample || [],
    source: 'GSC_CONVERSION_AUDIT'
  };
  existing.gsc_queries.push(row.query);
  existing.impressions += row.impressions;
  existing.clicks += row.clicks;
  existing.priority_score += row.priority_score;
  existing.target_languages = uniqueSorted([...(existing.target_languages || []), row.target_language]);
  existing.landing_pages = uniqueSorted([...(existing.landing_pages || []), row.landing_page]);
  existing.existing_marketplaces = uniqueSorted([...existing.existing_marketplaces, ...(row.marketplaces_present || [])]);
  existing.existing_providers = uniqueSorted([...existing.existing_providers, ...(row.providers_present || [])]);
  existing.missing_marketplaces = uniqueSorted([...existing.missing_marketplaces, ...(row.missing_marketplaces || [])]);
  existing.missing_providers = uniqueSorted([...existing.missing_providers, ...(row.missing_providers || [])]);
  if (row.acquisition_priority === 'HOOG') existing.acquisition_priority = 'HOOG';
  else if (row.acquisition_priority === 'MIDDEL' && existing.acquisition_priority === 'LAAG') existing.acquisition_priority = 'MIDDEL';
  partTargets.set(key, existing);
}
const partTargetList = [...partTargets.values()]
  .map(t => ({
    ...t,
    gsc_queries: uniqueSorted(t.gsc_queries),
    acquisition_priority: t.acquisition_priority === 'HOOG' ? 'HOOG' : (t.impressions >= 1 && t.missing_marketplaces.length >= 2 ? 'MIDDEL' : t.acquisition_priority)
  }))
  .sort((a, b) => b.priority_score - a.priority_score || b.impressions - a.impressions || a.part_number.localeCompare(b.part_number));

const modelTargets = [];
for (const row of audited) {
  if (!row.model_name || !row.acquisition_needed) continue;
  modelTargets.push({
    model_name: row.model_name,
    model_slug: row.model_slug,
    gsc_queries: [row.query],
    impressions: row.impressions,
    clicks: row.clicks,
    priority_score: row.priority_score,
    acquisition_priority: row.acquisition_priority,
    model_parts_count: row.model_parts_count || 0,
    buyable_parts_count: row.buyable_parts_count || 0,
    buyable_share_pct: row.buyable_share_pct || 0,
    existing_providers: row.providers_present || [],
    missing_marketplaces: row.missing_marketplaces || [],
    missing_providers: row.missing_providers || [],
    landing_page: row.landing_page,
    source: 'GSC_CONVERSION_AUDIT'
  });
}
modelTargets.sort((a, b) => b.priority_score - a.priority_score || a.model_name.localeCompare(b.model_name));

const searchTargets = audited
  .filter(r => !r.part_number && !r.model_name && r.acquisition_needed)
  .map(r => ({
    query: r.query,
    intent: r.intent,
    impressions: r.impressions,
    clicks: r.clicks,
    priority_score: r.priority_score,
    acquisition_priority: r.acquisition_priority,
    findable: r.findable,
    results_count: r.parts_count || 0,
    buyable_parts_count: r.buyable_parts_count || 0,
    failed_search: !r.findable,
    existing_providers: r.providers_present || [],
    missing_marketplaces: r.missing_marketplaces || [],
    missing_providers: r.missing_providers || [],
    landing_page: r.landing_page,
    source: 'GSC_CONVERSION_AUDIT'
  }))
  .sort((a, b) => b.priority_score - a.priority_score);

const handoff = {
  schema_version: 'ux2-gsc-acquisition-handoff-v1',
  generated_at: new Date().toISOString(),
  recipient: 'parallelle acquisitieagent (Amazon / eBay / Bol.com)',
  source_audit: 'output/ux2/gsc_conversion_audit.json',
  gsc_period: `${gsc.start_date}..${gsc.end_date}`,
  gsc_currency_note: 'Laatste beschikbare GSC-export (historisch); live GSC-sync is geblokkeerd zonder credentials. GA4 dient als actuele cross-check.',
  rules: [
    'Alleen kandidaten leveren; geen aanbieding als actief of geverifieerd publiceren zonder bestaande Two-Gate-verificatie.',
    'Behoud ACTIVE-status, lokale levering (Amazon NL/DE, eBay NL/DE, Bol.com NL), trackings-ID\'s en de centrale affiliate-engine.',
    'Geen prijzen, voorraad, levertijden, ratings of posities verzinnen.',
    'Geen extra eBay API-verbruik; geen gesimuleerde affiliateklikken of testaankopen.',
    'NL/DE-pariteit behouden; Bol.com alleen voor de NL-markt.'
  ],
  summary: {
    part_targets: partTargetList.length,
    part_targets_hoog: partTargetList.filter(t => t.acquisition_priority === 'HOOG').length,
    part_targets_without_any_direct_offer: partTargetList.filter(t => t.existing_marketplaces.length === 0).length,
    model_coverage_targets: modelTargets.length,
    search_targets: searchTargets.length,
    missing_by_marketplace: partTargetList.reduce((acc, t) => {
      for (const m of t.missing_marketplaces) acc[m] = (acc[m] || 0) + 1;
      return acc;
    }, {})
  },
  part_targets: partTargetList,
  model_coverage_targets: modelTargets,
  search_offer_targets: searchTargets,
  ga4_cross_check: ga4CrossCheck
};

fs.writeFileSync(path.join(outDir, 'gsc_conversion_audit.json'), JSON.stringify(audit, null, 2));
fs.writeFileSync(path.join(outDir, 'gsc_acquisition_handoff.json'), JSON.stringify(handoff, null, 2));

const mdRows = partTargetList.slice(0, 30).map(t => `| ${t.part_number_display} | ${t.part_name || '—'} | ${t.gsc_queries.join('; ')} | ${t.impressions} | ${t.clicks} | ${t.existing_marketplaces.join(', ') || 'geen'} | ${t.missing_marketplaces.join(', ') || '—'} | ${t.acquisition_priority} |`).join('\n');
const md = `# UX-2 — GSC acquisitiehandoff (ontbrekende aanbiedingen)

**Bron:** laatste final GSC-export \`${gsc.start_date}..${gsc.end_date}\` (property \`${gsc.property}\`, ${gsc.row_count} queries, ${gsc.property_totals?.impressions || 0} impressies, ${gsc.property_totals?.clicks || 0} klikken). Live GSC-sync is geblokkeerd zonder credentials (\`BLOCKED_NO_CREDENTIALS\`). GA4-landingspagina's zijn de actuele cross-check.

**Doel:** parallelle acquisitieagent Amazon / eBay / Bol.com. Deze lijst bevat alleen kandidaten; bestaande Two-Gate-verificatie, ACTIVE-status, leveringsregels en affiliate-engine blijven leidend.

## Samenvatting

- Geauditeerde commerciële GSC-zoekopdrachten: ${audit.gsc.selected_for_audit} van ${audit.gsc.commercial_candidates} commerciële kandidaten (${gsc.row_count} totale rijen).
- Onderdeelnummers met missende marktplaats(en): ${partTargetList.length} (waarvan ${handoff.summary.part_targets_hoog} hoge prioriteit, ${handoff.summary.part_targets_without_any_direct_offer} zonder enige directe aanbieding).
- Modeltargets met onvolledige koopdekking: ${modelTargets.length}; zoekopdrachten met onvoldoende koopbare resultaten: ${searchTargets.length}.
- Missende marktplaatsen over part-targets: ${Object.entries(handoff.summary.missing_by_marketplace).map(([m, n]) => `${m}: ${n}`).join(', ') || 'geen'}.
- Vindbaar: ${audit.summary.findable}/${audit.summary.audited_queries}; direct koopbaar: ${audit.summary.direct_buy_possible}/${audit.summary.audited_queries}; technische data begrijpelijk: ${audit.summary.technical_data_readable}; snellere route: ${audit.summary.faster_route_available}; alternatieven: ${audit.summary.alternatives_available}.

## Top part-targets (eerste 30)

| Onderdeel | Naam | GSC-query's | Impressies | Klikken | Bestaande marktplaatsen | Ontbreekt | Prioriteit |
|---|---|---|---|---:|---:|---|---|---|
${mdRows || '| — | — | — | 0 | 0 | — | — | — |'}

## Bestanden

- Volledige audit: \`output/ux2/gsc_conversion_audit.json\`
- Machineleesbare handoff: \`output/ux2/gsc_acquisition_handoff.json\`

## Aandachtspunten voor acquisitie

1. Gebruik uitsluitend bestaande verificatiecategorieën en bronbewijs; geen aannames over pasvorm of levering.
2. Bol.com blijft NL-only; DE-doelen krijgen Amazon.de/eBay.de-targets.
3. Meld ontbrekende bronnen terug in het bestaande coördinatieregister; pas geen bestaande ACTIVE-aanbiedingen aan zonder bewijs.
4. Herhaal geen reeds afgeronde bronaudits zonder nieuwe informatie.
`;
fs.writeFileSync(path.join(outDir, 'GSC_ACQUISITION_HANDOFF.md'), md);

console.log(JSON.stringify({
  selected: audit.gsc.selected_for_audit,
  commercial_candidates: audit.gsc.commercial_candidates,
  summary: audit.summary,
  handoff: handoff.summary
}, null, 2));
