/**
 * src/components/de/GermanPages.js
 *
 * Phase DE-1 — German page renderers.
 *
 * Every page reads the same canonical data as the Dutch site. Only interface
 * copy, URL prefix, delivery market and indexation state differ. Technical
 * values are shown only when the existing public-evidence gate marks them as
 * display-eligible; otherwise the page says so instead of printing a number.
 */

import { renderGermanDocument, renderGermanBreadcrumbs, buildGermanJsonLd, renderGermanOfferBlock, resolveGermanOffers } from './GermanLayout.js';
import { escapeHtml, translate } from '../../i18n/index.js';
import { collectGermanPilotStats } from '../../i18n/dePilotStats.js';
import {
  getDePublishedModels,
  getDeModelPath,
  getDeModelPartsPath,
  getDePartPath,
  getDeCategoryLabel,
  getDeModelCategoryLabel,
  getDeSerialLocationAnswer,
  getDeFactoryCountryLabel,
  getDeFuelTypeLabel,
  hasMachineSerial,
  isDePilotModel,
  getDeEvidenceStatusLabel
} from '../../i18n/dePublication.js';
import { getSafeModelSlug, getSafeCategorySlug } from '../../publicationRules.js';
import { PartCatalogResolver } from '../../parts/PartCatalogResolver.js';
import { PartNameNormalizer } from '../../parts/PartNameNormalizer.js';
import { getPublicTechnicalDisplayState } from '../../publicEvidence.js';
import { decodeStihlCode } from '../../decoder.js';
import { renderAffiliateDisclosureHtml } from '../../affiliate/AffiliateDisclosure.js';
import { MARKET_SHIPPING_STATUS } from '../../affiliate/MarketContext.js';
import { DE_PREFIX } from '../../i18n/locales.js';
import { getGermanLegalProfile, getGermanLegalBlockers } from '../../legal/germanLegalProfile.js';

const t = (key, vars) => translate('de-DE', key, vars);

// DE-18: the model page shows a short, real buy route. It never scans the whole
// catalog: six confirmed parts from the first assemblies are enough to give a
// visitor a purchase path, and the scan stays bounded on a 330-part model.
const MODEL_BUY_LIMIT = 6;
const MODEL_BUY_SCAN_LIMIT = 60;

/**
 * Trims a meta description at a word boundary.
 * @param {string} text
 * @param {number} [max]
 * @returns {string}
 */
function trimMeta(text, max = 158) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (value.length <= max) return value;
  const cut = value.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${cut.slice(0, lastSpace > 40 ? lastSpace : max).replace(/[.,;:]$/, '')}.`;
}

/**
 * Builds the German title and description of one model page.
 *
 * The title names the two things the page really contains (technical data and
 * spare parts) plus the documented series code, so two models never share the
 * same snippet. The description carries the documented counts only; it never
 * promises a value the page cannot show.
 *
 * @param {Object} model
 * @param {{parts?: number, sections?: number}} [counts]
 * @returns {{title: string, description: string}}
 */
export function buildGermanModelMeta(model, { parts = 0, sections = 0 } = {}) {
  const name = `STIHL ${model.model_name}`;
  const seriesSuffix = model.series_code ? ` (${model.series_code})` : '';
  const title = `${name}: ${t('model.specs')} & ${t('common.parts')}${seriesSuffix} | STIHLDecoder`;

  const facts = [];
  if (parts > 0) {
    facts.push(sections > 0
      ? `${parts} Ersatzteilnummern in ${sections} Baugruppen`
      : `${parts} Ersatzteilnummern`);
  }
  const lead = `${name}${model.series_code ? ` (Baureihe ${model.series_code})` : ''}: ${facts.length > 0 ? `${facts.join(' · ')}. ` : ''}`;
  const description = `${lead}Kauflinks mit Lieferstatus für Deutschland. Technische Werte nur mit Quelle.`;
  return { title, description: trimMeta(description) };
}

/**
 * Collects the first parts of a model that have a confirmed German direct offer.
 *
 * @param {Object} model
 * @param {Object} database
 * @param {number} [limit]
 * @returns {Array<{partNumber: string, partLabel: string, html: string}>}
 */
export function collectGermanBuyableParts(model, database = {}, limit = MODEL_BUY_LIMIT, resolveOffers = resolveGermanOffers) {
  const sections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
  const rows = [];
  let scanned = 0;

  for (const section of sections) {
    for (const part of section.parts || []) {
      if (rows.length >= limit || scanned >= MODEL_BUY_SCAN_LIMIT) return rows;
      const partNumber = part?.part_number;
      if (!partNumber) continue;
      scanned += 1;
      const partLabel = part.part_name_de
        || PartNameNormalizer.normalizeGermanDisplayName(part.part_name_raw || part.part_name, partNumber);
      const resolved = resolveOffers({ partNumber, partName: partLabel });
      if (!resolved.direct_offers.length) continue;
      const html = renderGermanOfferBlock({
        partNumber,
        partName: partLabel,
        compact: true,
        withDisclosure: false,
        resolved
      });
      if (!html) continue;
      rows.push({ partNumber, partLabel, html });
    }
  }

  return rows;
}

const HOME_PATH = `${DE_PREFIX}/`;
const SEARCH_PATH = `${DE_PREFIX}/modelle/`;
const DECODER_PATH = `${DE_PREFIX}/seriennummer/`;
const LEGAL_PATH = `${DE_PREFIX}/rechtliches/`;

function renderGermanBreadcrumbItems(items) {
  return items.map(item => ({ name: item.name, path: item.path }));
}

function findModelBySlug(modelSlug, database = {}) {
  const models = Array.isArray(database.models) ? database.models : [];
  const target = String(modelSlug || '').toLowerCase();
  return models.find((model) => {
    const slug = String(getSafeModelSlug(model) || '').toLowerCase();
    return slug === target;
  }) || null;
}

/**
 * Maps a knowledge-bank fitment model to a published German model record.
 *
 * The part catalog reports compatible models as `model_id` / `model_name`
 * (`ms_210`, `MS 210`), never as a publication slug. Only an exact normalised
 * match counts, so a part page never links to a model the fitment does not name.
 *
 * @param {Object} entry
 * @param {Object} database
 * @returns {Object|null}
 */
function findModelForCompatEntry(entry, database = {}) {
  const keys = [entry?.slug, entry?.model_slug, entry?.model_id, entry?.model_name]
    .map(value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ''))
    .filter(Boolean);
  if (keys.length === 0) return null;
  const models = Array.isArray(database.models) ? database.models : [];
  return models.find((model) => {
    const own = [getSafeModelSlug(model), model.slug, model.model_id, model.model_name]
      .map(value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ''))
      .filter(Boolean);
    return own.some(key => keys.includes(key));
  }) || null;
}

function modelPartsCount(model, database) {
  const sections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
  return {
    sections: sections.length,
    parts: sections.reduce((total, section) => total + (section.parts || []).length, 0)
  };
}

function groupModelsByCategory(models) {
  const groups = new Map();
  for (const model of models) {
    const category = getSafeCategorySlug(model) || 'other';
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category).push(model);
  }
  return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

/**
 * @param {Object} model
 * @param {Object} database
 * @returns {Array<{label: string, value: string}>}
 */
function buildGermanSpecRows(model, database) {
  const rows = [];
  const add = (field, labelKey, formatter) => {
    const state = getPublicTechnicalDisplayState(model.slug || model.model_name, field, database);
    if (!state.single_value_eligible) return;
    const value = formatter
      ? formatter(state.value, state.unit)
      : (state.unit ? `${state.value} ${state.unit}` : String(state.value));
    if (value === null || value === undefined || value === '') return;
    rows.push({ label: t(labelKey), value: String(value) });
  };

  add('displacement_cc', 'model.displacement', (value) => `${value} cm³`);
  add('power_kw', 'model.power', (value) => `${value} kW`);
  add('weight_kg', 'model.weight', (value) => `${value} kg`);
  add('spark_plug', 'model.sparkPlug');
  add('electrode_gap_mm', 'model.electrodeGap', (value, unit) => `${value} ${unit || 'mm'}`);
  add('chain_pitch', 'model.chainPitch');
  add('chain_gauge_mm', 'model.chainGauge', (value, unit) => `${value} ${unit || 'mm'}`);
  add('oil_mix_ratio', 'model.oilMix');

  const fuelLabel = getDeFuelTypeLabel(model.fuel_type);
  if (fuelLabel && model.fuel_type) {
    rows.push({ label: t('model.fuel'), value: fuelLabel });
  }

  return rows;
}

function renderSpecCards(rows) {
  if (rows.length === 0) {
    return `<p class="text-xs text-gray-400">${escapeHtml(t('model.noSpecs'))}</p>`;
  }
  return `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">${rows.map(row => `
    <div class="bg-gray-900/60 p-4 rounded-xl border border-gray-800 space-y-1">
      <span class="text-gray-400 block">${escapeHtml(row.label)}:</span>
      <span class="text-sm font-bold text-white">${escapeHtml(row.value)}</span>
    </div>`).join('')}</div>`;
}

/**
 * German homepage.
 * @param {Object} database
 * @returns {string}
 */
export function renderGermanHomePage(database = {}) {
  const models = getDePublishedModels(database);
  const stats = collectGermanPilotStats(database);
  const groups = groupModelsByCategory(models);
  const partsBySlug = new Map(stats.partsByModel.map(entry => [entry.slug, entry]));

  const confirmedDeOffers = stats.offers?.DE?.confirmed ?? null;
  const evidenceNotice = confirmedDeOffers === 0
    ? `<p class="text-2xs text-amber-300/90 leading-relaxed" data-de-confirmed-offers="0">${escapeHtml(t('parts.noOffersBody'))}</p>`
    : '';

  const body = `
    <section class="space-y-4">
      ${renderGermanBreadcrumbs([{ name: t('common.home'), path: HOME_PATH }])}
      <h1 class="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">${escapeHtml(t('home.h1'))}</h1>
      <p class="text-sm text-gray-300 max-w-3xl leading-relaxed">${escapeHtml(t('home.lead'))}</p>
      <div class="flex flex-wrap gap-3 pt-2">
        <a href="${DECODER_PATH}" class="px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-sm font-bold transition">${escapeHtml(t('home.decoderCta'))}</a>
        <a href="${SEARCH_PATH}" class="px-4 py-2.5 rounded-xl bg-gray-900 hover:bg-gray-800 border border-gray-800 text-gray-200 text-sm font-semibold transition">${escapeHtml(t('home.searchCta'))}</a>
      </div>
    </section>

    <section class="grid grid-cols-1 sm:grid-cols-3 gap-3" aria-label="${escapeHtml(t('home.pilotTitle'))}">
      <div class="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-1">
        <span class="text-2xs text-gray-400 block">${escapeHtml(t('home.pilotModelsLabel'))}</span>
        <span class="text-3xl font-black text-orange-400" data-de-pilot-models="${stats.models}">${stats.models}</span>
      </div>
      <div class="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-1">
        <span class="text-2xs text-gray-400 block">${escapeHtml(t('home.pilotPartsLabel'))}</span>
        <span class="text-3xl font-black text-orange-400" data-de-pilot-parts="${stats.parts}">${stats.parts}</span>
      </div>
      <div class="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-1">
        <span class="text-2xs text-gray-400 block">${escapeHtml(t('home.pilotOffersLabel'))}</span>
        <span class="text-3xl font-black text-amber-300" data-de-pilot-offers="${confirmedDeOffers ?? 'unknown'}">${confirmedDeOffers === null ? '—' : confirmedDeOffers}</span>
      </div>
    </section>

    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-2 text-xs">
      <h2 class="text-lg font-bold text-white">${escapeHtml(t('home.pilotTitle'))}</h2>
      <p class="text-gray-300 leading-relaxed">${escapeHtml(t('home.pilotNote'))}</p>
      ${evidenceNotice}
    </section>

    <section class="space-y-4">
      <h2 class="text-xl font-bold text-white">${escapeHtml(t('common.models'))}</h2>
      ${groups.map(([category, categoryModels]) => `
        <div class="space-y-2">
          <h3 class="text-sm font-bold text-orange-400">${escapeHtml(getDeCategoryLabel(category))}</h3>
          <ul class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
            ${categoryModels.map((model) => {
              const slug = getSafeModelSlug(model);
              const entry = partsBySlug.get(slug);
              // DE-8: the parts page is one click away from the homepage. Before
              // this link the only inbound link to a German parts page was its
              // own model page, which left 36 pages two hops from the homepage.
              const dePartsPath = getDeModelPartsPath(model);
              const partsLabel = entry ? `${entry.parts} ${escapeHtml(t('common.parts'))}` : '';
              const partsHtml = dePartsPath && entry && entry.parts > 0
                ? `<a href="${escapeHtml(dePartsPath)}" class="text-2xs text-orange-400 hover:text-orange-300 hover:underline whitespace-nowrap">${partsLabel} →</a>`
                : `<span class="text-2xs text-gray-400">${partsLabel}</span>`;
              return `<li class="bg-gray-900 border border-gray-800 rounded-xl p-3 flex items-center justify-between gap-2">
                <a href="${escapeHtml(getDeModelPath(model) || SEARCH_PATH)}" class="text-white font-bold hover:text-orange-400 hover:underline">STIHL ${escapeHtml(model.model_name)}</a>
                ${partsHtml}
              </li>`;
            }).join('')}
          </ul>
        </div>`).join('')}
    </section>

    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-2 text-xs">
      <h2 class="text-lg font-bold text-white">${escapeHtml(t('home.dataTitle'))}</h2>
      <p class="text-gray-300 leading-relaxed">${escapeHtml(t('home.dataBody'))}</p>
      <p class="text-gray-400 text-2xs leading-relaxed border-t border-gray-800 pt-2">
        <strong class="text-gray-200">${escapeHtml(t('home.independenceTitle'))}:</strong> ${escapeHtml(t('home.independenceBody'))}
      </p>
    </section>

    ${renderAffiliateDisclosureHtml({ locale: 'de-DE' })}
  `;

  const jsonLdData = buildGermanJsonLd({
    path: HOME_PATH,
    name: t('home.title'),
    description: t('home.description'),
    breadcrumbs: renderGermanBreadcrumbItems([{ name: t('common.home'), path: HOME_PATH }])
  });

  return renderGermanDocument({
    title: t('home.title'),
    description: t('home.description'),
    path: HOME_PATH,
    neutralPath: '/',
    bodyHtml: body,
    jsonLdData
  });
}

/**
 * German model search page.
 *
 * @param {Object} database
 * @param {Object} [params]
 * @param {string} [params.query]
 * @param {string} [params.category]
 * @returns {string}
 */
export function renderGermanModelSearchPage(database = {}, { query = '', category = '' } = {}) {
  const published = getDePublishedModels(database);
  const stats = collectGermanPilotStats(database);
  const partsBySlug = new Map(stats.partsByModel.map(entry => [entry.slug, entry]));
  const normalizedQuery = String(query || '').trim().toLowerCase();
  const normalizedCategory = String(category || '').trim().toLowerCase();
  const categories = [...new Set(published.map(model => getSafeCategorySlug(model)).filter(Boolean))].sort();

  const filtered = published.filter((model) => {
    const modelCategory = getSafeCategorySlug(model);
    if (normalizedCategory && modelCategory !== normalizedCategory) return false;
    if (!normalizedQuery) return true;
    const haystack = [
      String(model.model_name || ''),
      String(getSafeModelSlug(model) || ''),
      String(getDeCategoryLabel(modelCategory) || ''),
      String(model.series_code || '')
    ].join(' ').toLowerCase();
    return haystack.includes(normalizedQuery);
  });

  // A model that exists in the canonical database but is outside the German
  // pilot gets an explicit, honest answer instead of a thin German page.
  const outsidePilot = normalizedQuery
    ? (database.models || []).find((model) => {
      if (isDePilotModel(model)) return false;
      const name = String(model.model_name || '').toLowerCase();
      const slug = String(getSafeModelSlug(model) || '').toLowerCase();
      return name === normalizedQuery || slug === normalizedQuery;
    }) || null
    : null;

  const searchForm = `
    <form action="${SEARCH_PATH}" method="get" class="bg-gray-900 border border-gray-800 rounded-2xl p-4 sm:p-5 space-y-3" role="search">
      <div class="grid grid-cols-1 sm:grid-cols-[1fr_220px_auto] gap-2 items-end">
        <label class="space-y-1 block">
          <span class="text-2xs text-gray-400 block">${escapeHtml(t('search.label'))}</span>
          <input type="search" name="q" value="${escapeHtml(query)}" placeholder="${escapeHtml(t('search.placeholder'))}" class="w-full px-3 py-2.5 rounded-xl bg-gray-950 border border-gray-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/70" autocomplete="off">
        </label>
        <label class="space-y-1 block">
          <span class="text-2xs text-gray-400 block">${escapeHtml(t('search.filterCategory'))}</span>
          <select name="kategorie" class="w-full px-3 py-2.5 rounded-xl bg-gray-950 border border-gray-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/70">
            <option value="">${escapeHtml(t('search.allCategories'))}</option>
            ${categories.map((slug) => `<option value="${escapeHtml(slug)}"${slug === normalizedCategory ? ' selected' : ''}>${escapeHtml(getDeCategoryLabel(slug))}</option>`).join('')}
          </select>
        </label>
        <button type="submit" class="px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-sm font-bold transition">${escapeHtml(t('search.submit'))}</button>
      </div>
    </form>`;

  const resultsHtml = filtered.length > 0
    ? `<div class="space-y-2">
        <p class="text-xs text-gray-400" data-de-search-count="${filtered.length}">${escapeHtml(t('search.results', { count: filtered.length }))}</p>
        <ul class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
          ${filtered.map((model) => {
            const slug = getSafeModelSlug(model);
            const entry = partsBySlug.get(slug);
            const modelPath = getDeModelPath(model);
            return `<li class="bg-gray-900 border border-gray-800 rounded-xl p-3 space-y-1">
              <a href="${escapeHtml(modelPath)}" class="text-white font-bold hover:text-orange-400 hover:underline">STIHL ${escapeHtml(model.model_name)}</a>
              <p class="text-2xs text-gray-400">${escapeHtml(getDeModelCategoryLabel(model) || '')}${model.series_code ? ` · ${escapeHtml(t('model.seriesCode'))} ${escapeHtml(model.series_code)}` : ''}</p>
              ${entry ? `<p class="text-2xs text-gray-500">${escapeHtml(t('model.partsCount', { count: entry.parts, sections: entry.sections }))}</p>` : ''}
              <a href="${escapeHtml(getDeModelPartsPath(model))}" class="text-2xs text-orange-400 hover:underline inline-block">${escapeHtml(t('model.partsCta'))} →</a>
            </li>`;
          }).join('')}
        </ul>
      </div>`
    : `<div class="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-2 text-xs">
        <p class="text-gray-300">${escapeHtml(t('search.noResults'))}</p>
        ${outsidePilot ? `<div class="pt-2 border-t border-gray-800 space-y-1">
          <p class="text-white font-bold">${escapeHtml(t('search.notAvailableTitle'))}</p>
          <p class="text-gray-300">${escapeHtml(t('search.notAvailableBody'))}</p>
          <a href="/${escapeHtml(getSafeCategorySlug(outsidePilot))}/${escapeHtml(getSafeModelSlug(outsidePilot))}/" hreflang="nl-NL" lang="nl" class="text-orange-400 hover:underline">${escapeHtml(t('search.viewDutch'))} →</a>
        </div>` : ''}
      </div>`;

  const body = `
    <section class="space-y-3">
      ${renderGermanBreadcrumbs([
        { name: t('common.home'), path: HOME_PATH },
        { name: t('search.title'), path: SEARCH_PATH }
      ])}
      <h1 class="text-3xl font-extrabold text-white tracking-tight">${escapeHtml(t('search.title'))}</h1>
      <p class="text-sm text-gray-300 max-w-3xl leading-relaxed">${escapeHtml(t('search.lead'))}</p>
      <p class="text-2xs text-gray-400">${escapeHtml(t('search.availableCount', { count: published.length }))}</p>
      ${normalizedQuery ? `<p class="text-2xs text-gray-500">${escapeHtml(t('search.queryFor', { query }))}</p>` : ''}
    </section>

    ${searchForm}
    ${resultsHtml}
  `;

  const jsonLdData = buildGermanJsonLd({
    path: SEARCH_PATH,
    name: t('search.title'),
    description: t('search.description'),
    breadcrumbs: renderGermanBreadcrumbItems([
      { name: t('common.home'), path: HOME_PATH },
      { name: t('search.title'), path: SEARCH_PATH }
    ])
  });

  return renderGermanDocument({
    title: `${t('search.title')} | STIHLDecoder`,
    description: t('search.description'),
    path: SEARCH_PATH,
    neutralPath: '/',
    bodyHtml: body,
    jsonLdData,
    // The search page has no Dutch twin URL; it is a German-only entry point.
    existsInBothLanguages: false,
    // Search result URLs are never indexable: they would be thin duplicates of
    // the model pages, before and after the German indexation gate opens.
    robotsContent: 'noindex, follow'
  });
}

/**
 * @param {Object} model
 * @param {Object} database
 * @returns {Array<Object>}
 */
function getGermanRelatedModels(model, database) {
  const published = getDePublishedModels(database);
  const slug = getSafeModelSlug(model);
  const series = model.series_code || null;
  const sameSeries = series
    ? published.filter(candidate => candidate.series_code === series && getSafeModelSlug(candidate) !== slug)
    : [];
  if (sameSeries.length >= 3) return sameSeries.slice(0, 6);
  const sameCategory = published.filter((candidate) => (
    getSafeModelSlug(candidate) !== slug
    && getSafeCategorySlug(candidate) === getSafeCategorySlug(model)
    && !sameSeries.includes(candidate)
  ));
  return [...sameSeries, ...sameCategory].slice(0, 6);
}

/**
 * German model page.
 * @param {Object} model
 * @param {Object} database
 * @param {Object} [options]
 * @param {Function} [options.resolveOffers] offer resolver seam for tests; the page default is the German gate
 * @returns {string}
 */
export function renderGermanModelPage(model, database = {}, options = {}) {
  const path = getDeModelPath(model);
  const partsPath = getDeModelPartsPath(model);
  const slug = getSafeModelSlug(model);
  const categorySlug = getSafeCategorySlug(model);
  // A page speaks about its own machine: HT 70 is a Hochentaster even though its
  // canonical route sits under /kettingzagen/.
  const categoryLabel = getDeModelCategoryLabel(model);
  const specs = buildGermanSpecRows(model, database);
  const counts = modelPartsCount(model, database);
  // DE-18: the landing page of German organic traffic gets its own buy route.
  const buyable = collectGermanBuyableParts(model, database, MODEL_BUY_LIMIT, options.resolveOffers || resolveGermanOffers);
  const related = getGermanRelatedModels(model, database);
  const productionPeriod = model.production_years
    || (model.production_start_year ? `${model.production_start_year} – ${model.production_end_year || 'heute'}` : null)
    || null;

  const breadcrumbItems = [
    { name: t('common.home'), path: HOME_PATH },
    { name: categoryLabel || t('common.models'), path: SEARCH_PATH },
    { name: `STIHL ${model.model_name}`, path }
  ];

  const body = `
    <section class="space-y-3">
      ${renderGermanBreadcrumbs(breadcrumbItems)}
      <div class="flex flex-wrap items-center gap-2">
        <span class="text-2xs font-mono font-bold px-2.5 py-1 rounded-full bg-orange-500/20 text-orange-400 border border-orange-500/30">${escapeHtml(categoryLabel || '')}</span>
        ${model.series_code ? `<span class="text-2xs font-mono px-2.5 py-1 rounded-full bg-gray-800 text-gray-300 border border-gray-700">${escapeHtml(t('model.seriesCode'))} ${escapeHtml(model.series_code)}</span>` : ''}
      </div>
      <h1 class="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">STIHL ${escapeHtml(model.model_name)}: ${escapeHtml(t('model.specs'))} &amp; ${escapeHtml(t('common.parts'))}</h1>
      <p class="text-sm text-gray-300 max-w-3xl leading-relaxed">${escapeHtml(t('model.lead'))}</p>
    </section>

    <section class="space-y-3" data-de-model-specs="${specs.length}">
      <h2 class="text-xl font-bold text-white border-b border-gray-800 pb-2">${escapeHtml(t('model.specs'))}</h2>
      ${renderSpecCards(specs)}
      <p class="text-2xs text-gray-500 leading-relaxed">${escapeHtml(t('model.specsSourceNote'))}</p>
      ${productionPeriod ? `<p class="text-xs text-gray-400">${escapeHtml(t('model.productionPeriod'))}: <span class="text-gray-200 font-semibold">${escapeHtml(productionPeriod)}</span></p>` : ''}
    </section>

    ${buyable.length > 0 ? `
    <section class="bg-gray-900 border border-orange-500/30 rounded-2xl p-5 space-y-3" data-de-model-buyable="${buyable.length}">
      <h2 class="text-lg font-bold text-white">${escapeHtml(t('model.buyTitle'))}</h2>
      <p class="text-xs text-gray-300 leading-relaxed">${escapeHtml(t('model.buyLead', { count: buyable.length }))}</p>
      <ul class="space-y-2">
        ${buyable.map(({ partNumber, partLabel, html }) => `<li class="bg-gray-950/70 border border-gray-800 rounded-xl p-3 space-y-2" data-de-buyable-part="${escapeHtml(partNumber)}">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <a href="${escapeHtml(getDePartPath(partNumber))}" class="font-mono text-sm font-bold text-white hover:text-orange-400 hover:underline">${escapeHtml(partNumber)}</a>
            <span class="text-2xs text-gray-400">${escapeHtml(partLabel || '')}</span>
          </div>
          ${html}
        </li>`).join('')}
      </ul>
      ${partsPath ? `<a href="${escapeHtml(partsPath)}" class="inline-flex px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold transition" data-de-buyable-all="${counts.parts}">${escapeHtml(t('model.buyAll', { count: counts.parts }))} →</a>` : ''}
    </section>` : ''}

    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-2 text-xs">
      <h2 class="text-lg font-bold text-white">${escapeHtml(t('model.serialLocation'))}</h2>
      <p class="text-gray-300 leading-relaxed">${escapeHtml(hasMachineSerial(model) ? getDeSerialLocationAnswer(categorySlug) : getDeSerialLocationAnswer(''))}</p>
      <a href="${DECODER_PATH}" class="inline-flex px-3 py-2 rounded-lg bg-gray-900 hover:bg-gray-800 border border-gray-700 text-gray-200 text-2xs font-semibold transition" data-de-serial-cta="1">${escapeHtml(t('model.serialCheckCta'))} →</a>
      <p class="text-2xs text-gray-500">${escapeHtml(t('decoder.sourceNote'))}</p>
    </section>

    <section class="bg-gray-900 border border-orange-500/30 rounded-2xl p-5 space-y-3" data-de-machine-passport="true">
      <span class="text-2xs font-mono font-bold px-2.5 py-1 rounded-full bg-orange-500/20 text-orange-400 border border-orange-500/30 inline-block">Maschinenpass</span>
      <h2 class="text-lg font-bold text-white">Maschinenpass für STIHL ${escapeHtml(model.model_name)} erstellen</h2>
      <p class="text-xs text-gray-300 leading-relaxed">Nur das Modell ist nötig. Seriennummer, Baujahr und Kaufjahr sind optional. Sie können den Pass direkt als PNG oder PDF herunterladen.</p>
      <div class="flex flex-col sm:flex-row gap-2">
        <a href="/stihl-paspoort/#maak=${escapeHtml(slug)}" class="px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold text-center transition">📄 Maschinenpass erstellen</a>
        <a href="/stihl-paspoort/#add=${escapeHtml(slug)}" class="px-4 py-2.5 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-700 text-xs font-bold text-center transition">➕ Zu meinen Maschinen</a>
      </div>
    </section>

    <section class="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3">
      <h2 class="text-lg font-bold text-white">${escapeHtml(t('model.partsTitle'))}</h2>
      <p class="text-xs text-gray-300">${escapeHtml(t('model.partsCount', { count: counts.parts, sections: counts.sections }))}</p>
      ${partsPath
        ? `<a href="${escapeHtml(partsPath)}" class="inline-flex px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-sm font-bold transition">${escapeHtml(t('model.partsCta'))} →</a>`
        : `<p class="text-xs text-gray-400">${escapeHtml(t('parts.noPartsBody'))}</p>`}
    </section>

    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-2 text-xs">
      <h2 class="text-lg font-bold text-white">${escapeHtml(t('model.evidenceNote'))}</h2>
      <p class="text-gray-300">${escapeHtml(t('common.sourceLabel'))}: <span class="text-gray-200 font-semibold" data-source-status="${escapeHtml(model.data_status || 'UNKNOWN')}">${escapeHtml(getDeEvidenceStatusLabel(model.data_status))}</span></p>
      ${model.provenance?.source_title ? `<p class="text-gray-400 text-2xs">${escapeHtml(model.provenance.source_title)}</p>` : ''}
      <p class="text-2xs text-gray-500 leading-relaxed">${escapeHtml(t('footer.disclaimer'))}</p>
    </section>

    ${related.length > 0 ? `
    <section class="space-y-2 text-xs">
      <h2 class="text-lg font-bold text-white">${escapeHtml(t('model.related'))}</h2>
      <ul class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        ${related.map((candidate) => `<li class="bg-gray-900 border border-gray-800 rounded-xl p-3"><a href="${escapeHtml(getDeModelPath(candidate))}" class="text-orange-400 font-bold hover:underline">STIHL ${escapeHtml(candidate.model_name)}</a></li>`).join('')}
      </ul>
    </section>` : ''}

    ${renderAffiliateDisclosureHtml({ locale: 'de-DE' })}
  `;

    const jsonLdData = buildGermanJsonLd({
    path,
    name: `STIHL ${model.model_name}`,
    description: buildGermanModelMeta(model, { parts: counts.parts, sections: counts.sections }).description,
    breadcrumbs: renderGermanBreadcrumbItems(breadcrumbItems)
  });

  // FAQ structured data is added only for the question that is visibly answered
  // on this page, so the markup never asserts content the visitor cannot read.
  if (hasMachineSerial(model) && Array.isArray(jsonLdData['@graph'])) {
    jsonLdData['@graph'].push({
      '@type': 'FAQPage',
      mainEntity: [{
        '@type': 'Question',
        name: t('model.serialLocation'),
        acceptedAnswer: {
          '@type': 'Answer',
          text: getDeSerialLocationAnswer(categorySlug)
        }
      }]
    });
  }

  const meta = buildGermanModelMeta(model, { parts: counts.parts, sections: counts.sections });

  return renderGermanDocument({
    title: meta.title,
    description: meta.description,
    path,
    neutralPath: `/${categorySlug}/${getSafeModelSlug(model)}/`,
    bodyHtml: body,
    jsonLdData
  });
}

/**
 * @param {Object} part
 * @returns {string}
 */
function getPartDiagramPosition(part) {
  if (part?.diagram_position) return String(part.diagram_position);
  const resolved = Array.isArray(part?.resolved_sections) ? part.resolved_sections : [];
  const withPosition = resolved.find(section => section?.diagram_position);
  return withPosition ? String(withPosition.diagram_position) : '—';
}

/**
 * German parts overview for one model.
 * @param {Object} model
 * @param {Object} database
 * @returns {string}
 */
export function renderGermanModelPartsPage(model, database = {}) {
  const path = getDeModelPartsPath(model);
  const modelPath = getDeModelPath(model);
  const categorySlug = getSafeCategorySlug(model);
  const sections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
  const totalParts = sections.reduce((total, section) => total + (section.parts || []).length, 0);

  const breadcrumbItems = [
    { name: t('common.home'), path: HOME_PATH },
    { name: getDeModelCategoryLabel(model) || t('common.models'), path: SEARCH_PATH },
    { name: `STIHL ${model.model_name}`, path: modelPath },
    { name: t('common.parts'), path }
  ];

  const sectionsHtml = sections.length > 0
    ? sections.map((section, sectionIndex) => `
      <section class="space-y-3" data-de-parts-section="${escapeHtml(section.name || section.key || 'section')}">
        <h2 class="text-lg font-bold text-white border-b border-gray-800 pb-2">${(() => {
          const sectionLabel = String(section.name || '').trim();
          const genericLabel = t('parts.section');
          // Never render "Baugruppe: Baugruppe" when the catalog section is unnamed
          // or already carries the generic label.
          return sectionLabel && sectionLabel.toLowerCase() !== String(genericLabel).toLowerCase()
            ? `${escapeHtml(genericLabel)}: ${escapeHtml(sectionLabel)}`
            : escapeHtml(genericLabel);
        })()}</h2>
        <div class="space-y-2">
          ${(section.parts || []).map((part, index) => {
            const dePartLabel = part.part_name_de || PartNameNormalizer.normalizeGermanDisplayName(part.part_name_raw || part.part_name, part.part_number);
            return `
            <article class="bg-gray-900 border border-gray-800 rounded-xl p-3 space-y-2" data-de-part="${escapeHtml(part.part_number || '')}">
              <div class="flex flex-wrap items-baseline justify-between gap-2">
                <div class="space-y-0.5">
                  <a href="${escapeHtml(getDePartPath(part.part_number))}" class="font-mono text-sm font-bold text-white hover:text-orange-400 hover:underline">${escapeHtml(part.part_number_display || part.part_number)}</a>
                  <p class="text-2xs text-gray-300">${escapeHtml(dePartLabel || '')}</p>
                </div>
                <div class="flex flex-wrap items-center gap-2 text-2xs text-gray-400">
                  <span>${escapeHtml(t('parts.position'))}: <span class="font-mono text-gray-200">${escapeHtml(getPartDiagramPosition(part))}</span></span>
                  <span class="px-2 py-0.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-300">${escapeHtml(t('common.compatibility'))}</span>
                </div>
              </div>
              ${renderGermanOfferBlock({
                partNumber: part.part_number,
                partName: dePartLabel,
                compact: true,
                withDisclosure: sectionIndex === 0 && index === 0
              })}
            </article>`;
          }).join('')}
        </div>
      </section>`).join('')
    : `<div class="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-2 text-xs">
        <p class="text-white font-bold">${escapeHtml(t('parts.noPartsTitle'))}</p>
        <p class="text-gray-300">${escapeHtml(t('parts.noPartsBody'))}</p>
        <a href="${escapeHtml(modelPath)}" class="text-orange-400 hover:underline">${escapeHtml(t('common.back'))} →</a>
      </div>`;

  const body = `
    <section class="space-y-3">
      ${renderGermanBreadcrumbs(breadcrumbItems)}
      <h1 class="text-3xl font-extrabold text-white tracking-tight">${escapeHtml(t('parts.title', { model: model.model_name }))}</h1>
      <p class="text-sm text-gray-300 max-w-3xl leading-relaxed">${escapeHtml(t('parts.lead'))}</p>
      <p class="text-2xs text-gray-400">${escapeHtml(t('model.partsCount', { count: totalParts, sections: sections.length }))}</p>
      <div class="flex flex-wrap gap-2 text-2xs">
        <a href="${escapeHtml(modelPath)}" class="text-orange-400 hover:underline">← ${escapeHtml(t('common.back'))} STIHL ${escapeHtml(model.model_name)}</a>
        <a href="/${escapeHtml(categorySlug)}/${escapeHtml(getSafeModelSlug(model))}/onderdelen/" hreflang="nl-NL" lang="nl" class="text-gray-400 hover:underline">${escapeHtml(t('model.switchToDutch'))}</a>
      </div>
    </section>

    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-4 space-y-1 text-2xs text-gray-300">
      <p>${escapeHtml(t('parts.diagramHint'))}</p>
      <p class="text-gray-400">${escapeHtml(t('parts.oemNote'))}</p>
      <p class="text-amber-300/90">${escapeHtml(t('evidence.explainer'))}</p>
      <p class="text-gray-500 border-t border-gray-800 pt-2"><strong class="text-gray-300">${escapeHtml(t('glossary.title'))}:</strong> ${escapeHtml(t('glossary.body'))}</p>
    </section>

    ${sectionsHtml}

    ${renderAffiliateDisclosureHtml({ locale: 'de-DE' })}
  `;

  const jsonLdData = buildGermanJsonLd({
    path,
    name: t('parts.title', { model: model.model_name }),
    description: t('parts.description', { model: model.model_name }),
    breadcrumbs: renderGermanBreadcrumbItems(breadcrumbItems)
  });

  return renderGermanDocument({
    title: `${t('parts.metaTitle', { model: model.model_name })} | STIHLDecoder`,
    description: t('parts.description', { model: model.model_name }),
    path,
    neutralPath: `/${categorySlug}/${getSafeModelSlug(model)}/onderdelen/`,
    bodyHtml: body,
    jsonLdData
  });
}

/**
 * German part detail page.
 * @param {string} partNumber
 * @param {Object} database
 * @returns {string}
 */
export function renderGermanPartPage(partNumber, database = {}) {
  const normalized = String(partNumber || '').replace(/[^0-9]/g, '');
  const path = getDePartPath(normalized);
  const resolved = PartCatalogResolver.resolvePartNumber(normalized, database);
  const displayNumber = resolved?.part_number_display
    || (normalized.length === 11 ? `${normalized.slice(0, 4)} ${normalized.slice(4, 7)} ${normalized.slice(7)}` : normalized);

  if (!resolved) {
    const body = `
      <section class="space-y-3">
        ${renderGermanBreadcrumbs([{ name: t('common.home'), path: HOME_PATH }, { name: t('common.parts'), path: SEARCH_PATH }])}
        <h1 class="text-3xl font-extrabold text-white">${escapeHtml(t('part.notFoundTitle'))}</h1>
        <p class="text-sm text-gray-300">${escapeHtml(t('part.notFoundBody'))}</p>
        <a href="${SEARCH_PATH}" class="inline-flex px-4 py-2.5 rounded-xl bg-gray-900 border border-gray-800 text-gray-200 text-sm font-semibold">${escapeHtml(t('error.backToSearch'))}</a>
      </section>`;
    return renderGermanDocument({
      title: `${t('part.notFoundTitle')} | STIHLDecoder`,
      description: t('part.notFoundBody'),
      path,
      neutralPath: `/onderdeelnummer/${normalized}/`,
      bodyHtml: body,
      existsInBothLanguages: false,
      robotsContent: 'noindex, follow'
    });
  }

  const partName = resolved.part_name_de || PartNameNormalizer.normalizeGermanDisplayName(resolved.part_name_raw || resolved.part_name || resolved.part_name_normalized || '', resolved.part_number || normalized);
  const compatibleModels = Array.isArray(resolved.compatible_models) ? resolved.compatible_models : [];
  const pilotModels = compatibleModels
    .map(entry => findModelForCompatEntry(entry, database))
    .filter(model => Boolean(model) && isDePilotModel(model));
  const uniquePilotModels = [...new Map(pilotModels.map(model => [getSafeModelSlug(model), model])).values()];

  const breadcrumbItems = [
    { name: t('common.home'), path: HOME_PATH },
    { name: t('common.parts'), path: SEARCH_PATH },
    { name: displayNumber, path }
  ];

  const body = `
    <section class="space-y-3">
      ${renderGermanBreadcrumbs(breadcrumbItems)}
      <h1 class="text-3xl font-extrabold text-white tracking-tight">${escapeHtml(t('part.title', { part: displayNumber }))}</h1>
      <p class="text-sm text-gray-300">${escapeHtml(partName)}</p>
      <a href="/onderdeelnummer/${escapeHtml(normalized)}/" hreflang="nl-NL" lang="nl" class="text-2xs text-gray-400 hover:underline">${escapeHtml(t('model.switchToDutch'))} →</a>
    </section>

    <section class="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3">
      <h2 class="text-lg font-bold text-white">${escapeHtml(t('parts.buyTitle'))}</h2>
      ${renderGermanOfferBlock({ partNumber: normalized, partName })}
    </section>

    ${uniquePilotModels.length > 0 ? `
    <section class="space-y-2 text-xs">
      <h2 class="text-lg font-bold text-white">${escapeHtml(t('part.compatibleModels'))}</h2>
      <ul class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        ${uniquePilotModels.map((model) => `<li class="bg-gray-900 border border-gray-800 rounded-xl p-3"><a href="${escapeHtml(getDeModelPath(model))}" class="text-orange-400 font-bold hover:underline">STIHL ${escapeHtml(model.model_name)}</a></li>`).join('')}
      </ul>
    </section>` : ''}

    ${renderAffiliateDisclosureHtml({ locale: 'de-DE' })}
  `;

  const jsonLdData = buildGermanJsonLd({
    path,
    name: t('part.title', { part: displayNumber }),
    description: t('part.description', { part: displayNumber }),
    breadcrumbs: renderGermanBreadcrumbItems(breadcrumbItems)
  });

  return renderGermanDocument({
    title: t('part.title', { part: displayNumber }),
    description: t('part.description', { part: displayNumber }),
    path,
    neutralPath: `/onderdeelnummer/${normalized}/`,
    bodyHtml: body,
    jsonLdData
  });
}

function renderDecoderResult(result, database) {
  if (!result) return '';
  if (!result.success) {
    if (result.isCounterfeit || result.riskLevel === 'SUSPECT_SERIAL') {
      return `<div class="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-5 space-y-2 text-xs" data-de-decoder-result="counterfeit">
        <h2 class="text-lg font-bold text-amber-300">${escapeHtml(t('decoder.counterfeitTitle'))}</h2>
        <p class="text-gray-200 leading-relaxed">${escapeHtml(t('decoder.counterfeitBody'))}</p>
      </div>`;
    }
    return `<div class="bg-red-500/10 border border-red-500/30 rounded-2xl p-5 text-xs text-red-200" data-de-decoder-result="error">
      <p>${escapeHtml(result.error || t('decoder.invalid'))}</p>
    </div>`;
  }

  const rows = [];
  const push = (label, value) => {
    if (value === null || value === undefined || value === '') return;
    rows.push({ label, value: String(value) });
  };

  if (result.type === 'SERIAL_NUMBER') {
    push(t('decoder.serial'), result.officialSerialNumber || result.cleaned || result.inputSerial);
    push(t('decoder.factoryCode'), result.factory?.code);
    push(t('decoder.factoryLocation'), result.factory?.location);
    push(t('decoder.factoryCountry'), getDeFactoryCountryLabel(result.factory?.country));
    push(t('decoder.identityStatus'), result.identityStatus);
    push(t('decoder.confidence'), result.confidenceLabel || result.serialResolution?.confidence);
  } else if (result.type === 'PART_NUMBER') {
    push(t('common.partNumber'), result.formattedPartNo || result.cleaned);
    push(t('decoder.partFamily'), result.familyDetails?.modelGroup || result.modelGroup);
    push('Katalog', result.catalogPart?.part_name_de || PartNameNormalizer.normalizeGermanDisplayName(result.catalogPart?.part_name_raw || result.catalogPart?.part_name || '', result.catalogPart?.part_number || result.cleaned || ''));
  } else if (result.type === 'MODEL_DECODE') {
    push(t('common.model'), result.model);
    push(t('model.seriesCode'), result.seriesCode);
    push(t('decoder.identityStatus'), result.identityStatus);
  }

  const modelLink = (() => {
    if (result.type === 'MODEL_DECODE' && result.modelSlug) {
      const model = findModelBySlug(result.modelSlug, database);
      if (model && isDePilotModel(model)) {
        return `<a href="${escapeHtml(getDeModelPath(model))}" class="inline-flex px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-sm font-bold transition">${escapeHtml(t('decoder.learnMore'))} →</a>`;
      }
      if (model) {
        return `<div class="space-y-1 text-xs"><p class="text-white font-bold">${escapeHtml(t('search.notAvailableTitle'))}</p><p class="text-gray-300">${escapeHtml(t('search.notAvailableBody'))}</p><a href="/${escapeHtml(getSafeCategorySlug(model))}/${escapeHtml(getSafeModelSlug(model))}/" hreflang="nl-NL" lang="nl" class="text-orange-400 hover:underline">${escapeHtml(t('search.viewDutch'))} →</a></div>`;
      }
    }
    if (result.type === 'PART_NUMBER' && result.cleaned) {
      return `<a href="${escapeHtml(getDePartPath(result.cleaned))}" class="inline-flex px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-sm font-bold transition">${escapeHtml(t('parts.partDetail'))} →</a>`;
    }
    return '';
  })();

  const hint = result.type === 'SERIAL_NUMBER'
    ? t('decoder.modelHint')
    : (result.type === 'PART_NUMBER' ? t('decoder.partHint') : '');

  const noModelNotice = result.type === 'SERIAL_NUMBER' && result.identityStatus === 'MODEL_NOT_IDENTIFIED'
    ? `<div class="pt-2 border-t border-gray-800 space-y-1 text-xs">
        <p class="text-white font-bold">${escapeHtml(t('decoder.noModelTitle'))}</p>
        <p class="text-gray-300">${escapeHtml(t('decoder.noModelBody'))}</p>
      </div>`
    : '';

  return `<div class="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3 text-xs" data-de-decoder-result="${escapeHtml(result.type || 'unknown')}">
    <div class="flex flex-wrap items-center gap-2">
      <h2 class="text-lg font-bold text-white">${escapeHtml(t('decoder.resultTitle'))}</h2>
      <span class="px-2 py-0.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 text-3xs font-semibold">${escapeHtml(t('decoder.formatValid'))}</span>
      <span class="px-2 py-0.5 rounded-full border border-gray-700 bg-gray-800 text-gray-300 text-3xs font-semibold">${escapeHtml(t('decoder.formatOnly'))}</span>
    </div>
    <dl class="grid grid-cols-1 sm:grid-cols-2 gap-2">
      ${rows.map(row => `<div class="bg-gray-950/70 border border-gray-800 rounded-lg p-3">
        <dt class="text-2xs text-gray-400">${escapeHtml(row.label)}</dt>
        <dd class="text-sm font-bold text-white break-words">${escapeHtml(row.value)}</dd>
      </div>`).join('')}
    </dl>
    ${hint ? `<p class="text-2xs text-gray-400 leading-relaxed">${escapeHtml(hint)}</p>` : ''}
    ${noModelNotice}
    ${modelLink ? `<div class="pt-1">${modelLink}</div>` : ''}
    <p class="text-3xs text-gray-500 border-t border-gray-800 pt-2">${escapeHtml(t('decoder.sourceNote'))}</p>
  </div>`;
}

/**
 * German serial number / part number decoder page.
 * @param {Object} database
 * @param {Object} [params]
 * @param {string} [params.input]
 * @returns {string}
 */
export function renderGermanDecoderPage(database = {}, { input = '' } = {}) {
  const trimmed = String(input || '').trim();
  const result = trimmed ? decodeStihlCode(trimmed, database) : null;

  const body = `
    <section class="space-y-3">
      ${renderGermanBreadcrumbs([
        { name: t('common.home'), path: HOME_PATH },
        { name: t('decoder.title'), path: DECODER_PATH }
      ])}
      <h1 class="text-3xl font-extrabold text-white tracking-tight">${escapeHtml(t('decoder.title'))}</h1>
      <p class="text-sm text-gray-300 max-w-3xl leading-relaxed">${escapeHtml(t('decoder.lead'))}</p>
    </section>

    <form action="${DECODER_PATH}" method="get" class="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3">
      <label class="space-y-1 block">
        <span class="text-2xs text-gray-400 block">${escapeHtml(t('decoder.label'))}</span>
        <input type="text" name="nr" value="${escapeHtml(trimmed)}" placeholder="${escapeHtml(t('decoder.placeholder'))}" inputmode="numeric" autocomplete="off" class="w-full px-3 py-3 rounded-xl bg-gray-950 border border-gray-700 text-white text-base font-mono tracking-wide focus:outline-none focus:ring-2 focus:ring-orange-500/70">
      </label>
      <button type="submit" class="px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-sm font-bold transition">${escapeHtml(t('decoder.submit'))}</button>
      <p class="text-3xs text-gray-500 leading-relaxed">${escapeHtml(t('decoder.sourceNote'))}</p>
    </form>

    ${trimmed && !result ? `<div class="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-5 text-xs text-amber-200">${escapeHtml(t('decoder.empty'))}</div>` : ''}
    ${renderDecoderResult(result, database)}
  `;

  const jsonLdData = buildGermanJsonLd({
    path: DECODER_PATH,
    name: t('decoder.metaTitle'),
    description: t('decoder.metaDescription'),
    breadcrumbs: renderGermanBreadcrumbItems([
      { name: t('common.home'), path: HOME_PATH },
      { name: t('decoder.title'), path: DECODER_PATH }
    ])
  });

  return renderGermanDocument({
    title: `${t('decoder.metaTitle')} | STIHLDecoder`,
    description: t('decoder.metaDescription'),
    path: DECODER_PATH,
    neutralPath: '/',
    bodyHtml: body,
    jsonLdData,
    existsInBothLanguages: false,
    // A decoder result is a personalised lookup; only the empty form may ever
    // be indexed, and only after editorial approval.
    robotsContent: trimmed ? 'noindex, follow' : null
  });
}

/**
 * German legal and disclosure page.
 * @returns {string}
 */
export function renderGermanLegalPage() {
  const profile = getGermanLegalProfile();
  const openBlockers = getGermanLegalBlockers(profile).filter(blocker => blocker.mandatory);
  const providerHtml = `
      <div class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-2 text-xs" data-legal-provider="${profile.ready ? 'complete' : 'incomplete'}">
        <h2 class="text-lg font-bold text-white">${escapeHtml(t('legal.imprintHeading'))}</h2>
        <p class="text-gray-200"><strong>${escapeHtml(profile.companyName || profile.operatorName)}</strong></p>
        ${profile.addressLines.length > 0
          ? `<p class="text-gray-300">${profile.addressLines.map(line => escapeHtml(line)).join('<br>')}</p>`
          : `<p class="text-amber-300/90">${escapeHtml(t('legal.valueMissing'))}</p>`}
        <p class="text-gray-300">E-Mail: ${profile.email ? escapeHtml(profile.email) : `<span class="text-amber-300/90">${escapeHtml(t('legal.valueMissing'))}</span>`}</p>
        ${openBlockers.length > 0 ? `<p class="text-2xs text-amber-200/80">${escapeHtml(t('legal.blockerBody'))}</p>` : ''}
        <div class="flex flex-wrap gap-2 pt-1 text-2xs">
          <a href="/de/impressum/" class="px-3 py-2 rounded-lg bg-orange-600 hover:bg-orange-500 text-white font-bold transition">${escapeHtml(t('legal.imprintTitle'))} →</a>
          <a href="/de/datenschutz/" class="px-3 py-2 rounded-lg bg-gray-900 hover:bg-gray-800 border border-gray-700 text-gray-200 font-semibold transition">${escapeHtml(t('legal.privacyTitle'))} →</a>
        </div>
      </div>`;

  const body = `
    <section class="space-y-3">
      ${renderGermanBreadcrumbs([
        { name: t('common.home'), path: HOME_PATH },
        { name: t('legal.title'), path: LEGAL_PATH }
      ])}
      <h1 class="text-3xl font-extrabold text-white tracking-tight">${escapeHtml(t('legal.title'))}</h1>
      <p class="text-sm text-gray-300 max-w-3xl leading-relaxed">${escapeHtml(t('legal.lead'))}</p>
    </section>

    ${renderAffiliateDisclosureHtml({ locale: 'de-DE' })}

    ${providerHtml}

    <section class="space-y-3 text-xs">
      <div class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-2">
        <h2 class="text-lg font-bold text-white">${escapeHtml(t('legal.privacyHeading'))}</h2>
        <p class="text-gray-300 leading-relaxed">${escapeHtml(t('legal.privacyBody'))}</p>
        <a href="/de/datenschutz/" class="text-orange-400 hover:underline">${escapeHtml(t('legal.privacyTitle'))} →</a>
      </div>
      <div class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-2">
        <h2 class="text-lg font-bold text-white">${escapeHtml(t('legal.liabilityHeading'))}</h2>
        <p class="text-gray-300 leading-relaxed">${escapeHtml(t('legal.liabilityBody'))}</p>
      </div>
      <div class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-2">
        <h2 class="text-lg font-bold text-white">${escapeHtml(t('legal.trademarkHeading'))}</h2>
        <p class="text-gray-300 leading-relaxed">${escapeHtml(t('legal.trademarkBody'))}</p>
      </div>
    </section>
  `;

  const jsonLdData = buildGermanJsonLd({
    path: LEGAL_PATH,
    name: t('legal.title'),
    description: t('legal.description'),
    breadcrumbs: renderGermanBreadcrumbItems([
      { name: t('common.home'), path: HOME_PATH },
      { name: t('legal.title'), path: LEGAL_PATH }
    ])
  });

  return renderGermanDocument({
    title: `${t('legal.title')} | STIHLDecoder`,
    description: t('legal.description'),
    path: LEGAL_PATH,
    neutralPath: '/privacy/',
    bodyHtml: body,
    jsonLdData,
    // The legal hub has no Dutch twin: /privacy/ answers `noindex, follow`, so it
    // may not be offered as an hreflang alternate. A German-only page emits no
    // alternate set at all.
    existsInBothLanguages: false
  });
}

/**
 * German 404 page. Always noindex.
 * @param {Object} [params]
 * @param {string} [params.path]
 * @returns {string}
 */
export function renderGermanNotFoundPage({ path = HOME_PATH } = {}) {
  const body = `
    <section class="max-w-2xl mx-auto text-center space-y-4 py-10">
      <div class="inline-flex p-4 rounded-full bg-orange-500/10 text-orange-400 border border-orange-500/20 text-3xl font-black">404</div>
      <h1 class="text-3xl font-extrabold text-white">${escapeHtml(t('error.notFoundTitle'))}</h1>
      <p class="text-sm text-gray-400">${escapeHtml(t('error.notFoundBody'))}</p>
      <div class="flex flex-wrap justify-center gap-2 text-xs">
        <a href="${HOME_PATH}" class="px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold transition">${escapeHtml(t('error.backHome'))}</a>
        <a href="${SEARCH_PATH}" class="px-4 py-2.5 rounded-xl bg-gray-900 hover:bg-gray-800 border border-gray-800 text-gray-300 font-medium transition">${escapeHtml(t('error.backToSearch'))}</a>
      </div>
    </section>
  `;

  return renderGermanDocument({
    title: `${t('error.notFoundTitle')} | STIHLDecoder`,
    description: t('error.notFoundBody'),
    path,
    neutralPath: '/',
    bodyHtml: body,
    existsInBothLanguages: false,
    robotsContent: 'noindex, follow'
  });
}

export const GERMAN_ROUTES = Object.freeze({
  home: HOME_PATH,
  search: SEARCH_PATH,
  decoder: DECODER_PATH,
  legal: LEGAL_PATH
});
