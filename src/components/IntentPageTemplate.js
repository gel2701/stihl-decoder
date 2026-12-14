/**
 * Data-Driven Intent Landing Page SSR Template Renderer for STIHLDecoder.nl
 */

import { buildStructuredData } from './StructuredData.js';
import { renderSeoMeta } from './SeoMeta.js';
import { renderBreadcrumbsHtml } from './Breadcrumbs.js';
import { getModelVerificationSummary } from '../canonicalData.js';
import { SERVICE_KITS_REGISTRY } from '../data/serviceKitsRegistry.js';
import { AffiliateOfferResolver } from '../affiliate/AffiliateOfferResolver.js';
import { getSafeModelPath, getSafeCategorySlug } from '../publicationRules.js';
import { PRIMARY_ORIGIN } from '../config.js';
import { isDeIndexApproved } from '../i18n/dePublication.js';
import { consolidateOffersForDisplay, getPartAffiliateOffers } from '../search/IntelligentPartsSearchEngine.js';
import { partitionOffersForMarket, sortOffersForMarket, validateMarketAffiliateUrl } from '../affiliate/MarketContext.js';
import { localizePassportHubHtmlDe } from './de/GermanPassportLocalizer.js';

export function renderIntentPageHtml(intent, database, baseUrl = PRIMARY_ORIGIN) {
  const canonicalUrl = `${baseUrl}/${intent.slug}/`;

  const breadcrumbs = [
    { name: 'Home', url: '/' },
    { name: intent.title, url: `/${intent.slug}/` }
  ];

  const jsonLdData = buildStructuredData({
    pageType: 'intent',
    intent,
    breadcrumbs,
    url: canonicalUrl
  });

  const seoMetaHtml = renderSeoMeta({
    title: `${intent.title} | STIHLDecoder`,
    description: intent.description,
    canonicalUrl,
    ogType: 'article',
    jsonLdData,
    alternates: intent.slug === 'stihl-paspoort' && isDeIndexApproved()
      ? { 'nl-NL': '/stihl-paspoort/', 'de-DE': '/de/maschinenpass/' }
      : null
  });

  const breadcrumbsHtml = renderBreadcrumbsHtml(breadcrumbs);
  const models = database.models || [];

  if (intent.slug === 'stihl-paspoort') {
    return renderPassportHubHtml({ intent, database, baseUrl, seoMetaHtml, breadcrumbsHtml, models });
  }

  return `<!DOCTYPE html>
<html lang="nl" class="dark">
<head>
  ${seoMetaHtml}
  <link rel="preload" href="/css/tailwind.css" as="style">
  <link rel="stylesheet" href="/css/tailwind.css">
  <link rel="stylesheet" href="/css/styles.css">
</head>
<body class="bg-gray-950 text-gray-100 min-h-screen flex flex-col font-sans">

  <!-- Header -->
  <header class="border-b border-gray-800 bg-gray-900/80 backdrop-blur sticky top-0 z-50">
    <div class="max-w-6xl mx-auto px-4 py-4 flex items-center justify-between">
      <a href="/" class="flex items-center gap-3">
        <div class="w-10 h-10 rounded-lg bg-orange-600 flex items-center justify-center font-black text-xl text-white shadow-lg shadow-orange-600/30">
          S
        </div>
        <div>
          <span class="text-xl font-bold tracking-tight text-white flex items-center gap-2">
            STIHL Decoder
            <span class="text-xs font-mono font-medium px-2 py-0.5 rounded-full bg-orange-500/20 text-orange-400 border border-orange-500/30">Gids & Analyse</span>
          </span>
          <p class="text-xs text-gray-400">Kenniscentrum STIHL Serienummers & Techniek</p>
        </div>
      </a>
      <a href="/" class="text-xs text-orange-400 font-bold hover:underline">← Terug naar Zoeken</a>
    </div>
  </header>

  <!-- Main Content -->
  <main class="max-w-4xl mx-auto px-4 py-6 flex-1 w-full space-y-8">

    <!-- Breadcrumbs -->
    ${breadcrumbsHtml}

    <!-- Header & H1 Title -->
    <header class="space-y-2">
      <span class="px-3 py-1 rounded-full text-xs font-mono font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30 inline-block">
        STIHL Kennisbank Gids
      </span>
      <h1 class="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
        ${intent.h1 || intent.title}
      </h1>
      <p class="text-sm text-gray-300 leading-relaxed max-w-3xl">
        ${intent.intro || intent.description}
      </p>
    </header>

    <!-- Prominent Decoder CTA Card -->
    <section class="bg-gray-900 border border-gray-800 p-6 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 stihl-orange-glow">
      <div class="space-y-1">
        <div class="flex items-center gap-2">
          <svg class="w-5 h-5 text-orange-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>
          <h2 class="text-lg font-bold text-white">Serienummer direct analyseren?</h2>
        </div>
        <p class="text-xs text-gray-300">Gebruik de interactieve serienummerdecoder op de homepage voor directe fabrieks- en formaatcontrole.</p>
      </div>
      <a
        href="/#decoder"
        class="bg-orange-600 hover:bg-orange-500 text-white font-bold px-6 py-3 rounded-xl transition shadow-md shadow-orange-600/30 text-xs flex items-center justify-center gap-2 whitespace-nowrap"
      >
        <span>Serienummer Controleren</span>
        <span>→</span>
      </a>
    </section>

    <!-- Main Intent Body Content -->
    <section class="bg-gray-900/50 border border-gray-800 rounded-2xl p-6 space-y-4 text-xs text-gray-300 leading-relaxed">
      ${intent.contentHtml || `<p>${intent.description}</p>`}
    </section>

    <!-- Popular Models Grid Interlinking -->
    <section class="space-y-3 pt-2">
      <h3 class="text-sm font-bold text-white">Bekijk STIHL Modellen met zichtbare bronstatus:</h3>
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
        ${models.map(m => {
          const verification = getModelVerificationSummary(m);
          const modelPath = getSafeModelPath(m);
          if (!modelPath) {
            return '';
          }
          return `<a href="${modelPath}" class="bg-gray-900 border border-gray-800 p-2.5 rounded-xl hover:border-orange-500 text-gray-200 font-bold block">STIHL ${m.model_name}<span class="block text-2xs text-gray-400 mt-1">${verification.badgeLabel}</span></a>`;
        }).filter(Boolean).join('')}
      </div>
    </section>

    <!-- Internal Linking Hub -->
    <section class="bg-gray-900/60 border border-gray-800 p-5 rounded-2xl space-y-3 text-xs">
      <h3 class="text-sm font-bold text-white">Relevante STIHL Gidsen & Kennisbank:</h3>
      <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 text-gray-300">
        <a href="/kettingzagen/" class="hover:text-orange-400 hover:underline">→ Kettingzagen Overzicht</a>
        <a href="/bosmaaiers/" class="hover:text-orange-400 hover:underline">→ Bosmaaiers Overzicht</a>
        <a href="/bladblazers/" class="hover:text-orange-400 hover:underline">→ Bladblazers Overzicht</a>
        <a href="/gidsen/serienummer-locaties/" class="hover:text-orange-400 hover:underline">→ Serienummer Locaties Gids</a>
        <a href="/stihl-paspoort/" class="hover:text-orange-400 hover:underline">→ STIHL Machinepaspoort (Mijn STIHL)</a>
        <a href="/onderdeelnummer/" class="hover:text-orange-400 hover:underline">→ Onderdeelnummer Gids & Series</a>
      </div>
    </section>

  </main>

  <!-- Footer with Legal Disclaimer -->
  <footer class="border-t border-gray-800 bg-gray-950 py-8 text-center text-xs text-gray-500 mt-12">
    <div class="max-w-6xl mx-auto px-4 space-y-3">
      <p class="font-medium text-gray-400">STIHL Machine & Serienummer Decoder Tool</p>
      <p class="max-w-3xl mx-auto text-gray-500 text-2xs leading-relaxed">
        <strong>Disclaimer:</strong> STIHLDecoder.nl is een onafhankelijk informatief hulpmiddel voor reparateurs en verzamelaars. Deze site is niet gelieerd aan, gesponsord door of goedgekeurd door ANDREAS STIHL AG & Co. KG.
      </p>
    </div>
  </footer>

</body>
</html>`;
}

/**
 * Wave 8 — Service Kit Intelligence voor Mijn Machines.
 *
 * Bouwt per machinemodel de officiële STIHL-onderhoudssets uit de bestaande
 * registry, inclusief inhoud en de al toegestane directe aanbiedingen. Er wordt
 * niets gematcht en niets geactiveerd: alleen bestaande, opgeloste aanbiedingen
 * worden doorgegeven aan de client.
 */
const SERVICE_KIT_OFFER_FIELDS = ['provider', 'marketplace', 'url', 'item_price', 'currency', 'is_genuine_oem', 'label'];

function pickServiceKitOffers(partNumber, partName, market = 'NL') {
  if (!partNumber) return [];
  const normalizedMarket = String(market || 'NL').toUpperCase() === 'DE' ? 'DE' : 'NL';
  let offers = [];
  if (normalizedMarket === 'DE') {
    try {
      const multi = getPartAffiliateOffers(partNumber, partName, { market: 'DE' });
      const raw = Array.isArray(multi?.direct_offers) ? multi.direct_offers : [];
      const valid = raw.filter((offer) => validateMarketAffiliateUrl(offer.url, 'DE').valid);
      const partitioned = partitionOffersForMarket(valid, 'DE');
      const sorted = sortOffersForMarket(partitioned.direct_offers, 'DE');
      offers = consolidateOffersForDisplay(sorted, { locale: 'de-DE' }).direct_offers || sorted;
    } catch {
      offers = [];
    }
  } else {
    try {
      offers = AffiliateOfferResolver.resolveOffers({ partNumber, partName });
    } catch {
      offers = [];
    }
  }
  const seen = new Set();
  const direct = [];
  for (const offer of (Array.isArray(offers) ? offers : [])) {
    const url = offer && (offer.url || offer.affiliate_url || offer.item_url);
    if (!url || seen.has(url)) continue;
    if (offer.is_direct === false) continue;
    seen.add(url);
    const compact = {};
    for (const field of SERVICE_KIT_OFFER_FIELDS) {
      if (offer[field] !== undefined && offer[field] !== null) compact[field] = offer[field];
    }
    if (!compact.label && offer.cta_label) compact.label = offer.cta_label;
    compact.url = url;
    direct.push(compact);
    if (direct.length >= 3) break;
  }
  return direct;
}

const SERVICE_KIT_MAP_CACHE = new Map();

function buildServiceKitMapForModels(modelOptions = [], market = 'NL') {
  const normalizedMarket = String(market || 'NL').toUpperCase() === 'DE' ? 'DE' : 'NL';
  const cacheKey = `${normalizedMarket}:${modelOptions.length}`;
  if (process.env.STIHL_DISABLE_PASSPORT_CACHE !== '1' && SERVICE_KIT_MAP_CACHE.has(cacheKey)) {
    return SERVICE_KIT_MAP_CACHE.get(cacheKey);
  }

  const bySlug = SERVICE_KITS_REGISTRY?.by_model_slug || {};
  const map = {};
  const offerMemo = new Map();
  const pickCachedOffer = (pn, name) => {
    if (!pn) return [];
    const k = `${normalizedMarket}:${pn}`;
    if (offerMemo.has(k)) return offerMemo.get(k);
    const resolved = pickServiceKitOffers(pn, name, normalizedMarket);
    offerMemo.set(k, resolved);
    return resolved;
  };

  for (const model of modelOptions) {
    const slug = model.slug;
    const kits = slug ? bySlug[slug] : null;
    if (!Array.isArray(kits) || kits.length === 0) continue;
    map[slug] = kits.slice(0, 6).map((kit) => {
      const partNumber = kit.part_number || null;
      return {
        kit_number: kit.kit_number || null,
        part_number: partNumber,
        part_number_display: kit.part_number_formatted || null,
        title: String(kit.title || '').slice(0, 160),
        in_parts_catalog: Boolean(kit.in_parts_catalog),
        contents: (Array.isArray(kit.contents) ? kit.contents : []).slice(0, 8).map(item => String(item).slice(0, 80)),
        revision_restrictions: (Array.isArray(kit.revision_restrictions) ? kit.revision_restrictions : []).slice(0, 3),
        official_source_url: kit.official_source_url || null,
        offers: pickCachedOffer(partNumber, kit.title),
        loose_parts: (Array.isArray(kit.loose_parts) ? kit.loose_parts : []).slice(0, 5).map((part) => ({
          part_number: part.part_number || null,
          part_name: String(part.part_name || '').slice(0, 80),
          role: part.role || null,
          offers: pickCachedOffer(part.part_number, part.part_name)
        }))
      };
    });
  }
  if (process.env.STIHL_DISABLE_PASSPORT_CACHE !== '1') {
    SERVICE_KIT_MAP_CACHE.set(cacheKey, map);
  }
  return map;
}

export function renderPassportHubHtml({ intent, database, baseUrl, seoMetaHtml, breadcrumbsHtml, models, locale = 'nl-NL', headerHtml = null, footerHtml = null } = {}) {
  const isGermanLocale = String(locale || '').toLowerCase().startsWith('de');
  const passportLocale = isGermanLocale ? 'de' : 'nl';
  const market = isGermanLocale ? 'DE' : 'NL';
  const modelOptions = (models || []).map((m) => ({
    slug: m.slug || m.id,
    name: m.model_name || m.name,
    category: m.category || 'Kettingzaag',
    categorySlug: getSafeCategorySlug(m),
    series: m.series || m.seriesCode || null
  })).sort((a, b) => a.name.localeCompare(b.name));

  const serviceKitMap = buildServiceKitMapForModels(modelOptions, market);
  const serviceKitMapJson = JSON.stringify(serviceKitMap).replace(/</g, '\\u003c');

  const topHeaderMarkup = headerHtml || `
  <!-- Header -->
  <header class="border-b border-gray-800 bg-gray-900/80 backdrop-blur sticky top-0 z-40">
    <div class="max-w-6xl mx-auto px-4 py-4 flex items-center justify-between">
      <a href="/" class="flex items-center gap-3">
        <div class="w-10 h-10 rounded-lg bg-orange-600 flex items-center justify-center font-black text-xl text-white shadow-lg shadow-orange-600/30">
          S
        </div>
        <div>
          <span class="text-xl font-bold tracking-tight text-white flex items-center gap-2">
            STIHL Decoder
            <span class="text-xs font-mono font-medium px-2 py-0.5 rounded-full bg-orange-500/20 text-orange-400 border border-orange-500/30">Machine Dossier</span>
          </span>
          <p class="text-xs text-gray-400">Digitaal STIHL Machine Paspoort & Onderhoud</p>
        </div>
      </a>
      <a href="/#decoder" class="text-xs text-orange-400 font-bold hover:underline">← Naar Decoder</a>
    </div>
  </header>`;

  const rawHtml = `<!DOCTYPE html>
<html lang="${isGermanLocale ? 'de' : 'nl'}" class="dark">
<head>
  ${seoMetaHtml}
  <link rel="stylesheet" href="/css/tailwind.css">
  <link rel="stylesheet" href="/css/styles.css">
</head>
<body class="bg-gray-950 text-gray-100 min-h-screen flex flex-col font-sans">

${topHeaderMarkup}

  <!-- Main Content -->
  <main class="max-w-5xl mx-auto px-4 py-6 flex-1 w-full space-y-6">

    <!-- Breadcrumbs -->
    ${breadcrumbsHtml}

    <!-- Header & Hero (Phase 79: gratis machinepaspoort centraal) -->
    <header id="nieuw" class="bg-neutral-900 border border-orange-500/40 rounded-2xl p-5 sm:p-7 space-y-4 stihl-orange-glow">
      <div class="flex flex-wrap items-center gap-2">
        <span class="px-3 py-1 rounded-full text-xs font-mono font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30 inline-block">
          Gratis Machinepaspoort
        </span>
        <span class="px-2.5 py-0.5 rounded-full text-2xs font-mono font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
          Lokaal &amp; Privé
        </span>
        <span class="px-2.5 py-0.5 rounded-full text-2xs font-mono font-semibold bg-orange-500/10 text-orange-300 border border-orange-500/20">
          Ook zonder serienummer
        </span>
      </div>
      <div class="space-y-2">
        <h1 class="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
          STIHL Machinepaspoort maken
        </h1>
        <p class="text-sm text-gray-300 leading-relaxed max-w-3xl">
          Maak in een minuut een digitaal paspoort van je STIHL-machine. Handig voor onderhoud, je eigen administratie en verkoop via Marktplaats of Facebook Marketplace.
        </p>
      </div>
      <ul class="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-xs text-gray-300">
        <li>✓ Gratis, zonder account of registratie</li>
        <li>✓ Geen verplicht serienummer</li>
        <li>✓ Je machinegegevens blijven op dit apparaat</li>
        <li>✓ PNG downloaden voor je verkoopadvertentie</li>
      </ul>
      <div class="flex flex-col sm:flex-row sm:items-center gap-2.5 pt-1">
        <button id="btn-open-create-modal" type="button" class="bg-orange-600 hover:bg-orange-500 text-white font-bold text-sm px-6 py-3 rounded-xl transition cursor-pointer shadow-md shadow-orange-600/30">
          Nieuw Machinepaspoort maken
        </button>
        <a href="#dossier-grid" class="text-xs text-neutral-300 hover:text-orange-400 font-bold px-4 py-3 rounded-xl border border-neutral-700 bg-neutral-950 transition text-center">
          Mijn opgeslagen machines bekijken
        </a>
        <a href="${isGermanLocale ? '/de/stoerungen/' : '/storingen/'}" class="text-xs text-orange-300 hover:text-orange-200 font-bold px-4 py-3 rounded-xl border border-orange-500/35 bg-orange-950/30 transition text-center" data-passport-repair-link="true">
          ${isGermanLocale ? '🩺 Störungssuche öffnen →' : '🩺 Storingszoeker openen →'}
        </a>
      </div>
      <p class="text-2xs text-neutral-400 leading-relaxed">
        Een machinepaspoort is geen eigendomsbewijs. De bewijsstatus laat zien wat feitelijk bekend is: alleen het model, een door jou opgegeven model, of een serienummer dat wel of niet officieel is bevestigd.
      </p>
    </header>

    <!-- Privacy Guarantee Banner -->
    <section class="bg-emerald-950/30 border border-emerald-800/50 p-4 rounded-2xl text-xs text-emerald-200 flex items-start sm:items-center gap-3">
      <span class="text-xl flex-shrink-0">🔒</span>
      <div class="space-y-0.5">
        <strong class="font-bold text-emerald-300 block">Privacy-first opslag:</strong>
        <p class="text-emerald-300/80 leading-relaxed">
          Uw persoonlijke machinegegevens worden alleen op dit apparaat opgeslagen. Voor actuele technische gegevens kan alleen het STIHL-model worden opgevraagd bij STIHLDecoder. Onderhoudsgegevens blijven eveneens lokaal op dit apparaat.
        </p>
      </div>
    </section>

    <!-- Return-Value Indicator Metrics Panel (Section 16) -->
    <section class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
      <div class="bg-neutral-900 border border-neutral-800 p-3.5 rounded-2xl text-center space-y-1">
        <span class="text-2xs text-neutral-400 block font-medium">Opgeslagen machines</span>
        <span id="metric-machines-count" class="text-2xl font-black text-white">0</span>
      </div>
      <div class="bg-neutral-900 border border-neutral-800 p-3.5 rounded-2xl text-center space-y-1">
        <span class="text-2xs text-neutral-400 block font-medium">Gepland onderhoud</span>
        <span id="metric-reminders-count" class="text-2xl font-black text-blue-400">0</span>
      </div>
      <div class="bg-neutral-900 border border-neutral-800 p-3.5 rounded-2xl text-center space-y-1">
        <span class="text-2xs text-neutral-400 block font-medium">Binnenkort (30 dgn)</span>
        <span id="metric-soon-count" class="text-2xl font-black text-amber-400">0</span>
      </div>
      <div class="bg-neutral-900 border border-neutral-800 p-3.5 rounded-2xl text-center space-y-1">
        <span class="text-2xs text-neutral-400 block font-medium">Verlopen onderhoud</span>
        <span id="metric-overdue-count" class="text-2xl font-black text-red-400">0</span>
      </div>
    </section>

    <!-- Backup & Restore Toolbar (Section 23-31) -->
    <section class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-neutral-900/60 border border-neutral-800 p-3.5 rounded-2xl text-xs">
      <div class="space-y-0.5">
        <span class="font-bold text-neutral-200 block">Back-up & Beheer</span>
        <p class="text-2xs text-neutral-400">Dit bestand bevat de machinegegevens die u zelf heeft opgeslagen.</p>
      </div>
      <div class="flex items-center gap-2">
        <button id="btn-export-backup" type="button" class="bg-neutral-800 hover:bg-neutral-700 text-neutral-200 font-bold px-3 py-2 rounded-xl border border-neutral-700 transition cursor-pointer text-2xs flex items-center gap-1">
          <span>⬇ Exporteer gegevens</span>
        </button>
        <button id="btn-import-backup-trigger" type="button" class="bg-neutral-800 hover:bg-neutral-700 text-neutral-200 font-bold px-3 py-2 rounded-xl border border-neutral-700 transition cursor-pointer text-2xs flex items-center gap-1">
          <span>⬆ Importeer back-up</span>
        </button>
        <input type="file" id="input-import-backup-file" accept=".json" class="hidden" />
      </div>
    </section>

    <!-- Machines Toolbar & Filters -->
    <section class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-gray-800 pb-4">
      <div class="flex items-center gap-2">
        <h2 class="text-xl font-bold text-white flex items-center gap-2">
          <span>Mijn Machines</span>
          <span id="dossier-count-badge" class="text-xs bg-neutral-800 text-neutral-300 px-2.5 py-0.5 rounded-full font-mono font-bold">0</span>
        </h2>
      </div>

      <div class="flex flex-wrap items-center gap-2 w-full sm:w-auto">
        <!-- Filter buttons -->
        <div class="flex items-center gap-1 bg-neutral-950 p-1 rounded-xl border border-neutral-800 text-2xs">
          <button id="filter-btn-all" class="px-2.5 py-1 rounded-lg font-bold bg-orange-600 text-white cursor-pointer">Alle (<span id="filter-count-all">0</span>)</button>
          <button id="filter-btn-soon" class="px-2.5 py-1 rounded-lg font-bold text-neutral-400 hover:text-white cursor-pointer">Binnenkort (<span id="filter-count-soon">0</span>)</button>
          <button id="filter-btn-overdue" class="px-2.5 py-1 rounded-lg font-bold text-neutral-400 hover:text-white cursor-pointer">Verlopen (<span id="filter-count-overdue">0</span>)</button>
        </div>

        <button id="btn-open-add" class="bg-orange-600 hover:bg-orange-500 text-white font-bold text-xs px-4 py-2 rounded-xl transition flex items-center justify-center gap-1.5 shadow-md cursor-pointer">
          <span>➕ Machine toevoegen</span>
        </button>
      </div>
    </section>

    <!-- Storage Status Alert -->
    <div id="storage-status-alert" class="hidden p-3.5 rounded-xl text-xs font-semibold"></div>

    <!-- Dossier Grid Container -->
    <section id="dossier-grid" class="grid grid-cols-1 md:grid-cols-2 gap-4"></section>

    <!-- Empty State Container -->
    <section id="dossier-empty" class="hidden bg-neutral-900/50 border border-neutral-800 p-8 rounded-2xl text-center space-y-4">
      <div class="w-14 h-14 rounded-full bg-orange-500/10 text-orange-400 flex items-center justify-center mx-auto text-2xl font-bold">
        📋
      </div>
      <div class="space-y-1">
        <h3 id="empty-title" class="text-base font-bold text-white">Nog geen machines opgeslagen</h3>
        <p id="empty-desc" class="text-xs text-neutral-400 max-w-md mx-auto leading-relaxed">
          Kies je model en maak direct een gratis machinepaspoort. Een serienummer is niet verplicht en je gegevens blijven op dit apparaat.
        </p>
      </div>
      <div class="flex flex-col sm:flex-row justify-center gap-3 pt-2">
        <button id="btn-empty-add" class="bg-orange-600 hover:bg-orange-500 text-white font-bold text-xs px-5 py-3 rounded-xl transition cursor-pointer shadow-md">
          ➕ Nieuw Machinepaspoort maken
        </button>
        <a href="/" class="bg-neutral-800 hover:bg-neutral-700 text-neutral-200 font-bold text-xs px-5 py-3 rounded-xl transition text-center">
          🔍 Serienummer decoderen
        </a>
      </div>
    </section>

  </main>

  <!-- Add Machine Modal -->
  <div id="modal-add" class="hidden fixed inset-0 bg-black/80 backdrop-blur-sm z-[95] flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto" style="overscroll-behavior: contain; -webkit-overflow-scrolling: touch; z-index: 95;">
    <div class="bg-neutral-900 border border-neutral-800 rounded-2xl max-w-lg w-full min-h-0 p-5 sm:p-6 space-y-4 shadow-2xl relative my-0 sm:my-auto overflow-y-auto" style="max-height: calc(100dvh - 1.5rem); overscroll-behavior: contain; -webkit-overflow-scrolling: touch; padding-bottom: max(1.25rem, env(safe-area-inset-bottom));">
      <div class="flex items-center justify-between border-b border-neutral-800 pb-3">
        <h3 class="text-lg font-bold text-white flex items-center gap-2">
          <span>➕ Machine toevoegen aan dossier</span>
        </h3>
        <button id="btn-close-add" class="text-neutral-400 hover:text-white text-lg font-bold p-1 cursor-pointer">✕</button>
      </div>

      <form id="form-add-machine" class="space-y-3.5 text-xs">
        <input type="hidden" id="input-edit-dossier-id" value="">
        <div>
          <label for="search-model-input" class="block font-bold text-neutral-300 mb-1">Zoek &amp; kies STIHL Model *</label>
          <input type="text" id="search-model-input" placeholder="Zoek op modelnummer, bv. 023, 025 of MS 261..." class="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-3 py-2 text-white placeholder-neutral-500 focus:outline-none focus:border-orange-500 mb-2">
          <label for="select-model" class="sr-only">Beschikbaar STIHL-model</label>
          <select id="select-model" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-3 py-2.5 text-white font-medium focus:outline-none focus:border-orange-500" required>
            <option value="">-- Selecteer model --</option>
            ${modelOptions.map((m) => `<option value="${m.slug}" data-name="${m.name}" data-category="${m.category}" data-category-slug="${m.categorySlug}" data-series="${m.series || ''}">STIHL ${m.name} (${m.category})</option>`).join('')}
          </select>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label for="input-variant" class="block font-bold text-neutral-300 mb-1">Uitvoering / suffix (optioneel)</label>
            <input type="text" id="input-variant" maxlength="80" placeholder="bv. 025 C, C-BE, Wood Boss" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-3 py-2.5 text-white placeholder-neutral-500 focus:outline-none focus:border-orange-500">
          </div>
          <div>
            <label for="select-condition" class="block font-bold text-neutral-300 mb-1">Staat / conditie (optioneel)</label>
            <select id="select-condition" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-3 py-2.5 text-white focus:outline-none focus:border-orange-500">
              <option value="">-- Niet opgegeven --</option>
              <option value="Nieuwstaat">Nieuwstaat</option>
              <option value="Goed">Goed</option>
              <option value="Gebruikt">Gebruikt</option>
              <option value="Opknapper">Opknapper</option>
              <option value="Voor onderdelen">Voor onderdelen</option>
            </select>
          </div>
        </div>

        <div>
          <label for="input-photos" class="block font-bold text-neutral-300 mb-1">Foto's toevoegen (optioneel, max 3)</label>
          <input type="file" id="input-photos" accept="image/jpeg,image/png,image/webp" multiple class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-3 py-2 text-neutral-300 text-xs">
          <div id="photo-preview-strip" class="flex flex-wrap gap-2 mt-2"></div>
          <span class="block text-2xs text-neutral-400 mt-1">Foto's worden verkleind en EXIF/GPS-locatiegegevens worden automatisch verwijderd.</span>
        </div>

        <div class="bg-neutral-950/80 border border-neutral-800 p-3 rounded-xl space-y-1.5">
          <label for="check-confirm-model" class="flex items-start gap-2 cursor-pointer">
            <input type="checkbox" id="check-confirm-model" class="mt-0.5 rounded border-neutral-700 text-orange-600 focus:ring-orange-500 cursor-pointer">
            <span class="text-neutral-200 font-semibold leading-tight">
              Ik bevestig dat dit mijn machinemodel is *
            </span>
          </label>
          <p class="text-2xs text-neutral-400 pl-5 leading-relaxed">
            Voorbeeld: U heeft de machine fysiek in bezit of gecontroleerd via het typeplaatje.
          </p>
        </div>

        <div>
          <label for="input-nickname" class="block font-bold text-neutral-300 mb-1">Bijnaam / Omschrijving (optioneel)</label>
          <input type="text" id="input-nickname" maxlength="50" placeholder="bv. Werkplaatszaag, Mijn bosmaaier" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-3 py-2.5 text-white placeholder-neutral-500 focus:outline-none focus:border-orange-500">
        </div>

        <div>
          <label for="input-serial" class="block font-bold text-neutral-300 mb-1">Serienummer (optioneel) - Je kunt dit ook later toevoegen</label>
          <input type="text" id="input-serial" maxlength="30" placeholder="bv. 184592301" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-3 py-2.5 text-white font-mono placeholder-neutral-500 focus:outline-none focus:border-orange-500">
          <span class="block text-2xs text-neutral-400 mt-1">Blijft uitsluitend lokaal opgeslagen als gebruikersinvoer.</span>
        </div>

        <div>
          <label for="input-build-year" class="block font-bold text-neutral-300 mb-1">Bouwjaar (optioneel)</label>
          <input type="number" id="input-build-year" min="1900" max="2026" inputmode="numeric" placeholder="bv. 2016" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-3 py-2.5 text-white font-mono placeholder-neutral-500 focus:outline-none focus:border-orange-500">
          <span class="block text-2xs text-neutral-400 mt-1">Het jaar waarin de machine is gebouwd, als u dat weet. Werkt ook zonder serienummer. Blijft een eigen opgave.</span>
        </div>

        <div>
          <label for="input-purchase-year" class="block font-bold text-neutral-300 mb-1">Aankoopjaar (optioneel)</label>
          <input type="number" id="input-purchase-year" min="1900" max="2026" inputmode="numeric" placeholder="bv. 2021" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-3 py-2.5 text-white font-mono placeholder-neutral-500 focus:outline-none focus:border-orange-500">
          <span class="block text-2xs text-neutral-400 mt-1">Wordt apart opgeslagen als <em>aankoopjaar</em> (door gebruiker opgegeven), nooit als bouwjaar.</span>
        </div>

        <div id="year-input-warning" class="hidden p-2.5 rounded-xl bg-amber-950/40 border border-amber-700/60 text-amber-300 text-2xs font-semibold space-y-1"></div>

        <div>
          <label for="input-last-service" class="block font-bold text-neutral-300 mb-1">Laatste onderhoud (optioneel)</label>
          <input type="date" id="input-last-service" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-3 py-2.5 text-white font-mono placeholder-neutral-500 focus:outline-none focus:border-orange-500">
          <span class="block text-2xs text-neutral-400 mt-1">Datum van laatste onderhoud of inspectie (door gebruiker opgegeven).</span>
        </div>

        <div id="add-error" class="hidden p-3 rounded-xl bg-red-950/50 border border-red-800/80 text-red-300 text-xs font-semibold"></div>

        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-2 border-t border-neutral-800">
          <button type="button" id="btn-cancel-add" class="px-4 py-2.5 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-300 font-bold cursor-pointer">Annuleren</button>
          <button type="button" id="btn-add-generate-passport" class="px-5 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold cursor-pointer shadow-md">📄 Maak machinepaspoort</button>
          <button type="submit" class="px-4 py-2.5 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 font-bold cursor-pointer">➕ Voeg toe aan Mijn Machines</button>
        </div>
      </form>
    </div>
  </div>

  <!-- Detail / Dossier Modal -->
  <div id="modal-detail" class="hidden fixed inset-0 bg-black/85 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
    <div class="bg-neutral-900 border border-neutral-800 rounded-2xl max-w-2xl w-full p-5 sm:p-7 space-y-5 shadow-2xl my-auto text-xs relative max-h-[90vh] overflow-y-auto">

      <!-- Top header -->
      <div class="flex items-start justify-between border-b border-neutral-800 pb-4">
        <div>
          <div class="flex items-center gap-2">
            <span id="detail-category-badge" class="px-2 py-0.5 rounded text-2xs font-mono font-bold bg-neutral-800 text-neutral-300"></span>
            <span id="detail-status-badge" class="px-2 py-0.5 rounded text-2xs font-mono font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30"></span>
          </div>
          <h3 id="detail-title" class="text-2xl font-black text-white mt-1"></h3>
          <p id="detail-nickname" class="text-xs text-orange-400 font-bold mt-0.5"></p>
        </div>
        <div class="flex items-center gap-2">
          <button id="btn-detail-edit-machine" type="button" class="bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 text-2xs font-bold px-3 py-1.5 rounded-lg transition cursor-pointer">
            ✏️ Bewerken
          </button>
          <button id="btn-detail-view-passport" type="button" class="bg-orange-600/20 hover:bg-orange-600 text-orange-400 hover:text-white border border-orange-500/30 text-2xs font-bold px-3 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1">
            <span>📄 Machinepaspoort</span>
          </button>
          <button id="btn-close-detail" class="text-neutral-400 hover:text-white text-xl font-bold p-1 cursor-pointer">✕</button>
        </div>
      </div>

      <!-- Section 1: Identiteit & Gebruikersdata -->
      <section class="space-y-2">
        <h4 class="text-xs font-bold uppercase tracking-wider text-neutral-400">1. Identiteit & Machinegegevens</h4>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-neutral-950 p-3.5 rounded-xl border border-neutral-800">
          <div>
            <span class="text-2xs text-neutral-500 block">Modelidentiteit</span>
            <span id="detail-identity-text" class="text-white font-bold"></span>
          </div>
          <div>
            <span class="text-2xs text-neutral-500 block">Serienummer (door gebruiker ingevoerd)</span>
            <div class="flex flex-wrap items-center gap-2 mt-0.5">
              <span id="detail-serial-text" class="font-mono text-white font-bold"></span>
              <button type="button" id="btn-detail-copy-serial" class="hidden text-3xs bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 px-2 py-0.5 rounded cursor-pointer">Kopieer SN</button>
              <button type="button" id="btn-detail-add-serial" class="hidden text-3xs text-orange-400 hover:text-orange-300 underline cursor-pointer">+ Toevoegen</button>
            </div>
            ${isGermanLocale
              ? `<div class="mt-2 pt-2 border-t border-neutral-800/80 text-3xs text-neutral-400">Diebstahlhinweis (DE): Kein öffentliches Online-Register wie in NL vorhanden; im Zweifel Kaufbeleg und Polizei prüfen.</div>`
              : `<div class="mt-2 pt-2 border-t border-neutral-800/80 flex flex-wrap items-center gap-2">
              <a id="btn-detail-stopheling" href="https://www.stopheling.nl/" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/40 text-3xs font-bold transition no-underline">Controleer nu via StopHeling ↗</a>
              <span class="text-3xs text-neutral-500">Geen zoekresultaat ≠ geen diefstal</span>
            </div>`}
          </div>
          <div>
            <span class="text-2xs text-neutral-500 block">Bouwjaar (door eigenaar opgegeven)</span>
            <span id="detail-year-text" class="text-orange-400 font-semibold"></span>
            <span id="detail-year-source" class="text-3xs text-neutral-500 block"></span>
          </div>
          <div>
            <span class="text-2xs text-neutral-500 block">Aankoopjaar (door gebruiker opgegeven)</span>
            <span id="detail-purchase-year-text" class="text-neutral-300 font-semibold"></span>
            <span class="text-3xs text-neutral-500 block">Apart opgeslagen, nooit als bouwjaar</span>
          </div>
          <div id="detail-year-warning" class="hidden sm:col-span-3 p-2.5 rounded-xl bg-amber-950/40 border border-amber-700/60 text-amber-300 text-2xs font-semibold space-y-1"></div>
          <div>
            <span class="text-2xs text-neutral-500 block">Laatste onderhoud (handmatig opgegeven)</span>
            <div class="flex items-center gap-2 mt-0.5">
              <span id="detail-last-service-text" class="text-neutral-300 font-semibold"></span>
              <button type="button" id="btn-edit-last-service" class="text-3xs text-orange-400 hover:text-orange-300 underline cursor-pointer">Bewerken</button>
            </div>
            <div id="edit-last-service-box" class="hidden mt-1.5 p-2 bg-neutral-900 rounded-lg border border-neutral-800 space-y-1.5">
              <input type="date" id="input-edit-last-service" class="w-full bg-neutral-950 border border-neutral-700 rounded px-2 py-1 text-white font-mono text-xs focus:outline-none focus:border-orange-500">
              <div class="flex items-center gap-1.5">
                <button type="button" id="btn-save-last-service" class="bg-orange-600 hover:bg-orange-500 text-white font-bold text-3xs px-2 py-1 rounded cursor-pointer">Opslaan</button>
                <button type="button" id="btn-clear-last-service" class="bg-neutral-800 hover:bg-neutral-700 text-neutral-300 font-bold text-3xs px-2 py-1 rounded cursor-pointer">Wissen</button>
                <button type="button" id="btn-cancel-last-service" class="text-neutral-400 hover:text-neutral-200 text-3xs px-1 cursor-pointer">Annuleren</button>
              </div>
            </div>
            <span class="text-3xs text-neutral-500 block mt-1">Effectief recentste: <strong id="detail-effective-service-text" class="text-neutral-300 font-normal"></strong></span>
          </div>
        </div>
      </section>

      <!-- Section 2: Officiële Specificaties (Live Gated) -->
      <section class="space-y-2">
        <div class="flex items-center justify-between">
          <h4 class="text-xs font-bold uppercase tracking-wider text-neutral-400">2. Officiële Technische Gegevens (Live Geverifieerd)</h4>
          <span id="detail-source-badge" class="text-2xs text-emerald-400 font-mono font-semibold"></span>
        </div>
        <div id="detail-specs-container" class="bg-neutral-950 p-3.5 rounded-xl border border-neutral-800 space-y-1.5">
          <div id="detail-specs-loading" class="text-neutral-500 py-2 text-center">Specificaties laden via actuele evidence store...</div>
        </div>
      </section>

      <!-- Section 3: Onderhouds- & Afstelgegevens -->
      <section class="space-y-2">
        <h4 class="text-xs font-bold uppercase tracking-wider text-neutral-400">3. Onderhouds- & Afstelgegevens</h4>
        <div id="detail-maint-container" class="bg-neutral-950 p-3.5 rounded-xl border border-neutral-800 space-y-1.5">
          <div class="text-neutral-500 py-2 text-center">Onderhoudsgegevens worden geladen...</div>
        </div>
      </section>

      <!-- Section 4: Gestructureerde Onderhoudshistorie (Phase 38B) -->
      <section class="space-y-2.5">
        <div class="flex items-center justify-between">
          <h4 class="text-xs font-bold uppercase tracking-wider text-neutral-400">4. Onderhoudshistorie</h4>
          <span class="text-2xs text-neutral-500">Uitgevoerd onderhoud (door gebruiker opgegeven)</span>
        </div>

        <!-- Add maintenance event form -->
        <form id="form-add-event" class="bg-neutral-950 p-3 rounded-xl border border-neutral-800 space-y-2">
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label for="input-event-date" class="block text-3xs font-bold text-neutral-400 mb-0.5">Datum *</label>
              <input type="date" id="input-event-date" class="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2 py-1.5 text-white font-mono text-xs focus:outline-none focus:border-orange-500" required>
            </div>
            <div>
              <label for="select-event-type" class="block text-3xs font-bold text-neutral-400 mb-0.5">Categorie *</label>
              <select id="select-event-type" class="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2 py-1.5 text-white text-xs focus:outline-none focus:border-orange-500">
                <option value="GENERAL_SERVICE">Algemene beurt</option>
                <option value="SPARK_PLUG">Bougie</option>
                <option value="AIR_FILTER">Luchtfilter</option>
                <option value="FUEL_FILTER">Brandstoffilter</option>
                <option value="CHAIN">Zaagketting</option>
                <option value="BAR">Zaagblad</option>
                <option value="CARBURETOR">Carburateur</option>
                <option value="FUEL_SYSTEM">Brandstofsysteem</option>
                <option value="STARTER">Starter / Koord</option>
                <option value="CLUTCH">Koppeling</option>
                <option value="CUTTING_ATTACHMENT">Snijgarnituur</option>
                <option value="OTHER">Overig</option>
              </select>
            </div>
            <div>
              <label for="input-event-label" class="block text-3xs font-bold text-neutral-400 mb-0.5">Omschrijving *</label>
              <input type="text" id="input-event-label" maxlength="100" placeholder="bv. Bougie vervangen" class="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2.5 py-1.5 text-white text-xs placeholder-neutral-500 focus:outline-none focus:border-orange-500" required>
            </div>
          </div>
          <div class="flex flex-col sm:flex-row gap-2 pt-1">
            <input type="text" id="input-event-note" maxlength="500" placeholder="Notitie (optioneel, bv. NGK BPMR7A gemonteerd)" class="flex-1 bg-neutral-900 border border-neutral-700 rounded-lg px-2.5 py-1.5 text-white text-xs placeholder-neutral-500 focus:outline-none focus:border-orange-500">
            <button type="submit" class="bg-orange-600 hover:bg-orange-500 text-white font-bold text-xs px-4 py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap">
              Onderhoud toevoegen
            </button>
          </div>
        </form>

        <!-- Events timeline list -->
        <div id="detail-events-list" class="space-y-1.5"></div>
      </section>

      <!-- Section 5: Onderhoudsplanning & Herinneringen (Phase 38B) -->
      <section class="space-y-2.5">
        <div class="flex items-center justify-between">
          <h4 class="text-xs font-bold uppercase tracking-wider text-neutral-400">5. Onderhoudsplanning & Herinneringen</h4>
          <span class="text-2xs text-neutral-500">Gebruikersplanning (geen fabrieksinterval)</span>
        </div>

        <!-- Add reminder form -->
        <form id="form-add-reminder" class="bg-neutral-950 p-3 rounded-xl border border-neutral-800 space-y-2">
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label for="input-rem-date" class="block text-3xs font-bold text-neutral-400 mb-0.5">Herinneringsdatum *</label>
              <input type="date" id="input-rem-date" class="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2 py-1.5 text-white font-mono text-xs focus:outline-none focus:border-orange-500" required>
            </div>
            <div>
              <label for="select-rem-type" class="block text-3xs font-bold text-neutral-400 mb-0.5">Categorie *</label>
              <select id="select-rem-type" class="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2 py-1.5 text-white text-xs focus:outline-none focus:border-orange-500">
                <option value="GENERAL_SERVICE">Algemene beurt</option>
                <option value="SPARK_PLUG">Bougie controleren/vervangen</option>
                <option value="AIR_FILTER">Luchtfilter reinigen</option>
                <option value="FUEL_FILTER">Brandstoffilter vervangen</option>
                <option value="CHAIN">Ketting slijpen</option>
                <option value="BAR">Zaagblad ontbramen</option>
                <option value="CARBURETOR">Carburateur nazien</option>
                <option value="FUEL_SYSTEM">Brandstof verversen</option>
                <option value="STARTER">Starter inspecteren</option>
                <option value="CLUTCH">Koppeling controleren</option>
                <option value="CUTTING_ATTACHMENT">Snijgarnituur nakijken</option>
                <option value="OTHER">Overig onderhoud</option>
              </select>
            </div>
            <div>
              <label for="input-rem-label" class="block text-3xs font-bold text-neutral-400 mb-0.5">Taakomschrijving *</label>
              <input type="text" id="input-rem-label" maxlength="100" placeholder="bv. Luchtfilter reinigen" class="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2.5 py-1.5 text-white text-xs placeholder-neutral-500 focus:outline-none focus:border-orange-500" required>
            </div>
          </div>
          <div class="flex flex-col sm:flex-row gap-2 pt-1">
            <input type="text" id="input-rem-note" maxlength="500" placeholder="Extra opmerking (optioneel)" class="flex-1 bg-neutral-900 border border-neutral-700 rounded-lg px-2.5 py-1.5 text-white text-xs placeholder-neutral-500 focus:outline-none focus:border-orange-500">
            <button type="submit" class="bg-neutral-800 hover:bg-orange-600 text-white font-bold text-xs px-4 py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap">
              Onderhoud plannen
            </button>
          </div>
        </form>

        <!-- Reminders list -->
        <div id="detail-reminders-list" class="space-y-1.5"></div>
      </section>

      <!-- Section 6: Eigen Notities -->
      <section class="space-y-2.5">
        <div class="flex items-center justify-between">
          <h4 class="text-xs font-bold uppercase tracking-wider text-neutral-400">6. Vrije Notities</h4>
          <span class="text-2xs text-neutral-500">Persoonlijke notities</span>
        </div>

        <!-- Add note form -->
        <form id="form-add-note" class="bg-neutral-950 p-3 rounded-xl border border-neutral-800 space-y-2">
          <div class="flex flex-col sm:flex-row gap-2">
            <input type="date" id="input-note-date" class="bg-neutral-900 border border-neutral-700 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs focus:outline-none focus:border-orange-500">
            <input type="text" id="input-note-text" maxlength="500" placeholder="bv. Zaagblad 40cm aangeschaft..." class="flex-1 bg-neutral-900 border border-neutral-700 rounded-lg px-3 py-1.5 text-white text-xs placeholder-neutral-500 focus:outline-none focus:border-orange-500" required>
            <button type="submit" class="bg-neutral-800 hover:bg-orange-600 text-white font-bold text-xs px-3 py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap">Notitie opslaan</button>
          </div>
        </form>

        <!-- Notes list -->
        <div id="detail-notes-list" class="space-y-1.5"></div>
      </section>

      <!-- Section 6b: Onderhoudssets voor deze machine (Wave 8) -->
      <section class="space-y-2.5">
        <div class="flex items-center justify-between">
          <h4 class="text-xs font-bold uppercase tracking-wider text-neutral-400">Onderhoudssets &amp; koopbare inhoud</h4>
          <span class="text-2xs text-neutral-500">Officiële STIHL Service Kits</span>
        </div>
        <div id="detail-service-kits" class="space-y-1.5" data-service-kits="wave8"></div>
      </section>

      <!-- Section 7: Officiële Bronnen & Disclaimer -->
      <section class="bg-neutral-950/60 p-3 rounded-xl border border-neutral-800/80 space-y-1 text-2xs text-neutral-400">
        <div id="detail-source-meta" class="font-mono text-neutral-300"></div>
        <p class="leading-relaxed">
          Onafhankelijk samengesteld via STIHLDecoder.nl. Technische gegevens zijn gekoppeld op basis van het geverifieerde machinemodel.
        </p>
      </section>

      <!-- Bottom actions -->
      <div class="flex items-center justify-between pt-3 border-t border-neutral-800">
        <button id="btn-delete-dossier" class="text-red-400 hover:text-red-300 font-bold text-xs cursor-pointer flex items-center gap-1">
          <span>🗑️ Machine verwijderen</span>
        </button>
        <button id="btn-close-detail-bottom" class="px-4 py-2 bg-neutral-800 hover:bg-neutral-700 text-white font-bold rounded-xl cursor-pointer">
          Sluiten
        </button>
      </div>

    </div>
  </div>

  <!-- Complete Reminder Modal -->
  <div id="modal-complete-rem" class="hidden fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
    <div class="bg-neutral-900 border border-neutral-800 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl relative text-xs">
      <div class="flex items-center justify-between border-b border-neutral-800 pb-3">
        <h4 class="text-sm font-bold text-white">Herinnering afronden</h4>
        <button id="btn-close-complete-rem" class="text-neutral-400 hover:text-white font-bold p-1 cursor-pointer">✕</button>
      </div>
      <p id="complete-rem-label" class="text-white font-medium"></p>

      <div class="bg-neutral-950 p-3 rounded-xl border border-neutral-800 space-y-2.5">
        <label class="flex items-start gap-2 cursor-pointer">
          <input type="checkbox" id="check-create-service-event" class="mt-0.5 rounded border-neutral-700 text-orange-600 focus:ring-orange-500 cursor-pointer">
          <span class="text-neutral-200 font-semibold leading-tight">
            Ook toevoegen aan onderhoudshistorie
          </span>
        </label>

        <div id="complete-event-date-wrap" class="hidden space-y-1 pt-1 border-t border-neutral-900">
          <label for="input-complete-event-date" class="block text-3xs font-bold text-neutral-400">Uitvoerdatum onderhoud</label>
          <input type="date" id="input-complete-event-date" class="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2 py-1.5 text-white font-mono text-xs focus:outline-none focus:border-orange-500">
        </div>
      </div>

      <div class="flex items-center justify-end gap-2 pt-2 border-t border-neutral-800">
        <button type="button" id="btn-cancel-complete-rem" class="px-3 py-1.5 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-300 font-bold cursor-pointer">Annuleren</button>
        <button type="button" id="btn-confirm-complete-rem" class="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer">Bevestigen</button>
      </div>
    </div>
  </div>

  <!-- Machine Passport Preview Modal -->
  <div id="modal-passport" class="hidden fixed inset-0 bg-black/85 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
    <div class="bg-neutral-900 border border-neutral-800 rounded-2xl max-w-2xl w-full p-4 sm:p-6 space-y-4 shadow-2xl my-auto text-xs relative max-h-[95vh] overflow-y-auto">
      <div class="flex items-center justify-between border-b border-neutral-800 pb-3">
        <h3 class="text-lg font-bold text-white flex items-center gap-2">
          <span>📄 STIHL Machinepaspoort</span>
        </h3>
        <button id="btn-close-passport" class="text-neutral-400 hover:text-white text-lg font-bold p-1 cursor-pointer">✕</button>
      </div>
      <div id="passport-preview-container" class="py-2"></div>
      <div id="passport-share-result" class="hidden p-3 rounded-xl bg-emerald-950/40 border border-emerald-500/30 space-y-1.5 text-xs">
        <span class="font-bold text-emerald-300 block">Deelbare paspoortlink actief (serienummer afgeschermd):</span>
        <div class="flex flex-wrap items-center gap-2">
          <a id="passport-share-link" href="#" target="_blank" rel="noopener noreferrer" class="font-mono text-orange-300 underline break-all"></a>
          <button id="btn-copy-share-link" type="button" class="px-2.5 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-white font-bold cursor-pointer">Kopieer</button>
        </div>
      </div>
      <label for="check-show-serial-export" class="flex items-center gap-2 text-2xs text-neutral-300 cursor-pointer">
        <input type="checkbox" id="check-show-serial-export" class="w-4 h-4 rounded border-neutral-700 bg-neutral-950 text-orange-600 focus:ring-orange-500">
        <span>Serienummer tonen op gedeelde afbeelding (standaard afgeschermd)</span>
      </label>
      <div class="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-neutral-800">
        <div class="flex flex-wrap items-center gap-2">
          <button id="btn-share-passport" type="button" class="bg-orange-600 hover:bg-orange-500 text-white font-bold px-3 py-2 rounded-xl transition cursor-pointer text-xs flex items-center gap-1.5">
            <span>🔗 Maak deelbare link + QR</span>
          </button>
          <button id="btn-print-passport" type="button" class="bg-neutral-800 hover:bg-neutral-700 text-neutral-200 font-bold px-3 py-2 rounded-xl transition cursor-pointer text-xs flex items-center gap-1.5">
            <span>🖨️ Afdrukken</span>
          </button>
          <button id="btn-download-passport" type="button" class="bg-neutral-800 hover:bg-neutral-700 text-neutral-200 font-bold px-3 py-2 rounded-xl transition cursor-pointer text-xs flex items-center gap-1.5">
            <span>💾 Afbeelding downloaden</span>
          </button>
          <button id="btn-download-passport-pdf" type="button" class="bg-neutral-800 hover:bg-neutral-700 text-neutral-200 font-bold px-3 py-2 rounded-xl transition cursor-pointer text-xs flex items-center gap-1.5">
            <span>📄 PDF downloaden</span>
          </button>
        </div>
        <button id="btn-close-passport-bottom" type="button" class="px-4 py-2 bg-neutral-800 hover:bg-neutral-700 text-white font-bold rounded-xl cursor-pointer">
          Sluiten
        </button>
      </div>
    </div>
  </div>

  <!-- Model-First Machine Passport (no serial, no dossier required) -->
  <div id="modal-model-passport" class="hidden fixed inset-0 bg-black/85 backdrop-blur-sm z-[90] flex items-center justify-center p-3 sm:p-4 overflow-y-auto" style="z-index: 90;">
    <div class="bg-neutral-900 border border-neutral-800 rounded-2xl max-w-2xl w-full p-4 sm:p-6 space-y-4 shadow-2xl my-auto text-xs relative max-h-[95vh] overflow-y-auto" data-model-passport-modal="true">
      <div class="sticky top-0 z-10 bg-neutral-900 flex items-start justify-between border-b border-neutral-800 pb-3 gap-3">
        <div class="space-y-0.5">
          <h3 class="text-lg font-bold text-white flex items-center gap-2">
            <span>📄 STIHL Machinepaspoort</span>
          </h3>
          <p class="text-2xs text-neutral-400">Gemaakt op basis van het model. Serienummer, bouwjaar en aankoopjaar zijn niet verplicht.</p>
        </div>
        <button id="btn-close-model-passport" type="button" class="text-neutral-400 hover:text-white text-lg font-bold p-1 cursor-pointer">✕</button>
      </div>

      <div id="model-passport-status" class="hidden p-3 rounded-xl text-2xs font-semibold"></div>
      <div id="model-passport-preview" class="py-1" data-model-passport-preview="true"></div>

      <details id="model-passport-extra" class="bg-neutral-950/70 border border-neutral-800 rounded-xl p-3 space-y-2">
        <summary class="cursor-pointer font-bold text-neutral-200 text-xs">Aanvullende gegevens (optioneel)</summary>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
          <div>
            <label for="mp-variant" class="block font-bold text-neutral-300 mb-1">Uitvoering / suffix</label>
            <input type="text" id="mp-variant" maxlength="80" placeholder="bv. C-BE" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-3 py-2 text-white placeholder-neutral-500 focus:outline-none focus:border-orange-500">
          </div>
          <div>
            <label for="mp-serial" class="block font-bold text-neutral-300 mb-1">Serienummer</label>
            <input type="text" id="mp-serial" maxlength="30" placeholder="bv. 184592301" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-3 py-2 text-white font-mono placeholder-neutral-500 focus:outline-none focus:border-orange-500">
          </div>
          <div>
            <label for="mp-build-year" class="block font-bold text-neutral-300 mb-1">Bouwjaar (eigen opgave)</label>
            <input type="number" id="mp-build-year" min="1900" max="2026" inputmode="numeric" placeholder="bv. 2016" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-3 py-2 text-white font-mono placeholder-neutral-500 focus:outline-none focus:border-orange-500">
          </div>
          <div>
            <label for="mp-purchase-year" class="block font-bold text-neutral-300 mb-1">Aankoopjaar</label>
            <input type="number" id="mp-purchase-year" min="1900" max="2026" inputmode="numeric" placeholder="bv. 2019" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-3 py-2 text-white font-mono placeholder-neutral-500 focus:outline-none focus:border-orange-500">
          </div>
        </div>
        <div class="flex items-center justify-end pt-1">
          <button type="button" id="btn-mp-update" class="px-3.5 py-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 font-bold cursor-pointer">Paspoort bijwerken</button>
        </div>
      </details>

      <div id="model-passport-error" class="hidden p-3 rounded-xl bg-red-950/50 border border-red-800/80 text-red-300 text-xs font-semibold"></div>

      <div class="sticky bottom-0 z-10 bg-neutral-900 flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-neutral-800">
        <div class="flex flex-wrap items-center gap-2">
          <button id="btn-mp-download" type="button" class="bg-neutral-800 hover:bg-neutral-700 text-neutral-200 font-bold px-3 py-2 rounded-xl text-xs cursor-pointer">💾 PNG downloaden</button>
          <button id="btn-mp-download-pdf" type="button" class="bg-neutral-800 hover:bg-neutral-700 text-neutral-200 font-bold px-3 py-2 rounded-xl text-xs cursor-pointer">📄 PDF downloaden</button>
          <a id="btn-mp-parts-link" href="#" class="hidden bg-neutral-800 hover:bg-neutral-700 text-orange-300 border border-orange-500/40 font-bold px-3 py-2 rounded-xl text-xs no-underline inline-flex items-center gap-1">🔧 Onderdelen</a>
          <button id="btn-mp-save" type="button" class="bg-orange-600 hover:bg-orange-500 text-white font-bold px-3 py-2 rounded-xl text-xs cursor-pointer">➕ Voeg toe aan Mijn Machines</button>
        </div>
        <button id="btn-mp-close-bottom" type="button" class="px-4 py-2 bg-neutral-800 hover:bg-neutral-700 text-white font-bold rounded-xl cursor-pointer">Sluiten</button>
      </div>
    </div>
  </div>

  <!-- Enrich Serial Modal -->
  <div id="modal-enrich-serial" class="hidden fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
    <div class="bg-neutral-900 border border-neutral-800 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl relative text-xs">
      <div class="flex items-center justify-between border-b border-neutral-800 pb-3">
        <h3 class="text-base font-bold text-white flex items-center gap-2">
          <span>🔢 Serienummer toevoegen</span>
        </h3>
        <button id="btn-close-enrich-serial" class="text-neutral-400 hover:text-white text-lg font-bold p-1 cursor-pointer">✕</button>
      </div>
      <p id="enrich-serial-target-text" class="text-neutral-300 font-medium"></p>
      <form id="form-enrich-serial" class="space-y-3">
        <div>
          <label for="input-enrich-serial-val" class="block font-bold text-neutral-300 mb-1">Serienummer (9 cijfers)</label>
          <input type="text" id="input-enrich-serial-val" maxlength="30" placeholder="bv. 163118080" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-3 py-2.5 text-white font-mono placeholder-neutral-500 focus:outline-none focus:border-orange-500" required>
          <span class="block text-3xs text-neutral-400 mt-1">Wordt geverifieerd tegen officiële fabrieks- en serienummerbronnen.</span>
        </div>
        <div id="enrich-serial-error" class="hidden p-3 rounded-xl bg-red-950/50 border border-red-800/80 text-red-300 text-xs font-semibold"></div>
        <div class="flex items-center justify-end gap-2.5 pt-2 border-t border-neutral-800">
          <button type="button" id="btn-cancel-enrich-serial" class="px-4 py-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-300 font-bold cursor-pointer">Annuleren</button>
          <button type="submit" class="px-5 py-2 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold cursor-pointer shadow-md">Serienummer koppelen</button>
        </div>
      </form>
    </div>
  </div>

  <!-- Identity Conflict Modal -->
  <div id="modal-conflict" class="hidden fixed inset-0 bg-black/85 backdrop-blur-sm z-50 flex items-center justify-center p-4">
    <div class="bg-neutral-900 border border-red-500/50 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl relative text-xs">
      <div class="flex items-center justify-between border-b border-neutral-800 pb-3">
        <h3 class="text-base font-bold text-white flex items-center gap-2">
          <span class="text-red-400 text-lg">⚠️</span>
          <span>Serienummer Contradictie Gedetecteerd</span>
        </h3>
        <button id="btn-close-conflict" class="text-neutral-400 hover:text-white text-lg font-bold p-1 cursor-pointer">✕</button>
      </div>
      <div class="bg-red-950/30 border border-red-800/40 p-3.5 rounded-xl space-y-2 text-neutral-300 leading-relaxed">
        <p>
          Het opgegeven serienummer <strong id="conflict-serial-display" class="font-mono text-white"></strong> is via officiële fabrieksdata geverifieerd als:
        </p>
        <p class="text-sm font-black text-orange-400" id="conflict-official-display"></p>
        <p class="text-2xs text-neutral-400">
          Dit verschilt van uw huidige opgeslagen model: <strong id="conflict-stored-display" class="text-white"></strong>. Er is géén automatische overschrijving uitgevoerd.
        </p>
      </div>
      <p class="text-neutral-300 text-2xs font-semibold">Wat wilt u doen?</p>
      <div class="flex flex-col sm:flex-row gap-2 pt-2 border-t border-neutral-800">
        <button type="button" id="btn-conflict-switch" class="flex-1 bg-orange-600 hover:bg-orange-500 text-white font-bold py-2.5 px-3 rounded-xl transition cursor-pointer text-center">
          Model bijwerken naar <span id="conflict-btn-switch-label"></span>
        </button>
        <button type="button" id="btn-conflict-keep" class="flex-1 bg-neutral-800 hover:bg-neutral-700 text-neutral-300 font-bold py-2.5 px-3 rounded-xl transition cursor-pointer text-center">
          Huidig model behouden
        </button>
      </div>
    </div>
  </div>

  ${footerHtml || `<!-- Footer with Legal Disclaimer -->
  <footer class="border-t border-gray-800 bg-gray-950 py-8 text-center text-xs text-gray-500 mt-12">
    <div class="max-w-6xl mx-auto px-4 space-y-3">
      <p class="font-medium text-gray-400">STIHL Machine & Serienummer Decoder Tool</p>
      <p class="max-w-3xl mx-auto text-gray-500 text-2xs leading-relaxed">
        <strong>Disclaimer:</strong> STIHLDecoder.nl is een onafhankelijk informatief hulpmiddel voor reparateurs en verzamelaars. Deze site is niet gelieerd aan, gesponsord door of goedgekeurd door ANDREAS STIHL AG & Co. KG.
      </p>
    </div>
  </footer>`}

  <!-- STIHL Data Injection for Client Validation -->
  <script>
    window.__STIHL_PASSPORT_LOCALE__ = '${passportLocale}';
    window.__STIHL_DB__ = {
      official_serial_anchors: ${JSON.stringify(database?.official_serial_anchors || {})},
      factory_codes: ${JSON.stringify(database?.factory_codes || {})}
    };
  </script>

  <!-- Wave 8: Service Kit Intelligence injection (alleen bestaande registry- en aanbiedingsdata) -->
  <script type="application/json" id="service-kit-data">${serviceKitMapJson}</script>

  <!-- Machine Dossier Hub Client Logic (Browser-Safe, Zero Third-Party JS) -->
  <script type="module">
    import {
      loadDossiers,
      saveDossier,
      deleteDossier,
      createDossierObject,
      updateDossierUserData,
      addDossierNote,
      addMaintenanceEvent,
      deleteMaintenanceEvent,
      addReminder,
      deleteReminder,
      completeReminder,
      generateReminderIcs,
      exportDossierBackup,
      importDossierBackup,
      evaluateReminderState,
      isWithinSoonWindow,
      calculateEffectiveLastServiceDate,
      getLocalTodayString,
      setSafeText,
      IDENTITY_STATUSES,
      IDENTITY_SOURCES,
      REMINDER_STATES,
      hydrateDossierEvidence,
      enrichDossierWithSerial,
      resolveDossierConflict,
      updateDossierFields,
      getBuildYearWarnings
    } from '/src/components/MachineDossierManager.js';
    import {
      renderStihlPassportHtml,
      downloadStihlPassportImage,
      downloadStihlPassportPdf
    } from '/src/components/StihlPassportGenerator.js';
    import { resolveMachineClassification } from '/src/driveClassification.js';
    import { findPrimaryVariantSupplement } from '/src/TechnicalFieldResolver.js';

    const PASSPORT_LOCALE = '${passportLocale}';
    const IS_GERMAN_LOCALE = ${isGermanLocale ? 'true' : 'false'};
    const maxCalendarYear = new Date().getFullYear();
    const formBuildYearInput = document.getElementById('input-build-year');
    const formPurchaseYearInput = document.getElementById('input-purchase-year');
    if (formBuildYearInput) formBuildYearInput.max = String(maxCalendarYear);
    if (formPurchaseYearInput) formPurchaseYearInput.max = String(maxCalendarYear);

    function showYearWarnings(warnings, containerId) {
      const container = document.getElementById(containerId);
      if (!container) return;
      if (!warnings || warnings.length === 0) {
        container.classList.add('hidden');
        container.replaceChildren();
        return;
      }
      container.replaceChildren();
      for (const warning of warnings) {
        const line = document.createElement('span');
        line.className = 'block';
        line.textContent = '⚠️ ' + warning;
        container.appendChild(line);
      }
      container.classList.remove('hidden');
    }

    function getFormYearWarnings() {
      const buildRaw = formBuildYearInput ? formBuildYearInput.value : '';
      const purchaseRaw = formPurchaseYearInput ? formPurchaseYearInput.value : '';
      const warnings = getBuildYearWarnings({
        owner_declared_year: buildRaw,
        purchase_year: purchaseRaw
      });
      const buildNum = Number(buildRaw);
      if (buildRaw && buildNum > maxCalendarYear) {
        warnings.unshift('Bouwjaar kan niet in de toekomst liggen (maximaal ' + maxCalendarYear + ').');
      }
      return warnings;
    }

    function renderYearWarnings(d) {
      showYearWarnings(getBuildYearWarnings({
        owner_declared_year: d.machine.owner_declared_year,
        purchase_year: d.machine.purchase_year,
        verified_build_year: d.machine.verified_build_year,
        production_period_start: d.machine.production_period_start,
        production_period_end: d.machine.production_period_end
      }), 'detail-year-warning');
    }

    let activeDossierId = null;
    let currentFilter = 'all'; // 'all' | 'soon' | 'overdue'
    let pendingCompleteReminderId = null;
    let pendingUploadedPhotos = [];
    const hydratedEvidenceByDossier = new Map();
${!isGermanLocale ? '    const stopHelingCheckedInSession = new Set();' : ''}

    function buildTransientPassportInput(dossier, ev = null) {
      const variantName = dossier?.identity?.variant || dossier?.identity?.model_name;
      const baseName = dossier?.identity?.model_name;
      const supplement = findPrimaryVariantSupplement(variantName, baseName, dossier?.machine?.serial_number || null);
      const cachedSpecs = ev?.technicalSpecs || {};
      const mergedSpecs = supplement
        ? { ...cachedSpecs, ...supplement.fields }
        : cachedSpecs;
      const driveCls = (ev?.driveClassification && ev.driveClassification.drive_type && ev.driveClassification.drive_type !== 'UNKNOWN')
        ? ev.driveClassification
        : resolveMachineClassification({
            identityStatus: dossier?.identity?.identity_status || 'USER_CONFIRMED_MODEL',
            resolvedModel: baseName,
            modelKey: variantName || baseName,
            category: dossier?.identity?.category
          });
      return {
        ...dossier,
        seriesCode: supplement?.series_code || ev?.seriesCode || dossier?.identity?.series_code || null,
        driveClassification: driveCls,
        technicalSpecs: mergedSpecs,
        publicEvidenceFields: ev?.publicEvidenceFields || {},
        publicEvidenceFacts: ev?.publicEvidenceFacts || [],
        publicEvidenceSummary: ev?.publicEvidenceSummary || null,
        stopHelingCheckedByUser: ${!isGermanLocale ? 'stopHelingCheckedInSession.has(dossier?.dossier_id)' : 'false'}
      };
    }

${!isGermanLocale ? `    function bindPassportModalStopHeling(container, dossierId) {
      if (!container) return;
      const copyBtn = container.querySelector('[data-passport-copy-serial]');
      if (copyBtn) {
        copyBtn.onclick = async () => {
          const clean = String(copyBtn.getAttribute('data-passport-copy-serial') || '').replace(/[^A-Z0-9]/gi, '');
          if (!clean) return;
          try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
              await navigator.clipboard.writeText(clean);
            }
            const orig = copyBtn.textContent;
            copyBtn.textContent = 'Serienummer gekopieerd ✓';
            setTimeout(() => { copyBtn.textContent = orig || 'Kopieer serienummer'; }, 2000);
          } catch {}
        };
      }
      const stopLink = container.querySelector('[data-passport-stopheling-link]');
      if (stopLink) {
        if (stopHelingCheckedInSession.has(dossierId)) {
          stopLink.textContent = 'Opnieuw controleren ↗';
        }
        stopLink.onclick = () => {
          stopHelingCheckedInSession.add(dossierId);
          stopLink.textContent = 'Opnieuw controleren ↗';
        };
      }
    }` : ''}

    function renderPhotoStrip() {
      const strip = document.getElementById('photo-preview-strip');
      if (!strip) return;
      strip.replaceChildren();
      pendingUploadedPhotos.forEach((src, idx) => {
        const wrap = document.createElement('div');
        wrap.className = 'relative w-16 h-16 rounded-lg overflow-hidden border border-neutral-700';
        const img = document.createElement('img');
        img.src = src;
        img.className = 'w-full h-full object-cover';
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.textContent = '✕';
        rm.className = 'absolute top-0 right-0 bg-black/75 text-white text-[10px] px-1 cursor-pointer';
        rm.onclick = () => {
          pendingUploadedPhotos.splice(idx, 1);
          renderPhotoStrip();
        };
        wrap.appendChild(img);
        wrap.appendChild(rm);
        strip.appendChild(wrap);
      });
    }

    function compressImageStripExif(file) {
      return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            const maxDim = 720;
            const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(img.width * scale));
            canvas.height = Math.max(1, Math.round(img.height * scale));
            const ctx = canvas.getContext('2d');
            if (!ctx) { resolve(null); return; }
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            resolve(canvas.toDataURL('image/jpeg', 0.8));
          };
          img.onerror = () => resolve(null);
          img.src = reader.result;
        };
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(file);
      });
    }

    function getDossierMetrics(dossiers) {
      const todayStr = getLocalTodayString();
      let totalReminders = 0;
      let soonCount = 0;
      let overdueCount = 0;

      for (const d of dossiers) {
        const reminders = (d.maintenance && Array.isArray(d.maintenance.reminders)) ? d.maintenance.reminders : [];
        for (const rem of reminders) {
          if (!rem.completed) {
            totalReminders++;
            const state = evaluateReminderState(rem, todayStr);
            if (state === REMINDER_STATES.VERLOPEN) {
              overdueCount++;
            } else if (isWithinSoonWindow(rem.due_date, todayStr)) {
              soonCount++;
            }
          }
        }
      }

      return {
        machineCount: dossiers.length,
        totalReminders,
        soonCount,
        overdueCount
      };
    }

    function renderDossierList() {
      const dossiers = loadDossiers();
      const grid = document.getElementById('dossier-grid');
      const empty = document.getElementById('dossier-empty');
      const badge = document.getElementById('dossier-count-badge');
      const todayStr = getLocalTodayString();

      // Compute metrics
      const metrics = getDossierMetrics(dossiers);
      document.getElementById('metric-machines-count').textContent = String(metrics.machineCount);
      document.getElementById('metric-reminders-count').textContent = String(metrics.totalReminders);
      document.getElementById('metric-soon-count').textContent = String(metrics.soonCount);
      document.getElementById('metric-overdue-count').textContent = String(metrics.overdueCount);

      document.getElementById('filter-count-all').textContent = String(metrics.machineCount);
      document.getElementById('filter-count-soon').textContent = String(metrics.soonCount);
      document.getElementById('filter-count-overdue').textContent = String(metrics.overdueCount);

      badge.textContent = String(dossiers.length);
      grid.replaceChildren();

      // Filter dossiers
      let filteredDossiers = dossiers;
      if (currentFilter === 'soon') {
        filteredDossiers = dossiers.filter((d) => {
          const rems = (d.maintenance && Array.isArray(d.maintenance.reminders)) ? d.maintenance.reminders : [];
          return rems.some((r) => !r.completed && isWithinSoonWindow(r.due_date, todayStr));
        });
      } else if (currentFilter === 'overdue') {
        filteredDossiers = dossiers.filter((d) => {
          const rems = (d.maintenance && Array.isArray(d.maintenance.reminders)) ? d.maintenance.reminders : [];
          return rems.some((r) => !r.completed && evaluateReminderState(r, todayStr) === REMINDER_STATES.VERLOPEN);
        });
      }

      if (filteredDossiers.length === 0) {
        grid.classList.add('hidden');
        empty.classList.remove('hidden');
        if (dossiers.length > 0) {
          document.getElementById('empty-title').textContent = 'Geen machines in dit filter';
          document.getElementById('empty-desc').textContent = 'Er zijn momenteel geen machines die voldoen aan het geselecteerde onderhoudsfilter.';
        } else {
          document.getElementById('empty-title').textContent = 'Nog geen machines opgeslagen';
          document.getElementById('empty-desc').textContent = 'Kies je model en maak direct een gratis machinepaspoort. Een serienummer is niet verplicht en je gegevens blijven op dit apparaat.';
        }
        return;
      }

      grid.classList.remove('hidden');
      empty.classList.add('hidden');

      for (const d of filteredDossiers) {
        const card = document.createElement('article');
        card.className = 'bg-neutral-900 border border-neutral-800 hover:border-orange-500/50 p-4 sm:p-5 rounded-2xl space-y-3 transition shadow-lg flex flex-col justify-between';

        const topDiv = document.createElement('div');
        topDiv.className = 'space-y-1.5';

        const tagRow = document.createElement('div');
        tagRow.className = 'flex items-center justify-between text-2xs';

        const catSpan = document.createElement('span');
        catSpan.className = 'font-mono uppercase font-bold text-neutral-400 bg-neutral-950 px-2 py-0.5 rounded';
        setSafeText(catSpan, d.identity.category);

        const statusSpan = document.createElement('span');
        statusSpan.className = 'font-bold text-orange-400';
        statusSpan.textContent = d.identity.identity_status === IDENTITY_STATUSES.EXACT_MODEL_IDENTIFIED
          ? '✓ Exact model'
          : (d.identity.identity_status === IDENTITY_STATUSES.MODEL_CONFIRMED
            ? 'Model geselecteerd'
            : '✓ Door gebruiker bevestigd');

        tagRow.appendChild(catSpan);
        tagRow.appendChild(statusSpan);

        const title = document.createElement('h3');
        title.className = 'text-xl font-black text-white tracking-tight';
        title.textContent = 'STIHL ' + d.identity.model_name;

        const nicknameP = document.createElement('p');
        nicknameP.className = 'text-xs text-orange-300 font-bold';
        if (d.machine && d.machine.nickname) {
          setSafeText(nicknameP, '„' + d.machine.nickname + '”');
        }

        const metaDiv = document.createElement('div');
        metaDiv.className = 'text-2xs text-neutral-400 space-y-0.5 pt-1';

        const serialP = document.createElement('p');
        serialP.className = 'font-mono';
        if (d.machine && d.machine.serial_number) {
          serialP.textContent = 'Serienummer: ' + d.machine.serial_number + ' (opgegeven)';
        } else {
          serialP.textContent = 'Serienummer: Nog niet toegevoegd';
        }

        const driveP = document.createElement('p');
        const listDrive = resolveMachineClassification({
          identityStatus: d.identity.identity_status || 'USER_CONFIRMED_MODEL',
          resolvedModel: d.identity.model_name,
          modelKey: d.identity.variant || d.identity.model_name,
          category: d.identity.category
        });
        driveP.textContent = 'Aandrijving: ' + (listDrive?.display_label || 'Niet vastgesteld');

        const effectiveDate = calculateEffectiveLastServiceDate(d);
        const serviceP = document.createElement('p');
        serviceP.textContent = 'Laatste onderhoud: ' + (effectiveDate || 'Nog geen');

        const activeReminders = (d.maintenance && Array.isArray(d.maintenance.reminders))
          ? d.maintenance.reminders.filter((r) => !r.completed)
          : [];
        const remP = document.createElement('p');
        remP.textContent = 'Gepland onderhoud: ' + activeReminders.length;

        metaDiv.appendChild(driveP);
        metaDiv.appendChild(serialP);
        metaDiv.appendChild(serviceP);
        metaDiv.appendChild(remP);

        topDiv.appendChild(tagRow);
        topDiv.appendChild(title);
        if (d.machine && d.machine.nickname) topDiv.appendChild(nicknameP);
        topDiv.appendChild(metaDiv);

        const actionsDiv = document.createElement('div');
        actionsDiv.className = 'pt-2 border-t border-neutral-800/80 flex flex-wrap items-center gap-1.5';

        const passportBtn = document.createElement('button');
        passportBtn.type = 'button';
        passportBtn.className = 'flex-none bg-orange-600/20 hover:bg-orange-600 text-orange-400 hover:text-white border border-orange-500/30 text-2xs font-bold py-2 px-2.5 rounded-xl transition cursor-pointer text-center whitespace-nowrap';
        passportBtn.textContent = '📄 Paspoort bekijken';
        passportBtn.onclick = () => openPassportModal(d.dossier_id);
        actionsDiv.appendChild(passportBtn);

        if (!d.machine || !d.machine.serial_number) {
          const enrichBtn = document.createElement('button');
          enrichBtn.type = 'button';
          enrichBtn.className = 'bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 text-2xs font-bold py-2 px-2.5 rounded-xl transition cursor-pointer text-center whitespace-nowrap';
          enrichBtn.textContent = '➕ Serienummer toevoegen';
          enrichBtn.onclick = () => openEnrichSerialModal(d.dossier_id);
          actionsDiv.appendChild(enrichBtn);
        }

        const maintBtn = document.createElement('button');
        maintBtn.type = 'button';
        maintBtn.className = 'bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 text-2xs font-bold py-2 px-2.5 rounded-xl transition cursor-pointer text-center whitespace-nowrap';
        maintBtn.textContent = '🛠️ Onderhoud';
        maintBtn.onclick = () => {
          openDossierDetail(d.dossier_id);
          setTimeout(() => {
            document.getElementById('form-add-event')?.scrollIntoView({ behavior: 'smooth' });
          }, 100);
        };
        actionsDiv.appendChild(maintBtn);

        const partsHref = buildModelPartsHref(d.identity?.model_slug, d.identity?.category_slug || null);
        if (partsHref) {
          const partsLink = document.createElement('a');
          partsLink.href = partsHref;
          partsLink.className = 'bg-neutral-800 hover:bg-neutral-700 text-orange-300 border border-orange-500/30 text-2xs font-bold py-2 px-2.5 rounded-xl transition text-center whitespace-nowrap no-underline';
          partsLink.textContent = '🔧 Onderdelen';
          actionsDiv.appendChild(partsLink);
        }

${!isGermanLocale ? `        if (!IS_GERMAN_LOCALE) {
          const stopHelingLink = document.createElement('a');
          stopHelingLink.href = 'https://www.stopheling.nl/';
          stopHelingLink.target = '_blank';
          stopHelingLink.rel = 'noopener noreferrer';
          stopHelingLink.className = 'bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/40 text-2xs font-bold py-2 px-2.5 rounded-xl transition cursor-pointer text-center whitespace-nowrap no-underline';
          stopHelingLink.textContent = stopHelingCheckedInSession.has(d.dossier_id)
            ? 'Opnieuw controleren ↗'
            : 'Controleer nu via StopHeling ↗';
          stopHelingLink.onclick = () => {
            stopHelingCheckedInSession.add(d.dossier_id);
            stopHelingLink.textContent = 'Opnieuw controleren ↗';
          };
          actionsDiv.appendChild(stopHelingLink);
        }` : ''}

        if (d.machine && d.machine.serial_number) {
          const copySnBtn = document.createElement('button');
          copySnBtn.type = 'button';
          copySnBtn.className = 'bg-neutral-800 hover:bg-neutral-700 text-neutral-300 border border-neutral-700 text-2xs font-bold py-2 px-2.5 rounded-xl transition cursor-pointer whitespace-nowrap';
          copySnBtn.textContent = 'Kopieer SN';
          copySnBtn.onclick = async () => {
            const cleanSn = String(d.machine.serial_number).replace(/[^A-Z0-9]/gi, '');
            try {
              if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(cleanSn);
              }
              copySnBtn.textContent = 'SN gekopieerd ✓';
              setTimeout(() => { copySnBtn.textContent = 'Kopieer SN'; }, 1800);
            } catch {}
          };
          actionsDiv.appendChild(copySnBtn);
        }

        const viewBtn = document.createElement('button');
        viewBtn.type = 'button';
        viewBtn.className = 'text-neutral-400 hover:text-white text-2xs font-medium py-2 px-2 transition cursor-pointer';
        viewBtn.textContent = 'Dossier →';
        viewBtn.onclick = () => openDossierDetail(d.dossier_id);
        actionsDiv.appendChild(viewBtn);

        card.appendChild(topDiv);
        card.appendChild(actionsDiv);
        grid.appendChild(card);
      }
    }

    function renderEventsList(dossier) {
      const list = document.getElementById('detail-events-list');
      list.replaceChildren();

      const events = (dossier.maintenance && Array.isArray(dossier.maintenance.events)) ? dossier.maintenance.events : [];
      if (events.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'text-neutral-500 text-2xs py-2 italic text-center';
        empty.textContent = 'Nog geen onderhoud vastgelegd.';
        list.appendChild(empty);
        return;
      }

      for (const ev of events) {
        const item = document.createElement('div');
        item.className = 'bg-neutral-950 p-2.5 rounded-lg border border-neutral-800 flex items-start justify-between gap-2';

        const textDiv = document.createElement('div');
        textDiv.className = 'space-y-0.5 flex-1';

        const metaRow = document.createElement('div');
        metaRow.className = 'flex items-center gap-2 text-3xs';

        const dSpan = document.createElement('span');
        dSpan.className = 'font-mono text-neutral-400 font-bold';
        dSpan.textContent = ev.date;

        const typeBadge = document.createElement('span');
        typeBadge.className = 'px-1.5 py-0.2 rounded bg-neutral-800 text-neutral-300 font-mono';
        typeBadge.textContent = ev.type || 'GENERAL_SERVICE';

        metaRow.appendChild(dSpan);
        metaRow.appendChild(typeBadge);

        const labelP = document.createElement('p');
        labelP.className = 'text-xs text-white font-bold';
        setSafeText(labelP, ev.label);

        textDiv.appendChild(metaRow);
        textDiv.appendChild(labelP);

        if (ev.note) {
          const noteP = document.createElement('p');
          noteP.className = 'text-2xs text-neutral-400';
          setSafeText(noteP, ev.note);
          textDiv.appendChild(noteP);
        }

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'text-neutral-500 hover:text-red-400 text-xs p-1 cursor-pointer';
        delBtn.textContent = '🗑️';
        delBtn.onclick = () => {
          deleteMaintenanceEvent(dossier.dossier_id, ev.id);
          const updated = loadDossiers().find((item) => item.dossier_id === dossier.dossier_id);
          if (updated) {
            renderEventsList(updated);
            setSafeText(document.getElementById('detail-effective-service-text'), calculateEffectiveLastServiceDate(updated) || 'Nog geen');
            renderDossierList();
          }
        };

        item.appendChild(textDiv);
        item.appendChild(delBtn);
        list.appendChild(item);
      }
    }

    function renderRemindersList(dossier) {
      const list = document.getElementById('detail-reminders-list');
      list.replaceChildren();

      const reminders = (dossier.maintenance && Array.isArray(dossier.maintenance.reminders)) ? dossier.maintenance.reminders : [];
      if (reminders.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'text-neutral-500 text-2xs py-2 italic text-center';
        empty.textContent = 'Geen onderhoud gepland.';
        list.appendChild(empty);
        return;
      }

      const todayStr = getLocalTodayString();

      for (const rem of reminders) {
        const state = evaluateReminderState(rem, todayStr);
        const item = document.createElement('div');
        item.className = 'bg-neutral-950 p-2.5 rounded-lg border border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2';

        const textDiv = document.createElement('div');
        textDiv.className = 'space-y-0.5 flex-1';

        const metaRow = document.createElement('div');
        metaRow.className = 'flex items-center gap-2 text-3xs';

        const stateBadge = document.createElement('span');
        if (state === REMINDER_STATES.AFGEROND) {
          stateBadge.className = 'px-1.5 py-0.5 rounded font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30';
          stateBadge.textContent = '✓ Afgerond';
        } else if (state === REMINDER_STATES.VERLOPEN) {
          stateBadge.className = 'px-1.5 py-0.5 rounded font-bold bg-red-500/20 text-red-400 border border-red-500/30';
          stateBadge.textContent = '⚠ Verlopen';
        } else if (state === REMINDER_STATES.VANDAAG) {
          stateBadge.className = 'px-1.5 py-0.5 rounded font-bold bg-amber-500/20 text-amber-400 border border-amber-500/30';
          stateBadge.textContent = '● Vandaag';
        } else {
          stateBadge.className = 'px-1.5 py-0.5 rounded font-bold bg-blue-500/20 text-blue-400 border border-blue-500/30';
          stateBadge.textContent = 'Gepland';
        }

        const dSpan = document.createElement('span');
        dSpan.className = 'font-mono text-neutral-400';
        dSpan.textContent = rem.due_date;

        metaRow.appendChild(stateBadge);
        metaRow.appendChild(dSpan);

        const labelP = document.createElement('p');
        labelP.className = 'text-xs text-white font-bold';
        setSafeText(labelP, rem.label);

        textDiv.appendChild(metaRow);
        textDiv.appendChild(labelP);

        if (rem.note) {
          const noteP = document.createElement('p');
          noteP.className = 'text-2xs text-neutral-400';
          setSafeText(noteP, rem.note);
          textDiv.appendChild(noteP);
        }

        const actionsDiv = document.createElement('div');
        actionsDiv.className = 'flex items-center gap-1.5 self-end sm:self-center';

        if (!rem.completed) {
          const completeBtn = document.createElement('button');
          completeBtn.type = 'button';
          completeBtn.className = 'px-2 py-1 rounded bg-emerald-700/50 hover:bg-emerald-600 text-emerald-200 text-3xs font-bold cursor-pointer';
          completeBtn.textContent = '✓ Afronden';
          completeBtn.onclick = () => openCompleteReminderModal(rem);
          actionsDiv.appendChild(completeBtn);
        }

        const icsBtn = document.createElement('button');
        icsBtn.type = 'button';
        icsBtn.className = 'px-2 py-1 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-300 text-3xs font-bold cursor-pointer';
        icsBtn.textContent = '📅 .ics';
        icsBtn.onclick = () => {
          const icsContent = generateReminderIcs({
            modelName: dossier.identity.model_name,
            dueDate: rem.due_date,
            type: rem.type,
            label: rem.label
          });
          downloadTextFile(icsContent, 'onderhoud-stihl-' + dossier.identity.model_slug + '-' + rem.due_date + '.ics', 'text/calendar;charset=utf-8');
        };
        actionsDiv.appendChild(icsBtn);

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'text-neutral-500 hover:text-red-400 text-xs p-1 cursor-pointer';
        delBtn.textContent = '🗑️';
        delBtn.onclick = () => {
          deleteReminder(dossier.dossier_id, rem.id);
          const updated = loadDossiers().find((item) => item.dossier_id === dossier.dossier_id);
          if (updated) {
            renderRemindersList(updated);
            renderDossierList();
          }
        };
        actionsDiv.appendChild(delBtn);

        item.appendChild(textDiv);
        item.appendChild(actionsDiv);
        list.appendChild(item);
      }
    }

    function renderServiceKitOffers(parent, offers, kit, sectionContext) {
      if (!Array.isArray(offers) || offers.length === 0) return;
      const wrap = document.createElement('div');
      wrap.className = 'flex flex-wrap items-center gap-1.5';
      offers.forEach((offer, idx) => {
        if (!offer || !offer.url) return;
        const provider = String(offer.provider || 'amazon').toLowerCase();
        const providerLabel = provider === 'ebay' ? 'eBay' : 'Amazon';
        const marketplace = offer.marketplace || (provider === 'ebay' ? 'ebay.nl' : 'amazon.nl');
        const ctaText = offer.label || (sectionContext === 'service_kit_intelligence'
          ? 'Bekijk onderhoudsset op ' + providerLabel
          : 'Bekijk passend onderdeel op ' + providerLabel);
        const link = document.createElement('a');
        link.href = offer.url;
        link.target = '_blank';
        link.rel = 'sponsored nofollow noopener';
        link.className = 'px-2.5 py-1 rounded-lg bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/30 text-3xs font-bold inline-flex items-center gap-1 transition';
        link.textContent = ctaText + ' ↗';
        link.dataset.partNumber = kit.part_number || kit.part_number_display || '';
        link.dataset.provider = provider;
        link.dataset.marketplace = marketplace;
        link.dataset.offerPosition = String(idx + 1);
        link.dataset.sectionContext = sectionContext;
        link.dataset.linkType = 'DIRECT_OFFER';
        link.addEventListener('click', (event) => {
          if (typeof window.handleAffiliateClick === 'function') {
            window.handleAffiliateClick(link, event, {
              provider: provider,
              marketplace: marketplace,
              part_number: kit.part_number || '',
              model: kit.title || '',
              model_slug: kit.model_slug || '',
              offer_type: 'SERVICE_KIT',
              match_type: offer.match_type || 'SERVICE_KIT',
              link_type: 'DIRECT_OFFER',
              is_genuine_oem: Boolean(offer.is_genuine_oem),
              package_class: 'SERVICE_KIT',
              offer_position: idx + 1,
              section_context: sectionContext,
              wave_identifier: 'wave8',
              asin_if_known: offer.asin || '',
              product_verified: true
            });
          }
        });
        wrap.appendChild(link);
      });
      if (wrap.childNodes.length > 0) parent.appendChild(wrap);
    }

    function renderServiceKits(dossier) {
      const container = document.getElementById('detail-service-kits');
      if (!container) return;
      container.replaceChildren();
      let kitMap = {};
      try {
        kitMap = JSON.parse(document.getElementById('service-kit-data')?.textContent || '{}');
      } catch (err) {
        kitMap = {};
      }
      const slug = (dossier && dossier.identity && dossier.identity.model_slug) || null;
      const kits = (slug && Array.isArray(kitMap[slug])) ? kitMap[slug] : [];
      if (kits.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'text-neutral-500 py-1';
        empty.textContent = 'Voor dit model is geen officiële STIHL-onderhoudsset vastgelegd.';
        container.appendChild(empty);
        return;
      }
      kits.forEach((kit) => {
        const card = document.createElement('div');
        card.className = 'bg-neutral-950 p-3 rounded-xl border border-neutral-800 space-y-1.5';
        if (kit.part_number) card.dataset.completeServiceKit = kit.part_number;

        const head = document.createElement('div');
        head.className = 'flex flex-wrap items-center justify-between gap-2';
        const title = document.createElement('span');
        title.className = 'text-white font-bold';
        const kitLabel = kit.kit_number ? 'Service Kit ' + kit.kit_number : 'Onderhoudsset';
        title.textContent = kit.part_number_display ? kitLabel + ' · ' + kit.part_number_display : kitLabel;
        head.appendChild(title);
        const badge = document.createElement('span');
        badge.className = 'text-3xs font-mono text-neutral-400';
        badge.textContent = kit.offers && kit.offers.length > 0 ? 'Direct koopbaar' : 'Geen directe kooplink bekend';
        head.appendChild(badge);
        card.appendChild(head);

        if (kit.title) {
          const sub = document.createElement('p');
          sub.className = 'text-neutral-300 text-2xs leading-relaxed';
          sub.textContent = kit.title;
          card.appendChild(sub);
        }

        if (Array.isArray(kit.contents) && kit.contents.length) {
          const contents = document.createElement('p');
          contents.className = 'text-2xs text-neutral-400';
          contents.textContent = 'Inhoud: ' + kit.contents.join(', ');
          card.appendChild(contents);
        }

        if (Array.isArray(kit.revision_restrictions) && kit.revision_restrictions.length) {
          const restriction = document.createElement('p');
          restriction.className = 'text-2xs text-amber-300/90';
          restriction.textContent = 'Revisiebeperking: ' + kit.revision_restrictions.join(' ');
          card.appendChild(restriction);
        }

        const actions = document.createElement('div');
        actions.className = 'flex flex-wrap items-center gap-2 pt-0.5';
        renderServiceKitOffers(actions, kit.offers, { part_number: kit.part_number, part_number_display: kit.part_number_display, title: kit.title, model_slug: slug }, 'service_kit_intelligence');
        if (kit.official_source_url) {
          const official = document.createElement('a');
          official.href = kit.official_source_url;
          official.target = '_blank';
          official.rel = 'noopener noreferrer';
          official.className = 'text-orange-300 hover:text-orange-200 underline text-2xs font-bold';
          official.textContent = 'Officiële STIHL-bron ↗';
          actions.appendChild(official);
        }
        if (kit.part_number && kit.in_parts_catalog) {
          const partLink = document.createElement('a');
          partLink.href = (IS_GERMAN_LOCALE ? '/de/ersatzteil/' : '/onderdeelnummer/') + encodeURIComponent(kit.part_number) + '/';
          partLink.className = 'text-neutral-300 hover:text-orange-300 underline text-2xs font-bold';
          partLink.textContent = 'Onderdeelnummer ' + (kit.part_number_display || kit.part_number) + ' ↗';
          actions.appendChild(partLink);
        }
        if (actions.childNodes.length > 0) card.appendChild(actions);

        const looseOffers = (Array.isArray(kit.loose_parts) ? kit.loose_parts : []).filter((part) => Array.isArray(part.offers) && part.offers.length > 0);
        if (looseOffers.length > 0) {
          const looseTitle = document.createElement('p');
          looseTitle.className = 'text-3xs font-bold uppercase tracking-wider text-neutral-500 pt-1';
          looseTitle.textContent = 'Losse onderdelen uit deze set met directe kooplink';
          card.appendChild(looseTitle);
          looseOffers.forEach((part) => {
            const row = document.createElement('div');
            row.className = 'space-y-1';
            const label = document.createElement('span');
            label.className = 'text-2xs text-neutral-300';
            label.textContent = part.part_number + (part.part_name ? ' · ' + part.part_name : '');
            row.appendChild(label);
            renderServiceKitOffers(row, part.offers, { part_number: part.part_number, part_number_display: part.part_number, title: part.part_name, model_slug: slug }, 'service_kit_loose_part');
            card.appendChild(row);
          });
        }

        container.appendChild(card);
      });
    }

    function renderNotesList(dossier) {
      const list = document.getElementById('detail-notes-list');
      list.replaceChildren();

      const notes = (dossier.maintenance && Array.isArray(dossier.maintenance.notes)) ? dossier.maintenance.notes : [];
      if (notes.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'text-neutral-500 text-2xs py-1 italic text-center';
        empty.textContent = 'Nog geen notities geregistreerd.';
        list.appendChild(empty);
        return;
      }

      for (const note of notes) {
        const item = document.createElement('div');
        item.className = 'bg-neutral-950 p-2.5 rounded-lg border border-neutral-800 flex items-start justify-between gap-2';

        const textDiv = document.createElement('div');
        textDiv.className = 'space-y-0.5';

        const dSpan = document.createElement('span');
        dSpan.className = 'text-3xs font-mono text-neutral-500 block';
        dSpan.textContent = note.date;

        const p = document.createElement('p');
        p.className = 'text-xs text-neutral-200';
        setSafeText(p, note.text);

        textDiv.appendChild(dSpan);
        textDiv.appendChild(p);
        item.appendChild(textDiv);
        list.appendChild(item);
      }
    }

    function downloadTextFile(content, fileName, mimeType) {
      const blob = new Blob([content], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }

    function openCompleteReminderModal(rem) {
      pendingCompleteReminderId = rem.id;
      const modal = document.getElementById('modal-complete-rem');
      setSafeText(document.getElementById('complete-rem-label'), rem.label);
      document.getElementById('check-create-service-event').checked = false;
      document.getElementById('complete-event-date-wrap').classList.add('hidden');
      document.getElementById('input-complete-event-date').value = getLocalTodayString();
      modal.classList.remove('hidden');
    }

    let activePassportDossier = null;
    let targetEnrichDossierId = null;
    let activeConflictDossierId = null;

    function showShareBanner(shareUrl) {
      const box = document.getElementById('passport-share-result');
      const link = document.getElementById('passport-share-link');
      if (!box || !link) return;
      if (shareUrl) {
        const fullUrl = shareUrl.startsWith('http') ? shareUrl : (window.location.origin + shareUrl);
        link.href = shareUrl;
        link.textContent = fullUrl;
        box.classList.remove('hidden');
      } else {
        box.classList.add('hidden');
      }
    }

    function openPassportModal(dossierId) {
      const dossiers = loadDossiers();
      const d = dossiers.find((item) => item.dossier_id === dossierId);
      if (!d) return;
      const cachedEv = hydratedEvidenceByDossier.get(dossierId) || null;
      const transient = buildTransientPassportInput(d, cachedEv);
      activePassportDossier = transient;
      const container = document.getElementById('passport-preview-container');
      if (container) {
        container.innerHTML = renderStihlPassportHtml(transient, null, { locale: PASSPORT_LOCALE });
        if (!IS_GERMAN_LOCALE) bindPassportModalStopHeling(container, dossierId);
      }
      showShareBanner(d.share?.share_url || null);
      document.getElementById('modal-passport')?.classList.remove('hidden');

      if (!cachedEv) {
        hydrateDossierEvidence(d).then((res) => {
          if (!res.success || !res.evidence) return;
          hydratedEvidenceByDossier.set(dossierId, res.evidence);
          const modalEl = document.getElementById('modal-passport');
          if (activePassportDossier?.dossier_id === dossierId) {
            const enriched = buildTransientPassportInput(d, res.evidence);
            activePassportDossier = enriched;
            if (container && modalEl && !modalEl.classList.contains('hidden')) {
              container.innerHTML = renderStihlPassportHtml(enriched, null, { locale: PASSPORT_LOCALE });
              if (!IS_GERMAN_LOCALE) bindPassportModalStopHeling(container, dossierId);
            }
          }
        }).catch(() => {});
      }
    }

    // ---- Model-first machine passport -----------------------------------
    // A model alone is enough: no serial number, build year, purchase year,
    // account or saved dossier is required to see and export a passport.
    let activeModelPassport = null;
    let activeModelPassportEvidence = null;
    let activeModelPassportSavedId = null;

    function readModelOption(slug) {
      const select = document.getElementById('select-model');
      if (!select) return null;
      const target = String(slug || '').toLowerCase();
      const opt = Array.from(select.options).find((o) => o.value && o.value.toLowerCase() === target);
      if (!opt) return null;
      return {
        slug: opt.value,
        name: opt.getAttribute('data-name') || opt.value,
        category: opt.getAttribute('data-category') || 'Kettingzaag',
        categorySlug: opt.getAttribute('data-category-slug') || null,
        series: opt.getAttribute('data-series') || null
      };
    }

    function buildModelPartsHref(slug, fallbackCategorySlug) {
      const cleanSlug = String(slug || '').trim();
      if (!cleanSlug) return null;
      const meta = readModelOption(cleanSlug);
      const catSlug = String((meta && meta.categorySlug) || fallbackCategorySlug || '').trim();
      if (!catSlug) return null;
      return IS_GERMAN_LOCALE
        ? ('/de/' + encodeURIComponent(catSlug) + '/' + encodeURIComponent(cleanSlug) + '/ersatzteile/')
        : ('/' + encodeURIComponent(catSlug) + '/' + encodeURIComponent(cleanSlug) + '/onderdelen/');
    }

    function buildModelPassportDossier(values) {
      const meta = readModelOption(values.modelSlug);
      if (!meta) throw new Error('Kies eerst een STIHL-model.');
      return createDossierObject({
        modelSlug: meta.slug,
        modelName: meta.name,
        category: meta.category,
        seriesCode: meta.series,
        identityStatus: IDENTITY_STATUSES.MODEL_CONFIRMED,
        identitySource: IDENTITY_SOURCES.MODEL_PAGE_SELECTION,
        variant: values.variant || null,
        serialNumber: values.serial || null,
        nickname: values.nickname || null,
        condition: values.condition || null,
        ownerDeclaredYear: values.buildYear || null,
        purchaseYear: values.purchaseYear || null,
        lastServiceDate: values.lastServiceDate || null,
        photos: Array.isArray(values.photos) ? values.photos : []
      });
    }

    function showModelPassportMessage(text, tone) {
      const box = document.getElementById('model-passport-status');
      if (!box) return;
      if (!text) {
        box.className = 'hidden p-3 rounded-xl text-2xs font-semibold';
        box.textContent = '';
        return;
      }
      box.className = tone === 'error'
        ? 'p-3 rounded-xl text-2xs font-semibold bg-red-950/50 border border-red-800/80 text-red-300'
        : 'p-3 rounded-xl text-2xs font-semibold bg-emerald-950/40 border border-emerald-700/60 text-emerald-300';
      box.textContent = text;
    }

    function syncModelPassportForm(dossier) {
      const set = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.value = val === null || val === undefined ? '' : String(val);
      };
      set('mp-variant', dossier?.identity?.variant || '');
      set('mp-serial', dossier?.machine?.serial_number || '');
      set('mp-build-year', dossier?.machine?.owner_declared_year || '');
      set('mp-purchase-year', dossier?.machine?.purchase_year || '');
    }

    function currentModelPassportInput() {
      return buildTransientPassportInput(activeModelPassport, activeModelPassportEvidence);
    }

    function renderModelPassportCard() {
      const container = document.getElementById('model-passport-preview');
      if (!container || !activeModelPassport) return;
      const transient = currentModelPassportInput();
      container.innerHTML = renderStihlPassportHtml(transient, null, { locale: PASSPORT_LOCALE });
      if (!IS_GERMAN_LOCALE) bindPassportModalStopHeling(container, activeModelPassport.dossier_id);
      const mpPartsLink = document.getElementById('btn-mp-parts-link');
      if (mpPartsLink) {
        const partsHref = buildModelPartsHref(activeModelPassport?.identity?.model_slug, activeModelPassport?.identity?.category_slug || null);
        if (partsHref) {
          mpPartsLink.href = partsHref;
          mpPartsLink.classList.remove('hidden');
        } else {
          mpPartsLink.href = '#';
          mpPartsLink.classList.add('hidden');
        }
      }
    }

    function openModelPassport(dossier) {
      activeModelPassport = dossier;
      activeModelPassportEvidence = null;
      activeModelPassportSavedId = null;
      showModelPassportMessage('');
      document.getElementById('model-passport-error')?.classList.add('hidden');
      syncModelPassportForm(dossier);
      const saveBtn = document.getElementById('btn-mp-save');
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = '➕ Voeg toe aan Mijn Machines';
      }
      renderModelPassportCard();
      document.getElementById('modal-model-passport')?.classList.remove('hidden');
      if (window.trackStihlEvent) {
        const modelPassportHasSerial = Boolean(dossier && dossier.machine && dossier.machine.serial_number);
        window.trackStihlEvent('passport_generated', {
          placement: 'model_only',
          serial_present: modelPassportHasSerial
        });
      }
      hydrateDossierEvidence(dossier).then((res) => {
        if (!activeModelPassport || activeModelPassport.dossier_id !== dossier.dossier_id) return;
        if (!res.success || !res.evidence) return;
        activeModelPassportEvidence = res.evidence;
        renderModelPassportCard();
      }).catch(() => {});
    }

    function openModelPassportForSlug(slug, variant, serial) {
      try {
        const dossier = buildModelPassportDossier({ modelSlug: slug, variant: variant || '', serial: serial || '' });
        openModelPassport(dossier);
        return true;
      } catch (err) {
        const select = document.getElementById('select-model');
        if (select) {
          const match = Array.from(select.options).find((o) => o.value && o.value.toLowerCase() === String(slug || '').toLowerCase());
          if (match) select.value = match.value;
        }
        document.getElementById('add-error')?.classList.add('hidden');
        document.getElementById('modal-add')?.classList.remove('hidden');
        return false;
      }
    }

    function refreshModelPassportFromForm() {
      const errBox = document.getElementById('model-passport-error');
      if (errBox) errBox.classList.add('hidden');
      try {
        const savedId = activeModelPassportSavedId;
        activeModelPassport = buildModelPassportDossier({
          modelSlug: activeModelPassport?.identity?.model_slug,
          variant: document.getElementById('mp-variant')?.value || '',
          serial: document.getElementById('mp-serial')?.value || '',
          buildYear: document.getElementById('mp-build-year')?.value || '',
          purchaseYear: document.getElementById('mp-purchase-year')?.value || '',
          nickname: activeModelPassport?.machine?.nickname || null,
          condition: activeModelPassport?.machine?.condition || null,
          photos: activeModelPassport?.machine?.photos || []
        });
        activeModelPassportSavedId = savedId;
        showModelPassportMessage('');
        renderModelPassportCard();
      } catch (err) {
        if (errBox) {
          errBox.textContent = err.message || 'Controleer de ingevulde gegevens.';
          errBox.classList.remove('hidden');
        }
      }
    }

    function saveActiveModelPassport() {
      if (!activeModelPassport) return;
      const errBox = document.getElementById('model-passport-error');
      if (errBox) errBox.classList.add('hidden');
      const fail = (msg) => {
        if (errBox) {
          errBox.textContent = msg;
          errBox.classList.remove('hidden');
        }
      };
      let candidate;
      try {
        candidate = buildModelPassportDossier({
          modelSlug: activeModelPassport?.identity?.model_slug,
          variant: document.getElementById('mp-variant')?.value || '',
          serial: document.getElementById('mp-serial')?.value || '',
          buildYear: document.getElementById('mp-build-year')?.value || '',
          purchaseYear: document.getElementById('mp-purchase-year')?.value || '',
          nickname: activeModelPassport?.machine?.nickname || null,
          condition: activeModelPassport?.machine?.condition || null,
          photos: activeModelPassport?.machine?.photos || []
        });
      } catch (err) {
        fail(err.message || 'Controleer de ingevulde gegevens.');
        return;
      }
      try {
        if (activeModelPassportSavedId) {
          const upd = updateDossierFields(activeModelPassportSavedId, {
            variant: candidate.identity.variant || null,
            serial_number: candidate.machine.serial_number || null,
            owner_declared_year: candidate.machine.owner_declared_year || null,
            purchase_year: candidate.machine.purchase_year || null
          });
          if (!upd.success) {
            fail(upd.error || 'Bijwerken van Mijn Machines is niet gelukt.');
            return;
          }
          activeModelPassport = upd.dossier;
        } else {
          const res = saveDossier(candidate);
          if (!res.success) {
            fail(res.error || 'Opslaan op dit apparaat is niet beschikbaar.');
            return;
          }
          activeModelPassport = candidate;
          activeModelPassportSavedId = candidate.dossier_id;
        }
        renderDossierList();
        renderModelPassportCard();
        const saveBtn = document.getElementById('btn-mp-save');
        if (saveBtn) saveBtn.textContent = '✓ Opgeslagen in Mijn Machines';
        showModelPassportMessage('Opgeslagen in Mijn Machines. U vindt de machine terug in de lijst met de knop "Paspoort bekijken".', 'ok');
        if (window.trackStihlEvent) window.trackStihlEvent('passport_saved', { placement: 'model_only' });
      } catch (err) {
        fail(err.message || 'Opslaan is niet gelukt.');
      }
    }

    function openEnrichSerialModal(dossierId) {
      const dossiers = loadDossiers();
      const d = dossiers.find((item) => item.dossier_id === dossierId);
      if (!d) return;
      targetEnrichDossierId = dossierId;
      setSafeText(document.getElementById('enrich-serial-target-text'), 'Koppel een 9-cijferig STIHL serienummer aan uw STIHL ' + d.identity.model_name + '.');
      const input = document.getElementById('input-enrich-serial-val');
      if (input) input.value = '';
      document.getElementById('enrich-serial-error')?.classList.add('hidden');
      document.getElementById('modal-enrich-serial')?.classList.remove('hidden');
    }

    async function openDossierDetail(dossierId) {
      const dossiers = loadDossiers();
      const d = dossiers.find((item) => item.dossier_id === dossierId);
      if (!d) return;

      activeDossierId = d.dossier_id;

      const modal = document.getElementById('modal-detail');
      modal.classList.remove('hidden');

      setSafeText(document.getElementById('detail-title'), 'STIHL ' + d.identity.model_name);
      setSafeText(document.getElementById('detail-nickname'), d.machine.nickname ? '„' + d.machine.nickname + '”' : '');
      setSafeText(document.getElementById('detail-category-badge'), d.identity.category);

      const statusBadge = document.getElementById('detail-status-badge');
      if (d.identity.identity_status === IDENTITY_STATUSES.EXACT_MODEL_IDENTIFIED) {
        statusBadge.textContent = 'Exact model geïdentificeerd';
      } else {
        statusBadge.textContent = 'Model door gebruiker bevestigd';
      }

      setSafeText(document.getElementById('detail-identity-text'), d.identity.model_name + ' (' + d.identity.category + ')');
      setSafeText(document.getElementById('detail-serial-text'), d.machine.serial_number || 'Nog niet toegevoegd');

      const detailAddSerialBtn = document.getElementById('btn-detail-add-serial');
      if (detailAddSerialBtn) {
        if (!d.machine.serial_number) {
          detailAddSerialBtn.classList.remove('hidden');
          detailAddSerialBtn.textContent = '➕ Serienummer toevoegen';
          detailAddSerialBtn.onclick = () => openEnrichSerialModal(d.dossier_id);
        } else {
          detailAddSerialBtn.classList.add('hidden');
        }
      }

      const detailCopySerialBtn = document.getElementById('btn-detail-copy-serial');
      if (detailCopySerialBtn) {
        if (d.machine && d.machine.serial_number) {
          detailCopySerialBtn.classList.remove('hidden');
          detailCopySerialBtn.textContent = 'Kopieer SN';
          detailCopySerialBtn.onclick = async () => {
            const cleanSn = String(d.machine.serial_number).replace(/[^A-Z0-9]/gi, '');
            try {
              if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(cleanSn);
              }
              detailCopySerialBtn.textContent = 'Gekopieerd ✓';
              setTimeout(() => { detailCopySerialBtn.textContent = 'Kopieer SN'; }, 1800);
            } catch {}
          };
        } else {
          detailCopySerialBtn.classList.add('hidden');
        }
      }

${!isGermanLocale ? `      const detailStopHelingLink = document.getElementById('btn-detail-stopheling');
      if (detailStopHelingLink) {
        detailStopHelingLink.textContent = stopHelingCheckedInSession.has(d.dossier_id)
          ? 'Opnieuw controleren ↗'
          : 'Controleer nu via StopHeling ↗';
        detailStopHelingLink.onclick = () => {
          stopHelingCheckedInSession.add(d.dossier_id);
          detailStopHelingLink.textContent = 'Opnieuw controleren ↗';
        };
      }` : ''}

      const detailViewPassBtn = document.getElementById('btn-detail-view-passport');
      if (detailViewPassBtn) {
        detailViewPassBtn.onclick = () => openPassportModal(d.dossier_id);
      }

      const detailEditBtn = document.getElementById('btn-detail-edit-machine');
      if (detailEditBtn) {
        detailEditBtn.onclick = () => {
          document.getElementById('modal-detail')?.classList.add('hidden');
          document.getElementById('input-edit-dossier-id').value = d.dossier_id;
          const select = document.getElementById('select-model');
          if (select) select.value = d.identity.model_slug;
          const varEl = document.getElementById('input-variant');
          if (varEl) varEl.value = d.identity.variant || '';
          const condEl = document.getElementById('select-condition');
          if (condEl) condEl.value = d.machine.condition || '';
          document.getElementById('input-nickname').value = d.machine.nickname || '';
          document.getElementById('input-serial').value = d.machine.serial_number || '';
          const buildYearEl = document.getElementById('input-build-year');
          if (buildYearEl) buildYearEl.value = d.machine.owner_declared_year || '';
          document.getElementById('input-purchase-year').value = d.machine.purchase_year || '';
          const lastEl = document.getElementById('input-last-service');
          if (lastEl) lastEl.value = d.maintenance?.last_service_date || '';
          document.getElementById('check-confirm-model').checked = true;
          pendingUploadedPhotos = Array.isArray(d.machine.photos) ? [...d.machine.photos] : [];
          renderPhotoStrip();
          document.getElementById('modal-add')?.classList.remove('hidden');
        };
      }

      const detailBuildYear = d.machine.owner_declared_year || d.machine.verified_build_year || null;
      setSafeText(document.getElementById('detail-year-text'), detailBuildYear ? String(detailBuildYear) : 'Niet opgegeven');
      const detailBuildSource = d.machine.owner_declared_year
        ? 'Bron: Door eigenaar opgegeven'
        : (d.machine.verified_build_year ? 'Bron: Officieel geverifieerd' : '');
      if (d.machine.owner_declared_year && d.machine.verified_build_year && d.machine.owner_declared_year !== d.machine.verified_build_year) {
        setSafeText(document.getElementById('detail-year-source'), detailBuildSource + ' · Officieel geverifieerd: ' + d.machine.verified_build_year + ' (blijft apart bewaard)');
      } else {
        setSafeText(document.getElementById('detail-year-source'), detailBuildSource || 'Geen bouwjaar bekend');
      }
      setSafeText(document.getElementById('detail-purchase-year-text'), d.machine.purchase_year ? String(d.machine.purchase_year) : 'Niet opgegeven');
      renderYearWarnings(d);
      setSafeText(document.getElementById('detail-last-service-text'), (d.maintenance && d.maintenance.last_service_date) ? d.maintenance.last_service_date : 'Nog geen');
      setSafeText(document.getElementById('detail-effective-service-text'), calculateEffectiveLastServiceDate(d) || 'Nog geen');
      document.getElementById('edit-last-service-box')?.classList.add('hidden');

      // Set default date inputs to today
      const todayStr = getLocalTodayString();
      document.getElementById('input-event-date').value = todayStr;
      document.getElementById('input-rem-date').value = todayStr;
      document.getElementById('input-note-date').value = todayStr;

      renderEventsList(d);
      renderRemindersList(d);
      renderNotesList(d);
      renderServiceKits(d);

      // Hydrate official specs dynamically
      const specsContainer = document.getElementById('detail-specs-container');
      const maintContainer = document.getElementById('detail-maint-container');
      const sourceBadge = document.getElementById('detail-source-badge');
      const sourceMeta = document.getElementById('detail-source-meta');

      specsContainer.replaceChildren();
      maintContainer.replaceChildren();

      const loadingP = document.createElement('div');
      loadingP.className = 'text-neutral-500 py-2 text-center';
      loadingP.textContent = 'Specificaties laden via actuele evidence store...';
      specsContainer.appendChild(loadingP);

      const res = await hydrateDossierEvidence(d);
      specsContainer.replaceChildren();
      maintContainer.replaceChildren();

      if (!res.success || !res.evidence) {
        const errDiv = document.createElement('div');
        errDiv.className = 'text-neutral-400 py-2 text-center';
        errDiv.textContent = 'Officiële gegevens tijdelijk niet beschikbaar';
        specsContainer.appendChild(errDiv);
        sourceBadge.textContent = 'Tijdelijk niet beschikbaar';
        sourceMeta.textContent = 'Officiële bronverificatie niet beschikbaar.';
        return;
      }

      const ev = res.evidence;
      hydratedEvidenceByDossier.set(d.dossier_id, ev);
      sourceBadge.textContent = ev.sourceStatusLabel || 'Geverifieerde bron';
      sourceMeta.textContent = 'Bronstatus: ' + (ev.sourceStatus || 'OFFICIAL_DOCUMENTED');

      const variantSupplement = findPrimaryVariantSupplement(d.identity.variant || d.identity.model_name, d.identity.model_name, d.machine?.serial_number || null);
      const specs = variantSupplement ? { ...(ev.technicalSpecs || {}), ...variantSupplement.fields } : (ev.technicalSpecs || {});
      const fields = ev.publicEvidenceFields || {};
      const detailDrive = (ev.driveClassification && ev.driveClassification.drive_type !== 'UNKNOWN')
        ? ev.driveClassification
        : resolveMachineClassification({
            identityStatus: d.identity.identity_status || 'USER_CONFIRMED_MODEL',
            resolvedModel: d.identity.model_name,
            modelKey: d.identity.variant || d.identity.model_name,
            category: d.identity.category
          });
      const resolvedSeries = variantSupplement?.series_code || ev.seriesCode || d.identity.series_code || null;

      // Category specs
      const specList = [
        { key: '__drive__', label: 'Aandrijvingstype', unit: '', valueOverride: detailDrive?.display_label || 'Niet vastgesteld' },
        { key: '__series__', label: 'Typeserie', unit: '', valueOverride: resolvedSeries ? ('Serie ' + resolvedSeries) : null },
        { key: 'displacement_cc', label: 'Cilinderinhoud', unit: 'cm³' },
        { key: 'power_kw', label: 'Vermogen', unit: 'kW' },
        { key: 'power_hp', label: 'Vermogen', unit: 'pk' },
        { key: 'bore_mm', label: 'Boring', unit: 'mm' },
        { key: 'stroke_mm', label: 'Slag', unit: 'mm' },
        { key: 'weight_kg', label: 'Gewicht', unit: 'kg' },
        { key: 'battery_system', label: 'Accusysteem', unit: '' }
      ];

      let renderedSpecCount = 0;
      for (const item of specList) {
        const displayVal = item.valueOverride !== undefined ? item.valueOverride : (specs[item.key] !== undefined ? (specs[item.key] + (item.unit ? ' ' + item.unit : '')) : null);
        if (displayVal !== null && displayVal !== undefined && displayVal !== '') {
          const row = document.createElement('div');
          row.className = 'flex justify-between items-center py-1 border-b border-neutral-900 text-xs';

          const lSpan = document.createElement('span');
          lSpan.className = 'text-neutral-400';
          lSpan.textContent = item.label;

          const vSpan = document.createElement('span');
          vSpan.className = 'font-mono text-white font-bold';
          vSpan.textContent = String(displayVal);

          row.appendChild(lSpan);
          row.appendChild(vSpan);
          specsContainer.appendChild(row);
          renderedSpecCount++;
        }
      }

      // 046 stroke conflict safety
      if (d.identity.model_slug === '046' && fields.stroke_mm && fields.stroke_mm.evidence_status === 'OFFICIAL_CONFLICTED') {
        const warnRow = document.createElement('div');
        warnRow.className = 'text-amber-400 text-2xs p-2 rounded bg-amber-950/40 border border-amber-800/40';
        warnRow.textContent = '△ Slaglengte: Bronverschil gevonden tussen officiële handleidingen (veilig verborgen als enkele waarde).';
        specsContainer.appendChild(warnRow);
      }

      if (renderedSpecCount === 0) {
        const emptyDiv = document.createElement('div');
        emptyDiv.className = 'text-neutral-400 py-2 text-center';
        emptyDiv.textContent = 'Beperkte officiële gegevens beschikbaar voor dit model.';
        specsContainer.appendChild(emptyDiv);
      }

      // Maintenance specs (Category-Safe!)
      const isChainsaw = (d.identity.category || '').toLowerCase().includes('kettingzaag');
      const maintList = [
        { key: 'spark_plug', label: 'Bougie', unit: '' },
        { key: 'spark_plug_gap_mm', label: 'Elektrodenafstand', unit: 'mm' },
        { key: 'idle_speed_rpm', label: 'Stationair toerental', unit: '1/min' },
        { key: 'clutch_speed_rpm', label: 'Koppeltoerental', unit: '1/min' },
        { key: 'max_speed_rpm', label: 'Max. toerental', unit: '1/min' },
        { key: 'fuel_tank_l', label: 'Brandstoftank', unit: 'l' },
        { key: 'oil_tank_l', label: 'Kettingolietank', unit: 'l', chainsawOnly: true },
        { key: 'chain_pitch', label: 'Kettingsteek', unit: '', chainsawOnly: true }
      ];

      let renderedMaintCount = 0;
      for (const item of maintList) {
        if (item.chainsawOnly && !isChainsaw) continue;
        if (specs[item.key] !== undefined) {
          const row = document.createElement('div');
          row.className = 'flex justify-between items-center py-1 border-b border-neutral-900 text-xs';

          const lSpan = document.createElement('span');
          lSpan.className = 'text-neutral-400';
          lSpan.textContent = item.label;

          const vSpan = document.createElement('span');
          vSpan.className = 'font-mono text-orange-300 font-bold';
          vSpan.textContent = String(specs[item.key]) + (item.unit ? ' ' + item.unit : '');

          row.appendChild(lSpan);
          row.appendChild(vSpan);
          maintContainer.appendChild(row);
          renderedMaintCount++;
        }
      }

      if (renderedMaintCount === 0) {
        const emptyDiv = document.createElement('div');
        emptyDiv.className = 'text-neutral-400 py-2 text-center';
        emptyDiv.textContent = 'Geen specifieke onderhoudsgegevens gedocumenteerd.';
        maintContainer.appendChild(emptyDiv);
      }
    }

    function handleHashRouting() {
      if (location.hash.startsWith('#maak=')) {
        const rawParam = location.hash.substring(6);
        const [slugPart, queryPart] = rawParam.split('&');
        const slug = decodeURIComponent(slugPart || '').toLowerCase();
        const params = new URLSearchParams(queryPart || '');
        openModelPassportForSlug(slug, params.get('variant') || '', params.get('seriennummer') || params.get('serial') || '');
      } else if (location.hash.startsWith('#add=')) {
        const rawParam = location.hash.substring(5);
        const [slugPart, queryPart] = rawParam.split('&');
        const slug = decodeURIComponent(slugPart || '').toLowerCase();
        const params = new URLSearchParams(queryPart || '');
        const variantVal = params.get('variant') || '';
        const serialVal = params.get('seriennummer') || params.get('serial') || '';
        const select = document.getElementById('select-model');
        const varInput = document.getElementById('input-variant');
        const serInput = document.getElementById('input-serial');
        if (varInput && variantVal) varInput.value = variantVal;
        if (serInput && serialVal) serInput.value = serialVal;
        if (select) {
          select.value = slug;
          document.getElementById('modal-add')?.classList.remove('hidden');
        }
      } else if (location.hash.startsWith('#passport=')) {
        const targetId = decodeURIComponent(location.hash.substring(10));
        openPassportModal(targetId);
      } else if (location.hash === '#nieuw') {
        document.getElementById('modal-add')?.classList.remove('hidden');
        window.trackStihlEvent?.('passport_cta_click', { placement: 'passport_hub_deeplink' });
      } else if (location.hash.startsWith('#dossier=')) {
        const targetId = decodeURIComponent(location.hash.substring(9));
        openDossierDetail(targetId);
      }
    }

    // Event listeners initialization
    document.addEventListener('DOMContentLoaded', () => {
      renderDossierList();
      handleHashRouting();
      window.addEventListener('hashchange', handleHashRouting);

      // Filter button clicks
      const setFilter = (filter) => {
        currentFilter = filter;
        document.getElementById('filter-btn-all').className = filter === 'all'
          ? 'px-2.5 py-1 rounded-lg font-bold bg-orange-600 text-white cursor-pointer'
          : 'px-2.5 py-1 rounded-lg font-bold text-neutral-400 hover:text-white cursor-pointer';
        document.getElementById('filter-btn-soon').className = filter === 'soon'
          ? 'px-2.5 py-1 rounded-lg font-bold bg-orange-600 text-white cursor-pointer'
          : 'px-2.5 py-1 rounded-lg font-bold text-neutral-400 hover:text-white cursor-pointer';
        document.getElementById('filter-btn-overdue').className = filter === 'overdue'
          ? 'px-2.5 py-1 rounded-lg font-bold bg-orange-600 text-white cursor-pointer'
          : 'px-2.5 py-1 rounded-lg font-bold text-neutral-400 hover:text-white cursor-pointer';
        renderDossierList();
      };

      document.getElementById('filter-btn-all')?.addEventListener('click', () => setFilter('all'));
      document.getElementById('filter-btn-soon')?.addEventListener('click', () => setFilter('soon'));
      document.getElementById('filter-btn-overdue')?.addEventListener('click', () => setFilter('overdue'));

      // Add modal triggers
      const openAdd = () => {
        document.getElementById('add-error').classList.add('hidden');
        document.getElementById('modal-add').classList.remove('hidden');
        window.trackStihlEvent?.('passport_started', { placement: 'passport_hub' });
      };
      document.getElementById('btn-open-add')?.addEventListener('click', openAdd);
      document.getElementById('btn-empty-add')?.addEventListener('click', openAdd);
      document.getElementById('btn-open-create-modal')?.addEventListener('click', openAdd);

      const closeAdd = () => {
        document.getElementById('modal-add').classList.add('hidden');
        const editIdEl = document.getElementById('input-edit-dossier-id');
        if (editIdEl) editIdEl.value = '';
        pendingUploadedPhotos = [];
        renderPhotoStrip();
        document.getElementById('form-add-machine')?.reset();
      };
      document.getElementById('btn-close-add')?.addEventListener('click', closeAdd);
      document.getElementById('btn-cancel-add')?.addEventListener('click', closeAdd);

      // Model-first passport: a model alone is enough to generate and export.
      const closeModelPassport = () => document.getElementById('modal-model-passport')?.classList.add('hidden');
      document.getElementById('btn-close-model-passport')?.addEventListener('click', closeModelPassport);
      document.getElementById('btn-mp-close-bottom')?.addEventListener('click', closeModelPassport);
      document.getElementById('btn-mp-update')?.addEventListener('click', refreshModelPassportFromForm);
      document.getElementById('btn-mp-save')?.addEventListener('click', saveActiveModelPassport);
      document.getElementById('btn-mp-download')?.addEventListener('click', () => {
        if (!activeModelPassport) return;
        downloadStihlPassportImage(currentModelPassportInput(), { showSerial: false, locale: PASSPORT_LOCALE });
        if (window.trackStihlEvent) window.trackStihlEvent('passport_download', { placement: 'model_only_png', serial_masked: true });
      });
      document.getElementById('btn-mp-download-pdf')?.addEventListener('click', () => {
        if (!activeModelPassport) return;
        downloadStihlPassportPdf(currentModelPassportInput(), { showSerial: false, locale: PASSPORT_LOCALE });
        if (window.trackStihlEvent) window.trackStihlEvent('passport_download', { placement: 'model_only_pdf', serial_masked: true });
      });
      document.getElementById('btn-add-generate-passport')?.addEventListener('click', () => {
        try {
          const dossier = buildModelPassportDossier({
            modelSlug: document.getElementById('select-model')?.value || '',
            variant: document.getElementById('input-variant')?.value || '',
            serial: document.getElementById('input-serial')?.value || '',
            buildYear: document.getElementById('input-build-year')?.value || '',
            purchaseYear: document.getElementById('input-purchase-year')?.value || '',
            nickname: document.getElementById('input-nickname')?.value || '',
            condition: document.getElementById('select-condition')?.value || null,
            lastServiceDate: document.getElementById('input-last-service')?.value || null,
            photos: pendingUploadedPhotos
          });
          closeAdd();
          openModelPassport(dossier);
        } catch (err) {
          const errDiv = document.getElementById('add-error');
          if (errDiv) {
            errDiv.textContent = err.message || 'Kies eerst een STIHL-model.';
            errDiv.classList.remove('hidden');
          }
        }
      });

      // Close detail modal
      const closeDetail = () => {
        document.getElementById('modal-detail').classList.add('hidden');
        activeDossierId = null;
      };
      document.getElementById('btn-close-detail')?.addEventListener('click', closeDetail);
      document.getElementById('btn-close-detail-bottom')?.addEventListener('click', closeDetail);

      // Searchable model picker & EXIF-free photo compression
      document.getElementById('search-model-input')?.addEventListener('input', (ev) => {
        const q = String(ev.target.value || '').trim().toLowerCase();
        const select = document.getElementById('select-model');
        if (!select) return;
        let firstMatch = null;
        for (const opt of select.options) {
          if (!opt.value) continue;
          const matches = !q || opt.textContent.toLowerCase().includes(q) || opt.value.toLowerCase().includes(q);
          opt.hidden = !matches;
          if (matches && !firstMatch) firstMatch = opt.value;
        }
        if (q && firstMatch && select.selectedOptions[0]?.hidden) {
          select.value = firstMatch;
        }
      });

      document.getElementById('input-photos')?.addEventListener('change', async (ev) => {
        const files = Array.from(ev.target.files || []).slice(0, 3);
        for (const f of files) {
          if (pendingUploadedPhotos.length >= 3) break;
          const dataUrl = await compressImageStripExif(f);
          if (dataUrl) pendingUploadedPhotos.push(dataUrl);
        }
        renderPhotoStrip();
      });

      const updateFormYearWarnings = () => showYearWarnings(getFormYearWarnings(), 'year-input-warning');
      formBuildYearInput?.addEventListener('input', updateFormYearWarnings);
      formPurchaseYearInput?.addEventListener('input', updateFormYearWarnings);

      // Form Add / Edit Machine Submit
      document.getElementById('form-add-machine')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const editId = document.getElementById('input-edit-dossier-id')?.value || '';
        let createdDossierId = null;
        const select = document.getElementById('select-model');
        const opt = select.options[select.selectedIndex];
        const confirmed = document.getElementById('check-confirm-model').checked;

        if (!select.value || !confirmed) {
          const errDiv = document.getElementById('add-error');
          errDiv.textContent = 'Bevestig dat dit uw model is alvorens op te slaan.';
          errDiv.classList.remove('hidden');
          return;
        }

        const modelSlug = select.value;
        const modelName = opt.getAttribute('data-name') || select.value;
        const category = opt.getAttribute('data-category') || 'Kettingzaag';
        const seriesCode = opt.getAttribute('data-series') || null;

        const nickname = document.getElementById('input-nickname').value;
        const variant = document.getElementById('input-variant')?.value.trim() || null;
        const condition = document.getElementById('select-condition')?.value || null;
        const serial = document.getElementById('input-serial').value;
        const buildYear = document.getElementById('input-build-year')?.value || '';
        const purchaseYear = document.getElementById('input-purchase-year').value;
        const lastService = document.getElementById('input-last-service')?.value || null;

        try {
          if (editId) {
            const upd = updateDossierFields(editId, {
              variant,
              serial_number: serial,
              nickname,
              condition,
              owner_declared_year: buildYear,
              purchase_year: purchaseYear,
              photos: pendingUploadedPhotos
            });
            if (lastService) {
              updateDossierUserData(editId, { last_service_date: lastService });
            }
            if (!upd.success) {
              const errDiv = document.getElementById('add-error');
              errDiv.textContent = upd.error || 'Bijwerken is niet gelukt.';
              errDiv.classList.remove('hidden');
              return;
            }
          } else {
            const newDossier = createDossierObject({
              modelSlug,
              modelName,
              variant,
              category,
              seriesCode,
              identityStatus: IDENTITY_STATUSES.USER_CONFIRMED_MODEL,
              identitySource: IDENTITY_SOURCES.MODEL_PAGE_SELECTION,
              serialNumber: serial,
              nickname,
              condition,
              purchaseYear: purchaseYear,
              ownerDeclaredYear: buildYear,
              lastServiceDate: lastService,
              photos: pendingUploadedPhotos
            });

            const saveRes = saveDossier(newDossier);
            if (saveRes.success) createdDossierId = newDossier.dossier_id;
            if (!saveRes.success) {
              const errDiv = document.getElementById('add-error');
              errDiv.textContent = saveRes.error || 'Opslaan op dit apparaat is niet beschikbaar.';
              errDiv.classList.remove('hidden');
              return;
            }
          }

          closeAdd();
          document.getElementById('input-edit-dossier-id').value = '';
          pendingUploadedPhotos = [];
          renderPhotoStrip();
          document.getElementById('form-add-machine').reset();
          renderDossierList();
          window.trackStihlEvent?.('passport_created', { placement: 'passport_hub', serial_present: Boolean(serial) });
          if (createdDossierId) openPassportModal(createdDossierId);
        } catch (err) {
          const errDiv = document.getElementById('add-error');
          errDiv.textContent = err.message || 'Opslaan op dit apparaat is niet beschikbaar.';
          errDiv.classList.remove('hidden');
        }
      });

      // Form Add Event Submit
      document.getElementById('form-add-event')?.addEventListener('submit', (e) => {
        e.preventDefault();
        if (!activeDossierId) return;

        const date = document.getElementById('input-event-date').value;
        const type = document.getElementById('select-event-type').value;
        const label = document.getElementById('input-event-label').value;
        const note = document.getElementById('input-event-note').value;

        const res = addMaintenanceEvent(activeDossierId, { date, type, label, note });
        if (res.success && res.dossier) {
          document.getElementById('input-event-label').value = '';
          document.getElementById('input-event-note').value = '';
          renderEventsList(res.dossier);
          setSafeText(document.getElementById('detail-effective-service-text'), calculateEffectiveLastServiceDate(res.dossier) || 'Nog geen');
          renderDossierList();
        }
      });

      // Form Add Reminder Submit
      document.getElementById('form-add-reminder')?.addEventListener('submit', (e) => {
        e.preventDefault();
        if (!activeDossierId) return;

        const dueDate = document.getElementById('input-rem-date').value;
        const type = document.getElementById('select-rem-type').value;
        const label = document.getElementById('input-rem-label').value;
        const note = document.getElementById('input-rem-note').value;

        const res = addReminder(activeDossierId, { dueDate, type, label, note });
        if (res.success && res.dossier) {
          document.getElementById('input-rem-label').value = '';
          document.getElementById('input-rem-note').value = '';
          renderRemindersList(res.dossier);
          renderDossierList();
        }
      });

      // Complete reminder checkbox toggle
      document.getElementById('check-create-service-event')?.addEventListener('change', (e) => {
        const wrap = document.getElementById('complete-event-date-wrap');
        if (e.target.checked) wrap.classList.remove('hidden');
        else wrap.classList.add('hidden');
      });

      // Confirm complete reminder
      document.getElementById('btn-confirm-complete-rem')?.addEventListener('click', () => {
        if (!activeDossierId || !pendingCompleteReminderId) return;
        const createEvent = document.getElementById('check-create-service-event').checked;
        const eventDate = document.getElementById('input-complete-event-date').value;

        const res = completeReminder(activeDossierId, pendingCompleteReminderId, {
          createEvent,
          eventDate
        });

        if (res.success && res.dossier) {
          document.getElementById('modal-complete-rem').classList.add('hidden');
          pendingCompleteReminderId = null;
          renderRemindersList(res.dossier);
          if (createEvent) {
            renderEventsList(res.dossier);
            setSafeText(document.getElementById('detail-effective-service-text'), calculateEffectiveLastServiceDate(res.dossier) || 'Nog geen');
          }
          renderDossierList();
        }
      });

      const closeCompleteModal = () => {
        document.getElementById('modal-complete-rem').classList.add('hidden');
        pendingCompleteReminderId = null;
      };
      document.getElementById('btn-close-complete-rem')?.addEventListener('click', closeCompleteModal);
      document.getElementById('btn-cancel-complete-rem')?.addEventListener('click', closeCompleteModal);

      // Form Add Note Submit
      document.getElementById('form-add-note')?.addEventListener('submit', (e) => {
        e.preventDefault();
        if (!activeDossierId) return;

        const textInput = document.getElementById('input-note-text');
        const dateInput = document.getElementById('input-note-date');
        const text = textInput.value;
        const date = dateInput.value || getLocalTodayString();

        if (!text.trim()) return;

        const res = addDossierNote(activeDossierId, text, date);
        if (res.success && res.dossier) {
          textInput.value = '';
          renderNotesList(res.dossier);
          renderDossierList();
        }
      });

      // Edit / Save / Clear / Cancel Last Service Date
      document.getElementById('btn-edit-last-service')?.addEventListener('click', () => {
        const box = document.getElementById('edit-last-service-box');
        const input = document.getElementById('input-edit-last-service');
        const d = loadDossiers().find((item) => item.dossier_id === activeDossierId);
        input.value = (d && d.maintenance && d.maintenance.last_service_date) || '';
        box.classList.remove('hidden');
      });

      document.getElementById('btn-cancel-last-service')?.addEventListener('click', () => {
        document.getElementById('edit-last-service-box')?.classList.add('hidden');
      });

      document.getElementById('btn-save-last-service')?.addEventListener('click', () => {
        if (!activeDossierId) return;
        const input = document.getElementById('input-edit-last-service');
        const val = input.value;
        const res = updateDossierUserData(activeDossierId, { last_service_date: val });
        if (res.success && res.dossier) {
          document.getElementById('edit-last-service-box')?.classList.add('hidden');
          setSafeText(document.getElementById('detail-last-service-text'), res.dossier.maintenance.last_service_date || 'Nog geen');
          setSafeText(document.getElementById('detail-effective-service-text'), calculateEffectiveLastServiceDate(res.dossier) || 'Nog geen');
          renderDossierList();
        }
      });

      document.getElementById('btn-clear-last-service')?.addEventListener('click', () => {
        if (!activeDossierId) return;
        const res = updateDossierUserData(activeDossierId, { last_service_date: null });
        if (res.success && res.dossier) {
          document.getElementById('edit-last-service-box')?.classList.add('hidden');
          setSafeText(document.getElementById('detail-last-service-text'), 'Nog geen');
          setSafeText(document.getElementById('detail-effective-service-text'), calculateEffectiveLastServiceDate(res.dossier) || 'Nog geen');
          renderDossierList();
        }
      });

      // Export Backup JSON
      document.getElementById('btn-export-backup')?.addEventListener('click', () => {
        const backupObj = exportDossierBackup();
        const jsonStr = JSON.stringify(backupObj, null, 2);
        const dateStr = getLocalTodayString();
        downloadTextFile(jsonStr, 'stihldecoder-machines-backup-' + dateStr + '.json', 'application/json;charset=utf-8');
      });

      // Import Backup JSON Trigger & Handler
      const fileInput = document.getElementById('input-import-backup-file');
      document.getElementById('btn-import-backup-trigger')?.addEventListener('click', () => {
        fileInput.value = '';
        fileInput.click();
      });

      fileInput?.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;

        const alertBox = document.getElementById('storage-status-alert');
        alertBox.className = 'hidden';

        const reader = new FileReader();
        reader.onload = (event) => {
          const content = event.target.result;
          const res = importDossierBackup(content);
          alertBox.classList.remove('hidden');
          if (res.success) {
            alertBox.className = 'p-3.5 rounded-xl text-xs font-semibold bg-emerald-950/50 border border-emerald-800/80 text-emerald-300';
            alertBox.textContent = '✅ Back-up succesvol geïmporteerd! ' + res.importedCount + ' machines toegevoegd.';
            renderDossierList();
          } else {
            alertBox.className = 'p-3.5 rounded-xl text-xs font-semibold bg-red-950/50 border border-red-800/80 text-red-300';
            alertBox.textContent = '❌ ' + (res.error || 'Import mislukt.');
          }
        };
        reader.readAsText(file);
      });

      // Passport Modal Controls
      const closePassport = () => document.getElementById('modal-passport')?.classList.add('hidden');
      document.getElementById('btn-close-passport')?.addEventListener('click', closePassport);
      document.getElementById('btn-close-passport-bottom')?.addEventListener('click', closePassport);
      document.getElementById('btn-share-passport')?.addEventListener('click', async () => {
        if (!activePassportDossier) return;
        const btn = document.getElementById('btn-share-passport');
        if (btn) btn.disabled = true;
        try {
          const d = activePassportDossier;
          const isUpdate = Boolean(d.share?.share_id && d.share?.edit_token);
          const endpoint = isUpdate ? ('/api/passports/' + encodeURIComponent(d.share.share_id)) : '/api/passports';
          const payload = {
            editToken: d.share?.edit_token || undefined,
            model_slug: d.identity.model_slug,
            model_name: d.identity.model_name,
            variant: d.identity.variant || null,
            variant_unconfirmed: Boolean(d.identity.variant_unconfirmed || d.identity.identity_status === IDENTITY_STATUSES.VARIANT_UNCONFIRMED),
            identity_status: d.identity.identity_status,
            serial_number: d.machine.serial_number || null,
            serial_status: d.machine.serial_status || 'SERIAL_UNVERIFIED',
            category: d.identity.category,
            condition: d.machine.condition || null,
            owner_declared_year: d.machine.owner_declared_year || null,
            purchase_year: d.machine.purchase_year || null,
            verified_build_year: d.machine.verified_build_year || null,
            nickname: d.machine.nickname || null,
            photos: Array.isArray(d.machine.photos) ? d.machine.photos : [],
            events: Array.isArray(d.maintenance?.events) ? d.maintenance.events : [],
            notes: Array.isArray(d.maintenance?.notes) ? d.maintenance.notes : []
          };
          const resp = await fetch(endpoint, {
            method: isUpdate ? 'PUT' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          const data = await resp.json();
          if (data.success && data.shareUrl) {
            const shareMeta = {
              share_id: data.shareId,
              share_url: data.shareUrl,
              edit_token: data.editToken || d.share?.edit_token,
              shared_at: new Date().toISOString()
            };
            const upd = updateDossierFields(d.dossier_id, { share: shareMeta });
            if (upd.success && upd.dossier) activePassportDossier = upd.dossier;
            const container = document.getElementById('passport-preview-container');
            if (container) {
              container.innerHTML = renderStihlPassportHtml(activePassportDossier, null, { locale: PASSPORT_LOCALE });
              if (!IS_GERMAN_LOCALE) bindPassportModalStopHeling(container, activePassportDossier.dossier_id);
            }
            showShareBanner(data.shareUrl);
            renderDossierList();
          }
        } catch (err) {
          console.error('Failed to publish shareable passport:', err);
        } finally {
          if (btn) btn.disabled = false;
        }
      });

      document.getElementById('btn-copy-share-link')?.addEventListener('click', async () => {
        const linkEl = document.getElementById('passport-share-link');
        if (!linkEl?.href) return;
        try {
          await navigator.clipboard.writeText(linkEl.href);
          const btn = document.getElementById('btn-copy-share-link');
          if (btn) { btn.textContent = 'Gekopieerd ✓'; setTimeout(() => { btn.textContent = 'Kopieer'; }, 2000); }
        } catch {}
      });

      document.getElementById('btn-print-passport')?.addEventListener('click', () => window.print());
      document.getElementById('btn-download-passport')?.addEventListener('click', () => {
        if (activePassportDossier) {
          const showSerial = document.getElementById('check-show-serial-export')?.checked === true;
          ${!isGermanLocale
            ? 'downloadStihlPassportImage(activePassportDossier, { showSerial });'
            : 'downloadStihlPassportImage(activePassportDossier, { showSerial, locale: PASSPORT_LOCALE });'}
          if (window.trackStihlEvent) {
            window.trackStihlEvent('passport_download', { placement: 'passport_hub', serial_masked: !showSerial });
          }
        }
      });

      document.getElementById('btn-download-passport-pdf')?.addEventListener('click', () => {
        if (activePassportDossier) {
          const showSerial = document.getElementById('check-show-serial-export')?.checked === true;
          downloadStihlPassportPdf(activePassportDossier, { showSerial, locale: PASSPORT_LOCALE });
          if (window.trackStihlEvent) {
            window.trackStihlEvent('passport_download', { placement: 'passport_hub_pdf', serial_masked: !showSerial });
          }
        }
      });

      // Enrich Serial Modal Controls
      const closeEnrichSerial = () => document.getElementById('modal-enrich-serial')?.classList.add('hidden');
      document.getElementById('btn-close-enrich-serial')?.addEventListener('click', closeEnrichSerial);
      document.getElementById('btn-cancel-enrich-serial')?.addEventListener('click', closeEnrichSerial);

      document.getElementById('form-enrich-serial')?.addEventListener('submit', (e) => {
        e.preventDefault();
        if (!targetEnrichDossierId) return;

        const serialInput = document.getElementById('input-enrich-serial-val');
        const serialVal = (serialInput?.value || '').trim();
        const errDiv = document.getElementById('enrich-serial-error');
        if (errDiv) errDiv.classList.add('hidden');

        try {
          const res = enrichDossierWithSerial(targetEnrichDossierId, serialVal, window.__STIHL_DB__ || null);
          if (res.status === 'IDENTITY_CONFLICT') {
            closeEnrichSerial();
            activeConflictDossierId = targetEnrichDossierId;
            setSafeText(document.getElementById('conflict-serial-display'), res.conflictingSerial || serialVal);
            setSafeText(document.getElementById('conflict-official-display'), res.officialModel || 'Ander model');
            setSafeText(document.getElementById('conflict-stored-display'), res.storedModel || 'Opgeslagen model');
            setSafeText(document.getElementById('conflict-btn-switch-label'), res.officialModel || 'Officieel model');
            document.getElementById('modal-conflict')?.classList.remove('hidden');
            return;
          }

          if (!res.success) {
            if (errDiv) {
              errDiv.textContent = res.error || 'Kon serienummer niet koppelen.';
              errDiv.classList.remove('hidden');
            }
            return;
          }

          closeEnrichSerial();
          renderDossierList();
          if (activeDossierId === targetEnrichDossierId) {
            openDossierDetail(activeDossierId);
          }
        } catch (err) {
          if (errDiv) {
            errDiv.textContent = err.message || 'Kon serienummer niet koppelen.';
            errDiv.classList.remove('hidden');
          }
        }
      });

      // Conflict Modal Controls
      const closeConflict = () => document.getElementById('modal-conflict')?.classList.add('hidden');
      document.getElementById('btn-close-conflict')?.addEventListener('click', closeConflict);

      document.getElementById('btn-conflict-switch')?.addEventListener('click', () => {
        if (!activeConflictDossierId) return;
        resolveDossierConflict(activeConflictDossierId, 'SWITCH_TO_OFFICIAL');
        closeConflict();
        renderDossierList();
        if (activeDossierId === activeConflictDossierId) {
          openDossierDetail(activeDossierId);
        }
      });

      document.getElementById('btn-conflict-keep')?.addEventListener('click', () => {
        if (!activeConflictDossierId) return;
        resolveDossierConflict(activeConflictDossierId, 'KEEP_STORED');
        closeConflict();
        renderDossierList();
      });

      // Delete Dossier
      document.getElementById('btn-delete-dossier')?.addEventListener('click', () => {
        if (!activeDossierId) return;
        if (confirm('Weet u zeker dat u dit machinepaspoort wilt verwijderen van dit apparaat?')) {
          deleteDossier(activeDossierId);
          closeDetail();
          renderDossierList();
        }
      });
    });
  </script>

</body>
</html>`;
  return isGermanLocale ? localizePassportHubHtmlDe(rawHtml) : rawHtml;
}
