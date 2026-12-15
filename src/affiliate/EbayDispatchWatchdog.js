/**
 * src/affiliate/EbayDispatchWatchdog.js
 *
 * Wave 10E §2 — pure, testable decision for the autonomous eBay daily dispatch.
 *
 * Measured defect (coordination block B8): the cron triggers of
 * `.github/workflows/dual-market-expansion.yml` have never produced a single
 * `event: schedule` run, while the other scheduled workflows of the same
 * repository (GSC, DE evidence refresh) run on time every day. GitHub's own
 * scheduler is therefore not the limit: the registration of this one workflow
 * is. The fix is a small, separate scheduled workflow that dispatches the daily
 * run when the window has no run yet.
 *
 * This module only decides. It never calls eBay, never writes the store and
 * never weakens the daily guard: one commercial batch per quota window is and
 * stays the rule.
 */

/** The workflow that performs the real daily commercial expansion. */
export const EBAY_DAILY_WORKFLOW_FILE = 'dual-market-expansion.yml';

/** eBay Browse quota resets at 08:00 UTC. The primary slot is 08:30 UTC. */
export const DEFAULT_RESET_HOUR_UTC = 8;
export const DEFAULT_PRIMARY_SLOT_MINUTE_UTC = 30;

const RUNNING_STATES = new Set([
  'queued',
  'in_progress',
  'waiting',
  'pending',
  'requested',
  'action_required'
]);

export const DISPATCH_REASONS = Object.freeze({
  BEFORE_PRIMARY_SLOT: 'BEFORE_PRIMARY_SLOT',
  RUN_IN_PROGRESS: 'RUN_IN_PROGRESS',
  WINDOW_ALREADY_HAS_RUN: 'WINDOW_ALREADY_HAS_RUN',
  NO_RUN_IN_WINDOW: 'NO_RUN_IN_WINDOW',
  INVALID_INPUT: 'INVALID_INPUT'
});

function toDate(value) {
  const date = value instanceof Date ? value : new Date(value || NaN);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Start of the active eBay quota window (08:00 UTC by default). Mirrors
 * `resolveQuotaWindowStart()` in DailyRunLedger so both use one definition.
 *
 * @param {Date|string|number} now
 * @param {number} [resetHourUtc]
 * @returns {string} ISO timestamp
 */
export function resolveDispatchWindowStart(now = new Date(), resetHourUtc = DEFAULT_RESET_HOUR_UTC) {
  const nowDate = toDate(now) || new Date();
  const hour = Math.max(0, Math.min(23, Math.floor(Number(resetHourUtc) || 0)));
  const start = new Date(Date.UTC(
    nowDate.getUTCFullYear(),
    nowDate.getUTCMonth(),
    nowDate.getUTCDate(),
    hour,
    0,
    0,
    0
  ));
  if (nowDate.getUTCHours() < hour) start.setUTCDate(start.getUTCDate() - 1);
  return start.toISOString();
}

/**
 * Decide whether the watchdog must dispatch the daily run.
 *
 * The watchdog is deliberately conservative:
 *  - it never dispatches before the primary slot of the window;
 *  - it never dispatches when the window already has a run, whatever its
 *    conclusion (a failed run is reported by the ledger, not retried in a loop);
 *  - it never looks at branch runs of another workflow.
 *
 * @param {Object} input
 * @param {Array<{databaseId?:number|string,event?:string,status?:string,conclusion?:string,createdAt?:string}>} [input.runs]
 * @param {Date|string|number} [input.now]
 * @param {number} [input.resetHourUtc]
 * @param {number} [input.primarySlotMinuteUtc]
 * @returns {{ should_dispatch: boolean, reason: string, window_start_utc: string, primary_slot_utc: string, runs_in_window: number, running_run_id: (number|string|null), last_run_in_window: Object|null }}
 */
export function evaluateDispatchWatchdog({
  runs = [],
  now = new Date(),
  resetHourUtc = DEFAULT_RESET_HOUR_UTC,
  primarySlotMinuteUtc = DEFAULT_PRIMARY_SLOT_MINUTE_UTC
} = {}) {
  const nowDate = toDate(now);
  if (!nowDate) {
    return {
      should_dispatch: false,
      reason: DISPATCH_REASONS.INVALID_INPUT,
      window_start_utc: '',
      primary_slot_utc: '',
      runs_in_window: 0,
      running_run_id: null,
      last_run_in_window: null
    };
  }

  const windowStartUtc = resolveDispatchWindowStart(nowDate, resetHourUtc);
  const primarySlot = new Date(Date.parse(windowStartUtc) + Math.max(0, primarySlotMinuteUtc) * 60 * 1000);
  const windowStartMs = Date.parse(windowStartUtc);

  const inWindow = (Array.isArray(runs) ? runs : [])
    .map(run => ({ run, created: toDate(run?.createdAt) }))
    .filter(entry => entry.created && entry.created.getTime() >= windowStartMs)
    .sort((a, b) => b.created.getTime() - a.created.getTime());

  const base = {
    window_start_utc: windowStartUtc,
    primary_slot_utc: primarySlot.toISOString(),
    runs_in_window: inWindow.length,
    running_run_id: null,
    last_run_in_window: inWindow.length > 0 ? inWindow[0].run : null
  };

  if (nowDate.getTime() < primarySlot.getTime()) {
    return { ...base, should_dispatch: false, reason: DISPATCH_REASONS.BEFORE_PRIMARY_SLOT };
  }

  const running = inWindow.find(entry => RUNNING_STATES.has(String(entry.run?.status || '').toLowerCase()));
  if (running) {
    return { ...base, should_dispatch: false, reason: DISPATCH_REASONS.RUN_IN_PROGRESS, running_run_id: running.run.databaseId ?? null };
  }

  if (inWindow.length > 0) {
    return { ...base, should_dispatch: false, reason: DISPATCH_REASONS.WINDOW_ALREADY_HAS_RUN };
  }

  return { ...base, should_dispatch: true, reason: DISPATCH_REASONS.NO_RUN_IN_WINDOW };
}

/**
 * The dispatch payload of the daily workflow. Kept here so the watchdog and its
 * tests use one list, and so the quota reserve never depends on a shell string.
 */
export function buildDispatchInputs({
  budget = 1400,
  maxSellers = 80,
  maxSellerPages = 10,
  maxParts = 350,
  maxDeGapParts = 450,
  maxEnrichments = 120
} = {}) {
  return {
    force_run: 'false',
    budget: String(budget),
    max_sellers: String(maxSellers),
    max_seller_pages: String(maxSellerPages),
    max_parts: String(maxParts),
    max_de_gap_parts: String(maxDeGapParts),
    max_enrichments: String(maxEnrichments),
    create_pr: 'true',
    auto_merge_after_ci: 'true'
  };
}
