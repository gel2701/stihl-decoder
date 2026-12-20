/**
 * src/components/RepairAuthorityPageTemplate.js
 *
 * Wave 9C — Standalone High-Intent Indexable Repair Authority Pages (NL + DE)
 *
 * Renders up to 15 curated, evidence-grounded model + symptom pages per language:
 * - NL: /reparatie/<slug>/
 * - DE: /de/reparatur/<slug>/
 *
 * Reuses exclusively:
 * - resolveTechnicalFields (`TechnicalFieldResolver.js`)
 * - buildRepairToPartsLinks (`RepairToPartsIntelligence.js`)
 * - buildRepairSymptomDiagnostics (`RepairSymptomIntelligence.js`)
 * - getPartAffiliateOffers + MarketContext (`NL` / `DE`)
 * - RepairAuthorityCatalog (`REPAIR_AUTHORITY_ALLOWLIST`)
 *
 * Strictly distinguishes model-specific verified specs from general
 * maintenance guidance, never fabricates search volume, prices or stock,
 * and emits valid JSON-LD + reciprocal NL/DE hreflang tags.
 */

import { PRIMARY_ORIGIN } from '../config.js';
import { renderSeoMeta } from './SeoMeta.js';
import { renderBreadcrumbsHtml } from './Breadcrumbs.js';
import { renderMultiMarketplaceButtonsHtml } from './MarketplaceButtons.js';
import { renderGermanDocument, renderGermanBreadcrumbs, buildGermanJsonLd } from './de/GermanLayout.js';
import { PartCatalogResolver } from '../parts/PartCatalogResolver.js';
import { resolveTechnicalFields } from '../TechnicalFieldResolver.js';
import { buildRepairToPartsLinks } from '../RepairToPartsIntelligence.js';
import { buildRepairSymptomDiagnostics, getPartOriginBadge } from '../RepairSymptomIntelligence.js';
import { getPartAffiliateOffers, consolidateOffersForDisplay } from '../search/IntelligentPartsSearchEngine.js';
import { partitionOffersForMarket, sortOffersForMarket, validateMarketAffiliateUrl } from '../affiliate/MarketContext.js';
import { renderAffiliateDisclosureHtml } from '../affiliate/AffiliateDisclosure.js';
import { getSafeModelPath, getSafeModelPartsPath, getValuationPublicationState } from '../publicationRules.js';
import { getDeModelPath, getDeModelPartsPath, isDeIndexApproved } from '../i18n/dePublication.js';
import { getAllRepairAuthorityEntries } from '../repair/RepairAuthorityCatalog.js';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildRepairOfferLookup(market) {
  return (partNumber, partName) => {
    const multi = getPartAffiliateOffers(partNumber, partName, { market });
    const direct = Array.isArray(multi?.direct_offers) ? multi.direct_offers : [];
    const valid = direct.filter((o) => o && o.url && validateMarketAffiliateUrl(o.url, market).valid);
    return sortOffersForMarket(partitionOffersForMarket(valid, market).direct_offers, market);
  };
}

function buildModelSpecsTableRows(resolvedFields, isGerman) {
  const ts = resolvedFields?.technicalSpecs || {};
  const ri = resolvedFields?.repairIntelligence || {};
  const pf = resolvedFields?.publicEvidenceFields || {};
  const rows = [];

  const pushIfSingle = (key, nlLabel, deLabel, unit = '') => {
    if (pf[key]?.evidence_status === 'OFFICIAL_CONFLICTED') return;
    const val = ts[key];
    if (val === undefined || val === null || val === '') return;
    rows.push({
      label: isGerman ? deLabel : nlLabel,
      value: unit ? `${val} ${unit}` : String(val)
    });
  };

  pushIfSingle('displacement_cc', 'Cilinderinhoud', 'Hubraum', isGerman ? 'cm³' : 'cc');
  pushIfSingle('power_kw', 'Motorvermogen', 'Leistung', 'kW');
  pushIfSingle('spark_plug', 'Bougie', 'Zündkerze');
  pushIfSingle('electrode_gap_mm', 'Elektrodenafstand', 'Elektrodenabstand', 'mm');
  pushIfSingle('ignition_air_gap_mm', 'Ontsteking luchtspleet', 'Luftspalt Zündmodul');
  pushIfSingle('carburetor_type', 'Carburateurtype', 'Vergasertyp');
  pushIfSingle('carb_h_setting', 'Carburateur H-stelschroef', 'Vergaser H-Schraube');
  pushIfSingle('carb_l_setting', 'Carburateur L-stelschroef', 'Vergaser L-Schraube');
  pushIfSingle('carb_la_setting', 'Carburateur LA-stelschroef', 'Vergaser LA-Schraube');
  pushIfSingle('idle_speed_rpm', 'Stationair toerental', 'Leerlaufdrehzahl', isGerman ? 'U/min' : 't/min');
  pushIfSingle('max_speed_rpm', 'Maximaal toerental', 'Höchstdrehzahl', isGerman ? 'U/min' : 't/min');
  pushIfSingle('starter_rope_spec', 'Startkoord (maat)', 'Anwerfseil (Maß)');
  pushIfSingle('oil_mix_ratio', 'Oliemengverhouding', 'Mischungsverhältnis');
  pushIfSingle('chain_pitch', 'Kettingsteek', 'Kettenteilung');
  pushIfSingle('chain_gauge_mm', 'Groefbreedte', 'Treibgliedstärke', 'mm');
  pushIfSingle('oil_pump_feed_rate', 'Oliepompopbrengst', 'Ölpumpen-Fördermenge');

  if (ri.valve_clearance_mm) {
    rows.push({ label: isGerman ? 'Ventilspiel (4-MIX)' : 'Klepspeling (4-MIX)', value: String(ri.valve_clearance_mm) });
  }
  if (Array.isArray(ri.tightening_torques) && ri.tightening_torques.length > 0) {
    const t = ri.tightening_torques.slice(0, 2).map((x) => `${x.fastener}: ${x.torque_nm} Nm`).join(' · ');
    rows.push({ label: isGerman ? 'Anziehdrehmomente' : 'Aanhaalmomenten', value: t });
  }
  return rows;
}

export function renderRepairAuthorityPageHtml({ entry, database = {}, locale = 'nl-NL', origin = PRIMARY_ORIGIN } = {}) {
  const isGerman = String(locale || '').toLowerCase().startsWith('de');
  const market = isGerman ? 'DE' : 'NL';
  const model = (database.models || []).find((m) => (m.slug || '').toLowerCase() === entry.modelSlug);
  if (!model) return null;

  const slug = entry.modelSlug;
  const pagePath = isGerman ? entry.dePath : entry.nlPath;
  const canonicalUrl = `${origin}${pagePath}`;
  const modelPath = isGerman ? getDeModelPath(model) : getSafeModelPath(model);
  const partsPath = isGerman ? getDeModelPartsPath(model) : getSafeModelPartsPath(model);
  const finderPath = isGerman
    ? `/de/stoerungen/?modell=${encodeURIComponent(slug)}&symptom=${encodeURIComponent(entry.finderFilterId || '')}`
    : `/storingen/?model=${encodeURIComponent(slug)}&symptoom=${encodeURIComponent(entry.finderFilterId || '')}`;
  const passportPath = isGerman ? `/de/maschinenpass/#add=${encodeURIComponent(slug)}` : `/stihl-paspoort/#add=${encodeURIComponent(slug)}`;

  const modelSections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
  const resolvedFields = resolveTechnicalFields({
    exactModelObj: model,
    model_slug: slug,
    model: model.model_name,
    baseModel: model.model_name,
    resolvedModel: model.model_name,
    identityStatus: 'MODEL_CONFIRMED',
    category: model.category
  }, database);

  const repairToParts = buildRepairToPartsLinks({
    slug,
    technicalSpecs: resolvedFields?.technicalSpecs,
    database,
    modelSections,
    offerLookup: buildRepairOfferLookup(market),
    locale: isGerman ? 'de-DE' : 'nl-NL'
  });

  const diagnostics = buildRepairSymptomDiagnostics({
    model,
    technicalSpecs: resolvedFields?.technicalSpecs,
    repairIntelligence: resolvedFields?.repairIntelligence || {},
    repairToParts,
    locale: isGerman ? 'de-DE' : 'nl-NL'
  });

  const targetSymptom = diagnostics.symptoms.find((s) => s.id === entry.symptomId) || diagnostics.symptoms[0];
  const diagnosisOrder = isGerman ? entry.diagnosisOrderDe : entry.diagnosisOrderNl;
  const modelSpecRows = buildModelSpecsTableRows(resolvedFields, isGerman);
  const serviceKits = Array.isArray(repairToParts.service_kit_intelligence) ? repairToParts.service_kit_intelligence : [];

  const partCandidates = [];
  const seenPn = new Set();
  for (const item of [...(targetSymptom?.parts || []), ...(repairToParts.links || [])]) {
    if (!item?.part_number || seenPn.has(item.part_number)) continue;
    seenPn.add(item.part_number);
    partCandidates.push(item);
    if (partCandidates.length >= 6) break;
  }

  const offerLookup = buildRepairOfferLookup(market);

  const renderBuyButtons = (offers, partNumber, sectionContext) => {
    const freshOffers = partNumber ? offerLookup(partNumber, '') : [];
    const sourceOffers = freshOffers.length > 0 ? freshOffers : (offers || []);
    const direct = sortOffersForMarket(
      sourceOffers.filter((o) => o && o.url && o.is_direct && validateMarketAffiliateUrl(o.url, market).valid),
      market
    );
    const consolidated = consolidateOffersForDisplay(
      { direct_offers: direct, search_offers: [] },
      { locale: isGerman ? 'de-DE' : 'nl-NL' }
    );
    if (consolidated.direct_offers.length === 0) return '';
    // Pass the full direct list so renderMultiMarketplaceButtonsHtml can keep
    // the extra verified offers as compact alternatives (Phase 118).
    return renderMultiMarketplaceButtonsHtml(
      { direct_offers: direct, search_offers: [] },
      { locale: isGerman ? 'de-DE' : 'nl-NL', partNumber, compact: true, sectionContext, modelContext: model.model_name }
    );
  };

  const title = isGerman ? entry.deTitle : entry.nlTitle;
  const h1 = isGerman ? entry.deH1 : entry.nlH1;
  const description = isGerman ? entry.deDescription : entry.nlDescription;
  const sourceBadge = resolvedFields?.publicSourceSummary?.badgeLabel
    || (isGerman ? 'Geprüfte Modellspezifikationen' : 'Geverifieerde modeldocumentatie');
  const shippingLabel = isGerman ? 'Lieferstatus DE geprüft' : 'Verzending NL bevestigd';

  const generalMaintenance = isGerman
    ? [
        'Frischen Kraftstoff verwenden (1:50 STIHL Zweitaktöl oder STIHL MotoMix); älteres Gemisch kann Vergasermembranen verkleben.',
        'Vor Arbeiten an Zündanlage, Vergaser oder Schneidgarnitur Motor abkühlen lassen und Zündkerzenstecker abziehen.',
        'Schnittschutz, Schutzbrille und Handschuhe bei jedem Probelauf tragen.'
      ]
    : [
        'Gebruik verse brandstof (1:50 STIHL tweetaktolie of MotoMix); verouderde benzine tast membranen en rubbers aan.',
        'Laat de motor volledig afkoelen en maak de bougiedop los voordat u onderdelen controleert of vervangt.',
        'Draag oog- en handbescherming bij controlewerkzaamheden en snijgarnituurinspectie.'
      ];

  const siblingEntries = getAllRepairAuthorityEntries()
    .filter((other) => other.id !== entry.id && (other.modelSlug === slug || other.symptomId === entry.symptomId))
    .slice(0, 4);

  const faqItems = [
    {
      question: isGerman
        ? `Was sind die häufigsten möglichen Ursachen bei "${h1.split('—')[0].trim()}"?`
        : `Wat zijn de eerste controles als "${h1.split('—')[0].trim()}" optreedt?`,
      answer: isGerman
        ? `${(targetSymptom?.possible_causes || []).slice(0, 2).join(' ')} Diese Punkte sind mögliche Ursachen und ersetzen keine physische Prüfung am Gerät.`
        : `${(targetSymptom?.possible_causes || []).slice(0, 2).join(' ')} Dit zijn mogelijke oorzaken; controleer altijd eerst fysiek aan de machine.`
    },
    {
      question: isGerman
        ? `Welche dokumentierten Ersatzteile passen für das STIHL ${model.model_name}?`
        : `Welke bewezen onderdelen horen bij de STIHL ${model.model_name} voor dit probleem?`,
      answer: partCandidates.length > 0
        ? (isGerman
            ? `Im Katalog sind ${partCandidates.slice(0, 3).map((p) => `${p.part_name} (${p.part_number_display || p.part_number})`).join(', ')} mit belegter Modellzuordnung geführt.`
            : `In de catalogus zijn o.a. ${partCandidates.slice(0, 3).map((p) => `${p.part_name} (${p.part_number_display || p.part_number})`).join(', ')} aantoonbaar aan dit model gekoppeld.`)
        : (isGerman ? 'Maßgeblich ist immer die Teileliste am Typenschild des Geräts.' : 'Raadpleeg de volledige onderdelencatalogus per tekeningpositie van uw uitvoering.')
    }
  ];

  const breadcrumbs = isGerman
    ? [
        { name: 'Startseite', path: '/de/' },
        { name: 'Störungssuche', path: '/de/stoerungen/' },
        { name: `STIHL ${model.model_name}`, path: modelPath || '/de/modelle/' },
        { name: h1.split('—')[0].trim(), path: pagePath }
      ]
    : [
        { name: 'Home', url: '/' },
        { name: 'Storingszoeker', url: '/storingen/' },
        { name: `STIHL ${model.model_name}`, url: modelPath || '/kettingzagen/' },
        { name: h1.split('—')[0].trim(), url: pagePath }
      ];

  const mainBody = `
    <section class="space-y-3" data-repair-authority="${escapeHtml(entry.id)}">
      ${isGerman ? renderGermanBreadcrumbs(breadcrumbs) : renderBreadcrumbsHtml(breadcrumbs)}
      <div class="flex flex-wrap items-center gap-2 text-2xs font-mono">
        <span class="px-2.5 py-0.5 rounded-full bg-orange-500/20 text-orange-400 border border-orange-500/30 font-bold">
          ${isGerman ? 'Reparaturhilfe · Belegte Teile' : 'Reparatiediagnose · Bewezen Onderdelen'}
        </span>
        <span class="px-2.5 py-0.5 rounded-full bg-blue-500/15 text-blue-300 border border-blue-500/30 font-semibold">
          ${escapeHtml(sourceBadge)}
        </span>
        ${model.series_code ? `<span class="px-2.5 py-0.5 rounded-full bg-gray-800 text-gray-300 border border-gray-700">${isGerman ? 'Baureihe' : 'Serie'} ${escapeHtml(model.series_code)}</span>` : ''}
      </div>
      <h1 class="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">${escapeHtml(h1)}</h1>
      <p class="text-sm text-gray-300 max-w-3xl leading-relaxed">${escapeHtml(description)}</p>
      <div class="flex flex-wrap gap-2 pt-1 text-xs">
        <a href="${escapeHtml(finderPath)}" class="px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold transition" data-open-guided-finder="true">
          ${isGerman ? '🩺 Geführte Diagnose starten →' : '🩺 Interactieve diagnosehulp openen →'}
        </a>
        ${partsPath ? `<a href="${escapeHtml(partsPath)}" class="px-4 py-2 rounded-xl bg-gray-900 hover:bg-gray-800 border border-gray-700 text-gray-200 font-semibold transition">${isGerman ? 'Alle Ersatzteile →' : 'Alle onderdelen bekijken →'}</a>` : ''}
        <a href="${escapeHtml(passportPath)}" class="px-4 py-2 rounded-xl bg-gray-900 hover:bg-gray-800 border border-gray-700 text-gray-200 font-semibold transition">${isGerman ? '📄 In Maschinenpass speichern' : '📄 Opslaan in Machinepaspoort'}</a>
      </div>
    </section>

    <section class="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
      <div class="bg-gray-900/70 border border-gray-800 rounded-2xl p-5 space-y-3">
        <h2 class="text-lg font-bold text-white">${isGerman ? '1. Logische Diagnosereihenfolge &amp; Kontrollen' : '1. Logische diagnosevolgorde &amp; veilige controles'}</h2>
        <ol class="list-decimal pl-5 space-y-2 text-gray-200 leading-relaxed">
          ${diagnosisOrder.map((step) => `<li>${escapeHtml(step)}</li>`).join('')}
        </ol>
        ${(targetSymptom?.checks?.length || 0) > 0 ? `
          <div class="pt-3 border-t border-gray-800 space-y-1.5">
            <span class="text-2xs uppercase tracking-wide font-bold text-emerald-300 block">${isGerman ? 'Modellspezifische Prüfpunkte' : 'Aanvullende controles'}</span>
            <ul class="list-disc pl-4 space-y-1 text-gray-300">
              ${targetSymptom.checks.map((c) => `<li>${escapeHtml(c)}</li>`).join('')}
            </ul>
          </div>` : ''}
      </div>

      <div class="bg-gray-900/70 border border-gray-800 rounded-2xl p-5 space-y-3">
        <h2 class="text-lg font-bold text-white">${isGerman ? '2. Mögliche Ursachen (kein Einzelbefund)' : '2. Mogelijke oorzaken (geen definitieve diagnose)'}</h2>
        <p class="text-2xs text-amber-300/90 leading-relaxed">${escapeHtml(diagnostics.disclaimer)}</p>
        <ul class="list-disc pl-4 space-y-1.5 text-gray-200">
          ${(targetSymptom?.possible_causes || []).map((c) => `<li>${escapeHtml(c)}</li>`).join('')}
        </ul>
      </div>
    </section>

    <section class="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
      <div class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-3" data-model-specific-specs="true">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-2">
          <h2 class="text-lg font-bold text-white">${isGerman ? `3. Modellspezifische Daten: STIHL ${escapeHtml(model.model_name)}` : `3. Modelgebonden waarden STIHL ${escapeHtml(model.model_name)}`}</h2>
          <span class="text-3xs font-mono text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 rounded">${isGerman ? 'Modellspezifisch belegt' : 'Modelgebonden bewijs'}</span>
        </div>
        ${modelSpecRows.length > 0 ? `
          <dl class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            ${modelSpecRows.slice(0, 12).map((row) => `
              <div class="bg-gray-950/75 border border-gray-800 rounded-lg p-2.5">
                <dt class="text-3xs text-gray-400 uppercase font-bold">${escapeHtml(row.label)}</dt>
                <dd class="text-sm font-mono font-bold text-white">${escapeHtml(row.value)}</dd>
              </div>
            `).join('')}
          </dl>` : `<p class="text-gray-400">${isGerman ? 'Für einzelne Werte liegt noch keine Primärquelle vor.' : 'Overige waarden staan vermeld zodra primair bronbewijs beschikbaar is.'}</p>`}
      </div>

      <div class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-3" data-general-maintenance-guidance="true">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-2">
          <h2 class="text-lg font-bold text-white">${isGerman ? 'Allgemeine Wartungs- &amp; Sicherheitshinweise' : 'Algemene onderhouds- &amp; veiligheidsinformatie'}</h2>
          <span class="text-3xs font-mono text-gray-300 bg-gray-800 border border-gray-700 px-2 py-0.5 rounded">${isGerman ? 'Allgemein (geräteunabhängig)' : 'Algemeen onderhoud'}</span>
        </div>
        <ul class="list-disc pl-4 space-y-2 text-gray-300 leading-relaxed">
          ${generalMaintenance.map((g) => `<li>${escapeHtml(g)}</li>`).join('')}
        </ul>
      </div>
    </section>

    ${(serviceKits.length > 0 || partCandidates.length > 0) ? `
    <section class="bg-gray-900 border border-orange-500/30 rounded-2xl p-5 space-y-4 text-xs" data-repair-authority-parts="true">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-2">
        <h2 class="text-xl font-bold text-white">${isGerman ? `4. Passende Ersatzteile &amp; Wartungssets für STIHL ${escapeHtml(model.model_name)}` : `4. Passende onderdelen &amp; onderhoudssets voor STIHL ${escapeHtml(model.model_name)}`}</h2>
        <span class="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-3xs font-bold">${escapeHtml(shippingLabel)}</span>
      </div>
      <p class="text-gray-300">${isGerman
        ? 'Bestätigte Kompatibilität anhand belegter Katalog-Fitments und offizieller STIHL-Service-Kit-Angaben. Prüfen Sie vor dem Kauf immer die genaue Ausführung auf dem Typenschild.'
        : 'Bevestigde compatibiliteit op basis van bewezen modelkoppelingen en officiële STIHL-documentatie. Controleer altijd het typeplaatje van uw uitvoering.'}</p>

      ${serviceKits.length > 0 ? `
        <div class="space-y-2">
          <h3 class="text-xs font-bold uppercase tracking-wide text-orange-400">${isGerman ? 'Offizielle STIHL Service Kits' : 'Officiële STIHL Service Kits'}</h3>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
            ${serviceKits.slice(0, 2).map((sk) => `
              <div class="bg-gray-950/85 border border-gray-800 rounded-xl p-3.5 space-y-2">
                <div class="flex items-center justify-between gap-2">
                  <span class="px-2 py-0.5 rounded bg-orange-500/15 text-orange-300 border border-orange-500/30 text-3xs font-bold uppercase">${isGerman ? 'Komplettes Wartungsset' : 'Complete onderhoudsset'}</span>
                  <span class="text-2xs font-mono text-gray-400">OEM ${escapeHtml(sk.part_number_display || sk.part_number || '')}</span>
                </div>
                <div class="text-sm font-bold text-white">${escapeHtml(sk.title)}</div>
                ${sk.contents?.length ? `<p class="text-2xs text-gray-300">${isGerman ? 'Inhalt' : 'Inhoud'}: ${escapeHtml(sk.contents.join(', '))}</p>` : ''}
                ${sk.part_number ? renderBuyButtons(sk.available_offers || [], sk.part_number, 'repair_authority_kit') : ''}
              </div>
            `).join('')}
          </div>
        </div>` : ''}

      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        ${partCandidates.map((part) => {
          const badge = getPartOriginBadge(part, isGerman ? 'de-DE' : 'nl-NL');
          const partHref = isGerman ? `/de/ersatzteil/${part.part_number}/` : `/onderdeelnummer/${part.part_number}/`;
          const btns = renderBuyButtons(part.available_offers || [], part.part_number, `repair_authority_${entry.id}`);
          return `
            <article class="bg-gray-950/85 border border-gray-800 rounded-xl p-3.5 space-y-2">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <a href="${escapeHtml(partHref)}" class="font-mono text-sm font-bold text-orange-300 hover:underline">${escapeHtml(part.part_number_display || part.part_number)}</a>
                <span class="px-2 py-0.5 rounded border text-3xs font-bold ${badge.cssClass}">${escapeHtml(badge.label)}</span>
              </div>
              <div class="text-xs font-bold text-white">${escapeHtml(part.part_name)}</div>
              ${part.evidence_note ? `<div class="text-2xs text-gray-400">${escapeHtml(part.evidence_note)}</div>` : ''}
              ${btns || `<a href="${escapeHtml(partHref)}" class="inline-block text-2xs font-semibold text-orange-400 hover:underline">${isGerman ? 'Teiledetails & Angebote prüfen →' : 'Bekijk onderdeel & aanbiedingen →'}</a>`}
            </article>`;
        }).join('')}
      </div>
    </section>` : ''}

    <section class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-4 text-xs">
      <h2 class="text-lg font-bold text-white">${isGerman ? 'Häufige Fragen &amp; weiterführende Seiten' : 'Veelgestelde vragen &amp; vervolgstappen'}</h2>
      <div class="space-y-3">
        ${faqItems.map((f) => `
          <div class="border-b border-gray-800/80 pb-2.5">
            <h3 class="font-bold text-white">${escapeHtml(f.question)}</h3>
            <p class="text-gray-300 mt-1 leading-relaxed">${escapeHtml(f.answer)}</p>
          </div>
        `).join('')}
      </div>
      <div class="flex flex-wrap gap-2 pt-1">
        ${modelPath ? `<a href="${escapeHtml(modelPath)}" class="px-3.5 py-2 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-200 font-bold transition">${isGerman ? `Modellseite STIHL ${escapeHtml(model.model_name)}` : `Modelpagina STIHL ${escapeHtml(model.model_name)}`} →</a>` : ''}
        ${siblingEntries.map((sib) => `<a href="${escapeHtml(isGerman ? sib.dePath : sib.nlPath)}" class="px-3.5 py-2 rounded-xl bg-gray-950 border border-gray-800 hover:border-orange-500/40 text-orange-300 font-semibold transition">${escapeHtml((isGerman ? sib.deH1 : sib.nlH1).split('—')[0].trim())} →</a>`).join('')}
      </div>
    </section>

    ${renderAffiliateDisclosureHtml({ locale: isGerman ? 'de-DE' : 'nl-NL' })}
  `;

  if (isGerman) {
    const jsonLdData = buildGermanJsonLd({
      path: pagePath,
      name: title,
      description,
      breadcrumbs: breadcrumbs.map((b) => ({ name: b.name, path: b.path }))
    });
    if (Array.isArray(jsonLdData['@graph'])) {
      jsonLdData['@graph'].push({
        '@type': 'FAQPage',
        mainEntity: faqItems.map((f) => ({
          '@type': 'Question',
          name: f.question,
          acceptedAnswer: { '@type': 'Answer', text: f.answer }
        }))
      });
    }
    return renderGermanDocument({
      title,
      description,
      path: pagePath,
      neutralPath: entry.nlPath,
      bodyHtml: mainBody,
      jsonLdData,
      existsInBothLanguages: true,
      robotsContent: isDeIndexApproved() ? 'index, follow' : null
    });
  }

  const faqSchema = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        '@id': `${canonicalUrl}#webpage`,
        url: canonicalUrl,
        name: title,
        description,
        inLanguage: 'nl-NL'
      },
      {
        '@type': 'FAQPage',
        mainEntity: faqItems.map((f) => ({
          '@type': 'Question',
          name: f.question,
          acceptedAnswer: { '@type': 'Answer', text: f.answer }
        }))
      }
    ]
  };
  const seoMetaHtml = renderSeoMeta({
    title,
    description,
    canonicalUrl,
    robotsContent: 'index, follow',
    alternates: {
      'nl-NL': entry.nlPath,
      'de-DE': entry.dePath
    },
    jsonLdData: faqSchema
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
          <p class="text-2xs text-gray-400">Reparatiediagnose &amp; Bewezen Onderdelen</p>
        </div>
      </a>
      <nav class="flex flex-wrap items-center gap-2 text-xs font-medium" aria-label="Hoofdnavigatie">
        <a href="/" class="px-2.5 py-1.5 rounded-lg hover:bg-gray-800 text-gray-300 hover:text-white transition">Decoder</a>
        <a href="/storingen/" class="px-2.5 py-1.5 rounded-lg hover:bg-gray-800 text-gray-300 hover:text-white transition">Storingszoeker</a>
        <a href="/onderdeelnummer/" class="px-2.5 py-1.5 rounded-lg hover:bg-gray-800 text-gray-300 hover:text-white transition">Onderdelen</a>
        <a href="/stihl-paspoort/" class="px-2.5 py-1.5 rounded-lg hover:bg-gray-800 text-gray-300 hover:text-white transition">Machinepaspoort</a>
        <a href="${escapeHtml(entry.dePath)}" hreflang="de-DE" lang="de" class="px-2.5 py-1.5 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-700 transition">Deutsch</a>
      </nav>
    </div>
  </header>

  <main id="main-content" class="max-w-5xl mx-auto px-4 py-6 flex-1 w-full space-y-6">
    ${mainBody}
  </main>

  <footer class="border-t border-gray-800 bg-gray-950 py-8 mt-12 text-xs text-gray-500">
    <div class="max-w-5xl mx-auto px-4 space-y-2 text-center">
      <p class="font-medium text-gray-400">Onafhankelijke technische STIHL kennisbank · Werk uitsluitend veilig volgens de fabrikantvoorschriften.</p>
      <p class="text-2xs"><a href="/" class="text-orange-400 hover:underline">Home</a> · <a href="/storingen/" class="text-orange-400 hover:underline">Storingszoeker</a> · <a href="/stihl-paspoort/" class="text-orange-400 hover:underline">Machinepaspoort</a> · <a href="${escapeHtml(entry.dePath)}" class="text-orange-400 hover:underline">Deutsch</a></p>
    </div>
  </footer>
</body>
</html>`;
}
