/**
 * Phase 104 — Search-intent block per model.
 *
 * Toont uitsluitend zoekopdrachten die werkelijk in de GSC-baseline staan en
 * koppelt elke intentiegroep aan de bestaande canonieke pagina. Er komen geen
 * nieuwe pagina's per schrijfwijze, geen verborgen zoekwoorden en geen
 * meta-keywords aan te pas.
 */

import {
  getSearchIntentSignalsForModel,
  INTENT_LABELS
} from '../seo/KeywordIntelligence.js';

const INTENT_ORDER = Object.freeze([
  'MODEL_IDENTIFICATION',
  'SERIAL_NUMBER',
  'PRODUCTION_YEAR',
  'TECHNICAL_SPECIFICATIONS',
  'PARTS_CATALOG',
  'PARTS_DIAGRAM',
  'PART_NUMBER_LOOKUP',
  'REPAIR',
  'MAINTENANCE',
  'COMMERCIAL',
  'TRANSACTIONAL',
  'UNKNOWN'
]);

function sortIntents(intents) {
  return [...intents].sort((a, b) => {
    const left = INTENT_ORDER.indexOf(a.intent);
    const right = INTENT_ORDER.indexOf(b.intent);
    return (left === -1 ? 99 : left) - (right === -1 ? 99 : right);
  });
}

function renderIntentGroup(group) {
  const queries = group.queries.map((row) => `"${row.query}"`).join(', ');
  const targetUrl = group.queries.find((row) => row.target_url)?.target_url || null;
  // De linktekst volgt de bestemming: een onderdelen-CTA mag nooit naar de modelpagina wijzen.
  const pointsToParts = Boolean(targetUrl) && targetUrl.includes('/onderdelen/');
  const linkText = pointsToParts
    ? `Bekijk onderdelen voor de STIHL ${group.model}`
    : `Bekijk de modelpagina van de STIHL ${group.model}`;

  return `
        <li class="leading-relaxed">
          <span class="font-bold text-gray-200">${INTENT_LABELS[group.intent] || group.intent}</span>
          <span class="text-gray-400"> via ${queries}</span>
          ${targetUrl ? `<a href="${targetUrl}" class="text-orange-400 font-bold hover:underline"> — ${linkText}</a>` : ''}
        </li>`;
}

/**
 * @param {object} model Canonieke modelrecord (`model_name`).
 * @returns {string} HTML of een lege string wanneer er geen gemeten zoekvraag is.
 */
export function renderModelSearchIntentBlockHtml(model) {
  if (!model || !model.model_name) return '';
  const signals = getSearchIntentSignalsForModel(model.model_name);
  if (signals.status !== 'MEASURED_GSC' || signals.queries.length === 0) return '';

  const groups = sortIntents(
    signals.intents.map((intent) => ({
      intent: intent.intent,
      model: model.model_name,
      queries: signals.queries.filter((row) => row.target_intent === intent.intent)
    }))
  );

  const uniqueQueries = new Set(signals.queries.map((row) => row.query_key));
  const primaryLabel = INTENT_LABELS[signals.primaryIntent] || 'modelinformatie';

  return `
    <!-- Phase 104: measured search-intent answers -->
    <section id="zoekvraag" aria-labelledby="zoekvraag-titel" class="bg-gray-900/60 border border-gray-800 rounded-2xl p-6 space-y-3" data-search-intent-block="phase104">
      <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 border-b border-gray-800 pb-2">
        <h2 id="zoekvraag-titel" class="text-lg font-bold text-white">Veelgezocht over de STIHL ${model.model_name}</h2>
        <span class="text-2xs font-mono font-bold text-orange-400 bg-orange-500/10 px-2 py-0.5 rounded border border-orange-500/20 whitespace-nowrap">
          ${uniqueQueries.size} gemeten zoekopdrachten
        </span>
      </div>
      <p class="text-sm text-gray-200 leading-relaxed">
        Voor de STIHL ${model.model_name} is de meest voorkomende zoekvraag in Google Search Console gericht op
        ${primaryLabel.toLowerCase()}. Hieronder staan de werkelijk gemeten zoekopdrachten, gegroepeerd per zoekintentie,
        met de bestaande pagina die dat antwoord geeft. Schrijfvarianten van hetzelfde model leiden naar dezelfde pagina;
        verschillende machines (zoals de MS 200 en MS 200 T) houden hun eigen pagina.
      </p>
      <ul class="text-2xs space-y-1.5">
        ${groups.map(renderIntentGroup).join('')}
      </ul>
      <p class="text-2xs text-gray-400 leading-relaxed">
        Deze lijst bevat alleen zoekopdrachten uit de bevestigde Search Console-baseline. Per zoekwoord zijn geen losse
        vertoningen of klikken openbaar gemaakt; die worden daarom niet als cijfer getoond.
      </p>
    </section>`;
}
