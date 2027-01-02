/**
 * Data-Driven Model Page SSR Template Renderer for STIHLDecoder.nl
 * Phase 30 Strategic Models & Troubleshooting Guides Interlinking
 */

import fs from 'fs';
import { buildStructuredData } from './StructuredData.js';
import { appendInstructionVideoJsonLd, getInstructionVideo, getInstructionVideoForModel, isChainsawVideoModel, isPetrolChainsawForStartVideo, INSTRUCTION_VIDEO_COLD_WARM_START_KEY, renderInstructionVideoTriggerHtml } from './InstructionVideo.js';
import { renderSeoMeta } from './SeoMeta.js';
import { renderCleaningMaintenanceProductsHtml } from './CleaningMaintenanceProducts.js';
import { renderBreadcrumbsHtml } from './Breadcrumbs.js';
import { getRelatedModels, renderRelatedModelsHtml } from './RelatedModels.js';
import { getModelVerificationSummary } from '../canonicalData.js';
import { ModelFamilyDriveRegistry } from '../ModelFamilyDriveRegistry.js';
import { PRIMARY_ORIGIN } from '../config.js';
import { PartCatalogResolver } from '../parts/PartCatalogResolver.js';
import { PartNormalizer } from '../parts/PartNormalizer.js';
import { AffiliateOfferResolver } from '../affiliate/AffiliateOfferResolver.js';
import { withAffiliateAttribution } from '../affiliate/Attribution.js';
import { buildModelVariantIntelligence } from '../VariantIntelligence.js';
import { buildRepairToPartsLinks } from '../RepairToPartsIntelligence.js';
import { buildRepairSymptomDiagnostics, renderRepairSymptomSectionHtml, getPartOriginBadge } from '../RepairSymptomIntelligence.js';
import { getRepairAuthorityEntriesForModel } from '../repair/RepairAuthorityCatalog.js';
import { consolidateOffersForDisplay, getPartAffiliateOffers } from '../search/IntelligentPartsSearchEngine.js';
import { renderMultiMarketplaceButtonsHtml } from './MarketplaceButtons.js';
import { directOfferCtaLabel, productLabelMetaForOffer } from '../affiliate/OfferCtaCopy.js';
import { defaultBolAffiliateProvider } from '../affiliate/BolAffiliateProvider.js';
import { prioritizeMaintenanceParts } from '../parts/MaintenancePartPriority.js';
import { partitionOffersForMarket, sortOffersForMarket, validateMarketAffiliateUrl } from '../affiliate/MarketContext.js';
import { PartNameNormalizer } from '../parts/PartNameNormalizer.js';
import { renderDiagramAvailabilityNoticeHtml } from './DiagramAvailabilityNotice.js';
import { renderModelKnowledgeBlockHtml } from './ModelKnowledgeBlock.js';
import { renderPartsVisualFinderHtml, visualExcludeTypesForContext } from './PartsVisualFinder.js';
import { localizePartSectionName } from '../parts/PartSectionLabels.js';
import { renderOfficialManualsSection } from './OfficialManuals.js';
import { renderMaintenancePartsSection } from './MaintenanceParts.js';
import { OFFICIAL_MANUAL_FIELD_LABELS, formatOfficialManualValueWithUnit } from '../officialManualLabels.js';
import { buildModelSeoProfile } from '../seo/ModelSeoProfile.js';
import { renderPartsListButtonsHtml, PARTS_CONTROLS_SCRIPT_HTML } from '../parts/PartsListButtons.js';
import { buildAlternatePaths } from '../i18n/locales.js';
import { getDeModelPath, isDeIndexApproved, isDeIndexableModel } from '../i18n/dePublication.js';
import { getSearchIntentSignalsForModel } from '../seo/KeywordIntelligence.js';
import { resolveTechnicalFields } from '../TechnicalFieldResolver.js';
import {
  buildPublicEvidenceFields,
  buildPublicEvidenceFieldMap,
  buildPublicEvidenceMeta,
  buildPublicSourceSummary,
  formatPublicTechnicalValue,
  flattenPublicFactValue,
  getPublicTechnicalDisplayState,
  getPreferredPublicFact,
  getSingleValuePublicFact,
  getPublicStatusLabel
} from '../publicEvidence.js';
import {
  getFuelDriveLabel,
  getRegisteredComparisonForModel,
  getRegisteredComparisons,
  isPetrolModel,
  getSafeCategorySlug,
  getSafeModelPartsPath,
  getSafeModelPath,
  getSerialLocationAnswer,
  getValuationPublicationState,
  isBatteryModel,
  getRelevantPublicLinks
} from '../publicationRules.js';

function escapeAttr(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeJs(value) {
  return String(value ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, ' ');
}

let sharedAffiliateResolver = null;
function getSharedAffiliateResolver() {
  if (!sharedAffiliateResolver) {
    sharedAffiliateResolver = new AffiliateOfferResolver();
    sharedAffiliateResolver.ensureLoaded();
  }
  return sharedAffiliateResolver;
}

const NL_MODEL_BUY_LIMIT = 6;
const NL_MODEL_BUY_SCAN_LIMIT = 60;

function collectNlBuyableParts(modelSections = [], modelName = '', limit = NL_MODEL_BUY_LIMIT, buyDedupeRegistry = null) {
  const rows = [];
  let scanned = 0;
  // Maintenance parts (spark plugs, filters, carburettors, starters, service
  // kits) are tried first so the model buy route shows purchase-relevant parts.
  // The scan stops after the existing bounded number of offer lookups.
  const candidates = prioritizeMaintenanceParts(modelSections.flatMap(section => section.parts || []));

  for (const part of candidates) {
    if (rows.length >= limit || scanned >= NL_MODEL_BUY_SCAN_LIMIT) return rows;
    const pn = part?.part_number;
    if (!pn) continue;
    scanned += 1;
    const multi = getPartAffiliateOffers(pn, part.part_name || '', { market: 'NL' });
    const directCandidates = Array.isArray(multi?.direct_offers) ? multi.direct_offers : [];
    const nlValid = directCandidates.filter(o => o && o.url && validateMarketAffiliateUrl(o.url, 'NL').valid);
    const nlDirect = sortOffersForMarket(partitionOffersForMarket(nlValid, 'NL').direct_offers, 'NL');
    if (nlDirect.length === 0) continue;

    const badge = getPartOriginBadge({ part_name: part.part_name, available_offers: nlDirect }, 'nl-NL');
    const buttonsHtml = renderMultiMarketplaceButtonsHtml(
      { direct_offers: nlDirect, search_offers: [] },
      { locale: 'nl-NL', partNumber: pn, compact: true, sectionContext: 'model_buyable', modelContext: modelName, dedupeRegistry: buyDedupeRegistry, dedupeKey: pn }
    );
    if (!buttonsHtml) continue;
    rows.push({
      partNumber: pn,
      partNumberDisplay: PartNameNormalizer?.formatPartNumber ? PartNameNormalizer.formatPartNumber(pn) : pn,
      partName: part.part_name || pn,
      badge,
      buttonsHtml
    });
  }
  return rows;
}

function collectModelCompatibleBolOffers(modelName) {
  try {
    return defaultBolAffiliateProvider.getActiveOffersForModel(modelName, { market: 'NL' })
      .filter((offer) => offer && offer.affiliate_url && offer.bol_product_id && !offer.part_number && offer.match_basis === 'EXPLICIT_MODEL_COMPATIBILITY');
  } catch {
    return [];
  }
}

let cachedVariantsCatalog = null;
function getVariantsCatalog() {
  if (cachedVariantsCatalog !== null) return cachedVariantsCatalog;
  try {
    const raw = fs.readFileSync(new URL('../../data/parts_model_variants.json', import.meta.url), 'utf8');
    const parsed = JSON.parse(raw);
    cachedVariantsCatalog = Array.isArray(parsed.variants) ? parsed.variants : [];
  } catch {
    cachedVariantsCatalog = [];
  }
  return cachedVariantsCatalog;
}

function renderFactEvidenceLine(fact) {
  if (!fact) return '';
  const meta = buildPublicEvidenceMeta(fact);
  const label = getPublicStatusLabel(fact.public_evidence_status);
  const locator = [`p. ${meta.pdfPage}`];
  if (meta.publicationId) locator.unshift(meta.publicationId);
  return `
    <div class="pt-2 border-t border-gray-800/70 space-y-1">
      <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-bold bg-blue-500/10 text-blue-300 border border-blue-500/20">${label}</span>
      <p class="text-2xs text-gray-400">${meta.sourceDocumentTitle}${locator.length ? ` · ${locator.join(' · ')}` : ''}</p>
    </div>
  `;
}

function renderConflictBlock(label, publicField) {
  if (!publicField || publicField.evidence_status !== 'OFFICIAL_CONFLICTED') return '';
  const values = Array.isArray(publicField.values) ? publicField.values : [];
  if (values.length === 0) return '';

  return `
    <div class="bg-amber-500/10 p-4 rounded-xl border border-amber-500/30 space-y-3">
      <div>
        <span class="text-gray-400 block">${label}:</span>
        <span class="text-base font-bold text-amber-300">Bronverschil gevonden</span>
      </div>
      <div class="space-y-2 text-xs text-gray-200">
        ${values.map((entry) => `
          <div class="rounded-lg border border-gray-800 bg-gray-950/70 p-3">
            <span class="block font-semibold text-white">${entry.sourceLabel || 'Officiële bron'}</span>
            <span class="block text-orange-300">${entry.value}${entry.unit ? ` ${entry.unit}` : ''}</span>
          </div>
        `).join('')}
      </div>
      <p class="text-2xs text-gray-400">STIHL-documentatie vermeldt verschillende waarden. Mogelijk betreft dit een uitvoering, revisie of marktverschil.</p>
    </div>
  `;
}

function renderSingleValueField(label, publicField, fallbackMarkup = '', actionHtml = '') {
  if (publicField?.single_value_eligible) {
    const statusLabel = publicField.evidence_status ? getPublicStatusLabel(publicField.evidence_status) : null;
    const isSecondary = publicField.evidence_status === 'INDEPENDENT_HISTORICAL_ARCHIVE' ||
      publicField.evidence_status === 'RELIABLE_SECONDARY_SOURCE' ||
      publicField.evidence_status === 'COMMERCIAL_SUPPLIER';
    const isThirdPartyOfficial = publicField.evidence_status === 'OFFICIAL_THIRD_PARTY_HOSTED_MANUAL';
    const metaParts = [
      publicField.sourceDocumentTitle,
      publicField.sourceDocumentId,
      publicField.sourcePages && publicField.sourcePages.length > 1
        ? `p. ${publicField.sourcePages[0]}–${publicField.sourcePages[publicField.sourcePages.length - 1]}`
        : (publicField.sourcePage ? `p. ${publicField.sourcePage}` : null),
      publicField.sourceRevision ? `rev. ${publicField.sourceRevision}` : null,
      publicField.sourceLanguage ? `taal ${String(publicField.sourceLanguage).toUpperCase()}` : null
    ].filter(Boolean);
    const provenanceHtml = (isSecondary || isThirdPartyOfficial || metaParts.length > 0)
      ? `<p class="text-2xs ${isSecondary ? 'text-amber-300/90' : 'text-gray-400'} pt-1 border-t border-gray-800/70">${statusLabel ? `${statusLabel} · ` : ''}${metaParts.join(' · ')}</p>`
      : '';
    return `
      <div class="bg-gray-900/60 p-4 rounded-xl border border-gray-800 space-y-1">
        <span class="text-gray-400 block">${label}:</span>
        <span class="text-base font-bold text-white">${publicField.value}${publicField.unit ? ` ${publicField.unit}` : ''}</span>
        ${actionHtml || ''}
        ${provenanceHtml}
      </div>
    `;
  }
  if (publicField?.evidence_status === 'OFFICIAL_CONFLICTED') {
    return renderConflictBlock(label, publicField);
  }
  return fallbackMarkup;
}

function renderComparisonValue(modelSlug, field, database, formatter) {
  const state = getPublicTechnicalDisplayState(modelSlug, field, database);
  if (state.single_value_eligible) {
    return formatPublicTechnicalValue(state, formatter);
  }
  if (state.evidence_status === 'OFFICIAL_CONFLICTED') {
    return 'Bronverschil';
  }
  return 'Niet betrouwbaar gedocumenteerd';
}

const SOURCE_TYPE_LABELS = {
  series_workshop_manual: 'Serie-/werkplaatshandboek',
  series_service_manual: 'Serie-servicehandboek',
  series_technical_data_sheet: 'Serie-technische gegevensfiche',
  official_stihl_instruction_manual: 'Officiële STIHL handleiding',
  OFFICIAL_INSTRUCTION_MANUAL: 'Officiële STIHL handleiding',
  official_manufacturer_catalog: 'Officiële fabrikantcatalogus',
  official_evidence_store: 'Officiële bronregistratie',
  phase91_verified_local_import: 'Lokale bronimport (fase 91)',
  legacy_repository_entry: 'Repositoryregistratie zonder primaire bron'
};

function getSourceTypeLabel(sourceType) {
  if (!sourceType) return null;
  // Onbekende brontypes blijven letterlijk zichtbaar; er wordt niets verzonnen.
  return SOURCE_TYPE_LABELS[sourceType] || sourceType;
}

/**
 * Visible source/verification block. Renders only fields that actually exist on
 * the model record; no dates are derived or invented.
 */
function renderSourceStatusSection(model, verification, publicSummary = null) {
  const provenance = model.provenance || {};
  const PLACEHOLDER_TITLES = new Set([
    'Legacy repository entry awaiting primary source review',
    'Primaire STIHL bron nog niet gekoppeld'
  ]);
  const rawSourceTitle = provenance.source_title || provenance.legacy_reference || null;
  const resolvedFallbackTitle = (publicSummary?.source_titles && publicSummary.source_titles[0]) || null;
  const summarySourceType = publicSummary?.primaryStatus === 'OFFICIAL_THIRD_PARTY_HOSTED_MANUAL'
    ? 'Officiële STIHL-handleiding (extern documentarchief)'
    : publicSummary?.primaryStatus === 'INDEPENDENT_HISTORICAL_ARCHIVE'
      ? 'Onafhankelijk historisch archief (geen officiële STIHL-fabrikantbron)'
      : publicSummary?.primaryStatus === 'RELIABLE_SECONDARY_SOURCE'
        ? 'Betrouwbare secundaire technische bron (geen officiële STIHL-bron)'
        : publicSummary?.primaryStatus === 'COMMERCIAL_SUPPLIER'
          ? 'Commerciële leveranciersbron (geen officiële STIHL-bron)'
          : null;
  const sourceTypeLabel = (summarySourceType && (!provenance.source_type || provenance.source_type === 'legacy_repository_entry'))
    ? summarySourceType
    : getSourceTypeLabel(provenance.source_type || verification?.sourceType);
  const sourceTitle = (rawSourceTitle && !PLACEHOLDER_TITLES.has(rawSourceTitle)) ? rawSourceTitle : resolvedFallbackTitle;
  const verificationStatus = (publicSummary?.display_fact_count && (!provenance.verification_status || provenance.verification_status === 'PRIMARY_SOURCE_PENDING'))
    ? publicSummary.primaryStatus
    : (provenance.verification_status || null);
  const confidence = provenance.confidence || null;
  const note = provenance.note || null;
  const hasProvenance = Boolean(
    (model.provenance && (sourceTypeLabel || sourceTitle || verificationStatus || confidence || note)) ||
    (publicSummary && publicSummary.display_fact_count > 0)
  );

  const rows = [];
  if (sourceTypeLabel) rows.push({ label: 'Brontype', value: sourceTypeLabel });
  if (sourceTitle) rows.push({ label: 'Bron', value: sourceTitle });
  if (verificationStatus) rows.push({ label: 'Verificatiestatus', value: verificationStatus });
  if (confidence) rows.push({ label: 'Betrouwbaarheid', value: confidence });
  if (model.data_status) rows.push({ label: 'Datastatus', value: model.data_status });
  if (typeof model.specs_verified === 'boolean') {
    rows.push({ label: 'Specificaties gecontroleerd', value: model.specs_verified ? 'Ja' : 'Nee' });
  }

  const rowsHtml = rows.map((row) => `
        <div class="bg-gray-950 p-3 rounded-xl border border-gray-800/80 space-y-0.5">
          <dt class="text-3xs uppercase tracking-wide text-gray-500 font-bold">${row.label}</dt>
          <dd class="text-gray-200 font-semibold break-words">${row.value}</dd>
        </div>`).join('');

  return `
    <!-- Source, Status & Verification (Phase 103 GEO Authority; UX-2C compact collapsible) -->
    <details id="bron-status" class="bg-gray-900/60 border border-gray-800 rounded-2xl text-xs" data-source-status-collapsible="true">
      <summary class="cursor-pointer select-none list-none flex flex-wrap items-center justify-between gap-2 p-4 min-h-[44px]">
        <span class="text-sm font-bold text-white">Bron, status en verificatie</span>
        <span class="text-2xs text-gray-400">Bekijk bron en verificatiestatus ▾</span>
      </summary>
      <div class="px-5 pb-5 space-y-3 border-t border-gray-800/80 pt-3">
      ${hasProvenance
        ? `<dl class="grid grid-cols-1 sm:grid-cols-2 gap-3">${rowsHtml}
      </dl>`
        : `<p class="text-gray-300 leading-relaxed">Voor dit model is nog geen expliciete primaire STIHL-bron gekoppeld. De modelgegevens zijn afkomstig uit de repositoryregistratie en wachten op primaire bronverwijzing.</p>`}
      ${note ? `<p class="text-2xs text-gray-400 leading-relaxed">${note}</p>` : ''}
      <p class="text-2xs text-gray-400 leading-relaxed">
        Hoe wij bronnen beoordelen staat in de <a href="/methodologie/" class="text-orange-400 hover:underline">onderzoeksmethodologie</a>;
        een overzicht van de gebruikte broncategorieën staat in het <a href="/bronnen/" class="text-orange-400 hover:underline">bronnenoverzicht</a>.
      </p>
      <p class="text-2xs text-gray-400">
        Technische inhoud: <a href="/auteur/" class="text-orange-400 hover:underline">Gellius Snippe</a>
      </p>
      </div>
    </details>`;
}

export function renderModelPageHtml(model, database, baseUrl = PRIMARY_ORIGIN) {
  const verification = getModelVerificationSummary(model);
  const categorySlug = getSafeCategorySlug(model);
  const slug = model.slug || model.id.replace(/_/g, '-');
  const publicFieldMap = buildPublicEvidenceFieldMap(slug, database);
  const rawPublicFields = buildPublicEvidenceFields(slug, database);
  const resolvedFields = resolveTechnicalFields({
    exactModelObj: model,
    model_slug: slug,
    model: model.model_name,
    baseModel: model.model_name,
    resolvedModel: model.model_name,
    identityStatus: 'MODEL_CONFIRMED',
    category: model.category
  }, database);
  const publicFields = (resolvedFields?.publicEvidenceFields && Object.keys(resolvedFields.publicEvidenceFields).length > 0)
    ? resolvedFields.publicEvidenceFields
    : rawPublicFields;
  const publicSummary = resolvedFields?.publicSourceSummary || buildPublicSourceSummary(slug, database);
  const powerFact = getSingleValuePublicFact(publicFieldMap.power_kw || []) || getPreferredPublicFact(publicFieldMap.power_kw || []);
  const displacementFact = getSingleValuePublicFact(publicFieldMap.displacement_cc || []) || getPreferredPublicFact(publicFieldMap.displacement_cc || []);
  const sparkFact = getPreferredPublicFact(publicFieldMap.spark_plug || []);
  const gapFact = getPreferredPublicFact(publicFieldMap.electrode_gap_mm || []);
  const weightFact = getSingleValuePublicFact(publicFieldMap.weight_kg || []) || getPreferredPublicFact(publicFieldMap.weight_kg || []);
  const canonicalUrl = categorySlug ? `${baseUrl}/${categorySlug}/${slug}/` : `${baseUrl}/modellen-onbekend/${slug}/`;
  // Phase DE-1: only models published in the German pilot get hreflang alternates
  // and a language switch, so no alternate points to a non-existent German page.
  const germanModelPath = getDeModelPath(model);
  // hreflang is reciprocal: it is only emitted once the German twin may be
  // indexed, so the Dutch head never advertises a noindex page.
  const alternatePaths = isDeIndexApproved() && isDeIndexableModel(model) && germanModelPath && categorySlug
    ? buildAlternatePaths(`/${categorySlug}/${slug}/`)
    : null;
  const safeModelPath = getSafeModelPath(model);
  const safePartsPath = getSafeModelPartsPath(model);
  const hasParts = Boolean(safePartsPath && PartCatalogResolver.hasPartsForModel(model, database));
  const modelSections = hasParts ? PartCatalogResolver.getSectionsForModel(model, null, null, database) : [];
  const hasVerifiedDiagramPositions = modelSections.some((sec) => (sec.parts || []).some((part) => PartNormalizer.isMeaningfulDiagramPosition(part.diagram_position)));

  const modelPartCount = modelSections.reduce((acc, section) => acc + section.parts.length, 0);
  const intentSignals = getSearchIntentSignalsForModel(model.model_name);
  const seoProfile = buildModelSeoProfile(model, database, {
    hasParts: modelSections.length > 0,
    sectionCount: modelSections.length,
    partCount: modelPartCount,
    intents: intentSignals.status === 'MEASURED_GSC' ? intentSignals.intents : [],
    primaryIntent: intentSignals.primaryIntent
  });
  const buyDedupeRegistry = new Set();
  const nlBuyableParts = hasParts ? collectNlBuyableParts(modelSections, model.model_name, NL_MODEL_BUY_LIMIT, buyDedupeRegistry) : [];
  const modelCompatibleBolOffers = collectModelCompatibleBolOffers(model.model_name);
  const modelCompatibleBolOffersHtml = modelCompatibleBolOffers.length > 0 ? `
    <section class="bg-gray-900 border border-orange-500/30 rounded-2xl p-5 space-y-3" data-nl-model-bol-offers="${modelCompatibleBolOffers.length}">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-lg font-bold text-white">Aanbieding voor STIHL ${escapeAttr(model.model_name)}</h2>
        <span class="inline-flex items-center px-2.5 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/35 text-sky-300 text-3xs font-bold">Modelaanbieding</span>
      </div>
      <p class="text-xs text-gray-300 leading-relaxed">Deze aanbieding is gekoppeld aan het model en producttype. Er is geen bewezen STIHL-onderdeelnummer aan gekoppeld. Controleer altijd uitvoering, maat en pasvorm op de webwinkelpagina.</p>
      <ul class="space-y-2">
        ${modelCompatibleBolOffers.map((offer) => {
          const badge = productLabelMetaForOffer(offer, 'nl-NL');
          const displayTitle = offer.title || offer.raw_product_title || offer.compatibility_evidence_text || offer.product_type || 'Onderdeel';
          const buttonsHtml = renderMultiMarketplaceButtonsHtml(
            { direct_offers: [offer], search_offers: [] },
            {
              locale: 'nl-NL',
              partNumber: '',
              modelContext: model.model_name,
              modelSlug: slug,
              pageType: 'model',
              compact: false,
              align: 'start'
            }
          );
          return `<li class="bg-gray-950/75 border border-gray-800 rounded-xl p-3 space-y-2" data-nl-model-bol-offer="${escapeAttr(offer.bol_product_id)}" data-model-offer-type="${escapeAttr(offer.product_type || '')}" data-model-offer-oem-linked="false">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-xs font-bold text-white">${escapeAttr(offer.product_type || 'Onderdeel')}</span>
              <span class="inline-flex items-center px-1.5 py-0.5 rounded border text-3xs font-bold ${badge.cssClass}" data-product-label="${escapeAttr(badge.label)}" data-product-label-code="${escapeAttr(badge.code)}">${escapeAttr(badge.label)}</span>
              ${offer.brand ? `<span class="text-2xs text-gray-400">${escapeAttr(offer.brand)}</span>` : ''}
            </div>
            <p class="text-xs text-gray-200 font-semibold leading-snug">${escapeAttr(displayTitle)}</p>
            ${buttonsHtml}
          </li>`;
        }).join('')}
      </ul>
    </section>` : '';

  // UX-1: visible commercial action bar and mobile sticky action.
  const modelPartsSearchPath = safePartsPath || `/onderdelen/?q=${encodeURIComponent(model.model_name)}`;
  const modelSearchQuery = encodeURIComponent(`${model.model_name} `);
  const diagramEntryHref = hasVerifiedDiagramPositions && hasParts ? `${safePartsPath}?diagram=0#diagram-viewer` : `/onderdelen/?q=${encodeURIComponent(`${model.model_name} onderdelen`)}`;
  const hasServiceKitsBlock = Array.isArray(resolvedFields?.repairIntelligence?.service_kits) && resolvedFields.repairIntelligence.service_kits.length > 0;
  const modelCommercialActionsHtml = `
    <section class="bg-gray-900/80 border border-orange-500/30 rounded-2xl p-4 sm:p-5 space-y-3" data-model-commercial-actions="true">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-base sm:text-lg font-bold text-white">🔧 Onderdelen zoeken voor STIHL ${escapeAttr(model.model_name)}</h2>
        ${hasParts ? `<span class="text-2xs font-mono text-orange-400 bg-orange-500/10 border border-orange-500/30 rounded px-2 py-0.5">${modelPartCount} onderdelen</span>` : ''}
      </div>
      <form action="/onderdelen/" method="GET" role="search" class="flex flex-col sm:flex-row gap-2" data-model-parts-search-form="true" onsubmit="window.trackStihlEvent?.('parts_search', {model_slug: '${escapeJs(slug)}', placement: 'model_page_search', page_type: 'model'});">
        <label for="model-page-parts-q" class="sr-only">Onderdeel zoeken voor STIHL ${escapeAttr(model.model_name)}</label>
        <input id="model-page-parts-q" name="parts_q" type="search" value="${escapeAttr(model.model_name)} " placeholder="Bijv. ${escapeAttr(model.model_name)} carburateur of 1123 160 2050" class="flex-1 min-h-[44px] px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/70" autocomplete="off" enterkeyhint="search">
        <button type="submit" class="min-h-[44px] px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold">Onderdeel zoeken</button>
      </form>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
        <a href="${modelPartsSearchPath}" class="inline-flex min-h-[44px] items-center justify-between gap-2 px-3 py-2 rounded-xl bg-gray-950 border border-gray-800 hover:border-orange-500/60 text-gray-100 font-semibold" data-model-action="parts-groups">
          <span>📦 Onderdeelgroepen bekijken</span><span aria-hidden="true">→</span>
        </a>
        <a href="${diagramEntryHref}" class="inline-flex min-h-[44px] items-center justify-between gap-2 px-3 py-2 rounded-xl bg-gray-950 border border-gray-800 hover:border-orange-500/60 text-gray-100 font-semibold" data-model-action="parts-diagram">
          <span>🧭 Positiediagram bekijken</span><span aria-hidden="true">→</span>
        </a>
        <a href="/onderdelen/?q=${encodeURIComponent(`${model.model_name} onderhoud`)}" class="inline-flex min-h-[44px] items-center justify-between gap-2 px-3 py-2 rounded-xl bg-gray-950 border border-gray-800 hover:border-orange-500/60 text-gray-100 font-semibold" data-model-action="maintenance-parts">
          <span>🛠️ Onderhoudsonderdelen</span><span aria-hidden="true">→</span>
        </a>
        <a href="${hasServiceKitsBlock ? '#service-kit-intelligence' : `/onderdelen/?q=${encodeURIComponent(`${model.model_name} service kit`)}`}" class="inline-flex min-h-[44px] items-center justify-between gap-2 px-3 py-2 rounded-xl bg-gray-950 border border-gray-800 hover:border-orange-500/60 text-gray-100 font-semibold" data-model-action="service-kits">
          <span>🧰 Servicekits bekijken</span><span aria-hidden="true">→</span>
        </a>
      </div>
      ${nlBuyableParts.length > 0 || modelSections.length > 0 ? `<p class="text-2xs text-gray-400">Direct bestelbare onderdelen en beschikbare koopmogelijkheden staan per onderdeel in de onderdelengids. Controleer altijd uitvoering en serienummer.</p>` : ''}
    </section>`;
  // UX-2C: interactive part-type finder on every machine page, before any
  // featured commercial offers. It links to the matching part row on the
  // model parts page; the existing buy component stays the single source.
  // Service kits are bundles, not a single part type. They keep their own
  // section/CTA on this page and are kept out of the part-type finder so a kit
  // description (for example a named spark plug) is not misclassified as one
  // generic part and does not introduce unverified product wording.
  const modelVisualFinderParts = modelSections
    .filter((sec) => !/^service\s*kits?$/i.test(String(sec.section_name || '').trim()))
    .flatMap((sec) => (sec.parts || []).map((part) => ({
      ...part,
      section_name: sec.section_name
    })));
  const modelVisualFinderHtml = hasParts && safePartsPath && modelVisualFinderParts.length > 0
    ? renderPartsVisualFinderHtml({
        modelName: model.model_name,
        modelSlug: slug,
        parts: modelVisualFinderParts,
        locale: 'nl-NL',
        excludeTypes: visualExcludeTypesForContext({ isBattery: isBatteryModel(model), categorySlug }),
        buyUrlForPart: (part) => `${safePartsPath}#diagram-part-${part.part_number}`,
        pageType: 'model_page'
      })
    : '';
  const stickyMobileCtaHtml = `
    <div data-sticky-mobile-cta="true" class="sm:hidden fixed bottom-0 inset-x-0 z-30 bg-gray-950/95 border-t border-orange-500/40 px-3 py-2 flex items-center gap-2 shadow-[0_-8px_24px_rgba(0,0,0,.35)]">
      <a href="${hasVerifiedDiagramPositions && hasParts ? `${safePartsPath}#diagram-viewer` : `/onderdelen/?q=${encodeURIComponent(`${model.model_name} onderdelen`)}`}" class="flex-1 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold" data-sticky-mobile-cta-link="parts">🔍 Onderdelen zoeken</a>
      <a href="/stihl-paspoort/#add=${escapeAttr(slug)}" class="inline-flex min-h-[44px] items-center justify-center px-3 rounded-xl border border-gray-700 bg-gray-900 text-gray-200 text-xs font-bold" data-sticky-mobile-cta-link="garage">Mijn machine</a>
    </div>
    <style>@media (max-width:639px){ body:has([data-sticky-mobile-cta]) main{padding-bottom:5.5rem} body:has(#cookie-consent-banner) [data-sticky-mobile-cta]{display:none} }</style>`;
  const carburetorTypeValue = publicFields?.carburetor_type?.single_value_eligible ? publicFields.carburetor_type.value : null;
  const carburetorPartsActionHtml = carburetorTypeValue
    ? `<a href="/onderdelen/?q=${encodeURIComponent(`${model.model_name} ${carburetorTypeValue}`)}" class="inline-flex min-h-[36px] items-center text-2xs font-bold text-orange-300 hover:text-orange-200 underline" data-spec-parts-link="carburateur">Bekijk passende carburateuronderdelen →</a>`
    : '';

  const breadcrumbs = [
    { name: 'Home', url: '/' },
    ...(categorySlug ? [{ name: model.category || 'Modellen', url: `/${categorySlug}/` }] : []),
    { name: `STIHL ${model.model_name}`, url: safeModelPath || canonicalUrl.replace(baseUrl, '') }
  ];

  const jsonLdData = buildStructuredData({
    pageType: 'model',
    model,
    publicEvidence: {
      fields: publicFields,
      summary: publicSummary,
      modelKey: slug
    },
    breadcrumbs,
    url: canonicalUrl,
    faqItems: seoProfile?.faqs || []
  });

  // Instruction video only for models confirmed in the video (MS 391 and MS 311).
  const instructionVideo = getInstructionVideoForModel(slug, { topic: 'serial-number' });
  if (instructionVideo) {
    appendInstructionVideoJsonLd(jsonLdData, { video: instructionVideo.key, locale: 'nl-NL' });
  }
  const instructionVideoSectionHtml = instructionVideo
    ? `<section data-instruction-video-section="model" aria-label="Instructievideo serienummer" class="max-w-3xl">
        ${renderInstructionVideoTriggerHtml({ video: instructionVideo.key, locale: 'nl-NL', placement: 'model_page', variant: 'card', modelSlug: slug })}
      </section>`
    : '';

  // Chain-selection video for every chainsaw model, placed at the chain parts
  // shortcuts below the parts preview (or as fallback when no preview exists).
  const isChainsawModel = isChainsawVideoModel(model);
  const chainInstructionVideo = isChainsawModel ? getInstructionVideo('chain-selection-stihl') : null;
  if (chainInstructionVideo) {
    appendInstructionVideoJsonLd(jsonLdData, { video: chainInstructionVideo.key, locale: 'nl-NL' });
  }
  const chainFollowUpQuery = new URLSearchParams({
    q: 'zaagketting',
    category: 'zaaguitrusting',
    machine_type: 'kettingzagen',
    model: slug
  });
  const chainInstructionVideoSectionHtml = chainInstructionVideo
    ? `<div data-instruction-video-section="model_chain" class="max-w-3xl pt-1" aria-label="Instructievideo zaagketting kiezen">
        ${renderInstructionVideoTriggerHtml({
          video: chainInstructionVideo.key,
          locale: 'nl-NL',
          placement: 'model_chain',
          variant: 'card',
          modelSlug: slug,
          followUpHref: `/onderdelen/?${chainFollowUpQuery.toString()}#parts-results`
        })}
      </div>`
    : '';
  // Cold/warm start video for petrol chainsaws only; battery/electric saws are excluded.
  const startInstructionVideo = isPetrolChainsawForStartVideo(model) ? getInstructionVideo(INSTRUCTION_VIDEO_COLD_WARM_START_KEY) : null;
  if (startInstructionVideo) {
    appendInstructionVideoJsonLd(jsonLdData, { video: startInstructionVideo.key, locale: 'nl-NL' });
  }
  const startFollowUpHref = `/gidsen/stihl-kettingzaag-start-niet/?model=${encodeURIComponent(slug)}#diagnose`;
  const startInstructionVideoSectionHtml = startInstructionVideo
    ? `<section data-instruction-video-section="model_start" aria-label="Instructievideo koud en warm starten" class="max-w-3xl">
        ${renderInstructionVideoTriggerHtml({
          video: startInstructionVideo.key,
          locale: 'nl-NL',
          placement: 'model_start',
          variant: 'inline',
          modelSlug: slug,
          followUpHref: startFollowUpHref
        })}
      </section>`
    : '';
  const chainVideoInPartsPreview = Boolean(chainInstructionVideoSectionHtml && hasParts && modelSections.length > 0);

  const metaTitle = seoProfile?.metaTitle
    || (hasParts
      ? `STIHL ${model.model_name} Serienummer Decoder, Bouwjaar, Onderdelen & Specificaties | STIHLDecoder`
      : `STIHL ${model.model_name} Serienummer Decoder, Bouwjaar & Modelinformatie | STIHLDecoder`);

  const metaDescription = seoProfile?.metaDescription
    || (hasParts
      ? `Bekijk modeldata, technische specificaties en onderdelen voor de STIHL ${model.model_name}. Vind passende filters, bougies, slijtagedelen en directe aankoopmogelijkheden met serienummercontrole.`
      : `Bekijk de bekende modeldata voor STIHL ${model.model_name}, inclusief bronstatus, onderdeleninformatie en aanwijzingen voor controle via typeplaatje en serienummer.`);

  const seoMetaHtml = renderSeoMeta({
    title: metaTitle,
    description: metaDescription,
    canonicalUrl,
    ogType: 'article',
    jsonLdData,
    alternates: alternatePaths
  });

  const breadcrumbsHtml = renderBreadcrumbsHtml(breadcrumbs);
  const relatedModels = getRelatedModels(model, database);
  const relatedModelsHtml = renderRelatedModelsHtml(relatedModels, database);
  const sourceStatusHtml = renderSourceStatusSection(model, verification, publicSummary);

  const isPetrol = isPetrolModel(model);
  const isBattery = isBatteryModel(model);
  const isChainsaw = categorySlug === 'kettingzagen' || categorySlug === 'accu-kettingzagen';
  const isBrushcutter = categorySlug === 'bosmaaiers' || model.category === 'Bosmaaier' || (Boolean(model.model_name) && model.model_name.startsWith('FS'));
  const renderManualValueField = (field) => {
    const pf = publicFields[field];
    if (!pf) return '';
    const label = OFFICIAL_MANUAL_FIELD_LABELS.nl[field] || field;
    if (pf.evidence_status === 'OFFICIAL_CONFLICTED') return renderSingleValueField(label, pf);
    if (!pf.single_value_eligible) return '';
    const formatted = formatOfficialManualValueWithUnit(field, pf.value, pf.unit, 'nl');
    if (formatted == null || formatted === '') return '';
    return renderSingleValueField(label, { ...pf, value: formatted, unit: null });
  };
  const fuelDriveLabel = getFuelDriveLabel(model);
  const valuationState = getValuationPublicationState(model);

  // Model comparison partner detection
  const registeredComparison = getRegisteredComparisonForModel(model, database);
  const comparisonPartner = registeredComparison ? registeredComparison.partner : null;
  const comparisonPartnerPath = getSafeModelPath(comparisonPartner);
  const comparisonSlug = registeredComparison ? registeredComparison.comparisonSlug : null;
  const registeredComparisonLinks = getRegisteredComparisons(categorySlug).slice(0, 3);
  const comparisonDatabase = comparisonPartner ? database : null;
  const modelComparisonPower = comparisonDatabase
    ? renderComparisonValue(slug, 'power_kw', comparisonDatabase, (value) => `${value} kW`)
    : null;
  const partnerComparisonPower = comparisonPartner && comparisonDatabase
    ? renderComparisonValue(comparisonPartner.slug || comparisonPartner.model_name, 'power_kw', comparisonDatabase, (value) => `${value} kW`)
    : null;
  const modelComparisonDisplacement = comparisonDatabase
    ? renderComparisonValue(slug, 'displacement_cc', comparisonDatabase, (value) => `${value} cc`)
    : null;
  const partnerComparisonDisplacement = comparisonPartner && comparisonDatabase
    ? renderComparisonValue(comparisonPartner.slug || comparisonPartner.model_name, 'displacement_cc', comparisonDatabase, (value) => `${value} cc`)
    : null;
  const modelComparisonWeight = comparisonDatabase
    ? renderComparisonValue(slug, 'weight_kg', comparisonDatabase, (value) => `${value} kg`)
    : null;
  const partnerComparisonWeight = comparisonPartner && comparisonDatabase
    ? renderComparisonValue(comparisonPartner.slug || comparisonPartner.model_name, 'weight_kg', comparisonDatabase, (value) => `${value} kg`)
    : null;

  const confidenceCode = String(verification.displayConfidence || '').toUpperCase();
  const qualityBadgeClass = confidenceCode === 'HIGH'
    ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
    : (confidenceCode === 'MEDIUM'
      ? 'bg-sky-500/10 text-sky-300 border-sky-500/30'
      : 'bg-amber-500/10 text-amber-300 border-amber-500/30');
  const confidenceLabel = ({ HIGH: 'hoog', MEDIUM: 'middel', LOW: 'laag' })[confidenceCode] || (verification.displayConfidence || 'onbekend');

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
      <a href="/" class="flex min-w-0 items-center gap-3">
        <div class="w-10 h-10 shrink-0 rounded-lg bg-orange-600 flex items-center justify-center font-black text-xl text-white shadow-lg shadow-orange-600/30">
          S
        </div>
        <div class="min-w-0">
          <span class="text-lg sm:text-xl font-bold tracking-tight text-white flex flex-wrap items-center gap-2">
            STIHL Decoder
            <span class="hidden sm:inline-flex text-xs font-mono font-medium px-2 py-0.5 rounded-full bg-orange-500/20 text-orange-400 border border-orange-500/30">Modelgids met bronstatus</span>
          </span>
          <p class="hidden sm:block text-xs text-gray-400">Serienummers, Specificaties & Waardebepaling</p>
        </div>
      </a>
      <nav aria-label="Hoofdnavigatie" class="flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:w-auto sm:justify-end">
        ${germanModelPath ? `<a href="${germanModelPath}" hreflang="de-DE" lang="de" class="inline-flex min-h-[44px] items-center text-gray-300 font-bold hover:text-white transition">Deutsch</a>` : ''}
        <a href="/stihl-paspoort/" class="inline-flex min-h-[44px] items-center text-orange-400 font-bold hover:underline">Mijn Machinegarage</a>
        <a href="/" class="inline-flex min-h-[44px] items-center text-gray-400 font-bold hover:text-white transition">← Terug naar Zoeken</a>
      </nav>
    </div>
  </header>

  <!-- Main Content -->
  <main id="main-content" class="max-w-4xl mx-auto px-4 py-6 flex-1 w-full space-y-8">

    <!-- Breadcrumbs -->
    ${breadcrumbsHtml}

    <!-- Header & H1 Title with Data Authority Badges -->
    <header class="space-y-3">
      <div class="flex flex-wrap gap-2 items-center">
        ${categorySlug ? `<a href="/${categorySlug}/" class="px-3 py-1 rounded-full text-xs font-mono font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30 hover:underline">
          STIHL ${model.category || 'Modelgids'} Categorie
        </a>` : `<span class="px-3 py-1 rounded-full text-xs font-mono font-bold bg-gray-800 text-gray-300 border border-gray-700">Categorie: UNKNOWN</span>`}
        <span class="px-2.5 py-1 rounded-full text-xs font-bold border ${qualityBadgeClass} flex items-center gap-1">
          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/></svg>
          Datakwaliteit: ${confidenceLabel} (${verification.badgeLabel})
        </span>
        <span class="px-2.5 py-1 rounded-full text-xs font-bold bg-blue-500/10 text-blue-400 border border-blue-500/30">
          Bronstatus: ${publicSummary.display_fact_count > 0 ? publicSummary.summaryLabel : verification.sourceLabel}
        </span>
      </div>

      <h1 class="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
        ${seoProfile?.h1 || `STIHL ${model.model_name} Serienummer Decoder, Specificaties &amp; Onderdelen`}
      </h1>
      <p class="text-sm text-gray-300 leading-relaxed max-w-3xl">
        ${seoProfile?.intro || `Bekijk de momenteel bekende modeldata, technische fabrieksspecificaties en compatibele onderdelen van de STIHL ${model.model_name}. Gebruik het serienummer voor formaat- en herkomstcontrole en bevestig model en uitvoering altijd via typeplaatje of primaire handleiding.`}
      </p>
      ${slug === 'ms-200' ? `<p class="text-xs text-amber-200/90 bg-amber-950/25 border border-amber-500/30 rounded-xl p-3 max-w-3xl" data-model-disambiguation="ms-200">Uitvoeringsonderscheid: deze pagina gaat over de <strong>STIHL MS 200 met achterhandgreep</strong> (serie 1129). Zoekt u de top-handle boomverzorgingszaag? Bekijk afzonderlijk <a href="/kettingzagen/ms-200-t/" class="text-orange-300 font-bold underline">STIHL MS 200 T →</a></p>` : ''}
      ${slug === 'ms-200-t' ? `<p class="text-xs text-amber-200/90 bg-amber-950/25 border border-amber-500/30 rounded-xl p-3 max-w-3xl" data-model-disambiguation="ms-200-t">Uitvoeringsonderscheid: deze pagina gaat over de <strong>STIHL MS 200 T top-handle boomverzorgingszaag</strong> (serie 1129). Voor de achterhandgreep-uitvoering zie <a href="/kettingzagen/ms-200/" class="text-orange-300 font-bold underline">STIHL MS 200 →</a> en opvolger <a href="/kettingzagen/ms-201-t/" class="text-orange-300 font-bold underline">MS 201 TC-M →</a></p>` : ''}
      ${slug === 'ms-341' ? `<p class="text-xs text-amber-200/90 bg-amber-950/25 border border-amber-500/30 rounded-xl p-3 max-w-3xl" data-model-disambiguation="ms-341">Modelonderscheid serie 1135: deze pagina behandelt uitsluitend de <strong>STIHL MS 341</strong> (59 cc) met eigen onderdelen en specificaties, los van <a href="/kettingzagen/ms-361/" class="text-orange-300 font-bold underline">STIHL MS 361 →</a></p>` : ''}
      ${slug === 'she-71' ? `<p class="text-xs text-amber-200/90 bg-amber-950/25 border border-amber-500/30 rounded-xl p-3 max-w-3xl" data-model-disambiguation="she-71">Uitvoeringsonderscheid: de <strong>STIHL SHE 71</strong> is een elektrische bladzuiger &amp; versnipperaar (1.1 kW · 230V), afzonderlijk vastgelegd naast bladblazer <a href="/bladblazers/bge-71/" class="text-orange-300 font-bold underline">STIHL BGE 71 →</a></p>` : ''}
    </header>

    <!-- UX-2C customer-first route: search + interactive finder before commercial offers -->
    ${modelCommercialActionsHtml}
    ${modelVisualFinderHtml}

    ${hasParts && safePartsPath ? `
    <!-- High-Converting Parts Direct Action Banner (Phase 72 SEO & Conversion) -->
    <div class="bg-gradient-to-r from-orange-950/40 via-gray-900 to-gray-900 p-4 sm:p-5 rounded-2xl border border-orange-500/30 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-sm">
      <div class="space-y-1">
        <div class="flex items-center gap-2">
          <span class="text-xs font-bold text-orange-400">🔧 Passende Onderdelen Beschikbaar</span>
          <span class="text-3xs font-mono px-2 py-0.5 rounded bg-orange-500/10 text-orange-300 border border-orange-500/20">${modelSections.reduce((acc, s) => acc + s.parts.length, 0)} onderdelen</span>
        </div>
        <p class="text-xs text-gray-300">Zoekt u onderdelen voor uw STIHL ${model.model_name}? Bekijk direct compatibele bougies, filters, slijtagedelen en tekeningposities met geverifieerde aankoopopties.</p>
      </div>
      <a
        href="${safePartsPath}"
        class="bg-orange-600 hover:bg-orange-500 text-white font-bold px-5 py-2.5 rounded-xl transition text-xs flex items-center justify-center gap-2 whitespace-nowrap shadow-md shadow-orange-600/20 shrink-0"
      >
        <span>Bekijk Onderdelen →</span>
      </a>
    </div>
    ` : ''}

    ${nlBuyableParts.length > 0 ? `
    <section class="bg-gray-900 border border-orange-500/30 rounded-2xl p-5 space-y-3" data-nl-model-buyable="${nlBuyableParts.length}">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-lg font-bold text-white">Directe koopmogelijkheden voor STIHL ${model.model_name}</h2>
        <span class="inline-flex items-center px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-3xs font-bold">Verzending NL bevestigd</span>
      </div>
      <p class="text-xs text-gray-300 leading-relaxed">Selectie van ${nlBuyableParts.length} passende onderdelen met geverifieerde Nederlandse webshoplichting en herkomstaanduiding. Bekijk de webshop voor actuele prijs en voorraad.</p>
      <p class="text-2xs text-amber-300/90" data-psl-compat-note="true">Bewaard betekent nooit automatisch compatibel: maatgevend zijn de bewezen fitments van dit model. Bewaren en volgen gebeurt lokaal op dit apparaat.</p>
      <ul class="space-y-2">
        ${nlBuyableParts.map(({ partNumber, partNumberDisplay, partName, badge, buttonsHtml }) => `
        <li class="bg-gray-950/75 border border-gray-800 rounded-xl p-3 space-y-2" data-nl-buyable-part="${partNumber}">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="flex flex-wrap items-baseline gap-2">
              <a href="/onderdeelnummer/${partNumber}/" class="font-mono text-sm font-bold text-white hover:text-orange-400 hover:underline">${partNumberDisplay}</a>
              <span class="text-2xs text-gray-300">${partName}</span>
            </div>
            <span class="inline-flex items-center px-2 py-0.5 rounded border text-3xs font-bold ${badge.cssClass}">${badge.label}</span>
          </div>
          ${buttonsHtml}
          ${renderPartsListButtonsHtml({
            partNumber,
            partName,
            modelSlug: slug,
            modelName: model.model_name,
            fitmentProven: true,
            locale: 'nl-NL',
            hasVerifiedOffer: true,
            compact: true
          })}
        </li>`).join('')}
      </ul>
      ${safePartsPath ? `<a href="${safePartsPath}" class="inline-flex px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold transition" data-nl-buyable-all="${modelPartCount}">Alle ${modelPartCount} onderdelen voor STIHL ${model.model_name} bekijken →</a>` : ''}
    </section>
    ` : ''}

    ${modelCompatibleBolOffersHtml}

    <!-- Prominent Decoder Tool Card -->
    <section class="bg-gray-900 border border-gray-800 p-6 rounded-2xl space-y-4 stihl-orange-glow">
      <div class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div class="space-y-1">
          <div class="flex items-center gap-2">
            <svg class="w-5 h-5 text-orange-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>
            <h2 class="text-lg font-bold text-white">Serienummer van jouw STIHL ${model.model_name} controleren?</h2>
          </div>
          <p class="text-xs text-gray-300">Gebruik de interactieve serienummerdecoder op de homepage voor directe herkomst-, bouwjaar- en formaatcontrole.</p>
        </div>
        <a
          href="/#decoder"
          class="bg-orange-600 hover:bg-orange-500 text-white font-bold px-6 py-3 rounded-xl transition shadow-md shadow-orange-600/30 text-xs flex items-center justify-center gap-2 whitespace-nowrap"
        >
          <span>Serienummer Controleren</span>
          <span>→</span>
        </a>
      </div>
      <div class="pt-3 border-t border-gray-800 flex flex-col sm:flex-row items-center justify-between gap-3">
        <div class="space-y-0.5">
          <span class="text-xs font-bold text-white block">Heb je deze machine?</span>
          <span class="text-2xs text-gray-400 block">Bewaar je machinegegevens, onderhoud en serienummer in je eigen STIHL Machinepaspoort.</span>
        </div>
        <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <a
            href="/stihl-paspoort/#maak=${encodeURIComponent(slug)}"
            class="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white transition text-xs font-bold shadow-md cursor-pointer whitespace-nowrap"
          >
            <span>📄 Maak machinepaspoort →</span>
          </a>
          <a
            href="/stihl-paspoort/#add=${encodeURIComponent(slug)}"
            class="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-700 transition text-xs font-bold cursor-pointer whitespace-nowrap"
          >
            <span>➕ Voeg toe aan Mijn Machines</span>
          </a>
        </div>
      </div>
    </section>

    ${instructionVideoSectionHtml}
    ${startInstructionVideoSectionHtml}
    ${!chainVideoInPartsPreview ? chainInstructionVideoSectionHtml : ''}

    ${renderModelKnowledgeBlockHtml(model, database, {
      hasParts,
      sectionCount: modelSections.length,
      partCount: modelSections.reduce((acc, section) => acc + section.parts.length, 0),
      comparison: (comparisonPartner && comparisonSlug)
        ? { href: `/vergelijk/${comparisonSlug}/`, label: `Vergelijking met STIHL ${comparisonPartner.model_name}` }
        : null
    })}

    <!-- Technical Specifications Grid -->
    <section id="technische-gegevens" class="space-y-4">
      <h2 class="text-2xl font-black border-b border-gray-800 pb-2 text-white flex flex-wrap items-center justify-between gap-2">
        <span>Fabrieksspecificaties STIHL ${model.model_name}</span>
        <span class="text-xs font-normal ${publicSummary?.has_secondary_archive && !publicSummary?.has_primary_document ? 'text-amber-300' : 'text-gray-400'}">${(publicSummary?.display_fact_count > 0 && publicSummary?.badgeLabel) ? publicSummary.badgeLabel : verification.badgeLabel}</span>
      </h2>
      ${publicSummary?.primaryStatus === 'INDEPENDENT_HISTORICAL_ARCHIVE' || publicSummary?.primaryStatus === 'RELIABLE_SECONDARY_SOURCE' || publicSummary?.primaryStatus === 'COMMERCIAL_SUPPLIER' ? `
        <div class="bg-amber-950/30 border border-amber-500/40 rounded-xl p-3 text-xs text-amber-100">
          <strong class="text-amber-300">Bronvermelding (geen officiële STIHL-fabrikantbron):</strong>
          De getoonde specificaties voor dit model zijn afkomstig uit een onafhankelijk historisch archief of secundaire bron${publicSummary?.source_titles?.length ? ` (${publicSummary.source_titles[0]})` : ''} en niet uit officiële STIHL-documentatie.
        </div>
      ` : (publicSummary?.primaryStatus === 'OFFICIAL_THIRD_PARTY_HOSTED_MANUAL' ? `
        <div class="bg-cyan-950/30 border border-cyan-500/40 rounded-xl p-3 text-xs text-cyan-100">
          <strong class="text-cyan-300">Officiële STIHL-handleiding via extern archief:</strong>
          Deze specificaties komen uit een oorspronkelijke STIHL-fabrikantspublicatie${publicSummary?.source_document_id ? ` (${publicSummary.source_document_id})` : ''}, geraadpleegd via een extern documentarchief.
        </div>
      ` : '')}

      ${resolvedFields?.revisionAmbiguity ? `
        <div class="bg-amber-950/30 border border-amber-500/40 rounded-xl p-4 space-y-2 text-xs text-amber-100">
          <div class="font-bold text-amber-300">Meerdere officiële motorrevisies gedocumenteerd (${model.model_name})</div>
          <p class="text-gray-200 leading-relaxed">${resolvedFields.revisionAmbiguity.explanation}</p>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
            ${resolvedFields.revisionAmbiguity.options.map((opt) => `
              <div class="rounded-lg border border-amber-500/20 bg-gray-950/80 p-3 space-y-1">
                <div class="font-bold text-white">${opt.label}</div>
                <div class="text-2xs text-gray-300">${opt.description || ''}</div>
                <div class="text-2xs font-mono text-amber-300">${opt.sourceDocumentId || ''}</div>
              </div>
            `).join('')}
          </div>
        </div>
      ` : ''}

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
        ${publicFields.power_kw?.evidence_status === 'OFFICIAL_CONFLICTED'
          ? renderConflictBlock('Motorvermogen', publicFields.power_kw)
          : `
            <div class="bg-gray-900/60 p-4 rounded-xl border border-gray-800 space-y-1">
              <span class="text-gray-400 block">Motorvermogen:</span>
              <span class="text-base font-bold text-white">${publicFields.power_kw?.single_value_eligible ? `${publicFields.power_kw.value} kW` : (powerFact && powerFact.public_evidence_status !== 'OFFICIAL_CONFLICTED' ? `${powerFact.normalized_value} kW` : 'Nog niet betrouwbaar gedocumenteerd')}</span>
              ${renderFactEvidenceLine(powerFact) || (publicFields.power_kw?.sourceDocumentTitle ? `<p class="text-2xs text-gray-400 pt-1 border-t border-gray-800/70">${publicFields.power_kw.sourceDocumentTitle}</p>` : '')}
            </div>
          `}

        ${!isBattery && publicFields.displacement_cc?.evidence_status === 'OFFICIAL_CONFLICTED'
          ? renderConflictBlock('Cilinderinhoud / Aandrijving', publicFields.displacement_cc)
          : `
            <div class="bg-gray-900/60 p-4 rounded-xl border border-gray-800 space-y-1">
              <span class="text-gray-400 block">Cilinderinhoud / Aandrijving:</span>
              <span class="text-base font-bold text-white">${!isBattery && publicFields.displacement_cc?.single_value_eligible ? `${publicFields.displacement_cc.value} cc` : (!isBattery && displacementFact && displacementFact.public_evidence_status !== 'OFFICIAL_CONFLICTED' ? `${displacementFact.normalized_value} cc` : fuelDriveLabel)}</span>
              ${renderFactEvidenceLine(displacementFact) || (!isBattery && publicFields.displacement_cc?.sourceDocumentTitle ? `<p class="text-2xs text-gray-400 pt-1 border-t border-gray-800/70">${publicFields.displacement_cc.sourceDocumentTitle}</p>` : '')}
            </div>
          `}

        ${isPetrol ? `
          ${publicFields.spark_plug?.single_value_eligible || publicFields.electrode_gap_mm?.single_value_eligible ? `
            <div class="bg-gray-900/60 p-4 rounded-xl border border-gray-800 space-y-1">
              <span class="text-gray-400 block">Bougie & Elektrodenafstand:</span>
              <span class="text-base font-bold text-white">${publicFields.spark_plug?.value || ''}${publicFields.electrode_gap_mm?.value != null ? ` (${publicFields.electrode_gap_mm.value} mm)` : ''}</span>
              ${renderFactEvidenceLine((sparkFact?.public_evidence_status === 'OFFICIAL_CONFLICTED' || gapFact?.public_evidence_status === 'OFFICIAL_CONFLICTED') ? (sparkFact || gapFact) : (sparkFact || gapFact)) || (() => {
                const pf = [publicFields.spark_plug, publicFields.electrode_gap_mm].find((item) => item?.sourceDocumentTitle && (item.sourcePage || item.sourcePages?.length));
                if (!pf) return '';
                const status = pf.evidence_status ? getPublicStatusLabel(pf.evidence_status) : null;
                const metaParts = [
                  pf.sourceDocumentTitle,
                  pf.sourceDocumentId,
                  pf.sourcePages && pf.sourcePages.length > 1
                    ? `p. ${pf.sourcePages[0]}–${pf.sourcePages[pf.sourcePages.length - 1]}`
                    : (pf.sourcePage ? `p. ${pf.sourcePage}` : null),
                  pf.sourceRevision ? `rev. ${pf.sourceRevision}` : null,
                  pf.sourceLanguage ? `taal ${String(pf.sourceLanguage).toUpperCase()}` : null
                ].filter(Boolean);
                return `<p class="text-2xs text-gray-400 pt-1 border-t border-gray-800/70">${status ? `${status} · ` : ''}${metaParts.join(' · ')}</p>`;
              })()}
            </div>
          ` : ''}
        ` : ''}

        ${renderSingleValueField('Gewicht (Kaal motorblok)', publicFields.weight_kg ? { ...publicFields.weight_kg, unit: publicFields.weight_kg.unit || 'kg' } : null, `
          <div class="bg-gray-900/60 p-4 rounded-xl border border-gray-800 space-y-1">
            <span class="text-gray-400 block">Gewicht (Kaal motorblok):</span>
            <span class="text-base font-bold text-white">Nog niet betrouwbaar gedocumenteerd</span>
          </div>
        `)}

        ${renderSingleValueField('Boring', publicFields.bore_mm ? { ...publicFields.bore_mm, unit: publicFields.bore_mm.unit || 'mm' } : null)}
        ${renderSingleValueField('Slag', publicFields.stroke_mm ? { ...publicFields.stroke_mm, unit: publicFields.stroke_mm.unit || 'mm' } : null)}
        ${renderSingleValueField('Stationair toerental', publicFields.idle_speed_rpm ? { ...publicFields.idle_speed_rpm, unit: publicFields.idle_speed_rpm.unit || 't/min' } : null)}
        ${renderSingleValueField('Maximaal toerental', (publicFields.max_speed_rpm || publicFields.max_engine_speed_rpm) ? { ...(publicFields.max_speed_rpm || publicFields.max_engine_speed_rpm), unit: (publicFields.max_speed_rpm || publicFields.max_engine_speed_rpm).unit || 't/min' } : null)}
        ${renderSingleValueField('Brandstoftank', publicFields.fuel_tank_l || publicFields.fuel_tank_capacity_cm3 || (publicFields.fuel_tank_ml ? { ...publicFields.fuel_tank_ml, unit: 'ml' } : null))}
        ${isChainsaw ? renderSingleValueField('Kettingolietank', publicFields.oil_tank_l || publicFields.oil_tank_capacity_cm3 || (publicFields.oil_tank_ml ? { ...publicFields.oil_tank_ml, unit: 'ml' } : null)) : ''}
        ${isPetrol ? renderSingleValueField('Oliemengverhouding', publicFields.oil_mix_ratio) : ''}
        ${isBattery ? renderSingleValueField('Accusysteem', publicFields.battery_system) : ''}
        ${(isBattery || !isPetrol) ? renderSingleValueField('Nominale spanning', publicFields.voltage_v ? { ...publicFields.voltage_v, unit: 'V' } : null) : ''}
        ${renderSingleValueField('Carburateur H-stelschroef', publicFields.carb_h_setting)}
        ${renderSingleValueField('Carburateur L-stelschroef', publicFields.carb_l_setting)}
        ${renderSingleValueField('Carburateur LA-stelschroef', publicFields.carb_la_setting)}
        ${(categorySlug === 'bladblazers' || categorySlug === 'nevelspuiten') ? renderSingleValueField('Blaaskracht', publicFields.blowing_force_n ? { ...publicFields.blowing_force_n, unit: 'N' } : null) : ''}
        ${isChainsaw ? renderSingleValueField('Kettingsteek', publicFields.chain_pitch) : ''}
        ${isChainsaw ? renderSingleValueField('Groefbreedte (aandrijfschakel)', publicFields.chain_gauge_mm ? { ...publicFields.chain_gauge_mm, unit: 'mm' } : null) : ''}
        ${renderManualValueField('drive_source')}
        ${renderManualValueField('drive_mechanism')}
        ${renderManualValueField('engine_type')}
        ${renderManualValueField('engine_configuration')}
        ${renderManualValueField('fuel_min_octane_ron')}
        ${renderManualValueField('fuel_max_ethanol_percent')}
        ${renderManualValueField('guide_bar_lengths_cm')}
        ${renderManualValueField('blade_length_mm')}
        ${renderManualValueField('air_velocity_m_s')}
        ${renderManualValueField('air_flow_m3_h')}
      </div>

      ${(() => {
        const repairIntel = resolvedFields?.repairIntelligence || {};
        const repairCards = [
          renderSingleValueField('Carburateurtype', publicFields.carburetor_type, '', carburetorPartsActionHtml),
          renderSingleValueField('Ontsteking luchtspleet', publicFields.ignition_air_gap_mm),
          renderSingleValueField('Startkoord (diameter/lengte)', publicFields.starter_rope_spec),
          renderSingleValueField('Koppeling-aangrijptoerental', publicFields.clutch_speed_rpm ? { ...publicFields.clutch_speed_rpm, unit: publicFields.clutch_speed_rpm.unit || 't/min' } : null),
          renderSingleValueField('Aandraaimoment vliegwielmoer', publicFields.torque_flywheel_nm ? { ...publicFields.torque_flywheel_nm, unit: 'Nm' } : null),
          renderSingleValueField('Aandraaimoment koppeling', publicFields.torque_clutch_nm ? { ...publicFields.torque_clutch_nm, unit: 'Nm' } : null),
          renderSingleValueField('Aandraaimoment cilindervoet', publicFields.torque_cylinder_nm ? { ...publicFields.torque_cylinder_nm, unit: 'Nm' } : null),
          isChainsaw ? renderSingleValueField('Oliepompopbrengst', publicFields.oil_pump_feed_rate) : ''
        ].filter(Boolean);

        const hasTorquesTable = Array.isArray(repairIntel.tightening_torques) && repairIntel.tightening_torques.length > 0;
        const hasWearLimits = Array.isArray(repairIntel.wear_limits) && repairIntel.wear_limits.length > 0;
        const hasSpecialTools = Array.isArray(repairIntel.special_tools) && repairIntel.special_tools.length > 0;
        const hasTimetables = Array.isArray(repairIntel.repair_timetables) && repairIntel.repair_timetables.length > 0;
        const hasServiceKits = Array.isArray(repairIntel.service_kits) && repairIntel.service_kits.length > 0;
        const hasMaint = Array.isArray(repairIntel.maintenance_intervals) && repairIntel.maintenance_intervals.length > 0;
        const hasTestPressures = Boolean(repairIntel.test_pressures && (repairIntel.test_pressures.crankcase_overpressure || repairIntel.test_pressures.crankcase_vacuum || repairIntel.test_pressures.carburetor_pressure));
        const hasBearingsSeals = Boolean(repairIntel.bearings_and_seals && (repairIntel.bearings_and_seals.oil_seals?.length || repairIntel.bearings_and_seals.crankshaft_bearings?.length));
        const hasValveClearance = Boolean(repairIntel.valve_clearance_mm);
        const offerLookup = (pn, name) => {
          const multi = getPartAffiliateOffers(pn, name, { market: 'NL' });
          const direct = Array.isArray(multi?.direct_offers) ? multi.direct_offers : [];
          const valid = direct.filter(o => o && o.url && validateMarketAffiliateUrl(o.url, 'NL').valid);
          return sortOffersForMarket(partitionOffersForMarket(valid, 'NL').direct_offers, 'NL');
        };
        const repairToParts = buildRepairToPartsLinks({
          slug,
          technicalSpecs: resolvedFields?.technicalSpecs,
          database,
          modelSections,
          offerLookup
        });
        const serviceKitIntel = Array.isArray(repairToParts.service_kit_intelligence) ? repairToParts.service_kit_intelligence : [];
        const hasAnyServiceKits = hasServiceKits || serviceKitIntel.length > 0;
        const validPartsLinks = repairToParts.links.map((l) => ({
          ...l,
          catalogVerified: Boolean(l.corroborated_by_fitment || PartCatalogResolver.resolvePartNumber(l.part_number, database))
        }));
        const hasPlugLink = validPartsLinks.some(l => l.group === 'ONDERHOUD_BOUGIE');
        const hasCarbLink = validPartsLinks.some(l => l.group === 'CARBURATEUR_REVISIE');
        const hasCylinderLink = validPartsLinks.some(l => l.group === 'CILINDER_ZUIGER');
        const hasAnyBuyLink = validPartsLinks.some(l => l.has_direct_offer) || serviceKitIntel.some(sk => sk.has_direct_offer);
        const symptomDiagnostics = buildRepairSymptomDiagnostics({
          model,
          technicalSpecs: resolvedFields?.technicalSpecs,
          repairIntelligence: repairIntel,
          repairToParts,
          locale: 'nl-NL'
        });
        const hasSymptoms = symptomDiagnostics.symptoms.length > 0;

        const escapeAttr = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/'/g, '&#39;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const renderTrackedMarketplaceButtons = (offers = [], partNumber, partName, sectionContext) => {
          if (!Array.isArray(offers) || offers.length === 0) return '';
          const prepared = offers
            .filter((offer) => offer && offer.url)
            .map((offer) => {
              const provider = String(offer.provider || (String(offer.marketplace || '').toLowerCase().includes('ebay') ? 'ebay' : 'amazon')).toLowerCase();
              const pkgClass = offer.package_class || (sectionContext === 'service_kit_intelligence' ? 'SERVICE_KIT' : 'SINGLE_UNIT');
              return {
                ...offer,
                provider,
                is_direct: true,
                offer_type: offer.offer_type || 'MANUAL_ASIN',
                match_type: offer.match_type || offer.offer_type || 'MANUAL_ASIN',
                package_class: pkgClass
              };
            });
          if (prepared.length === 0) return '';
          const compactHtml = renderMultiMarketplaceButtonsHtml(
            { direct_offers: prepared, search_offers: [] },
            {
              locale: 'nl-NL',
              partNumber,
              sectionContext,
              modelContext: model.model_name,
              modelSlug: slug,
              pageType: 'model',
              trackingMode: 'handleAffiliateClick',
              waveIdentifier: 'wave6',
              placementOverride: 'repair',
              compact: true,
              align: 'start',
              dedupeRegistry: buyDedupeRegistry,
              dedupeKey: partNumber
            }
          );
          return compactHtml ? `<div data-multi-marketplace-repair="true">${compactHtml}</div>` : '';
        };

        if (
          repairCards.length === 0 &&
          !hasTorquesTable &&
          !hasWearLimits &&
          !hasSpecialTools &&
          !hasTimetables &&
          !hasAnyServiceKits &&
          !hasMaint &&
          validPartsLinks.length === 0 &&
          !hasSymptoms
        ) {
          return '';
        }

        return `
          <div id="reparatie-gegevens" class="pt-4 space-y-3" data-repair-intelligence="wave4">
            <h3 class="text-lg font-bold text-white border-b border-gray-800 pb-1.5 flex flex-wrap items-center justify-between gap-2">
              <span>Afstel-, Onderhouds- &amp; Werkplaatsgegevens STIHL ${model.model_name}</span>
              <span class="text-2xs font-normal text-gray-400">Geverifieerde servicewaarden (SCS / werkplaatshandboek)</span>
            </h3>
            <nav class="flex flex-wrap items-center gap-2 text-2xs" aria-label="Snelle reparatie- en onderdelennavigatie" data-repair-contextual-ctas="wave6">
              ${hasParts ? `<a href="/${categorySlug}/${slug}/onderdelen/" class="px-3 py-1.5 rounded-lg bg-orange-600/20 border border-orange-500/40 text-orange-300 hover:bg-orange-600/30 font-semibold transition">Bekijk passende onderdelen →</a>` : ''}
              ${hasSymptoms ? `<a href="#repair-symptom-intelligence" class="px-3 py-1.5 rounded-lg bg-orange-600/20 border border-orange-500/40 text-orange-300 hover:bg-orange-600/30 font-semibold transition">Storingen &amp; oorzaken ↓</a>` : ''}
              <a href="/storingen/?model=${encodeURIComponent(slug)}" class="px-3 py-1.5 rounded-lg bg-gray-900 border border-orange-500/40 text-orange-300 hover:bg-orange-600/20 font-semibold transition" data-model-repair-finder-link="${slug}">Storingszoeker (${model.model_name}) →</a>
              ${getRepairAuthorityEntriesForModel(slug).map((entry) => `<a href="${entry.nlPath}" class="px-3 py-1.5 rounded-lg bg-orange-600/15 border border-orange-500/40 text-orange-300 hover:bg-orange-600/25 font-semibold transition" data-model-repair-authority-link="${entry.id}">${entry.nlH1.split(' — ')[0]} →</a>`).join('')}
              ${hasAnyServiceKits ? `<a href="#service-kit-intelligence" class="px-3 py-1.5 rounded-lg bg-gray-900 border border-gray-700 text-gray-200 hover:border-orange-500/50 font-semibold transition">Bekijk onderhoudsset ↓</a>` : ''}
              ${hasPlugLink ? `<a href="#reparatie-kop-bougie" class="px-3 py-1.5 rounded-lg bg-gray-900 border border-gray-700 text-gray-200 hover:border-orange-500/50 font-semibold transition">Bekijk passende bougie ↓</a>` : ''}
              ${hasCarbLink ? `<a href="#reparatie-kop-carburateur" class="px-3 py-1.5 rounded-lg bg-gray-900 border border-gray-700 text-gray-200 hover:border-orange-500/50 font-semibold transition">Bekijk carburateuronderdelen ↓</a>` : ''}
              ${hasCylinderLink ? `<a href="#reparatie-kop-cilinder" class="px-3 py-1.5 rounded-lg bg-gray-900 border border-gray-700 text-gray-200 hover:border-orange-500/50 font-semibold transition">Bekijk cilinder en zuiger ↓</a>` : ''}
              ${hasAnyBuyLink ? `<a href="#reparatie-koppelingen" class="px-3 py-1.5 rounded-lg bg-emerald-600/15 border border-emerald-500/35 text-emerald-300 hover:bg-emerald-600/25 font-semibold transition">Bekijk koopmogelijkheden ↓</a>` : ''}
            </nav>
            ${hasSymptoms ? renderRepairSymptomSectionHtml({
              diagnostics: symptomDiagnostics,
              locale: 'nl-NL',
              modelName: model.model_name,
              renderMarketplaceButtons: (offers, ctx) => {
                const valid = (offers || []).filter(o => o && o.url && validateMarketAffiliateUrl(o.url, 'NL').valid);
                const direct = sortOffersForMarket(partitionOffersForMarket(valid, 'NL').direct_offers, 'NL');
                if (!direct.length) return '';
                return renderMultiMarketplaceButtonsHtml({ direct_offers: direct, search_offers: [] }, {
                  ...ctx,
                  dedupeRegistry: buyDedupeRegistry,
                  dedupeKey: ctx.partNumber || ''
                });
              }
            }) : ''}
            ${repairCards.length > 0 ? `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">${repairCards.join('')}</div>` : ''}

            ${(hasTorquesTable || hasTestPressures || hasBearingsSeals || hasValveClearance || hasWearLimits || hasSpecialTools || hasTimetables) ? `
            <details open class="bg-gray-900/60 border border-gray-800 rounded-xl p-4 space-y-3 text-xs">
              <summary class="cursor-pointer font-bold text-white flex items-center justify-between gap-2 select-none">
                <span>🔧 Werkplaats- &amp; Reparatiegegevens (aanhaalmomenten, druktest, lagers &amp; richttijden)</span>
                <span class="text-2xs font-mono text-orange-400">${[hasTorquesTable ? `${repairIntel.tightening_torques.length} momenten` : null, hasTimetables ? `${repairIntel.repair_timetables.length} RT-codes` : null, hasSpecialTools ? `${repairIntel.special_tools.length} speciaalgereedschappen` : null].filter(Boolean).join(' · ') || 'Details'}</span>
              </summary>
              <div class="space-y-3 pt-2 border-t border-gray-800/80">
                ${hasValveClearance ? `<div class="bg-gray-950/80 border border-gray-800 rounded-lg p-3"><span class="text-gray-400 block">Klepspeling (4-MIX):</span><strong class="text-white">${repairIntel.valve_clearance_mm}</strong></div>` : ''}
                ${hasTestPressures ? `
                  <div class="bg-gray-950/80 border border-gray-800 rounded-lg p-3 space-y-1">
                    <span class="text-gray-400 font-bold block">Lek- &amp; druktest (carter / carburateur):</span>
                    <div class="flex flex-wrap gap-3 text-gray-200">
                      ${repairIntel.test_pressures.crankcase_overpressure ? `<span>Carter overdruk: <strong class="text-white">${repairIntel.test_pressures.crankcase_overpressure}</strong></span>` : ''}
                      ${repairIntel.test_pressures.crankcase_vacuum ? `<span>Carter onderdruk (vacuüm): <strong class="text-white">${repairIntel.test_pressures.crankcase_vacuum}</strong></span>` : ''}
                      ${repairIntel.test_pressures.carburetor_pressure ? `<span>Carburateur afpersdruk: <strong class="text-white">${repairIntel.test_pressures.carburetor_pressure}</strong></span>` : ''}
                    </div>
                  </div>
                ` : ''}
                ${hasBearingsSeals ? `
                  <div class="bg-gray-950/80 border border-gray-800 rounded-lg p-3 space-y-1">
                    <span class="text-gray-400 font-bold block">Krukaslagers &amp; keerringen:</span>
                    ${repairIntel.bearings_and_seals.crankshaft_bearings?.length ? `<p class="text-gray-200">Lagers: ${repairIntel.bearings_and_seals.crankshaft_bearings.join(' · ')}</p>` : ''}
                    ${repairIntel.bearings_and_seals.oil_seals?.length ? `<p class="text-gray-200">Asafdichtingen (keerringen): ${repairIntel.bearings_and_seals.oil_seals.join(' · ')}</p>` : ''}
                  </div>
                ` : ''}
                ${hasTorquesTable ? `
                  <div class="overflow-x-auto">
                    <table class="w-full text-left border-collapse text-2xs">
                      <thead><tr class="border-b border-gray-800 text-gray-400"><th class="py-1.5 pr-3">Onderdeel / boutverbinding</th><th class="py-1.5 pr-3">Moment</th><th class="py-1.5">Conditie / bron</th></tr></thead>
                      <tbody class="divide-y divide-gray-800/60">
                        ${repairIntel.tightening_torques.slice(0, 8).map((t) => `
                          <tr>
                            <td class="py-1.5 pr-3 text-white font-semibold">${t.fastener}</td>
                            <td class="py-1.5 pr-3 font-mono text-orange-300 font-bold">${t.torque_nm} Nm</td>
                            <td class="py-1.5 text-gray-400">${t.condition} (${t.source_doc})</td>
                          </tr>
                        `).join('')}
                      </tbody>
                    </table>
                  </div>
                ` : ''}
                ${hasWearLimits ? `
                  <div class="space-y-1">
                    <span class="text-gray-400 font-bold block">Slijtagegrenzen (werkplaatshandboek):</span>
                    <ul class="list-disc pl-5 space-y-0.5 text-gray-300 text-2xs">
                      ${repairIntel.wear_limits.slice(0, 4).map((w) => `<li>${w.description} <span class="text-gray-500">(${w.source_doc})</span></li>`).join('')}
                    </ul>
                  </div>
                ` : ''}
                ${hasTimetables ? `
                  <div class="space-y-1">
                    <span class="text-gray-400 font-bold block">Officiële STIHL-reparatierichttijden (tienden van uren, 0.1 = 6 min):</span>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      ${repairIntel.repair_timetables.slice(0, 6).map((rt) => `
                        <div class="bg-gray-950/70 border border-gray-800/80 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2 text-2xs">
                          <span class="text-gray-200">${rt.operation}</span>
                          <span class="font-mono text-orange-300 shrink-0">${rt.rt_hours_tenths} RT</span>
                        </div>
                      `).join('')}
                    </div>
                  </div>
                ` : ''}
                ${hasSpecialTools ? `
                  <div class="space-y-1">
                    <span class="text-gray-400 font-bold block">STIHL speciaal werkplaatsgereedschap (OEM-referenties):</span>
                    <div class="flex flex-wrap gap-1.5">
                      ${repairIntel.special_tools.slice(0, 8).map((st) => `<span class="px-2 py-0.5 rounded bg-gray-950 border border-gray-800 font-mono text-2xs text-gray-200">${st.part_number}${st.label ? ` · ${st.label}` : ''}</span>`).join('')}
                    </div>
                  </div>
                ` : ''}
              </div>
            </details>
            ` : ''}

            ${(hasMaint || hasAnyServiceKits) ? `
            <details open id="service-kit-intelligence" class="bg-gray-900/60 border border-gray-800 rounded-xl p-4 space-y-3 text-xs" data-service-kit-intelligence="wave6">
              <summary class="cursor-pointer font-bold text-white flex items-center justify-between gap-2 select-none">
                <span>🛠️ Onderhoudsschema &amp; Officiële Service Kits</span>
                <span class="text-2xs font-mono text-gray-400">${hasAnyServiceKits ? `${serviceKitIntel.length || repairIntel.service_kits.length} complete onderhoudssets` : 'Onderhoudsinterval'}</span>
              </summary>
              <div class="space-y-3 pt-2 border-t border-gray-800/80">
                ${hasMaint ? `
                  <ul class="space-y-1.5 text-2xs text-gray-300">
                    ${repairIntel.maintenance_intervals.map((mi) => `<li class="bg-gray-950/70 border border-gray-800/70 rounded-lg p-2"><strong class="text-orange-300">${mi.interval}:</strong> ${mi.task}</li>`).join('')}
                  </ul>
                ` : ''}
                ${serviceKitIntel.length > 0 ? `
                  <div class="space-y-2.5">
                    <span class="text-gray-400 font-bold block">Officiële complete STIHL Service Kits voor STIHL ${model.model_name}:</span>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      ${serviceKitIntel.map((sk) => {
                        const catalogMatch = sk.part_number && PartCatalogResolver.resolvePartNumber(sk.part_number, database);
                        return `
                          <div class="bg-gray-950/85 border border-gray-800 rounded-lg p-3 space-y-2" data-complete-service-kit="${sk.part_number || ''}">
                            <div class="flex items-center justify-between gap-2">
                              <span class="px-2 py-0.5 rounded bg-orange-500/15 border border-orange-500/30 text-orange-300 text-3xs font-bold uppercase tracking-wide">Complete Onderhoudsset (OEM)</span>
                              ${sk.kit_number ? `<span class="text-3xs font-mono text-gray-400">Kit ${sk.kit_number}</span>` : ''}
                            </div>
                            <div class="text-xs font-bold text-white">${sk.title}</div>
                            ${sk.contents?.length ? `<div class="text-2xs text-gray-300">Inhoud: ${sk.contents.join(', ')}</div>` : ''}
                            ${sk.variants?.length ? `<div class="text-3xs text-amber-300/90">Uitvoeringen: ${sk.variants.join(', ')}</div>` : ''}
                            ${sk.revision_restrictions?.length ? `<div class="text-3xs text-amber-200/80">Let op: ${sk.revision_restrictions[0]}</div>` : ''}
                            ${sk.official_source_url ? `<a href="${escapeAttr(sk.official_source_url)}" target="_blank" rel="noopener noreferrer" class="text-3xs font-bold text-orange-300/90 hover:text-orange-200 underline" data-service-kit-evidence="${escapeAttr(sk.kit_number || sk.part_number || '')}">Officiële STIHL-bron: ${escapeAttr(sk.official_source_title || 'onderhoudsset')} ↗</a>` : ''}
                            <div class="flex flex-wrap items-center gap-2 pt-1">
                              ${(catalogMatch && sk.part_number)
                                ? `<a href="/onderdeelnummer/${sk.part_number}/" class="text-2xs font-mono font-bold text-orange-300 hover:underline">OEM ${sk.part_number_display || sk.part_number} →</a>`
                                : (sk.part_number ? `<span class="text-2xs font-mono text-gray-300">OEM ${sk.part_number_display || sk.part_number}</span>` : '')}
                              ${sk.part_number ? renderTrackedMarketplaceButtons(sk.available_offers || [], sk.part_number, sk.title, 'service_kit_intelligence') : ''}
                            </div>
                            ${sk.loose_parts?.length ? `
                              <div class="pt-2 border-t border-gray-800/70 space-y-1">
                                <span class="text-3xs text-gray-400 font-semibold block">Bijbehorende losse onderdelen (géén complete kit):</span>
                                <div class="flex flex-wrap gap-1.5">
                                  ${sk.loose_parts.slice(0, 4).map((lp) => lp.in_catalog
                                    ? `<a href="/onderdeelnummer/${lp.part_number}/" class="px-2 py-0.5 rounded bg-gray-900 border border-gray-700 text-gray-300 hover:border-orange-500/40 text-3xs font-mono">${lp.role || lp.part_name}: ${lp.part_number} →</a>`
                                    : `<span class="px-2 py-0.5 rounded bg-gray-900 border border-gray-800 text-gray-400 text-3xs font-mono">${lp.role || lp.part_name}: ${lp.part_number}</span>`).join('')}
                                </div>
                              </div>
                            ` : ''}
                          </div>
                        `;
                      }).join('')}
                    </div>
                  </div>
                ` : ''}
              </div>
            </details>
            ` : ''}

            ${validPartsLinks.length > 0 ? `
            <details open id="reparatie-koppelingen" class="bg-gray-900/60 border border-gray-800 rounded-xl p-4 space-y-3 text-xs" data-repair-to-parts="wave5">
              <summary class="cursor-pointer font-bold text-white flex items-center justify-between gap-2 select-none">
                <span>🔗 Gekoppelde Reparatie-onderdelen (Repair-to-Parts Intelligence)</span>
                <span class="text-2xs font-mono text-emerald-400">${validPartsLinks.length} geverifieerde koppelingen</span>
              </summary>
              <div class="space-y-2.5 pt-2 border-t border-gray-800/80">
                <p class="text-2xs text-gray-400">Onderstaande onderdeelnummers zijn gekoppeld op basis van bestaande bewezen modelfitments of officiële STIHL-documentatie. Maatgegevens dienen alleen als ondersteunend bewijs; controleer altijd uitvoering en serienummer.</p>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  ${validPartsLinks.slice(0, 12).map((item, idx, arr) => {
                    const anchorMap = {
                      ONDERHOUD_BOUGIE: 'reparatie-kop-bougie',
                      CARBURATEUR_REVISIE: 'reparatie-kop-carburateur',
                      CILINDER_ZUIGER: 'reparatie-kop-cilinder',
                      KRUKASLAGERS_KEERRINGEN: 'reparatie-kop-lagers',
                      FILTERS_ONDERHOUD: 'reparatie-kop-filters',
                      ONTSTEKING: 'reparatie-kop-ontsteking'
                    };
                    const anchorId = anchorMap[item.group] && arr.findIndex(x => x.group === item.group) === idx ? `id="${anchorMap[item.group]}"` : '';
                    const offersToRender = Array.isArray(item.available_offers) && item.available_offers.length > 0
                      ? item.available_offers
                      : (item.has_direct_offer && item.direct_offer_url
                        ? [{ provider: item.marketplace?.includes('ebay') ? 'ebay' : 'amazon', marketplace: item.marketplace || 'amazon.nl', url: item.direct_offer_url, offer_type: 'MANUAL_ASIN', is_genuine_oem: false, oem_label: 'Direct bestellen', offer_position: 1 }]
                        : []);
                    return `
                    <div ${anchorId} class="bg-gray-950/80 border border-gray-800 rounded-lg p-3 space-y-1.5">
                      <div class="flex items-center justify-between gap-2">
                        <span class="text-3xs uppercase tracking-wide text-orange-400 font-bold">${item.spec_label}</span>
                        <span class="text-3xs font-mono text-gray-400">${item.spec_value}</span>
                      </div>
                      <div class="text-xs font-bold text-white">${item.part_name}</div>
                      <div class="text-2xs text-gray-400">${item.evidence_note}</div>
                      <div class="flex flex-wrap items-center gap-2 pt-1">
                        ${item.catalogVerified
                          ? `<a href="${item.part_href}" class="text-2xs font-mono font-bold text-orange-300 hover:underline">OEM ${item.part_number_display} →</a>`
                          : `<span class="text-2xs font-mono text-gray-300">OEM ${item.part_number_display}</span>`}
                        ${renderTrackedMarketplaceButtons(offersToRender, item.part_number, item.part_name, 'repair_to_parts')}
                      </div>
                    </div>
                  `;}).join('')}
                </div>
              </div>
            </details>
            ` : ''}
          </div>
        `;
      })()}
    </section>

    ${renderOfficialManualsSection({ model, database, locale: 'nl' })}

    ${renderMaintenancePartsSection({ model, database, locale: 'nl-NL', mode: 'model_page', buyDedupeRegistry })}

    ${model.basic_classification ? `
    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-3">
      <h3 class="text-sm font-bold text-white border-b border-gray-800 pb-2">Machineclassificatie</h3>
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div class="space-y-0.5">
          <span class="text-gray-400 block">Producttype</span>
          <span class="text-white font-bold">${model.basic_classification.product_type || 'Onbekend'}</span>
        </div>
        <div class="space-y-0.5">
          <span class="text-gray-400 block">Machinevorm</span>
          <span class="text-white font-bold">${{HANDHELD:'Handgedragen',WHEELED:'Op wielen',BACKPACK:'Rugmodel',TRUCK:'Opvrachtwagen',BATTERY:'Accu'}[model.basic_classification.machine_form] || model.basic_classification.machine_form}</span>
        </div>
        <div class="space-y-0.5">
          <span class="text-gray-400 block">Aandrijving</span>
          <span class="text-white font-bold">${{GASOLINE:'Benzine',ELECTRIC:'Elektrisch',BATTERY:'Accu',MANUAL:'Handkracht'}[model.basic_classification.power_source] || (ModelFamilyDriveRegistry.resolveDriveType(model).drive_type !== 'UNKNOWN' ? ModelFamilyDriveRegistry.resolveDriveType(model).display : (model.basic_classification.power_source || 'Niet vastgesteld'))}</span>
        </div>
        <div class="space-y-0.5">
          <span class="text-gray-400 block">Hoofdfunctie</span>
          <span class="text-white font-bold">${{SAWING:'Zagen',BLOWING:'Blazen',TRIMMING:'Maaien',HEDGE_TRIMMING:'Heggensnede',CUTTING:'Snoeien',PRUNING:'Snoeien',CLEANING:'Reinigen',SPRAYING:'Besproeien'}[model.basic_classification.primary_function] || model.basic_classification.primary_function || 'Niet vastgesteld'}</span>
        </div>
      </div>
    </section>
    ` : ''}

    <!-- Model-First Machine Passport CTA (Phase 47) -->
    <section class="bg-gradient-to-br from-gray-900 via-gray-900 to-orange-950/30 border border-orange-500/30 rounded-2xl p-6 shadow-xl space-y-3">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div class="space-y-1">
          <span class="px-2.5 py-0.5 rounded-full text-2xs font-mono font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30 inline-block">
            Mijn STIHL
          </span>
          <h3 class="text-xl font-bold text-white">Heb je deze machine? Voeg hem toe aan Mijn STIHL</h3>
          <p class="text-xs text-gray-300">
            Maak direct een machinepaspoort op basis van dit model. Een serienummer, bouwjaar of account is niet verplicht.
          </p>
        </div>
        <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <a
            href="/stihl-paspoort/#maak=${slug}"
            class="bg-orange-600 hover:bg-orange-500 text-white font-bold px-5 py-3 rounded-xl transition text-xs text-center flex items-center justify-center gap-2 whitespace-nowrap shadow-lg shadow-orange-600/30"
          >
            <span>📄 Maak machinepaspoort</span>
          </a>
          <a
            href="/stihl-paspoort/#add=${slug}"
            class="bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-700 font-bold px-5 py-3 rounded-xl transition text-xs text-center flex items-center justify-center gap-2 whitespace-nowrap"
          >
            <span>➕ Voeg toe aan Mijn Machines</span>
          </a>
        </div>
      </div>
    </section>

    <!-- Model Comparison Section -->
    ${comparisonPartner && comparisonPartnerPath && comparisonSlug ? `
      <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-6 space-y-4">
        <div class="flex items-center justify-between border-b border-gray-800 pb-3">
          <h2 class="text-lg font-bold text-white flex items-center gap-2">
            <span>Modelvergelijking: STIHL ${model.model_name} vs STIHL ${comparisonPartner.model_name}</span>
          </h2>
          <a href="/vergelijk/${comparisonSlug}/" class="text-xs text-orange-400 font-bold hover:underline">
            Bekijk Uitgebreide Vergelijking →
          </a>
        </div>
        <p class="text-xs text-gray-300">
          Twijfelt u tussen de STIHL ${model.model_name} en de STIHL ${comparisonPartner.model_name}? Bekijk de belangrijkste technische verschillen in vermogen, cilinderinhoud en gewicht:
        </p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs bg-gray-950 p-4 rounded-xl border border-gray-800">
          <div class="space-y-1">
            <span class="font-bold text-orange-400 block font-mono">STIHL ${model.model_name}</span>
            <p class="text-gray-300">• Vermogen: ${modelComparisonPower}</p>
            <p class="text-gray-300">• Inhoud: ${modelComparisonDisplacement}</p>
            <p class="text-gray-300">• Gewicht: ${modelComparisonWeight}</p>
          </div>
          <div class="space-y-1">
            <a href="${comparisonPartnerPath}" class="font-bold text-orange-400 block font-mono hover:underline">
              STIHL ${comparisonPartner.model_name} →
            </a>
            <p class="text-gray-300">• Vermogen: ${partnerComparisonPower}</p>
            <p class="text-gray-300">• Inhoud: ${partnerComparisonDisplacement}</p>
            <p class="text-gray-300">• Gewicht: ${partnerComparisonWeight}</p>
          </div>
        </div>
      </section>
    ` : ''}

    ${renderCleaningMaintenanceProductsHtml(model, { locale: 'nl-NL', modelSlug: slug })}

    ${hasParts && modelSections.length > 0 ? `
    <!-- Canonical Model Parts & Diagram Sections Preview -->
    <section class="bg-gray-900/70 border border-gray-800 rounded-2xl p-6 space-y-4">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-800 pb-3">
        <div>
          <h2 class="text-lg font-bold text-white flex items-center gap-2">
            <span>🔧 Onderdelen &amp; Tekeningposities STIHL ${model.model_name}</span>
            <span class="text-2xs font-mono text-orange-400 bg-orange-500/10 px-2 py-0.5 rounded border border-orange-500/20">${modelSections.reduce((acc, s) => acc + s.parts.length, 0)} onderdelen</span>
          </h2>
          <p class="text-xs text-gray-400">Bekijk onderdelensecties met tekeningposities en compatibele onderdelen voor de STIHL ${model.model_name}.</p>
        </div>
        ${safePartsPath ? `<a href="${safePartsPath}" class="text-xs text-orange-400 font-bold hover:underline shrink-0">Volledige onderdelengids →</a>` : ''}
      </div>

      ${renderDiagramAvailabilityNoticeHtml()}

      ${chainVideoInPartsPreview ? chainInstructionVideoSectionHtml : ''}

      <!-- Quick Maintenance Parts Shortcuts (Phase 56F) -->
      <div class="bg-gray-950/60 p-3.5 rounded-xl border border-gray-800/80 space-y-2">
        <span class="text-3xs font-mono uppercase tracking-wider text-gray-400 block font-bold">⚡ Veelgezochte Slijtage- & Onderhoudsdelen:</span>
        <div class="flex flex-wrap gap-2 text-xs">
          ${isPetrol ? `
          <a href="/onderdelen/?q=${encodeURIComponent(`${model.model_name} bougie`)}" class="px-2.5 py-1 rounded-lg bg-gray-900 border border-gray-800 hover:border-orange-500/60 text-gray-200 hover:text-white transition flex items-center gap-1 group">
            <span>⚡ Bougie</span>
            <span class="text-3xs text-gray-500 group-hover:text-orange-400 font-mono">→</span>
          </a>
          <a href="/onderdelen/?q=${encodeURIComponent(`${model.model_name} luchtfilter`)}" class="px-2.5 py-1 rounded-lg bg-gray-900 border border-gray-800 hover:border-orange-500/60 text-gray-200 hover:text-white transition flex items-center gap-1 group">
            <span>💨 Luchtfilter</span>
            <span class="text-3xs text-gray-500 group-hover:text-orange-400 font-mono">→</span>
          </a>
          <a href="/onderdelen/?q=${encodeURIComponent(`${model.model_name} carburateur`)}" class="px-2.5 py-1 rounded-lg bg-gray-900 border border-gray-800 hover:border-orange-500/60 text-gray-200 hover:text-white transition flex items-center gap-1 group">
            <span>🎛️ Carburateur</span>
            <span class="text-3xs text-gray-500 group-hover:text-orange-400 font-mono">→</span>
          </a>
          ` : `
          <a href="/onderdelen/?q=${encodeURIComponent(`${model.model_name} accu`)}" class="px-2.5 py-1 rounded-lg bg-gray-900 border border-gray-800 hover:border-orange-500/60 text-gray-200 hover:text-white transition flex items-center gap-1 group">
            <span>🔋 Accu & Laden</span>
            <span class="text-3xs text-gray-500 group-hover:text-orange-400 font-mono">→</span>
          </a>
          `}
          ${isChainsaw ? `
          <a href="/onderdelen/?q=${encodeURIComponent(`${model.model_name} zaagketting`)}" class="px-2.5 py-1 rounded-lg bg-gray-900 border border-gray-800 hover:border-orange-500/60 text-gray-200 hover:text-white transition flex items-center gap-1 group">
            <span>⛓️ Zaagketting</span>
            <span class="text-3xs text-gray-500 group-hover:text-orange-400 font-mono">→</span>
          </a>
          <a href="/onderdelen/?q=${encodeURIComponent(`${model.model_name} zaagblad`)}" class="px-2.5 py-1 rounded-lg bg-gray-900 border border-gray-800 hover:border-orange-500/60 text-gray-200 hover:text-white transition flex items-center gap-1 group">
            <span>🗡️ Zaagblad</span>
            <span class="text-3xs text-gray-500 group-hover:text-orange-400 font-mono">→</span>
          </a>
          ` : (isBrushcutter ? `
          <a href="/onderdelen/?q=${encodeURIComponent(`${model.model_name} maaigarnituur`)}" class="px-2.5 py-1 rounded-lg bg-gray-900 border border-gray-800 hover:border-orange-500/60 text-gray-200 hover:text-white transition flex items-center gap-1 group">
            <span>🌱 Maaigarnituur</span>
            <span class="text-3xs text-gray-500 group-hover:text-orange-400 font-mono">→</span>
          </a>
          <a href="/onderdelen/?q=${encodeURIComponent(`${model.model_name} starter`)}" class="px-2.5 py-1 rounded-lg bg-gray-900 border border-gray-800 hover:border-orange-500/60 text-gray-200 hover:text-white transition flex items-center gap-1 group">
            <span>🔄 Starter</span>
            <span class="text-3xs text-gray-500 group-hover:text-orange-400 font-mono">→</span>
          </a>
          <a href="/onderdelen/?q=${encodeURIComponent(`${model.model_name} vet`)}" class="px-2.5 py-1 rounded-lg bg-gray-900 border border-gray-800 hover:border-orange-500/60 text-gray-200 hover:text-white transition flex items-center gap-1 group">
            <span>🛢️ Tandwielvet</span>
            <span class="text-3xs text-gray-500 group-hover:text-orange-400 font-mono">→</span>
          </a>
          <a href="/onderdelen/?q=${encodeURIComponent(`${model.model_name} service kit`)}" class="px-2.5 py-1 rounded-lg bg-gray-900 border border-gray-800 hover:border-orange-500/60 text-gray-200 hover:text-white transition flex items-center gap-1 group">
            <span>📦 Service Kit</span>
            <span class="text-3xs text-gray-500 group-hover:text-orange-400 font-mono">→</span>
          </a>
          ` : (isPetrol ? `
          <a href="/onderdelen/?q=${encodeURIComponent(`${model.model_name} starter`)}" class="px-2.5 py-1 rounded-lg bg-gray-900 border border-gray-800 hover:border-orange-500/60 text-gray-200 hover:text-white transition flex items-center gap-1 group">
            <span>🔄 Starter</span>
            <span class="text-3xs text-gray-500 group-hover:text-orange-400 font-mono">→</span>
          </a>
          ` : `
          <a href="/onderdelen/?q=${encodeURIComponent(`${model.model_name} maaikop`)}" class="px-2.5 py-1 rounded-lg bg-gray-900 border border-gray-800 hover:border-orange-500/60 text-gray-200 hover:text-white transition flex items-center gap-1 group">
            <span>⚙️ Maaikop</span>
            <span class="text-3xs text-gray-500 group-hover:text-orange-400 font-mono">→</span>
          </a>
          `))}
          ${safePartsPath ? `
          <a href="${safePartsPath}" class="px-2.5 py-1 rounded-lg bg-orange-600/20 border border-orange-500/40 text-orange-400 hover:bg-orange-600/30 font-bold transition flex items-center gap-1">
            <span>Alle onderdelen</span>
            <span>→</span>
          </a>
          ` : ''}
        </div>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 text-xs">
        ${modelSections.slice(0, 6).map(sec => `
          <a href="${safePartsPath}?diagram=${modelSections.indexOf(sec)}#section-${modelSections.indexOf(sec)}" class="bg-gray-950 p-3.5 rounded-xl border border-gray-800/80 hover:border-gray-700 transition space-y-1 block group" data-model-section-card="${modelSections.indexOf(sec)}">
            <div class="font-bold text-white text-xs flex items-center justify-between">
              <span class="group-hover:text-orange-400 transition">${localizePartSectionName(sec.section_name, 'nl-NL')}</span>
              <span class="text-3xs font-mono text-gray-500 bg-gray-900 px-1.5 py-0.5 rounded">${sec.parts.length}</span>
            </div>
            <p class="text-3xs text-gray-400">Sectie met tekeningposities</p>
          </a>
        `).join('')}
      </div>
      <div class="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
        <a href="${safePartsPath}" class="text-orange-400 font-semibold hover:underline flex items-center gap-1.5">
          <span>Bekijk alle ${modelSections.length} secties met tekeningposities voor STIHL ${model.model_name}</span>
          <span aria-hidden="true">→</span>
        </a>
        ${model.series_code ? `
          <a href="/onderdeelnummer/stihl-${model.series_code}/" class="text-gray-400 hover:text-white hover:underline text-2xs">
            Bekijk alle serie ${model.series_code} onderdelen →
          </a>
        ` : ''}
      </div>
    </section>
    ` : ''}

    <!-- Conversion Funnel CTAs -->
    <section class="grid grid-cols-1 ${safePartsPath ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-4 text-xs">
      <a href="/stihl-paspoort/#add=${encodeURIComponent(slug)}" class="bg-orange-600/20 hover:bg-orange-600/30 border border-orange-500/40 p-4 rounded-xl text-center space-y-1 block transition group">
        <span class="font-bold text-orange-400 text-sm block group-hover:underline">📋 1. Voeg toe aan Mijn STIHL</span>
        <span class="text-gray-400 block text-2xs">Sla machinegegevens en onderhoud op in uw machinepaspoort</span>
      </a>
      <a href="#technische-gegevens" class="bg-gray-900 hover:bg-gray-800 border border-gray-800 p-4 rounded-xl text-center space-y-1 block transition group">
        <span class="font-bold text-white text-sm block group-hover:underline">⚙️ 2. Specificaties</span>
        <span class="text-gray-400 block text-2xs">Geverifieerde motorgegevens en bronstatus</span>
      </a>
      ${safePartsPath ? `<a href="${safePartsPath}" class="bg-gray-900 hover:bg-gray-800 border border-gray-800 p-4 rounded-xl text-center space-y-1 block transition group">
        <span class="font-bold text-white text-sm block group-hover:underline">🔧 Bekijk onderdelen voor de STIHL ${model.model_name}</span>
        <span class="text-gray-400 block text-2xs">${model.series_code ? `STIHL ${model.model_name} onderdelen & tekeningposities (serie ${model.series_code})` : `STIHL ${model.model_name} onderdelen & tekeningposities`}</span>
      </a>` : ''}
    </section>

    <!-- Interlinking Hub -->
    <section class="bg-gray-900/60 border border-gray-800 p-5 rounded-2xl space-y-3 text-xs">
      <h3 class="text-sm font-bold text-white">Relevante STIHL Gidsen & Kennisbank:</h3>
      <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 text-gray-300">
        ${getRelevantPublicLinks(model, database).map((l) => `<a href="${l.href}" class="hover:text-orange-400 hover:underline">→ ${l.label}</a>`).join('')}
      </div>
    </section>

    ${sourceStatusHtml}

    ${seoProfile && seoProfile.siblingPages.length > 0 ? `
    <!-- Phase 104B: variant-aware internal links -->
    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-3 text-xs" data-model-variants="phase104b">
      <h2 class="text-lg font-bold text-white border-b border-gray-800 pb-2">Andere uitvoeringen in de ${seoProfile.family}-serie</h2>
      <p class="text-gray-300 leading-relaxed">
        Elke uitvoering is een afzonderlijke machine met eigen specificaties, onderdelenkoppelingen en bronbewijs.
      </p>
      <ul class="grid grid-cols-1 sm:grid-cols-2 gap-2">
        ${seoProfile.siblingPages.map((sibling) => `<li><a href="${sibling.href}" class="text-orange-400 font-bold hover:underline">STIHL ${sibling.model}</a></li>`).join('')}
      </ul>
    </section>` : ''}

    ${(() => {
      const variantIntel = buildModelVariantIntelligence(model, getVariantsCatalog());
      const nonBaseVariants = variantIntel.variants.filter((v) => v.features.length > 0 || v.suffix);
      if (nonBaseVariants.length === 0) return '';
      return `
        <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-3 text-xs" data-variant-intelligence="wave4">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-2">
            <h2 class="text-lg font-bold text-white">Uitvoeringen & Suffix-betekenis STIHL ${model.model_name}</h2>
            <span class="text-2xs font-mono text-gray-400">${variantIntel.documented_count} catalogusvarianten</span>
          </div>
          <p class="text-gray-300 leading-relaxed">
            Onderstaande coderingen zijn geregistreerd in het onderdelencatalogusbestand voor de ${model.model_name}-reeks. Uitvoeringen met gewicht- of configuratiewijzigende codes (zoals E = ErgoStart, B = snelspanner, W/VW = verwarming) worden inhoudelijk onderscheiden en nemen afwijkende specificaties niet blind van het basismodel over.
          </p>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            ${nonBaseVariants.slice(0, 12).map((v) => `
              <div class="rounded-xl border border-gray-800 bg-gray-950/70 p-3 space-y-1">
                <div class="flex items-center justify-between gap-2">
                  <span class="font-mono font-bold text-orange-300">STIHL ${v.variant_name}</span>
                  ${v.alters_specs_or_weight ? `<span class="text-3xs px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/30">Kan gewicht/specs wijzigen</span>` : ''}
                </div>
                ${v.features.length > 0
                  ? v.features.map((f) => `<p class="text-2xs text-gray-300"><strong class="text-white">${f.code}:</strong> ${f.explanation}</p>`).join('')
                  : `<p class="text-2xs text-gray-400">Uitvoeringscode geregistreerd zonder afzonderlijke motorspecificatiewijziging.</p>`}
              </div>
            `).join('')}
          </div>
        </section>
      `;
    })()}

    <!-- Visible FAQs Section -->
    <section class="space-y-4 pt-4 border-t border-gray-800">
      <h3 class="text-xl font-bold text-white">Veelgestelde Vragen over STIHL ${model.model_name}</h3>

      <div class="space-y-3 text-xs">
        ${seoProfile ? seoProfile.faqs.map((faq) => `
        <div class="bg-gray-900/60 p-4 rounded-xl border border-gray-800 space-y-1" data-model-faq="${faq.key}">
          <h4 class="font-bold text-white">${faq.question}</h4>
          <p class="text-gray-300">${faq.answer}</p>
        </div>`).join('') : ''}
        ${(() => {
          const knownPeriod = model.production_years || (model.production_start_year ? `${model.production_start_year} - ${model.production_end_year || 'heden'}` : null) || model.year_introduced || model.production_period || null;
          if (!knownPeriod) return '';
          return `
          <div class="bg-gray-900/60 p-4 rounded-xl border border-gray-800 space-y-1">
            <h4 class="font-bold text-white">Hoe oud is mijn STIHL ${model.model_name}?</h4>
            <p class="text-gray-300">De STIHL ${model.model_name} heeft een bekende productieperiode (${knownPeriod}). Het exacte bouwjaar van uw machine kan worden afgelezen op het fabriekstypeplaatje of via de gietklok (maand-/jaarstempel) op het carter.</p>
          </div>`;
        })()}

        <div class="bg-gray-900/60 p-4 rounded-xl border border-gray-800 space-y-1">
          <h4 class="font-bold text-white">Waar vind ik het serienummer van de STIHL ${model.model_name}?</h4>
          <p class="text-gray-300">${getSerialLocationAnswer(categorySlug)}</p>
        </div>
      </div>
    </section>

    <!-- Related Models Section -->
    ${relatedModelsHtml}

  </main>

  <!-- Footer -->
  <footer class="border-t border-gray-800 bg-gray-950 py-8 text-center text-xs text-gray-500 mt-12">
    <div class="max-w-6xl mx-auto px-4 space-y-3">
      <p class="font-medium text-gray-400">STIHL Machine & Serienummer Decoder Tool</p>
      <p class="max-w-3xl mx-auto text-gray-500 text-2xs leading-relaxed">
        <strong>E-E-A-T / Transparantie Disclaimer:</strong> STIHLDecoder.nl is een onafhankelijke informatie- en decoderingsdienst. STIHLDecoder is niet verbonden aan, gesponsord door of goedgekeurd door ANDREAS STIHL AG & Co. KG. Niet ieder modelrecord heeft al een primaire STIHL bron op veldniveau; de bronstatus staat daarom per model zichtbaar vermeld.
      </p>
    </div>
  </footer>

  ${stickyMobileCtaHtml}
  ${PARTS_CONTROLS_SCRIPT_HTML}
</body>
</html>`;
}
