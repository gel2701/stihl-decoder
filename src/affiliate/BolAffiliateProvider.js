/**
 * src/affiliate/BolAffiliateProvider.js
 *
 * Central Bol.com affiliate linkbuilder, URL validator, and ACTIVE offer provider.
 *
 * Reuses the same architectural contract as AmazonAffiliateProvider and
 * EbayAffiliateProvider:
 *  - Official Bol Sitebar text-link format:
 *    https://partner.bol.com/click/click?p=2&t=url&s=<SITE_ID>&f=TXL&url=<encoded>&name=<optional>&subid=<optional>
 *  - Strict protocol & hostname validation before accepting any destination.
 *  - Product URL and affiliate URL stored separately.
 *  - NL-only publication in this phase (never activates DE offers).
 *  - Fail-closed: only verified ACTIVE offers with NL orderability proof are
 *    returned; never fabricates prices, stock, or tracking confirmation.
 */

import { PartNormalizer } from '../parts/PartNormalizer.js';
import { getBolOfferStorePath } from './AffiliateStoragePaths.js';
import { loadBolOfferStore } from './BolOfferStore.js';
import { checkHistoricalMismatch } from './HistoricalMismatches.js';
import { validateGtin } from './GtinValidator.js';

export const DEFAULT_BOL_SITE_ID = '1573864';
export const BOL_TRACKING_FORMAT = 'TXL';
export const BOL_CLICK_ENDPOINT = 'https://partner.bol.com/click/click';
export const BOL_MARKETPLACE = 'bol.com';
export const BOL_ALLOWED_PRODUCT_HOSTS = new Set(['www.bol.com', 'bol.com']);

const BOL_PRODUCT_PATH_RE = /^\/nl\/(?:nl\/)?p\/(?:[^/]+\/)?(\d{10,20})\/?$/;

export function getBolSiteId(env = process.env) {
  const raw = typeof env?.BOL_AFFILIATE_SITE_ID === 'string' ? env.BOL_AFFILIATE_SITE_ID.trim() : '';
  return /^\d+$/.test(raw) ? raw : DEFAULT_BOL_SITE_ID;
}

export function extractBolProductId(rawUrl) {
  const validation = validateBolProductUrl(rawUrl);
  return validation.valid ? validation.bolProductId : null;
}

/**
 * Validates a public Bol.com product URL.
 * Rejects non-HTTPS, credentials, ports, non-Bol hosts, and non-product paths.
 *
 * @param {string} rawUrl
 * @returns {{ valid: boolean, reason: string|null, productUrl: string|null, bolProductId: string|null }}
 */
export function validateBolProductUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { valid: false, reason: 'EMPTY_URL', productUrl: null, bolProductId: null };
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { valid: false, reason: 'INVALID_URL', productUrl: null, bolProductId: null };
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
    return { valid: false, reason: 'UNSAFE_URL_SCHEME_OR_AUTHORITY', productUrl: null, bolProductId: null };
  }
  const host = parsed.hostname.toLowerCase();
  if (!BOL_ALLOWED_PRODUCT_HOSTS.has(host)) {
    return { valid: false, reason: 'INVALID_BOL_HOST', productUrl: null, bolProductId: null };
  }
  const match = BOL_PRODUCT_PATH_RE.exec(parsed.pathname);
  if (!match) {
    return { valid: false, reason: 'INVALID_BOL_PRODUCT_PATH', productUrl: null, bolProductId: null };
  }
  const bolProductId = match[1];
  const canonical = new URL(`https://www.bol.com${parsed.pathname.endsWith('/') ? parsed.pathname : `${parsed.pathname}/`}`);
  return {
    valid: true,
    reason: null,
    productUrl: canonical.toString(),
    bolProductId
  };
}

/**
 * Builds an official Bol.com Sitebar text-link tracking URL (`f=TXL`).
 *
 * @param {Object} params
 * @param {string} params.productUrl
 * @param {string} [params.siteId]
 * @param {string} [params.format='TXL']
 * @param {string} [params.name]
 * @param {string} [params.subid]
 * @returns {string}
 */
export function buildBolAffiliateUrl({
  productUrl,
  siteId = getBolSiteId(),
  format = BOL_TRACKING_FORMAT,
  name = '',
  subid = ''
} = {}) {
  const checked = validateBolProductUrl(productUrl);
  if (!checked.valid) {
    throw new Error(`Invalid Bol product URL (${checked.reason}): ${productUrl}`);
  }
  const cleanSiteId = String(siteId || '').trim();
  if (!/^\d+$/.test(cleanSiteId)) {
    throw new Error(`Invalid Bol site ID: ${siteId}`);
  }
  const cleanFormat = String(format || BOL_TRACKING_FORMAT).trim().toUpperCase();
  if (cleanFormat !== 'TXL') {
    throw new Error(`Unsupported Bol link format: ${format}`);
  }
  const url = new URL(BOL_CLICK_ENDPOINT);
  url.searchParams.set('p', '2');
  url.searchParams.set('t', 'url');
  url.searchParams.set('s', cleanSiteId);
  url.searchParams.set('f', cleanFormat);
  url.searchParams.set('url', checked.productUrl);
  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (cleanName) url.searchParams.set('name', cleanName);
  const cleanSubId = typeof subid === 'string' ? subid.trim() : '';
  if (cleanSubId) url.searchParams.set('subid', cleanSubId.slice(0, 100));
  return url.toString();
}

/**
 * Validates an official Bol.com affiliate tracking URL.
 *
 * @param {string} rawUrl
 * @param {string} [expectedSiteId]
 * @returns {{ valid: boolean, reason: string|null, url: string|null, productUrl: string|null, bolProductId: string|null, siteId: string|null }}
 */
export function validateBolAffiliateUrl(rawUrl, expectedSiteId = getBolSiteId()) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { valid: false, reason: 'EMPTY_AFFILIATE_URL', url: null, productUrl: null, bolProductId: null, siteId: null };
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { valid: false, reason: 'INVALID_AFFILIATE_URL', url: null, productUrl: null, bolProductId: null, siteId: null };
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
    return { valid: false, reason: 'UNSAFE_AFFILIATE_URL', url: null, productUrl: null, bolProductId: null, siteId: null };
  }
  if (parsed.hostname.toLowerCase() !== 'partner.bol.com' || parsed.pathname !== '/click/click') {
    return { valid: false, reason: 'INVALID_BOL_TRACKING_HOST', url: null, productUrl: null, bolProductId: null, siteId: null };
  }
  const p = parsed.searchParams.get('p');
  const t = parsed.searchParams.get('t');
  const s = parsed.searchParams.get('s');
  const f = parsed.searchParams.get('f');
  const dest = parsed.searchParams.get('url');
  if (p !== '2' || t !== 'url' || f !== BOL_TRACKING_FORMAT) {
    return { valid: false, reason: 'INVALID_BOL_TRACKING_PARAMS', url: null, productUrl: null, bolProductId: null, siteId: s || null };
  }
  if (!s || (expectedSiteId && s !== String(expectedSiteId))) {
    return { valid: false, reason: 'BOL_SITE_ID_MISMATCH', url: null, productUrl: null, bolProductId: null, siteId: s || null };
  }
  const destCheck = validateBolProductUrl(dest || '');
  if (!destCheck.valid) {
    return { valid: false, reason: `DESTINATION_${destCheck.reason}`, url: null, productUrl: null, bolProductId: null, siteId: s };
  }
  return {
    valid: true,
    reason: null,
    url: parsed.toString(),
    productUrl: destCheck.productUrl,
    bolProductId: destCheck.bolProductId,
    siteId: s
  };
}

export class BolAffiliateProvider {
  constructor(options = {}) {
    this.siteId = options.siteId || getBolSiteId();
    this.storePath = options.storePath || getBolOfferStorePath();
    this._storeCache = null;
    this._storeMtimeMs = null;
  }

  getName() {
    return 'bol';
  }

  isEnabled() {
    return process.env.BOL_AFFILIATE_ENABLED !== 'false'
      && process.env.BOL_AFFILIATE_ENABLED !== '0'
      && process.env.AFFILIATE_ENABLED !== 'false'
      && process.env.AFFILIATE_ENABLED !== '0';
  }

  getOffers(params = {}) {
    const partNumber = params.canonicalPartNumber || params.partNumber;
    const market = params.market || 'NL';
    return this.getActiveOffersForPart(partNumber, { market });
  }

  loadStore() {
    const store = loadBolOfferStore(this.storePath);
    if (this._indexedStoreRef !== store) {
      this._buildIndexes(store);
    }
    return store;
  }

  _buildIndexes(store) {
    const partIndex = new Map();
    const partSeenIds = new Map();
    const modelIndex = new Map();
    const modelSeenIds = new Map();

    for (const offer of (store?.offers || [])) {
      if (!offer || offer.status !== 'ACTIVE') continue;
      if (String(offer.market || 'NL').toUpperCase() !== 'NL') continue;
      if (offer.ships_to_nl !== true) continue;

      const prodCheck = validateBolProductUrl(offer.product_url);
      if (!prodCheck.valid) continue;
      const affCheck = validateBolAffiliateUrl(offer.affiliate_url, this.siteId);
      if (!affCheck.valid) continue;
      if (affCheck.bolProductId !== prodCheck.bolProductId) continue;

      const normalizedOffer = {
        ...offer,
        provider: 'bol',
        marketplace: BOL_MARKETPLACE,
        bol_product_id: prodCheck.bolProductId,
        product_url: prodCheck.productUrl,
        affiliate_url: affCheck.url,
        url: affCheck.url,
        is_direct: true,
        is_verified: true,
        offer_type: 'DIRECT_BOL_ITEM'
      };

      if (offer.oem_equivalent_proven !== false) {
        const offerPart = PartNormalizer.normalizePartNumber(offer.part_number);
        if (offerPart) {
          let validForPart = true;
          if (offer.gtin && !validateGtin(String(offer.gtin)).valid) validForPart = false;
          if (validForPart) {
            const mismatch = checkHistoricalMismatch({
              partNumber: offerPart,
              title: offer.title || offer.product_title || '',
              brand: offer.brand || '',
              gtin: offer.gtin || ''
            });
            if (mismatch && mismatch.mismatch) validForPart = false;
          }
          if (validForPart) {
            let seen = partSeenIds.get(offerPart);
            if (!seen) {
              seen = new Set();
              partSeenIds.set(offerPart, seen);
            }
            if (!seen.has(prodCheck.bolProductId)) {
              seen.add(prodCheck.bolProductId);
              let list = partIndex.get(offerPart);
              if (!list) {
                list = [];
                partIndex.set(offerPart, list);
              }
              list.push(normalizedOffer);
            }
          }
        }
      }

      const models = Array.isArray(offer.mentioned_models) ? offer.mentioned_models : [];
      for (const m of models) {
        const normModel = String(m || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (!normModel) continue;
        let seen = modelSeenIds.get(normModel);
        if (!seen) {
          seen = new Set();
          modelSeenIds.set(normModel, seen);
        }
        if (seen.has(prodCheck.bolProductId)) continue;
        seen.add(prodCheck.bolProductId);
        let list = modelIndex.get(normModel);
        if (!list) {
          list = [];
          modelIndex.set(normModel, list);
        }
        list.push(normalizedOffer);
      }
    }

    this._partOffersCache = partIndex;
    this._modelOffersCache = modelIndex;
    this._indexedStoreRef = store;
  }

  getActiveOffersForPart(partNumber, { market = 'NL' } = {}) {
    if (!this.isEnabled()) return [];
    if (String(market || 'NL').toUpperCase() !== 'NL') return [];
    const norm = PartNormalizer.normalizePartNumber(partNumber);
    if (!norm) return [];

    this.loadStore();
    return [...(this._partOffersCache?.get(norm) || [])];
  }

  getActiveOffersForModel(modelName, { productType = '', market = 'NL' } = {}) {
    if (!this.isEnabled()) return [];
    if (String(market || 'NL').toUpperCase() !== 'NL') return [];
    const normModel = String(modelName || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!normModel) return [];
    const normType = String(productType || '').trim().toLowerCase();

    this.loadStore();
    const list = this._modelOffersCache?.get(normModel) || [];
    if (!normType) return [...list];
    return list.filter((offer) => String(offer.product_type || '').trim().toLowerCase() === normType);
  }
}

export const defaultBolAffiliateProvider = new BolAffiliateProvider();
