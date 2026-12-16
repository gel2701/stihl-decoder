import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  DISPATCH_REASONS,
  buildDispatchInputs,
  evaluateDispatchWatchdog,
  normaliseWorkflowRun,
  normaliseWorkflowRuns
} from '../src/affiliate/EbayDispatchWatchdog.js';
import {
  loadDispatcherState,
  readDispatcherConfig,
  readPublicDispatcherStatus,
  resetDispatcherRuntimeForTests,
  runDispatcherTick,
  startEbayDailyDispatchScheduler
} from '../src/affiliate/EbayDailyDispatcher.js';
import { collectCommercialHealthSnapshot } from '../src/databaseMonitor.js';

const NOW = new Date('2026-12-15T09:05:00.000Z');
const WINDOW = '2026-12-15T08:00:00.000Z';
const SECRET_TOKEN = 'ghp_Wave10FSuperSecretTokenValue1234567890';

const NO_LEDGER_PATH = path.join(tempDir(), 'no-ledger.json');
const ENABLED_ENV = {
  EBAY_DAILY_DISPATCH_ENABLED: 'true',
  EBAY_DAILY_DISPATCH_TOKEN: SECRET_TOKEN,
  GITHUB_REPOSITORY: 'gel2701/stihl-decoder',
  EBAY_DAILY_RUN_LEDGER_PATH: NO_LEDGER_PATH
};

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'wave10f-dispatcher-'));
}

function tempStatePath() {
  return path.join(tempDir(), 'dispatcher_state.json');
}

// Representative GitHub REST API response (shape of
// GET /repos/{owner}/{repo}/actions/workflows/{workflow}/runs).
const REST_RUNS_RESPONSE = {
  total_count: 2,
  workflow_runs: [
    {
      id: 49440000101,
      name: 'Dual Market Affiliate Expansion (NL + DE)',
      node_id: 'WFR_kwLOUCUnhs8AAAALeXMHQA',
      head_branch: 'main',
      head_sha: '66ef27ed8e1570a9acc20311f45b1e6a4ee2af21',
      path: '.github/workflows/dual-market-expansion.yml',
      run_number: 12,
      event: 'schedule',
      display_title: 'Dual Market Affiliate Expansion (NL + DE)',
      status: 'completed',
      conclusion: 'success',
      workflow_id: 451668933,
      run_attempt: 1,
      created_at: '2026-12-15T08:30:05Z',
      updated_at: '2026-12-15T08:41:00Z',
      html_url: 'https://github.com/gel2701/stihl-decoder/actions/runs/49440000101'
    },
    {
      id: 49282221888,
      name: 'Dual Market Affiliate Expansion (NL + DE)',
      head_branch: 'main',
      run_number: 11,
      event: 'workflow_dispatch',
      display_title: 'Dual Market Affiliate Expansion (NL + DE)',
      status: 'completed',
      conclusion: 'failure',
      created_at: '2026-12-14T12:05:54Z',
      updated_at: '2026-12-14T12:20:20Z',
      html_url: 'https://github.com/gel2701/stihl-decoder/actions/runs/49282221888'
    }
  ]
};

// Representative GitHub CLI response (`gh run list --json ...`).
const CLI_RUNS_RESPONSE = [
  {
    databaseId: 49440000101,
    createdAt: '2026-12-15T08:30:05Z',
    updatedAt: '2026-12-15T08:41:00Z',
    event: 'schedule',
    status: 'completed',
    conclusion: 'success',
    displayTitle: 'Dual Market Affiliate Expansion (NL + DE)',
    headBranch: 'main',
    runNumber: 12
  },
  {
    databaseId: 49282221888,
    createdAt: '2026-12-14T12:05:54Z',
    updatedAt: '2026-12-14T12:20:20Z',
    event: 'workflow_dispatch',
    status: 'completed',
    conclusion: 'failure',
    displayTitle: 'Dual Market Affiliate Expansion (NL + DE)',
    headBranch: 'main',
    runNumber: 11
  }
];

function ledgerRecord(overrides = {}) {
  return {
    window_start_utc: WINDOW,
    run_id: '49440000101',
    outcome: 'COMMERCIAL_RUN_COMPLETED',
    recorded_at: '2026-12-15T08:35:00.000Z',
    live_api_calls: 654,
    active_offers_before: 13650,
    active_offers_after: 13737,
    new_active_offers: 87,
    first_nl_buyable_parts_added: 3,
    first_de_buyable_parts_added: 84,
    ...overrides
  };
}

function runsWith(overrides = {}) {
  return {
    total_count: 1,
    workflow_runs: [{
      id: 49440000101,
      event: 'schedule',
      status: 'completed',
      conclusion: 'success',
      created_at: '2026-12-15T08:30:05Z',
      display_title: 'Dual Market Affiliate Expansion (NL + DE)',
      ...overrides
    }]
  };
}

function fakeGithubFetch({ runsPayload = { total_count: 0, workflow_runs: [] }, getStatus = 200, postStatus = 204, getMode = 'json', rejectGet = null, delayGetMs = 0, onGet = null } = {}) {
  const calls = [];
  const impl = async (url, options = {}) => {
    const method = String(options.method || 'GET');
    calls.push({ url, method, body: options.body ? JSON.parse(options.body) : null });
    if (method === 'POST') {
      return { ok: postStatus >= 200 && postStatus < 300, status: postStatus, headers: { get: () => null }, text: async () => '' };
    }
    if (onGet) onGet(calls);
    if (delayGetMs > 0) await new Promise(resolve => setTimeout(resolve, delayGetMs));
    if (rejectGet) throw rejectGet;
    if (getStatus !== 200) {
      return { ok: false, status: getStatus, headers: { get: () => null }, text: async () => 'error' };
    }
    if (getMode === 'invalid_json') {
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => { throw new SyntaxError('Unexpected token'); } };
    }
    if (getMode === 'raw') {
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => runsPayload };
    }
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => runsPayload };
  };
  impl.calls = calls;
  impl.posts = () => calls.filter(call => call.method === 'POST');
  return impl;
}

beforeEach(() => {
  resetDispatcherRuntimeForTests();
});

test('Wave 10F §2A: GitHub REST and GitHub CLI run shapes normalise to one internal shape', () => {
  const rest = normaliseWorkflowRun(REST_RUNS_RESPONSE.workflow_runs[0]);
  assert.equal(rest.databaseId, 49440000101);
  assert.equal(rest.createdAt, '2026-12-15T08:30:05Z');
  assert.equal(rest.displayTitle, 'Dual Market Affiliate Expansion (NL + DE)');
  assert.equal(rest.event, 'schedule');
  assert.equal(rest.status, 'completed');
  assert.equal(rest.conclusion, 'success');

  const fromRest = normaliseWorkflowRuns(REST_RUNS_RESPONSE);
  const fromCli = normaliseWorkflowRuns(CLI_RUNS_RESPONSE);
  assert.equal(fromRest.length, 2);
  assert.equal(fromCli.length, 2);
  for (let index = 0; index < fromRest.length; index += 1) {
    assert.equal(fromRest[index].databaseId, fromCli[index].databaseId);
    assert.equal(fromRest[index].createdAt, fromCli[index].createdAt);
    assert.equal(fromRest[index].conclusion, fromCli[index].conclusion);
  }
});

test('Wave 10F §2A regression: a completed REST run inside the window blocks the dispatch', () => {
  const decision = evaluateDispatchWatchdog({ runs: REST_RUNS_RESPONSE, now: NOW });
  assert.equal(decision.should_dispatch, false);
  assert.equal(decision.reason, DISPATCH_REASONS.WINDOW_ALREADY_HAS_RUN);
  assert.equal(decision.runs_in_window, 1);
  assert.equal(decision.last_run_in_window.databaseId, 49440000101);
  assert.equal(decision.last_run_in_window.createdAt, '2026-12-15T08:30:05Z');

  const decisionCli = evaluateDispatchWatchdog({ runs: CLI_RUNS_RESPONSE, now: NOW });
  assert.equal(decisionCli.should_dispatch, decision.should_dispatch);
  assert.equal(decisionCli.reason, decision.reason);
  assert.equal(decisionCli.runs_in_window, decision.runs_in_window);
});

test('Wave 10F §2A regression: a running REST run blocks with its numeric id', () => {
  const decision = evaluateDispatchWatchdog({
    runs: runsWith({ status: 'in_progress', conclusion: null, created_at: '2026-12-15T08:31:00Z' }),
    now: NOW
  });
  assert.equal(decision.should_dispatch, false);
  assert.equal(decision.reason, DISPATCH_REASONS.RUN_IN_PROGRESS);
  assert.equal(decision.running_run_id, 49440000101);
});

test('Wave 10F §2B + §2C regression: the dispatcher reads REST runs and does not POST again', async () => {
  const fetchImpl = fakeGithubFetch({ runsPayload: REST_RUNS_RESPONSE });
  const report = await runDispatcherTick({
    fetchImpl,
    config: readDispatcherConfig(ENABLED_ENV),
    now: NOW,
    statePath: tempStatePath()
  });
  assert.equal(report.runs_checked, 2);
  assert.equal(report.should_dispatch, false);
  assert.equal(report.reason, DISPATCH_REASONS.WINDOW_ALREADY_HAS_RUN);
  assert.equal(report.dispatched, false);
  assert.equal(fetchImpl.posts().length, 0);
});

test('Wave 10F §2B: a completed commercial batch blocks, whatever the run list says', () => {
  const decision = evaluateDispatchWatchdog({
    runs: [],
    ledger: { records: [ledgerRecord({ outcome: 'COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS' })] },
    now: NOW
  });
  assert.equal(decision.should_dispatch, false);
  assert.equal(decision.reason, DISPATCH_REASONS.WINDOW_COMMERCIAL_COMPLETED);
  assert.equal(decision.ledger_outcome, 'COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS');
});

test('Wave 10F §2B: audit-only, skipped and recovery-only runs never block a commercial batch', () => {
  const cases = [
    ['AUDIT_ONLY', DISPATCH_REASONS.AUDIT_ONLY_RETRY],
    ['SKIPPED', DISPATCH_REASONS.SKIPPED_RUN_RETRY],
    ['RECOVERY_ONLY', DISPATCH_REASONS.RECOVERY_ONLY_RETRY]
  ];
  for (const [outcome, reason] of cases) {
    const decision = evaluateDispatchWatchdog({
      runs: runsWith(),
      ledger: { records: [ledgerRecord({ outcome, live_api_calls: 0 })] },
      now: NOW
    });
    assert.equal(decision.should_dispatch, true, outcome);
    assert.equal(decision.dispatch_kind, 'COMMERCIAL', outcome);
    assert.equal(decision.reason, reason, outcome);
  }
});

test('Wave 10F §2B: a failed run before API use allows one bounded retry', () => {
  const ledger = { records: [ledgerRecord({ outcome: 'FAILED', live_api_calls: 0, new_active_offers: null })] };
  const first = evaluateDispatchWatchdog({ runs: runsWith({ conclusion: 'failure' }), ledger, now: NOW });
  assert.equal(first.should_dispatch, true);
  assert.equal(first.reason, DISPATCH_REASONS.FAILED_BEFORE_API_RETRY);
  assert.equal(first.dispatch_kind, 'COMMERCIAL');

  const exhausted = evaluateDispatchWatchdog({
    runs: runsWith({ conclusion: 'failure' }),
    ledger,
    now: NOW,
    dispatchState: { window_start_utc: WINDOW, commercial_dispatches: 2, last_attempt_at: '2026-12-15T08:45:00.000Z' }
  });
  assert.equal(exhausted.should_dispatch, false);
  assert.equal(exhausted.reason, DISPATCH_REASONS.DISPATCH_LIMIT_REACHED);
});

test('Wave 10F §2B: a failed run after API use or without API-call evidence fails closed', () => {
  const afterUse = evaluateDispatchWatchdog({
    runs: runsWith({ conclusion: 'failure' }),
    ledger: { records: [ledgerRecord({ outcome: 'FAILED', live_api_calls: 120 })] },
    now: NOW
  });
  assert.equal(afterUse.should_dispatch, false);
  assert.equal(afterUse.reason, DISPATCH_REASONS.FAILED_AFTER_API_USE);

  const unknown = evaluateDispatchWatchdog({
    runs: runsWith({ conclusion: 'failure' }),
    ledger: { records: [ledgerRecord({ outcome: 'FAILED', live_api_calls: null })] },
    now: NOW
  });
  assert.equal(unknown.should_dispatch, false);
  assert.equal(unknown.reason, DISPATCH_REASONS.FAILED_WITHOUT_API_EVIDENCE);
});

test('Wave 10F §2B: a pending publication gets a bounded recovery dispatch without live API calls', () => {
  for (const outcome of ['RELEASE_PENDING', 'PUBLICATION_FAILED']) {
    const decision = evaluateDispatchWatchdog({
      runs: runsWith(),
      ledger: { records: [ledgerRecord({ outcome, run_id: '49440000101' })] },
      now: NOW
    });
    assert.equal(decision.should_dispatch, true, outcome);
    assert.equal(decision.dispatch_kind, 'RECOVERY', outcome);
    assert.equal(decision.reason, DISPATCH_REASONS.PUBLICATION_RECOVERY_WITHOUT_LIVE_API);
    assert.deepEqual(decision.recover_run_ids, ['49440000101']);
  }

  const inputs = buildDispatchInputs({ kind: 'RECOVERY', recoverRunIds: ['49440000101'] });
  assert.equal(inputs.budget, '0');
  assert.equal(inputs.skip_live_api, 'true');
  assert.equal(inputs.force_run, 'false');
  assert.equal(inputs.recover_run_ids, '49440000101');
  assert.equal(inputs.auto_merge_after_ci, 'true');

  const limitReached = evaluateDispatchWatchdog({
    runs: runsWith(),
    ledger: { records: [ledgerRecord({ outcome: 'RELEASE_PENDING' })] },
    now: NOW,
    dispatchState: { window_start_utc: WINDOW, recovery_dispatches: 2, last_attempt_at: '2026-12-15T08:45:00.000Z' }
  });
  assert.equal(limitReached.should_dispatch, false);
  assert.equal(limitReached.reason, DISPATCH_REASONS.RECOVERY_LIMIT_REACHED);

  const noRunId = evaluateDispatchWatchdog({
    runs: runsWith(),
    ledger: { records: [ledgerRecord({ outcome: 'RELEASE_PENDING', run_id: null })] },
    now: NOW
  });
  assert.equal(noRunId.should_dispatch, false);
  assert.equal(noRunId.reason, DISPATCH_REASONS.RECOVERY_NO_RUN_ID);
});

test('Wave 10F §2B: without ledger record only a skipped or audit-only run allows a bounded dispatch', () => {
  const skipped = evaluateDispatchWatchdog({
    runs: runsWith({ conclusion: 'skipped' }),
    now: NOW
  });
  assert.equal(skipped.should_dispatch, true);
  assert.equal(skipped.reason, DISPATCH_REASONS.SKIPPED_RUN_RETRY);

  const audit = evaluateDispatchWatchdog({
    runs: runsWith({ display_title: 'Dual Market audit-only skip_live_api run' }),
    now: NOW
  });
  assert.equal(audit.should_dispatch, true);
  assert.equal(audit.reason, DISPATCH_REASONS.AUDIT_ONLY_RETRY);

  const failed = evaluateDispatchWatchdog({
    runs: runsWith({ conclusion: 'failure' }),
    now: NOW
  });
  assert.equal(failed.should_dispatch, false);
  assert.equal(failed.reason, DISPATCH_REASONS.RUN_FAILED_WITHOUT_LEDGER);
});

test('Wave 10F §2C: dispatch attempts persist across a restart, with cooldown and a hard limit', async () => {
  const statePath = tempStatePath();
  const config = readDispatcherConfig(ENABLED_ENV);
  const fetchImpl = fakeGithubFetch({ runsPayload: { total_count: 0, workflow_runs: [] } });

  const first = await runDispatcherTick({ fetchImpl, config, now: new Date('2026-12-15T08:35:00Z'), statePath });
  assert.equal(first.dispatched, true);
  assert.equal(first.dispatch_kind, 'COMMERCIAL');
  assert.equal(fetchImpl.posts().length, 1);
  const requestBody = fetchImpl.posts()[0].body;
  assert.equal(requestBody.ref, 'main');
  assert.equal(requestBody.inputs.budget, '1400');
  assert.equal(requestBody.inputs.force_run, 'false');
  assert.equal(requestBody.inputs.auto_merge_after_ci, 'true');
  let state = loadDispatcherState(statePath);
  assert.equal(state.last_attempt_status, 'DISPATCHED');
  assert.equal(state.commercial_dispatches, 1);
  assert.equal(state.window_start_utc, WINDOW);

  const cooldown = await runDispatcherTick({ fetchImpl, config, now: new Date('2026-12-15T08:40:00Z'), statePath });
  assert.equal(cooldown.dispatched, false);
  assert.equal(cooldown.reason, DISPATCH_REASONS.DISPATCH_COOLDOWN);
  assert.equal(fetchImpl.posts().length, 1);

  const retry = await runDispatcherTick({ fetchImpl, config, now: new Date('2026-12-15T09:05:00Z'), statePath });
  assert.equal(retry.dispatched, true);
  assert.equal(fetchImpl.posts().length, 2);
  state = loadDispatcherState(statePath);
  assert.equal(state.commercial_dispatches, 2);

  const limited = await runDispatcherTick({ fetchImpl, config, now: new Date('2026-12-15T09:40:00Z'), statePath });
  assert.equal(limited.dispatched, false);
  assert.equal(limited.reason, DISPATCH_REASONS.DISPATCH_LIMIT_REACHED);
  assert.equal(fetchImpl.posts().length, 2);
});

test('Wave 10F §2C: a failed dispatch POST is recorded and retried only after the cooldown', async () => {
  const statePath = tempStatePath();
  const config = readDispatcherConfig(ENABLED_ENV);
  const failingPost = fakeGithubFetch({ runsPayload: { total_count: 0, workflow_runs: [] }, postStatus: 502 });

  const failed = await runDispatcherTick({ fetchImpl: failingPost, config, now: new Date('2026-12-15T08:35:00Z'), statePath });
  assert.equal(failed.dispatched, false);
  assert.equal(failed.error_category, 'SERVER_ERROR');
  assert.equal(failed.http_status, 502);
  let state = loadDispatcherState(statePath);
  assert.equal(state.last_attempt_status, 'FAILED');
  assert.equal(state.commercial_dispatches, 0);

  const duringCooldown = await runDispatcherTick({ fetchImpl: failingPost, config, now: new Date('2026-12-15T08:40:00Z'), statePath });
  assert.equal(duringCooldown.dispatched, false);
  assert.equal(duringCooldown.reason, DISPATCH_REASONS.DISPATCH_COOLDOWN);
  assert.equal(failingPost.posts().length, 1);

  const working = fakeGithubFetch({ runsPayload: { total_count: 0, workflow_runs: [] } });
  const retried = await runDispatcherTick({ fetchImpl: working, config, now: new Date('2026-12-15T08:55:00Z'), statePath });
  assert.equal(retried.dispatched, true);
  assert.equal(working.posts().length, 1);
  state = loadDispatcherState(statePath);
  assert.equal(state.commercial_dispatches, 1);
});

test('Wave 10F §2C: concurrent ticks cannot dispatch twice', async () => {
  const statePath = tempStatePath();
  const config = readDispatcherConfig(ENABLED_ENV);
  const fetchImpl = fakeGithubFetch({ runsPayload: { total_count: 0, workflow_runs: [] }, delayGetMs: 30 });

  const [first, second] = await Promise.all([
    runDispatcherTick({ fetchImpl, config, now: new Date('2026-12-15T08:35:00Z'), statePath }),
    runDispatcherTick({ fetchImpl, config, now: new Date('2026-12-15T08:35:00Z'), statePath })
  ]);
  assert.equal(fetchImpl.posts().length, 1);
  assert.equal([first, second].filter(report => report.dispatched).length, 1);
  assert.equal([first, second].filter(report => report.reason === 'TICK_IN_PROGRESS').length, 1);
});

test('Wave 10F §2C: 401, 403, 429, 5xx, timeouts, network errors and invalid responses fail closed', async () => {
  const config = readDispatcherConfig(ENABLED_ENV);
  const cases = [
    { name: '401', options: { getStatus: 401 }, category: 'AUTH_TOKEN_INVALID' },
    { name: '403', options: { getStatus: 403 }, category: 'FORBIDDEN' },
    { name: '429', options: { getStatus: 429 }, category: 'RATE_LIMITED' },
    { name: '500', options: { getStatus: 500 }, category: 'SERVER_ERROR' },
    { name: '503', options: { getStatus: 503 }, category: 'SERVER_ERROR' },
    { name: 'invalid json', options: { getMode: 'invalid_json' }, category: 'INVALID_RESPONSE' },
    { name: 'invalid payload', options: { runsPayload: { message: 'Bad credentials' } }, category: 'INVALID_RESPONSE' },
    { name: 'timeout', options: { rejectGet: Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }) }, category: 'TIMEOUT' },
    { name: 'network', options: { rejectGet: new TypeError('fetch failed') }, category: 'NETWORK_ERROR' }
  ];
  for (const testCase of cases) {
    resetDispatcherRuntimeForTests();
    const statePath = tempStatePath();
    const fetchImpl = fakeGithubFetch(testCase.options);
    const report = await runDispatcherTick({ fetchImpl, config, now: new Date('2026-12-15T08:35:00Z'), statePath });
    assert.equal(report.dispatched, false, testCase.name);
    assert.equal(report.error_category, testCase.category, testCase.name);
    assert.equal(fetchImpl.posts().length, 0, testCase.name);
    const state = loadDispatcherState(statePath);
    assert.equal(state.last_check_status, 'ERROR', testCase.name);
    assert.equal(state.last_error_category, testCase.category, testCase.name);
    if (testCase.name === '401') assert.equal(state.token_status, 'INVALID_OR_EXPIRED');
    if (testCase.name === '403') assert.equal(state.token_status, 'FORBIDDEN');
  }
});

test('Wave 10F §2C: the token never appears in a report, the state file or the public status', async () => {
  const statePath = tempStatePath();
  const config = readDispatcherConfig(ENABLED_ENV);
  const fetchImpl = fakeGithubFetch({ getStatus: 401 });
  const report = await runDispatcherTick({ fetchImpl, config, now: new Date('2026-12-15T08:35:00Z'), statePath });
  assert.equal(report.dispatched, false);
  assert.ok(!JSON.stringify(report).includes(SECRET_TOKEN));
  assert.ok(!fs.readFileSync(statePath, 'utf8').includes(SECRET_TOKEN));

  const status = readPublicDispatcherStatus({
    env: ENABLED_ENV,
    state: loadDispatcherState(statePath),
    ledger: { records: [] },
    now: NOW
  });
  assert.ok(!JSON.stringify(status).includes(SECRET_TOKEN));
  assert.equal(status.enabled, true);
  assert.equal(status.token_status, 'INVALID_OR_EXPIRED');
});

test('Wave 10F §5: the public dispatcher status reports enabled state, attempts, batch and recovery without secrets', () => {
  const ledger = {
    records: [
      ledgerRecord({ outcome: 'RELEASE_PENDING', recorded_at: '2026-12-15T08:35:00.000Z', new_active_offers: 87, first_nl_buyable_parts_added: 3, first_de_buyable_parts_added: 84 }),
      ledgerRecord({ outcome: 'COMMERCIAL_RUN_COMPLETED', recorded_at: '2026-12-14T09:10:00.000Z', window_start_utc: '2026-12-14T08:00:00.000Z', new_active_offers: 42, first_nl_buyable_parts_added: 1, first_de_buyable_parts_added: 41, live_api_calls: 520 })
    ]
  };
  const state = {
    window_start_utc: WINDOW,
    commercial_dispatches: 1,
    recovery_dispatches: 0,
    last_tick_at: '2026-12-15T09:00:00.000Z',
    last_check_status: 'OK',
    next_check_at: '2026-12-15T09:30:00.000Z',
    token_status: 'OK',
    last_attempt_at: '2026-12-15T08:35:00.000Z',
    last_attempt_kind: 'COMMERCIAL',
    last_attempt_status: 'DISPATCHED',
    last_attempt_reason: 'NO_RUN_IN_WINDOW',
    window_state: 'PUBLICATION_PENDING',
    window_reason: 'PUBLICATION_RECOVERY_WITHOUT_LIVE_API',
    recovery_status: 'RECOVERY_NEEDED'
  };
  const status = readPublicDispatcherStatus({ env: ENABLED_ENV, state, ledger, now: NOW });
  assert.equal(status.enabled, true);
  assert.equal(status.disabled_reason, null);
  assert.equal(status.last_attempt_at, '2026-12-15T08:35:00.000Z');
  assert.equal(status.last_attempt_kind, 'COMMERCIAL');
  assert.equal(status.last_attempt_status, 'DISPATCHED');
  assert.equal(status.next_check_at, '2026-12-15T09:30:00.000Z');
  assert.equal(status.quota_window_start_utc, WINDOW);
  assert.equal(status.window_outcome, 'RELEASE_PENDING');
  assert.equal(status.recovery_status, 'RECOVERY_NEEDED');
  assert.equal(status.commercial_dispatches_this_window, 1);
  assert.equal(status.last_successful_commercial_batch.new_active_offers, 42);
  assert.equal(status.last_successful_commercial_batch.first_de_buyable_parts_added, 41);
  assert.equal(status.last_successful_commercial_batch.recorded_at, '2026-12-14T09:10:00.000Z');
  assert.ok(!JSON.stringify(status).includes(SECRET_TOKEN));

  const disabled = readPublicDispatcherStatus({ env: {}, state, ledger, now: NOW });
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.disabled_reason, 'DISPATCHER_DISABLED');
  assert.equal(disabled.token_status, null);
  assert.equal(disabled.next_check_at, null);
});

test('Wave 10F §5: the Database Monitor health snapshot carries the dispatcher status', () => {
  const dir = tempDir();
  const ledgerPath = path.join(dir, 'ledger.json');
  const dispatcherStatePath = path.join(dir, 'dispatcher_state.json');
  fs.writeFileSync(ledgerPath, JSON.stringify({
    schema_version: 'wave10b-ebay-daily-run-ledger-v1',
    updated_at: '2026-12-15T08:35:00.000Z',
    records: [ledgerRecord({ outcome: 'COMMERCIAL_RUN_COMPLETED', recorded_at: '2026-12-15T08:40:00.000Z', new_active_offers: 87, first_nl_buyable_parts_added: 3, first_de_buyable_parts_added: 84 })]
  }));
  fs.writeFileSync(dispatcherStatePath, JSON.stringify({
    window_start_utc: WINDOW,
    last_tick_at: '2026-12-15T09:00:00.000Z',
    last_check_status: 'OK',
    next_check_at: '2026-12-15T09:30:00.000Z',
    token_status: 'OK',
    last_attempt_at: '2026-12-15T08:35:00.000Z',
    last_attempt_kind: 'COMMERCIAL',
    last_attempt_status: 'DISPATCHED',
    commercial_dispatches: 1,
    recovery_dispatches: 0,
    window_state: 'COMMERCIAL_COMPLETED',
    recovery_status: 'NOT_REQUIRED'
  }));
  const previous = {
    enabled: process.env.EBAY_DAILY_DISPATCH_ENABLED,
    token: process.env.EBAY_DAILY_DISPATCH_TOKEN
  };
  process.env.EBAY_DAILY_DISPATCH_ENABLED = 'true';
  process.env.EBAY_DAILY_DISPATCH_TOKEN = SECRET_TOKEN;
  try {
    const health = collectCommercialHealthSnapshot({ ledgerPath, dispatcherStatePath, now: NOW });
    assert.equal(health.dispatcher.enabled, true);
    assert.equal(health.dispatcher.last_attempt_at, '2026-12-15T08:35:00.000Z');
    assert.equal(health.dispatcher.next_check_at, '2026-12-15T09:30:00.000Z');
    assert.equal(health.dispatcher.quota_window_start_utc, WINDOW);
    assert.equal(health.dispatcher.recovery_status, 'NOT_REQUIRED');
    assert.equal(health.dispatcher.last_successful_commercial_batch.new_active_offers, 87);
    assert.equal(health.dispatcher.last_successful_commercial_batch.first_nl_buyable_parts_added, 3);
    assert.equal(health.dispatcher.last_successful_commercial_batch.first_de_buyable_parts_added, 84);
    assert.ok(!JSON.stringify(health).includes(SECRET_TOKEN));
  } finally {
    if (previous.enabled === undefined) delete process.env.EBAY_DAILY_DISPATCH_ENABLED;
    else process.env.EBAY_DAILY_DISPATCH_ENABLED = previous.enabled;
    if (previous.token === undefined) delete process.env.EBAY_DAILY_DISPATCH_TOKEN;
    else process.env.EBAY_DAILY_DISPATCH_TOKEN = previous.token;
  }
});

test('Wave 10F §2C: the scheduler starts once and refuses a second start', async () => {
  const env = { ...ENABLED_ENV, AFFILIATE_DATA_DIR: tempDir() };
  const payload = { total_count: 1, workflow_runs: [{ id: 1, created_at: new Date().toISOString(), status: 'in_progress', conclusion: null, event: 'schedule' }] };
  const fetchImpl = fakeGithubFetch({ runsPayload: payload });
  const first = startEbayDailyDispatchScheduler({ env, fetchImpl, log: () => {} });
  assert.equal(first.started, true);
  const second = startEbayDailyDispatchScheduler({ env, fetchImpl, log: () => {} });
  assert.equal(second.started, false);
  assert.equal(second.reason, 'ALREADY_STARTED');
  await new Promise(resolve => setTimeout(resolve, 30));
  first.stop();
  assert.equal(fetchImpl.posts().length, 0);
});

test('Wave 10F / 10G §2C: a write-protected state location blocks commercial dispatch', async () => {
  const dir = tempDir();
  const readOnlyDir = path.join(dir, 'readonly');
  fs.mkdirSync(readOnlyDir);
  const statePath = path.join(readOnlyDir, 'state.json');
  fs.mkdirSync(statePath); // a directory at the file path makes the write fail
  const fetchImpl = fakeGithubFetch({ runsPayload: { total_count: 0, workflow_runs: [] } });
  const report = await runDispatcherTick({
    fetchImpl,
    config: readDispatcherConfig(ENABLED_ENV),
    now: new Date('2026-12-15T08:35:00Z'),
    statePath
  });
  assert.equal(report.enabled, true);
  assert.equal(report.dispatched, false);
  assert.equal(report.error_category, 'STATE_PERSIST_FAILED');
  assert.equal(fetchImpl.posts().length, 0);
});
