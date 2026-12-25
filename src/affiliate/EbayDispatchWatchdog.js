/**
 * src/affiliate/EbayDispatchWatchdog.js
 *
 * Wave 10E §2 / Wave 10F §2 — pure, testable decision for the autonomous eBay
 * daily dispatch.
 *
 * Measured defect (coordination block B8): GitHub's cron in this repository
 * starts hours late or not at all. The Render dispatcher and the GitHub
 * watchdog therefore share one decision, outside GitHub's scheduler.
 *
 * Wave 10F corrections:
 *  - one central normaliser accepts both GitHub REST (`id`, `created_at`) and
 *    GitHub CLI (`databaseId`, `createdAt`) run objects;
 *  - the DailyRunLedger is the leading source for the quota window: a completed
 *    commercial batch blocks, an audit-only, skipped or recovery-only run does
 *    not, a failed run before API use may be retried once (bounded), a failed
 *    run after API use fails closed, and a batch waiting for publication gets a
 *    bounded recovery dispatch that spends no API calls;
 *  - every dispatch is bounded per window and separated by a cooldown, and
 *    missing or invalid information always fails closed.
 *
 * This module only decides. It never calls eBay, never writes the offer store
 * and never weakens the daily guard: one commercial batch per quota window is
 * and stays the rule.
 */

/** The workflow that performs the real daily commercial expansion. */
import { evaluateWindowCommercialFailures } from './DailyRunLedger.js';

export const EBAY_DAILY_WORKFLOW_FILE = 'dual-market-expansion.yml';

/** eBay Browse quota resets at 08:00 UTC. The primary slot is 08:30 UTC. */
export const DEFAULT_RESET_HOUR_UTC = 8;
export const DEFAULT_PRIMARY_SLOT_MINUTE_UTC = 30;

/** A window allows one commercial dispatch plus one safe retry at most. */
export const MAX_COMMERCIAL_DISPATCHES_PER_WINDOW = 2;
/** Publication recovery is allowed twice per window, without live API calls. */
export const MAX_RECOVERY_DISPATCHES_PER_WINDOW = 2;
/** Minimum time between two dispatch attempts, even across a restart. */
export const MIN_MINUTES_BETWEEN_DISPATCHES = 15;

const RUNNING_STATES = new Set([
  'queued',
  'in_progress',
  'waiting',
  'pending',
  'requested',
  'action_required'
]);

const COMPLETED_COMMERCIAL_OUTCOMES = new Set([
  'COMMERCIAL_RUN_COMPLETED',
  'COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS'
]);

const PENDING_PUBLICATION_OUTCOMES = new Set([
  'RELEASE_PENDING',
  'PUBLICATION_FAILED'
]);

const NON_COMMERCIAL_OUTCOMES = new Set(['AUDIT_ONLY', 'RECOVERY_ONLY', 'SKIPPED']);

export const DISPATCH_REASONS = Object.freeze({
  BEFORE_PRIMARY_SLOT: 'BEFORE_PRIMARY_SLOT',
  RUN_IN_PROGRESS: 'RUN_IN_PROGRESS',
  NO_RUN_IN_WINDOW: 'NO_RUN_IN_WINDOW',
  WINDOW_ALREADY_HAS_RUN: 'WINDOW_ALREADY_HAS_RUN',
  WINDOW_COMMERCIAL_COMPLETED: 'WINDOW_COMMERCIAL_COMPLETED',
  PUBLICATION_RECOVERY_WITHOUT_LIVE_API: 'PUBLICATION_RECOVERY_WITHOUT_LIVE_API',
  RECOVERY_LIMIT_REACHED: 'RECOVERY_LIMIT_REACHED',
  RECOVERY_NO_RUN_ID: 'RECOVERY_NO_RUN_ID',
  FAILED_BEFORE_API_RETRY: 'FAILED_BEFORE_API_RETRY',
  FAILED_AFTER_API_USE: 'FAILED_AFTER_API_USE',
  FAILED_WITHOUT_API_EVIDENCE: 'FAILED_WITHOUT_API_EVIDENCE',
  RUN_FAILED_WITHOUT_LEDGER: 'RUN_FAILED_WITHOUT_LEDGER',
  RUN_CANCELLED_WITHOUT_LEDGER: 'RUN_CANCELLED_WITHOUT_LEDGER',
  SKIPPED_RUN_RETRY: 'SKIPPED_RUN_RETRY',
  AUDIT_ONLY_RETRY: 'AUDIT_ONLY_RETRY',
  RECOVERY_ONLY_RETRY: 'RECOVERY_ONLY_RETRY',
  DISPATCH_LIMIT_REACHED: 'DISPATCH_LIMIT_REACHED',
  DISPATCH_COOLDOWN: 'DISPATCH_COOLDOWN',
  RUN_LIST_QUERY_FAILED: 'RUN_LIST_QUERY_FAILED',
  STATE_PERSIST_FAILED: 'STATE_PERSIST_FAILED',
  INVALID_INPUT: 'INVALID_INPUT'
});

function toDate(value) {
  const date = value instanceof Date ? value : new Date(value || NaN);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Normalise one workflow run from GitHub REST (`id`, `created_at`, ...) or
 * GitHub CLI (`databaseId`, `createdAt`, ...) into the one internal shape.
 * Unknown fields are kept as `null`, never guessed.
 *
 * @param {Object} run
 * @returns {Object|null}
 */
export function normaliseWorkflowRun(run) {
  if (!run || typeof run !== 'object') return null;
  const id = run.databaseId ?? run.id ?? null;
  const createdAt = run.createdAt ?? run.created_at ?? null;
  const updatedAt = run.updatedAt ?? run.updated_at ?? null;
  const displayTitle = run.displayTitle ?? run.display_title ?? null;
  const headBranch = run.headBranch ?? run.head_branch ?? null;
  const runNumber = run.runNumber ?? run.run_number ?? null;
  const htmlUrl = run.htmlUrl ?? run.html_url ?? null;
  if (id === null && createdAt === null && !run.status && !run.conclusion) return null;
  return {
    databaseId: id === null || id === '' ? null : id,
    createdAt: createdAt || null,
    updatedAt: updatedAt || null,
    event: run.event ?? null,
    status: run.status ?? null,
    conclusion: run.conclusion ?? null,
    displayTitle: displayTitle ?? run.name ?? null,
    headBranch: headBranch ?? null,
    runNumber: runNumber ?? null,
    htmlUrl: htmlUrl ?? null
  };
}

/**
 * Normalise a run list from REST (`{ total_count, workflow_runs: [...] }`),
 * CLI (`[...]` or `{ runs: [...] }`) or a plain array. Invalid input yields an
 * empty list; the caller decides whether that is trustworthy (the dispatcher
 * rejects a response without a `workflow_runs` array before it gets here).
 *
 * @param {Object|Array} input
 * @returns {Array<Object>}
 */
export function normaliseWorkflowRuns(input) {
  const list = Array.isArray(input)
    ? input
    : (input && Array.isArray(input.workflow_runs)
      ? input.workflow_runs
      : (input && Array.isArray(input.runs) ? input.runs : []));
  return list.map(normaliseWorkflowRun).filter(Boolean);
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

function ledgerRecordsOf(ledger) {
  if (Array.isArray(ledger)) return ledger.filter(record => record && typeof record === 'object');
  if (ledger && Array.isArray(ledger.records)) return ledger.records.filter(record => record && typeof record === 'object');
  return [];
}

function recordTime(record) {
  const ms = Date.parse(record?.recorded_at || '');
  return Number.isFinite(ms) ? ms : 0;
}

function readCounters(dispatchState, windowStartUtc) {
  const state = dispatchState && typeof dispatchState === 'object' ? dispatchState : {};
  const sameWindow = state.window_start_utc === windowStartUtc;
  const commercialDispatches = sameWindow ? Math.max(0, Math.trunc(Number(state.commercial_dispatches) || 0)) : 0;
  const recoveryDispatches = sameWindow ? Math.max(0, Math.trunc(Number(state.recovery_dispatches) || 0)) : 0;
  const commercialAttempts = sameWindow
    ? Math.max(commercialDispatches, Math.trunc(Number(state.commercial_attempts) || 0))
    : 0;
  const recoveryAttempts = sameWindow
    ? Math.max(recoveryDispatches, Math.trunc(Number(state.recovery_attempts) || 0))
    : 0;
  return {
    commercial_dispatches: commercialDispatches,
    recovery_dispatches: recoveryDispatches,
    commercial_attempts: commercialAttempts,
    recovery_attempts: recoveryAttempts,
    last_attempt_at: sameWindow ? toDate(state.last_attempt_at) : null
  };
}

function cooldownActive(counters, nowDate) {
  if (!counters.last_attempt_at) return false;
  const elapsedMs = nowDate.getTime() - counters.last_attempt_at.getTime();
  // A timestamp in the future is not trustworthy information: fail closed.
  if (elapsedMs < 0) return true;
  return elapsedMs < MIN_MINUTES_BETWEEN_DISPATCHES * 60 * 1000;
}

/**
 * Classify a completed run when the ledger has no record for the window.
 * Mirrors the bootstrap rule of `evaluateDailyRunGuard()` in
 * WorkflowCoordinator: without a durable record, a successful scheduled run is
 * a completed commercial run and an audit title is not.
 */
function classifyRunWithoutLedger(run) {
  const conclusion = String(run?.conclusion || '').toLowerCase();
  const status = String(run?.status || '').toLowerCase();
  if (status && status !== 'completed') return 'RUNNING';
  if (['failure', 'timed_out', 'startup_failure'].includes(conclusion)) return 'FAILED';
  if (conclusion === 'cancelled') return 'CANCELLED';
  if (['skipped', 'neutral'].includes(conclusion)) return 'SKIPPED';
  if (conclusion !== 'success') return 'UNKNOWN';
  const title = String(run?.displayTitle || '').toLowerCase();
  if (/\baudit\b|skip_live_api|recovery[- ]only/.test(title)) return 'AUDIT_ONLY';
  const event = String(run?.event || 'schedule');
  // Wave 10G: a workflow_dispatch that is not an audit/recovery is the
  // Render/watchdog commercial dispatch. Treating it as AUDIT_ONLY could allow
  // a second commercial batch in the same quota window.
  if (event === 'schedule' || event === 'workflow_dispatch') return 'COMMERCIAL';
  return 'AUDIT_ONLY';
}

/**
 * Decide whether the watchdog or the Render dispatcher must dispatch the daily
 * run.
 *
 * The decision fails closed on every missing or unreliable fact:
 *  - before the primary slot of the window: never dispatch;
 *  - a running invocation in the window: never dispatch;
 *  - a completed commercial batch in the ledger: never dispatch;
 *  - publication pending: at most two recovery dispatches without live API
 *    calls, each followed by a cooldown;
 *  - failed before API use (ledger `FAILED` with `live_api_calls: 0`): one
 *    bounded retry through the normal dispatch limit;
 *  - failed after API use or without API-call evidence: never dispatch;
 *  - no ledger record: a failed or cancelled run blocks (unknown consumption),
 *    a successful scheduled run counts as completed, and only a skipped or
 *    audit-only run allows a bounded commercial dispatch;
 *  - no run at all: one bounded commercial dispatch.
 *
 * @param {Object} input
 * @param {Array<Object>} [input.runs] normalised runs or raw REST/CLI runs
 * @param {Object|Array} [input.ledger] DailyRunLedger document or records
 * @param {Object} [input.dispatchState] persisted dispatcher state
 * @param {Date|string|number} [input.now]
 * @param {number} [input.resetHourUtc]
 * @param {number} [input.primarySlotMinuteUtc]
 * @returns {Object} decision
 */
/**
 * Find a workflow_dispatch run created after a persisted IN_FLIGHT or UNCERTAIN
 * dispatch attempt. Used by the GitHub watchdog and Render dispatcher to
 * reconcile a timeout/unknown POST before any new attempt.
 */
export function findReconciledDispatchRun({
  runs = [],
  attemptAt = null,
  windowStartUtc = null
} = {}) {
  const attemptMs = toDate(attemptAt)?.getTime();
  if (!Number.isFinite(attemptMs)) return null;
  const windowMs = toDate(windowStartUtc)?.getTime();
  const threshold = Math.max(attemptMs - 60 * 1000, Number.isFinite(windowMs) ? windowMs : attemptMs - 60 * 1000);
  const candidates = normaliseWorkflowRuns(runs)
    .filter(run => {
      if (run.event !== 'workflow_dispatch') return false;
      const created = toDate(run.createdAt)?.getTime();
      return Number.isFinite(created) && created >= threshold;
    })
    .sort((a, b) => (toDate(a.createdAt)?.getTime() || 0) - (toDate(b.createdAt)?.getTime() || 0));
  return candidates[0] || null;
}

export function evaluateDispatchWatchdog({
  runs = [],
  ledger = null,
  dispatchState = null,
  now = new Date(),
  resetHourUtc = DEFAULT_RESET_HOUR_UTC,
  primarySlotMinuteUtc = DEFAULT_PRIMARY_SLOT_MINUTE_UTC,
  queryError = null
} = {}) {
  const nowDate = toDate(now);
  if (!nowDate) {
    return {
      should_dispatch: false,
      reason: DISPATCH_REASONS.INVALID_INPUT,
      dispatch_kind: null,
      recover_run_ids: [],
      window_start_utc: '',
      primary_slot_utc: '',
      window_state: 'INVALID_INPUT',
      recovery_status: 'NOT_REQUIRED',
      runs_in_window: 0,
      running_run_id: null,
      last_run_in_window: null,
      ledger_outcome: null,
      ledger_recorded_at: null
    };
  }

  const windowStartUtc = resolveDispatchWindowStart(nowDate, resetHourUtc);
  const primarySlot = new Date(Date.parse(windowStartUtc) + Math.max(0, primarySlotMinuteUtc) * 60 * 1000);
  const windowStartMs = Date.parse(windowStartUtc);

  const normalised = normaliseWorkflowRuns(runs);
  const inWindow = normalised
    .map(run => ({ run, created: toDate(run.createdAt) }))
    .filter(entry => entry.created && entry.created.getTime() >= windowStartMs)
    .sort((a, b) => b.created.getTime() - a.created.getTime());

  const counters = readCounters(dispatchState, windowStartUtc);
  const base = {
    should_dispatch: false,
    reason: null,
    dispatch_kind: null,
    recover_run_ids: [],
    window_start_utc: windowStartUtc,
    primary_slot_utc: primarySlot.toISOString(),
    window_state: 'NONE',
    recovery_status: 'NOT_REQUIRED',
    runs_in_window: inWindow.length,
    running_run_id: null,
    last_run_in_window: inWindow.length > 0 ? inWindow[0].run : null,
    ledger_outcome: null,
    ledger_recorded_at: null,
    ledger_failed_records: [],
    dispatch_attempts: {
      commercial: counters.commercial_attempts,
      recovery: counters.recovery_attempts,
      commercial_successes: counters.commercial_dispatches,
      recovery_successes: counters.recovery_dispatches
    }
  };

  if (queryError) {
    // Never treat a failed run-list query as an empty run list. Fail closed.
    return {
      ...base,
      window_state: 'RUN_LIST_QUERY_FAILED',
      reason: DISPATCH_REASONS.RUN_LIST_QUERY_FAILED
    };
  }

  if (nowDate.getTime() < primarySlot.getTime()) {
    return { ...base, reason: DISPATCH_REASONS.BEFORE_PRIMARY_SLOT };
  }

  const running = inWindow.find(entry => RUNNING_STATES.has(String(entry.run?.status || '').toLowerCase()));
  if (running) {
    return {
      ...base,
      reason: DISPATCH_REASONS.RUN_IN_PROGRESS,
      window_state: 'RUN_IN_PROGRESS',
      running_run_id: running.run.databaseId ?? null
    };
  }

  const commercialDispatch = (extra) => {
    if (counters.commercial_attempts >= MAX_COMMERCIAL_DISPATCHES_PER_WINDOW) {
      return { ...base, ...extra, should_dispatch: false, dispatch_kind: null, reason: DISPATCH_REASONS.DISPATCH_LIMIT_REACHED };
    }
    if (cooldownActive(counters, nowDate)) {
      return { ...base, ...extra, should_dispatch: false, dispatch_kind: null, reason: DISPATCH_REASONS.DISPATCH_COOLDOWN };
    }
    return { ...base, ...extra, should_dispatch: true, dispatch_kind: 'COMMERCIAL' };
  };

  const windowRecords = ledgerRecordsOf(ledger)
    .filter(record => record.window_start_utc === windowStartUtc)
    .sort((a, b) => recordTime(a) - recordTime(b));
  const completedRecords = windowRecords.filter(record => COMPLETED_COMMERCIAL_OUTCOMES.has(record.outcome));
  const intentRecords = windowRecords.filter(record => (COMPLETED_COMMERCIAL_OUTCOMES.has(record.outcome) || PENDING_PUBLICATION_OUTCOMES.has(record.outcome)));
  const lastIntent = intentRecords.length > 0 ? intentRecords[intentRecords.length - 1] : null;
  const lastRecord = windowRecords.length > 0 ? windowRecords[windowRecords.length - 1] : null;
  // Wave 10K: inspect every commercial FAILED record in this window. A later
  // RECOVERY_ONLY/AUDIT_ONLY record must never hide an earlier failed batch.
  const failureEvaluation = evaluateWindowCommercialFailures(windowRecords, windowStartUtc);
  const failedRecordSummary = failureEvaluation.records.map(record => ({
    run_id: record.run_id ?? null,
    outcome: record.outcome,
    recorded_at: record.recorded_at || null,
    live_api_calls: record.live_api_calls ?? null,
    mode: record.mode ?? null
  }));

  if (completedRecords.length > 0) {
    const completed = completedRecords[completedRecords.length - 1];
    return {
      ...base,
      window_state: 'COMMERCIAL_COMPLETED',
      ledger_outcome: completed.outcome,
      ledger_recorded_at: completed.recorded_at || null,
      reason: DISPATCH_REASONS.WINDOW_COMMERCIAL_COMPLETED
    };
  }

  if (lastIntent && PENDING_PUBLICATION_OUTCOMES.has(lastIntent.outcome)) {
    const pendingBase = {
      ...base,
      window_state: 'PUBLICATION_PENDING',
      ledger_outcome: lastIntent.outcome,
      ledger_recorded_at: lastIntent.recorded_at || null
    };
    const runId = lastIntent.run_id != null && String(lastIntent.run_id).trim() !== '' ? String(lastIntent.run_id).trim() : null;
    if (!runId) {
      return { ...pendingBase, reason: DISPATCH_REASONS.RECOVERY_NO_RUN_ID, recovery_status: 'PUBLICATION_RECOVERY_BLOCKED_NO_RUN_ID' };
    }
    if (counters.recovery_attempts >= MAX_RECOVERY_DISPATCHES_PER_WINDOW) {
      return { ...pendingBase, reason: DISPATCH_REASONS.RECOVERY_LIMIT_REACHED, recovery_status: 'RECOVERY_LIMIT_REACHED' };
    }
    if (cooldownActive(counters, nowDate)) {
      return { ...pendingBase, reason: DISPATCH_REASONS.DISPATCH_COOLDOWN, recovery_status: 'RECOVERY_COOLDOWN' };
    }
    return {
      ...pendingBase,
      should_dispatch: true,
      dispatch_kind: 'RECOVERY',
      recover_run_ids: [runId],
      reason: DISPATCH_REASONS.PUBLICATION_RECOVERY_WITHOUT_LIVE_API,
      recovery_status: counters.recovery_attempts > 0 ? 'RECOVERY_RETRY' : 'RECOVERY_NEEDED'
    };
  }

  if (failureEvaluation.classification !== 'NONE') {
    const failedRecord = failureEvaluation.record;
    const failedBase = {
      ...base,
      ledger_outcome: failedRecord.outcome,
      ledger_recorded_at: failedRecord.recorded_at || null,
      ledger_failed_records: failedRecordSummary
    };
    if (failureEvaluation.classification === 'AFTER_API') {
      return { ...failedBase, window_state: 'FAILED_AFTER_API', reason: DISPATCH_REASONS.FAILED_AFTER_API_USE };
    }
    if (failureEvaluation.classification === 'UNKNOWN_API') {
      return { ...failedBase, window_state: 'FAILED_UNKNOWN_API', reason: DISPATCH_REASONS.FAILED_WITHOUT_API_EVIDENCE };
    }
    if (failureEvaluation.counts.before_api >= MAX_COMMERCIAL_DISPATCHES_PER_WINDOW) {
      return {
        ...failedBase,
        window_state: 'FAILED_BEFORE_API',
        should_dispatch: false,
        dispatch_kind: null,
        reason: DISPATCH_REASONS.DISPATCH_LIMIT_REACHED
      };
    }
    return commercialDispatch({
      ...failedBase,
      window_state: 'FAILED_BEFORE_API',
      reason: DISPATCH_REASONS.FAILED_BEFORE_API_RETRY
    });
  }

  if (lastRecord) {
    const outcome = String(lastRecord.outcome || '');
    const retryReason = outcome === 'SKIPPED'
      ? DISPATCH_REASONS.SKIPPED_RUN_RETRY
      : (outcome === 'AUDIT_ONLY'
        ? DISPATCH_REASONS.AUDIT_ONLY_RETRY
        : (outcome === 'RECOVERY_ONLY'
          ? DISPATCH_REASONS.RECOVERY_ONLY_RETRY
          : DISPATCH_REASONS.NO_RUN_IN_WINDOW));
    return commercialDispatch({
      window_state: NON_COMMERCIAL_OUTCOMES.has(outcome) ? outcome : 'NO_COMMERCIAL_BATCH',
      ledger_outcome: outcome,
      ledger_recorded_at: lastRecord.recorded_at || null,
      reason: retryReason
    });
  }

  // No ledger record for this window: classify the completed runs, fail closed
  // on anything that may have consumed API quota.
  const classes = inWindow.map(entry => ({ run: entry.run, kind: classifyRunWithoutLedger(entry.run) }));
  const failed = classes.find(entry => entry.kind === 'FAILED');
  if (failed) {
    return {
      ...base,
      window_state: 'FAILED_WITHOUT_LEDGER',
      reason: DISPATCH_REASONS.RUN_FAILED_WITHOUT_LEDGER,
      last_run_in_window: failed.run
    };
  }
  const cancelled = classes.find(entry => entry.kind === 'CANCELLED');
  if (cancelled) {
    return {
      ...base,
      window_state: 'CANCELLED_WITHOUT_LEDGER',
      reason: DISPATCH_REASONS.RUN_CANCELLED_WITHOUT_LEDGER,
      last_run_in_window: cancelled.run
    };
  }
  const unknown = classes.find(entry => entry.kind === 'UNKNOWN');
  if (unknown) {
    return {
      ...base,
      window_state: 'UNKNOWN_WITHOUT_LEDGER',
      reason: DISPATCH_REASONS.RUN_FAILED_WITHOUT_LEDGER,
      last_run_in_window: unknown.run
    };
  }
  const commercial = classes.find(entry => entry.kind === 'COMMERCIAL');
  if (commercial) {
    return {
      ...base,
      window_state: 'COMMERCIAL_COMPLETED_WITHOUT_LEDGER',
      reason: DISPATCH_REASONS.WINDOW_ALREADY_HAS_RUN,
      last_run_in_window: commercial.run
    };
  }
  const audit = classes.find(entry => entry.kind === 'AUDIT_ONLY');
  if (audit) {
    return commercialDispatch({
      window_state: 'AUDIT_ONLY',
      reason: DISPATCH_REASONS.AUDIT_ONLY_RETRY,
      last_run_in_window: audit.run
    });
  }
  if (classes.some(entry => entry.kind === 'SKIPPED')) {
    return commercialDispatch({
      window_state: 'SKIPPED',
      reason: DISPATCH_REASONS.SKIPPED_RUN_RETRY
    });
  }
  return commercialDispatch({
    window_state: 'NO_RUN',
    reason: DISPATCH_REASONS.NO_RUN_IN_WINDOW
  });
}

/**
 * The dispatch payload of the daily workflow. Kept here so the watchdog, the
 * Render dispatcher and their tests use one list.
 *
 * A commercial dispatch keeps the existing bounded budget of 1,400 calls, far
 * below the 5,000-call daily limit minus the mandatory 400-call reserve, and
 * never forces a run. A recovery dispatch spends no live API calls: the
 * workflow only reconciles the saved artifact of the pending run.
 *
 * @param {Object} [options]
 * @param {'COMMERCIAL'|'RECOVERY'} [options.kind]
 * @param {Iterable<string>} [options.recoverRunIds]
 */
export function buildDispatchInputs({
  kind = 'COMMERCIAL',
  recoverRunIds = [],
  budget = 1400,
  maxSellers = 80,
  maxSellerPages = 10,
  maxParts = 350,
  maxDeGapParts = 450,
  maxEnrichments = 120
} = {}) {
  if (kind === 'RECOVERY') {
    const ids = [...(recoverRunIds || [])].map(id => String(id || '').trim()).filter(Boolean);
    return {
      force_run: 'false',
      budget: '0',
      skip_live_api: 'true',
      recover_run_ids: ids.join(','),
      max_sellers: String(maxSellers),
      max_seller_pages: String(maxSellerPages),
      max_parts: String(maxParts),
      max_de_gap_parts: String(maxDeGapParts),
      max_enrichments: String(maxEnrichments),
      create_pr: 'true',
      auto_merge_after_ci: 'true'
    };
  }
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
