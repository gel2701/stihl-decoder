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

import { getDeRobotsContent, isDeIndexApproved } from '../../i18n/dePublication.js';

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
 * Ensures one leading and one trailing slash so an alternate URL matches the
 * canonical form of the page it points at.
 * @param {string} value
 * @returns {string}
 */
function normalizeAlternatePath(value) {
  const raw = String(value || '/');
  const withLeading = raw.startsWith('/') ? raw : `/${raw}`;
  if (withLeading === '/') return '/';
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

/**
 * German header with navigation and a language switch back to the Dutch page.
 * @param {Object} params
 * @param {string} params.neutralPath Dutch path of the equivalent page
 * @returns {string}
 */
export function renderHeader({ neutralPath = '/' }) {
  const dutchHref = neutralPath || '/';
  return `
  <header class="border-b border-gray-800 bg-gray-900/80 backdrop-blur sticky top-0 z-50">
    <div class="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
      <a href="/de/" class="flex shrink-0 items-center gap-3">
        <div class="w-10 h-10 rounded-lg bg-orange-600 flex items-center justify-center font-black text-xl text-white shadow-lg shadow-orange-600/30">S</div>
        <div>
          <span class="text-lg font-bold tracking-tight text-white">STIHL Decoder</span>
          <p class="text-2xs text-gray-400">Seriennummern, Ersatzteile &amp; Quellenlage</p>
        </div>
      </a>
      <nav class="flex w-full items-center gap-2 overflow-x-auto pb-1 text-xs font-medium sm:w-auto sm:flex-wrap sm:overflow-visible sm:pb-0" aria-label="Hauptnavigation">
        <a href="/de/" class="inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap px-2.5 py-1.5 rounded-lg hover:bg-gray-800 text-gray-300 hover:text-white transition">Startseite</a>
        <a href="/de/modelle/" class="inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap px-2.5 py-1.5 rounded-lg hover:bg-gray-800 text-gray-300 hover:text-white transition">Modellsuche</a>
        <a href="/de/pflege-zubehoer/" class="inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap px-2.5 py-1.5 rounded-lg hover:bg-gray-800 text-gray-300 hover:text-white transition">Pflege &amp; Zubehör</a>
        <a href="/de/stoerungen/" class="inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap px-2.5 py-1.5 rounded-lg hover:bg-gray-800 text-gray-300 hover:text-white transition">Störungssuche</a>
        <a href="/de/seriennummer/" class="inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap px-2.5 py-1.5 rounded-lg hover:bg-gray-800 text-gray-300 hover:text-white transition">Seriennummern-Decoder</a>
        <a href="/de/maschinenpass/" class="inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap px-2.5 py-1.5 rounded-lg hover:bg-gray-800 text-gray-300 hover:text-white transition">Maschinenpass</a>
        <a href="/de/meine-maschinen/" class="inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap px-2.5 py-1.5 rounded-lg hover:bg-gray-800 text-gray-300 hover:text-white transition">Meine Maschinen</a>
        <a href="/de/rechtliches/" class="inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap px-2.5 py-1.5 rounded-lg hover:bg-gray-800 text-gray-300 hover:text-white transition">Rechtliches</a>
        <a href="${escapeHtml(dutchHref)}" hreflang="nl-NL" lang="nl" class="inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap px-2.5 py-1.5 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-700 transition">Nederlands</a>
      </nav>
    </div>
  </header>`;
}

/**
 * @param {Object} params
 * @param {string} params.neutralPath
 * @returns {string}
 */
export function renderFooter({ neutralPath = '/' }) {
  return `
  <footer class="border-t border-gray-800 bg-gray-950 py-8 mt-12 text-xs text-gray-500">
    <div class="max-w-6xl mx-auto px-4 space-y-3 text-center">
      <p class="font-medium text-gray-400">${escapeHtml(translate('de-DE', 'footer.tagline'))}</p>
      <p class="max-w-3xl mx-auto text-2xs leading-relaxed">${escapeHtml(translate('de-DE', 'footer.disclaimer'))}</p>
      <div class="flex flex-wrap justify-center gap-3 text-2xs">
        <a href="/de/impressum/" class="text-orange-400 hover:underline">${escapeHtml(translate('de-DE', 'legal.imprintTitle'))}</a>
        <a href="/de/datenschutz/" class="text-orange-400 hover:underline">${escapeHtml(translate('de-DE', 'legal.privacyTitle'))}</a>
        <a href="/de/rechtliches/" class="text-orange-400 hover:underline">${escapeHtml(translate('de-DE', 'footer.legal'))}</a>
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
  // hreflang may only point at indexable twins. While the German pages are
  // noindex the alternate set stays closed on both sides, so the Dutch head
  // never advertises an unapproved German URL.
  //
  // The German alternate is the page's own path, never a path derived from the
  // Dutch one: German parts pages live under "/ersatzteile/", so a derived
  // "/de/.../onderdelen/" would advertise a URL that does not exist.
  const alternates = existsInBothLanguages && isDeIndexApproved()
    ? { 'nl-NL': normalizeAlternatePath(neutralPath), 'de-DE': path }
    : null;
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
  <a class="skip-link" href="#main-content">Zum Hauptinhalt springen</a>
${renderHeader({ neutralPath })}
  <main id="main-content" class="max-w-6xl mx-auto px-4 py-8 flex-1 w-full space-y-8">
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
 * Formats a German date for the shipping evidence line.
 * @param {string|null|undefined} value
 * @returns {string|null}
 */
function formatGermanDate(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
}

/**
 * Shipping clarity for the German market: a visitor must see immediately that a
 * direct button was proven to deliver to Germany, and that a search link was not.
 *
 * @param {Array<Object>} directOffers
 * @param {Array<Object>} searchOffers
 * @returns {string}
 */
export function renderGermanShippingSummary(directOffers = [], searchOffers = []) {
  return `<div class="space-y-1" data-de-shipping-summary="true">${renderGermanShippingConfirmed(directOffers)}${renderGermanShippingSearchNotice(searchOffers)}</div>`;
}

/**
 * Confirmed-delivery line for direct German offers (placed above the buttons).
 * @param {Array<Object>} directOffers
 * @returns {string}
 */
export function renderGermanShippingConfirmed(directOffers = []) {
  const direct = Array.isArray(directOffers) ? directOffers : [];
  if (direct.length === 0) return '';

  // Wave 10T — an Amazon.de offer is deliverable in Germany by the owner's
  // local-marketplace rule unless an explicit refusal is recorded. When the
  // delivery rests only on that rule, the text never claims a confirmed
  // delivery or a proof date. Only an actually recorded German proof keeps the
  // confirmed line with its date.
  const reliesOnLocalDefault = (offer) => {
    if (!offer || typeof offer !== 'object') return false;
    if (offer.local_marketplace_default === true || offer.delivery_basis === 'LOCAL_MARKETPLACE_DEFAULT') return true;
    if (offer.delivery_basis === 'ACTUAL_DELIVERY_EVIDENCE' || offer.delivery_basis === 'EXPLICIT_DELIVERY_REFUSAL') return false;
    const isAmazon = String(offer.provider || 'amazon').toLowerCase() === 'amazon'
      && String(offer.marketplace || '').toLowerCase().startsWith('amazon.');
    if (!isAmazon) return false;
    const hasRecordedProof = offer.ships_to_de === true
      && Boolean(offer.last_shipping_verified_de || offer.shipping_evidence_de || offer.shipping_evidence_description);
    return !hasRecordedProof;
  };
  const localDefaults = direct.filter(reliesOnLocalDefault);
  const recordedProofs = direct.filter(offer => !reliesOnLocalDefault(offer));

  const parts = [];
  if (localDefaults.length > 0) {
    parts.push(`<p class="text-2xs text-sky-300/90 leading-relaxed" data-de-shipping-local-default="${localDefaults.length}">
      <strong>${escapeHtml(translate('de-DE', 'parts.shipsToDeLocalMarketplace'))}</strong>
      — ${escapeHtml(translate('de-DE', 'parts.shipsToDeLocalMarketplaceNote'))}
    </p>`);
  }
  if (recordedProofs.length > 0) {
    const dates = recordedProofs
      .map(offer => formatGermanDate(offer?.last_shipping_verified_de))
      .filter(Boolean);
    const latest = dates.length > 0
      ? dates.sort((a, b) => {
        const [da, ma, ya] = a.split('.').map(Number);
        const [db, mb, yb] = b.split('.').map(Number);
        return (yb - ya) || (mb - ma) || (db - da);
      })[0]
      : null;
    parts.push(`<p class="text-2xs text-emerald-300/90 leading-relaxed" data-de-shipping-confirmed="${recordedProofs.length}">
      <strong>${escapeHtml(translate('de-DE', 'parts.shipsToDeConfirmed'))}</strong>
      ${latest ? `— ${escapeHtml(translate('de-DE', 'parts.shipsToDeEvidence', { date: latest }))}` : ''}
    </p>`);
  }

  return `<div class="space-y-1" data-de-shipping-confirmed-block="true">${parts.join('')}</div>`;
}

/**
 * What is still unproven: the search links, placed where they actually are.
 * @param {Array<Object>} searchOffers
 * @returns {string}
 */
export function renderGermanShippingSearchNotice(searchOffers = []) {
  const search = Array.isArray(searchOffers) ? searchOffers : [];
  if (search.length === 0) return '';
  return `<p class="text-2xs text-amber-200/80 leading-relaxed" data-de-shipping-unconfirmed="${search.length}">${escapeHtml(translate('de-DE', 'parts.shipsToDeSearchOnly'))}</p>`;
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
/**
 * Resolves the German offer set for one part number.
 *
 * Exported so a page can ask whether a part has a confirmed German direct offer
 * before it renders a block; the decision uses the same gate as the block
 * itself, so no page can advertise a part the block would withhold.
 *
 * @param {Object} params
 * @param {string} params.partNumber
 * @param {string} [params.partName]
 * @param {Object} [params.ebayProvider] optional eBay provider seam
 * @param {Object} [params.verifiedRegistry] optional verified-offer registry
 * @returns {{direct_offers: Array<Object>, search_offers: Array<Object>, needs_evidence: Array<Object>}}
 */
export function resolveGermanOffers({ partNumber, partName = '', ebayProvider, verifiedRegistry } = {}) {
  if (!isAffiliateOutputEnabled()) {
    return { direct_offers: [], search_offers: [], needs_evidence: [] };
  }
  // Phase DE-10: ask for offers that are buyable in the German market, so a
  // confirmed German delivery is enough and a Dutch proof is never required.
  const multiOffer = getPartAffiliateOffers(partNumber, partName, {
    market: 'DE',
    ...(ebayProvider ? { ebayProvider } : {}),
    ...(verifiedRegistry ? { verifiedRegistry } : {})
  });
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

  return {
    direct_offers: directOffers,
    search_offers: searchOffers,
    needs_evidence: Array.isArray(partitioned.needs_evidence) ? partitioned.needs_evidence : []
  };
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
 * @param {Object} [params.ebayProvider] optional eBay provider seam
 * @param {Object} [params.verifiedRegistry] optional verified-offer registry
 * @param {Object|null} [params.resolved] pre-resolved offer set (avoids a second lookup)
 * @returns {string}
 */
export function renderGermanOfferBlock({
  partNumber,
  partName = '',
  compact = false,
  withDisclosure = true,
  ebayProvider,
  verifiedRegistry,
  resolved = null,
  model = '',
  sectionContext = '',
  trackingMode = '',
  pageType = '',
  buyDedupeRegistry = null,
  dedupeKey = null
} = {}) {
  if (!isAffiliateOutputEnabled()) return '';
  const offerSet = resolved || resolveGermanOffers({ partNumber, partName, ebayProvider, verifiedRegistry });
  const directOffers = offerSet.direct_offers;
  const searchOffers = offerSet.search_offers;
  const needsEvidence = offerSet.needs_evidence;

  const resolvedDedupeKey = dedupeKey || partNumber;
  const isDeduped = Boolean(buyDedupeRegistry && resolvedDedupeKey && buyDedupeRegistry.has(resolvedDedupeKey));
  const buttonsHtml = (directOffers.length > 0 || searchOffers.length > 0)
    ? renderMultiMarketplaceButtonsHtml(
      { direct_offers: directOffers, search_offers: searchOffers },
      {
        locale: 'de-DE', partNumber, compact, modelContext: model, sectionContext, trackingMode, pageType,
        dedupeRegistry: buyDedupeRegistry,
        dedupeKey: resolvedDedupeKey
      }
    )
    : '';
  if (isDeduped && buttonsHtml) {
    return `<div class="space-y-2" data-de-offer-block="${escapeHtml(partNumber)}" data-de-offer-deduped="true">${buttonsHtml}</div>`;
  }

  const needsEvidenceCount = needsEvidence.length;
  const evidenceNote = needsEvidenceCount > 0
    ? `<p class="text-2xs text-amber-300/90 leading-relaxed" data-de-needs-evidence="${needsEvidenceCount}">${escapeHtml(translate('de-DE', 'parts.needsEvidenceCount', { count: needsEvidenceCount }))}</p>`
    : '';

  if (!buttonsHtml && !evidenceNote) return '';

  return `
    <div class="space-y-2" data-de-offer-block="${escapeHtml(partNumber)}">
      ${renderGermanShippingConfirmed(directOffers)}
      ${buttonsHtml}
      ${renderGermanShippingSearchNotice(searchOffers)}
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
