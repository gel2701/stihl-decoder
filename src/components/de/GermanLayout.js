/**
 * src/components/de/GermanLayout.js
 *
 * Phase DE-1 — German document shell and commercial block.
 *
 * Reuses the existing shared components (SeoMeta, MarketplaceButtons,
 * AffiliateDisclosure) and the existing affiliate resolver. It never re-implements
 * offer resolution; it only adds the German market context (delivery to Germany)
 * and German interface copy.
 */

import { PRIMARY_ORIGIN } from '../../config.js';
import { renderSeoMeta } from '../SeoMeta.js';
import { renderMultiMarketplaceButtonsHtml } from '../MarketplaceButtons.js';
import { renderAffiliateDisclosureHtml } from '../../affiliate/AffiliateDisclosure.js';
import {
  buildMarketSearchOffers,
  evaluateMarketShipping,
  isAffiliateOutputEnabled,
  partitionOffersForMarket,
  sortOffersForMarket,
  validateMarketAffiliateUrl,
  MARKET_SHIPPING_STATUS
} from '../../affiliate/MarketContext.js';
import { getPartAffiliateOffers } from '../../search/IntelligentPartsSearchEngine.js';
import { escapeHtml, translate } from '../../i18n/index.js';
import { buildAlternatePaths } from '../../i18n/locales.js';
import { getDeRobotsContent } from '../../i18n/dePublication.js';

/**
 * Minimal German JSON-LD. Only facts present on the page are asserted.
 *
 * @param {Object} params
 * @param {string} params.path
 * @param {string} params.name
 * @param {string} params.description
 * @param {Array<{name: string, path: string}>} [params.breadcrumbs]
 * @returns {Object}
 */
export function buildGermanJsonLd({ path, name, description, breadcrumbs = [] }) {
  const url = `${PRIMARY_ORIGIN}${path}`;
  const graph = [
    {
      '@type': 'WebPage',
      '@id': `${url}#webpage`,
      url,
      name,
      description,
      inLanguage: 'de-DE',
      isPartOf: { '@type': 'WebSite', '@id': `${PRIMARY_ORIGIN}/#website`, name: 'STIHLDecoder' }
    }
  ];
  if (breadcrumbs.length > 0) {
    graph.push({
      '@type': 'BreadcrumbList',
      itemListElement: breadcrumbs.map((item, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        name: item.name,
        item: `${PRIMARY_ORIGIN}${item.path}`
      }))
    });
  }
  return { '@context': 'https://schema.org', '@graph': graph };
}

/**
 * Renders the German breadcrumb navigation.
 * @param {Array<{name: string, path: string}>} items
 * @returns {string}
 */
export function renderGermanBreadcrumbs(items = []) {
  if (!Array.isArray(items) || items.length === 0) return '';
  const links = items.map((item, index) => {
    const isLast = index === items.length - 1;
    return isLast
      ? `<span class="text-gray-300" aria-current="page">${escapeHtml(item.name)}</span>`
      : `<a href="${escapeHtml(item.path)}" class="text-orange-400 hover:underline">${escapeHtml(item.name)}</a>`;
  });
  return `<nav aria-label="Breadcrumb" class="text-2xs text-gray-400 flex flex-wrap items-center gap-1.5">${links.join('<span aria-hidden="true">›</span>')}</nav>`;
}

/**
 * German header with navigation and a language switch back to the Dutch page.
 * @param {Object} params
 * @param {string} params.neutralPath Dutch path of the equivalent page
 * @returns {string}
 */
function renderHeader({ neutralPath = '/' }) {
  const dutchHref = neutralPath || '/';
  return `
  <header class="border-b border-gray-800 bg-gray-900/80 backdrop-blur sticky top-0 z-50">
    <div class="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
      <a href="/de/" class="flex items-center gap-3">
        <div class="w-10 h-10 rounded-lg bg-orange-600 flex items-center justify-center font-black text-xl text-white shadow-lg shadow-orange-600/30">S</div>
        <div>
          <span class="text-lg font-bold tracking-tight text-white flex flex-wrap items-center gap-2">
            STIHL Decoder
            <span class="text-2xs font-mono font-medium px-2 py-0.5 rounded-full bg-orange-500/20 text-orange-400 border border-orange-500/30">${escapeHtml(translate('de-DE', 'common.previewBadge'))}</span>
          </span>
          <p class="text-2xs text-gray-400">Seriennummern, Ersatzteile &amp; Quellenlage</p>
        </div>
      </a>
      <nav class="flex flex-wrap items-center gap-2 text-xs font-medium" aria-label="Hauptnavigation">
        <a href="/de/" class="px-2.5 py-1.5 rounded-lg hover:bg-gray-800 text-gray-300 hover:text-white transition">Startseite</a>
        <a href="/de/modelle/" class="px-2.5 py-1.5 rounded-lg hover:bg-gray-800 text-gray-300 hover:text-white transition">Modellsuche</a>
        <a href="/de/seriennummer/" class="px-2.5 py-1.5 rounded-lg hover:bg-gray-800 text-gray-300 hover:text-white transition">Seriennummern-Decoder</a>
        <a href="/de/rechtliches/" class="px-2.5 py-1.5 rounded-lg hover:bg-gray-800 text-gray-300 hover:text-white transition">Rechtliches</a>
        <a href="${escapeHtml(dutchHref)}" hreflang="nl-NL" lang="nl" class="px-2.5 py-1.5 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-700 transition">Nederlands</a>
      </nav>
    </div>
  </header>`;
}

/**
 * @param {Object} params
 * @param {string} params.neutralPath
 * @returns {string}
 */
function renderFooter({ neutralPath = '/' }) {
  return `
  <footer class="border-t border-gray-800 bg-gray-950 py-8 mt-12 text-xs text-gray-500">
    <div class="max-w-6xl mx-auto px-4 space-y-3 text-center">
      <p class="font-medium text-gray-400">${escapeHtml(translate('de-DE', 'footer.tagline'))}</p>
      <p class="max-w-3xl mx-auto text-2xs leading-relaxed">${escapeHtml(translate('de-DE', 'footer.disclaimer'))}</p>
      <div class="flex flex-wrap justify-center gap-3 text-2xs">
        <a href="/de/rechtliches/" class="text-orange-400 hover:underline">${escapeHtml(translate('de-DE', 'footer.legal'))}</a>
        <a href="/privacy" class="text-orange-400 hover:underline" hreflang="nl-NL" lang="nl">${escapeHtml(translate('de-DE', 'footer.privacy'))}</a>
        <a href="${escapeHtml(neutralPath || '/')}" hreflang="nl-NL" lang="nl" class="text-orange-400 hover:underline">${escapeHtml(translate('de-DE', 'model.switchToDutch'))}</a>
      </div>
      <p class="text-3xs text-gray-600">${escapeHtml(translate('de-DE', 'footer.previewNote'))}</p>
    </div>
  </footer>`;
}

/**
 * Full German HTML document.
 *
 * @param {Object} params
 * @param {string} params.title
 * @param {string} params.description
 * @param {string} params.path German path, e.g. /de/modelle/
 * @param {string} [params.neutralPath] equivalent Dutch path for the language switch + hreflang
 * @param {string} params.bodyHtml
 * @param {Object} [params.jsonLdData]
 * @param {boolean} [params.existsInBothLanguages] emit hreflang only when the Dutch twin exists
 * @param {string} [params.robotsContent] override the publication gate
 * @returns {string}
 */
export function renderGermanDocument({
  title,
  description,
  path,
  neutralPath = '/',
  bodyHtml,
  jsonLdData = null,
  existsInBothLanguages = true,
  robotsContent = null
}) {
  const canonicalUrl = `${PRIMARY_ORIGIN}${path}`;
  const alternates = existsInBothLanguages ? buildAlternatePaths(neutralPath) : null;
  const robots = robotsContent || getDeRobotsContent();
  const seoMetaHtml = renderSeoMeta({
    title,
    description,
    canonicalUrl,
    ogType: 'website',
    jsonLdData,
    robotsContent: robots,
    alternates,
    ogLocale: 'de_DE',
    siteName: 'STIHLDecoder'
  });

  return `<!DOCTYPE html>
<html lang="de" class="dark">
<head>
${seoMetaHtml}
  <link rel="preload" href="/css/tailwind.css" as="style">
  <link rel="stylesheet" href="/css/tailwind.css">
  <link rel="stylesheet" href="/css/styles.css">
</head>
<body class="bg-gray-950 text-gray-100 min-h-screen flex flex-col font-sans">
${renderHeader({ neutralPath })}
  <main class="max-w-6xl mx-auto px-4 py-8 flex-1 w-full space-y-8">
${bodyHtml}
  </main>
${renderFooter({ neutralPath })}
</body>
</html>`;
}

/**
 * Small status chip for evidence states.
 * @param {string} status
 * @returns {string}
 */
export function renderGermanEvidenceChip(status) {
  const styles = {
    [MARKET_SHIPPING_STATUS.CONFIRMED]: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30',
    [MARKET_SHIPPING_STATUS.NEEDS_EVIDENCE]: 'bg-amber-500/10 text-amber-300 border-amber-500/30',
    [MARKET_SHIPPING_STATUS.DOES_NOT_SHIP]: 'bg-red-500/10 text-red-300 border-red-500/30'
  };
  const style = styles[status] || 'bg-gray-800 text-gray-300 border-gray-700';
  return `<span class="inline-flex items-center px-2 py-0.5 rounded-full border text-3xs font-semibold ${style}">${escapeHtml(translate('de-DE', `evidence.${status}`))}</span>`;
}

/**
 * German commercial block for one part.
 *
 * Only offers whose German delivery evidence is confirmed are rendered as direct
 * offers. Everything else stays a clearly marked search link, so an unproven
 * delivery is never presented as a guaranteed one.
 *
 * @param {Object} params
 * @param {string} params.partNumber
 * @param {string} [params.partName]
 * @param {boolean} [params.compact]
 * @param {boolean} [params.withDisclosure]
 * @returns {string}
 */
export function renderGermanOfferBlock({ partNumber, partName = '', compact = false, withDisclosure = true } = {}) {
  if (!isAffiliateOutputEnabled()) return '';
  const multiOffer = getPartAffiliateOffers(partNumber, partName);
  const candidates = Array.isArray(multiOffer?.direct_offers) ? multiOffer.direct_offers : [];

  // A direct offer is only usable when its URL is market-conform (right domain,
  // right Amazon tag / eBay rotation). A mislabelled offer is withheld instead of
  // sent to the wrong marketplace.
  const marketConformCandidates = candidates.filter((offer) => validateMarketAffiliateUrl(offer.url, 'DE').valid);
  const partitioned = partitionOffersForMarket(marketConformCandidates, 'DE');
  const directOffers = sortOffersForMarket(partitioned.direct_offers, 'DE');

  const directMarketplaces = new Set(directOffers.map(offer => String(offer.marketplace || '').toLowerCase()));
  const searchOffers = buildMarketSearchOffers({ partNumber, partName, market: 'DE' })
    .filter(offer => !directMarketplaces.has(String(offer.marketplace || '').toLowerCase()));

  const buttonsHtml = (directOffers.length > 0 || searchOffers.length > 0)
    ? renderMultiMarketplaceButtonsHtml(
      { direct_offers: directOffers, search_offers: searchOffers },
      { locale: 'de-DE', partNumber, compact }
    )
    : '';

  const needsEvidenceCount = partitioned.needs_evidence.length;
  const evidenceNote = needsEvidenceCount > 0
    ? `<p class="text-2xs text-amber-300/90 leading-relaxed" data-de-needs-evidence="${needsEvidenceCount}">${escapeHtml(translate('de-DE', 'parts.needsEvidenceCount', { count: needsEvidenceCount }))}</p>`
    : '';

  const fallbackNote = directOffers.length === 0 && searchOffers.length > 0
    ? `<p class="text-2xs text-gray-400 leading-relaxed"><strong class="text-gray-200">${escapeHtml(translate('de-DE', 'parts.noOffersTitle'))}:</strong> ${escapeHtml(translate('de-DE', 'parts.noOffersBody'))}</p>`
    : '';

  if (!buttonsHtml && !evidenceNote && !fallbackNote) return '';

  return `
    <div class="space-y-2" data-de-offer-block="${escapeHtml(partNumber)}">
      ${buttonsHtml}
      ${fallbackNote}
      ${evidenceNote}
      ${withDisclosure ? renderAffiliateDisclosureHtml({ locale: 'de-DE', className: 'mt-1' }) : ''}
    </div>`;
}

/**
 * Evaluates one offer for the German market; exported for pages and tests.
 * @param {Object} offer
 * @returns {Object}
 */
export function evaluateGermanShipping(offer) {
  return evaluateMarketShipping(offer, 'DE');
}
