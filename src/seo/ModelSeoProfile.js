/**
 * Phase 104B — Per-model SEO profile for STIHLDecoder.nl
 *
 * Bouwt per modelpagina de title, metabeschrijving, H1, intro en FAQ op basis van:
 * - de werkelijk gemeten zoekvragen uit de GSC-export (intentie en familie),
 * - de bestaande bronlaag (alleen enkelvoudig bevestigde specificaties),
 * - de werkelijke onderdelaantallen uit de canonieke catalogus.
 *
 * Er worden geen technische claims, prijzen, reviews of aantallen verzonnen. Een
 * zoekterm wordt per pagina hooguit één keer in titel, metabeschrijving en intro
 * gebruikt; er is geen meta-keyword, geen verborgen tekst en geen pagina per
 * schrijfwijze.
 */

import {
  getSearchIntentSignalsForModel,
  INTENT_LABELS,
  loadKeywordBaseline,
  normalizeModelName,
  SEARCH_INTENTS
} from './KeywordIntelligence.js';
import {
  buildPublicEvidenceFieldMap,
  getSingleValuePublicFact
} from '../publicEvidence.js';
import { getSafeCategorySlug } from '../publicationRules.js';
import { resolveTechnicalFields } from '../TechnicalFieldResolver.js';

const MODEL_DISAMBIGUATION_HINTS = Object.freeze({
  'ms-200': {
    shortTag: 'Achterhandgreep',
    introSentence: 'Deze pagina betreft de MS 200 met traditionele achterhandgreep (serie 1129); voor de boomverzorgingszaag met tophandle zie afzonderlijk de STIHL MS 200 T.',
    faqQuestion: 'Wat is het verschil tussen de STIHL MS 200 (achterhandgreep) en de MS 200 T?',
    faqAnswer: 'De STIHL MS 200 en MS 200 T delen motorbasis serie 1129 maar verschillen in greepopbouw en uitvoering (achterhandgreep versus top-handle boomverzorgingszaag). Beide hebben een eigen model- en onderdelensectie in de catalogus.'
  },
  'ms-200-t': {
    shortTag: 'Top-Handle',
    introSentence: 'Dit betreft specifiek de STIHL MS 200 T top-handle boomverzorgingszaag (serie 1129), afzonderlijk vastgelegd naast de MS 200 achterhandgreep-uitvoering en opvolger MS 201 TC-M.',
    faqQuestion: 'Is de STIHL MS 200 T gelijk aan de MS 200 of MS 201 TC-M?',
    faqAnswer: 'Nee. De STIHL MS 200 T is de top-handle boomverzorgingszaag uit serie 1129, terwijl de MS 200 de achterhandgreep-uitvoering is en de MS 201 TC-M tot de modernere serie 1145 behoort.'
  },
  'ms-341': {
    shortTag: '59 cc',
    introSentence: 'De STIHL MS 341 uit profi-serie 1135 wordt afzonderlijk van de zwaardere MS 361 bijgehouden met eigen cilinder-, zuiger- en onderdelenkoppelingen.',
    faqQuestion: 'Waarin onderscheidt de STIHL MS 341 zich van de MS 361 in serie 1135?',
    faqAnswer: 'Beide modellen vallen onder serie 1135, maar de STIHL MS 341 en MS 361 hebben eigen gedocumenteerde motorgegevens en aparte onderdelensecties die niet onderling worden gemengd.'
  },
  'she-71': {
    shortTag: 'Bladzuiger 230V',
    introSentence: 'De STIHL SHE 71 is een elektrische bladzuiger en versnipperaar op netstroom (230V), afzonderlijk gedocumenteerd naast de BGE 71 die uitsluitend als bladblazer functioneert.',
    faqQuestion: 'Wat is het verschil tussen de STIHL SHE 71 en de BGE 71?',
    faqAnswer: 'De STIHL SHE 71 combineert zuigen, versnipperen en blazen op 230V netstroom, terwijl de BGE 71 als elektrische bladblazer is geregistreerd. Beide hebben eigen onderdelenkoppelingen.'
  }
});

const TITLE_SUFFIX = ' | STIHLDecoder';
const MAX_TITLE_LENGTH = 70;
const MIN_DESCRIPTION_LENGTH = 120;
const MAX_DESCRIPTION_LENGTH = 165;

const CATEGORY_NOUNS = Object.freeze({
  kettingzagen: 'kettingzaag',
  'accu-kettingzagen': 'accu-kettingzaag',
  bosmaaiers: 'bosmaaier',
  bladblazers: 'bladblazer',
  heggenscharen: 'heggenschaar',
  doorslijpers: 'doorslijper',
  nevelspuiten: 'nevelspuit'
});

const INTENT_NOUNS = Object.freeze({
  MODEL_IDENTIFICATION: { short: 'Modelinfo', long: 'modelinformatie' },
  SERIAL_NUMBER: { short: 'Serienummer', long: 'serienummer' },
  PRODUCTION_YEAR: { short: 'Bouwjaar', long: 'bouwjaar' },
  TECHNICAL_SPECIFICATIONS: { short: 'Specificaties', long: 'specificaties' },
  PART_NUMBER_LOOKUP: { short: 'Onderdeelnummers', long: 'onderdeelnummers' },
  PARTS_CATALOG: { short: 'Onderdelen', long: 'onderdelen' },
  PARTS_DIAGRAM: { short: 'Onderdelentekening', long: 'onderdelentekening' },
  REPAIR: { short: 'Reparatie', long: 'reparatie' },
  MAINTENANCE: { short: 'Onderhoud', long: 'onderhoud' },
  COMMERCIAL: { short: 'Onderdelen', long: 'onderdelen' },
  TRANSACTIONAL: { short: 'Onderdelen', long: 'onderdelen' },
  CATEGORY_OVERVIEW: { short: 'Modeloverzicht', long: 'modeloverzicht' },
  DATABASE_COVERAGE: { short: 'Databasedekking', long: 'databasedekking' },
  UNKNOWN: { short: 'Modelinfo', long: 'modelinformatie' }
});

const PARTS_INTENTS = Object.freeze([
  SEARCH_INTENTS.PARTS_CATALOG,
  SEARCH_INTENTS.PARTS_DIAGRAM,
  SEARCH_INTENTS.PART_NUMBER_LOOKUP
]);

const SPEC_FIELDS = Object.freeze([
  { key: 'displacement_cc', label: 'cilinderinhoud', format: (value) => `${value} cc` },
  { key: 'power_kw', label: 'motorvermogen', format: (value) => `${value} kW` },
  { key: 'weight_kg', label: 'gewicht', format: (value) => `${value} kg` }
]);

function normalizeScalar(rawValue) {
  if (rawValue === null || rawValue === undefined) return null;
  if (typeof rawValue === 'number') return Number.isFinite(rawValue) ? rawValue : null;
  if (typeof rawValue !== 'string') return null;
  const trimmed = rawValue.trim();
  if (!trimmed) return null;
  if (/^-?[\d.,]+$/.test(trimmed)) {
    const numeric = Number(trimmed.replace(',', '.'));
    return Number.isFinite(numeric) ? numeric : null;
  }
  return trimmed;
}

function readConfirmedSpecs(model, slug, database) {
  const fieldMap = buildPublicEvidenceFieldMap(slug, database);
  const resolved = resolveTechnicalFields({
    exactModelObj: model,
    model_slug: slug,
    model: model?.model_name,
    baseModel: model?.model_name,
    resolvedModel: model?.model_name,
    identityStatus: 'MODEL_CONFIRMED',
    category: model?.category
  }, database);

  const specs = [];
  for (const definition of SPEC_FIELDS) {
    const peFact = getSingleValuePublicFact(fieldMap[definition.key] || []);
    const resolvedField = resolved?.publicEvidenceFields?.[definition.key];
    if (peFact?.public_evidence_status === 'OFFICIAL_CONFLICTED' || resolvedField?.evidence_status === 'OFFICIAL_CONFLICTED') {
      continue;
    }
    const rawVal = (peFact && peFact.single_value_eligible !== false)
      ? (peFact.normalized_value ?? peFact.value)
      : (resolvedField?.single_value_eligible ? resolvedField.value : resolved?.technicalSpecs?.[definition.key]);
    const value = normalizeScalar(rawVal);
    if (value === null) continue;
    specs.push({ key: definition.key, label: definition.label, value: definition.format(value) });
  }
  return specs;
}

function findFamilyForModel(baseModel, baseline) {
  const families = Array.isArray(baseline.model_families) ? baseline.model_families : [];
  const wantedPage = normalizeModelName(baseModel);
  const wanted = normalizeModelName(baseModel).split('/')[0].trim();
  return families.find((family) => family.pages?.some((page) => normalizeModelName(page.model) === wantedPage))
    || families.find((family) => normalizeModelName(family.family) === wanted)
    || null;
}

function pickPrimaryIntent(intents = []) {
  if (!Array.isArray(intents) || intents.length === 0) return null;
  return intents[0].intent || null;
}

/**
 * Kiest de twee kernwoorden voor titel en H1. Onderdelen en specificaties zijn
 * concreter dan "modelinfo"; serienummer is de vaste tweede aanvulling.
 *
 * "Onderdelen" verschijnt alleen als de pagina die ook echt toont: een gemeten
 * onderdelenvraag is geen bewijs dat deze uitvoering een onderdelenlijst heeft.
 */
function chooseNouns({ hasParts }) {
  const head = hasParts ? 'Onderdelen' : 'Modelinfo';
  return [head, 'Specificaties', 'Serienummer'];
}

function buildTitle(modelName, context) {
  const nouns = chooseNouns(context);
  const hint = context.disambiguation?.shortTag ? ` (${context.disambiguation.shortTag})` : '';
  let title = `STIHL ${modelName}${hint}: ${nouns.slice(0, 2).join(' & ')}${TITLE_SUFFIX}`;
  if (title.length > MAX_TITLE_LENGTH) title = `STIHL ${modelName}: ${nouns.slice(0, 2).join(' & ')}${TITLE_SUFFIX}`;
  if (title.length > MAX_TITLE_LENGTH) title = `STIHL ${modelName}: ${nouns[0]}${TITLE_SUFFIX}`;
  return title;
}

function formatSectionsText(sectionCount) {
  return sectionCount === 1 ? '1 sectie' : `${sectionCount} secties`;
}

function buildDescription(modelName, { hasParts, partCount, sectionCount, specs, disambiguation }) {
  const sentences = [];
  if (hasParts && partCount > 0) {
    sentences.push(`${partCount} STIHL ${modelName} onderdelen in ${formatSectionsText(sectionCount)} met koopopties.`);
  } else {
    sentences.push(`Modeldata en bronstatus van de STIHL ${modelName}.`);
  }
  if (specs.length > 0) {
    sentences.push(`Bevestigd: ${specs.slice(0, 2).map((spec) => `${spec.label} ${spec.value}`).join(' en ')}.`);
  } else if (hasParts && partCount > 0) {
    sentences.push('Directe zoekhulp voor onderhoudssets, filters en slijtagedelen.');
  } else {
    sentences.push('Ontbrekende fabrieksgegevens staan als niet gedocumenteerd vermeld.');
  }

  const closing = disambiguation?.shortTag
    ? `${disambiguation.shortTag} · storingen, serienummer & bouwjaarcontrole.`
    : 'Inclusief storingen, serienummer & bouwjaarcontrole.';
  let description = sentences.join(' ');
  if (`${description} ${closing}`.length <= MAX_DESCRIPTION_LENGTH) {
    description = `${description} ${closing}`;
  } else if (`${description} Plus uitleg waar u het serienummer vindt.`.length <= MAX_DESCRIPTION_LENGTH) {
    description = `${description} Plus uitleg waar u het serienummer vindt.`;
  }
  if (description.length < MIN_DESCRIPTION_LENGTH) {
    const extra = 'Specificaties en onderdelen worden per uitvoering bijgehouden; niets wordt als nul of schatting gepresenteerd.';
    if (`${description} ${extra}`.length <= MAX_DESCRIPTION_LENGTH) description = `${description} ${extra}`;
  }
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    const cut = description.slice(0, MAX_DESCRIPTION_LENGTH - 1);
    description = `${cut.slice(0, cut.lastIndexOf(' ')).replace(/[,;:\s]+$/, '')}.`;
  }
  return description;
}

function buildHeadline(modelName, context) {
  const nouns = chooseNouns(context);
  const hint = context.disambiguation?.shortTag ? ` (${context.disambiguation.shortTag})` : '';
  return `STIHL ${modelName}${hint}: ${nouns.join(', ')}`;
}

function buildIntro(modelName, { noun, seriesCode, hasParts, partCount, sectionCount, specs, family, disambiguation }) {
  const sentences = [];
  sentences.push(`De STIHL ${modelName} is een ${noun}${seriesCode ? ` uit serie ${seriesCode}` : ''}.`);
  if (disambiguation?.introSentence) {
    sentences.push(disambiguation.introSentence);
  }

  if (hasParts && partCount > 0) {
    sentences.push(`De catalogus koppelt ${partCount} canonieke onderdelen in ${formatSectionsText(sectionCount)} aan dit model, met tekeningposities en de bestaande koopmogelijkheden per onderdeel.`);
  } else {
    sentences.push('Voor dit model zijn nog geen onderdelen met tekeningposities gepubliceerd.');
  }

  if (specs.length > 0) {
    sentences.push(`De bronlaag bevestigt ${specs.slice(0, 2).map((spec) => `${spec.label} ${spec.value}`).join(' en ')}.`);
  } else {
    sentences.push('Fabrieksgegevens die niet door de bronlaag worden gedekt, staan als niet gedocumenteerd vermeld.');
  }

  const hasVariantQueries = Array.isArray(family?.variants) && family.variants.length > 0;
  if (hasVariantQueries) {
    sentences.push(`Uitvoeringen zoals ${family.variants.map((variant) => `${family.family} ${variant}`).join(', ')} blijven afzonderlijke machines met eigen gegevens.`);
  }

  sentences.push(`Controleer model en uitvoering altijd via het typeplaatje of de handleiding; het serienummer staat op het carter of motorhuis.`);
  return sentences.join(' ');
}

function buildFaqs(modelName, { hasParts, partCount, sectionCount, specs, family, primaryIntent, disambiguation }) {
  const faqs = [];

  if (hasParts && partCount > 0) {
    faqs.push({
      key: 'parts',
      question: `Welke onderdelen en tekeningposities zijn er voor de STIHL ${modelName}?`,
      answer: `De database koppelt ${partCount} canonieke onderdelen in ${formatSectionsText(sectionCount)} aan de STIHL ${modelName}. De onderdelengids toont de volledige lijst met tekeningposities en de koopmogelijkheden die de bestaande affiliatecontroles hebben doorstaan.`
    });
  } else {
    faqs.push({
      key: 'parts',
      question: `Zijn er onderdelen voor de STIHL ${modelName}?`,
      answer: `Voor de STIHL ${modelName} zijn nog geen onderdelen met tekeningposities gepubliceerd. Zoek op onderdeelnummer in de onderdelencatalogus of gebruik de onderdelenzoeker; ontbrekende koppelingen worden niet als bestaand gepresenteerd.`
    });
  }

  faqs.push({
    key: 'specs',
    question: `Wat zijn de technische specificaties van de STIHL ${modelName}?`,
    answer: specs.length > 0
      ? `De bronlaag bevestigt ${specs.map((spec) => `${spec.label} ${spec.value}`).join(', ')}. Overige fabrieksgegevens worden pas getoond wanneer een primaire bron ze eenduidig bevestigt.`
      : `Voor de STIHL ${modelName} is nog geen technische specificatie met voldoende bronbewijs vastgelegd. Ontbrekende waarden worden niet als nul of schatting gepresenteerd.`
  });

  if (hasParts || specs.length > 0) {
    faqs.push({
      key: 'repair',
      question: `Welke gegevens helpen bij onderhoud of storingen aan de STIHL ${modelName}?`,
      answer: specs.length > 0
        ? `Op deze modelpagina staan de gedocumenteerde fabrieks- en afstelwaarden (${specs.slice(0, 3).map((s) => `${s.label} ${s.value}`).join(', ')}) samen met bijbehorende mogelijke oorzaken, controles en bewezen onderdelen of onderhoudssets.`
        : `Gebruik het overzicht met bewezen onderdelen en onderhoudssets voor de STIHL ${modelName} en controleer altijd eerst typeplaatje, uitvoering en veiligheidsvoorschriften.`
    });
  }

  if (disambiguation?.faqQuestion) {
    faqs.push({
      key: 'disambiguation',
      question: disambiguation.faqQuestion,
      answer: disambiguation.faqAnswer
    });
  }

  if (family && Array.isArray(family.pages) && family.pages.length > 1) {
    const siblings = family.pages
      .map((page) => page.model)
      .filter((name) => normalizeModelName(name) !== normalizeModelName(modelName));
    if (siblings.length > 0) {
      faqs.push({
        key: 'variants',
        question: `Is de STIHL ${modelName} hetzelfde als de ${siblings.join(' of ')}?`,
        answer: `Nee. ${[modelName, ...siblings].join(', ')} staan als afzonderlijke uitvoeringen in de database. Specificaties, onderdelenkoppelingen en bronbewijs worden per uitvoering bijgehouden en niet samengevoegd.`
      });
    }
  }

  if (primaryIntent && INTENT_LABELS[primaryIntent]) {
    faqs.push({
      key: 'intent',
      question: `Waar vind ik ${INTENT_NOUNS[primaryIntent]?.long || 'modelinformatie'} van de STIHL ${modelName}?`,
      answer: `Op deze pagina staan de bevestigde modelgegevens en de verwijzingen naar de onderdelengids, de categorie en de methodologie. Zoekopdrachten naar ${INTENT_NOUNS[primaryIntent]?.long || 'dit model'} wijzen naar deze bestaande pagina; er zijn geen aparte pagina's per schrijfwijze.`
    });
  }

  return faqs;
}

/**
 * Bouwt het SEO-profiel voor een modelpagina.
 *
 * @param {object} model Canonieke modelrecord.
 * @param {object} database Canonieke database.
 * @param {object} options `hasParts`, `sectionCount`, `partCount`, `intents`, `primaryIntent`, `secondaryIntent`.
 */
export function buildModelSeoProfile(model, database = {}, options = {}) {
  if (!model || !model.model_name) return null;

  const slug = model.slug || String(model.id || '').replace(/_/g, '-');
  const categorySlug = getSafeCategorySlug(model);
  const hasParts = Boolean(options.hasParts);
  const partCount = Number.isFinite(options.partCount) ? options.partCount : 0;
  const sectionCount = Number.isFinite(options.sectionCount) ? options.sectionCount : 0;
  const specs = readConfirmedSpecs(model, slug, database);
  const disambiguation = MODEL_DISAMBIGUATION_HINTS[slug] || null;
  const baseline = loadKeywordBaseline();
  const family = findFamilyForModel(model.model_name, baseline);

  let intents = Array.isArray(options.intents) ? options.intents : [];
  let primaryIntent = options.primaryIntent || pickPrimaryIntent(intents);
  if (intents.length === 0) {
    // Zonder meegegeven intenties leest het profiel de gemeten zoekvraag zelf.
    const signals = getSearchIntentSignalsForModel(model.model_name);
    if (signals.status === 'MEASURED_GSC') {
      intents = signals.intents;
      primaryIntent = primaryIntent || signals.primaryIntent;
    }
  }
  const secondaryIntent = options.secondaryIntent || (intents[1] ? intents[1].intent : null);
  const noun = CATEGORY_NOUNS[categorySlug] || 'machine';

  const context = {
    hasParts,
    partCount,
    sectionCount,
    specs,
    primaryIntent,
    secondaryIntent,
    family,
    disambiguation,
    noun,
    seriesCode: model.series_code || null
  };

  const metaTitle = buildTitle(model.model_name, context);
  const metaDescription = buildDescription(model.model_name, context);
  const h1 = buildHeadline(model.model_name, context);
  const intro = buildIntro(model.model_name, context);
  const faqs = buildFaqs(model.model_name, context);

  const siblingPages = family && Array.isArray(family.pages)
    ? family.pages
      .filter((page) => normalizeModelName(page.model) !== normalizeModelName(model.model_name))
      .map((page) => ({
        model: page.model,
        href: page.url || (page.slug && page.category_slug ? `/${page.category_slug}/${page.slug}/` : null)
      }))
      .filter((page) => Boolean(page.href))
    : [];

  return {
    slug,
    modelName: model.model_name,
    categorySlug,
    family: family ? family.family : null,
    primaryIntent,
    secondaryIntent,
    intents,
    metaTitle,
    metaDescription,
    h1,
    intro,
    faqs,
    siblingPages,
    specs,
    measuredIntents: intents.map((intent) => intent.intent),
    hasParts,
    partCount,
    sectionCount
  };
}

export const SEO_PROFILE_LIMITS = Object.freeze({
  MAX_TITLE_LENGTH,
  MIN_DESCRIPTION_LENGTH,
  MAX_DESCRIPTION_LENGTH
});
