/**
 * src/affiliate/DeMarketActivation.js
 *
 * Phase DE-2 — German delivery evidence and activation.
 *
 * The existing NL pipeline proves delivery to the Netherlands with the Browse
 * `deliveryCountry:NL` filter. Germany is proven the same way, with the same
 * class of evidence, against the German marketplace:
 *
 *  - `filter=deliveryCountry:DE` on an `EBAY_DE` Browse search. Per the official
 *    eBay Buy API field filters, `deliveryCountry` restricts results to items
 *    that can be delivered to that country, so a returned item id is positive
 *    shipping evidence. It only counts when the API answered HTTP 200.
 *  - An explicit destination list that does not contain DE contradicts the
 *    filter and fails closed.
 *
 * Rules:
 *  - A Dutch proof is never a German proof. Only DE evidence can set
 *    `ships_to_de`.
 *  - Activation is destination-bound: an offer can be ACTIVE for NL, for DE, or
 *    for both, and a missing German fact never removes a valid Dutch fact.
 *  - Product match, availability, shipping eligibility and affiliate
 *    authorization stay separate facts; activation requires all four.
 *  - No evidence is invented: without a returned item id the status is
 *    NEEDS_EVIDENCE, never "does not ship".
 */

import { validateEbayAffiliateUrl } from './EbayOfferStore.js';
import { MATCH_TYPES } from './OfferEvidenceMatcher.js';

export const DE_DELIVERY_COUNTRY = 'DE';
export const DE_DELIVERY_FILTER = 'deliveryCountry:DE';
export const DE_EVIDENCE_SOURCE = 'BROWSE_DELIVERY_COUNTRY_FILTER';
export const DE_EVIDENCE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const DE_MARKETPLACE_ID = 'EBAY_DE';

export const DE_SHIPPING_STATUS = Object.freeze({
  CONFIRMED: 'SHIPS_TO_DE_CONFIRMED',
  DOES_NOT_SHIP: 'DOES_NOT_SHIP_TO_DE',
  UNKNOWN: 'SHIPPING_UNKNOWN'
});

export const DE_ACTIVATION_REASONS = Object.freeze({
  CONFIRMED: 'DE_DELIVERY_CONFIRMED_BY_BROWSE_FILTER',
  NOT_RETURNED: 'NOT_RETURNED_FOR_DE_DELIVERY',
  PRODUCT_NOT_ACCEPTED: 'PRODUCT_EVIDENCE_NOT_ACCEPTED',
  AFFILIATE_NOT_DE: 'AFFILIATE_URL_NOT_MARKET_CORRECT',
  NOT_ACTIVE: 'OFFER_NOT_ACTIVE'
});

const ACTIVATABLE_MATCH_TYPES = new Set([
  MATCH_TYPES.EXACT_MPN,
  MATCH_TYPES.EXACT_PART_NUMBER_WITH_CORROBORATION,
  MATCH_TYPES.VERIFIED_REPLACEMENT
]);

/**
 * Builds the evidence record for a Browse response that carried
 * `filter=deliveryCountry:DE` on the German marketplace.
 *
 * @param {Object} [params]
 * @param {string} [params.marketplace]
 * @param {string} [params.filter]
 * @param {number|null} [params.httpStatus]
 * @param {boolean} [params.applied]
 * @param {number} [params.itemCount]
 * @param {string} [params.query]
 * @param {string|null} [params.endUserContext]
 * @param {number} [params.now]
 * @returns {Object}
 */
export function buildDeBrowseDeliveryEvidence(params = {}) {
  const now = params.now ?? Date.now();
  const httpStatus = Number.isFinite(Number(params.httpStatus)) ? Number(params.httpStatus) : null;
  const applied = params.applied === true;
  return {
    source: DE_EVIDENCE_SOURCE,
    delivery_country: DE_DELIVERY_COUNTRY,
    filter: params.filter || DE_DELIVERY_FILTER,
    marketplace: params.marketplace || DE_MARKETPLACE_ID,
    api_status: httpStatus,
    confirmed: applied && (httpStatus === null || httpStatus === 200),
    confirmed_at: new Date(now).toISOString(),
    item_count: Math.max(0, Number(params.itemCount) || 0),
    query: typeof params.query === 'string' ? params.query : '',
    end_user_context: typeof params.endUserContext === 'string' ? params.endUserContext : null
  };
}

/**
 * @param {{ confirmed_at?: string, delivery_country?: string }|null} evidence
 * @param {number} [now]
 * @param {number} [maxAgeMs]
 * @returns {boolean}
 */
export function isDeEvidenceFresh(evidence, now = Date.now(), maxAgeMs = DE_EVIDENCE_MAX_AGE_MS) {
  if (!evidence || typeof evidence !== 'object') return false;
  if (evidence.delivery_country !== DE_DELIVERY_COUNTRY) return false;
  if (evidence.confirmed !== true) return false;
  const at = Date.parse(evidence.confirmed_at || '');
  if (!Number.isFinite(at)) return false;
  return (now - at) <= maxAgeMs;
}

/**
 * The German store may only carry an eBay.de affiliate URL with the committed
 * campaign id. Anything else would silently pay the wrong market.
 *
 * @param {string} rawUrl
 * @returns {boolean}
 */
function formatPart(part) {
  return `${part.slice(0, 4)} ${part.slice(4, 7)} ${part.slice(7)}`;
}

function titleQuery(title, part) {
  const tokens = String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9äöüß\s]/gi, ' ')
    .split(/\s+/)
    .filter(token => token.length >= 4 && !/^\d+$/.test(token) && token !== 'stihl');
  const unique = [...new Set(tokens)].slice(0, 3);
  if (!unique.length) return '';
  return `${unique.join(' ')} ${formatPart(part)}`;
}

/**
 * Phase DE-2B — query ladder for a candidate the first (part-number) lookup did
 * not return as deliverable to Germany. Every rung is a different search, never
 * a repetition of one already tried, so a candidate is only re-examined with new
 * information.
 *
 * @param {Object} params
 * @param {string} params.partNumber 11-digit part number
 * @param {string} [params.title] listing title
 * @param {string} [params.gtin] stored GTIN/EAN
 * @param {boolean} [params.gtinValid] caller validated the GTIN syntax
 * @param {string[]} [params.triedStrategies] strategies already attempted
 * @param {number} [params.maxQueries=3]
 * @returns {Array<{ strategy: string, query: string }>}
 */
/**
 * The title-words rung of the ladder, exported so a caller that needs every
 * variant (for example the evidence refresh) can address it on its own instead
 * of duplicating the token rules here.
 *
 * @param {string} title
 * @param {string} partNumber
 * @returns {string} empty when the title has no usable token
 */
export function buildDeTitleQuery(title, partNumber) {
  const part = String(partNumber || '').replace(/[\s-]/g, '');
  if (!/^\d{11}$/.test(part)) return '';
  return titleQuery(title, part);
}

export function buildDeQueryLadder(params = {}) {
  const part = String(params.partNumber || '').replace(/[\s-]/g, '');
  if (!/^\d{11}$/.test(part)) return [];
  const tried = new Set(Array.isArray(params.triedStrategies) ? params.triedStrategies : []);
  const maxQueries = Math.max(1, Math.min(4, Number(params.maxQueries) || 3));
  const ladder = [];
  if (!tried.has('part')) ladder.push({ strategy: 'part', query: formatPart(part) });
  const gtin = String(params.gtin || '').trim();
  if (params.gtinValid === true && /^\d{8,14}$/.test(gtin) && !tried.has('gtin')) {
    ladder.push({ strategy: 'gtin', query: gtin });
  }
  if (!tried.has('stihl-part')) ladder.push({ strategy: 'stihl-part', query: `STIHL ${part}` });
  if (!tried.has('dashed')) ladder.push({ strategy: 'dashed', query: `${part.slice(0, 4)}-${part.slice(4, 7)}-${part.slice(7)}` });
  if (!tried.has('title')) {
    const query = titleQuery(params.title, part);
    if (query) ladder.push({ strategy: 'title', query });
  }
  return ladder.slice(0, maxQueries);
}

export function isGermanAffiliateUrl(rawUrl) {
  const result = validateEbayAffiliateUrl(rawUrl);
  if (!result || result.valid !== true) return false;
  try {
    return /(^|\.)ebay\.de$/i.test(new URL(result.url).hostname);
  } catch {
    return false;
  }
}

/**
 * Decides whether one stored German candidate can be activated for Germany.
 *
 * @param {Object} offer canonical store record
 * @param {Object} params
 * @param {Iterable<string>} params.returnedItemIds item ids the DE-filtered Browse call returned
 * @param {Object} params.evidence evidence built from that call
 * @param {number} [params.now]
 * @returns {{ status: string, activatable: boolean, reason: string }}
 */
export function evaluateDeActivation(offer, params = {}) {
  const now = params.now ?? Date.now();
  if (!offer || typeof offer !== 'object') {
    return { status: DE_SHIPPING_STATUS.UNKNOWN, activatable: false, reason: DE_ACTIVATION_REASONS.PRODUCT_NOT_ACCEPTED };
  }
  if (offer.status && offer.status !== 'ACTIVE') {
    return { status: DE_SHIPPING_STATUS.UNKNOWN, activatable: false, reason: DE_ACTIVATION_REASONS.NOT_ACTIVE };
  }
  if (offer.decision !== 'ACCEPT' || !ACTIVATABLE_MATCH_TYPES.has(offer.match_type)) {
    return { status: DE_SHIPPING_STATUS.UNKNOWN, activatable: false, reason: DE_ACTIVATION_REASONS.PRODUCT_NOT_ACCEPTED };
  }
  if (!isGermanAffiliateUrl(offer.affiliate_url || offer.itemAffiliateWebUrl)) {
    return { status: DE_SHIPPING_STATUS.UNKNOWN, activatable: false, reason: DE_ACTIVATION_REASONS.AFFILIATE_NOT_DE };
  }
  const evidence = params.evidence && typeof params.evidence === 'object'
    ? params.evidence
    : null;
  if (!evidence || evidence.confirmed !== true) {
    return { status: DE_SHIPPING_STATUS.UNKNOWN, activatable: false, reason: DE_ACTIVATION_REASONS.NOT_RETURNED };
  }
  const returned = params.returnedItemIds instanceof Set
    ? params.returnedItemIds
    : new Set(Array.isArray(params.returnedItemIds) ? params.returnedItemIds : []);
  if (!returned.has(offer.item_id)) {
    return { status: DE_SHIPPING_STATUS.UNKNOWN, activatable: false, reason: DE_ACTIVATION_REASONS.NOT_RETURNED };
  }
  // An explicit destination list that excludes DE contradicts the filter.
  const destinations = Array.isArray(offer.shipping_destinations_de) ? offer.shipping_destinations_de : null;
  if (destinations && destinations.length > 0 && !destinations.some(code => String(code).toUpperCase() === DE_DELIVERY_COUNTRY)) {
    return { status: DE_SHIPPING_STATUS.DOES_NOT_SHIP, activatable: false, reason: 'DE_DESTINATIONS_CONTRADICT_FILTER' };
  }
  void now;
  return { status: DE_SHIPPING_STATUS.CONFIRMED, activatable: true, reason: DE_ACTIVATION_REASONS.CONFIRMED };
}

/**
 * Applies a DE decision to a stored offer without touching any Dutch fact.
 * A non-activatable decision is recorded as an attempt only.
 *
 * @param {Object} offer
 * @param {{ status: string, activatable: boolean, reason: string }} evaluation
 * @param {Object} [options]
 * @param {Object} [options.evidence]
 * @param {string} [options.batch]
 * @param {number} [options.now]
 * @returns {Object} new offer object
 */
export function applyDeActivation(offer, evaluation, options = {}) {
  const now = options.now ?? Date.now();
  const at = new Date(now).toISOString();
  const previousActivation = offer && typeof offer.de_activation === 'object' && offer.de_activation
    ? offer.de_activation
    : null;
  const attempts = Math.max(0, Number(previousActivation?.attempts) || 0) + 1;

  if (!evaluation || evaluation.activatable !== true) {
    return {
      ...offer,
      de_activation: {
        status: evaluation?.status || DE_SHIPPING_STATUS.UNKNOWN,
        reason: evaluation?.reason || DE_ACTIVATION_REASONS.NOT_RETURNED,
        activatable: false,
        last_attempt_at: at,
        attempts,
        batch: options.batch || previousActivation?.batch || null
      }
    };
  }

  const evidence = options.evidence && typeof options.evidence === 'object'
    ? { ...options.evidence, item_id: offer.item_id }
    : null;
  return {
    ...offer,
    ships_to_de: true,
    shipping_status_de: DE_SHIPPING_STATUS.CONFIRMED,
    shipping_evidence_de: evidence,
    last_shipping_verified_de: at,
    de_activation: {
      status: DE_SHIPPING_STATUS.CONFIRMED,
      reason: evaluation.reason,
      activatable: true,
      activated_at: at,
      last_attempt_at: at,
      attempts,
      batch: options.batch || previousActivation?.batch || null
    }
  };
}
