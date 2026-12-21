/**
 * src/affiliate/EbayAffiliateProvider.js
 *
 * Phase 80 — Public eBay provider.
 *
 * Reads canonical, already-adjudicated offers (decision ACCEPT / status ACTIVE,
 * product identity via OfferEvidenceMatcher, NL shipping via EbayShippingEvidence).
 * It never re-runs a weaker match against stored ACTIVE evidence: a record that
 * passed the full pipeline is publishable as-is.
 *
 * Legacy cached records without a stored decision keep the historical strict
 * checks (exact part number in title + NL shipping + campaign-bound URL).
 */

import { AffiliateProvider } from './AffiliateProvider.js';
import { extractTargetedSearchKeywords } from './AmazonAffiliateProvider.js';
import { EbayBrowseApiClient } from './EbayBrowseApiClient.js';
import { PartNormalizer } from '../parts/PartNormalizer.js';
import { MATCH_TYPES } from './OfferEvidenceMatcher.js';
import { SHIPPING_STATUS } from './EbayShippingEvidence.js';
import { loadEbayCachedOffers, validateEbayAffiliateUrl } from './EbayOfferStore.js';
import { getEbayOfferStorePath } from './AffiliateStoragePaths.js';
import { validateMarketAffiliateUrl } from './MarketContext.js';
import { directOfferCtaLabel } from './OfferCtaCopy.js';

const partInTitle = (title, part) => new RegExp(`(^|\\D)${part.slice(0, 4)}[\\s-]*${part.slice(4, 7)}[\\s-]*${part.slice(7)}(?!\\d)`).test(title);

const PUBLISHABLE_MATCH_TYPES = new Set([
  MATCH_TYPES.EXACT_MPN,
  MATCH_TYPES.EXACT_PART_NUMBER_WITH_CORROBORATION,
  MATCH_TYPES.VERIFIED_REPLACEMENT
]);

// The publication gate performs no network call; it only rebuilds the
// campaign-bound URL from the stored evidence. The client is cached per affiliate
// configuration so a test that sets its own environment still gets the right one.
let publicationClientCache = null;

function getPublicationApiClient(explicit) {
  if (explicit) return explicit;
  const key = [
    process.env.EBAY_EPN_CAMPAIGN_ID || '',
    process.env.EBAY_CLIENT_ID || '',
    process.env.EBAY_CLIENT_SECRET || ''
  ].join('|');
  if (!publicationClientCache || publicationClientCache.key !== key) {
    publicationClientCache = { key, client: new EbayBrowseApiClient() };
  }
  return publicationClientCache.client;
}

/**
 * The single publication gate for a stored eBay offer. Used by the provider that
 * serves the pages AND by the coverage measurement, so both report the same
 * number.
 *
 * @param {Object} item        stored offer record
 * @param {string} part        canonical 11-digit part number
 * @param {Object} [options]
 * @param {string} [options.partName]
 * @param {'NL'|'DE'|null} [options.market=null] optional market filter; selects the market-bound URL and delivery proof
 * @returns {Object|null} publishable public offer, or null when it may not be shown
 */
export function selectPublishableEbayOffer(item, part, options = {}) {
  const apiClient = getPublicationApiClient(options.apiClient);
  if (!item || typeof item.item_id !== 'string' || !item.item_id) return null;
  if (typeof item.title !== 'string' || !item.title) return null;
  const marketplaceId = String(item.marketplaceId || item.marketplace_id || item.marketplace || '').toUpperCase();
  if (!['EBAY_NL', 'EBAY_DE'].includes(marketplaceId)) return null;

  // Shipping: stored confirmation per country, never inferred across borders.
  const shippingStatus = item.shipping_status || (item.ships_to_nl === true ? SHIPPING_STATUS.CONFIRMED : null);
  const confirmedToNl = item.ships_to_nl !== false && shippingStatus === SHIPPING_STATUS.CONFIRMED;
  const confirmedToDe = item.ships_to_de === true
    && String(item.shipping_status_de || '') === 'SHIPS_TO_DE_CONFIRMED';

  const market = options.market ? String(options.market).toUpperCase() : null;
  if (market === 'NL' && !confirmedToNl) return null;
  if (market === 'DE' && !confirmedToDe) return null;
  if (!confirmedToNl && !confirmedToDe) return null;
  // A caller without an explicit market renders the default Dutch context.
  // An offer that is only proven for Germany must never become a direct NL
  // buy option just because the opposite country's proof is present.
  if (!market && !confirmedToNl) return null;

  // A stored REVIEW / NEEDS_EVIDENCE record must never be published.
  if (item.decision && item.decision !== 'ACCEPT') return null;
  if (item.status && item.status !== 'ACTIVE') return null;
  if (item.match_type && !PUBLISHABLE_MATCH_TYPES.has(item.match_type)) return null;

  const rawBaseUrl = 'itemAffiliateWebUrl' in item ? item.itemAffiliateWebUrl : item.affiliate_url;
  const baseUrl = apiClient.buildAffiliateUrl(rawBaseUrl);
  if (!baseUrl || (item.affiliate_url && item.affiliate_url !== baseUrl)) return null;

  let resolvedMarketplaceId = marketplaceId;
  let url = baseUrl;
  if (market === 'DE') {
    const deCandidate = item.affiliate_url_de || (marketplaceId === 'EBAY_DE' ? baseUrl : '');
    const checkedDe = apiClient.buildAffiliateUrl(deCandidate);
    if (!checkedDe || !validateMarketAffiliateUrl(checkedDe, 'DE').valid) return null;
    url = checkedDe;
    resolvedMarketplaceId = 'EBAY_DE';
  } else if (market === 'NL') {
    const nlCandidate = item.affiliate_url_nl || baseUrl;
    const checkedNl = apiClient.buildAffiliateUrl(nlCandidate);
    if (!checkedNl) return null;
    url = checkedNl;
    if (item.affiliate_url_nl && validateMarketAffiliateUrl(checkedNl, 'NL').valid) {
      resolvedMarketplaceId = 'EBAY_NL';
    }
  }

  const itemPart = PartNormalizer.normalizePartNumber(item.part_number);
  const replacements = Array.isArray(item.verified_replacements) ? item.verified_replacements : [];
  const replacementMatch = replacements.some(replacement => replacement?.verified === true
    && PartNormalizer.normalizePartNumber(replacement.part_number) === part
    && itemPart === PartNormalizer.normalizePartNumber(replacement.replacement_part_number));
  if (itemPart !== part && !replacementMatch) return null;

  const adjudicated = Boolean(item.decision || item.match_type);
  if (!adjudicated) {
    // Legacy record: repeat the historical title/name checks.
    if (!itemPart || !partInTitle(item.title, itemPart)) return null;
    const nameTokens = String(options.partName || '').toLowerCase().match(/[a-z]{4,}/g) || [];
    if (nameTokens.length && !nameTokens.some(token => item.title.toLowerCase().includes(token))) return null;
  }

  const displayMarketplace = resolvedMarketplaceId === 'EBAY_NL' ? 'ebay.nl' : 'ebay.de';
  return {
    provider: 'ebay',
    marketplace: displayMarketplace,
    marketplace_id: resolvedMarketplaceId,
    seller_name: item.seller_name || '',
    brand: /^(?:stihl|oem)$/i.test(item.brand || '') ? '' : (item.brand || ''),
    item_id: item.item_id,
    part_number: part,
    title: item.title,
    mpn: item.mpn || '',
    gtin: item.gtin || null,
    item_price: item.item_price ?? item.price ?? null,
    price: item.item_price ?? item.price ?? null,
    shipping_cost_nl: item.shipping_cost_nl ?? null,
    shipping_cost_de: item.shipping_cost_de ?? null,
    currency: item.currency || 'EUR',
    ships_to_nl: confirmedToNl,
    shipping_status: confirmedToNl ? SHIPPING_STATUS.CONFIRMED : 'SHIPPING_UNKNOWN',
    shipping_evidence: item.shipping_evidence || null,
    last_shipping_verified_nl: item.last_shipping_verified_nl || null,
    affiliate_url_nl: item.affiliate_url_nl || (marketplaceId === 'EBAY_NL' ? baseUrl : null),
    ships_to_de: confirmedToDe,
    shipping_status_de: item.shipping_status_de || null,
    shipping_evidence_de: item.shipping_evidence_de || null,
    last_shipping_verified_de: item.last_shipping_verified_de || null,
    affiliate_url_de: item.affiliate_url_de || (marketplaceId === 'EBAY_DE' && validateMarketAffiliateUrl(baseUrl, 'DE').valid ? baseUrl : null),
    url,
    item_url: url,
    affiliate_url: url,
    link_type: 'DIRECT_EBAY_ITEM',
    tier: 'DIRECT_VERIFIED',
    match_type: item.match_type || null,
    match_basis: item.match_basis || null,
    decision: 'ACCEPT',
    offer_status: 'ACTIVE',
    product_verified: true,
    is_verified: true,
    confidence: 'HIGH',
    checked_at: item.checked_at || item.updated_at || null,
    label: directOfferCtaLabel({ provider: 'ebay' }, 'nl-NL'),
    badge_label: 'Geverifieerd eBay-aanbod',
    cta_aria_label: `Bekijk onderdeel op eBay – STIHL onderdeel ${PartNormalizer.formatPartNumber(part)}`,
    description: market === 'DE'
      ? 'Direkter Link zum eBay-Angebot. Der Versand nach Deutschland ist bestätigt; prüfen Sie Teilenummer und Modellausführung vor dem Kauf.'
      : 'Directe link naar de eBay-aanbieding. Verzending naar Nederland is bevestigd; controleer onderdeelnummer en machine-uitvoering vóór aankoop.',
    rel: 'sponsored nofollow noopener',
    target: '_blank',
    placement: 'verified_product_card_ebay'
  };
}

export class EbayAffiliateProvider extends AffiliateProvider {
  constructor(options = {}) {
    super('ebay');
    this.apiClient = options.apiClient || new EbayBrowseApiClient();
    this.cachedOffers = options.cachedOffers || new Map();
  }

  isEnabled() {
    return process.env.EBAY_ENABLED === 'true' &&
      process.env.EBAY_AFFILIATE_ENABLED !== 'false' &&
      process.env.EBAY_EPN_CAMPAIGN_ID === '5339245312' &&
      Boolean(process.env.EBAY_CLIENT_ID?.trim() && process.env.EBAY_CLIENT_SECRET?.trim());
  }

  isSearchAffiliateEnabled() {
    return process.env.EBAY_ENABLED === 'true' &&
      process.env.EBAY_AFFILIATE_ENABLED !== 'false' &&
      process.env.EBAY_EPN_CAMPAIGN_ID === '5339245312';
  }

  buildSearchOffer(params = {}) {
    if (!this.isSearchAffiliateEnabled()) return null;
    const part = PartNormalizer.normalizePartNumber(params.canonicalPartNumber || params.partNumber);
    if (!part) return null;

    const formattedPart = PartNormalizer.formatPartNumber(part);
    const keywords = extractTargetedSearchKeywords(params.partName);
    const query = keywords ? `STIHL ${formattedPart} ${keywords}` : `STIHL ${formattedPart}`;

    const url = new URL('https://www.ebay.nl/sch/i.html');
    url.searchParams.set('_nkw', query);
    url.searchParams.set('mkevt', '1');
    url.searchParams.set('mkcid', '1');
    url.searchParams.set('mkrid', '1346-53482-19255-0');
    url.searchParams.set('campid', String(process.env.EBAY_EPN_CAMPAIGN_ID));
    url.searchParams.set('toolid', '10049');

    const finalUrl = url.toString();
    const validation = validateEbayAffiliateUrl(finalUrl, process.env.EBAY_EPN_CAMPAIGN_ID);
    if (!validation.valid) return null;

    return {
      provider: 'ebay',
      marketplace: 'ebay.nl',
      marketplace_id: 'EBAY_NL',
      part_number: part,
      asin: null,
      item_id: null,
      url: finalUrl,
      affiliate_url: finalUrl,
      link_type: 'SEARCH_FALLBACK',
      tier: 'TARGETED_SEARCH',
      match_type: 'SEARCH_LINK',
      offer_type: 'SEARCH_LINK',
      is_direct: false,
      is_verified: false,
      product_verified: false,
      confidence: 'SEARCH_FALLBACK',
      label: 'Zoek op eBay.nl',
      badge_label: 'eBay-zoekopdracht',
      cta_aria_label: `Zoek STIHL onderdeel ${formattedPart} op eBay.nl`,
      description: `Zoek op eBay.nl naar STIHL onderdeel ${formattedPart}. De beschikbaarheid en exacte overeenkomst zijn niet vooraf bevestigd.`,
      rel: 'sponsored nofollow noopener',
      target: '_blank'
    };
  }

  setCachedOffers(map) {
    if (map instanceof Map) this.cachedOffers = map;
  }

  /**
   * Loads the canonical offer store written by the activation pipeline.
   * @param {string} [filePath]
   * @returns {Map<string, Array<Object>>}
   */
  loadFromStore(filePath = getEbayOfferStorePath()) {
    const map = loadEbayCachedOffers(filePath);
    this.cachedOffers = map;
    return map;
  }

  getOffers(params = {}) {
    if (!this.isEnabled()) return [];
    const part = PartNormalizer.normalizePartNumber(params.canonicalPartNumber || params.partNumber);
    if (!part) return [];
    const entries = this.cachedOffers.get(part);
    const seen = new Set();
    const offers = [];
    const market = params.market ? String(params.market).toUpperCase() : null;
    for (const item of (Array.isArray(entries) ? entries : [entries])) {
      const offer = selectPublishableEbayOffer(item, part, {
        partName: params.partName,
        market,
        apiClient: this.apiClient
      });
      if (!offer) continue;
      const key = `${offer.marketplace_id}:${offer.item_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      offers.push(offer);
    }
    return offers;
  }


  async searchLiveOffers(params = {}) {
    if (!this.isEnabled()) return [];
    const part = PartNormalizer.normalizePartNumber(params.partNumber);
    if (!part) return [];
    const result = await this.apiClient.searchItems({ partNumber: part });
    return result.success && Array.isArray(result.items) ? result.items.filter(item => item.ships_to_nl === true) : [];
  }
}
