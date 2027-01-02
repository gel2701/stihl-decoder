/**
 * Model Parts Compatibility Page SSR Template Renderer for STIHLDecoder.nl
 * Phase 49A / Phase 52C — User Trust, Drive Context Safety & Canonical Parts Foundation
 */

import { buildStructuredData } from './StructuredData.js';
import { renderSeoMeta } from './SeoMeta.js';
import { renderBreadcrumbsHtml } from './Breadcrumbs.js';
import { renderAffiliateLink } from './AffiliateLink.js';
import { getModelVerificationSummary } from '../canonicalData.js';
import {
  getSafeCategorySlug,
  getSafeModelPath,
  isPetrolModel,
  isBatteryModel,
  getRelevantPublicLinks
} from '../publicationRules.js';
import { PRIMARY_ORIGIN } from '../config.js';
import { formatPublicTechnicalValue, getPublicTechnicalDisplayState } from '../publicEvidence.js';
import { PartCatalogResolver } from '../parts/PartCatalogResolver.js';
import { PartNormalizer } from '../parts/PartNormalizer.js';
import { PartNameNormalizer } from '../parts/PartNameNormalizer.js';
import { getPartAffiliateOffers } from '../search/IntelligentPartsSearchEngine.js';
import { renderMultiMarketplaceButtonsHtml, countCompactBuyOptions, prepareCompactBuyOptions } from './MarketplaceButtons.js';
import { localizePartSectionName } from '../parts/PartSectionLabels.js';
import { getDeModelPartsPath, isDeIndexApproved, isDeIndexableModel } from '../i18n/dePublication.js';
import { renderDiagramAvailabilityNoticeHtml } from './DiagramAvailabilityNotice.js';
import { renderPartsDiagramViewerHtml, resolveDiagramSectionIndex } from './PartsDiagramViewer.js';
import { resolveDiagramSourceContext } from '../parts/DiagramSourceRegister.js';
import { renderPartsVisualFinderHtml, visualExcludeTypesForContext } from './PartsVisualFinder.js';
import { renderPartsListButtonsHtml, PARTS_CONTROLS_SCRIPT_HTML } from '../parts/PartsListButtons.js';
import { appendInstructionVideoJsonLd, getInstructionVideo, isChainsawVideoModel, isPetrolChainsawForStartVideo, INSTRUCTION_VIDEO_START_CAUSES_KEY, renderInstructionVideoTriggerHtml } from './InstructionVideo.js';

function renderSafeTechnicalValue(model, field, database, formatter) {
  const state = getPublicTechnicalDisplayState(model.slug || model.model_name, field, database);
  if (state.single_value_eligible) {
    return formatPublicTechnicalValue(state, formatter);
  }
  if (state.evidence_status === 'OFFICIAL_CONFLICTED') {
    return 'Bronverschil';
  }
  return 'Niet betrouwbaar gedocumenteerd';
}

function formatPublicSectionName(sectionName, fallback = 'Algemene onderdelen') {
  return localizePartSectionName(sectionName, 'nl-NL', fallback);
}

export function renderModelPartsPageHtml(model, database, baseUrl = PRIMARY_ORIGIN, options = {}) {
  const categorySlug = getSafeCategorySlug(model);
  const slug = model.slug || model.id.replace(/_/g, '-');
  const canonicalUrl = categorySlug ? `${baseUrl}/${categorySlug}/${slug}/onderdelen/` : `${baseUrl}/onderdelen-onbekend/${slug}/`;
  const modelPath = getSafeModelPath(model);

  const requestedConfig = options.configurationKey || null;
  const rawRequestedVariant = options.variantKey ? String(options.variantKey).trim() : '';
  const normalizeVariantToken = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const requestedVariant = rawRequestedVariant ? normalizeVariantToken(rawRequestedVariant) : null;
  // Verified production variants (uitvoeringen) of this family, with the
  // variant name that the variant registry itself documents. Accept both the
  // registry key (e.g. c_m) and the documented display name (e.g. MS 261 C-M)
  // so a selected variant is kept when the visitor follows a diagnosis link.
  const variantViews = PartCatalogResolver.getVerifiedVariantsForModel(model, database);
  const selectedVariant = requestedVariant
    ? (variantViews.find((variant) => normalizeVariantToken(variant.variant_key) === requestedVariant
      || normalizeVariantToken(variant.variant_name) === requestedVariant) || null)
    : null;
  const configurations = PartCatalogResolver.getConfigurationsForModel(model, database);
  const baseSections = PartCatalogResolver.getSectionsForModel(model, null, requestedConfig, database);
  // Parts registered only per exact configuration (e.g. top-handle diagrams) are
  // still this model's verified catalog: show its first configuration instead of
  // an empty base view.
  const autoConfig = !requestedConfig && !selectedVariant && baseSections.length === 0 && configurations.length > 0
    ? configurations[0].configuration_key
    : null;
  const selectedConfig = requestedConfig || autoConfig;
  // A variant view renders only the fitments registered for that verified
  // uitvoering; it never widens the compatibility scope of this page.
  let sections = selectedVariant
    ? PartCatalogResolver.getSectionsForModel(model, selectedVariant.variant_key, requestedConfig, database)
    : (autoConfig
      ? PartCatalogResolver.getSectionsForModel(model, null, autoConfig, database)
      : baseSections);
  // UX-3C: local-only archive drawing preview. The synthetic section is built
  // server-side from proven UX-3B catalog bindings and is only supplied when
  // the explicit local preview gate is enabled.
  if (options.archiveSection && options.archiveDrawingId) {
    sections = [options.archiveSection];
  }
  const totalPartsCount = sections.reduce((acc, s) => acc + s.parts.length, 0);
  const allModelSections = (!requestedConfig && !autoConfig)
    ? baseSections
    : PartCatalogResolver.getSectionsForModel(model, null, null, database);
  const catalogTotalPartsCount = configurations.length > 0
    ? configurations.reduce((acc, c) => acc + c.part_count, 0)
    : allModelSections.reduce((acc, s) => acc + s.parts.length, 0);
  const hasRenderableParts = PartCatalogResolver.hasPartsForModel(model, database) || Boolean(selectedVariant && sections.length > 0);
  // UX-1: central interactive position diagram for the selected machine group.
  const diagramSectionIndex = resolveDiagramSectionIndex(sections, options.diagramSectionIndex);
  const diagramExtraQuery = [
    selectedConfig ? `config=${encodeURIComponent(selectedConfig)}` : '',
    selectedVariant ? `variant=${encodeURIComponent(selectedVariant.variant_key)}` : ''
  ].filter(Boolean).join('&');
  const selectedConfigLabel = selectedConfig
    ? (configurations.find((c) => c.configuration_key === selectedConfig)?.display_label || selectedConfig)
    : '';
  const compatibilityLabel = selectedVariant?.variant_name || selectedConfigLabel || '';
  // UX-3: variant selector inside the viewer and verified external source pages.
  const viewerVariantOptions = variantViews.length > 0
    ? [
        {
          key: '',
          label: 'Basisuitvoering',
          url: `?${selectedConfig ? `config=${encodeURIComponent(selectedConfig)}` : `diagram=${diagramSectionIndex}`}#diagram-viewer`,
          current: !selectedVariant
        },
        ...variantViews.map((variant) => ({
          key: variant.variant_key,
          label: variant.display_label || variant.variant_name || variant.variant_key,
          url: `?variant=${encodeURIComponent(variant.variant_key)}${selectedConfig ? `&config=${encodeURIComponent(selectedConfig)}` : ''}#diagram-viewer`,
          current: Boolean(selectedVariant && selectedVariant.variant_key === variant.variant_key)
        }))
      ]
    : [];
  const diagramSourceContext = diagramSectionIndex >= 0
    ? resolveDiagramSourceContext({
        modelSlug: slug,
        canonicalModelId: model.id,
        variantKey: selectedVariant?.variant_key || '',
        sections,
        selectedSectionIndex: diagramSectionIndex,
        locale: 'nl-NL',
        requestedDrawingId: options.archiveDrawingId || null,
        allowArchivePreview: options.allowArchivePreview ?? null,
        archiveVisualValidation: options.archiveVisualValidation || null
      })
    : null;
  const diagramViewerHtml = diagramSectionIndex >= 0
    ? renderPartsDiagramViewerHtml({
        modelName: model.model_name,
        modelSlug: slug,
        sections,
        selectedSectionIndex: diagramSectionIndex,
        locale: 'nl-NL',
        extraQuery: diagramExtraQuery,
        variantLabel: compatibilityLabel,
        variantOptions: viewerVariantOptions,
        sourceRefs: diagramSourceContext?.source_refs || [],
        primarySourceRef: diagramSourceContext?.primary_ref || null,
        licensedDrawing: diagramSourceContext?.licensed_drawing || null
      })
    : '';
  // UX-1B: own generic part-type pictograms linked only to verified fitments
  // of this view; no official STIHL drawing, no invented position.
  const visualFinderParts = sections.flatMap((sec) => (sec.parts || []).map((part) => ({ ...part, section_name: sec.section_name })));
  const visualFinderHtml = renderPartsVisualFinderHtml({
    modelName: model.model_name,
    modelSlug: slug,
    variantLabel: compatibilityLabel,
    parts: visualFinderParts,
    locale: 'nl-NL',
    excludeTypes: visualExcludeTypesForContext({ isBattery: isBatteryModel(model), categorySlug })
  });
  const variantPromptHtml = variantViews.length > 0 && !selectedVariant
    ? `<section id="variant-keuze" data-variant-prompt="true" class="bg-amber-950/20 border border-amber-500/40 rounded-2xl p-4 space-y-2">
        <h2 class="text-sm font-bold text-amber-100">Kies de uitvoering van je STIHL ${model.model_name}</h2>
        <p class="text-2xs text-amber-100/90 leading-relaxed">Deze machine heeft ${variantViews.length} gedocumenteerde uitvoeringen met elk hun eigen onderdelen en positiediagram. Kies je uitvoering voor de juiste onderdeelnummers en posities.</p>
        <div class="flex flex-wrap gap-2">
          ${variantViews.map((variant) => `<a href="?variant=${encodeURIComponent(variant.variant_key)}#diagram-viewer" data-variant-prompt-link="${variant.variant_key}" class="inline-flex min-h-[44px] items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gray-950 border border-amber-500/40 text-amber-100 text-xs font-semibold hover:border-orange-400">${variant.display_label} <span class="font-mono text-2xs text-amber-300/80">${variant.part_count}</span></a>`).join('')}
        </div>
      </section>`
    : '';

  const breadcrumbs = [
    { name: 'Home', url: '/' },
    ...(categorySlug ? [{ name: model.category || 'Modellen', url: `/${categorySlug}/` }] : []),
    { name: `STIHL ${model.model_name}`, url: modelPath || canonicalUrl.replace('/onderdelen/', '/') },
    { name: 'Onderdelen & Tekeningposities', url: categorySlug ? `/${categorySlug}/${slug}/onderdelen/` : canonicalUrl.replace(baseUrl, '') }
  ];

  const metaDescription = isBatteryModel(model)
    ? `Bekijk STIHL ${model.model_name} onderdelen, onderdeelnummers, tekeningposities en compatibiliteit. Bekijk aandrijving, schakelaar, behuizing en toebehoren voor accugereedschap. Controleer uitvoering voor u bestelt.`
    : `Bekijk STIHL ${model.model_name} onderdelen, onderdeelnummers, tekeningposities en compatibiliteit. Bekijk carburateur, luchtfilter, bougie, starter en toebehoren. Controleer uitvoering voor u bestelt.`;

  const jsonLdData = buildStructuredData({
    pageType: 'model-parts',
    model,
    intent: {
      title: `STIHL ${model.model_name} Onderdelen & Tekeningposities Gids`,
      description: metaDescription
    },
    breadcrumbs,
    url: canonicalUrl
  });

  // Chain-selection video for chainsaw parts pages. The follow-up keeps the
  // selected model and variant by pointing to the chain section on this page.
  const isChainsawForVideo = isChainsawVideoModel(model);
  const chainInstructionVideo = isChainsawForVideo ? getInstructionVideo('chain-selection-stihl') : null;
  if (chainInstructionVideo) {
    appendInstructionVideoJsonLd(jsonLdData, { video: chainInstructionVideo.key, locale: 'nl-NL' });
  }
  const chainSectionIndex = sections.findIndex((section) => /ketting|zaagblad|saw chain|guide bar|schneid|kette/i.test(String(section?.section_name || section?.name || '')));
  const chainFollowUpHref = chainSectionIndex >= 0 ? `#section-${chainSectionIndex}` : '#chain-parts';
  const chainInstructionVideoSectionHtml = chainInstructionVideo
    ? `<section data-instruction-video-section="model_parts_chain" aria-label="Instructievideo zaagketting kiezen" class="max-w-3xl">
        ${renderInstructionVideoTriggerHtml({
          video: chainInstructionVideo.key,
          locale: 'nl-NL',
          placement: 'model_parts_chain',
          variant: 'card',
          modelSlug: slug,
          followUpHref: chainFollowUpHref
        })}
      </section>`
    : '';

  // Start-problem video for petrol chainsaws only; the follow-up keeps the
  // selected model and documented variant when the visitor opens the diagnosis.
  const startInstructionVideo = isPetrolChainsawForStartVideo(model) ? getInstructionVideo(INSTRUCTION_VIDEO_START_CAUSES_KEY) : null;
  if (startInstructionVideo) {
    appendInstructionVideoJsonLd(jsonLdData, { video: startInstructionVideo.key, locale: 'nl-NL' });
  }
  const startFollowUpParams = new URLSearchParams();
  startFollowUpParams.set('model', slug);
  const startVariantLabel = selectedVariant?.variant_name || selectedVariant?.variant_key || '';
  if (startVariantLabel) startFollowUpParams.set('variant', startVariantLabel);
  const startFollowUpHref = `/gidsen/stihl-kettingzaag-start-niet/?${startFollowUpParams.toString()}#diagnose`;
  const startInstructionVideoSectionHtml = startInstructionVideo
    ? `<section data-instruction-video-section="model_parts_start" aria-label="Instructievideo 6 oorzaken bij startproblemen" class="max-w-3xl">
        ${renderInstructionVideoTriggerHtml({
          video: startInstructionVideo.key,
          locale: 'nl-NL',
          placement: 'model_parts_start',
          variant: 'inline',
          modelSlug: slug,
          followUpHref: startFollowUpHref
        })}
      </section>`
    : '';

  // The German parts page only exists for pilot models; hreflang stays closed
  // until German indexation is approved. The German alternate is the real
  // "/ersatzteile/" path: deriving it from the Dutch "/onderdelen/" segment would
  // advertise a German URL that does not exist (DE-7).
  const dePartsPath = getDeModelPartsPath(model);
  const nlPartsPath = getSafeModelPath(model) ? `${getSafeModelPath(model)}onderdelen/` : null;
  const alternatePaths = isDeIndexApproved() && isDeIndexableModel(model) && hasRenderableParts && dePartsPath && nlPartsPath
    ? { 'nl-NL': nlPartsPath, 'de-DE': dePartsPath }
    : null;

  const seoMetaHtml = renderSeoMeta({
    title: `STIHL ${model.model_name} Onderdelen & Tekeningposities Gids | STIHLDecoder`,
    description: metaDescription,
    canonicalUrl,
    ogType: 'article',
    robotsContent: hasRenderableParts ? 'index, follow' : 'noindex, follow',
    jsonLdData,
    alternates: alternatePaths
  });

  const breadcrumbsHtml = renderBreadcrumbsHtml(breadcrumbs);
  const verification = getModelVerificationSummary(model);

  const isPetrol = isPetrolModel(model);
  const isBattery = isBatteryModel(model);
  const isChainsaw = categorySlug === 'kettingzagen' || categorySlug === 'accu-kettingzagen';
  const isTrimmer = categorySlug === 'bosmaaiers' || (model.basic_classification && model.basic_classification.equipment_type === 'TRIMMER');

  const sparkState = getPublicTechnicalDisplayState(slug, 'spark_plug', database);
  const gapState = getPublicTechnicalDisplayState(slug, 'electrode_gap_mm', database);
  const hasSparkData = isPetrol && (sparkState.single_value_eligible || gapState.single_value_eligible);

  const batterySystemState = getPublicTechnicalDisplayState(slug, 'battery_system', database);
  const voltageState = getPublicTechnicalDisplayState(slug, 'voltage_v', database);

  // Relevant public links for this specific machine context
  const relevantLinks = getRelevantPublicLinks(model, database);

  const configTabsHtml = (configurations.length > 0 || variantViews.length > 0) ? `
    <div class="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3">
      <div class="flex items-center justify-between">
        <h2 class="text-sm font-bold text-white flex items-center gap-2">
          <span>⚙️ Beschikbare Uitvoeringen & Configuraties</span>
          <span class="text-2xs font-mono text-orange-400 bg-orange-500/10 px-2 py-0.5 rounded">${configurations.length + variantViews.length} uitvoeringen</span>
        </h2>
        ${(selectedConfig || selectedVariant) ? `<a href="?" class="text-2xs text-orange-400 hover:underline">Toon basisuitvoering</a>` : ''}
      </div>
      <p class="text-xs text-gray-400">
        Voor de STIHL ${model.model_name} bestaan verschillende productieversies of configuraties. Selecteer uw specifieke uitvoering om uitsluitend passende onderdelen te zien.
      </p>
      ${selectedVariant ? `<p class="text-2xs text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">
        Deze onderdelen zijn gedocumenteerd voor de <strong class="text-amber-100">${selectedVariant.variant_name}</strong> uitvoering. Controleer het typeplaatje of serienummer van uw machine voordat u bestelt.
      </p>` : ''}
      <div class="flex flex-wrap gap-2 pt-1">
        <a href="?" class="inline-flex min-h-[44px] items-center px-3 py-1.5 rounded-xl text-xs font-semibold transition border ${!selectedConfig && !selectedVariant ? 'bg-orange-600 text-white border-orange-500 shadow-md shadow-orange-600/30' : 'bg-gray-950 text-gray-300 border-gray-800 hover:border-gray-700'}">
          Standaard / Basisuitvoering
        </a>
        ${configurations.map(c => {
          const isCurrent = selectedConfig === c.configuration_key;
          return `
            <a href="?config=${encodeURIComponent(c.configuration_key)}" class="inline-flex min-h-[44px] items-center px-3 py-1.5 rounded-xl text-xs font-semibold transition border gap-1.5 ${isCurrent ? 'bg-orange-600 text-white border-orange-500 shadow-md shadow-orange-600/30' : 'bg-gray-950 text-gray-300 border-gray-800 hover:border-gray-700'}">
              <span>${c.display_label}</span>
              <span class="px-1.5 py-0.2 rounded-full text-2xs ${isCurrent ? 'bg-orange-700 text-white' : 'bg-gray-800 text-gray-400'}">${c.part_count}</span>
            </a>
          `;
        }).join('')}
        ${variantViews.map(variant => {
          const isCurrent = Boolean(selectedVariant && selectedVariant.variant_key === variant.variant_key);
          return `
            <a href="?variant=${encodeURIComponent(variant.variant_key)}" class="inline-flex min-h-[44px] items-center px-3 py-1.5 rounded-xl text-xs font-semibold transition border gap-1.5 ${isCurrent ? 'bg-orange-600 text-white border-orange-500 shadow-md shadow-orange-600/30' : 'bg-gray-950 text-gray-300 border-gray-800 hover:border-gray-700'}">
              <span>${variant.display_label}</span>
              <span class="px-1.5 py-0.2 rounded-full text-2xs ${isCurrent ? 'bg-orange-700 text-white' : 'bg-gray-800 text-gray-400'}">${variant.part_count}</span>
            </a>
          `;
        }).join('')}
      </div>
    </div>
  ` : '';

  // Extract authentic maintenance & wear parts for this model (drive-context safe)
  const isBatteryMachine = isBatteryModel(model);
  const wearRules = [
    ...(!isBatteryMachine ? [
      { label: 'Bougie', regex: /\b(spark plug|bougie|zündkerze)\b/i },
      { label: 'Luchtfilter', regex: /\b(air filter|luchtfilter|filterelement|filter element)\b/i },
      { label: 'Brandstoffilter', regex: /\b(fuel filter|brandstoffilter|zuigkop|brandstofzuigkop|pickup body|saugkopf)\b/i },
      { label: 'Carburateur & Membraan', regex: /\b(carburetor|carburettor|carburateur|vergaser|diaphragm|membraan|membraanset|stelmengsel)\b/i },
      { label: 'Starter & Koord', regex: /\b(starter|starter rope|startkoord|anwerfseil|recoil starter|repeteerstarter|trekstarter|handstarter|terugloopveer)\b/i },
    ] : []),
    { label: 'Maaigarnituur & Maaikop', regex: /\b(mowing head|maaikop|autocut|trimmer head|cutter blade|slagmes|driehoeksmes|maaimes|snijmes|polycut|durocut|brush knife|grass cutting blade)\b/i },
    { label: isBatteryMachine ? 'Aandrijving & Kettingwiel' : 'Koppeling & Aandrijving', regex: isBatteryMachine ? /\b(chain sprocket|kettingwiel|rim sprocket|drive shaft|pinion)\b/i : /\b(clutch|koppeling|chain sprocket|kettingwiel|rim sprocket|drive shaft|pinion)\b/i },
    { label: 'Tandwielvet & Smering', regex: /\b(gear grease|vet|lubricant|smeermiddel|gear lubricant)\b/i },
    { label: 'Ketting & Zaagblad', regex: /\b(guide bar|zaagblad|zaagketting|saw chain)\b/i },
    { label: 'Oliepomp & Smering', regex: isBatteryMachine ? /\b(oil pump|oliepomp|oliezuigkop|zuigkop|pickup body|saugkopf|worm gear|schnecke)\b/i : /\b(oil pump|oliepomp|worm gear|schnecke)\b/i }
  ];

  const maintenanceParts = [];
  const seenMaintenanceParts = new Set();
  const allPartsFlat = sections.flatMap(s => s.parts.map(p => ({ ...p, section_name: s.section_name })));

  for (const rule of wearRules) {
    const match = allPartsFlat.find(p => !seenMaintenanceParts.has(p.part_number) && rule.regex.test(p.part_name));
    if (match) {
      seenMaintenanceParts.add(match.part_number);
      maintenanceParts.push({ ...match, wear_label: rule.label });
    }
  }

  const maintenanceHighlightHtml = maintenanceParts.length >= 2 ? `
    <!-- Maintenance & Wear Parts Highlight (Evidence-Backed) -->
    <div class="bg-gray-900/90 border border-gray-800 rounded-2xl p-5 space-y-3">
      <div class="flex items-center justify-between border-b border-gray-800 pb-2">
        <h2 class="font-bold text-white text-sm sm:text-base flex items-center gap-2">
          <span>🔧 Veelgezochte Onderhouds- & Slijtagedelen</span>
          <span class="text-2xs font-mono text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">Canonieke Selectie</span>
        </h2>
        <span class="text-2xs text-gray-400">STIHL ${model.model_name}</span>
      </div>
      <p class="text-xs text-gray-400 leading-relaxed">
        Gedocumenteerde onderdelen voor regulier onderhoud en periodieke vervanging op de STIHL ${model.model_name}.
      </p>
      <p class="text-2xs text-gray-500 leading-relaxed" data-offer-count-note="true">
        Koopopties tellen unieke directe aanbiedingen voor de Nederlandse markt: aanbiedingen voor een andere markt en zoeklinks tellen niet mee. De koopcomponent toont één primaire aanbieding per aanbieder, OEM-status en verpakkingseenheid plus ontdubbelde alternatieven; de catalogusrij gebruikt exact dezelfde telling.
      </p>
      <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 pt-1 items-start">
        ${maintenanceParts.map(p => {
          const multiOffer = getPartAffiliateOffers(p.part_number, p.part_name);
          const directCount = countCompactBuyOptions(multiOffer, { locale: 'nl-NL' });
          // UX-2A/2C: the catalog row below owns the single buy component for this
          // part. The highlight card uses the exact same count and links to it.
          const buttonsHtml = directCount > 0
            ? `<a href="#diagram-part-${p.part_number}" class="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-gray-700 bg-gray-900 hover:bg-gray-800 px-2.5 py-1.5 text-2xs font-semibold text-gray-300 whitespace-nowrap" data-maintenance-buy-jump="true" data-offer-count="${directCount}" aria-label="Koopopties voor onderdeel ${p.part_number}: ${directCount} unieke aanbiedingen voor markt NL" title="Koopopties (${directCount}) — ${directCount} unieke directe aanbiedingen voor markt NL na ontdubbeling">Koopopties (${directCount}) ↓</a>`
            : '';
          const cardSection = formatPublicSectionName(p.section_name, null);
          return `
          <div class="bg-gray-950 p-4 rounded-xl border border-gray-800/90 hover:border-gray-700 transition flex flex-col gap-3 self-start">
            <div>
              <div class="flex flex-wrap items-center justify-between gap-1.5">
                <a href="/onderdeelnummer/${p.part_number}/" class="text-xs font-mono font-semibold text-orange-400 hover:underline whitespace-nowrap">STIHL ${p.part_number_display || p.part_number}</a>
                <span class="text-3xs font-medium text-gray-400 bg-gray-900 px-2 py-0.5 rounded-md border border-gray-800 truncate max-w-[160px]">${p.wear_label}</span>
              </div>
              <a href="/onderdeelnummer/${p.part_number}/" class="text-sm font-semibold text-gray-100 hover:text-orange-300 transition block line-clamp-2 mt-2 leading-snug">${p.part_name_normalized || PartNameNormalizer.normalizeDisplayName(p.part_name, p.part_number)}</a>
              <div class="text-2xs text-gray-400 mt-1">${cardSection ? `Sectie: ${cardSection}` : 'Onderhoudsselectie'}</div>
            </div>
            <div class="pt-2.5 border-t border-gray-800/70 space-y-2">
              ${buttonsHtml}
              <div class="flex items-center justify-end">
                <a href="/onderdeelnummer/${p.part_number}/" class="text-2xs text-gray-400 hover:text-orange-400 hover:underline transition">Details →</a>
              </div>
            </div>
          </div>
        `;}).join('')}
      </div>
    </div>
  ` : '';

  const sectionNavPillsHtml = sections.length > 1 ? `
    <div class="bg-gray-900/60 border border-gray-800/80 rounded-xl p-3 space-y-1.5">
      <div class="text-2xs font-mono text-gray-400 flex items-center justify-between">
        <span>SNEL NAAR SECTIE (tekeningposities):</span>
        <span class="text-orange-400 font-bold">${sections.length} secties</span>
      </div>
      <div class="flex flex-wrap gap-1.5 pt-1 pb-1">
        <button type="button" data-parts-sections-toggle="open" class="px-2.5 py-1.5 min-h-[36px] rounded-lg text-2xs font-semibold bg-orange-600/20 border border-orange-500/40 text-orange-200 hover:bg-orange-600/30 transition">Alle secties openen</button>
        <button type="button" data-parts-sections-toggle="close" class="px-2.5 py-1.5 min-h-[36px] rounded-lg text-2xs font-semibold bg-gray-950 border border-gray-800 text-gray-300 hover:text-white transition">Alles sluiten</button>
      </div>
      <div class="flex flex-wrap gap-1.5 pt-1">
        ${sections.map((sec, idx) => `
          <a
            href="#section-${idx}"
            class="px-2.5 py-1 rounded-lg text-2xs font-semibold bg-gray-950 border border-gray-800 text-gray-300 hover:text-white hover:border-orange-500 transition"
          >
            ${formatPublicSectionName(sec.section_name)} <span class="text-gray-300 font-mono">(${sec.parts.length})</span>
          </a>
        `).join('')}
      </div>
    </div>
  ` : '';

  const catalogSectionsHtml = sections.length > 0 ? `
    <section id="chain-parts" class="space-y-6">
      ${maintenanceHighlightHtml}
      ${sectionNavPillsHtml}
      ${diagramSourceContext?.licensed_drawing ? '' : renderDiagramAvailabilityNoticeHtml()}

      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-800 pb-3">
        <div>
          <h2 class="text-xl font-bold text-white flex items-center gap-2">
            <span>Canonieke Onderdelencatalogus</span>
            <span class="text-xs font-mono font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 px-2 py-0.5 rounded-full">${totalPartsCount} onderdelen</span>
          </h2>
          <p class="text-xs text-gray-400">Onderdelen ingedeeld volgens officiële diagramsecties en documentatiereeksen, met positienummers uit de onderdelentekening.</p>
          <p class="text-2xs text-amber-300/90" data-psl-compat-note="true">Bewaard betekent nooit automatisch compatibel: maatgevend zijn de bewezen fitments van dit model. Bewaren en volgen gebeurt lokaal op dit apparaat.</p>
        </div>
      </div>

      <div class="space-y-6">
        ${sections.map((sec, idx) => `
          <details id="section-${idx}" class="parts-section bg-gray-900/80 border border-gray-800 rounded-2xl px-5 scroll-mt-20" ${idx === 0 ? 'open' : ''}>
            <summary class="cursor-pointer py-4 min-h-[44px]">
              <div class="flex justify-between items-center gap-2">
                <h3 class="font-bold text-white text-sm sm:text-base flex items-center gap-2">
                  <span class="w-2 h-2 rounded-full bg-orange-500"></span>
                  <span>${formatPublicSectionName(sec.section_name)}</span>
                </h3>
                <span class="text-2xs font-mono text-gray-400 bg-gray-950 px-2.5 py-1 rounded-lg border border-gray-800">${sec.parts.length} onderdelen</span>
              </div>
            </summary>
            <div class="parts-cards-wrap w-full pb-4">
              <table class="parts-card-table w-full text-left text-xs">
                <thead>
                  <tr class="text-gray-400 border-b border-gray-800 text-2xs font-mono uppercase tracking-wider">
                    <th class="py-2 pr-3 w-16">Pos.</th>
                    <th class="py-2 px-3 w-36">Onderdeelnummer</th>
                    <th class="py-2 px-3">Omschrijving</th>
                    <th class="py-2 px-3 text-center w-16">Aantal</th>
                    <th class="py-2 pl-3 text-right w-36">Aankoop</th>
                  </tr>
                </thead>
                <tbody>
                  ${sec.parts.map(p => {
                    const rawSectionCandidate = String(sec.section_name || '').trim();
                    const rawSectionName = (!rawSectionCandidate || rawSectionCandidate === 'Unresolved Diagram Section' || rawSectionCandidate === 'general_unresolved')
                      ? 'Algemene onderdelen'
                      : rawSectionCandidate;
                    const displaySection = formatPublicSectionName(sec.section_name);
                    const safeSectionCtx = rawSectionName.replace(/'/g, "\\'");
                    const clickHandler = `window.trackModelPartClick?.('${p.part_number}','${safeSectionCtx}','${p.commercial_tier || 'COMMERCIAL_UNKNOWN'}','${p.seo_tier || 'SEO_TIER_C'}','${p.wave_identifier || 'none'}')`;
                    const multiOffer = getPartAffiliateOffers(p.part_number, p.part_name);
                    const buttonsHtml = renderMultiMarketplaceButtonsHtml(multiOffer, {
                      partNumber: p.part_number,
                      sectionContext: rawSectionName,
                      trackingMode: 'model_table',
                      pageType: 'search',
                      compact: true,
                      align: 'start'
                    });
                    // Phase 105: een rij zonder enkele gecontroleerde aanbieding is geen
                    // dood spoor; de bezoeker gaat naar de onderdeelpagina met de
                    // compatibiliteitscontext. Er wordt geen beschikbaarheid geclaimd.
                    const buyCellHtml = buttonsHtml || `<a href="/onderdeelnummer/${p.part_number}/" class="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-2xs min-h-[36px] rounded-lg border border-gray-800 bg-gray-950 text-gray-400 hover:text-gray-200 transition whitespace-nowrap" onclick="${clickHandler}" title="Geen directe aanbieding; bekijk de onderdeelpagina">Bekijk onderdeel ↗</a>`;
                    const hasMeaningfulPosition = Boolean(p.diagram_position && PartNormalizer.isMeaningfulDiagramPosition(p.diagram_position));
                    return `
                    <tr id="diagram-part-${p.part_number}" data-diagram-part-row="true" data-part-number="${p.part_number}"${hasMeaningfulPosition ? ` data-diagram-position="${String(p.diagram_position).replace(/"/g, '&quot;')}"` : ''} class="parts-card-row hover:bg-gray-800/40 transition scroll-mt-24">
                      <td class="pc-pos py-2 pr-3 font-mono text-gray-400">${hasMeaningfulPosition ? p.diagram_position : '—'}</td>
                      <td class="pc-num py-2 px-3 font-mono font-bold text-orange-400 whitespace-nowrap">
                        <a href="/onderdeelnummer/${p.part_number}/" class="hover:underline" onclick="${clickHandler}">${p.part_number_display || p.part_number}</a>
                      </td>
                      <td class="pc-desc py-2 px-3 text-gray-200">
                        <a href="/onderdeelnummer/${p.part_number}/" class="hover:text-orange-300 hover:underline transition" onclick="${clickHandler}">${p.part_name_normalized || PartNameNormalizer.normalizeDisplayName(p.part_name, p.part_number)}</a>
                        ${(p.is_indexable && p.commercial_tier === 'COMMERCIAL_HIGH') ? `<a href="/onderdeelnummer/${p.part_number}/" class="ml-2 text-3xs font-mono text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20 hover:border-emerald-400 transition whitespace-nowrap" onclick="${clickHandler}">Onderdeelgids →</a>` : ''}
                        ${p.configuration_name ? `<span class="ml-2 text-2xs font-mono text-gray-400 bg-gray-950 px-1.5 py-0.5 rounded border border-gray-800">${p.configuration_name}</span>` : ''}
                      </td>
                      <td class="pc-qty py-2 px-3 text-center font-mono text-gray-400">${p.quantity || 1}</td>
                      <td class="pc-buy py-2 pl-3 text-right">
                        <div data-diagram-part-buy="true" class="flex w-full min-w-0 flex-col items-stretch gap-1.5">
                        ${buyCellHtml}
                        ${renderPartsListButtonsHtml({
                          partNumber: p.part_number,
                          partName: p.part_name_normalized || PartNameNormalizer.normalizeDisplayName(p.part_name, p.part_number),
                          modelSlug: String(model.slug || String(model.id || '').replace(/_/g, '-')).toLowerCase(),
                          modelName: model.model_name,
                          fitmentProven: true,
                          locale: 'nl-NL',
                          hasVerifiedOffer: prepareCompactBuyOptions(multiOffer, { locale: 'nl-NL' }).rankedDirect.length > 0,
                          compact: true
                        })}
                        </div>
                      </td>
                    </tr>
                  `;}).join('')}
                </tbody>
              </table>
            </div>
          </details>
        `).join('')}
      </div>
    </section>
  ` : '';

  return `<!DOCTYPE html>
<html lang="nl" class="dark">
<head>
  ${seoMetaHtml}
  <link rel="preload" href="/css/tailwind.css" as="style">
  <link rel="stylesheet" href="/css/tailwind.css">
  <style>
    /* UX-2C: top-aligned part cards with a full-width buy panel; the semantic table stays intact. */
    .parts-card-table { display: block; width: 100%; }
    .parts-card-table thead { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
    .parts-card-table tbody { display: flex; flex-direction: column; gap: 0.75rem; }
    .parts-card-table tr.parts-card-row { display: grid; grid-template-columns: auto minmax(96px, 0.7fr) minmax(0, 1.7fr) auto; grid-template-areas: "pos num desc qty" "buy buy buy buy"; column-gap: 1rem; row-gap: 0.75rem; align-items: start; background: #111827; border: 1px solid #1f2937; border-radius: 0.75rem; padding: 0.875rem; scroll-margin-top: 6rem; }
    .parts-card-table tr.parts-card-row:hover { background: #1f2937; }
    .parts-card-table td { display: block; padding: 0; min-width: 0; text-align: left; vertical-align: top; }
    .parts-card-table .pc-pos { grid-area: pos; color: #9ca3af; }
    .parts-card-table .pc-num { grid-area: num; white-space: nowrap; }
    .parts-card-table .pc-desc { grid-area: desc; overflow-wrap: anywhere; }
    .parts-card-table .pc-qty { grid-area: qty; text-align: right; color: #9ca3af; }
    .parts-card-table .pc-buy { grid-area: buy; border-top: 1px solid #1f2937; padding-top: 0.75rem; width: 100%; }
    @media (max-width: 639px) {
      .parts-card-table tr.parts-card-row { grid-template-columns: auto minmax(0, 1fr) auto; grid-template-areas: "pos num qty" "desc desc desc" "buy buy buy"; column-gap: 0.75rem; }
    }
  </style>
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
          <span class="text-2xs text-gray-400 block -mt-1 font-mono">Model Onderdelen Gids</span>
        </div>
      </a>
      <nav aria-label="Hoofdnavigatie" class="flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:w-auto sm:justify-end">
        ${alternatePaths ? `<a href="${dePartsPath}" hreflang="de-DE" lang="de" class="inline-flex min-h-[44px] items-center text-gray-300 font-bold hover:text-white transition">Deutsch</a>` : ''}
        <a href="/onderdelen/" class="hidden sm:inline-flex min-h-[44px] items-center text-gray-300 hover:text-white transition">
          Centrale Onderdelenzoeker
        </a>
        <a href="${modelPath || '/'}" class="inline-flex min-h-[44px] items-center text-orange-400 font-bold hover:underline">
          ← Terug naar STIHL ${model.model_name}
        </a>
      </nav>
    </div>
  </header>

  <!-- Main Container -->
  <main id="main-content" class="max-w-5xl mx-auto px-4 py-8 flex-1 w-full space-y-8">
    ${breadcrumbsHtml}

    <header class="space-y-3 border-b border-gray-800 pb-6">
      <span class="px-3 py-1 rounded-full text-xs font-mono font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30 inline-block">
        Onderdelen & Vervanging
      </span>
      <h1 class="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
        STIHL ${model.model_name} Onderdelen
      </h1>
      <p class="text-sm font-medium text-orange-400">
        Onderdeelnummers, configuraties en compatibiliteit
      </p>
      <p class="text-sm text-gray-300 leading-relaxed max-w-3xl">
        ${selectedConfig
          ? `Voor de geselecteerde uitvoering van de STIHL ${model.model_name} toont dit overzicht ${totalPartsCount} passende onderdelen verdeeld over ${sections.length} gedocumenteerde secties. Controleer altijd uitvoering en onderdeelnummer voordat u bestelt.`
          : (catalogTotalPartsCount > 0
            ? `Voor de STIHL ${model.model_name} bevat de catalogus ${catalogTotalPartsCount} bekende onderdelen${configurations.length > 0 ? ` verdeeld over ${configurations.length} configuraties` : ''}${sections.length > 0 ? ` en ${sections.length} gedocumenteerde secties` : ''}. Controleer altijd uitvoering en onderdeelnummer voordat u bestelt.`
            : `Bekijk onderdelen en onderhoudsinformatie voor de STIHL ${model.model_name}. Controleer altijd uitvoering en onderdeelnummer voordat u bestelt.`)}
      </p>
      ${model.series_code ? `
      <div class="mt-3 p-4 rounded-xl bg-gray-900 border border-gray-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
        <div>
          <span class="text-white font-bold block">Serie ${model.series_code} Machinefamilie</span>
          <span class="text-gray-400 text-2xs block">Onderdeelnummers die beginnen met ${model.series_code} behoren tot de STIHL ${model.model_name} modelfamilie.</span>
        </div>
        <a href="/onderdeelnummer/stihl-${model.series_code}/" class="text-orange-400 font-bold hover:underline shrink-0">
          Bekijk alle Serie ${model.series_code} Onderdelen →
        </a>
      </div>
      ` : ''}
      <div class="pt-2 flex flex-wrap gap-3 text-xs">
        ${modelPath ? `<a href="${modelPath}" class="text-orange-400 hover:underline">← Bekijk complete STIHL ${model.model_name} machinegids & specificaties</a>` : ''}
        <span class="text-gray-600 hidden sm:inline">•</span>
        <a href="/stihl-paspoort/#maak=${encodeURIComponent(slug)}" class="text-gray-300 hover:text-white hover:underline">📄 Maak machinepaspoort STIHL ${model.model_name} →</a>
        <span class="text-gray-600 hidden sm:inline">•</span>
        <a href="/stihl-paspoort/#add=${encodeURIComponent(slug)}" class="text-gray-300 hover:text-white hover:underline">➕ Voeg toe aan Mijn Machinegarage →</a>
      </div>
    </header>

    <!-- UX-1: direct parts search and position diagram entry -->
    <section class="bg-gray-900/80 border border-orange-500/30 rounded-2xl p-4 space-y-3" data-model-parts-quick-search="true">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 class="text-sm font-bold text-white">🔍 Onderdelen zoeken voor STIHL ${model.model_name}</h2>
          <p class="text-2xs text-gray-400">Zoek op onderdeelnummer, benaming of groep. U kunt ook direct een positie in het diagram kiezen.</p>
        </div>
        ${diagramViewerHtml ? `<a href="#diagram-viewer" class="inline-flex min-h-[44px] items-center justify-center px-3.5 py-2 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold">Bekijk positiediagram →</a>` : ''}
      </div>
      <form action="/onderdelen/" method="GET" role="search" class="flex flex-col sm:flex-row gap-2" onsubmit="window.trackStihlEvent?.('parts_search', {model_slug: '${(model.slug || model.id || '').replace(/'/g, "\\'")}', placement: 'model_parts_quick_search', page_type: 'model_parts'});">
        <label for="model-parts-quick-q" class="sr-only">Onderdeel zoeken voor STIHL ${model.model_name}</label>
        <input id="model-parts-quick-q" name="q" type="search" value="${model.model_name} " placeholder="Bijv. ${model.model_name} carburateur of 1123 160 2050" class="flex-1 min-h-[44px] px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/70" autocomplete="off" enterkeyhint="search">
        <button type="submit" class="min-h-[44px] px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold">Onderdeel zoeken</button>
      </form>
    </section>

    ${variantPromptHtml}

    ${visualFinderHtml}

    ${diagramViewerHtml}

    ${chainInstructionVideoSectionHtml}

    ${configTabsHtml}

    ${catalogSectionsHtml}

    ${startInstructionVideoSectionHtml}

    <!-- Essential Parts Grid -->
    <section class="space-y-4">
      <div class="flex flex-wrap items-baseline gap-2">
        <h2 class="text-xl font-bold text-white">Onderhoud & Slijtageonderdelen STIHL ${model.model_name}</h2>
        <span class="text-2xs text-gray-400 font-normal">${verification.badgeLabel}</span>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
        ${isPetrol ? `<div class="bg-gray-900/70 p-5 rounded-2xl border border-gray-800 space-y-2">
          <div class="flex justify-between items-center">
            <span class="font-bold text-white text-sm">Bougie & Ontsteking</span>
            <span class="text-2xs font-mono text-orange-400 font-bold bg-orange-500/10 px-2 py-0.5 rounded">Ontsteking</span>
          </div>
          ${hasSparkData ? `
            <p class="text-gray-300">• Aanbevolen Bougie: <strong class="text-white font-mono">${renderSafeTechnicalValue(model, 'spark_plug', database)}</strong></p>
            <p class="text-gray-300">• Elektrodenafstand: <strong class="text-white font-mono">${renderSafeTechnicalValue(model, 'electrode_gap_mm', database, (value) => `${value} mm`)}</strong></p>
          ` : `
            <p class="text-gray-300">• Bougietype & elektrodenafstand: Raadpleeg de handleiding van uw specifieke model en bouwjaar voor het goedgekeurde bougietype en de juiste elektrodenafstand.</p>
          `}
          <div class="pt-2">
            ${renderAffiliateLink({
              partName: `Bougie voor STIHL ${model.model_name}`,
              category: 'spark_plug'
            })}
          </div>
        </div>` : ''}

        ${isChainsaw ? `
          <div class="bg-gray-900/70 p-5 rounded-2xl border border-gray-800 space-y-2">
            <div class="flex justify-between items-center">
              <span class="font-bold text-white text-sm">Zaagketting & Geleideblad</span>
              <span class="text-2xs font-mono text-orange-400 font-bold bg-orange-500/10 px-2 py-0.5 rounded">Snijgarnituur</span>
            </div>
            <p class="text-gray-300">• Technische kettingmaten (steek, schakeldikte, aantal aandrijfschakels) worden per uitvoering gespecificeerd in de handleiding.</p>
            <p class="text-gray-300">• Zaagkettingolie: Controleer in de handleiding de aanbevolen kettingolie en viscositeit voor continue smering van blad en zaagketting.</p>
            <div class="pt-2">
              ${renderAffiliateLink({
                partName: `Zaagketting voor STIHL ${model.model_name}`,
                category: 'chain'
              })}
            </div>
          </div>
        ` : ''}

        ${isTrimmer ? `
          <div class="bg-gray-900/70 p-5 rounded-2xl border border-gray-800 space-y-2">
            <div class="flex justify-between items-center">
              <span class="font-bold text-white text-sm">Snijgarnituur & Trimmerdraad</span>
              <span class="text-2xs font-mono text-orange-400 font-bold bg-orange-500/10 px-2 py-0.5 rounded">Snijgarnituur</span>
            </div>
            <p class="text-gray-300">• Snijgarnituur & Maaidraad: Controleer in de officiële handleiding welke maaidraad- of maaikopuitvoering voor dit specifieke model en bouwjaar is voorgeschreven.</p>
            <div class="pt-2">
              ${renderAffiliateLink({
                partName: `Snijgarnituur voor STIHL ${model.model_name}`,
                category: 'trimmer_line'
              })}
            </div>
          </div>
        ` : ''}

        ${isPetrol ? `
          <div class="bg-gray-900/70 p-5 rounded-2xl border border-gray-800 space-y-2">
            <div class="flex justify-between items-center">
              <span class="font-bold text-white text-sm">Carburateur & Brandstofsysteem</span>
              <span class="text-2xs font-mono text-orange-400 font-bold bg-orange-500/10 px-2 py-0.5 rounded">Brandstof</span>
            </div>
            <p class="text-gray-300">• Controleer in de handleiding of op de machine zelf welk carburateurfabrikaat en revisieset op uw specifieke uitvoering zijn gemonteerd.</p>
            <div class="pt-2">
              ${renderAffiliateLink({
                partName: `Carburateuronderdelen voor STIHL ${model.model_name}`,
                category: 'carburetor'
              })}
            </div>
          </div>

          <div class="bg-gray-900/70 p-5 rounded-2xl border border-gray-800 space-y-2">
            <div class="flex justify-between items-center">
              <span class="font-bold text-white text-sm">Luchtfilter & Filterelement</span>
              <span class="text-2xs font-mono text-orange-400 font-bold bg-orange-500/10 px-2 py-0.5 rounded">Filter</span>
            </div>
            <p class="text-gray-300">• Controleer het filtertype en de voorgeschreven onderhoudsinterval op basis van de bouwjaarrevisie en werkomstandigheden.</p>
            <div class="pt-2">
              ${renderAffiliateLink({
                partName: `Luchtfilter voor STIHL ${model.model_name}`,
                category: 'air_filter'
              })}
            </div>
          </div>
        ` : ''}

        ${isBattery ? `
          <div class="bg-gray-900/70 p-5 rounded-2xl border border-gray-800 space-y-2">
            <div class="flex justify-between items-center">
              <span class="font-bold text-white text-sm">Accu & Laadtechniek</span>
              <span class="text-2xs font-mono text-emerald-400 font-bold bg-emerald-500/10 px-2 py-0.5 rounded">Accusysteem</span>
            </div>
            ${batterySystemState.single_value_eligible ? `
              <p class="text-gray-300">• Accusysteem: <strong class="text-white">${formatPublicTechnicalValue(batterySystemState)}</strong></p>
            ` : `
              <p class="text-gray-300">• Accusysteem: Raadpleeg de officiële handleiding of het typeplaatje voor het goedgekeurde accusysteem.</p>
            `}
            ${voltageState.single_value_eligible ? `
              <p class="text-gray-300">• Nominale spanning: <strong class="text-white">${formatPublicTechnicalValue(voltageState, (v) => `${v} V`)}</strong></p>
            ` : ''}
            <p class="text-2xs text-gray-400">Controleer in de officiële handleiding welke accupacks en laders voor dit specifieke model zijn goedgekeurd.</p>
            <div class="pt-2">
              ${renderAffiliateLink({
                partName: `Accu-accessoires voor STIHL ${model.model_name}`,
                category: 'battery'
              })}
            </div>
          </div>
        ` : ''}
      </div>
    </section>

    <!-- Safety & Compatibility Warning -->
    <section class="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-5 text-xs text-amber-200 space-y-2">
      <h3 class="font-bold text-amber-400 text-sm flex items-center gap-2">
        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/></svg>
        Belangrijk voor aankoop van onderdelen:
      </h3>
      <p>
        ${isBattery ? `Controleer altijd het serienummer en het typeplaatje van uw STIHL ${model.model_name} in het accuvak of op de behuizing voordat u onderdelen of snijgarnituur bestelt. Let goed op het passende accusysteem (${model.battery_system || 'aangewezen systeem'}).` : (
          isPetrol ? `Controleer altijd het serienummer van uw STIHL ${model.model_name} op het carter of typeplaatje voordat u onderdelen bestelt. Bij productierevisies en M-Tronic generatiewijzigingen kunnen carteronderdelen en ontstekingsmodules verschillen.` : `Controleer altijd het serienummer en specificaties op het typeplaatje van uw STIHL ${model.model_name} voordat u onderdelen bestelt.`
        )}
      </p>
    </section>

    <!-- Interlinking Hub -->
    <section class="bg-gray-900/60 border border-gray-800 p-5 rounded-2xl space-y-3 text-xs">
      <h3 class="text-sm font-bold text-white">Relevante STIHL Gidsen & Kennisbank:</h3>
      <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 text-gray-300">
        ${relevantLinks.map((l) => `<a href="${l.href}" class="hover:text-orange-400 hover:underline">→ ${l.label}</a>`).join('')}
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

  <script>
    (function() {
      window.trackModelPartClick = function(partNumber, section, commercialTier, seoTier, wave) {
        window.trackStihlEvent?.('model_to_part_click', {model: '${(model.slug || model.id || '').replace(/'/g, "\\'")}', part_number: partNumber, section_context: section, commercial_tier: commercialTier, seo_tier: seoTier, wave_identifier: wave, page_path: window.location.pathname});
      };
      window.trackModelAffiliateClick = function(el, ev, partNumber, section, marketplace, offerType, asin, verified, provider, offerPosition, placementParam) {
        var resolvedProvider = provider || (String(marketplace || '').indexOf('ebay') !== -1 ? 'ebay' : 'amazon');
        var resolvedPlacement = placementParam || (el && el.dataset && el.dataset.placement) || 'model_parts_table';
        var offerId = (el && el.dataset && el.dataset.offerId) || asin || null;
        var productClass = (el && el.dataset && el.dataset.productClass) || null;
        var clickData = {provider: resolvedProvider, marketplace, part_number: partNumber, offer_type: offerType, offer_position: offerPosition || null, asin_if_known: asin, product_verified: verified, placement: 'model_parts_table', page_path: window.location.pathname, model: '${(model.slug || model.id || '').replace(/'/g, "\\'")}', section_context: section, offer_id: offerId, product_class: productClass, page_type: 'search'};
        if (resolvedPlacement && resolvedPlacement !== 'model_parts_table') clickData.placement = resolvedPlacement;
        window.handleAffiliateClick?.(el, ev, clickData);
      };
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
            var referenceMatch = el && typeof el.href === 'string' ? /\\/itm\\/(\\d{6,})/.exec(el.href) : null;
            if (referenceMatch) offerReference = referenceMatch[1];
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
            placement: (data && data.placement) || 'model_parts_table',
            product_class: productClass,
            page_type: pageType,
            offer_reference: offerReference,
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

    // Open a collapsed section when the user follows a section-pill link or
    // reloads with a #section-N hash, and support open/close-all controls.
    (function() {
      var sections = Array.prototype.slice.call(document.querySelectorAll('details.parts-section'));
      if (!sections.length) return;
      function revealHashSection() {
        var hash = window.location.hash || '';
        if (!/^#section-\\d+$/.test(hash)) return;
        var target = document.getElementById(hash.slice(1));
        if (target && target.tagName === 'DETAILS' && !target.open) {
          target.open = true;
          try { target.scrollIntoView({ block: 'start' }); } catch (e) {}
        }
      }
      document.querySelectorAll('[data-parts-sections-toggle]').forEach(function(btn) {
        btn.addEventListener('click', function() {
          var shouldOpen = btn.getAttribute('data-parts-sections-toggle') === 'open';
          sections.forEach(function(item) { item.open = shouldOpen; });
        });
      });
      window.addEventListener('hashchange', revealHashSection);
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', revealHashSection);
      } else {
        revealHashSection();
      }
    })();
  </script>
  ${PARTS_CONTROLS_SCRIPT_HTML}
</body>
</html>`;
}
