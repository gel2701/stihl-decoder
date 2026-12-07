/**
 * scripts/phase104b_import_gsc.mjs
 *
 * Importeert de volledige GSC-export (2–29 november 2026) en genereert de
 * runtime-baseline voor de keywordengine.
 *
 * - Bron van waarheid: `data/gsc/gsc_export_2026-11-02_2026-11-29.json`.
 * - Uitvoer: `data/gsc/phase104_keyword_baseline.json` (schema 2.0.0) en
 *   `reports/phase104b_gsc_analysis.json`.
 * - Niets wordt aangevuld of geschat: onbekende waarden blijven null.
 * - Doel-URL's komen uitsluitend uit bestaande canonieke pagina's.
 *
 * Gebruik: node scripts/phase104b_import_gsc.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

import {
  buildKeywordMapping,
  classifySearchIntent,
  extractModelToken,
  normalizeModelName,
  normalizePartNumber,
  normalizeQueryKey,
  parseModelName,
  SEARCH_INTENTS
} from '../src/seo/KeywordIntelligence.js';
import { getAllIndexablePartsList } from '../src/seo/PartIndexationRegistry.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { getCanonicalPartSeriesCodes } from '../src/publicationRules.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const exportArg = process.argv.find((arg) => arg.startsWith('--export='));
const exportPath = exportArg
  ? path.resolve(rootDir, exportArg.slice('--export='.length))
  : path.join(rootDir, 'data', 'gsc', 'gsc_export_2026-11-02_2026-11-29.json');
const dbPath = path.join(rootDir, 'data', 'stihl_database.db');
const baselinePath = path.join(rootDir, 'data', 'gsc', 'phase104_keyword_baseline.json');
const reportPath = path.join(rootDir, 'reports', 'phase104b_gsc_analysis.json');

const PRIORITY_MODELS = {
  P1: ['BG 86', 'MS 201', 'MS 200', 'BR 600', 'MS 210', 'MS 440', 'MS 261'],
  P2: ['BR 500', 'MS 880', 'MS 362', 'MS 170', 'MS 461', 'FS 80', 'BR 800'],
  P3: ['FS 100', 'MS 390', 'MS 250', 'FS 90', 'MS 181', 'MS 361']
};

const PARTS_TARGET_INTENTS = [
  SEARCH_INTENTS.PARTS_CATALOG,
  SEARCH_INTENTS.PARTS_DIAGRAM,
  SEARCH_INTENTS.PART_NUMBER_LOOKUP
];

const PART_PAGE_BASE = '/onderdeelnummer/';
const PARTS_SEARCH_BASE = '/onderdelen/?q=';

function readExport() {
  const raw = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
  if (!Array.isArray(raw.rows)) throw new Error('Export bevat geen rows-array');
  const rows = raw.rows.map((row) => {
    if (!Array.isArray(row) || typeof row[0] !== 'string') {
      throw new Error(`Ongeldige exportrij: ${JSON.stringify(row)}`);
    }
    const [query, clicks, impressions, averagePosition] = row;
    if (!Number.isFinite(clicks) || !Number.isFinite(impressions) || !Number.isFinite(averagePosition)) {
      throw new Error(`Exportrij zonder geldige metrieken: ${JSON.stringify(row)}`);
    }
    return {
      query,
      clicks,
      impressions,
      average_position: averagePosition,
      ctr: impressions > 0 ? clicks / impressions : null
    };
  });
  if (raw.row_count !== rows.length) {
    throw new Error(`row_count ${raw.row_count} wijkt af van ${rows.length} rijen`);
  }
  return { meta: raw, rows };
}

function loadDatabase() {
  if (!fs.existsSync(dbPath)) return null;
  const db = new Database(dbPath, { readonly: true });
  const models = db.prepare('SELECT id, model_name, slug, category_slug, category, series_code FROM models').all();
  const fitmentRows = db.prepare('SELECT canonical_model_id, COUNT(*) AS fitments, COUNT(DISTINCT part_number) AS parts FROM model_part_fitments GROUP BY canonical_model_id').all();
  db.close();
  return { models, fitments: new Map(fitmentRows.map((row) => [row.canonical_model_id, row])) };
}

function buildFamilies(database) {
  const families = new Map();
  if (!database) return families;

  for (const model of database.models) {
    const parsed = parseModelName(model.model_name);
    if (!parsed) continue;
    const normalizedId = String(model.id || '').replace(/^stihl_/, '');
    const fitments = database.fitments.get(normalizedId) || { fitments: 0, parts: 0 };
    let hasParts = (fitments.fitments || 0) > 0;
    let sectionCount = 0;
    let partCount = fitments.parts || 0;
    try {
      hasParts = PartCatalogResolver.hasPartsForModel(model, database);
      const sections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
      sectionCount = Array.isArray(sections) ? sections.length : 0;
      partCount = Array.isArray(sections)
        ? sections.reduce((total, section) => total + (Array.isArray(section.parts) ? section.parts.length : 0), 0)
        : partCount;
    } catch (_) {
      // Val terug op de fitment-telling wanneer de resolver niet beschikbaar is.
    }
    if (!families.has(parsed.family)) {
      families.set(parsed.family, {
        family: parsed.family,
        number: parsed.number,
        prefix: parsed.prefix,
        category_slug: model.category_slug || null,
        pages: []
      });
    }
    families.get(parsed.family).pages.push({
      model: model.model_name,
      model_id: model.id,
      slug: model.slug,
      category_slug: model.category_slug || null,
      series_code: model.series_code || null,
      variant: parsed.variant,
      parts_count: partCount,
      section_count: sectionCount,
      fitments_count: fitments.fitments || 0,
      parts_available: Boolean(hasParts) && (sectionCount > 0 || partCount > 0)
    });
  }

  for (const family of families.values()) {
    family.pages.sort((a, b) => (b.parts_count - a.parts_count) || String(a.model).localeCompare(String(b.model)));
    family.base_page = family.pages.find((page) => !page.variant) || null;
    family.representative_page = family.pages.find((page) => page.parts_available) || family.pages[0] || null;
    family.variants = [...new Set(family.pages.map((page) => page.variant).filter(Boolean))];
    family.has_dedicated_pages = family.pages.length > 1;
  }
  return families;
}

function pageUrl(page) {
  if (!page || !page.slug) return null;
  const category = page.category_slug || 'kettingzagen';
  return `/${category}/${page.slug}/`;
}

function partsUrl(page) {
  if (!page || !page.slug || !page.parts_available) return null;
  const category = page.category_slug || 'kettingzagen';
  return `/${category}/${page.slug}/onderdelen/`;
}

function partsSearchUrl(familyName) {
  return `${PARTS_SEARCH_BASE}${encodeURIComponent(familyName)}`;
}

/**
 * Kiest de bestaande pagina voor een modeltoken binnen de familie.
 * Varianten met een eigen pagina blijven daar; varianten zonder eigen pagina
 * vallen terug op de familiepagina en worden als zodanig gelabeld.
 */
function resolveFamilyPage(family, token) {
  if (!family) return { page: null, resolution: 'NO_FAMILY' };

  const wantedVariant = token.variant || null;
  if (wantedVariant) {
    const exact = family.pages.find((page) => (page.variant || '') === wantedVariant);
    if (exact) return { page: exact, resolution: 'VARIANT_PAGE' };
    const representative = family.representative_page;
    return {
      page: representative,
      resolution: representative ? (representative.variant ? 'FAMILY_VARIANT_PAGE' : 'FAMILY_BASE_PAGE') : 'NO_PAGE',
      variant_without_own_page: true
    };
  }

  if (family.base_page) return { page: family.base_page, resolution: 'BASE_PAGE' };
  const representative = family.representative_page;
  return {
    page: representative,
    resolution: representative ? 'FAMILY_REPRESENTATIVE_PAGE' : 'NO_PAGE',
    variant_without_own_page: Boolean(representative && representative.variant)
  };
}

function resolveTarget(query, classification, context) {
  const {
    families,
    familyNumberIndex,
    indexablePartNumbers,
    catalogPartNumbers,
    canonicalSeriesCodes
  } = context;

  const normalizedQuery = normalizeQueryKey(query);

  // 1. Volledig onderdeelnummer of concrete onderdeelvraag.
  if (classification.partNumber) {
    if (indexablePartNumbers.has(classification.partNumber)) {
      return {
        target_url: `${PART_PAGE_BASE}${classification.partNumber}/`,
        target_source: 'PART_PAGE',
        target_intent: SEARCH_INTENTS.PART_NUMBER_LOOKUP
      };
    }
    // Het onderdeel bestaat wel in de catalogus maar heeft geen eigen
    // indexeerbare pagina: de bestaande onderdelenzoekpagina toont het exacte
    // resultaat en is dan het enige correcte doel. Bestaat het onderdeel niet,
    // dan blijft de vraag zonder doel staan in plaats van naar een lege
    // zoekpagina te wijzen.
    if (catalogPartNumbers && catalogPartNumbers.has(classification.partNumber)) {
      return {
        target_url: `${PARTS_SEARCH_BASE}${classification.partNumber}`,
        target_source: 'PART_SEARCH',
        target_intent: SEARCH_INTENTS.PART_NUMBER_LOOKUP
      };
    }
    return {
      target_url: null,
      target_source: 'NO_PART_PAGE',
      target_intent: SEARCH_INTENTS.PART_NUMBER_LOOKUP
    };
  }

  // 2. Serienummer-prefix (4 cijfers, eventueel met uitvoeringssuffix).
  const seriesMatch = /^(\d{4})(?:[\s/-]+\d{2,3})?(?:[\s-]*[a-z])?$/.exec(normalizedQuery);
  if (seriesMatch) {
    const code = seriesMatch[1];
    if (canonicalSeriesCodes.has(code)) {
      return {
        target_url: `${PART_PAGE_BASE}stihl-${code}/`,
        target_source: 'SERIES_HUB',
        target_intent: SEARCH_INTENTS.PARTS_CATALOG
      };
    }
    return { target_url: null, target_source: 'NO_SERIES_HUB', target_intent: SEARCH_INTENTS.PARTS_CATALOG };
  }

  // 3. Modelvraag: bestaande modelpagina of onderdelenpagina.
  const token = classification.modelToken;
  if (token) {
    const numericCandidates = familyNumberIndex.get(token.number) || [];
    const msCandidate = numericCandidates.filter((name) => name.startsWith('MS '));
    const ambiguousFamily = numericCandidates.length > 1
      ? (msCandidate.length === 1 ? families.get(msCandidate[0]) : null)
      : (numericCandidates.length === 1 ? families.get(numericCandidates[0]) : null);
    // Een aaneengeschreven suffix kan de serieprefix zijn ("600br" = BR 600).
    const swappedFamily = token.variant && families.has(`${token.variant} ${token.number}`)
      ? families.get(`${token.variant} ${token.number}`)
      : null;
    const family = families.get(token.baseModel)
      || (token.family ? families.get(`${token.family} ${token.number}`) : null)
      || swappedFamily
      || ambiguousFamily;

    // Een los modelnummer ("stihl 261") is alleen ondubbelzinnig voor de
    // kettingzaagserie MS of voor een legacy cijfermodel; anders is context nodig.
    if (family && !token.family && !swappedFamily && family.prefix !== 'MS' && family.prefix !== null && !buildCategoryFromQuery(query)) {
      return {
        target_url: null,
        target_source: 'BARE_NUMBER_WITHOUT_CONTEXT',
        target_intent: SEARCH_INTENTS.MODEL_IDENTIFICATION,
        family,
        page: null,
        resolution: 'BARE_NUMBER_WITHOUT_CONTEXT'
      };
    }

    if (!family) {
      return {
        target_url: null,
        target_source: 'NO_MODEL_FAMILY_IN_DATABASE',
        target_intent: SEARCH_INTENTS.MODEL_IDENTIFICATION
      };
    }

    const resolvedToken = swappedFamily ? { ...token, variant: null } : token;
    const resolvedPage = resolveFamilyPage(family, resolvedToken);
    const page = resolvedPage.page;
    const familyToken = { family: family.family, variant: token.variant || null };

    if (PARTS_TARGET_INTENTS.includes(classification.intent)) {
      const ownParts = page ? partsUrl(page) : null;
      if (ownParts) {
        return {
          target_url: ownParts,
          target_source: 'MODEL_PARTS_PAGE',
          target_intent: classification.intent,
          family,
          page,
          resolution: resolvedPage.resolution
        };
      }
      // De onderdelenpagina van een andere uitvoering mag alleen gebruikt worden
      // wanneer de gevraagde uitvoering zelf geen eigen pagina heeft.
      const familyPartsPage = resolvedPage.variant_without_own_page && family.representative_page
        ? partsUrl(family.representative_page)
        : null;
      if (familyPartsPage) {
        return {
          target_url: familyPartsPage,
          target_source: 'FAMILY_PARTS_PAGE',
          target_intent: classification.intent,
          family,
          page: family.representative_page,
          resolution: resolvedPage.resolution
        };
      }
      return {
        target_url: partsSearchUrl(resolvedPage.variant_without_own_page || !page ? family.family : page.model),
        target_source: 'PARTS_SEARCH',
        target_intent: classification.intent,
        family,
        page,
        resolution: resolvedPage.resolution
      };
    }

    const modelPageUrl = pageUrl(page);
    if (modelPageUrl) {
      return {
        target_url: modelPageUrl,
        target_source: 'MODEL_PAGE',
        target_intent: classification.intent,
        family,
        page,
        resolution: resolvedPage.resolution
      };
    }
    return {
      target_url: null,
      target_source: 'NO_MODEL_PAGE',
      target_intent: classification.intent,
      family,
      page: null,
      resolution: resolvedPage.resolution
    };
  }

  // 4. Algemene onderdelenvraag zonder modeltoken.
  if (PARTS_TARGET_INTENTS.includes(classification.intent)) {
    const category = classification.categorySlug || (buildCategoryFromQuery(query) || {}).category_slug;
    if (category) {
      return { target_url: `/${category}/`, target_source: 'CATEGORY_PAGE', target_intent: SEARCH_INTENTS.PARTS_CATALOG };
    }
    return { target_url: PART_PAGE_BASE, target_source: 'PARTS_HUB', target_intent: classification.intent };
  }

  // 5. Categorievraag zonder modeltoken.
  if (classification.categorySlug) {
    return {
      target_url: `/${classification.categorySlug}/`,
      target_source: 'CATEGORY_PAGE',
      target_intent: SEARCH_INTENTS.CATEGORY_OVERVIEW
    };
  }
  if (classification.intent === SEARCH_INTENTS.DATABASE_COVERAGE) {
    return { target_url: '/database-monitor/', target_source: 'DATABASE_MONITOR', target_intent: classification.intent };
  }
  if (classification.intent === SEARCH_INTENTS.SERIAL_NUMBER) {
    return { target_url: '/', target_source: 'DECODER_HOME', target_intent: classification.intent };
  }
  if (classification.intent === SEARCH_INTENTS.PRODUCTION_YEAR) {
    return { target_url: '/', target_source: 'DECODER_HOME', target_intent: classification.intent };
  }

  return { target_url: null, target_source: 'NO_LANDING_PAGE', target_intent: classification.intent };
}

function buildCategoryFromQuery(query) {
  const normalized = String(query || '').toLowerCase();
  const rules = [
    { pattern: /kettingzaag|chainsaw|motorsaege|motorsäge|ms\s*series/, category_slug: 'kettingzagen' },
    { pattern: /bosmaaier|trimmer|freischneider/, category_slug: 'bosmaaiers' },
    { pattern: /bladblazer|laubblaser|rugblazer|blazer/, category_slug: 'bladblazers' },
    { pattern: /heggenschaar|heckenschere/, category_slug: 'heggenscharen' },
    { pattern: /doorslijper|trennschleifer/, category_slug: 'doorslijpers' },
    { pattern: /nevelspuit|spritzgeraet/, category_slug: 'nevelspuiten' }
  ];
  return rules.find((rule) => rule.pattern.test(normalized)) || null;
}

function languageSignal(query) {
  const normalized = String(query || '').toLowerCase();
  if (/\b(ersatzteile|technische daten|delekatalog|teilekatalog|baujahr|seriennummer entschlüsseln|vue eclatee|eclatee)\b/.test(normalized)) return 'DE';
  if (/\b(parts|lookup|spare parts|carburetor|genuine|specs)\b/.test(normalized)) return 'EN';
  return 'NL';
}

/**
 * Onderdeelnummers die werkelijk in de catalogus staan. Zij krijgen een
 * bestaand doel (de onderdelenzoekpagina) in plaats van een lege status.
 */
function buildCatalogPartNumberSet() {
  const numbers = new Set();
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'parts_catalog.json'), 'utf8'));
    const parts = Array.isArray(raw) ? raw : (raw.parts || []);
    for (const part of parts) {
      const normalized = normalizePartNumber(part.part_number || part.number || '');
      if (normalized) numbers.add(normalized);
    }
  } catch (_) {
    // Zonder catalogus blijft de fallback leeg; er wordt dan niets toegewezen.
  }
  return numbers;
}

function buildSeriesCodeSet() {
  try {
    const models = loadDatabase()?.models || [];
    const codes = getCanonicalPartSeriesCodes({ models });
    if (Array.isArray(codes) && codes.length > 0) return new Set(codes.map(String));
  } catch (_) {
    // Val terug op de series-prefix van de indexeerbare onderdelen.
  }
  const fallback = new Set();
  for (const part of getAllIndexablePartsList()) {
    const digits = String(part.part_number || '');
    if (digits.length === 11) fallback.add(digits.slice(0, 4));
  }
  return fallback;
}

function main() {
  const { meta, rows } = readExport();
  const database = loadDatabase();
  const families = buildFamilies(database);
  const familyNumberIndex = new Map();
  for (const family of families.values()) {
    if (!familyNumberIndex.has(family.number)) familyNumberIndex.set(family.number, []);
    familyNumberIndex.get(family.number).push(family.family);
  }

  const indexablePartNumbers = new Set(getAllIndexablePartsList().map((part) => normalizePartNumber(part.part_number)).filter(Boolean));
  const catalogPartNumbers = buildCatalogPartNumberSet();
  const canonicalSeriesCodes = buildSeriesCodeSet();

  const measuredImpressions = rows.reduce((total, row) => total + row.impressions, 0);
  const measuredClicks = rows.reduce((total, row) => total + row.clicks, 0);
  const uniqueQueries = new Set(rows.map((row) => row.query)).size;

  if (rows.length !== meta.row_count) throw new Error('Rijtelling wijkt af van de export');
  if (uniqueQueries !== rows.length) throw new Error('Dubbele zoekvragen in de export');

  const mapped = [];
  const unmapped = [];
  const partNumbersIndex = {};
  const targetSet = new Set();

  for (const row of rows) {
    const classification = classifySearchIntent(row.query);
    const resolved = resolveTarget(row.query, classification, {
      families,
      familyNumberIndex,
      indexablePartNumbers,
      catalogPartNumbers,
      canonicalSeriesCodes
    });
    const family = resolved.family || null;
    const page = resolved.page || null;
    const token = classification.modelToken || extractModelToken(row.query);
    const canonicalModel = family && token
      ? (token.variant ? `${token.baseModel} ${token.variant}` : token.baseModel)
      : null;
    const variant = token ? token.variant || null : null;

    const entry = {
      query: row.query,
      model_family: family ? family.family : null,
      canonical_model: canonicalModel,
      model_variant: variant,
      page_model: page ? page.model : null,
      page_slug: page ? page.slug : null,
      page_url: page ? pageUrl(page) : null,
      parts_page_url: page ? partsUrl(page) : null,
      part_number: classification.partNumber || null,
      language_signal: languageSignal(row.query),
      impressions: row.impressions,
      clicks: row.clicks,
      ctr: row.ctr,
      average_position: row.average_position,
      target: resolved.target_url,
      target_source: resolved.target_source,
      search_intent: resolved.target_intent || classification.intent,
      solution: resolved.resolution || null,
      variant_without_own_page: Boolean(resolved.family && page && token && token.variant
        && (page.variant || null) !== token.variant)
    };

    if (entry.target) {
      targetSet.add(entry.target);
      mapped.push(entry);
    } else {
      unmapped.push(entry);
    }
    if (entry.part_number) {
      partNumbersIndex[entry.part_number] = entry.target || null;
    }
  }

  const usedFamilyNames = new Set();
  for (const entry of mapped.concat(unmapped)) {
    if (entry.model_family) usedFamilyNames.add(entry.model_family);
  }
  for (const tier of Object.keys(PRIORITY_MODELS)) {
    for (const model of PRIORITY_MODELS[tier]) {
      if (families.has(model)) usedFamilyNames.add(model);
    }
  }

  const familySummaries = [...families.values()]
    .filter((family) => usedFamilyNames.has(family.family))
    .map((family) => {
    const familyRows = rows.filter((row) => resolvedFamilyOf(row.query) === family.family);
    const impressions = familyRows.reduce((total, row) => total + row.impressions, 0);
    return {
      family: family.family,
      number: family.number,
      prefix: family.prefix,
      category_slug: family.category_slug,
      pages: family.pages.map((page) => ({
        model: page.model,
        slug: page.slug,
        variant: page.variant,
        section_count: page.section_count,
        parts_count: page.parts_count,
        fitments_count: page.fitments_count,
        parts_available: page.parts_available,
        url: pageUrl(page),
        parts_url: partsUrl(page)
      })),
      variants: family.variants,
      has_dedicated_variant_pages: family.pages.length > 1,
      query_count: familyRows.length,
      impressions,
      clicks: familyRows.reduce((total, row) => total + row.clicks, 0)
    };
  });

  function resolvedFamilyOf(query) {
    const classification = classifySearchIntent(query);
    const token = classification.modelToken;
    if (!token) return null;
    if (families.has(token.baseModel)) return token.baseModel;
    const byNumber = familyNumberIndex.get(token.number) || [];
    return byNumber.length === 1 ? byNumber[0] : null;
  }

  const intents = {};
  for (const entry of [...mapped, ...unmapped]) {
    intents[entry.search_intent] = (intents[entry.search_intent] || 0) + 1;
  }

  const priorityCoverage = [];
  for (const tier of ['P1', 'P2', 'P3']) {
    for (const model of PRIORITY_MODELS[tier]) {
      const family = families.get(model) || null;
      const familyRows = rows.filter((row) => resolvedFamilyOf(row.query) === model);
      priorityCoverage.push({
        model,
        tier,
        family_exists: Boolean(family),
        pages: family ? family.pages.map((page) => page.model) : [],
        query_count: familyRows.length,
        impressions: familyRows.reduce((total, row) => total + row.impressions, 0),
        status: family
          ? (familyRows.length > 0 ? 'MEASURED_FAMILY' : (family.pages.length > 0 ? 'MODEL_PAGE_WITHOUT_MEASURED_QUERY' : 'NO_MEASURED_QUERY'))
          : 'NO_MODEL_PAGE'
      });
    }
  }

  const baseline = {
    schema_version: '2.0.0',
    phase: '104b',
    property: meta.property,
    source: 'GSC_EXPORT',
    source_file: path.relative(rootDir, exportPath),
    data_state: meta.data_state || null,
    search_type: meta.search_type || 'web',
    measurement: {
      start: meta.start_date,
      end: meta.end_date,
      impressions: meta.property_totals?.impressions ?? null,
      clicks: meta.property_totals?.clicks ?? null,
      ctr: meta.property_totals?.ctr ?? null,
      average_position: meta.property_totals?.average_position ?? null,
      unique_queries_visible: rows.length,
      visible_query_impressions: measuredImpressions,
      visible_query_clicks: measuredClicks,
      visible_query_ctr: measuredImpressions > 0 ? measuredClicks / measuredImpressions : null
    },
    notes: meta.notes || [],
    priority_models: PRIORITY_MODELS,
    part_numbers: partNumbersIndex,
    model_families: familySummaries,
    model_registry: [...families.values()].filter((family) => usedFamilyNames.has(family.family)).map((family) => ({
      model: family.family,
      family: family.family,
      number: family.number,
      variant: null,
      page_model: family.base_page ? family.base_page.model : (family.representative_page ? family.representative_page.model : null),
      page_slug: family.base_page ? family.base_page.slug : (family.representative_page ? family.representative_page.slug : null),
      category: family.category_slug,
      parts_available: Boolean(family.representative_page && family.representative_page.parts_available),
      pages: family.pages.map((page) => ({
        model: page.model,
        slug: page.slug,
        variant: page.variant,
        parts_available: page.parts_available
      }))
    })),
    queries: mapped.concat(unmapped)
  };

  fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
  fs.writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`, 'utf8');

  // De rapportage gebruikt dezelfde engine als de site, zodat tellers niet uiteenlopen
  // wanneer de engine een doel aanvult dat tijdens de import nog niet bekend was.
  const runtimeMapping = buildKeywordMapping(JSON.parse(fs.readFileSync(baselinePath, 'utf8')));
  const runtimeRows = runtimeMapping.rows;
  const runtimeMapped = runtimeRows.filter((entry) => Boolean(entry.target_url));
  const runtimeUnmapped = runtimeRows.filter((entry) => !entry.target_url);
  const runtimeTargets = new Set(runtimeMapped.map((entry) => entry.target_url));

  const report = {
    schema_version: '1.0.0',
    phase: '104b',
    property: meta.property,
    measurement: baseline.measurement,
    export: {
      row_count: rows.length,
      unique_queries: uniqueQueries,
      impressions: measuredImpressions,
      clicks: measuredClicks,
      ctr: measuredImpressions > 0 ? measuredClicks / measuredImpressions : null
    },
    totals_consistency: {
      export_row_count: meta.row_count,
      export_impressions: measuredImpressions,
      export_clicks: measuredClicks
    },
    mapping: {
      mapped_queries: runtimeMapped.length,
      unmapped_queries: runtimeUnmapped.length,
      distinct_targets: runtimeTargets.size,
      distinct_families: new Set(runtimeMapped.map((entry) => entry.model_family).filter(Boolean)).size,
      distinct_models: new Set(runtimeMapped.map((entry) => entry.canonical_model).filter(Boolean)).size,
      part_number_queries: runtimeRows.filter((entry) => entry.part_number).length,
      variant_without_own_page: baseline.queries.filter((entry) => entry.variant_without_own_page).length,
      baseline_families: familySummaries.length
    },
    intent_breakdown: intents,
    target_breakdown: runtimeTargets.size,
    priority_model_coverage: priorityCoverage,
    commercial_breakdown: runtimeRows.reduce((totals, entry) => {
      const level = entry.commercial_relevance || 'LOW';
      totals[level] = (totals[level] || 0) + 1;
      return totals;
    }, {}),
    unmapped: runtimeUnmapped.map((entry) => ({
      query: entry.query,
      impressions: entry.impressions,
      clicks: entry.clicks,
      average_position: entry.average_position,
      search_intent: entry.target_intent,
      commercial_relevance: entry.commercial_relevance || 'LOW',
      status: entry.implementation_status || 'NEEDS_TARGET',
      reason: entry.target_url ? null : (entry.part_number ? 'PART_NUMBER_WITHOUT_EXISTING_PAGE' : 'NO_EXISTING_TARGET_PAGE')
    })),
    mapped: runtimeMapped.map((entry) => ({
      query: entry.query,
      target: entry.target_url,
      source: entry.target_source,
      intent: entry.target_intent
    }))
  };

  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log('Phase 104B — GSC import');
  console.log('=========================');
  console.log(`Zoekvragen            : ${rows.length}`);
  console.log(`Vertoningen            : ${measuredImpressions}`);
  console.log(`Klikken                : ${measuredClicks}`);
  console.log(`Gemapt                 : ${runtimeMapped.length}`);
  console.log(`Zonder landingspagina  : ${runtimeUnmapped.length}`);
  console.log(`Unieke doelen          : ${runtimeTargets.size}`);
  console.log(`Modelfamilies          : ${familySummaries.length}`);
  console.log(`Onderdeelnummers       : ${runtimeRows.filter((entry) => entry.part_number).length}`);
  console.log(`Geschreven             : ${path.relative(rootDir, baselinePath)}`);
  console.log(`Rapport                : ${path.relative(rootDir, reportPath)}`);
}

main();
