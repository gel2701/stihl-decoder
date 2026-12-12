/**
 * src/affiliate/AmazonDeEvidenceRefresh.js
 *
 * Phase DE-11 — limited, restartable refresh of the Amazon.de delivery proof.
 *
 * The German buy button for an Amazon.de offer needs a German delivery fact that
 * is at most 30 days old (`MAX_GERMAN_EVIDENCE_AGE_MS` in
 * `VerifiedOfferRegistry.js`). Without a refresh path that fact is a cliff: on
 * day 31 every German Amazon button disappears.
 *
 * This module follows the same rules as the eBay refresh
 * (`DeEvidenceRefresh.js`), because those rules already survived review:
 *   - fresh proof is reused and never re-checked,
 *   - proof that runs out soon is planned first,
 *   - a new fact is written only from an accepted observation (HTTP 200, German
 *     delivery location, buy control, recent timestamp),
 *   - expired proof is never extended without a new observation (fail closed),
 *   - only the German fields of an existing ACTIVE amazon.de record change; the
 *     product match, the title, the price, the affiliate URL, the status and
 *     every Dutch fact stay as they are,
 *   - no record is added or removed and nothing is published automatically.
 *
 * The browser side that produces the observations lives in
 * `scripts/de10_evidence_runner.cjs`; this file only plans and applies.
 */

import { MAX_GERMAN_EVIDENCE_AGE_MS } from './VerifiedOfferRegistry.js';

export const AMAZON_DE_MARKETPLACE = 'amazon.de';
export const AMAZON_DE_DELIVERY_POSTCODE = '10115';
export const AMAZON_DE_REFRESH_SOURCE = 'LIVE_PRODUCT_PAGE_DELIVERY_CHECK';
export const DEFAULT_AMAZON_REFRESH_WINDOW_DAYS = 7;
export const AMAZON_DE_EVIDENCE_FIELDS = Object.freeze([
  'ships_to_de',
  'shipping_status_de',
  'shipping_destinations_de',
  'shipping_evidence_de',
  'last_shipping_verified_de',
  'german_delivery_activation'
]);

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * @param {*} value
 * @returns {string}
 */
function asinOf(value) {
  return String(value == null ? '' : value).trim().toUpperCase();
}

/**
 * @param {*} offer
 * @returns {boolean}
 */
function isGermanAmazonOffer(offer) {
  if (!offer || typeof offer !== 'object') return false;
  return String(offer.marketplace || '').toLowerCase() === AMAZON_DE_MARKETPLACE;
}

/**
 * The moment the German proof was recorded, or null when there is none.
 *
 * @param {Object} offer
 * @returns {number|null} epoch ms
 */
export function amazonGermanEvidenceTimestamp(offer) {
  if (!offer || typeof offer !== 'object') return null;
  const evidence = offer.shipping_evidence_de && typeof offer.shipping_evidence_de === 'object'
    ? offer.shipping_evidence_de
    : null;
  const raw = offer.last_shipping_verified_de
    || (evidence && (evidence.checked_at || evidence.confirmed_at))
    || null;
  const at = Date.parse(raw || '');
  return Number.isFinite(at) ? at : null;
}

/**
 * MISSING  - the record never had a German proof
 * EXPIRED  - the proof is older than the maximum age and must not be used
 * EXPIRING - the proof still works but runs out inside the refresh window
 * USABLE   - the proof is fresh; reuse it, do not check it again
 *
 * @param {Object} offer
 * @param {number} [now]
 * @param {{ maxAgeMs?: number, windowDays?: number }} [options]
 * @returns {'MISSING'|'EXPIRED'|'EXPIRING'|'USABLE'}
 */
export function classifyAmazonGermanEvidence(offer, now = Date.now(), options = {}) {
  const maxAgeMs = options.maxAgeMs ?? MAX_GERMAN_EVIDENCE_AGE_MS;
  const windowDays = options.windowDays ?? DEFAULT_AMAZON_REFRESH_WINDOW_DAYS;
  if (!offer || offer.ships_to_de !== true) return 'MISSING';
  const at = amazonGermanEvidenceTimestamp(offer);
  if (at === null) return 'MISSING';
  if (now - at > maxAgeMs) return 'EXPIRED';
  if (at + maxAgeMs <= now + Math.max(0, windowDays) * DAY_MS) return 'EXPIRING';
  return 'USABLE';
}

/**
 * @param {Array<Object>} offers
 * @param {{ now?: number, maxAgeMs?: number, windowDays?: number }} [options]
 */
export function summarizeAmazonGermanEvidence(offers, options = {}) {
  const now = options.now ?? Date.now();
  const maxAgeMs = options.maxAgeMs ?? MAX_GERMAN_EVIDENCE_AGE_MS;
  const windowDays = options.windowDays ?? DEFAULT_AMAZON_REFRESH_WINDOW_DAYS;
  const counts = { USABLE: 0, EXPIRING: 0, EXPIRED: 0, MISSING: 0 };
  let nextExpiry = null;

  for (const offer of Array.isArray(offers) ? offers : []) {
    if (!isGermanAmazonOffer(offer) || offer.status !== 'ACTIVE') continue;
    const state = classifyAmazonGermanEvidence(offer, now, { maxAgeMs, windowDays });
    counts[state] += 1;
    if (state === 'USABLE' || state === 'EXPIRING') {
      const expiry = amazonGermanEvidenceTimestamp(offer) + maxAgeMs;
      if (nextExpiry === null || expiry < nextExpiry) nextExpiry = expiry;
    }
  }

  return {
    total: counts.USABLE + counts.EXPIRING + counts.EXPIRED + counts.MISSING,
    usable: counts.USABLE,
    expiring: counts.EXPIRING,
    expired: counts.EXPIRED,
    missing: counts.MISSING,
    due: counts.EXPIRING + counts.EXPIRED,
    needs_proof: counts.MISSING,
    window_days: windowDays,
    max_age_days: Math.round(maxAgeMs / DAY_MS),
    next_expiry: nextExpiry === null ? null : new Date(nextExpiry).toISOString(),
    runway_days: nextExpiry === null ? null : Math.floor((nextExpiry - now) / DAY_MS)
  };
}

/**
 * Plans the records a refresh run must re-check.
 *
 * Order: the proof that runs out first, then the proof that already expired, and
 * finally the records that never had a German proof. Records inside the
 * `partNumbers` filter are the only ones considered, so a run can be limited.
 *
 * @param {Array<Object>} offers
 * @param {{ now?: number, maxAgeMs?: number, windowDays?: number, maxOffers?: number, partNumbers?: string[], includeMissing?: boolean }} [options]
 */
export function planAmazonGermanEvidenceRefresh(offers, options = {}) {
  const now = options.now ?? Date.now();
  const maxAgeMs = options.maxAgeMs ?? MAX_GERMAN_EVIDENCE_AGE_MS;
  const windowDays = options.windowDays ?? DEFAULT_AMAZON_REFRESH_WINDOW_DAYS;
  const includeMissing = options.includeMissing === true;
  const allowed = Array.isArray(options.partNumbers) && options.partNumbers.length > 0
    ? new Set(options.partNumbers.map(part => String(part).replace(/[^0-9]/g, '')).filter(Boolean))
    : null;

  const plan = [];
  for (const offer of Array.isArray(offers) ? offers : []) {
    if (!isGermanAmazonOffer(offer) || offer.status !== 'ACTIVE') continue;
    const part = String(offer.part_number || '').replace(/[^0-9]/g, '');
    if (allowed && !allowed.has(part)) continue;
    const state = classifyAmazonGermanEvidence(offer, now, { maxAgeMs, windowDays });
    if (state === 'USABLE') continue;
    if (state === 'MISSING' && !includeMissing) continue;
    plan.push({
      asin: asinOf(offer.asin),
      part_number: part,
      reason: state,
      expires_at: state === 'MISSING' ? null : new Date(amazonGermanEvidenceTimestamp(offer) + maxAgeMs).toISOString(),
      evidence_at: state === 'MISSING' ? null : new Date(amazonGermanEvidenceTimestamp(offer)).toISOString()
    });
  }

  const rank = { EXPIRING: 0, EXPIRED: 1, MISSING: 2 };
  plan.sort((a, b) => {
    if (rank[a.reason] !== rank[b.reason]) return rank[a.reason] - rank[b.reason];
    const left = Date.parse(a.expires_at || '') || 0;
    const right = Date.parse(b.expires_at || '') || 0;
    return left - right || a.part_number.localeCompare(b.part_number);
  });

  const maxOffers = Number.isFinite(Number(options.maxOffers)) && Number(options.maxOffers) > 0
    ? Math.floor(Number(options.maxOffers))
    : null;

  return {
    entries: maxOffers ? plan.slice(0, maxOffers) : plan,
    due_total: plan.length,
    remaining: maxOffers ? Math.max(0, plan.length - maxOffers) : 0
  };
}

/**
 * A refresh may only accept a live observation that proves the same ASIN with a
 * German delivery address recently. Anything else is not proof.
 *
 * @param {Object} observation
 * @param {{ now?: number, maxAgeMs?: number, asin?: string }} [options]
 * @returns {{ accepted: boolean, reason: string }}
 */
export function shouldAcceptAmazonRefreshObservation(observation, options = {}) {
  const now = options.now ?? Date.now();
  const maxAgeMs = options.maxAgeMs ?? MAX_GERMAN_EVIDENCE_AGE_MS;
  if (!observation || typeof observation !== 'object') return { accepted: false, reason: 'NO_OBSERVATION' };
  const asin = asinOf(observation.asin);
  if (!/^[A-Z0-9]{10}$/.test(asin)) return { accepted: false, reason: 'INVALID_ASIN' };
  if (options.asin && asin !== asinOf(options.asin)) return { accepted: false, reason: 'ASIN_MISMATCH' };
  if (observation.deliverable !== true) return { accepted: false, reason: 'NO_GERMAN_DELIVERY_PROOF' };
  if (Number(observation.http_status) !== 200) return { accepted: false, reason: `HTTP_${observation.http_status}` };
  if (!String(observation.delivery_location || '').includes(AMAZON_DE_DELIVERY_POSTCODE)) {
    return { accepted: false, reason: 'DELIVERY_LOCATION_NOT_GERMAN' };
  }
  const checkedAt = Date.parse(observation.checked_at || '');
  if (!Number.isFinite(checkedAt)) return { accepted: false, reason: 'NO_TIMESTAMP' };
  if (now - checkedAt > maxAgeMs) return { accepted: false, reason: 'OBSERVATION_STALE' };
  if (observation.captcha === true) return { accepted: false, reason: 'ROBOT_CHECK' };
  return { accepted: true, reason: 'ACCEPTED' };
}

/**
 * Applies accepted observations to the ACTIVE amazon.de records of the registry.
 *
 * Only the German fields of a record change. The record keeps its status, its
 * product match, its affiliate URL and its Dutch facts. A record without an
 * accepted observation keeps exactly what it had: an expired proof stays
 * expired and is never presented as current.
 *
 * @param {Array<Object>} offers
 * @param {Array<Object>} observations
 * @param {{ now?: number, maxAgeMs?: number, phase?: string, apply?: boolean, planAsins?: string[] }} [options]
 */
export function applyAmazonGermanEvidenceRefresh(offers, observations, options = {}) {
  const now = options.now ?? Date.now();
  const maxAgeMs = options.maxAgeMs ?? MAX_GERMAN_EVIDENCE_AGE_MS;
  const phase = options.phase || 'DE-11';
  const apply = options.apply === true;
  const list = Array.isArray(offers) ? offers : [];
  // A refresh run replaces proof only for the records it planned (fresh proof is
  // reused, never rewritten). Without a plan it works on every record.
  const planned = Array.isArray(options.planAsins) && options.planAsins.length > 0
    ? new Set(options.planAsins.map(asinOf))
    : null;

  const accepted = new Map();
  const rejected = [];
  for (const observation of Array.isArray(observations) ? observations : []) {
    const verdict = shouldAcceptAmazonRefreshObservation(observation, { now, maxAgeMs });
    if (!verdict.accepted) {
      rejected.push({ asin: asinOf(observation && observation.asin), reason: verdict.reason });
      continue;
    }
    const asin = asinOf(observation.asin);
    const previous = accepted.get(asin);
    // Keep the newest accepted observation per ASIN.
    if (!previous || Date.parse(observation.checked_at) > Date.parse(previous.checked_at)) {
      accepted.set(asin, observation);
    }
  }

  let refreshed = 0;
  let unchanged = 0;
  const refreshedOffers = [];

  const nextOffers = list.map((offer) => {
    if (!isGermanAmazonOffer(offer) || offer.status !== 'ACTIVE') return offer;
    const asin = asinOf(offer.asin);
    if (planned && !planned.has(asin)) return offer;
    const observation = accepted.get(asin);
    if (!observation) {
      unchanged += 1;
      return offer;
    }
    const state = classifyAmazonGermanEvidence(offer, now, { maxAgeMs, windowDays: 0 });
    const evidence = offer.shipping_evidence_de && typeof offer.shipping_evidence_de === 'object'
      ? offer.shipping_evidence_de
      : {};
    const activation = offer.german_delivery_activation && typeof offer.german_delivery_activation === 'object'
      ? offer.german_delivery_activation
      : {};
    const next = {
      ...offer,
      ships_to_de: true,
      shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
      shipping_destinations_de: ['DE'],
      shipping_evidence_de: {
        ...evidence,
        source: AMAZON_DE_REFRESH_SOURCE,
        method: 'HEADLESS_BROWSER_GET_WITH_GERMAN_DELIVERY_LOCATION',
        marketplace: AMAZON_DE_MARKETPLACE,
        asin,
        url: observation.url,
        http_status: observation.http_status,
        delivery_location: observation.delivery_location,
        delivery_postcode: AMAZON_DE_DELIVERY_POSTCODE,
        delivery_text: observation.delivery_text,
        availability_text: observation.availability_text,
        checked_at: observation.checked_at,
        confirmed: true,
        confirmed_at: observation.checked_at,
        checked_by: 'scripts/de10_evidence_runner.cjs'
      },
      last_shipping_verified_de: observation.checked_at,
      // A renewal refreshes the proof; it does not activate the record again.
      // The phase and the moment that activated the offer stay as they were, so
      // the DE-10/DE-11 provenance that the coverage reports and the DE-12/DE-13
      // publication audits read is never overwritten by a later refresh.
      german_delivery_activation: {
        ...activation,
        phase: activation.phase || phase,
        activated_at: activation.activated_at || new Date(now).toISOString(),
        evidence_source: AMAZON_DE_REFRESH_SOURCE,
        dutch_shipping_fact_untouched: true,
        refresh_reason: state === 'USABLE' ? 'REFRESHED' : state,
        refreshed_at: new Date(now).toISOString(),
        refresh_phase: phase
      }
    };
    refreshed += 1;
    refreshedOffers.push({ asin, part_number: offer.part_number, previous_state: state });
    return apply ? next : offer;
  });

  return {
    offers: apply ? nextOffers : list,
    refreshed,
    unchanged,
    rejected,
    refreshed_offers: refreshedOffers,
    applied: apply
  };
}
