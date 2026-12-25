/**
 * src/affiliate/DeEvidenceRefresh.js
 *
 * Phase DE-4C — durable German delivery evidence.
 *
 * The German buy links are only published while their `deliveryCountry:DE`
 * proof is fresh (30-day window, see `DeMarketActivation`). Without a refresh
 * path that window is a cliff: after 30 days every German buy link silently
 * disappears and someone has to repair it by hand.
 *
 * This module holds the pure logic of the refresh:
 *   - it describes how much evidence is usable, expiring or expired,
 *   - it plans a verification only for the part numbers whose evidence is due,
 *   - it accepts new proof only when the eBay Browse call actually answered
 *     HTTP 200 with the German delivery filter *and* returned that listing,
 *   - it never extends a timestamp without new proof, so expired evidence is
 *     never presented as current.
 *
 * Only the German fact of a record can change. Product match, price, title and
 * affiliate URL are copied unchanged, and no record is ever added or deleted.
 */

import { DE_EVIDENCE_MAX_AGE_MS, DE_SHIPPING_STATUS } from './DeMarketActivation.js';
import { hasValidGermanEvidence } from './GermanRepositoryEvidence.js';

export const DEFAULT_REFRESH_WINDOW_DAYS = 7;
export const DEFAULT_REFRESH_WARNING_DAYS = 14;
export const DEFAULT_MAX_API_CALLS = 200;
// Every meaningful search variant for one part: the query that proved the
// listing before, the formatted part number, the GTIN when it is valid, the
// `STIHL <part>` form, the dashed form and a title-words query. The refresh may
// not stop at the first three: a part with several listings regularly needs the
// later variants to bring the remaining listings back.
export const MAX_QUERIES_PER_PART = 6;
export const DEFAULT_QUERIES_PER_PART = 4;
export const QUOTA_RESERVE = 50;
export const DE_EVIDENCE_REFRESH_SOURCE = 'BROWSE_DELIVERY_COUNTRY_FILTER_REFRESH';

const DAY_MS = 24 * 60 * 60 * 1000;
const DE_MARKETPLACE = 'EBAY_DE';

/**
 * @param {*} value
 * @returns {string} digits-only part number
 */
export function toPartKey(value) {
  return String(value == null ? '' : value).replace(/[^0-9]/g, '');
}

/**
 * The records that carry (or claim) a German delivery fact.
 *
 * @param {Array<Object>} offers
 * @returns {Array<Object>}
 */
export function germanEvidenceOffers(offers) {
  return (Array.isArray(offers) ? offers : []).filter((offer) => {
    if (!offer || typeof offer !== 'object') return false;
    if (String(offer.marketplace || offer.marketplace_id || '').toUpperCase() !== DE_MARKETPLACE) return false;
    return offer.ships_to_de === true;
  });
}

/**
 * @param {Object} offer
 * @param {number} maxAgeMs
 * @returns {number|null} epoch ms at which the proof stops being usable
 */
export function evidenceExpiryAt(offer, maxAgeMs = DE_EVIDENCE_MAX_AGE_MS) {
  const evidence = offer && typeof offer === 'object' ? offer.shipping_evidence_de : null;
  const at = Date.parse(evidence && evidence.confirmed_at ? evidence.confirmed_at : '');
  if (!Number.isFinite(at)) return null;
  return at + maxAgeMs;
}

/**
 * USABLE keeps its own meaning: the whole chain is present and still fresh.
 *
 * @param {Object} offer
 * @param {number} now
 * @param {number} maxAgeMs
 * @returns {'USABLE'|'EXPIRED'|'INVALID'}
 */
export function classifyGermanEvidence(offer, now = Date.now(), maxAgeMs = DE_EVIDENCE_MAX_AGE_MS) {
  if (hasValidGermanEvidence(offer, now)) return 'USABLE';
  const evidence = offer && typeof offer === 'object' ? offer.shipping_evidence_de : null;
  const at = Date.parse(evidence && evidence.confirmed_at ? evidence.confirmed_at : '');
  // A complete chain with an old timestamp is expired proof; anything else is
  // simply not proof at all and must never be refreshed into one.
  if (evidence && evidence.confirmed === true && Number.isFinite(at)) return 'EXPIRED';
  return 'INVALID';
}

/**
 * Counts the German evidence by usability and reports when it runs out.
 *
 * @param {Array<Object>} offers
 * @param {{ now?: number, maxAgeMs?: number, windowDays?: number }} [options]
 */
export function summarizeGermanEvidence(offers, options = {}) {
  const now = options.now ?? Date.now();
  const maxAgeMs = options.maxAgeMs ?? DE_EVIDENCE_MAX_AGE_MS;
  const windowDays = options.windowDays ?? DEFAULT_REFRESH_WARNING_DAYS;
  const windowEnd = now + Math.max(0, windowDays) * DAY_MS;

  const records = germanEvidenceOffers(offers);
  const items = new Set();
  const parts = new Set();
  let usable = 0;
  let expired = 0;
  let invalid = 0;
  let expiring = 0;
  let nextExpiry = null;
  let lastExpiry = null;

  for (const offer of records) {
    const itemId = String(offer.item_id || '');
    if (itemId) items.add(itemId);
    const part = toPartKey(offer.part_number);
    if (part) parts.add(part);

    const state = classifyGermanEvidence(offer, now, maxAgeMs);
    if (state === 'USABLE') {
      usable += 1;
      const expiry = evidenceExpiryAt(offer, maxAgeMs);
      if (expiry !== null) {
        if (nextExpiry === null || expiry < nextExpiry) nextExpiry = expiry;
        if (lastExpiry === null || expiry > lastExpiry) lastExpiry = expiry;
        if (expiry <= windowEnd) expiring += 1;
      }
    } else if (state === 'EXPIRED') {
      expired += 1;
    } else {
      invalid += 1;
    }
  }

  const runwayDays = nextExpiry === null ? null : Math.floor((nextExpiry - now) / DAY_MS);

  return {
    total: records.length,
    usable,
    expiring,
    expired,
    invalid,
    due: expired + invalid + expiring,
    unique_items: items.size,
    unique_parts: parts.size,
    window_days: windowDays,
    max_age_days: Math.round(maxAgeMs / DAY_MS),
    next_expiry: nextExpiry === null ? null : new Date(nextExpiry).toISOString(),
    last_expiry: lastExpiry === null ? null : new Date(lastExpiry).toISOString(),
    runway_days: runwayDays,
    refresh_due: expired + invalid + expiring > 0 || runwayDays === null || runwayDays < windowDays
  };
}

/**
 * Groups the German evidence per part number and selects only the parts whose
 * proof is expiring, expired or unusable. A part whose proof is fresh for
 * longer than the window is reused as it is: no API call, no write.
 *
 * @param {Array<Object>} offers
 * @param {{ now?: number, maxAgeMs?: number, windowDays?: number, maxParts?: number, partNumbers?: string[] }} [options]
 */
export function planGermanEvidenceRefresh(offers, options = {}) {
  const now = options.now ?? Date.now();
  const maxAgeMs = options.maxAgeMs ?? DE_EVIDENCE_MAX_AGE_MS;
  const windowDays = options.windowDays ?? DEFAULT_REFRESH_WINDOW_DAYS;
  const windowEnd = now + Math.max(0, windowDays) * DAY_MS;
  const allowedParts = Array.isArray(options.partNumbers) && options.partNumbers.length > 0
    ? new Set(options.partNumbers.map(toPartKey).filter(Boolean))
    : null;

  const groups = new Map();
  for (const offer of germanEvidenceOffers(offers)) {
    const part = toPartKey(offer.part_number);
    const itemId = String(offer.item_id || '');
    if (!part || !itemId) continue;
    if (allowedParts && !allowedParts.has(part)) continue;
    if (!groups.has(part)) groups.set(part, []);
    groups.get(part).push(offer);
  }

  const verify = [];
  let freshParts = 0;
  let dueOffers = 0;

  for (const [part, records] of groups) {
    let due = false;
    let expiredCount = 0;
    let earliest = null;
    for (const record of records) {
      const state = classifyGermanEvidence(record, now, maxAgeMs);
      if (state !== 'USABLE') {
        due = true;
        if (state === 'EXPIRED') expiredCount += 1;
        continue;
      }
      const expiry = evidenceExpiryAt(record, maxAgeMs);
      if (expiry !== null && expiry <= windowEnd) due = true;
      if (expiry !== null && (earliest === null || expiry < earliest)) earliest = expiry;
    }
    if (!due) {
      freshParts += 1;
      continue;
    }
    dueOffers += records.length;
    verify.push({
      part_number: part,
      reason: expiredCount > 0 ? 'EXPIRED' : 'EXPIRING',
      offers: records,
      item_ids: records.map(record => String(record.item_id || '')).filter(Boolean),
      german_buy_links: records.length,
      // A part with one listing loses its entire German buy surface when this
      // proof expires; a part with several listings keeps the others.
      single_listing: records.length === 1,
      earliest_expiry: earliest === null ? null : new Date(earliest).toISOString()
    });
  }

  verify.sort((a, b) => {
    // 1. Parts that would lose their only German buy link come first.
    if (a.single_listing !== b.single_listing) return a.single_listing ? -1 : 1;
    // 2. Proof that already expired must be re-proven before it can come back.
    if (a.reason !== b.reason) return a.reason === 'EXPIRED' ? -1 : 1;
    // 3. Then the proof that runs out first.
    const left = Date.parse(a.earliest_expiry || '') || 0;
    const right = Date.parse(b.earliest_expiry || '') || 0;
    return left - right || a.part_number.localeCompare(b.part_number);
  });

  const maxParts = Number.isFinite(Number(options.maxParts)) && Number(options.maxParts) > 0
    ? Math.floor(Number(options.maxParts))
    : null;

  return {
    verify: maxParts ? verify.slice(0, maxParts) : verify,
    parts_total: groups.size,
    parts_due: verify.length,
    parts_fresh: freshParts,
    offers_due: dueOffers
  };
}

/**
 * Translates the due backlog into a per-run batch and tells whether the
 * remaining eBay quota can carry it before the earliest proof expires.
 *
 * The 30-day evidence lifetime is a rolling window: a store whose proof was all
 * written on one day becomes due on one day. Planning only "everything that is
 * due" on a weekly cadence therefore cannot clear that backlog in time. This
 * spreads the backlog over the days that are actually left, so a daily run
 * refreshes `parts_per_day_required` parts instead of the whole cliff at once.
 *
 * @param {{ verify?: Array<Object>, parts_due?: number, parts_total?: number, offers_due?: number }} plan
 * @param {{ now?: number, maxAgeMs?: number, queriesPerPart?: number, quotaRemaining?: number|null, quota?: Object|null, reserve?: number, perDay?: 'auto'|'all'|number }} [options]
 */
export function planGermanRefreshCapacity(plan, options = {}) {
  const now = options.now ?? Date.now();
  const maxAgeMs = options.maxAgeMs ?? DE_EVIDENCE_MAX_AGE_MS;
  const maxAgeDays = Math.max(1, Math.round(maxAgeMs / DAY_MS));
  const queriesPerPart = Math.max(1, Math.min(MAX_QUERIES_PER_PART, Math.floor(Number(options.queriesPerPart) || DEFAULT_QUERIES_PER_PART)));
  const reserve = Number.isFinite(Number(options.reserve)) ? Math.max(0, Number(options.reserve)) : QUOTA_RESERVE;
  const quota = options.quota && typeof options.quota === 'object' ? options.quota : null;
  const quotaRemaining = Number.isFinite(Number(options.quotaRemaining))
    ? Number(options.quotaRemaining)
    : (quota && quota.search_quota && Number.isFinite(Number(quota.search_quota.remaining)) ? Number(quota.search_quota.remaining) : null);
  const callsAvailable = quotaRemaining === null ? null : Math.max(0, quotaRemaining - reserve);

  const entries = plan && Array.isArray(plan.verify) ? plan.verify : [];
  const partsDue = Number.isFinite(Number(plan && plan.parts_due)) ? Number(plan.parts_due) : entries.length;
  const partsTotal = Number.isFinite(Number(plan && plan.parts_total)) ? Number(plan.parts_total) : partsDue;
  const offersDue = Number.isFinite(Number(plan && plan.offers_due)) ? Number(plan.offers_due) : 0;

  let earliest = null;
  let lastExpiry = null;
  for (const entry of entries) {
    const at = Date.parse(entry && entry.earliest_expiry ? entry.earliest_expiry : '');
    if (!Number.isFinite(at)) continue;
    if (earliest === null || at < earliest) earliest = at;
    if (lastExpiry === null || at > lastExpiry) lastExpiry = at;
  }

  const daysLeft = earliest === null ? null : Math.floor((earliest - now) / DAY_MS);
  const horizonDays = daysLeft === null || daysLeft < 1 ? 1 : daysLeft;
  const partsPerDayRequired = partsDue === 0 ? 0 : Math.ceil(partsDue / horizonDays);
  const perDay = options.perDay ?? 'auto';
  const partsPlanned = partsDue === 0
    ? 0
    : Math.min(
      partsDue,
      perDay === 'all'
        ? partsDue
        : (typeof perDay === 'number' && Number.isFinite(perDay) && perDay > 0
          ? Math.floor(perDay)
          : Math.max(1, partsPerDayRequired))
    );
  const callsPlanned = partsPlanned * queriesPerPart;

  return {
    parts_total: partsTotal,
    parts_due: partsDue,
    offers_due: offersDue,
    days_left: daysLeft,
    horizon_days: horizonDays,
    parts_per_day_required: partsPerDayRequired,
    // Steady state: with evidence spread evenly, this many parts must be
    // re-proven every day to keep the whole set inside the lifetime.
    parts_per_day_sustainable: Math.ceil(partsTotal / maxAgeDays),
    parts_planned: partsPlanned,
    calls_per_part: queriesPerPart,
    calls_planned: callsPlanned,
    quota_remaining: quotaRemaining,
    reserve,
    calls_available: callsAvailable,
    sufficient: callsAvailable === null ? null : callsPlanned <= callsAvailable,
    max_age_days: maxAgeDays,
    earliest_expiry: earliest === null ? null : new Date(earliest).toISOString(),
    last_expiry: lastExpiry === null ? null : new Date(lastExpiry).toISOString(),
    daily_runs_required: partsPerDayRequired > 0 && (daysLeft === null || daysLeft < maxAgeDays)
  };
}

/**
 * New proof requires a successful, HTTP 200 answer from the German delivery
 * search. Anything else keeps the existing record exactly as it is.
 *
 * @param {Object} result
 * @returns {boolean}
 */
export function shouldAcceptRefreshedEvidence(result) {
  if (!result || typeof result !== 'object') return false;
  if (result.success !== true) return false;
  if (Number(result.http_status) !== 200) return false;
  return Array.isArray(result.items);
}

/**
 * @param {Object} offer
 * @param {Object} entry plan entry
 * @param {Object} result Browse answer
 * @param {number} now
 * @returns {Object} refreshed copy, only the German fields replaced
 */
export function refreshedGermanRecord(offer, entry, result, now = Date.now()) {
  const at = new Date(now).toISOString();
  const previous = offer.shipping_evidence_de && typeof offer.shipping_evidence_de === 'object'
    ? offer.shipping_evidence_de
    : {};
  return {
    ...offer,
    ships_to_de: true,
    shipping_status_de: DE_SHIPPING_STATUS.CONFIRMED,
    shipping_evidence_de: {
      ...previous,
      source: previous.source || 'BROWSE_DELIVERY_COUNTRY_FILTER',
      delivery_country: 'DE',
      filter: previous.filter || 'deliveryCountry:DE',
      marketplace: previous.marketplace || DE_MARKETPLACE,
      confirmed: true,
      confirmed_at: at,
      api_status: Number(result.http_status) || 200,
      item_count: Array.isArray(result.items) ? result.items.length : (Number(previous.item_count) || 0),
      query: typeof result.query === 'string' ? result.query : (previous.query || '')
    },
    last_shipping_verified_de: at,
    de_activation: {
      ...(offer.de_activation && typeof offer.de_activation === 'object' ? offer.de_activation : {}),
      status: DE_SHIPPING_STATUS.CONFIRMED,
      last_refresh_at: at,
      refresh_reason: entry.reason,
      refresh_source: DE_EVIDENCE_REFRESH_SOURCE
    }
  };
}

/**
 * Identity of the record a German proof belongs to.
 *
 * The marketplace is part of the key on purpose: the store holds the same eBay
 * listing once per marketplace (EBAY_NL and EBAY_DE). Without it, refreshing the
 * German twin would also stamp the Dutch record with `ships_to_de: true` and
 * German evidence, which was never verified for that marketplace record.
 *
 * @param {Object} offer
 * @returns {string}
 */
function germanEvidenceKey(offer) {
  const marketplace = String((offer && offer.marketplace) || '').toUpperCase();
  return `${String((offer && offer.item_id) || '')}|${toPartKey(offer && offer.part_number)}|${marketplace}`;
}

/**
 * Applies one Browse answer to the flat offer list.
 *
 * Records whose listing the answer did not return keep their old evidence
 * (including an old timestamp), so an expired proof stays expired and can never
 * be republished as current. No record is added or removed.
 *
 * @param {Array<Object>} offers
 * @param {Object} entry plan entry
 * @param {Object} result Browse answer
 * @param {{ now?: number }} [options]
 * @returns {{ offers: Array<Object>, refreshed: number, not_returned: number, accepted: boolean, reason: string }}
 */
export function applyGermanEvidenceRefreshResult(offers, entry, result, options = {}) {
  const list = Array.isArray(offers) ? offers : [];
  const now = options.now ?? Date.now();
  const entryOffers = entry && Array.isArray(entry.offers) ? entry.offers : [];
  if (!shouldAcceptRefreshedEvidence(result)) {
    return {
      offers: list,
      refreshed: 0,
      not_returned: entryOffers.length,
      accepted: false,
      reason: (result && Array.isArray(result.errors) && result.errors[0]) || 'NO_CONFIRMED_BROWSE_ANSWER'
    };
  }

  const returned = new Set(result.items
    .map(item => (item && typeof item === 'object' ? String(item.item_id || '') : ''))
    .filter(Boolean));
  const targets = new Set(entryOffers.map(germanEvidenceKey));

  let refreshed = 0;
  let notReturned = 0;
  const next = list.map((offer) => {
    if (!offer || typeof offer !== 'object') return offer;
    const key = germanEvidenceKey(offer);
    if (!targets.has(key)) return offer;
    if (!returned.has(String(offer.item_id || ''))) {
      notReturned += 1;
      return offer;
    }
    refreshed += 1;
    return refreshedGermanRecord(offer, entry, result, now);
  });

  return {
    offers: next,
    refreshed,
    not_returned: notReturned,
    accepted: true,
    reason: refreshed > 0 ? 'REFRESHED' : 'NOT_RETURNED'
  };
}

/**
 * Keeps the refresh inside the eBay quota the account actually has left.
 *
 * @param {{ budget?: number, quota?: Object|null, reserve?: number }} [options]
 */
export function resolveRefreshBudget(options = {}) {
  const requested = Number.isFinite(Number(options.budget)) && Number(options.budget) > 0
    ? Math.floor(Number(options.budget))
    : 0;
  const quota = options.quota && typeof options.quota === 'object' ? options.quota : null;
  const remaining = quota && quota.search_quota && Number.isFinite(Number(quota.search_quota.remaining))
    ? Number(quota.search_quota.remaining)
    : null;
  if (remaining === null) {
    return { limit: requested, source: 'REQUESTED', quota_remaining: null, reserve: null, measured: false };
  }
  const reserve = Number.isFinite(Number(options.reserve)) ? Math.max(0, Number(options.reserve)) : QUOTA_RESERVE;
  const available = Math.max(0, remaining - reserve);
  return {
    limit: Math.min(requested, available),
    source: 'QUOTA_AWARE',
    quota_remaining: remaining,
    reserve,
    measured: true
  };
}

/**
 * The only fields a refresh or a carry-over may ever change on a record.
 * Product match, price, title, affiliate URL and every Dutch fact stay as they
 * are: the German delivery fact is the single fact this pipeline owns.
 */
export const DE_EVIDENCE_FIELDS = Object.freeze([
  'ships_to_de',
  'shipping_status_de',
  'shipping_evidence_de',
  'last_shipping_verified_de',
  'de_activation'
]);

/**
 * @param {Object} offer
 * @returns {number|null} epoch ms of the confirmed German proof, null when absent
 */
export function germanEvidenceTimestamp(offer) {
  const evidence = offer && typeof offer === 'object' ? offer.shipping_evidence_de : null;
  const at = Date.parse(evidence && evidence.confirmed_at ? evidence.confirmed_at : '');
  return Number.isFinite(at) ? at : null;
}

/**
 * Carries the German evidence of an earlier, not yet merged refresh into the
 * base store before a new run starts.
 *
 * The daily job opens a pull request. Until that pull request is merged the
 * evidence it proved lives only on the automation branch. A next run that
 * starts from `main` would silently overwrite it, so the newest confirmation of
 * every listing is copied over first. Only the German fields of a record that
 * already exists on both sides can change: a newer proof wins, an older or
 * incomplete one is ignored, and no record is added or removed.
 *
 * @param {Array<Object>} baseOffers offers of the store the run starts from
 * @param {Array<Object>} incomingOffers offers of the open refresh branch
 * @returns {{ offers: Array<Object>, adopted: number, kept: number, without_proof: number, unknown: number }}
 */
export function mergeNewerGermanEvidence(baseOffers, incomingOffers) {
  const base = Array.isArray(baseOffers) ? baseOffers : [];
  const incoming = Array.isArray(incomingOffers) ? incomingOffers : [];
  const best = new Map();

  for (const offer of incoming) {
    if (!offer || typeof offer !== 'object') continue;
    // Wave 10M: only EBAY_DE records may carry German delivery proof. Older
    // refresh branches also contained touched EBAY_NL records with stale
    // German fields; those are never adopted (nor do they change NL facts).
    if (String(offer.marketplace || offer.marketplace_id || '').toUpperCase() !== DE_MARKETPLACE) continue;
    const itemId = String(offer.item_id || '');
    const part = toPartKey(offer.part_number);
    if (!itemId || !part) continue;
    const at = germanEvidenceTimestamp(offer);
    if (at === null) continue;
    const key = germanEvidenceKey(offer);
    const existing = best.get(key);
    if (!existing || at > existing.at) best.set(key, { offer, at });
  }

  let adopted = 0;
  let kept = 0;
  let withoutProof = 0;
  let unknown = 0;

  const offers = base.map((offer) => {
    if (!offer || typeof offer !== 'object') return offer;
    if (String(offer.marketplace || offer.marketplace_id || '').toUpperCase() !== DE_MARKETPLACE) {
      unknown += 1;
      return offer;
    }
    const key = germanEvidenceKey(offer);
    const candidate = best.get(key);
    if (!candidate) {
      unknown += 1;
      return offer;
    }
    const currentAt = germanEvidenceTimestamp(offer);
    if (currentAt !== null && candidate.at <= currentAt) {
      kept += 1;
      return offer;
    }
    const carried = candidate.offer;
    if (carried.shipping_evidence_de && carried.shipping_evidence_de.confirmed !== true) {
      withoutProof += 1;
      return offer;
    }
    adopted += 1;
    const next = { ...offer };
    for (const field of DE_EVIDENCE_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(carried, field)) next[field] = carried[field];
    }
    return next;
  });

  return { offers, adopted, kept, without_proof: withoutProof, unknown };
}

/**
 * True when the German evidence must be refreshed before the current proof
 * runs out (used by the launch-readiness report).
 *
 * @param {ReturnType<typeof summarizeGermanEvidence>} summary
 * @param {number} [warningDays]
 */
export function isEvidenceRefreshDue(summary, warningDays = DEFAULT_REFRESH_WARNING_DAYS) {
  if (!summary || typeof summary !== 'object') return true;
  if (summary.expired > 0 || summary.invalid > 0) return true;
  if (summary.usable === 0) return true;
  return summary.runway_days === null || summary.runway_days < warningDays;
}
