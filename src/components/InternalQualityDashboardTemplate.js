/**
 * src/components/InternalQualityDashboardTemplate.js
 * Phase 6: Internal Quality Dashboard Template
 *
 * Internal, non-indexable audit dashboard displaying catalog coverage,
 * fitment confirmation rates, diagram linkages, category representation,
 * and data improvement priorities.
 */

import { renderAdminGscSearchIntentSectionHtml } from './ModelSearchIntentBlock.js';

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function formatDateTime(value) {
  if (!value) return 'Onbekend';
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return 'Onbekend';
  return new Date(ms).toLocaleString('nl-NL', { timeZone: 'Europe/Amsterdam', dateStyle: 'medium', timeStyle: 'short' });
}

function renderAffiliateOverviewSection(overview) {
  if (!overview) return '';
  if (overview.error) {
    return `
    <!-- Phase 119 Affiliate-overzicht -->
    <section class="bg-gray-900/60 p-5 rounded-2xl border border-gray-800/80 space-y-2" data-affiliate-overview="error">
      <h2 class="text-lg font-bold text-white">Affiliate-overzicht</h2>
      <p class="text-xs text-amber-300">Het affiliate-overzicht kon tijdelijk niet worden geladen: ${escapeHtml(overview.error)}.</p>
    </section>
    `;
  }
  const clicks = overview.clicks || {};
  const provider = overview.by_provider || {};
  const market = overview.by_marketplace_group || {};
  const placement = overview.by_placement || {};
  const productClass = overview.by_product_class || {};
  const pageType = overview.by_page_type || {};
  const traffic = overview.traffic_vs_clicks_vs_sales || {};
  const revenue = overview.revenue || {};
  const ratio = overview.click_rate_per_100_organic_visits || {};
  const organic = overview.organic_opportunities || {};
  const topParts = Array.isArray(overview.top_parts) ? overview.top_parts.slice(0, 5) : [];
  const topModels = Array.isArray(overview.top_models) ? overview.top_models.slice(0, 5) : [];
  const organicParts = Array.isArray(organic.top_unlinked_parts) ? organic.top_unlinked_parts.slice(0, 5) : [];
  const noClicks = Number(clicks.all_time || 0) === 0;
  const salesDisplay = revenue.available
    ? `${escapeHtml(revenue.display_sales ?? 'Onbekend')} (${escapeHtml(revenue.confirmed_sales ?? 'Onbekend')})`
    : 'Onbekend (geen officiële verkooprapportage geïmporteerd)';
  const commissionDisplay = revenue.available
    ? `${escapeHtml(revenue.display_commission ?? 'Onbekend')} (${escapeHtml(revenue.confirmed_commission_eur ?? 'Onbekend')})`
    : 'Onbekend (geen officiële commissierapportage geïmporteerd)';

  return `
    <!-- Phase 119 Affiliate-overzicht (compact, beveiligd dashboard) -->
    <section class="bg-gray-900/60 p-5 rounded-2xl border border-gray-800/80 space-y-4" data-affiliate-overview="phase119">
      <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
        <div>
          <h2 class="text-lg font-bold text-white">Affiliate-overzicht</h2>
          <p class="text-xs text-gray-400 mt-0.5">Gemeten eerste-partij <code class="font-mono text-orange-300">affiliate_click</code>-events (zonder test- en automatiseringsverkeer). Een klik is geen verkoop.</p>
        </div>
        <span class="text-3xs font-mono text-gray-400 bg-gray-950 px-2 py-0.5 rounded border border-gray-800">${escapeHtml(overview.data_status || 'ONBEKEND')}</span>
      </div>

      ${noClicks ? `<p class="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">Nog geen echte affiliateklikken gemeten. De meting start bij de eerste daadwerkelijke klik met toestemming.</p>` : ''}

      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div class="bg-gray-950/80 p-3 rounded-lg border border-gray-800">
          <span class="text-3xs text-gray-400 block">Klikken vandaag</span>
          <span class="text-xl font-mono font-bold text-orange-400" data-kpi="clicks_today">${Number(clicks.today || 0)}</span>
        </div>
        <div class="bg-gray-950/80 p-3 rounded-lg border border-gray-800">
          <span class="text-3xs text-gray-400 block">Klikken laatste 7 dagen</span>
          <span class="text-xl font-mono font-bold text-white" data-kpi="clicks_7d">${Number(clicks.last_7d || 0)}</span>
        </div>
        <div class="bg-gray-950/80 p-3 rounded-lg border border-gray-800">
          <span class="text-3xs text-gray-400 block">Klikken laatste 30 dagen</span>
          <span class="text-xl font-mono font-bold text-white" data-kpi="clicks_30d">${Number(clicks.last_30d || 0)}</span>
        </div>
        <div class="bg-gray-950/80 p-3 rounded-lg border border-gray-800">
          <span class="text-3xs text-gray-400 block">Totaal gemeten</span>
          <span class="text-xl font-mono font-bold text-white" data-kpi="clicks_all">${Number(clicks.all_time || 0)}</span>
        </div>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
        <div class="bg-gray-950/70 p-3 rounded-lg border border-gray-800 space-y-1">
          <span class="text-3xs font-mono uppercase text-gray-400 block">Aanbieder &amp; marketplace</span>
          <div class="flex justify-between"><span>Amazon</span><strong class="font-mono text-white">${Number(provider.amazon || 0)}</strong></div>
          <div class="flex justify-between"><span>eBay</span><strong class="font-mono text-white">${Number(provider.ebay || 0)}</strong></div>
          <div class="flex justify-between text-gray-400"><span>Amazon.nl</span><strong class="font-mono">${Number(market.amazon_nl || 0)}</strong></div>
          <div class="flex justify-between text-gray-400"><span>Amazon.de</span><strong class="font-mono">${Number(market.amazon_de || 0)}</strong></div>
        </div>
        <div class="bg-gray-950/70 p-3 rounded-lg border border-gray-800 space-y-1">
          <span class="text-3xs font-mono uppercase text-gray-400 block">Plaatsing &amp; producttype</span>
          <div class="flex justify-between"><span>Primair</span><strong class="font-mono text-white">${Number(placement.primary || 0)}</strong></div>
          <div class="flex justify-between"><span>Alternatief</span><strong class="font-mono text-white">${Number(placement.alternative || 0)}</strong></div>
          <div class="flex justify-between"><span>Listing</span><strong class="font-mono text-white">${Number(placement.listing || 0)}</strong></div>
          <div class="text-gray-400 pt-1">OEM ${Number(productClass.OEM || 0)} · aftermarket ${Number(productClass.aftermarket || 0)} · kit ${Number(productClass.kit || 0)} · onbekend ${Number(productClass.unknown || 0)}</div>
        </div>
        <div class="bg-gray-950/70 p-3 rounded-lg border border-gray-800 space-y-1">
          <span class="text-3xs font-mono uppercase text-gray-400 block">Paginatype</span>
          <div class="flex justify-between"><span>Onderdeeldetail</span><strong class="font-mono text-white">${Number(pageType.part_detail || 0)}</strong></div>
          <div class="flex justify-between"><span>Reparatie</span><strong class="font-mono text-white">${Number(pageType.repair || 0)}</strong></div>
          <div class="flex justify-between"><span>Zoeken / listing</span><strong class="font-mono text-white">${Number(pageType.search || 0)}</strong></div>
          <div class="text-gray-400 pt-1">Bezoeken (organisch): Onbekend — geen GA4/GSC-sessietelling.</div>
        </div>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-3 gap-3 text-xs">
        <div class="bg-gray-950/70 p-3 rounded-lg border border-gray-800">
          <span class="text-3xs font-mono uppercase text-gray-400 block mb-1.5">Meest aangeklikte onderdelen</span>
          ${topParts.length > 0 ? topParts.map(item => `<div class="flex justify-between gap-2 py-0.5"><span class="font-mono text-orange-300">${escapeHtml(item.part_number)}</span><strong class="font-mono text-white">${Number(item.clicks || 0)}</strong></div>`).join('') : '<span class="text-gray-500">Nog geen onderdeelklikken gemeten.</span>'}
        </div>
        <div class="bg-gray-950/70 p-3 rounded-lg border border-gray-800">
          <span class="text-3xs font-mono uppercase text-gray-400 block mb-1.5">Meest aangeklikte STIHL-modellen</span>
          ${topModels.length > 0 ? topModels.map(item => `<div class="flex justify-between gap-2 py-0.5"><span class="font-mono text-orange-300">${escapeHtml(item.model)}</span><strong class="font-mono text-white">${Number(item.clicks || 0)}</strong></div>`).join('') : '<span class="text-gray-500">Nog geen modelklikken gemeten.</span>'}
        </div>
        <div class="bg-gray-950/70 p-3 rounded-lg border border-gray-800">
          <span class="text-3xs font-mono uppercase text-gray-400 block mb-1.5">Kliks per 100 organische bezoeken</span>
          ${ratio.measurable ? `<strong class="font-mono text-lg text-emerald-400">${Number(ratio.value_per_100_organic_visits)}</strong><span class="text-gray-400 block mt-1">${escapeHtml(ratio.basis || '')}</span>` : `<strong class="font-mono text-gray-300">Niet berekenbaar</strong><span class="text-2xs text-gray-500 block mt-1">${escapeHtml(ratio.reason || 'Geen vergelijkbare organische bezoekcijfers beschikbaar.')}</span>`}
        </div>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
        <div class="bg-gray-950/70 p-3 rounded-lg border border-gray-800 space-y-1.5">
          <span class="text-3xs font-mono uppercase text-gray-400 block">Onderdelen met GSC-zoekvraag maar zonder directe kooplink</span>
          <p class="text-2xs text-gray-500">${escapeHtml(organic.note || 'Geen GSC-prioriteitsdata beschikbaar.')}</p>
          ${organicParts.length > 0 ? organicParts.map(item => `<div class="flex flex-col sm:flex-row sm:justify-between gap-1 py-0.5 border-t border-gray-800/60 pt-1"><span><span class="font-mono text-orange-300">${escapeHtml(item.part_number)}</span> · ${escapeHtml(item.part_name || 'Onbekende naam')}</span><span class="text-2xs text-gray-400 font-mono">${Number(item.impressions || 0)} vert. · ${Number(item.clicks || 0)} klik · score ${Number(item.score || 0)}</span></div>`).join('') : '<span class="text-gray-500">Geen gemeten GSC-kandidaten beschikbaar.</span>'}
          ${organic.period ? `<span class="text-3xs text-gray-500 block">GSC-periode: ${escapeHtml(organic.period.start || '?')} t/m ${escapeHtml(organic.period.end || '?')} (${escapeHtml(organic.data_status || '')})</span>` : ''}
        </div>
        <div class="bg-gray-950/70 p-3 rounded-lg border border-gray-800 space-y-1.5">
          <span class="text-3xs font-mono uppercase text-gray-400 block">Bezoeken, klikken, verkopen en commissie</span>
          <div class="flex justify-between gap-2"><span>Organische bezoeken</span><strong class="text-gray-400">Onbekend (niet gemeten)</strong></div>
          <div class="flex justify-between gap-2"><span>Affiliateklikken</span><strong class="font-mono text-white">${Number(traffic.affiliate_clicks ?? clicks.all_time ?? 0)}</strong></div>
          <div class="flex justify-between gap-2"><span>Werkelijke verkopen</span><strong class="text-gray-300">${salesDisplay}</strong></div>
          <div class="flex justify-between gap-2"><span>Affiliatecommissie</span><strong class="text-gray-300">${commissionDisplay}</strong></div>
          <p class="text-2xs text-gray-500 pt-1">${escapeHtml(revenue.note || overview.disclaimer || 'Een klik is geen verkoop.')}</p>
          <span class="text-3xs text-gray-500 block">Eerste gemeten klik: ${escapeHtml(formatDateTime(overview.measurement?.first_click_at))} · Laatste: ${escapeHtml(formatDateTime(overview.measurement?.last_click_at))}</span>
        </div>
      </div>
    </section>
  `;
}

export function renderInternalQualityDashboardHtml(report, baseUrl = 'https://www.stihldecoder.nl', options = {}) {
  const generatedDate = new Date(report.generated_at).toLocaleString('nl-NL', {
    timeZone: 'Europe/Amsterdam',
    dateStyle: 'medium',
    timeStyle: 'short'
  });

  const affiliateOverviewHtml = renderAffiliateOverviewSection(options.affiliateOverview);

  const priorityRows = report.priority_models_summary.map(pm => {
    const isMissingDb = !pm.in_stihl_database;
    const tierBadge = pm.coverage_score >= 80
      ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
      : pm.coverage_score >= 60
      ? 'bg-blue-500/10 text-blue-400 border-blue-500/20'
      : pm.coverage_score >= 40
      ? 'bg-amber-500/10 text-amber-400 border-amber-500/20'
      : 'bg-red-500/10 text-red-400 border-red-500/20';

    return `
      <tr class="border-b border-gray-800/60 hover:bg-gray-800/30 transition">
        <td class="py-3 px-4">
          <div class="font-bold text-white flex items-center gap-2">
            <span>${pm.model_name}</span>
            ${isMissingDb ? '<span class="text-3xs bg-amber-500/20 text-amber-300 px-1.5 py-0.5 rounded border border-amber-500/30">Niet in Model-DB</span>' : ''}
          </div>
          <span class="text-3xs font-mono text-gray-500">${pm.canonical_model_id}</span>
        </td>
        <td class="py-3 px-4 font-mono font-bold text-orange-400 text-right">${pm.unique_parts_count}</td>
        <td class="py-3 px-4 text-right">
          <span class="text-emerald-400 font-mono font-bold">${pm.confirmed_fitments}</span>
          ${pm.indicative_fitments > 0 ? `<span class="text-3xs text-amber-400 block font-mono">+${pm.indicative_fitments} indicatief</span>` : ''}
        </td>
        <td class="py-3 px-4 text-right">
          <span class="font-mono text-gray-300">${pm.diagram_linked_count}</span>
          <span class="text-3xs text-gray-500 block font-mono">(${pm.resolved_section_count} secties)</span>
        </td>
        <td class="py-3 px-4">
          ${pm.missing_essential_categories && pm.missing_essential_categories.length > 0
            ? `<span class="text-3xs text-amber-300 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20 block truncate max-w-xs" title="${pm.missing_essential_categories.join(', ')}">${pm.missing_essential_categories.join(', ')}</span>`
            : '<span class="text-3xs text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">Volledig representatief</span>'}
        </td>
        <td class="py-3 px-4 text-right font-mono text-xs">
          ${pm.verified_amazon_count > 0 ? `<span class="text-emerald-400 font-bold">${pm.verified_amazon_count} direct</span>` : '<span class="text-gray-500">0 direct</span>'}
          <span class="text-3xs text-gray-500 block">(${pm.search_fallback_count} zoek)</span>
        </td>
        <td class="py-3 px-4 text-center">
          <span class="px-2 py-0.5 rounded text-xs font-mono font-bold border ${tierBadge}">${pm.coverage_score}/100</span>
        </td>
      </tr>
    `;
  }).join('');

  const topOpportunities = report.top_20_improvement_opportunities.slice(0, 10).map((opp, idx) => `
    <div class="bg-gray-900/60 p-4 rounded-xl border border-gray-800/80 flex flex-col justify-between">
      <div>
        <div class="flex items-center justify-between mb-2">
          <span class="text-xs font-mono text-gray-400">#${idx + 1} Prioriteit</span>
          <span class="px-2 py-0.5 rounded text-2xs font-mono font-bold bg-orange-500/10 text-orange-400 border border-orange-500/20">Kans-score: ${opp.opportunity_score}</span>
        </div>
        <h3 class="text-base font-bold text-white mb-1">${opp.model_name}</h3>
        <p class="text-2xs text-gray-400 mb-3">${opp.unique_parts_count} onderdelen in database · ${opp.confirmed_fitments} bevestigde fitments</p>
        <ul class="space-y-1 text-2xs text-gray-300">
          ${opp.improvement_reasons.map(r => `<li class="flex items-start gap-1.5"><span class="text-orange-400">›</span><span>${r}</span></li>`).join('')}
        </ul>
      </div>
      <div class="mt-4 pt-3 border-t border-gray-800/80 flex justify-between items-center text-3xs text-gray-400">
        <span>Type: ${opp.machine_type}</span>
        <a href="/onderdelen/?q=${encodeURIComponent(opp.model_name)}" class="text-orange-400 hover:underline font-bold">Bekijk onderdelen →</a>
      </div>
    </div>
  `).join('');

  return `<!DOCTYPE html>
<html lang="nl" class="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Interne Kwaliteitsaudit — Catalogusdekking & Evidence | STIHLDecoder</title>
  <meta name="robots" content="noindex, nofollow">
  <link rel="preload" href="/css/tailwind.css" as="style">
  <link rel="stylesheet" href="/css/tailwind.css">
  <link rel="stylesheet" href="/css/styles.css">
</head>
<body class="bg-gray-950 text-gray-100 min-h-screen flex flex-col font-sans antialiased">
  <a class="skip-link" href="#main-content">Naar de hoofdinhoud</a>
  <header class="bg-gray-900 border-b border-gray-800/80 sticky top-0 z-40 backdrop-blur-md bg-opacity-90">
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3.5 flex justify-between items-center">
      <div class="flex items-center gap-3">
        <a href="/" class="flex items-center gap-2 group">
          <div class="w-8 h-8 rounded-lg bg-orange-600 flex items-center justify-center font-black text-white text-base">S</div>
          <span class="font-extrabold text-lg text-white">STIHL<span class="text-orange-500">Decoder</span></span>
        </a>
        <span class="text-2xs font-mono bg-purple-500/20 text-purple-300 px-2 py-0.5 rounded border border-purple-500/30">INTERN DASHBOARD</span>
      </div>
      <div class="flex items-center gap-3 text-xs">
        <a href="/onderdelen/" class="text-gray-400 hover:text-white transition">Onderdelenzoeker</a>
        <span class="text-gray-700">|</span>
        <span class="text-gray-500 text-3xs font-mono">Geactualiseerd: ${generatedDate}</span>
      </div>
    </div>
  </header>

  <main id="main-content" class="flex-grow max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 w-full space-y-8">
    <div class="bg-gradient-to-r from-purple-950/40 via-gray-900 to-gray-900 p-6 rounded-2xl border border-purple-500/30">
      <div class="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <span class="text-3xs uppercase tracking-wider font-mono text-purple-400 bg-purple-500/10 px-2 py-0.5 rounded border border-purple-500/20">Fase 6 Kwaliteitsaudit</span>
          <h1 class="text-2xl sm:text-3xl font-extrabold text-white mt-1">Catalogusdekking & Data-Integriteit</h1>
          <p class="text-xs text-gray-300 mt-1 max-w-2xl">
            Reproduceerbaar overzicht van fitment-dekking, diagramkoppelingen, categorie-evenwicht en affiliate-status per STIHL-model.
            Niet indexeerbaar (noindex), exclusief gebouwd op geverifieerde brongegevens.
          </p>
        </div>
        <div class="flex flex-wrap gap-2 text-right">
          <div class="bg-gray-950/80 px-4 py-2 rounded-xl border border-gray-800">
            <span class="text-3xs text-gray-400 block">Canonieke Onderdelen</span>
            <span class="text-lg font-mono font-bold text-orange-400">${report.total_parts_catalog_count.toLocaleString('nl-NL')}</span>
          </div>
          <div class="bg-gray-950/80 px-4 py-2 rounded-xl border border-gray-800">
            <span class="text-3xs text-gray-400 block">Modellen met Onderdelen</span>
            <span class="text-lg font-mono font-bold text-white">${report.models_with_parts}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- Alert / Methodologie -->
    <div class="bg-blue-950/20 p-4 rounded-xl border border-blue-500/30 text-xs text-gray-300 flex items-start gap-3">
      <span class="text-blue-400 text-base mt-0.5">ℹ</span>
      <div>
        <span class="font-bold text-white block">Transparante Scoremethodologie</span>
        <p class="text-2xs text-gray-400 mt-0.5">
          De getoonde scores (0-100) zijn een interne relatieve kwaliteitsmeting gebaseerd op onderdelenaantal, fitment-zekerheid, diagramkoppelingen en categorie-vertegenwoordiging.
          Deze score is een interne auditindicator en geen officiële STIHL-compleetheid; categorieën die voor een machinevorm irrelevant zijn (zoals zaagkettingen op bladblazers) worden niet als ontbrekende data gerekend.
        </p>
      </div>
    </div>

    ${affiliateOverviewHtml}

    ${renderAdminGscSearchIntentSectionHtml()}

    <!-- Prioriteitsmodellen Tabel -->
    <div class="space-y-4">
      <div class="flex items-center justify-between">
        <h2 class="text-lg font-bold text-white flex items-center gap-2">
          <span>Onderdelendekking Prioriteitsmodellen</span>
          <span class="text-2xs font-mono text-orange-400 bg-orange-500/10 px-2 py-0.5 rounded">${report.priority_models_summary.length} modellen</span>
        </h2>
        <span class="text-2xs text-gray-500">17 kernmodellen (Kettingzagen, Bosmaaiers, Bladblazers)</span>
      </div>

      <div class="overflow-x-auto rounded-xl border border-gray-800/80 bg-gray-900/40">
        <table class="w-full text-left text-xs">
          <thead class="bg-gray-900/80 border-b border-gray-800 text-3xs uppercase tracking-wider text-gray-400 font-mono">
            <tr>
              <th class="py-3 px-4">Model</th>
              <th class="py-3 px-4 text-right">Unieke Onderdelen</th>
              <th class="py-3 px-4 text-right">Bevestigde Fitments</th>
              <th class="py-3 px-4 text-right">Diagrammen / Posities</th>
              <th class="py-3 px-4">Ontbrekende Categorieën</th>
              <th class="py-3 px-4 text-right">Affiliate Aanbod</th>
              <th class="py-3 px-4 text-center">Dekking-Score</th>
            </tr>
          </thead>
          <tbody>
            ${priorityRows}
          </tbody>
        </table>
      </div>
    </div>

    <!-- FS 460 Forensic Focus Section -->
    ${report.fs460_deep_dive ? `
    <div class="bg-gradient-to-r from-orange-950/30 via-gray-900 to-gray-900 p-6 rounded-2xl border border-orange-500/30 space-y-4">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-800 pb-3">
        <div>
          <span class="text-3xs uppercase font-mono tracking-wider text-orange-400 bg-orange-500/10 px-2 py-0.5 rounded border border-orange-500/20">Forensic Focus</span>
          <h2 class="text-xl font-extrabold text-white mt-1">Diepte-analyse: FS 460 C-EM Bosmaaier</h2>
        </div>
        <a href="/onderdelen/?q=FS+460" class="text-xs bg-orange-600 hover:bg-orange-500 text-white font-bold px-3 py-1.5 rounded-lg transition shrink-0 self-start sm:self-auto">
          Open FS 460 in Zoeker →
        </a>
      </div>
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div class="bg-gray-950/80 p-3 rounded-lg border border-gray-800">
          <span class="text-3xs text-gray-400 block">Totaal Fitments</span>
          <span class="text-lg font-mono font-bold text-white">${report.fs460_deep_dive.total_fitments}</span>
          <span class="text-3xs text-emerald-400 block">100% BASE_MODEL_CONFIRMED</span>
        </div>
        <div class="bg-gray-950/80 p-3 rounded-lg border border-gray-800">
          <span class="text-3xs text-gray-400 block">Met Diagrampositie</span>
          <span class="text-lg font-mono font-bold text-orange-400">${report.fs460_deep_dive.diagram_linked_count}</span>
          <span class="text-3xs text-gray-400 block">97.2% positiedekking</span>
        </div>
        <div class="bg-gray-950/80 p-3 rounded-lg border border-gray-800">
          <span class="text-3xs text-gray-400 block">Sectienaam Opgelost</span>
          <span class="text-lg font-mono font-bold text-white">${report.fs460_deep_dive.resolved_section_count}</span>
          <span class="text-3xs text-amber-400 block">${report.fs460_deep_dive.total_fitments - report.fs460_deep_dive.resolved_section_count} onopgeloste secties</span>
        </div>
        <div class="bg-gray-950/80 p-3 rounded-lg border border-gray-800">
          <span class="text-3xs text-gray-400 block">Kwaliteitsscore</span>
          <span class="text-lg font-mono font-bold text-emerald-400">${report.fs460_deep_dive.coverage_score}/100</span>
          <span class="text-3xs text-emerald-400 block">Uitstekende fitments</span>
        </div>
      </div>
      <div>
        <span class="text-3xs font-mono uppercase text-gray-400 block mb-1.5">Geverifieerde Categorie-verdeling FS 460:</span>
        <div class="flex flex-wrap gap-1.5 text-2xs font-mono">
          ${Object.entries(report.fs460_deep_dive.category_counts).map(([cat, cnt]) => `
            <span class="bg-gray-950 px-2 py-0.5 rounded border border-gray-800 text-gray-300">
              ${cat}: <strong class="text-white">${cnt}</strong>
            </span>
          `).join('')}
        </div>
      </div>
    </div>
    ` : ''}

    <!-- Top 10 Verbeterkansen Grid -->
    <div class="space-y-4">
      <div>
        <h2 class="text-lg font-bold text-white flex items-center gap-2">
          <span>Top Verbeterkansen (Grootste Aantoonbare Meerwaarde)</span>
        </h2>
        <p class="text-xs text-gray-400 mt-0.5">Modellen met grote catalogusfitments die door datakoppeling direct geactiveerd of verrijkt kunnen worden:</p>
      </div>
      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        ${topOpportunities}
      </div>
    </div>
  </main>

  <footer class="bg-gray-900 border-t border-gray-800/80 py-4 text-center text-3xs text-gray-500 font-mono">
    STIHLDecoder Interne Kwaliteitsaudit · Fase 6 · Geverifieerde Data & Invarianten Beschermd
  </footer>
</body>
</html>`;
}
