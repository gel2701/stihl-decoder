/**
 * src/components/RepairFinderTemplate.js
 *
 * Wave 9B — Centrale Storingszoeker (NL /storingen/ & DE /de/stoerungen/)
 *
 * Hergebruikt uitsluitend de bestaande kernmodules:
 *  - ResolveTechnicalFields (`resolveTechnicalFields`)
 *  - RepairToPartsIntelligence (`buildRepairToPartsLinks`)
 *  - RepairSymptomIntelligence (`buildRepairSymptomDiagnostics`, `renderRepairSymptomSectionHtml`)
 *  - Shared Affiliate Offer Gate (`getPartAffiliateOffers` + `partitionOffersForMarket` + `validateMarketAffiliateUrl`)
 *
 * Geen afzonderlijke diagnose-engine en geen onbewezen modelcompatibiliteit.
 */

import { PRIMARY_ORIGIN } from '../config.js';
import { renderSeoMeta } from './SeoMeta.js';
import { renderBreadcrumbsHtml } from './Breadcrumbs.js';
import { buildStructuredData } from './StructuredData.js';
import { renderMultiMarketplaceButtonsHtml } from './MarketplaceButtons.js';
import { renderGermanDocument, renderGermanBreadcrumbs, buildGermanJsonLd } from './de/GermanLayout.js';
import { PartCatalogResolver } from '../parts/PartCatalogResolver.js';
import { resolveTechnicalFields } from '../TechnicalFieldResolver.js';
import { buildRepairToPartsLinks } from '../RepairToPartsIntelligence.js';
import { buildRepairSymptomDiagnostics, renderRepairSymptomSectionHtml } from '../RepairSymptomIntelligence.js';
import { getPartAffiliateOffers } from '../search/IntelligentPartsSearchEngine.js';
import { partitionOffersForMarket, sortOffersForMarket, validateMarketAffiliateUrl } from '../affiliate/MarketContext.js';
import { getSafeCategorySlug, getSafeModelPath, getSafeModelPartsPath } from '../publicationRules.js';
import { getDeModelPath, getDeModelPartsPath, isDePublishedModel } from '../i18n/dePublication.js';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const FEATURED_REPAIR_SLUGS = Object.freeze([
  'ms-261', 'ms-260', 'ms-230', 'ms-200-t', '044', '029', '024', '066', 'ms-341', 'fs-310', 'hsa-45'
]);

const COMMON_SYMPTOM_FILTERS = Object.freeze([
  { id: 'wont-start', nl: 'Machine start niet / slecht', de: 'Gerät startet nicht / schlecht' },
  { id: 'stalls-idle', nl: 'Slaat stationair af / onregelmatig', de: 'Geht im Leerlauf aus / unruhiger Lauf' },
  { id: 'loss-of-power', nl: 'Vermogensverlies onder belasting', de: 'Leistungsverlust unter Last' },
  { id: 'carburetor', nl: 'Carburateur- & brandstofprobleem', de: 'Vergaser- & Kraftstoffproblem' },
  { id: 'ignition', nl: 'Geen vonk / ontsteking', de: 'Kein Zündfunke / Zündung' },
  { id: 'chain-oil', nl: 'Kettingsmering hapert', de: 'Kettenschmierung mangelhaft' },
  { id: 'starter', nl: 'Trekstarter koord / veer defect', de: 'Anwerfvorrichtung / Starterseil defekt' },
  { id: 'maintenance', nl: 'Regulier onderhoud & service kit', de: 'Regelmäßige Wartung & Service Kit' }
]);

function normalizeSlugInput(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^stihl[-\s]+/, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function resolveModelCandidate(database, rawModelParam) {
  const models = Array.isArray(database?.models) ? database.models : [];
  const norm = normalizeSlugInput(rawModelParam);
  if (!norm) return null;
  return models.find((m) => {
    const slug = (m.slug || String(m.id || '').replace(/_/g, '-')).toLowerCase();
    const nameSlug = String(m.model_name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return slug === norm || nameSlug === norm;
  }) || null;
}

export function renderRepairFinderHtml(database = {}, {
  locale = 'nl-NL',
  origin = PRIMARY_ORIGIN,
  modelQuery = '',
  symptomQuery = ''
} = {}) {
  const isGerman = String(locale || '').toLowerCase().startsWith('de');
  const market = isGerman ? 'DE' : 'NL';
  const basePath = isGerman ? '/de/stoerungen/' : '/storingen/';
  const modelParamKey = isGerman ? 'modell' : 'model';
  const symptomParamKey = isGerman ? 'symptom' : 'symptoom';

  const allModels = Array.isArray(database?.models) ? database.models : [];
  const selectableModels = (isGerman ? allModels.filter(isDePublishedModel) : allModels)
    .filter((m) => Boolean(m?.slug || m?.id))
    .slice()
    .sort((a, b) => String(a.model_name || '').localeCompare(String(b.model_name || ''), isGerman ? 'de' : 'nl'));

  const selectedModel = resolveModelCandidate(
    isGerman ? { models: selectableModels } : database,
    modelQuery
  );
  const selectedSymptomId = String(symptomQuery || '').trim().toLowerCase();

  let selectedDiagnostics = null;
  let filteredSymptoms = [];
  let selectedSections = [];
  let selectedSlug = '';
  let selectedModelHref = null;
  let selectedPartsHref = null;

  if (selectedModel) {
    selectedSlug = selectedModel.slug || String(selectedModel.id || '').replace(/_/g, '-');
    selectedModelHref = isGerman ? getDeModelPath(selectedModel) : getSafeModelPath(selectedModel);
    selectedPartsHref = isGerman ? getDeModelPartsPath(selectedModel) : getSafeModelPartsPath(selectedModel);
    selectedSections = PartCatalogResolver.getSectionsForModel(selectedModel, null, null, database);

    const resolvedFields = resolveTechnicalFields({
      exactModelObj: selectedModel,
      model_slug: selectedSlug,
      model: selectedModel.model_name,
      baseModel: selectedModel.model_name,
      resolvedModel: selectedModel.model_name,
      identityStatus: 'MODEL_CONFIRMED',
      category: selectedModel.category
    }, database);

    const offerLookup = (partNumber, partName) => {
      const multi = getPartAffiliateOffers(partNumber, partName, { market });
      const candidates = Array.isArray(multi?.direct_offers) ? multi.direct_offers : [];
      const valid = candidates.filter((o) => o && o.url && validateMarketAffiliateUrl(o.url, market).valid);
      return sortOffersForMarket(partitionOffersForMarket(valid, market).direct_offers, market);
    };

    const repairToParts = buildRepairToPartsLinks({
      slug: selectedSlug,
      technicalSpecs: resolvedFields?.technicalSpecs,
      database,
      modelSections: selectedSections,
      offerLookup,
      locale: isGerman ? 'de-DE' : 'nl-NL'
    });

    selectedDiagnostics = buildRepairSymptomDiagnostics({
      model: selectedModel,
      technicalSpecs: resolvedFields?.technicalSpecs,
      repairIntelligence: resolvedFields?.repairIntelligence || {},
      repairToParts,
      locale: isGerman ? 'de-DE' : 'nl-NL'
    });

    const allSym = Array.isArray(selectedDiagnostics?.symptoms) ? selectedDiagnostics.symptoms : [];
    if (selectedSymptomId) {
      filteredSymptoms = allSym.filter((s) => {
        const sid = String(s.id || '').toLowerCase();
        const title = String(s.title || '').toLowerCase();
        if (sid === selectedSymptomId || sid.includes(selectedSymptomId)) return true;
        if (selectedSymptomId === 'wont-start' && /start/i.test(sid + title)) return true;
        if (selectedSymptomId === 'stalls-idle' && /idle|stationair|leerlauf|afslag|afslaan/i.test(sid + title)) return true;
        if (selectedSymptomId === 'loss-of-power' && /power|vermogen|leistung/i.test(sid + title)) return true;
        if (selectedSymptomId === 'carburetor' && /carb|vergaser|carburateur|fuel|brandstof/i.test(sid + title)) return true;
        if (selectedSymptomId === 'ignition' && /ign|ontstek|zund|zünd|spark|bougie/i.test(sid + title)) return true;
        if (selectedSymptomId === 'chain-oil' && /oil|olie|schmier|ketting|kette/i.test(sid + title)) return true;
        if (selectedSymptomId === 'starter' && /start|anwerf|trekstart/i.test(sid + title)) return true;
        if (selectedSymptomId === 'maintenance' && /maint|onderhoud|wartung|service/i.test(sid + title)) return true;
        return false;
      });
    } else {
      filteredSymptoms = allSym;
    }
  }

  const featuredModels = FEATURED_REPAIR_SLUGS
    .map((slug) => selectableModels.find((m) => (m.slug || '').toLowerCase() === slug))
    .filter(Boolean);

  const renderFinderMarketplaceButtons = (offers, ctx) => {
    const valid = (offers || []).filter((o) => o && o.url && validateMarketAffiliateUrl(o.url, market).valid);
    const direct = sortOffersForMarket(partitionOffersForMarket(valid, market).direct_offers, market);
    if (!direct.length) return '';
    return renderMultiMarketplaceButtonsHtml({ direct_offers: direct, search_offers: [] }, ctx);
  };

  const titleText = isGerman
    ? (selectedModel
        ? `STIHL ${selectedModel.model_name} Störungssuche & Reparaturhilfe | STIHLDecoder`
        : 'STIHL Störungssuche: Ursachen, Sollwerte & Ersatzteile | STIHLDecoder')
    : (selectedModel
        ? `STIHL ${selectedModel.model_name} Storingszoeker & Reparatiediagnose | STIHLDecoder`
        : 'STIHL Storingszoeker: Oorzaken, Controles & Onderdelen | STIHLDecoder');

  const descriptionText = isGerman
    ? 'Modell wählen, Symptom eingrenzen und belegte mögliche Ursachen, Prüfwerte sowie bestätigte STIHL Ersatzteile und Service Kits mit Lieferstatus DE aufrufen.'
    : 'Kies uw STIHL-machine en klacht voor mogelijke oorzaken, werkplaatscontroles, gedocumenteerde fabrieks- en afstelwaarden en bewezen onderdelen met NL-levering.';

  const h1Text = isGerman
    ? (selectedModel ? `Störungssuche STIHL ${selectedModel.model_name}` : 'Zentrale STIHL Störungs- & Reparatursuchhilfe')
    : (selectedModel ? `Storingszoeker STIHL ${selectedModel.model_name}` : 'Centrale STIHL Storingszoeker & Onderdelengids');

  const breadcrumbs = isGerman
    ? [
        { name: 'Startseite', path: '/de/' },
        { name: 'Störungssuche', path: '/de/stoerungen/' },
        ...(selectedModel ? [{ name: `STIHL ${selectedModel.model_name}`, path: `${basePath}?${modelParamKey}=${encodeURIComponent(selectedSlug)}` }] : [])
      ]
    : [
        { name: 'Home', url: '/' },
        { name: 'Storingszoeker', url: '/storingen/' },
        ...(selectedModel ? [{ name: `STIHL ${selectedModel.model_name}`, url: `${basePath}?${modelParamKey}=${encodeURIComponent(selectedSlug)}` }] : [])
      ];

  const featuredChipsHtml = featuredModels.map((m) => {
    const mSlug = m.slug || String(m.id || '').replace(/_/g, '-');
    const active = selectedSlug === mSlug;
    return `<a href="${basePath}?${modelParamKey}=${encodeURIComponent(mSlug)}${selectedSymptomId ? `&${symptomParamKey}=${encodeURIComponent(selectedSymptomId)}` : ''}" class="px-3 py-1.5 rounded-lg text-xs font-mono font-bold border transition ${active ? 'bg-orange-600 text-white border-orange-500' : 'bg-gray-950 border-gray-800 text-gray-200 hover:border-orange-500/50 hover:text-orange-300'}">STIHL ${escapeHtml(m.model_name)}</a>`;
  }).join('');

  const diagnosticsBlock = selectedModel
    ? (filteredSymptoms.length > 0
        ? `
          <div class="space-y-4">
            <div class="bg-gray-900/70 border border-gray-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div class="space-y-1">
                <span class="text-2xs uppercase tracking-wide font-bold text-orange-400">${isGerman ? 'Ausgewähltes Modell' : 'Geselecteerde machine'}</span>
                <h2 class="text-xl font-extrabold text-white">STIHL ${escapeHtml(selectedModel.model_name)}</h2>
                <p class="text-gray-300">${isGerman
                  ? `${filteredSymptoms.length} dokumentierte Störungspfade auf Basis der zentralen RepairSymptomIntelligence.`
                  : `${filteredSymptoms.length} gedocumenteerde storingsprofielen rechtstreeks uit de centrale RepairSymptomIntelligence.`}</p>
              </div>
              <div class="flex flex-wrap gap-2">
                ${selectedModelHref ? `<a href="${escapeHtml(selectedModelHref)}" class="px-3.5 py-2 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-200 font-bold transition">${isGerman ? 'Modellseite' : 'Modelpagina'} →</a>` : ''}
                ${selectedPartsHref ? `<a href="${escapeHtml(selectedPartsHref)}" class="px-3.5 py-2 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold transition">${isGerman ? 'Alle Ersatzteile' : 'Alle onderdelen'} →</a>` : ''}
                <a href="${isGerman ? `/de/maschinenpass/#add=${encodeURIComponent(selectedSlug)}` : `/stihl-paspoort/#add=${encodeURIComponent(selectedSlug)}`}" class="px-3.5 py-2 rounded-xl bg-gray-950 border border-gray-700 hover:border-orange-500/50 text-gray-200 font-bold transition">${isGerman ? 'In Maschinenpass öffnen' : 'Open in Machinepaspoort'}</a>
              </div>
            </div>

            ${renderRepairSymptomSectionHtml({
              diagnostics: { ...selectedDiagnostics, symptoms: filteredSymptoms },
              locale: isGerman ? 'de-DE' : 'nl-NL',
              modelName: selectedModel.model_name,
              renderMarketplaceButtons: renderFinderMarketplaceButtons
            })}

            ${selectedSymptomId && filteredSymptoms.length < (selectedDiagnostics?.symptoms?.length || 0) ? `
              <div class="text-xs">
                <a href="${basePath}?${modelParamKey}=${encodeURIComponent(selectedSlug)}" class="text-orange-400 font-bold hover:underline">
                  ${isGerman ? `Alle ${selectedDiagnostics.symptoms.length} Symptome für STIHL ${escapeHtml(selectedModel.model_name)} anzeigen →` : `Toon alle ${selectedDiagnostics.symptoms.length} storingen voor STIHL ${escapeHtml(selectedModel.model_name)} →`}
                </a>
              </div>` : ''}
          </div>
        `
        : `
          <div class="bg-amber-950/30 border border-amber-500/30 rounded-2xl p-5 space-y-2 text-xs text-amber-100">
            <h2 class="text-base font-bold text-amber-300">${isGerman ? `Keine spezifischen Störungsdaten für diesen Filter (${escapeHtml(selectedModel.model_name)})` : `Geen specifieke storingskaart voor dit filter (${escapeHtml(selectedModel.model_name)})`}</h2>
            <p class="leading-relaxed">${isGerman
              ? 'Es werden ausschließlich durch Quellen und Katalog-Fitments belegte Diagnosen angezeigt; unbewiesene Vermutungen werden unterdrückt.'
              : 'Alleen storingen met bewezen onderdelen, onderhoudssets of fabrieks- en afstelwaarden worden getoond. We tonen geen onbewezen gissingen.'}</p>
            <div class="flex flex-wrap gap-2 pt-1">
              ${selectedSymptomId ? `<a href="${basePath}?${modelParamKey}=${encodeURIComponent(selectedSlug)}" class="px-3.5 py-2 rounded-xl bg-orange-600 text-white font-bold">${isGerman ? 'Symptomfilter zurücksetzen' : 'Wis klachtfilter'}</a>` : ''}
              ${selectedPartsHref ? `<a href="${escapeHtml(selectedPartsHref)}" class="px-3.5 py-2 rounded-xl bg-gray-800 text-gray-200 font-bold">${isGerman ? 'Ersatzteilkatalog ansehen' : 'Bekijk onderdelencatalogus'} →</a>` : ''}
            </div>
          </div>
        `)
    : `
      <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-4 text-xs" data-repair-finder-overview="true">
        <h2 class="text-lg font-bold text-white">${isGerman ? 'Beliebte Modelle direkt prüfen' : 'Veelgezochte modellen direct controleren'}</h2>
        <p class="text-gray-300 leading-relaxed">${isGerman
          ? 'Wählen Sie oben ein beliebiges STIHL Modell oder starten Sie direkt mit einer häufig gesuchten Maschine:'
          : 'Kies hierboven een willekeurig STIHL-model uit de catalogus, of open direct een veelgezochte machine:'}</p>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          ${featuredModels.slice(0, 6).map((m) => {
            const mSlug = m.slug || String(m.id || '').replace(/_/g, '-');
            return `<a href="${basePath}?${modelParamKey}=${encodeURIComponent(mSlug)}" class="bg-gray-950/80 border border-gray-800 hover:border-orange-500/50 rounded-xl p-4 space-y-1 transition block">
              <div class="text-sm font-bold text-white">STIHL ${escapeHtml(m.model_name)}</div>
              <div class="text-2xs text-gray-400">${escapeHtml(m.category || (isGerman ? 'Gerät' : 'Machine'))}${m.series_code ? ` · ${isGerman ? 'Baureihe' : 'Serie'} ${escapeHtml(m.series_code)}` : ''}</div>
              <span class="inline-block text-2xs font-bold text-orange-400 pt-1">${isGerman ? 'Störungen & Teile öffnen →' : 'Open storingen & onderdelen →'}</span>
            </a>`;
          }).join('')}
        </div>
      </section>
    `;

  const mainBody = `
    <section class="space-y-3">
      ${isGerman ? renderGermanBreadcrumbs(breadcrumbs) : renderBreadcrumbsHtml(breadcrumbs)}
      <div class="flex flex-wrap items-center gap-2">
        <span class="px-2.5 py-0.5 rounded-full text-2xs font-mono font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30">
          ${isGerman ? 'Repair Intelligence · Bewiesene Teile' : 'Repair Intelligence · Bewezen Onderdelen'}
        </span>
      </div>
      <h1 class="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">${escapeHtml(h1Text)}</h1>
      <p class="text-sm text-gray-300 max-w-3xl leading-relaxed">${escapeHtml(descriptionText)}</p>
    </section>

    <section class="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-4" data-repair-finder-form="true">
      <form action="${basePath}" method="get" class="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end text-xs">
        <label class="space-y-1 block">
          <span class="text-gray-300 font-bold block">${isGerman ? '1. STIHL-Modell wählen' : '1. Kies STIHL-machine'}</span>
          <select name="${modelParamKey}" required class="w-full px-3 py-2.5 rounded-xl bg-gray-950 border border-gray-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/70">
            <option value="">${isGerman ? '— Modell auswählen —' : '— Selecteer een model —'}</option>
            ${selectableModels.map((m) => {
              const mSlug = m.slug || String(m.id || '').replace(/_/g, '-');
              return `<option value="${escapeHtml(mSlug)}"${selectedSlug === mSlug ? ' selected' : ''}>STIHL ${escapeHtml(m.model_name)}</option>`;
            }).join('')}
          </select>
        </label>

        <label class="space-y-1 block">
          <span class="text-gray-300 font-bold block">${isGerman ? '2. Symptom / Wartung eingrenzen' : '2. Kies klacht of onderhoud'}</span>
          <select name="${symptomParamKey}" class="w-full px-3 py-2.5 rounded-xl bg-gray-950 border border-gray-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/70">
            <option value="">${isGerman ? 'Alle Störungen anzeigen' : 'Alle beschikbare storingen'}</option>
            ${COMMON_SYMPTOM_FILTERS.map((s) => `<option value="${escapeHtml(s.id)}"${selectedSymptomId === s.id ? ' selected' : ''}>${escapeHtml(isGerman ? s.de : s.nl)}</option>`).join('')}
          </select>
        </label>

        <button type="submit" class="px-5 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-sm font-bold transition shadow-md shadow-orange-600/20 min-h-[42px]">
          ${isGerman ? 'Diagnose & Teile laden →' : 'Bekijk oorzaken & onderdelen →'}
        </button>
      </form>

      <div class="pt-2 border-t border-gray-800/80 space-y-2">
        <span class="text-2xs uppercase tracking-wide text-gray-400 font-bold block">${isGerman ? 'Schnellauswahl häufig gesuchter Modelle' : 'Snelle keuze veelgezochte modellen'}</span>
        <div class="flex flex-wrap gap-2">${featuredChipsHtml}</div>
      </div>
    </section>

    ${diagnosticsBlock}
  `;

  const isFilteredVariant = Boolean(selectedModel || selectedSymptomId);
  const robotsRule = isFilteredVariant ? 'noindex, follow' : 'index, follow';

  if (isGerman) {
    const jsonLdData = buildGermanJsonLd({
      path: basePath,
      name: titleText,
      description: descriptionText,
      breadcrumbs: breadcrumbs.map((b) => ({ name: b.name, path: b.path }))
    });
    return renderGermanDocument({
      title: titleText,
      description: descriptionText,
      path: basePath,
      neutralPath: '/storingen/',
      bodyHtml: mainBody,
      jsonLdData,
      existsInBothLanguages: !isFilteredVariant,
      robotsContent: robotsRule
    });
  }

  const canonicalUrl = `${origin}/storingen/`;
  const seoMetaHtml = renderSeoMeta({
    title: titleText,
    description: descriptionText,
    canonicalUrl,
    robotsContent: robotsRule,
    alternates: isFilteredVariant ? null : {
      'nl-NL': '/storingen/',
      'de-DE': '/de/stoerungen/'
    },
    jsonLdData: buildStructuredData({
      pageType: 'guide',
      breadcrumbs,
      url: canonicalUrl
    })
  });

  return `<!DOCTYPE html>
<html lang="nl" class="dark">
<head>
  ${seoMetaHtml}
  <link rel="preload" href="/css/tailwind.css" as="style">
  <link rel="stylesheet" href="/css/tailwind.css">
  <link rel="stylesheet" href="/css/styles.css">
</head>
<body class="bg-gray-950 text-gray-100 min-h-screen flex flex-col font-sans">
  <header class="border-b border-gray-800 bg-gray-900/80 backdrop-blur sticky top-0 z-50">
    <div class="max-w-5xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
      <a href="/" class="flex items-center gap-3">
        <div class="w-10 h-10 rounded-lg bg-orange-600 flex items-center justify-center font-black text-xl text-white shadow-lg shadow-orange-600/30">S</div>
        <div>
          <span class="text-lg font-bold tracking-tight text-white">STIHL Decoder</span>
          <p class="text-2xs text-gray-400">Storingszoeker &amp; Reparatie-intelligentie</p>
        </div>
      </a>
      <nav class="flex flex-wrap items-center gap-2 text-xs font-medium" aria-label="Hoofdnavigatie">
        <a href="/" class="px-2.5 py-1.5 rounded-lg hover:bg-gray-800 text-gray-300 hover:text-white transition">Decoder</a>
        <a href="/onderdeelnummer/" class="px-2.5 py-1.5 rounded-lg hover:bg-gray-800 text-gray-300 hover:text-white transition">Onderdelen</a>
        <a href="/stihl-paspoort/" class="px-2.5 py-1.5 rounded-lg hover:bg-gray-800 text-gray-300 hover:text-white transition">Machinepaspoort</a>
        <a href="/de/stoerungen/" hreflang="de-DE" lang="de" class="px-2.5 py-1.5 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-700 transition">Deutsch</a>
      </nav>
    </div>
  </header>

  <main class="max-w-5xl mx-auto px-4 py-6 flex-1 w-full space-y-6">
    ${mainBody}
  </main>

  <footer class="border-t border-gray-800 bg-gray-950 py-8 mt-12 text-xs text-gray-500">
    <div class="max-w-5xl mx-auto px-4 space-y-2 text-center">
      <p class="font-medium text-gray-400">Onafhankelijke technische STIHL kennisbank · Werk uitsluitend veilig volgens de fabrikantvoorschriften.</p>
      <p class="text-2xs"><a href="/" class="text-orange-400 hover:underline">Home</a> · <a href="/stihl-paspoort/" class="text-orange-400 hover:underline">Machinepaspoort</a> · <a href="/database-monitor/" class="text-orange-400 hover:underline">Database Monitor</a> · <a href="/de/stoerungen/" class="text-orange-400 hover:underline">Deutsch</a></p>
    </div>
  </footer>
</body>
</html>`;
}
