/**
 * Wave 10K — quota guard regressions based on the real 24 December ledger:
 *  - recovery/audit records never hide an earlier failed commercial batch;
 *  - unknown or positive API usage in any commercial FAILED record blocks;
 *  - only a proven failed-before-API batch is eligible for one bounded retry;
 *  - the 51690205322 recovery record is corrected to PUBLISHED (PR #503).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DISPATCH_REASONS,
  evaluateDispatchWatchdog
} from '../src/affiliate/EbayDispatchWatchdog.js';
import { evaluateDailyRunGuard } from '../src/affiliate/WorkflowCoordinator.js';
import {
  EBAY_DAILY_RUN_OUTCOMES,
  evaluateWindowCommercialFailures,
  loadDailyRunLedger
} from '../src/affiliate/DailyRunLedger.js';
import {
  COMMERCIAL_QUEUE_WEIGHTS,
  nextPhaseAllowance
} from '../src/affiliate/CommercialSearchQueues.js';
import { allocateDailyWorkflowBudget } from '../src/affiliate/WorkflowCoordinator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');

const WINDOW = '2026-12-24T08:00:00.000Z';
const NOW = new Date('2026-12-25T00:35:00.000Z');

function actualLedger() {
  const ledger = loadDailyRunLedger(path.join(root, 'data/affiliate/ebay_daily_run_ledger.json'));
  return {
    ...ledger,
    records: ledger.records.filter(record => record.window_start_utc === WINDOW)
  };
}

function withFailedUsage(records, calls) {
  return records.map(record => (
    String(record.run_id) === '51547521458'
      ? { ...record, live_api_calls: calls }
      : record
  ));
}

test('Wave 10K: actual 24 December ledger keeps the failure and marks recovery 51690205322 PUBLISHED (PR #503)', () => {
  const ledger = actualLedger();
  const failed = ledger.records.find(record => String(record.run_id) === '51547521458');
  const recovery = ledger.records.find(record => String(record.run_id) === '51690205322');

  assert.ok(failed, 'the real 24 December FAILED record must exist');
  assert.equal(failed.outcome, 'FAILED');
  assert.equal(failed.live_api_calls, null);
  assert.equal(failed.mode, 'COMMERCIAL');

  assert.ok(recovery, 'the real recovery record must exist');
  assert.equal(recovery.outcome, 'RECOVERY_ONLY');
  assert.equal(recovery.mode, 'RECOVERY');
  assert.equal(recovery.live_api_calls, 0);
  assert.equal(recovery.publication_status, 'PUBLISHED');
  assert.equal(recovery.pr_number, 503);
  assert.equal(recovery.recorded_at, '2026-12-24T23:59:24.644Z', 'recorded_at stays the original recovery timestamp');
  assert.equal(ledger.records.filter(record => record.outcome === 'FAILED').length, 1);
});

test('Wave 10K: watchdog checks all commercial failures and is not masked by a later recovery record', () => {
  const ledger = actualLedger();
  const decision = evaluateDispatchWatchdog({ runs: [], ledger, now: NOW });
  assert.equal(decision.should_dispatch, false);
  assert.equal(decision.window_state, 'FAILED_UNKNOWN_API');
  assert.equal(decision.reason, DISPATCH_REASONS.FAILED_WITHOUT_API_EVIDENCE);
  assert.equal(decision.ledger_recorded_at, '2026-12-24T08:43:52.861Z');
  assert.deepEqual(
    decision.ledger_failed_records.map(record => String(record.run_id)),
    ['51547521458']
  );

  const withRecoveryRun = evaluateDispatchWatchdog({
    runs: [{
      id: 51690205322,
      event: 'workflow_dispatch',
      status: 'completed',
      conclusion: 'success',
      created_at: '2026-12-24T23:58:32Z',
      display_title: 'Dual Market Affiliate Expansion (NL + DE)'
    }],
    ledger,
    now: NOW
  });
  assert.equal(withRecoveryRun.should_dispatch, false);
  assert.equal(withRecoveryRun.reason, DISPATCH_REASONS.FAILED_WITHOUT_API_EVIDENCE);

  const evaluation = evaluateWindowCommercialFailures(ledger, WINDOW);
  assert.equal(evaluation.classification, 'UNKNOWN_API');
  assert.deepEqual(evaluation.counts, { before_api: 0, unknown_api: 1, after_api: 0 });
});

test('Wave 10K: daily guard explicitly blocks a recorded FAILED batch with unknown API usage', () => {
  const ledger = actualLedger();
  const decision = evaluateDailyRunGuard({ now: NOW, eventName: 'schedule', ledger });
  assert.equal(decision.should_run, false);
  assert.equal(decision.reason, 'GUARD_FAILED_WITHOUT_API_EVIDENCE');
  assert.equal(decision.window_outcome, 'FAILED');
  assert.equal(decision.window_record?.live_api_calls, null);

  // A later audit/recovery record must not change the commercial block.
  const withLaterRecovery = {
    records: [
      ...ledger.records,
      {
        window_start_utc: WINDOW,
        run_id: '99999999999',
        outcome: 'RECOVERY_ONLY',
        recorded_at: '2026-12-25T00:20:00.000Z',
        live_api_calls: 0,
        mode: 'RECOVERY',
        publication_status: 'PUBLISHED',
        pr_number: 503
      }
    ]
  };
  const stillBlocked = evaluateDailyRunGuard({ now: NOW, eventName: 'schedule', ledger: withLaterRecovery });
  assert.equal(stillBlocked.should_run, false);
  assert.equal(stillBlocked.reason, 'GUARD_FAILED_WITHOUT_API_EVIDENCE');
});

test('Wave 10K: only a proven failed-before-API batch gets one bounded retry; recovery never masks it', () => {
  const ledger = actualLedger();
  const beforeApi = {
    records: withFailedUsage(ledger.records, 0).concat([{
      window_start_utc: WINDOW,
      run_id: '90000000001',
      outcome: 'AUDIT_ONLY',
      recorded_at: '2026-12-25T00:10:00.000Z',
      live_api_calls: 0,
      mode: 'AUDIT'
    }])
  };

  const retry = evaluateDispatchWatchdog({ runs: [], ledger: beforeApi, now: NOW });
  assert.equal(retry.should_dispatch, true);
  assert.equal(retry.dispatch_kind, 'COMMERCIAL');
  assert.equal(retry.window_state, 'FAILED_BEFORE_API');
  assert.equal(retry.reason, DISPATCH_REASONS.FAILED_BEFORE_API_RETRY);

  const exhausted = evaluateDispatchWatchdog({
    runs: [],
    ledger: beforeApi,
    now: NOW,
    dispatchState: {
      window_start_utc: WINDOW,
      commercial_dispatches: 2,
      last_attempt_at: '2026-12-25T00:00:00.000Z'
    }
  });
  assert.equal(exhausted.should_dispatch, false);
  assert.equal(exhausted.reason, DISPATCH_REASONS.DISPATCH_LIMIT_REACHED);

  const guard = evaluateDailyRunGuard({ now: NOW, eventName: 'workflow_dispatch', ledger: beforeApi });
  assert.equal(guard.should_run, true);
  assert.equal(guard.mode, 'COMMERCIAL');
  assert.equal(guard.reason, 'RETRY_FAILED_BEFORE_API');
});

test('Wave 10K: positive API usage in the recorded 24 December failure blocks both paths', () => {
  const ledger = actualLedger();
  const afterApi = { records: withFailedUsage(ledger.records, 120) };

  const watchdog = evaluateDispatchWatchdog({ runs: [], ledger: afterApi, now: NOW });
  assert.equal(watchdog.should_dispatch, false);
  assert.equal(watchdog.window_state, 'FAILED_AFTER_API');
  assert.equal(watchdog.reason, DISPATCH_REASONS.FAILED_AFTER_API_USE);

  const guard = evaluateDailyRunGuard({ now: NOW, eventName: 'schedule', ledger: afterApi });
  assert.equal(guard.should_run, false);
  assert.equal(guard.reason, 'GUARD_FAILED_AFTER_API_USE');
});

test('Wave 10K: all commercial FAILED records in the window are evaluated, not only the last one', () => {
  const ledger = actualLedger();
  const base = withFailedUsage(ledger.records, 0);
  const secondUnknown = {
    window_start_utc: WINDOW,
    run_id: '90000000002',
    outcome: 'FAILED',
    recorded_at: '2026-12-24T23:00:00.000Z',
    live_api_calls: null,
    mode: 'COMMERCIAL',
    reason: 'FAILED_BEFORE_PUBLICATION'
  };
  const twoFailures = { records: [...base, secondUnknown] };
  const unknownWatchdog = evaluateDispatchWatchdog({ runs: [], ledger: twoFailures, now: NOW });
  assert.equal(unknownWatchdog.should_dispatch, false);
  assert.equal(unknownWatchdog.reason, DISPATCH_REASONS.FAILED_WITHOUT_API_EVIDENCE);
  assert.equal(unknownWatchdog.ledger_failed_records.length, 2, 'both commercial failures are inspected');

  const unknownGuard = evaluateDailyRunGuard({ now: NOW, eventName: 'schedule', ledger: twoFailures });
  assert.equal(unknownGuard.should_run, false);
  assert.equal(unknownGuard.reason, 'GUARD_FAILED_WITHOUT_API_EVIDENCE');

  const positive = { records: [...base, { ...secondUnknown, live_api_calls: 40 }] };
  const positiveWatchdog = evaluateDispatchWatchdog({ runs: [], ledger: positive, now: NOW });
  assert.equal(positiveWatchdog.should_dispatch, false);
  assert.equal(positiveWatchdog.reason, DISPATCH_REASONS.FAILED_AFTER_API_USE);

  const positiveGuard = evaluateDailyRunGuard({ now: NOW, eventName: 'schedule', ledger: positive });
  assert.equal(positiveGuard.should_run, false);
  assert.equal(positiveGuard.reason, 'GUARD_FAILED_AFTER_API_USE');

  const evalBoth = evaluateWindowCommercialFailures(positive, WINDOW);
  assert.equal(evalBoth.classification, 'AFTER_API');
  assert.deepEqual(evalBoth.counts, { before_api: 1, unknown_api: 0, after_api: 1 });
});

test('Wave 10K: the before-API retry is bounded to one retry per window', () => {
  const ledger = actualLedger();
  const firstBeforeApi = withFailedUsage(ledger.records, 0);
  const secondBeforeApi = {
    window_start_utc: WINDOW,
    run_id: '90000000003',
    outcome: 'FAILED',
    recorded_at: '2026-12-25T00:15:00.000Z',
    live_api_calls: 0,
    mode: 'COMMERCIAL',
    reason: 'FAILED_BEFORE_API'
  };
  const retriedAndFailed = { records: [...firstBeforeApi, secondBeforeApi] };

  const watchdog = evaluateDispatchWatchdog({ runs: [], ledger: retriedAndFailed, now: NOW });
  assert.equal(watchdog.should_dispatch, false);
  assert.equal(watchdog.reason, DISPATCH_REASONS.DISPATCH_LIMIT_REACHED);
  assert.equal(watchdog.ledger_failed_records.length, 2);

  const guard = evaluateDailyRunGuard({ now: NOW, eventName: 'schedule', ledger: retriedAndFailed });
  assert.equal(guard.should_run, false);
  assert.equal(guard.reason, 'GUARD_FAILED_RETRY_EXHAUSTED');
});

test('Wave 10K: budget stays at 5000/400/1400 and puts half of 1400 calls on NO_BUY_LINK', () => {
  const budget = allocateDailyWorkflowBudget({ remainingQuota: 5000, limit: 5000, safetyReserve: 400, requestedCap: 1400 });
  assert.equal(budget.total_budget, 1400);
  assert.equal(allocateDailyWorkflowBudget({ remainingQuota: 1799, limit: 5000, safetyReserve: 400, requestedCap: 1400 }).total_budget, 1399);
  assert.equal(allocateDailyWorkflowBudget({ remainingQuota: 390, limit: 5000, safetyReserve: 400, requestedCap: 1400 }).total_budget, 0);

  const weightSum = Object.values(COMMERCIAL_QUEUE_WEIGHTS).reduce((sum, value) => sum + value, 0);
  assert.ok(Math.abs(weightSum - 1) < 1e-9);
  assert.equal(COMMERCIAL_QUEUE_WEIGHTS.NO_BUY_LINK, 0.50);
  assert.equal(COMMERCIAL_QUEUE_WEIGHTS.NO_DE_LINK, 0.25);
  assert.equal(nextPhaseAllowance({ totalBudget: 1400, weight: COMMERCIAL_QUEUE_WEIGHTS.NO_BUY_LINK, spent: 210 }).planned_calls, 700);
  assert.equal(nextPhaseAllowance({ totalBudget: 1400, weight: COMMERCIAL_QUEUE_WEIGHTS.seller_sweeps, spent: 0 }).planned_calls, 70);
  assert.equal(nextPhaseAllowance({ totalBudget: 1400, weight: COMMERCIAL_QUEUE_WEIGHTS.CANDIDATE_MISSING_EVIDENCE, spent: 0 }).planned_calls, 70);
});
