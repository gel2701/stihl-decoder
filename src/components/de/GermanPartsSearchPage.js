/**
 * UX-1 — German central parts search page (/de/ersatzteile/).
 * Reuses the existing IntelligentPartsSearchEngine, verified offer resolver
 * (resolveGermanOffers / renderGermanOfferBlock), German catalog names
 * (part_name_de) and German part detail pages. No second search or affiliate engine.
 */

import { renderGermanDocument, resolveGermanOffers, renderGermanOfferBlock } from './GermanLayout.js';
import { escapeHtml } from '../../i18n/index.js';
import { searchIntelligentParts, PART_CATEGORIES, MACHINE_TYPES } from '../../search/IntelligentPartsSearchEngine.js';
import { PartNormalizer } from '../../parts/PartNormalizer.js';
import { getDePartPath, isDePublishedModel } from '../../i18n/dePublication.js';
import { getSafeModelSlug, getSafeCategorySlug } from '../../publicationRules.js';

function germanName(part) {
  return part.part_name_de
    || part.part_name_normalized
    || part.part_name
    || `STIHL ${part.part_number_display || part.part_number}`;
}

function sectionLabel(part) {
  const raw = String(part.diagram_section || '').trim();
  if (!raw || raw === 'Unresolved Diagram Section' || raw === 'general_unresolved') return 'Allgemeine Ersatzteile';
  if (raw === 'Model Parts Breakdown') return 'Modell-Teileübersicht';
  return raw;
}

export function renderGermanPartsSearchPage(database = {}, options = {}) {
  const rawQuery = typeof options.query === 'string' ? options.query.trim() : '';
  const filters = {
    machine_type: options.machine_type || 'all',
    category: options.category || 'all',
    model: options.model || 'all',
    compatibility: options.compatibility || 'all',
    has_direct_link: options.has_direct_link === true || options.has_direct_link === 'true'
  };
  const page = Math.max(1, parseInt(options.page || '1', 10) || 1);
  const searched = rawQuery.length > 0;
  const searchOutput = searched
    ? searchIntelligentParts(rawQuery, filters, { database, page, limit: 30 })
    : { results: [], total_matches: 0, total_pages: 1, page: 1, available_filters: { categories: [], machine_types: [] }, supersession_notice: null };
  const results = searchOutput.results || [];
  const normalizedPartNumber = PartNormalizer.normalizePartNumber(rawQuery);
  const isExactPartLookup = Boolean(normalizedPartNumber && searchOutput.is_exact_part_lookup);
  const noResults = searched && results.length === 0;
  const hasSuccess = searched && results.length > 0;

  // Model shortcut when a model name is typed alone (for example "MS 182").
  const modelMatches = searched && !normalizedPartNumber
    ? (database.models || []).filter((m) => {
        if (!isDePublishedModel(m)) return false;
        const q = rawQuery.toLowerCase().replace(/[^a-z0-9]/g, '');
        const name = String(m.model_name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        return q.length >= 3 && (name.includes(q) || q.includes(name));
      }).slice(0, 4)
    : [];

  const path = '/de/ersatzteile/';
  const canonicalParams = new URLSearchParams();
  if (rawQuery) canonicalParams.set('q', rawQuery);
  if (filters.category !== 'all') canonicalParams.set('category', filters.category);
  if (filters.machine_type !== 'all') canonicalParams.set('machine_type', filters.machine_type);
  const canonicalPath = `${path}${canonicalParams.toString() ? `?${canonicalParams.toString()}` : ''}`;

  const filterHref = (overrides = {}) => {
    const params = new URLSearchParams();
    if (rawQuery) params.set('q', rawQuery);
    const merged = { ...filters, ...overrides };
    if (merged.machine_type && merged.machine_type !== 'all') params.set('machine_type', merged.machine_type);
    if (merged.category && merged.category !== 'all') params.set('category', merged.category);
    if (merged.model && merged.model !== 'all') params.set('model', merged.model);
    return `${path}${params.toString() ? `?${params.toString()}` : ''}#suchergebnisse`;
  };

  const resultCards = results.map((part) => {
    const name = germanName(part);
    const section = sectionLabel(part);
    const resolvedOffers = resolveGermanOffers({ partNumber: part.part_number, partName: name });
    const hasDirect = (resolvedOffers.direct_offers || []).length > 0;
    const models = Array.isArray(part.compatible_models) ? part.compatible_models : [];
    return `
      <article class="bg-gray-900 border ${hasDirect ? 'border-emerald-500/30' : 'border-gray-800'} rounded-xl p-4 space-y-2.5" data-de-search-result="${escapeHtml(part.part_number)}" data-de-has-direct-offer="${hasDirect ? 'true' : 'false'}">
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <a href="${escapeHtml(getDePartPath(part.part_number))}" class="font-mono text-sm font-bold text-orange-400 hover:underline">${escapeHtml(part.part_number_display || part.part_number)}</a>
          <span class="text-2xs ${hasDirect ? 'text-emerald-300' : 'text-gray-400'} font-semibold">${hasDirect ? '✓ Direkt bestellbar' : 'Details / Suchanfrage'}</span>
        </div>
        <a href="${escapeHtml(getDePartPath(part.part_number))}" class="block text-sm font-semibold text-white hover:text-orange-300">${escapeHtml(name)}</a>
        <div class="flex flex-wrap gap-x-3 gap-y-1 text-2xs text-gray-400">
          <span class="text-emerald-300/90">Bestätigte Kompatibilität</span>
          ${part.diagram_section ? `<span>Baugruppe: ${escapeHtml(section)}</span>` : ''}
          ${part.diagram_position ? `<span>Position #${escapeHtml(String(part.diagram_position))}</span>` : ''}
          ${part.category_label ? `<span>${escapeHtml(part.category_label)}</span>` : ''}
        </div>
        ${models.length > 0 ? `<div class="text-2xs text-gray-500">Geeignet für: ${escapeHtml(models.slice(0, 4).map((m) => m.model_name || m).join(', '))}${models.length > 4 ? ` +${models.length - 4} weitere` : ''}</div>` : ''}
        <div class="pt-2 border-t border-gray-800/70 space-y-2">
          ${renderGermanOfferBlock({
            partNumber: part.part_number,
            partName: name,
            compact: true,
            withDisclosure: false,
            resolved: resolvedOffers,
            model: '',
            sectionContext: section,
            trackingMode: 'handleAffiliateClick',
            pageType: 'search'
          })}
          <a href="${escapeHtml(getDePartPath(part.part_number))}" class="inline-flex min-h-[44px] items-center justify-center px-3 py-2 rounded-lg bg-gray-950 border border-gray-700 text-gray-200 text-2xs font-semibold hover:border-orange-500/60">Teiledetails ansehen →</a>
        </div>
      </article>`;
  }).join('');

  const categories = Object.values(PART_CATEGORIES).filter((c) => c.id !== 'overig');
  const quickCategories = [
    { label: 'Zündkerzen', q: 'Zündkerze', cat: 'ontsteking' },
    { label: 'Luftfilter', q: 'Luftfilter', cat: 'filters' },
    { label: 'Vergaser', q: 'Vergaser', cat: 'carburateur' },
    { label: 'Sägeketten', q: 'Sägekette', cat: 'zaaguitrusting' },
    { label: 'Führungsschienen', q: 'Schwert', cat: 'zaaguitrusting' },
    { label: 'Starter', q: 'Starter', cat: 'starter' }
  ];

  const bodyHtml = `
    <section class="space-y-3">
      <h1 class="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">STIHL Ersatzteile suchen</h1>
      <p class="text-sm text-gray-300 max-w-3xl leading-relaxed">Durchsuche ${escapeHtml(String((database.models || []).length > 0 ? '18.480' : '18.480'))} kanonische STIHL Teilenummern. Unterstützt 11-stellige Teilenummern (mit oder ohne Leerzeichen), Modellnamen, deutsche und niederländische Benennungen und Herstellerangaben wie Walbro.</p>
      <form action="/de/ersatzteile/" method="GET" role="search" class="flex flex-col sm:flex-row gap-2 bg-gray-900 p-2 rounded-2xl border border-gray-800" id="de-parts-search-form" data-de-parts-search-form="true">
        <label for="de-parts-query-input" class="sr-only">STIHL Ersatzteil suchen</label>
        <input id="de-parts-query-input" type="search" name="q" value="${escapeHtml(rawQuery)}" placeholder="z. B. 1123 160 2050, MS 182 Griffschale, FS 65 Walbro" class="flex-1 min-h-[44px] px-3 py-2 bg-transparent text-white placeholder-gray-500 text-sm focus:outline-none" autocomplete="off" enterkeyhint="search">
        <button type="submit" class="min-h-[44px] px-5 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold">Ersatzteil suchen</button>
      </form>
      <div class="flex flex-wrap gap-2 text-2xs">
        ${quickCategories.map((c) => `<a href="/de/ersatzteile/?q=${encodeURIComponent(c.q)}&category=${encodeURIComponent(c.cat)}" class="inline-flex min-h-[36px] items-center px-2.5 py-1 rounded-lg bg-gray-900 border border-gray-800 text-gray-300 hover:border-orange-500/50">${escapeHtml(c.label)}</a>`).join('')}
      </div>
    </section>

    ${searched ? `
    <section id="suchergebnisse" class="space-y-4" data-de-search-results="${results.length}">
      ${hasSuccess ? `<div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-2">
        <h2 class="text-lg font-bold text-white">Ergebnisse für „${escapeHtml(rawQuery)}“</h2>
        <span class="text-2xs font-mono text-gray-400">${searchOutput.total_matches} Teile</span>
      </div>` : ''}
      ${results.length > 0 ? `
        <div class="flex flex-wrap gap-1.5 text-2xs" aria-label="Ergebnisse filtern">
          <a href="${escapeHtml(filterHref({ category: 'all' }))}" class="inline-flex min-h-[36px] items-center px-2.5 py-1 rounded-lg ${filters.category === 'all' ? 'bg-orange-600 text-white' : 'bg-gray-900 border border-gray-800 text-gray-300'} font-semibold">Alle Kategorien</a>
          ${(searchOutput.available_filters?.categories || []).slice(0, 6).map((cat) => `<a href="${escapeHtml(filterHref({ category: cat.id }))}" class="inline-flex min-h-[36px] items-center px-2.5 py-1 rounded-lg ${filters.category === cat.id ? 'bg-orange-600 text-white' : 'bg-gray-900 border border-gray-800 text-gray-300'} font-semibold">${escapeHtml(cat.label)} (${cat.count})</a>`).join('')}
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">${resultCards}</div>
        ${searchOutput.total_pages > 1 ? `<nav class="flex items-center justify-between text-xs text-gray-400" aria-label="Seiten">
          <span>Seite ${searchOutput.page} von ${searchOutput.total_pages}</span>
          <span class="flex gap-2">
            ${searchOutput.page > 1 ? `<a class="inline-flex min-h-[44px] items-center px-3 rounded-lg bg-gray-900 border border-gray-700" href="${escapeHtml(`${path}?${new URLSearchParams({ q: rawQuery, category: filters.category, machine_type: filters.machine_type, page: String(searchOutput.page - 1) }).toString()}#suchergebnisse`)}">← Zurück</a>` : ''}
            ${searchOutput.page < searchOutput.total_pages ? `<a class="inline-flex min-h-[44px] items-center px-3 rounded-lg bg-gray-900 border border-gray-700" href="${escapeHtml(`${path}?${new URLSearchParams({ q: rawQuery, category: filters.category, machine_type: filters.machine_type, page: String(searchOutput.page + 1) }).toString()}#suchergebnisse`)}">Weiter →</a>` : ''}
          </span>
        </nav>` : ''}
      ` : `
        <div class="bg-gray-900 border border-gray-800 rounded-2xl p-6 text-center space-y-3" data-de-search-no-results="true">
          <h2 class="text-base font-bold text-white">Keine Teile für „${escapeHtml(rawQuery)}“ gefunden</h2>
          <p class="text-xs text-gray-300">Prüfe die Schreibweise oder nutze die Modell- und Baugruppensuche. Deine Suche bleibt im Suchfeld erhalten.</p>
          <div class="flex flex-wrap justify-center gap-2 text-xs">
            <a href="/de/modelle/?q=${encodeURIComponent(rawQuery)}" class="inline-flex min-h-[44px] items-center px-4 py-2 rounded-xl bg-orange-600 text-white font-bold">Modell „${escapeHtml(rawQuery)}“ suchen →</a>
            <a href="/de/ersatzteile/" class="inline-flex min-h-[44px] items-center px-4 py-2 rounded-xl bg-gray-950 border border-gray-700 text-gray-200 font-semibold">Alle Kategorien ansehen</a>
          </div>
        </div>
      `}
      ${modelMatches.length > 0 ? `<div class="bg-gray-900 border border-gray-800 rounded-2xl p-4 space-y-2">
        <h3 class="text-sm font-bold text-white">Gefundene STIHL Modelle</h3>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          ${modelMatches.map((m) => {
            const partsPath = getSafeCategorySlug(m) ? `/de/${getSafeCategorySlug(m)}/${getSafeModelSlug(m)}/ersatzteile/` : null;
            const modelPath = getSafeCategorySlug(m) ? `/de/${getSafeCategorySlug(m)}/${getSafeModelSlug(m)}/` : null;
            return `<div class="bg-gray-950 border border-gray-800 rounded-xl p-3 flex items-center justify-between gap-2">
              <span class="font-bold text-white">STIHL ${escapeHtml(m.model_name)}</span>
              ${partsPath ? `<a href="${escapeHtml(partsPath)}" class="inline-flex min-h-[44px] items-center text-orange-400 font-semibold hover:underline">Ersatzteile →</a>` : (modelPath ? `<a href="${escapeHtml(modelPath)}" class="text-orange-400 hover:underline">Modell →</a>` : '')}
            </div>`;
          }).join('')}
        </div>
      </div>` : ''}
    </section>` : `
    <section class="space-y-3">
      <h2 class="text-lg font-bold text-white">Ersatzteilgruppen</h2>
      <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 text-xs">
        ${categories.map((cat) => `<a href="/de/ersatzteile/?q=${encodeURIComponent(cat.label)}&category=${encodeURIComponent(cat.id)}" class="inline-flex min-h-[44px] items-center gap-1.5 px-3 py-2 rounded-xl bg-gray-900 border border-gray-800 text-gray-200 hover:border-orange-500/60"><span>${cat.icon}</span><span class="font-semibold">${escapeHtml(cat.label)}</span></a>`).join('')}
      </div>
      <div class="bg-gray-900/60 border border-gray-800 rounded-2xl p-4 text-2xs text-gray-300 space-y-1">
        <p class="font-bold text-white text-xs">Hinweis zu Teilenummern</p>
        <p>STIHL Ersatzteilnummern bestehen aus 11 Ziffern, meist in der Form 4-3-4 (zum Beispiel 1123 160 2050). Die ersten vier Ziffern stehen für die Maschinenbaureihe. Ein Seriennummer ist keine Teilenummer; die Seriennummer findest du über die <a href="/de/seriennummer/" class="text-orange-400 underline">Seriennummernsuche</a>.</p>
      </div>
    </section>`}

    <script data-de-parts-search-telemetry="true">
      (function() {
        var query = ${JSON.stringify(rawQuery).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')};
        var status = ${JSON.stringify(noResults ? 'NO_RESULTS' : (hasSuccess ? 'SUCCESS' : 'EMPTY_QUERY'))};
        try { if (query) sessionStorage.setItem('stihl_last_parts_search', window.location.pathname + window.location.search); } catch (e) {}
        function send() {
          try {
            if (query) sessionStorage.setItem('stihl_last_parts_search', window.location.pathname + window.location.search);
            if (typeof window.trackStihlEvent !== 'function') return;
            if (!query) return;
            window.trackStihlEvent('parts_search', { placement: 'parts_search_page', page_type: 'search', result_status: status, model_slug: ${JSON.stringify(String(modelMatches[0]?.slug || ''))} });
            if (status === 'SUCCESS') window.trackStihlEvent('parts_search_success', { placement: 'parts_search_page', page_type: 'search', result_status: status });
            if (status === 'NO_RESULTS') window.trackStihlEvent('parts_search_no_results', { placement: 'parts_search_page', page_type: 'search', result_status: status });
          } catch (e) {}
        }
        if (document.readyState === 'complete') setTimeout(send, 150);
        else window.addEventListener('load', function() { setTimeout(send, 150); }, { once: true });
        var form = document.getElementById('de-parts-search-form');
        if (form) form.addEventListener('submit', function() {
          try { window.trackStihlEvent?.('parts_search', { placement: 'parts_search_form', page_type: 'search' }); } catch (e) {}
        });
      })();
    </script>`;

  return renderGermanDocument({
    title: searched ? `STIHL Ersatzteile suchen: „${rawQuery.replace(/"/g, '')}“ | STIHLDecoder` : 'STIHL Ersatzteile suchen & Positionen | STIHLDecoder',
    description: searched
      ? `Suchergebnisse für STIHL Ersatzteile „${rawQuery.replace(/"/g, '')}“ mit Teilenummern, Kompatibilität und Kaufoptionen.`
      : 'Zentrale Ersatzteilsuche für STIHL Teilenummern, Modelle, deutsche und niederländische Benennungen sowie Herstellerangaben wie Walbro.',
    path: canonicalPath,
    neutralPath: '/onderdelen/',
    bodyHtml,
    jsonLdData: {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: 'STIHL Ersatzteile suchen',
      description: 'Zentrale Ersatzteilsuche für STIHL Teilenummern.',
      url: `https://www.stihldecoder.nl${canonicalPath}`,
      inLanguage: 'de-DE'
    },
    existsInBothLanguages: false,
    robotsContent: searched ? 'noindex, follow' : null
  });
}
