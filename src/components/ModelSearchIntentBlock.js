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
  INTENT_LABELS,
  loadKeywordBaseline,
  buildKeywordMapping
} from '../seo/KeywordIntelligence.js';

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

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

/**
 * UX-2C — Internal GSC overview for the protected quality dashboard.
 * Public model pages no longer show GSC impressions/clicks/CTR/position; the
 * measured query intelligence lives here behind the existing admin route.
 *
 * @returns {string}
 */
export function renderAdminGscSearchIntentSectionHtml() {
  try {
    const baseline = loadKeywordBaseline();
    const mapping = buildKeywordMapping(baseline);
    const rows = Array.isArray(mapping.rows) ? mapping.rows : [];
    const measurement = mapping.measurement || baseline.measurement || {};
    const totals = rows.reduce((acc, row) => {
      const impressions = Number(row.impressions) || 0;
      const clicks = Number(row.clicks) || 0;
      const position = Number(row.average_position);
      acc.impressions += impressions;
      acc.clicks += clicks;
      if (Number.isFinite(position)) acc.positionWeighted += position * impressions;
      return acc;
    }, { impressions: 0, clicks: 0, positionWeighted: 0 });
    const totalCtr = totals.impressions > 0 ? totals.clicks / totals.impressions : null;
    const totalPosition = totals.impressions > 0 ? totals.positionWeighted / totals.impressions : null;
    const groups = new Map();
    for (const row of rows) {
      const key = row.page_model || row.canonical_model || row.model_family || 'Niet aan model gekoppeld';
      if (!groups.has(key)) groups.set(key, { key, rows: [], impressions: 0, clicks: 0 });
      const group = groups.get(key);
      group.rows.push(row);
      group.impressions += Number(row.impressions) || 0;
      group.clicks += Number(row.clicks) || 0;
    }
    const sortedGroups = [...groups.values()].sort((a, b) => (b.impressions - a.impressions) || a.key.localeCompare(b.key, 'nl'));
    const groupsHtml = sortedGroups.map((group) => `
      <details class="rounded-xl border border-gray-800 bg-gray-950/60" data-admin-gsc-model="${escapeHtml(group.key)}">
        <summary class="cursor-pointer select-none list-none flex flex-wrap items-center justify-between gap-2 p-3 min-h-[44px] text-xs">
          <span class="font-bold text-white">${escapeHtml(group.key)}</span>
          <span class="font-mono text-2xs text-gray-400">${group.rows.length} zoekopdrachten · ${formatNumber(group.impressions)} vertoningen · ${formatNumber(group.clicks)} klikken</span>
        </summary>
        <div class="overflow-x-auto border-t border-gray-800 px-3 pb-3">
          <table class="w-full text-left text-2xs">
            <thead class="text-gray-500"><tr><th class="py-2 pr-3">Zoekopdracht</th><th class="py-2 pr-3">Intentie</th><th class="py-2 pr-3 text-right">Vertoningen</th><th class="py-2 pr-3 text-right">Klikken</th><th class="py-2 pr-3 text-right">CTR</th><th class="py-2 pr-3 text-right">Positie</th><th class="py-2">Doel</th></tr></thead>
            <tbody class="divide-y divide-gray-800/70">
              ${group.rows.slice().sort((a, b) => (Number(b.impressions) || 0) - (Number(a.impressions) || 0)).map((row) => `
                <tr>
                  <td class="py-1.5 pr-3 text-gray-200">${escapeHtml(row.query)}</td>
                  <td class="py-1.5 pr-3 text-gray-400">${escapeHtml(INTENT_LABELS[row.target_intent] || row.target_intent || 'Onbekend')}</td>
                  <td class="py-1.5 pr-3 text-right font-mono text-gray-300">${formatNumber(Number(row.impressions))}</td>
                  <td class="py-1.5 pr-3 text-right font-mono text-gray-300">${formatNumber(Number(row.clicks))}</td>
                  <td class="py-1.5 pr-3 text-right font-mono text-gray-300">${formatCtr(Number(row.ctr))}</td>
                  <td class="py-1.5 pr-3 text-right font-mono text-gray-300">${formatPosition(Number(row.average_position))}</td>
                  <td class="py-1.5 font-mono text-orange-400 break-all">${escapeHtml(row.target_url || 'Geen landingspagina')}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </details>`).join('');

    const period = measurement.start && measurement.end
      ? `${measurement.start} t/m ${measurement.end}`
      : 'onbekende meetperiode';
    return `
    <!-- UX-2C: internal GSC search-intent overview, never rendered on public pages -->
    <section class="bg-gray-900/60 p-5 rounded-2xl border border-purple-500/30 space-y-4" data-admin-gsc-search-intent="true">
      <div class="flex flex-wrap items-start justify-between gap-2 border-b border-gray-800 pb-3">
        <div>
          <span class="text-3xs uppercase tracking-wider font-mono text-purple-300 bg-purple-500/10 px-2 py-0.5 rounded border border-purple-500/20">Alleen intern · noindex</span>
          <h2 class="text-lg font-bold text-white mt-1">Google Search Console — zoekintentie</h2>
          <p class="text-2xs text-gray-400">Gemeten zoekopdrachten voor ${escapeHtml(baseline.property || 'stihldecoder.nl')} · ${escapeHtml(period)}.</p>
        </div>
        <div class="flex flex-wrap gap-2 text-right">
          <div class="bg-gray-950/80 px-3 py-1.5 rounded-lg border border-gray-800"><span class="text-3xs text-gray-400 block">Zoekopdrachten</span><span class="font-mono text-sm font-bold text-white">${formatNumber(rows.length)}</span></div>
          <div class="bg-gray-950/80 px-3 py-1.5 rounded-lg border border-gray-800"><span class="text-3xs text-gray-400 block">Vertoningen</span><span class="font-mono text-sm font-bold text-orange-400">${formatNumber(measurement.visible_query_impressions ?? totals.impressions)}</span></div>
          <div class="bg-gray-950/80 px-3 py-1.5 rounded-lg border border-gray-800"><span class="text-3xs text-gray-400 block">Klikken</span><span class="font-mono text-sm font-bold text-white">${formatNumber(measurement.visible_query_clicks ?? totals.clicks)}</span></div>
          <div class="bg-gray-950/80 px-3 py-1.5 rounded-lg border border-gray-800"><span class="text-3xs text-gray-400 block">CTR</span><span class="font-mono text-sm font-bold text-white">${formatCtr(totalCtr)}</span></div>
          <div class="bg-gray-950/80 px-3 py-1.5 rounded-lg border border-gray-800"><span class="text-3xs text-gray-400 block">Gem. positie</span><span class="font-mono text-sm font-bold text-white">${formatPosition(totalPosition)}</span></div>
        </div>
      </div>
      <p class="text-2xs text-gray-400 leading-relaxed">
        Deze cijfers zijn de werkelijk gemeten waarden uit de Search Console-export (${formatNumber(measurement.impressions)} property-vertoningen en ${formatNumber(measurement.clicks)} property-klikken totaal). De tabel toont uitsluitend de zichtbare zoekopdrachten uit de export; er worden geen cijfers aangevuld of geschat. Publieke machinepagina's bevatten deze interne statistieken niet meer.
      </p>
      <div class="space-y-2">${groupsHtml}</div>
    </section>`;
  } catch (error) {
    return `
    <section class="bg-gray-900/60 p-5 rounded-2xl border border-gray-800/80 space-y-2" data-admin-gsc-search-intent="error">
      <h2 class="text-lg font-bold text-white">Google Search Console — zoekintentie</h2>
      <p class="text-xs text-amber-300">Het GSC-overzicht kon tijdelijk niet worden geladen: ${escapeHtml(error?.message || error)}.</p>
    </section>`;
  }
}
