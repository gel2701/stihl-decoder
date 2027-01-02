/**
 * Data-Driven Intent Landing Page SSR Template Renderer for STIHLDecoder.nl
 */

import { buildStructuredData } from './StructuredData.js';
import { appendInstructionVideoJsonLd, renderInstructionVideoTriggerHtml, INSTRUCTION_VIDEO_COLD_WARM_START_KEY, INSTRUCTION_VIDEO_START_CAUSES_KEY } from './InstructionVideo.js';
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
import { directOfferCtaLabel } from '../affiliate/OfferCtaCopy.js';
import { localizeMarketplaceLabel, withAffiliateAttribution } from '../affiliate/Attribution.js';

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
  if (intent.slug === 'stihl-paspoort') {
    appendInstructionVideoJsonLd(jsonLdData, { locale: 'nl-NL' });
    appendInstructionVideoJsonLd(jsonLdData, { video: 'chain-selection-stihl', locale: 'nl-NL' });
    appendInstructionVideoJsonLd(jsonLdData, { video: INSTRUCTION_VIDEO_COLD_WARM_START_KEY, locale: 'nl-NL' });
    appendInstructionVideoJsonLd(jsonLdData, { video: INSTRUCTION_VIDEO_START_CAUSES_KEY, locale: 'nl-NL' });
  }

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
  <a class="skip-link" href="#main-content">Naar de hoofdinhoud</a>

  <!-- Header -->
  <header class="border-b border-gray-800 bg-gray-900/80 backdrop-blur sticky top-0 z-50">
    <div class="max-w-6xl mx-auto px-4 py-4 flex flex-wrap items-center justify-between gap-2">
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
  <main id="main-content" class="max-w-4xl mx-auto px-4 py-6 flex-1 w-full space-y-8">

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
  const marketLocale = normalizedMarket === 'DE' ? 'de-DE' : 'nl-NL';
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
    compact.label = directOfferCtaLabel({ ...offer, package_class: offer.package_class || 'SERVICE_KIT' }, marketLocale);
    const marketplace = offer.marketplace || (String(offer.provider || '').toLowerCase() === 'ebay' ? (normalizedMarket === 'DE' ? 'ebay.de' : 'ebay.nl') : (normalizedMarket === 'DE' ? 'amazon.de' : 'amazon.nl'));
    compact.url = withAffiliateAttribution(url, { provider: offer.provider, marketplace, pageType: 'passport', partNumber, placement: 'service_kit', linkType: 'DIRECT_OFFER' });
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
    <div class="max-w-6xl mx-auto px-4 py-4 flex flex-wrap items-center justify-between gap-2">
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
  <a class="skip-link" href="#main-content">Naar de hoofdinhoud</a>

${topHeaderMarkup}

  <!-- Main Content -->
  <main id="main-content" class="max-w-5xl mx-auto px-4 py-6 flex-1 w-full space-y-6">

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

    <!-- Phase 136: Mijn Machinegarage klantreis -->
    <section id="machinegarage-journey" data-machinegarage-journey="true" class="bg-neutral-900/70 border border-neutral-800 rounded-2xl p-4 sm:p-5 space-y-3">
      <div class="space-y-1">
        <h2 class="text-lg sm:text-xl font-extrabold text-white">${isGermanLocale ? 'Meine Maschinengarage: vom Seriennummern-Check bis zur Wartung' : 'Mijn Machinegarage: van serienummer tot onderhoud'}</h2>
        <p class="text-xs text-neutral-300 leading-relaxed">${isGermanLocale ? 'Ein Ort für alle Ihre STIHL-Maschinen: Pass, Wartung, Erinnerungen, Kosten und passende Teile – lokal auf diesem Gerät, ohne Konto.' : 'Eén plek voor al je STIHL-machines: paspoort, onderhoud, herinneringen, kosten en passende onderdelen. Lokaal op dit apparaat, zonder account.'}</p>
        <p class="text-2xs text-orange-200/90 bg-orange-500/10 border border-orange-500/25 rounded-lg px-3 py-2 leading-relaxed" data-garage-passport-distinction="true">${isGermanLocale ? '<strong>Maschinengarage</strong> = alle Maschinen auf diesem Gerät. <strong>Maschinenpass</strong> = das Wartungs- und Eigentümerdossier einer einzelnen Maschine. Ein Seriennummer ist nicht Pflicht: Modell genügt für den Start.' : '<strong>Machinegarage</strong> = al je machines op dit apparaat. <strong>Machinepaspoort</strong> = het onderhouds- en eigendomsdossier van één machine. Een serienummer is niet verplicht: alleen het model is genoeg om te starten.'}</p>
      </div>
      <ol class="grid grid-cols-1 sm:grid-cols-5 gap-2 text-xs" aria-label="${isGermanLocale ? 'Ablauf der Maschinengarage' : 'Route in de Machinegarage'}">
        <li><a href="${isGermanLocale ? '/de/seriennummer/' : '/#decoder'}" data-garage-journey-step="serial" class="flex min-h-[44px] items-center gap-2 rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2 text-neutral-200 hover:border-orange-500/50 hover:text-white transition"><span class="font-mono font-black text-orange-400">1</span><span>${isGermanLocale ? 'Seriennummer prüfen' : 'Serienummer controleren'}</span></a></li>
        <li><button type="button" data-garage-open-add="true" data-garage-journey-step="passport" class="w-full min-h-[44px] flex items-center gap-2 rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2 text-left text-neutral-200 hover:border-orange-500/50 hover:text-white transition cursor-pointer"><span class="font-mono font-black text-orange-400">2</span><span>${isGermanLocale ? 'Maschinenpass erstellen' : 'Machinepaspoort maken'}</span></button></li>
        <li><button type="button" data-garage-open-add="true" data-garage-journey-step="save" class="w-full min-h-[44px] flex items-center gap-2 rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2 text-left text-neutral-200 hover:border-orange-500/50 hover:text-white transition cursor-pointer"><span class="font-mono font-black text-orange-400">3</span><span>${isGermanLocale ? 'Maschine speichern' : 'Machine opslaan'}</span></button></li>
        <li><a href="#machinegarage-overview" data-garage-journey-step="maintenance" class="flex min-h-[44px] items-center gap-2 rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2 text-neutral-200 hover:border-orange-500/50 hover:text-white transition"><span class="font-mono font-black text-orange-400">4</span><span>${isGermanLocale ? 'Wartung ansehen' : 'Onderhoud bekijken'}</span></a></li>
        <li><a href="#mijn-machines" data-garage-journey-step="parts" class="flex min-h-[44px] items-center gap-2 rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2 text-neutral-200 hover:border-orange-500/50 hover:text-white transition"><span class="font-mono font-black text-orange-400">5</span><span>${isGermanLocale ? 'Passende Teile finden' : 'Passende onderdelen vinden'}</span></a></li>
      </ol>
      <p class="text-2xs text-neutral-400 leading-relaxed" data-garage-model-only-note="true">${isGermanLocale ? 'Seriennummer noch nicht bestätigt? Fügen Sie die Maschine auf Basis des Modells hinzu. Das Modell bleibt dann sichtbar als Benutzerangabe markiert und erhält keine offizielle Seriennummern-Bestätigung.' : 'Serienummer nog niet geverifieerd? Voeg de machine toe op basis van het model. Het model blijft dan zichtbaar als gebruikersopgave gemarkeerd en krijgt geen officiële serienummerbevestiging.'}</p>
    </section>

    <!-- Phase 136: Mijn Machinegarage overzicht -->
    <section id="machinegarage-overview" data-machinegarage-overview="true" class="bg-neutral-900 border border-orange-500/30 rounded-2xl p-4 sm:p-5 space-y-3">
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div class="space-y-0.5">
          <span class="text-2xs font-mono font-bold uppercase tracking-wider text-orange-400">${isGermanLocale ? 'Meine Maschinengarage' : 'Mijn Machinegarage'}</span>
          <h2 class="text-xl font-extrabold text-white">${isGermanLocale ? 'Meine Maschinengarage' : 'Mijn Machinegarage'}</h2>
          <p class="text-xs text-neutral-300 leading-relaxed">${isGermanLocale ? 'Überblick über alle gespeicherten Maschinen mit Wartungsstatus, Terminen, offenen Reparaturen, Kosten und passenden Teilen.' : 'Overzicht van al je opgeslagen machines met onderhoudsstatus, planning, open reparaties, kosten en passende onderdelen.'}</p>
        </div>
      </div>
      <div id="machinegarage-overview-body" class="space-y-3 text-xs text-neutral-400">${isGermanLocale ? 'Lokale Garage wird geladen...' : 'Lokale garage wordt geladen...'}</div>
    </section>

    <!-- Phase 136: Herinneringen & agenda (e-mailvoorbereiding zonder e-mailadressen) -->
    <section id="machinegarage-reminder-prep" data-reminder-email-status="not-active" class="bg-blue-950/20 border border-blue-800/40 rounded-2xl p-4 text-xs text-blue-100 space-y-1.5">
      <h3 class="font-bold text-blue-200">${isGermanLocale ? 'Wartungserinnerungen & Kalender' : 'Onderhoudsherinneringen & agenda'}</h3>
      <p class="leading-relaxed">${isGermanLocale ? 'Planen Sie pro Maschine eigene Wartungstermine und exportieren Sie diese als .ics in Ihren Kalender. E-Mail-Erinnerungen sind vorbereitet, aber noch nicht aktiv: Wir sammeln noch keine E-Mail-Adressen und versenden keine Nachrichten. Es gibt keinen kommerziellen Newsletter.' : 'Plan per machine zelf onderhoudsmomenten en exporteer ze als .ics naar je agenda. E-mailherinneringen zijn voorbereid, maar nog niet actief: we verzamelen nog geen e-mailadressen en versturen geen berichten. Er is geen commerciële mailing.'}</p>
      <p class="text-2xs text-blue-200/80 leading-relaxed">${isGermanLocale ? 'PDF- und Kalender-Exporte enthalten keine Affiliate-Links, Seriennummern oder persönlichen Notizen.' : 'PDF- en agenda-exports bevatten geen affiliatelinks, serienummers of persoonlijke notities.'}</p>
    </section>

    <!-- Phase 137: Persoonlijke onderdelenlijst, Parts Watch & smart maintenance -->
    <section id="machinegarage-parts-watch" data-machinegarage-parts-watch="true" class="bg-neutral-900 border border-neutral-800 rounded-2xl p-4 sm:p-5 space-y-3" aria-label="${isGermanLocale ? 'Meine Teileliste und Teile-Watch' : 'Mijn onderdelenlijst en Parts Watch'}">
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div class="space-y-0.5">
          <span class="text-2xs font-mono font-bold uppercase tracking-wider text-orange-400">${isGermanLocale ? 'Teile & Wartung' : 'Onderdelen & onderhoud'}</span>
          <h2 class="text-xl font-extrabold text-white">${isGermanLocale ? 'Meine Teileliste & Teile-Watch' : 'Mijn onderdelenlijst & Parts Watch'}</h2>
        </div>
      </div>
      <div data-machinegarage-chain-video="true" class="rounded-2xl border border-neutral-800 bg-neutral-950/70 p-3 space-y-2">
        <div class="flex flex-col gap-1">
          <span class="text-2xs font-mono font-bold uppercase tracking-wider text-orange-400">${isGermanLocale ? 'Sägekette wählen' : 'Zaagketting kiezen'}</span>
          <div data-machinegarage-chain-machine-picker="true"></div>
        </div>
        <div data-machinegarage-chain-video-slot="true">
          ${renderInstructionVideoTriggerHtml({
            video: 'chain-selection-stihl',
            locale: isGermanLocale ? 'de-DE' : 'nl-NL',
            placement: 'machinegarage_chain',
            variant: 'card',
            followUpHref: isGermanLocale ? '/de/modelle/' : '/onderdelen/?q=zaagketting&category=zaaguitrusting&machine_type=kettingzagen'
          })}
        </div>
      </div>
      <div data-machinegarage-start-video="true" class="rounded-2xl border border-neutral-800 bg-neutral-950/70 p-3 space-y-2">
        <div class="flex flex-col gap-1">
          <span class="text-2xs font-mono font-bold uppercase tracking-wider text-orange-400">${isGermanLocale ? 'Startprobleme diagnostizieren' : 'Startproblemen diagnosticeren'}</span>
          <div data-machinegarage-start-machine-picker="true"></div>
        </div>
        <div data-machinegarage-start-video-slot="true" class="flex flex-wrap items-start gap-2">
          ${renderInstructionVideoTriggerHtml({
            video: INSTRUCTION_VIDEO_COLD_WARM_START_KEY,
            locale: isGermanLocale ? 'de-DE' : 'nl-NL',
            placement: 'machinegarage_start',
            variant: 'link',
            followUpHref: isGermanLocale ? '/de/ratgeber/stihl-motorsaege-springt-nicht-an/#diagnose' : '/gidsen/stihl-kettingzaag-start-niet/#diagnose'
          })}
          ${renderInstructionVideoTriggerHtml({
            video: INSTRUCTION_VIDEO_START_CAUSES_KEY,
            locale: isGermanLocale ? 'de-DE' : 'nl-NL',
            placement: 'machinegarage_start',
            variant: 'link',
            followUpHref: isGermanLocale ? '/de/ratgeber/stihl-motorsaege-springt-nicht-an/#diagnose' : '/gidsen/stihl-kettingzaag-start-niet/#diagnose'
          })}
        </div>
      </div>
      <div id="machinegarage-parts-watch-body" data-psl-hub="true" class="space-y-3 text-xs text-neutral-400">${isGermanLocale ? 'Lokale Teileliste wird geladen...' : 'Lokale onderdelenlijst wordt geladen...'}</div>
      <script type="module" src="/src/parts/PartsListPageControls.js"></script>
    </section>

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

    <!-- Return-Value Indicator Metrics Panel (Section 16 + Wave 9D/9E) -->
    <section class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
      <div class="bg-neutral-900 border border-neutral-800 p-3.5 rounded-2xl text-center space-y-1">
        <span class="text-2xs text-neutral-400 block font-medium">${isGermanLocale ? 'Gespeicherte Geräte' : 'Opgeslagen machines'}</span>
        <span id="metric-machines-count" class="text-2xl font-black text-white">0</span>
      </div>
      <div class="bg-neutral-900 border border-neutral-800 p-3.5 rounded-2xl text-center space-y-1">
        <span class="text-2xs text-neutral-400 block font-medium">${isGermanLocale ? 'Geplante Wartung' : 'Gepland onderhoud'}</span>
        <span id="metric-reminders-count" class="text-2xl font-black text-blue-400">0</span>
      </div>
      <div class="bg-neutral-900 border border-neutral-800 p-3.5 rounded-2xl text-center space-y-1">
        <span class="text-2xs text-neutral-400 block font-medium">${isGermanLocale ? 'Demnächst (30 T.)' : 'Binnenkort (30 dgn)'}</span>
        <span id="metric-soon-count" class="text-2xl font-black text-amber-400">0</span>
      </div>
      <div class="bg-neutral-900 border border-neutral-800 p-3.5 rounded-2xl text-center space-y-1">
        <span class="text-2xs text-neutral-400 block font-medium">${isGermanLocale ? 'Überfällige Wartung' : 'Verlopen onderhoud'}</span>
        <span id="metric-overdue-count" class="text-2xl font-black text-red-400">0</span>
      </div>
      <div class="bg-neutral-900 border border-neutral-800 p-3.5 rounded-2xl text-center space-y-1">
        <span class="text-2xs text-neutral-400 block font-medium">${isGermanLocale ? 'Offene Reparaturen' : 'Open reparaties'}</span>
        <span id="metric-open-repairs-count" class="text-2xl font-black text-orange-400">0</span>
      </div>
      <div class="bg-neutral-900 border border-neutral-800 p-3.5 rounded-2xl text-center space-y-1">
        <span class="text-2xs text-neutral-400 block font-medium">${isGermanLocale ? 'Wartungskosten' : 'Totale kosten'}</span>
        <span id="metric-total-cost-eur" class="text-xl sm:text-2xl font-black text-emerald-400 font-mono">€ 0,00</span>
      </div>
    </section>

    <!-- Backup & Restore Toolbar (Section 23-31) -->
    <section class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-neutral-900/60 border border-neutral-800 p-3.5 rounded-2xl text-xs">
      <div class="space-y-0.5">
        <span class="font-bold text-neutral-200 block">Back-up & Beheer</span>
        <p class="text-2xs text-neutral-400">Dit bestand bevat de machinegegevens die u zelf heeft opgeslagen.</p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <button id="btn-open-purchase-proof-top" type="button" class="bg-neutral-800 hover:bg-neutral-700 text-orange-300 font-bold px-3 py-2 rounded-xl border border-orange-500/30 transition cursor-pointer text-2xs flex items-center gap-1">
          <span>${isGermanLocale ? '🧾 Kaufbeleg (Pilot)' : '🧾 Aankoopbewijs (pilot)'}</span>
        </button>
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
    <section id="mijn-machines" class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-gray-800 pb-4">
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
        <div id="model-picker-field">
          <label for="search-model-input" class="block font-bold text-neutral-300 mb-1">Zoek &amp; kies STIHL Model *</label>
          <input type="text" id="search-model-input" placeholder="Zoek op modelnummer, bv. 023, 025 of MS 261..." autocomplete="off" enterkeyhint="search" aria-controls="model-search-results" aria-expanded="false" class="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-3 py-2 text-white placeholder-neutral-500 focus:outline-none focus:border-orange-500">
          <p id="model-search-hint" class="text-2xs text-neutral-400 mt-1 mb-2">Typ een modelnaam en kies het juiste model uit de resultaten. Bij meerdere treffers wordt niets automatisch gekozen.</p>
          <div id="model-search-results" class="hidden mb-2 max-h-56 overflow-y-auto rounded-xl border border-neutral-700 bg-neutral-950 divide-y divide-neutral-800" role="listbox" aria-label="Gevonden STIHL-modellen"></div>
          <div id="model-selected-indicator" class="hidden mb-2 p-2.5 rounded-xl bg-emerald-950/40 border border-emerald-700/60 text-emerald-200 text-xs font-semibold" role="status" aria-live="polite"></div>
          <label for="select-model" class="sr-only">Beschikbaar STIHL-model</label>
          <select id="select-model" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-3 py-2.5 text-white font-medium focus:outline-none focus:border-orange-500" required>
            <option value="">-- Selecteer model --</option>
            ${modelOptions.map((m) => `<option value="${m.slug}" data-name="${m.name}" data-category="${m.category}" data-category-slug="${m.categorySlug}" data-series="${m.series || ''}">STIHL ${m.name} (${m.category})</option>`).join('')}
          </select>
          <div id="add-error-model" class="hidden mt-2 p-3 rounded-xl bg-red-950/50 border border-red-800/80 text-red-300 text-xs font-semibold" role="alert" aria-live="assertive"></div>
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
          <div class="mt-2" data-instruction-video-passport-add="1">
            ${renderInstructionVideoTriggerHtml({ locale: isGermanLocale ? 'de-DE' : 'nl-NL', placement: 'passport_add_machine', variant: 'inline' })}
          </div>
        </div>

        <div>
          <label for="input-build-year" class="block font-bold text-neutral-300 mb-1">Bouwjaar (optioneel)</label>
          <input type="number" id="input-build-year" min="1900" max="2026" inputmode="numeric" placeholder="bv. 2016" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-3 py-2.5 text-white font-mono placeholder-neutral-500 focus:outline-none focus:border-orange-500">
          <span class="block text-2xs text-neutral-400 mt-1">Het jaar waarin de machine is gebouwd, als u dat weet. Werkt ook zonder serienummer. Blijft een eigen opgave.</span>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label for="input-purchase-year" class="block font-bold text-neutral-300 mb-1">Aankoopjaar (optioneel)</label>
            <input type="number" id="input-purchase-year" min="1900" max="2026" inputmode="numeric" placeholder="bv. 2021" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-3 py-2.5 text-white font-mono placeholder-neutral-500 focus:outline-none focus:border-orange-500">
            <span class="block text-2xs text-neutral-400 mt-1">Wordt apart opgeslagen als <em>aankoopjaar</em> (door gebruiker opgegeven), nooit als bouwjaar.</span>
          </div>
          <div>
            <label for="input-purchase-date" class="block font-bold text-neutral-300 mb-1">${isGermanLocale ? 'Kaufdatum (optional)' : 'Aankoopdatum (optioneel)'}</label>
            <input type="date" id="input-purchase-date" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-3 py-2.5 text-white font-mono placeholder-neutral-500 focus:outline-none focus:border-orange-500">
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label for="select-usage-intensity" class="block font-bold text-neutral-300 mb-1">${isGermanLocale ? 'Nutzungsintensität' : 'Gebruiksintensiteit'}</label>
            <select id="select-usage-intensity" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-3 py-2.5 text-white focus:outline-none focus:border-orange-500">
              <option value="REGULAR">${isGermanLocale ? 'Regelmäßig (Privat / Hof)' : 'Regulier (particulier / erf)'}</option>
              <option value="HOBBY">${isGermanLocale ? 'Gelegentlich / Hobby' : 'Hobby / licht gebruik'}</option>
              <option value="PRO">${isGermanLocale ? 'Professionell / Intensiv' : 'Professioneel / intensief'}</option>
            </select>
          </div>
          <div>
            <label for="input-operating-hours" class="block font-bold text-neutral-300 mb-1">${isGermanLocale ? 'Betriebsstunden (optional)' : 'Bedrijfsuren (optioneel)'}</label>
            <input type="number" id="input-operating-hours" min="0" max="100000" step="0.5" inputmode="decimal" placeholder="bv. 45" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-3 py-2.5 text-white font-mono placeholder-neutral-500 focus:outline-none focus:border-orange-500">
          </div>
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
              <button type="button" id="btn-detail-add-serial" class="hidden min-h-[36px] text-3xs text-orange-400 hover:text-orange-300 underline cursor-pointer">Serienummer toevoegen →</button>
            </div>
            ${isGermanLocale
              ? `<div class="mt-2 pt-2 border-t border-neutral-800/80 text-3xs text-neutral-400">Diebstahlhinweis (DE): Kein öffentliches Online-Register wie in NL vorhanden; im Zweifel Kaufbeleg und Polizei prüfen.</div>`
              : `<div class="mt-2 pt-2 border-t border-neutral-800/80 flex flex-wrap items-center gap-2">
              <a id="btn-detail-stopheling" href="https://www.stopheling.nl/" target="_blank" rel="noopener noreferrer" data-external-link="stopheling" onclick="window.trackStihlEvent?.('external_link_click', { partner: 'stopheling', external_destination: 'stopheling', placement: 'passport_stopheling', page_type: 'passport' });" class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/40 text-3xs font-bold transition no-underline">Controleer nu via StopHeling ↗</a>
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
          <div>
            <span class="text-2xs text-neutral-500 block">${isGermanLocale ? 'Kaufdatum (optional)' : 'Aankoopdatum (optioneel)'}</span>
            <span id="detail-purchase-date-text" class="text-neutral-300 font-semibold"></span>
          </div>
          <div>
            <span class="text-2xs text-neutral-500 block">${isGermanLocale ? 'Nutzung & Betriebsstunden' : 'Gebruik & bedrijfsuren'}</span>
            <span id="detail-usage-text" class="text-neutral-300 font-semibold"></span>
          </div>
          <div>
            <span class="text-2xs text-neutral-500 block">${isGermanLocale ? 'Registrierte Gesamtkosten' : 'Geregistreerde totale kosten'}</span>
            <span id="detail-total-cost-text" class="text-emerald-300 font-mono font-bold">€ 0,00</span>
            <span id="detail-open-repairs-text" class="text-3xs text-neutral-400 block"></span>
          </div>
          <div id="detail-year-warning" class="hidden sm:col-span-2 p-2.5 rounded-xl bg-amber-950/40 border border-amber-700/60 text-amber-300 text-2xs font-semibold space-y-1"></div>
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

      <!-- Section 3b: Persoonlijk Onderhoudsplan & Agenda-export (Wave 9D/9E) -->
      <section id="detail-maintenance-plan-section" class="space-y-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h4 class="text-xs font-bold uppercase tracking-wider text-neutral-400">${isGermanLocale ? '3b. Persönlicher Wartungsplan & Kalender-Export' : '3b. Persoonlijk Onderhoudsplan & Agenda-export'}</h4>
          <button type="button" id="btn-export-plan-ics" class="bg-blue-600/20 hover:bg-blue-600 text-blue-300 hover:text-white border border-blue-500/40 font-bold text-3xs px-2.5 py-1 rounded-lg transition cursor-pointer">
            ${isGermanLocale ? '📅 Wartung in Kalender (.ics)' : '📅 Exporteer onderhoud (.ics)'}
          </button>
        </div>
        <div id="detail-maintenance-plan-container" class="bg-neutral-950 p-3.5 rounded-xl border border-neutral-800 space-y-3 text-xs">
          <div class="text-neutral-500 py-2 text-center">${isGermanLocale ? 'Wartungsplan wird geladen...' : 'Onderhoudsplan laden...'}</div>
        </div>
      </section>

      <!-- Section 4: Gestructureerde Onderhoudshistorie (Phase 38B + Wave 9D) -->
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
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label for="input-event-cost" class="block text-3xs font-bold text-neutral-400 mb-0.5">${isGermanLocale ? 'Kosten (€, optional)' : 'Kosten (€, optioneel)'}</label>
              <input type="number" id="input-event-cost" min="0" max="100000" step="0.01" inputmode="decimal" placeholder="bv. 18.50" class="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs focus:outline-none focus:border-orange-500">
            </div>
            <div class="sm:col-span-2">
              <label for="input-event-parts" class="block text-3xs font-bold text-neutral-400 mb-0.5">${isGermanLocale ? 'Ersetzte Teile (optional, OEM-Nr.)' : 'Vervangen onderdelen (optioneel, OEM-nr.)'}</label>
              <input type="text" id="input-event-parts" maxlength="120" placeholder="bv. 0000 400 7000, 1141 120 1600" class="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs placeholder-neutral-500 focus:outline-none focus:border-orange-500">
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

      <!-- Section 6c: Storingsdiagnose & Reparatiehistorie (Wave 9D/9E) -->
      <section class="space-y-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h4 class="text-xs font-bold uppercase tracking-wider text-neutral-400">${isGermanLocale ? '6b. Störungsdiagnose & Reparaturhistorie' : '6b. Storingsdiagnose & Reparatiehistorie'}</h4>
          <a id="link-detail-repair-finder" href="${isGermanLocale ? '/de/stoerungen/' : '/storingen/'}" class="text-2xs text-orange-400 hover:text-orange-300 font-bold underline">
            ${isGermanLocale ? 'Zentrale Störungssuche öffnen →' : 'Open centrale storingszoeker →'}
          </a>
        </div>

        <form id="form-add-repair" class="bg-neutral-950 p-3 rounded-xl border border-neutral-800 space-y-2.5">
          <input type="hidden" id="input-edit-repair-id" value="">
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label for="input-repair-date" class="block text-3xs font-bold text-neutral-400 mb-0.5">${isGermanLocale ? 'Datum *' : 'Datum *'}</label>
              <input type="date" id="input-repair-date" class="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2 py-1.5 text-white font-mono text-xs focus:outline-none focus:border-orange-500" required>
            </div>
            <div>
              <label for="select-repair-symptom" class="block text-3xs font-bold text-neutral-400 mb-0.5">${isGermanLocale ? 'Störung / Symptom *' : 'Klacht / symptoom *'}</label>
              <select id="select-repair-symptom" class="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2 py-1.5 text-white text-xs focus:outline-none focus:border-orange-500">
                <option value="custom">${isGermanLocale ? 'Eigene Reparatur / Störung' : 'Eigen reparatie- of storingslogboek'}</option>
              </select>
            </div>
            <div>
              <label for="select-repair-status" class="block text-3xs font-bold text-neutral-400 mb-0.5">${isGermanLocale ? 'Status' : 'Status'}</label>
              <select id="select-repair-status" class="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2 py-1.5 text-white text-xs focus:outline-none focus:border-orange-500">
                <option value="OPEN">${isGermanLocale ? 'Offen' : 'Open'}</option>
                <option value="IN_PROGRESS">${isGermanLocale ? 'In Bearbeitung' : 'In behandeling'}</option>
                <option value="RESOLVED">${isGermanLocale ? 'Gelöst / Abgeschlossen' : 'Opgelost / afgesloten'}</option>
                <option value="UNRESOLVED">${isGermanLocale ? 'Noch unklar' : 'Nog onopgelost'}</option>
              </select>
            </div>
          </div>

          <div id="repair-symptom-custom-wrap">
            <label for="input-repair-symptom-title" class="block text-3xs font-bold text-neutral-400 mb-0.5">${isGermanLocale ? 'Kurzbeschreibung der Störung *' : 'Omschrijving klacht / defect *'}</label>
            <input type="text" id="input-repair-symptom-title" maxlength="140" placeholder="${isGermanLocale ? 'z.B. Motor geht im Leerlauf aus' : 'bv. Machine slaat stationair af'}" class="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2.5 py-1.5 text-white text-xs placeholder-neutral-500 focus:outline-none focus:border-orange-500">
          </div>

          <div id="repair-diagnosis-suggestions" class="hidden bg-neutral-900/70 border border-neutral-800 rounded-lg p-2.5 space-y-2 text-2xs"></div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label for="input-repair-confirmed-cause" class="block text-3xs font-bold text-neutral-400 mb-0.5">${isGermanLocale ? 'Bestätigte Ursache (falls festgestellt)' : 'Door gebruiker bevestigde oorzaak (optioneel)'}</label>
              <input type="text" id="input-repair-confirmed-cause" maxlength="240" placeholder="${isGermanLocale ? 'z.B. Impulsschlauch gerissen (kein bloßer Verdacht)' : 'bv. Verstopte benzineleiding vastgesteld'}" class="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2.5 py-1.5 text-white text-xs placeholder-neutral-500 focus:outline-none focus:border-orange-500">
            </div>
            <div>
              <label for="input-repair-parts" class="block text-3xs font-bold text-neutral-400 mb-0.5">${isGermanLocale ? 'Ersetzte Teile (OEM-Nr.)' : 'Vervangen onderdelen (OEM-nr.)'}</label>
              <input type="text" id="input-repair-parts" maxlength="140" placeholder="bv. 1123 640 3800, 0000 400 7000" class="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs placeholder-neutral-500 focus:outline-none focus:border-orange-500">
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label for="input-repair-cost" class="block text-3xs font-bold text-neutral-400 mb-0.5">${isGermanLocale ? 'Reparaturkosten (€)' : 'Reparatiekosten (€)'}</label>
              <input type="number" id="input-repair-cost" min="0" max="100000" step="0.01" inputmode="decimal" placeholder="bv. 34.90" class="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs focus:outline-none focus:border-orange-500">
            </div>
            <div class="sm:col-span-2">
              <label for="input-repair-outcome" class="block text-3xs font-bold text-neutral-400 mb-0.5">${isGermanLocale ? 'Ergebnis / Notiz' : 'Resultaat / toelichting'}</label>
              <input type="text" id="input-repair-outcome" maxlength="240" placeholder="${isGermanLocale ? 'z.B. Läuft wieder sauber im Leerlauf' : 'bv. Start nu direct en loopt stabiel'}" class="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2.5 py-1.5 text-white text-xs placeholder-neutral-500 focus:outline-none focus:border-orange-500">
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button type="button" id="btn-cancel-edit-repair" class="hidden px-3 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-300 font-bold text-xs cursor-pointer">
              ${isGermanLocale ? 'Abbrechen' : 'Annuleren'}
            </button>
            <button type="submit" id="btn-save-repair" class="bg-orange-600 hover:bg-orange-500 text-white font-bold text-xs px-4 py-1.5 rounded-lg transition cursor-pointer">
              ${isGermanLocale ? 'Diagnose / Reparatur speichern' : 'Diagnose / reparatie opslaan'}
            </button>
          </div>
        </form>

        <div id="detail-repairs-list" class="space-y-1.5"></div>
      </section>

      <!-- Section 6d: Bijbehorende Documenten & Aankoopbewijs Pilot (Wave 9D/9E) -->
      <section class="space-y-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h4 class="text-xs font-bold uppercase tracking-wider text-neutral-400">${isGermanLocale ? '6c. Dokumente & Kaufbeleg (Pilot)' : '6c. Documenten & Aankoopbewijs (pilot)'}</h4>
          <button type="button" id="btn-detail-purchase-proof" class="bg-neutral-800 hover:bg-neutral-700 text-orange-300 border border-orange-500/30 font-bold text-3xs px-2.5 py-1 rounded-lg transition cursor-pointer">
            ${isGermanLocale ? '🧾 Kaufbeleg verknüpfen (Pilot)' : '🧾 Aankoopbewijs koppelen (pilot)'}
          </button>
        </div>

        <div id="detail-purchase-proof-status" class="hidden bg-neutral-950 p-3 rounded-xl border border-neutral-800 text-2xs space-y-1"></div>

        <form id="form-add-document" class="bg-neutral-950 p-3 rounded-xl border border-neutral-800 space-y-2">
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label for="input-doc-title" class="block text-3xs font-bold text-neutral-400 mb-0.5">${isGermanLocale ? 'Dokumenttitel *' : 'Documenttitel *'}</label>
              <input type="text" id="input-doc-title" maxlength="120" placeholder="${isGermanLocale ? 'z.B. Wartungsrechnung Fachhändler' : 'bv. Factuur dealerbeurt 2026'}" class="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2.5 py-1.5 text-white text-xs placeholder-neutral-500 focus:outline-none focus:border-orange-500" required>
            </div>
            <div>
              <label for="select-doc-type" class="block text-3xs font-bold text-neutral-400 mb-0.5">${isGermanLocale ? 'Typ' : 'Type'}</label>
              <select id="select-doc-type" class="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2 py-1.5 text-white text-xs focus:outline-none focus:border-orange-500">
                <option value="INVOICE">${isGermanLocale ? 'Rechnung / Werkstattbeleg' : 'Factuur / werkbon'}</option>
                <option value="PURCHASE_PROOF">${isGermanLocale ? 'Kaufbeleg' : 'Aankoopbewijs'}</option>
                <option value="MANUAL">${isGermanLocale ? 'Handbuch / Notiz' : 'Handleiding / instructie'}</option>
                <option value="OTHER">${isGermanLocale ? 'Sonstiges' : 'Overig document'}</option>
              </select>
            </div>
            <div>
              <label for="input-doc-date" class="block text-3xs font-bold text-neutral-400 mb-0.5">${isGermanLocale ? 'Datum' : 'Datum'}</label>
              <input type="date" id="input-doc-date" class="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2 py-1.5 text-white font-mono text-xs focus:outline-none focus:border-orange-500">
            </div>
          </div>
          <div class="flex flex-col sm:flex-row gap-2">
            <input type="text" id="input-doc-note" maxlength="300" placeholder="${isGermanLocale ? 'Referenz / Händler / Hinweis (keine Ausweisdaten)' : 'Referentie / dealer / korte notitie (geen persoonsgegevens)'}" class="flex-1 bg-neutral-900 border border-neutral-700 rounded-lg px-2.5 py-1.5 text-white text-xs placeholder-neutral-500 focus:outline-none focus:border-orange-500">
            <button type="submit" class="bg-neutral-800 hover:bg-orange-600 text-white font-bold text-xs px-3 py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap">
              ${isGermanLocale ? 'Dokument speichern' : 'Document opslaan'}
            </button>
          </div>
        </form>

        <div id="detail-documents-list" class="space-y-1.5"></div>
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

        <div id="complete-event-date-wrap" class="hidden space-y-2 pt-1 border-t border-neutral-900">
          <div>
            <label for="input-complete-event-date" class="block text-3xs font-bold text-neutral-400">Uitvoerdatum onderhoud</label>
            <input type="date" id="input-complete-event-date" class="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2 py-1.5 text-white font-mono text-xs focus:outline-none focus:border-orange-500">
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label for="input-complete-event-cost" class="block text-3xs font-bold text-neutral-400">${isGermanLocale ? 'Kosten (€, optional)' : 'Kosten (€, optioneel)'}</label>
              <input type="number" id="input-complete-event-cost" min="0" max="100000" step="0.01" inputmode="decimal" placeholder="bv. 24.50" class="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2 py-1.5 text-white font-mono text-xs focus:outline-none focus:border-orange-500">
            </div>
            <div>
              <label for="input-complete-event-parts" class="block text-3xs font-bold text-neutral-400">${isGermanLocale ? 'Teile (optional)' : 'Onderdelen (optioneel)'}</label>
              <input type="text" id="input-complete-event-parts" maxlength="120" placeholder="bv. 1140 007 4101" class="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2 py-1.5 text-white font-mono text-xs focus:outline-none focus:border-orange-500">
            </div>
          </div>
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

  <!-- Wave 9D/9E: Aankoopbewijs Pilot Modal (Beperkt, Privacy-veilig, Handmatige Bevestiging) -->
  <div id="modal-purchase-proof" class="hidden fixed inset-0 bg-black/85 backdrop-blur-sm z-[96] flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto" style="z-index: 96;">
    <div class="bg-neutral-900 border border-neutral-800 rounded-2xl max-w-xl w-full p-5 sm:p-6 space-y-4 shadow-2xl relative my-0 sm:my-auto overflow-y-auto text-xs" style="max-height: calc(100dvh - 1.5rem);">
      <div class="flex items-center justify-between border-b border-neutral-800 pb-3">
        <h3 class="text-base font-bold text-white flex items-center gap-2">
          <span>${isGermanLocale ? '🧾 Kaufbeleg-Pilot (Datenschutz-konform)' : '🧾 Aankoopbewijs Pilot (privacy-veilig)'}</span>
        </h3>
        <button id="btn-close-purchase-proof" type="button" class="text-neutral-400 hover:text-white text-lg font-bold p-1 cursor-pointer">✕</button>
      </div>

      <div class="bg-amber-950/30 border border-amber-700/50 rounded-xl p-3 text-2xs text-amber-200 leading-relaxed">
        ${isGermanLocale
          ? 'Hinweis: Ein Kaufbeleg oder eine Rechnung ist <strong>keine offizielle STIHL-Seriennummernverifikation</strong>. Personenbezogene Daten (Name, Adresse, IBAN, E-Mail, Telefon) werden lokal maskiert.'
          : 'Let op: een aankoopbewijs of factuur is <strong>géén officiële STIHL-serienummerverificatie</strong>. Irrelevante persoonsgegevens (naam, adres, IBAN, e-mail, telefoon) worden lokaal gemaskeerd.'}
      </div>

      <div class="space-y-2.5">
        <div>
          <label for="input-proof-file" class="block font-bold text-neutral-300 mb-1">${isGermanLocale ? 'Beleg-Datei wählen (PDF, Foto oder Text — lokal im Browser)' : 'Kies aankoopbewijs (PDF, foto of tekst — lokaal in de browser)'}</label>
          <input type="file" id="input-proof-file" accept=".txt,.csv,.json,.md,.log,.eml,.pdf,image/*" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-3 py-2 text-neutral-300 text-xs">
          <span class="block text-3xs text-neutral-400 mt-1">${isGermanLocale ? 'PDF-Dateien und Belegfotos werden ausschließlich lokal in Ihrem Browser ausgelesen (PDF-Text & lokale OCR) und nicht zentral hochgeladen.' : 'PDF-facturen en foto’s van aankoopbewijzen worden uitsluitend lokaal in uw browser uitgelezen (PDF-tekst & lokale OCR) en nooit als bestand geüpload.'}</span>
        </div>

        <div id="proof-extract-status" class="hidden"></div>

        <div>
          <label for="input-proof-raw-text" class="block font-bold text-neutral-300 mb-1">${isGermanLocale ? 'Text aus Rechnung / Kassenbon einfügen oder prüfen' : 'Plak of controleer uitgelezen tekst van factuur/bon'}</label>
          <textarea id="input-proof-raw-text" rows="4" placeholder="${isGermanLocale ? 'z.B. STIHL MS 261 C-M · Seriennr.: 184592301 · Kaufdatum: 14.03.2024' : 'bv. STIHL MS 261 C-M · Serienummer: 184592301 · Aankoopdatum: 14-03-2024'}" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-3 py-2 text-white placeholder-neutral-500 font-mono text-xs focus:outline-none focus:border-orange-500"></textarea>
        </div>

        <div class="flex justify-end">
          <button type="button" id="btn-analyze-purchase-proof" class="bg-neutral-800 hover:bg-neutral-700 text-orange-300 border border-orange-500/40 font-bold px-3.5 py-2 rounded-xl transition cursor-pointer">
            ${isGermanLocale ? '🔍 Daten lokal erkennen & maskieren' : '🔍 Gegevens lokaal herkennen & maskeren'}
          </button>
        </div>

        <div id="proof-detected-specs" class="hidden text-2xs font-semibold text-orange-200 bg-orange-950/30 border border-orange-700/40 rounded-xl px-3 py-2"></div>

        <div id="proof-redacted-preview-wrap" class="hidden bg-neutral-950 border border-neutral-800 rounded-xl p-3 space-y-1.5">
          <span class="block text-3xs font-bold uppercase text-neutral-400">${isGermanLocale ? 'Datenschutz-Vorschau (maskiert)' : 'Privacy-voorvertoning (gemaskeerd)'}</span>
          <pre id="proof-redacted-preview" class="text-2xs text-neutral-300 font-mono whitespace-pre-wrap break-words max-h-28 overflow-y-auto"></pre>
        </div>
      </div>

      <form id="form-confirm-purchase-proof" class="space-y-3 pt-2 border-t border-neutral-800">
        <div>
          <label for="select-proof-target-dossier" class="block font-bold text-neutral-300 mb-1">${isGermanLocale ? 'Ziel im Maschinenpass *' : 'Doel in Machinepaspoort *'}</label>
          <select id="select-proof-target-dossier" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-orange-500">
            <option value="__new__">${isGermanLocale ? '+ Neues Gerät anlegen' : '+ Nieuw machinepaspoort aanmaken'}</option>
          </select>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div>
            <label for="select-proof-model" class="block font-bold text-neutral-300 mb-1">${isGermanLocale ? 'Modell bestätigen *' : 'Model bevestigen *'}</label>
            <select id="select-proof-model" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-2 py-2 text-white text-xs focus:outline-none focus:border-orange-500" required>
              <option value="">-- ${isGermanLocale ? 'Wählen' : 'Kies model'} --</option>
              ${modelOptions.map((m) => `<option value="${m.slug}" data-name="${m.name}" data-category="${m.category}" data-series="${m.series || ''}">STIHL ${m.name}</option>`).join('')}
            </select>
          </div>
          <div>
            <label for="input-proof-serial" class="block font-bold text-neutral-300 mb-1">${isGermanLocale ? 'Seriennummer (optional)' : 'Serienummer (optioneel)'}</label>
            <input type="text" id="input-proof-serial" maxlength="30" placeholder="bv. 184592301" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-2.5 py-2 text-white font-mono text-xs focus:outline-none focus:border-orange-500">
          </div>
          <div>
            <label for="input-proof-date" class="block font-bold text-neutral-300 mb-1">${isGermanLocale ? 'Kaufdatum (optional)' : 'Aankoopdatum (optioneel)'}</label>
            <input type="date" id="input-proof-date" class="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-2 py-2 text-white font-mono text-xs focus:outline-none focus:border-orange-500">
          </div>
        </div>

        <label for="check-proof-central-consent" class="flex items-start gap-2 bg-neutral-950 p-2.5 rounded-xl border border-neutral-800 cursor-pointer">
          <input type="checkbox" id="check-proof-central-consent" class="mt-0.5 rounded border-neutral-700 text-orange-600 focus:ring-orange-500 cursor-pointer">
          <span class="text-2xs text-neutral-300 leading-relaxed">
            ${isGermanLocale
              ? 'Gesonderte Einwilligung (optional): Modell, Kaufdatum und vollständige Seriennummer an STIHLDecoder für die kontrollierte Verifikations-Warteschlange übermitteln (nicht anonym; keine Originalbelege, Namen oder Adressen; Kaufjahr gilt nicht als Baujahr).'
              : 'Afzonderlijke toestemming (optioneel): deel model, aankoopdatum en het volledige serienummer met STIHLDecoder voor opname in de verificatiewerkvoorraad (niet anoniem; nooit originele facturen, namen of adressen; aankoopjaar geldt niet als bouwjaar).'}
          </span>
        </label>

        <div id="purchase-proof-error" class="hidden p-2.5 rounded-xl bg-red-950/50 border border-red-800/80 text-red-300 text-2xs font-semibold"></div>

        <div class="flex items-center justify-end gap-2 pt-2 border-t border-neutral-800">
          <button type="button" id="btn-cancel-purchase-proof" class="px-4 py-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-300 font-bold cursor-pointer">
            ${isGermanLocale ? 'Abbrechen' : 'Annuleren'}
          </button>
          <button type="submit" id="btn-confirm-purchase-proof" class="px-5 py-2 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold cursor-pointer shadow-md">
            ${isGermanLocale ? '✅ Bestätigen & speichern' : '✅ Bevestigen & opslaan in paspoort'}
          </button>
        </div>
      </form>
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
      official_serial_anchors: [],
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
      calculateDossierTotalCostEur,
      getLocalTodayString,
      setSafeText,
      IDENTITY_STATUSES,
      IDENTITY_SOURCES,
      REMINDER_STATES,
      REPAIR_RECORD_STATUSES,
      hydrateDossierEvidence,
      enrichDossierWithSerial,
      resolveDossierConflict,
      updateDossierFields,
      addRepairRecord,
      updateRepairRecord,
      deleteRepairRecord,
      addDossierDocument,
      deleteDossierDocument,
      applyPurchaseProofToDossier,
      getBuildYearWarnings
    } from '/src/components/MachineDossierManager.js';
    import {
      buildPersonalMaintenancePlan,
      generatePassportMaintenancePlanIcs
    } from '/src/passport/PassportMaintenanceIntelligence.js';
    import {
      buildMachineGarage,
      buildMachineGarageCalendarIcs
    } from '/src/passport/MachineGarage.js';
    import {
      parsePurchaseProofText,
      extractDocumentTextInBrowser
    } from '/src/passport/PurchaseProofParser.js';
    import {
      renderStihlPassportHtml,
      downloadStihlPassportImage,
      downloadStihlPassportPdf
    } from '/src/components/StihlPassportGenerator.js';
    import { resolveMachineClassification } from '/src/driveClassification.js';
    import { findPrimaryVariantSupplement } from '/src/TechnicalFieldResolver.js';

    const PASSPORT_LOCALE = '${passportLocale}';
    const IS_GERMAN_LOCALE = ${isGermanLocale ? 'true' : 'false'};
    const ACTIVE_MARKET = IS_GERMAN_LOCALE ? 'DE' : 'NL';

    const RETENTION_TXT = IS_GERMAN_LOCALE ? {
      notSpecified: 'Nicht angegeben',
      noneYet: 'Noch keine',
      hobby: 'Gelegentlich / Hobby',
      regular: 'Regelmäßig',
      pro: 'Professionell / Intensiv',
      hoursUnit: 'Std.',
      openRepairsPrefix: 'Offene Reparaturen: ',
      statusOverdue: 'Wartung überfällig',
      statusSoon: 'Wartung demnächst',
      statusPlanned: 'Plan aktiv',
      statusUnplanned: 'Kein Termin geplant',
      nextPrefix: 'Nächste Wartung: ',
      costPrefix: 'Kosten: ',
      noOfficialNoticeTitle: 'Dokumentationshinweis',
      officialSectionTitle: 'Offizielle STIHL-Wartungsintervalle (dokumentiert)',
      generalSectionTitle: 'Allgemeine Wartungshinweise (keine Herstellerintervalle)',
      planningCheckTitle: 'Nächster empfohlener Check',
      matchingKitsTitle: 'Passende Service Kits',
      directOffersLabel: 'Geprüfte Angebote:',
      possibleCausesLabel: 'Mögliche Ursachen (unbestätigte Hinweise):',
      checksLabel: 'Sichere Prüfschritte (abhaken):',
      recommendedPartsLabel: 'Relevante Ersatzteile & Angebote:',
      confirmedCausePrefix: 'Bestätigte Ursache: ',
      outcomePrefix: 'Ergebnis: ',
      partsLabel: 'Ersetzte Teile: ',
      resumeEditBtn: 'Fortsetzen / Bearbeiten',
      noRepairsYet: 'Noch keine Störungen oder Reparaturen gespeichert.',
      noDocsYet: 'Noch keine Dokumente gespeichert.',
      purchaseProofUnverified: 'Kaufbeleg verknüpft (NICHT offiziell STIHL-verifiziert)',
      statusLabels: { OPEN: 'Offen', IN_PROGRESS: 'In Bearbeitung', RESOLVED: 'Gelöst', UNRESOLVED: 'Unklar' },
      docTypeLabels: { INVOICE: 'Rechnung', PURCHASE_PROOF: 'Kaufbeleg', MANUAL: 'Handbuch', OTHER: 'Dokument' },
      partsBtn: '🔧 Ersatzteile',
      dossierBtn: 'Akte →',
      maintBtn: '🛠️ Wartung',
      passportBtn: '📄 Pass ansehen',
      addSerialBtn: '➕ Seriennummer hinzufügen',
      copySnBtn: 'SN kopieren',
      copiedSnBtn: 'SN kopiert ✓',
      driveLabel: 'Antrieb: ',
      serialDeclaredSuffix: ' (angegeben)',
      serialMissing: 'Noch nicht hinzugefügt',
      lastServicePrefix: 'Letzte Wartung: ',
      plannedMaintPrefix: 'Geplante Wartung: ',
      emptyFilterTitle: 'Keine Geräte in diesem Filter',
      emptyFilterDesc: 'Derzeit erfüllen keine gespeicherten Geräte das ausgewählte Wartungsfilter.',
      emptyDefaultTitle: 'Noch keine Geräte gespeichert',
      emptyDefaultDesc: 'Wählen Sie Ihr Modell und erstellen Sie sofort einen kostenlosen Maschinenpass. Eine Seriennummer ist optional.'
    } : {
      notSpecified: 'Niet opgegeven',
      noneYet: 'Nog geen',
      hobby: 'Hobby / licht gebruik',
      regular: 'Regulier gebruik',
      pro: 'Professioneel / intensief',
      hoursUnit: 'uur',
      openRepairsPrefix: 'Open reparaties: ',
      statusOverdue: 'Onderhoud verlopen',
      statusSoon: 'Binnenkort onderhoud',
      statusPlanned: 'Op schema',
      statusUnplanned: 'Geen planning',
      nextPrefix: 'Volgend onderhoud: ',
      costPrefix: 'Kosten: ',
      noOfficialNoticeTitle: 'Documentatiestatus',
      officialSectionTitle: 'Officiële STIHL-onderhoudsvoorschriften (gedocumenteerd)',
      generalSectionTitle: 'Algemene onderhoudsrichtlijnen (geen fabrieksvoorschrift)',
      planningCheckTitle: 'Eerstvolgende richtmoment',
      matchingKitsTitle: 'Passende Service Kits',
      directOffersLabel: 'Geverifieerde koopopties:',
      possibleCausesLabel: 'Mogelijke oorzaken (onbevestigde suggesties):',
      checksLabel: 'Veilige controles (aanvinken):',
      recommendedPartsLabel: 'Relevante onderdelen & koopopties:',
      confirmedCausePrefix: 'Bevestigde oorzaak: ',
      outcomePrefix: 'Resultaat: ',
      partsLabel: 'Vervangen onderdelen: ',
      resumeEditBtn: 'Hervatten / bewerken',
      noRepairsYet: 'Nog geen storingen of reparaties opgeslagen.',
      noDocsYet: 'Nog geen documenten toegevoegd.',
      purchaseProofUnverified: 'Aankoopbewijs gekoppeld (NIET officieel geverifieerd via STIHL)',
      statusLabels: { OPEN: 'Open', IN_PROGRESS: 'In behandeling', RESOLVED: 'Opgelost', UNRESOLVED: 'Onopgelost' },
      docTypeLabels: { INVOICE: 'Factuur', PURCHASE_PROOF: 'Aankoopbewijs', MANUAL: 'Handleiding', OTHER: 'Document' },
      partsBtn: '🔧 Onderdelen',
      dossierBtn: 'Dossier →',
      maintBtn: '🛠️ Onderhoud',
      passportBtn: '📄 Paspoort bekijken',
      addSerialBtn: '➕ Serienummer toevoegen',
      copySnBtn: 'Kopieer SN',
      copiedSnBtn: 'SN gekopieerd ✓',
      driveLabel: 'Aandrijving: ',
      serialDeclaredSuffix: ' (opgegeven)',
      serialMissing: 'Nog niet toegevoegd',
      lastServicePrefix: 'Laatste onderhoud: ',
      plannedMaintPrefix: 'Gepland onderhoud: ',
      emptyFilterTitle: 'Geen machines in dit filter',
      emptyFilterDesc: 'Er zijn momenteel geen machines die voldoen aan het geselecteerde onderhoudsfilter.',
      emptyDefaultTitle: 'Nog geen machines opgeslagen',
      emptyDefaultDesc: 'Kies je model en maak direct een gratis machinepaspoort. Een serienummer is niet verplicht en je gegevens blijven op dit apparaat.'
    };

    const GARAGE_TXT = IS_GERMAN_LOCALE ? {
      overviewEmptyTitle: 'Deine Maschinengarage ist noch leer',
      overviewEmptyDesc: 'Prüfe zuerst eine Seriennummer oder wähle dein Modell und erstelle einen kostenlosen Maschinenpass. Auch ohne bestätigte Seriennummer kannst du eine Maschine als Benutzerangabe hinzufügen.',
      summaryMachines: 'Maschinen',
      summaryOverdue: 'Überfällig / heute',
      summarySoon: 'Demnächst (30 Tage)',
      summaryOpenRepairs: 'Offene Reparaturen',
      summaryCosts: 'Registrierte Kosten',
      summaryParts: 'Mit passenden Teilen',
      nextActionsTitle: 'Nächste Schritte pro Maschine',
      openGarage: 'Maschine öffnen',
      viewPassport: 'Pass ansehen',
      identityExact: 'Modell exakt identifiziert',
      identityUser: 'Modell durch Benutzer bestätigt (Benutzerangabe)',
      serialVerifiedSuffix: ' (offiziell bestätigt)',
      serialDeclaredSuffix: ' (angegeben)',
      buildYearLabel: 'Baujahr',
      buildYearVerified: 'offiziell bestätigt',
      buildYearDeclared: 'durch Benutzer angegeben',
      buildYearUnknown: 'Nicht angegeben',
      buildYearBoth: 'Benutzerangabe abweichend',
      history: 'Wartungshistorie',
      eventsUnit: 'Einträge',
      noHistory: 'Noch keine Wartungseinträge.',
      lastEvent: 'Letzter Eintrag',
      planningSuggestion: 'persönlicher Planungsvorschlag, kein offizielles Intervall',
      statusOverdue: 'Wartung überfällig',
      statusDuePlanning: 'Planung prüfen',
      statusSoon: 'Wartung demnächst',
      statusOnTrack: 'Auf Kurs',
      statusNoPlan: 'Kein Termin geplant',
      partsTitle: 'Passende Teile & Wartungssets',
      partsLoading: 'Geprüfte Teile werden geladen...',
      partsNone: 'Für dieses Modell ist derzeit kein geprüfter Kauflink hinterlegt.',
      serviceKit: 'Wartungsset',
      part: 'Teil',
      buyOn: 'Kaufen bei',
      scheduleReminder: '⏰ Erinnerung planen',
      calendar: '📅 Kalender (.ics)',
      evidenceLabel: 'Nachweisstatus',
      officialNotice: 'Offiziell bestätigte Daten, Benutzerangaben und allgemeine Pflegehinweise bleiben getrennt. Wartungsempfehlungen ohne Herstellernachweis sind Planungshilfen, keine offiziellen STIHL-Intervalle.',
      noneYet: 'Noch keine',
      costsLabel: 'Kosten',
      openRepairsLabel: 'Offene Reparaturen',
      nextLabel: 'Geplante Wartung',
      lastLabel: 'Letzte Wartung'
    } : {
      overviewEmptyTitle: 'Je Machinegarage is nog leeg',
      overviewEmptyDesc: 'Controleer eerst een serienummer of kies je model en maak een gratis machinepaspoort. Ook zonder geverifieerd serienummer kun je een machine als gebruikersopgave toevoegen.',
      summaryMachines: 'Machines',
      summaryOverdue: 'Verlopen / vandaag',
      summarySoon: 'Binnenkort (30 dagen)',
      summaryOpenRepairs: 'Open reparaties',
      summaryCosts: 'Geregistreerde kosten',
      summaryParts: 'Met passende onderdelen',
      nextActionsTitle: 'Volgende stappen per machine',
      openGarage: 'Machine openen',
      viewPassport: 'Paspoort bekijken',
      identityExact: 'Model exact geïdentificeerd',
      identityUser: 'Model door gebruiker bevestigd (gebruikersopgave)',
      serialVerifiedSuffix: ' (officieel bevestigd)',
      serialDeclaredSuffix: ' (opgegeven)',
      buildYearLabel: 'Bouwjaar',
      buildYearVerified: 'officieel bevestigd',
      buildYearDeclared: 'door gebruiker opgegeven',
      buildYearUnknown: 'Niet opgegeven',
      buildYearBoth: 'Gebruikersopgave wijkt af',
      history: 'Onderhoudshistorie',
      eventsUnit: 'registraties',
      noHistory: 'Nog geen onderhoudsregistraties.',
      lastEvent: 'Laatste registratie',
      planningSuggestion: 'persoonlijk planningsadvies, geen officieel interval',
      statusOverdue: 'Onderhoud verlopen',
      statusDuePlanning: 'Planning bekijken',
      statusSoon: 'Binnenkort onderhoud',
      statusOnTrack: 'Op schema',
      statusNoPlan: 'Geen planning',
      partsTitle: 'Passende onderdelen & onderhoudssets',
      partsLoading: 'Geverifieerde onderdelen worden geladen...',
      partsNone: 'Voor dit model is momenteel geen geverifieerde kooplink beschikbaar.',
      serviceKit: 'Onderhoudsset',
      part: 'Onderdeel',
      buyOn: 'Koop bij',
      scheduleReminder: '⏰ Herinnering plannen',
      calendar: '📅 Agenda (.ics)',
      evidenceLabel: 'Bewijsstatus',
      officialNotice: 'Officieel bevestigde gegevens, gebruikersopgaven en algemene onderhoudsadviezen blijven gescheiden. Onderhoudsadviezen zonder fabrieksbewijs zijn planningshulp, geen officiële STIHL-intervallen.',
      noneYet: 'Nog geen',
      costsLabel: 'Kosten',
      openRepairsLabel: 'Open reparaties',
      nextLabel: 'Gepland onderhoud',
      lastLabel: 'Laatste onderhoud'
    };

    const modelIntelligenceCache = new Map();
    const garageIntelligenceRequests = new Set();
    const activeMaintenancePlanByDossier = new Map();

    function formatEuro(val) {
      const n = Number(val || 0);
      const safe = Number.isFinite(n) && n >= 0 ? n : 0;
      return '€ ' + safe.toFixed(2).replace('.', ',');
    }

    function formatUsageLabel(intensity, hours) {
      const iKey = String(intensity || '').toUpperCase();
      const iLabel = iKey === 'HOBBY' ? RETENTION_TXT.hobby : (iKey === 'PRO' ? RETENTION_TXT.pro : (iKey === 'REGULAR' ? RETENTION_TXT.regular : RETENTION_TXT.notSpecified));
      if (hours !== null && hours !== undefined && hours !== '') {
        return iLabel + ' · ' + hours + ' ' + RETENTION_TXT.hoursUnit;
      }
      return iLabel;
    }

    function parsePartsInputString(raw) {
      if (!raw || !String(raw).trim()) return [];
      return String(raw)
        .split(/[,;]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 10)
        .map((item) => {
          const compact = item.replace(/\s+/g, '');
          return { part_number: compact.slice(0, 24), part_name: item.slice(0, 100) };
        });
    }

    function buildCategorySvgIcon(category = '') {
      const cat = String(category || '').toLowerCase();
      let glyph = '⚙️';
      if (/kettingzaag|säge|motorsäge|saw/i.test(cat)) glyph = '🪚';
      else if (/bosmaaier|freesense|trimmer|grastrimmer/i.test(cat)) glyph = '🌿';
      else if (/bladblazer|bläser|zuiger|sauger/i.test(cat)) glyph = '💨';
      else if (/heggenschaar|heckenschere/i.test(cat)) glyph = '✂️';
      const wrap = document.createElement('div');
      wrap.className = 'w-11 h-11 rounded-xl bg-neutral-950 border border-neutral-800 flex items-center justify-center text-xl shrink-0';
      wrap.setAttribute('aria-hidden', 'true');
      wrap.textContent = glyph;
      return wrap;
    }

    function createOfferButtonElement(offer, partNumber, modelSlug, contextLabel) {
      const a = document.createElement('a');
      a.href = offer.url;
      a.target = '_blank';
      a.rel = 'sponsored noopener noreferrer';
      const isAmz = String(offer.provider || '').toLowerCase().includes('amazon') || String(offer.marketplace || '').includes('amazon');
      a.className = 'mp-btn min-h-[44px] px-2.5 py-1.5 text-2xs font-bold no-underline';
      const mp = offer.marketplace || (isAmz ? (IS_GERMAN_LOCALE ? 'amazon.de' : 'amazon.nl') : (IS_GERMAN_LOCALE ? 'ebay.de' : 'ebay.nl'));
      const providerKey = isAmz ? 'amazon' : 'ebay';
      const providerName = isAmz ? 'Amazon' : 'eBay';
      const labelSpan = document.createElement('span');
      setMarketplaceButtonLabel(labelSpan, providerName, providerKey, mp);
      const suffixSpan = document.createElement('span');
      suffixSpan.textContent = ' (' + mp + ')';
      const arrowSpan = document.createElement('span');
      arrowSpan.setAttribute('aria-hidden', 'true');
      arrowSpan.textContent = '↗';
      a.appendChild(labelSpan);
      a.appendChild(suffixSpan);
      a.appendChild(arrowSpan);
      a.setAttribute('aria-label', providerName + ' (' + mp + ')');
      a.title = providerName + ' (' + mp + ')';
      a.dataset.marketplace = mp;
      a.dataset.provider = providerKey;
      a.dataset.offerId = offer.asin || offer.item_id || offer.listing_id || offer.offer_id || '';
      a.dataset.placement = 'primary';
      a.dataset.pageType = 'repair';
      const pkgClass = String(offer.package_class || '').toUpperCase();
      const productClass = (pkgClass === 'SERVICE_KIT' || pkgClass.includes('KIT')) ? 'kit' : ((offer.is_genuine_oem === true || offer.oem_brand_classification === 'GENUINE_STIHL') ? 'OEM' : 'aftermarket');
      a.dataset.productClass = productClass;
      a.addEventListener('click', (ev) => {
        const clickData = {
          provider: isAmz ? 'amazon' : 'ebay',
          marketplace: mp,
          part_number: partNumber || null,
          model: modelSlug || null,
          offer_type: offer.offer_type || 'DIRECT_OFFER',
          link_type: 'DIRECT_OFFER',
          offer_id: offer.asin || offer.item_id || offer.listing_id || offer.offer_id || null,
          placement: 'primary',
          product_class: productClass,
          page_type: 'repair',
          product_verified: true,
          section_context: contextLabel || 'passport_maintenance_plan'
        };
        if (window.handleAffiliateClick) window.handleAffiliateClick(a, ev, clickData);
        if (window.trackStihlEvent) {
          window.trackStihlEvent('maintenance_part_click', {
            model_slug: modelSlug || null,
            part_number: partNumber || null,
            provider: clickData.provider,
            marketplace: mp,
            section_context: contextLabel || 'passport_maintenance_plan'
          });
        }
      });
      return a;
    }

    function garageLocale() {
      return IS_GERMAN_LOCALE ? 'de-DE' : 'nl-NL';
    }

    function readServiceKitMap() {
      try {
        return JSON.parse(document.getElementById('service-kit-data')?.textContent || '{}') || {};
      } catch (err) {
        return {};
      }
    }

    function hasGarageIntel(modelSlug) {
      return modelIntelligenceCache.has(String(modelSlug || '').toLowerCase());
    }

    function isGarageOfferForActiveMarket(offer) {
      const url = String(offer?.url || '').trim();
      if (!url) return false;
      let host = '';
      try {
        host = new URL(url).hostname.toLowerCase();
      } catch {
        return false;
      }
      if (IS_GERMAN_LOCALE) return /(^|\.)amazon\.de$|(^|\.)ebay\.de$/.test(host);
      return /(^|\.)amazon\.nl$|(^|\.)ebay\.nl$/.test(host);
    }

    function filterGarageKitsForActiveMarket(kits) {
      return (Array.isArray(kits) ? kits : []).map((kit) => {
        const rawOffers = Array.isArray(kit?.offers)
          ? kit.offers
          : (Array.isArray(kit?.available_offers) ? kit.available_offers : []);
        const offers = rawOffers.filter(isGarageOfferForActiveMarket);
        return { ...kit, offers, available_offers: offers };
      });
    }

    function buildGarageModelContextBySlug(dossiers) {
      const kitMap = readServiceKitMap();
      const bySlug = {};
      for (const d of (Array.isArray(dossiers) ? dossiers : [])) {
        const slug = String(d?.identity?.model_slug || '').trim().toLowerCase();
        if (!slug || bySlug[slug]) continue;
        const intel = modelIntelligenceCache.get(slug) || null;
        const mapKits = Array.isArray(kitMap[slug]) ? kitMap[slug] : [];
        const intelKits = Array.isArray(intel?.serviceKits) ? intel.serviceKits : [];
        const rawKits = mapKits.length > 0 ? mapKits : intelKits;
        bySlug[slug] = {
          category: intel?.category || d?.identity?.category || '',
          driveClassification: intel?.driveClassification || null,
          technicalSpecs: intel?.technicalSpecs || {},
          repairIntelligence: intel?.repairIntelligence || {},
          serviceKits: filterGarageKitsForActiveMarket(rawKits),
          repairLinks: Array.isArray(intel?.repairLinks) ? intel.repairLinks : []
        };
      }
      return bySlug;
    }

    function requestGarageIntelligence(dossiers) {
      const slugs = [...new Set((Array.isArray(dossiers) ? dossiers : [])
        .map((d) => String(d?.identity?.model_slug || '').trim().toLowerCase())
        .filter(Boolean))];
      for (const slug of slugs) {
        if (modelIntelligenceCache.has(slug) || garageIntelligenceRequests.has(slug)) continue;
        garageIntelligenceRequests.add(slug);
        fetchModelIntelligence(slug).then((intel) => {
          if (intel) renderDossierList();
        }).catch(() => {});
      }
    }

    function getGarageUrgencyLabel(machine) {
      const status = machine?.maintenance_urgency_status;
      if (status === 'OVERDUE') return GARAGE_TXT.statusOverdue;
      if (status === 'DUE_FOR_PLANNING') return GARAGE_TXT.statusDuePlanning;
      if (status === 'SOON') return GARAGE_TXT.statusSoon;
      if (status === 'ON_TRACK') return GARAGE_TXT.statusOnTrack;
      return GARAGE_TXT.statusNoPlan;
    }

    function setMarketplaceButtonLabel(el, label, provider, marketplace) {
      const providerKey = String(provider || '').toLowerCase();
      const marketplaceKey = String(marketplace || '').toLowerCase();
      const isEbay = providerKey.indexOf('ebay') !== -1 || marketplaceKey.indexOf('ebay') === 0;
      const match = isEbay ? /eBay/i.exec(label) : null;
      if (!match) {
        el.textContent = label;
        return;
      }
      el.textContent = label.slice(0, match.index);
      const name = document.createElement('span');
      name.className = 'mp-ebay-name';
      ['e', 'B', 'a', 'y'].forEach((letter) => {
        const letterEl = document.createElement('span');
        letterEl.className = 'mp-ebay-' + letter.toLowerCase();
        letterEl.textContent = letter;
        name.appendChild(letterEl);
      });
      el.appendChild(name);
      el.appendChild(document.createTextNode(label.slice(match.index + match[0].length)));
    }

    function appendGarageOfferButton(parent, offer, part, dossier, idx) {
      if (!offer || !offer.url || !isGarageOfferForActiveMarket(offer)) return;
      const providerRaw = String(offer.provider || '').toLowerCase();
      const isAmz = providerRaw.includes('amazon') || String(offer.marketplace || '').toLowerCase().includes('amazon');
      const isBol = !isAmz && (providerRaw.includes('bol') || String(offer.marketplace || '').toLowerCase().includes('bol'));
      const provider = isAmz ? 'amazon' : (isBol ? 'bol' : 'ebay');
      const fallbackMarketplace = isBol ? 'bol.com' : (IS_GERMAN_LOCALE ? (isAmz ? 'amazon.de' : 'ebay.de') : (isAmz ? 'amazon.nl' : 'ebay.nl'));
      const marketplace = offer.marketplace || fallbackMarketplace;
      const providerLabel = isAmz ? 'Amazon' : (isBol ? 'Bol' : 'eBay');
      const slug = dossier?.identity?.model_slug || null;
      const partNumber = part.part_number || '';
      const offerId = offer.asin || offer.item_id || offer.listing_id || offer.offer_id || '';
      const placement = idx === 0 ? 'primary' : 'alternative';
      const productClass = part.is_service_kit ? 'kit' : ((offer.is_genuine_oem === true || offer.oem_brand_classification === 'GENUINE_STIHL') ? 'OEM' : 'aftermarket');
      const link = document.createElement('a');
      link.href = offer.url;
      link.target = '_blank';
      link.rel = 'sponsored nofollow noopener';
      link.className = 'mp-btn min-h-[44px] px-3 py-2 text-2xs font-semibold no-underline';
      const partnerName = provider === 'bol' ? 'Bol' : providerLabel;
      const cta = GARAGE_TXT.buyOn + ' ' + partnerName;
      const labelSpan = document.createElement('span');
      setMarketplaceButtonLabel(labelSpan, cta, provider, marketplace);
      const arrowSpan = document.createElement('span');
      arrowSpan.setAttribute('aria-hidden', 'true');
      arrowSpan.textContent = '↗';
      link.appendChild(labelSpan);
      link.appendChild(arrowSpan);
      link.setAttribute('aria-label', cta);
      link.title = cta;
      link.dataset.garageOffer = 'true';
      link.dataset.partNumber = partNumber;
      link.dataset.provider = provider;
      link.dataset.marketplace = marketplace;
      link.dataset.offerId = offerId;
      link.dataset.offerPosition = String(idx + 1);
      link.dataset.placement = placement;
      link.dataset.productClass = productClass;
      link.dataset.pageType = 'repair';
      link.dataset.sectionContext = 'machinegarage';
      link.dataset.modelSlug = slug || '';
      link.addEventListener('click', (ev) => {
        const clickData = {
          provider,
          marketplace,
          part_number: partNumber || null,
          model: part.part_name || slug || null,
          model_slug: slug || null,
          offer_type: part.is_service_kit ? 'SERVICE_KIT' : 'DIRECT_OFFER',
          match_type: part.is_service_kit ? 'SERVICE_KIT' : (offer.match_type || 'DIRECT_OFFER'),
          link_type: 'DIRECT_OFFER',
          is_genuine_oem: part.is_service_kit ? Boolean(offer.is_genuine_oem) : (offer.is_genuine_oem === true),
          package_class: part.is_service_kit ? 'SERVICE_KIT' : (offer.package_class || undefined),
          offer_id: offerId || null,
          placement,
          product_class: productClass,
          page_type: 'repair',
          offer_position: idx + 1,
          section_context: 'machinegarage',
          product_verified: true
        };
        if (typeof window.handleAffiliateClick === 'function') window.handleAffiliateClick(link, ev, clickData);
        if (window.trackStihlEvent) {
          window.trackStihlEvent('machinegarage_affiliate_click', {
            model_slug: slug || null,
            part_number: partNumber || null,
            provider,
            marketplace,
            section_context: 'machinegarage',
            action_context: 'garage_card_offer'
          });
        }
      });
      parent.appendChild(link);
    }

    function buildGarageHistoryBlock(garageMachine) {
      if (!garageMachine) return null;
      const history = Array.isArray(garageMachine.maintenance_history) ? garageMachine.maintenance_history : [];
      const openRepairs = Array.isArray(garageMachine.open_repair_items) ? garageMachine.open_repair_items : [];
      const block = document.createElement('div');
      block.className = 'mt-2 pt-2 border-t border-neutral-800/70 space-y-1.5';
      block.dataset.garageHistoryList = 'true';
      const head = document.createElement('p');
      head.className = 'text-3xs font-bold uppercase tracking-wider text-neutral-400';
      head.textContent = GARAGE_TXT.history;
      block.appendChild(head);
      if (history.length === 0) {
        const none = document.createElement('p');
        none.className = 'text-2xs text-neutral-500';
        none.textContent = GARAGE_TXT.noHistory;
        block.appendChild(none);
      } else {
        const list = document.createElement('div');
        list.className = 'space-y-1';
        for (const ev of history) {
          const row = document.createElement('div');
          row.className = 'flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-2xs text-neutral-300';
          row.dataset.garageHistoryEvent = ev.date || '';
          const date = document.createElement('span');
          date.className = 'font-mono text-neutral-400';
          date.textContent = ev.date || '';
          const label = document.createElement('span');
          label.className = 'text-neutral-200 break-words';
          label.textContent = ev.label || ev.type || '';
          row.appendChild(date);
          row.appendChild(label);
          if (ev.cost_eur !== null && ev.cost_eur !== undefined) {
            const cost = document.createElement('span');
            cost.className = 'font-mono text-emerald-300 font-bold';
            cost.textContent = formatEuro(ev.cost_eur);
            row.appendChild(cost);
          }
          list.appendChild(row);
        }
        block.appendChild(list);
      }
      if (openRepairs.length > 0) {
        const repHead = document.createElement('p');
        repHead.className = 'text-3xs font-bold uppercase tracking-wider text-amber-300 pt-1';
        repHead.textContent = GARAGE_TXT.openRepairsLabel;
        block.appendChild(repHead);
        const repList = document.createElement('div');
        repList.className = 'space-y-1';
        for (const rep of openRepairs) {
          const row = document.createElement('div');
          row.className = 'flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-2xs text-neutral-300';
          row.dataset.garageOpenRepair = rep.id || '';
          const status = document.createElement('span');
          status.className = 'font-mono text-amber-300 font-bold';
          status.textContent = RETENTION_TXT.statusLabels[rep.status] || rep.status || '';
          const text = document.createElement('span');
          text.className = 'text-neutral-200 break-words';
          text.textContent = (rep.date ? rep.date + ' · ' : '') + (rep.symptom_title || '');
          row.appendChild(status);
          row.appendChild(text);
          repList.appendChild(row);
        }
        block.appendChild(repList);
      }
      return block;
    }

    function buildGaragePartsBlock(garageMachine, dossier) {
      if (!garageMachine) return null;
      const block = document.createElement('div');
      block.className = 'mt-2 pt-2 border-t border-neutral-800/70 space-y-1.5';
      block.dataset.garageParts = 'true';
      const head = document.createElement('p');
      head.className = 'text-3xs font-bold uppercase tracking-wider text-orange-400';
      head.textContent = GARAGE_TXT.partsTitle;
      block.appendChild(head);
      const parts = Array.isArray(garageMachine.relevant_parts) ? garageMachine.relevant_parts : [];
      if (parts.length === 0) {
        const none = document.createElement('p');
        none.className = 'text-2xs text-neutral-500';
        none.textContent = hasGarageIntel(garageMachine.model_slug) ? GARAGE_TXT.partsNone : GARAGE_TXT.partsLoading;
        block.appendChild(none);
        return block;
      }
      const list = document.createElement('div');
      list.className = 'space-y-1.5';
      parts.forEach((part) => {
        const row = document.createElement('div');
        row.className = 'rounded-lg bg-neutral-950 border border-neutral-800 p-2 space-y-1 min-w-0';
        row.dataset.garagePart = part.part_number || '';
        const label = document.createElement('p');
        label.className = 'text-2xs text-neutral-200 font-bold break-words';
        const pn = part.part_number_display || part.part_number || '';
        label.textContent = (part.is_service_kit ? GARAGE_TXT.serviceKit : GARAGE_TXT.part) + ' ' + pn + (part.part_name ? ' · ' + String(part.part_name).slice(0, 64) : '');
        row.appendChild(label);
        const offersWrap = document.createElement('div');
        offersWrap.className = 'flex flex-wrap items-center gap-1.5';
        (Array.isArray(part.available_offers) ? part.available_offers : []).slice(0, 2).forEach((offer, idx) => {
          appendGarageOfferButton(offersWrap, offer, part, dossier, idx);
        });
        if (offersWrap.childNodes.length > 0) row.appendChild(offersWrap);
        // Phase 137: save this fitment-proven part to the local parts list.
        const pslBtn = document.createElement('button');
        pslBtn.type = 'button';
        pslBtn.dataset.pslSave = 'true';
        pslBtn.dataset.partNumber = part.part_number || '';
        pslBtn.dataset.partName = String(part.part_name || '').slice(0, 160);
        pslBtn.dataset.modelSlug = String(garageMachine.model_slug || '').toLowerCase();
        pslBtn.dataset.modelName = String(garageMachine.model_name || '');
        pslBtn.dataset.fitmentProven = 'true';
        pslBtn.className = 'inline-flex items-center min-h-[36px] px-2.5 py-1 rounded-lg border border-orange-500/40 bg-orange-500/10 hover:bg-orange-500/20 text-2xs font-bold text-orange-200 cursor-pointer';
        pslBtn.textContent = IS_GERMAN_LOCALE ? 'Teil merken' : 'Onderdeel bewaren';
        row.appendChild(pslBtn);
        list.appendChild(row);
      });
      block.appendChild(list);
      return block;
    }

    function isChainsawGarageDossier(d) {
      const catSlug = String(d?.identity?.category_slug || '').toLowerCase();
      const catLabel = String(d?.identity?.category || '').toLowerCase();
      if (/hoogsnoeier|snoeizaag|hochentaster|heckenschere|pole pruner|pruning saw/.test(catLabel)) return false;
      if (/kettingzaag|motorsäge|motorsaege|chainsaw/.test(catLabel)) return true;
      return catSlug === 'kettingzagen' || catSlug === 'accu-kettingzagen';
    }

    function buildGarageChainFollowUpHref(dossier) {
      const fallback = IS_GERMAN_LOCALE
        ? '/de/modelle/'
        : '/onderdelen/?q=zaagketting&category=zaaguitrusting&machine_type=kettingzagen';
      if (!dossier) return fallback;
      const slug = dossier.identity?.model_slug || '';
      const partsHref = buildModelPartsHref(slug, dossier.identity?.category_slug || 'kettingzagen');
      if (!partsHref) return fallback;
      const variant = String(dossier.identity?.variant || '').trim();
      return variant ? partsHref + '?variant=' + encodeURIComponent(variant) : partsHref;
    }

    function applyGarageChainVideoDossier(trigger, dossier) {
      if (!trigger) return;
      trigger.setAttribute('data-video-followup-href', buildGarageChainFollowUpHref(dossier));
      if (dossier && dossier.identity?.model_slug) {
        trigger.setAttribute('data-video-model', String(dossier.identity.model_slug));
      } else {
        trigger.removeAttribute('data-video-model');
      }
    }

    // One shared chain-video trigger on the passport hub. When the visitor owns
    // chainsaw dossiers it follows the selected machine and variant; otherwise it
    // keeps the generic chain-finder follow-up.
    function renderMachinegarageChainVideo(dossiers) {
      const host = document.querySelector('[data-machinegarage-chain-video="true"]');
      if (!host) return;
      const trigger = host.querySelector('[data-machinegarage-chain-video-slot="true"] button[data-instruction-video-open]');
      if (!trigger) return;
      const chainDossiers = (Array.isArray(dossiers) ? dossiers : []).filter(isChainsawGarageDossier);
      const picker = host.querySelector('[data-machinegarage-chain-machine-picker="true"]');
      const previousId = picker?.querySelector('select')?.value || '';
      if (picker) picker.replaceChildren();
      let selected = chainDossiers[0] || null;
      if (picker && chainDossiers.length > 1) {
        const label = document.createElement('label');
        label.className = 'text-2xs text-neutral-400 flex items-center gap-2';
        label.textContent = IS_GERMAN_LOCALE ? 'Maschine: ' : 'Machine: ';
        const select = document.createElement('select');
        select.dataset.machinegarageChainSelect = 'true';
        select.className = 'min-h-[36px] max-w-full rounded-lg bg-neutral-950 border border-neutral-700 px-2 py-1 text-2xs text-neutral-100';
        chainDossiers.forEach((d) => {
          const opt = document.createElement('option');
          const id = d.dossier_id || '';
          opt.value = id;
          const modelLabel = d.identity?.nickname
            ? d.identity.nickname + ' · STIHL ' + (d.identity.model_name || '')
            : 'STIHL ' + (d.identity?.model_name || '');
          const variantLabel = d.identity?.variant ? ' (' + d.identity.variant + ')' : '';
          opt.textContent = (modelLabel + variantLabel).trim();
          if (previousId && id === previousId) selected = d;
          select.appendChild(opt);
        });
        if (selected) select.value = selected.dossier_id || '';
        select.addEventListener('change', () => {
          const next = chainDossiers.find((d) => (d.dossier_id || '') === select.value) || chainDossiers[0] || null;
          applyGarageChainVideoDossier(trigger, next);
        });
        label.appendChild(select);
        picker.appendChild(label);
      }
      applyGarageChainVideoDossier(trigger, selected);
    }

    function isPetrolChainsawGarageDossier(d) {
      if (!isChainsawGarageDossier(d)) return false;
      const catSlug = String(d?.identity?.category_slug || '').toLowerCase();
      const catLabel = String(d?.identity?.category || '').toLowerCase();
      const modelName = String(d?.identity?.model_name || '').toLowerCase().trim();
      if (catSlug === 'accu-kettingzagen' || /accu|akku|batter|elektro|electric/.test(catLabel)) return false;
      if (/^(msa|mse|e)[ ]*[0-9]/i.test(modelName)) return false;
      return true;
    }

    function buildGarageStartFollowUpHref(dossier) {
      const base = IS_GERMAN_LOCALE
        ? '/de/ratgeber/stihl-motorsaege-springt-nicht-an/'
        : '/gidsen/stihl-kettingzaag-start-niet/';
      const slug = String(dossier?.identity?.model_slug || '').trim();
      if (!slug) return base + '#diagnose';
      let href = base + '?' + (IS_GERMAN_LOCALE ? 'modell=' : 'model=') + encodeURIComponent(slug);
      const variant = String(dossier?.identity?.variant || '').trim();
      if (variant) href += '&' + (IS_GERMAN_LOCALE ? 'variante=' : 'variant=') + encodeURIComponent(variant);
      return href + '#diagnose';
    }

    function applyGarageStartVideoDossier(trigger, dossier) {
      if (!trigger) return;
      trigger.setAttribute('data-video-followup-href', buildGarageStartFollowUpHref(dossier));
      if (dossier && dossier.identity?.model_slug) {
        trigger.setAttribute('data-video-model', String(dossier.identity.model_slug));
      } else {
        trigger.removeAttribute('data-video-model');
      }
    }

    // Start videos are compact link triggers. The block stays hidden when the
    // garage only contains battery/electric or non-chainsaw machines.
    function renderMachinegarageStartVideo(dossiers) {
      const host = document.querySelector('[data-machinegarage-start-video="true"]');
      if (!host) return;
      const all = Array.isArray(dossiers) ? dossiers : [];
      const petrolDossiers = all.filter(isPetrolChainsawGarageDossier);
      if (all.length > 0 && petrolDossiers.length === 0) {
        host.classList.add('hidden');
        host.setAttribute('data-machinegarage-start-hidden', 'true');
        return;
      }
      host.classList.remove('hidden');
      host.removeAttribute('data-machinegarage-start-hidden');
      const picker = host.querySelector('[data-machinegarage-start-machine-picker="true"]');
      const triggers = host.querySelectorAll('[data-machinegarage-start-video-slot="true"] button[data-instruction-video-open]');
      const previousId = picker?.querySelector('select')?.value || '';
      if (picker) picker.replaceChildren();
      let selected = petrolDossiers[0] || null;
      if (picker && petrolDossiers.length > 1) {
        const label = document.createElement('label');
        label.className = 'text-2xs text-neutral-400 flex items-center gap-2';
        label.textContent = IS_GERMAN_LOCALE ? 'Maschine: ' : 'Machine: ';
        const select = document.createElement('select');
        select.dataset.machinegarageStartSelect = 'true';
        select.className = 'min-h-[36px] max-w-full rounded-lg bg-neutral-950 border border-neutral-700 px-2 py-1 text-2xs text-neutral-100';
        petrolDossiers.forEach((d) => {
          const opt = document.createElement('option');
          const id = d.dossier_id || '';
          opt.value = id;
          const modelLabel = d.identity?.nickname
            ? d.identity.nickname + ' · STIHL ' + (d.identity.model_name || '')
            : 'STIHL ' + (d.identity?.model_name || '');
          const variantLabel = d.identity?.variant ? ' (' + d.identity.variant + ')' : '';
          opt.textContent = (modelLabel + variantLabel).trim();
          if (previousId && id === previousId) selected = d;
          select.appendChild(opt);
        });
        if (selected) select.value = selected.dossier_id || '';
        select.addEventListener('change', () => {
          const next = petrolDossiers.find((d) => (d.dossier_id || '') === select.value) || petrolDossiers[0] || null;
          triggers.forEach((trigger) => applyGarageStartVideoDossier(trigger, next));
        });
        label.appendChild(select);
        picker.appendChild(label);
      }
      triggers.forEach((trigger) => applyGarageStartVideoDossier(trigger, selected));
    }

    function downloadGarageCalendar(dossier) {
      if (!dossier) return;
      const context = buildGarageModelContextBySlug([dossier]);
      const ics = buildMachineGarageCalendarIcs({
        dossier,
        modelContext: context[String(dossier?.identity?.model_slug || '').toLowerCase()] || {},
        locale: garageLocale(),
        todayStr: getLocalTodayString()
      });
      if (!ics) return;
      const slug = dossier?.identity?.model_slug || 'machine';
      const fileName = IS_GERMAN_LOCALE
        ? 'stihl-' + slug + '-kalender.ics'
        : 'stihl-' + slug + '-agenda.ics';
      downloadTextFile(ics, fileName, 'text/calendar;charset=utf-8');
      window.trackStihlEvent?.('machinegarage_calendar_export', {
        model_slug: slug,
        action_context: 'garage_card_ics',
        section_context: 'machinegarage'
      });
    }

    function renderGarageOverview(garage, dossiers) {
      const container = document.getElementById('machinegarage-overview-body');
      if (!container) return;
      container.replaceChildren();
      const list = Array.isArray(garage?.machines) ? garage.machines : [];
      if (list.length === 0) {
        const title = document.createElement('p');
        title.className = 'text-sm font-bold text-white';
        title.textContent = GARAGE_TXT.overviewEmptyTitle;
        const desc = document.createElement('p');
        desc.className = 'text-xs text-neutral-300 leading-relaxed';
        desc.textContent = GARAGE_TXT.overviewEmptyDesc;
        const actions = document.createElement('div');
        actions.className = 'flex flex-wrap gap-2 pt-1';
        const createBtn = document.createElement('button');
        createBtn.type = 'button';
        createBtn.className = 'bg-orange-600 hover:bg-orange-500 text-white font-bold text-xs px-4 py-2.5 rounded-xl cursor-pointer';
        createBtn.textContent = IS_GERMAN_LOCALE ? 'Maschinenpass erstellen' : 'Machinepaspoort maken';
        createBtn.addEventListener('click', () => document.getElementById('btn-open-add')?.click());
        const serialLink = document.createElement('a');
        serialLink.href = IS_GERMAN_LOCALE ? '/de/seriennummer/' : '/#decoder';
        serialLink.className = 'text-orange-300 hover:text-orange-200 font-bold text-xs px-4 py-2.5 rounded-xl border border-orange-500/35 bg-orange-950/30 no-underline inline-flex items-center';
        serialLink.textContent = IS_GERMAN_LOCALE ? 'Seriennummer prüfen' : 'Serienummer controleren';
        actions.appendChild(createBtn);
        actions.appendChild(serialLink);
        container.appendChild(title);
        container.appendChild(desc);
        container.appendChild(actions);
        renderMachinegarageChainVideo([]);
        renderMachinegarageStartVideo([]);
        return;
      }
      const summary = garage.summary || {};
      const statDefs = [
        ['machines', GARAGE_TXT.summaryMachines, String(summary.machine_count ?? list.length)],
        ['overdue', GARAGE_TXT.summaryOverdue, String(summary.overdue_reminders ?? 0)],
        ['soon', GARAGE_TXT.summarySoon, String(summary.soon_reminders ?? 0)],
        ['open_repairs', GARAGE_TXT.summaryOpenRepairs, String(summary.open_repairs ?? 0)],
        ['costs', GARAGE_TXT.summaryCosts, formatEuro(summary.total_cost_eur ?? 0)],
        ['parts', GARAGE_TXT.summaryParts, String(summary.machines_with_relevant_parts ?? 0) + ' / ' + String(summary.machine_count ?? list.length)]
      ];
      const statGrid = document.createElement('div');
      statGrid.className = 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2';
      for (const [key, label, value] of statDefs) {
        const stat = document.createElement('div');
        stat.className = 'rounded-xl bg-neutral-950 border border-neutral-800 p-2.5 min-w-0';
        stat.dataset.garageStat = key;
        const v = document.createElement('span');
        v.className = 'block text-base font-black text-white font-mono break-words';
        v.textContent = value;
        const l = document.createElement('span');
        l.className = 'block text-3xs text-neutral-400 leading-tight';
        l.textContent = label;
        stat.appendChild(v);
        stat.appendChild(l);
        statGrid.appendChild(stat);
      }
      container.appendChild(statGrid);

      const actionsTitle = document.createElement('p');
      actionsTitle.className = 'text-3xs font-bold uppercase tracking-wider text-neutral-400 pt-1';
      actionsTitle.textContent = GARAGE_TXT.nextActionsTitle;
      container.appendChild(actionsTitle);
      const actionList = document.createElement('div');
      actionList.className = 'space-y-2';
      const dossierById = new Map((Array.isArray(dossiers) ? dossiers : []).map((d) => [d.dossier_id || d.id, d]));
      for (const m of list) {
        const row = document.createElement('div');
        row.className = 'rounded-xl bg-neutral-950 border border-neutral-800 p-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between';
        row.dataset.garageOverviewMachine = m.dossier_id || '';
        const left = document.createElement('div');
        left.className = 'min-w-0 space-y-0.5';
        const name = document.createElement('p');
        name.className = 'text-xs font-bold text-white break-words';
        name.textContent = m.nickname ? (m.nickname + ' · STIHL ' + m.model_name) : ('STIHL ' + m.model_name);
        const status = document.createElement('p');
        status.className = 'text-2xs text-orange-300 font-bold';
        status.textContent = getGarageUrgencyLabel(m) + ' · ' + GARAGE_TXT.openRepairsLabel + ': ' + (m.open_repairs || 0) + ' · ' + GARAGE_TXT.costsLabel + ': ' + formatEuro(m.total_cost_eur || 0);
        const dates = document.createElement('p');
        dates.className = 'text-2xs text-neutral-400 font-mono break-words';
        dates.textContent = GARAGE_TXT.lastLabel + ': ' + (m.effective_last_service_date || GARAGE_TXT.noneYet) + ' · ' + GARAGE_TXT.nextLabel + ': ' + (m.next_calendar_date || GARAGE_TXT.noneYet);
        left.appendChild(name);
        left.appendChild(status);
        left.appendChild(dates);
        const btns = document.createElement('div');
        btns.className = 'flex flex-wrap gap-1.5 shrink-0';
        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 text-2xs font-bold py-2 px-3 rounded-xl cursor-pointer';
        openBtn.textContent = GARAGE_TXT.openGarage;
        openBtn.addEventListener('click', () => openDossierDetail(m.dossier_id));
        btns.appendChild(openBtn);
        const passBtn = document.createElement('button');
        passBtn.type = 'button';
        passBtn.className = 'bg-orange-600/20 hover:bg-orange-600 text-orange-300 hover:text-white border border-orange-500/30 text-2xs font-bold py-2 px-3 rounded-xl cursor-pointer';
        passBtn.textContent = GARAGE_TXT.viewPassport;
        passBtn.addEventListener('click', () => openPassportModal(m.dossier_id));
        btns.appendChild(passBtn);
        if (m.calendar_export_available) {
          const calBtn = document.createElement('button');
          calBtn.type = 'button';
          calBtn.className = 'bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 text-2xs font-bold py-2 px-3 rounded-xl cursor-pointer';
          calBtn.textContent = GARAGE_TXT.calendar;
          calBtn.addEventListener('click', () => downloadGarageCalendar(dossierById.get(m.dossier_id)));
          btns.appendChild(calBtn);
        }
        row.appendChild(left);
        row.appendChild(btns);
        actionList.appendChild(row);
      }
      container.appendChild(actionList);
      const notice = document.createElement('p');
      notice.className = 'text-3xs text-neutral-500 leading-relaxed pt-1';
      notice.textContent = GARAGE_TXT.officialNotice;
      container.appendChild(notice);
      renderMachinegarageChainVideo(Array.isArray(dossiers) ? dossiers : []);
      renderMachinegarageStartVideo(Array.isArray(dossiers) ? dossiers : []);
    }

    async function fetchModelIntelligence(modelSlug, variant, variantUnconfirmed) {
      const slugKey = String(modelSlug || '').toLowerCase();
      if (!slugKey) return null;
      const variantRaw = String(variant || '').trim();
      const unconfirmed = Boolean(variantUnconfirmed);
      const key = slugKey + '|' + variantRaw.toLowerCase() + '|' + (unconfirmed ? 'unconfirmed' : 'confirmed');
      if (modelIntelligenceCache.has(key)) return modelIntelligenceCache.get(key);
      try {
        let apiUrl = '/api/passport/model-intelligence?slug=' + encodeURIComponent(slugKey) + '&market=' + ACTIVE_MARKET;
        if (variantRaw) apiUrl += '&variant=' + encodeURIComponent(variantRaw);
        if (unconfirmed) apiUrl += '&variant_unconfirmed=1';
        const resp = await fetch(apiUrl);
        if (!resp.ok) return null;
        const json = await resp.json();
        if (json && json.success) {
          modelIntelligenceCache.set(key, json);
          return json;
        }
      } catch {}
      return null;
    }
    function dossierVariantArgs(dossier) {
      return [
        dossier?.identity?.variant || dossier?.machine?.variant || '',
        Boolean(dossier?.machine?.variant_unconfirmed || dossier?.identity?.identity_status === 'VARIANT_UNCONFIRMED')
      ];
    }

    function refreshDossierSummaryCounts(dossier) {
      if (!dossier) return;
      const totalEur = calculateDossierTotalCostEur(dossier);
      const totalEl = document.getElementById('detail-total-cost-text');
      if (totalEl) totalEl.textContent = formatEuro(totalEur);
      const openRep = Array.isArray(dossier.repairs)
        ? dossier.repairs.filter((r) => r.status === 'OPEN' || r.status === 'IN_PROGRESS' || r.status === 'UNRESOLVED').length
        : 0;
      const openEl = document.getElementById('detail-open-repairs-text');
      if (openEl) openEl.textContent = RETENTION_TXT.openRepairsPrefix + openRep;
      const pdEl = document.getElementById('detail-purchase-date-text');
      if (pdEl) pdEl.textContent = dossier.machine?.purchase_date || RETENTION_TXT.notSpecified;
      const usageEl = document.getElementById('detail-usage-text');
      if (usageEl) usageEl.textContent = formatUsageLabel(dossier.machine?.usage_intensity, dossier.machine?.operating_hours);
    }

    function renderMaintenancePlanForDossier(dossier, intel) {
      const container = document.getElementById('detail-maintenance-plan-container');
      if (!container) return;
      container.replaceChildren();

      const plan = buildPersonalMaintenancePlan({
        modelSlug: dossier.identity?.model_slug,
        modelName: dossier.identity?.model_name,
        category: dossier.identity?.category,
        driveClassification: intel?.driveClassification || resolveMachineClassification({
          identityStatus: dossier.identity?.identity_status || 'USER_CONFIRMED_MODEL',
          resolvedModel: dossier.identity?.model_name,
          modelKey: dossier.identity?.variant || dossier.identity?.model_name,
          category: dossier.identity?.category
        }),
        technicalSpecs: intel?.technicalSpecs || {},
        repairIntelligence: intel?.repairIntelligence || {},
        dossier,
        serviceKits: intel?.serviceKits || [],
        repairLinks: intel?.repairLinks || [],
        locale: PASSPORT_LOCALE,
        todayStr: getLocalTodayString()
      });

      activeMaintenancePlanByDossier.set(dossier.dossier_id, plan);

      // Next check summary box
      const checkBox = document.createElement('div');
      checkBox.className = 'p-2.5 rounded-lg bg-neutral-900 border border-neutral-800 flex flex-wrap items-center justify-between gap-2';
      const checkLeft = document.createElement('div');
      const checkTitle = document.createElement('span');
      checkTitle.className = 'text-2xs font-bold text-orange-300 block';
      checkTitle.textContent = RETENTION_TXT.planningCheckTitle + ': ' + (plan.suggested_planning_check?.label || '');
      const checkDisc = document.createElement('span');
      checkDisc.className = 'text-3xs text-neutral-400 block';
      checkDisc.textContent = plan.disclaimer || '';
      checkLeft.appendChild(checkTitle);
      checkLeft.appendChild(checkDisc);
      checkBox.appendChild(checkLeft);
      container.appendChild(checkBox);

      // Official intervals section (if any documented) vs explicit absence notice
      const offTitle = document.createElement('h5');
      offTitle.className = 'text-3xs font-bold uppercase tracking-wider text-emerald-400 pt-1';
      offTitle.textContent = RETENTION_TXT.officialSectionTitle;
      container.appendChild(offTitle);

      if (plan.has_official_intervals && plan.official_intervals.length > 0) {
        const offList = document.createElement('div');
        offList.className = 'space-y-1.5';
        for (const item of plan.official_intervals) {
          const row = document.createElement('div');
          row.className = 'p-2 rounded-lg bg-emerald-950/20 border border-emerald-800/40 space-y-1';
          const hdr = document.createElement('div');
          hdr.className = 'flex flex-wrap items-center justify-between gap-1 text-2xs';
          const intvSpan = document.createElement('span');
          intvSpan.className = 'font-bold text-emerald-300';
          intvSpan.textContent = item.interval;
          const badge = document.createElement('span');
          badge.className = 'text-3xs font-mono px-1.5 py-0.5 rounded bg-emerald-900/60 text-emerald-200';
          badge.textContent = item.evidence_label || item.evidence_type || 'OFFICIAL_STIHL_DOCUMENTED';
          hdr.appendChild(intvSpan);
          hdr.appendChild(badge);
          const taskP = document.createElement('p');
          taskP.className = 'text-2xs text-neutral-200';
          taskP.textContent = item.task;
          row.appendChild(hdr);
          row.appendChild(taskP);

          if (Array.isArray(item.recommended_parts) && item.recommended_parts.length > 0) {
            const pRow = document.createElement('div');
            pRow.className = 'flex flex-wrap items-center gap-1.5 pt-1';
            for (const mp of item.recommended_parts) {
              const pnSpan = document.createElement('span');
              pnSpan.className = 'text-3xs font-mono text-neutral-300 bg-neutral-900 px-1.5 py-0.5 rounded border border-neutral-800';
              pnSpan.textContent = (mp.part_number_display || mp.part_number) + ' · ' + (mp.part_name || '').slice(0, 32);
              pRow.appendChild(pnSpan);
              for (const off of (mp.available_offers || []).slice(0, 2)) {
                pRow.appendChild(createOfferButtonElement(off, mp.part_number, dossier.identity?.model_slug, 'passport_official_interval'));
              }
            }
            row.appendChild(pRow);
          }
          offList.appendChild(row);
        }
        container.appendChild(offList);
      } else if (plan.no_official_intervals_notice) {
        const noticeP = document.createElement('p');
        noticeP.className = 'text-2xs text-amber-300 bg-amber-950/30 border border-amber-700/50 rounded-lg p-2.5';
        noticeP.textContent = plan.no_official_intervals_notice;
        container.appendChild(noticeP);
      }

      // General guidance section (always strictly separated)
      if (Array.isArray(plan.general_guidance) && plan.general_guidance.length > 0) {
        const genTitle = document.createElement('h5');
        genTitle.className = 'text-3xs font-bold uppercase tracking-wider text-neutral-400 pt-1';
        genTitle.textContent = RETENTION_TXT.generalSectionTitle;
        container.appendChild(genTitle);

        const genList = document.createElement('div');
        genList.className = 'space-y-1.5';
        for (const g of plan.general_guidance) {
          const row = document.createElement('div');
          row.className = 'p-2 rounded-lg bg-neutral-900/70 border border-neutral-800 space-y-1';
          const hdr = document.createElement('div');
          hdr.className = 'flex items-center justify-between gap-2 text-2xs';
          const cSpan = document.createElement('span');
          cSpan.className = 'font-bold text-neutral-200';
          cSpan.textContent = g.interval || '';
          const bSpan = document.createElement('span');
          bSpan.className = 'text-3xs font-mono px-1.5 py-0.5 rounded bg-neutral-800 text-neutral-400';
          bSpan.textContent = g.evidence_label || g.evidence_type || 'GENERAL_GUIDANCE';
          hdr.appendChild(cSpan);
          hdr.appendChild(bSpan);
          const tP = document.createElement('p');
          tP.className = 'text-2xs text-neutral-300';
          tP.textContent = g.task;
          row.appendChild(hdr);
          row.appendChild(tP);
          if (Array.isArray(g.recommended_parts) && g.recommended_parts.length > 0) {
            const pRow = document.createElement('div');
            pRow.className = 'flex flex-wrap items-center gap-1.5 pt-1';
            for (const mp of g.recommended_parts) {
              const pnSpan = document.createElement('span');
              pnSpan.className = 'text-3xs font-mono text-neutral-300 bg-neutral-950 px-1.5 py-0.5 rounded border border-neutral-800';
              pnSpan.textContent = (mp.part_number_display || mp.part_number) + ' · ' + (mp.part_name || '').slice(0, 32);
              pRow.appendChild(pnSpan);
              for (const off of (mp.available_offers || []).slice(0, 2)) {
                pRow.appendChild(createOfferButtonElement(off, mp.part_number, dossier.identity?.model_slug, 'passport_general_guidance'));
              }
            }
            row.appendChild(pRow);
          }
          genList.appendChild(row);
        }
        container.appendChild(genList);
      }

      // Direct Service Kits commercial section inside Maintenance Plan
      if (Array.isArray(plan.service_kits) && plan.service_kits.length > 0) {
        const kitTitle = document.createElement('h5');
        kitTitle.className = 'text-3xs font-bold uppercase tracking-wider text-orange-400 pt-1';
        kitTitle.textContent = RETENTION_TXT.matchingKitsTitle;
        container.appendChild(kitTitle);
        for (const kit of plan.service_kits) {
          const kDiv = document.createElement('div');
          kDiv.className = 'p-2 rounded-lg bg-neutral-900 border border-orange-500/30 flex flex-wrap items-center justify-between gap-2';
          const kTxt = document.createElement('span');
          kTxt.className = 'text-2xs text-white font-bold';
          kTxt.textContent = 'Service Kit ' + (kit.kit_number || '') + (kit.part_number_formatted ? ' (' + kit.part_number_formatted + ')' : '');
          kDiv.appendChild(kTxt);
          const kBtns = document.createElement('div');
          kBtns.className = 'flex flex-wrap items-center gap-1.5';
          for (const off of (kit.available_offers || []).slice(0, 2)) {
            kBtns.appendChild(createOfferButtonElement(off, kit.part_number, dossier.identity?.model_slug, 'passport_plan_service_kit'));
          }
          kDiv.appendChild(kBtns);
          container.appendChild(kDiv);
        }
      }
      renderMaintenanceCommerceForDossier(dossier, intel, container);
    }

    function renderMaintenanceCommerceForDossier(dossier, intel, container) {
      const m = intel && intel.maintenance;
      if (!m || !m.available || !container) return;
      const norm = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
      const suppliedRaw = (dossier && dossier.identity && dossier.identity.variant) || (dossier && dossier.machine && dossier.machine.variant) || '';
      const supplied = norm(suppliedRaw);
      const unconfirmed = Boolean((dossier && dossier.machine && dossier.machine.variant_unconfirmed) || (dossier && dossier.identity && dossier.identity.identity_status === 'VARIANT_UNCONFIRMED'));
      const modelVariant = norm(m.variant_key);
      const hasVariantSpecific = Boolean(m.has_variant_scoped_data) || (m.items || []).some((i) => i.variant_scope === 'VARIANT');
      let mismatch = false;
      if (hasVariantSpecific) {
        if (unconfirmed || !supplied) mismatch = true;
        else if (modelVariant && modelVariant !== 'base' && !supplied.includes(modelVariant)) mismatch = true;
      }
      const items = mismatch ? (m.items || []).filter((i) => i.variant_scope !== 'VARIANT') : (m.items || []);
      const intervals = Array.isArray(m.intervals) ? m.intervals : [];
      if (items.length === 0 && intervals.length === 0 && !hasVariantSpecific) return;

      const wrap = document.createElement('div');
      wrap.className = 'pt-2 border-t border-neutral-800 space-y-2';
      wrap.dataset.maintenanceCommerce = 'passport';
      wrap.dataset.maintenanceLocale = m.labels && m.labels.manualLinkPrefix === 'Anleitung S.' ? 'de' : 'nl';

      const h5 = document.createElement('h5');
      h5.className = 'text-2xs font-bold uppercase tracking-wider text-orange-400';
      h5.textContent = m.title || '';
      wrap.appendChild(h5);

      const intro = document.createElement('p');
      intro.className = 'text-3xs text-neutral-400 leading-relaxed';
      intro.textContent = (m.labels && m.labels.intro) || m.intro || '';
      wrap.appendChild(intro);

      const notes = [];
      if (m.notes && m.notes.model) notes.push(m.notes.model);
      if (hasVariantSpecific) {
        if (unconfirmed && m.notes && m.notes.variantUnconfirmed) notes.push(m.notes.variantUnconfirmed);
        else if (mismatch && m.notes && m.notes.variantUnknown) notes.push(m.notes.variantUnknown);
        else if (suppliedRaw && m.notes && m.notes.variantMatch) notes.push(String(m.notes.variantMatch).replace('{variant}', suppliedRaw));
      }
      if (notes.length > 0) {
        const noteBox = document.createElement('div');
        noteBox.className = 'rounded-lg border border-amber-500/30 bg-amber-950/30 px-2.5 py-1.5 text-3xs text-amber-200 space-y-0.5';
        noteBox.dataset.maintenanceUncertainty = 'true';
        for (const n of notes) {
          const p = document.createElement('p');
          p.textContent = n;
          noteBox.appendChild(p);
        }
        wrap.appendChild(noteBox);
      }

      for (const it of items) {
        const row = document.createElement('div');
        row.className = 'rounded-lg bg-neutral-900 border border-neutral-800 p-2 space-y-1';
        row.dataset.maintenanceItem = it.key || '';
        row.dataset.maintenancePartNumber = (it.parts || []).map((p) => p.part_number).join(',');

        const head = document.createElement('div');
        head.className = 'flex flex-wrap items-center gap-1.5';
        const lbl = document.createElement('span');
        lbl.className = 'text-2xs font-bold text-white';
        lbl.textContent = it.label || '';
        head.appendChild(lbl);
        const badge = document.createElement('span');
        badge.className = it.status === 'EXPLICIT_PART_AND_MODEL'
          ? 'text-3xs font-bold px-1.5 py-0.5 rounded border bg-emerald-950/50 text-emerald-300 border-emerald-700/50'
          : 'text-3xs font-bold px-1.5 py-0.5 rounded border bg-amber-950/40 text-amber-300 border-amber-700/50';
        badge.textContent = (m.labels && (it.status === 'EXPLICIT_PART_AND_MODEL' ? m.labels.proven : m.labels.specOnly)) || '';
        head.appendChild(badge);
        if (it.variant_scope === 'VARIANT' && m.labels && m.labels.variantSpecific) {
          const vb = document.createElement('span');
          vb.className = 'text-3xs font-bold px-1.5 py-0.5 rounded border bg-blue-950/40 text-blue-300 border-blue-700/50';
          vb.textContent = m.labels.variantSpecific;
          head.appendChild(vb);
        }
        row.appendChild(head);

        if (it.spec_text) {
          const sp = document.createElement('p');
          sp.className = 'text-2xs text-neutral-300';
          sp.textContent = it.spec_text;
          row.appendChild(sp);
        }
        if (it.manual && it.manual.page_url) {
          const mline = document.createElement('p');
          mline.className = 'text-3xs text-neutral-400';
          const ma = document.createElement('a');
          ma.href = it.manual.page_url;
          ma.target = '_blank';
          ma.rel = 'noopener noreferrer';
          ma.className = 'text-orange-300 hover:underline font-semibold';
          ma.dataset.maintenanceManualLink = 'true';
          ma.dataset.manualDocument = it.manual.document_id || '';
          ma.dataset.manualPage = String(it.manual.page || '');
          ma.dataset.manualRevision = it.manual.revision || '';
          ma.textContent = ((m.labels && m.labels.manualLinkPrefix) || 'Handleiding p.') + ' ' + (it.manual.page || '?') + ' ↗';
          mline.appendChild(ma);
          if (m.labels && m.labels.manualMetaTemplate) {
            const meta = document.createElement('span');
            meta.className = 'text-neutral-500';
            meta.textContent = ' · ' + m.labels.manualMetaTemplate
              .replace('{title}', it.manual.title || 'STIHL')
              .replace('{page}', String(it.manual.page || '?'))
              .replace('{rev}', it.manual.revision || '');
            mline.appendChild(meta);
          }
          row.appendChild(mline);
        }
        for (const part of (it.parts || [])) {
          const pRow = document.createElement('div');
          pRow.className = 'flex flex-wrap items-center justify-between gap-1.5 rounded bg-neutral-950 border border-neutral-800 px-2 py-1.5';
          pRow.dataset.maintenancePart = part.part_number || '';
          pRow.dataset.directOffer = (part.offers || []).length > 0 ? 'true' : 'false';
          const pLeft = document.createElement('div');
          pLeft.className = 'flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 min-w-0';
          const pName = document.createElement('span');
          pName.className = 'text-2xs font-semibold text-neutral-100';
          pName.textContent = part.label || '';
          pLeft.appendChild(pName);
          const pLink = document.createElement('a');
          pLink.href = part.href || '#';
          pLink.className = 'font-mono text-3xs font-bold text-orange-300 hover:underline';
          pLink.textContent = ((m.labels && m.labels.partOem) || 'OEM') + ' ' + (part.part_number_display || part.part_number || '');
          pLeft.appendChild(pLink);
          pRow.appendChild(pLeft);
          if ((part.offers || []).length > 0) {
            const pBtns = document.createElement('div');
            pBtns.className = 'flex flex-wrap items-center gap-1';
            pBtns.dataset.maintenanceOffers = 'true';
            for (const off of (part.offers || []).slice(0, 3)) {
              const pBtn = createOfferButtonElement(off, part.part_number, m.model_slug, 'passport_maintenance_commerce');
              pBtn.classList.add('min-h-[44px]', 'px-3');
              pBtns.appendChild(pBtn);
            }
            pRow.appendChild(pBtns);
          }
          row.appendChild(pRow);
        }
        wrap.appendChild(row);
      }

      if (intervals.length > 0) {
        const iHead = document.createElement('h6');
        iHead.className = 'text-3xs font-bold uppercase tracking-wider text-neutral-300 pt-1';
        iHead.textContent = (m.labels && m.labels.intervalsTitle) || 'Onderhoudsintervallen';
        wrap.appendChild(iHead);
        const ul = document.createElement('ul');
        ul.className = 'space-y-1 text-3xs text-neutral-300';
        for (const iv of intervals.slice(0, 4)) {
          const li = document.createElement('li');
          const strong = document.createElement('span');
          strong.className = 'font-semibold text-neutral-100';
          strong.textContent = (iv.label || '') + ': ';
          li.appendChild(strong);
          li.appendChild(document.createTextNode((iv.text || '') + ' '));
          if (iv.page_url) {
            const ia = document.createElement('a');
            ia.href = iv.page_url;
            ia.target = '_blank';
            ia.rel = 'noopener noreferrer';
            ia.className = 'text-orange-300 hover:underline font-semibold';
            ia.dataset.maintenanceIntervalPage = String(iv.page || '');
            ia.textContent = ((m.labels && m.labels.manualLinkPrefix) || 'Handleiding p.') + ' ' + (iv.page || '?') + ' ↗';
            li.appendChild(ia);
          }
          ul.appendChild(li);
        }
        wrap.appendChild(ul);
      }

      if (m.model_href && m.labels && m.labels.modelPageLink) {
        const pl = document.createElement('a');
        pl.href = m.model_href + (IS_GERMAN_LOCALE ? '#wartung-und-passende-teile' : '#onderhoud-onderdelen');
        pl.className = 'inline-flex items-center text-3xs font-semibold text-orange-300 hover:underline pt-1';
        pl.textContent = m.labels.modelPageLink;
        wrap.appendChild(pl);
      }
      if (m.disclaimer) {
        const disc = document.createElement('p');
        disc.className = 'text-3xs text-neutral-500 leading-relaxed';
        disc.textContent = m.disclaimer;
        wrap.appendChild(disc);
      }
      container.appendChild(wrap);
    }

    function renderRepairSuggestionsForSymptom(symptomId, intel, preCheckedList = []) {
      const box = document.getElementById('repair-diagnosis-suggestions');
      if (!box) return;
      box.replaceChildren();
      const syms = Array.isArray(intel?.repairSymptoms) ? intel.repairSymptoms : [];
      const found = syms.find((s) => s.id === symptomId) || null;
      if (!found) {
        box.classList.add('hidden');
        return;
      }
      box.classList.remove('hidden');

      const causesTitle = document.createElement('span');
      causesTitle.className = 'block font-bold text-amber-300';
      causesTitle.textContent = RETENTION_TXT.possibleCausesLabel;
      box.appendChild(causesTitle);

      const causeUl = document.createElement('ul');
      causeUl.className = 'list-disc list-inside text-neutral-300 space-y-0.5';
      for (const c of (found.possible_causes || [])) {
        const li = document.createElement('li');
        li.textContent = c;
        causeUl.appendChild(li);
      }
      box.appendChild(causeUl);

      if (Array.isArray(found.checks) && found.checks.length > 0) {
        const chkTitle = document.createElement('span');
        chkTitle.className = 'block font-bold text-neutral-200 pt-1';
        chkTitle.textContent = RETENTION_TXT.checksLabel;
        box.appendChild(chkTitle);

        const preSet = new Set(preCheckedList || []);
        for (const chk of found.checks) {
          const lbl = document.createElement('label');
          lbl.className = 'flex items-start gap-2 text-neutral-300 cursor-pointer';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.name = 'repair-check-item';
          cb.value = chk;
          cb.checked = preSet.has(chk);
          cb.className = 'mt-0.5 rounded border-neutral-700 text-orange-600 focus:ring-orange-500';
          const sp = document.createElement('span');
          sp.textContent = chk;
          lbl.appendChild(cb);
          lbl.appendChild(sp);
          box.appendChild(lbl);
        }
      }

      const relParts = Array.isArray(found.related_parts) ? found.related_parts : [];
      if (relParts.length > 0) {
        const pTitle = document.createElement('span');
        pTitle.className = 'block font-bold text-orange-300 pt-1';
        pTitle.textContent = RETENTION_TXT.recommendedPartsLabel;
        box.appendChild(pTitle);

        const pWrap = document.createElement('div');
        pWrap.className = 'flex flex-wrap gap-1.5';
        for (const rp of relParts.slice(0, 4)) {
          const chip = document.createElement('div');
          chip.className = 'flex flex-wrap items-center gap-1 bg-neutral-950 border border-neutral-800 px-2 py-1 rounded';
          const txt = document.createElement('span');
          txt.className = 'font-mono text-neutral-200';
          txt.textContent = (rp.part_number_display || rp.part_number || '') + ' · ' + (rp.part_name || '').slice(0, 28);
          chip.appendChild(txt);
          for (const off of (rp.available_offers || []).slice(0, 2)) {
            chip.appendChild(createOfferButtonElement(off, rp.part_number, intel?.model_slug, 'passport_repair_diagnosis'));
          }
          pWrap.appendChild(chip);
        }
        box.appendChild(pWrap);
      }
    }

    function renderRepairsList(dossier) {
      const list = document.getElementById('detail-repairs-list');
      if (!list) return;
      list.replaceChildren();
      const repairs = Array.isArray(dossier.repairs) ? dossier.repairs : [];
      if (repairs.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'text-neutral-500 text-2xs py-2 italic text-center';
        empty.textContent = RETENTION_TXT.noRepairsYet;
        list.appendChild(empty);
        return;
      }

      for (const rep of repairs) {
        const item = document.createElement('div');
        item.className = 'bg-neutral-950 p-3 rounded-lg border border-neutral-800 space-y-1.5';

        const topRow = document.createElement('div');
        topRow.className = 'flex flex-wrap items-center justify-between gap-2';

        const badges = document.createElement('div');
        badges.className = 'flex flex-wrap items-center gap-1.5 text-3xs';

        const dSpan = document.createElement('span');
        dSpan.className = 'font-mono text-neutral-400 font-bold';
        dSpan.textContent = rep.date;

        const statusBadge = document.createElement('span');
        const st = rep.status || 'OPEN';
        statusBadge.className = st === 'RESOLVED'
          ? 'px-1.5 py-0.5 rounded bg-emerald-950/60 text-emerald-300 border border-emerald-700/50 font-bold'
          : (st === 'IN_PROGRESS'
            ? 'px-1.5 py-0.5 rounded bg-blue-950/60 text-blue-300 border border-blue-700/50 font-bold'
            : 'px-1.5 py-0.5 rounded bg-amber-950/60 text-amber-300 border border-amber-700/50 font-bold');
        statusBadge.textContent = RETENTION_TXT.statusLabels[st] || st;

        badges.appendChild(dSpan);
        badges.appendChild(statusBadge);
        if (rep.cost_eur !== null && rep.cost_eur !== undefined) {
          const cBadge = document.createElement('span');
          cBadge.className = 'px-1.5 py-0.5 rounded bg-emerald-950/40 text-emerald-300 font-mono font-bold';
          cBadge.textContent = formatEuro(rep.cost_eur);
          badges.appendChild(cBadge);
        }

        const btnGroup = document.createElement('div');
        btnGroup.className = 'flex items-center gap-1.5';

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'text-3xs px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-orange-300 font-bold cursor-pointer';
        editBtn.textContent = RETENTION_TXT.resumeEditBtn;
        editBtn.onclick = async () => {
          document.getElementById('input-edit-repair-id').value = rep.id;
          document.getElementById('input-repair-date').value = rep.date || getLocalTodayString();
          document.getElementById('select-repair-status').value = rep.status || 'OPEN';
          document.getElementById('input-repair-symptom-title').value = rep.symptom_title || '';
          document.getElementById('input-repair-confirmed-cause').value = rep.confirmed_cause || '';
          document.getElementById('input-repair-parts').value = Array.isArray(rep.parts_replaced)
            ? rep.parts_replaced.map((p) => p.part_number || p.part_name).filter(Boolean).join(', ')
            : '';
          document.getElementById('input-repair-cost').value = rep.cost_eur !== null && rep.cost_eur !== undefined ? String(rep.cost_eur) : '';
          document.getElementById('input-repair-outcome').value = rep.outcome || '';
          const symSel = document.getElementById('select-repair-symptom');
          if (symSel) {
            symSel.value = rep.symptom_id && Array.from(symSel.options).some((o) => o.value === rep.symptom_id) ? rep.symptom_id : 'custom';
          }
          document.getElementById('btn-cancel-edit-repair')?.classList.remove('hidden');
          const intel = await fetchModelIntelligence(dossier.identity?.model_slug, ...dossierVariantArgs(dossier));
          if (rep.symptom_id) renderRepairSuggestionsForSymptom(rep.symptom_id, intel, rep.checks_performed || []);
          document.getElementById('form-add-repair')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        };

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'text-neutral-500 hover:text-red-400 text-xs p-0.5 cursor-pointer';
        delBtn.textContent = '🗑️';
        delBtn.onclick = () => {
          deleteRepairRecord(dossier.dossier_id, rep.id);
          const updated = loadDossiers().find((x) => x.dossier_id === dossier.dossier_id);
          if (updated) {
            renderRepairsList(updated);
            refreshDossierSummaryCounts(updated);
            renderDossierList();
          }
        };

        btnGroup.appendChild(editBtn);
        btnGroup.appendChild(delBtn);
        topRow.appendChild(badges);
        topRow.appendChild(btnGroup);
        item.appendChild(topRow);

        const titleP = document.createElement('p');
        titleP.className = 'text-xs font-bold text-white';
        setSafeText(titleP, rep.symptom_title);
        item.appendChild(titleP);

        if (Array.isArray(rep.possible_causes) && rep.possible_causes.length > 0 && !rep.confirmed_cause) {
          const possP = document.createElement('p');
          possP.className = 'text-2xs text-neutral-400';
          setSafeText(possP, RETENTION_TXT.possibleCausesLabel + ' ' + rep.possible_causes.slice(0, 3).join('; '));
          item.appendChild(possP);
        }
        if (rep.confirmed_cause) {
          const confP = document.createElement('p');
          confP.className = 'text-2xs text-emerald-300 font-semibold';
          setSafeText(confP, RETENTION_TXT.confirmedCausePrefix + rep.confirmed_cause);
          item.appendChild(confP);
        }
        if (Array.isArray(rep.parts_replaced) && rep.parts_replaced.length > 0) {
          const pP = document.createElement('p');
          pP.className = 'text-2xs text-orange-300 font-mono';
          setSafeText(pP, RETENTION_TXT.partsLabel + rep.parts_replaced.map((p) => p.part_number || p.part_name).join(', '));
          item.appendChild(pP);
        }
        if (rep.outcome) {
          const oP = document.createElement('p');
          oP.className = 'text-2xs text-neutral-300';
          setSafeText(oP, RETENTION_TXT.outcomePrefix + rep.outcome);
          item.appendChild(oP);
        }

        list.appendChild(item);
      }
    }

    function renderPurchaseProofStatus(dossier) {
      const box = document.getElementById('detail-purchase-proof-status');
      if (!box) return;
      box.replaceChildren();
      const proof = dossier.purchase_proof;
      if (!proof) {
        box.classList.add('hidden');
        return;
      }
      box.classList.remove('hidden');
      const titleP = document.createElement('p');
      titleP.className = 'font-bold text-amber-300';
      titleP.textContent = RETENTION_TXT.purchaseProofUnverified;
      const metaP = document.createElement('p');
      metaP.className = 'text-neutral-300 font-mono';
      const bits = [];
      if (proof.extracted_model) bits.push('Model: ' + proof.extracted_model);
      if (proof.extracted_serial_masked) bits.push('SN: ' + proof.extracted_serial_masked);
      if (proof.extracted_purchase_date) bits.push('Datum: ' + proof.extracted_purchase_date);
      metaP.textContent = bits.join(' · ') || proof.masked_summary || '';
      box.appendChild(titleP);
      box.appendChild(metaP);
    }

    function renderDocumentsList(dossier) {
      const list = document.getElementById('detail-documents-list');
      if (!list) return;
      list.replaceChildren();
      const docs = Array.isArray(dossier.documents) ? dossier.documents : [];
      if (docs.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'text-neutral-500 text-2xs py-2 italic text-center';
        empty.textContent = RETENTION_TXT.noDocsYet;
        list.appendChild(empty);
        return;
      }
      for (const doc of docs) {
        const row = document.createElement('div');
        row.className = 'bg-neutral-950 p-2.5 rounded-lg border border-neutral-800 flex items-start justify-between gap-2';
        const left = document.createElement('div');
        left.className = 'space-y-0.5 flex-1';
        const top = document.createElement('div');
        top.className = 'flex items-center gap-1.5 text-3xs';
        const tBadge = document.createElement('span');
        tBadge.className = 'px-1.5 py-0.5 rounded bg-neutral-800 text-neutral-300 font-mono';
        tBadge.textContent = RETENTION_TXT.docTypeLabels[doc.doc_type] || doc.doc_type;
        top.appendChild(tBadge);
        if (doc.date) {
          const dSp = document.createElement('span');
          dSp.className = 'font-mono text-neutral-400';
          dSp.textContent = doc.date;
          top.appendChild(dSp);
        }
        const tit = document.createElement('p');
        tit.className = 'text-xs font-bold text-white';
        setSafeText(tit, doc.title);
        left.appendChild(top);
        left.appendChild(tit);
        if (doc.url_or_note) {
          const nP = document.createElement('p');
          nP.className = 'text-2xs text-neutral-400';
          setSafeText(nP, doc.url_or_note);
          left.appendChild(nP);
        }
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'text-neutral-500 hover:text-red-400 text-xs p-0.5 cursor-pointer';
        del.textContent = '🗑️';
        del.onclick = () => {
          deleteDossierDocument(dossier.dossier_id, doc.id);
          const updated = loadDossiers().find((x) => x.dossier_id === dossier.dossier_id);
          if (updated) renderDocumentsList(updated);
        };
        row.appendChild(left);
        row.appendChild(del);
        list.appendChild(row);
      }
    }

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
          window.trackStihlEvent?.('external_link_click', { partner: 'stopheling', external_destination: 'stopheling', placement: 'passport_stopheling', page_type: 'passport' });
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
      let openRepairsCount = 0;
      let totalCostEur = 0;

      for (const d of dossiers) {
        totalCostEur += calculateDossierTotalCostEur(d);
        const repairs = Array.isArray(d.repairs) ? d.repairs : [];
        for (const rep of repairs) {
          if (rep.status === 'OPEN' || rep.status === 'IN_PROGRESS' || rep.status === 'UNRESOLVED') {
            openRepairsCount++;
          }
        }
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
        overdueCount,
        openRepairsCount,
        totalCostEur: Number(totalCostEur.toFixed(2))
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
      const openRepMetric = document.getElementById('metric-open-repairs-count');
      if (openRepMetric) openRepMetric.textContent = String(metrics.openRepairsCount);
      const totalCostMetric = document.getElementById('metric-total-cost-eur');
      if (totalCostMetric) totalCostMetric.textContent = formatEuro(metrics.totalCostEur);

      document.getElementById('filter-count-all').textContent = String(metrics.machineCount);
      document.getElementById('filter-count-soon').textContent = String(metrics.soonCount);
      document.getElementById('filter-count-overdue').textContent = String(metrics.overdueCount);

      badge.textContent = String(dossiers.length);
      grid.replaceChildren();

      const garageContext = buildGarageModelContextBySlug(dossiers);
      const garage = buildMachineGarage({
        dossiers,
        modelContextBySlug: garageContext,
        locale: garageLocale(),
        todayStr
      });
      const garageMachineById = new Map(garage.machines.map((m) => [m.dossier_id, m]));
      renderGarageOverview(garage, dossiers);
      requestGarageIntelligence(dossiers);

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
          document.getElementById('empty-title').textContent = RETENTION_TXT.emptyFilterTitle;
          document.getElementById('empty-desc').textContent = RETENTION_TXT.emptyFilterDesc;
        } else {
          document.getElementById('empty-title').textContent = RETENTION_TXT.emptyDefaultTitle;
          document.getElementById('empty-desc').textContent = RETENTION_TXT.emptyDefaultDesc;
        }
        return;
      }

      grid.classList.remove('hidden');
      empty.classList.add('hidden');

      for (const d of filteredDossiers) {
        const gm = garageMachineById.get(d.dossier_id || d.id) || null;
        const card = document.createElement('article');
        card.className = 'bg-neutral-900 border border-neutral-800 hover:border-orange-500/50 p-4 sm:p-5 rounded-2xl space-y-3 transition shadow-lg flex flex-col justify-between';

        const topDiv = document.createElement('div');
        topDiv.className = 'space-y-2';

        const tagRow = document.createElement('div');
        tagRow.className = 'flex flex-wrap items-center justify-between gap-1.5 text-2xs';

        const catSpan = document.createElement('span');
        catSpan.className = 'font-mono uppercase font-bold text-neutral-400 bg-neutral-950 px-2 py-0.5 rounded';
        setSafeText(catSpan, d.identity.category);

        const activeReminders = (d.maintenance && Array.isArray(d.maintenance.reminders))
          ? d.maintenance.reminders.filter((r) => !r.completed).sort((a, b) => a.due_date.localeCompare(b.due_date))
          : [];
        const hasOverdue = activeReminders.some((r) => evaluateReminderState(r, todayStr) === REMINDER_STATES.VERLOPEN);
        const hasSoon = activeReminders.some((r) => isWithinSoonWindow(r.due_date, todayStr));

        const urgency = gm?.maintenance_urgency_status || null;
        const statusBadge = document.createElement('span');
        statusBadge.dataset.garageStatus = urgency || '';
        if (hasOverdue || urgency === 'OVERDUE') {
          statusBadge.className = 'px-2 py-0.5 rounded font-bold bg-red-950/60 text-red-300 border border-red-700/50';
          statusBadge.textContent = GARAGE_TXT.statusOverdue;
        } else if (urgency === 'DUE_FOR_PLANNING') {
          statusBadge.className = 'px-2 py-0.5 rounded font-bold bg-amber-950/60 text-amber-300 border border-amber-700/50';
          statusBadge.textContent = GARAGE_TXT.statusDuePlanning;
        } else if (hasSoon || urgency === 'SOON') {
          statusBadge.className = 'px-2 py-0.5 rounded font-bold bg-amber-950/60 text-amber-300 border border-amber-700/50';
          statusBadge.textContent = GARAGE_TXT.statusSoon;
        } else if (activeReminders.length > 0 || urgency === 'ON_TRACK') {
          statusBadge.className = 'px-2 py-0.5 rounded font-bold bg-emerald-950/50 text-emerald-300 border border-emerald-700/40';
          statusBadge.textContent = GARAGE_TXT.statusOnTrack;
        } else {
          statusBadge.className = 'px-2 py-0.5 rounded font-bold text-orange-400 bg-orange-500/10 border border-orange-500/20';
          statusBadge.textContent = GARAGE_TXT.statusNoPlan;
        }

        tagRow.appendChild(catSpan);
        tagRow.appendChild(statusBadge);

        const headerFlex = document.createElement('div');
        headerFlex.className = 'flex items-center gap-3';
        if (Array.isArray(d.machine?.photos) && d.machine.photos.length > 0) {
          const thumb = document.createElement('img');
          thumb.src = d.machine.photos[0];
          thumb.alt = 'STIHL ' + (d.identity?.model_name || '');
          thumb.className = 'w-11 h-11 rounded-xl object-cover border border-neutral-700 shrink-0';
          headerFlex.appendChild(thumb);
        } else {
          headerFlex.appendChild(buildCategorySvgIcon(d.identity?.category));
        }

        const headingWrap = document.createElement('div');
        headingWrap.className = 'min-w-0 flex-1';
        const title = document.createElement('h3');
        title.className = 'text-xl font-black text-white tracking-tight truncate';
        title.textContent = 'STIHL ' + d.identity.model_name;
        headingWrap.appendChild(title);

        if (d.machine && d.machine.nickname) {
          const nicknameP = document.createElement('p');
          nicknameP.className = 'text-xs text-orange-300 font-bold truncate';
          setSafeText(nicknameP, '„' + d.machine.nickname + '”');
          headingWrap.appendChild(nicknameP);
        }
        headerFlex.appendChild(headingWrap);

        const metaDiv = document.createElement('div');
        metaDiv.className = 'text-2xs text-neutral-400 space-y-0.5 pt-1';

        const serialP = document.createElement('p');
        serialP.className = 'font-mono';
        const serialOfficial = gm?.serial_status === 'SERIAL_OFFICIALLY_VERIFIED';
        serialP.dataset.garageSerialStatus = gm?.serial_status || d.machine?.serial_status || '';
        if (d.machine && d.machine.serial_number) {
          serialP.textContent = (IS_GERMAN_LOCALE ? 'Seriennummer: ' : 'Serienummer: ') + d.machine.serial_number + (serialOfficial ? GARAGE_TXT.serialVerifiedSuffix : RETENTION_TXT.serialDeclaredSuffix);
        } else {
          serialP.textContent = (IS_GERMAN_LOCALE ? 'Seriennummer: ' : 'Serienummer: ') + RETENTION_TXT.serialMissing;
        }

        const evidenceP = document.createElement('p');
        evidenceP.className = 'text-neutral-300';
        const isExactIdentity = (d.identity?.identity_status || '') === 'EXACT_MODEL_IDENTIFIED';
        evidenceP.textContent = GARAGE_TXT.evidenceLabel + ': ' + (isExactIdentity ? GARAGE_TXT.identityExact : GARAGE_TXT.identityUser);
        evidenceP.dataset.garageIdentityStatus = d.identity?.identity_status || '';

        const yearP = document.createElement('p');
        const by = gm?.build_year || { value: null, source: null, verified_build_year: null, owner_declared_year: null };
        if (by.value) {
          let yTxt = GARAGE_TXT.buildYearLabel + ': ' + by.value + ' (' + (by.source === 'OFFICIAL_VERIFIED' ? GARAGE_TXT.buildYearVerified : GARAGE_TXT.buildYearDeclared) + ')';
          if (by.verified_build_year && by.owner_declared_year && Number(by.verified_build_year) !== Number(by.owner_declared_year)) {
            yTxt += ' · ' + GARAGE_TXT.buildYearBoth + ': ' + by.owner_declared_year;
          }
          yearP.textContent = yTxt;
        } else {
          yearP.textContent = GARAGE_TXT.buildYearLabel + ': ' + GARAGE_TXT.buildYearUnknown;
        }
        yearP.dataset.garageBuildYear = by.value ? String(by.value) : '';
        yearP.dataset.garageBuildYearSource = by.source || '';

        const driveP = document.createElement('p');
        const listDrive = resolveMachineClassification({
          identityStatus: d.identity.identity_status || 'USER_CONFIRMED_MODEL',
          resolvedModel: d.identity.model_name,
          modelKey: d.identity.variant || d.identity.model_name,
          category: d.identity.category
        });
        driveP.textContent = RETENTION_TXT.driveLabel + (listDrive?.display_label || RETENTION_TXT.notSpecified);

        const effectiveDate = calculateEffectiveLastServiceDate(d);
        const serviceP = document.createElement('p');
        serviceP.textContent = RETENTION_TXT.lastServicePrefix + (effectiveDate || RETENTION_TXT.noneYet);

        const nextRem = activeReminders[0] || null;
        const remP = document.createElement('p');
        remP.dataset.garageNextService = gm?.next_calendar_date || '';
        if (nextRem) {
          remP.textContent = RETENTION_TXT.nextPrefix + nextRem.due_date + ' (' + nextRem.label + ')';
        } else if (gm?.next_calendar_date) {
          remP.textContent = RETENTION_TXT.nextPrefix + gm.next_calendar_date + ' (' + GARAGE_TXT.planningSuggestion + ')';
        } else {
          remP.textContent = RETENTION_TXT.plannedMaintPrefix + activeReminders.length;
        }

        const histP = document.createElement('p');
        const histCount = gm?.maintenance_events_count ?? 0;
        const histCountText = IS_GERMAN_LOCALE
          ? (histCount === 1 ? '1 Eintrag' : histCount + ' Einträge')
          : (histCount === 1 ? '1 registratie' : histCount + ' registraties');
        const histBits = [GARAGE_TXT.history + ': ' + histCountText];
        if (gm?.last_maintenance_event) {
          const ev = gm.last_maintenance_event;
          histBits.push(GARAGE_TXT.lastEvent + ': ' + ev.date + (ev.label ? ' · ' + ev.label : '') + (ev.cost_eur !== null && ev.cost_eur !== undefined ? ' (' + formatEuro(ev.cost_eur) + ')' : ''));
        }
        histP.textContent = histBits.join(' · ');
        histP.dataset.garageHistory = 'true';

        const openRepairsCount = Array.isArray(d.repairs)
          ? d.repairs.filter((r) => r.status === 'OPEN' || r.status === 'IN_PROGRESS' || r.status === 'UNRESOLVED').length
          : 0;
        const costTotal = calculateDossierTotalCostEur(d);
        const retentionRowP = document.createElement('p');
        retentionRowP.className = 'font-mono text-neutral-300';
        retentionRowP.textContent = RETENTION_TXT.openRepairsPrefix + openRepairsCount + ' · ' + RETENTION_TXT.costPrefix + formatEuro(costTotal);

        metaDiv.appendChild(driveP);
        metaDiv.appendChild(serialP);
        metaDiv.appendChild(evidenceP);
        metaDiv.appendChild(yearP);
        metaDiv.appendChild(serviceP);
        metaDiv.appendChild(remP);
        metaDiv.appendChild(histP);
        metaDiv.appendChild(retentionRowP);

        topDiv.appendChild(tagRow);
        topDiv.appendChild(headerFlex);
        topDiv.appendChild(metaDiv);
        const historyBlock = buildGarageHistoryBlock(gm);
        if (historyBlock) topDiv.appendChild(historyBlock);
        const partsBlock = buildGaragePartsBlock(gm, d);
        if (partsBlock) topDiv.appendChild(partsBlock);

        const actionsDiv = document.createElement('div');
        actionsDiv.className = 'pt-2 border-t border-neutral-800/80 flex flex-wrap items-center gap-1.5';

        const passportBtn = document.createElement('button');
        passportBtn.type = 'button';
        passportBtn.className = 'flex-none bg-orange-600/20 hover:bg-orange-600 text-orange-400 hover:text-white border border-orange-500/30 text-2xs font-bold py-2 px-2.5 rounded-xl transition cursor-pointer text-center whitespace-nowrap';
        passportBtn.textContent = RETENTION_TXT.passportBtn;
        passportBtn.onclick = () => openPassportModal(d.dossier_id);
        actionsDiv.appendChild(passportBtn);

        if (!d.machine || !d.machine.serial_number) {
          const enrichBtn = document.createElement('button');
          enrichBtn.type = 'button';
          enrichBtn.className = 'bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 text-2xs font-bold py-2 px-2.5 rounded-xl transition cursor-pointer text-center whitespace-nowrap';
          enrichBtn.textContent = RETENTION_TXT.addSerialBtn;
          enrichBtn.onclick = () => openEnrichSerialModal(d.dossier_id);
          actionsDiv.appendChild(enrichBtn);
        }

        const maintBtn = document.createElement('button');
        maintBtn.type = 'button';
        maintBtn.className = 'bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 text-2xs font-bold py-2 px-2.5 rounded-xl transition cursor-pointer text-center whitespace-nowrap';
        maintBtn.textContent = RETENTION_TXT.maintBtn;
        maintBtn.onclick = () => {
          openDossierDetail(d.dossier_id);
          setTimeout(() => {
            document.getElementById('detail-maintenance-plan-section')?.scrollIntoView({ behavior: 'smooth' });
          }, 100);
        };
        actionsDiv.appendChild(maintBtn);

        const reminderBtn = document.createElement('button');
        reminderBtn.type = 'button';
        reminderBtn.dataset.garageScheduleReminder = 'true';
        reminderBtn.className = 'bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 text-2xs font-bold py-2 px-2.5 rounded-xl transition cursor-pointer text-center whitespace-nowrap';
        reminderBtn.textContent = GARAGE_TXT.scheduleReminder;
        reminderBtn.onclick = async () => {
          await openDossierDetail(d.dossier_id);
          setTimeout(() => {
            document.getElementById('form-add-reminder')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            document.getElementById('input-rem-date')?.focus({ preventScroll: true });
          }, 180);
        };
        actionsDiv.appendChild(reminderBtn);

        if (gm?.calendar_export_available) {
          const calBtn = document.createElement('button');
          calBtn.type = 'button';
          calBtn.dataset.garageCalendarExport = 'true';
          calBtn.className = 'bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 text-2xs font-bold py-2 px-2.5 rounded-xl transition cursor-pointer text-center whitespace-nowrap';
          calBtn.textContent = GARAGE_TXT.calendar;
          calBtn.onclick = () => downloadGarageCalendar(d);
          actionsDiv.appendChild(calBtn);
        }

        const partsHref = buildModelPartsHref(d.identity?.model_slug, d.identity?.category_slug || null);
        if (partsHref) {
          const partsLink = document.createElement('a');
          partsLink.href = partsHref;
          partsLink.className = 'bg-neutral-800 hover:bg-neutral-700 text-orange-300 border border-orange-500/30 text-2xs font-bold py-2 px-2.5 rounded-xl transition text-center whitespace-nowrap no-underline';
          partsLink.textContent = RETENTION_TXT.partsBtn;
          partsLink.dataset.garagePartsLink = 'true';
          partsLink.addEventListener('click', () => {
            window.trackStihlEvent?.('machinegarage_parts_click', {
              model_slug: d.identity?.model_slug || null,
              section_context: 'machinegarage',
              action_context: 'model_parts_page'
            });
          });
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
            window.trackStihlEvent?.('external_link_click', { partner: 'stopheling', external_destination: 'stopheling', placement: 'passport_stopheling', page_type: 'passport' });
          };
          actionsDiv.appendChild(stopHelingLink);
        }` : ''}

        if (d.machine && d.machine.serial_number) {
          const copySnBtn = document.createElement('button');
          copySnBtn.type = 'button';
          copySnBtn.className = 'bg-neutral-800 hover:bg-neutral-700 text-neutral-300 border border-neutral-700 text-2xs font-bold py-2 px-2.5 rounded-xl transition cursor-pointer whitespace-nowrap';
          copySnBtn.textContent = RETENTION_TXT.copySnBtn;
          copySnBtn.onclick = async () => {
            const cleanSn = String(d.machine.serial_number).replace(/[^A-Z0-9]/gi, '');
            try {
              if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(cleanSn);
              }
              copySnBtn.textContent = RETENTION_TXT.copiedSnBtn;
              setTimeout(() => { copySnBtn.textContent = RETENTION_TXT.copySnBtn; }, 1800);
            } catch {}
          };
          actionsDiv.appendChild(copySnBtn);
        }

        const viewBtn = document.createElement('button');
        viewBtn.type = 'button';
        viewBtn.className = 'text-neutral-400 hover:text-white text-2xs font-medium py-2 px-2 transition cursor-pointer';
        viewBtn.textContent = RETENTION_TXT.dossierBtn;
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
        empty.textContent = RETENTION_TXT.noneYet;
        list.appendChild(empty);
        return;
      }

      for (const ev of events) {
        const item = document.createElement('div');
        item.className = 'bg-neutral-950 p-2.5 rounded-lg border border-neutral-800 flex items-start justify-between gap-2';

        const textDiv = document.createElement('div');
        textDiv.className = 'space-y-0.5 flex-1';

        const metaRow = document.createElement('div');
        metaRow.className = 'flex flex-wrap items-center gap-2 text-3xs';

        const dSpan = document.createElement('span');
        dSpan.className = 'font-mono text-neutral-400 font-bold';
        dSpan.textContent = ev.date;

        const typeBadge = document.createElement('span');
        typeBadge.className = 'px-1.5 py-0.2 rounded bg-neutral-800 text-neutral-300 font-mono';
        typeBadge.textContent = ev.type || 'GENERAL_SERVICE';

        metaRow.appendChild(dSpan);
        metaRow.appendChild(typeBadge);

        if (ev.cost_eur !== null && ev.cost_eur !== undefined) {
          const costBadge = document.createElement('span');
          costBadge.className = 'px-1.5 py-0.2 rounded bg-emerald-950/50 text-emerald-300 font-mono font-bold';
          costBadge.textContent = formatEuro(ev.cost_eur);
          metaRow.appendChild(costBadge);
        }

        const labelP = document.createElement('p');
        labelP.className = 'text-xs text-white font-bold';
        setSafeText(labelP, ev.label);

        textDiv.appendChild(metaRow);
        textDiv.appendChild(labelP);

        if (Array.isArray(ev.parts_replaced) && ev.parts_replaced.length > 0) {
          const pP = document.createElement('p');
          pP.className = 'text-2xs text-orange-300 font-mono';
          setSafeText(pP, RETENTION_TXT.partsLabel + ev.parts_replaced.map((p) => p.part_number || p.part_name).join(', '));
          textDiv.appendChild(pP);
        }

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
            refreshDossierSummaryCounts(updated);
            setSafeText(document.getElementById('detail-effective-service-text'), calculateEffectiveLastServiceDate(updated) || RETENTION_TXT.noneYet);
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
          window.trackStihlEvent?.('machinegarage_calendar_export', {
            model_slug: dossier.identity?.model_slug || null,
            action_context: 'detail_reminder_ics',
            section_context: 'machinegarage'
          });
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
        const providerLabel = provider === 'ebay' ? 'eBay' : (provider === 'bol' ? 'Bol.com' : 'Amazon');
        const marketplace = offer.marketplace || (provider === 'ebay' ? 'ebay.nl' : (provider === 'bol' ? 'bol.com' : 'amazon.nl'));
        const partnerName = provider === 'bol' ? 'Bol' : providerLabel;
        const ctaText = offer.label || (GARAGE_TXT.buyOn + ' ' + partnerName);
        const link = document.createElement('a');
        link.href = offer.url;
        link.target = '_blank';
        link.rel = 'sponsored nofollow noopener';
        link.className = 'mp-btn min-h-[44px] px-2.5 py-1.5 text-2xs font-semibold no-underline';
        const labelSpan = document.createElement('span');
        setMarketplaceButtonLabel(labelSpan, ctaText, provider, marketplace);
        const arrowSpan = document.createElement('span');
        arrowSpan.setAttribute('aria-hidden', 'true');
        arrowSpan.textContent = '↗';
        link.appendChild(labelSpan);
        link.appendChild(arrowSpan);
        link.setAttribute('aria-label', ctaText);
        link.title = ctaText;
        link.dataset.partNumber = kit.part_number || kit.part_number_display || '';
        link.dataset.provider = provider;
        link.dataset.marketplace = marketplace;
        link.dataset.offerPosition = String(idx + 1);
        link.dataset.sectionContext = sectionContext;
        link.dataset.linkType = 'DIRECT_OFFER';
        link.dataset.offerId = offer.asin || offer.item_id || offer.listing_id || offer.offer_id || '';
        link.dataset.placement = idx === 0 ? 'primary' : 'alternative';
        link.dataset.productClass = 'kit';
        link.dataset.pageType = 'repair';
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
              offer_id: offer.asin || offer.item_id || offer.listing_id || offer.offer_id || null,
              placement: idx === 0 ? 'primary' : 'alternative',
              product_class: 'kit',
              page_type: 'repair',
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
        const wasAlreadySaved = Boolean(activeModelPassportSavedId);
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
        if (window.trackStihlEvent) {
          const videoContext = (typeof window !== 'undefined' && window.stihlInstructionVideo?.getAfterVideoContext?.()) || {};
          window.trackStihlEvent('passport_saved', { placement: 'model_only', ...videoContext });
          if (!wasAlreadySaved) {
            window.trackStihlEvent('machine_added', {
              model_slug: activeModelPassport?.identity?.model_slug || null,
              action_context: 'model_only',
              section_context: 'machinegarage',
              ...videoContext
            });
          }
        }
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
      const detailIsGerman = String(document.documentElement.lang || '').toLowerCase().startsWith('de');
      setSafeText(document.getElementById('detail-serial-text'), d.machine.serial_number || (detailIsGerman ? 'Nicht eingetragen — jetzt Seriennummer hinzufügen' : 'Niet ingevuld — voeg serienummer toe'));

      const detailAddSerialBtn = document.getElementById('btn-detail-add-serial');
      if (detailAddSerialBtn) {
        if (!d.machine.serial_number) {
          detailAddSerialBtn.classList.remove('hidden');
          detailAddSerialBtn.textContent = detailIsGerman ? 'Seriennummer hinzufügen →' : 'Serienummer toevoegen →';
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
          window.trackStihlEvent?.('external_link_click', { partner: 'stopheling', external_destination: 'stopheling', placement: 'passport_stopheling', page_type: 'passport' });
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
          const pDateEl = document.getElementById('input-purchase-date');
          if (pDateEl) pDateEl.value = d.machine.purchase_date || '';
          const usageSel = document.getElementById('select-usage-intensity');
          if (usageSel) usageSel.value = d.machine.usage_intensity || 'REGULAR';
          const hoursEl = document.getElementById('input-operating-hours');
          if (hoursEl) hoursEl.value = d.machine.operating_hours !== null && d.machine.operating_hours !== undefined ? String(d.machine.operating_hours) : '';
          const lastEl = document.getElementById('input-last-service');
          if (lastEl) lastEl.value = d.maintenance?.last_service_date || '';
          document.getElementById('check-confirm-model').checked = true;
          pendingUploadedPhotos = Array.isArray(d.machine.photos) ? [...d.machine.photos] : [];
          renderPhotoStrip();
          document.getElementById('modal-add')?.classList.remove('hidden');
        };
      }

      const detailBuildYear = d.machine.owner_declared_year || d.machine.verified_build_year || null;
      setSafeText(document.getElementById('detail-year-text'), detailBuildYear ? String(detailBuildYear) : RETENTION_TXT.notSpecified);
      const detailBuildSource = d.machine.owner_declared_year
        ? 'Bron: Door eigenaar opgegeven'
        : (d.machine.verified_build_year ? 'Bron: Officieel geverifieerd' : '');
      if (d.machine.owner_declared_year && d.machine.verified_build_year && d.machine.owner_declared_year !== d.machine.verified_build_year) {
        setSafeText(document.getElementById('detail-year-source'), detailBuildSource + ' · Officieel geverifieerd: ' + d.machine.verified_build_year + ' (blijft apart bewaard)');
      } else {
        setSafeText(document.getElementById('detail-year-source'), detailBuildSource || 'Geen bouwjaar bekend');
      }
      setSafeText(document.getElementById('detail-purchase-year-text'), d.machine.purchase_year ? String(d.machine.purchase_year) : RETENTION_TXT.notSpecified);
      refreshDossierSummaryCounts(d);
      renderYearWarnings(d);
      setSafeText(document.getElementById('detail-last-service-text'), (d.maintenance && d.maintenance.last_service_date) ? d.maintenance.last_service_date : RETENTION_TXT.noneYet);
      setSafeText(document.getElementById('detail-effective-service-text'), calculateEffectiveLastServiceDate(d) || RETENTION_TXT.noneYet);
      document.getElementById('edit-last-service-box')?.classList.add('hidden');

      // Set default date inputs to today
      const todayStr = getLocalTodayString();
      document.getElementById('input-event-date').value = todayStr;
      document.getElementById('input-rem-date').value = todayStr;
      document.getElementById('input-note-date').value = todayStr;
      const repDateEl = document.getElementById('input-repair-date');
      if (repDateEl) repDateEl.value = todayStr;
      const docDateEl = document.getElementById('input-doc-date');
      if (docDateEl) docDateEl.value = todayStr;
      const editRepIdEl = document.getElementById('input-edit-repair-id');
      if (editRepIdEl) editRepIdEl.value = '';
      document.getElementById('btn-cancel-edit-repair')?.classList.add('hidden');

      const rfLink = document.getElementById('link-detail-repair-finder');
      if (rfLink && d.identity?.model_slug) {
        rfLink.href = IS_GERMAN_LOCALE
          ? ('/de/stoerungen/?modell=' + encodeURIComponent(d.identity.model_slug))
          : ('/storingen/?model=' + encodeURIComponent(d.identity.model_slug));
      }

      renderEventsList(d);
      renderRemindersList(d);
      renderNotesList(d);
      renderRepairsList(d);
      renderPurchaseProofStatus(d);
      renderDocumentsList(d);
      renderServiceKits(d);

      // Hydrate model intelligence (maintenance intervals, guided repair symptoms, parts & Service Kit offers)
      renderMaintenancePlanForDossier(d, null);
      fetchModelIntelligence(d.identity?.model_slug, ...dossierVariantArgs(d)).then((intel) => {
        if (activeDossierId !== d.dossier_id || !intel) return;
        renderMaintenancePlanForDossier(d, intel);
        const symSel = document.getElementById('select-repair-symptom');
        if (symSel) {
          const customLabel = IS_GERMAN_LOCALE ? 'Eigene Reparatur / Störung' : 'Eigen reparatie- of storingslogboek';
          symSel.replaceChildren();
          const customOpt = document.createElement('option');
          customOpt.value = 'custom';
          customOpt.textContent = customLabel;
          symSel.appendChild(customOpt);
          for (const sym of (intel.repairSymptoms || [])) {
            const opt = document.createElement('option');
            opt.value = sym.id;
            opt.textContent = sym.title;
            symSel.appendChild(opt);
          }
          renderRepairSuggestionsForSymptom(symSel.value, intel);
        }
      });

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
        window.trackStihlEvent?.('passport_start', { placement: 'passport_hub_deeplink', action_context: 'machinegarage' });
        openModelPassportForSlug(slug, params.get('variant') || '', params.get('seriennummer') || params.get('serial') || '');
      } else if (location.hash.startsWith('#add=')) {
        window.trackStihlEvent?.('passport_start', { placement: 'passport_hub_deeplink', action_context: 'machinegarage' });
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
        window.trackStihlEvent?.('passport_start', { placement: 'passport_hub_deeplink', action_context: 'machinegarage' });
      } else if (location.hash.startsWith('#dossier=')) {
        const targetId = decodeURIComponent(location.hash.substring(9));
        openDossierDetail(targetId);
      }
    }

    // Event listeners initialization
    document.addEventListener('DOMContentLoaded', () => {
      renderDossierList();
      window.trackStihlEvent?.('machinegarage_opened', { section_context: 'machinegarage' });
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
        window.trackStihlEvent?.('passport_start', { placement: 'passport_hub', action_context: 'machinegarage' });
      };
      document.getElementById('btn-open-add')?.addEventListener('click', openAdd);
      document.getElementById('btn-empty-add')?.addEventListener('click', openAdd);
      document.getElementById('btn-open-create-modal')?.addEventListener('click', openAdd);
      document.querySelectorAll('[data-garage-open-add]').forEach((btn) => btn.addEventListener('click', openAdd));

      const MODEL_SELECTION_ERROR = 'Selecteer eerst het juiste STIHL-model uit de resultaten.';
      let modelSearchMatches = [];

      function normalizeModelQuery(value) {
        return String(value || '')
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/^stihl[\s_-]+/i, '')
          .replace(/[^a-z0-9]+/g, '');
      }

      function trackModelUx(eventName, params) {
        try {
          if (typeof window.trackStihlUx === 'function') {
            window.trackStihlUx(eventName, { placement: 'passport_modal', ...(params || {}) });
          }
        } catch (e) {}
      }

      function showModelSelectionError(message) {
        const errDiv = document.getElementById('add-error-model');
        const select = document.getElementById('select-model');
        const searchInput = document.getElementById('search-model-input');
        const show = Boolean(message);
        if (errDiv) {
          if (show) {
            if (errDiv.textContent !== message) errDiv.textContent = message;
            errDiv.classList.remove('hidden');
          } else {
            errDiv.classList.add('hidden');
            errDiv.textContent = '';
          }
        }
        [select, searchInput].forEach((el) => {
          if (!el) return;
          if (show) el.setAttribute('aria-invalid', 'true');
          else el.removeAttribute('aria-invalid');
        });
      }

      function updateModelSelectedIndicator() {
        const select = document.getElementById('select-model');
        const indicator = document.getElementById('model-selected-indicator');
        if (!select || !indicator) return;
        const opt = Array.from(select.options).find((o) => o.value && o.value === select.value);
        if (!opt) {
          indicator.classList.add('hidden');
          indicator.textContent = '';
          return;
        }
        const name = opt.getAttribute('data-name') || opt.textContent.replace(/^STIHL\s+/i, '').replace(/\s*\([^)]*\)\s*$/, '');
        const category = opt.getAttribute('data-category') || '';
        indicator.textContent = 'Geselecteerd model: STIHL ' + name + (category ? ' (' + category + ')' : '');
        indicator.classList.remove('hidden');
      }

      function hideModelSearchResults() {
        const resultsEl = document.getElementById('model-search-results');
        const searchInput = document.getElementById('search-model-input');
        modelSearchMatches = [];
        if (resultsEl) {
          resultsEl.classList.add('hidden');
          resultsEl.innerHTML = '';
        }
        if (searchInput) searchInput.setAttribute('aria-expanded', 'false');
      }

      function selectModelSlug(slug, source) {
        const select = document.getElementById('select-model');
        if (!select || !slug) return;
        const opt = Array.from(select.options).find((o) => o.value === slug);
        if (!opt) return;
        select.value = opt.value;
        showModelSelectionError('');
        updateModelSelectedIndicator();
        hideModelSearchResults();
        const searchInput = document.getElementById('search-model-input');
        if (searchInput) {
          searchInput.value = opt.getAttribute('data-name') || opt.value;
          searchInput.setAttribute('aria-expanded', 'false');
        }
        trackModelUx('ux_model_selected', { source: source || 'result_click', model_slug: opt.value });
      }

      function renderModelSearchResults(rawQuery) {
        const select = document.getElementById('select-model');
        const resultsEl = document.getElementById('model-search-results');
        const searchInput = document.getElementById('search-model-input');
        if (!select || !resultsEl) return;
        const normalized = normalizeModelQuery(rawQuery);
        if (!normalized) {
          hideModelSearchResults();
          return;
        }

        const matches = [];
        const exactMatches = [];
        for (const opt of Array.from(select.options)) {
          if (!opt.value) continue;
          const nameNorm = normalizeModelQuery(opt.getAttribute('data-name') || opt.textContent);
          const slugNorm = normalizeModelQuery(opt.value);
          if (nameNorm.includes(normalized) || slugNorm.includes(normalized)) {
            matches.push(opt);
            if (nameNorm === normalized) exactMatches.push(opt);
          }
        }
        modelSearchMatches = matches;

        // One exact model name match is unambiguous and may be confirmed directly.
        if (exactMatches.length === 1) {
          selectModelSlug(exactMatches[0].value, 'exact_match');
          return;
        }

        // Any new query clears an earlier selection: never keep a model that does not match.
        select.value = '';
        updateModelSelectedIndicator();

        if (matches.length === 0) {
          resultsEl.innerHTML = '<div class="px-3 py-3 text-xs text-neutral-300" role="status">Geen passend STIHL-model gevonden. Controleer de schrijfwijze of kies het model uit de lijst.</div>';
        } else {
          const shown = matches.slice(0, 12);
          const more = matches.length - shown.length;
          resultsEl.innerHTML = shown.map((opt) => {
            const name = opt.getAttribute('data-name') || opt.value;
            const category = opt.getAttribute('data-category') || '';
            const safeSlug = String(opt.value).replace(/"/g, '&quot;');
            const safeName = String(name).replace(/</g, '&lt;').replace(/>/g, '&gt;');
            const safeCategory = String(category).replace(/</g, '&lt;').replace(/>/g, '&gt;');
            return '<button type="button" class="model-result-btn w-full px-3 py-2.5 text-left hover:bg-neutral-800 active:bg-neutral-800 transition cursor-pointer flex items-center justify-between gap-2 min-h-[44px]" role="option" data-slug="' + safeSlug + '">' +
              '<span class="font-semibold text-white text-xs">STIHL ' + safeName + '</span>' +
              '<span class="text-2xs text-neutral-400">' + safeCategory + '</span>' +
              '</button>';
          }).join('') + (more > 0 ? '<div class="px-3 py-2 text-2xs text-neutral-400">En nog ' + more + ' modellen. Maak de zoekopdracht specifieker.</div>' : '');
        }
        resultsEl.classList.remove('hidden');
        if (searchInput) searchInput.setAttribute('aria-expanded', 'true');
      }

      document.getElementById('model-search-results')?.addEventListener('click', (ev) => {
        const btn = ev.target && ev.target.closest ? ev.target.closest('.model-result-btn') : null;
        if (!btn) return;
        selectModelSlug(btn.getAttribute('data-slug'), 'result_click');
      });

      document.getElementById('search-model-input')?.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape') {
          hideModelSearchResults();
          return;
        }
        if (ev.key !== 'Enter') return;
        ev.preventDefault();
        const resultsEl = document.getElementById('model-search-results');
        if (modelSearchMatches.length === 1) {
          selectModelSlug(modelSearchMatches[0].value, 'keyboard_confirm');
        } else if (resultsEl && !resultsEl.classList.contains('hidden')) {
          resultsEl.querySelector('.model-result-btn')?.focus();
        }
      });

      document.getElementById('select-model')?.addEventListener('change', (ev) => {
        const select = ev.target;
        if (!select) return;
        if (select.value) {
          showModelSelectionError('');
          updateModelSelectedIndicator();
          hideModelSearchResults();
          const searchInput = document.getElementById('search-model-input');
          const opt = Array.from(select.options).find((o) => o.value === select.value);
          if (searchInput && opt) searchInput.value = opt.getAttribute('data-name') || opt.value;
          trackModelUx('ux_model_selected', { source: 'select', model_slug: select.value });
        } else {
          updateModelSelectedIndicator();
        }
      });

      const closeAdd = () => {
        document.getElementById('modal-add').classList.add('hidden');
        const editIdEl = document.getElementById('input-edit-dossier-id');
        if (editIdEl) editIdEl.value = '';
        pendingUploadedPhotos = [];
        renderPhotoStrip();
        document.getElementById('form-add-machine')?.reset();
        showModelSelectionError('');
        hideModelSearchResults();
        updateModelSelectedIndicator();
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
        if (window.trackStihlEvent) {
          window.trackStihlEvent('passport_download', { placement: 'model_only_png', serial_masked: true });
          window.trackStihlEvent('passport_exported', { model_slug: activeModelPassport?.identity?.model_slug || null, action_context: 'model_only_png', section_context: 'machinegarage' });
        }
      });
      document.getElementById('btn-mp-download-pdf')?.addEventListener('click', () => {
        if (!activeModelPassport) return;
        downloadStihlPassportPdf(currentModelPassportInput(), { showSerial: false, locale: PASSPORT_LOCALE });
        if (window.trackStihlEvent) {
          window.trackStihlEvent('passport_download', { placement: 'model_only_pdf', serial_masked: true });
          window.trackStihlEvent('passport_exported', { model_slug: activeModelPassport?.identity?.model_slug || null, action_context: 'model_only_pdf', section_context: 'machinegarage' });
        }
      });
      document.getElementById('btn-add-generate-passport')?.addEventListener('click', () => {
        const modelSelect = document.getElementById('select-model');
        if (!modelSelect || !modelSelect.value) {
          // Keep every entered value and point straight at the missing step.
          showModelSelectionError(MODEL_SELECTION_ERROR);
          trackModelUx('ux_model_missing');
          const searchInput = document.getElementById('search-model-input');
          const resultsEl = document.getElementById('model-search-results');
          const firstResult = resultsEl && !resultsEl.classList.contains('hidden') ? resultsEl.querySelector('.model-result-btn') : null;
          const focusTarget = firstResult || (searchInput && searchInput.value.trim() ? searchInput : modelSelect);
          const field = document.getElementById('model-picker-field');
          if (field) field.scrollIntoView({ block: 'center' });
          if (focusTarget) {
            if (!focusTarget.hasAttribute('tabindex')) focusTarget.setAttribute('tabindex', '-1');
            focusTarget.focus({ preventScroll: true });
          }
          return;
        }
        try {
          const dossier = buildModelPassportDossier({
            modelSlug: modelSelect.value,
            variant: document.getElementById('input-variant')?.value || '',
            serial: document.getElementById('input-serial')?.value || '',
            buildYear: document.getElementById('input-build-year')?.value || '',
            purchaseYear: document.getElementById('input-purchase-year')?.value || '',
            nickname: document.getElementById('input-nickname')?.value || '',
            condition: document.getElementById('select-condition')?.value || null,
            lastServiceDate: document.getElementById('input-last-service')?.value || null,
            photos: pendingUploadedPhotos
          });
          const createdSlug = dossier?.identity?.model_slug || modelSelect.value;
          closeAdd();
          openModelPassport(dossier);
          trackModelUx('ux_passport_created', { model_slug: createdSlug, source: 'model_only' });
        } catch (err) {
          const errDiv = document.getElementById('add-error');
          if (errDiv) {
            errDiv.textContent = err.message || MODEL_SELECTION_ERROR;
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

      // Searchable model picker: explicit result list instead of hidden native options,
      // so Android Chrome, Samsung Internet and iOS Safari behave the same way.
      document.getElementById('search-model-input')?.addEventListener('input', (ev) => {
        const raw = String(ev.target.value || '');
        showModelSelectionError('');
        renderModelSearchResults(raw);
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

        if (!select.value) {
          showModelSelectionError(MODEL_SELECTION_ERROR);
          trackModelUx('ux_model_missing');
          document.getElementById('model-picker-field')?.scrollIntoView({ block: 'center' });
          (document.getElementById('search-model-input')?.value.trim() ? document.getElementById('search-model-input') : select)?.focus({ preventScroll: true });
          return;
        }
        if (!confirmed) {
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
        const purchaseDate = document.getElementById('input-purchase-date')?.value || null;
        const usageIntensity = document.getElementById('select-usage-intensity')?.value || null;
        const operatingHours = document.getElementById('input-operating-hours')?.value || '';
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
              purchase_date: purchaseDate,
              usage_intensity: usageIntensity,
              operating_hours: operatingHours === '' ? null : operatingHours,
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
              purchaseDate: purchaseDate,
              usageIntensity: usageIntensity,
              operatingHours: operatingHours === '' ? null : operatingHours,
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
          if (!editId) {
            const videoContext = (typeof window !== 'undefined' && window.stihlInstructionVideo?.getAfterVideoContext?.()) || {};
            window.trackStihlEvent?.('machine_added', { model_slug: modelSlug, action_context: 'passport_hub', section_context: 'machinegarage', ...videoContext });
            window.trackStihlEvent?.('passport_created', { placement: 'passport_hub', serial_present: Boolean(serial), model_slug: modelSlug, action_context: 'passport_hub', section_context: 'machinegarage', ...videoContext });
            window.trackStihlEvent?.('passport_complete', { placement: 'passport_hub', model_slug: modelSlug, action_context: 'passport_hub', section_context: 'machinegarage', result_status: serial ? 'SUCCESS' : 'EMPTY_QUERY', ...videoContext });
          }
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
        const costRaw = document.getElementById('input-event-cost')?.value || '';
        const partsRaw = document.getElementById('input-event-parts')?.value || '';

        const res = addMaintenanceEvent(activeDossierId, {
          date,
          type,
          label,
          note,
          cost_eur: costRaw === '' ? null : costRaw,
          parts_replaced: parsePartsInputString(partsRaw)
        });
        if (res.success && res.dossier) {
          document.getElementById('input-event-label').value = '';
          document.getElementById('input-event-note').value = '';
          const costEl = document.getElementById('input-event-cost');
          if (costEl) costEl.value = '';
          const partsEl = document.getElementById('input-event-parts');
          if (partsEl) partsEl.value = '';
          renderEventsList(res.dossier);
          refreshDossierSummaryCounts(res.dossier);
          setSafeText(document.getElementById('detail-effective-service-text'), calculateEffectiveLastServiceDate(res.dossier) || RETENTION_TXT.noneYet);
          renderDossierList();
          window.trackStihlEvent?.('maintenance_completed', {
            model_slug: res.dossier.identity?.model_slug || null,
            action_context: 'maintenance_event_added'
          });
          window.trackStihlEvent?.('maintenance_added', {
            model_slug: res.dossier.identity?.model_slug || null,
            action_context: 'maintenance_event_added',
            section_context: 'machinegarage'
          });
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
          window.trackStihlEvent?.('maintenance_plan_created', {
            model_slug: res.dossier.identity?.model_slug || null,
            action_context: 'reminder_scheduled',
            section_context: 'machinegarage'
          });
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
        const costRaw = document.getElementById('input-complete-event-cost')?.value || '';
        const partsRaw = document.getElementById('input-complete-event-parts')?.value || '';

        const res = completeReminder(activeDossierId, pendingCompleteReminderId, {
          createEvent,
          eventDate,
          cost_eur: costRaw === '' ? null : costRaw,
          parts_replaced: parsePartsInputString(partsRaw)
        });

        if (res.success && res.dossier) {
          document.getElementById('modal-complete-rem').classList.add('hidden');
          pendingCompleteReminderId = null;
          const cCostEl = document.getElementById('input-complete-event-cost');
          if (cCostEl) cCostEl.value = '';
          const cPartsEl = document.getElementById('input-complete-event-parts');
          if (cPartsEl) cPartsEl.value = '';
          renderRemindersList(res.dossier);
          if (createEvent) {
            renderEventsList(res.dossier);
            setSafeText(document.getElementById('detail-effective-service-text'), calculateEffectiveLastServiceDate(res.dossier) || RETENTION_TXT.noneYet);
          }
          refreshDossierSummaryCounts(res.dossier);
          renderDossierList();
          window.trackStihlEvent?.('maintenance_completed', {
            model_slug: res.dossier.identity?.model_slug || null,
            action_context: 'reminder_completed'
          });
          if (createEvent) {
            window.trackStihlEvent?.('maintenance_added', {
              model_slug: res.dossier.identity?.model_slug || null,
              action_context: 'reminder_completed',
              section_context: 'machinegarage'
            });
          }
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
            window.trackStihlEvent('passport_exported', { model_slug: activePassportDossier?.identity?.model_slug || null, action_context: 'passport_hub_png', section_context: 'machinegarage' });
          }
        }
      });

      document.getElementById('btn-download-passport-pdf')?.addEventListener('click', () => {
        if (activePassportDossier) {
          const showSerial = document.getElementById('check-show-serial-export')?.checked === true;
          downloadStihlPassportPdf(activePassportDossier, { showSerial, locale: PASSPORT_LOCALE });
          if (window.trackStihlEvent) {
            window.trackStihlEvent('passport_download', { placement: 'passport_hub_pdf', serial_masked: !showSerial });
            window.trackStihlEvent('passport_exported', { model_slug: activePassportDossier?.identity?.model_slug || null, action_context: 'passport_hub_pdf', section_context: 'machinegarage' });
          }
        }
      });

      // Personal Maintenance Plan ICS export (Account-Free)
      document.getElementById('btn-export-plan-ics')?.addEventListener('click', () => {
        if (!activeDossierId) return;
        const d = loadDossiers().find((item) => item.dossier_id === activeDossierId);
        if (!d) return;
        const plan = activeMaintenancePlanByDossier.get(d.dossier_id) || buildPersonalMaintenancePlan({
          modelSlug: d.identity?.model_slug,
          modelName: d.identity?.model_name,
          category: d.identity?.category,
          dossier: d,
          locale: PASSPORT_LOCALE
        });
        const dueDate = plan.next_scheduled_reminder?.due_date || plan.suggested_planning_check?.suggested_date || getLocalTodayString();
        const taskTitle = plan.next_scheduled_reminder?.label || plan.suggested_planning_check?.label || 'STIHL Service';
        const icsText = generatePassportMaintenancePlanIcs({
          modelName: d.identity?.model_name || 'STIHL',
          dueDate,
          taskTitle,
          locale: PASSPORT_LOCALE
        });
        downloadTextFile(icsText, 'stihl-' + (d.identity?.model_slug || 'machine') + '-onderhoud.ics', 'text/calendar;charset=utf-8');
        window.trackStihlEvent?.('maintenance_plan_created', {
          model_slug: d.identity?.model_slug || null,
          has_official_intervals: Boolean(plan.has_official_intervals),
          action_context: 'ics_plan_export',
          section_context: 'machinegarage'
        });
        window.trackStihlEvent?.('machinegarage_calendar_export', {
          model_slug: d.identity?.model_slug || null,
          action_context: 'detail_plan_ics',
          section_context: 'machinegarage'
        });
      });

      // Guided Repair Symptom Selection & CRUD
      document.getElementById('select-repair-symptom')?.addEventListener('change', async (ev) => {
        const val = ev.target.value;
        const titleInput = document.getElementById('input-repair-symptom-title');
        if (!activeDossierId) return;
        const d = loadDossiers().find((item) => item.dossier_id === activeDossierId);
        const intel = d ? await fetchModelIntelligence(d.identity?.model_slug, ...dossierVariantArgs(d)) : null;
        if (val !== 'custom' && intel) {
          const sym = (intel.repairSymptoms || []).find((s) => s.id === val);
          if (sym && titleInput && !document.getElementById('input-edit-repair-id')?.value) {
            titleInput.value = sym.title;
          }
          renderRepairSuggestionsForSymptom(val, intel);
        } else {
          renderRepairSuggestionsForSymptom(null, null);
        }
      });

      const resetRepairForm = () => {
        document.getElementById('input-edit-repair-id').value = '';
        document.getElementById('input-repair-symptom-title').value = '';
        document.getElementById('input-repair-confirmed-cause').value = '';
        document.getElementById('input-repair-parts').value = '';
        document.getElementById('input-repair-cost').value = '';
        document.getElementById('input-repair-outcome').value = '';
        document.getElementById('select-repair-status').value = 'OPEN';
        document.getElementById('select-repair-symptom').value = 'custom';
        document.getElementById('btn-cancel-edit-repair')?.classList.add('hidden');
        renderRepairSuggestionsForSymptom(null, null);
      };

      document.getElementById('btn-cancel-edit-repair')?.addEventListener('click', resetRepairForm);

      document.getElementById('form-add-repair')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!activeDossierId) return;
        const d = loadDossiers().find((item) => item.dossier_id === activeDossierId);
        if (!d) return;

        const editRepairId = document.getElementById('input-edit-repair-id')?.value || '';
        const symIdRaw = document.getElementById('select-repair-symptom')?.value || 'custom';
        const symId = symIdRaw !== 'custom' ? symIdRaw : null;
        const customTitle = document.getElementById('input-repair-symptom-title')?.value?.trim() || '';
        const intel = await fetchModelIntelligence(d.identity?.model_slug, ...dossierVariantArgs(d));
        const matchedSym = symId && intel ? (intel.repairSymptoms || []).find((s) => s.id === symId) : null;
        const symptomTitle = customTitle || matchedSym?.title || (IS_GERMAN_LOCALE ? 'Störung / Reparatur' : 'Storing / reparatie');
        const possibleCauses = matchedSym?.possible_causes || [];
        const checksPerformed = Array.from(document.querySelectorAll('input[name="repair-check-item"]:checked'))
          .map((cb) => cb.value);

        const payload = {
          date: document.getElementById('input-repair-date')?.value || getLocalTodayString(),
          status: document.getElementById('select-repair-status')?.value || 'OPEN',
          symptom_id: symId,
          symptom_title: symptomTitle,
          checks_performed: checksPerformed,
          possible_causes: possibleCauses,
          confirmed_cause: document.getElementById('input-repair-confirmed-cause')?.value?.trim() || null,
          parts_replaced: parsePartsInputString(document.getElementById('input-repair-parts')?.value || ''),
          cost_eur: document.getElementById('input-repair-cost')?.value || null,
          outcome: document.getElementById('input-repair-outcome')?.value?.trim() || null
        };

        const res = editRepairId
          ? updateRepairRecord(activeDossierId, editRepairId, payload)
          : addRepairRecord(activeDossierId, payload);

        if (res.success && res.dossier) {
          resetRepairForm();
          renderRepairsList(res.dossier);
          refreshDossierSummaryCounts(res.dossier);
          renderDossierList();
          window.trackStihlEvent?.('repair_history_saved', {
            model_slug: res.dossier.identity?.model_slug || null,
            action_context: editRepairId ? 'repair_updated' : 'repair_created'
          });
        }
      });

      // Document attachment CRUD
      document.getElementById('form-add-document')?.addEventListener('submit', (e) => {
        e.preventDefault();
        if (!activeDossierId) return;
        const title = document.getElementById('input-doc-title')?.value?.trim() || '';
        if (!title) return;
        const res = addDossierDocument(activeDossierId, {
          title,
          doc_type: document.getElementById('select-doc-type')?.value || 'OTHER',
          date: document.getElementById('input-doc-date')?.value || null,
          url_or_note: document.getElementById('input-doc-note')?.value?.trim() || null
        });
        if (res.success && res.dossier) {
          document.getElementById('input-doc-title').value = '';
          document.getElementById('input-doc-note').value = '';
          renderDocumentsList(res.dossier);
        }
      });

      // Wave 9D/9E: Purchase Proof Pilot Modal
      const buildProofModelOptions = () => Array.from(document.getElementById('select-proof-model')?.options || [])
        .filter((o) => o.value)
        .map((o) => ({ slug: o.value, name: o.getAttribute('data-name') || o.value }));

      let lastParsedPurchaseProof = null;

      const openPurchaseProofModal = (preferredDossierId = null) => {
        const modal = document.getElementById('modal-purchase-proof');
        const targetSel = document.getElementById('select-proof-target-dossier');
        const errBox = document.getElementById('purchase-proof-error');
        if (errBox) errBox.classList.add('hidden');
        document.getElementById('proof-redacted-preview-wrap')?.classList.add('hidden');
        lastParsedPurchaseProof = null;

        const dossiers = loadDossiers();
        if (targetSel) {
          targetSel.replaceChildren();
          const newOpt = document.createElement('option');
          newOpt.value = '__new__';
          newOpt.textContent = IS_GERMAN_LOCALE ? '+ Neues Gerät anlegen' : '+ Nieuw machinepaspoort aanmaken';
          targetSel.appendChild(newOpt);
          for (const item of dossiers) {
            const opt = document.createElement('option');
            opt.value = item.dossier_id;
            opt.textContent = 'STIHL ' + (item.identity?.model_name || '') + (item.machine?.nickname ? ' (' + item.machine.nickname + ')' : '');
            targetSel.appendChild(opt);
          }
          if (preferredDossierId && dossiers.some((d) => d.dossier_id === preferredDossierId)) {
            targetSel.value = preferredDossierId;
            const matchD = dossiers.find((d) => d.dossier_id === preferredDossierId);
            if (matchD) {
              const modSel = document.getElementById('select-proof-model');
              if (modSel) modSel.value = matchD.identity?.model_slug || '';
            }
          } else {
            targetSel.value = '__new__';
          }
        }
        modal?.classList.remove('hidden');
      };

      const closePurchaseProofModal = () => document.getElementById('modal-purchase-proof')?.classList.add('hidden');
      document.getElementById('btn-open-purchase-proof-top')?.addEventListener('click', () => openPurchaseProofModal(null));
      document.getElementById('btn-detail-purchase-proof')?.addEventListener('click', () => openPurchaseProofModal(activeDossierId));
      document.getElementById('btn-close-purchase-proof')?.addEventListener('click', closePurchaseProofModal);
      document.getElementById('btn-cancel-purchase-proof')?.addEventListener('click', closePurchaseProofModal);

      function applyParsedPurchaseProofToModal(parsed, sourceMethod = '') {
        lastParsedPurchaseProof = parsed;
        const prevWrap = document.getElementById('proof-redacted-preview-wrap');
        const prevPre = document.getElementById('proof-redacted-preview');
        const specsBox = document.getElementById('proof-detected-specs');
        if (prevWrap && prevPre) {
          prevPre.textContent = parsed.redacted_preview || parsed.masked_summary || '';
          prevWrap.classList.remove('hidden');
        }
        if (specsBox) {
          const sp = parsed.extracted_specs || {};
          const tokens = [
            parsed.extracted_variant ? ('Variant: ' + parsed.extracted_variant) : '',
            sp.bar_length_cm ? ((IS_GERMAN_LOCALE ? 'Schwert: ' : 'Zaagblad: ') + sp.bar_length_cm) : '',
            sp.chain_pitch ? ((IS_GERMAN_LOCALE ? 'Teilung: ' : 'Kettingsteek: ') + sp.chain_pitch) : '',
            sp.battery_system ? ((IS_GERMAN_LOCALE ? 'Akkusystem: ' : 'Accusysteem: ') + sp.battery_system) : '',
            sp.engine_technology ? sp.engine_technology : '',
            sp.displacement_cc ? sp.displacement_cc : ''
          ].filter(Boolean);
          if (tokens.length > 0) {
            specsBox.textContent = (IS_GERMAN_LOCALE ? 'Erkannte Gerätedaten: ' : 'Herkende machinegegevens: ') + tokens.join(' · ');
            specsBox.classList.remove('hidden');
          } else {
            specsBox.classList.add('hidden');
          }
        }
        if (parsed.extracted_model_slug) {
          const modSel = document.getElementById('select-proof-model');
          if (modSel) modSel.value = parsed.extracted_model_slug;
        }
        if (parsed.extracted_serial_number) {
          const snInput = document.getElementById('input-proof-serial');
          if (snInput) snInput.value = parsed.extracted_serial_number;
        }
        if (parsed.extracted_purchase_date) {
          const dtInput = document.getElementById('input-proof-date');
          if (dtInput) dtInput.value = parsed.extracted_purchase_date;
        }
        const statusEl = document.getElementById('proof-extract-status');
        if (statusEl && sourceMethod) {
          const methodLabels = {
            TEXT_READER: IS_GERMAN_LOCALE ? 'Lokale Textdatei gelesen' : 'Tekstbestand lokaal uitgelezen',
            PDF_TEXT: IS_GERMAN_LOCALE ? 'PDF-Text lokal extrahiert' : 'PDF-tekst lokaal geëxtraheerd',
            PDF_OCR: IS_GERMAN_LOCALE ? 'Gescanntes PDF lokal per OCR erkannt' : 'Gescande PDF lokaal herkend via OCR',
            IMAGE_OCR: IS_GERMAN_LOCALE ? 'Foto lokal per OCR erkannt' : 'Foto lokaal herkend via OCR'
          };
          statusEl.textContent = '✓ ' + (methodLabels[sourceMethod] || sourceMethod);
          statusEl.className = 'text-2xs font-semibold text-emerald-300 bg-emerald-950/35 border border-emerald-700/40 rounded-lg px-2.5 py-1.5';
          statusEl.classList.remove('hidden');
        }
      }

      document.getElementById('input-proof-file')?.addEventListener('change', async (ev) => {
        const f = ev.target.files?.[0];
        if (!f) return;
        const textBox = document.getElementById('input-proof-raw-text');
        const statusEl = document.getElementById('proof-extract-status');
        const errBox = document.getElementById('purchase-proof-error');
        if (errBox) errBox.classList.add('hidden');

        try {
          if (statusEl) {
            statusEl.textContent = IS_GERMAN_LOCALE
              ? 'Dokument wird lokal im Browser verarbeitet (kein Upload)...'
              : 'Bestand wordt lokaal in uw browser uitgelezen (geen upload naar server)...';
            statusEl.className = 'text-2xs font-semibold text-sky-300 bg-sky-950/35 border border-sky-700/40 rounded-lg px-2.5 py-1.5';
            statusEl.classList.remove('hidden');
          }
          const extracted = await extractDocumentTextInBrowser(f, {
            locale: PASSPORT_LOCALE,
            onProgress: (info) => {
              if (statusEl && info?.stage) {
                const pct = typeof info.progress === 'number' ? (' (' + Math.round(info.progress * 100) + '%)') : '';
                statusEl.textContent = info.stage + pct;
              }
            }
          });
          if (textBox && typeof extracted.text === 'string') {
            textBox.value = extracted.text.slice(0, 12000);
          }
          const parsed = parsePurchaseProofText({
            rawText: extracted.text || '',
            filename: f.name || '',
            modelOptions: buildProofModelOptions(),
            locale: PASSPORT_LOCALE
          });
          applyParsedPurchaseProofToModal(parsed, extracted.method);
        } catch (extractErr) {
          if (statusEl) statusEl.classList.add('hidden');
          if (errBox) {
            errBox.textContent = extractErr?.message || (IS_GERMAN_LOCALE ? 'Datei konnte lokal nicht verarbeitet werden.' : 'Bestand kon lokaal niet worden uitgelezen.');
            errBox.classList.remove('hidden');
          }
        }
      });

      document.getElementById('btn-analyze-purchase-proof')?.addEventListener('click', async () => {
        const errBox = document.getElementById('purchase-proof-error');
        if (errBox) errBox.classList.add('hidden');
        const fObj = document.getElementById('input-proof-file')?.files?.[0] || null;
        let rawText = document.getElementById('input-proof-raw-text')?.value || '';
        let method = '';
        if (!rawText.trim() && fObj) {
          try {
            const extracted = await extractDocumentTextInBrowser(fObj, { locale: PASSPORT_LOCALE });
            rawText = extracted.text || '';
            method = extracted.method || '';
            const textBox = document.getElementById('input-proof-raw-text');
            if (textBox && rawText) textBox.value = rawText;
          } catch {}
        }
        const parsed = parsePurchaseProofText({
          rawText,
          filename: fObj?.name || '',
          modelOptions: buildProofModelOptions(),
          locale: PASSPORT_LOCALE
        });
        applyParsedPurchaseProofToModal(parsed, method);
      });

      document.getElementById('form-confirm-purchase-proof')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const errBox = document.getElementById('purchase-proof-error');
        if (errBox) errBox.classList.add('hidden');

        const targetId = document.getElementById('select-proof-target-dossier')?.value || '__new__';
        const modSel = document.getElementById('select-proof-model');
        const modelSlug = modSel?.value || '';
        const modelOpt = modSel?.options?.[modSel.selectedIndex];
        const modelName = modelOpt?.getAttribute('data-name') || modelSlug;
        const category = modelOpt?.getAttribute('data-category') || 'Kettingzaag';
        const seriesCode = modelOpt?.getAttribute('data-series') || null;
        const confirmedSerial = document.getElementById('input-proof-serial')?.value?.trim() || null;
        const confirmedDate = document.getElementById('input-proof-date')?.value || null;
        const centralConsent = document.getElementById('check-proof-central-consent')?.checked === true;

        if (!modelSlug) {
          if (errBox) {
            errBox.textContent = IS_GERMAN_LOCALE ? 'Bitte bestätigen Sie zuerst das Modell.' : 'Bevestig eerst het machinemodel.';
            errBox.classList.remove('hidden');
          }
          return;
        }

        const rawText = document.getElementById('input-proof-raw-text')?.value || '';
        const parsed = lastParsedPurchaseProof || parsePurchaseProofText({
          rawText,
          modelOptions: buildProofModelOptions(),
          locale: PASSPORT_LOCALE
        });

        let finalDossierId = targetId;
        if (targetId === '__new__') {
          const created = createDossierObject({
            modelSlug,
            modelName,
            category,
            seriesCode,
            identityStatus: IDENTITY_STATUSES.USER_CONFIRMED_MODEL,
            identitySource: IDENTITY_SOURCES.MANUAL_ENTRY,
            serialNumber: confirmedSerial,
            purchaseDate: confirmedDate,
            purchaseYear: confirmedDate ? Number(confirmedDate.slice(0, 4)) : null
          });
          const saveRes = saveDossier(created);
          if (!saveRes.success) {
            if (errBox) {
              errBox.textContent = saveRes.error || 'Opslaan mislukt.';
              errBox.classList.remove('hidden');
            }
            return;
          }
          finalDossierId = created.dossier_id;
          const videoContext = (typeof window !== 'undefined' && window.stihlInstructionVideo?.getAfterVideoContext?.()) || {};
          window.trackStihlEvent?.('machine_added', { model_slug: modelSlug, action_context: 'purchase_proof_pilot', ...videoContext });
          window.trackStihlEvent?.('passport_created', { model_slug: modelSlug, action_context: 'purchase_proof_pilot', ...videoContext });
          window.trackStihlEvent?.('passport_complete', { model_slug: modelSlug, action_context: 'purchase_proof_pilot', ...videoContext });
        }

        const effectivePurchaseDate = confirmedDate || parsed.extracted_purchase_date || null;
        const effectivePurchaseYear = effectivePurchaseDate
          ? Number(effectivePurchaseDate.slice(0, 4))
          : (parsed.extracted_purchase_year || null);

        const applyRes = applyPurchaseProofToDossier(finalDossierId, {
          extracted_model: modelName,
          extracted_serial_masked: parsed.extracted_serial_masked,
          extracted_purchase_date: effectivePurchaseDate,
          extracted_purchase_year: effectivePurchaseYear,
          masked_summary: parsed.masked_summary,
          confirmed_serial_number: confirmedSerial,
          central_db_permission: centralConsent,
          official_serial_verified: false
        });

        // P0 Safety Fix: Never pass purchase year as buildYearEstimate.
        // Require explicit centralConsent === true and full confirmed serial before queuing.
        if (applyRes.success && centralConsent && confirmedSerial) {
          try {
            await fetch('/api/field-observation', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                consent: true,
                serial: confirmedSerial,
                reportedModel: modelName,
                matchedModelSlug: modelSlug,
                observationSource: 'PURCHASE_DOCUMENT',
                purchaseDate: effectivePurchaseDate,
                purchaseYear: effectivePurchaseYear,
                confirmedSpecs: parsed.extracted_specs || null
              })
            });
          } catch {}
        }

        closePurchaseProofModal();
        renderDossierList();
        if (activeDossierId && activeDossierId === finalDossierId) {
          const refreshed = loadDossiers().find((x) => x.dossier_id === activeDossierId);
          if (refreshed) {
            renderPurchaseProofStatus(refreshed);
            refreshDossierSummaryCounts(refreshed);
          }
        }
      });

      // Enrich Serial Modal Controls (Wave 9F: lazy /api/passport/serial-lookup preserves zero inline bloat)
      const closeEnrichSerial = () => document.getElementById('modal-enrich-serial')?.classList.add('hidden');
      document.getElementById('btn-close-enrich-serial')?.addEventListener('click', closeEnrichSerial);
      document.getElementById('btn-cancel-enrich-serial')?.addEventListener('click', closeEnrichSerial);

      document.getElementById('form-enrich-serial')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!targetEnrichDossierId) return;

        const serialInput = document.getElementById('input-enrich-serial-val');
        const serialVal = (serialInput?.value || '').trim();
        const errDiv = document.getElementById('enrich-serial-error');
        if (errDiv) errDiv.classList.add('hidden');

        try {
          let lookupDb = window.__STIHL_DB__ || null;
          const cleanCheck = serialVal.replace(/[^a-zA-Z0-9]/g, '');
          if (cleanCheck.length >= 8 && cleanCheck.length <= 15) {
            try {
              const r = await fetch('/api/passport/serial-lookup?serial=' + encodeURIComponent(cleanCheck));
              if (r.ok) {
                const fetched = await r.json();
                lookupDb = fetched;
                if (Array.isArray(fetched.official_serial_anchors) && fetched.official_serial_anchors.length > 0 && window.__STIHL_DB__) {
                  const existingAnchors = Array.isArray(window.__STIHL_DB__.official_serial_anchors) ? window.__STIHL_DB__.official_serial_anchors : [];
                  window.__STIHL_DB__.official_serial_anchors = [
                    ...existingAnchors.filter((a) => a && a.serial_number !== cleanCheck),
                    ...fetched.official_serial_anchors
                  ];
                }
              }
            } catch {}
          }
          const res = enrichDossierWithSerial(targetEnrichDossierId, serialVal, lookupDb);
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
