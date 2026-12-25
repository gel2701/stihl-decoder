/**
 * Data-Driven Category Landing Page SSR Template Renderer for STIHLDecoder.nl
 */

import { buildStructuredData } from './StructuredData.js';
import { renderSeoMeta } from './SeoMeta.js';
import { renderBreadcrumbsHtml } from './Breadcrumbs.js';
import { getModelVerificationSummary } from '../canonicalData.js';
import { getRegisteredComparisons, getSafeModelPath, getSerialLocationAnswer } from '../publicationRules.js';
import { PartCatalogResolver } from '../parts/PartCatalogResolver.js';
import { PRIMARY_ORIGIN } from '../config.js';
import { formatPublicTechnicalValue, getPublicTechnicalDisplayState } from '../publicEvidence.js';

function renderCategorySpec(model, field, database, formatter) {
  const state = getPublicTechnicalDisplayState(model.slug || model.model_name, field, database);
  if (state.single_value_eligible) {
    return formatPublicTechnicalValue(state, formatter);
  }
  if (state.evidence_status === 'OFFICIAL_CONFLICTED') {
    return 'Bronverschil';
  }
  return 'Niet betrouwbaar gedocumenteerd';
}

function buildCategoryAnswerBlock(categorySlug, categoryTitle, categoryModels, database) {
  const total = categoryModels.length;
  const withParts = categoryModels.filter((model) => PartCatalogResolver.hasPartsForModel(model, database)).length;
  const serialAnswer = getSerialLocationAnswer(categorySlug);

  return `
    <!-- Phase 104: self-contained category answer block -->
    <section id="categorie-antwoord" class="bg-gray-900/60 border border-gray-800 rounded-2xl p-6 space-y-3" data-category-answer="phase104">
      <h2 class="text-lg font-bold text-white border-b border-gray-800 pb-2">
        ${categoryTitle} in het kort
      </h2>
      <p class="text-sm text-gray-200 leading-relaxed" data-category-answer-text="phase104">
        Deze pagina bundelt ${total} gepubliceerde ${categoryTitle}-modellen uit de canonieke database.
        Voor ${withParts} daarvan is een onderdelensectie met tekeningposities beschikbaar; de overige modellen
        hebben nog geen gepubliceerde onderdelenkaart. ${serialAnswer}
        Ontbrekende gegevens worden als "niet gedocumenteerd" benoemd en niet als nul gepresenteerd;
        per model staat de zichtbare bronstatus in de modellenlijst.
      </p>
      <ul class="text-2xs space-y-1.5 border-t border-gray-800 pt-3">
        <li>
          <a href="/methodologie/" class="text-orange-400 font-bold hover:underline">Onderzoeksmethodologie</a>
          <span class="text-gray-400"> — hoe bronnen worden gewogen en wat "bevestigde compatibiliteit" betekent.</span>
        </li>
        <li>
          <a href="/bronnen/" class="text-orange-400 font-bold hover:underline">Bronnenoverzicht</a>
          <span class="text-gray-400"> — gebruikte broncategorieën en de betekenis van de statuslabels.</span>
        </li>
        <li>
          <a href="/onderdeelnummer/" class="text-orange-400 font-bold hover:underline">STIHL onderdeelnummers</a>
          <span class="text-gray-400"> — 11-cijferige onderdeelnummers en serieprefixen.</span>
        </li>
        <li>
          <a href="/database-monitor/" class="text-orange-400 font-bold hover:underline">Database Monitor</a>
          <span class="text-gray-400"> — actuele dekking van de database in aantallen.</span>
        </li>
      </ul>
    </section>`;
}

export function renderCategoryPageHtml(categorySlug, database, baseUrl = PRIMARY_ORIGIN) {
  const categoryNames = {
    'kettingzagen': 'STIHL Kettingzagen',
    'bosmaaiers': 'STIHL Bosmaaiers',
    'bladblazers': 'STIHL Bladblazers',
    'heggenscharen': 'STIHL Heggenscharen',
    'accu-kettingzagen': 'STIHL Accu Kettingzagen',
    'doorslijpers': 'STIHL Doorslijpers',
    'nevelspuiten': 'STIHL Nevelspuiten',
    'accus': "STIHL Accu's",
    'toebehoren': 'STIHL Toebehoren & Slijpmachines'
  };

  const categoryTitle = categoryNames[categorySlug] || `STIHL ${categorySlug}`;
  const canonicalUrl = `${baseUrl}/${categorySlug}/`;

  const breadcrumbs = [
    { name: 'Home', url: '/' },
    { name: categoryTitle, url: `/${categorySlug}/` }
  ];

  // Filter models belonging to this category (needed for the ItemList before rendering)
  const allModels = database.models || [];
  const categoryModels = allModels.filter(m => m.category_slug === categorySlug);

  const jsonLdData = buildStructuredData({
    pageType: 'category',
    category: { slug: categorySlug, name: categoryTitle },
    models: categoryModels,
    pageDescription: `Bekijk het complete overzicht van alle ${categoryTitle} met zichtbare bronstatus, onderdeleninformatie en aanwijzingen voor serienummer- en typeplaatjecontrole.`,
    breadcrumbs,
    url: canonicalUrl
  });

  const seoMetaHtml = renderSeoMeta({
    title: `${categoryTitle} Modellen & Serienummer | STIHLDecoder`,
    description: `Compleet overzicht van alle ${categoryTitle}. Bekijk modeldata, bronstatus en controleer serienummers zonder meer zekerheid te claimen dan de bronlaag ondersteunt.`,
    canonicalUrl,
    ogType: 'website',
    jsonLdData
  });

  const breadcrumbsHtml = renderBreadcrumbsHtml(breadcrumbs);

  const activeComparisons = getRegisteredComparisons(categorySlug);

  // Keep the category landing page compact: the first 12 model cards are
  // always visible, all remaining models stay in the HTML inside a native
  // <details> element so search engines keep every internal link.
  const modelCardHtml = categoryModels.map(m => {
    const modelPath = getSafeModelPath(m);
    const verification = getModelVerificationSummary(m);
    if (!modelPath) return '';
    return `
            <a href="${modelPath}" class="bg-gray-900/70 border border-gray-800 hover:border-orange-500 p-5 rounded-2xl transition space-y-3 block group">
              <div class="flex justify-between items-start">
                <span class="font-extrabold text-white text-lg group-hover:text-orange-400 font-mono">STIHL ${m.model_name}</span>
                <span class="px-2 py-0.5 rounded text-2xs font-bold bg-orange-500/10 text-orange-400 border border-orange-500/20">${m.series_code ? `Serie ${m.series_code}` : 'Model'}</span>
              </div>
              <div class="text-xs text-gray-400 space-y-1">
                <p>• Vermogen: <strong class="text-gray-200">${renderCategorySpec(m, 'power_kw', database, (value) => `${value} kW`)}</strong></p>
                <p>• Cilinderinhoud: <strong class="text-gray-200">${renderCategorySpec(m, 'displacement_cc', database, (value) => `${value} cc`)}</strong></p>
                <p>• Gewicht: <strong class="text-gray-200">${renderCategorySpec(m, 'weight_kg', database, (value) => `${value} kg`)}</strong></p>
                <p>• Bronstatus: <strong class="text-gray-200">${verification.badgeLabel}</strong></p>
              </div>
              <div class="pt-2 border-t border-gray-800 flex justify-between items-center text-2xs font-bold text-orange-400">
                <span>Bekijk Modelgids & Serienummers</span>
                <span>→</span>
              </div>
            </a>
          `;
  }).filter(Boolean);
  const initialModelCards = modelCardHtml.slice(0, 12).join('');
  const remainingModelCards = modelCardHtml.slice(12).join('');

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
            <span class="text-xs font-mono font-medium px-2 py-0.5 rounded-full bg-orange-500/20 text-orange-400 border border-orange-500/30">Categorie Categoriehub</span>
          </span>
          <p class="text-xs text-gray-400">Canoniek modellenoverzicht</p>
        </div>
      </a>
      <a href="/" class="text-xs text-orange-400 font-bold hover:underline">← Terug naar Zoeken</a>
    </div>
  </header>

  <!-- Main Content -->
  <main id="main-content" class="max-w-5xl mx-auto px-4 py-6 flex-1 w-full space-y-8">

    <!-- Breadcrumbs -->
    ${breadcrumbsHtml}

    <!-- Header & H1 Title -->
    <header class="space-y-3">
      <span class="px-3 py-1 rounded-full text-xs font-mono font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30 inline-block">
        Categorie Overzicht met bronstatus
      </span>
      <h1 class="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
        ${categoryTitle}: Modellen, Specificaties & Serienummers
      </h1>
      <p class="text-sm text-gray-300 leading-relaxed max-w-3xl">
        Bekijk alle bekende ${categoryTitle} in onze canonieke database. Selecteer een model voor bronstatus, onderdeleninformatie en een voorzichtige interpretatie van de beschikbare modeldata.
      </p>
    </header>

    ${buildCategoryAnswerBlock(categorySlug, categoryTitle, categoryModels, database)}

    <!-- Prominent Decoder CTA Card -->
    <section class="bg-gray-900 border border-gray-800 p-6 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 stihl-orange-glow">
      <div class="space-y-1">
        <div class="flex items-center gap-2">
          <svg class="w-5 h-5 text-orange-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>
          <h2 class="text-lg font-bold text-white">Direct serienummer van een ${categoryTitle} controleren?</h2>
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

    <!-- Category Models Grid -->
    <section class="space-y-4">
      <h2 class="text-2xl font-black border-b border-gray-800 pb-2 text-white flex items-center justify-between">
        <span>Gepubliceerde ${categoryTitle}</span>
        <span class="text-xs text-gray-400 font-normal">${categoryModels.length} Gepubliceerde modellen</span>
      </h2>

      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        ${initialModelCards}
      </div>
      ${remainingModelCards ? `
      <details class="bg-gray-900/40 border border-gray-800 rounded-2xl px-4">
        <summary class="cursor-pointer py-3 min-h-[44px] text-sm font-semibold text-orange-300 hover:text-orange-200">
          Toon alle ${modelCardHtml.length} modellen <span class="text-2xs font-mono text-gray-400">(+${modelCardHtml.length - 12} meer)</span>
        </summary>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 pb-4">
          ${remainingModelCards}
        </div>
      </details>
      ` : ''}
    </section>

    <!-- Category Popular Comparisons -->
    ${activeComparisons.length > 0 ? `
      <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-6 space-y-4">
        <h3 class="text-lg font-bold text-white">Populaire ${categoryTitle} Vergelijkingen:</h3>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          ${activeComparisons.map(c => `
            <a href="/vergelijk/${c.slug}/" class="bg-gray-950 p-4 rounded-xl border border-gray-800 hover:border-orange-500 block font-bold text-white">
              <span class="text-orange-400 block font-mono text-xs">${c.label}</span>
              ${c.title} →
            </a>
          `).join('')}
        </div>
      </section>
    ` : ''}

    <!-- Interlinking Hub -->
    <section class="bg-gray-900/60 border border-gray-800 p-5 rounded-2xl space-y-3 text-xs">
      <h3 class="text-sm font-bold text-white">Relevante STIHL Gidsen & Kennisbank:</h3>
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 text-gray-300">
        <a href="/gidsen/serienummer-locaties/" class="hover:text-orange-400 hover:underline">→ Serienummer Locaties</a>
        <a href="/onderdeelnummer/" class="hover:text-orange-400 hover:underline">→ Onderdeelnummer Gids</a>
        <a href="/stihl-paspoort/" class="hover:text-orange-400 hover:underline">→ STIHL Machinepaspoort</a>
      </div>
    </section>

  </main>

  <!-- Footer -->
  <footer class="border-t border-gray-800 bg-gray-950 py-8 text-center text-xs text-gray-500 mt-12">
    <div class="max-w-6xl mx-auto px-4 space-y-3">
      <p class="font-medium text-gray-400">STIHL Machine & Serienummer Decoder Tool</p>
      <p class="max-w-3xl mx-auto text-gray-500 text-2xs leading-relaxed">
        <strong>Disclaimer:</strong> STIHLDecoder.nl is een onafhankelijk informatief hulpmiddel. Niet gelieerd aan ANDREAS STIHL AG & Co. KG.
      </p>
    </div>
  </footer>

</body>
</html>`;
}
