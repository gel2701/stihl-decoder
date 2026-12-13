/**
 * src/affiliate/AmazonRollingRenewal.js
 *
 * Phase DE-16 — a rolling renewal plan for the German Amazon.de proof.
 *
 * DE-15 measured every ACTIVE German Amazon.de record in one pass, so 1.657
 * proofs now expire on the same day (11 January 2027). A second full pass would
 * only move that cliff thirty days further. This module turns the proof set into
 * a rolling schedule instead:
 *
 *   - a proof is renewed inside the last part of its validity, not as early as
 *     possible and never after it expired,
 *   - the daily work never exceeds the measured browser capacity,
 *   - inside one expiry day the parts whose only German buy option it is come
 *     first, so a missed day costs the least,
 *   - the new expiry dates fan out over several weeks instead of one day.
 *
 * It plans only. A proof is renewed by a live German delivery observation
 * (`scripts/de14_evidence_batch.cjs` measures, `scripts/amazon_de_refresh.mjs`
 * applies); this file never invents a date and never writes a registry.
 */

import { MAX_GERMAN_EVIDENCE_AGE_MS } from './VerifiedOfferRegistry.js';
import { DE14_DAY_MS } from './AmazonEvidenceContinuity.js';
import { DE14_RETRY_AFTER_DAYS } from '../../scripts/de14_evidence_queue.mjs';

export const DE16_PHASE = 'DE-16';
/** Measured ceiling of the authorized browser: about 88 ASINs per day in three runs. */
export const DE16_DEFAULT_CAPACITY_PER_DAY = 88;
/** Finish this many days before the last deadline, so one skipped day is survivable. */
export const DE16_DEFAULT_MARGIN_DAYS = 2;
/** A failed measurement stays out of the plan for the existing cooldown. */
export { DE14_RETRY_AFTER_DAYS as DE16_RETRY_AFTER_DAYS };

const DAY_MS = DE14_DAY_MS;
const MAX_AGE_DAYS = Math.round(MAX_GERMAN_EVIDENCE_AGE_MS / DAY_MS);

/** @param {number} ms */
export const phase16Day = ms => new Date(ms).toISOString().slice(0, 10);
/** @param {string} date */
export const phase16DayMs = date => Date.parse(`${date}T00:00:00.000Z`);
const addDays = (date, days) => phase16Day(phase16DayMs(date) + days * DAY_MS);

/**
 * Builds the rolling schedule for every working German proof.
 *
 * The assignment is deadline driven and greedy: the proof that runs out first is
 * planned first, and each day receives at most `capacityPerDay` proofs. The
 * schedule starts as late as the capacity allows, so no proof is rewritten days
 * earlier than necessary, and it ends `marginDays` before the last deadline.
 *
 * @param {Object} audit result of `buildEvidenceAudit`
 * @param {{ now?: number, capacityPerDay?: number, marginDays?: number, today?: string }} [options]
 * @returns {Object}
 */
export function buildRollingRenewalPlan(audit, options = {}) {
  const now = Number.isFinite(options.now) ? options.now : Date.parse(audit && audit.now);
  const at = Number.isFinite(now) ? now : Date.now();
  const today = options.today || phase16Day(at);
  const capacityPerDay = Number(options.capacityPerDay) > 0
    ? Math.floor(Number(options.capacityPerDay))
    : DE16_DEFAULT_CAPACITY_PER_DAY;
  const marginDays = Number.isFinite(options.marginDays)
    ? Math.max(0, Math.floor(options.marginDays))
    : DE16_DEFAULT_MARGIN_DAYS;
  const atRisk = new Set((audit && audit.risk && Array.isArray(audit.risk.part_numbers))
    ? audit.risk.part_numbers
    : []);
  const records = Array.isArray(audit && audit.records) ? audit.records : [];
  const missing = records.filter(record => record.status === 'MISSING');

  // Only proof that still works, or proof that already ran out, can be renewed.
  // A record without any German fact needs a new identification first and stays
  // in its own workstock (see `missing_workstock` below).
  const candidates = records
    .filter(record => record.status === 'USABLE' || record.status === 'EXPIRED')
    .map(record => {
      const expired = record.status === 'EXPIRED';
      const deadline = expired || record.expires_ms === null ? today : phase16Day(record.expires_ms);
      return {
        asin: record.asin,
        part_number: record.part_number,
        state: record.status,
        evidence_at: record.evidence_at,
        expires_at: record.expires_at,
        deadline,
        only_german_option: record.german_options === 1,
        at_risk: atRisk.has(record.part_number)
      };
    });

  // Overdue proof first, then the earliest expiry, then the part whose only
  // German buy option it is, so within one deadline the riskiest proof is
  // measured first.
  candidates.sort((a, b) => (a.deadline.localeCompare(b.deadline))
    || ((a.state === 'EXPIRED' ? 0 : 1) - (b.state === 'EXPIRED' ? 0 : 1))
    || (Number(b.only_german_option) - Number(a.only_german_option))
    || a.asin.localeCompare(b.asin));

  const total = candidates.length;
  const daysNeeded = total === 0 ? 0 : Math.ceil(total / capacityPerDay);
  const lastDeadline = candidates.reduce((max, item) => (item.deadline > max ? item.deadline : max), today);
  const endDate = addDays(lastDeadline, -marginDays);
  // The window is as late as the capacity allows. It is never pulled forward by
  // a single early deadline: that would renew a fresh proof weeks too early.
  let startDate = daysNeeded === 0 ? today : addDays(endDate, -(daysNeeded - 1));
  if (startDate < today) startDate = today;
  // Work that is already due cannot keep the margin, so the margin is only
  // measured against a day that is still ahead of us.
  const reachableEnd = endDate < today ? today : endDate;

  const dayCount = new Map();
  const dayEntries = new Map();
  const unscheduled = [];
  const addToDay = (date, entry) => {
    if (!dayEntries.has(date)) dayEntries.set(date, []);
    dayEntries.get(date).push(entry);
    dayCount.set(date, (dayCount.get(date) || 0) + 1);
  };
  const free = date => (dayCount.get(date) || 0) < capacityPerDay;

  // Proof whose own deadline falls before the window gets its own slot between
  // today and that deadline, as late as possible, so it is never renewed after it
  // expired and never weeks early either.
  const beforeWindow = candidates.filter(candidate => candidate.deadline < startDate);
  const inWindow = candidates.filter(candidate => candidate.deadline >= startDate);
  for (const candidate of beforeWindow) {
    let placed = false;
    for (let date = candidate.deadline; date >= today; date = addDays(date, -1)) {
      if (!free(date)) continue;
      addToDay(date, candidate);
      placed = true;
      break;
    }
    if (!placed) unscheduled.push({ ...candidate, reason: 'DEADLINE_PASSED' });
  }

  let index = 0;
  for (let offset = 0; index < inWindow.length; offset += 1) {
    const date = addDays(startDate, offset);
    while (index < inWindow.length && free(date)) {
      const candidate = inWindow[index];
      if (candidate.deadline < date) {
        // The plan reached this day too late: report it as late work instead of
        // pretending the proof was renewed in time.
        unscheduled.push({ ...candidate, reason: 'DEADLINE_PASSED' });
        index += 1;
        continue;
      }
      addToDay(date, candidate);
      index += 1;
    }
    if (index >= inWindow.length) break;
  }

  const schedule = [...dayEntries.keys()]
    .sort((a, b) => a.localeCompare(b))
    .map((date) => {
      const entries = dayEntries.get(date);
      return {
        date,
        count: entries.length,
        only_german_option: entries.filter(entry => entry.only_german_option).length,
        at_risk: entries.filter(entry => entry.at_risk).length,
        renewed_until: addDays(date, MAX_AGE_DAYS),
        asins: entries.map(entry => entry.asin),
        entries
      };
    });

  // Which day each proof expires on after its renewal: the new spread.
  const afterByDay = new Map();
  for (const day of schedule) {
    afterByDay.set(day.renewed_until, (afterByDay.get(day.renewed_until) || 0) + day.count);
  }
  const beforeByDay = new Map();
  for (const record of records) {
    if (record.status !== 'USABLE' && record.status !== 'EXPIRED') continue;
    const key = record.expires_at ? record.expires_at.slice(0, 10) : today;
    beforeByDay.set(key, (beforeByDay.get(key) || 0) + 1);
  }
  const peakOf = map => [...map.entries()].reduce(
    (best, [date, count]) => (count > best.proofs ? { date, proofs: count } : best),
    { date: null, proofs: 0 }
  );

  const lastScheduled = schedule.length > 0 ? schedule[schedule.length - 1].date : null;
  const endsAfterDeadline = Boolean(lastScheduled) && lastScheduled > reachableEnd;
  const capacitySufficient = unscheduled.length === 0 && !endsAfterDeadline;

  return {
    phase: DE16_PHASE,
    generated_at: new Date(at).toISOString(),
    today,
    max_age_days: MAX_AGE_DAYS,
    capacity: {
      per_day: capacityPerDay,
      runs_per_day_estimate: Math.ceil(capacityPerDay / 34),
      days_of_work: daysNeeded,
      margin_days: marginDays,
      first_renewal_date: schedule.length > 0 ? schedule[0].date : null,
      last_renewal_date: schedule.length > 0 ? schedule[schedule.length - 1].date : null,
      planned_until: lastDeadline,
      start_date: daysNeeded === 0 ? null : startDate,
      capacity_sufficient: capacitySufficient,
      // The rate that keeps the spread after the first cycle closes.
      steady_state_per_day: Math.ceil(total / MAX_AGE_DAYS)
    },
    proofs: {
      to_renew: total,
      only_german_option: candidates.filter(entry => entry.only_german_option).length,
      already_expired: candidates.filter(entry => entry.state === 'EXPIRED').length,
      unscheduled: unscheduled.length
    },
    before: {
      expiry_by_day: [...beforeByDay.entries()].sort((a, b) => a[0].localeCompare(b[0]))
        .map(([date, proofs]) => ({ date, proofs })),
      peak: peakOf(beforeByDay)
    },
    after: {
      expiry_by_day: [...afterByDay.entries()].sort((a, b) => a[0].localeCompare(b[0]))
        .map(([date, proofs]) => ({ date, proofs })),
      peak: peakOf(afterByDay)
    },
    // The schedule keeps its entries: a run reads them and `renewalEntriesDueOn`
    // catches up the days it skipped.
    schedule,
    unscheduled,
    // The workstock without any German proof: it needs a new identification, not
    // a new date, so it is never part of the schedule.
    missing_workstock: {
      records: missing.length,
      part_numbers: [...new Set(missing.map(record => record.part_number))],
      retry_after_days: DE14_RETRY_AFTER_DAYS,
      rule: 'Retry only after the cooldown and only when a different seller or an alternative listing may exist. A failed result is reused, never re-measured in a loop.'
    },
    rules: [
      'A proof is renewed only by a live German delivery observation.',
      'No proof is renewed after its expiry day; a missed deadline is reported.',
      'No day receives more proofs than the measured browser capacity.',
      'A record without any German proof stays NEEDS_EVIDENCE until a new identification exists.'
    ],
    fail_closed: true
  };
}

/**
 * The entries a run must measure on `date`: everything scheduled for that day and
 * everything the plan already passed. A run that was skipped therefore catches up
 * instead of jumping over the older work.
 *
 * @param {Object} plan output of `buildRollingRenewalPlan`
 * @param {string} [date] ISO day, default the plan's `today`
 * @returns {Array<Object>}
 */
export function renewalEntriesDueOn(plan, date) {
  const day = date || (plan && plan.today);
  const due = [];
  for (const stop of (plan && Array.isArray(plan.schedule) ? plan.schedule : [])) {
    if (day && stop.date > day) break;
    for (const entry of stop.entries || []) due.push({ ...entry, renewal_date: stop.date });
  }
  for (const entry of (plan && Array.isArray(plan.unscheduled) ? plan.unscheduled : [])) {
    due.push({ ...entry, renewal_date: entry.deadline });
  }
  return due;
}

/**
 * Splits the due entries into work that may be measured now and work that the
 * cooldown still blocks, using the measurement ledger. A measurement without a
 * German proof keeps the record in `blocked` until the cooldown ends; it never
 * counts as renewed.
 *
 * @param {Array<Object>} due
 * @param {Object|null} ledger
 * @param {{ now?: number, retryAfterDays?: number }} [options]
 * @returns {{ ready: Array<Object>, blocked: Array<Object> }}
 */
export function splitByCooldown(due, ledger, options = {}) {
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const retryAfterDays = Number(options.retryAfterDays) > 0
    ? Number(options.retryAfterDays)
    : DE14_RETRY_AFTER_DAYS;
  const lastAttempt = new Map();
  for (const result of (ledger && Array.isArray(ledger.results) ? ledger.results : [])) {
    const at = Date.parse(result.checked_at || '');
    if (!Number.isFinite(at)) continue;
    const asin = String(result.asin || '').toUpperCase();
    if (!lastAttempt.has(asin) || at > lastAttempt.get(asin).at) {
      lastAttempt.set(asin, { at, deliverable: result.deliverable === true });
    }
  }

  const ready = [];
  const blocked = [];
  for (const entry of Array.isArray(due) ? due : []) {
    const seen = lastAttempt.get(String(entry.asin || '').toUpperCase());
    if (seen && seen.deliverable !== true && now - seen.at < retryAfterDays * DAY_MS) {
      blocked.push({
        ...entry,
        retry_after: new Date(seen.at + retryAfterDays * DAY_MS).toISOString()
      });
      continue;
    }
    ready.push(entry);
  }
  return { ready, blocked };
}
