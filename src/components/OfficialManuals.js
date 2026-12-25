/**
 * Fase HANDLEIDINGEN-1 — Official STIHL manuals block for model pages.
 *
 * Renders only verified (HTTP OK) official ssc.stihl.com PDF links, ordered by
 * the page language (NL first on Dutch pages, DE first on German pages). The
 * CSV title/date/language are shown as supplied; a missing preferred language
 * is explicitly named. PDFs are never copied or proxied.
 */

import { OFFICIAL_MANUALS_REGISTRY } from '../data/officialManualsRegistry.js';

const LANGUAGE_LABELS = {
  nl: 'Nederlands',
  de: 'Deutsch',
  en: 'English',
  fr: 'Français',
  it: 'Italiano',
  es: 'Español'
};

const LINK_STATUS_LABELS = {
  nl: { OK: 'gecontroleerd bereikbaar', FAILED: 'niet bereikbaar', PENDING: 'nog niet gecontroleerd' },
  de: { OK: 'geprüft erreichbar', FAILED: 'nicht erreichbar', PENDING: 'noch nicht geprüft' }
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getSlug(modelOrSlug) {
  if (typeof modelOrSlug === 'string') return modelOrSlug;
  return modelOrSlug?.slug || modelOrSlug?.canonical_model_slug || modelOrSlug?.id?.replace(/_/g, '-') || null;
}

export function getOfficialManualPageForModel(modelOrSlug) {
  const slug = getSlug(modelOrSlug);
  if (!slug) return null;
  const page = OFFICIAL_MANUALS_REGISTRY?.model_pages?.[slug] || null;
  if (!page) return null;
  return page;
}

export function getOfficialManualLinksForModel(modelOrSlug, locale = 'nl') {
  const page = getOfficialManualPageForModel(modelOrSlug);
  if (!page) return { page: null, groups: [], preferredLanguage: locale === 'de' ? 'de' : 'nl', hasPreferred: false };
  const preferredLanguage = locale === 'de' ? 'de' : 'nl';
  const languageOrder = preferredLanguage === 'de' ? ['de', 'nl', 'en'] : ['nl', 'de', 'en'];
  const grouped = new Map();
  const seen = new Set();
  for (const link of page.links || []) {
    if (!link?.url) continue;
    const key = `${link.language}|${link.url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const doc = OFFICIAL_MANUALS_REGISTRY.documents?.[link.document_id] || {};
    const linkStatus = link.link_status || doc.link_check?.status || 'PENDING';
    const entry = {
      ...link,
      title: link.title || doc.title || page.canonical_model_name || '',
      date: link.date || doc.date || null,
      link_status: linkStatus,
      checked_at: link.checked_at || doc.link_check?.checked_at || null
    };
    if (!grouped.has(entry.language)) grouped.set(entry.language, []);
    grouped.get(entry.language).push(entry);
  }
  const allLanguages = [...grouped.keys()].sort((a, b) => {
    const ai = languageOrder.indexOf(a);
    const bi = languageOrder.indexOf(b);
    if (ai !== -1 || bi !== -1) return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
    return a.localeCompare(b);
  });
  const groups = allLanguages.map((language) => ({
    language,
    label: LANGUAGE_LABELS[language] || language.toUpperCase(),
    links: grouped.get(language).sort((a, b) => {
      const aOk = a.link_status === 'OK' ? 0 : 1;
      const bOk = b.link_status === 'OK' ? 0 : 1;
      return aOk - bOk || String(a.title).localeCompare(String(b.title));
    })
  }));
  const hasPreferred = groups.some((group) => group.language === preferredLanguage && group.links.some((link) => link.link_status === 'OK'));
  return { page, groups, preferredLanguage, hasPreferred };
}

export function renderOfficialManualsSection({ model, locale = 'nl' } = {}) {
  const { page, groups, preferredLanguage, hasPreferred } = getOfficialManualLinksForModel(model, locale);
  if (!page || groups.length === 0) return '';
  const isDe = locale === 'de';
  const heading = isDe ? 'Offizielle STIHL-Handbücher' : 'Officiële STIHL-handleidingen';
  const statusLabels = LINK_STATUS_LABELS[isDe ? 'de' : 'nl'];
  const okLinks = groups.flatMap((group) => group.links.filter((link) => link.link_status === 'OK'));
  const preferredLabel = LANGUAGE_LABELS[preferredLanguage];
  const availableLabels = groups
    .filter((group) => group.links.some((link) => link.link_status === 'OK'))
    .map((group) => group.label);
  const missingPreferredNote = !hasPreferred
    ? (groups.length > 0
      ? (isDe
        ? `Für dieses Modell ist in der offiziellen STIHL-Quelle keine deutsche Bedienungsanleitung verfügbar. Verfügbare Sprachen: ${availableLabels.join(', ')}.`
        : `Voor dit model is in de officiële STIHL-bron geen Nederlandse handleiding beschikbaar. Beschikbare talen: ${availableLabels.join(', ')}.`)
      : '')
    : '';

  const renderLink = (link, languageLabel) => {
    const checkedText = link.link_status === 'OK'
      ? `${statusLabels.OK}${link.checked_at ? ` (${String(link.checked_at).slice(0, 10)})` : ''}`
      : statusLabels[link.link_status] || link.link_status;
    const dateText = link.date
      ? (isDe ? `Datum der Anleitung: ${escapeHtml(link.date)} (nicht das Baujahr)` : `Handleidingdatum: ${escapeHtml(link.date)} (niet het bouwjaar)`)
      : '';
    if (link.link_status !== 'OK') {
      return `
        <li class="bg-gray-950/70 border border-amber-500/30 rounded-xl p-3 space-y-1" data-official-manual-unavailable="${escapeHtml(link.document_id)}" data-language="${escapeHtml(link.language)}">
          <span class="block text-sm font-semibold text-amber-200">${escapeHtml(link.title)}</span>
          <span class="block text-2xs text-amber-300/90">${escapeHtml(languageLabel)} · ${escapeHtml(checkedText)} — ${isDe ? 'wird nicht als funktionierender Link angezeigt.' : 'wordt niet als werkende link getoond.'}</span>
          ${dateText ? `<span class="block text-2xs text-gray-500">${dateText}</span>` : ''}
        </li>`;
    }
    return `
      <li class="bg-gray-950/70 border border-gray-800 rounded-xl p-3 space-y-2" data-official-manual-link="${escapeHtml(link.document_id)}" data-language="${escapeHtml(link.language)}">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="space-y-0.5 min-w-0">
            <span class="inline-flex items-center px-2 py-0.5 rounded bg-orange-500/15 border border-orange-500/30 text-orange-300 text-3xs font-bold uppercase tracking-wide">${escapeHtml(languageLabel)}</span>
            <span class="block text-sm font-semibold text-white break-words">${escapeHtml(link.title)}</span>
          </div>
          <a href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer" hreflang="${escapeHtml(link.language)}" data-official-stihl-pdf="true" class="inline-flex items-center justify-center min-h-[44px] px-3.5 py-2 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold transition whitespace-nowrap">
            ${isDe ? 'Offizielles PDF öffnen' : 'Officiële PDF openen'} ↗
          </a>
        </div>
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-gray-400">
          ${dateText ? `<span>${dateText}</span>` : ''}
          <span>${escapeHtml(checkedText)}</span>
        </div>
      </li>`;
  };

  return `
    <section id="officiele-stihl-handleidingen" class="bg-gray-900/60 border border-gray-800 rounded-2xl p-5 space-y-4 text-xs" data-official-manuals-block="true" data-official-manuals-locale="${escapeHtml(locale)}" data-official-manuals-count="${okLinks.length}" aria-label="${escapeHtml(heading)}">
      <div class="flex flex-wrap items-start justify-between gap-2 border-b border-gray-800 pb-3">
        <div class="space-y-1">
          <h2 class="text-lg font-bold text-white">${escapeHtml(heading)}</h2>
          <p class="text-2xs text-gray-400 leading-relaxed">
            ${isDe
              ? 'Direkte Links zu den offiziellen STIHL-PDF-Dokumenten auf ssc.stihl.com. Die Dokumente werden nicht von STIHLDecoder gehostet oder kopiert.'
              : 'Directe links naar de officiële STIHL-PDF-documenten op ssc.stihl.com. De documenten worden niet door STIHLDecoder gehost of gekopieerd.'}
          </p>
        </div>
        <span class="inline-flex items-center px-2.5 py-1 rounded-full bg-orange-500/15 border border-orange-500/30 text-orange-300 text-3xs font-bold whitespace-nowrap">${okLinks.length} ${isDe ? 'Links' : 'links'}</span>
      </div>
      ${missingPreferredNote ? `<p class="bg-amber-950/30 border border-amber-500/35 rounded-xl p-3 text-2xs text-amber-100 leading-relaxed" data-official-manuals-language-fallback="true">${escapeHtml(missingPreferredNote)}</p>` : ''}
      ${groups.map((group) => `
        <div class="space-y-2" data-official-manuals-language-group="${escapeHtml(group.language)}">
          <h3 class="text-xs font-bold text-gray-200 flex flex-wrap items-center gap-2">
            <span>${escapeHtml(group.label)}</span>
            ${group.language === preferredLanguage && group.links.some((link) => link.link_status === 'OK') ? `<span class="text-3xs font-normal px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/25">${isDe ? 'Bevorzugte Sprache' : 'Voorkeurstaal'}</span>` : ''}
          </h3>
          <ul class="grid grid-cols-1 gap-2">
            ${group.links.map((link) => renderLink(link, group.label)).join('')}
          </ul>
        </div>
      `).join('')}
      <p class="text-2xs text-gray-500 leading-relaxed">
        ${isDe
          ? 'Die Datumsangabe ist das Publikationsdatum der Anleitung laut STIHL-Quelle und kein Nachweis für Baujahr, Seriennummer oder Ersatzteil-Fitment.'
          : 'De datum is de publicatiedatum van de handleiding volgens de STIHL-bron en bewijst geen bouwjaar, serienummer of onderdelenfitment.'}
      </p>
    </section>`;
}

export default renderOfficialManualsSection;
