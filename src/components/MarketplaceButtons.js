/**
 * Shared compact commerce buy-options component for STIHLDecoder.
 *
 * One reusable presentation component for every part card (NL and DE):
 *  - exactly one suitable direct offer -> direct "Koop bij Amazon/eBay/Bol" button;
 *  - multiple suitable direct offers -> one primary "Bekijk koopopties (N)" control,
 *    compact provider chips, offers grouped per affiliate partner behind a
 *    collapsible panel, at most one primary offer per partner plus an option
 *    for more offers from that partner;
 *  - search-only fallbacks stay visibly marked as search options.
 *
 * All distinct ACTIVE offers remain in the DOM with their original affiliate URL,
 * tracking attributes and telemetry fields. Ranking and deduplication happen only
 * in this presentation layer; the affiliate engine and matching rules are untouched.
 */

import { consolidateOffersForDisplay } from '../search/IntelligentPartsSearchEngine.js';
import { directOfferCtaLabel, productLabelMetaForOffer, searchOfferCtaLabel } from '../affiliate/OfferCtaCopy.js';
import { getMarketplaceDisplayName, withAffiliateAttribution } from '../affiliate/Attribution.js';

function escapeAttr(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeJsStr(str) {
  return String(str || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function productClassForOffer(offer = {}) {
  const packageClass = String(offer.package_class || '').toUpperCase();
  if (packageClass === 'SERVICE_KIT' || packageClass.includes('KIT')) return 'kit';
  if (
    offer.is_genuine_oem === true ||
    offer.oem_brand_classification === 'GENUINE_STIHL' ||
    /^stihl$/i.test(String(offer.brand || '').trim())
  ) {
    return 'OEM';
  }
  if (offer.oem_brand_classification || offer.is_genuine_oem === false || offer.brand) return 'aftermarket';
  return null;
}

function offerIdForOffer(offer = {}) {
  return String(offer.asin || offer.item_id || offer.bol_product_id || offer.listing_id || offer.offer_id || '').trim();
}

const LOCALE_TEXT = {
  'nl-NL': {
    buy: 'Koop bij',
    search: 'Zoek op',
    directTitle: 'Directe aankoop op',
    searchTitle: 'Alleen zoekopdracht op',
    searchSuffix: '(geen vooraf bevestigd aanbod)',
    directGroup: 'Direct bestellen',
    moreSearch: 'Meer zoekopties',
    buyOptions: (n) => `Bekijk koopopties (${n})`,
    moreOffers: (n) => `Meer aanbiedingen (${n})`,
    moreSearchCount: (n) => `Meer zoekopties (+${n})`,
    providers: 'Beschikbare aanbieders',
    offer: 'aanbieding',
    offers: 'aanbiedingen',
    searchOptions: 'Zoekopties',
    searchNote: 'Zoekopdracht'
  },
  'de-DE': {
    buy: 'Kaufen bei',
    search: 'Suchen auf',
    directTitle: 'Direkter Kauf bei',
    searchTitle: 'Nur Suchanfrage bei',
    searchSuffix: '(kein vorab bestätigtes Angebot)',
    directGroup: 'Direkt kaufen',
    moreSearch: 'Weitere Suchoptionen',
    buyOptions: (n) => `Kaufoptionen ansehen (${n})`,
    moreOffers: (n) => `Weitere Angebote (${n})`,
    moreSearchCount: (n) => `Weitere Suchoptionen (+${n})`,
    providers: 'Verfügbare Anbieter',
    offer: 'Angebot',
    offers: 'Angebote',
    searchOptions: 'Suchoptionen',
    searchNote: 'Suchanfrage'
  }
};

function getLocaleText(locale) {
  return LOCALE_TEXT[locale] || LOCALE_TEXT['nl-NL'];
}

function getProviderKey(offer = {}) {
  const provider = String(offer.provider || '').toLowerCase();
  if (provider === 'amazon' || provider === 'ebay' || provider === 'bol') return provider;
  const marketplace = String(offer.marketplace || '').toLowerCase();
  if (marketplace.startsWith('ebay')) return 'ebay';
  if (marketplace.startsWith('bol')) return 'bol';
  if (marketplace.startsWith('amazon')) return 'amazon';
  return provider || 'amazon';
}

function getPartnerLabel(provider) {
  if (provider === 'ebay') return 'eBay';
  if (provider === 'bol') return 'Bol';
  if (provider === 'amazon') return 'Amazon';
  return provider ? provider.charAt(0).toUpperCase() + provider.slice(1) : 'Amazon';
}

/**
 * Resolves the marketplace house style from the existing provider/marketplace
 * identification (Amazon, Bol.com or eBay).
 * @param {Object|string} offer
 * @returns {'amazon'|'bol'|'ebay'|string}
 */
export function marketplaceKeyFor(offer = {}) {
  const source = typeof offer === 'string' ? { provider: offer } : (offer || {});
  const provider = String(source.provider || '').toLowerCase();
  const marketplace = String(source.marketplace || '').toLowerCase();
  if (provider.includes('ebay') || marketplace.startsWith('ebay')) return 'ebay';
  if (provider.includes('bol') || marketplace.startsWith('bol')) return 'bol';
  if (provider.includes('amazon') || marketplace.startsWith('amazon')) return 'amazon';
  return provider || 'amazon';
}

/**
 * Renders the visible marketplace label. For eBay the brand name gets the
 * four house colours on its letters (red, blue, yellow, green); all other
 * marketplaces keep their plain accessible label.
 * @param {string} label
 * @param {Object|string} offer
 * @returns {string}
 */
export function renderMarketplaceLabelHtml(label, offer = {}) {
  const escaped = escapeAttr(label);
  if (marketplaceKeyFor(offer) !== 'ebay') return escaped;
  return escaped.replace(/eBay/gi, '<span class="mp-ebay-name"><span class="mp-ebay-e">e</span><span class="mp-ebay-b">B</span><span class="mp-ebay-a">a</span><span class="mp-ebay-y">y</span></span>');
}

function renderProviderChip(provider, { labelOnly = false } = {}) {
  const key = getProviderKey({ provider });
  const label = getPartnerLabel(key);
  const labelHtml = renderMarketplaceLabelHtml(label, { provider: key });
  if (labelOnly) {
    return `<span class="mp-chip inline-flex items-center px-2 py-1 text-2xs font-bold" data-partner-group-label="${escapeAttr(key)}">${labelHtml}</span>`;
  }
  return `<span class="mp-chip inline-flex items-center px-1.5 py-0.5 text-3xs font-semibold" data-provider-chip="${escapeAttr(key)}">${labelHtml}</span>`;
}

/**
 * Renders a single affiliate button anchor.
 * @param {Object} offer
 * @param {Object} ctx
 * @returns {string}
 */
function renderSingleButton(offer, ctx, tier = 'primary', offerPosition = 1) {
  const provider = String(offer.provider || 'amazon').toLowerCase();
  const marketplace = String(offer.marketplace || (provider === 'ebay' ? 'ebay.nl' : (provider === 'bol' ? 'bol.com' : 'amazon.nl'))).toLowerCase();
  const isDirect = Boolean(offer.is_direct);
  const offerType = offer.offer_type || offer.type || (isDirect ? (provider === 'ebay' ? 'DIRECT_EBAY_ITEM' : (provider === 'bol' ? 'DIRECT_BOL_ITEM' : 'DIRECT_ASIN')) : 'SEARCH_LINK');
  const partNumber = ctx.partNumber || offer.part_number || '';
  const sectionContext = ctx.sectionContext || '';
  const modelContext = ctx.modelContext || '';
  const compact = Boolean(ctx.compact);
  const posNum = Number.isInteger(Number(offerPosition)) && Number(offerPosition) > 0 ? Number(offerPosition) : 1;
  const offerId = offerIdForOffer(offer);
  const productClass = productClassForOffer(offer);
  const pageType = ctx.pageType || null;
  const defaultPlacement = tier === 'alternative' || tier === 'search-secondary'
    ? 'alternative'
    : ((ctx.trackingMode === 'model_table' || ctx.placementMode === 'listing' || ctx.placement === 'listing') ? 'listing' : 'primary');
  const placement = (tier !== 'alternative' && tier !== 'search-secondary' && ctx.placementOverride)
    ? ctx.placementOverride
    : defaultPlacement;

  const locale = ctx.locale === 'de-DE' ? 'de-DE' : 'nl-NL';
  const isGerman = locale === 'de-DE';
  const label = isDirect
    ? directOfferCtaLabel(offer, locale)
    : searchOfferCtaLabel(offer, locale);
  const productLabel = isDirect ? productLabelMetaForOffer(offer, locale) : null;
  const displayMarketplace = getMarketplaceDisplayName(marketplace) || marketplace;
  const marketplaceBadge = displayMarketplace && !String(label).toLowerCase().includes(displayMarketplace.toLowerCase())
    ? `<span class="opacity-80 text-3xs font-mono" data-cta-marketplace="${escapeAttr(marketplace)}">${renderMarketplaceLabelHtml(displayMarketplace, { provider, marketplace })}</span>`
    : '';
  const attributedUrl = withAffiliateAttribution(offer.url, {
    provider,
    marketplace,
    pageType: pageType || (ctx.trackingMode === 'model_table' ? 'model_parts' : 'page'),
    partNumber,
    model: modelContext,
    placement,
    linkType: isDirect ? 'DIRECT_OFFER' : 'SEARCH_FALLBACK'
  });

  // The tooltip follows the page language. A German page must never carry Dutch
  // copy, and a German direct offer must never claim Dutch delivery.
  const isGermanMarketplace = offer.marketplace === 'amazon.de' || offer.marketplace === 'ebay.de';
  const amazonDestinationNote = isGerman
    ? 'Amazon kann ggf. den lokalen Shop bestimmen'
    : 'Amazon kan de uiteindelijke winkel bepalen';
  const germanLocalDefaultOnly = isDirect && isGerman && isGermanMarketplace && (
    offer.local_marketplace_default === true
    || offer.delivery_basis === 'LOCAL_MARKETPLACE_DEFAULT'
    || (offer.delivery_basis !== 'ACTUAL_DELIVERY_EVIDENCE'
      && !(offer.ships_to_de === true && Boolean(offer.last_shipping_verified_de || offer.shipping_evidence_de || offer.shipping_evidence_description)))
  );
  const germanOfferTitle = germanLocalDefaultOnly
    ? `${label} (über den deutschen Marktplatz; Lieferung innerhalb Deutschlands); ${amazonDestinationNote}`
    : `${label} (über den deutschen Marktplatz, Lieferung nach Deutschland bestätigt; ${amazonDestinationNote})`;
  const title = isGerman
    ? (isDirect
      ? (isGermanMarketplace ? germanOfferTitle : `${label} (${offer.marketplace || provider})`)
      : `${label} — Suchanfrage (${offer.marketplace || provider} — kein vorab bestätigtes Angebot)`)
    : (isDirect
      ? `${label} (${isGermanMarketplace ? `via Duitse marketplace, verzending naar NL; ${amazonDestinationNote}` : (offer.marketplace || provider)})`
      : `${label} — zoekopdracht (${offer.marketplace || provider} — geen vooraf bevestigd aanbod)`);

  let onclickAttr = '';
  if (ctx.trackingMode === 'model_table') {
    onclickAttr = `window.trackModelAffiliateClick?.(this,event,'${escapeJsStr(partNumber)}','${escapeJsStr(sectionContext)}','${escapeJsStr(marketplace)}','${escapeJsStr(offerType)}','${escapeJsStr(offer.asin || '')}',${isDirect},'${escapeJsStr(provider)}',${posNum},'${escapeJsStr(placement)}')`;
  } else {
    const modelProp = modelContext ? `, model: '${escapeJsStr(modelContext)}'` : '';
    const oemProp = `, is_genuine_oem: ${Boolean(offer.is_genuine_oem || offer.oem_brand_classification === 'GENUINE_STIHL')}, package_class: '${escapeJsStr(offer.package_class || 'SINGLE_UNIT')}'`;
    const offerIdProp = `, offer_id: '${escapeJsStr(offerId)}'`;
    const placementProp = `, placement: '${escapeJsStr(placement)}'`;
    const productClassProp = `, product_class: ${productClass ? `'${escapeJsStr(productClass)}'` : 'null'}`;
    const pageTypeProp = `, page_type: ${pageType ? `'${escapeJsStr(pageType)}'` : 'null'}`;
    const modelSlugProp = ctx.modelSlug ? `, model_slug: '${escapeJsStr(ctx.modelSlug)}'` : '';
    const matchType = ctx.matchType || offer.match_type || offer.offer_type || offerType;
    const matchTypeProp = `, match_type: '${escapeJsStr(matchType)}'`;
    const waveProp = ctx.waveIdentifier ? `, wave_identifier: '${escapeJsStr(ctx.waveIdentifier)}'` : '';
    const conditionProp = offer.condition ? `, condition: '${escapeJsStr(offer.condition)}'` : '';
    let diagnosisProps = '';
    const diagnosisContext = ctx.diagnosisContext && typeof ctx.diagnosisContext === 'object' ? ctx.diagnosisContext : null;
    if (diagnosisContext) {
      const diagnosisFields = [];
      if (diagnosisContext.after_diagnosis === true) diagnosisFields.push('after_diagnosis: true');
      if (diagnosisContext.diagnosis_symptom) diagnosisFields.push(`diagnosis_symptom: '${escapeJsStr(diagnosisContext.diagnosis_symptom)}'`);
      if (diagnosisContext.diagnosis_cause) diagnosisFields.push(`diagnosis_cause: '${escapeJsStr(diagnosisContext.diagnosis_cause)}'`);
      if (diagnosisContext.diagnosis_part_group) diagnosisFields.push(`diagnosis_part_group: '${escapeJsStr(diagnosisContext.diagnosis_part_group)}'`);
      if (diagnosisContext.variant) diagnosisFields.push(`variant: '${escapeJsStr(diagnosisContext.variant)}'`);
      if (diagnosisContext.engine_technology) diagnosisFields.push(`engine_technology: '${escapeJsStr(diagnosisContext.engine_technology)}'`);
      if (diagnosisFields.length > 0) diagnosisProps = `, ${diagnosisFields.join(', ')}`;
    }
    onclickAttr = `if(window.handleAffiliateClick){window.handleAffiliateClick(this, event, {provider: '${escapeJsStr(provider)}', marketplace: '${escapeJsStr(marketplace)}', part_number: '${escapeJsStr(partNumber)}', offer_type: '${escapeJsStr(offerType)}', link_type: '${isDirect ? 'DIRECT_OFFER' : 'SEARCH_FALLBACK'}', offer_position:${posNum}, asin_if_known: '${escapeJsStr(offer.asin || '')}', product_verified: ${isDirect}, page_path: window.location.pathname, section_context: '${escapeJsStr(sectionContext)}'${modelProp}${oemProp}${offerIdProp}${placementProp}${productClassProp}${pageTypeProp}${modelSlugProp}${matchTypeProp}${waveProp}${conditionProp}${diagnosisProps}});} `;
  }

  // Touch target: every buy/search button is at least 44 px high, so the parts
  // pages stay usable on a phone without shrinking the button text.
  const widthClass = tier === 'primary' ? 'w-full sm:w-auto ' : '';
  const sizeClass = tier === 'alternative'
    ? 'px-2.5 py-1.5 text-2xs min-h-[44px]'
    : (compact
      ? (tier === 'primary' ? `px-3 py-2 text-xs min-h-[44px]` : 'px-2.5 py-1.5 text-2xs min-h-[44px]')
      : (tier === 'primary' ? `px-3.5 py-2 text-xs min-h-[44px]` : 'px-2.5 py-1.5 text-2xs min-h-[44px]'));

  const icon = isDirect ? '🛒' : '🔍';
  const offerVariant = ctx.offerVariant ? String(ctx.offerVariant).trim() : '';
  const variantBadge = offerVariant
    ? `<span class="text-3xs font-normal opacity-80" data-offer-variant="true">· ${escapeAttr(offerVariant)}</span>`
    : '';

  const anchorHtml = `<a href="${escapeAttr(attributedUrl)}" target="_blank" rel="sponsored nofollow noopener" data-part-number="${escapeAttr(partNumber)}" data-provider="${escapeAttr(provider)}" data-marketplace="${escapeAttr(marketplace)}" data-offer-type="${escapeAttr(offerType)}" data-offer-position="${posNum}" data-offer-id="${escapeAttr(offerId)}" data-placement="${escapeAttr(placement)}" data-product-class="${escapeAttr(productClass || '')}"${pageType ? ` data-page-type="${escapeAttr(pageType)}"` : ''}${modelContext ? ` data-model="${escapeAttr(modelContext)}"` : ''} class="${widthClass}${sizeClass} mp-btn font-semibold" onclick="${escapeAttr(onclickAttr)}" title="${escapeAttr(title)}" aria-label="${escapeAttr(title)}"><span>${icon} ${renderMarketplaceLabelHtml(label, { provider, marketplace })}</span>${variantBadge}${marketplaceBadge}<span class="opacity-65 text-3xs" aria-hidden="true">↗</span></a>`;

  if (!productLabel) return anchorHtml;
  return `<span class="inline-flex flex-col items-start gap-0.5 w-full sm:w-auto" data-offer-wrap="true"><span class="inline-flex items-center px-1.5 py-0.5 rounded border text-3xs font-bold whitespace-nowrap ${productLabel.cssClass}" data-product-label="${escapeAttr(productLabel.label)}" data-product-label-code="${escapeAttr(productLabel.code)}">${escapeAttr(productLabel.label)}</span>${anchorHtml}</span>`;
}

function offerIdentityKey(offer = {}) {
  const provider = getProviderKey(offer);
  const marketplace = String(offer.marketplace || '').toLowerCase();
  const listingId = String(offer.asin || offer.item_id || offer.bol_product_id || offer.listing_id || offer.offer_id || '').trim().toLowerCase();
  if (listingId) return `${provider}|${marketplace}|${listingId}`;
  let normalizedUrl = String(offer.url || '').trim().toLowerCase();
  try {
    const parsed = new URL(normalizedUrl);
    ['tag', 'campid', 'subid', 'subid1', 'mkevt', 'mkcid', 'mkrid', 'toolid', 'customid'].forEach((key) => parsed.searchParams.delete(key));
    normalizedUrl = parsed.toString();
  } catch {
    // Keep the raw URL as fallback identity.
  }
  return `${provider}|${marketplace}|${normalizedUrl}`;
}

function reliableOfferPrice(offer = {}) {
  const reliable = offer.reliable_price === true
    || offer.price_verified === true
    || offer.price_source === 'VERIFIED'
    || Boolean(offer.price_verified_at);
  if (!reliable) return null;
  const raw = offer.price_eur ?? offer.price ?? offer.item_price;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function scoreOfferForMarket(offer = {}, market = 'NL') {
  let score = 0;
  // Proven compatibility and evidence.
  if (offer.is_verified === true) score += 4;
  const matchType = String(offer.match_type || offer.offer_type || '').toUpperCase();
  if (matchType === 'MANUAL_ASIN' || matchType === 'EXACT_MPN' || matchType === 'EXACT_ASIN' || matchType === 'EBAY_ACTIVE') score += 1.5;
  if (offer.product_verified === true) score += 0.75;
  if (String(offer.compatibility_tier || '').toUpperCase().includes('CONFIRMED')) score += 0.75;

  // Relevance signals that already exist on the offer.
  if (offer.is_genuine_oem === true || offer.oem_brand_classification === 'GENUINE_STIHL') score += 0.4;
  if (offer.brand || offer.raw_product_title || offer.title || offer.display_title_nl) score += 0.2;
  const explicitRelevance = Number(offer.relevance_score);
  if (Number.isFinite(explicitRelevance)) score += Math.max(-1, Math.min(1, explicitRelevance));

  // Availability only when an explicit, reliable availability field is present.
  const availability = String(offer.availability_status || offer.stock_status || offer.availability || '').toUpperCase();
  if (['IN_STOCK', 'AVAILABLE', 'ACTIVE'].includes(availability)) score += 1;
  if (['OUT_OF_STOCK', 'UNAVAILABLE', 'DISCONTINUED'].includes(availability) || offer.is_available === false) score -= 3;
  if (offer.is_available === true) score += 0.5;

  // Delivery to the requested market.
  const marketplace = String(offer.marketplace || '').toLowerCase();
  if (market === 'DE') {
    if (marketplace.endsWith('.de')) score += 2;
    if (offer.ships_to_de === true || offer.last_shipping_verified_de || offer.shipping_evidence_de || offer.shipping_evidence_description) score += 1.5;
    if (offer.local_marketplace_default === true || offer.delivery_basis === 'LOCAL_MARKETPLACE_DEFAULT') score += 0.75;
    if (offer.delivery_basis === 'ACTUAL_DELIVERY_EVIDENCE' || offer.delivery_basis_de === 'ACTUAL_DELIVERY_EVIDENCE') score += 0.5;
  } else {
    if (marketplace.endsWith('.nl') || marketplace === 'bol.com') score += 2;
    if (offer.ships_to_nl === true || offer.shipping_to_nl_status === 'SHIPS_TO_NL_CONFIRMED' || offer.country_shipping_status?.NL?.status === 'CONFIRMED_NL') score += 1.5;
    if (offer.shipping_to_nl_status === 'DOES_NOT_SHIP_TO_NL' || offer.shipping_to_nl_status === 'SHIPPING_UNKNOWN') score -= 1;
  }

  // Price is only a small tie-breaker when a reliable, verified price exists.
  const reliablePrice = reliableOfferPrice(offer);
  if (reliablePrice !== null) {
    score += Math.max(0, 0.3 - Math.min(0.3, reliablePrice / 2000));
  }
  return score;
}

function rankCompactOffers(offers = [], { locale = 'nl-NL' } = {}) {
  const market = locale === 'de-DE' ? 'DE' : 'NL';
  return offers
    .map((offer, index) => ({ offer, index, score: scoreOfferForMarket(offer, market) }))
    .sort((a, b) => (b.score - a.score) || (a.index - b.index))
    .map((entry) => entry.offer);
}

function normalizeDirectOffer(offer) {
  return { ...offer, is_direct: true };
}

function normalizeSearchOffer(offer) {
  return { ...offer, is_direct: false };
}

/**
 * UX-2C — Prepares offers with the exact same consolidation, market eligibility
 * and deduplication rules used by the compact buy-options renderer.
 *
 * @param {Object|Array|null} multiOffer Result of getPartAffiliateOffers() or an offer array
 * @param {Object} [options] `{ locale }`
 * @returns {{ directOffers: Array, searchOffers: Array, rankedDirect: Array, rankedSearch: Array }}
 */
export function prepareCompactBuyOptions(multiOffer, options = {}) {
  const locale = options.locale === 'de-DE' ? 'de-DE' : 'nl-NL';
  if (!multiOffer) return { directOffers: [], searchOffers: [], rankedDirect: [], rankedSearch: [] };
  const consolidated = consolidateOffersForDisplay(multiOffer, { locale });

  const seenDirect = new Set();
  const directOffers = [];
  for (const raw of [...(consolidated.direct_offers || []), ...(consolidated.alternative_offers || [])]) {
    if (!raw || !raw.url) continue;
    const key = offerIdentityKey(raw);
    if (seenDirect.has(key)) continue;
    seenDirect.add(key);
    directOffers.push(normalizeDirectOffer(raw));
  }
  const seenSearch = new Set();
  const searchOffers = [];
  for (const raw of consolidated.search_offers || []) {
    if (!raw || !raw.url) continue;
    const key = offerIdentityKey(raw);
    if (seenSearch.has(key)) continue;
    seenSearch.add(key);
    searchOffers.push(normalizeSearchOffer(raw));
  }

  const rankedDirect = rankCompactOffers(directOffers, { locale });
  const rankedSearch = rankCompactOffers(searchOffers, { locale });
  return { directOffers, searchOffers, rankedDirect, rankedSearch };
}

/**
 * Returns the exact number shown in the compact component's summary
 * ("Bekijk koopopties (N)" / "Kaufoptionen ansehen (N)").
 * Direct offers take precedence over search-only fallbacks, matching the
 * renderer and its `data-compact-offer-count` attribute.
 *
 * @param {Object|Array|null} multiOffer
 * @param {Object} [options] `{ locale }`
 * @returns {number}
 */
export function countCompactBuyOptions(multiOffer, options = {}) {
  const prepared = prepareCompactBuyOptions(multiOffer, options);
  return prepared.rankedDirect.length || prepared.rankedSearch.length;
}

/**
 * Central compact buy-options component.
 *
 * @param {Object|Array|null} multiOffer Result of getPartAffiliateOffers() or an offer array
 * @param {Object} [ctx] Presentation and tracking context
 * @returns {string}
 */
export function renderCompactBuyOptionsHtml(multiOffer, ctx = {}) {
  if (!multiOffer) return '';
  const locale = ctx.locale === 'de-DE' ? 'de-DE' : 'nl-NL';
  const localeText = getLocaleText(locale);
  const { directOffers, rankedDirect, rankedSearch } = prepareCompactBuyOptions(multiOffer, { locale });
  if (directOffers.length === 0 && rankedSearch.length === 0) return '';

  const alignEnd = ctx.align === 'end';
  const alignClass = alignEnd ? 'items-end' : 'items-start';
  const baseCtx = { ...ctx, locale, compact: true };

  // Page-level dedupe: one buy component per part per page. A later occurrence
  // on the same page points to the first component instead of repeating it.
  const dedupeKey = ctx.dedupeKey ? String(ctx.dedupeKey) : '';
  const dedupeRegistry = ctx.dedupeRegistry && typeof ctx.dedupeRegistry.has === 'function' && typeof ctx.dedupeRegistry.add === 'function'
    ? ctx.dedupeRegistry
    : null;
  let rootIdAttr = '';
  if (dedupeRegistry && dedupeKey) {
    const offerCount = rankedDirect.length || rankedSearch.length;
    if (dedupeRegistry.has(dedupeKey)) {
      const safeKey = dedupeKey.replace(/[^a-zA-Z0-9_-]/g, '-');
      const targetId = `koopopties-${safeKey}`;
      const linkText = locale === 'de-DE' ? `Kaufoptionen (${offerCount}) →` : `Koopopties (${offerCount}) →`;
      const linkAria = locale === 'de-DE' ? 'Kaufoptionen für dieses Teil' : 'Koopopties voor dit onderdeel';
      return `<div class="flex w-full flex-col ${alignClass} gap-1" data-compact-buy-deduped="true" data-compact-dedupe-key="${escapeAttr(dedupeKey)}"><a href="#${escapeAttr(targetId)}" class="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-gray-700 bg-gray-900 hover:bg-gray-800 px-2.5 py-1.5 text-2xs font-semibold text-gray-300 whitespace-nowrap" data-compact-buy-link="true" aria-label="${escapeAttr(linkAria)}" title="${escapeAttr(linkAria)}">🛒 ${escapeAttr(linkText)}</a></div>`;
    }
    dedupeRegistry.add(dedupeKey);
    rootIdAttr = ` id="${escapeAttr(`koopopties-${dedupeKey.replace(/[^a-zA-Z0-9_-]/g, '-')}`)}"`;
  }
  const peerKey = (offer) => `${getProviderKey(offer)}|${String(offer.marketplace || '').toLowerCase()}`;
  const peerCounts = new Map();
  for (const offer of rankedDirect) {
    const key = peerKey(offer);
    peerCounts.set(key, (peerCounts.get(key) || 0) + 1);
  }
  const ctxForOffer = (offer) => {
    if (peerCounts.get(peerKey(offer)) > 1) {
      const variant = offer.brand || offer.seller_name || offer.manufacturer || offer.raw_product_title || offer.title || offer.display_title_nl || offerIdForOffer(offer);
      if (variant) return { ...baseCtx, offerVariant: variant };
    }
    return baseCtx;
  };

  const renderSearchDetails = (offers, startPosition = 1) => {
    if (offers.length === 0) return '';
    const searchHtml = `<div class="flex w-full flex-wrap items-center ${alignEnd ? 'justify-end' : 'justify-start'} gap-1.5" data-offer-group="search">${offers.map((offer, idx) => renderSingleButton(offer, baseCtx, 'search-secondary', startPosition + idx)).join('')}</div>`;
    return `<details class="w-full" data-search-options="collapsed"><summary class="cursor-pointer select-none list-none inline-flex items-center min-h-[44px] px-1 text-2xs text-gray-400 hover:text-gray-200 font-semibold">🔍 ${escapeAttr(localeText.moreSearchCount(offers.length))}</summary><div class="w-full pt-1.5">${searchHtml}</div></details>`;
  };

  // Exactly one suitable direct offer: direct buy CTA, no collapsed wrapper.
  if (rankedDirect.length === 1) {
    const directButton = renderSingleButton(rankedDirect[0], ctxForOffer(rankedDirect[0]), 'primary', 1);
    const searchDetails = renderSearchDetails(rankedSearch, 2);
    return `<div${rootIdAttr} class="flex w-full flex-col ${alignClass} gap-1.5" data-multi-marketplace-buttons="true" data-compact-buy-options="true" data-compact-mode="single" data-compact-offer-count="1"><div class="flex w-full sm:w-auto flex-wrap items-center ${alignEnd ? 'justify-end' : 'justify-start'} gap-1.5" data-offer-group="direct">${directButton}</div>${searchDetails}</div>`;
  }

  // Multiple suitable direct offers: one primary summary, provider chips, grouped offers.
  if (rankedDirect.length > 1) {
    const partnerGroups = [];
    const groupMap = new Map();
    for (const offer of rankedDirect) {
      const provider = getProviderKey(offer);
      if (!groupMap.has(provider)) {
        const group = { provider, offers: [] };
        groupMap.set(provider, group);
        partnerGroups.push(group);
      }
      groupMap.get(provider).offers.push(offer);
    }
    const providerChips = partnerGroups.map((group) => renderProviderChip(group.provider)).join('');
    const summaryLabel = localeText.buyOptions(rankedDirect.length);
    let position = 1;
    const partnerGroupsHtml = partnerGroups.map((group) => {
      const [primaryOffer, ...extraOffers] = group.offers;
      const primaryPosition = position;
      position += 1;
      const primaryHtml = renderSingleButton(primaryOffer, ctxForOffer(primaryOffer), 'primary', primaryPosition);
      let extraHtml = '';
      if (extraOffers.length > 0) {
        const extraStart = position;
        position += extraOffers.length;
        extraHtml = `<details class="w-full" data-partner-more-offers="${escapeAttr(group.provider)}"><summary class="cursor-pointer select-none list-none inline-flex items-center min-h-[44px] px-1 text-2xs font-semibold text-gray-300 hover:text-white">${escapeAttr(localeText.moreOffers(extraOffers.length))}</summary><div class="pt-1.5 space-y-1.5" data-offer-group="alternatives" data-partner-extra="true" data-partner="${escapeAttr(group.provider)}">${extraOffers.map((offer, idx) => renderSingleButton(offer, ctxForOffer(offer), 'alternative', extraStart + idx)).join('')}</div></details>`;
      }
      const offerWord = group.offers.length === 1 ? localeText.offer : localeText.offers;
      return `<div class="w-full rounded-lg border border-gray-800 bg-gray-900/50 p-2 space-y-1.5" data-compact-partner-group="${escapeAttr(group.provider)}"><div class="flex flex-wrap items-center justify-between gap-2"><span class="inline-flex items-center gap-1.5">${renderProviderChip(group.provider, { labelOnly: true })}</span><span class="text-3xs text-gray-500">${group.offers.length} ${escapeAttr(offerWord)}</span></div>${primaryHtml}${extraHtml}</div>`;
    }).join('');

    const searchDetails = renderSearchDetails(rankedSearch, directOffers.length + 1);
    return `<div${rootIdAttr} class="flex w-full flex-col ${alignClass} gap-1.5" data-multi-marketplace-buttons="true" data-compact-buy-options="true" data-compact-mode="multi" data-compact-offer-count="${rankedDirect.length}"><details class="w-full" data-compact-buy-details="true"><summary class="cursor-pointer select-none list-none flex w-full flex-wrap items-center gap-1.5 min-h-[44px] rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500/70" data-compact-buy-summary="true" aria-label="${escapeAttr(summaryLabel)} — ${escapeAttr(localeText.providers)}: ${escapeAttr(partnerGroups.map((group) => getPartnerLabel(group.provider)).join(', '))}"><span class="mp-summary-btn inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold">🛒 ${escapeAttr(summaryLabel)}</span><span class="inline-flex flex-wrap items-center gap-1" data-compact-provider-chips="true" aria-label="${escapeAttr(localeText.providers)}">${providerChips}</span><span class="text-2xs text-gray-400" aria-hidden="true">▾</span></summary><div class="mt-1.5 w-full rounded-lg border border-gray-800 bg-gray-950/80 p-2 space-y-2" data-compact-buy-panel="true"><div class="space-y-2" data-offer-group="direct">${partnerGroupsHtml}</div>${searchDetails}</div></details></div>`;
  }

  // Search-only fallback: these are not buy offers. Keep the search nature
  // explicit and honest, and keep every search route directly visible.
  const searchHtml = `<div class="flex w-full flex-wrap items-center ${alignEnd ? 'justify-end' : 'justify-start'} gap-1.5" data-offer-group="search">${rankedSearch.map((offer, idx) => renderSingleButton(offer, baseCtx, idx === 0 ? 'search-primary' : 'search-secondary', idx + 1)).join('')}</div>`;
  return `<div${rootIdAttr} class="flex w-full flex-col ${alignClass} gap-1.5" data-multi-marketplace-buttons="true" data-compact-buy-options="true" data-compact-mode="search" data-compact-offer-count="${rankedSearch.length}">${searchHtml}</div>`;
}

/**
 * Backwards-compatible public name used across all existing templates.
 * The implementation is the single compact buy-options component above.
 */
export function renderMultiMarketplaceButtonsHtml(multiOffer, ctx = {}) {
  return renderCompactBuyOptionsHtml(multiOffer, ctx);
}
