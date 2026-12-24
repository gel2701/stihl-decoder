/**
 * Protected Video Commerce Dashboard template.
 *
 * Rendered only behind the existing administrator key. Shows per video the
 * linked products, active Amazon/eBay offers, NL/DE coverage, verification
 * status, last check, visits and affiliate clicks, conversion data, generated
 * YouTube descriptions and warnings. Description and pinned comment can be
 * copied with one click; JSON and CSV exports use the same data.
 */

import { MAX_PRIMARY_PRODUCTS } from '../video/VideoCommerceRegistry.js';

export const VIDEO_COMMERCE_DASHBOARD_PATH = '/admin/video-commerce';

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function formatDate(value) {
  return value ? String(value).slice(0, 10) : 'Niet gemeten';
}

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function buildVideoCommerceCsv(dashboard) {
  const header = [
    'video_key', 'youtube_id', 'topic', 'maintenance_action', 'registered',
    'linked_products', 'active_offers_nl', 'active_offers_de', 'missing_offers',
    'visits', 'affiliate_clicks', 'confirmed_sales_video_attributed',
    'warnings', 'last_checked_at', 'description_hash', 'description_stale'
  ];
  const rows = (dashboard?.videos || []).map((video) => {
    const products = video.products || [];
    const activeOffers = (market) => products.reduce((sum, product) => sum + ((product.markets?.[market]?.active_offers || []).length), 0);
    return [
      video.video_key,
      video.youtube_id || '',
      video.video?.topic || '',
      video.video?.maintenance_action || '',
      video.video?.registered ? 'yes' : 'no',
      products.length,
      activeOffers('NL'),
      activeOffers('DE'),
      (video.resolved?.missing_offers || []).length,
      video.analytics?.measured_visits ?? 0,
      video.analytics?.measured_affiliate_clicks ?? 0,
      video.analytics?.confirmed_sales_attributed ?? 0,
      (video.monitor?.warnings || []).length + (video.monitor?.description_warnings || []).length,
      video.monitor?.last_checked_at || '',
      video.descriptions?.nl?.description_hash || '',
      (video.monitor?.description_warnings || []).length > 0 ? 'yes' : 'no'
    ];
  });
  return [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

function renderMarketCell(product, market) {
  const entry = product.markets?.[market];
  if (!entry) return '<span class="text-gray-500">–</span>';
  const offers = entry.active_offers || [];
  if (offers.length === 0) {
    return `<span class="text-amber-300">Geen actieve aanbieding</span><br><span class="text-2xs text-gray-500">${escapeHtml(entry.blocked_reason || 'NEEDS_EVIDENCE')}</span>`;
  }
  return offers.map((offer) => `<span class="inline-block font-mono text-2xs text-emerald-300">${escapeHtml(offer.marketplace)}</span> <span class="text-2xs text-gray-400">${escapeHtml(offer.offer_id)}</span>`).join('<br>');
}

function renderProductRow(product) {
  const statusColor = product.offer_status === 'ACTIVE' ? 'text-emerald-300' : (product.offer_status === 'PARTIAL_COVERAGE' ? 'text-amber-300' : 'text-red-300');
  return `<tr class="border-t border-gray-800 align-top" data-video-product="${escapeHtml(product.part_number)}">
    <td class="py-2 pr-3"><span class="font-semibold text-white">${escapeHtml(product.name)}</span><br><span class="font-mono text-2xs text-gray-400">${escapeHtml(product.part_number_display)}</span><br><span class="text-2xs text-gray-500">${escapeHtml(product.product_id)} · prioriteit ${escapeHtml(product.commercial_priority)}</span></td>
    <td class="py-2 pr-3 text-2xs ${statusColor} font-bold">${escapeHtml(product.offer_status || 'NEEDS_EVIDENCE')}<br><span class="text-gray-500 font-normal">${escapeHtml(product.verification_status || product.markets?.NL?.verification_status || '')}</span></td>
    <td class="py-2 pr-3 text-2xs">${renderMarketCell(product, 'NL')}</td>
    <td class="py-2 pr-3 text-2xs">${renderMarketCell(product, 'DE')}</td>
    <td class="py-2 text-2xs text-gray-400">${escapeHtml(formatDate(product.last_commercial_verification_date))}</td>
  </tr>`;
}

function renderWarnings(warnings, descriptionWarnings) {
  const all = [...(warnings || []), ...(descriptionWarnings || [])];
  if (all.length === 0) return '<p class="text-2xs text-emerald-300">Geen waarschuwingen.</p>';
  return `<ul class="space-y-1">${all.map((warning) => `<li class="text-2xs ${warning.severity === 'info' ? 'text-gray-300' : 'text-amber-300'}" data-warning-type="${escapeHtml(warning.type)}"><strong>${escapeHtml(warning.type)}</strong>: ${escapeHtml(warning.message)}</li>`).join('')}</ul>`;
}

function renderDescriptionBlock(video) {
  const nl = video.descriptions?.nl;
  const de = video.descriptions?.de;
  const combined = video.descriptions?.combined;
  if (!nl && !de) return '<p class="text-2xs text-gray-500">Geen beschrijving beschikbaar.</p>';
  const block = (label, locale, data) => data ? `
    <details class="rounded-lg border border-gray-800 bg-gray-950 p-3" data-description-locale="${locale}">
      <summary class="cursor-pointer text-sm font-semibold text-white">${label} · ${escapeHtml(data.title)}</summary>
      <p class="mt-2 text-2xs text-gray-500">Hash: <span class="font-mono">${escapeHtml(data.description_hash)}</span></p>
      <pre class="mt-2 whitespace-pre-wrap text-2xs text-gray-200 bg-black/40 rounded p-3" data-description-text="${locale}">${escapeHtml(data.description)}</pre>
      <div class="mt-2 flex flex-wrap gap-2">
        <button type="button" onclick="copyVideoCommerceText(this, 'description-${locale}')" class="min-h-[40px] px-3 rounded-lg bg-orange-600 text-white text-xs font-bold" data-copy-description="${locale}">Kopieer beschrijving (${locale.toUpperCase()})</button>
        <button type="button" onclick="copyVideoCommerceText(this, 'pinned-${locale}')" class="min-h-[40px] px-3 rounded-lg border border-gray-700 text-gray-200 text-xs font-bold" data-copy-pinned="${locale}">Kopieer vastgezette reactie</button>
      </div>
      <textarea class="sr-only" readonly data-copy-source="description-${locale}">${escapeHtml(data.description)}</textarea>
      <textarea class="sr-only" readonly data-copy-source="pinned-${locale}">${escapeHtml(data.pinned_comment)}</textarea>
    </details>` : '';
  return `<div class="space-y-2">${block('Nederlands', 'nl', nl)}${block('Deutsch', 'de', de)}${block('Gecombineerd NL/DE', 'combined', combined)}</div>`;
}

/**
 * Render the dashboard HTML.
 * `dashboard`: { generatedAt, videos: [...], totals, analytics }
 * `keyParam`: optional admin key query string (never rendered by default).
 */
export function renderVideoCommerceDashboardHtml(dashboard, { keyParam = '' } = {}) {
  const exportSuffix = keyParam ? `&key=${encodeURIComponent(keyParam)}` : '';
  const videoCards = (dashboard?.videos || []).map((video) => {
    const resolved = video.resolved || {};
    const products = video.products || [];
    const analytics = video.analytics || {};
    const topProducts = (analytics.top_products || []).map((item) => `<li>${escapeHtml(item.part_number)} — ${escapeHtml(item.product_name || '')}: <strong>${escapeHtml(item.clicks)}</strong> klik(ken)</li>`).join('') || '<li class="text-gray-500">Geen gemeten klikken.</li>';
    return `<section class="rounded-2xl border border-gray-800 bg-gray-900/60 p-4 space-y-4" data-video-commerce-card="${escapeHtml(video.video_key)}">
      <header class="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 class="text-lg font-bold text-white">${escapeHtml(video.video?.title?.nl || video.video_key)}</h2>
          <p class="text-2xs text-gray-400 font-mono">${escapeHtml(video.video_key)} · YouTube: ${video.youtube_id ? `<a class="text-orange-300 underline" href="https://www.youtube.com/watch?v=${escapeHtml(video.youtube_id)}" target="_blank" rel="noopener noreferrer">${escapeHtml(video.youtube_id)}</a>` : '<span class="text-amber-300">nog geen geregistreerde video</span>'}</p>
          <p class="text-2xs text-gray-400">Onderwerp: ${escapeHtml(video.video?.topic || '')} · Onderhoudshandeling: ${escapeHtml(video.video?.maintenance_action || '–')} · Laatste commerciële verificatie: ${escapeHtml(formatDate(video.video?.last_commercial_verification_date))}</p>
        </div>
        <div class="text-right text-2xs">
          <p>Laatste controle: <strong>${escapeHtml(formatDate(video.monitor?.last_checked_at))}</strong></p>
          <p>Bezoeken: <strong data-video-visits>${escapeHtml(analytics.measured_visits ?? 0)}</strong></p>
          <p>Affiliateklikken: <strong data-video-clicks>${escapeHtml(analytics.measured_affiliate_clicks ?? 0)}</strong></p>
          <p>Verkopen (video-subid): <strong>${escapeHtml(analytics.confirmed_sales_attributed ?? 0)}</strong> · status: ${escapeHtml(analytics.conversion_attribution || 'NOT_ATTRIBUTABLE')}</p>
        </div>
      </header>
      <div>
        <h3 class="text-sm font-bold text-white mb-2">Gekoppelde producten (max. ${MAX_PRIMARY_PRODUCTS} primair)</h3>
        ${products.length ? `<div class="overflow-x-auto"><table class="w-full text-left">
          <thead><tr class="text-2xs uppercase text-gray-500"><th class="py-1 pr-3">Product</th><th class="py-1 pr-3">Status</th><th class="py-1 pr-3">NL</th><th class="py-1 pr-3">DE</th><th class="py-1">Verificatie</th></tr></thead>
          <tbody>${products.map(renderProductRow).join('')}</tbody>
        </table></div>` : '<p class="text-2xs text-gray-400">Geen inhoudelijk relevante producten; geen productkoppeling geforceerd.</p>'}
        ${(resolved.missing_offers || []).length ? `<p class="mt-2 text-2xs text-amber-300">${escapeHtml(resolved.missing_offers.length)} product(en) met ontbrekende koopmogelijkheid of marktdekking (NEEDS_EVIDENCE).</p>` : ''}
      </div>
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div>
          <h3 class="text-sm font-bold text-white mb-1">Top videoproducten (gemeten klikken)</h3>
          <ul class="text-2xs text-gray-300 space-y-0.5">${topProducts}</ul>
          <h3 class="text-sm font-bold text-white mt-3 mb-1">Waarschuwingen</h3>
          ${renderWarnings(video.monitor?.warnings, video.monitor?.description_warnings)}
        </div>
        <div>
          <h3 class="text-sm font-bold text-white mb-1">Gegenereerde YouTube-beschrijving</h3>
          ${renderDescriptionBlock(video)}
        </div>
      </div>
    </section>`;
  }).join('\n');

  const totals = dashboard?.totals || {};
  return `<!DOCTYPE html>
<html lang="nl" class="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="robots" content="noindex, nofollow">
  <title>Video Commerce Dashboard | STIHLDecoder beheer</title>
  <link rel="stylesheet" href="/css/tailwind.css">
  <link rel="stylesheet" href="/css/styles.css">
</head>
<body class="bg-gray-950 text-gray-100 min-h-screen font-sans">
  <header class="border-b border-gray-800 bg-gray-900/80 p-4">
    <div class="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2">
      <div>
        <h1 class="text-xl font-black text-white">Video Commerce Dashboard</h1>
        <p class="text-2xs text-gray-400">Beveiligd beheeroverzicht · gegenereerd ${escapeHtml(dashboard?.generatedAt || '')}</p>
      </div>
      <nav class="flex gap-2 text-xs font-bold">
        <a class="min-h-[40px] inline-flex items-center px-3 rounded-lg border border-gray-700 text-gray-200" href="/api/admin/video-commerce/export.json?format=json${exportSuffix}">Export JSON</a>
        <a class="min-h-[40px] inline-flex items-center px-3 rounded-lg border border-gray-700 text-gray-200" href="/api/admin/video-commerce/export.json?format=csv${exportSuffix}">Export CSV</a>
      </nav>
    </div>
  </header>
  <main class="max-w-6xl mx-auto px-4 py-6 space-y-6">
    <section class="grid grid-cols-2 sm:grid-cols-4 gap-3" data-video-commerce-totals>
      <div class="rounded-xl border border-gray-800 bg-gray-900/60 p-3"><span class="text-2xs uppercase text-gray-400">Video's</span><br><strong class="text-2xl">${escapeHtml(dashboard?.videos?.length || 0)}</strong></div>
      <div class="rounded-xl border border-gray-800 bg-gray-900/60 p-3"><span class="text-2xs uppercase text-gray-400">Gekoppelde producten</span><br><strong class="text-2xl">${escapeHtml(dashboard?.summary?.linked_products || 0)}</strong></div>
      <div class="rounded-xl border border-gray-800 bg-gray-900/60 p-3"><span class="text-2xs uppercase text-gray-400">Gemeten klikken</span><br><strong class="text-2xl">${escapeHtml(totals.measured_clicks ?? 0)}</strong></div>
      <div class="rounded-xl border border-gray-800 bg-gray-900/60 p-3"><span class="text-2xs uppercase text-gray-400">Waarschuwingen</span><br><strong class="text-2xl">${escapeHtml(dashboard?.summary?.warnings_total || 0)}</strong></div>
    </section>
    <p class="text-2xs text-gray-400">Gemeten klikken zijn uitgaande clicks, geen bevestigde verkopen. Bevestigde verkopen uit bestaande rapportages: ${escapeHtml(totals.confirmed_sales_from_existing_reports ?? 'onbekend')} · video-toegerekend: ${escapeHtml(totals.confirmed_sales_video_attributed ?? 0)} · niet aan een video toe te rekenen: ${escapeHtml(totals.confirmed_sales_not_attributable_to_video ?? 'onbekend')}.</p>
    ${videoCards}
  </main>
  <script>
    function copyVideoCommerceText(button, sourceKey) {
      var source = document.querySelector('[data-copy-source="' + sourceKey + '"]');
      if (!source) return;
      var text = source.value;
      var done = function () {
        var old = button.textContent;
        button.textContent = 'Gekopieerd';
        setTimeout(function () { button.textContent = old; }, 1600);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, function () { source.select(); document.execCommand('copy'); done(); });
      } else {
        source.classList.remove('sr-only');
        source.select();
        document.execCommand('copy');
        source.classList.add('sr-only');
        done();
      }
    }
  </script>
</body>
</html>`;
}

export function renderVideoCommerceAuthGateHtml({ statusCode = 401, message = '' } = {}) {
  return `<!DOCTYPE html>
<html lang="nl"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow"><title>${statusCode} Video Commerce Dashboard</title></head>
<body style="font-family:sans-serif;background:#030712;color:#f9fafb;padding:2rem;text-align:center;">
<h1>${statusCode} Beveiligd beheer</h1><p>${escapeHtml(message)}</p>
</body></html>`;
}
