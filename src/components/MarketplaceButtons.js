/**
 * Shared Multi-Marketplace Affiliate Button Renderer for STIHLDecoder.nl
 * Renders separate direct buy buttons (Amazon.nl, Amazon.de, eBay.nl)
 * and visually separated search fallback buttons for marketplaces without direct offers.
 */

import { consolidateOffersForDisplay } from '../search/IntelligentPartsSearchEngine.js';
import { directOfferCtaLabel, productLabelMetaForOffer, searchOfferCtaLabel } from '../affiliate/OfferCtaCopy.js';
import { getMarketplaceDisplayName, withAffiliateAttribution } from '../affiliate/Attribution.js';

function escapeAttr(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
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

/**
 * Interface copy per locale. Dutch stays the default so every existing page is
 * byte-identical; German pages pass ctx.locale = 'de-DE'.
 */
const LOCALE_TEXT = {
  'nl-NL': {
    buy: 'Koop bij',
    search: 'Zoek op',
    directTitle: 'Directe aankoop op',
    searchTitle: 'Alleen zoekopdracht op',
    searchSuffix: '(geen vooraf bevestigd aanbod)',
    directGroup: 'Direct bestellen',
    moreSearch: 'Meer zoekopties'
  },
  'de-DE': {
    buy: 'Kaufen bei',
    search: 'Suchen auf',
    directTitle: 'Direkter Kauf bei',
    searchTitle: 'Nur Suchanfrage bei',
    searchSuffix: '(kein vorab bestätigtes Angebot)',
    directGroup: 'Direkt kaufen',
    moreSearch: 'Weitere Suchoptionen'
  }
};

function getLocaleText(locale) {
  return LOCALE_TEXT[locale] || LOCALE_TEXT['nl-NL'];
}

/**
 * Renders a single affiliate button anchor.
 * @param {Object} offer
 * @param {Object} ctx
 * @returns {string}
 */
function renderSingleButton(offer, ctx, tier = 'primary', offerPosition = 1) {
  const provider = String(offer.provider || 'amazon').toLowerCase();
  const marketplace = String(offer.marketplace || (provider === 'ebay' ? 'ebay.nl' : 'amazon.nl')).toLowerCase();
  const isDirect = Boolean(offer.is_direct);
  const offerType = offer.offer_type || offer.type || (isDirect ? (provider === 'ebay' ? 'DIRECT_EBAY_ITEM' : 'DIRECT_ASIN') : 'SEARCH_LINK');
  const partNumber = ctx.partNumber || offer.part_number || '';
  const sectionContext = ctx.sectionContext || '';
  const modelContext = ctx.modelContext || '';
  const compact = Boolean(ctx.compact);
  const posNum = Number.isInteger(Number(offerPosition)) && Number(offerPosition) > 0 ? Number(offerPosition) : 1;
  const offerId = offerIdForOffer(offer);
  const productClass = productClassForOffer(offer);
  const pageType = ctx.pageType || null;
  const placement = tier === 'alternative' || tier === 'search-secondary'
    ? 'alternative'
    : ((ctx.trackingMode === 'model_table' || ctx.placementMode === 'listing' || ctx.placement === 'listing') ? 'listing' : 'primary');

  const locale = ctx.locale === 'de-DE' ? 'de-DE' : 'nl-NL';
  const isGerman = locale === 'de-DE';
  const localeText = getLocaleText(ctx.locale);
  const label = isDirect
    ? directOfferCtaLabel(offer, locale)
    : searchOfferCtaLabel(offer, locale);
  const productLabel = isDirect ? productLabelMetaForOffer(offer, locale) : null;
  const displayMarketplace = getMarketplaceDisplayName(marketplace) || marketplace;
  const marketplaceBadge = displayMarketplace && !String(label).toLowerCase().includes(displayMarketplace.toLowerCase())
    ? `<span class="opacity-80 text-3xs font-mono" data-cta-marketplace="${escapeAttr(marketplace)}">${escapeAttr(displayMarketplace)}</span>`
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
  // Wave 10T — Amazon Local Delivery First. A German direct offer that rests
  // only on the local-marketplace rule (amazon.de in DE, no recorded proof)
  // never carries a "Lieferung bestätigt" claim. A recorded proof keeps the
  // existing wording; a Dutch amazon.de offer on the NL page is cross-border
  // and shown only with its recorded NL proof.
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
    onclickAttr = `if(window.handleAffiliateClick){window.handleAffiliateClick(this, event, {provider: '${escapeJsStr(provider)}', marketplace: '${escapeJsStr(marketplace)}', part_number: '${escapeJsStr(partNumber)}', offer_type: '${escapeJsStr(offerType)}', link_type: '${isDirect ? 'DIRECT_OFFER' : 'SEARCH_FALLBACK'}', offer_position: ${posNum}, asin_if_known: '${escapeJsStr(offer.asin || '')}', product_verified: ${isDirect}, page_path: window.location.pathname, section_context: '${escapeJsStr(sectionContext)}'${modelProp}${oemProp}${offerIdProp}${placementProp}${productClassProp}${pageTypeProp}${modelSlugProp}${diagnosisProps}});} `;
  }

  // Touch target: every buy/search button is at least 44 px high, so the parts
  // pages stay usable on a phone without shrinking the button text.
  const sizeClass = tier === 'alternative'
    ? 'px-2.5 py-1.5 text-2xs min-h-[44px]'
    : (compact
      ? (tier === 'primary' ? 'px-3 py-2 text-xs min-h-[44px]' : 'px-2.5 py-1.5 text-2xs min-h-[44px]')
      : (tier === 'primary' ? 'px-3.5 py-2 text-xs min-h-[44px]' : 'px-2.5 py-1.5 text-2xs min-h-[44px]'));

  let colorClass;
  if (isDirect && tier === 'primary') {
    colorClass = 'bg-orange-600 hover:bg-orange-500 text-white border border-orange-500/80';
  } else if (isDirect) {
    colorClass = 'bg-gray-900 hover:bg-gray-800 text-gray-100 border border-gray-700';
  } else if (tier === 'search-primary') {
    colorClass = 'bg-gray-900 hover:bg-gray-800 text-gray-200 border border-gray-700';
  } else if (tier === 'alternative') {
    colorClass = 'bg-gray-900/80 hover:bg-gray-800 text-gray-200 border border-gray-700';
  } else {
    colorClass = 'bg-gray-950 hover:bg-gray-800/80 text-gray-400 hover:text-gray-200 border border-gray-800';
  }

  const icon = isDirect ? '🛒' : '🔍';

  const anchorHtml = `<a href="${escapeAttr(attributedUrl)}" target="_blank" rel="sponsored nofollow noopener" data-part-number="${escapeAttr(partNumber)}" data-provider="${escapeAttr(provider)}" data-marketplace="${escapeAttr(marketplace)}" data-offer-type="${escapeAttr(offerType)}" data-offer-position="${posNum}" data-offer-id="${escapeAttr(offerId)}" data-placement="${escapeAttr(placement)}" data-product-class="${escapeAttr(productClass || '')}"${pageType ? ` data-page-type="${escapeAttr(pageType)}"` : ''}${modelContext ? ` data-model="${escapeAttr(modelContext)}"` : ''} class="${sizeClass} ${colorClass} rounded-lg font-semibold transition inline-flex items-center justify-center gap-1.5 whitespace-nowrap focus:outline-none focus:ring-2 focus:ring-orange-500/70" onclick="${escapeAttr(onclickAttr)}" title="${escapeAttr(title)}"><span>${icon} ${escapeAttr(label)}</span>${marketplaceBadge}<span class="opacity-65 text-3xs" aria-hidden="true">↗</span></a>`;

  if (!productLabel) return anchorHtml;
  return `<span class="inline-flex flex-col items-start gap-0.5" data-offer-wrap="true"><span class="inline-flex items-center px-1.5 py-0.5 rounded border text-3xs font-bold whitespace-nowrap ${productLabel.cssClass}" data-product-label="${escapeAttr(productLabel.label)}" data-product-label-code="${escapeAttr(productLabel.code)}">${escapeAttr(productLabel.label)}</span>${anchorHtml}</span>`;
}

/**
 * Renders every verified direct buy button side by side ("Direct bestellen"),
 * with only the search fallbacks behind a collapsible "Meer zoekopties" block.
 *
 * A direct offer from any marketplace must never be hidden behind a collapsed
 * element while another marketplace keeps the visible slot: a visitor who wants
 * to buy that part has to see both verified destinations immediately.
 *
 * @param {Object|null} multiOffer Result of getPartAffiliateOffers()
 * @param {Object} [ctx]
 * @returns {string}
 */
export function renderMultiMarketplaceButtonsHtml(multiOffer, ctx = {}) {
  if (!multiOffer) return '';
  const consolidated = consolidateOffersForDisplay(multiOffer, { locale: ctx.locale });
  const directOffers = consolidated.direct_offers;
  const alternativeOffers = consolidated.alternative_offers || [];
  const searchOffers = consolidated.search_offers;
  if (directOffers.length === 0 && alternativeOffers.length === 0 && searchOffers.length === 0) return '';

  const alignEnd = ctx.align === 'end';
  const alignClass = alignEnd ? 'justify-end' : 'justify-start';
  const itemsAlignClass = alignEnd ? 'items-end' : 'items-stretch';
  const localeText = getLocaleText(ctx.locale);

  const hasDirect = directOffers.length > 0;

  // Consolidated direct offers by origin & version (never duplicate country buttons).
  const primaryHtml = hasDirect
    ? `<div class="flex flex-wrap items-center ${alignClass} gap-1.5" data-offer-group="direct" aria-label="${escapeAttr(localeText.directGroup)}">${directOffers.map((o, idx) => renderSingleButton(o, ctx, 'primary', idx + 1)).join('')}</div>`
    : `<div class="flex flex-wrap items-center ${alignClass} gap-1.5" data-offer-group="search">${renderSingleButton(searchOffers[0], ctx, 'search-primary', 1)}</div>`;

  // Search fallback ONLY for other providers without direct offer (at most 1 per provider).
  const extraSearch = hasDirect ? searchOffers : searchOffers.slice(1);
  const extraSearchBase = hasDirect ? directOffers.length : 1;

  let secondaryHtml = '';
  if (extraSearch.length > 0) {
    const extraSearchHtml = `<div class="flex flex-wrap items-center ${alignClass} gap-1.5" data-offer-group="search">${extraSearch.map((o, idx) => renderSingleButton(o, ctx, 'search-secondary', extraSearchBase + idx + 1)).join('')}</div>`;
    if (hasDirect) {
      // Direct buy buttons stay visible above the fold. Search fallbacks for a
      // marketplace without a verified direct offer stay available, but are
      // collapsed so they do not compete with the direct purchase route.
      const moreLabel = `${localeText.moreSearch} (+${extraSearch.length})`;
      secondaryHtml = `<details class="w-full sm:w-auto" data-search-options="collapsed"><summary class="cursor-pointer select-none list-none inline-flex items-center min-h-[44px] px-1 text-2xs text-gray-400 hover:text-gray-200 font-semibold">🔍 ${escapeAttr(moreLabel)}</summary><div class="pt-1.5">${extraSearchHtml}</div></details>`;
    } else {
      secondaryHtml = extraSearchHtml;
    }
  }

  // Phase 118: extra verified buy options stay reachable as compact links.
  let alternativesHtml = '';
  if (alternativeOffers.length > 0) {
    const maxShown = 3;
    const shown = alternativeOffers.slice(0, maxShown);
    const rest = alternativeOffers.length - shown.length;
    const base = directOffers.length;
    const moreCopy = ctx.locale === 'de-DE'
      ? `+${rest} weitere Kaufoption${rest === 1 ? '' : 'en'}`
      : `+${rest} meer koopoptie${rest === 1 ? '' : 's'}`;
    alternativesHtml = `<div class="flex flex-wrap items-center ${alignClass} gap-1.5" data-offer-group="alternatives">${shown.map((o, idx) => renderSingleButton({ ...o, cta_label: o.alternative_label || o.cta_label }, ctx, 'alternative', base + idx + 1)).join('')}${rest > 0 ? `<a href="#waar-te-koop-heading" class="inline-flex items-center px-1.5 text-2xs text-orange-300 underline font-semibold min-h-[44px]">${escapeAttr(moreCopy)}</a>` : ''}</div>`;
  }

  return `<div class="flex flex-col ${itemsAlignClass} gap-1.5" data-multi-marketplace-buttons="true">${primaryHtml}${alternativesHtml}${secondaryHtml}</div>`;
}
