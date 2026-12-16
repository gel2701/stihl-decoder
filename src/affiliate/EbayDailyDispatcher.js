/**
 * src/affiliate/EbayDailyDispatcher.js
 *
 * Wave 10E §2 / Wave 10F §2 — Render-side dispatcher for the daily eBay
 * commercial run.
 *
 * Measured platform behaviour: GitHub's cron in this repository does not start
 * on time. `gsc-weekly.yml` (cron `0 5 * * 1`) produced scheduled runs at
 * 16:43Z and 22:04Z, and `de-evidence-refresh.yml` (cron `20 4 * * *`) at
 * 19:15Z and 21:09Z. The daily eBay workflow produced no scheduled run at all.
 * The dispatcher therefore runs inside the existing Render web service and asks
 * the same tested decision (`evaluateDispatchWatchdog`) every interval.
 *
 * Wave 10F corrections:
 *  - GitHub REST (`id`, `created_at`) and GitHub CLI shapes are normalised
 *    centrally before the decision sees them;
 *  - the DailyRunLedger is read as the leading source for the quota window;
 *  - every dispatch attempt is persisted BEFORE the POST, so a restart, an
 *    overlapping tick or a lost response can never cause a second batch;
 *  - timeouts, 401/403/429/5xx, invalid payloads and network errors fail closed
 *    and are recorded by category only (never a token, never raw headers);
 *  - a tick never throws: the scheduler lives in a web process.
 */

import fs from 'node:fs';
import path from 'node:path';

import {
  EBAY_DAILY_WORKFLOW_FILE,
  MIN_MINUTES_BETWEEN_DISPATCHES,
  buildDispatchInputs,
  evaluateDispatchWatchdog,
  findReconciledDispatchRun,
  resolveDispatchWindowStart
} from './EbayDispatchWatchdog.js';
import {
  getDailyRunLedgerPath,
  loadDailyRunLedger,
  resolveQuotaWindowStart
} from './DailyRunLedger.js';
import { getEbayDailyDispatcherStatePath } from './AffiliateStoragePaths.js';

export const DISPATCHER_SCHEMA_VERSION = 'wave10f-ebay-daily-dispatcher-v2';
export const DISPATCHER_STATE_SCHEMA_VERSION = 'wave10f-ebay-daily-dispatcher-state-v1';

export const DEFAULT_GITHUB_TIMEOUT_MS = 15000;

let tickInFlight = false;
let activeScheduler = null;

/**
 * Read the dispatcher configuration from the environment. Never returns the
 * token in a report; only the config object holds it.
 *
 * @param {Object} [env]
 */
export function readDispatcherConfig(env = process.env) {
  const enabledFlag = String(env.EBAY_DAILY_DISPATCH_ENABLED || '').trim().toLowerCase() === 'true';
  const token = String(env.EBAY_DAILY_DISPATCH_TOKEN || '').trim() || null;
  const repo = String(env.GITHUB_REPOSITORY || 'gel2701/stihl-decoder').trim();
  const intervalRaw = Number(env.EBAY_DAILY_DISPATCH_INTERVAL_MINUTES || 30);
  const timeoutRaw = Number(env.EBAY_DAILY_DISPATCH_TIMEOUT_MS || DEFAULT_GITHUB_TIMEOUT_MS);
  const base = {
    token,
    repo,
    workflowFile: EBAY_DAILY_WORKFLOW_FILE,
    baseBranch: String(env.EBAY_DAILY_DISPATCH_BRANCH || 'main').trim(),
    intervalMinutes: Number.isFinite(intervalRaw) && intervalRaw >= 15 ? intervalRaw : 30,
    timeoutMs: Number.isFinite(timeoutRaw) && timeoutRaw >= 1000 ? timeoutRaw : DEFAULT_GITHUB_TIMEOUT_MS,
    ledgerPath: getDailyRunLedgerPath(env),
    statePath: getEbayDailyDispatcherStatePath(env)
  };
  if (!enabledFlag) return { ...base, enabled: false, reason: 'DISPATCHER_DISABLED' };
  if (!token) return { ...base, enabled: false, reason: 'MISSING_EBAY_DAILY_DISPATCH_TOKEN' };
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return { ...base, enabled: false, reason: 'INVALID_GITHUB_REPOSITORY' };
  return { ...base, enabled: true, reason: null };
}

/**
 * @param {string|null} filePath
 * @returns {Object} persisted state, or an empty state object
 */
export function loadDispatcherState(filePath) {
  const empty = {
    schema_version: DISPATCHER_STATE_SCHEMA_VERSION,
    updated_at: null,
    window_start_utc: null,
    commercial_dispatches: 0,
    recovery_dispatches: 0,
    commercial_attempts: 0,
    recovery_attempts: 0,
    failed_dispatch_attempts: 0,
    uncertain_dispatch_attempts: 0,
    last_attempt_at: null,
    last_attempt_kind: null,
    last_attempt_reason: null,
    last_attempt_status: null,
    last_dispatch_at: null,
    reconciled_run_id: null
  };
  try {
    if (!filePath || !fs.existsSync(filePath)) return empty;
    const doc = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return empty;
    return { ...empty, ...doc };
  } catch {
    return empty;
  }
}

/**
 * Persist the dispatcher state atomically. Never throws: a read-only or full
 * disk must not crash the web service; the in-memory state still exists.
 *
 * @param {string|null} filePath
 * @param {Object} state
 * @returns {boolean} true when written
 */
export function saveDispatcherState(filePath, state) {
  if (!filePath) return false;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, filePath);
    return true;
  } catch {
    return false;
  }
}

function classifyHttpStatus(status, headers = null) {
  if (status === 401) return { category: 'AUTH_TOKEN_INVALID', tokenStatus: 'INVALID_OR_EXPIRED' };
  if (status === 403) {
    const remaining = headers && typeof headers.get === 'function' ? headers.get('x-ratelimit-remaining') : null;
    if (remaining === '0') return { category: 'RATE_LIMITED', tokenStatus: 'UNKNOWN' };
    return { category: 'FORBIDDEN', tokenStatus: 'FORBIDDEN' };
  }
  if (status === 429) return { category: 'RATE_LIMITED', tokenStatus: 'UNKNOWN' };
  if (status === 404) return { category: 'NOT_FOUND', tokenStatus: 'OK' };
  if (status >= 500) return { category: 'SERVER_ERROR', tokenStatus: 'UNKNOWN' };
  return { category: 'HTTP_ERROR', tokenStatus: 'UNKNOWN' };
}

/**
 * One GitHub API request with a hard timeout and categorised failure. Never
 * throws and never includes the token in its result.
 *
 * @param {Function} fetchImpl
 * @param {string} url
 * @param {Object} options
 * @returns {Promise<{ ok: boolean, status: number|null, data: any, category: string|null, token_status: string|null }>}
 */
export async function githubRequest(fetchImpl, url, {
  token,
  method = 'GET',
  body = null,
  timeoutMs = DEFAULT_GITHUB_TIMEOUT_MS
} = {}) {
  if (typeof fetchImpl !== 'function') {
    return { ok: false, status: null, data: null, category: 'NO_FETCH_IMPLEMENTATION', token_status: null };
  }
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), Math.max(500, Number(timeoutMs) || DEFAULT_GITHUB_TIMEOUT_MS)) : null;
  if (timer && typeof timer.unref === 'function') timer.unref();
  try {
    const res = await fetchImpl(url, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller ? controller.signal : undefined
    });
    const status = Number(res?.status) || 0;
    if (!res?.ok) {
      const classified = classifyHttpStatus(status, res?.headers || null);
      return { ok: false, status, data: null, category: classified.category, token_status: classified.tokenStatus };
    }
    if (method === 'POST') {
      return { ok: true, status, data: null, category: null, token_status: 'OK' };
    }
    let data;
    try {
      data = await res.json();
    } catch {
      return { ok: false, status, data: null, category: 'INVALID_RESPONSE', token_status: 'OK' };
    }
    return { ok: true, status, data, category: null, token_status: 'OK' };
  } catch (error) {
    const name = String(error?.name || '');
    const category = name === 'AbortError' || name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK_ERROR';
    if (timer) clearTimeout(timer);
    return { ok: false, status: null, data: null, category, token_status: 'UNKNOWN' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function nextCheckIso(nowDate, intervalMinutes) {
  return new Date(nowDate.getTime() + intervalMinutes * 60 * 1000).toISOString();
}

/**
 * One dispatcher tick: read the recent runs and the DailyRunLedger, decide,
 * dispatch at most once with the shared bounded decision.
 *
 * Never throws. Overlapping ticks are refused in-process, and a dispatch is
 * persisted as IN_FLIGHT before the POST so a restart or a lost response can
 * never trigger a second commercial batch.
 *
 * @param {Object} params
 * @param {Function} params.fetchImpl
 * @param {Object} params.config from `readDispatcherConfig`
 * @param {Date|string|number} [params.now]
 * @param {Function} [params.log]
 * @param {string|null} [params.statePath] override for tests
 * @param {Object|Array} [params.ledger] override for tests; default read from disk
 * @returns {Promise<Object>} report (contains no token)
 */
export async function runDispatcherTick({
  fetchImpl,
  config,
  now = new Date(),
  log = () => {},
  statePath = null,
  ledger = undefined
} = {}) {
  const nowDate = now instanceof Date ? now : new Date(now || Date.now());
  const nowIso = Number.isNaN(nowDate.getTime()) ? new Date().toISOString() : nowDate.toISOString();
  const interval = Number(config?.intervalMinutes) >= 15 ? Number(config.intervalMinutes) : 30;
  const resolvedStatePath = statePath !== null ? statePath : (config?.statePath || null);
  const report = {
    schema_version: DISPATCHER_SCHEMA_VERSION,
    generated_at: nowIso,
    repo: config?.repo || null,
    workflow: config?.workflowFile || EBAY_DAILY_WORKFLOW_FILE,
    enabled: Boolean(config?.enabled),
    disabled_reason: config?.enabled ? null : (config?.reason || 'UNKNOWN'),
    runs_checked: 0,
    should_dispatch: false,
    dispatch_kind: null,
    reason: null,
    dispatched: false,
    window_start_utc: null,
    primary_slot_utc: null,
    window_state: null,
    recovery_status: null,
    reconciled_run_id: null,
    error: null,
    error_category: null,
    http_status: null
  };
  if (!config?.enabled) return report;
  if (tickInFlight) {
    report.reason = 'TICK_IN_PROGRESS';
    return report;
  }
  tickInFlight = true;

  let state = loadDispatcherState(resolvedStatePath);
  const windowStartUtc = resolveDispatchWindowStart(nowDate);
  const persist = (next) => {
    state = next;
    return saveDispatcherState(resolvedStatePath, state);
  };

  try {
    if (typeof fetchImpl !== 'function') {
      report.error = 'NO_FETCH_IMPLEMENTATION';
      report.error_category = 'NO_FETCH_IMPLEMENTATION';
      persist({
        ...state,
        schema_version: DISPATCHER_STATE_SCHEMA_VERSION,
        updated_at: nowIso,
        last_tick_at: nowIso,
        next_check_at: nextCheckIso(nowDate, interval),
        last_check_status: 'ERROR',
        last_error_category: 'NO_FETCH_IMPLEMENTATION',
        last_error_http_status: null,
        last_error_at: nowIso
      });
      return report;
    }

    const runsUrl = `https://api.github.com/repos/${config.repo}/actions/workflows/${config.workflowFile}/runs`
      + `?branch=${encodeURIComponent(config.baseBranch)}&per_page=20`;
    const runsResponse = await githubRequest(fetchImpl, runsUrl, { token: config.token, timeoutMs: config.timeoutMs });

    if (!runsResponse.ok) {
      report.error = `GitHub run list failed (${runsResponse.status || 'no status'})`;
      report.error_category = runsResponse.category;
      report.http_status = runsResponse.status;
      persist({
        ...state,
        schema_version: DISPATCHER_STATE_SCHEMA_VERSION,
        updated_at: nowIso,
        last_tick_at: nowIso,
        next_check_at: nextCheckIso(nowDate, interval),
        last_check_status: 'ERROR',
        last_error_category: runsResponse.category,
        last_error_http_status: runsResponse.status || null,
        last_error_at: nowIso,
        token_status: runsResponse.token_status || state.token_status || 'UNKNOWN'
      });
      log(`[ebay-daily-dispatch] run list failed: ${report.error_category}`);
      return report;
    }

    const payload = runsResponse.data;
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.workflow_runs)) {
      report.error = 'INVALID_GITHUB_RESPONSE';
      report.error_category = 'INVALID_RESPONSE';
      persist({
        ...state,
        schema_version: DISPATCHER_STATE_SCHEMA_VERSION,
        updated_at: nowIso,
        last_tick_at: nowIso,
        next_check_at: nextCheckIso(nowDate, interval),
        last_check_status: 'ERROR',
        last_error_category: 'INVALID_RESPONSE',
        last_error_http_status: runsResponse.status || null,
        last_error_at: nowIso,
        token_status: 'UNKNOWN'
      });
      log('[ebay-daily-dispatch] invalid GitHub response; fail closed');
      return report;
    }

    const runs = payload.workflow_runs;
    report.runs_checked = runs.length;

    // Wave 10G: before any retry, reconcile a persisted IN_FLIGHT or UNCERTAIN
    // POST against the run list. A timeout can mean GitHub accepted it.
    const sameWindowBefore = state.window_start_utc === windowStartUtc;
    const unresolvedAttempt = sameWindowBefore
      && ['IN_FLIGHT', 'UNCERTAIN'].includes(String(state.last_attempt_status || ''))
      && state.last_attempt_at;
    if (unresolvedAttempt) {
      const reconciledRun = findReconciledDispatchRun({
        runs,
        attemptAt: state.last_attempt_at,
        windowStartUtc
      });
      if (reconciledRun) {
        state = {
          ...state,
          last_attempt_status: 'DISPATCHED_RECONCILED',
          last_dispatch_at: reconciledRun.createdAt || nowIso,
          reconciled_run_id: reconciledRun.databaseId ?? null,
          reconciled_at: nowIso,
          updated_at: nowIso,
          commercial_dispatches: state.last_attempt_kind === 'COMMERCIAL'
            ? Math.max(Number(state.commercial_dispatches) || 0, Number(state.commercial_attempts) || 0)
            : Math.max(0, Number(state.commercial_dispatches) || 0),
          recovery_dispatches: state.last_attempt_kind === 'RECOVERY'
            ? Math.max(Number(state.recovery_dispatches) || 0, Number(state.recovery_attempts) || 0)
            : Math.max(0, Number(state.recovery_dispatches) || 0)
        };
        report.reconciled_run_id = reconciledRun.databaseId ?? null;
      }
    }

    const ledgerDoc = ledger !== undefined ? ledger : loadDailyRunLedger(config.ledgerPath || getDailyRunLedgerPath());
    const decision = evaluateDispatchWatchdog({
      runs,
      ledger: ledgerDoc,
      dispatchState: state,
      now: nowDate
    });

    report.should_dispatch = decision.should_dispatch;
    report.dispatch_kind = decision.dispatch_kind;
    report.reason = decision.reason;
    report.window_start_utc = decision.window_start_utc;
    report.primary_slot_utc = decision.primary_slot_utc;
    report.window_state = decision.window_state;
    report.recovery_status = decision.recovery_status;

    const sameWindow = state.window_start_utc === decision.window_start_utc;
    const sameWindowAttempts = {
      commercial_attempts: sameWindow
        ? Math.max(Number(state.commercial_attempts) || 0, Number(state.commercial_dispatches) || 0)
        : 0,
      recovery_attempts: sameWindow
        ? Math.max(Number(state.recovery_attempts) || 0, Number(state.recovery_dispatches) || 0)
        : 0,
      failed_dispatch_attempts: sameWindow ? Math.max(0, Number(state.failed_dispatch_attempts) || 0) : 0,
      uncertain_dispatch_attempts: sameWindow ? Math.max(0, Number(state.uncertain_dispatch_attempts) || 0) : 0
    };
    const nextState = {
      ...state,
      schema_version: DISPATCHER_STATE_SCHEMA_VERSION,
      updated_at: nowIso,
      repo: config.repo,
      workflow: config.workflowFile,
      last_tick_at: nowIso,
      last_check_status: 'OK',
      next_check_at: nextCheckIso(nowDate, interval),
      window_start_utc: decision.window_start_utc,
      window_state: decision.window_state,
      window_reason: decision.reason,
      recovery_status: decision.recovery_status,
      token_status: runsResponse.token_status || 'OK',
      last_error_category: null,
      last_error_http_status: null,
      commercial_dispatches: sameWindow ? Math.max(0, Number(state.commercial_dispatches) || 0) : 0,
      recovery_dispatches: sameWindow ? Math.max(0, Number(state.recovery_dispatches) || 0) : 0,
      ...sameWindowAttempts,
      last_attempt_at: sameWindow ? (state.last_attempt_at || null) : null,
      last_attempt_kind: sameWindow ? (state.last_attempt_kind || null) : null,
      last_attempt_reason: sameWindow ? (state.last_attempt_reason || null) : null,
      last_attempt_status: sameWindow ? (state.last_attempt_status || null) : null,
      last_dispatch_at: sameWindow ? (state.last_dispatch_at || null) : null,
      reconciled_run_id: sameWindow ? (state.reconciled_run_id || null) : null
    };

    if (decision.should_dispatch && (decision.dispatch_kind === 'COMMERCIAL' || decision.dispatch_kind === 'RECOVERY')) {
      const intentState = {
        ...nextState,
        updated_at: nowIso,
        last_attempt_at: nowIso,
        last_attempt_kind: decision.dispatch_kind,
        last_attempt_reason: decision.reason,
        last_attempt_status: 'IN_FLIGHT',
        commercial_attempts: nextState.commercial_attempts + (decision.dispatch_kind === 'COMMERCIAL' ? 1 : 0),
        recovery_attempts: nextState.recovery_attempts + (decision.dispatch_kind === 'RECOVERY' ? 1 : 0)
      };
      // Persist the intent BEFORE the POST: a crash or restart can never make
      // the same attempt invisible. Wave 10G: an unwritable state store must
      // also block the commercial dispatch itself.
      if (!persist(intentState)) {
        report.error = 'DISPATCHER_STATE_NOT_PERSISTED';
        report.error_category = 'STATE_PERSIST_FAILED';
        log('[ebay-daily-dispatch] state is not writable; dispatch blocked');
        return report;
      }

      const dispatchUrl = `https://api.github.com/repos/${config.repo}/actions/workflows/${config.workflowFile}/dispatches`;
      const inputs = buildDispatchInputs({
        kind: decision.dispatch_kind,
        recoverRunIds: decision.recover_run_ids || []
      });
      const dispatchResponse = await githubRequest(fetchImpl, dispatchUrl, {
        token: config.token,
        method: 'POST',
        body: { ref: config.baseBranch, inputs },
        timeoutMs: config.timeoutMs
      });

      if (dispatchResponse.ok) {
        report.dispatched = true;
        const persisted = persist({
          ...intentState,
          updated_at: nowIso,
          last_attempt_status: 'DISPATCHED',
          last_dispatch_at: nowIso,
          commercial_dispatches: intentState.commercial_dispatches + (decision.dispatch_kind === 'COMMERCIAL' ? 1 : 0),
          recovery_dispatches: intentState.recovery_dispatches + (decision.dispatch_kind === 'RECOVERY' ? 1 : 0)
        });
        if (!persisted) {
          log('[ebay-daily-dispatch] warning: dispatch succeeded but state could not be persisted');
        }
      } else {
        const uncertain = dispatchResponse.category === 'TIMEOUT' || dispatchResponse.category === 'NETWORK_ERROR';
        report.error = `GitHub dispatch failed (${dispatchResponse.status || 'no status'})`;
        report.error_category = dispatchResponse.category;
        report.http_status = dispatchResponse.status;
        persist({
          ...intentState,
          updated_at: nowIso,
          last_attempt_status: uncertain ? 'UNCERTAIN' : 'FAILED',
          failed_dispatch_attempts: intentState.failed_dispatch_attempts + (uncertain ? 0 : 1),
          uncertain_dispatch_attempts: intentState.uncertain_dispatch_attempts + (uncertain ? 1 : 0),
          last_error_category: dispatchResponse.category,
          last_error_http_status: dispatchResponse.status || null,
          last_error_at: nowIso,
          token_status: dispatchResponse.token_status || intentState.token_status || 'UNKNOWN'
        });
      }
    } else {
      persist(nextState);
    }
  } catch (error) {
    report.error = 'UNEXPECTED_DISPATCHER_ERROR';
    report.error_category = 'UNEXPECTED';
    persist({
      ...state,
      schema_version: DISPATCHER_STATE_SCHEMA_VERSION,
      updated_at: nowIso,
      last_tick_at: nowIso,
      next_check_at: nextCheckIso(nowDate, interval),
      last_check_status: 'ERROR',
      last_error_category: 'UNEXPECTED',
      last_error_at: nowIso
    });
    log(`[ebay-daily-dispatch] unexpected tick error: ${String(error?.message || error).slice(0, 120)}`);
  } finally {
    tickInFlight = false;
  }

  log(`[ebay-daily-dispatch] runs=${report.runs_checked} decision=${report.reason} kind=${report.dispatch_kind || 'none'} dispatched=${report.dispatched}${report.error_category ? ` error=${report.error_category}` : ''}`);
  return report;
}

/**
 * Public, zero-PII dispatcher status for the Database Monitor. Only
 * whitelisted fields and categories leave this function: no token, no headers,
 * no raw error text, no URLs.
 *
 * @param {Object} params
 * @param {Object} [params.env]
 * @param {Object} [params.state] persisted dispatcher state
 * @param {Object|Array} [params.ledger] DailyRunLedger document or records
 * @param {Date|string|number} [params.now]
 */
export function readPublicDispatcherStatus({
  env = process.env,
  state = null,
  ledger = null,
  now = new Date()
} = {}) {
  const config = readDispatcherConfig(env);
  const nowDate = now instanceof Date ? now : new Date(now || Date.now());
  const windowStartUtc = resolveDispatchWindowStart(nowDate);
  const records = (Array.isArray(ledger) ? ledger : (Array.isArray(ledger?.records) ? ledger.records : []))
    .filter(record => record && typeof record === 'object');
  const windowRecords = records.filter(record => record.window_start_utc === windowStartUtc);
  const latestWindowRecord = windowRecords
    .slice()
    .sort((a, b) => Date.parse(b.recorded_at || 0) - Date.parse(a.recorded_at || 0))[0] || null;
  const completed = records
    .filter(record => record.outcome === 'COMMERCIAL_RUN_COMPLETED' || record.outcome === 'COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS')
    .sort((a, b) => Date.parse(b.recorded_at || 0) - Date.parse(a.recorded_at || 0));
  const lastCommercial = completed[0] || null;
  const persisted = state && typeof state === 'object' ? state : {};
  const sameWindow = persisted.window_start_utc === windowStartUtc;

  return {
    enabled: config.enabled,
    disabled_reason: config.enabled ? null : config.reason,
    interval_minutes: config.intervalMinutes,
    token_status: config.enabled ? (persisted.token_status || 'UNKNOWN') : null,
    last_tick_at: persisted.last_tick_at || null,
    last_check_status: persisted.last_check_status || null,
    next_check_at: config.enabled ? (persisted.next_check_at || null) : null,
    last_error_category: persisted.last_error_category || null,
    last_error_at: persisted.last_error_at || null,
    last_attempt_at: persisted.last_attempt_at || null,
    last_attempt_kind: persisted.last_attempt_kind || null,
    last_attempt_status: persisted.last_attempt_status || null,
    last_attempt_reason: persisted.last_attempt_reason || null,
    last_dispatch_at: persisted.last_dispatch_at || null,
    reconciled_run_id: sameWindow ? (persisted.reconciled_run_id || null) : null,
    quota_window_start_utc: windowStartUtc,
    window_outcome: latestWindowRecord?.outcome || null,
    window_state: sameWindow ? (persisted.window_state || null) : null,
    window_reason: sameWindow ? (persisted.window_reason || null) : null,
    recovery_status: sameWindow ? (persisted.recovery_status || 'NOT_REQUIRED') : 'NOT_REQUIRED',
    commercial_dispatches_this_window: sameWindow ? Math.max(0, Number(persisted.commercial_dispatches) || 0) : 0,
    recovery_dispatches_this_window: sameWindow ? Math.max(0, Number(persisted.recovery_dispatches) || 0) : 0,
    commercial_attempts_this_window: sameWindow
      ? Math.max(Number(persisted.commercial_attempts) || 0, Number(persisted.commercial_dispatches) || 0)
      : 0,
    recovery_attempts_this_window: sameWindow
      ? Math.max(Number(persisted.recovery_attempts) || 0, Number(persisted.recovery_dispatches) || 0)
      : 0,
    failed_dispatch_attempts_this_window: sameWindow ? Math.max(0, Number(persisted.failed_dispatch_attempts) || 0) : 0,
    uncertain_dispatch_attempts_this_window: sameWindow ? Math.max(0, Number(persisted.uncertain_dispatch_attempts) || 0) : 0,
    cooldown_minutes: MIN_MINUTES_BETWEEN_DISPATCHES,
    last_successful_commercial_batch: lastCommercial
      ? {
        recorded_at: lastCommercial.recorded_at || null,
        window_start_utc: lastCommercial.window_start_utc || null,
        outcome: lastCommercial.outcome || null,
        live_api_calls: lastCommercial.live_api_calls ?? null,
        new_active_offers: lastCommercial.new_active_offers ?? null,
        first_nl_buyable_parts_added: lastCommercial.first_nl_buyable_parts_added ?? null,
        first_de_buyable_parts_added: lastCommercial.first_de_buyable_parts_added ?? null
      }
      : null
  };
}

/**
 * Start the interval. Returns a stop function. Refuses to start twice, even
 * when the entry point is called again.
 *
 * @param {Object} params
 * @param {Object} [params.env]
 * @param {Function} [params.fetchImpl]
 * @param {Function} [params.log]
 * @param {string|null} [params.statePath]
 */
export function startEbayDailyDispatchScheduler({ env = process.env, fetchImpl = globalThis.fetch, log = () => {}, statePath = null } = {}) {
  const config = readDispatcherConfig(env);
  if (!config.enabled) {
    log(`[ebay-daily-dispatch] disabled (${config.reason})`);
    return { started: false, reason: config.reason, intervalMinutes: null, stop: () => {} };
  }
  if (activeScheduler) {
    log('[ebay-daily-dispatch] scheduler already started; second start ignored');
    return { started: false, reason: 'ALREADY_STARTED', intervalMinutes: activeScheduler.intervalMinutes, stop: () => {} };
  }
  const resolvedStatePath = statePath !== null ? statePath : config.statePath;
  const tick = () => {
    runDispatcherTick({ fetchImpl, config, log, statePath: resolvedStatePath }).catch(error => {
      log(`[ebay-daily-dispatch] tick failed: ${String(error?.message || error).slice(0, 120)}`);
    });
  };
  const timer = setInterval(tick, config.intervalMinutes * 60 * 1000);
  if (typeof timer.unref === 'function') timer.unref();
  activeScheduler = { intervalMinutes: config.intervalMinutes, timer };
  tick();
  log(`[ebay-daily-dispatch] scheduler enabled: every ${config.intervalMinutes} minutes for ${config.repo}`);
  return {
    started: true,
    reason: null,
    intervalMinutes: config.intervalMinutes,
    stop: () => {
      clearInterval(timer);
      activeScheduler = null;
    }
  };
}

/** Test-only helper: reset the in-process scheduler and tick guards. */
export function resetDispatcherRuntimeForTests() {
  tickInFlight = false;
  if (activeScheduler?.timer) clearInterval(activeScheduler.timer);
  activeScheduler = null;
}
