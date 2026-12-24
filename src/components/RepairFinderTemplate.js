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
import { resolveRepairDriveProfile, REPAIR_DRIVE_PROFILES } from '../driveClassification.js';
import { getDeModelPath, getDeModelPartsPath, isDePublishedModel } from '../i18n/dePublication.js';
import { getAllRepairAuthorityEntries, getRepairAuthorityEntriesForModel } from '../repair/RepairAuthorityCatalog.js';
import { isPetrolChainsawForStartVideo } from './InstructionVideo.js';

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
  let selectedTechnicalSpecs = {};
  let driveInfo = null;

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
    selectedTechnicalSpecs = resolvedFields?.technicalSpecs || {};
    driveInfo = resolveRepairDriveProfile(selectedModel, selectedTechnicalSpecs);

    const offerLookup = (partNumber, partName) => {
      const multi = getPartAffiliateOffers(partNumber, partName, { market });
      const candidates = Array.isArray(multi?.direct_offers) ? multi.direct_offers : [];
      const valid = candidates.filter((o) => o && o.url && validateMarketAffiliateUrl(o.url, market).valid);
      return sortOffersForMarket(partitionOffersForMarket(valid, market).direct_offers, market);
    };

    const repairToParts = buildRepairToPartsLinks({
      slug: selectedSlug,
      technicalSpecs: selectedTechnicalSpecs,
      database,
      modelSections: selectedSections,
      offerLookup,
      locale: isGerman ? 'de-DE' : 'nl-NL'
    });

    selectedDiagnostics = buildRepairSymptomDiagnostics({
      model: selectedModel,
      technicalSpecs: selectedTechnicalSpecs,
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
    const fresh = ctx?.partNumber
      ? (() => {
          const multi = getPartAffiliateOffers(ctx.partNumber, '', { market });
          const cands = Array.isArray(multi?.direct_offers) ? multi.direct_offers : [];
          const val = cands.filter((o) => o && o.url && validateMarketAffiliateUrl(o.url, market).valid);
          return sortOffersForMarket(partitionOffersForMarket(val, market).direct_offers, market);
        })()
      : [];
    const direct = fresh.length > 0
      ? fresh
      : sortOffersForMarket((offers || []).filter((o) => o && o.url && o.is_direct && validateMarketAffiliateUrl(o.url, market).valid), market);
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

  const modelAuthorityGuides = selectedSlug ? getRepairAuthorityEntriesForModel(selectedSlug) : [];
  const allAuthorityGuides = getAllRepairAuthorityEntries();
  const isChainsawLike = Boolean(selectedDiagnostics?.is_chainsaw_like);
  const driveProfile = driveInfo?.profile || REPAIR_DRIVE_PROFILES.UNKNOWN;
  const driveBadgeLabel = driveInfo
    ? (isGerman ? driveInfo.label_de : driveInfo.label_nl)
    : (isGerman ? 'Unbekannter Antrieb' : 'Onbekende aandrijving');

  const startDiagnosisBase = isGerman ? '/de/ratgeber/stihl-motorsaege-springt-nicht-an/' : '/gidsen/stihl-kettingzaag-start-niet/';
  const showStartDiagnosisCta = Boolean(selectedModel && isPetrolChainsawForStartVideo(selectedModel));
  const startDiagnosisCtaHtml = showStartDiagnosisCta
    ? `<div class="bg-gray-900/70 border border-orange-500/35 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs" data-start-diagnosis-cta="true">
        <div class="space-y-1">
          <span class="text-2xs uppercase tracking-wide font-bold text-orange-400">${isGerman ? 'Startdiagnose' : 'Startdiagnose'}</span>
          <p class="text-gray-200 leading-relaxed">${isGerman
            ? `Passende, nachweislich kompatible Teile und sichere Prüfschritte für STIHL ${escapeHtml(selectedModel.model_name)} in der interaktiven Diagnosehilfe.`
            : `Bijpassende, aantoonbaar compatibele onderdelen en veilige controles voor STIHL ${escapeHtml(selectedModel.model_name)} in de interactieve diagnosehulp.`}</p>
        </div>
        <a href="${startDiagnosisBase}?${isGerman ? 'modell' : 'model'}=${encodeURIComponent(selectedSlug)}#diagnose" class="inline-flex items-center justify-center min-h-[44px] px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold whitespace-nowrap transition">${isGerman ? 'Diagnosehilfe öffnen →' : 'Open de diagnosehulp →'}</a>
      </div>`
    : '';
  const startDiagnosisOverviewLink = `<a href="${startDiagnosisBase}#diagnose" class="inline-flex items-center gap-2 rounded-xl border border-orange-500/30 bg-orange-950/20 px-4 py-3 text-xs font-bold text-orange-300 hover:border-orange-500/60 hover:underline" data-start-diagnosis-cta="overview">${isGerman ? 'Motorsäge springt nicht an? Zur interaktiven Startdiagnose →' : 'Kettingzaag start niet? Naar de interactieve startdiagnose →'}</a>`;

  const guidedTriagePayload = selectedModel && filteredSymptoms.length > 0
    ? filteredSymptoms.map((s) => ({
        id: s.id,
        title: s.title,
        causes: Array.isArray(s.possible_causes) ? s.possible_causes.slice(0, 3) : [],
        checks: Array.isArray(s.checks) ? s.checks.slice(0, 3) : [],
        parts: Array.isArray(s.parts)
          ? s.parts.slice(0, 4).map((p) => ({
              part_number: p.part_number,
              part_name: p.part_name,
              part_href: p.part_href || '',
              has_offer: Array.isArray(p.available_offers) && p.available_offers.some((o) => o && o.is_direct)
            }))
          : []
      }))
    : [];

  function renderDriveTriageFields() {
    if (!driveInfo || driveInfo.isUnknown) {
      return `
        <div class="sm:col-span-2 lg:col-span-3 bg-amber-950/35 border border-amber-700/50 rounded-xl p-3 text-amber-200 leading-relaxed">
          ${isGerman
            ? 'Für dieses Modell liegt noch keine eindeutige Antriebsklassifikation vor. Benzin-, Akku-, 230V- oder Kettenschmierungsfragen werden bewusst ausgeblendet.'
            : 'Voor dit model is de aandrijving nog niet eenduidig vastgesteld. Benzine-, accu-, 230V- en kettingsmeringsvragen worden daarom bewust onderdrukt.'}
        </div>
        <label class="space-y-1 block sm:col-span-2">
          <span class="font-bold text-gray-200 block">${isGerman ? '1. Allgemeine Sichtprüfung & Identifikation?' : '1. Algemene visuele controle & type-identificatie?'}</span>
          <select name="unknownDriveObservation" class="w-full min-h-[44px] px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white text-xs">
            <option value="unknown">${isGerman ? '— Unbekannt —' : '— Onbekend —'}</option>
            <option value="needs-identification">${isGerman ? 'Antriebsart / Typenschild zuerst prüfen' : 'Controleer eerst typeplaatje / aandrijving'}</option>
            <option value="visible-damage">${isGerman ? 'Sichtbarer mechanischer Schaden' : 'Zichtbare mechanische schade'}</option>
          </select>
        </label>
      `;
    }

    if (driveInfo.isManual) {
      return `
        <label class="space-y-1 block">
          <span class="font-bold text-gray-200 block">${isGerman ? '1. Mechanik & Antrieb frei beweglich?' : '1. Mechaniek & aandrijfdelen vrij beweeglijk?'}</span>
          <select name="mechanicalMovement" class="w-full min-h-[44px] px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white text-xs">
            <option value="unknown">${isGerman ? '— Unbekannt —' : '— Onbekend —'}</option>
            <option value="free">${isGerman ? 'Ja, läuft frei' : 'Ja, loopt vrij'}</option>
            <option value="jammed">${isGerman ? 'Nein, blockiert oder schwergängig' : 'Nee, klemt of loopt zwaar'}</option>
          </select>
        </label>
        <label class="space-y-1 block">
          <span class="font-bold text-gray-200 block">${isGerman ? '2. Zustand der Verschleißteile (Bürsten/Schneidwerk)?' : '2. Staat van slijtdelen (borstels/messen)?'}</span>
          <select name="wearCondition" class="w-full min-h-[44px] px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white text-xs">
            <option value="unknown">${isGerman ? '— Unbekannt —' : '— Onbekend —'}</option>
            <option value="good">${isGerman ? 'Guter Zustand' : 'In goede staat'}</option>
            <option value="worn">${isGerman ? 'Abgenutzt / beschädigt' : 'Versleten / beschadigd'}</option>
          </select>
        </label>
      `;
    }

    if (driveInfo.isCordedElectric) {
      return `
        <label class="space-y-1 block">
          <span class="font-bold text-gray-200 block">${isGerman ? '1. 230V-Netzspannung & Verlängerungskabel geprüft?' : '1. 230V-netspanning & verlengsnoer gecontroleerd?'}</span>
          <select name="powerSupply" class="w-full min-h-[44px] px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white text-xs">
            <option value="unknown">${isGerman ? '— Unbekannt —' : '— Onbekend —'}</option>
            <option value="yes">${isGerman ? 'Ja, 230V-Versorgung sicher vorhanden' : 'Ja, 230V-spanning gecontroleerd'}</option>
            <option value="no">${isGerman ? 'Nein / Kabel oder Steckdose unsicher' : 'Nee / snoer of stopcontact onzeker'}</option>
          </select>
        </label>
        <label class="space-y-1 block">
          <span class="font-bold text-gray-200 block">${isGerman ? '2. Netzkabel, Stecker & Sicherheitsschalter?' : '2. Aansluitsnoer, stekker & veiligheidsschakelaar?'}</span>
          <select name="cordCondition" class="w-full min-h-[44px] px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white text-xs">
            <option value="unknown">${isGerman ? '— Unbekannt —' : '— Onbekend —'}</option>
            <option value="ok">${isGerman ? 'Optisch unbeschädigt' : 'Visueel in orde'}</option>
            <option value="damaged">${isGerman ? 'Kabelknick / Schalter ohne Funktion' : 'Kabelbreuk of schakelaar weigert'}</option>
          </select>
        </label>
        <label class="space-y-1 block">
          <span class="font-bold text-gray-200 block">${isGerman ? '3. Motorverhalten & Überlastschutz?' : '3. Motorgedrag & overbelastingsbeveiliging?'}</span>
          <select name="electricBehavior" class="w-full min-h-[44px] px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white text-xs">
            <option value="unknown">${isGerman ? '— Unbekannt —' : '— Onbekend —'}</option>
            <option value="no-spin">${isGerman ? 'Motor brummt oder läuft nicht an' : 'Motor bromt of start niet'}</option>
            <option value="overheated">${isGerman ? 'Schaltet unter Last / Hitze ab' : 'Valt uit door overbelasting / hitte'}</option>
            <option value="low-power">${isGerman ? 'Zu wenig Leistung' : 'Vermogensverlies'}</option>
            ${isChainsawLike ? `<option value="no-chain-oil">${isGerman ? 'Keine Kettenschmierung' : 'Geen kettingolie'}</option>` : ''}
          </select>
        </label>
      `;
    }

    if (driveInfo.isIntegratedBattery) {
      return `
        <label class="space-y-1 block">
          <span class="font-bold text-gray-200 block">${isGerman ? '1. Integrierter Akku über Ladekabel aufgeladen?' : '1. Geïntegreerde accu via laadkabel opgeladen?'}</span>
          <select name="batteryCharge" class="w-full min-h-[44px] px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white text-xs">
            <option value="unknown">${isGerman ? '— Unbekannt —' : '— Onbekend —'}</option>
            <option value="yes">${isGerman ? 'Ja, LED zeigt vollen Ladezustand' : 'Ja, LED geeft volle lading aan'}</option>
            <option value="no">${isGerman ? 'Nein / lädt nicht oder blinkt rot' : 'Nee / laadt niet of knippert rood'}</option>
          </select>
        </label>
        <label class="space-y-1 block">
          <span class="font-bold text-gray-200 block">${isGerman ? '2. Aktivierungsschlüssel & Zweihandschalter?' : '2. Activeringssleutel & veiligheidsschakelaar?'}</span>
          <select name="activationKey" class="w-full min-h-[44px] px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white text-xs">
            <option value="unknown">${isGerman ? '— Unbekannt —' : '— Onbekend —'}</option>
            <option value="ok">${isGerman ? 'Richtig eingesteckt & betätigt' : 'Correct geplaatst & ingedrukt'}</option>
            <option value="blocked">${isGerman ? 'Fehlt / klemmt / reagiert nicht' : 'Ontbreekt / klemt / reageert niet'}</option>
          </select>
        </label>
        <label class="space-y-1 block">
          <span class="font-bold text-gray-200 block">${isGerman ? '3. Status-LED / Verhalten?' : '3. Status-LED of gedrag?'}</span>
          <select name="ledStatus" class="w-full min-h-[44px] px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white text-xs">
            <option value="unknown">${isGerman ? '— Unbekannt —' : '— Onbekend —'}</option>
            <option value="red">${isGerman ? 'Rot / blinkt / überhitzt' : 'Rood / knipperend / thermisch'}</option>
            <option value="low-power">${isGerman ? 'Leistungsabfall / Schneidwerk klemmt' : 'Vermogensverlies / snijdeel klemt'}</option>
            ${isChainsawLike ? `<option value="no-chain-oil">${isGerman ? 'Keine Kettenschmierung' : 'Geen kettingolie'}</option>` : ''}
          </select>
        </label>
      `;
    }

    if (driveInfo.isRemovableBattery) {
      return `
        <label class="space-y-1 block">
          <span class="font-bold text-gray-200 block">${isGerman ? '1. Wechselakku geladen & eingerastet?' : '1. Uitneembare accu geladen & vergrendeld?'}</span>
          <select name="batteryCharge" class="w-full min-h-[44px] px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white text-xs">
            <option value="unknown">${isGerman ? '— Unbekannt —' : '— Onbekend —'}</option>
            <option value="yes">${isGerman ? 'Ja, voll geladen & bis zur 2. Raste eingerastet' : 'Ja, vol geladen & vergrendeld'}</option>
            <option value="no">${isGerman ? 'Nein / entladen / unsicher' : 'Nee / leeg of twijfel'}</option>
          </select>
        </label>
        <label class="space-y-1 block">
          <span class="font-bold text-gray-200 block">${isGerman ? '2. Akkufach-Kontakte sauber & trocken?' : '2. Contactpunten in het accuvak schoon & droog?'}</span>
          <select name="contacts" class="w-full min-h-[44px] px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white text-xs">
            <option value="unknown">${isGerman ? '— Unbekannt —' : '— Onbekend —'}</option>
            <option value="clean">${isGerman ? 'Ja, sauber & trocken' : 'Ja, schoon & droog'}</option>
            <option value="dirty">${isGerman ? 'Nein, korrodiert oder feucht' : 'Nee, vuil of vochtig'}</option>
          </select>
        </label>
        <label class="space-y-1 block">
          <span class="font-bold text-gray-200 block">${isGerman ? '3. Status-LED / Verhalten?' : '3. Status-LED of gedrag?'}</span>
          <select name="ledStatus" class="w-full min-h-[44px] px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white text-xs">
            <option value="unknown">${isGerman ? '— Unbekannt —' : '— Onbekend —'}</option>
            <option value="red">${isGerman ? 'Rot / blinkt / überhitzt' : 'Rood / knipperend / thermisch'}</option>
            <option value="low-power">${isGerman ? 'Leistungsabfall unter Last' : 'Vermogensverlies onder belasting'}</option>
            ${isChainsawLike ? `<option value="no-chain-oil">${isGerman ? 'Keine Kettenschmierung' : 'Geen kettingolie'}</option>` : ''}
          </select>
        </label>
      `;
    }

    // Petrol (PETROL_2STROKE, PETROL_4MIX, M_TRONIC)
    return `
      ${driveInfo.isMTronic ? `
        <div class="sm:col-span-2 lg:col-span-3 bg-sky-950/35 border border-sky-700/50 rounded-xl p-2.5 text-sky-200 font-medium">
          ${isGerman
            ? 'Elektronisches STIHL M-Tronic System erkannt: keine manuellen H/L-Vergaserschrauben verstellen.'
            : 'Elektronisch STIHL M-Tronic systeem herkend: dit model heeft geen handmatige H/L-stelschroeven.'}
        </div>
      ` : ''}
      ${driveInfo.isFourMix ? `
        <div class="sm:col-span-2 lg:col-span-3 bg-amber-950/30 border border-amber-700/40 rounded-xl p-2.5 text-amber-200 font-medium">
          ${isGerman
            ? 'STIHL 4-MIX Viertaktmotor mit Gemischschmierung (1:50) — bei Leistungsabfall auch Ventilspiel beachten.'
            : 'STIHL 4-MIX motor met mengselsmering (1:50) — houd bij vermogensverlies ook rekening met klepspeling.'}
        </div>
      ` : ''}
      <label class="space-y-1 block">
        <span class="font-bold text-gray-200 block">${isGerman ? '1. Dreht der Motor beim Anwerfen durch?' : '1. Draait de motor rond bij aantrekken?'}</span>
        <select name="cranking" class="w-full min-h-[44px] px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white text-xs">
          <option value="unknown">${isGerman ? '— Unbekannt —' : '— Onbekend —'}</option>
          <option value="yes">${isGerman ? 'Ja, Motor dreht frei durch' : 'Ja, draait vlot rond'}</option>
          <option value="no">${isGerman ? 'Nein, Seil blockiert / greift nicht' : 'Nee, koord blokkeert / pakt niet'}</option>
        </select>
      </label>
      <label class="space-y-1 block">
        <span class="font-bold text-gray-200 block">${isGerman ? '2. Frischer Kraftstoff (1:50 / MotoMix)?' : '2. Verse brandstof (1:50 / MotoMix)?'}</span>
        <select name="fuel" class="w-full min-h-[44px] px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white text-xs">
          <option value="unknown">${isGerman ? '— Unbekannt —' : '— Onbekend —'}</option>
          <option value="yes">${isGerman ? 'Ja, frisch gemischt' : 'Ja, verse mengsmering'}</option>
          <option value="no">${isGerman ? 'Nein / altes Gemisch möglich' : 'Nee / mogelijk oude benzine'}</option>
        </select>
      </label>
      <label class="space-y-1 block">
        <span class="font-bold text-gray-200 block">${isGerman ? '3. Zustand der Zündkerze?' : '3. Staat van de bougie?'}</span>
        <select name="sparkPlug" class="w-full min-h-[44px] px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white text-xs">
          <option value="unknown">${isGerman ? '— Noch nicht geprüft —' : '— Nog niet gecontroleerd —'}</option>
          <option value="wet">${isGerman ? 'Nass / abgesoffen' : 'Nat / verzopen'}</option>
          <option value="dry">${isGerman ? 'Knochentrocken (kein Kraftstoff)' : 'Kurkdroog (geen brandstof)'}</option>
          <option value="no-spark">${isGerman ? 'Kein Zündfunke sichtbar' : 'Geen ontstekingsvonk zichtbaar'}</option>
        </select>
      </label>
      <label class="space-y-1 block">
        <span class="font-bold text-gray-200 block">${isGerman ? '4. Luftfilter-Zustand?' : '4. Luchtfilter toestand?'}</span>
        <select name="airFilter" class="w-full min-h-[44px] px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white text-xs">
          <option value="unknown">${isGerman ? '— Unbekannt —' : '— Onbekend —'}</option>
          <option value="clean">${isGerman ? 'Sauber / frei' : 'Schoon / open'}</option>
          <option value="dirty">${isGerman ? 'Verschmutzt / verstopft' : 'Vervuild / verstopt'}</option>
        </select>
      </label>
      <label class="space-y-1 block sm:col-span-2">
        <span class="font-bold text-gray-200 block">${isGerman ? '5. Weitere beobachtbare Symptome?' : '5. Overige waarneembare symptomen?'}</span>
        <select name="observation" class="w-full min-h-[44px] px-3 py-2 rounded-xl bg-gray-950 border border-gray-700 text-white text-xs">
          <option value="none">${isGerman ? '— Keine weitere Angabe —' : '— Geen overige waarneming —'}</option>
          <option value="stalls-hot">${isGerman ? 'Geht im Leerlauf oder warm aus' : 'Slaat stationair of warm af'}</option>
          <option value="low-power">${isGerman ? 'Leistungsverlust unter Last' : 'Vermogensverlies onder belasting'}</option>
          ${driveInfo.isFourMix ? `<option value="valves">${isGerman ? 'Ventilspiel / 4-MIX Kompression unklar' : 'Klepspeling / 4-MIX loop controleren'}</option>` : ''}
          ${isChainsawLike ? `<option value="no-chain-oil">${isGerman ? 'Keine oder kaum Kettenschmierung' : 'Geen of weinig kettingolie'}</option>` : ''}
          <option value="starter-issue">${isGerman ? 'Starterseil klemmt oder rutscht durch' : 'Trekstarter blokkeert of slipt'}</option>
        </select>
      </label>
    `;
  }

  const driveGroupAttr = driveInfo?.isPetrol
    ? 'petrol'
    : (driveInfo?.isBattery
      ? 'battery'
      : (driveInfo?.isCordedElectric ? 'corded_electric' : (driveInfo?.isManual ? 'manual' : 'unknown')));

  const guidedTriageHtml = selectedModel ? `
    <section class="bg-gray-900/80 border border-orange-500/35 rounded-2xl p-5 space-y-4 text-xs" data-guided-triage="wave9c" data-machine-drive="${escapeHtml(driveGroupAttr)}" data-drive-profile="${escapeHtml(driveProfile)}" data-chainsaw-like="${isChainsawLike ? 'true' : 'false'}">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-3">
        <div>
          <span class="text-2xs font-bold uppercase tracking-wide text-orange-400">${isGerman ? 'Geführte Diagnosehilfe (Schritt für Schritt)' : 'Begeleide diagnosehulp (stap voor stap)'}</span>
          <h3 class="text-base font-extrabold text-white">${isGerman ? `Symptome für STIHL ${escapeHtml(selectedModel.model_name)} gezielt eingrenzen` : `Gericht mogelijke oorzaken prioriteren voor STIHL ${escapeHtml(selectedModel.model_name)}`}</h3>
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="px-2.5 py-1 rounded-lg bg-gray-950 border border-gray-700 text-2xs font-bold text-sky-300" data-drive-badge="true">${escapeHtml(driveBadgeLabel)}</span>
          <span class="px-2.5 py-1 rounded-lg bg-gray-950 border border-gray-800 text-2xs font-semibold text-amber-300">${isGerman ? 'Vorläufig — keine endgültige Diagnose' : 'Voorlopig — geen definitieve diagnose'}</span>
        </div>
      </div>

      <form id="guided-triage-form" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        ${renderDriveTriageFields()}
      </form>

      <div id="guided-triage-result" class="bg-gray-950/90 border border-gray-800 rounded-xl p-4 space-y-2" data-triage-status="needs-input">
        <p class="text-gray-400">${isGerman
          ? 'Wählen Sie mindestens eine Beobachtung aus, um die dokumentierten Ursachen und Prüfungen sicher zu priorisieren.'
          : 'Selecteer minimaal één waarneming hierboven om gedocumenteerde oorzaken en veilige controles gericht te prioriteren.'}</p>
      </div>

      <script type="application/json" id="guided-triage-data">${JSON.stringify(guidedTriagePayload).replace(/</g, '\\u003c')}</script>
      <script>
        (function () {
          var form = document.getElementById('guided-triage-form');
          var out = document.getElementById('guided-triage-result');
          var raw = document.getElementById('guided-triage-data');
          if (!form || !out || !raw) return;
          var symptoms = [];
          try { symptoms = JSON.parse(raw.textContent || '[]'); } catch (e) { symptoms = []; }
          var isDe = ${isGerman ? 'true' : 'false'};
          var driveProfile = ${JSON.stringify(driveProfile)};
          var modelSlug = ${JSON.stringify(selectedSlug)};
          var startedTracked = false;
          var completedTracked = false;
          var esc = function (s) {
            return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
          };

          document.addEventListener('click', function (ev) {
            var link = ev.target && ev.target.closest ? ev.target.closest('#repair-symptom-intelligence a, #guided-triage-result a') : null;
            if (!link) return;
            var href = link.getAttribute('href') || '';
            if (href.indexOf('#symptom-') === 0) return;
            try {
              window.trackStihlEvent?.('maintenance_part_click', {
                model_slug: modelSlug,
                action_context: 'repair_finder_part_click',
                source_page: window.location.pathname
              });
            } catch (e) {}
          });

          function update() {
            var fd = new FormData(form);
            var answers = {};
            var hasSignal = false;
            fd.forEach(function (val, key) {
              var v = String(val || '');
              answers[key] = v;
              if (v && v !== 'unknown' && v !== 'none') hasSignal = true;
            });

            if (hasSignal && !startedTracked) {
              startedTracked = true;
              try {
                window.trackStihlEvent?.('repair_lead_started', {
                  model_slug: modelSlug,
                  action_context: 'guided_triage_' + driveProfile.toLowerCase(),
                  source_page: window.location.pathname
                });
              } catch (e) {}
            }

            if (!hasSignal) {
              out.setAttribute('data-triage-status', 'needs-input');
              out.innerHTML = '<p class="text-gray-400">' + (isDe
                ? 'Unzureichende Angaben für eine Priorisierung — prüfen Sie die vollständigen Symptomkarten weiter unten.'
                : 'Onvoldoende antwoorden voor prioritering — raadpleeg de volledige storingsprofielen hieronder.') + '</p>';
              document.querySelectorAll('[id^="symptom-"]').forEach(function (el) {
                el.classList.remove('ring-2', 'ring-orange-500');
              });
              return;
            }

            if (driveProfile === 'UNKNOWN' || symptoms.length === 0) {
              out.setAttribute('data-triage-status', 'insufficient-evidence');
              out.innerHTML = '<p class="text-amber-200 font-semibold">' + (isDe
                ? 'Für eine sichere Priorisierung fehlen noch antriebsspezifische Daten oder Modell-Zuordnungen. Bitte prüfen Sie zuerst Modellbezeichnung und Typenschild.'
                : 'Onvoldoende model- of aandrijfgegevens voor een gerichte prioritering. Controleer eerst het exacte typeplaatje voordat u onderdelen kiest.') + '</p>';
              return;
            }

            var scored = symptoms.map(function (sym) {
              var score = 0;
              var id = String(sym.id || '').toLowerCase();
              if (answers.cranking === 'no' && id.indexOf('starter') !== -1) score += 10;
              if (answers.fuel === 'no' && (id.indexOf('carb') !== -1 || id.indexOf('no-start') !== -1)) score += 7;
              if (answers.sparkPlug === 'wet' && (id.indexOf('no-start') !== -1 || id.indexOf('carb') !== -1)) score += 8;
              if (answers.sparkPlug === 'dry' && (id.indexOf('carb') !== -1 || id.indexOf('no-start') !== -1)) score += 9;
              if (answers.sparkPlug === 'no-spark' && (id.indexOf('ignition') !== -1 || id.indexOf('no-start') !== -1)) score += 11;
              if (answers.airFilter === 'dirty' && (id.indexOf('air-filter') !== -1 || id.indexOf('power-loss') !== -1)) score += 9;
              if (answers.observation === 'stalls-hot' && (id.indexOf('stalls-idle') !== -1 || id.indexOf('carb') !== -1)) score += 10;
              if (answers.observation === 'low-power' && (id.indexOf('power-loss') !== -1 || id.indexOf('air-filter') !== -1)) score += 9;
              if (answers.observation === 'valves' && (id.indexOf('power-loss') !== -1 || id.indexOf('stalls-idle') !== -1)) score += 10;
              if (answers.observation === 'no-chain-oil' && id.indexOf('chain') !== -1) score += 12;
              if (answers.observation === 'starter-issue' && id.indexOf('starter') !== -1) score += 11;
              if ((answers.batteryCharge === 'no' || answers.integratedCharge === 'no' || answers.activationKey === 'blocked' || answers.contacts === 'dirty') && (id.indexOf('no-start') !== -1 || id.indexOf('maint') !== -1)) score += 9;
              if ((answers.powerSupply === 'no' || answers.cordCondition === 'damaged' || answers.electricBehavior === 'no-spin') && id.indexOf('no-start') !== -1) score += 10;
              if ((answers.electricBehavior === 'overheated' || answers.electricBehavior === 'low-power' || answers.ledStatus === 'red' || answers.ledStatus === 'low-power') && (id.indexOf('no-start') !== -1 || id.indexOf('maint') !== -1 || id.indexOf('power') !== -1)) score += 8;
              if ((answers.ledStatus === 'no-chain-oil' || answers.electricBehavior === 'no-chain-oil') && id.indexOf('chain') !== -1) score += 12;
              if ((answers.mechanicalMovement === 'jammed' || answers.wearCondition === 'worn') && id.indexOf('maint') !== -1) score += 9;
              return { sym: sym, score: score };
            }).sort(function (a, b) { return b.score - a.score; });

            var top = scored[0];
            if (!top || top.score <= 0) {
              out.setAttribute('data-triage-status', 'insufficient-evidence');
              out.innerHTML = '<p class="text-amber-200 font-semibold">' + (isDe
                ? 'Keine eindeutige Zuordnung zu diesen Filterdaten. Nutzen Sie die allgemeinen Sicherheitskontrollen unten und ziehen Sie bei Bedarf den STIHL Fachhandel hinzu.'
                : 'Geen eenduidige koppeling binnen dit filter. Controleer de algemene veiligheidstips hieronder of raadpleeg bij twijfel een STIHL-vakhandelaar.') + '</p>';
              return;
            }

            out.setAttribute('data-triage-status', 'prioritized');
            if (!completedTracked) {
              completedTracked = true;
              try {
                window.trackStihlEvent?.('repair_lead_completed', {
                  model_slug: modelSlug,
                  action_context: 'triage_' + String(top.sym.id || 'top'),
                  source_page: window.location.pathname
                });
              } catch (e) {}
            }
            var topCards = scored.filter(function (x) { return x.score > 0; }).slice(0, 2);
            document.querySelectorAll('[id^="symptom-"]').forEach(function (el) {
              el.classList.remove('ring-2', 'ring-orange-500');
            });
            var topEl = document.getElementById('symptom-' + top.sym.id);
            if (topEl) topEl.classList.add('ring-2', 'ring-orange-500');

            out.innerHTML =
              '<div class="flex flex-wrap items-center justify-between gap-2">' +
                '<span class="font-bold text-orange-300">' + (isDe ? 'Priorisierte Prüfrichtung (vorläufig): ' : 'Meest waarschijnlijke controle (voorlopig): ') + esc(top.sym.title) + '</span>' +
                '<a href="#symptom-' + esc(top.sym.id) + '" class="px-3 py-1 rounded-lg bg-orange-600 text-white font-bold">' + (isDe ? 'Zu den Prüfschritten ↓' : 'Direct naar controles ↓') + '</a>' +
              '</div>' +
              topCards.map(function (item) {
                var partsLine = (item.sym.parts || []).slice(0, 3).map(function (p) {
                  return '<span class="px-2 py-0.5 rounded bg-gray-900 border border-gray-800 font-mono text-2xs">' + esc(p.part_number) + ' · ' + esc(p.part_name) + (p.has_offer ? ' ✓' : '') + '</span>';
                }).join(' ');
                return '<div class="border-t border-gray-800 pt-2 mt-2 space-y-1">' +
                  '<div class="font-semibold text-white">' + esc(item.sym.title) + '</div>' +
                  '<ul class="list-disc pl-4 text-gray-300">' + (item.sym.checks || []).slice(0, 2).map(function (c) { return '<li>' + esc(c) + '</li>'; }).join('') + '</ul>' +
                  (partsLine ? '<div class="flex flex-wrap gap-1.5 pt-1">' + partsLine + '</div>' : '') +
                '</div>';
              }).join('') +
              '<p class="text-2xs text-amber-300/90 pt-2 border-t border-gray-800">' + (isDe
                ? 'Vorläufige Priorisierung anhand Ihrer Angaben — keine endgültige Werkstattdiagnose.'
                : 'Voorlopige prioritering op basis van uw antwoorden — geen definitieve werkplaatsdiagnose.') + '</p>';
          }

          form.addEventListener('change', update);
        })();
      </script>
    </section>
  ` : '';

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

            ${modelAuthorityGuides.length > 0 ? `
              <div class="bg-gray-900/60 border border-gray-800 rounded-xl p-3 flex flex-wrap items-center gap-2 text-2xs" data-model-authority-links="wave9c">
                <span class="font-bold text-gray-300">${isGerman ? 'Detaillierte Reparatur-Ratgeber:' : 'Verdiepende reparatiegidsen:'}</span>
                ${modelAuthorityGuides.map((g) => `<a href="${escapeHtml(isGerman ? g.dePath : g.nlPath)}" class="px-2.5 py-1 rounded-lg bg-orange-600/15 border border-orange-500/40 text-orange-300 hover:bg-orange-600/25 font-semibold">${escapeHtml((isGerman ? g.deH1 : g.nlH1).split(' — ')[0])} →</a>`).join('')}
              </div>
            ` : ''}

            ${guidedTriageHtml}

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
          <div class="space-y-4">
            ${guidedTriageHtml}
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
          </div>
        `)
    : `
      <div class="space-y-6">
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

        <div class="flex justify-center">${startDiagnosisOverviewLink}</div>

        <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-4 text-xs" data-repair-authority-hub="wave9c">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="text-lg font-bold text-white">${isGerman ? '15 kuratierte STIHL Reparatur-Ratgeber' : '15 uitgebreide STIHL reparatiegidsen'}</h2>
            <span class="text-2xs font-mono text-orange-400">${allAuthorityGuides.length} ${isGerman ? 'geprüfte Seiten' : 'bewezen gidsen'}</span>
          </div>
          <p class="text-gray-300 leading-relaxed">${isGerman
            ? 'Jeder eigenständige Reparatur-Ratgeber bündelt modellbezogene Sollwerte, sichere Prüfreihenfolgen und direkt verfügbare Ersatzteile & Service Kits.'
            : 'Elke zelfstandige reparatiegids combineert modelgebonden fabrieks- en afstelwaarden, een veilige diagnosevolgorde en direct leverbare onderdelen & Service Kits.'}</p>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            ${allAuthorityGuides.map((g) => `<a href="${escapeHtml(isGerman ? g.dePath : g.nlPath)}" class="bg-gray-950/80 border border-gray-800 hover:border-orange-500/50 rounded-xl p-3.5 space-y-1 transition block">
              <div class="text-xs font-bold text-white">${escapeHtml((isGerman ? g.deH1 : g.nlH1).split(' — ')[0])}</div>
              <div class="text-2xs text-gray-400 line-clamp-2">${escapeHtml(isGerman ? g.deDescription : g.nlDescription)}</div>
              <span class="inline-block text-2xs font-bold text-orange-400 pt-1">${isGerman ? 'Anleitung & Teile öffnen →' : 'Open gids & onderdelen →'}</span>
            </a>`).join('')}
          </div>
        </section>
      </div>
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
            ${COMMON_SYMPTOM_FILTERS.filter((s) => {
              if (!selectedModel) return true;
              if (s.id === 'chain-oil' && !isChainsawLike) return false;
              if (driveInfo && !driveInfo.isPetrol && (s.id === 'carburetor' || s.id === 'ignition' || s.id === 'starter')) return false;
              return true;
            }).map((s) => {
              let label = isGerman ? s.de : s.nl;
              if (s.id === 'carburetor' && driveInfo?.isMTronic) {
                label = isGerman ? 'Kraftstoffsystem & M-Tronic' : 'Brandstoftoevoer & M-Tronic';
              }
              return `<option value="${escapeHtml(s.id)}"${selectedSymptomId === s.id ? ' selected' : ''}>${escapeHtml(label)}</option>`;
            }).join('')}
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

    ${startDiagnosisCtaHtml}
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
  <a class="skip-link" href="#main-content">Naar de hoofdinhoud</a>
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

  <main id="main-content" class="max-w-5xl mx-auto px-4 py-6 flex-1 w-full space-y-6">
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
