/**
 * Phase 104B — Search-intent block per model.
 *
 * Toont uitsluitend zoekopdrachten die werkelijk in de GSC-export staan, met de
 * werkelijk gemeten vertoningen, klikken en gemiddelde positie. Elke intentiegroep
 * linkt naar de bestaande canonieke pagina die dat antwoord geeft. Er komen geen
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
  'CATEGORY_OVERVIEW',
  'DATABASE_COVERAGE',
  'UNKNOWN'
]);

function sortIntents(intents) {
  return [...intents].sort((a, b) => {
    const left = INTENT_ORDER.indexOf(a.intent);
    const right = INTENT_ORDER.indexOf(b.intent);
    return (left === -1 ? 99 : left) - (right === -1 ? 99 : right);
  });
}

function formatNumber(value) {
  if (!Number.isFinite(value)) return 'niet gemeten';
  return value.toLocaleString('nl-NL');
}

function formatCtr(value) {
  if (!Number.isFinite(value)) return 'niet gemeten';
  return `${(value * 100).toFixed(2).replace('.', ',')}%`;
}

function formatPosition(value) {
  if (!Number.isFinite(value)) return 'niet gemeten';
  return value.toFixed(1).replace('.', ',');
}

/**
 * Linktekst volgt altijd de bestemming: een onderdelen-CTA mag nooit naar de
 * modelpagina wijzen en andersom.
 */
function describeTarget(targetUrl, modelName) {
  if (!targetUrl) return null;
  if (targetUrl.includes('/onderdelen/?q=')) {
    return { label: `Zoek onderdelen voor de STIHL ${modelName}`, kind: 'parts-search' };
  }
  if (targetUrl.endsWith('/onderdelen/')) {
    return { label: `Bekijk onderdelen voor de STIHL ${modelName}`, kind: 'parts-page' };
  }
  if (targetUrl.startsWith('/onderdeelnummer/')) {
    return { label: 'Bekijk het onderdeelnummer in de catalogus', kind: 'part-number' };
  }
  if (targetUrl === '/') {
    return { label: 'Controleer het serienummer met de decoder', kind: 'decoder' };
  }
  if (/^\/(kettingzagen|bladblazers|bosmaaiers|heggenscharen|doorslijpers|nevelspuiten)\/$/.test(targetUrl)) {
    return { label: 'Bekijk het categorieoverzicht', kind: 'category' };
  }
  if (targetUrl === '/database-monitor/') {
    return { label: 'Bekijk de databasedekking', kind: 'database' };
  }
  return { label: `Bekijk de modelpagina van de STIHL ${modelName}`, kind: 'model' };
}

function renderIntentGroup(group) {
  const queries = group.queries
    .map((row) => {
      const metrics = [];
      if (Number.isFinite(row.impressions)) metrics.push(`${formatNumber(row.impressions)} vertoningen`);
      if (Number.isFinite(row.clicks)) metrics.push(`${formatNumber(row.clicks)} klikken`);
      if (Number.isFinite(row.average_position)) metrics.push(`positie ${formatPosition(row.average_position)}`);
      return `"${row.query}"${metrics.length > 0 ? ` <span class="text-gray-500">(${metrics.join(', ')})</span>` : ''}`;
    })
    .join(', ');

  const targetUrl = group.queries.find((row) => row.target_url)?.target_url || null;
  const target = describeTarget(targetUrl, group.model);

  return `
        <li class="leading-relaxed">
          <span class="font-bold text-gray-200">${INTENT_LABELS[group.intent] || group.intent}</span>
          <span class="text-gray-400"> via ${queries}</span>
          ${target ? `<a href="${targetUrl}" class="text-orange-400 font-bold hover:underline"> — ${target.label}</a>` : ''}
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
  const metrics = signals.metrics || {};
  const hasFamilyVariants = signals.queries.some((row) => row.variant_without_own_page);

  return `
    <!-- Phase 104B: measured search-intent answers -->
    <section id="zoekvraag" aria-labelledby="zoekvraag-titel" class="bg-gray-900/60 border border-gray-800 rounded-2xl p-6 space-y-3" data-search-intent-block="phase104b">
      <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 border-b border-gray-800 pb-2">
        <h2 id="zoekvraag-titel" class="text-lg font-bold text-white">Gemeten zoekvraag voor de STIHL ${model.model_name}</h2>
        <span class="text-2xs font-mono font-bold text-orange-400 bg-orange-500/10 px-2 py-0.5 rounded border border-orange-500/20 whitespace-nowrap">
          ${uniqueQueries.size} zoekopdrachten · ${formatNumber(metrics.impressions)} vertoningen
        </span>
      </div>
      <p class="text-sm text-gray-200 leading-relaxed">
        In Google Search Console zijn voor deze pagina ${uniqueQueries.size} zoekopdrachten zichtbaar met samen
        ${formatNumber(metrics.impressions)} vertoningen, ${formatNumber(metrics.clicks)} klikken, een CTR van
        ${formatCtr(metrics.ctr)} en een gemiddelde positie van ${formatPosition(metrics.average_position)}
        (2 t/m 29 november 2026). De meest voorkomende zoekintentie is ${primaryLabel.toLowerCase()}.
      </p>
      <ul class="text-2xs space-y-1.5">
        ${groups.map(renderIntentGroup).join('')}
      </ul>
      <p class="text-2xs text-gray-400 leading-relaxed">
        Deze cijfers zijn de werkelijk gemeten waarden uit de Search Console-export. Welke URL bij een zoekopdracht
        vertoond werd, is in die export niet opgenomen; de koppeling hieronder is de bestaande pagina die de vraag
        inhoudelijk beantwoordt.
        ${hasFamilyVariants ? 'Zoekopdrachten op familieniveau staan bij de familiepagina; uitvoeringen zonder eigen pagina worden hier niet als aparte machine gepresenteerd.' : ''}
      </p>
    </section>`;
}
