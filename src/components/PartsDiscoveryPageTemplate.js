/**
 * Central Parts Discovery Page Template for STIHLDecoder.nl
 * Phase 5 — Intelligent Parts Search & Multi-Dimensional Catalog Filtering
 *
 * Implements `/onderdelen/` as a centralized, authoritative parts search engine:
 * 1. Exact Part Number Match (compact "11231602050", formatted "1123 160 2050", whitespace variations)
 * 2. Verified Supersessions & Replacement Alerts (e.g. 4203 400 1301 -> 4203 400 1302)
 * 3. Model Filter & Recognition (e.g. "MS 261", "FS 350", "MS 260") -> links to model parts guide
 * 4. Multi-Dimensional Filters: Machine Type, Category, Compatibility Status, Direct Purchase
 * 5. Component Text Search with Multilingual Synonyms (Dutch, German, English)
 * 6. Non-negotiable Trust & Compatibility Guards ("Bevestigde compatibiliteit")
 * 7. Verified Amazon Affiliate Integration
 * 8. Full SEO Metadata, Breadcrumbs, and Structured Data
 *
 * ZERO FUZZY MISATTRIBUTION:
 * Exact part matches are strictly segregated from text and model search results.
 */

import { PartNormalizer } from '../parts/PartNormalizer.js';
import { PartCatalogResolver } from '../parts/PartCatalogResolver.js';
import { renderBreadcrumbsHtml } from './Breadcrumbs.js';
import { renderSeoMeta } from './SeoMeta.js';
import { PRIMARY_ORIGIN } from '../config.js';
import { getSafeModelPath, getSafeModelPartsPath } from '../publicationRules.js';
import { isPartIndexable, getIndexablePartEntry } from '../seo/PartIndexationRegistry.js';
import { getPartAffiliateOffers } from '../search/IntelligentPartsSearchEngine.js';
import { findMaintenanceAccessory, ACCESSORIES_NL_PATH } from '../maintenance/AccessoryCatalog.js';
import { renderMultiMarketplaceButtonsHtml } from './MarketplaceButtons.js';
import { appendInstructionVideoJsonLd, getInstructionVideoCopy, INSTRUCTION_VIDEO_START_CAUSES_KEY, renderInstructionVideoTriggerHtml } from './InstructionVideo.js';
import {
  searchIntelligentParts,
  checkPartSupersession,
  PART_CATEGORIES,
  MACHINE_TYPES
} from '../search/IntelligentPartsSearchEngine.js';

function escapePartsHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatPublicSectionName(sectionName, fallback = 'Algemeen') {
  if (!sectionName) return fallback;
  const trimmed = String(sectionName).trim();
  if (!trimmed || trimmed === 'Unresolved Diagram Section' || trimmed === 'general_unresolved') {
    return fallback;
  }
  return trimmed;
}

export function renderPartsDiscoveryPageHtml(query = '', database = {}, baseUrl = PRIMARY_ORIGIN, options = {}) {
  const rawQuery = (typeof query === 'string' ? query : '').trim();
  const canonicalUrl = `${baseUrl}/onderdelen/`;
  const accessoryMatch = /^[\d\s.-]+$/.test(rawQuery) ? findMaintenanceAccessory(rawQuery) : null;

  const breadcrumbs = [
    { name: 'Home', url: '/' },
    { name: 'Onderdelen Zoeker', url: '/onderdelen/' }
  ];
  const breadcrumbsHtml = renderBreadcrumbsHtml(breadcrumbs);

  // Filters from options
  const filterOptions = {
    machine_type: options.machine_type || 'all',
    category: options.category || 'all',
    model: options.model || 'all',
    variant: String(options.variant || '').replace(/[^a-zA-Z0-9 ._+()\/-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'all',
    compatibility: options.compatibility || 'all',
    has_direct_link: Boolean(options.has_direct_link)
  };
  const selectedVariantParam = filterOptions.variant !== 'all' ? filterOptions.variant : '';
  const modelParam = filterOptions.model !== 'all' ? `&model=${encodeURIComponent(filterOptions.model)}` : '';

  const page = Math.max(1, parseInt(options.page || '1', 10) || 1);

  // The chain-selection video is only shown in a saw-chain/bar context so it
  // never crowds generic part-number lookups for other equipment.
  const chainPartsContextPattern = /zaagketting|zaagblad|kettingsteek|aandrijfschakel|groefbreedte|kettingscherp|kettingzaag|saw chain|guide bar|sägekette|kettenteilung/i;
  // Start-problem searches get the six-causes video; a start-related query wins
  // over the broader "kettingzaag" chain keyword (e.g. "kettingzaag start niet").
  const startPartsContextPattern = /start(?:probleem|problemen|t niet|t slecht)?|springt niet|springt nicht|slaat af|slaat direct af|geen benzine|geen vonk|verzopen|ontsteking|ontstekingsmodule|bougie|brandstoffilter|brandstofslang|brandstofpomp|luchtfilter|carburateur|stationair|zündkerze|zündung|vergaser|kraftstoff|luftfilter|säuft ab|abgesoffen/i;
  const showStartInstructionVideo = filterOptions.category === 'ontsteking' || filterOptions.category === 'carburateur' || filterOptions.category === 'filters' || startPartsContextPattern.test(rawQuery);
  const showChainInstructionVideo = !showStartInstructionVideo && (filterOptions.category === 'zaaguitrusting' || chainPartsContextPattern.test(rawQuery));
  const chainVideoKey = 'chain-selection-stihl';
  const chainVideoCopy = getInstructionVideoCopy('nl-NL', chainVideoKey);
  const chainFollowUpParams = new URLSearchParams();
  chainFollowUpParams.set('q', rawQuery || 'zaagketting');
  chainFollowUpParams.set('category', filterOptions.category && filterOptions.category !== 'all' ? filterOptions.category : 'zaaguitrusting');
  if (filterOptions.machine_type && filterOptions.machine_type !== 'all') chainFollowUpParams.set('machine_type', filterOptions.machine_type);
  if (filterOptions.model && filterOptions.model !== 'all') chainFollowUpParams.set('model', filterOptions.model);
  if (selectedVariantParam) chainFollowUpParams.set('variant', selectedVariantParam);
  if (filterOptions.compatibility && filterOptions.compatibility !== 'all') chainFollowUpParams.set('compatibility', filterOptions.compatibility);
  if (filterOptions.has_direct_link) chainFollowUpParams.set('has_direct_link', 'true');
  const chainFollowUpHref = `/onderdelen/?${chainFollowUpParams.toString()}#parts-results`;
  const startVideoKey = INSTRUCTION_VIDEO_START_CAUSES_KEY;
  const startVideoCopy = getInstructionVideoCopy('nl-NL', startVideoKey);
  const startFollowUpParams = new URLSearchParams();
  if (filterOptions.model && filterOptions.model !== 'all') startFollowUpParams.set('model', filterOptions.model);
  if (selectedVariantParam) startFollowUpParams.set('variant', selectedVariantParam);
  const startFollowUpHref = `/gidsen/stihl-kettingzaag-start-niet/${startFollowUpParams.toString() ? `?${startFollowUpParams.toString()}` : ''}#diagnose`;

  // Analyze query type
  const normPartNo = PartNormalizer.normalizePartNumber(rawQuery);
  const isPartNumberQuery = Boolean(normPartNo);

  let exactMatchResult = null;
  let modelMatches = [];
  let searched = rawQuery.length > 0;
  let supersessionNotice = null;

  // Execute Intelligent Search
  const searchOutput = searchIntelligentParts(rawQuery, filterOptions, {
    database,
    page,
    limit: options.limit || 30,
    modelId: options.modelId
  });

  const textSearchResults = searchOutput.results || [];
  supersessionNotice = searchOutput.supersession_notice || (normPartNo ? checkPartSupersession(normPartNo) : null);

  if (isPartNumberQuery) {
    // 1. Exact Part Number Lookup
    const resolved = PartCatalogResolver.resolvePartNumber(normPartNo, database);
    if (resolved && resolved.part_number) {
      const isIndexable = isPartIndexable(resolved.part_number);
      const indexEntry = isIndexable ? getIndexablePartEntry(resolved.part_number) : null;
      exactMatchResult = {
        ...resolved,
        is_indexable: isIndexable,
        clean_name: indexEntry?.clean_name || resolved.technical_profile?.display_name || resolved.part_name || 'STIHL Vervangingsonderdeel',
        formatted_number: PartNormalizer.formatPartNumber(resolved.part_number),
        purchase_offer: searchOutput.results?.[0]?.purchase_offer || null
      };
    }
  } else if (rawQuery.length >= 2) {
    // 2. Check if query matches a known model
    const cleanQ = rawQuery.toLowerCase().replace(/[^a-z0-9]/g, '');
    const allModels = database.models || [];
    modelMatches = allModels.filter(m => {
      if (m.data_status === 'EVIDENCE_STORE_LINKED') return false;
      const mNameClean = (m.model_name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const mSlugClean = (m.slug || m.id || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      return mNameClean.includes(cleanQ) || mSlugClean.includes(cleanQ);
    }).slice(0, 6);
  }

  const searchSuggestions = (searched && !exactMatchResult && modelMatches.length === 0 && textSearchResults.length === 0)
    ? PartCatalogResolver.getSearchSuggestions(rawQuery)
    : null;

  // Phase 135: when an 11-digit part number is not in the catalog, keep the
  // value visible and offer known parts from the same documented series.
  let relatedPartNumbers = [];
  if (isPartNumberQuery && !exactMatchResult && normPartNo) {
    const seriesPrefix = normPartNo.slice(0, 4);
    try {
      relatedPartNumbers = PartCatalogResolver.searchParts(seriesPrefix, 12)
        .filter((part) => part && part.part_number && String(part.part_number).startsWith(seriesPrefix) && String(part.part_number) !== normPartNo)
        .slice(0, 6);
    } catch (e) {
      relatedPartNumbers = [];
    }
  }

  let nonCanonicalActiveOffers = [];
  if (isPartNumberQuery && !exactMatchResult && normPartNo) {
    try {
      const fallbackMulti = getPartAffiliateOffers(normPartNo, '', { market: 'NL' });
      nonCanonicalActiveOffers = (fallbackMulti?.direct_offers || []).filter((offer) => offer && offer.url);
    } catch {
      nonCanonicalActiveOffers = [];
    }
  }
  const nonCanonicalOfferSectionHtml = nonCanonicalActiveOffers.length > 0 ? `
      <div class="bg-gray-900/80 border border-orange-500/30 rounded-2xl p-5 space-y-3" data-search-noncanonical-offers="${nonCanonicalActiveOffers.length}">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-base font-bold text-white">Actieve aanbieding voor ${escapePartsHtml(PartNormalizer.formatPartNumber(normPartNo))}</h2>
          <span class="text-2xs font-mono text-orange-300 bg-orange-500/10 border border-orange-500/30 rounded px-2 py-0.5">Niet in canonieke catalogus</span>
        </div>
        <p class="text-xs text-gray-300 leading-relaxed">Dit nummer staat niet in de canonieke STIHL-catalogus, maar er is een gecontroleerde aanbieding voor dit exacte onderdeelnummer. Controleer verpakking en onderdeelnummer vóór aankoop.</p>
        ${nonCanonicalActiveOffers.map((offer) => {
          const offerTitle = offer.raw_product_title || offer.title || offer.display_title_nl || '';
          const providerName = offer.provider === 'bol' ? 'Bol.com' : (offer.provider === 'ebay' ? 'eBay' : 'Amazon');
          const buttonsHtml = renderMultiMarketplaceButtonsHtml(
            { direct_offers: [offer], search_offers: [] },
            {
              locale: 'nl-NL',
              partNumber: normPartNo,
              pageType: 'search',
              trackingMode: 'handleAffiliateClick',
              placementMode: 'listing',
              compact: false,
              align: 'start'
            }
          );
          return `<div class="bg-gray-950/75 border border-gray-800 rounded-xl p-3 space-y-2 text-left" data-search-noncanonical-offer="${escapePartsHtml(offer.bol_product_id || offer.asin || offer.item_id || providerName)}">
            <div class="flex flex-wrap items-center gap-1.5 text-2xs text-gray-400 font-mono">
              <span>${escapePartsHtml(providerName)}</span>${offer.brand ? `<span>• ${escapePartsHtml(offer.brand)}</span>` : ''}
            </div>
            ${offerTitle ? `<p class="text-xs font-semibold text-gray-100 leading-snug">${escapePartsHtml(offerTitle)}</p>` : ''}
            ${buttonsHtml}
            <a href="/onderdeelnummer/${escapePartsHtml(normPartNo)}/" class="inline-flex items-center text-2xs font-bold text-orange-300 hover:text-orange-200 underline min-h-[36px]" data-search-noncanonical-detail="true">Bekijk onderdeelpagina →</a>
          </div>`;
        }).join('')}
      </div>` : '';

  const pageTitle = searched
    ? `STIHL Onderdelen Zoeken: "${escapePartsHtml(rawQuery)}" | STIHLDecoder`
    : `STIHL Onderdelen Zoeken & Tekeningposities Catalogus | STIHLDecoder`;

  const metaDescription = searched
    ? `Zoekresultaten voor STIHL onderdelen "${escapePartsHtml(rawQuery)}". Controleer onderdeelnummers, tekeningposities en compatibele STIHL modellen.`
    : `Centrale onderdelenzoeker voor alle 17.082 STIHL onderdelen. Zoek direct op onderdeelnummer (compact of geformatteerd), model of diagramsectie.`;

  const jsonLdData = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: pageTitle,
    description: metaDescription,
    url: canonicalUrl,
    inLanguage: 'nl-NL'
  };
  if (showChainInstructionVideo) {
    appendInstructionVideoJsonLd(jsonLdData, { video: chainVideoKey, locale: 'nl-NL' });
  }
  if (showStartInstructionVideo) {
    appendInstructionVideoJsonLd(jsonLdData, { video: startVideoKey, locale: 'nl-NL' });
  }

  const seoMetaHtml = renderSeoMeta({
    title: pageTitle,
    description: metaDescription,
    canonicalUrl,
    ogType: 'website',
    robotsContent: searched ? 'noindex, follow' : 'index, follow',
    jsonLdData
  });

  // Curated maintenance categories
  const categoriesList = [
    { name: 'Zaagkettingen & Zaagbladen', icon: '⛓️', q: 'zaagketting', catId: 'zaaguitrusting', extraQuery: '&machine_type=kettingzagen', desc: 'Zaagkettingen, zaagbladen en aandrijfonderdelen voor STIHL kettingzagen — met video-uitleg over kettingsteek en groefbreedte.' },
    { name: 'Bougies & Ontsteking', icon: '⚡', q: 'bougie', catId: 'ontsteking', desc: 'Bougies, ontstekingsmodules, bougiekappen en kabels' },
    { name: 'Lucht- & Brandstoffilters', icon: '💨', q: 'filter', catId: 'filters', desc: 'Luchtfilters, aanzuigkoppen, viltfilters en brandstoffilters' },
    { name: 'Carburateurs & Membranen', icon: '🎛️', q: 'carburateur', catId: 'carburateur', desc: 'Complete carburateurs, membraansets en pakkingen' },
    { name: 'Koppelingen & Kettingwielen', icon: '⚙️', q: 'koppeling', catId: 'koppeling', desc: 'Centrifugaalkoppelingen, koppelingsveren en aandrijfwielen' },
    { name: 'Starters & Startkoorden', icon: '🔄', q: 'starter', catId: 'starter', desc: 'Repulseurs, startrollen, trekveren en anwerfseil' },
    { name: 'Oliepompen & Smering', icon: '🛢️', q: 'oliepomp', catId: 'oliesmering', desc: 'Kettingoliepompen, wormwielen en olieslangen' }
  ];

  // Popular model shortcuts
  const popularSlugs = ['ms-170', 'ms-180', 'ms-211', 'ms-250', 'ms-261', 'ms-362', 'ms-462', 'fs-38', 'fs-55', 'fs-350', 'br-600', 'ts-420'];
  const popularModels = popularSlugs.map(slug => {
    const m = (database.models || []).find(mod => (mod.slug || mod.id).toLowerCase() === slug);
    return m ? { model: m, partsPath: getSafeModelPartsPath(m) } : null;
  }).filter(Boolean);

  return `<!DOCTYPE html>
<html lang="nl" class="dark">
<head>
  ${seoMetaHtml}
  <link rel="preload" href="/css/tailwind.css" as="style">
  <link rel="stylesheet" href="/css/tailwind.css">
  <link rel="stylesheet" href="/css/styles.css">
</head>
<body class="bg-gray-950 text-gray-100 min-h-screen flex flex-col font-sans">
  <a class="skip-link" href="#main-content">Naar de hoofdinhoud</a>

  <!-- Header -->
  <header class="border-b border-gray-800 bg-gray-900/80 backdrop-blur sticky top-0 z-50">
    <div class="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-2">
      <a href="/" class="flex items-center gap-3">
        <div class="w-10 h-10 shrink-0 rounded-lg bg-orange-600 flex items-center justify-center font-black text-xl text-white shadow-lg shadow-orange-600/30">
          S
        </div>
        <div>
          <span class="text-lg sm:text-xl font-bold tracking-tight text-white flex items-center gap-2">
            STIHL Decoder
          </span>
          <span class="text-2xs text-gray-400 block -mt-1 font-mono">Centrale Onderdelenzoeker</span>
        </div>
      </a>
      <nav aria-label="Hoofdnavigatie" class="flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:w-auto sm:justify-end">
        <a href="/onderdeelnummer/" class="hidden sm:inline-flex min-h-[44px] items-center text-gray-300 hover:text-white transition">
          Serie Overzicht
        </a>
        <a href="/" class="inline-flex min-h-[44px] items-center text-orange-400 font-bold hover:underline">
          ← Naar Home
        </a>
      </nav>
    </div>
  </header>

  <!-- Main Content -->
  <main id="main-content" class="max-w-5xl mx-auto px-4 py-8 flex-1 w-full space-y-8">
    ${breadcrumbsHtml}

    <!-- Hero / Search Section -->
    <header class="text-center space-y-4 max-w-3xl mx-auto">
      <span class="px-3 py-1 rounded-full text-xs font-mono font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30 inline-block">
        18.480 Canonieke Onderdelen
      </span>
      <h1 class="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
        STIHL Onderdelen Zoeken
      </h1>
      <p class="text-sm text-gray-300 leading-relaxed">
        Zoek direct in de canonieke STIHL-onderdelencatalogus. Ondersteunt 11-cijferige onderdeelnummers (compact of met spaties), modelnamen, categorieën en technische componenten.
      </p>

      <a href="/onderhoud-accessoires/" class="inline-flex min-h-[44px] items-center text-orange-300 font-semibold text-sm hover:underline">Onderhoud &amp; accessoires →</a>

      ${accessoryMatch && !accessoryMatch.canonicalPart ? `<p class="text-sm text-gray-200 rounded-xl bg-gray-900 border border-gray-700 p-3">Dit artikel staat in de aparte onderhoudscatalogus. <a class="text-orange-300 font-semibold underline" href="${ACCESSORIES_NL_PATH}?q=${accessoryMatch.partNumber}#product-${accessoryMatch.partNumber}">${escapePartsHtml(accessoryMatch.name)} bekijken</a>.</p>` : ''}

      <!-- Search Form -->
      <form action="/onderdelen/" method="GET" class="pt-2" id="parts-search-form" onsubmit="window.trackStihlEvent?.('parts_search', {placement: 'parts_search_form', page_type: 'search'});">
        <div class="flex flex-col sm:flex-row gap-2 bg-gray-900 p-2 rounded-2xl border border-gray-800 shadow-xl focus-within:border-orange-500 transition">
          <div class="flex-1 flex items-center px-3 gap-2">
            <span class="text-gray-400">🔍</span>
            <label for="parts-query-input" class="sr-only">Zoek in de STIHL-onderdelencatalogus</label>
            <input
              type="text"
              name="q"
              id="parts-query-input"
              value="${escapePartsHtml(rawQuery)}"
              placeholder="Bijv. 1123 160 2050, MS 260, carburateur, bougie..."
              class="w-full bg-transparent text-white placeholder-gray-500 text-sm focus:outline-none py-2"
              autocomplete="off"
              enterkeyhint="search"
            />
          </div>
          <button
            type="submit"
            class="px-6 py-2.5 bg-orange-600 hover:bg-orange-500 text-white font-bold text-xs rounded-xl shadow-md shadow-orange-600/30 transition shrink-0 min-h-[44px]"
          >
            Zoek Onderdeel
          </button>
        </div>

        <!-- Hidden Filter Fields for Form Persistence -->
        <input type="hidden" name="machine_type" id="filter-machine-type" value="${filterOptions.machine_type}">
        <input type="hidden" name="category" id="filter-category" value="${filterOptions.category}">
        <input type="hidden" name="compatibility" id="filter-compatibility" value="${filterOptions.compatibility}">
        ${filterOptions.model !== 'all' ? `<input type="hidden" name="model" value="${escapePartsHtml(filterOptions.model)}">` : ''}
        ${filterOptions.has_direct_link ? `<input type="hidden" name="has_direct_link" value="true">` : ''}
        ${selectedVariantParam ? `<input type="hidden" name="variant" value="${escapePartsHtml(selectedVariantParam)}">` : ''}
      </form>

      <div class="flex flex-wrap items-center justify-center gap-2 text-2xs text-gray-400 pt-1">
        <span>Voorbeelden:</span>
        <a href="/storingen/" class="px-2.5 py-1 rounded-lg bg-orange-500/15 border border-orange-500/35 text-orange-300 font-bold hover:bg-orange-500/25 transition">🩺 Zoek op storing →</a>
        <a href="/onderdelen/?q=11231602050" class="text-orange-400 hover:underline font-mono">11231602050</a>
        <span>•</span>
        <a href="/onderdelen/?q=1123+160+2050" class="text-orange-400 hover:underline font-mono">1123 160 2050</a>
        <span>•</span>
        <a href="/onderdelen/?q=MS+260" class="text-orange-400 hover:underline font-bold">MS 260</a>
        <span>•</span>
        <a href="/onderdelen/?q=carburateur" class="text-orange-400 hover:underline">Carburateur</a>
      </div>
    </header>

    ${showChainInstructionVideo ? `
    <!-- Chain-selection instruction video (only in saw-chain context) -->
    <section data-instruction-video-section="parts_chain_finder" class="max-w-3xl mx-auto w-full" aria-label="Instructievideo zaagketting kiezen">
      ${renderInstructionVideoTriggerHtml({
        video: chainVideoKey,
        locale: 'nl-NL',
        placement: 'parts_chain_finder',
        variant: 'card',
        followUpHref: chainFollowUpHref,
        followUpLabel: chainVideoCopy.followUp
      })}
    </section>
    ` : ''}
    ${showStartInstructionVideo ? `
    <!-- Start-problem instruction video (only in start-problem context) -->
    <section data-instruction-video-section="parts_start_finder" class="max-w-3xl mx-auto w-full" aria-label="Instructievideo 6 oorzaken bij startproblemen">
      ${renderInstructionVideoTriggerHtml({
        video: startVideoKey,
        locale: 'nl-NL',
        placement: 'parts_start_finder',
        variant: 'card',
        modelSlug: filterOptions.model && filterOptions.model !== 'all' ? filterOptions.model : null,
        followUpHref: startFollowUpHref,
        followUpLabel: startVideoCopy.followUp
      })}
    </section>
    ` : ''}

    ${supersessionNotice ? `
    <!-- Supersession Alert Banner (Phase 5) -->
    <aside aria-label="Onderdeelvervanging" class="bg-amber-950/40 border-2 border-amber-500/50 rounded-2xl p-5 space-y-2.5 shadow-xl">
      <div class="flex items-center gap-2">
        <span class="text-xl">⚠️</span>
        <h3 class="text-sm font-bold text-amber-200">
          Onderdeelvervanging Geverifieerd
        </h3>
        <span class="px-2 py-0.5 rounded text-2xs font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
          ${supersessionNotice.type === 'SUPERSEDED_BY' ? 'Opvolger Beschikbaar' : 'Vervangt Ouder Onderdeel'}
        </span>
      </div>
      <p class="text-xs text-gray-300 leading-relaxed">
        ${supersessionNotice.label}.
        ${supersessionNotice.source_text ? `<span class="italic text-gray-400 block pt-1 font-mono text-2xs">Bron: ${supersessionNotice.source_text}</span>` : ''}
      </p>
      ${supersessionNotice.target_part ? `
      <div class="pt-1 flex items-center gap-3">
        <a
          href="/onderdelen/?q=${supersessionNotice.target_part}"
          class="px-4 py-2 bg-amber-600 hover:bg-amber-500 text-gray-950 font-bold text-xs rounded-xl transition inline-flex items-center gap-1.5 min-h-[44px]"
        >
          <span>Bekijk vervangend onderdeel ${supersessionNotice.target_part_formatted}</span>
          <span>→</span>
        </a>
        <a
          href="/onderdeelnummer/${supersessionNotice.target_part}/"
          class="text-xs text-amber-400 hover:underline font-mono"
        >
          Onderdeelgids
        </a>
      </div>
      ` : ''}
    </aside>
    ` : ''}

    ${searched ? `
    <!-- Search Results Section -->
    <section id="parts-results" class="space-y-6">

      ${exactMatchResult ? `
      <!-- Exact Part Number Match Banner -->
      <div class="bg-gradient-to-r from-emerald-950/60 to-gray-900 border-2 border-emerald-500/50 rounded-2xl p-6 space-y-4 shadow-xl">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <span class="px-2.5 py-1 rounded-full text-2xs font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
              ✓ Exacte Onderdeelnummer Match
            </span>
            <span class="text-xs text-gray-400">Geverifieerd in canonieke catalogus</span>
          </div>
          <span class="text-xs font-mono text-gray-400">${exactMatchResult.fitments ? exactMatchResult.fitments.length : 1} posities</span>
        </div>

        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 class="text-2xl font-black text-white font-mono text-orange-400">
              STIHL ${exactMatchResult.formatted_number}
            </h2>
            <p class="text-base text-gray-200 font-semibold pt-0.5">
              ${exactMatchResult.clean_name}
            </p>
            <p class="text-xs text-gray-400 pt-1">
              ${(() => {
                const exactModels = (exactMatchResult.compatible_models || []).map(m => typeof m === 'string' ? m : (m.model_name || m)).filter(Boolean);
                const exactModelCount = exactModels.length || 1;
                return `Gedocumenteerd voor ${exactModelCount} STIHL ${exactModelCount === 1 ? 'model' : 'modellen'}${exactModels.length ? `: ${exactModels.slice(0, 4).join(', ')}${exactModels.length > 4 ? ` +${exactModels.length - 4}` : ''}` : ''}${exactMatchResult.technical_profile?.sections?.[0] ? ` • Sectie: ${exactMatchResult.technical_profile.sections[0]}` : ''}.`;
              })()}
            </p>
            <div class="pt-2 flex flex-wrap gap-2 items-center">
              <span class="px-2.5 py-0.5 rounded-full text-2xs font-bold bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
                Bevestigde compatibiliteit
              </span>
              <span class="px-2 py-0.5 rounded text-2xs font-mono text-gray-400 bg-gray-950 border border-gray-800">
                OEM-referentie
              </span>
            </div>
          </div>
          <div class="shrink-0 flex flex-col gap-2">
            ${renderMultiMarketplaceButtonsHtml(
              exactMatchResult.purchase_offers || getPartAffiliateOffers(exactMatchResult.part_number, exactMatchResult.part_name),
              {
                partNumber: exactMatchResult.part_number,
                sectionContext: exactMatchResult.diagram_section || '',
                trackingMode: 'handleAffiliateClick',
                pageType: 'search',
                placementMode: 'listing',
                compact: false,
                align: 'start'
              }
            )}
            <a
              href="/onderdeelnummer/${exactMatchResult.part_number}/"
              class="px-5 py-2.5 bg-orange-600 hover:bg-orange-500 text-white font-bold text-xs rounded-xl shadow-lg shadow-orange-600/30 transition flex items-center justify-center gap-2 min-h-[44px]"
            >
              <span>Bekijk Volledige Onderdeelgids</span>
              <span>→</span>
            </a>
          </div>
        </div>
      </div>
      ` : (isPartNumberQuery ? `
      <!-- Part Number Not Found Banner -->
      <div class="bg-gray-900/80 border border-gray-800 rounded-2xl p-6 text-center space-y-3" data-part-not-found="true">
        <span class="text-3xl">⚠️</span>
        <h2 class="text-lg font-bold text-white">Geen exacte match voor "${escapePartsHtml(rawQuery)}"</h2>
        <p class="text-xs text-gray-400 max-w-xl mx-auto">
          Het nummer <strong class="font-mono">${escapePartsHtml(normPartNo)}</strong> heeft een geldig 11-cijferig formaat, maar staat niet in de actuele canonieke STIHL-catalogus. Wat ontbreekt is een catalogusvermelding voor dit exacte nummer. Controleer het nummer op de originele verpakking of het oude onderdeel; je zoekwaarde blijft ingevuld.
        </p>
        <div class="pt-2 flex flex-wrap justify-center gap-2 text-xs">
          <a href="/onderdeelnummer/" class="px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold transition min-h-[44px] inline-flex items-center">Bekijk series &amp; onderdeelnummers →</a>
          <a href="/" class="px-4 py-2.5 rounded-xl bg-gray-950 border border-gray-800 hover:border-orange-500/50 text-gray-200 font-semibold transition min-h-[44px] inline-flex items-center">Controleer serienummer op de homepage →</a>
        </div>
        ${relatedPartNumbers.length > 0 ? `
        <div class="pt-3 border-t border-gray-800 space-y-2" data-related-parts="true">
          <span class="text-2xs uppercase tracking-wider text-gray-400 font-mono block">Bekende onderdeelnummers uit dezelfde serie (${escapePartsHtml(normPartNo.slice(0, 4))}):</span>
          <div class="flex flex-wrap justify-center gap-2">
            ${relatedPartNumbers.map(part => `
              <a href="/onderdeelnummer/${escapePartsHtml(part.part_number)}/" class="px-3 py-2 rounded-lg bg-gray-950 border border-gray-800 hover:border-orange-500/50 text-xs text-gray-200 hover:text-white transition min-h-[44px] inline-flex items-center gap-1.5">
                <span class="font-mono text-orange-400">${escapePartsHtml(part.part_number_display || part.part_number)}</span>
                <span class="text-2xs text-gray-400 truncate max-w-[150px]">${escapePartsHtml(part.clean_name || part.part_name || 'Onderdeel')}</span>
              </a>
            `).join('')}
          </div>
        </div>
        ` : ''}
        <div class="pt-2 space-y-2">
          <span class="text-2xs uppercase tracking-wider text-gray-400 font-mono block">Zoek op veelgezochte categorieën:</span>
          <div class="flex flex-wrap justify-center gap-2">
            ${['Bougie', 'Luchtfilter', 'Carburateur', 'Zaagketting', 'Zaagblad'].map(chip => `
              <a href="/onderdelen/?q=${encodeURIComponent(chip)}" class="px-3 py-2 rounded-lg bg-gray-950 border border-gray-800 hover:border-orange-500/50 text-xs text-gray-300 hover:text-white transition min-h-[44px] flex items-center">
                ${chip}
              </a>
            `).join('')}
          </div>
        </div>
      </div>
      ` : '')}

      ${nonCanonicalOfferSectionHtml}

      ${modelMatches.length > 0 ? `
      <!-- Model Matches Section -->
      <div class="bg-gray-900/80 border border-gray-800 rounded-2xl p-5 space-y-3">
        <h3 class="text-sm font-bold text-white flex items-center gap-2">
          <span>⚙️ Gevonden STIHL Modellen voor "${escapePartsHtml(rawQuery)}":</span>
          <span class="text-2xs font-mono text-orange-400 bg-orange-500/10 px-2 py-0.5 rounded">${modelMatches.length}</span>
        </h3>
        <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
          ${modelMatches.map(m => {
            const partsPath = getSafeModelPartsPath(m);
            return `
              <div class="bg-gray-950 p-4 rounded-xl border border-gray-800 hover:border-gray-700 transition space-y-2">
                <div class="font-bold text-white text-sm">STIHL ${m.model_name}</div>
                <div class="text-2xs text-gray-400">${m.category || 'STIHL Machine'}</div>
                ${partsPath ? `
                  <a href="${partsPath}" class="text-xs font-semibold text-orange-400 hover:underline block pt-1 min-h-[36px] flex items-center">
                    Bekijk alle onderdelen voor ${m.model_name} →
                  </a>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>
      </div>
      ` : ''}

      ${textSearchResults.length > 0 ? `
      <!-- Multi-Dimensional Filters Bar (Phase 5) -->
      <div class="bg-gray-900/80 border border-gray-800 rounded-2xl p-4 space-y-3">
        <div class="flex items-center justify-between border-b border-gray-800 pb-2">
          <div class="flex items-center gap-2 text-xs font-bold text-white">
            <span>⚡ Filters</span>
            <span class="text-2xs font-mono text-gray-400">(${searchOutput.total_matches} resultaten)</span>
          </div>
          ${(filterOptions.machine_type !== 'all' || filterOptions.category !== 'all' || filterOptions.compatibility !== 'all') ? `
            <a href="/onderdelen/?q=${encodeURIComponent(rawQuery)}" class="text-2xs text-orange-400 hover:underline font-semibold">
              Wis filters ✕
            </a>
          ` : ''}
        </div>

        <!-- Machine Type Filters -->
        <div class="space-y-1.5">
          <span class="text-2xs font-mono text-gray-400 uppercase tracking-wider block">Machinetype:</span>
          <div class="flex flex-wrap gap-1.5">
            <a
              href="/onderdelen/?q=${encodeURIComponent(rawQuery)}&category=${filterOptions.category}&compatibility=${filterOptions.compatibility}${modelParam}"
              class="px-2.5 py-1 rounded-lg text-xs font-medium transition ${filterOptions.machine_type === 'all' ? 'bg-orange-600 text-white font-bold' : 'bg-gray-950 text-gray-300 border border-gray-800 hover:border-gray-700'}"
            >
              Alle machines
            </a>
            ${Object.values(MACHINE_TYPES).filter(mt => mt.id !== 'overig').map(mt => `
              <a
                href="/onderdelen/?q=${encodeURIComponent(rawQuery)}&machine_type=${mt.id}&category=${filterOptions.category}&compatibility=${filterOptions.compatibility}${modelParam}"
                class="px-2.5 py-1 rounded-lg text-xs font-medium transition ${filterOptions.machine_type === mt.id ? 'bg-orange-600 text-white font-bold' : 'bg-gray-950 text-gray-300 border border-gray-800 hover:border-gray-700'}"
              >
                ${mt.label}
              </a>
            `).join('')}
          </div>
        </div>

        <!-- Category Filters -->
        <div class="space-y-1.5 pt-1">
          <span class="text-2xs font-mono text-gray-400 uppercase tracking-wider block">Onderdeelcategorie:</span>
          <div class="flex flex-wrap gap-1.5">
            <a
              href="/onderdelen/?q=${encodeURIComponent(rawQuery)}&machine_type=${filterOptions.machine_type}&compatibility=${filterOptions.compatibility}${modelParam}"
              class="px-2.5 py-1 rounded-lg text-xs font-medium transition ${filterOptions.category === 'all' ? 'bg-orange-600 text-white font-bold' : 'bg-gray-950 text-gray-300 border border-gray-800 hover:border-gray-700'}"
            >
              Alle categorieën
            </a>
            ${searchOutput.available_filters?.categories?.slice(0, 6).map(cat => `
              <a
                href="/onderdelen/?q=${encodeURIComponent(rawQuery)}&machine_type=${filterOptions.machine_type}&category=${cat.id}&compatibility=${filterOptions.compatibility}${modelParam}"
                class="px-2.5 py-1 rounded-lg text-xs font-medium transition ${filterOptions.category === cat.id ? 'bg-orange-600 text-white font-bold' : 'bg-gray-950 text-gray-300 border border-gray-800 hover:border-gray-700'}"
              >
                ${cat.icon} ${cat.label} <span class="text-2xs opacity-60 font-mono">(${cat.count})</span>
              </a>
            `).join('')}
          </div>
        </div>
      </div>

      <!-- Text Search Results Table & Cards -->
      <div class="bg-gray-900/80 border border-gray-800 rounded-2xl p-5 space-y-4">
        <div class="flex justify-between items-center border-b border-gray-800 pb-2.5">
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="text-sm font-bold text-white">Tekstzoekresultaten voor "${escapePartsHtml(rawQuery)}":</h2>
            <span class="text-2xs font-mono text-gray-400 bg-gray-950 px-2 py-0.5 rounded border border-gray-800">${searchOutput.total_matches} onderdelen</span>
          </div>
          <span class="text-2xs text-gray-400">Geverifieerde cataloguskoppelingen</span>
        </div>

        <!-- Responsive Card List for Mobile & Table for Desktop -->
        <div class="space-y-3 sm:hidden">
          ${textSearchResults.map(p => {
            const safeSec = formatPublicSectionName(p.diagram_section, null);
            return `
            <div class="bg-gray-950 border border-gray-800/90 rounded-xl p-4 space-y-3">
              <div class="space-y-1.5">
                <div class="flex flex-wrap items-center justify-between gap-1.5">
                  <a href="${p.part_detail_url}" class="font-mono font-semibold text-orange-400 text-xs hover:underline whitespace-nowrap">
                    ${p.part_number_display}
                  </a>
                  <span class="px-2 py-0.5 rounded-md text-3xs font-medium text-gray-400 bg-gray-900 border border-gray-800 truncate max-w-[160px]">
                    ${p.category_label || 'Onderdeel'}
                  </span>
                </div>
                <a href="${p.part_detail_url}" class="text-sm font-semibold text-gray-100 hover:text-orange-300 transition block line-clamp-2 leading-snug">
                  ${p.part_name_normalized || p.part_name}
                </a>
                <div class="text-2xs text-gray-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span class="text-emerald-400/90 font-medium">${p.compatibility_badge || '✓ Bevestigde compatibiliteit'}</span>
                  ${safeSec ? `<span>• Sectie: ${safeSec}</span>` : ''}
                  ${p.diagram_position ? `<span>• Pos. #${p.diagram_position}</span>` : ''}
                </div>
                ${p.compatible_models && p.compatible_models.length > 0 ? `
                  <div class="text-2xs text-gray-500">
                    Geschikt voor: ${p.compatible_models.slice(0, 3).map(m => m.model_name || m).join(', ')}${p.compatible_models.length > 3 ? ` +${p.compatible_models.length - 3} meer` : ''}
                  </div>
                ` : ''}
              </div>

              <div class="pt-2.5 space-y-2 border-t border-gray-800/70">
                ${renderMultiMarketplaceButtonsHtml(
                  p.purchase_offers || getPartAffiliateOffers(p.part_number, p.part_name),
                  {
                    partNumber: p.part_number,
                    sectionContext: safeSec || '',
                    trackingMode: 'handleAffiliateClick',
                    pageType: 'search',
                    placementMode: 'listing',
                    compact: false,
                    align: 'start'
                  }
                )}
                <div class="flex items-center justify-end">
                  <a href="${p.part_detail_url}" class="text-2xs text-gray-400 hover:text-orange-400 font-medium hover:underline py-1">
                    Bekijk onderdeel →
                  </a>
                </div>
              </div>
            </div>
          `;
          }).join('')}
        </div>

        <!-- Desktop Table View -->
        <div class="overflow-x-auto hidden sm:block">
          <table class="w-full text-left text-xs">
            <thead>
              <tr class="text-gray-400 border-b border-gray-800 text-2xs font-mono uppercase tracking-wider">
                <th class="py-2 px-3 w-40">Onderdeelnummer</th>
                <th class="py-2 px-3">Omschrijving & Categorie</th>
                <th class="py-2 px-3">Compatibiliteit</th>
                <th class="py-2 px-3">Sectie / Positie</th>
                <th class="py-2 pl-3 text-right">Aankoop & Detail</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-800/50">
              ${textSearchResults.map(p => `
                <tr class="hover:bg-gray-800/40 transition">
                  <td class="py-2.5 px-3 font-mono font-bold text-orange-400 whitespace-nowrap">
                    <a href="${p.part_detail_url}" class="hover:underline">
                      ${p.part_number_display}
                    </a>
                    <span class="block text-2xs font-mono text-gray-500 font-normal">OEM-referentie</span>
                  </td>
                  <td class="py-2.5 px-3 text-gray-200">
                    <a href="${p.part_detail_url}" class="hover:text-white hover:underline font-semibold block">
                      ${p.part_name_normalized || p.part_name}
                    </a>
                    <span class="text-2xs text-gray-400 block pt-0.5">${p.category_label || 'Vervangingsonderdeel'}</span>
                  </td>
                  <td class="py-2.5 px-3">
                    <span class="inline-block px-2 py-0.5 rounded text-2xs font-bold ${p.compatibility_class || 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/20'}">
                      ${p.compatibility_badge || '✓ Bevestigde compatibiliteit'}
                    </span>
                    ${(() => {
                      const modelNames = (p.compatible_models || []).map(m => typeof m === 'string' ? m : (m.model_name || m)).filter(Boolean);
                      const modelCount = Math.max(modelNames.length, Number(p.compatible_models_count) || 0) || 1;
                      const nameList = modelNames.slice(0, 3).join(', ');
                      return `<span class="text-2xs text-gray-400 font-mono block pt-0.5" title="${escapePartsHtml(modelNames.join(', '))}">
                        ${modelCount === 1 ? '1 model' : `${modelCount} modellen`}${nameList ? `: ${escapePartsHtml(nameList)}${modelCount > 3 ? ` +${modelCount - 3}` : ''}` : ''}
                      </span>`;
                    })()}
                  </td>
                  <td class="py-2.5 px-3 text-2xs text-gray-400 font-mono">
                    <div>${formatPublicSectionName(p.diagram_section, 'Algemeen')}</div>
                    ${p.diagram_position ? `<div class="text-gray-400 font-bold">Positie #${p.diagram_position}</div>` : ''}
                  </td>
                  <td class="py-2.5 pl-3 text-right">
                    <div class="flex flex-col items-end gap-1.5">
                      ${renderMultiMarketplaceButtonsHtml(
                        p.purchase_offers || getPartAffiliateOffers(p.part_number, p.part_name),
                        {
                          partNumber: p.part_number,
                          sectionContext: p.diagram_section || '',
                          trackingMode: 'handleAffiliateClick',
                          pageType: 'search',
                          placementMode: 'listing',
                          compact: true,
                          align: 'end'
                        }
                      )}
                      <a
                        href="${p.part_detail_url}"
                        class="px-2.5 py-1 bg-gray-800 hover:bg-gray-700 text-gray-200 font-bold text-2xs rounded-lg transition whitespace-nowrap"
                      >
                        Detail →
                      </a>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>

        <!-- Pagination Controls -->
        ${searchOutput.total_pages > 1 ? `
        <div class="flex items-center justify-between border-t border-gray-800 pt-3 text-xs text-gray-400">
          <div>
            Pagina <span class="font-bold text-white">${searchOutput.page}</span> van <span class="font-bold text-white">${searchOutput.total_pages}</span>
          </div>
          <div class="flex gap-2">
            ${searchOutput.page > 1 ? `
              <a
                href="/onderdelen/?q=${encodeURIComponent(rawQuery)}&machine_type=${filterOptions.machine_type}&category=${filterOptions.category}&compatibility=${filterOptions.compatibility}${modelParam}&page=${searchOutput.page - 1}"
                class="px-3 py-1.5 bg-gray-850 border border-gray-800 rounded-lg hover:border-gray-700 text-gray-300 hover:text-white transition"
              >
                ← Vorige
              </a>
            ` : ''}
            ${searchOutput.page < searchOutput.total_pages ? `
              <a
                href="/onderdelen/?q=${encodeURIComponent(rawQuery)}&machine_type=${filterOptions.machine_type}&category=${filterOptions.category}&compatibility=${filterOptions.compatibility}${modelParam}&page=${searchOutput.page + 1}"
                class="px-3 py-1.5 bg-gray-850 border border-gray-800 rounded-lg hover:border-gray-700 text-gray-300 hover:text-white transition"
              >
                Volgende →
              </a>
            ` : ''}
          </div>
        </div>
        ` : ''}
      </div>
      ` : (!exactMatchResult && modelMatches.length === 0 && !isPartNumberQuery ? `
      <!-- No Results State with Helpful Suggestions (Phase 56F) -->
      <div class="bg-gray-900/80 border border-gray-800 rounded-2xl p-8 text-center space-y-4" data-parts-no-results="true">
        <span class="text-3xl">🔍</span>
        <h2 class="text-base font-bold text-white">Geen onderdelen gevonden voor "${escapePartsHtml(rawQuery)}"</h2>
        <p class="text-xs text-gray-400 max-w-md mx-auto">
          We konden geen directe onderdelen vinden voor deze zoekterm. Controleer de spelling, kies een suggestie of bekijk de onderdeelnummers per serie. Je zoekwaarde blijft ingevuld.
        </p>
        <div class="flex flex-wrap justify-center gap-2 text-xs">
          <a href="/onderdeelnummer/" class="px-4 py-2.5 rounded-xl bg-gray-950 border border-gray-800 hover:border-orange-500/50 text-gray-200 font-semibold transition min-h-[44px] inline-flex items-center">Bekijk series &amp; onderdeelnummers →</a>
        </div>

        ${searchSuggestions?.suggestion ? `
          <div class="pt-1">
            <span class="text-xs text-gray-300">Bedoelde u misschien:</span>
            <a href="/onderdelen/?q=${encodeURIComponent(searchSuggestions.suggestion)}" class="ml-2 inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-orange-500/20 text-orange-400 border border-orange-500/40 text-xs font-bold hover:bg-orange-500/30 transition min-h-[36px]">
              <span>💡 ${searchSuggestions.suggestion}</span>
              <span>→</span>
            </a>
          </div>
        ` : ''}

        ${searchSuggestions?.chips && searchSuggestions.chips.length > 0 ? `
          <div class="pt-2 space-y-2">
            <span class="text-2xs uppercase tracking-wider text-gray-400 font-mono block">Veelgezochte categorieën & modellen:</span>
            <div class="flex flex-wrap justify-center gap-2">
              ${searchSuggestions.chips.map(chip => `
                <a href="/onderdelen/?q=${encodeURIComponent(chip)}" class="px-3 py-1 rounded-lg bg-gray-950 border border-gray-800 hover:border-orange-500/50 text-xs text-gray-300 hover:text-white transition min-h-[36px] flex items-center">
                  ${chip}
                </a>
              `).join('')}
            </div>
          </div>
        ` : ''}
      </div>
      ` : '')}

    </section>
    ` : `
    <!-- Curated Discovery Hub (Initial State) -->
    <section class="space-y-8">

      <!-- Maintenance Categories Grid -->
      <div class="space-y-4">
        <div class="flex items-center justify-between border-b border-gray-800 pb-2">
          <h2 class="text-lg font-bold text-white flex items-center gap-2">
            <span>🔧 Populaire Onderdelengroepen</span>
          </h2>
          <span class="text-2xs text-gray-400">Directe filters</span>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
          ${categoriesList.map(cat => `
            <a
              href="/onderdelen/?q=${encodeURIComponent(cat.q)}&category=${cat.catId}${cat.extraQuery || ''}"
              class="bg-gray-900/80 p-4 rounded-xl border border-gray-800 hover:border-orange-500/50 hover:bg-gray-900 transition block space-y-1.5 group min-h-[44px]"
            >
              <div class="flex items-center justify-between">
                <span class="font-bold text-white text-sm group-hover:text-orange-400 transition flex items-center gap-2">
                  <span>${cat.icon}</span>
                  <span>${cat.name}</span>
                </span>
                <span class="text-xs text-orange-400 opacity-0 group-hover:opacity-100 transition">→</span>
              </div>
              <p class="text-2xs text-gray-400 leading-relaxed">${cat.desc}</p>
            </a>
          `).join('')}
        </div>
      </div>

      <!-- Popular Models Quick Links -->
      <div class="space-y-4">
        <div class="flex items-center justify-between border-b border-gray-800 pb-2">
          <h2 class="text-lg font-bold text-white flex items-center gap-2">
            <span>⚙️ Onderdelen per STIHL Model</span>
          </h2>
          <span class="text-2xs text-gray-400">Directe catalogus met tekeningposities</span>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
          ${popularModels.map(item => `
            <a
              href="${item.partsPath}"
              class="bg-gray-950 p-3 rounded-xl border border-gray-800 hover:border-gray-700 transition block text-xs group min-h-[44px]"
            >
              <span class="font-bold text-white block group-hover:text-orange-400 transition">STIHL ${item.model.model_name}</span>
              <span class="text-2xs text-gray-400 block truncate">${item.model.category || 'Onderdelengids'}</span>
            </a>
          `).join('')}
        </div>
      </div>

      <!-- Technical Guide Banner -->
      <div class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-2 text-xs">
        <h3 class="text-sm font-bold text-white flex items-center gap-2">
          <span>ℹ️ Hoe herkent u een STIHL Onderdeelnummer?</span>
        </h3>
        <p class="text-gray-300 leading-relaxed text-xs">
          STIHL gebruikt gestandaardiseerde 11-cijferige onderdeelnummers (Teilenummer), doorgaans geschreven in <strong>4-3-4 indeling</strong> (bijv. <code class="text-orange-400 font-mono">1123 160 2050</code>). De eerste 4 cijfers duiden de machiniereeks aan (bijv. <code class="text-orange-400 font-mono">1123</code> voor de MS 210/230/250 familie).
        </p>
        <div class="pt-2">
          <a href="/onderdeelnummer/" class="text-orange-400 font-semibold hover:underline flex items-center gap-1 min-h-[36px]">
            <span>Bekijk alle canonieke serie-prefixes in het Serie Overzicht</span>
            <span>→</span>
          </a>
        </div>
      </div>

    </section>
    `}

  </main>

  <!-- Footer -->
  <footer class="border-t border-gray-800 bg-gray-900/60 text-gray-400 text-xs py-6 mt-12">
    <div class="max-w-5xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-4">
      <div>
        <span class="text-white font-bold">STIHL Decoder</span> — Onafhankelijke technische database & onderdelengids.
      </div>
      <div class="flex gap-4">
        <a href="/onderdelen/" class="hover:text-white transition">Onderdelen Zoeker</a>
        <a href="/onderdeelnummer/" class="hover:text-white transition">Serie Overzicht</a>
        <a href="/stihl-paspoort/" class="hover:text-white transition">Machinepaspoort</a>
      </div>
    </div>
  </footer>

  <script>
    (function() {
      window.handleAffiliateClick = function(el, ev, data) {
        try {
          var consent = null;
          try {
            consent = typeof localStorage !== 'undefined' ? localStorage.getItem('stihl_cookie_consent') : null;
          } catch (e) {
            consent = null;
          }
          if (consent !== 'granted') {
            return; // Explicit consent required: no tracking on null, denied, invalid or inaccessible storage
          }
          if (el && el.dataset && el.dataset.clickedRecently === '1') {
            return; // debounce rapid double clicks
          }
          if (el && el.dataset) {
            el.dataset.clickedRecently = '1';
            setTimeout(function() { el.dataset.clickedRecently = '0'; }, 1200);
          }
          // Phase 105: geautomatiseerde browsers, crawlers en verborgen pagina's
          // worden nooit als commerciële klik geregistreerd. De klik gaat gewoon
          // door naar de marketplace; alleen de meting wordt als test gemarkeerd.
          var automated = false;
          var visibilityState = 'visible';
          var automationReason = null;
          try {
            visibilityState = (typeof document !== 'undefined' && document && document.visibilityState) ? document.visibilityState : 'visible';
            if (typeof navigator !== 'undefined' && navigator && navigator.webdriver === true) {
              automationReason = 'WEBDRIVER_FLAG';
            } else if (typeof navigator !== 'undefined' && navigator && /playwright|puppeteer|headlesschrome|headless firefox|lighthouse|internal-test|selenium|webdriverio/i.test(navigator.userAgent || '')) {
              automationReason = 'AUTOMATION_USER_AGENT';
            } else if (visibilityState === 'hidden' || (typeof document !== 'undefined' && document && document.hidden === true)) {
              visibilityState = 'hidden';
              automationReason = 'HIDDEN_PAGE';
            }
            automated = automationReason !== null;
          } catch (e) {
            automated = false;
          }
          var offerReference = null;
          try {
            var hrefValue = el && typeof el.href === 'string' ? el.href : '';
            var itmIndex = hrefValue.indexOf('/itm/');
            if (itmIndex !== -1) {
              var itmRest = hrefValue.slice(itmIndex + 5);
              var itmDigits = '';
              for (var digitIndex = 0; digitIndex < itmRest.length && itmRest.charAt(digitIndex) >= '0' && itmRest.charAt(digitIndex) <= '9'; digitIndex++) {
                itmDigits += itmRest.charAt(digitIndex);
              }
              if (itmDigits.length >= 6) offerReference = itmDigits;
            }
          } catch (e) {
            offerReference = null;
          }
          var isTest = automated || window.location.search.indexOf('test=1') !== -1 || Boolean(data && data.is_test);
          var offerPosition = (data && data.offer_position != null) ? Number(data.offer_position) : null;
          var linkType = (data && data.link_type) || ((data && data.offer_type === 'SEARCH_LINK') ? ('SEARCH_' + 'FALLBACK') : 'DIRECT_OFFER');
          var isGenuineOem = (data && typeof data.is_genuine_oem === 'boolean') ? data.is_genuine_oem : (data && data.condition === 'ORIGINAL' ? true : null);
          var packageClass = (data && data.package_class) || null;
          var offerId = (data && (data.offer_id || data.asin_if_known)) || offerReference || null;
          var productClass = (data && data.product_class) || null;
          var pageType = (data && data.page_type) || 'search';
          var eventId = 'aff_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6);
          var videoContext = null;
          try {
            var rawVideoState = sessionStorage.getItem('stihl_instruction_video_viewed_v1');
            if (rawVideoState) {
              var videoState = JSON.parse(rawVideoState);
              var videoStartedAt = Number(videoState && videoState.started_at);
              if (videoState && videoState.video_id && Number.isFinite(videoStartedAt) && Date.now() - videoStartedAt >= 0 && Date.now() - videoStartedAt <= 30 * 60 * 1000) {
                videoContext = {
                  video_id: String(videoState.video_id).slice(0, 32),
                  video_key: videoState.video_key ? String(videoState.video_key).slice(0, 64) : null,
                  video_placement: videoState.video_placement ? String(videoState.video_placement).slice(0, 64) : null,
                  after_video: true
                };
              }
            }
          } catch (e) {
            videoContext = null;
          }
          var payload = JSON.stringify({
            event_id: eventId,
            provider: data.provider || 'amazon',
            marketplace: data.marketplace || 'amazon.nl',
            part_number: data.part_number,
            offer_type: data.offer_type || 'SEARCH_LINK',
            match_type: data.offer_type || 'SEARCH_LINK',
            link_type: linkType,
            offer_position: offerPosition,
            asin_if_known: data.asin_if_known || null,
            product_verified: Boolean(data.product_verified),
            is_genuine_oem: isGenuineOem,
            package_class: packageClass,
            revenue_status: 'OUTBOUND_CLICK_UNCONFIRMED',
            destination_url: el ? el.href : null,
            query_variant: data.query_variant || null,
            section_context: data.section_context || null,
            model: data.model || null,
            page_path: window.location.pathname,
            offer_id: offerId,
            placement: (data && data.placement) || 'listing',
            product_class: productClass,
            page_type: pageType,
            visibility_state: visibilityState,
            automation_reason: automationReason,
            video_id: videoContext ? videoContext.video_id : null,
            video_key: videoContext ? videoContext.video_key : null,
            video_placement: videoContext ? videoContext.video_placement : null,
            after_video: videoContext ? true : undefined,
            is_test: isTest ? 1 : 0
          });
          if (!isTest && window.__stihlTestMode !== true && typeof window.gtag === 'function') {
            window.gtag('event', 'affiliate_click', {
              ...(window.stihlAffiliateEventParams ? window.stihlAffiliateEventParams(data, el) : {}),
              event_category: 'commercial_outbound',
              model: (data && data.model) || '',
              part_number: (data && data.part_number) || '',
              marketplace: (data && data.marketplace) || 'amazon.nl',
              offer_position: offerPosition,
              section_context: (data && data.section_context) || null,
              link_type: linkType,
              is_genuine_oem: isGenuineOem,
              package_class: packageClass || '',
              revenue_status: 'OUTBOUND_CLICK_UNCONFIRMED',
              ...(videoContext ? videoContext : {}),
              transport_type: 'beacon'
            });
          }
          if (navigator.sendBeacon) {
            navigator.sendBeacon('/api/affiliate/track', new Blob([payload], { type: 'application/json' }));
          } else if (window.fetch) {
            window.fetch('/api/affiliate/track', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: payload,
              keepalive: true
            }).catch(function() {});
          }
        } catch (err) {
          // Fail-open: tracking failure must never prevent navigation
        }
      };
    })();
  </script>
  <script data-parts-search-telemetry="true">
    (function() {
      var query = ${JSON.stringify(rawQuery).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')};
      var status = ${JSON.stringify(!searched ? 'EMPTY_QUERY' : ((exactMatchResult || textSearchResults.length > 0 || modelMatches.length > 0) ? 'SUCCESS' : 'NO_RESULTS'))};
      var matchedModel = ${JSON.stringify(String(modelMatches[0]?.slug || '')).replace(/</g, '\\u003c').replace(/>/g, '\\u003e')};
      try { if (query) sessionStorage.setItem('stihl_last_parts_search', window.location.pathname + window.location.search); } catch (e) {}
      function send() {
        try {
          if (query) sessionStorage.setItem('stihl_last_parts_search', window.location.pathname + window.location.search);
          if (!query || typeof window.trackStihlEvent !== 'function') return;
          window.trackStihlEvent('parts_search', { placement: 'parts_search_page', page_type: 'search', result_status: status, model_slug: matchedModel });
          if (status === 'SUCCESS') window.trackStihlEvent('parts_search_success', { placement: 'parts_search_page', page_type: 'search', result_status: status, model_slug: matchedModel });
          if (status === 'NO_RESULTS') window.trackStihlEvent('parts_search_no_results', { placement: 'parts_search_page', page_type: 'search', result_status: status, model_slug: matchedModel });
        } catch (e) {}
      }
      if (document.readyState === 'complete') setTimeout(send, 150);
      else window.addEventListener('load', function() { setTimeout(send, 150); }, { once: true });
    })();
  </script>
</body>
</html>`;
}
