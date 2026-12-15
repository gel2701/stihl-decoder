import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DISPATCH_REASONS,
  buildDispatchInputs,
  evaluateDispatchWatchdog,
  resolveDispatchWindowStart
} from '../src/affiliate/EbayDispatchWatchdog.js';

const NOW = new Date('2026-12-15T09:05:00.000Z');

test('Wave 10E §2: the quota window starts at 08:00Z on the same day', () => {
  assert.equal(resolveDispatchWindowStart(new Date('2026-12-15T09:05:00.000Z')), '2026-12-15T08:00:00.000Z');
  assert.equal(resolveDispatchWindowStart(new Date('2026-12-15T03:00:00.000Z')), '2026-12-14T08:00:00.000Z');
});

test('Wave 10E §2: no dispatch before the primary 08:30Z slot', () => {
  const decision = evaluateDispatchWatchdog({ runs: [], now: new Date('2026-12-15T08:10:00.000Z') });
  assert.equal(decision.should_dispatch, false);
  assert.equal(decision.reason, DISPATCH_REASONS.BEFORE_PRIMARY_SLOT);
});

test('Wave 10E §2: a window without any run is dispatched once', () => {
  const decision = evaluateDispatchWatchdog({
    now: NOW,
    runs: [{ databaseId: 1, event: 'schedule', status: 'completed', conclusion: 'success', createdAt: '2026-12-14T08:30:00.000Z' }]
  });
  assert.equal(decision.should_dispatch, true);
  assert.equal(decision.reason, DISPATCH_REASONS.NO_RUN_IN_WINDOW);
  assert.equal(decision.runs_in_window, 0);
});

test('Wave 10E §2: a successful run without ledger record still blocks a second batch (bootstrap)', () => {
  const decision = evaluateDispatchWatchdog({
    now: NOW,
    runs: [{ databaseId: 2, event: 'schedule', status: 'completed', conclusion: 'success', createdAt: '2026-12-15T08:30:04.000Z' }]
  });
  assert.equal(decision.should_dispatch, false);
  assert.equal(decision.reason, DISPATCH_REASONS.WINDOW_ALREADY_HAS_RUN);
});

test('Wave 10E §2 / Wave 10F: a failed or cancelled run without ledger record fails closed', () => {
  for (const [conclusion, reason] of [['failure', DISPATCH_REASONS.RUN_FAILED_WITHOUT_LEDGER], ['cancelled', DISPATCH_REASONS.RUN_CANCELLED_WITHOUT_LEDGER]]) {
    const decision = evaluateDispatchWatchdog({
      now: NOW,
      runs: [{ databaseId: 2, event: 'schedule', status: 'completed', conclusion, createdAt: '2026-12-15T08:30:04.000Z' }]
    });
    assert.equal(decision.should_dispatch, false, conclusion);
    assert.equal(decision.reason, reason);
  }
});

test('Wave 10E §2: a run in progress blocks a second dispatch', () => {
  const decision = evaluateDispatchWatchdog({
    now: NOW,
    runs: [{ databaseId: 3, event: 'workflow_dispatch', status: 'in_progress', createdAt: '2026-12-15T08:31:00.000Z' }]
  });
  assert.equal(decision.should_dispatch, false);
  assert.equal(decision.reason, DISPATCH_REASONS.RUN_IN_PROGRESS);
  assert.equal(decision.running_run_id, 3);
});

test('Wave 10E §2: the dispatch keeps the 400-call reserve and the bounded batch', () => {
  const inputs = buildDispatchInputs();
  assert.equal(inputs.force_run, 'false');
  assert.equal(inputs.budget, '1400');
  assert.ok(Number(inputs.budget) <= 5000 - 400);
  assert.equal(inputs.create_pr, 'true');
  assert.ok(Object.values(inputs).every(value => typeof value === 'string'));
});
