/**
 * src/affiliate/AmazonEvidenceContinuity.js
 *
 * Phase DE-14 — continuity of the Amazon.de delivery proof.
 *
 * The German buy button of an Amazon.de offer needs a German delivery fact that
 * is at most 30 days old (`MAX_GERMAN_EVIDENCE_AGE_MS`). DE-13 renewed 39 proofs
 * by hand; this module turns the remaining backlog into a measured plan:
 *
 *   - audit per record: usable, inside 7/14/21 days, expired, missing,
 *   - which parts would lose their only German buy option,
 *   - how many proofs must be renewed per day to survive the first expiry,
 *   - a priority queue that a restartable batch can walk.
 *
 * The rules of `AmazonDeEvidenceRefresh.js` stay in force: only a live German
 * delivery observation renews a proof, nothing is extended, nothing is
 * activated, no Dutch fact is touched. This file only measures and orders.
 */

import {
  AMAZON_DE_MARKETPLACE,
  amazonGermanEvidenceTimestamp,
  classifyAmazonGermanEvidence
} from './AmazonDeEvidenceRefresh.js';
import { MAX_GERMAN_EVIDENCE_AGE_MS } from './VerifiedOfferRegistry.js';

export const DE14_DAY_MS = 24 * 60 * 60 * 1000;
/** Extra room on top of the strict minimum, so one missed day never costs a button. */
export const DE14_SAFETY_MARGIN = 0.25;
export const DE14_WINDOW_DAYS = Object.freeze([7, 14, 21]);

/**
 * Priority order of the queue. A part that would lose its only German buy
 * option comes first, then the proof that runs out first, and only after that
 * the records that never had a German proof.
 */
export const DE14_PRIORITIES = Object.freeze([
  'SINGLE_GERMAN_OPTION_AT_RISK',
  'EXPIRING_7_DAYS',
  'EXPIRING_14_DAYS',
  'EXPIRING_21_DAYS',
  'EXPIRING_LATER',
  'MISSING_GERMAN_PROOF'
]);

const cleanPart = value => String(value || '').replace(/[^0-9]/g, '');
const asinOf = value => String(value || '').trim().toUpperCase();
const isActive = offer => String(offer && offer.status || '').toUpperCase() === 'ACTIVE';
const hasGermanDelivery = offer => Boolean(offer)
  && (offer.ships_to_de === true || offer.shipping_status_de === 'SHIPS_TO_DE_CONFIRMED');

/**
 * The direct German buy options per part number: an ACTIVE Amazon.de record with
 * a German delivery fact, or an ACTIVE eBay.de record that is a direct offer.
 * A record without a German fact is not a buy option, so it never hides the risk
 * of losing the only one.
 *
 * @param {Array<Object>} amazonOffers
 * @param {Array<Object>} [ebayOffers]
 * @returns {Map<string, number>}
 */
export function countGermanOptionsByPart(amazonOffers, ebayOffers = []) {
  const counts = new Map();
  const add = part => {
    if (!part) return;
    counts.set(part, (counts.get(part) || 0) + 1);
  };

  for (const offer of Array.isArray(amazonOffers) ? amazonOffers : []) {
    if (String(offer.marketplace || '').toLowerCase() !== AMAZON_DE_MARKETPLACE) continue;
    if (!isActive(offer) || offer.public_display_blocked === true || offer.pilot_active === false) continue;
    if (!hasGermanDelivery(offer)) continue;
    add(cleanPart(offer.part_number));
  }
  for (const offer of Array.isArray(ebayOffers) ? ebayOffers : []) {
    if (String(offer.marketplace || '').toUpperCase() !== 'EBAY_DE') continue;
    if (!isActive(offer) || offer.is_direct === false) continue;
    if (offer.decision && offer.decision !== 'ACCEPT') continue;
    if (!hasGermanDelivery(offer)) continue;
    add(cleanPart(offer.part_number));
  }
  return counts;
}

/**
 * Record-level audit of the German Amazon.de proof.
 *
 * @param {Array<Object>} offers
 * @param {{ now?: number, ebayOffers?: Array<Object> }} [options]
 * @returns {Object}
 */
export function buildEvidenceAudit(offers, options = {}) {
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const list = Array.isArray(offers) ? offers : [];
  const germanOptions = countGermanOptionsByPart(list, options.ebayOffers || []);

  const records = [];
  for (const offer of list) {
    if (String(offer.marketplace || '').toLowerCase() !== AMAZON_DE_MARKETPLACE) continue;
    if (!isActive(offer)) continue;
    const at = amazonGermanEvidenceTimestamp(offer);
    // `windowDays: 0` keeps USABLE for every working proof, so the buckets below
    // are the only place where the 7/14/21-day horizon is applied.
    const state = classifyAmazonGermanEvidence(offer, now, { maxAgeMs: MAX_GERMAN_EVIDENCE_AGE_MS, windowDays: 0 });
    const expiresMs = Number.isFinite(at) ? at + MAX_GERMAN_EVIDENCE_AGE_MS : null;
    const part = cleanPart(offer.part_number);
    records.push({
      asin: asinOf(offer.asin),
      part_number: part,
      status: state,
      evidence_at: Number.isFinite(at) ? new Date(at).toISOString() : null,
      expires_at: expiresMs === null ? null : new Date(expiresMs).toISOString(),
      expires_ms: expiresMs,
      days_to_expiry: expiresMs === null ? null : Math.floor((expiresMs - now) / DE14_DAY_MS),
      german_options: germanOptions.get(part) || 0
    });
  }

  const usable = records.filter(record => record.status === 'USABLE');
  const expired = records.filter(record => record.status === 'EXPIRED');
  const missing = records.filter(record => record.status === 'MISSING');

  const within = days => usable.filter(record => record.expires_ms - now <= days * DE14_DAY_MS).length;

  const expiryByDay = new Map();
  for (const record of [...usable, ...expired]) {
    const day = record.expires_at.slice(0, 10);
    if (!expiryByDay.has(day)) expiryByDay.set(day, { date: day, proofs: 0, amazon_de: 0 });
    const row = expiryByDay.get(day);
    row.proofs += 1;
    row.amazon_de += 1;
  }

  // A part loses its only German buy option when exactly one ACTIVE German offer
  // covers it and that offer's proof is expired, missing or about to expire.
  const atRisk = records.filter(record => record.german_options === 1 && (
    record.status !== 'USABLE' || record.expires_ms - now <= 21 * DE14_DAY_MS
  ));
  const singleOnly = records.filter(record => record.german_options === 1);

  const nextExpiry = usable.length > 0
    ? Math.min(...usable.map(record => record.expires_ms))
    : (expired.length > 0 ? Math.max(...expired.map(record => record.expires_ms)) : null);

  // How many proofs enter the 21-day window on each coming day. A flat zero in
  // the buckets above only means "nothing due yet": this forecast shows the day
  // the first cliff enters the horizon, so the daily rate can be checked against
  // the real workload instead of against today's emptiness.
  const windowForecast = [];
  const horizonDays = 21;
  const horizonMs = horizonDays * DE14_DAY_MS;
  for (let offset = 0; offset <= 30; offset += 1) {
    const from = now + offset * DE14_DAY_MS;
    const to = from + horizonMs;
    const entering = usable.filter(record => record.expires_ms > from && record.expires_ms <= to).length;
    windowForecast.push({ date: new Date(from).toISOString().slice(0, 10), in_window: entering });
  }

  return {
    now: new Date(now).toISOString(),
    max_age_days: Math.round(MAX_GERMAN_EVIDENCE_AGE_MS / DE14_DAY_MS),
    active_german_amazon_records: records.length,
    states: {
      usable: usable.length,
      expiring_within_7: within(7),
      expiring_within_14: within(14),
      expiring_within_21: within(21),
      expired: expired.length,
      missing: missing.length
    },
    buckets: {
      within_7_days: within(7),
      within_14_days: within(14),
      within_21_days: within(21)
    },
    expires_by_day: [...expiryByDay.values()].sort((a, b) => a.date.localeCompare(b.date)),
    window_forecast: windowForecast,
    first_expiry: nextExpiry === null ? null : new Date(nextExpiry).toISOString(),
    runway_days: nextExpiry === null ? null : Math.max(0, Math.floor((nextExpiry - now) / DE14_DAY_MS)),
    risk: {
      parts_with_a_single_german_option: new Set(singleOnly.map(record => record.part_number)).size,
      parts_that_lose_the_only_option_within_21_days: new Set(atRisk.map(record => record.part_number)).size,
      records: atRisk.length,
      part_numbers: [...new Set(atRisk.map(record => record.part_number))].sort()
    },
    needs_evidence: {
      records: missing.length,
      asins: missing.map(record => record.asin),
      part_numbers: [...new Set(missing.map(record => record.part_number))]
    },
    // Fail closed: every ACTIVE German record lands in exactly one state.
    states_sum_to_total: usable.length + expired.length + missing.length === records.length,
    records
  };
}

/**
 * Daily capacity for the renewal of the German proof.
 *
 * The strict minimum clears the backlog exactly before the first expiry. The
 * recommendation adds `DE14_SAFETY_MARGIN`, and the steady state keeps the same
 * rate after the backlog is gone, so the proof never falls back into a cliff.
 *
 * @param {Object} audit
 * @param {{ measuredPerRun?: number, runsPerDay?: number }} [options]
 * @returns {Object}
 */
export function planDailyCapacity(audit, options = {}) {
  const toRenew = audit.states.usable + audit.states.expired;
  const days = Math.max(1, Number(audit.runway_days) || 1);
  const requiredPerDay = Math.ceil(toRenew / days);
  const recommendedPerDay = Math.ceil(requiredPerDay * (1 + DE14_SAFETY_MARGIN));
  const measuredPerRun = Number(options.measuredPerRun) > 0 ? Math.floor(options.measuredPerRun) : null;
  const runsPerDay = Number(options.runsPerDay) > 0 ? Math.floor(options.runsPerDay) : 1;

  return {
    proofs_to_renew: toRenew,
    days_until_first_expiry: days,
    required_per_day: requiredPerDay,
    recommended_per_day: recommendedPerDay,
    safety_margin: DE14_SAFETY_MARGIN,
    steady_state_per_day: recommendedPerDay,
    // A run may be larger than one day of capacity: that headroom is what keeps
    // the plan alive when a run is skipped.
    max_per_run: recommendedPerDay * runsPerDay,
    measured_per_run: measuredPerRun,
    runs_per_day_available: measuredPerRun ? Math.floor(measuredPerRun / recommendedPerDay * 10) / 10 : null,
    catch_up_days: measuredPerRun ? Math.ceil(toRenew / (measuredPerRun * runsPerDay)) : null,
    spread_rule: 'Renew at most `max_per_run` proofs in one run and start with the earliest expiry, so renewed proofs land on different expiry dates instead of one new cliff 30 days later.'
  };
}

/**
 * The queue a restartable batch walks. Order: the only German buy option that is
 * at risk, then the earliest expiry, then the records without any German proof.
 *
 * @param {Object} audit
 * @param {{ limit?: number, now?: number }} [options]
 * @returns {{ entries: Array<Object>, total: number, by_priority: Object }}
 */
export function buildPriorityQueue(audit, options = {}) {
  const now = Number.isFinite(options.now) ? options.now : Date.parse(audit.now);
  const atRisk = new Set(audit.risk.part_numbers);
  const entries = [];

  for (const record of audit.records) {
    let priority = null;
    if (record.status === 'MISSING') {
      priority = 'MISSING_GERMAN_PROOF';
    } else if (record.status === 'EXPIRED') {
      priority = atRisk.has(record.part_number) ? 'SINGLE_GERMAN_OPTION_AT_RISK' : 'EXPIRING_7_DAYS';
    } else {
      const days = (record.expires_ms - now) / DE14_DAY_MS;
      if (record.german_options === 1 && days <= 21) priority = 'SINGLE_GERMAN_OPTION_AT_RISK';
      else if (days <= 7) priority = 'EXPIRING_7_DAYS';
      else if (days <= 14) priority = 'EXPIRING_14_DAYS';
      else if (days <= 21) priority = 'EXPIRING_21_DAYS';
      else priority = 'EXPIRING_LATER';
    }
    entries.push({
      asin: record.asin,
      part_number: record.part_number,
      priority,
      state: record.status,
      expires_at: record.expires_at,
      days_to_expiry: record.days_to_expiry,
      german_options: record.german_options
    });
  }

  const rank = new Map(DE14_PRIORITIES.map((name, index) => [name, index]));
  entries.sort((a, b) => (
    (rank.get(a.priority) - rank.get(b.priority))
    || ((a.expires_at || '9999').localeCompare(b.expires_at || '9999'))
    || a.asin.localeCompare(b.asin)
  ));

  const byPriority = {};
  for (const entry of entries) byPriority[entry.priority] = (byPriority[entry.priority] || 0) + 1;

  const limit = Number(options.limit) > 0 ? Math.floor(Number(options.limit)) : null;
  return {
    total: entries.length,
    by_priority: byPriority,
    entries: limit ? entries.slice(0, limit) : entries
  };
}
