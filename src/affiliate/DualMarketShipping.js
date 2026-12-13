/**
 * src/affiliate/DualMarketShipping.js
 *
 * Dual Market Affiliate Policy (NL + DE)
 *
 * Centralizes per-country delivery verification, shipping cost extraction,
 * evidence/timestamp isolation, cross-market offer projection, and
 * quota-efficient expansion planning for both the Dutch (1017AB) and
 * German (10115) markets.
 *
 * Invariants:
 *  - NL delivery confirmation (`ships_to_nl`) NEVER counts as DE confirmation
 *    (`ships_to_de`), and DE confirmation NEVER counts as NL confirmation.
 *  - Each country stores its own status, shipping cost, evidence object,
 *    verification timestamp, destination context (country + zip), and valid
 *    marketplace affiliate URL.
 *  - Proven product identity (`ACCEPT`, `EXACT_MPN`, `EXACT_PART_NUMBER_WITH_CORROBORATION`,
 *    `VERIFIED_REPLACEMENT`) is reused directly across NL and DE without
 *    re-running identity verification.
 */

import { PartNormalizer } from '../parts/PartNormalizer.js';
import {
  MARKETS,
  evaluateMarketShipping,
  validateMarketAffiliateUrl,
  getEbayCampaignId
} from './MarketContext.js';
import {
  DE_SHIPPING_STATUS,
  isDeEvidenceFresh,
  isGermanAffiliateUrl
} from './DeMarketActivation.js';
import {
  SHIPPING_STATUS,
  collectShippingDestinations
} from './EbayShippingEvidence.js';
import { loadKeywordBaseline, parseModelName } from '../seo/KeywordIntelligence.js';

export const NL_POSTCODE = '1017AB';
export const DE_POSTCODE = '10115';

export const REFERENCE_ZIPS = Object.freeze({
  NL: NL_POSTCODE,
  DE: DE_POSTCODE
});

const INTERNATIONAL_SERVICE_RE = /(?:international|worldwide|europa|europe|eu\b|global|cross[- ]?border)/i;

/**
 * Extracts shipping cost and explicit destination metadata for a specific target
 * country from eBay Browse `shippingOptions` without guessing delivery eligibility.
 *
 * @param {Array<Object>} shippingOptions
 * @param {'NL'|'DE'} countryCode
 * @returns {{ cost: number|null, destinations: string[], hasInternationalHint: boolean, explicitlyExcluded: boolean }}
 */
export function extractShippingCostForCountry(shippingOptions, countryCode) {
  const target = String(countryCode || 'NL').toUpperCase();
  const options = Array.isArray(shippingOptions) ? shippingOptions : [];
  const logistics = collectShippingDestinations(options);
  let explicitlyExcluded = false;
  let bestCost = Number.isFinite(Number(logistics.costs?.[target])) ? Number(logistics.costs[target]) : null;
  let hasInternationalHint = false;

  for (const option of options) {
    if (!option || typeof option !== 'object') continue;
    const rawService = `${option.shippingServiceCode || ''} ${option.shippingCarrierCode || ''} ${option.type || ''}`;
    if (INTERNATIONAL_SERVICE_RE.test(rawService)) hasInternationalHint = true;

    const regionExcluded = Array.isArray(option.shipToLocations?.regionExcluded)
      ? option.shipToLocations.regionExcluded.map(r => String(r?.regionName || '').toUpperCase())
      : [];
    if (regionExcluded.includes(target)) explicitlyExcluded = true;

    const regionIncluded = Array.isArray(option.shipToLocations?.regionIncluded)
      ? option.shipToLocations.regionIncluded.map(r => String(r?.regionName || '').toUpperCase())
      : [];
    if (regionIncluded.some(r => INTERNATIONAL_SERVICE_RE.test(r) || r === target)) {
      hasInternationalHint = true;
    }

    const rawAmount = option.shippingCost?.value;
    const parsed = rawAmount != null && rawAmount !== '' ? Number(rawAmount) : null;
    if (Number.isFinite(parsed) && parsed >= 0) {
      if (bestCost === null || parsed < bestCost) bestCost = parsed;
    }
  }

  return {
    cost: bestCost,
    destinations: logistics.destinations,
    hasInternationalHint,
    explicitlyExcluded
  };
}

/**
 * Builds an isolated per-country shipping update patch without touching the
 * other market's fields.
 *
 * @param {Object} params
 * @param {'NL'|'DE'} params.country
 * @param {string} [params.marketplace] EBAY_NL | EBAY_DE
 * @param {boolean} [params.confirmed]
 * @param {string|null} [params.status]
 * @param {number|null} [params.shippingCost]
 * @param {string[]} [params.destinations]
 * @param {Object|null} [params.evidence]
 * @param {string} [params.verifiedAt]
 * @param {string|null} [params.affiliateUrl]
 * @returns {Object}
 */
export function buildCountryShippingUpdate(params = {}) {
  const country = String(params.country || 'NL').toUpperCase() === 'DE' ? 'DE' : 'NL';
  const confirmed = params.confirmed === true;
  const verifiedAt = params.verifiedAt || new Date().toISOString();
  const cost = Number.isFinite(Number(params.shippingCost)) && params.shippingCost !== null && params.shippingCost !== ''
    ? Number(params.shippingCost)
    : null;
  const destinations = Array.isArray(params.destinations)
    ? [...new Set(params.destinations.map(c => String(c).trim().toUpperCase()).filter(Boolean))]
    : null;
  const evidence = params.evidence && typeof params.evidence === 'object'
    ? {
      ...params.evidence,
      delivery_country: country,
      delivery_postcode: params.evidence.delivery_postcode || REFERENCE_ZIPS[country]
    }
    : null;

  if (country === 'DE') {
    const status = params.status || (confirmed ? DE_SHIPPING_STATUS.CONFIRMED : DE_SHIPPING_STATUS.UNKNOWN);
    const patch = {
      ships_to_de: confirmed,
      shipping_status_de: status,
      last_shipping_verified_de: verifiedAt
    };
    if (cost !== null) patch.shipping_cost_de = cost;
    if (destinations && destinations.length > 0) patch.shipping_destinations_de = destinations;
    if (evidence) patch.shipping_evidence_de = evidence;
    if (typeof params.affiliateUrl === 'string' && params.affiliateUrl && validateMarketAffiliateUrl(params.affiliateUrl, 'DE').valid) {
      patch.affiliate_url_de = params.affiliateUrl;
    }
    return patch;
  }

  const status = params.status || (confirmed ? SHIPPING_STATUS.CONFIRMED : SHIPPING_STATUS.UNKNOWN);
  const patch = {
    ships_to_nl: confirmed,
    shipping_status: status,
    last_shipping_verified_nl: verifiedAt
  };
  if (cost !== null) patch.shipping_cost_nl = cost;
  if (destinations && destinations.length > 0) patch.shipping_destinations_nl = destinations;
  if (evidence) patch.shipping_evidence = evidence;
  if (typeof params.affiliateUrl === 'string' && params.affiliateUrl && validateMarketAffiliateUrl(params.affiliateUrl, 'NL').valid) {
    patch.affiliate_url_nl = params.affiliateUrl;
  }
  return patch;
}

/**
 * Merges NL and/or DE shipping patches onto an offer record cleanly without
 * overwriting existing confirmed proof for the other country.
 *
 * @param {Object} offer
 * @param {{ nlPatch?: Object|null, dePatch?: Object|null }} [updates]
 * @returns {Object}
 */
export function applyDualMarketShipping(offer, { nlPatch = null, dePatch = null } = {}) {
  const next = { ...(offer || {}) };
  if (nlPatch && typeof nlPatch === 'object') {
    for (const [key, value] of Object.entries(nlPatch)) {
      if (!/(?:^|_)de(?:$|_)/i.test(key)) next[key] = value;
    }
  }
  if (dePatch && typeof dePatch === 'object') {
    for (const [key, value] of Object.entries(dePatch)) {
      if (!/(?:^|_)nl(?:$|_)/i.test(key) && key !== 'shipping_status' && key !== 'shipping_evidence') {
        next[key] = value;
      }
    }
  }
  return next;
}

/**
 * Projects a verified offer from one eBay marketplace (`EBAY_NL` <-> `EBAY_DE`)
 * onto the partner marketplace once destination delivery and affiliate URL have
 * been proven for that target country. Reuses proven product identity without
 * re-verifying MPN/GTIN.
 *
 * @param {Object} sourceOffer
 * @param {Object} params
 * @param {'EBAY_NL'|'EBAY_DE'} params.targetMarketplace
 * @param {string} params.affiliateUrl
 * @param {Object} [params.targetShippingPatch]
 * @param {string} [params.campaignId]
 * @returns {Object|null}
 */
export function buildCrossMarketEbayOffer(sourceOffer, {
  targetMarketplace,
  affiliateUrl,
  targetShippingPatch = null,
  campaignId = getEbayCampaignId()
} = {}) {
  if (!sourceOffer || typeof sourceOffer !== 'object') return null;
  if (sourceOffer.decision !== 'ACCEPT' || sourceOffer.status !== 'ACTIVE') return null;
  const targetMkt = String(targetMarketplace || '').toUpperCase();
  if (targetMkt !== 'EBAY_DE' && targetMkt !== 'EBAY_NL') return null;
  const targetCountry = targetMkt === 'EBAY_DE' ? 'DE' : 'NL';

  const urlCheck = validateMarketAffiliateUrl(affiliateUrl, targetCountry);
  if (!urlCheck.valid) return null;
  if (targetMkt === 'EBAY_DE' && !isGermanAffiliateUrl(affiliateUrl)) return null;

  const base = {
    part_number: PartNormalizer.normalizePartNumber(sourceOffer.part_number),
    related_part_numbers: Array.isArray(sourceOffer.related_part_numbers) ? sourceOffer.related_part_numbers : undefined,
    item_id: sourceOffer.item_id,
    marketplace: targetMkt,
    marketplace_id: targetMkt,
    status: 'ACTIVE',
    decision: 'ACCEPT',
    match_type: sourceOffer.match_type,
    match_basis: sourceOffer.match_basis || 'REUSED_PROVEN_IDENTITY_CROSS_MARKET',
    title: sourceOffer.title,
    mpn: sourceOffer.mpn || '',
    gtin: sourceOffer.gtin || null,
    brand: sourceOffer.brand || '',
    seller_name: sourceOffer.seller_name || '',
    item_price: sourceOffer.item_price ?? sourceOffer.price ?? null,
    currency: sourceOffer.currency || 'EUR',
    product_evidence: sourceOffer.product_evidence || null,
    verified_replacements: sourceOffer.verified_replacements || undefined,
    affiliate_url: affiliateUrl,
    item_url: affiliateUrl,
    itemAffiliateWebUrl: affiliateUrl,
    campaign_id: String(campaignId || getEbayCampaignId()),
    condition: sourceOffer.condition || null,
    checked_at: sourceOffer.checked_at || new Date().toISOString(),
    cross_market_source_marketplace: sourceOffer.marketplace || null
  };

  const nlAlready = evaluateMarketShipping(sourceOffer, 'NL').confirmed;
  const deAlready = evaluateMarketShipping(sourceOffer, 'DE').confirmed;

  if (nlAlready) {
    base.ships_to_nl = true;
    base.shipping_status = SHIPPING_STATUS.CONFIRMED;
    if (sourceOffer.shipping_cost_nl != null) base.shipping_cost_nl = sourceOffer.shipping_cost_nl;
    if (sourceOffer.shipping_evidence) base.shipping_evidence = sourceOffer.shipping_evidence;
    if (sourceOffer.last_shipping_verified_nl || sourceOffer.shipping_checked_at) {
      base.last_shipping_verified_nl = sourceOffer.last_shipping_verified_nl || sourceOffer.shipping_checked_at;
    }
    if (sourceOffer.affiliate_url_nl) base.affiliate_url_nl = sourceOffer.affiliate_url_nl;
  } else {
    base.ships_to_nl = false;
    base.shipping_status = SHIPPING_STATUS.UNKNOWN;
  }

  if (deAlready) {
    base.ships_to_de = true;
    base.shipping_status_de = DE_SHIPPING_STATUS.CONFIRMED;
    if (sourceOffer.shipping_cost_de != null) base.shipping_cost_de = sourceOffer.shipping_cost_de;
    if (sourceOffer.shipping_evidence_de) base.shipping_evidence_de = sourceOffer.shipping_evidence_de;
    if (sourceOffer.last_shipping_verified_de) base.last_shipping_verified_de = sourceOffer.last_shipping_verified_de;
    if (sourceOffer.affiliate_url_de) base.affiliate_url_de = sourceOffer.affiliate_url_de;
  }

  return applyDualMarketShipping(base, {
    nlPatch: targetCountry === 'NL' ? targetShippingPatch : null,
    dePatch: targetCountry === 'DE' ? targetShippingPatch : null
  });
}

/**
 * Loads priority part numbers linked to GSC priority models so dual-market
 * expansion prioritizes high-demand models first.
 *
 * @param {Array<{ model_name: string, part_number: string }>} [fitments]
 * @returns {Set<string>}
 */
export function collectGscPriorityPartNumbers(fitments = []) {
  const priorityParts = new Set();
  try {
    const baseline = loadKeywordBaseline();
    const highModels = new Set([
      ...(baseline?.priority_models?.P1 || []),
      ...(baseline?.priority_models?.P2 || [])
    ].map(m => parseModelName(m) || String(m).trim().toUpperCase()));
    if (!highModels.size) return priorityParts;
    for (const row of (Array.isArray(fitments) ? fitments : [])) {
      const mName = parseModelName(row?.model_name) || String(row?.model_name || '').trim().toUpperCase();
      if (highModels.has(mName)) {
        const pn = PartNormalizer.normalizePartNumber(row?.part_number);
        if (pn) priorityParts.add(pn);
      }
    }
  } catch {
    // Keyword baseline optional
  }
  return priorityParts;
}

/**
 * Plans dual-market eBay expansion cleanly from existing stored ACTIVE offers:
 *  - Groups existing offers missing fresh DE or NL confirmation without any API call.
 *  - Identifies international sellers active in both EBAY_NL and EBAY_DE (for 200-item bulk seller verification).
 *  - Separates DE-gap and NL-gap parts and prioritizes GSC models + international shipping hints.
 *
 * @param {Array<Object>} offers
 * @param {{ now?: number, cooldownMs?: number, priorityParts?: Set<string> }} [options]
 */
export function planDualMarketEbayExpansion(offers, {
  now = Date.now(),
  cooldownMs = 7 * 24 * 60 * 60 * 1000,
  priorityParts = new Set()
} = {}) {
  const list = (Array.isArray(offers) ? offers : []).filter(o => o && o.status === 'ACTIVE');
  const nlParts = new Set();
  const deParts = new Set();
  const sellerMarkets = new Map();
  const itemIdsByMarketplace = { EBAY_NL: new Map(), EBAY_DE: new Map() };

  for (const offer of list) {
    const pn = PartNormalizer.normalizePartNumber(offer.part_number);
    const mkt = String(offer.marketplace || '').toUpperCase();
    const nlConfirmed = evaluateMarketShipping(offer, 'NL').confirmed;
    const deConfirmed = evaluateMarketShipping(offer, 'DE').confirmed && isDeEvidenceFresh(offer.shipping_evidence_de, now);
    if (pn && nlConfirmed) nlParts.add(pn);
    if (pn && deConfirmed) deParts.add(pn);
    if (offer.seller_name) {
      if (!sellerMarkets.has(offer.seller_name)) sellerMarkets.set(offer.seller_name, new Set());
      sellerMarkets.get(offer.seller_name).add(mkt);
    }
    if (mkt === 'EBAY_NL' || mkt === 'EBAY_DE') {
      if (!itemIdsByMarketplace[mkt].has(offer.item_id)) itemIdsByMarketplace[mkt].set(offer.item_id, []);
      itemIdsByMarketplace[mkt].get(offer.item_id).push(offer);
    }
  }

  const dualMarketSellers = new Set();
  for (const [seller, mkts] of sellerMarkets) {
    if (mkts.has('EBAY_NL') && mkts.has('EBAY_DE')) dualMarketSellers.add(seller);
  }

  const needDeDirectEbayDe = [];
  const needDeFromEbayNlSellers = new Map();
  const needDeByPart = new Map();
  const needNlByPart = new Map();

  for (const offer of list) {
    const pn = PartNormalizer.normalizePartNumber(offer.part_number);
    if (!pn) continue;
    const mkt = String(offer.marketplace || '').toUpperCase();
    const nlConfirmed = evaluateMarketShipping(offer, 'NL').confirmed;
    const deConfirmed = evaluateMarketShipping(offer, 'DE').confirmed && isDeEvidenceFresh(offer.shipping_evidence_de, now);
    const lastDeAttempt = Date.parse(offer.de_activation?.last_attempt_at || '');
    const deOnCooldown = Number.isFinite(lastDeAttempt) && (now - lastDeAttempt) < cooldownMs;

    if (!deConfirmed && !deOnCooldown) {
      const hasInternationalHint = extractShippingCostForCountry(offer.shipping_options, 'DE').hasInternationalHint;
      const isGsc = priorityParts.has(pn);
      if (mkt === 'EBAY_DE') {
        needDeDirectEbayDe.push({ offer, part_number: pn, hasInternationalHint, isGsc });
      } else if (mkt === 'EBAY_NL') {
        const hasTwinnedDe = itemIdsByMarketplace.EBAY_DE.has(offer.item_id)
          && itemIdsByMarketplace.EBAY_DE.get(offer.item_id).some(d => evaluateMarketShipping(d, 'DE').confirmed);
        if (!hasTwinnedDe && offer.seller_name) {
          if (!needDeFromEbayNlSellers.has(offer.seller_name)) {
            needDeFromEbayNlSellers.set(offer.seller_name, {
              seller: offer.seller_name,
              dual_seller: dualMarketSellers.has(offer.seller_name),
              offers: [],
              gap_parts: new Set(),
              international_hints: 0,
              gsc_hits: 0
            });
          }
          const group = needDeFromEbayNlSellers.get(offer.seller_name);
          group.offers.push(offer);
          if (!deParts.has(pn)) group.gap_parts.add(pn);
          if (hasInternationalHint) group.international_hints += 1;
          if (isGsc) group.gsc_hits += 1;
        }
      }
      if (!deParts.has(pn)) {
        if (!needDeByPart.has(pn)) needDeByPart.set(pn, { part_number: pn, isGsc, offers: [] });
        needDeByPart.get(pn).offers.push(offer);
      }
    }

    if (!nlConfirmed) {
      if (!nlParts.has(pn)) {
        if (!needNlByPart.has(pn)) needNlByPart.set(pn, { part_number: pn, isGsc: priorityParts.has(pn), offers: [] });
        needNlByPart.get(pn).offers.push(offer);
      }
    }
  }

  const prioritizedNlSellersForDe = [...needDeFromEbayNlSellers.values()]
    .sort((a, b) => (
      (b.dual_seller - a.dual_seller)
      || (b.gap_parts.size - a.gap_parts.size)
      || (b.gsc_hits - a.gsc_hits)
      || (b.international_hints - a.international_hints)
      || (b.offers.length - a.offers.length)
    ));

  return {
    totals: {
      active_offers: list.length,
      nl_unique_parts: nlParts.size,
      de_unique_parts: deParts.size,
      dual_market_sellers: dualMarketSellers.size,
      direct_ebay_de_missing_de_check: needDeDirectEbayDe.length,
      ebay_nl_offers_eligible_for_de_check: prioritizedNlSellersForDe.reduce((s, g) => s + g.offers.length, 0),
      de_gap_parts: needDeByPart.size,
      nl_gap_parts: needNlByPart.size
    },
    dual_market_sellers: [...dualMarketSellers],
    direct_ebay_de_queue: needDeDirectEbayDe.sort((a, b) => (b.isGsc - a.isGsc) || (b.hasInternationalHint - a.hasInternationalHint)),
    prioritized_nl_sellers_for_de: prioritizedNlSellersForDe,
    de_gap_parts: [...needDeByPart.values()].sort((a, b) => (b.isGsc - a.isGsc) || (b.offers.length - a.offers.length)),
    nl_gap_parts: [...needNlByPart.values()].sort((a, b) => (b.isGsc - a.isGsc) || (b.offers.length - a.offers.length))
  };
}
