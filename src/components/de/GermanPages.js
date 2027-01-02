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

import fs from 'fs';
import { renderGermanDocument, renderGermanBreadcrumbs, buildGermanJsonLd, renderGermanOfferBlock, resolveGermanOffers, renderHeader as renderGermanHeader, renderFooter as renderGermanFooter } from './GermanLayout.js';
import { renderPassportHubHtml } from '../IntentPageTemplate.js';
import { renderCleaningMaintenanceProductsHtml } from '../CleaningMaintenanceProducts.js';
import { appendInstructionVideoJsonLd, getInstructionVideo, getInstructionVideoForModel, isChainsawVideoModel, isPetrolChainsawForStartVideo, INSTRUCTION_VIDEO_COLD_WARM_START_KEY, INSTRUCTION_VIDEO_START_CAUSES_KEY, renderInstructionVideoTriggerHtml } from '../InstructionVideo.js';
import { renderPartsListButtonsHtml, PARTS_CONTROLS_SCRIPT_HTML } from '../../parts/PartsListButtons.js';
import { renderPartsDiagramViewerHtml, resolveDiagramSectionIndex } from '../PartsDiagramViewer.js';
import { resolveDiagramSourceContext } from '../../parts/DiagramSourceRegister.js';
import { renderPartsVisualFinderHtml, visualExcludeTypesForContext } from '../PartsVisualFinder.js';
import { renderSeoMeta } from '../SeoMeta.js';
import { renderOfficialManualsSection, getOfficialManualLinksForModel } from '../OfficialManuals.js';
import { renderMaintenancePartsSection } from '../MaintenanceParts.js';
import { formatOfficialManualFieldValue } from '../../officialManualLabels.js';
import { PRIMARY_ORIGIN } from '../../config.js';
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
  isDePublishedModel,
  isDeIndexableModel,
  isDeIndexApproved,
  getDeRobotsContent,
  getDePassportPath,
  getDeEvidenceStatusLabel
} from '../../i18n/dePublication.js';
import { getSafeModelSlug, getSafeCategorySlug, isPetrolModel, isBatteryModel, getFuelDriveLabel } from '../../publicationRules.js';
import { getModelVerificationSummary } from '../../canonicalData.js';
import { ModelFamilyDriveRegistry } from '../../ModelFamilyDriveRegistry.js';
import { buildModelVariantIntelligence } from '../../VariantIntelligence.js';
import { buildRepairToPartsLinks } from '../../RepairToPartsIntelligence.js';
import { buildRepairSymptomDiagnostics, renderRepairSymptomSectionHtml, getPartOriginBadge } from '../../RepairSymptomIntelligence.js';
import { getRepairAuthorityEntriesForModel } from '../../repair/RepairAuthorityCatalog.js';
import { resolveTechnicalFields } from '../../TechnicalFieldResolver.js';
import { PartCatalogResolver } from '../../parts/PartCatalogResolver.js';
import { PartNameNormalizer } from '../../parts/PartNameNormalizer.js';
import { PartNormalizer } from '../../parts/PartNormalizer.js';
import { localizePartSectionName } from '../../parts/PartSectionLabels.js';
import { SERVICE_KITS_REGISTRY } from '../../data/serviceKitsRegistry.js';
import { isDePartQualifiedForIndexation } from './dePartIndexation.js';
import {
  buildPublicEvidenceFields,
  buildPublicEvidenceFieldMap,
  buildPublicEvidenceMeta,
  buildPublicSourceSummary,
  getPreferredPublicFact,
  getPublicTechnicalDisplayState,
  getSingleValuePublicFact
} from '../../publicEvidence.js';
import { decodeStihlCode } from '../../decoder.js';
import { renderAffiliateDisclosureHtml } from '../../affiliate/AffiliateDisclosure.js';
import {
  MARKET_SHIPPING_STATUS,
  partitionOffersForMarket,
  sortOffersForMarket,
  validateMarketAffiliateUrl
} from '../../affiliate/MarketContext.js';
import { consolidateOffersForDisplay, getPartAffiliateOffers } from '../../search/IntelligentPartsSearchEngine.js';
import { renderMultiMarketplaceButtonsHtml, countCompactBuyOptions } from '../MarketplaceButtons.js';
import { prioritizeMaintenanceParts } from '../../parts/MaintenancePartPriority.js';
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

const DE_MODEL_ROLE_TAGS = Object.freeze({
  'ms-200': 'Heckgriff',
  'ms-200-t': 'Top-Handle',
  'ms-341': 'Baureihe 1135',
  'she-71': 'Saughäcksler'
});

function formatDeDecimal(val) {
  return String(val).replace('.', ',');
}

function buildDeConfirmedMetaSpecSnippet(model, resolvedFields) {
  const slug = getSafeModelSlug(model);
  const ts = resolvedFields?.technicalSpecs || {};
  const pf = resolvedFields?.publicEvidenceFields || {};
  const parts = [];
  if (ts.displacement_cc != null && pf.displacement_cc?.evidence_status !== 'OFFICIAL_CONFLICTED') {
    parts.push(`${formatDeDecimal(ts.displacement_cc)} cm³`);
  }
  if (ts.power_kw != null && pf.power_kw?.evidence_status !== 'OFFICIAL_CONFLICTED') {
    const hpPart = ts.power_hp != null && pf.power_hp?.evidence_status !== 'OFFICIAL_CONFLICTED'
      ? ` (${formatDeDecimal(ts.power_hp)} PS)`
      : '';
    parts.push(`${formatDeDecimal(ts.power_kw)} kW${hpPart}`);
  }
  if (parts.length < 2 && ts.weight_kg != null && pf.weight_kg?.evidence_status !== 'OFFICIAL_CONFLICTED') {
    parts.push(`${formatDeDecimal(ts.weight_kg)} kg`);
  }
  if (parts.length < 2 && ts.spark_plug && pf.spark_plug?.evidence_status !== 'OFFICIAL_CONFLICTED') {
    parts.push(`Zündkerze ${ts.spark_plug}`);
  }
  if (parts.length === 0 && resolvedFields?.revisionAmbiguity?.options?.length >= 2) {
    parts.push('mehrere Motorrevisionen belegt');
  }
  return { slug, specSummary: parts.slice(0, 3).join(' · ') };
}

/**
 * Builds the German title and description of one model page.
 *
 * The title names the two things the page really contains (technical data and
 * spare parts) plus the documented series code, so two models never share the
 * same snippet. The description carries documented specs and counts only; it
 * never promises a value the page cannot show.
 *
 * @param {Object} model
 * @param {{parts?: number, sections?: number, resolvedFields?: Object}} [counts]
 * @returns {{title: string, description: string}}
 */
export function buildGermanModelMeta(model, { parts = 0, sections = 0, resolvedFields = null } = {}) {
  const name = `STIHL ${model.model_name}`;
  const slug = getSafeModelSlug(model);
  const roleTag = DE_MODEL_ROLE_TAGS[slug] || '';
  const seriesSuffix = model.series_code ? ` (${model.series_code})` : '';
  const candidateTitle = roleTag && `${name} (${roleTag}): ${t('model.specs')} & ${t('common.parts')}${seriesSuffix} | STIHLDecoder`.length <= 78
    ? `${name} (${roleTag}): ${t('model.specs')} & ${t('common.parts')}${seriesSuffix} | STIHLDecoder`
    : `${name}: ${t('model.specs')} & ${t('common.parts')}${seriesSuffix} | STIHLDecoder`;
  const title = candidateTitle.length <= 80
    ? candidateTitle
    : `${name}: ${t('model.specs')} & ${t('common.parts')}${seriesSuffix}`;

  const { specSummary } = buildDeConfirmedMetaSpecSnippet(model, resolvedFields);
  const sectionText = sections === 1 ? '1 Baugruppe' : `${sections} Baugruppen`;
  const facts = [];
  if (specSummary) facts.push(specSummary);
  if (parts > 0) {
    facts.push(sections > 0
      ? `${parts} Ersatzteilnummern in ${sectionText}`
      : `${parts} Ersatzteilnummern`);
  }
  const lead = `${name}${model.series_code ? ` (Baureihe ${model.series_code})` : ''}: ${facts.length > 0 ? `${facts.join(' · ')}. ` : ''}`;
  const tail = specSummary
    ? 'Kauflinks mit Lieferstatus DE, Wartung & Reparaturdaten.'
    : 'Kauflinks mit Lieferstatus DE & Reparaturwerten. Technische Werte nur mit Quelle.';
  return { title, description: trimMeta(`${lead}${tail}`) };
}

/**
 * Collects the first parts of a model that have a confirmed German direct offer.
 *
 * @param {Object} model
 * @param {Object} database
 * @param {number} [limit]
 * @returns {Array<{partNumber: string, partLabel: string, html: string, originBadge: Object}>}
 */
export function collectGermanBuyableParts(model, database = {}, limit = MODEL_BUY_LIMIT, resolveOffers = resolveGermanOffers, buyDedupeRegistry = null) {
  const sections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
  const rows = [];
  let scanned = 0;
  // Prefer maintenance parts from the existing model-part relations while the
  // number of offer lookups stays bounded by MODEL_BUY_SCAN_LIMIT.
  const candidates = prioritizeMaintenanceParts(sections.flatMap(section => section.parts || []));

  for (const part of candidates) {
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
      resolved,
      buyDedupeRegistry
    });
    if (!html) continue;
    const originBadge = getPartOriginBadge({ part_name: partLabel, available_offers: resolved.direct_offers }, 'de-DE');
    rows.push({ partNumber, partLabel, html, originBadge });
  }

  return rows;
}

const HOME_PATH = `${DE_PREFIX}/`;
const SEARCH_PATH = `${DE_PREFIX}/modelle/`;
const DECODER_PATH = `${DE_PREFIX}/seriennummer/`;
const PASSPORT_PATH = `${DE_PREFIX}/maschinenpass/`;
const LEGAL_PATH = `${DE_PREFIX}/rechtliches/`;

let cachedDeVariantsCatalog = null;
function getDeVariantsCatalog() {
  if (cachedDeVariantsCatalog !== null) return cachedDeVariantsCatalog;
  try {
    const raw = fs.readFileSync(new URL('../../../data/parts_model_variants.json', import.meta.url), 'utf8');
    const parsed = JSON.parse(raw);
    cachedDeVariantsCatalog = Array.isArray(parsed.variants) ? parsed.variants : [];
  } catch {
    cachedDeVariantsCatalog = [];
  }
  return cachedDeVariantsCatalog;
}

const DE_PUBLIC_STATUS_LABELS = Object.freeze({
  CANONICAL_VERIFIED: 'Mehrere Quellen bestätigt',
  OFFICIAL_DOCUMENTED: 'Offizielle STIHL-Quelle',
  OFFICIAL_THIRD_PARTY_HOSTED_MANUAL: 'Offizielle STIHL-Anleitung (externes Archiv)',
  SERIES_CATALOG_DOCUMENTED: 'Baureihen-/Katalogregistrierung',
  INDEPENDENT_HISTORICAL_ARCHIVE: 'Unabhängiges historisches Archiv (keine STIHL-Quelle)',
  RELIABLE_SECONDARY_SOURCE: 'Sekundäre technische Quelle (keine STIHL-Quelle)',
  COMMERCIAL_SUPPLIER: 'Gewerbliche Lieferantenquelle (keine STIHL-Quelle)',
  OFFICIAL_CONFLICTED: 'Quellenabweichung dokumentiert',
  SUPPORTED_ESTIMATE: 'Belegte Einordnung',
  UNKNOWN: 'Nicht belastbar dokumentiert'
});

const DE_SOURCE_TYPE_LABELS = Object.freeze({
  series_workshop_manual: 'Baureihen-/Werkstatthandbuch',
  series_service_manual: 'Baureihen-Servicehandbuch',
  series_technical_data_sheet: 'Technisches Datenblatt der Baureihe',
  official_stihl_instruction_manual: 'Offizielle STIHL-Bedienungsanleitung',
  OFFICIAL_INSTRUCTION_MANUAL: 'Offizielle STIHL-Bedienungsanleitung',
  official_manufacturer_catalog: 'Offizieller Herstellerkatalog',
  official_evidence_store: 'Offizielle Quellenregistrierung',
  phase91_verified_local_import: 'Verifizierter Katalogimport',
  legacy_repository_entry: 'Katalogeintrag ohne verknüpfte Primärquelle'
});

const DE_IDENTITY_STATUS_LABELS = Object.freeze({
  EXACT_MODEL_IDENTIFIED: 'Exaktes Modell bestätigt',
  USER_CONFIRMED_MODEL: 'Modell durch Nutzer bestätigt',
  PROBABLE_MODEL_SERIES: 'Wahrscheinliche Modellreihe',
  MODEL_NOT_IDENTIFIED: 'Modell aus Seriennummer allein nicht identifiziert'
});

const DE_CONFIDENCE_LABELS = Object.freeze({
  HIGH: 'Hoch (offizielle oder eindeutige Zuordnung)',
  USER_CONFIRMED: 'Durch Nutzer bestätigt',
  MEDIUM: 'Mittel (Baureihen-/Zeitbereich-Hinweis)',
  LOW: 'Niedrig (nur Format- oder Werkcode-Hinweis)'
});

const DE_MACHINE_FORM_LABELS = Object.freeze({
  HANDHELD: 'Handgeführt',
  WHEELED: 'Radgeführt / Fahrbar',
  BACKPACK: 'Rückentragbar',
  TRUCK: 'Fahrzeuggestützt',
  BATTERY: 'Akku-Gerät'
});

const DE_POWER_SOURCE_LABELS = Object.freeze({
  GASOLINE: 'Benzin / Gemisch',
  ELECTRIC: 'Netzstrom (Elektro)',
  BATTERY: 'Akku',
  MANUAL: 'Handbetrieb'
});

const DE_PRIMARY_FUNCTION_LABELS = Object.freeze({
  SAWING: 'Sägen',
  BLOWING: 'Blasen',
  TRIMMING: 'Mähen / Trimmen',
  HEDGE_TRIMMING: 'Heckenschnitt',
  CUTTING: 'Trennen / Schneiden',
  PRUNING: 'Entasten',
  CLEANING: 'Reinigen',
  SPRAYING: 'Sprühen / Spritzen'
});

function getDePublicStatusLabel(status) {
  return DE_PUBLIC_STATUS_LABELS[status] || getDeEvidenceStatusLabel(status);
}

function formatDeYearPeriod(rawValue) {
  if (!rawValue) return null;
  let text = null;
  if (typeof rawValue === 'object') {
    if (rawValue.yearRangeFormatted) {
      text = String(rawValue.yearRangeFormatted);
    } else if (rawValue.yearStart) {
      text = `${rawValue.yearStart} – ${rawValue.yearEnd || 'heute'}`;
    } else if (rawValue.label) {
      text = String(rawValue.label);
    }
  } else {
    text = String(rawValue);
  }
  if (!text || text === '[object Object]') return null;
  return text
    .replace(/\bvanaf\s+circa\b/gi, 'ab ca.')
    .replace(/\bvanaf\b/gi, 'ab')
    .replace(/\bcirca\b/gi, 'ca.')
    .replace(/\btot\s+en\s+met\b/gi, 'bis')
    .replace(/\btot\b/gi, 'bis')
    .replace(/\bheden\b/gi, 'heute')
    .replace(/\bonbekend\b/gi, 'unbekannt');
}

function getDeSourceTypeLabel(sourceType) {
  if (!sourceType) return null;
  return DE_SOURCE_TYPE_LABELS[sourceType] || getDeEvidenceStatusLabel(sourceType);
}

function translateDriveDisplayDe(rawValue, model = null) {
  if (model?.fuel_type) {
    const fuel = getDeFuelTypeLabel(model.fuel_type);
    if (fuel) return fuel;
  }
  const s = String(rawValue || '').trim();
  if (!s) return t('common.notDocumented');
  const lower = s.toLowerCase();
  if (lower.includes('accu') || lower.includes('battery')) return 'Akku';
  if (lower.includes('elektr') || lower.includes('corded')) return 'Netzstrom (230 V)';
  if (lower.includes('viertakt') || lower.includes('4-mix')) return 'Benzin (4-Takt / 4-MIX)';
  if (lower.includes('benzine') || lower.includes('tweetakt') || lower.includes('gasoline') || lower.includes('petrol')) return 'Benzin (Zweitakt-Gemisch)';
  if (lower.includes('hand')) return 'Handbetrieb';
  if (lower.includes('onbekend') || lower.includes('unknown') || lower.includes('niet vastgesteld') || lower.includes('niet bevestigd') || lower.includes('nicht dokumentiert')) return t('common.notDocumented');
  return getDeFuelTypeLabel(s);
}

function formatDeIsoDate(value) {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return String(value);
  return parsed.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
}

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

function resolveGermanSectionsForModel(model, database, variantKey = null, configurationKey = null) {
  let sections = (variantKey || configurationKey)
    ? PartCatalogResolver.getSectionsForModel(model, variantKey || null, configurationKey || null, database)
    : PartCatalogResolver.getSectionsForModel(model, null, null, database);
  if (sections.length === 0 && variantKey && !configurationKey) {
    sections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
  }
  if (sections.length === 0 && !variantKey && !configurationKey) {
    const configs = PartCatalogResolver.getConfigurationsForModel(model, database);
    if (configs.length > 0 && configs[0].configuration_key) {
      sections = PartCatalogResolver.getSectionsForModel(model, null, configs[0].configuration_key, database);
    }
  }
  return sections;
}

function modelPartsCount(model, database) {
  const sections = resolveGermanSectionsForModel(model, database);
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
function buildGermanSpecRows(model, database, precomputedPublicFields = null) {
  const rows = [];
  const slug = getSafeModelSlug(model) || model.slug || model.model_name;
  const publicMap = (precomputedPublicFields && Object.keys(precomputedPublicFields).length > 0)
    ? precomputedPublicFields
    : buildPublicEvidenceFields(slug, database);
  const factMap = buildPublicEvidenceFieldMap(slug, database);
  const isPetrol = isPetrolModel(model);
  const isBattery = isBatteryModel(model);
  const categorySlug = getSafeCategorySlug(model);
  const isChainsaw = categorySlug === 'kettingzagen' || categorySlug === 'accu-kettingzagen';

  const add = (field, labelKey, formatter, coreFallback = null) => {
    const state = publicMap[field] || getPublicTechnicalDisplayState(slug, field, database);
    if (state?.single_value_eligible) {
      const value = formatter
        ? formatter(state.value, state.unit)
        : (state.unit ? `${state.value} ${state.unit}` : String(state.value));
      if (value !== null && value !== undefined && value !== '') {
        rows.push({ label: t(labelKey), value: String(value), state });
        return;
      }
    }
    const preferredFact = getSingleValuePublicFact(factMap[field] || []) || getPreferredPublicFact(factMap[field] || []);
    if (preferredFact && preferredFact.public_evidence_status !== 'OFFICIAL_CONFLICTED' && preferredFact.normalized_value != null) {
      const value = formatter
        ? formatter(preferredFact.normalized_value, preferredFact.normalized_unit)
        : (preferredFact.normalized_unit ? `${preferredFact.normalized_value} ${preferredFact.normalized_unit}` : String(preferredFact.normalized_value));
      if (value !== null && value !== undefined && value !== '') {
        rows.push({
          label: t(labelKey),
          value: String(value),
          state: {
            evidence_status: preferredFact.public_evidence_status,
            sourceDocumentTitle: preferredFact.source_document_title || preferredFact.source_title || null
          }
        });
        return;
      }
    }
    if (coreFallback && state?.evidence_status !== 'OFFICIAL_CONFLICTED') {
      rows.push({ label: t(labelKey), value: String(coreFallback), state: null });
    }
  };

  add('power_kw', 'model.power', (value) => `${value} kW`, t('model.undocumented'));
  if (!isBattery) add('displacement_cc', 'model.displacement', (value) => `${value} cm³`, t('model.undocumented'));
  add('weight_kg', 'model.weight', (value) => `${value} kg`, t('model.undocumented'));
  if (!isBattery) {
    add('bore_mm', 'model.bore', (value, unit) => `${value} ${unit || 'mm'}`);
    add('stroke_mm', 'model.stroke', (value, unit) => `${value} ${unit || 'mm'}`);
    add('idle_speed_rpm', 'model.idleSpeed', (value, unit) => `${value} ${unit || 'U/min'}`);
    add('max_speed_rpm', 'model.maxSpeed', (value, unit) => `${value} ${unit || 'U/min'}`);
    add('clutch_speed_rpm', 'model.clutchSpeed', (value, unit) => `${value} ${unit || 'U/min'}`);
  }
  add('spark_plug', 'model.sparkPlug');
  add('electrode_gap_mm', 'model.electrodeGap', (value, unit) => `${value} ${unit || 'mm'}`);
  if (isPetrol) {
    add('ignition_air_gap_mm', 'model.ignitionGap');
    add('carburetor_type', 'model.carburetorType');
    add('carb_h_setting', 'model.carbH');
    add('carb_l_setting', 'model.carbL');
    add('carb_la_setting', 'model.carbLA');
    add('fuel_tank_l', 'model.fuelTank', (value, unit) => `${value} ${unit || 'l'}`);
    add('fuel_tank_ml', 'model.fuelTank', (value) => `${value} ml`);
    add('oil_mix_ratio', 'model.oilMix');
    add('starter_rope_spec', 'model.starterRope');
  }
  if (isChainsaw) {
    add('oil_tank_l', 'model.oilTank', (value, unit) => `${value} ${unit || 'l'}`);
    add('oil_tank_ml', 'model.oilTank', (value) => `${value} ml`);
    add('oil_pump_feed_rate', 'model.oilPump');
    add('chain_pitch', 'model.chainPitch');
    add('chain_gauge_mm', 'model.chainGauge', (value, unit) => `${value} ${unit || 'mm'}`);
  }
  add('drive_source', 'model.driveSource', (value) => formatOfficialManualFieldValue('drive_source', value, 'de'));
  add('drive_mechanism', 'model.driveMechanism', (value) => formatOfficialManualFieldValue('drive_mechanism', value, 'de'));
  add('engine_type', 'model.engineType', (value) => formatOfficialManualFieldValue('engine_type', value, 'de'));
  if (isPetrol) {
    add('engine_configuration', 'model.engineConfiguration', (value) => formatOfficialManualFieldValue('engine_configuration', value, 'de'));
    add('fuel_min_octane_ron', 'model.fuelMinOctane', (value) => formatOfficialManualFieldValue('fuel_min_octane_ron', value, 'de'));
    add('fuel_max_ethanol_percent', 'model.fuelMaxEthanol', (value) => formatOfficialManualFieldValue('fuel_max_ethanol_percent', value, 'de'));
  }
  if (isChainsaw) add('guide_bar_lengths_cm', 'model.guideBarLengths', (value) => formatOfficialManualFieldValue('guide_bar_lengths_cm', value, 'de'));
  if (categorySlug === 'heggenscharen' || categorySlug === 'heggensnoeiers' || String(model.category || '').toLowerCase().includes('hegg')) {
    add('blade_length_mm', 'model.bladeLength', (value) => formatOfficialManualFieldValue('blade_length_mm', value, 'de'));
  }
  if (categorySlug === 'bladblazers' || categorySlug === 'nevelspuiten') {
    add('air_velocity_m_s', 'model.airVelocity', (value) => formatOfficialManualFieldValue('air_velocity_m_s', value, 'de'));
    add('air_flow_m3_h', 'model.airFlow', (value) => formatOfficialManualFieldValue('air_flow_m3_h', value, 'de'));
  }
  if (isBattery) add('battery_system', 'model.batterySystem');
  if (isBattery || !isPetrol) add('voltage_v', 'model.voltage', (value, unit) => `${value} ${unit || 'V'}`);
  if (categorySlug === 'bladblazers' || categorySlug === 'nevelspuiten') {
    add('blowing_force_n', 'model.blowingForce', (value, unit) => `${value} ${unit || 'N'}`);
  }
  if (isPetrol) {
    add('torque_flywheel_nm', 'model.torqueFlywheel', (value) => `${value} Nm`);
    add('torque_clutch_nm', 'model.torqueClutch', (value) => `${value} Nm`);
    add('torque_cylinder_nm', 'model.torqueCylinder', (value) => `${value} Nm`);
  }

  const fuelLabel = getDeFuelTypeLabel(model.fuel_type);
  if (fuelLabel && model.fuel_type) {
    rows.push({ label: t('model.fuel'), value: fuelLabel });
  }

  return rows;
}

function renderSpecCards(rows, { manualsHref = '', modelName = '' } = {}) {
  if (rows.length === 0) {
    return `<p class="text-xs text-gray-400">${escapeHtml(t('model.noSpecs'))}</p>`;
  }
  const carburetorLabel = String(t('model.carburetorType') || '').trim().toLowerCase();
  return `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">${rows.map(row => {
    const metaParts = [
      row.state?.sourceDocumentTitle,
      row.state?.sourceDocumentId,
      row.state?.sourcePages && row.state.sourcePages.length > 1
        ? `S. ${row.state.sourcePages[0]}–${row.state.sourcePages[row.state.sourcePages.length - 1]}`
        : (row.state?.sourcePage ? `S. ${row.state.sourcePage}` : null),
      row.state?.sourceRevision ? `Rev. ${row.state.sourceRevision}` : null,
      row.state?.sourceLanguage ? `Sprache ${String(row.state.sourceLanguage).toUpperCase()}` : null
    ].filter(Boolean);
    const metaText = `${row.state?.evidence_status ? `${getDePublicStatusLabel(row.state.evidence_status)} · ` : ''}${metaParts.join(' · ')}`;
    const isOfficialSource = row.state?.evidence_status === 'OFFICIAL_DOCUMENTED' || row.state?.evidence_status === 'CANONICAL_VERIFIED';
    const metaHtml = metaParts.length > 0
      ? (manualsHref && isOfficialSource
        ? `<p class="text-3xs text-gray-400 pt-1 border-t border-gray-800/70"><a href="${escapeHtml(manualsHref)}" class="text-orange-300/90 hover:text-orange-200 underline inline-flex items-center gap-1" data-de-spec-source-link="true">${escapeHtml(metaText)} ↓</a></p>`
        : `<p class="text-3xs text-gray-400 pt-1 border-t border-gray-800/70">${escapeHtml(metaText)}</p>`)
      : '';
    // UX-1: a carburetor manufacturer (for example Walbro) becomes an interactive
    // route to the matching carburetor parts. No value is invented.
    const isCarburetorRow = carburetorLabel && String(row.label || '').trim().toLowerCase().includes(carburetorLabel);
    const partsActionHtml = isCarburetorRow && modelName && row.value
      ? `<a href="/de/ersatzteile/?q=${encodeURIComponent(`${modelName} ${row.value}`)}" class="inline-flex min-h-[36px] items-center text-2xs font-bold text-orange-300 hover:text-orange-200 underline" data-de-spec-parts-link="vergaser">Passende Vergaserteile ansehen →</a>`
      : '';
    return `
    <div class="bg-gray-900/60 p-4 rounded-xl border border-gray-800 space-y-1">
      <span class="text-gray-400 block">${escapeHtml(row.label)}:</span>
      <span class="text-sm font-bold text-white">${escapeHtml(row.value)}</span>
      ${partsActionHtml}
      ${metaHtml}
    </div>`;
  }).join('')}</div>`;
}

function renderGermanConflictCards(model, publicFields = {}) {
  const conflictSpecs = [
    ['displacement_cc', t('model.displacement')],
    ['power_kw', t('model.power')],
    ['weight_kg', t('model.weight')],
    ['bore_mm', t('model.bore')],
    ['stroke_mm', t('model.stroke')],
    ['spark_plug', t('model.sparkPlug')],
    ['electrode_gap_mm', t('model.electrodeGap')]
  ].filter(([key]) => publicFields[key]?.evidence_status === 'OFFICIAL_CONFLICTED' && Array.isArray(publicFields[key]?.values) && publicFields[key].values.length > 0);

  if (conflictSpecs.length === 0) return '';
  return `<div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
    ${conflictSpecs.map(([key, label]) => {
      const pf = publicFields[key];
      return `<div class="bg-amber-500/10 p-4 rounded-xl border border-amber-500/30 space-y-2">
        <div>
          <span class="text-gray-400 block">${escapeHtml(label)}:</span>
          <span class="text-sm font-bold text-amber-300">${escapeHtml(t('model.sourceConflict'))}</span>
        </div>
        <div class="space-y-1.5">
          ${pf.values.map((entry) => `<div class="rounded-lg border border-gray-800 bg-gray-950/70 p-2.5">
            <span class="block font-semibold text-white">${escapeHtml(entry.sourceLabel || t('common.sourceLabel'))}</span>
            <span class="block text-orange-300">${escapeHtml(`${entry.value}${entry.unit ? ` ${entry.unit}` : ''}`)}</span>
          </div>`).join('')}
        </div>
        <p class="text-2xs text-gray-400">${escapeHtml(t('model.sourceConflictNote'))}</p>
      </div>`;
    }).join('')}
  </div>`;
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
        <a href="/de/stoerungen/" class="px-4 py-2.5 rounded-xl bg-gray-900 hover:bg-gray-800 border border-orange-500/40 text-orange-300 text-sm font-bold transition" data-de-home-repair-link="true">🩺 ${escapeHtml(t('home.repairCta'))}</a>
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

    <section class="space-y-3">
      <h2 class="text-xl font-bold text-white">${escapeHtml(t('common.models'))}</h2>
      <p class="text-2xs text-gray-400">Modellliste je Kategorie aufklappen. Alle Modelle und Ersatzteilseiten bleiben direkt verlinkt.</p>
      ${groups.map(([category, categoryModels]) => `
        <details class="bg-gray-900/50 border border-gray-800 rounded-2xl px-3">
          <summary class="cursor-pointer py-3 min-h-[44px] text-sm font-bold text-orange-400">
            ${escapeHtml(getDeCategoryLabel(category))} <span class="text-2xs font-mono text-gray-400">(${categoryModels.length} Modelle)</span>
          </summary>
          <ul class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs pb-3">
            ${categoryModels.map((model) => {
              const slug = getSafeModelSlug(model);
              const entry = partsBySlug.get(slug);
              // DE-8: the parts page is one click away from the homepage. Before
              // this link the only inbound link to a German parts page was its
              // own model page, which left 36 pages two hops from the homepage.
              const dePartsPath = getDeModelPartsPath(model);
              const hasCatalogParts = (entry && entry.parts > 0) || PartCatalogResolver.hasPartsForModel(model, database);
              const partsLabel = entry && entry.parts > 0
                ? `${entry.parts} ${escapeHtml(t('common.parts'))}`
                : (hasCatalogParts ? escapeHtml(t('common.parts')) : '');
              const partsHtml = dePartsPath && hasCatalogParts
                ? `<a href="${escapeHtml(dePartsPath)}" class="text-2xs text-orange-400 hover:text-orange-300 hover:underline whitespace-nowrap">${partsLabel} →</a>`
                : `<span class="text-2xs text-gray-400">${partsLabel}</span>`;
              return `<li class="bg-gray-900 border border-gray-800 rounded-xl p-3 flex items-center justify-between gap-2">
                <a href="${escapeHtml(getDeModelPath(model) || SEARCH_PATH)}" class="text-white font-bold hover:text-orange-400 hover:underline">STIHL ${escapeHtml(model.model_name)}</a>
                ${partsHtml}
              </li>`;
            }).join('')}
          </ul>
        </details>`).join('')}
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
/**
 * Normalises a German model query so "MS260", "ms 260" and "MS 260" match
 * the same documented model, while variant suffixes stay visible as variants.
 * @param {string} value
 * @returns {string}
 */
function normalizeGermanModelQuery(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/^\s*stihl[\s_-]+/i, '')
    .replace(/[^a-z0-9]+/g, '');
}

export function renderGermanModelSearchPage(database = {}, { query = '', category = '' } = {}) {
  const published = getDePublishedModels(database);
  const stats = collectGermanPilotStats(database);
  const partsBySlug = new Map(stats.partsByModel.map(entry => [entry.slug, entry]));
  const rawQuery = String(query || '').trim();
  const normalizedQuery = normalizeGermanModelQuery(rawQuery);
  const normalizedCategory = String(category || '').trim().toLowerCase();
  const categories = [...new Set(published.map(model => getSafeCategorySlug(model)).filter(Boolean))].sort();

  const categoryMatches = (model) => {
    const modelCategory = getSafeCategorySlug(model);
    return !normalizedCategory || modelCategory === normalizedCategory;
  };
  const modelHaystack = (model) => {
    const modelCategory = getSafeCategorySlug(model);
    return normalizeGermanModelQuery([
      String(model.model_name || ''),
      String(getSafeModelSlug(model) || ''),
      String(getDeCategoryLabel(modelCategory) || ''),
      String(getDeModelCategoryLabel(model) || ''),
      String(model.series_code || '')
    ].join(' '));
  };

  let filtered = published.filter((model) => {
    if (!categoryMatches(model)) return false;
    if (!normalizedQuery) return true;
    return modelHaystack(model).includes(normalizedQuery);
  });

  // A variant such as "MS 260 C" or "MS 260/C" without its own documented
  // model entry may point to the documented base model. The UI says explicitly
  // that the variant itself is not confirmed; no verification status is raised.
  let variantFallback = false;
  let variantBaseQuery = '';
  if (rawQuery && normalizedQuery && filtered.length === 0) {
    const baseCandidate = normalizedQuery.replace(/[a-z]+$/, '');
    if (baseCandidate && baseCandidate !== normalizedQuery && baseCandidate.length >= 2) {
      const baseMatches = published.filter((model) => {
        if (!categoryMatches(model)) return false;
        const nameNorm = normalizeGermanModelQuery(model.model_name);
        const slugNorm = normalizeGermanModelQuery(getSafeModelSlug(model));
        return nameNorm === baseCandidate || slugNorm === baseCandidate;
      });
      if (baseMatches.length > 0) {
        filtered = baseMatches;
        variantFallback = true;
        variantBaseQuery = baseCandidate;
      }
    }
  }

  const outsidePilot = rawQuery
    ? (database.models || []).find((model) => {
      if (isDePublishedModel(model)) return false;
      const name = normalizeGermanModelQuery(model.model_name);
      const slug = normalizeGermanModelQuery(getSafeModelSlug(model));
      return name === normalizedQuery || slug === normalizedQuery;
    }) || null
    : null;

  const searchForm = `
    <form action="${SEARCH_PATH}" method="get" class="bg-gray-900 border border-gray-800 rounded-2xl p-4 sm:p-5 space-y-3" role="search">
      <div class="grid grid-cols-1 sm:grid-cols-[1fr_220px_auto] gap-2 items-end">
        <label class="space-y-1 block">
          <span class="text-2xs text-gray-400 block">${escapeHtml(t('search.label'))}</span>
          <input type="search" name="q" value="${escapeHtml(rawQuery)}" placeholder="${escapeHtml(t('search.placeholder'))}" class="w-full px-3 py-2.5 rounded-xl bg-gray-950 border border-gray-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/70" autocomplete="off">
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

  const variantNoticeHtml = variantFallback
    ? `<div class="bg-amber-950/30 border border-amber-500/40 rounded-2xl p-4 text-xs text-amber-100 space-y-1" data-de-variant-fallback="true" data-de-variant-base="${escapeHtml(variantBaseQuery)}">
        <p class="font-bold text-amber-200">${escapeHtml(t('search.variantFallbackTitle'))}</p>
        <p class="leading-relaxed">${escapeHtml(t('search.variantFallbackBody', { query: rawQuery }))}</p>
      </div>`
    : '';

  const resultsHtml = filtered.length > 0
    ? `<div class="space-y-2">
        <p class="text-xs text-gray-400" data-de-search-count="${filtered.length}">${escapeHtml(t('search.results', { count: filtered.length }))}</p>
        <ul class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          ${filtered.map((model) => {
            const slug = getSafeModelSlug(model);
            const entry = partsBySlug.get(slug);
            const modelPath = getDeModelPath(model);
            const partsPath = getDeModelPartsPath(model);
            return `<li class="de-model-card bg-gray-900 border border-gray-800 rounded-xl p-3 space-y-1.5" data-de-model-card="${escapeHtml(slug)}">
              <a href="${escapeHtml(modelPath)}" class="de-model-card-primary" data-de-model-primary-link="true" aria-label="STIHL ${escapeHtml(model.model_name)}: Modellseite öffnen">
                <span class="min-w-0">
                  <span class="de-model-card-title block text-white font-bold">STIHL ${escapeHtml(model.model_name)}</span>
                  <span class="block text-2xs text-gray-400">${escapeHtml(getDeModelCategoryLabel(model) || '')}${model.series_code ? ` · ${escapeHtml(t('model.seriesCode'))} ${escapeHtml(model.series_code)}` : ''}</span>
                </span>
                <span class="text-2xs text-orange-400 font-bold whitespace-nowrap pt-0.5">Details →</span>
              </a>
              ${entry ? `<p class="text-2xs text-gray-500 px-1">${escapeHtml(t('model.partsCount', { count: entry.parts, sections: entry.sections }))}</p>` : ''}
              <div class="flex flex-wrap items-center gap-1 pt-1 border-t border-gray-800/70">
                <a href="${escapeHtml(partsPath)}" class="de-model-card-secondary text-2xs font-semibold text-orange-300" data-de-model-parts-link="true">${escapeHtml(t('model.partsCta'))} →</a>
                <a href="/de/stoerungen/?modell=${escapeHtml(slug)}" class="de-model-card-secondary text-2xs font-medium text-gray-200" data-de-model-repair-link="true">Störungshilfe →</a>
              </div>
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
      <div class="flex flex-wrap items-center gap-3 text-2xs">
        <span class="text-gray-400">${escapeHtml(t('search.availableCount', { count: published.length }))}</span>
        <a href="/de/stoerungen/" class="text-orange-300 font-bold hover:underline" data-de-search-repair-link="true">🩺 ${escapeHtml(t('home.repairCta'))} →</a>
      </div>
      ${rawQuery ? `<p class="text-2xs text-gray-500 flex flex-wrap items-center gap-2">
        <span>${escapeHtml(t('search.queryFor', { query: rawQuery }))}</span>
        <a href="${SEARCH_PATH}" class="text-orange-400 hover:underline font-semibold inline-flex min-h-[44px] items-center" data-de-search-reset="true">${escapeHtml(t('search.clearQuery'))} →</a>
      </p>` : ''}
    </section>

    ${searchForm}
    ${variantNoticeHtml}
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
  const instructionVideo = getInstructionVideoForModel(slug, { topic: 'serial-number' });
  const instructionVideoSectionHtml = instructionVideo
    ? `<section data-instruction-video-section="model" aria-label="Instructievideo Seriennummer" class="max-w-3xl">
        ${renderInstructionVideoTriggerHtml({ video: instructionVideo.key, locale: 'de-DE', placement: 'model_page', variant: 'card', modelSlug: slug })}
      </section>`
    : '';
  // A page speaks about its own machine: HT 70 is a Hochentaster even though its
  // canonical route sits under /kettingzagen/.
  const categoryLabel = getDeModelCategoryLabel(model);
  const isPetrol = isPetrolModel(model);
  const isBattery = isBatteryModel(model);
  const isChainsaw = categorySlug === 'kettingzagen' || categorySlug === 'accu-kettingzagen';
  const chainInstructionVideo = isChainsawVideoModel(model) ? getInstructionVideo('chain-selection-stihl') : null;
  const startInstructionVideo = isPetrolChainsawForStartVideo(model) ? getInstructionVideo(INSTRUCTION_VIDEO_COLD_WARM_START_KEY) : null;
  const startInstructionVideoSectionHtml = startInstructionVideo
    ? `<section data-instruction-video-section="model_start_de" aria-label="Instructievideo Kalt- und Warmstart" class="max-w-3xl">
        ${renderInstructionVideoTriggerHtml({
          video: startInstructionVideo.key,
          locale: 'de-DE',
          placement: 'model_start',
          variant: 'inline',
          modelSlug: slug,
          followUpHref: `/de/ratgeber/stihl-motorsaege-springt-nicht-an/?modell=${encodeURIComponent(slug)}#diagnose`
        })}
      </section>`
    : '';

  const verification = getModelVerificationSummary(model);
  const resolvedFields = resolveTechnicalFields({
    model_slug: slug,
    model: model.model_name,
    baseModel: model.model_name,
    resolvedModel: model.model_name,
    identityStatus: 'MODEL_CONFIRMED',
    category: model.category
  }, database);
  const rawPublicFields = buildPublicEvidenceFields(slug, database);
  const publicFields = (resolvedFields?.publicEvidenceFields && Object.keys(resolvedFields.publicEvidenceFields).length > 0)
    ? resolvedFields.publicEvidenceFields
    : rawPublicFields;
  const publicSummary = resolvedFields?.publicSourceSummary || buildPublicSourceSummary(slug, database);

  const specs = buildGermanSpecRows(model, database, publicFields);
  const conflictHtml = renderGermanConflictCards(model, publicFields);
  const modelSections = partsPath ? resolveGermanSectionsForModel(model, database) : [];
  const hasVerifiedDiagramPositions = modelSections.some((sec) => (sec.parts || []).some((part) => PartNormalizer.isMeaningfulDiagramPosition(part.diagram_position)));
  const counts = modelPartsCount(model, database);
  // DE-18: the landing page of German organic traffic gets its own buy route.
  const buyDedupeRegistry = new Set();
  const buyable = collectGermanBuyableParts(model, database, MODEL_BUY_LIMIT, options.resolveOffers || resolveGermanOffers, buyDedupeRegistry);
  // UX-2C: interactive part-type finder on the machine page, before featured offers.
  const deVisualFinderParts = modelSections.flatMap((sec) => (sec.parts || []).map((part) => {
    const deName = part.part_name_de || PartNameNormalizer.normalizeGermanDisplayName(part.part_name_raw || part.part_name, part.part_number);
    return { ...part, part_name_de: deName, part_name: part.part_name, section_name: sec.section_name };
  }));
  const deVisualFinderHtml = partsPath && deVisualFinderParts.length > 0
    ? renderPartsVisualFinderHtml({
        modelName: model.model_name,
        modelSlug: slug,
        parts: deVisualFinderParts,
        locale: 'de-DE',
        excludeTypes: visualExcludeTypesForContext({ isBattery, categorySlug }),
        buyUrlForPart: (part) => `${partsPath}#diagram-part-${part.part_number}`,
        pageType: 'model_page'
      })
    : '';
  const related = getGermanRelatedModels(model, database);
  const productionPeriod = model.production_years
    || (model.production_start_year ? `${model.production_start_year} – ${model.production_end_year || 'heute'}` : null)
    || model.year_introduced
    || null;

  const repairIntel = resolvedFields?.repairIntelligence || {};
  const hasTorquesTable = Array.isArray(repairIntel.tightening_torques) && repairIntel.tightening_torques.length > 0;
  const hasWearLimits = Array.isArray(repairIntel.wear_limits) && repairIntel.wear_limits.length > 0;
  const hasSpecialTools = Array.isArray(repairIntel.special_tools) && repairIntel.special_tools.length > 0;
  const hasTimetables = Array.isArray(repairIntel.repair_timetables) && repairIntel.repair_timetables.length > 0;
  const hasServiceKits = Array.isArray(repairIntel.service_kits) && repairIntel.service_kits.length > 0;
  const hasMaint = Array.isArray(repairIntel.maintenance_intervals) && repairIntel.maintenance_intervals.length > 0;
  const hasTestPressures = Boolean(repairIntel.test_pressures && (repairIntel.test_pressures.crankcase_overpressure || repairIntel.test_pressures.crankcase_vacuum || repairIntel.test_pressures.carburetor_pressure));
  const hasBearingsSeals = Boolean(repairIntel.bearings_and_seals && (repairIntel.bearings_and_seals.oil_seals?.length || repairIntel.bearings_and_seals.crankshaft_bearings?.length));
  const hasValveClearance = Boolean(repairIntel.valve_clearance_mm);

  const deOfferLookup = (partNumber, partName) => {
    const multi = getPartAffiliateOffers(partNumber, partName, { market: 'DE' });
    const direct = Array.isArray(multi?.direct_offers) ? multi.direct_offers : [];
    const valid = direct.filter(offer => validateMarketAffiliateUrl(offer.url, 'DE').valid);
    return sortOffersForMarket(partitionOffersForMarket(valid, 'DE').direct_offers, 'DE');
  };

  const repairToParts = buildRepairToPartsLinks({
    slug,
    technicalSpecs: resolvedFields?.technicalSpecs,
    database,
    modelSections,
    offerLookup: deOfferLookup,
    locale: 'de-DE'
  });
  const serviceKitIntel = Array.isArray(repairToParts.service_kit_intelligence) ? repairToParts.service_kit_intelligence : [];
  const hasAnyServiceKits = hasServiceKits || serviceKitIntel.length > 0;
  const validPartsLinks = (repairToParts.links || []).map((linkItem) => ({
    ...linkItem,
    catalogVerified: Boolean(linkItem.corroborated_by_fitment || PartCatalogResolver.resolvePartNumber(linkItem.part_number, database))
  }));
  const hasPlugLink = validPartsLinks.some(linkItem => linkItem.group === 'ONDERHOUD_BOUGIE');
  const hasCarbLink = validPartsLinks.some(linkItem => linkItem.group === 'CARBURATEUR_REVISIE');
  const hasCylinderLink = validPartsLinks.some(linkItem => linkItem.group === 'CILINDER_ZUIGER');
  const hasAnyBuyLink = validPartsLinks.some(linkItem => linkItem.has_direct_offer) || serviceKitIntel.some(sk => sk.has_direct_offer);

  const renderDeRepairButtons = (offers = [], partNumber, sectionContext) => {
    if (!Array.isArray(offers) || offers.length === 0) return '';
    const consolidated = consolidateOffersForDisplay(offers, { locale: 'de-DE' });
    if (consolidated.direct_offers.length === 0) return '';
    // Pass the full direct list so renderMultiMarketplaceButtonsHtml can keep
    // the extra verified offers as compact alternatives (Phase 118).
    return renderMultiMarketplaceButtonsHtml(
      { direct_offers: offers, search_offers: [] },
      { locale: 'de-DE', partNumber, compact: true, sectionContext, modelContext: model.model_name, dedupeRegistry: buyDedupeRegistry, dedupeKey: partNumber }
    );
  };

  const symptomDiagnostics = buildRepairSymptomDiagnostics({
    model,
    technicalSpecs: resolvedFields?.technicalSpecs,
    repairIntelligence: repairIntel,
    repairToParts,
    locale: 'de-DE'
  });
  const hasSymptoms = symptomDiagnostics.symptoms.length > 0;

  const variantIntel = buildModelVariantIntelligence(model, getDeVariantsCatalog(), { locale: 'de-DE' });
  const nonBaseVariants = (variantIntel.variants || []).filter(variant => variant.features.length > 0 || variant.suffix);

  const provenance = model.provenance || {};
  const PLACEHOLDER_TITLES = new Set([
    'Legacy repository entry awaiting primary source review',
    'Primaire STIHL bron nog niet gekoppeld'
  ]);
  const rawSourceTitle = provenance.source_title || provenance.legacy_reference || null;
  const sourceTitle = (rawSourceTitle && !PLACEHOLDER_TITLES.has(rawSourceTitle))
    ? rawSourceTitle
    : ((publicSummary?.source_titles && publicSummary.source_titles[0]) || null);
  const sourceTypeLabel = getDeSourceTypeLabel(provenance.source_type || verification?.sourceType);
  const verificationStatusLabel = getDePublicStatusLabel(
    (publicSummary?.display_fact_count && (!provenance.verification_status || provenance.verification_status === 'PRIMARY_SOURCE_PENDING'))
      ? publicSummary.primaryStatus
      : (provenance.verification_status || model.data_status)
  );

  const manualLinksInfo = getOfficialManualLinksForModel(model, 'de');
  const hasOfficialManuals = Boolean(manualLinksInfo?.groups?.some((g) => (g.links || []).some((l) => l.link_status === 'OK')));
  const manualsHref = hasOfficialManuals ? '#officiele-stihl-handleidingen' : '';

  const breadcrumbItems = [
    { name: t('common.home'), path: HOME_PATH },
    { name: categoryLabel || t('common.models'), path: SEARCH_PATH },
    { name: `STIHL ${model.model_name}`, path }
  ];

  const repairFaqEntry = (hasSymptoms || hasAnyServiceKits || counts.parts > 0)
    ? {
        question: `Welche Wartungs- und Ersatzteilinfos liegen für das STIHL ${model.model_name} vor?`,
        answer: counts.parts > 0
          ? `Für das STIHL ${model.model_name} sind ${counts.parts} Ersatzteilnummern in ${counts.sections} Baugruppen${hasSymptoms ? ` sowie ${symptomDiagnostics.symptoms.length} symptombezogene Diagnosepfade` : ''} dokumentiert. Vor jeder Bestellung bitte Ausführung und Seriennummer am Typenschild prüfen.`
          : `Für das STIHL ${model.model_name} stehen belegte Werkstatt- und Wartungsdaten sowie eine modellbezogene Diagnosehilfe bereit. Vor Arbeiten oder Bestellungen stets Typenschild und Herstellerhinweise beachten.`
      }
    : null;

  const body = `
    <section class="space-y-3">
      ${renderGermanBreadcrumbs(breadcrumbItems)}
      <div class="flex flex-wrap items-center gap-2">
        <span class="text-2xs font-mono font-bold px-2.5 py-1 rounded-full bg-orange-500/20 text-orange-400 border border-orange-500/30">${escapeHtml(categoryLabel || '')}</span>
        ${model.series_code ? `<span class="text-2xs font-mono px-2.5 py-1 rounded-full bg-gray-800 text-gray-300 border border-gray-700">${escapeHtml(t('model.seriesCode'))} ${escapeHtml(model.series_code)}</span>` : ''}
        <a href="${SEARCH_PATH}" class="inline-flex min-h-[44px] items-center text-2xs text-orange-400 hover:underline font-semibold" data-de-back-to-search="true">← ${escapeHtml(t('search.backToResults'))}</a>
      </div>
      <h1 class="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">STIHL ${escapeHtml(model.model_name)}: ${escapeHtml(t('model.specs'))} &amp; ${escapeHtml(t('common.parts'))}</h1>
      <p class="text-sm text-gray-300 max-w-3xl leading-relaxed">${escapeHtml(t('model.lead'))}</p>
      ${slug === 'ms-200' ? `<p class="text-xs text-amber-200/90 bg-amber-950/25 border border-amber-500/30 rounded-xl p-3 max-w-3xl" data-de-disambiguation="ms-200">Ausführungsunterschied: Diese Seite behandelt die <strong>STIHL MS 200 mit klassischem Heckgriff</strong> (Baureihe 1129). Die Top-Handle-Baumpflegesäge finden Sie separat unter <a href="/de/kettingzagen/ms-200-t/" class="text-orange-300 font-bold underline">STIHL MS 200 T →</a></p>` : ''}
      ${slug === 'ms-200-t' ? `<p class="text-xs text-amber-200/90 bg-amber-950/25 border border-amber-500/30 rounded-xl p-3 max-w-3xl" data-de-disambiguation="ms-200-t">Ausführungsunterschied: Diese Seite behandelt die <strong>STIHL MS 200 T Top-Handle-Baumpflegesäge</strong> (Baureihe 1129). Die Heckgriff-Ausführung finden Sie unter <a href="/de/kettingzagen/ms-200/" class="text-orange-300 font-bold underline">STIHL MS 200 →</a> und den Nachfolger unter <a href="/de/kettingzagen/ms-201-t/" class="text-orange-300 font-bold underline">MS 201 TC-M →</a></p>` : ''}
      ${slug === 'ms-341' ? `<p class="text-xs text-amber-200/90 bg-amber-950/25 border border-amber-500/30 rounded-xl p-3 max-w-3xl" data-de-disambiguation="ms-341">Modellabgrenzung Baureihe 1135: Diese Seite führt ausschließlich die <strong>STIHL MS 341</strong> (59 cm³) mit eigenen Daten und Teilen, getrennt von der <a href="/de/kettingzagen/ms-361/" class="text-orange-300 font-bold underline">STIHL MS 361 →</a></p>` : ''}
      ${slug === 'she-71' ? `<p class="text-xs text-amber-200/90 bg-amber-950/25 border border-amber-500/30 rounded-xl p-3 max-w-3xl" data-de-disambiguation="she-71">Ausführungsunterschied: Der <strong>STIHL SHE 71</strong> ist ein Elektro-Saughäcksler &amp; Laubsauger (1,1 kW · 230 V), separat geführt neben dem reinen Blasgerät <a href="/de/bladblazers/bge-71/" class="text-orange-300 font-bold underline">STIHL BGE 71 →</a></p>` : ''}
    </section>

    <section class="bg-gray-900 border border-orange-500/30 rounded-2xl p-4 sm:p-5 space-y-3" data-de-model-commercial-actions="true">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-base sm:text-lg font-bold text-white">🔧 Ersatzteile suchen für STIHL ${escapeHtml(model.model_name)}</h2>
        ${counts.parts > 0 ? `<span class="text-2xs font-mono text-orange-400 bg-orange-500/10 border border-orange-500/30 rounded px-2 py-0.5">${counts.parts} Teile</span>` : ''}
      </div>
      <form action="/de/ersatzteile/" method="GET" role="search" class="flex flex-col sm:flex-row gap-2" data-de-model-parts-search-form="true" onsubmit="window.trackStihlEvent?.('parts_search', {model_slug: '${escapeHtml(slug)}', placement: 'model_page_search', page_type: 'model'});">
        <label for="de-model-page-parts-q" class="sr-only">Ersatzteil suchen für STIHL ${escapeHtml(model.model_name)}</label>
        <input id="de-model-page-parts-q" name="q" type="search" value="${escapeHtml(model.model_name)} " placeholder="z. B. ${escapeHtml(model.model_name)} Vergaser oder 1123 160 2050" class="flex-1 min-h-[44px] px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/70" autocomplete="off" enterkeyhint="search">
        <button type="submit" class="min-h-[44px] px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold">Ersatzteil suchen</button>
      </form>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
        <a href="${escapeHtml(partsPath || `/de/ersatzteile/?q=${encodeURIComponent(`${model.model_name} Ersatzteile`)}`)}" class="inline-flex min-h-[44px] items-center justify-between gap-2 px-3 py-2 rounded-xl bg-gray-950 border border-gray-800 hover:border-orange-500/60 text-gray-100 font-semibold" data-de-model-action="parts-groups"><span>📦 Baugruppen ansehen</span><span aria-hidden="true">→</span></a>
        <a href="${escapeHtml(hasVerifiedDiagramPositions && partsPath ? `${partsPath}?diagram=0#diagram-viewer` : `/de/ersatzteile/?q=${encodeURIComponent(`${model.model_name} Ersatzteile`)}`)}" class="inline-flex min-h-[44px] items-center justify-between gap-2 px-3 py-2 rounded-xl bg-gray-950 border border-gray-800 hover:border-orange-500/60 text-gray-100 font-semibold" data-de-model-action="parts-diagram"><span>🧭 Positionendiagramm ansehen</span><span aria-hidden="true">→</span></a>
        <a href="/de/ersatzteile/?q=${encodeURIComponent(`${model.model_name} Wartung`)}" class="inline-flex min-h-[44px] items-center justify-between gap-2 px-3 py-2 rounded-xl bg-gray-950 border border-gray-800 hover:border-orange-500/60 text-gray-100 font-semibold" data-de-model-action="maintenance-parts"><span>🛠️ Wartungsteile</span><span aria-hidden="true">→</span></a>
        <a href="${hasAnyServiceKits ? '#service-kit-intelligence' : `/de/ersatzteile/?q=${encodeURIComponent(`${model.model_name} Service Kit`)}`}" class="inline-flex min-h-[44px] items-center justify-between gap-2 px-3 py-2 rounded-xl bg-gray-950 border border-gray-800 hover:border-orange-500/60 text-gray-100 font-semibold" data-de-model-action="service-kits"><span>🧰 Servicekits ansehen</span><span aria-hidden="true">→</span></a>
      </div>
    </section>

    ${deVisualFinderHtml}

    ${buyable.length > 0 ? `
    <section class="bg-gray-900 border border-orange-500/30 rounded-2xl p-5 space-y-3" data-de-model-buyable="${buyable.length}">
      <h2 class="text-lg font-bold text-white">${escapeHtml(t('model.buyTitle'))}</h2>
      <p class="text-xs text-gray-300 leading-relaxed">${escapeHtml(t('model.buyLead', { count: buyable.length }))}</p>
      <ul class="space-y-2">
        ${buyable.map(({ partNumber, partLabel, html, originBadge }) => `<li class="bg-gray-950/70 border border-gray-800 rounded-xl p-3 space-y-2" data-de-buyable-part="${escapeHtml(partNumber)}">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="flex flex-wrap items-baseline gap-2">
              <a href="${escapeHtml(getDePartPath(partNumber))}" class="font-mono text-sm font-bold text-white hover:text-orange-400 hover:underline">${escapeHtml(partNumber)}</a>
              <span class="text-2xs text-gray-300">${escapeHtml(partLabel || '')}</span>
            </div>
            ${originBadge ? `<span class="inline-flex items-center px-2 py-0.5 rounded border text-3xs font-bold ${originBadge.cssClass}">${escapeHtml(originBadge.label)}</span>` : ''}
          </div>
          ${html}
        </li>`).join('')}
      </ul>
      ${partsPath ? `<a href="${escapeHtml(partsPath)}" class="inline-flex px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold transition" data-de-buyable-all="${counts.parts}">${escapeHtml(t('model.buyAll', { count: counts.parts }))} →</a>` : ''}
    </section>` : ''}

    <section id="technische-daten" class="space-y-3" data-de-model-specs="${specs.length}">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-2">
        <h2 class="text-xl font-bold text-white">${escapeHtml(t('model.specs'))}</h2>
        <span class="text-2xs text-gray-400">${escapeHtml(publicSummary?.display_fact_count > 0 ? getDePublicStatusLabel(publicSummary.primaryStatus) : getDeEvidenceStatusLabel(model.data_status))}</span>
      </div>
      ${(publicSummary?.primaryStatus === 'INDEPENDENT_HISTORICAL_ARCHIVE' || publicSummary?.primaryStatus === 'RELIABLE_SECONDARY_SOURCE' || publicSummary?.primaryStatus === 'COMMERCIAL_SUPPLIER') ? `
        <div class="bg-amber-950/30 border border-amber-500/40 rounded-xl p-3 text-xs text-amber-100">
          <strong class="text-amber-300">${escapeHtml(t('model.sourceSecondaryBanner'))}:</strong>
          Die dargestellten Daten stammen aus einem unabhängigen historischen Archiv oder einer technischen Sekundärquelle${publicSummary?.source_titles?.length ? ` (${escapeHtml(publicSummary.source_titles[0])})` : ''}, nicht aus offiziellen STIHL-Herstellerunterlagen.
        </div>
      ` : (publicSummary?.primaryStatus === 'OFFICIAL_THIRD_PARTY_HOSTED_MANUAL' ? `
        <div class="bg-cyan-950/30 border border-cyan-500/40 rounded-xl p-3 text-xs text-cyan-100">
          <strong class="text-cyan-300">${escapeHtml(t('model.sourceThirdPartyOfficial'))}:</strong>
          Diese Spezifikationen stammen aus einer ursprünglichen STIHL-Herstellerpublikation${publicSummary?.source_document_id ? ` (${escapeHtml(publicSummary.source_document_id)})` : ''} über ein externes Dokumentenarchiv.
        </div>
      ` : '')}
      ${resolvedFields?.revisionAmbiguity ? `
        <div class="bg-amber-950/30 border border-amber-500/40 rounded-xl p-4 space-y-2 text-xs text-amber-100">
          <div class="font-bold text-amber-300">Mehrere Motorrevisionen für STIHL ${escapeHtml(model.model_name)} dokumentiert</div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
            ${(resolvedFields.revisionAmbiguity.options || []).map((opt) => `
              <div class="rounded-lg border border-amber-500/20 bg-gray-950/80 p-3 space-y-1">
                <div class="font-bold text-white">${escapeHtml(opt.label)}</div>
                <div class="text-2xs text-gray-300">${escapeHtml(opt.description || '')}</div>
                <div class="text-2xs font-mono text-amber-300">${escapeHtml(opt.sourceDocumentId || '')}</div>
              </div>
            `).join('')}
          </div>
        </div>
      ` : ''}
      ${conflictHtml}
      ${renderSpecCards(specs, { manualsHref, modelName: model.model_name })}
      <p class="text-2xs text-gray-500 leading-relaxed">${escapeHtml(t('model.specsSourceNote'))}</p>
      ${productionPeriod ? `<p class="text-xs text-gray-400">${escapeHtml(t('model.productionPeriod'))}: <span class="text-gray-200 font-semibold">${escapeHtml(productionPeriod)}</span></p>` : ''}
    </section>

    ${renderOfficialManualsSection({ model, database, locale: 'de' })}

    ${renderMaintenancePartsSection({ model, database, locale: 'de-DE', mode: 'model_page', buyDedupeRegistry })}

    ${(hasTorquesTable || hasWearLimits || hasSpecialTools || hasTimetables || hasAnyServiceKits || hasMaint || hasTestPressures || hasBearingsSeals || hasValveClearance || validPartsLinks.length > 0 || hasSymptoms) ? `
    <section id="reparatur-daten" class="space-y-3" data-repair-intelligence="wave4">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-2">
        <h2 class="text-xl font-bold text-white">${escapeHtml(t('model.repairTitle'))}</h2>
      </div>
      ${(hasSymptoms || hasAnyServiceKits || hasPlugLink || hasCarbLink || hasCylinderLink || hasAnyBuyLink) ? `
      <nav class="flex flex-wrap items-center gap-2 text-2xs" aria-label="Schnellnavigation Reparatur und Teile" data-repair-contextual-ctas="wave6">
        ${hasSymptoms ? `<a href="#repair-symptom-intelligence" class="px-3 py-1.5 rounded-lg bg-orange-600/20 border border-orange-500/40 text-orange-300 hover:bg-orange-600/30 font-semibold transition">Störungshilfe &amp; Ursachen ↓</a>` : ''}
        <a href="/de/stoerungen/?modell=${escapeHtml(slug)}" class="px-3 py-1.5 rounded-lg bg-gray-900 border border-orange-500/40 text-orange-300 hover:bg-orange-600/20 font-semibold transition" data-de-model-repair-finder="${escapeHtml(slug)}">Störungssuche (${escapeHtml(model.model_name)}) →</a>
        ${getRepairAuthorityEntriesForModel(slug).map((entry) => `<a href="${escapeHtml(entry.dePath)}" class="px-3 py-1.5 rounded-lg bg-orange-600/15 border border-orange-500/40 text-orange-300 hover:bg-orange-600/25 font-semibold transition" data-de-model-repair-authority="${escapeHtml(entry.id)}">${escapeHtml(entry.deH1.split(' — ')[0])} →</a>`).join('')}
        ${hasAnyServiceKits ? `<a href="#service-kit-intelligence" class="px-3 py-1.5 rounded-lg bg-gray-900 border border-gray-700 text-gray-200 hover:border-orange-500/50 font-semibold transition">Wartungsset ansehen ↓</a>` : ''}
        ${hasPlugLink ? `<a href="#reparatie-kop-bougie" class="px-3 py-1.5 rounded-lg bg-gray-900 border border-gray-700 text-gray-200 hover:border-orange-500/50 font-semibold transition">Passende Zündkerze ↓</a>` : ''}
        ${hasCarbLink ? `<a href="#reparatie-kop-carburateur" class="px-3 py-1.5 rounded-lg bg-gray-900 border border-gray-700 text-gray-200 hover:border-orange-500/50 font-semibold transition">Vergaserteile ↓</a>` : ''}
        ${hasCylinderLink ? `<a href="#reparatie-kop-cilinder" class="px-3 py-1.5 rounded-lg bg-gray-900 border border-gray-700 text-gray-200 hover:border-orange-500/50 font-semibold transition">Zylinder &amp; Kolben ↓</a>` : ''}
        ${hasAnyBuyLink ? `<a href="#reparatie-koppelingen" class="px-3 py-1.5 rounded-lg bg-emerald-600/15 border border-emerald-500/35 text-emerald-300 hover:bg-emerald-600/25 font-semibold transition">Kaufoptionen ansehen ↓</a>` : ''}
      </nav>` : ''}

      ${hasSymptoms ? renderRepairSymptomSectionHtml({
        diagnostics: symptomDiagnostics,
        locale: 'de-DE',
        modelName: model.model_name,
        renderMarketplaceButtons: (offers, ctx) => {
          const valid = (offers || []).filter(o => o && o.url && validateMarketAffiliateUrl(o.url, 'DE').valid);
          const direct = sortOffersForMarket(partitionOffersForMarket(valid, 'DE').direct_offers, 'DE');
          if (!direct.length) return '';
          return renderMultiMarketplaceButtonsHtml({ direct_offers: direct, search_offers: [] }, {
            ...ctx,
            dedupeRegistry: buyDedupeRegistry,
            dedupeKey: ctx.partNumber || ''
          });
        }
      }) : ''}

      ${(hasTorquesTable || hasTestPressures || hasBearingsSeals || hasWearLimits || hasSpecialTools || hasTimetables || hasValveClearance) ? `
      <details open class="bg-gray-900/60 border border-gray-800 rounded-xl p-4 space-y-3 text-xs" data-repair-manual-specs="wave5">
        <summary class="cursor-pointer font-bold text-white flex items-center justify-between gap-2 select-none">
          <span>🔧 Werkstatthandbuch: Drehmomente, Prüfdruck, Lager &amp; Verschleißmaße</span>
          <span class="text-2xs font-mono text-gray-400">${[hasTorquesTable ? `${repairIntel.tightening_torques.length} Anziehdrehmomente` : null, hasWearLimits ? `${repairIntel.wear_limits.length} Verschleißmaße` : null, hasSpecialTools ? `${repairIntel.special_tools.length} Spezialwerkzeuge` : null].filter(Boolean).join(' · ') || 'Details'}</span>
        </summary>
        <div class="space-y-3 pt-2 border-t border-gray-800/80">
          ${hasValveClearance ? `<div class="bg-gray-950/80 border border-gray-800 rounded-lg p-3"><span class="text-gray-400 block">Ventilspiel (4-MIX):</span><strong class="text-white">${escapeHtml(repairIntel.valve_clearance_mm)}</strong></div>` : ''}
          ${hasTestPressures ? `
            <div class="bg-gray-950/80 border border-gray-800 rounded-lg p-3 space-y-1">
              <span class="text-gray-400 font-bold block">Dichtheits- &amp; Druckprüfung (Kurbelgehäuse / Vergaser):</span>
              <div class="flex flex-wrap gap-3 text-gray-200">
                ${repairIntel.test_pressures.crankcase_overpressure ? `<span>Überdruck Kurbelgehäuse: <strong class="text-white">${escapeHtml(repairIntel.test_pressures.crankcase_overpressure)}</strong></span>` : ''}
                ${repairIntel.test_pressures.crankcase_vacuum ? `<span>Unterdruck Kurbelgehäuse: <strong class="text-white">${escapeHtml(repairIntel.test_pressures.crankcase_vacuum)}</strong></span>` : ''}
                ${repairIntel.test_pressures.carburetor_pressure ? `<span>Vergaser-Abdrückdruck: <strong class="text-white">${escapeHtml(repairIntel.test_pressures.carburetor_pressure)}</strong></span>` : ''}
              </div>
            </div>` : ''}
          ${hasBearingsSeals ? `
            <div class="bg-gray-950/80 border border-gray-800 rounded-lg p-3 space-y-1">
              <span class="text-gray-400 font-bold block">Kurbelwellenlager &amp; Wellendichtringe:</span>
              ${repairIntel.bearings_and_seals.crankshaft_bearings?.length ? `<p class="text-gray-200">Lager: ${escapeHtml(repairIntel.bearings_and_seals.crankshaft_bearings.join(' · '))}</p>` : ''}
              ${repairIntel.bearings_and_seals.oil_seals?.length ? `<p class="text-gray-200">Wellendichtringe: ${escapeHtml(repairIntel.bearings_and_seals.oil_seals.join(' · '))}</p>` : ''}
            </div>` : ''}
          ${hasTorquesTable ? `
            <div class="overflow-x-auto">
              <table class="w-full text-left border-collapse text-2xs">
                <thead><tr class="border-b border-gray-800 text-gray-400"><th class="py-1.5 pr-3">Bauteil / Schraubverbindung</th><th class="py-1.5 pr-3">Drehmoment</th><th class="py-1.5">Montagehinweis / Quelle</th></tr></thead>
                <tbody class="divide-y divide-gray-800/60">
                  ${repairIntel.tightening_torques.slice(0, 8).map((tq) => `
                    <tr>
                      <td class="py-1.5 pr-3 text-white font-semibold">${escapeHtml(tq.fastener)}</td>
                      <td class="py-1.5 pr-3 font-mono text-orange-300 font-bold">${escapeHtml(tq.torque_nm)} Nm</td>
                      <td class="py-1.5 text-gray-400">${escapeHtml(tq.condition)} (${escapeHtml(tq.source_doc)})</td>
                    </tr>`).join('')}
                </tbody>
              </table>
            </div>` : ''}
          ${hasWearLimits ? `
            <div class="space-y-1">
              <span class="text-gray-400 font-bold block">Verschleißgrenzen (Werkstatthandbuch):</span>
              <ul class="list-disc pl-5 space-y-0.5 text-gray-300 text-2xs">
                ${repairIntel.wear_limits.slice(0, 4).map((wl) => `<li>${escapeHtml(wl.description)} <span class="text-gray-500">(${escapeHtml(wl.source_doc)})</span></li>`).join('')}
              </ul>
            </div>` : ''}
          ${hasTimetables ? `
            <div class="space-y-1">
              <span class="text-gray-400 font-bold block">Offizielle STIHL-Arbeitsrichtzeiten (Zehntelstunden, 0.1 = 6 Min.):</span>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                ${repairIntel.repair_timetables.slice(0, 6).map((rt) => `
                  <div class="bg-gray-950/70 border border-gray-800/80 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2 text-2xs">
                    <span class="text-gray-200">${escapeHtml(rt.operation)}</span>
                    <span class="font-mono text-orange-300 shrink-0">${escapeHtml(rt.rt_hours_tenths)} AW</span>
                  </div>`).join('')}
              </div>
            </div>` : ''}
          ${hasSpecialTools ? `
            <div class="space-y-1">
              <span class="text-gray-400 font-bold block">STIHL Spezialwerkzeuge (OEM-Referenzen):</span>
              <div class="flex flex-wrap gap-1.5">
                ${repairIntel.special_tools.slice(0, 8).map((st) => `<span class="px-2 py-0.5 rounded bg-gray-950 border border-gray-800 font-mono text-2xs text-gray-200">${escapeHtml(st.part_number)}${st.label ? ` · ${escapeHtml(st.label)}` : ''}</span>`).join('')}
              </div>
            </div>` : ''}
        </div>
      </details>` : ''}

      ${(hasMaint || hasAnyServiceKits) ? `
      <details open id="service-kit-intelligence" class="bg-gray-900/60 border border-gray-800 rounded-xl p-4 space-y-3 text-xs" data-service-kit-intelligence="wave6">
        <summary class="cursor-pointer font-bold text-white flex items-center justify-between gap-2 select-none">
          <span>🛠️ ${escapeHtml(t('model.serviceKitsTitle'))}</span>
          <span class="text-2xs font-mono text-gray-400">${hasAnyServiceKits ? `${serviceKitIntel.length || repairIntel.service_kits.length} Service Kits` : 'Wartungsintervall'}</span>
        </summary>
        <div class="space-y-3 pt-2 border-t border-gray-800/80">
          ${hasMaint ? `
            <ul class="space-y-1.5 text-2xs text-gray-300">
              ${repairIntel.maintenance_intervals.map((mi) => `<li class="bg-gray-950/70 border border-gray-800/70 rounded-lg p-2"><strong class="text-orange-300">${escapeHtml(mi.interval)}:</strong> ${escapeHtml(mi.task)}</li>`).join('')}
            </ul>` : ''}
          ${serviceKitIntel.length > 0 ? `
            <div class="space-y-2.5">
              <span class="text-gray-400 font-bold block">Offizielle STIHL Service Kits für STIHL ${escapeHtml(model.model_name)}:</span>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                ${serviceKitIntel.map((sk) => {
                  const catalogMatch = sk.part_number && PartCatalogResolver.resolvePartNumber(sk.part_number, database);
                  return `<div class="bg-gray-950/85 border border-gray-800 rounded-lg p-3 space-y-2" data-complete-service-kit="${escapeHtml(sk.part_number || '')}">
                    <div class="flex items-center justify-between gap-2">
                      <span class="px-2 py-0.5 rounded bg-orange-500/15 border border-orange-500/30 text-orange-300 text-3xs font-bold uppercase tracking-wide">Komplettes Wartungsset (OEM)</span>
                      ${sk.kit_number ? `<span class="text-3xs font-mono text-gray-400">Kit ${escapeHtml(sk.kit_number)}</span>` : ''}
                    </div>
                    <div class="text-xs font-bold text-white">${escapeHtml(sk.title)}</div>
                    ${sk.contents?.length ? `<div class="text-2xs text-gray-300">Inhalt: ${escapeHtml(sk.contents.join(', '))}</div>` : ''}
                    ${sk.variants?.length ? `<div class="text-3xs text-amber-300/90">Ausführungen: ${escapeHtml(sk.variants.join(', '))}</div>` : ''}
                    ${sk.revision_restrictions?.length ? `<div class="text-3xs text-amber-200/80">Hinweis: ${escapeHtml(sk.revision_restrictions[0])}</div>` : ''}
                    ${sk.official_source_url ? `<a href="${escapeHtml(sk.official_source_url)}" target="_blank" rel="noopener noreferrer" class="text-3xs font-bold text-orange-300/90 hover:text-orange-200 underline" data-service-kit-evidence="${escapeHtml(sk.kit_number || sk.part_number || '')}">Offizielle STIHL-Quelle: ${escapeHtml(sk.official_source_title || 'Service Kit')} ↗</a>` : ''}
                    <div class="flex flex-wrap items-center gap-2 pt-1">
                      ${(catalogMatch && sk.part_number)
                        ? `<a href="${escapeHtml(getDePartPath(sk.part_number))}" class="text-2xs font-mono font-bold text-orange-300 hover:underline">OEM ${escapeHtml(sk.part_number_display || sk.part_number)} →</a>`
                        : (sk.part_number ? `<span class="text-2xs font-mono text-gray-300">OEM ${escapeHtml(sk.part_number_display || sk.part_number)}</span>` : '')}
                      ${sk.part_number ? renderDeRepairButtons(sk.available_offers || [], sk.part_number, 'service_kit_intelligence') : ''}
                    </div>
                    ${sk.loose_parts?.length ? `
                      <div class="pt-2 border-t border-gray-800/70 space-y-1">
                        <span class="text-3xs text-gray-400 font-semibold block">Enthaltene Einzelteile (kein Komplettset):</span>
                        <div class="flex flex-wrap gap-1.5">
                          ${sk.loose_parts.slice(0, 4).map((lp) => lp.in_catalog
                            ? `<a href="${escapeHtml(getDePartPath(lp.part_number))}" class="px-2 py-0.5 rounded bg-gray-900 border border-gray-700 text-gray-300 hover:border-orange-500/40 text-3xs font-mono">${escapeHtml(lp.role || lp.part_name)}: ${escapeHtml(lp.part_number)} →</a>`
                            : `<span class="px-2 py-0.5 rounded bg-gray-900 border border-gray-800 text-gray-400 text-3xs font-mono">${escapeHtml(lp.role || lp.part_name)}: ${escapeHtml(lp.part_number)}</span>`).join('')}
                        </div>
                      </div>` : ''}
                  </div>`;
                }).join('')}
              </div>
            </div>` : ''}
        </div>
      </details>` : ''}

      ${validPartsLinks.length > 0 ? `
      <details open id="reparatie-koppelingen" class="bg-gray-900/60 border border-gray-800 rounded-xl p-4 space-y-3 text-xs" data-repair-to-parts="wave5">
        <summary class="cursor-pointer font-bold text-white flex items-center justify-between gap-2 select-none">
          <span>🔗 ${escapeHtml(t('model.repairToPartsTitle'))}</span>
          <span class="text-2xs font-mono text-emerald-400">${validPartsLinks.length} belegte Verknüpfungen</span>
        </summary>
        <div class="space-y-2.5 pt-2 border-t border-gray-800/80">
          <p class="text-2xs text-gray-400">Nachfolgende Teilenummern beruhen auf belegten Modell-Fitments oder offiziellen STIHL-Unterlagen. Maßangaben dienen lediglich als ergänzender Beleg; Ausführung und Seriennummer stets am Gerät prüfen.</p>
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
              return `<div ${anchorId} class="bg-gray-950/80 border border-gray-800 rounded-lg p-3 space-y-1.5">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-3xs uppercase tracking-wide text-orange-400 font-bold">${escapeHtml(item.spec_label)}</span>
                  <span class="text-3xs font-mono text-gray-400">${escapeHtml(item.spec_value)}</span>
                </div>
                <div class="text-xs font-bold text-white">${escapeHtml(item.part_name)}</div>
                <div class="text-2xs text-gray-400">${escapeHtml(item.evidence_note)}</div>
                <div class="flex flex-wrap items-center gap-2 pt-1">
                  ${item.catalogVerified
                    ? `<a href="${escapeHtml(item.part_href)}" class="text-2xs font-mono font-bold text-orange-300 hover:underline">OEM ${escapeHtml(item.part_number_display)} →</a>`
                    : `<span class="text-2xs font-mono text-gray-300">OEM ${escapeHtml(item.part_number_display)}</span>`}
                  ${renderDeRepairButtons(item.available_offers || [], item.part_number, 'repair_to_parts')}
                </div>
              </div>`;
            }).join('')}
          </div>
        </div>
      </details>` : ''}
    </section>` : ''}

    ${model.basic_classification ? `
    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-3 text-xs" data-model-classification="true">
      <h2 class="text-lg font-bold text-white border-b border-gray-800 pb-2">${escapeHtml(t('model.classificationTitle'))}</h2>
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div class="space-y-0.5">
          <span class="text-gray-400 block">${escapeHtml(t('model.productType'))}</span>
          <span class="text-white font-bold">${escapeHtml(categoryLabel || model.basic_classification.product_type || t('common.notDocumented'))}</span>
        </div>
        <div class="space-y-0.5">
          <span class="text-gray-400 block">${escapeHtml(t('model.machineForm'))}</span>
          <span class="text-white font-bold">${escapeHtml(DE_MACHINE_FORM_LABELS[model.basic_classification.machine_form] || model.basic_classification.machine_form || t('common.notDocumented'))}</span>
        </div>
        <div class="space-y-0.5">
          <span class="text-gray-400 block">${escapeHtml(t('model.driveType'))}</span>
          <span class="text-white font-bold">${escapeHtml(DE_POWER_SOURCE_LABELS[model.basic_classification.power_source] || translateDriveDisplayDe(ModelFamilyDriveRegistry.resolveDriveType(model).display, model))}</span>
        </div>
        <div class="space-y-0.5">
          <span class="text-gray-400 block">${escapeHtml(t('model.primaryFunction'))}</span>
          <span class="text-white font-bold">${escapeHtml(DE_PRIMARY_FUNCTION_LABELS[model.basic_classification.primary_function] || model.basic_classification.primary_function || t('common.notDocumented'))}</span>
        </div>
      </div>
    </section>` : ''}

    ${nonBaseVariants.length > 0 ? `
    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-3 text-xs" data-variant-intelligence="wave4">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-2">
        <h2 class="text-lg font-bold text-white">${escapeHtml(t('model.variantsTitle'))}: STIHL ${escapeHtml(model.model_name)}</h2>
        <span class="text-2xs font-mono text-gray-400">${escapeHtml(t('model.catalogVariantsCount', { count: variantIntel.documented_count }))}</span>
      </div>
      <p class="text-gray-300 leading-relaxed">
        Diese Modellvarianten stammen aus dem kanonischen Ersatzteilkatalog. Kürzel mit Einfluss auf Gewicht oder Technik (z. B. E = ErgoStart, B = Kettenschnellspannung, C-M = M-Tronic, W/VW = Griff-/Vergaserheizung) werden modellabhängig ausgewertet und nicht blind vom Grundmodell übernommen.
      </p>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        ${nonBaseVariants.slice(0, 12).map((variant) => `
          <div class="rounded-xl border border-gray-800 bg-gray-950/70 p-3 space-y-1">
            <div class="flex items-center justify-between gap-2">
              <span class="font-mono font-bold text-orange-300">STIHL ${escapeHtml(variant.variant_name)}</span>
              ${variant.alters_specs_or_weight ? `<span class="text-3xs px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/30">Kann Gewicht/Daten ändern</span>` : ''}
            </div>
            ${variant.features.length > 0
              ? variant.features.map((feat) => `<p class="text-2xs text-gray-300"><strong class="text-white">${escapeHtml(feat.code)}:</strong> ${escapeHtml(feat.explanation)}</p>`).join('')
              : `<p class="text-2xs text-gray-400">Katalogvariante ohne separate Motordaten-Abweichung registriert.</p>`}
          </div>
        `).join('')}
      </div>
    </section>` : ''}

    <section class="bg-gray-900 border border-orange-500/30 rounded-2xl p-5 space-y-3" data-de-machine-passport="true">
      <span class="text-2xs font-mono font-bold px-2.5 py-1 rounded-full bg-orange-500/20 text-orange-400 border border-orange-500/30 inline-block">${escapeHtml(t('nav.passport'))}</span>
      <h2 class="text-lg font-bold text-white">${escapeHtml(t('model.passportCtaTitle', { model: model.model_name }))}</h2>
      <p class="text-xs text-gray-300 leading-relaxed">${escapeHtml(t('model.passportCtaBody'))}</p>
      <div class="flex flex-col sm:flex-row gap-2">
        <a href="${PASSPORT_PATH}#maak=${escapeHtml(slug)}" class="px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold text-center transition">📄 ${escapeHtml(t('model.passportCreate'))}</a>
        <a href="${PASSPORT_PATH}#add=${escapeHtml(slug)}" class="px-4 py-2.5 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-700 text-xs font-bold text-center transition">➕ ${escapeHtml(t('model.passportAdd'))}</a>
        <a href="/de/meine-maschinen/#dossier-grid" class="px-4 py-2.5 rounded-xl bg-gray-900 hover:bg-gray-800 text-orange-300 border border-orange-500/35 text-xs font-bold text-center transition">🏠 Meine Maschinengarage →</a>
      </div>
    </section>

    <section class="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3">
      <h2 class="text-lg font-bold text-white">${escapeHtml(t('model.partsTitle'))}</h2>
      <p class="text-xs text-gray-300">${escapeHtml(t('model.partsCount', { count: counts.parts, sections: counts.sections }))}</p>
      ${chainInstructionVideo ? `<div data-instruction-video-section="model_chain_de" class="max-w-3xl pt-1">
        ${renderInstructionVideoTriggerHtml({
          video: chainInstructionVideo.key,
          locale: 'de-DE',
          placement: 'model_chain',
          variant: 'card',
          modelSlug: slug,
          followUpHref: partsPath || '/de/modelle/'
        })}
      </div>` : ''}
      ${modelSections.length > 0 ? `
      <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 text-xs">
        ${modelSections.slice(0, 6).map((sec, idx) => {
          const secKey = sec.section_key || sec.section_name || `baugruppe-${idx}`;
          const secHref = partsPath ? `${partsPath}?baugruppe=${encodeURIComponent(secKey)}#baugruppe-${idx}` : '#';
          const secLabel = localizePartSectionName(sec.section_name, 'de-DE', t('parts.section'));
          return `
          <a href="${escapeHtml(secHref)}" class="bg-gray-950 p-3 min-h-[44px] rounded-xl border border-gray-800/80 hover:border-orange-500/50 transition flex items-center justify-between gap-2 group" data-de-model-section-link="${escapeHtml(secKey)}">
            <span class="font-bold text-white group-hover:text-orange-400 transition truncate">${escapeHtml(secLabel)}</span>
            <span class="text-3xs font-mono text-gray-400 bg-gray-900 px-1.5 py-0.5 rounded shrink-0">${(sec.parts || []).length}</span>
          </a>`;
        }).join('')}
      </div>` : ''}
      ${partsPath
        ? `<a href="${escapeHtml(partsPath)}" class="inline-flex min-h-[44px] items-center px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-sm font-bold transition">${escapeHtml(t('model.partsCta'))} →</a>`
        : `<p class="text-xs text-gray-400">${escapeHtml(t('parts.noPartsBody'))}</p>`}
    </section>

    <details class="bg-gray-900/60 border border-gray-800 rounded-2xl text-xs" data-de-model-evidence="true">
      <summary class="cursor-pointer select-none list-none flex flex-wrap items-center justify-between gap-2 p-4 min-h-[44px]">
        <span class="text-lg font-bold text-white">${escapeHtml(t('model.evidenceNote'))}</span>
        <span class="text-2xs text-gray-400">Quelle und Status anzeigen ▾</span>
      </summary>
      <div class="px-5 pb-5 pt-3 border-t border-gray-800/80 space-y-3">
      <dl class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div class="bg-gray-950 p-3 rounded-xl border border-gray-800/80 space-y-0.5">
          <dt class="text-3xs uppercase tracking-wide text-gray-500 font-bold">${escapeHtml(t('common.sourceLabel'))}</dt>
          <dd class="text-gray-200 font-semibold" data-source-status="${escapeHtml(model.data_status || 'UNKNOWN')}">${escapeHtml(getDeEvidenceStatusLabel(model.data_status))}</dd>
        </div>
        ${sourceTypeLabel ? `<div class="bg-gray-950 p-3 rounded-xl border border-gray-800/80 space-y-0.5">
          <dt class="text-3xs uppercase tracking-wide text-gray-500 font-bold">${escapeHtml(t('model.sourceType'))}</dt>
          <dd class="text-gray-200 font-semibold">${escapeHtml(sourceTypeLabel)}</dd>
        </div>` : ''}
        ${sourceTitle ? `<div class="bg-gray-950 p-3 rounded-xl border border-gray-800/80 space-y-0.5">
          <dt class="text-3xs uppercase tracking-wide text-gray-500 font-bold">${escapeHtml(t('common.sourceLabel'))} (Dokument)</dt>
          <dd class="text-gray-200 font-semibold break-words">${hasOfficialManuals
            ? `<a href="#officiele-stihl-handleidingen" class="text-orange-300 hover:text-orange-200 underline inline-flex items-center gap-1" data-de-doc-source-link="true">${escapeHtml(sourceTitle)} ↓</a>`
            : escapeHtml(sourceTitle)}</dd>
        </div>` : ''}
        ${verificationStatusLabel ? `<div class="bg-gray-950 p-3 rounded-xl border border-gray-800/80 space-y-0.5">
          <dt class="text-3xs uppercase tracking-wide text-gray-500 font-bold">${escapeHtml(t('model.verificationStatus'))}</dt>
          <dd class="text-gray-200 font-semibold">${escapeHtml(verificationStatusLabel)}</dd>
        </div>` : ''}
        ${typeof model.specs_verified === 'boolean' ? `<div class="bg-gray-950 p-3 rounded-xl border border-gray-800/80 space-y-0.5">
          <dt class="text-3xs uppercase tracking-wide text-gray-500 font-bold">${escapeHtml(t('model.specsVerified'))}</dt>
          <dd class="text-gray-200 font-semibold">${escapeHtml(model.specs_verified ? t('model.yes') : t('model.no'))}</dd>
        </div>` : ''}
      </dl>
      <p class="text-2xs text-gray-500 leading-relaxed">${escapeHtml(t('footer.disclaimer'))}</p>
      </div>
    </details>

    ${renderCleaningMaintenanceProductsHtml(model, { locale: 'de-DE', modelSlug: slug })}

    ${instructionVideoSectionHtml}
    ${startInstructionVideoSectionHtml}

    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-3 text-xs">
      ${productionPeriod ? `<div class="space-y-1">
        <h2 class="text-base font-bold text-white">${escapeHtml(t('model.faqAgeTitle', { model: model.model_name }))}</h2>
        <p class="text-gray-300 leading-relaxed">${escapeHtml(t('model.faqAgeBody', { model: model.model_name, period: productionPeriod }))}</p>
      </div>` : ''}
      ${repairFaqEntry ? `<div class="space-y-1">
        <h2 class="text-base font-bold text-white">${escapeHtml(repairFaqEntry.question)}</h2>
        <p class="text-gray-300 leading-relaxed">${escapeHtml(repairFaqEntry.answer)}</p>
      </div>` : ''}
      <div class="space-y-1">
        <h2 class="text-lg font-bold text-white">${escapeHtml(t('model.serialLocation'))}</h2>
        <p class="text-gray-300 leading-relaxed">${escapeHtml(hasMachineSerial(model) ? getDeSerialLocationAnswer(categorySlug) : getDeSerialLocationAnswer(''))}</p>
        <a href="${DECODER_PATH}" class="inline-flex px-3 py-2 rounded-lg bg-gray-900 hover:bg-gray-800 border border-gray-700 text-gray-200 text-2xs font-semibold transition" data-de-serial-cta="1">${escapeHtml(t('model.serialCheckCta'))} →</a>
        <p class="text-2xs text-gray-500">${escapeHtml(t('decoder.sourceNote'))}</p>
      </div>
    </section>

    ${related.length > 0 ? `
    <section class="space-y-2 text-xs">
      <h2 class="text-lg font-bold text-white">${escapeHtml(t('model.related'))}</h2>
      <ul class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        ${related.map((candidate) => `<li class="bg-gray-900 border border-gray-800 rounded-xl p-3"><a href="${escapeHtml(getDeModelPath(candidate))}" class="text-orange-400 font-bold hover:underline">STIHL ${escapeHtml(candidate.model_name)}</a></li>`).join('')}
      </ul>
    </section>` : ''}

    ${renderAffiliateDisclosureHtml({ locale: 'de-DE' })}
    <div data-sticky-mobile-cta="true" class="sm:hidden fixed bottom-0 inset-x-0 z-30 bg-gray-950/95 border-t border-orange-500/40 px-3 py-2 flex items-center gap-2 shadow-[0_-8px_24px_rgba(0,0,0,.35)]">
      <a href="${escapeHtml(hasVerifiedDiagramPositions && partsPath ? `${partsPath}#diagram-viewer` : `/de/ersatzteile/?q=${encodeURIComponent(`${model.model_name} Ersatzteile`)}`)}" class="flex-1 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold" data-sticky-mobile-cta-link="parts">🔍 Ersatzteile suchen</a>
      <a href="/de/maschinenpass/#add=${escapeHtml(slug)}" class="inline-flex min-h-[44px] items-center justify-center px-3 rounded-xl border border-gray-700 bg-gray-900 text-gray-200 text-xs font-bold" data-sticky-mobile-cta-link="garage">Meine Maschine</a>
    </div>
    <style>@media (max-width:639px){ body:has([data-sticky-mobile-cta]) main{padding-bottom:5.5rem} body:has(#cookie-consent-banner) [data-sticky-mobile-cta]{display:none} }</style>
  `;

    const deMeta = buildGermanModelMeta(model, { parts: counts.parts, sections: counts.sections, resolvedFields });
    const jsonLdData = buildGermanJsonLd({
    path,
    name: `STIHL ${model.model_name}`,
    description: deMeta.description,
    breadcrumbs: renderGermanBreadcrumbItems(breadcrumbItems)
  });

  // FAQ structured data is added only for questions visibly answered on this page.
  if (hasMachineSerial(model) && Array.isArray(jsonLdData['@graph'])) {
    const deFaqEntities = [{
      '@type': 'Question',
      name: t('model.serialLocation'),
      acceptedAnswer: {
        '@type': 'Answer',
        text: getDeSerialLocationAnswer(categorySlug)
      }
    }];
    if (repairFaqEntry) {
      deFaqEntities.push({
        '@type': 'Question',
        name: repairFaqEntry.question,
        acceptedAnswer: {
          '@type': 'Answer',
          text: repairFaqEntry.answer
        }
      });
    }
    jsonLdData['@graph'].push({
      '@type': 'FAQPage',
      mainEntity: deFaqEntities
    });
  }

  if (instructionVideo) {
    appendInstructionVideoJsonLd(jsonLdData, { video: instructionVideo.key, locale: 'de-DE' });
  }
  if (chainInstructionVideo) {
    appendInstructionVideoJsonLd(jsonLdData, { video: chainInstructionVideo.key, locale: 'de-DE' });
  }
  if (startInstructionVideo) {
    appendInstructionVideoJsonLd(jsonLdData, { video: startInstructionVideo.key, locale: 'de-DE' });
  }

  const indexableModel = isDeIndexableModel(model);
  return renderGermanDocument({
    title: deMeta.title,
    description: deMeta.description,
    path,
    neutralPath: `/${categorySlug}/${getSafeModelSlug(model)}/`,
    bodyHtml: body,
    jsonLdData,
    existsInBothLanguages: indexableModel,
    robotsContent: indexableModel ? null : 'noindex, follow'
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
export function renderGermanModelPartsPage(model, database = {}, options = {}) {
  const path = getDeModelPartsPath(model);
  const modelPath = getDeModelPath(model);
  const categorySlug = getSafeCategorySlug(model);
  const requestedVariant = String(options.variant || '').trim().slice(0, 40);
  const requestedConfig = String(options.configurationKey || options.config || '').trim().slice(0, 60);
  const variantKey = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const variantViews = PartCatalogResolver.getVerifiedVariantsForModel(model, database) || [];
  const configurations = PartCatalogResolver.getConfigurationsForModel(model, database) || [];
  const selectedVariant = requestedVariant
    ? (variantViews.find((variant) => variantKey(variant.variant_key) === variantKey(requestedVariant) || variantKey(variant.variant_name) === variantKey(requestedVariant)) || null)
    : null;
  const selectedConfigEntry = requestedConfig
    ? (configurations.find((config) => variantKey(config.configuration_key) === variantKey(requestedConfig) || variantKey(config.display_label) === variantKey(requestedConfig)) || null)
    : null;
  const requestedConfigKey = selectedConfigEntry?.configuration_key || requestedConfig || null;
  const baseSections = resolveGermanSectionsForModel(model, database, selectedVariant?.variant_key || null, requestedConfigKey);
  const autoConfig = !requestedConfigKey && !selectedVariant && baseSections.length === 0 && configurations.length > 0
    ? configurations[0].configuration_key
    : null;
  const selectedConfig = requestedConfigKey || autoConfig;
  const selectedConfigLabel = selectedConfigEntry?.display_label || configurations.find((config) => config.configuration_key === autoConfig)?.display_label || requestedConfigKey;
  const sections = selectedVariant
    ? PartCatalogResolver.getSectionsForModel(model, selectedVariant.variant_key, requestedConfigKey, database)
    : (autoConfig
      ? PartCatalogResolver.getSectionsForModel(model, null, autoConfig, database)
      : baseSections);
  const totalParts = sections.reduce((total, section) => total + (section.parts || []).length, 0);
  // UX-1: central interactive position diagram (German parity).
  const hasVerifiedDiagramPositions = (sections || []).some((sec) => (sec.parts || []).some((part) => PartNormalizer.isMeaningfulDiagramPosition(part.diagram_position)));
  const diagramSectionIndex = resolveDiagramSectionIndex(sections, options.diagram ?? null);
  const diagramExtraQuery = [
    selectedConfig ? `config=${encodeURIComponent(selectedConfig)}` : '',
    selectedVariant ? `variant=${encodeURIComponent(selectedVariant.variant_key)}` : ''
  ].filter(Boolean).join('&');
  const deCompatibilityLabel = selectedVariant
    ? (selectedVariant.variant_name || selectedVariant.variant_key)
    : (selectedConfigLabel || '');
  // UX-3: German parity for variant selection and verified external source pages.
  const deViewerVariantOptions = variantViews.length > 0
    ? [
        {
          key: '',
          label: 'Basisausführung',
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
  const deDiagramSourceContext = diagramSectionIndex >= 0
    ? resolveDiagramSourceContext({
        modelSlug: getSafeModelSlug(model),
        canonicalModelId: model.id,
        variantKey: selectedVariant?.variant_key || '',
        sections,
        selectedSectionIndex: diagramSectionIndex,
        locale: 'de-DE'
      })
    : null;
  const diagramViewerHtml = diagramSectionIndex >= 0
    ? renderPartsDiagramViewerHtml({
        modelName: model.model_name,
        modelSlug: getSafeModelSlug(model),
        sections,
        selectedSectionIndex: diagramSectionIndex,
        locale: 'de-DE',
        extraQuery: diagramExtraQuery,
        variantLabel: deCompatibilityLabel,
        variantOptions: deViewerVariantOptions,
        sourceRefs: deDiagramSourceContext?.source_refs || [],
        primarySourceRef: deDiagramSourceContext?.primary_ref || null,
        licensedDrawing: deDiagramSourceContext?.licensed_drawing || null
      })
    : '';
  const visualFinderParts = sections.flatMap((sec) => (sec.parts || []).map((part) => {
    const deName = part.part_name_de || PartNameNormalizer.normalizeGermanDisplayName(part.part_name_raw || part.part_name, part.part_number);
    return { ...part, part_name_de: deName, part_name: deName, section_name: sec.section_name };
  }));
  const visualFinderHtml = renderPartsVisualFinderHtml({
    modelName: model.model_name,
    modelSlug: getSafeModelSlug(model),
    variantLabel: deCompatibilityLabel,
    parts: visualFinderParts,
    locale: 'de-DE',
    excludeTypes: visualExcludeTypesForContext({ isBattery: isBatteryModel(model), categorySlug })
  });
  const selectedVariantLabel = selectedVariant?.variant_name || selectedVariant?.variant_key || requestedVariant;
  const variantNoticeHtml = requestedVariant
    ? `<div class="rounded-2xl border ${selectedVariant ? 'border-orange-500/40 bg-orange-950/20 text-orange-100' : 'border-amber-500/40 bg-amber-950/20 text-amber-100'} p-4 text-xs space-y-2" data-de-variant-selected="${escapeHtml(selectedVariant?.variant_key || requestedVariant)}"${selectedVariant ? '' : ' data-de-variant-unmatched="true"'}>
        <p>${selectedVariant
          ? `Diese Ersatzteile sind für die Ausführung <strong class="text-white">${escapeHtml(selectedVariantLabel)}</strong> dokumentiert. Prüfe Typenschild oder Seriennummer deiner Maschine vor der Bestellung.`
          : `Die Ausführung <strong class="text-white">${escapeHtml(requestedVariant)}</strong> wurde nicht als separate Katalogvariante gefunden. Die Teile unten gelten für das Basismodell; prüfe dein Typenschild.`}</p>
        <a href="${escapeHtml(path)}" class="inline-flex min-h-[44px] items-center text-orange-300 hover:underline">Alle Varianten dieser Modellseite anzeigen →</a>
      </div>`
    : '';
  const configNoticeHtml = requestedConfigKey
    ? `<div class="rounded-2xl border ${selectedConfigEntry ? 'border-orange-500/40 bg-orange-950/20 text-orange-100' : 'border-amber-500/40 bg-amber-950/20 text-amber-100'} p-4 text-xs space-y-2" data-de-config-selected="${escapeHtml(selectedConfigEntry?.configuration_key || requestedConfigKey)}"${selectedConfigEntry ? '' : ' data-de-config-unmatched="true"'}>
        <p>${selectedConfigEntry
          ? `Diese Ersatzteile sind für die Konfiguration <strong class="text-white">${escapeHtml(selectedConfigLabel)}</strong> dokumentiert. Prüfe Typenschild oder Seriennummer deiner Maschine vor der Bestellung.`
          : `Die Konfiguration <strong class="text-white">${escapeHtml(requestedConfigKey)}</strong> wurde nicht als separate Katalogkonfiguration gefunden. Wähle eine dokumentierte Konfiguration oder die Basisausführung.`}</p>
        <a href="${escapeHtml(path)}" class="inline-flex min-h-[44px] items-center text-orange-300 hover:underline">Alle Ausführungen dieser Modellseite anzeigen →</a>
      </div>`
    : '';
  const configSelectorHtml = (configurations.length > 0 || variantViews.length > 0) ? `
    <section class="bg-gray-900 border border-gray-800 rounded-2xl p-4 space-y-3" data-de-variant-selector="true" aria-label="Ausführung und Konfiguration wählen">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-sm font-bold text-white">⚙️ Verfügbare Ausführungen &amp; Konfigurationen</h2>
        <span class="text-2xs font-mono text-orange-400 bg-orange-500/10 px-2 py-0.5 rounded">${configurations.length + variantViews.length} Ausführungen</span>
      </div>
      <p class="text-2xs text-gray-400 leading-relaxed">Für die STIHL ${escapeHtml(model.model_name)} sind verschiedene Produktionsversionen oder Konfigurationen dokumentiert. Wähle deine genaue Ausführung, um nur die passenden Ersatzteile zu sehen.</p>
      <div class="flex flex-wrap gap-2">
        <a href="${escapeHtml(path)}" data-de-base-tab="true" class="inline-flex min-h-[44px] items-center px-3 py-1.5 rounded-xl text-xs font-semibold transition border ${!selectedConfig && !selectedVariant ? 'bg-orange-600 text-white border-orange-500 shadow-md shadow-orange-600/30' : 'bg-gray-950 text-gray-300 border-gray-800 hover:border-gray-700'}">
          Standard / Basisausführung
        </a>
        ${configurations.map((config) => {
          const isCurrent = selectedConfig === config.configuration_key;
          return `<a href="${escapeHtml(path)}?config=${encodeURIComponent(config.configuration_key)}" data-de-config-tab="${escapeHtml(config.configuration_key)}" class="inline-flex min-h-[44px] items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition border ${isCurrent ? 'bg-orange-600 text-white border-orange-500 shadow-md shadow-orange-600/30' : 'bg-gray-950 text-gray-300 border-gray-800 hover:border-gray-700'}">
            <span>${escapeHtml(config.display_label)}</span>
            <span class="px-1.5 py-0.2 rounded-full text-2xs ${isCurrent ? 'bg-orange-700 text-white' : 'bg-gray-800 text-gray-400'}">${config.part_count}</span>
          </a>`;
        }).join('')}
        ${variantViews.map((variant) => {
          const isCurrent = Boolean(selectedVariant && selectedVariant.variant_key === variant.variant_key);
          return `<a href="${escapeHtml(path)}?variant=${encodeURIComponent(variant.variant_key)}" data-de-variant-tab="${escapeHtml(variant.variant_key)}" class="inline-flex min-h-[44px] items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition border ${isCurrent ? 'bg-orange-600 text-white border-orange-500 shadow-md shadow-orange-600/30' : 'bg-gray-950 text-gray-300 border-gray-800 hover:border-gray-700'}">
            <span>${escapeHtml(variant.display_label || variant.variant_name || variant.variant_key)}</span>
            <span class="px-1.5 py-0.2 rounded-full text-2xs ${isCurrent ? 'bg-orange-700 text-white' : 'bg-gray-800 text-gray-400'}">${variant.part_count}</span>
          </a>`;
        }).join('')}
      </div>
    </section>
  ` : '';
  const hasCatalogParts = totalParts > 0 || PartCatalogResolver.hasPartsForModel(model, database);

  const breadcrumbItems = [
    { name: t('common.home'), path: HOME_PATH },
    { name: getDeModelCategoryLabel(model) || t('common.models'), path: SEARCH_PATH },
    { name: `STIHL ${model.model_name}`, path: modelPath },
    { name: t('common.parts'), path }
  ];

  const chainInstructionVideo = isChainsawVideoModel(model) ? getInstructionVideo('chain-selection-stihl') : null;
  const chainInstructionVideoHtml = chainInstructionVideo
    ? `<section data-instruction-video-section="model_parts_chain_de" aria-label="Instructievideo Sägekette wählen" class="max-w-3xl">
        ${renderInstructionVideoTriggerHtml({
          video: chainInstructionVideo.key,
          locale: 'de-DE',
          placement: 'model_parts_chain',
          variant: 'card',
          modelSlug: getSafeModelSlug(model),
          followUpHref: '#de-parts-sections'
        })}
      </section>`
    : '';
  const startInstructionVideo = isPetrolChainsawForStartVideo(model) ? getInstructionVideo(INSTRUCTION_VIDEO_START_CAUSES_KEY) : null;
  const startInstructionVideoHtml = startInstructionVideo
    ? `<section data-instruction-video-section="model_parts_start_de" aria-label="Instructievideo 6 Ursachen bei Startproblemen" class="max-w-3xl">
        ${renderInstructionVideoTriggerHtml({
          video: startInstructionVideo.key,
          locale: 'de-DE',
          placement: 'model_parts_start',
          variant: 'inline',
          modelSlug: getSafeModelSlug(model),
          followUpHref: `/de/ratgeber/stihl-motorsaege-springt-nicht-an/?modell=${encodeURIComponent(getSafeModelSlug(model))}${requestedVariant ? `&variante=${encodeURIComponent(selectedVariantLabel)}` : ''}#diagnose`
        })}
      </section>`
    : '';

  const formatDeSectionLabel = (section) => {
    const raw = String(section?.section_name || section?.name || '').trim();
    if (!raw) return t('parts.section');
    if (raw === 'Unresolved Diagram Section' || raw === 'general_unresolved') return 'Allgemeine Ersatzteile';
    return localizePartSectionName(raw, 'de-DE', t('parts.section'));
  };
  const getDeSectionKey = (section, idx) => String(section?.section_key || section?.key || section?.section_name || section?.name || `baugruppe-${idx}`);

  let directBuyablePartsCount = 0;
  const sectionsHtml = sections.length > 0
    ? sections.map((section, sectionIndex) => {
      const sectionLabel = formatDeSectionLabel(section);
      const sectionKey = getDeSectionKey(section, sectionIndex);
      const genericLabel = String(t('parts.section') || 'Baugruppe');
      const headingText = sectionLabel && sectionLabel.toLowerCase() !== genericLabel.toLowerCase()
        ? `${genericLabel}: ${sectionLabel}`
        : genericLabel;
      const partCardsHtml = (section.parts || []).map((part, index) => {
        const dePartLabel = part.part_name_de || PartNameNormalizer.normalizeGermanDisplayName(part.part_name_raw || part.part_name, part.part_number);
        const resolvedOffers = resolveGermanOffers({ partNumber: part.part_number, partName: dePartLabel });
        const hasDirectOffer = (resolvedOffers.direct_offers || []).length > 0;
        if (hasDirectOffer) directBuyablePartsCount += 1;
        const searchIndex = `${part.part_number || ''} ${part.part_number_display || ''} ${dePartLabel || ''} ${sectionLabel} ${getPartDiagramPosition(part)}`.toLowerCase();
        const hasMeaningfulPosition = Boolean(part.diagram_position && PartNormalizer.isMeaningfulDiagramPosition(part.diagram_position));
        return `
            <article id="diagram-part-${escapeHtml(part.part_number || '')}" class="bg-gray-900 border ${hasDirectOffer ? 'border-emerald-500/30' : 'border-gray-800'} rounded-xl p-3 space-y-2 scroll-mt-24 self-start" data-de-part="${escapeHtml(part.part_number || '')}" data-diagram-part-row="true" data-part-number="${escapeHtml(part.part_number || '')}"${hasMeaningfulPosition ? ` data-diagram-position="${escapeHtml(String(part.diagram_position).trim())}"` : ''} data-de-has-direct-offer="${hasDirectOffer ? 'true' : 'false'}" data-de-search-text="${escapeHtml(searchIndex)}">
              <div class="flex flex-wrap items-baseline justify-between gap-2">
                <div class="space-y-0.5 min-w-0">
                  <a href="${escapeHtml(getDePartPath(part.part_number))}" class="font-mono text-sm font-bold text-white hover:text-orange-400 hover:underline">${escapeHtml(part.part_number_display || part.part_number)}</a>
                  <p class="text-2xs text-gray-300 break-words">${escapeHtml(dePartLabel || '')}</p>
                </div>
                <div class="flex flex-wrap items-center gap-1.5 text-2xs text-gray-400">
                  ${hasDirectOffer
                    ? '<span class="px-2 py-0.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 font-semibold" data-de-direct-badge="true">✓ Direkt bestellbar</span>'
                    : '<span class="px-2 py-0.5 rounded-full border border-gray-700 bg-gray-950 text-gray-400" data-de-search-badge="true">Suchanfrage / Details</span>'}
                  <span>${escapeHtml(t('parts.position'))}: <span class="font-mono text-gray-200">${escapeHtml(getPartDiagramPosition(part))}</span></span>
                </div>
              </div>
              <div data-diagram-part-buy="true" class="w-full space-y-2">
              ${renderGermanOfferBlock({
                partNumber: part.part_number,
                partName: dePartLabel,
                compact: true,
                withDisclosure: sectionIndex === 0 && index === 0,
                resolved: resolvedOffers,
                model: model.model_name,
                sectionContext: (() => {
                  const raw = String(section.section_name || section.name || '').trim();
                  return (!raw || raw === 'Unresolved Diagram Section' || raw === 'general_unresolved') ? 'Allgemeine Ersatzteile' : raw;
                })(),
                trackingMode: 'model_parts_table',
                pageType: 'search'
              })}
              ${renderPartsListButtonsHtml({
                partNumber: part.part_number,
                partName: dePartLabel,
                modelSlug: getSafeModelSlug(model),
                modelName: model.model_name,
                fitmentProven: true,
                locale: 'de-DE',
                hasVerifiedOffer: hasDirectOffer,
                compact: true
              })}
              </div>
            </article>`;
      }).join('');
      return `
      <details id="baugruppe-${sectionIndex}" class="bg-gray-900/50 border border-gray-800 rounded-2xl px-4 scroll-mt-20" data-de-parts-section="${escapeHtml(sectionLabel)}" data-de-parts-section-key="${escapeHtml(sectionKey)}" ${sectionIndex === 0 ? 'open' : ''}>
        <summary class="cursor-pointer py-3 min-h-[44px] flex items-center justify-between gap-2">
          <h2 class="text-base sm:text-lg font-bold text-white min-w-0 break-words">${escapeHtml(headingText)}</h2>
          <span class="text-2xs font-mono text-gray-300 bg-gray-950 px-2 py-0.5 rounded-lg border border-gray-800 whitespace-nowrap shrink-0" data-de-section-count="${(section.parts || []).length}">${(section.parts || []).length} ${escapeHtml(t('common.parts'))}</span>
        </summary>
        <div class="space-y-2 pb-4">
          ${partCardsHtml}
        </div>
      </details>`;
    }).join('')
    : `<div class="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-2 text-xs">
        <p class="text-white font-bold">${escapeHtml(t('parts.noPartsTitle'))}</p>
        <p class="text-gray-300">${escapeHtml(t('parts.noPartsBody'))}</p>
        <a href="${escapeHtml(modelPath)}" class="text-orange-400 hover:underline">${escapeHtml(t('common.back'))} →</a>
      </div>`;

  const filterBarHtml = sections.length > 0 ? `
    <section id="de-parts-filter-bar" class="bg-gray-900 border border-gray-800 rounded-2xl p-4 space-y-3 text-xs" data-de-parts-filter-bar="true" aria-label="Baugruppe und Ersatzteile filtern">
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <label class="block space-y-1">
          <span class="text-2xs font-semibold text-gray-300 block">Teil oder Teilenummer suchen</span>
          <input type="search" id="de-parts-search" data-de-parts-search="true" placeholder="z. B. Messer, Luftfilter, 4228..." autocomplete="off" enterkeyhint="search" class="w-full min-h-[44px] px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/70">
        </label>
        <label class="block space-y-1">
          <span class="text-2xs font-semibold text-gray-300 block">Baugruppe auswählen (${sections.length})</span>
          <select id="de-baugruppe-filter" data-de-baugruppe-filter="true" class="w-full min-h-[44px] px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/70">
            <option value="">Alle Baugruppen (${totalParts} Teile)</option>
            ${sections.map((section, idx) => {
              const label = formatDeSectionLabel(section);
              const key = getDeSectionKey(section, idx);
              return `<option value="${escapeHtml(key)}">${escapeHtml(label)} (${(section.parts || []).length})</option>`;
            }).join('')}
          </select>
        </label>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <button type="button" id="de-buyable-only-btn" data-de-buyable-only="false" aria-pressed="false" class="min-h-[44px] px-3 py-2 rounded-xl border border-gray-700 bg-gray-950 text-gray-200 hover:border-emerald-500/50 text-2xs font-semibold transition">✓ Nur direkt bestellbar (${directBuyablePartsCount})</button>
        <button type="button" data-de-sections-toggle="open" class="min-h-[44px] px-3 py-2 rounded-xl border border-orange-500/40 bg-orange-600/20 text-orange-200 hover:bg-orange-600/30 text-2xs font-semibold transition">Alle öffnen</button>
        <button type="button" data-de-sections-toggle="close" class="min-h-[44px] px-3 py-2 rounded-xl border border-gray-800 bg-gray-950 text-gray-300 hover:text-white text-2xs font-semibold transition">Alle schließen</button>
        <button type="button" id="de-parts-reset-btn" data-de-parts-reset="true" class="hidden min-h-[44px] px-3 py-2 rounded-xl border border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 text-2xs font-semibold transition">Filter zurücksetzen</button>
      </div>
      <p id="de-parts-filter-status" data-de-parts-filter-status="true" class="text-2xs text-gray-400 font-mono" aria-live="polite">${totalParts} von ${totalParts} Teilen in ${sections.length} Baugruppen · ${directBuyablePartsCount} direkt bestellbar</p>
    </section>
    <div id="de-parts-empty" data-de-parts-empty="true" class="hidden bg-gray-900 border border-amber-500/30 rounded-2xl p-5 space-y-2 text-xs">
      <p class="text-white font-bold">Keine passenden Teile in dieser Filterauswahl</p>
      <p class="text-gray-300">Setze Suchbegriff, Baugruppe oder Bestellfilter zurück, um wieder alle ${totalParts} Teile zu sehen.</p>
      <button type="button" data-de-parts-reset-empty="true" class="min-h-[44px] px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold transition">Alle Filter zurücksetzen</button>
    </div>
  ` : '';

  const dePartsFilterScriptHtml = sections.length > 0 ? `
    <script data-de-parts-filter-script="true">
      (function () {
        var container = document.getElementById('de-parts-sections');
        if (!container) return;
        var searchInput = document.getElementById('de-parts-search');
        var selectEl = document.getElementById('de-baugruppe-filter');
        var buyableBtn = document.getElementById('de-buyable-only-btn');
        var resetBtn = document.getElementById('de-parts-reset-btn');
        var emptyResetBtn = document.querySelector('[data-de-parts-reset-empty]');
        var emptyBox = document.getElementById('de-parts-empty');
        var statusEl = document.getElementById('de-parts-filter-status');
        var sectionEls = Array.prototype.slice.call(container.querySelectorAll('details[data-de-parts-section]'));
        var totalAll = ${totalParts};
        var buyableOnly = false;

        function applyFilters(autoOpenMatches) {
          var q = searchInput ? String(searchInput.value || '').trim().toLowerCase() : '';
          var compactQ = q.replace(/\\s+/g, '');
          var selectedGroup = selectEl ? String(selectEl.value || '') : '';
          var visibleParts = 0;
          var visibleSections = 0;
          var visibleDirect = 0;

          sectionEls.forEach(function (sec) {
            var secKey = sec.getAttribute('data-de-parts-section-key') || '';
            var groupMatches = !selectedGroup || secKey === selectedGroup;
            var articles = Array.prototype.slice.call(sec.querySelectorAll('article[data-de-part]'));
            var secVisible = 0;

            articles.forEach(function (art) {
              var text = (art.getAttribute('data-de-search-text') || '').toLowerCase();
              var compactText = text.replace(/\\s+/g, '');
              var hasDirect = art.getAttribute('data-de-has-direct-offer') === 'true';
              var queryMatches = !q || text.indexOf(q) !== -1 || (compactQ && compactText.indexOf(compactQ) !== -1);
              var directMatches = !buyableOnly || hasDirect;
              var show = groupMatches && queryMatches && directMatches;
              art.classList.toggle('hidden', !show);
              if (show) {
                secVisible += 1;
                visibleParts += 1;
                if (hasDirect) visibleDirect += 1;
              }
            });

            sec.classList.toggle('hidden', secVisible === 0);
            var badge = sec.querySelector('[data-de-section-count]');
            if (badge) {
              var orig = badge.getAttribute('data-de-section-count') || String(articles.length);
              badge.textContent = (q || selectedGroup || buyableOnly)
                ? (secVisible + ' / ' + orig + ' ${escapeHtml(t('common.parts'))}')
                : (orig + ' ${escapeHtml(t('common.parts'))}');
            }
            if (secVisible > 0) {
              visibleSections += 1;
              if (autoOpenMatches && (q || selectedGroup || buyableOnly)) {
                sec.open = true;
              }
            }
          });

          var hasActiveFilter = Boolean(q || selectedGroup || buyableOnly);
          if (resetBtn) resetBtn.classList.toggle('hidden', !hasActiveFilter);
          if (emptyBox) emptyBox.classList.toggle('hidden', visibleParts > 0);
          if (statusEl) {
            statusEl.textContent = visibleParts + ' von ' + totalAll + ' Teilen in ' + visibleSections + ' Baugruppen · ' + visibleDirect + ' direkt bestellbar';
          }
        }

        function resetFilters() {
          if (searchInput) searchInput.value = '';
          if (selectEl) selectEl.value = '';
          buyableOnly = false;
          if (buyableBtn) {
            buyableBtn.setAttribute('data-de-buyable-only', 'false');
            buyableBtn.setAttribute('aria-pressed', 'false');
            buyableBtn.classList.remove('border-emerald-500', 'bg-emerald-500/20', 'text-emerald-200');
          }
          sectionEls.forEach(function (sec, idx) { sec.open = idx === 0; });
          applyFilters(false);
        }

        if (searchInput) searchInput.addEventListener('input', function () { applyFilters(true); });
        if (selectEl) selectEl.addEventListener('change', function () { applyFilters(true); });
        if (buyableBtn) {
          buyableBtn.addEventListener('click', function () {
            buyableOnly = !buyableOnly;
            buyableBtn.setAttribute('data-de-buyable-only', buyableOnly ? 'true' : 'false');
            buyableBtn.setAttribute('aria-pressed', buyableOnly ? 'true' : 'false');
            buyableBtn.classList.toggle('border-emerald-500', buyableOnly);
            buyableBtn.classList.toggle('bg-emerald-500/20', buyableOnly);
            buyableBtn.classList.toggle('text-emerald-200', buyableOnly);
            applyFilters(true);
          });
        }
        if (resetBtn) resetBtn.addEventListener('click', resetFilters);
        if (emptyResetBtn) emptyResetBtn.addEventListener('click', resetFilters);

        document.querySelectorAll('[data-de-sections-toggle]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            var shouldOpen = btn.getAttribute('data-de-sections-toggle') === 'open';
            sectionEls.forEach(function (sec) {
              if (!sec.classList.contains('hidden')) sec.open = shouldOpen;
            });
          });
        });

        try {
          var params = new URLSearchParams(window.location.search);
          var initialGroup = params.get('baugruppe');
          if (initialGroup && selectEl) {
            var matchOpt = Array.prototype.slice.call(selectEl.options).find(function (o) {
              return o.value === initialGroup || o.value.toLowerCase() === initialGroup.toLowerCase();
            });
            if (matchOpt) {
              selectEl.value = matchOpt.value;
              applyFilters(true);
            }
          } else if (window.location.hash && /^#baugruppe-\\d+$/.test(window.location.hash)) {
            var targetSec = document.getElementById(window.location.hash.slice(1));
            if (targetSec && targetSec.tagName === 'DETAILS') targetSec.open = true;
          }
        } catch (e) {}
      })();
    </script>
  ` : '';

  const body = `
    <section class="space-y-3">
      ${renderGermanBreadcrumbs(breadcrumbItems)}
      <h1 class="text-3xl font-extrabold text-white tracking-tight">${escapeHtml(t('parts.title', { model: model.model_name }))}</h1>
      <p class="text-sm text-gray-300 max-w-3xl leading-relaxed">${escapeHtml(t('parts.lead'))}</p>
      <p class="text-2xs text-gray-400">${escapeHtml(t('model.partsCount', { count: totalParts, sections: sections.length }))} · <span class="text-emerald-300 font-semibold">${directBuyablePartsCount} direkt bestellbar</span></p>
      <div class="flex flex-wrap gap-2 text-2xs">
        <a href="${escapeHtml(modelPath)}" class="inline-flex min-h-[44px] items-center text-orange-400 hover:underline">← ${escapeHtml(t('common.back'))} STIHL ${escapeHtml(model.model_name)}</a>
        <a href="/${escapeHtml(categorySlug)}/${escapeHtml(getSafeModelSlug(model))}/onderdelen/" hreflang="nl-NL" lang="nl" class="inline-flex min-h-[44px] items-center text-gray-400 hover:underline">${escapeHtml(t('model.switchToDutch'))}</a>
      </div>
    </section>

    ${chainInstructionVideoHtml}
    ${configSelectorHtml}
    ${variantNoticeHtml}
    ${configNoticeHtml}

    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-4 space-y-1 text-2xs text-gray-300">
      <p>${escapeHtml(t('parts.diagramHint'))}</p>
      <p class="text-gray-400">${escapeHtml(t('parts.oemNote'))}</p>
      <p class="text-amber-300/90">${escapeHtml(t('evidence.explainer'))}</p>
      <p class="text-amber-300/90" data-psl-compat-note="true">Ein gemerktes Teil ist nie automatisch kompatibel; maßgeblich sind die belegten Fitments. Merken und Beobachten bleibt lokal auf diesem Gerät.</p>
      <p class="text-gray-500 border-t border-gray-800 pt-2"><strong class="text-gray-300">${escapeHtml(t('glossary.title'))}:</strong> ${escapeHtml(t('glossary.body'))}</p>
    </section>

    ${startInstructionVideoHtml}
    ${visualFinderHtml}
    ${diagramViewerHtml}
    ${filterBarHtml}

    <div id="de-parts-sections" class="space-y-2 scroll-mt-20">
      ${sectionsHtml}
    </div>

    ${dePartsFilterScriptHtml}
    ${PARTS_CONTROLS_SCRIPT_HTML}
    ${renderAffiliateDisclosureHtml({ locale: 'de-DE' })}
  `;

  const jsonLdData = buildGermanJsonLd({
    path,
    name: t('parts.title', { model: model.model_name }),
    description: t('parts.description', { model: model.model_name }),
    breadcrumbs: renderGermanBreadcrumbItems(breadcrumbItems)
  });
  if (chainInstructionVideo) {
    appendInstructionVideoJsonLd(jsonLdData, { video: chainInstructionVideo.key, locale: 'de-DE' });
  }
  if (startInstructionVideo) {
    appendInstructionVideoJsonLd(jsonLdData, { video: startInstructionVideo.key, locale: 'de-DE' });
  }

  const indexableParts = isDeIndexableModel(model) && hasCatalogParts;
  return renderGermanDocument({
    title: `${t('parts.metaTitle', { model: model.model_name })} | STIHLDecoder`,
    description: t('parts.description', { model: model.model_name }),
    path,
    neutralPath: `/${categorySlug}/${getSafeModelSlug(model)}/onderdelen/`,
    bodyHtml: body,
    jsonLdData,
    existsInBothLanguages: indexableParts,
    robotsContent: indexableParts ? null : 'noindex, follow'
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
    .filter(model => Boolean(model) && isDePublishedModel(model));
  const uniquePilotModels = [...new Map(pilotModels.map(model => [getSafeModelSlug(model), model])).values()];
  const resolvedOffers = resolveGermanOffers({ partNumber: normalized, partName });

  const serviceKits = Array.isArray(SERVICE_KITS_REGISTRY?.kits) ? SERVICE_KITS_REGISTRY.kits : [];
  const exactServiceKit = serviceKits.find(kit => String(kit?.part_number || '').replace(/[^0-9A-Z]/gi, '') === normalized) || null;
  const containingServiceKits = exactServiceKit
    ? []
    : serviceKits.filter(kit => Array.isArray(kit?.loose_parts) && kit.loose_parts.some(lp => String(lp?.part_number || '').replace(/[^0-9A-Z]/gi, '') === normalized)).slice(0, 4);

  const serviceKitHtml = exactServiceKit ? `
    <section class="bg-gray-900 border border-emerald-700/40 rounded-2xl p-5 space-y-2 text-xs">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-base font-bold text-white">Offizielles STIHL Service Kit ${escapeHtml(exactServiceKit.kit_number || '')}</h2>
        <span class="px-2 py-0.5 rounded bg-emerald-950/60 border border-emerald-700/50 text-emerald-300 text-2xs font-bold">Vollständiges Wartungsset</span>
      </div>
      <p class="text-gray-300">${escapeHtml(exactServiceKit.title || `STIHL Service Kit ${exactServiceKit.kit_number || ''}`)}</p>
      ${Array.isArray(exactServiceKit.contents) && exactServiceKit.contents.length > 0
        ? `<p class="text-gray-400"><strong class="text-gray-200">Inhalt:</strong> ${escapeHtml(exactServiceKit.contents.join(', '))}</p>`
        : ''}
      ${exactServiceKit.official_source_url
        ? `<p><a href="${escapeHtml(exactServiceKit.official_source_url)}" target="_blank" rel="noopener noreferrer" class="text-orange-400 hover:underline font-semibold">Offizielle STIHL Produktquelle ↗</a></p>`
        : ''}
    </section>` : (containingServiceKits.length > 0 ? `
    <section class="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-2 text-xs">
      <h2 class="text-base font-bold text-white">Enthalten in folgenden STIHL Wartungssets (Service Kits)</h2>
      <p class="text-gray-400">Einzelteil ${escapeHtml(displayNumber)} wird im Rahmen der folgenden vollständigen STIHL Service Kits geführt (Einzelteil und Komplettset bleiben getrennt):</p>
      <ul class="grid grid-cols-1 sm:grid-cols-2 gap-2">
        ${containingServiceKits.map((kit) => {
          const kitPartNo = String(kit.part_number || '').replace(/[^0-9A-Z]/gi, '');
          const kitFormatted = kit.part_number_formatted || kitPartNo;
          return `<li class="bg-gray-950 border border-gray-800 rounded-xl p-3 space-y-1">
            <p class="font-bold text-white">Service Kit ${escapeHtml(kit.kit_number || '')} · <span class="font-mono text-orange-400">${escapeHtml(kitFormatted)}</span></p>
            ${Array.isArray(kit.contents) && kit.contents.length > 0 ? `<p class="text-2xs text-gray-400">Inhalt: ${escapeHtml(kit.contents.join(', '))}</p>` : ''}
            ${kitPartNo ? `<a href="${escapeHtml(getDePartPath(kitPartNo))}" class="inline-block text-orange-400 hover:underline font-semibold">Komplettset ansehen →</a>` : ''}
          </li>`;
        }).join('')}
      </ul>
    </section>` : '');

  const breadcrumbItems = [
    { name: t('common.home'), path: HOME_PATH },
    { name: t('common.parts'), path: SEARCH_PATH },
    { name: displayNumber, path }
  ];

  const body = `
    <section class="space-y-3">
      ${renderGermanBreadcrumbs(breadcrumbItems)}
      <button type="button" id="de-back-to-search-results" data-de-back-to-search="true" class="hidden min-h-[44px] items-center gap-1.5 px-3 py-2 rounded-lg bg-gray-900 border border-gray-700 text-gray-200 text-xs font-semibold hover:border-orange-500/60">← Zurück zu den Suchergebnissen</button>
      <h1 class="text-3xl font-extrabold text-white tracking-tight">${escapeHtml(t('part.title', { part: displayNumber }))}</h1>
      <p class="text-sm text-gray-300">${escapeHtml(partName)}</p>
      <div class="bg-gray-900/60 border border-gray-800 rounded-xl p-3 space-y-1" data-parts-list-actions="true">
        <p class="text-2xs text-gray-300">Teil lokal in Meine Maschinengarage merken oder beobachten.Ein gemerktes Teil ist nie automatisch kompatibel.</p>
        ${renderPartsListButtonsHtml({
          partNumber: normalized,
          partName,
          locale: 'de-DE',
          allowModelSelect: true,
          compatibleModels: uniquePilotModels.map((m) => ({ model_slug: getSafeModelSlug(m), model_name: m.model_name })),
          hasVerifiedOffer: false
        })}
      </div>
      <a href="/onderdeelnummer/${escapeHtml(normalized)}/" hreflang="nl-NL" lang="nl" class="text-2xs text-gray-400 hover:underline">${escapeHtml(t('model.switchToDutch'))} →</a>
    </section>

    <section id="kaufoptionen" class="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3 scroll-mt-20" data-de-buy-section="true">
      <h2 class="text-lg font-bold text-white">${escapeHtml(t('parts.buyTitle'))}</h2>
      ${renderGermanOfferBlock({ partNumber: normalized, partName, resolved: resolvedOffers, pageType: 'part_detail' })}
    </section>

    ${serviceKitHtml}

    ${uniquePilotModels.length > 0 ? `
    <section id="kompatible-modelle" class="space-y-2 text-xs scroll-mt-20">
      <h2 class="text-lg font-bold text-white">${escapeHtml(t('part.compatibleModels'))} (${uniquePilotModels.length})</h2>
      <ul class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        ${uniquePilotModels.map((model) => `<li class="bg-gray-900 border border-gray-800 rounded-xl p-3 flex items-center justify-between gap-2"><a href="${escapeHtml(getDeModelPath(model))}" class="text-orange-400 font-bold hover:underline">STIHL ${escapeHtml(model.model_name)}</a><a href="${escapeHtml(getDeModelPartsPath(model))}" class="text-2xs text-gray-300 hover:text-orange-300 hover:underline whitespace-nowrap">Ersatzteile →</a></li>`).join('')}
      </ul>
    </section>` : ''}

    <section class="bg-gray-900 border border-gray-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
      <div class="text-gray-300">Maschine über die Seriennummer bestimmen oder Wartungsdaten im Maschinenpass speichern:</div>
      <div class="flex flex-wrap gap-2">
        <a href="${DECODER_PATH}" class="px-3 py-1.5 rounded-lg bg-gray-800 hover:bg-gray-700 text-white font-semibold">Seriennummer prüfen →</a>
        <a href="${PASSPORT_PATH}" class="px-3 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-500 text-white font-semibold">Zum Maschinenpass →</a>
      </div>
    </section>

    ${PARTS_CONTROLS_SCRIPT_HTML}
    ${renderAffiliateDisclosureHtml({ locale: 'de-DE' })}
    <script data-de-part-detail-telemetry="true">
      (function() {
        var partNumber = ${JSON.stringify(String(normalized || ''))};
        var hasOffers = ${(resolvedOffers && ((resolvedOffers.direct_offers || []).length > 0 || (resolvedOffers.offers || []).length > 0)) ? 'true' : 'false'};
        function track(name, extra) {
          try { window.trackStihlEvent?.(name, Object.assign({ page_type: 'part_detail', part_number: partNumber, placement: 'part_detail', site_language: 'de-DE' }, extra || {})); } catch (e) {}
        }
        function onReady(fn) {
          if (document.readyState === 'complete' || document.readyState === 'interactive') setTimeout(fn, 120);
          else document.addEventListener('DOMContentLoaded', function() { setTimeout(fn, 120); }, { once: true });
        }
        onReady(function() {
          track('part_detail_view', { result_status: hasOffers ? 'HAS_BUY_OPTIONS' : 'NO_BUY_OPTIONS' });
          var back = document.getElementById('de-back-to-search-results');
          if (back) {
            var ref = '';
            try { ref = document.referrer || ''; } catch (e) {}
            var lastSearch = '';
            try { lastSearch = sessionStorage.getItem('stihl_last_parts_search') || ''; } catch (e) {}
            var cameFromSearch = /\\/de\\/ersatzteile\\//.test(ref);
            var hasStoredSearch = /^\\/de\\/ersatzteile\\//.test(lastSearch);
            if (cameFromSearch || hasStoredSearch) {
              back.classList.remove('hidden');
              back.classList.add('inline-flex');
              back.addEventListener('click', function() {
                if (cameFromSearch) { try { history.back(); return; } catch (e) {} }
                window.location.href = hasStoredSearch ? lastSearch : '/de/ersatzteile/';
              });
            }
          }
          if (!hasOffers) return;
          var section = document.querySelector('[data-de-buy-section="true"]');
          if (!section) return;
          var sent = false;
          function send() { if (sent) return; sent = true; track('buy_options_view', { result_status: 'BUY_OPTIONS_VISIBLE' }); }
          if (typeof IntersectionObserver === 'function') {
            var observer = new IntersectionObserver(function(entries) {
              entries.forEach(function(entry) { if (entry.isIntersecting) { send(); observer.disconnect(); } });
            }, { threshold: 0.2 });
            observer.observe(section);
          } else {
            send();
          }
        });
      })();
    </script>
    ${(() => {
      const totalOfferCountDe = countCompactBuyOptions(resolvedOffers, { locale: 'de-DE' });
      if (totalOfferCountDe === 0 && uniquePilotModels.length === 0) return '';
      return `
    <div data-sticky-mobile-cta="true" data-sticky-mobile-buy="true" class="sm:hidden fixed bottom-0 inset-x-0 z-30 bg-gray-950/95 border-t border-orange-500/40 px-3 py-2 flex items-center gap-2 shadow-[0_-8px_24px_rgba(0,0,0,.35)]">
      <a href="${totalOfferCountDe > 0 ? '#kaufoptionen' : '#kompatible-modelle'}" class="flex-1 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold" data-sticky-mobile-buy-link="true">
        ${totalOfferCountDe > 0 ? `🛒 Kaufoptionen ansehen (${totalOfferCountDe})` : '⚙️ Kompatible Modelle ansehen'}
      </a>
    </div>
    <style>@media (max-width:639px){ body:has([data-sticky-mobile-cta]) main{padding-bottom:5.5rem} body:has(#cookie-consent-banner) [data-sticky-mobile-cta]{display:none} }</style>`;
    })()}
  `;

  const hasCustomPartName = Boolean(partName && partName !== displayNumber && partName !== normalized);
  const seoTitle = hasCustomPartName
    ? `STIHL ${displayNumber} ${partName} | STIHLDecoder`
    : t('part.title', { part: displayNumber });
  const seoDescription = trimMeta(
    hasCustomPartName
      ? `STIHL ${displayNumber} (${partName})${uniquePilotModels.length > 0 ? ` für ${uniquePilotModels.length} kompatible STIHL-Modelle` : ''}: Baugruppen, kompatible Maschinen und geprüfte Kaufoptionen mit Lieferstatus für Deutschland.`
      : t('part.description', { part: displayNumber })
  );
  const hasPartSubstance = isDePartQualifiedForIndexation(normalized, database);

  const jsonLdData = buildGermanJsonLd({
    path,
    name: seoTitle,
    description: seoDescription,
    breadcrumbs: renderGermanBreadcrumbItems(breadcrumbItems)
  });

  return renderGermanDocument({
    title: seoTitle,
    description: seoDescription,
    path,
    neutralPath: `/onderdeelnummer/${normalized}/`,
    bodyHtml: body,
    robotsContent: hasPartSubstance ? getDeRobotsContent() : 'noindex, follow',
    jsonLdData
  });
}

function renderDecoderResult(result, database, rawInput = '') {
  if (!result) return '';
  if (!result.success) {
    if (result.isCounterfeit || result.riskLevel === 'SUSPECT_SERIAL') {
      return `<div class="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-5 space-y-2 text-xs" data-de-decoder-result="counterfeit">
        <h2 class="text-lg font-bold text-amber-300">${escapeHtml(t('decoder.counterfeitTitle'))}</h2>
        <p class="text-gray-200 leading-relaxed">${escapeHtml(t('decoder.counterfeitBody'))}</p>
      </div>`;
    }
    const cleanRaw = String(rawInput || '').trim();
    const digitsOnly = cleanRaw.replace(/[^0-9]/g, '');
    const looksLikeModel = /[a-z]/i.test(cleanRaw) && cleanRaw.length >= 2;
    const looksLikePartNumber = digitsOnly.length === 11;
    const modelSearchHref = cleanRaw ? `${SEARCH_PATH}?q=${encodeURIComponent(cleanRaw)}` : SEARCH_PATH;
    const partsSearchHref = cleanRaw ? `/de/ersatzteile/?q=${encodeURIComponent(cleanRaw)}` : '/de/ersatzteile/';
    return `<div class="bg-red-500/10 border border-red-500/30 rounded-2xl p-5 space-y-3 text-xs text-red-200" data-de-decoder-result="error">
      <p class="font-semibold">${escapeHtml(result.error || t('decoder.invalid'))}</p>
      <p class="text-2xs text-gray-300 leading-relaxed">
        ${looksLikePartNumber
          ? 'Hinweis: Eine 11-stellige Nummer ist meist eine STIHL-Ersatzteilnummer und keine Maschinen-Seriennummer.'
          : (looksLikeModel
            ? `Hinweis: „${escapeHtml(cleanRaw)}“ sieht nach einer Modellbezeichnung aus, nicht nach einer 9-stelligen Seriennummer.`
            : 'Hinweis: Eine STIHL-Seriennummer hat in der Regel 9 Ziffern; eine 11-stellige Nummer ist eine Ersatzteilnummer.')}
      </p>
      <div class="flex flex-wrap gap-2 pt-1" data-de-decoder-error-actions="true">
        ${looksLikeModel ? `<a href="${escapeHtml(modelSearchHref)}" class="inline-flex min-h-[44px] items-center px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold transition">Modell „${escapeHtml(cleanRaw)}“ suchen →</a>` : ''}
        <a href="${escapeHtml(partsSearchHref)}" class="inline-flex min-h-[44px] items-center px-4 py-2 rounded-xl ${looksLikePartNumber ? 'bg-orange-600 hover:bg-orange-500 text-white font-bold' : 'bg-gray-900 hover:bg-gray-800 border border-gray-700 text-gray-200 font-semibold'} text-xs transition">In der Teilesuche öffnen →</a>
        <a href="${SEARCH_PATH}" class="inline-flex min-h-[44px] items-center px-4 py-2 rounded-xl bg-gray-900 hover:bg-gray-800 border border-gray-700 text-gray-200 text-xs font-semibold transition">${escapeHtml(t('decoder.toModelSearch'))} →</a>
      </div>
    </div>`;
  }

  const rows = [];
  const push = (label, value) => {
    if (value === null || value === undefined || value === '') return;
    rows.push({ label, value: String(value) });
  };

  let matchedModelRecord = null;
  let statusBadgeHtml = `<span class="px-2 py-0.5 rounded-full border border-gray-700 bg-gray-800 text-gray-300 text-3xs font-semibold">${escapeHtml(t('decoder.formatOnly'))}</span>`;
  let historicalNoticeHtml = '';
  let aliasNoticeHtml = '';
  let supportedRangeNoticeHtml = '';
  let decoderTechPreviewHtml = '';

  if (result.type === 'SERIAL_NUMBER') {
    const isRangeSuggestion = Boolean(result.suggestionOnly && result.supportedRange);
    const matchedName = result.exactModel || result.confirmedModel || (isRangeSuggestion ? null : (result.resolvedModel || (result.identityStatus !== 'MODEL_NOT_IDENTIFIED' ? result.model : null)));
    if (result.canonicalModelPath) {
      const slugMatch = result.canonicalModelPath.split('/').filter(Boolean).pop();
      matchedModelRecord = findModelBySlug(slugMatch, database);
    }
    if (!matchedModelRecord && matchedName) {
      matchedModelRecord = (database.models || []).find(m => String(m.model_name || '').toLowerCase() === String(matchedName).toLowerCase()) || null;
    }

    const hasOfficialAnchor = Boolean(result.officialAnchor);
    const hasConfirmedOrExact = Boolean(hasOfficialAnchor || result.exactModel || result.confirmedModel || result.identityStatus === 'EXACT_MODEL_IDENTIFIED' || result.identityStatus === 'USER_CONFIRMED_MODEL');
    const isHistoricalRange = Boolean(!hasConfirmedOrExact && (result.identityStatus === 'PROBABLE_MODEL_SERIES' || result.probableModelSeries));

    if (hasOfficialAnchor) {
      statusBadgeHtml = `<span class="px-2 py-0.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 text-3xs font-semibold" data-de-decoder-badge="official">${escapeHtml(t('decoder.badgeOfficial'))}</span>`;
    } else if (hasConfirmedOrExact) {
      statusBadgeHtml = `<span class="px-2 py-0.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 text-3xs font-semibold" data-de-decoder-badge="confirmed">${escapeHtml(t('decoder.badgeConfirmed'))}</span>`;
    } else if (isRangeSuggestion) {
      statusBadgeHtml = `<span class="px-2 py-0.5 rounded-full border border-amber-500/40 bg-amber-500/15 text-amber-300 text-3xs font-semibold" data-de-decoder-badge="supported-range">${escapeHtml(t('decoder.badgeSupportedRange'))}</span>`;
    } else if (isHistoricalRange) {
      statusBadgeHtml = `<span class="px-2 py-0.5 rounded-full border border-amber-500/40 bg-amber-500/15 text-amber-300 text-3xs font-semibold" data-de-decoder-badge="historical">${escapeHtml(t('decoder.badgeHistorical'))}</span>`;
    }

    if (isRangeSuggestion && result.supportedRange) {
      const candidates = Array.isArray(result.modelAssist?.candidates) ? result.modelAssist.candidates : [];
      const confirmLinks = candidates.map((c) => {
        const confirmName = c.confirm_name || c.name;
        const displayName = c.display_name || c.name;
        let href = `${DECODER_PATH}?nr=${encodeURIComponent(result.cleaned || result.inputSerial || '')}&bestaetigen=${encodeURIComponent(confirmName)}`;
        if (c.variant_unconfirmed) {
          href += `&ausfuehrung=${encodeURIComponent(displayName)}&ausfuehrungUnbestaetigt=1`;
        }
        return `<a href="${escapeHtml(href)}" class="inline-flex px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold transition" data-de-confirm-model="${escapeHtml(confirmName)}" data-de-range-variant-unconfirmed="${c.variant_unconfirmed ? 'true' : 'false'}">${escapeHtml(t('decoder.confirmModel'))}: ${escapeHtml(displayName)}${c.variant_unconfirmed ? ` (${escapeHtml(t('decoder.variantUnconfirmed'))})` : ''}</a>`;
      }).join('');
      const rangeOnly = result.modelAssist?.rangeOnlyModel
        ? `<p class="text-2xs text-amber-200/90" data-de-range-only-model="true">${escapeHtml(t('decoder.rangeOnlyModel', { model: result.modelAssist.rangeOnlyModelName || result.probableModelSeries || '' }))}</p>`
        : '';
      supportedRangeNoticeHtml = `<div class="bg-amber-500/10 border border-amber-500/30 rounded-xl p-4 space-y-2" data-de-range-suggestion="true">
        <p class="text-2xs text-amber-200 leading-relaxed">${escapeHtml(t('decoder.supportedRangeNote'))}</p>
        ${rangeOnly}
        ${confirmLinks ? `<div class="flex flex-wrap gap-2">${confirmLinks}</div>` : ''}
      </div>`;
    } else if (result.variantUnconfirmed && result.enteredVariant) {
      supportedRangeNoticeHtml = `<p class="text-2xs text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-xl p-3 leading-relaxed" data-de-variant-unconfirmed="true">${escapeHtml(t('decoder.confirmedVariantNotice', { variant: result.enteredVariant }))}</p>`;
    }

    if (result.inputAliasMatched && result.officialSerialNumber) {
      push(t('decoder.inputSerial'), result.inputSerial || result.cleaned);
      push(t('decoder.normalizedSerial'), result.officialSerialNumber);
      aliasNoticeHtml = `<p class="text-2xs text-cyan-300/90 bg-cyan-950/30 border border-cyan-500/30 rounded-lg px-3 py-2" data-de-alias-notice="true">${escapeHtml(t('decoder.aliasNotice', { type: result.inputAliasType || 'Schreibweise' }))}</p>`;
    } else {
      push(t('decoder.serial'), result.officialSerialNumber || result.cleaned || result.inputSerial);
    }

    if (matchedName) {
      push(t('decoder.matchedModel'), `STIHL ${matchedName}`);
    } else if (result.probableModelSeries) {
      push(isRangeSuggestion ? t('decoder.supportedRange') : t('decoder.probableSeries'), result.probableModelSeries);
    }

    if (result.variantUnconfirmed && result.enteredVariant) {
      push(t('decoder.variantUnconfirmed'), result.enteredVariant);
    } else if (result.variantIntelligence?.suffix || (matchedName && matchedModelRecord?.model_name && matchedName !== matchedModelRecord.model_name)) {
      const featureLabels = (result.variantIntelligence?.features || []).map(f => f.code).join(', ');
      push(t('decoder.variant'), featureLabels ? `${matchedName || result.variantIntelligence.variant_name} (${featureLabels})` : (result.variantIntelligence?.variant_name || matchedName));
    }

    push(t('model.seriesCode'), result.seriesCode || matchedModelRecord?.series_code);
    push(t('decoder.factoryCode'), result.factory?.code);
    push(t('decoder.factoryLocation'), result.factory?.location);
    push(t('decoder.factoryCountry'), getDeFactoryCountryLabel(result.factory?.country));

    let estimatedPeriodText = null;
    if (result.chronology?.year) {
      push(t('decoder.buildYear'), String(result.chronology.year));
    } else {
      estimatedPeriodText = formatDeYearPeriod(result.estimatedYears || result.chronology?.yearRange);
      if (estimatedPeriodText) push(t('decoder.estimatedPeriod'), estimatedPeriodText);
    }
    const modelPeriodText = formatDeYearPeriod(matchedModelRecord?.production_years || result.productionPeriod);
    if (modelPeriodText && modelPeriodText !== estimatedPeriodText) {
      push(t('model.productionPeriod'), modelPeriodText);
    }

    const driveLabel = translateDriveDisplayDe(result.fuel_type_label || result.fuel_type, matchedModelRecord);
    if (driveLabel && driveLabel !== t('common.notDocumented')) {
      push(t('decoder.driveLabel'), driveLabel);
    }

    push(t('decoder.identityStatus'), DE_IDENTITY_STATUS_LABELS[result.identityStatus] || getDeEvidenceStatusLabel(result.identityStatus));
    push(t('decoder.confidence'), DE_CONFIDENCE_LABELS[result.confidence] || DE_CONFIDENCE_LABELS[result.serialResolution?.confidence] || t('common.notDocumented'));

    if (result.officialAnchor) {
      const sourceText = result.officialAnchor.source === 'imported_my_stihl_serial'
        ? 'Archivierte MY-STIHL-Produktzuordnung'
        : (result.officialAnchor.source || 'Offizieller STIHL-Nachweis');
      push(t('decoder.verificationSource'), sourceText);
      if (result.officialAnchor.verifiedAt) {
        push(t('decoder.verificationDate'), formatDeIsoDate(result.officialAnchor.verifiedAt));
      }
      historicalNoticeHtml = `<p class="text-2xs text-amber-200/90 bg-amber-950/30 border border-amber-500/30 rounded-lg px-3 py-2" data-de-historical-verification="true">${escapeHtml(t('decoder.historicalLookupNote'))}${result.officialAnchor.verifiedAt ? ` (${escapeHtml(t('decoder.verificationDate'))}: ${escapeHtml(formatDeIsoDate(result.officialAnchor.verifiedAt))})` : ''}</p>`;
    }

    if (result.technicalSpecs && Object.keys(result.technicalSpecs).length > 0 && matchedModelRecord) {
      const previewRows = buildGermanSpecRows(matchedModelRecord, database).slice(0, 6);
      if (previewRows.length > 0) {
        decoderTechPreviewHtml = `<div class="pt-2 border-t border-gray-800 space-y-2" data-de-decoder-specs="true">
          <h3 class="text-xs font-bold text-gray-300">${escapeHtml(t('decoder.modelSpecsSummary'))}</h3>
          ${renderSpecCards(previewRows)}
        </div>`;
      }
    }
  } else if (result.type === 'PART_NUMBER') {
    push(t('common.partNumber'), result.formattedPartNo || result.cleaned);
    push(t('decoder.partFamily'), result.familyDetails?.modelGroup || result.modelGroup);
    push('Katalog', result.catalogPart?.part_name_de || PartNameNormalizer.normalizeGermanDisplayName(result.catalogPart?.part_name_raw || result.catalogPart?.part_name || '', result.catalogPart?.part_number || result.cleaned || ''));
    statusBadgeHtml = `<span class="px-2 py-0.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 text-3xs font-semibold">${escapeHtml(t('decoder.partResult'))}</span>`;
  } else if (result.type === 'MODEL_DECODE') {
    push(t('common.model'), result.model);
    push(t('model.seriesCode'), result.seriesCode);
    push(t('decoder.identityStatus'), DE_IDENTITY_STATUS_LABELS[result.identityStatus] || getDeEvidenceStatusLabel(result.identityStatus));
    if (result.modelSlug) matchedModelRecord = findModelBySlug(result.modelSlug, database);
    if (matchedModelRecord) {
      statusBadgeHtml = `<span class="px-2 py-0.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 text-3xs font-semibold">${escapeHtml(t('decoder.badgeConfirmed'))}</span>`;
    }
  }

  const modelLink = (() => {
    const ctaLinks = [];
    if (matchedModelRecord && isDePublishedModel(matchedModelRecord)) {
      const slug = getSafeModelSlug(matchedModelRecord);
      const deModelPath = getDeModelPath(matchedModelRecord);
      const dePartsPath = getDeModelPartsPath(matchedModelRecord);
      ctaLinks.push(`<a href="${escapeHtml(deModelPath)}" class="inline-flex px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-sm font-bold transition">${escapeHtml(t('decoder.learnMore'))} →</a>`);
      if (dePartsPath && PartCatalogResolver.hasPartsForModel(matchedModelRecord, database)) {
        ctaLinks.push(`<a href="${escapeHtml(dePartsPath)}" class="inline-flex px-4 py-2.5 rounded-xl bg-gray-800 hover:bg-gray-700 border border-gray-700 text-gray-200 text-sm font-bold transition">${escapeHtml(t('decoder.partsButton'))} →</a>`);
      }
      const serialParam = result.officialSerialNumber || result.cleaned || '';
      const passHash = serialParam
        ? `#maak=${encodeURIComponent(slug)}&seriennummer=${encodeURIComponent(serialParam)}`
        : `#maak=${encodeURIComponent(slug)}`;
      ctaLinks.push(`<a href="${PASSPORT_PATH}${escapeHtml(passHash)}" class="inline-flex px-4 py-2.5 rounded-xl bg-gray-800 hover:bg-gray-700 border border-orange-500/40 text-orange-300 text-sm font-bold transition">📄 ${escapeHtml(t('decoder.passportButton'))}</a>`);
      ctaLinks.push(`<a href="/de/meine-maschinen/#dossier-grid" class="inline-flex px-4 py-2.5 rounded-xl bg-gray-900 hover:bg-gray-800 border border-gray-700 text-gray-200 text-sm font-bold transition">🏠 Meine Maschinengarage →</a>`);
    }
    if (result.type === 'PART_NUMBER' && result.cleaned) {
      ctaLinks.push(`<a href="${escapeHtml(getDePartPath(result.cleaned))}" class="inline-flex min-h-[44px] items-center px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-sm font-bold transition">${escapeHtml(t('parts.partDetail'))} →</a>`);
      ctaLinks.push(`<a href="/de/ersatzteile/?q=${encodeURIComponent(result.cleaned)}" class="inline-flex min-h-[44px] items-center px-4 py-2.5 rounded-xl bg-gray-800 hover:bg-gray-700 border border-gray-700 text-gray-200 text-sm font-bold transition">In der Teilesuche öffnen →</a>`);
    }
    return ctaLinks.length > 0 ? `<div class="flex flex-wrap gap-2">${ctaLinks.join('')}</div>` : '';
  })();

  const partNumberRouteNoticeHtml = result.type === 'PART_NUMBER' && result.cleaned
    ? `<div class="bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-4 space-y-2" data-de-decoder-part-redirect="true">
        <p class="text-xs text-emerald-200 font-semibold">Erkannt: Das ist eine STIHL-Ersatzteilnummer (keine Maschinen-Seriennummer).</p>
        <p class="text-2xs text-gray-300">Öffne die Teile-Detailseite für kompatible Modelle oder prüfe direkt verfügbare Angebote für Deutschland:</p>
        ${renderGermanOfferBlock({
          partNumber: result.cleaned,
          partName: result.catalogPart?.part_name_de || result.catalogPart?.part_name || '',
          compact: true,
          withDisclosure: false,
          sectionContext: 'serial_decoder_part_redirect',
          trackingMode: 'search_results',
          pageType: 'search'
        })}
      </div>`
    : '';

  const hint = result.type === 'SERIAL_NUMBER'
    ? t('decoder.modelHint')
    : (result.type === 'PART_NUMBER' ? t('decoder.partHint') : '');

  const noModelNotice = result.type === 'SERIAL_NUMBER' && result.identityStatus === 'MODEL_NOT_IDENTIFIED' && !matchedModelRecord
    ? `<div class="pt-2 border-t border-gray-800 space-y-1 text-xs">
        <p class="text-white font-bold">${escapeHtml(t('decoder.noModelTitle'))}</p>
        <p class="text-gray-300">${escapeHtml(t('decoder.noModelBody'))}</p>
      </div>`
    : '';

  // Phase 135: when a serial does not confirm a model, offer an honest, direct
  // next step. The model name must come from the type plate; the serial number
  // is never copied into the model query field.
  const showsManualModelFallback = result.type === 'SERIAL_NUMBER'
    && !matchedModelRecord
    && result.identityStatus !== 'USER_CONFIRMED_MODEL'
    && !result.exactModel && !result.confirmedModel
    && !result.canonicalModelPath;
  const manualModelFallbackHtml = showsManualModelFallback
    ? `<div class="pt-3 mt-1 border-t border-gray-800 space-y-2 text-xs" data-de-decoder-fallback="manual-model">
        <h3 class="text-sm font-bold text-white">${escapeHtml(t('decoder.manualModelTitle'))}</h3>
        <p class="text-gray-300 leading-relaxed">${escapeHtml(t('decoder.manualModelBody'))}</p>
        <form action="${SEARCH_PATH}" method="get" class="flex flex-col sm:flex-row sm:items-end gap-2" role="search">
          <label class="flex-1 block space-y-1">
            <span class="text-2xs text-gray-400 block">${escapeHtml(t('decoder.manualModelLabel'))}</span>
            <input type="search" name="q" value="" placeholder="${escapeHtml(t('decoder.manualModelPlaceholder'))}" autocomplete="off" enterkeyhint="search" class="w-full px-3 py-2.5 rounded-xl bg-gray-950 border border-gray-700 text-white text-base focus:outline-none focus:ring-2 focus:ring-orange-500/70">
          </label>
          <button type="submit" class="px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-sm font-bold transition min-h-[44px]">${escapeHtml(t('decoder.manualModelSubmit'))}</button>
        </form>
        <a href="${SEARCH_PATH}" class="inline-flex min-h-[44px] items-center text-orange-400 hover:underline font-semibold" data-de-decoder-model-search-link="true">${escapeHtml(t('decoder.toModelSearch'))} →</a>
      </div>`
    : '';

  return `<div class="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3 text-xs" data-de-decoder-result="${escapeHtml(result.type || 'unknown')}">
    <div class="flex flex-wrap items-center gap-2">
      <h2 class="text-lg font-bold text-white">${escapeHtml(t('decoder.resultTitle'))}</h2>
      <span class="px-2 py-0.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 text-3xs font-semibold">${escapeHtml(t('decoder.formatValid'))}</span>
      ${statusBadgeHtml}
    </div>
    ${aliasNoticeHtml}
    ${historicalNoticeHtml}
    ${supportedRangeNoticeHtml}
    ${partNumberRouteNoticeHtml}
    <dl class="grid grid-cols-1 sm:grid-cols-2 gap-2">
      ${rows.map(row => `<div class="bg-gray-950/70 border border-gray-800 rounded-lg p-3">
        <dt class="text-2xs text-gray-400">${escapeHtml(row.label)}</dt>
        <dd class="text-sm font-bold text-white break-words">${escapeHtml(row.value)}</dd>
      </div>`).join('')}
    </dl>
    ${decoderTechPreviewHtml}
    ${hint ? `<p class="text-2xs text-gray-400 leading-relaxed">${escapeHtml(hint)}</p>` : ''}
    ${noModelNotice}
    ${manualModelFallbackHtml}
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
export function renderGermanDecoderPage(database = {}, { input = '', confirmedModel = '', rangeVariant = '', rangeVariantUnconfirmed = false } = {}) {
  const trimmed = String(input || '').trim();
  const decodeOptions = {
    ...(confirmedModel ? { confirmedModel: String(confirmedModel).trim() } : {}),
    ...(confirmedModel && rangeVariantUnconfirmed ? { rangeVariant: String(rangeVariant || '').trim(), rangeVariantUnconfirmed: true } : {})
  };
  const result = trimmed ? decodeStihlCode(trimmed, database, decodeOptions) : null;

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
        <input type="text" name="nr" value="${escapeHtml(trimmed)}" placeholder="${escapeHtml(t('decoder.placeholder'))}" inputmode="text" enterkeyhint="search" autocomplete="off" class="w-full min-h-[44px] px-3 py-3 rounded-xl bg-gray-950 border border-gray-700 text-white text-base font-mono tracking-wide focus:outline-none focus:ring-2 focus:ring-orange-500/70">
      </label>
      <div class="flex flex-wrap items-center gap-2">
        <button type="submit" class="min-h-[44px] px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-sm font-bold transition">${escapeHtml(t('decoder.submit'))}</button>
        <a href="${SEARCH_PATH}" class="inline-flex min-h-[44px] items-center px-3 py-2 rounded-xl bg-gray-950 border border-gray-800 text-gray-300 hover:text-white text-2xs font-semibold transition">Modellsuche →</a>
        <a href="/de/ersatzteile/" class="inline-flex min-h-[44px] items-center px-3 py-2 rounded-xl bg-gray-950 border border-gray-800 text-gray-300 hover:text-white text-2xs font-semibold transition">Teilesuche →</a>
      </div>
      <p class="text-2xs text-gray-400">9-stellig = Maschinen-Seriennummer · 11-stellig = Ersatzteilnummer · Modellname (z. B. HS 45) über die Modellsuche.</p>
      <div class="pt-1">
        ${renderInstructionVideoTriggerHtml({ locale: 'de-DE', placement: 'de_serial_search', variant: 'link' })}
      </div>
      <p class="text-3xs text-gray-500 leading-relaxed">${escapeHtml(t('decoder.sourceNote'))}</p>
    </form>

    ${trimmed && !result ? `<div class="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-5 text-xs text-amber-200">${escapeHtml(t('decoder.empty'))}</div>` : ''}
    ${renderDecoderResult(result, database, trimmed)}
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
  appendInstructionVideoJsonLd(jsonLdData, { locale: 'de-DE' });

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

/**
 * German STIHL Machine Passport & Meine Maschinen hub (/de/maschinenpass/ & /de/meine-maschinen/).
 * Uses the same localStorage keys and dossier manager as /stihl-paspoort/, with German copy,
 * market: 'DE' service kit offers, and without NL-only StopHeling theft coverage claims.
 *
 * @param {Object} database
 * @returns {string}
 */
export function renderGermanPassportPage(database = {}) {
  const path = PASSPORT_PATH;
  const canonicalUrl = `${PRIMARY_ORIGIN}${path}`;
  const breadcrumbItems = [
    { name: t('common.home'), path: HOME_PATH },
    { name: t('nav.passport'), path }
  ];
  const breadcrumbsHtml = renderGermanBreadcrumbs(breadcrumbItems);
  const jsonLdData = buildGermanJsonLd({
    path,
    name: t('passport.title'),
    description: t('passport.description'),
    breadcrumbs: renderGermanBreadcrumbItems(breadcrumbItems)
  });
  appendInstructionVideoJsonLd(jsonLdData, { locale: 'de-DE' });
  appendInstructionVideoJsonLd(jsonLdData, { video: 'chain-selection-stihl', locale: 'de-DE' });
  appendInstructionVideoJsonLd(jsonLdData, { video: INSTRUCTION_VIDEO_COLD_WARM_START_KEY, locale: 'de-DE' });
  appendInstructionVideoJsonLd(jsonLdData, { video: INSTRUCTION_VIDEO_START_CAUSES_KEY, locale: 'de-DE' });
  const alternates = isDeIndexApproved()
    ? { 'nl-NL': '/stihl-paspoort/', 'de-DE': path }
    : null;
  const seoMetaHtml = renderSeoMeta({
    title: t('passport.metaTitle'),
    description: t('passport.description'),
    canonicalUrl,
    ogType: 'website',
    robotsContent: getDeRobotsContent(),
    jsonLdData,
    alternates,
    ogLocale: 'de_DE',
    siteName: 'STIHLDecoder'
  });

  const models = getDePublishedModels(database);
  return renderPassportHubHtml({
    intent: {
      slug: 'maschinenpass',
      title: t('passport.title'),
      description: t('passport.description')
    },
    database,
    baseUrl: PRIMARY_ORIGIN,
    seoMetaHtml,
    breadcrumbsHtml,
    models,
    locale: 'de-DE',
    headerHtml: renderGermanHeader({ neutralPath: '/stihl-paspoort/' }),
    footerHtml: renderGermanFooter({ neutralPath: '/stihl-paspoort/' })
  });
}

export const GERMAN_ROUTES = Object.freeze({
  home: HOME_PATH,
  search: SEARCH_PATH,
  decoder: DECODER_PATH,
  passport: PASSPORT_PATH,
  legal: LEGAL_PATH
});
