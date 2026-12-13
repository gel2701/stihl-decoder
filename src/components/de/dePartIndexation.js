/**
 * src/components/de/dePartIndexation.js
 *
 * Wave 8M (§3) — Single qualification gate for German individual part pages
 * (`/de/ersatzteil/<part_number>/`), shared by both `SitemapGenerator.js` and
 * `GermanPages.js` so `/de/sitemap.xml` and `<meta name="robots">` never drift.
 *
 * Reuses the vetted Dutch indexation allowlist (`isPartIndexable`) and adds
 * strict German quality checks:
 *  1. Exact OEM part number present in the canonical parts catalog.
 *  2. Proven fitment on at least one published German machine model.
 *  3. Valid German technical display name (not bare part number).
 *  4. Confirmed German direct buy offer (`ships_to_de === true`) in the
 *     adjudicated Amazon/eBay stores so visitors actually have a buy path.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { isPartIndexable, getAllIndexablePartsList } from '../../seo/PartIndexationRegistry.js';
import { PartCatalogResolver } from '../../parts/PartCatalogResolver.js';
import { PartNameNormalizer } from '../../parts/PartNameNormalizer.js';
import { PartNormalizer } from '../../parts/PartNormalizer.js';
import { getSafeModelSlug } from '../../publicationRules.js';
import { isDePublishedModel } from '../../i18n/dePublication.js';
import { getAffiliateDataDir, getEbayOfferStorePath } from '../../affiliate/AffiliateStoragePaths.js';
import { selectPublishableEbayOffer } from '../../affiliate/EbayAffiliateProvider.js';
import { EbayBrowseApiClient } from '../../affiliate/EbayBrowseApiClient.js';
import {
  COMMITTED_EBAY_CAMPAIGN_ID,
  evaluateMarketShipping,
  isAffiliateOutputEnabled,
  validateMarketAffiliateUrl
} from '../../affiliate/MarketContext.js';
import { VerifiedOfferRegistry } from '../../affiliate/VerifiedOfferRegistry.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..', '..');

let cachedStoreSignature = null;
let cachedDeDirectPartSet = new Set();

export function resetDePartIndexationCache() {
  cachedStoreSignature = null;
  cachedDeDirectPartSet = new Set();
}

function readJsonSafe(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Authoritative persistent store reader: when a persistent runtime store file
 * exists on disk, NEVER fall back to stale repository files — so retracted,
 * suspended, or non-DE offers in production cannot be resurrected by git copies.
 */
function readAuthoritativeAffiliateDoc(primaryPath, fallbackPath) {
  if (primaryPath && fs.existsSync(primaryPath)) {
    return { path: primaryPath, doc: readJsonSafe(primaryPath), authoritative: true };
  }
  if (fallbackPath && fallbackPath !== primaryPath && fs.existsSync(fallbackPath)) {
    return { path: fallbackPath, doc: readJsonSafe(fallbackPath), authoritative: false };
  }
  return { path: null, doc: null, authoritative: false };
}

function normalizePartKey(rawPartNumber) {
  return PartNormalizer.normalizePartNumber(rawPartNumber)
    || String(rawPartNumber || '').replace(/[^0-9A-Za-z]/g, '');
}

function resolveStoreSignature(paths, nowBucket) {
  const fileSig = paths.map((p) => {
    try {
      const st = fs.statSync(p);
      return `${p}:${st.size}:${Math.trunc(st.mtimeMs)}`;
    } catch {
      return `${p}:missing`;
    }
  }).join('|');
  const envSig = [
    process.env.AFFILIATE_ENABLED || '',
    process.env.EBAY_ENABLED || '',
    process.env.EBAY_AFFILIATE_ENABLED || '',
    process.env.EBAY_EPN_CAMPAIGN_ID || '',
    process.env.AMAZON_AFFILIATE_ENABLED || '',
    process.env.AMAZON_DIRECT_ASIN_ENABLED || '',
    process.env.AMAZON_ASSOCIATE_TAG_DE || '',
    String(nowBucket)
  ].join(':');
  return `${fileSig}##${envSig}`;
}

/**
 * Loads the set of normalized OEM part numbers with at least one confirmed
 * German direct offer that passes the exact same publication & resolver gates
 * as `resolveGermanOffers`, `VerifiedOfferRegistry`, and `databaseMonitor`.
 *
 * Uses file mtime/size + config memoization (unless custom path overrides are
 * passed) and strictly prefers existing persistent store files over stale
 * repository fallbacks.
 *
 * @param {Object} [options]
 * @returns {Set<string>}
 */
export function getConfirmedDeDirectPartNumbers(options = {}) {
  if (!isAffiliateOutputEnabled()) {
    return new Set();
  }

  const hasCustomOverrides = Boolean(
    options.ebayStorePath || options.repoEbayPath || options.amazonStorePath
    || options.repoAmazonPath || options.apiClient || options.campaignId || options.now != null
  );

  const ebayPath = options.ebayStorePath || getEbayOfferStorePath();
  const amazonPath = options.amazonStorePath || path.join(getAffiliateDataDir(), 'verified_amazon_registry.json');
  const repoEbayFallback = options.repoEbayPath || path.join(ROOT_DIR, 'data', 'affiliate', 'ebay_offers.json');
  const repoAmazonFallback = options.repoAmazonPath || path.join(ROOT_DIR, 'data', 'affiliate', 'verified_amazon_registry.json');
  const nowMs = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
  // Bucket by hour so 30-day German evidence expiry re-evaluates automatically.
  const nowBucket = Math.floor(nowMs / (60 * 60 * 1000));

  const paths = [...new Set([ebayPath, repoEbayFallback, amazonPath, repoAmazonFallback])];
  const sig = resolveStoreSignature(paths, nowBucket);
  if (!hasCustomOverrides && cachedStoreSignature === sig) {
    return cachedDeDirectPartSet;
  }

  const deParts = new Set();

  // 1. eBay DE direct offers — exact publication gate parity with EbayAffiliateProvider & GermanLayout
  const ebayAllowed = process.env.EBAY_ENABLED !== 'false'
    && process.env.EBAY_AFFILIATE_ENABLED !== 'false';
  if (ebayAllowed) {
    const { doc: ebayDoc } = readAuthoritativeAffiliateDoc(ebayPath, repoEbayFallback);
    const ebayOffers = Array.isArray(ebayDoc?.offers) ? ebayDoc.offers : [];
    const apiClient = options.apiClient || new EbayBrowseApiClient({
      epnCampaignId: options.campaignId || process.env.EBAY_EPN_CAMPAIGN_ID || COMMITTED_EBAY_CAMPAIGN_ID
    });
    for (const offer of ebayOffers) {
      if (!offer || typeof offer !== 'object') continue;
      if (offer.is_direct === false) continue;
      const pn = normalizePartKey(offer.part_number);
      if (!pn) continue;
      const publishable = selectPublishableEbayOffer(offer, pn, { market: 'DE', apiClient });
      if (!publishable) continue;
      if (!evaluateMarketShipping(offer, 'DE', nowMs).confirmed) continue;
      if (!validateMarketAffiliateUrl(publishable.url, 'DE').valid) continue;
      deParts.add(pn);
    }
  }

  // 2. Amazon DE direct offers — exact VerifiedOfferRegistry Two-Gate, freshness & market gate parity
  const amazonEnabled = process.env.AMAZON_AFFILIATE_ENABLED !== 'false'
    && process.env.AMAZON_AFFILIATE_ENABLED !== '0';
  if (amazonEnabled) {
    const { doc: amazonDoc } = readAuthoritativeAffiliateDoc(amazonPath, repoAmazonFallback);
    const amazonOffers = Array.isArray(amazonDoc?.offers) ? amazonDoc.offers : [];
    if (amazonOffers.length > 0) {
      const registry = new VerifiedOfferRegistry({
        productionActivationAllowed: process.env.AMAZON_DIRECT_ASIN_ENABLED !== 'false'
      });
      registry.importRegistry({ offers: amazonOffers });
      const candidateParts = new Set();
      for (const offer of amazonOffers) {
        if (!offer || offer.status !== 'ACTIVE') continue;
        const pn = normalizePartKey(offer.part_number);
        if (pn) candidateParts.add(pn);
      }
      for (const pn of candidateParts) {
        const activeForDe = registry.getActiveOffersForMarket(pn, 'DE') || [];
        const hasValidDeUrl = activeForDe.some((offer) => {
          const tag = offer.affiliate_tag || process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21';
          const candidateUrl = offer.affiliate_url || (offer.asin ? `https://amazon.de/dp/${offer.asin}?tag=${encodeURIComponent(tag)}` : '');
          return Boolean(candidateUrl && validateMarketAffiliateUrl(candidateUrl, 'DE').valid);
        });
        if (hasValidDeUrl) deParts.add(pn);
      }
    }
  }

  if (!hasCustomOverrides) {
    cachedStoreSignature = sig;
    cachedDeDirectPartSet = deParts;
  }
  return deParts;
}

export function buildPublishedDeModelKeySet(database = {}) {
  const keys = new Set();
  const models = Array.isArray(database?.models) ? database.models : [];
  for (const model of models) {
    if (!isDePublishedModel(model)) continue;
    for (const raw of [getSafeModelSlug(model), model.slug, model.model_id, model.model_name]) {
      const k = String(raw || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
      if (k) keys.add(k);
    }
  }
  return keys;
}

export function hasPublishedDeCompatibleModel(resolvedPart, publishedModelKeys) {
  const compat = Array.isArray(resolvedPart?.compatible_models) ? resolvedPart.compatible_models : [];
  for (const entry of compat) {
    for (const raw of [entry?.slug, entry?.model_slug, entry?.model_id, entry?.model_name]) {
      const k = String(raw || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
      if (k && publishedModelKeys.has(k)) return true;
    }
  }
  return false;
}

export function hasValidGermanTechnicalPartName(resolvedPart, normalizedPartNumber) {
  const candidate = resolvedPart?.part_name_de
    || PartNameNormalizer.normalizeGermanDisplayName(
      resolvedPart?.part_name_raw || resolvedPart?.part_name || resolvedPart?.part_name_normalized || '',
      resolvedPart?.part_number || normalizedPartNumber
    );
  const clean = String(candidate || '').trim();
  if (!clean || clean.length < 3) return false;
  const digitsOnly = clean.replace(/[^0-9]/g, '');
  if (digitsOnly && digitsOnly === String(normalizedPartNumber || '').replace(/[^0-9]/g, '')) {
    return false;
  }
  return true;
}

/**
 * Determines whether `/de/ersatzteil/<partNumber>/` meets all quality &
 * commercial gates for German Google indexation.
 *
 * @param {string} rawPartNumber
 * @param {Object} [database]
 * @param {{ deDirectParts?: Set<string>, publishedModelKeys?: Set<string> }} [context]
 * @returns {boolean}
 */
export function isDePartQualifiedForIndexation(rawPartNumber, database = {}, context = {}) {
  const normalized = String(rawPartNumber || '').replace(/[^0-9A-Za-z]/g, '');
  if (!normalized || !isPartIndexable(normalized)) return false;

  const deDirectParts = context.deDirectParts || getConfirmedDeDirectPartNumbers();
  if (!deDirectParts.has(normalized)) return false;

  const resolved = PartCatalogResolver.resolvePartNumber(normalized, database);
  if (!resolved) return false;

  if (!hasValidGermanTechnicalPartName(resolved, normalized)) return false;

  const publishedModelKeys = context.publishedModelKeys || buildPublishedDeModelKeySet(database);
  return hasPublishedDeCompatibleModel(resolved, publishedModelKeys);
}

/**
 * Returns the deduplicated, sorted list of normalized part numbers whose
 * `/de/ersatzteil/<pn>/` page qualifies for `/de/sitemap.xml`.
 *
 * @param {Object} [database]
 * @returns {string[]}
 */
export function getDeIndexablePartNumbers(database = {}) {
  const allowlist = getAllIndexablePartsList();
  if (!allowlist.length) return [];

  const deDirectParts = getConfirmedDeDirectPartNumbers();
  const publishedModelKeys = buildPublishedDeModelKeySet(database);
  if (publishedModelKeys.size === 0 || deDirectParts.size === 0) return [];

  const seen = new Set();
  const qualified = [];
  for (const entry of allowlist) {
    const pn = String(entry?.part_number || '').replace(/[^0-9A-Za-z]/g, '');
    if (!pn || seen.has(pn)) continue;
    seen.add(pn);
    if (isDePartQualifiedForIndexation(pn, database, { deDirectParts, publishedModelKeys })) {
      qualified.push(pn);
    }
  }
  return qualified;
}
