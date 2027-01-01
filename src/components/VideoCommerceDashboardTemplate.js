/**
 * Protected Video Commerce Dashboard template.
 *
 * Rendered only behind the existing administrator key. Shows per video the
 * linked products, active Amazon/eBay offers, NL/DE coverage, verification
 * status, publication status, last check, visits and affiliate clicks,
 * confirmed commission, generated YouTube descriptions and warnings.
 * Description and pinned comment can be copied with one click; JSON and CSV
 * exports use the same data. The admin form writes to the central registry
 * through the protected API; no key or internal data is rendered publicly.
 */

import { MAX_PRIMARY_PRODUCTS } from '../video/VideoCommerceRegistry.js';
import { YOUTUBE_TITLE_MAX_LENGTH } from '../video/YouTubeDescriptionGenerator.js';
import { renderAdminLoginHtml } from './AdminLoginTemplate.js';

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
    'video_key', 'youtube_id', 'is_short', 'topic', 'maintenance_action', 'registered',
    'linked_products', 'active_offers_nl', 'active_offers_de', 'amazon_offers_nl', 'amazon_offers_de',
    'ebay_offers_nl', 'ebay_offers_de', 'missing_offers', 'visits', 'affiliate_clicks',
    'confirmed_sales_video_attributed', 'confirmed_commission_eur_video_attributed',
    'warnings', 'last_checked_at', 'description_status_nl', 'description_status_de',
    'description_hash', 'description_stale', 'title_nl', 'title_de', 'title_combined', 'title_limit_ok',
    'upload_date', 'upload_date_status', 'video_object_valid'
  ];
  const rows = (dashboard?.videos || []).map((video) => {
    const products = video.products || [];
    const activeOffers = (market) => products.reduce((sum, product) => sum + ((product.markets?.[market]?.active_offers || []).length), 0);
    const marketplaceOffers = (market, prefix) => products.reduce((sum, product) =>
      sum + (product.markets?.[market]?.active_offers || []).filter((offer) => String(offer.marketplace || '').startsWith(prefix)).length, 0);
    return [
      video.video_key,
      video.youtube_id || '',
      video.video?.is_short ? 'yes' : 'no',
      video.video?.topic || '',
      video.video?.maintenance_action || '',
      video.video?.registered ? 'yes' : 'no',
      products.length,
      activeOffers('NL'),
      activeOffers('DE'),
      marketplaceOffers('NL', 'amazon'),
      marketplaceOffers('DE', 'amazon'),
      marketplaceOffers('NL', 'ebay'),
      marketplaceOffers('DE', 'ebay'),
      (video.resolved?.missing_offers || []).length,
      video.analytics?.measured_visits ?? 0,
      video.analytics?.measured_affiliate_clicks ?? 0,
      video.analytics?.confirmed_sales_attributed ?? 0,
      video.analytics?.confirmed_commission_eur_attributed ?? 0,
      (video.monitor?.warnings || []).length + (video.monitor?.description_warnings || []).length,
      video.monitor?.last_checked_at || '',
      video.monitor?.description_status?.nl?.status || 'DRAFT',
      video.monitor?.description_status?.de?.status || 'DRAFT',
      video.descriptions?.nl?.description_hash || '',
      (video.monitor?.description_warnings || []).some((warning) => warning.type === 'DESCRIPTION_STALE') ? 'yes' : 'no',
      video.descriptions?.nl?.title || '',
      video.descriptions?.de?.title || '',
      video.descriptions?.combined?.title || '',
      ['nl', 'de', 'combined'].every((locale) => {
        const title = video.descriptions?.[locale]?.title;
        return !title || String(title).length <= YOUTUBE_TITLE_MAX_LENGTH;
      }) ? 'yes' : 'no',
      video.video?.upload_date || '',
      video.video?.upload_date_status || 'MISSING',
      video.video?.video_object_valid ? 'yes' : 'no'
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
    <td class="py-2 pr-3"><span class="font-semibold text-white">${escapeHtml(product.name)}</span><br><span class="font-mono text-2xs text-gray-400">${escapeHtml(product.part_number_display)}</span><br><span class="text-2xs text-gray-500">${escapeHtml(product.product_id)} · prioriteit ${escapeHtml(product.commercial_priority)}</span><br><span class="text-2xs ${product.compatibility_status === 'PROVEN_FITMENT' ? 'text-emerald-300' : 'text-gray-500'}" data-compatibility-status="${escapeHtml(product.compatibility_status || '')}">${escapeHtml(product.compatibility_status === 'PROVEN_FITMENT' ? 'Bewezen fitment in index' : 'Geen bewezen fitment; niet universeel passend')}</span></td>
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

function renderMarketCoverage(video) {
  const products = video.products || [];
  const rows = ['NL', 'DE'].map((market) => {
    const offers = products.flatMap((product) => product.markets?.[market]?.active_offers || []);
    const amazon = offers.filter((offer) => String(offer.marketplace || '').startsWith('amazon')).length;
    const ebay = offers.filter((offer) => String(offer.marketplace || '').startsWith('ebay')).length;
    const covered = products.filter((product) => (product.markets?.[market]?.active_offers || []).length > 0).length;
    return `<span class="inline-flex flex-wrap items-center gap-1 rounded border border-gray-800 px-2 py-1" data-market-coverage="${market}"><strong>${market}</strong>: ${covered}/${products.length} producten · Amazon ${amazon} · eBay ${ebay}</span>`;
  }).join('');
  return `<div class="flex flex-wrap gap-2 text-2xs text-gray-300" data-market-coverage-block>${rows}</div>`;
}

function descriptionStatusBadge(video, locale) {
  const status = video.monitor?.description_status?.[locale];
  if (!status) return '<span class="rounded bg-gray-800 px-2 py-0.5 text-2xs text-gray-300" data-description-status="DRAFT">Concept</span>';
  const map = {
    PUBLISHED: ['Gepubliceerd', 'bg-emerald-900/60 text-emerald-200'],
    EXPORTED_MATCH: ['Concept · gelijk aan export', 'bg-gray-800 text-gray-200'],
    STALE: ['Verouderd t.o.v. gepubliceerd/geëxporteerd', 'bg-amber-900/60 text-amber-200'],
    DRAFT: ['Concept', 'bg-gray-800 text-gray-300']
  };
  const [label, cls] = map[status.status] || map.DRAFT;
  return `<span class="rounded ${cls} px-2 py-0.5 text-2xs font-bold" data-description-status="${escapeHtml(status.status)}">${escapeHtml(label)}</span>`;
}

function renderTitleBlock(locale, data) {
  const title = String(data?.title || '');
  const length = title.length;
  const withinLimit = length > 0 && length <= YOUTUBE_TITLE_MAX_LENGTH;
  const label = { nl: 'Nederlands', de: 'Deutsch', combined: 'NL/DE' }[locale] || String(locale).toUpperCase();
  return `<div class="mt-2 rounded border border-gray-800 bg-black/30 p-2" data-video-title-block="${locale}">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-2xs uppercase text-gray-500">SEO-videotitel (${escapeHtml(label)})</span>
          <span class="text-2xs ${withinLimit ? 'text-gray-400' : 'text-amber-300'}" data-title-length="${locale}" data-title-within-limit="${withinLimit ? 'true' : 'false'}">${length}/${YOUTUBE_TITLE_MAX_LENGTH} tekens${withinLimit ? '' : ' — boven YouTube-limiet'}</span>
        </div>
        <p class="mt-1 text-sm font-semibold text-white break-words" data-video-title="${locale}">${escapeHtml(title)}</p>
        <div class="mt-2 flex flex-wrap gap-2">
          <button type="button" onclick="copyVideoCommerceText(this, 'title-${locale}', 'Titel gekopieerd')" class="min-h-[40px] px-3 rounded-lg bg-orange-600 text-white text-xs font-bold" data-copy-title="${locale}">Kopieer titel</button>
        </div>
        <textarea class="sr-only" readonly data-copy-source="title-${locale}">${escapeHtml(title)}</textarea>
      </div>`;
}

function renderDescriptionBlock(video) {
  const nl = video.descriptions?.nl;
  const de = video.descriptions?.de;
  const combined = video.descriptions?.combined;
  if (!nl && !de) return '<p class="text-2xs text-gray-500">Geen beschrijving beschikbaar.</p>';
  const preview = (nl || de).description.replace(/\s+/g, ' ').slice(0, 220);
  const block = (label, locale, data) => data ? `
    <details class="rounded-lg border border-gray-800 bg-gray-950 p-3" data-description-locale="${locale}" ${locale === 'nl' ? 'open' : ''}>
      <summary class="cursor-pointer text-sm font-semibold text-white">${label} · ${escapeHtml(data.title)}</summary>
      <div class="mt-2 flex flex-wrap items-center gap-2 text-2xs">
        ${descriptionStatusBadge(video, locale)}
        <span class="text-gray-500">Klikbaar op YouTube: <strong class="${data.link_clickable ? 'text-emerald-300' : 'text-amber-300'}">${data.link_clickable ? 'ja (lange video, advanced features)' : 'nee (Short)'}</strong></span>
        <span class="text-gray-500">Affiliatelinks: <strong>${data.has_affiliate_links ? 'ja' : 'nee'}</strong></span>
      </div>
      ${renderTitleBlock(locale, data)}
      <p class="mt-1 text-2xs text-amber-200/90">${escapeHtml(data.platform_note || '')}</p>
      <p class="mt-2 text-2xs text-gray-500">Hash: <span class="font-mono">${escapeHtml(data.description_hash)}</span></p>
      <pre class="mt-2 max-h-96 overflow-auto whitespace-pre-wrap text-2xs text-gray-200 bg-black/40 rounded p-3" data-description-text="${locale}">${escapeHtml(data.description)}</pre>
      <div class="mt-2 flex flex-wrap gap-2">
        <button type="button" onclick="copyVideoCommerceText(this, 'description-${locale}')" class="min-h-[40px] px-3 rounded-lg bg-orange-600 text-white text-xs font-bold" data-copy-description="${locale}">Kopieer beschrijving (${locale.toUpperCase()})</button>
        <button type="button" onclick="copyVideoCommerceText(this, 'pinned-${locale}')" class="min-h-[40px] px-3 rounded-lg border border-gray-700 text-gray-200 text-xs font-bold" data-copy-pinned="${locale}">Kopieer vastgezette reactie</button>
        <button type="button" onclick="markVideoDescription(this, '${escapeHtml(video.video_key)}', '${locale}')" class="min-h-[40px] px-3 rounded-lg border border-emerald-700 text-emerald-200 text-xs font-bold" data-mark-published="${locale}" data-description-hash="${escapeHtml(data.description_hash)}">Markeer als gepubliceerd</button>
      </div>
      <textarea class="sr-only" readonly data-copy-source="description-${locale}">${escapeHtml(data.description)}</textarea>
      <textarea class="sr-only" readonly data-copy-source="pinned-${locale}">${escapeHtml(data.pinned_comment)}</textarea>
    </details>` : '';
  return `<p class="mb-2 rounded border border-gray-800 bg-black/30 p-2 text-2xs text-gray-300" data-description-preview><strong>Voorbeeld:</strong> ${escapeHtml(preview)}…</p>
    <div class="space-y-2">${block('Nederlands', 'nl', nl)}${block('Deutsch', 'de', de)}${block('Gecombineerd NL/DE', 'combined', combined)}</div>`;
}

function renderAdminVideoForm() {
  return `<details class="rounded-2xl border border-gray-800 bg-gray-900/60 p-4" data-video-commerce-admin-form>
    <summary class="cursor-pointer text-base font-bold text-white">Nieuwe video toevoegen (beveiligd beheer)</summary>
    <p class="mt-2 text-2xs text-gray-400">Voegt alleen toe aan de centrale registry wanneer de YouTube-ID via openbare oEmbed is bevestigd voor het STIHLDecoder-kanaal. De publicatiedatum/tijd wordt automatisch opgehaald uit YouTube-metadata (Data API of officiële kanaalfeed) en gevalideerd als volledige ISO 8601-timestamp met tijdzone. Ontbreekt of faalt die metadata, dan wordt geen VideoObject gepubliceerd en verschijnt een waarschuwing; de gewone videoweergave blijft bestaan. Producten verschijnen alleen bij een bestaande ACTIVE-aanbieding; niets wordt geactiveerd.</p>
    <form id="videoCommerceAddForm" class="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs" onsubmit="return submitVideoCommerceForm(event)">
      <label class="space-y-1"><span class="text-2xs text-gray-300">Video-sleutel (slug) *</span><input name="video_key" required pattern="[a-z0-9-]+" class="w-full rounded border border-gray-700 bg-gray-950 px-2 py-2" placeholder="bijv. accu-kettingzaag-onderhoud"></label>
      <label class="space-y-1"><span class="text-2xs text-gray-300">Bevestigd YouTube-ID (11 tekens) *</span><input name="youtube_id" required minlength="11" maxlength="11" class="w-full rounded border border-gray-700 bg-gray-950 px-2 py-2" placeholder="bijv. dQw4w9WgXcQ"></label>
      <label class="space-y-1"><span class="text-2xs text-gray-300">Onderwerp (slug) *</span><input name="topic" required class="w-full rounded border border-gray-700 bg-gray-950 px-2 py-2" placeholder="bijv. saw-chain, cleaning, mowing-line"></label>
      <label class="space-y-1"><span class="text-2xs text-gray-300">Onderhoudshandeling</span><input name="maintenance_action" class="w-full rounded border border-gray-700 bg-gray-950 px-2 py-2" placeholder="bijv. zaagketting vervangen"></label>
      <label class="space-y-1"><span class="text-2xs text-gray-300">Titel NL *</span><input name="title_nl" required class="w-full rounded border border-gray-700 bg-gray-950 px-2 py-2"></label>
      <label class="space-y-1"><span class="text-2xs text-gray-300">Titel DE</span><input name="title_de" class="w-full rounded border border-gray-700 bg-gray-950 px-2 py-2"></label>
      <label class="space-y-1 md:col-span-2"><span class="text-2xs text-gray-300">Commerciële beschrijving NL</span><textarea name="description_nl" rows="2" class="w-full rounded border border-gray-700 bg-gray-950 px-2 py-2"></textarea></label>
      <label class="space-y-1 md:col-span-2"><span class="text-2xs text-gray-300">Commerciële beschrijving DE</span><textarea name="description_de" rows="2" class="w-full rounded border border-gray-700 bg-gray-950 px-2 py-2"></textarea></label>
      <label class="space-y-1"><span class="text-2xs text-gray-300">Relevante producten (11-cijferige artikelnummers, komma-gescheiden)</span><input name="product_refs" class="w-full rounded border border-gray-700 bg-gray-950 px-2 py-2" placeholder="07825168607, 00008819400"></label>
      <label class="space-y-1"><span class="text-2xs text-gray-300">Onderwerpregels (komma-gescheiden)</span><input name="topic_rules" class="w-full rounded border border-gray-700 bg-gray-950 px-2 py-2" placeholder="cleaning, service-kit"></label>
      <label class="space-y-1"><span class="text-2xs text-gray-300">Modelcontext (slugs, komma-gescheiden)</span><input name="models" class="w-full rounded border border-gray-700 bg-gray-950 px-2 py-2" placeholder="ms-391, ms-311"></label>
      <label class="space-y-1"><span class="text-2xs text-gray-300">Machinecategorieën (komma-gescheiden)</span><input name="machine_categories" class="w-full rounded border border-gray-700 bg-gray-950 px-2 py-2" placeholder="kettingzagen"></label>
      <label class="space-y-1"><span class="text-2xs text-gray-300">Fitment-modelpatroon (optioneel, alleen bij bewezen fitment)</span><input name="fitment_model_pattern" class="w-full rounded border border-gray-700 bg-gray-950 px-2 py-2" placeholder="MOWING HEAD TRIMCUT 31 2"></label>
      <div class="space-y-2 text-2xs text-gray-300">
        <span class="block">Beschikbare talen</span>
        <label class="inline-flex items-center gap-1"><input type="checkbox" name="languages" value="nl" checked> NL</label>
        <label class="inline-flex items-center gap-1"><input type="checkbox" name="languages" value="de" checked> DE</label>
        <label class="inline-flex items-center gap-1"><input type="checkbox" name="verify_oembed" checked> YouTube-ID bevestigen via oEmbed</label>
      </div>
      <div class="md:col-span-2 flex flex-wrap items-center gap-3">
        <button type="submit" class="min-h-[40px] px-4 rounded-lg bg-orange-600 text-white text-xs font-bold">Video registreren</button>
        <span id="videoCommerceFormResult" class="text-2xs text-gray-300" role="status"></span>
      </div>
    </form>
  </details>`;
}

/**
 * Render the dashboard HTML.
 * `dashboard`: { generatedAt, videos: [...], totals, analytics }
 * `csrfToken`: session-bound CSRF token for the browser session. No admin key
 * is ever accepted, rendered or stored by this template.
 */
export function renderVideoCommerceDashboardHtml(dashboard, { csrfToken = '' } = {}) {
  const videoCards = (dashboard?.videos || []).map((video) => {
    const resolved = video.resolved || {};
    const products = video.products || [];
    const analytics = video.analytics || {};
    const monitor = video.monitor || {};
    const topProducts = (analytics.top_products || []).map((item) => `<li>${escapeHtml(item.part_number)} — ${escapeHtml(item.product_name || '')}: <strong>${escapeHtml(item.clicks)}</strong> klik(ken)</li>`).join('') || '<li class="text-gray-500">Geen gemeten klikken.</li>';
    const staleDescriptions = (monitor.description_warnings || []).filter((warning) => warning.type === 'DESCRIPTION_STALE').length;
    const missingLinks = (resolved.missing_offers || []).length + products.filter((product) => product.offer_status !== 'ACTIVE').length;
    const publicationStatus = video.video?.upload_date_status || (video.video?.upload_date ? 'VALID' : 'MISSING');
    const publicationLabel = publicationStatus === 'VALID'
      ? `VideoObject: geldig · uploadDate: ${video.video?.upload_date || ''}`
      : (publicationStatus === 'MISSING'
          ? 'VideoObject: niet gepubliceerd (uploadDate ontbreekt)'
          : 'VideoObject: niet gepubliceerd (uploadDate ongeldig)');
    return `<section class="min-w-0 rounded-2xl border border-gray-800 bg-gray-900/60 p-4 space-y-4" data-video-commerce-card="${escapeHtml(video.video_key)}">
      <header class="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div class="w-full min-w-0 sm:flex-1">
          <h2 class="text-lg font-bold text-white break-words">${escapeHtml(video.video?.title?.nl || video.video_key)}</h2>
          <p class="text-2xs text-gray-400 font-mono break-all">${escapeHtml(video.video_key)} · YouTube: ${video.youtube_id ? `<a class="text-orange-300 underline" href="https://www.youtube.com/watch?v=${escapeHtml(video.youtube_id)}" target="_blank" rel="noopener noreferrer">${escapeHtml(video.youtube_id)}</a>` : '<span class="text-amber-300">nog geen geregistreerde video</span>'}</p>
          <p class="text-2xs text-gray-400">Onderwerp: ${escapeHtml(video.video?.topic || '')} · Onderhoudshandeling: ${escapeHtml(video.video?.maintenance_action || '–')} · Laatste commerciële verificatie: ${escapeHtml(formatDate(video.video?.last_commercial_verification_date))}</p>
          <p class="text-2xs ${video.video?.is_short ? 'text-amber-300' : 'text-gray-400'}">${video.video?.is_short ? 'Short: beschrijving/reacties niet klikbaar op YouTube.' : 'Lange video: klikbare beschrijving bij advanced features.'} Talen: ${escapeHtml((video.video?.translations || []).join(', ') || '–')} · Geregistreerd: ${video.video?.registered ? 'ja' : 'nee'}</p>
          <p class="text-2xs ${publicationStatus === 'VALID' ? 'text-emerald-300' : 'text-amber-300'}" data-video-publication-status="${escapeHtml(publicationStatus)}" data-video-object-valid="${video.video?.video_object_valid ? 'true' : 'false'}">${escapeHtml(publicationLabel)}</p>
        </div>
        <div class="w-full text-left text-2xs sm:w-auto sm:text-right" data-video-analytics>
          <p>Laatste controle: <strong data-video-last-checked>${escapeHtml(monitor.last_checked_at || 'Nog niet uitgevoerd')}</strong></p>
          <p>Bezoeken: <strong data-video-visits>${escapeHtml(analytics.measured_visits ?? 0)}</strong></p>
          <p>Affiliateklikken: <strong data-video-clicks>${escapeHtml(analytics.measured_affiliate_clicks ?? 0)}</strong></p>
          <p>Bevestigde verkopen (video-subid): <strong data-video-sales>${escapeHtml(analytics.confirmed_sales_attributed ?? 0)}</strong> · commissie: <strong data-video-commission>€ ${escapeHtml(Number(analytics.confirmed_commission_eur_attributed ?? 0).toFixed(2))}</strong></p>
          <p>Conversiestatus: ${escapeHtml(analytics.conversion_attribution || 'NOT_ATTRIBUTABLE')}</p>
        </div>
      </header>
      <div class="flex flex-wrap gap-2 text-2xs">
        <span class="rounded px-2 py-1 ${missingLinks > 0 ? 'bg-amber-900/60 text-amber-200' : 'bg-emerald-900/60 text-emerald-200'}" data-missing-links>${missingLinks} ontbrekende/gedeeltelijke affiliatelinks</span>
        <span class="rounded px-2 py-1 ${staleDescriptions > 0 ? 'bg-amber-900/60 text-amber-200' : 'bg-gray-800 text-gray-200'}" data-stale-descriptions>${staleDescriptions} verouderde beschrijving(en)</span>
        <span class="rounded px-2 py-1 bg-gray-800 text-gray-200" data-warnings-count>${(monitor.warnings || []).length + (monitor.description_warnings || []).length} waarschuwing(en)</span>
      </div>
      ${renderMarketCoverage(video)}
      <div>
        <h3 class="text-sm font-bold text-white mb-2">Gekoppelde producten (max. ${MAX_PRIMARY_PRODUCTS} primair)</h3>
        ${products.length ? `<div class="overflow-x-auto"><table class="w-full text-left">
          <thead><tr class="text-2xs uppercase text-gray-500"><th class="py-1 pr-3">Product</th><th class="py-1 pr-3">Status</th><th class="py-1 pr-3">NL</th><th class="py-1 pr-3">DE</th><th class="py-1">Verificatie</th></tr></thead>
          <tbody>${products.map(renderProductRow).join('')}</tbody>
        </table></div>` : '<p class="text-2xs text-gray-400">Geen inhoudelijk relevante producten; geen productkoppeling geforceerd.</p>'}
        ${(resolved.missing_offers || []).length ? `<p class="mt-2 text-2xs text-amber-300">${escapeHtml(resolved.missing_offers.length)} product(en) met ontbrekende koopmogelijkheid of marktdekking (NEEDS_EVIDENCE).</p>` : ''}
      </div>
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div class="min-w-0">
          <h3 class="text-sm font-bold text-white mb-1">Top videoproducten (gemeten klikken)</h3>
          <ul class="text-2xs text-gray-300 space-y-0.5">${topProducts}</ul>
          <h3 class="text-sm font-bold text-white mt-3 mb-1">Waarschuwingen</h3>
          ${renderWarnings(monitor.warnings, monitor.description_warnings)}
        </div>
        <div class="min-w-0">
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
  <meta name="referrer" content="same-origin">
  ${csrfToken ? `<meta name="csrf-token" content="${escapeHtml(csrfToken)}">` : ''}
  <title>Video Commerce Dashboard | STIHLDecoder beheer</title>
  <link rel="icon" type="image/png" sizes="192x192" href="/favicon-192x192.png">
  <link rel="stylesheet" href="/css/tailwind.css">
  <link rel="stylesheet" href="/css/styles.css">
</head>
<body class="bg-gray-950 text-gray-100 min-h-screen font-sans overflow-x-hidden">
  <header class="border-b border-gray-800 bg-gray-900/80 p-4">
    <div class="max-w-6xl mx-auto flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div class="w-full min-w-0 flex items-start gap-3 sm:flex-1">
        <img src="/favicon-192x192.png" alt="STIHLDecoder.nl logo" width="40" height="40" class="w-10 h-10 shrink-0 rounded-lg border border-orange-500/30 bg-gray-950">
        <div class="min-w-0">
          <h1 class="text-xl font-black text-white">Video Commerce Dashboard</h1>
          <p class="text-2xs text-gray-400">Beveiligd beheeroverzicht · gegenereerd ${escapeHtml(dashboard?.generatedAt || '')}</p>
        </div>
      </div>
      <nav class="flex flex-wrap items-center gap-2 text-xs font-bold">
        <a class="min-h-[40px] inline-flex items-center px-3 rounded-lg border border-gray-700 text-gray-200" href="/api/admin/video-commerce/export.json?format=json">Export JSON</a>
        <a class="min-h-[40px] inline-flex items-center px-3 rounded-lg border border-gray-700 text-gray-200" href="/api/admin/video-commerce/export.json?format=csv">Export CSV</a>
        ${csrfToken ? `<form method="POST" action="/admin/logout" class="inline-flex">
          <input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}">
          <input type="hidden" name="next" value="${VIDEO_COMMERCE_DASHBOARD_PATH}">
          <button type="submit" class="min-h-[40px] inline-flex items-center px-3 rounded-lg border border-orange-500/40 bg-orange-600/20 text-orange-200" data-admin-logout>Uitloggen</button>
        </form>` : ''}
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
    <p class="text-2xs text-gray-400">Gemeten klikken zijn uitgaande clicks, geen bevestigde verkopen. Bevestigde verkopen uit bestaande rapportages: ${escapeHtml(totals.confirmed_sales_from_existing_reports ?? 'onbekend')} · video-toegerekend: ${escapeHtml(totals.confirmed_sales_video_attributed ?? 0)} · niet aan een video toe te rekenen: ${escapeHtml(totals.confirmed_sales_not_attributable_to_video ?? 'onbekend')} · bevestigde commissie video-toegerekend: € ${escapeHtml(Number(totals.confirmed_commission_eur_video_attributed ?? 0).toFixed(2))}. Geen commissie of verkoop wordt zonder bevestiging getoond.</p>
    ${renderAdminVideoForm()}
    ${videoCards}
  </main>
  <script>
    function adminCsrfToken() {
      var meta = document.querySelector('meta[name="csrf-token"]');
      return meta ? meta.getAttribute('content') || '' : '';
    }
    function handleAdminSessionExpired(response) {
      if (response.status !== 401) return false;
      window.location.href = '/admin/login?next=%2Fadmin%2Fvideo-commerce';
      return true;
    }
    function copyVideoCommerceText(button, sourceKey, doneLabel) {
      var scope = button.closest('[data-video-commerce-card]') || document;
      var source = scope.querySelector('[data-copy-source="' + sourceKey + '"]');
      if (!source) return;
      var text = source.value;
      var done = function () {
        var old = button.textContent;
        button.textContent = doneLabel || 'Gekopieerd';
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
    function markVideoDescription(button, videoKey, locale) {
      var csrf = adminCsrfToken();
      if (!csrf) { alert('Sessie niet gevonden. Log opnieuw in om de publicatiestatus vast te leggen.'); return; }
      button.disabled = true;
      fetch('/api/admin/video-commerce/description-state', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ video_key: videoKey, locale: locale, kind: 'published' })
      }).then(function (response) { if (handleAdminSessionExpired(response)) return { ok: false, expired: true, data: {} }; return response.json().then(function (data) { return { ok: response.ok, data: data }; }); })
        .then(function (result) {
          if (result.expired) return;
          if (!result.ok) throw new Error((result.data && result.data.error) || 'Opslaan mislukt');
          button.textContent = 'Gemarkeerd als gepubliceerd';
          button.classList.add('border-emerald-500');
          var details = button.closest('[data-description-locale]');
          var badge = details && details.querySelector('[data-description-status]');
          if (badge) {
            badge.dataset.descriptionStatus = 'PUBLISHED';
            badge.textContent = 'Gepubliceerd';
            badge.className = 'rounded bg-emerald-900/60 text-emerald-200 px-2 py-0.5 text-2xs font-bold';
          }
        })
        .catch(function (error) { alert(error.message); })
        .finally(function () { button.disabled = false; });
    }
    function splitList(value) {
      return String(value || '').split(',').map(function (item) { return item.trim(); }).filter(Boolean);
    }
    function submitVideoCommerceForm(event) {
      event.preventDefault();
      var form = event.target;
      var result = document.getElementById('videoCommerceFormResult');
      var csrf = adminCsrfToken();
      if (!csrf) { result.textContent = 'Sessie niet gevonden. Log opnieuw in om video\\'s te registreren.'; return false; }
      var data = new FormData(form);
      var languages = Array.prototype.slice.call(form.querySelectorAll('input[name="languages"]:checked')).map(function (input) { return input.value; });
      var payload = {
        video_key: data.get('video_key'),
        youtube_id: data.get('youtube_id'),
        topic: data.get('topic'),
        maintenance_action: data.get('maintenance_action') || null,
        title: { nl: data.get('title_nl'), de: data.get('title_de') || data.get('title_nl') },
        description: { nl: data.get('description_nl') || '', de: data.get('description_de') || data.get('description_nl') || '' },
        product_refs: splitList(data.get('product_refs')),
        topic_rules: splitList(data.get('topic_rules')),
        models: splitList(data.get('models')),
        machine_categories: splitList(data.get('machine_categories')),
        fitment_model_pattern: data.get('fitment_model_pattern') || null,
        languages: languages,
        verify_oembed: form.querySelector('input[name="verify_oembed"]').checked
      };
      result.textContent = 'Bezig met registreren...';
      fetch('/api/admin/video-commerce/videos', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify(payload)
      }).then(function (response) { if (handleAdminSessionExpired(response)) return { ok: false, expired: true, body: {} }; return response.json().then(function (body) { return { ok: response.ok, body: body }; }); })
        .then(function (outcome) {
          if (outcome.expired) return;
          if (!outcome.ok) {
            result.textContent = (outcome.body && outcome.body.errors && outcome.body.errors.join(' ')) || (outcome.body && outcome.body.error) || 'Registreren mislukt';
            return;
          }
          var warningText = outcome.body && Array.isArray(outcome.body.warnings) && outcome.body.warnings.length
            ? ' Let op: ' + outcome.body.warnings.join(', ') + ' — het VideoObject wordt pas gepubliceerd na geldige publicatiemetadata.'
            : '';
          result.textContent = 'Video geregistreerd in de centrale registry.' + warningText;
          setTimeout(function () { window.location.reload(); }, 800);
        })
        .catch(function (error) { result.textContent = error.message || 'Netwerkfout'; });
      return false;
    }
  </script>
</body>
</html>`;
}

export function renderVideoCommerceAuthGateHtml({ statusCode = 401, message = '', csrfToken = '', nextPath = VIDEO_COMMERCE_DASHBOARD_PATH, configured = true } = {}) {
  return renderAdminLoginHtml({
    statusCode,
    errorMessage: message,
    csrfToken,
    nextPath,
    configured
  });
}
