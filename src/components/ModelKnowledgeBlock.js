/**
 * Phase 104 — Answer-first Model Knowledge Block for STIHLDecoder.nl
 *
 * Doel: per model een zelfstandig begrijpelijk kennisblok dat direct antwoord geeft op
 * "wat is dit voor machine, welke onderdelen horen erbij en waar vind ik het serienummer",
 * zonder een technische claim te doen die niet door de bestaande bronlaag wordt gedekt.
 *
 * Regels:
 * - Alleen velden die de bestaande publicEvidence-laag als enkelvoudig bevestigd aanmerkt
 *   (`getSingleValuePublicFact`) worden als feit getoond.
 * - Ontbrekend bewijs wordt als "niet gedocumenteerd" benoemd, nooit als 0 of als schatting.
 * - Geen verzonnen prijzen, reviews, productieperiodes, varianten of eigendomsclaims.
 * - De bestaande publicatie- en affiliate-regels blijven leidend; dit blok maakt geen
 *   nieuwe bronstatus en geen nieuwe aanbiedingen aan.
 */

import {
  buildPublicEvidenceFieldMap,
  buildPublicSourceSummary,
  getPublicStatusLabel,
  getSingleValuePublicFact
} from '../publicEvidence.js';
import {
  getFuelDriveLabel,
  getSafeCategorySlug,
  getSafeModelPartsPath,
  getSerialLocationAnswer
} from '../publicationRules.js';
import { ModelFamilyDriveRegistry } from '../ModelFamilyDriveRegistry.js';

const CATEGORY_NOUNS = Object.freeze({
  kettingzagen: 'kettingzaag',
  'accu-kettingzagen': 'accu-kettingzaag',
  bosmaaiers: 'bosmaaier',
  bladblazers: 'bladblazer',
  heggenscharen: 'heggenschaar',
  doorslijpers: 'doorslijper',
  nevelspuiten: 'nevelspuit'
});

const SPEC_FIELDS = Object.freeze([
  { key: 'displacement_cc', label: 'Cilinderinhoud', format: (value) => `${value} cc` },
  { key: 'power_kw', label: 'Motorvermogen', format: (value) => `${value} kW` },
  { key: 'power_hp', label: 'Vermogen (pk)', format: (value) => `${value} pk` },
  { key: 'weight_kg', label: 'Gewicht (kaal motorblok)', format: (value) => `${value} kg` },
  { key: 'bore_mm', label: 'Boring', format: (value) => `${value} mm` },
  { key: 'stroke_mm', label: 'Slag', format: (value) => `${value} mm` },
  { key: 'idle_speed_rpm', label: 'Stationair toerental', format: (value) => `${value} t/min` },
  { key: 'max_speed_rpm', label: 'Maximaal toerental', format: (value) => `${value} t/min` },
  { key: 'fuel_tank_capacity_cm3', label: 'Brandstoftank', format: (value) => `${value} cm³` },
  { key: 'oil_tank_capacity_cm3', label: 'Kettingolietank', format: (value) => `${value} cm³` },
  { key: 'spark_plug', label: 'Bougie', format: (value) => `${value}` },
  { key: 'electrode_gap_mm', label: 'Elektrodenafstand', format: (value) => `${value} mm` },
  { key: 'chain_pitch', label: 'Kettingsteek', format: (value) => `${value}` },
  { key: 'chain_gauge_mm', label: 'Groefbreedte', format: (value) => `${value} mm` },
  { key: 'blowing_force_n', label: 'Blaaskracht', format: (value) => `${value} N` }
]);

const CORE_SPEC_KEYS = Object.freeze(['displacement_cc', 'power_kw', 'weight_kg']);

const SERIAL_SHORT_ANSWER = 'Het serienummer staat doorgaans ingeslagen op het carter of motorhuis, of op het typeplaatje van de machine; een 11-cijferig nummer is een onderdeelnummer en geen uniek machinenummer.';

const NOT_DOCUMENTED = 'Niet gedocumenteerd in de bronlaag';

function normalizeScalarValue(rawValue) {
  if (rawValue === null || rawValue === undefined) return null;
  if (typeof rawValue === 'number') {
    return Number.isFinite(rawValue) ? rawValue : null;
  }
  if (typeof rawValue !== 'string') return null;
  const trimmed = rawValue.trim();
  if (!trimmed) return null;
  if (/^-?[\d.,]+$/.test(trimmed)) {
    const numeric = Number(trimmed.replace(',', '.'));
    if (Number.isFinite(numeric)) return numeric;
  }
  return trimmed;
}

function getConfirmedFact(fieldMap, key) {
  const fact = getSingleValuePublicFact(fieldMap[key] || []);
  if (!fact) return null;
  if (fact.public_evidence_status === 'OFFICIAL_CONFLICTED') return null;
  const value = normalizeScalarValue(fact.normalized_value ?? fact.value);
  if (value === null) return null;
  return { fact, value };
}

function readProductionPeriod(model) {
  const candidate = model?.production_years
    || model?.build_years
    || model?.build_year_range
    || model?.production_period
    || null;
  if (!candidate) return null;
  if (Array.isArray(candidate)) {
    const values = candidate.filter((entry) => entry !== null && entry !== undefined).join(' – ');
    return values || null;
  }
  return String(candidate);
}

/**
 * Bouwt het kennisblok op uit de bestaande bronlaag.
 *
 * @param {object} model Canonieke modelrecord.
 * @param {object} database Canonieke database (`database.models`).
 * @param {object} options `hasParts`, `sectionCount`, `partCount`, `comparison` (optioneel).
 * @returns {object|null}
 */
export function buildModelKnowledge(model, database = {}, options = {}) {
  if (!model || !model.model_name) return null;

  const slug = model.slug || String(model.id || '').replace(/_/g, '-');
  const categorySlug = getSafeCategorySlug(model);
  const fieldMap = buildPublicEvidenceFieldMap(slug, database);
  const sourceSummary = buildPublicSourceSummary(slug, database);
  const serialAnswer = getSerialLocationAnswer(categorySlug);
  const hasParts = Boolean(options.hasParts);
  const sectionCount = Number.isFinite(options.sectionCount) ? options.sectionCount : 0;
  const partCount = Number.isFinite(options.partCount) ? options.partCount : 0;

  const confirmedSpecs = SPEC_FIELDS
    .map((definition) => {
      const confirmed = getConfirmedFact(fieldMap, definition.key);
      if (!confirmed) return null;
      return {
        key: definition.key,
        label: definition.label,
        value: definition.format(confirmed.value),
        status: confirmed.fact.public_evidence_status,
        statusLabel: getPublicStatusLabel(confirmed.fact.public_evidence_status)
      };
    })
    .filter(Boolean);

  const coreSpecs = confirmedSpecs.filter((spec) => CORE_SPEC_KEYS.includes(spec.key));
  const driveResolution = ModelFamilyDriveRegistry.resolveDriveType(model);
  const driveLabel = driveResolution && driveResolution.display && driveResolution.display !== 'UNKNOWN'
    ? driveResolution.display
    : getFuelDriveLabel(model);
  const noun = CATEGORY_NOUNS[categorySlug] || 'machine';
  const seriesLabel = model.series_code ? `seriecode ${model.series_code}` : null;
  const productionPeriod = readProductionPeriod(model);

  const answerParts = [];
  answerParts.push(`De STIHL ${model.model_name} is een ${noun}${seriesLabel ? ` met ${seriesLabel}` : ''}.`);
  if (coreSpecs.length > 0) {
    const specSentence = coreSpecs.map((spec) => `${spec.label.toLowerCase()} van ${spec.value}`).join(', ');
    answerParts.push(`De bronlaag bevestigt als technische kerngegevens: ${specSentence}.`);
  } else {
    answerParts.push('Voor dit model is nog geen technische specificatie met voldoende bronbewijs vastgelegd.');
  }
  if (hasParts && partCount > 0) {
    answerParts.push(`Er zijn ${partCount} canonieke onderdelen in ${sectionCount} onderdelensecties aan dit model gekoppeld.`);
  } else {
    answerParts.push('Voor dit model zijn nog geen onderdelen met tekeningposities gepubliceerd.');
  }
  answerParts.push(SERIAL_SHORT_ANSWER);
  answerParts.push(`De zichtbare bronstatus: ${sourceSummary.summaryLabel}.`);

  const rows = [
    {
      key: 'identity',
      label: 'Modelidentificatie',
      value: `STIHL ${model.model_name}${seriesLabel ? ` · ${seriesLabel}` : ''}${model.category ? ` · ${model.category}` : ''}`,
      documented: true
    },
    {
      key: 'drive',
      label: 'Aandrijving',
      value: driveLabel || NOT_DOCUMENTED,
      documented: Boolean(driveLabel)
    },
    {
      key: 'production',
      label: 'Productieperiode',
      value: productionPeriod || NOT_DOCUMENTED,
      documented: Boolean(productionPeriod)
    },
    {
      key: 'serial',
      label: 'Serienummerlocatie',
      value: serialAnswer,
      documented: true,
      paragraph: true
    },
    {
      key: 'specs',
      label: 'Technische kerngegevens',
      value: confirmedSpecs.length > 0
        ? confirmedSpecs.map((spec) => `${spec.label}: ${spec.value}`).join(' · ')
        : 'Nog geen specificatie met voldoende bronbewijs',
      documented: confirmedSpecs.length > 0
    },
    {
      key: 'parts',
      label: 'Onderdelen & tekeningen',
      value: hasParts && partCount > 0
        ? `${partCount} onderdelen in ${sectionCount} secties`
        : 'Nog geen onderdelen met tekeningposities gepubliceerd',
      documented: hasParts && partCount > 0
    },
    {
      key: 'sources',
      label: 'Bron & verificatie',
      value: sourceSummary.summaryLabel,
      documented: sourceSummary.primaryStatus !== 'UNKNOWN'
    }
  ];

  const safePartsPath = getSafeModelPartsPath(model);
  const links = [];
  if (hasParts && safePartsPath) {
    links.push({
      label: 'Onderdelen, tekeningen en koopmogelijkheden',
      href: safePartsPath,
      description: 'Onderdelensecties met tekeningposities en de bestaande directe koopmogelijkheden per onderdeel.'
    });
  }
  if (categorySlug) {
    links.push({
      label: 'Alle STIHL-modellen in deze categorie',
      href: `/${categorySlug}/`,
      description: 'Categorieoverzicht met modellen, bronstatus en serienummerinformatie.'
    });
  }
  if (options.comparison && options.comparison.href) {
    links.push({
      label: options.comparison.label || 'Modelvergelijking',
      href: options.comparison.href,
      description: 'Vergelijk de technische gegevens met een verwant model.'
    });
  }
  links.push({
    label: 'Onderzoeksmethodologie',
    href: '/methodologie/',
    description: 'Hoe bronnen worden gewogen en wat "bevestigde compatibiliteit" betekent.'
  });
  links.push({
    label: 'Bronnenoverzicht',
    href: '/bronnen/',
    description: 'Gebruikte broncategorieën en de betekenis van de statuslabels.'
  });

  const notDocumented = rows.filter((row) => !row.documented).map((row) => row.label);

  return {
    slug,
    categorySlug,
    modelName: model.model_name,
    title: `STIHL ${model.model_name} in het kort`,
    answer: answerParts.join(' '),
    rows,
    links,
    confirmedSpecs,
    sourceSummary,
    serialAnswer,
    notDocumented,
    evidenceStatus: sourceSummary.primaryStatus
  };
}

function renderRowsHtml(rows) {
  return rows.map((row) => {
    const valueClass = row.documented
      ? 'text-gray-200'
      : 'text-amber-300';
    return `
        <div class="bg-gray-950/60 border border-gray-800 rounded-xl p-3 space-y-1" data-knowledge-row="${row.key}">
          <dt class="text-2xs font-bold uppercase tracking-wide text-gray-400">${row.label}</dt>
          <dd class="text-xs leading-relaxed ${valueClass}">${row.value}</dd>
        </div>`;
  }).join('');
}

function renderLinksHtml(links) {
  return links.map((link) => `
          <li class="leading-relaxed">
            <a href="${link.href}" class="text-orange-400 font-bold hover:underline">${link.label}</a>
            <span class="text-gray-400"> — ${link.description}</span>
          </li>`).join('');
}

/**
 * Rendert het kennisblok als zelfstandige sectie met antwoord, details, bronvermelding
 * en interne links (model → onderdelen → categorie → methodologie → bronnen).
 */
export function renderModelKnowledgeBlockHtml(model, database = {}, options = {}) {
  const knowledge = buildModelKnowledge(model, database, options);
  if (!knowledge) return '';

  const badgeTone = knowledge.evidenceStatus === 'CANONICAL_VERIFIED'
    ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
    : knowledge.evidenceStatus === 'OFFICIAL_CONFLICTED'
      ? 'bg-amber-500/10 text-amber-300 border-amber-500/30'
      : 'bg-blue-500/10 text-blue-300 border-blue-500/30';

  return `
    <!-- Phase 104: Answer-first model knowledge block -->
    <section id="kennisblok" aria-labelledby="kennisblok-titel" class="bg-gray-900/60 border border-gray-800 rounded-2xl p-6 space-y-4" data-knowledge-block="phase104">
      <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 border-b border-gray-800 pb-3">
        <h2 id="kennisblok-titel" class="text-lg font-bold text-white">${knowledge.title}</h2>
        <span class="px-2.5 py-0.5 rounded-full text-2xs font-mono font-bold border ${badgeTone} whitespace-nowrap">${knowledge.sourceSummary.badgeLabel}</span>
      </div>

      <p class="text-sm text-gray-200 leading-relaxed" data-knowledge-answer="phase104">${knowledge.answer}</p>

      <!-- UX-2C: extensive source details stay in the DOM for SEO/answers, collapsed by default. -->
      <details class="border-t border-gray-800 pt-3" data-knowledge-details="true">
        <summary class="cursor-pointer select-none list-none flex items-center justify-between gap-2 min-h-[44px] text-xs font-bold text-white">
          <span>Bronnen, onderbouwing en gerelateerde pagina's</span>
          <span class="text-2xs font-normal text-gray-400">Uitklappen ▾</span>
        </summary>
        <div class="space-y-4 pt-3">
          <dl class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            ${renderRowsHtml(knowledge.rows)}
          </dl>

          <nav aria-label="Gerelateerde pagina's voor STIHL ${knowledge.modelName}" class="border-t border-gray-800 pt-4">
            <h3 class="text-xs font-bold text-white mb-2">Verder op deze site</h3>
            <ul class="text-2xs space-y-1.5">
              ${renderLinksHtml(knowledge.links)}
            </ul>
          </nav>

          <p class="text-2xs text-gray-400 leading-relaxed">
            Dit kennisblok gebruikt uitsluitend gegevens uit de bestaande bronlaag. Ontbrekende waarden worden
            als "niet gedocumenteerd" benoemd en niet als nul of schatting gepresenteerd. Er worden geen prijzen,
            reviews of officiële STIHL-affiliatie geclaimd. Zie de
            <a href="/methodologie/" class="text-orange-400 hover:underline">methodologie</a> en het
            <a href="/onafhankelijkheid/" class="text-orange-400 hover:underline">onafhankelijkheidsbeleid</a>.
          </p>
        </div>
      </details>
    </section>`;
}
