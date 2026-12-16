#!/usr/bin/env node
/**
 * scripts/ebay_daily_dispatch_watchdog.mjs
 *
 * Wave 10E §2 / Wave 10G — starts the daily eBay commercial run when its own
 * cron did not. Reads the DailyRunLedger and the shared persistent dispatcher
 * state, fails closed on a failed run-list query, uses real recovery inputs
 * for a pending publication, reconciles IN_FLIGHT/UNCERTAIN attempts and
 * refuses to dispatch when the persistent state cannot be written.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import {
  EBAY_DAILY_WORKFLOW_FILE,
  buildDispatchInputs,
  evaluateDispatchWatchdog,
  findReconciledDispatchRun,
  resolveDispatchWindowStart
} from '../src/affiliate/EbayDispatchWatchdog.js';
import {
  getDailyRunLedgerPath,
  loadDailyRunLedger
} from '../src/affiliate/DailyRunLedger.js';
import {
  DISPATCHER_STATE_SCHEMA_VERSION,
  loadDispatcherState,
  saveDispatcherState
} from '../src/affiliate/EbayDailyDispatcher.js';

const repo = process.env.GITHUB_REPOSITORY || 'gel2701/stihl-decoder';
const ledgerPath = getDailyRunLedgerPath(process.env);
const statePath = path.resolve(
  process.env.EBAY_DAILY_DISPATCH_STATE_PATH
  || path.join(process.env.GITHUB_WORKSPACE || process.cwd(), '.dispatch-state', 'ebay_daily_dispatcher_state.json')
);
const now = (() => {
  if (process.env.EBAY_DAILY_DISPATCH_NOW) {
    const parsed = new Date(process.env.EBAY_DAILY_DISPATCH_NOW);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
})();
const nowIso = now.toISOString();

function gh(args, { allowFail = false } = {}) {
  try {
    return {
      ok: true,
      stdout: execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(),
      error: null
    };
  } catch (error) {
    if (allowFail) {
      return {
        ok: false,
        stdout: '',
        error: String(error.stderr || error.message || error).trim().slice(0, 300)
      };
    }
    throw new Error(`gh ${args.join(' ')} failed: ${String(error.stderr || error.message || error).trim().slice(0, 300)}`);
  }
}

const runsResult = gh([
  'run', 'list',
  '--repo', repo,
  '--workflow', EBAY_DAILY_WORKFLOW_FILE,
  '--branch', 'main',
  '--limit', '40',
  '--json', 'databaseId,event,status,conclusion,createdAt,displayTitle'
], { allowFail: true });

let runs = [];
let queryError = null;
if (!runsResult.ok) {
  queryError = 'GH_RUN_LIST_FAILED';
} else {
  try {
    const parsed = JSON.parse(runsResult.stdout || '[]');
    if (!Array.isArray(parsed)) queryError = 'GH_RUN_LIST_INVALID_SHAPE';
    else runs = parsed;
  } catch {
    queryError = 'GH_RUN_LIST_INVALID_JSON';
  }
}

const ledger = loadDailyRunLedger(ledgerPath);
let state = loadDispatcherState(statePath);
const windowStartUtc = resolveDispatchWindowStart(now);

// Reconcile a previously persisted attempt before deciding to retry.
let reconciledRunId = null;
if (!queryError
  && state.window_start_utc === windowStartUtc
  && ['IN_FLIGHT', 'UNCERTAIN'].includes(String(state.last_attempt_status || ''))
  && state.last_attempt_at) {
  const reconciled = findReconciledDispatchRun({
    runs,
    attemptAt: state.last_attempt_at,
    windowStartUtc
  });
  if (reconciled) {
    reconciledRunId = reconciled.databaseId ?? null;
    state = {
      ...state,
      last_attempt_status: 'DISPATCHED_RECONCILED',
      last_dispatch_at: reconciled.createdAt || nowIso,
      reconciled_run_id: reconciledRunId,
      reconciled_at: nowIso,
      updated_at: nowIso,
      commercial_dispatches: state.last_attempt_kind === 'COMMERCIAL'
        ? Math.max(Number(state.commercial_dispatches) || 0, Number(state.commercial_attempts) || 0)
        : Math.max(0, Number(state.commercial_dispatches) || 0),
      recovery_dispatches: state.last_attempt_kind === 'RECOVERY'
        ? Math.max(Number(state.recovery_dispatches) || 0, Number(state.recovery_attempts) || 0)
        : Math.max(0, Number(state.recovery_dispatches) || 0)
    };
  }
}

const decision = evaluateDispatchWatchdog({
  runs,
  ledger,
  dispatchState: state,
  now,
  queryError
});

const report = {
  schema_version: 'wave10g-ebay-daily-dispatch-watchdog-v1',
  generated_at: nowIso,
  repo,
  workflow: EBAY_DAILY_WORKFLOW_FILE,
  trigger_event: process.env.WATCHDOG_EVENT_NAME || process.env.GITHUB_EVENT_NAME || null,
  runs_checked: runs.length,
  query_error: queryError,
  ledger_path: ledgerPath,
  ledger_records: Array.isArray(ledger?.records) ? ledger.records.length : 0,
  state_path: statePath,
  state_persisted: null,
  reconciled_run_id: reconciledRunId,
  ...decision,
  dispatched: false,
  dispatch_error: null,
  error: queryError ? 'RUN_LIST_QUERY_FAILED' : null,
  error_category: queryError || null
};

if (decision.should_dispatch && !queryError) {
  const sameWindow = state.window_start_utc === decision.window_start_utc;
  const nextState = {
    ...state,
    schema_version: DISPATCHER_STATE_SCHEMA_VERSION,
    updated_at: nowIso,
    repo,
    workflow: EBAY_DAILY_WORKFLOW_FILE,
    last_tick_at: nowIso,
    last_check_status: 'OK',
    window_start_utc: decision.window_start_utc,
    window_state: decision.window_state,
    window_reason: decision.reason,
    recovery_status: decision.recovery_status,
    token_status: 'CLI_OK',
    last_error_category: null,
    last_error_http_status: null,
    commercial_dispatches: sameWindow ? Math.max(0, Number(state.commercial_dispatches) || 0) : 0,
    recovery_dispatches: sameWindow ? Math.max(0, Number(state.recovery_dispatches) || 0) : 0,
    commercial_attempts: sameWindow
      ? Math.max(Number(state.commercial_attempts) || 0, Number(state.commercial_dispatches) || 0)
      : 0,
    recovery_attempts: sameWindow
      ? Math.max(Number(state.recovery_attempts) || 0, Number(state.recovery_dispatches) || 0)
      : 0,
    failed_dispatch_attempts: sameWindow ? Math.max(0, Number(state.failed_dispatch_attempts) || 0) : 0,
    uncertain_dispatch_attempts: sameWindow ? Math.max(0, Number(state.uncertain_dispatch_attempts) || 0) : 0,
    last_attempt_at: sameWindow ? (state.last_attempt_at || null) : null,
    last_attempt_kind: sameWindow ? (state.last_attempt_kind || null) : null,
    last_attempt_reason: sameWindow ? (state.last_attempt_reason || null) : null,
    last_attempt_status: sameWindow ? (state.last_attempt_status || null) : null,
    last_dispatch_at: sameWindow ? (state.last_dispatch_at || null) : null,
    reconciled_run_id: sameWindow ? (state.reconciled_run_id || null) : null
  };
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
  // Fail closed: an unwritable persistent state must block commercial dispatch.
  if (!saveDispatcherState(statePath, intentState)) {
    report.error = 'DISPATCHER_STATE_NOT_PERSISTED';
    report.error_category = 'STATE_PERSIST_FAILED';
    report.dispatch_error = 'DISPATCHER_STATE_NOT_PERSISTED';
    report.state_persisted = false;
  } else {
    state = intentState;
    report.state_persisted = true;
    const inputs = buildDispatchInputs({
      kind: decision.dispatch_kind,
      recoverRunIds: decision.recover_run_ids || []
    });
    const args = ['workflow', 'run', EBAY_DAILY_WORKFLOW_FILE, '--repo', repo, '--ref', 'main'];
    for (const [key, value] of Object.entries(inputs)) args.push('-f', `${key}=${value}`);
    try {
      gh(args);
      report.dispatched = true;
      const persisted = saveDispatcherState(statePath, {
        ...intentState,
        updated_at: nowIso,
        last_attempt_status: 'DISPATCHED',
        last_dispatch_at: nowIso,
        commercial_dispatches: intentState.commercial_dispatches + (decision.dispatch_kind === 'COMMERCIAL' ? 1 : 0),
        recovery_dispatches: intentState.recovery_dispatches + (decision.dispatch_kind === 'RECOVERY' ? 1 : 0)
      });
      report.state_persisted = persisted;
    } catch (error) {
      const message = String(error?.message || error);
      // gh CLI failures are treated as uncertain unless GitHub clearly responded.
      const definiteHttpFailure = /HTTP [45]\d\d/.test(message);
      const uncertain = !definiteHttpFailure;
      report.dispatch_error = message.slice(0, 300);
      report.error = report.dispatch_error;
      report.error_category = uncertain ? 'DISPATCH_UNCERTAIN' : 'DISPATCH_FAILED';
      report.state_persisted = saveDispatcherState(statePath, {
        ...intentState,
        updated_at: nowIso,
        last_attempt_status: uncertain ? 'UNCERTAIN' : 'FAILED',
        failed_dispatch_attempts: intentState.failed_dispatch_attempts + (uncertain ? 0 : 1),
        uncertain_dispatch_attempts: intentState.uncertain_dispatch_attempts + (uncertain ? 1 : 0),
        last_error_category: uncertain ? 'CLI_UNCERTAIN' : 'CLI_FAILED',
        last_error_at: nowIso
      });
    }
  }
} else {
  const sameWindow = state.window_start_utc === decision.window_start_utc;
  const nextState = {
    ...state,
    schema_version: DISPATCHER_STATE_SCHEMA_VERSION,
    updated_at: nowIso,
    repo,
    workflow: EBAY_DAILY_WORKFLOW_FILE,
    last_tick_at: nowIso,
    last_check_status: queryError ? 'ERROR' : 'OK',
    window_start_utc: decision.window_start_utc,
    window_state: decision.window_state,
    window_reason: decision.reason,
    recovery_status: decision.recovery_status,
    token_status: queryError ? 'UNKNOWN' : 'CLI_OK',
    last_error_category: queryError ? 'RUN_LIST_QUERY_FAILED' : null,
    last_error_http_status: null,
    commercial_dispatches: sameWindow ? Math.max(0, Number(state.commercial_dispatches) || 0) : 0,
    recovery_dispatches: sameWindow ? Math.max(0, Number(state.recovery_dispatches) || 0) : 0,
    commercial_attempts: sameWindow
      ? Math.max(Number(state.commercial_attempts) || 0, Number(state.commercial_dispatches) || 0)
      : 0,
    recovery_attempts: sameWindow
      ? Math.max(Number(state.recovery_attempts) || 0, Number(state.recovery_dispatches) || 0)
      : 0,
    failed_dispatch_attempts: sameWindow ? Math.max(0, Number(state.failed_dispatch_attempts) || 0) : 0,
    uncertain_dispatch_attempts: sameWindow ? Math.max(0, Number(state.uncertain_dispatch_attempts) || 0) : 0,
    last_attempt_at: sameWindow ? (state.last_attempt_at || null) : null,
    last_attempt_kind: sameWindow ? (state.last_attempt_kind || null) : null,
    last_attempt_reason: sameWindow ? (state.last_attempt_reason || null) : null,
    last_attempt_status: sameWindow ? (state.last_attempt_status || null) : null,
    last_dispatch_at: sameWindow ? (state.last_dispatch_at || null) : null,
    reconciled_run_id: sameWindow ? (state.reconciled_run_id || null) : null
  };
  report.state_persisted = saveDispatcherState(statePath, nextState);
}

if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = [
    '## eBay Daily Dispatch Watchdog',
    '',
    `- **decision**: ${decision.should_dispatch ? 'DISPATCH' : 'NO_DISPATCH'} (${decision.reason})`,
    `- **quota window start (UTC)**: ${decision.window_start_utc}`,
    `- **primary slot (UTC)**: ${decision.primary_slot_utc}`,
    `- **runs in window**: ${decision.runs_in_window}`,
    `- **ledger outcome**: ${decision.ledger_outcome ?? 'none'}`,
    `- **query error**: ${queryError ?? 'none'}`,
    `- **state persisted**: ${report.state_persisted}`,
    `- **dispatched**: ${report.dispatched}`,
    report.reconciled_run_id ? `- **reconciled run**: ${report.reconciled_run_id}` : '',
    report.dispatch_error ? `- **dispatch error**: ${report.dispatch_error}` : '',
    ''
  ].filter(Boolean);
  try {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n'));
  } catch {
    // A missing summary file never fails the watchdog.
  }
}

console.log(JSON.stringify(report, null, 2));

if (report.dispatch_error || report.error) process.exit(1);
