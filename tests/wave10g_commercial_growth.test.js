import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  COMMERCIAL_QUEUE_NAMES,
  buildCommercialSearchQueues,
  nextPhaseAllowance,
  settlePhaseBudget,
  summarizeQueues
} from '../src/affiliate/CommercialSearchQueues.js';
import {
  EBAY_DAILY_RUN_OUTCOMES,
  findDailyRunOutcome,
  recordDailyRunOutcome,
  toNullableNumber
} from '../src/affiliate/DailyRunLedger.js';
import {
  DISPATCH_REASONS,
  evaluateDispatchWatchdog,
  findReconciledDispatchRun
} from '../src/affiliate/EbayDispatchWatchdog.js';
import {
  loadDispatcherState,
  readDispatcherConfig,
  resetDispatcherRuntimeForTests,
  runDispatcherTick
} from '../src/affiliate/EbayDailyDispatcher.js';
import { classifyWorkflowRun, evaluateDailyRunGuard } from '../src/affiliate/WorkflowCoordinator.js';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');
const NOW = new Date('2026-12-15T09:05:00.000Z');
const NOW_ISO = NOW.toISOString();
const WINDOW = '2026-12-15T08:00:00.000Z';

function tempDir(prefix = 'wave10g-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeExecutable(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, { mode: 0o755 });
}

test('Wave 10G queues: five separate dynamic queues with GSC/maintenance/repair priority and cooldown', () => {
  const now = Date.parse('2026-12-16T09:00:00.000Z');
  const recent = new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString();
  const old = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
  const offers = [
    { status: 'ACTIVE', part_number: 'P2', marketplace: 'EBAY_DE', ships_to_nl: false, ships_to_de: true },
    { status: 'ACTIVE', part_number: 'P3', marketplace: 'EBAY_NL', ships_to_nl: true, ships_to_de: false },
    { status: 'ACTIVE', part_number: 'P4', marketplace: 'EBAY_NL', ships_to_nl: true, ships_to_de: true },
    { status: 'ACTIVE', part_number: 'P5', marketplace: 'EBAY_NL', ships_to_nl: true, ships_to_de: false },
    { status: 'ACTIVE', part_number: 'P6', marketplace: 'EBAY_NL', ships_to_nl: true, ships_to_de: false },
    { status: 'ACTIVE', part_number: 'P4', marketplace: 'EBAY_DE', ships_to_nl: false, ships_to_de: true }
  ];
  const partMeta = new Map([
    ['P1', { gsc_tier: 1, gsc_models: ['BG 86'], maintenance: true, repair: false, models: ['BG 86'], sections: ['Maintenance'] }],
    ['P7', { gsc_tier: 2, gsc_models: ['BR 500'], maintenance: false, repair: false, models: ['BR 500'], sections: ['General'] }],
    ['P3', { gsc_tier: 1, gsc_models: ['MS 201'], maintenance: true, repair: true, models: ['MS 201'], sections: ['Maintenance'] }],
    ['P4', { gsc_tier: 3, gsc_models: ['FS 100'], maintenance: false, repair: true, models: ['FS 100'], sections: ['Repair'] }]
  ]);
  const doc = buildCommercialSearchQueues({
    catalogPartNumbers: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'],
    ebayOffers: offers,
    amazonOffers: [],
    candidateRecords: [{ key: 'k1', part_number: 'P6', marketplace: 'EBAY_NL', listing_id: 'v1|1|0', blocking_reason: 'SHIPPING_NOT_CONFIRMED' }],
    partMeta,
    coverage: { covered_de_parts: { P5: recent, P6: recent }, covered_nl_parts: {}, covered_extra_parts: {}, covered_candidate_parts: {} },
    now,
    cooldownDays: 14
  });

  assert.deepEqual(Object.keys(doc.queues).sort(), [...COMMERCIAL_QUEUE_NAMES].sort());
  assert.deepEqual(doc.queues.NO_BUY_LINK.map(e => e.part_number), ['P1', 'P7'], 'GSC P1 ranks before P2-tier part');
  assert.deepEqual(doc.queues.NO_NL_LINK.map(e => e.part_number), ['P2']);
  assert.deepEqual(doc.queues.NO_DE_LINK.map(e => e.part_number), ['P3'], 'recently covered P5 is skipped');
  assert.equal(doc.skipped_recently_covered.NO_DE_LINK, 2);
  assert.deepEqual(doc.queues.EXTRA_OFFER.map(e => e.part_number), ['P4']);
  assert.deepEqual(doc.queues.CANDIDATE_MISSING_EVIDENCE.map(e => e.part_number), ['P6']);
  assert.equal(doc.queues.CANDIDATE_MISSING_EVIDENCE[0].candidates[0].listing_id, 'v1|1|0');
  assert.equal(doc.queues.NO_BUY_LINK[0].gsc_tier, 1);

  const summary = summarizeQueues(doc);
  assert.equal(summary.NO_BUY_LINK.queued, 2);
  assert.equal(summary.NO_BUY_LINK.gsc_priority_parts, 2);

  // The size limit is applied after ranking: a priority part at the end of a
  // large catalog must still be selected.
  const largeCatalog = Array.from({ length: 5000 }, (_, i) => `X${String(i).padStart(5, '0')}`);
  largeCatalog.push('PRIORITY');
  const limited = buildCommercialSearchQueues({
    catalogPartNumbers: largeCatalog,
    partMeta: new Map([['PRIORITY', { gsc_tier: 1, gsc_models: ['MS 261'], maintenance: true, repair: false, models: ['MS 261'], sections: ['Maintenance'] }]]),
    limitPerQueue: 1,
    now
  });
  assert.equal(limited.queue_totals.NO_BUY_LINK, 5001);
  assert.deepEqual(limited.queues.NO_BUY_LINK.map(e => e.part_number), ['PRIORITY']);
  assert.equal(summarizeQueues(limited).NO_BUY_LINK.included, 1);

  // Coverage expires after the cooldown, so P5 becomes searchable again.
  const later = buildCommercialSearchQueues({
    catalogPartNumbers: ['P5'],
    ebayOffers: offers.filter(o => o.part_number === 'P5'),
    coverage: { covered_de_parts: { P5: old } },
    now,
    cooldownDays: 14
  });
  assert.deepEqual(later.queues.NO_DE_LINK.map(e => e.part_number), ['P5']);

  // Budget redistribution: unused share carries to the next phase without double counting.
  const seller = nextPhaseAllowance({ totalBudget: 1400, weight: 0.10, spent: 0, carryBudget: 0 });
  assert.equal(seller.planned_calls, 140);
  assert.equal(seller.allowance_calls, 140);
  const carry = settlePhaseBudget({ plannedCalls: seller.planned_calls, carryBudget: seller.carry_in, usedCalls: 123 });
  assert.equal(carry, 17);
  const direct = nextPhaseAllowance({ totalBudget: 1400, weight: 0.05, spent: 123, carryBudget: carry });
  assert.equal(direct.allowance_calls, 87);
  assert.equal(direct.phase_end_call_index, 210);
  assert.equal(settlePhaseBudget({ plannedCalls: direct.planned_calls, carryBudget: direct.carry_in, usedCalls: 0 }), 87);
});

test('Wave 10G ledger: unknown stays null, never 0, and per-run updates preserve earlier fields', () => {
  assert.equal(toNullableNumber(null), null);
  assert.equal(toNullableNumber(undefined), null);
  assert.equal(toNullableNumber(''), null);
  assert.equal(toNullableNumber('  '), null);
  assert.equal(toNullableNumber(false), null);
  assert.equal(toNullableNumber('0'), 0);
  assert.equal(toNullableNumber(0), 0);

  const dir = tempDir('wave10g-ledger-');
  const filePath = path.join(dir, 'ledger.json');
  const recorded = recordDailyRunOutcome({
    filePath,
    outcome: EBAY_DAILY_RUN_OUTCOMES.FAILED,
    windowStartUtc: WINDOW,
    runId: '999',
    now: NOW,
    details: { mode: 'COMMERCIAL' }
  });
  assert.equal(recorded.live_api_calls, null);
  assert.equal(recorded.active_offers_before, null);
  assert.equal(recorded.new_active_offers, null);
  assert.equal(recorded.first_any_buyable_parts_added, null);
  assert.equal(recorded.publication_status, null);

  recordDailyRunOutcome({
    filePath,
    outcome: EBAY_DAILY_RUN_OUTCOMES.RELEASE_PENDING,
    windowStartUtc: WINDOW,
    runId: '999',
    now: new Date(NOW.getTime() + 60000),
    details: {
      live_api_calls: 200,
      active_offers_before: 11070,
      active_offers_after: 11070,
      new_active_offers: 0,
      first_any_buyable_parts_added: 0,
      shipping_proof_improvements: 2,
      publication_status: 'PENDING',
      discovery_status: 'COMPLETED',
      mode: 'COMMERCIAL'
    }
  });
  recordDailyRunOutcome({
    filePath,
    outcome: EBAY_DAILY_RUN_OUTCOMES.COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS,
    windowStartUtc: WINDOW,
    runId: '999',
    now: new Date(NOW.getTime() + 120000),
    details: { publication_status: 'PUBLISHED', pr_number: 499, mode: 'COMMERCIAL' }
  });
  const fresh = loadLedger(filePath);
  assert.equal(fresh.records.length, 1);
  assert.equal(fresh.records[0].live_api_calls, 200);
  assert.equal(fresh.records[0].active_offers_before, 11070);
  assert.equal(fresh.records[0].shipping_proof_improvements, 2);
  assert.equal(fresh.records[0].publication_status, 'PUBLISHED');
  assert.equal(fresh.records[0].pr_number, 499);

  // A later audit/recovery record must not hide a completed commercial record.
  recordDailyRunOutcome({
    filePath,
    outcome: EBAY_DAILY_RUN_OUTCOMES.AUDIT_ONLY,
    windowStartUtc: WINDOW,
    runId: '1000',
    now: new Date(NOW.getTime() + 180000),
    details: { mode: 'AUDIT', live_api_calls: 0 }
  });
  const outcome = findDailyRunOutcome(loadLedger(filePath), WINDOW);
  assert.equal(outcome.outcome, EBAY_DAILY_RUN_OUTCOMES.COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS);
  fs.rmSync(dir, { recursive: true, force: true });
});

function loadLedger(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

test('Wave 10G record script: null-safe metrics and run-scoped report acceptance', () => {
  const dir = tempDir('wave10g-record-');
  const reportDir = path.join(dir, 'output', 'dual-market');
  fs.mkdirSync(reportDir, { recursive: true });
  const ledgerPath = path.join(dir, 'ledger.json');
  const report = {
    execution: {
      run_id: '12345',
      api_calls: 200,
      api_telemetry: { search_calls: 200, get_item_calls: 0, get_items_calls: 0, browse_quota_calls: 200 },
      ebay_nl_confirmed_to_de_new: 2,
      ebay_de_direct_confirmed_to_de_new: 1,
      ebay_de_confirmed_to_nl_new: 0,
      first_nl_buyable_parts_added: 1,
      first_de_buyable_parts_added: 2,
      first_any_buyable_parts_added: 2
    },
    ebay_before: { total: 11070 },
    ebay_after: { total: 11073 }
  };
  fs.writeFileSync(path.join(reportDir, 'DUAL_MARKET_REPORT.json'), JSON.stringify(report));
  const script = path.join(ROOT, 'scripts', 'record_ebay_daily_run_outcome.mjs');
  const run1 = spawnSync('node', [
    script,
    '--ledger=' + ledgerPath,
    '--outcome=COMMERCIAL_RUN_COMPLETED',
    '--mode=COMMERCIAL',
    '--reason=PUBLISHED',
    '--publication-status=PUBLISHED',
    '--discovery-status=COMPLETED',
    '--pr=499'
  ], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, GITHUB_RUN_ID: '12345', GITHUB_EVENT_NAME: 'workflow_dispatch' }
  });
  assert.equal(run1.status, 0, run1.stderr);
  let ledger = loadLedger(ledgerPath);
  assert.equal(ledger.records[0].run_id, '12345');
  assert.equal(ledger.records[0].live_api_calls, 200);
  assert.equal(ledger.records[0].active_offers_before, 11070);
  assert.equal(ledger.records[0].active_offers_after, 11073);
  assert.equal(ledger.records[0].new_active_offers, 3);
  assert.equal(ledger.records[0].first_any_buyable_parts_added, 2);
  assert.equal(ledger.records[0].shipping_proof_improvements, 3);
  assert.equal(ledger.records[0].publication_status, 'PUBLISHED');
  assert.equal(ledger.records[0].event_name, 'workflow_dispatch');

  // Stale report from another run must be ignored: unknown values stay null.
  const run2 = spawnSync('node', [
    script,
    '--ledger=' + ledgerPath,
    '--outcome=FAILED',
    '--mode=COMMERCIAL',
    '--reason=FAILED_BEFORE_PUBLICATION'
  ], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, GITHUB_RUN_ID: '12346', GITHUB_EVENT_NAME: 'workflow_dispatch' }
  });
  assert.equal(run2.status, 0, run2.stderr);
  ledger = loadLedger(ledgerPath);
  const stale = ledger.records.find(r => r.run_id === '12346');
  assert.ok(stale);
  assert.equal(stale.live_api_calls, null);
  assert.equal(stale.active_offers_before, null);
  assert.equal(stale.new_active_offers, null);
  assert.equal(stale.publication_status, 'NOT_PUBLISHED');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Wave 10G watchdog decision: query failure fails closed, workflow_dispatch is commercial, attempts are bounded', () => {
  const failedQuery = evaluateDispatchWatchdog({ runs: [], now: NOW, queryError: 'GH_RUN_LIST_FAILED' });
  assert.equal(failedQuery.should_dispatch, false);
  assert.equal(failedQuery.reason, DISPATCH_REASONS.RUN_LIST_QUERY_FAILED);
  assert.equal(failedQuery.window_state, 'RUN_LIST_QUERY_FAILED');

  const commercialDispatchRun = {
    databaseId: 7,
    event: 'workflow_dispatch',
    status: 'completed',
    conclusion: 'success',
    createdAt: '2026-12-15T08:31:00.000Z',
    displayTitle: 'Dual Market Affiliate Expansion (NL + DE)'
  };
  const blocked = evaluateDispatchWatchdog({ runs: [commercialDispatchRun], now: NOW });
  assert.equal(blocked.should_dispatch, false);
  assert.equal(blocked.reason, DISPATCH_REASONS.WINDOW_ALREADY_HAS_RUN);
  assert.equal(classifyWorkflowRun(commercialDispatchRun), EBAY_DAILY_RUN_OUTCOMES.COMMERCIAL_RUN_COMPLETED);

  const auditDispatch = { ...commercialDispatchRun, displayTitle: 'Audit only' };
  assert.equal(classifyWorkflowRun(auditDispatch), EBAY_DAILY_RUN_OUTCOMES.AUDIT_ONLY);

  // A previously failed attempt counts toward the hard limit even if no success was recorded.
  const attemptLimit = evaluateDispatchWatchdog({
    runs: [],
    now: NOW,
    dispatchState: {
      window_start_utc: WINDOW,
      commercial_dispatches: 0,
      commercial_attempts: 2,
      last_attempt_at: '2026-12-15T08:35:00.000Z'
    }
  });
  assert.equal(attemptLimit.should_dispatch, false);
  assert.equal(attemptLimit.reason, DISPATCH_REASONS.DISPATCH_LIMIT_REACHED);

  const recoveryLimit = evaluateDispatchWatchdog({
    runs: [],
    now: NOW,
    ledger: { records: [{ window_start_utc: WINDOW, run_id: '777', outcome: 'RELEASE_PENDING', recorded_at: '2026-12-15T08:35:00.000Z' }] },
    dispatchState: {
      window_start_utc: WINDOW,
      recovery_dispatches: 0,
      recovery_attempts: 2,
      last_attempt_at: '2026-12-15T08:35:00.000Z'
    }
  });
  assert.equal(recoveryLimit.should_dispatch, false);
  assert.equal(recoveryLimit.reason, DISPATCH_REASONS.RECOVERY_LIMIT_REACHED);

  const reconciled = findReconciledDispatchRun({
    runs: [{ ...commercialDispatchRun, createdAt: '2026-12-15T08:35:20.000Z' }],
    attemptAt: '2026-12-15T08:35:00.000Z',
    windowStartUtc: WINDOW
  });
  assert.equal(reconciled.databaseId, 7);

  const guardFailed = evaluateDailyRunGuard({
    now: NOW,
    runs: [{ ...commercialDispatchRun, conclusion: 'failure' }]
  });
  assert.equal(guardFailed.should_run, false);
  assert.equal(guardFailed.reason, 'GUARD_RUN_FAILED_WITHOUT_LEDGER');

  const guardQuery = evaluateDailyRunGuard({
    now: NOW,
    runs: [],
    queryError: 'gh failed',
    ledger: [{ window_start_utc: WINDOW, run_id: '1', outcome: 'SKIPPED', recorded_at: NOW_ISO }]
  });
  assert.equal(guardQuery.should_run, false);
  assert.equal(guardQuery.reason, 'GUARD_QUERY_FAILED_FAIL_CLOSED');
});

function fakeGithubFetch({ runsPayload, postStatus = 204, postBehavior = null, delayGetMs = 0 } = {}) {
  const posts = [];
  let getCalls = 0;
  const impl = async (url, options = {}) => {
    const method = String(options.method || 'GET').toUpperCase();
    if (method === 'POST') {
      posts.push({ url, body: options.body ? JSON.parse(options.body) : null });
      if (typeof postBehavior === 'function') return postBehavior(posts.length, url, options);
      return { ok: postStatus >= 200 && postStatus < 300, status: postStatus, headers: { get: () => null } };
    }
    getCalls += 1;
    if (delayGetMs > 0 && getCalls === 1) await new Promise(resolve => setTimeout(resolve, delayGetMs));
    return { ok: true, status: 200, json: async () => runsPayload };
  };
  impl.posts = () => posts;
  return impl;
}

test('Wave 10G dispatcher: timeout POST is reconciled before retry, failed attempts are limited', async () => {
  resetDispatcherRuntimeForTests();
  const dir = tempDir('wave10g-dispatch-');
  const statePath = path.join(dir, 'state.json');
  const config = readDispatcherConfig({
    EBAY_DAILY_DISPATCH_ENABLED: 'true',
    EBAY_DAILY_DISPATCH_TOKEN: 'test-token',
    GITHUB_REPOSITORY: 'gel2701/stihl-decoder',
    EBAY_DAILY_RUN_LEDGER_PATH: path.join(dir, 'no-ledger.json')
  });
  const timingOutFetch = fakeGithubFetch({
    runsPayload: { workflow_runs: [] },
    postBehavior: () => { throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }); }
  });
  const first = await runDispatcherTick({
    fetchImpl: timingOutFetch,
    config,
    now: new Date('2026-12-15T08:35:00.000Z'),
    statePath
  });
  assert.equal(first.dispatched, false);
  assert.equal(first.error_category, 'TIMEOUT');
  assert.equal(timingOutFetch.posts().length, 1);
  let state = loadDispatcherState(statePath);
  assert.equal(state.last_attempt_status, 'UNCERTAIN');
  assert.equal(state.commercial_attempts, 1);
  assert.equal(state.uncertain_dispatch_attempts, 1);

  // The next tick finds the dispatched run; it must reconcile and not POST again.
  const reconciledFetch = fakeGithubFetch({
    runsPayload: {
      workflow_runs: [{
        id: 888,
        event: 'workflow_dispatch',
        status: 'in_progress',
        conclusion: null,
        created_at: '2026-12-15T08:35:20Z',
        display_title: 'Dual Market Affiliate Expansion (NL + DE)'
      }]
    }
  });
  const second = await runDispatcherTick({
    fetchImpl: reconciledFetch,
    config,
    now: new Date('2026-12-15T08:36:00.000Z'),
    statePath
  });
  assert.equal(second.dispatched, false);
  assert.equal(second.reconciled_run_id, 888);
  assert.equal(second.reason, DISPATCH_REASONS.RUN_IN_PROGRESS);
  assert.equal(reconciledFetch.posts().length, 0);
  state = loadDispatcherState(statePath);
  assert.equal(state.last_attempt_status, 'DISPATCHED_RECONCILED');
  assert.equal(state.reconciled_run_id, 888);
  assert.equal(state.commercial_dispatches, 1);

  // Two failed attempts (HTTP 500) consume the hard limit; a third dispatch is refused.
  const failedState = path.join(dir, 'failed-state.json');
  const failingFetch = fakeGithubFetch({ runsPayload: { workflow_runs: [] }, postStatus: 500 });
  for (const time of ['2026-12-15T08:35:00Z', '2026-12-15T08:55:00Z']) {
    resetDispatcherRuntimeForTests();
    const result = await runDispatcherTick({
      fetchImpl: failingFetch,
      config,
      now: new Date(time),
      statePath: failedState
    });
    assert.equal(result.dispatched, false);
    assert.equal(result.error_category, 'SERVER_ERROR');
  }
  resetDispatcherRuntimeForTests();
  const limited = await runDispatcherTick({
    fetchImpl: failingFetch,
    config,
    now: new Date('2026-12-15T09:20:00Z'),
    statePath: failedState
  });
  assert.equal(limited.dispatched, false);
  assert.equal(limited.reason, DISPATCH_REASONS.DISPATCH_LIMIT_REACHED);
  assert.equal(failingFetch.posts().length, 2);
  state = loadDispatcherState(failedState);
  assert.equal(state.commercial_attempts, 2);
  assert.equal(state.failed_dispatch_attempts, 2);
  await Promise.resolve();
  resetDispatcherRuntimeForTests();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Wave 10G watchdog script: reads ledger, fails closed on query error, uses recovery inputs, blocks on unwritable state', () => {
  const dir = tempDir('wave10g-watchdog-');
  const binDir = path.join(dir, 'bin');
  const logPath = path.join(dir, 'gh.log');
  const runsPath = path.join(dir, 'runs.json');
  const fakeGh = [
    '#!/bin/sh',
    'printf \'%s\\n\' "$*" >> "$GH_LOG"',
    'if [ "$1" = "run" ] && [ "$2" = "list" ]; then',
    '  if [ "${GH_RUN_LIST_FAIL:-0}" = "1" ]; then',
    '    echo "HTTP 502" >&2',
    '    exit 1',
    '  fi',
    '  cat "$GH_RUNS_JSON"',
    '  exit 0',
    'fi',
    'if [ "$1" = "workflow" ] && [ "$2" = "run" ]; then',
    '  if [ "${GH_DISPATCH_FAIL:-0}" = "1" ]; then',
    '    echo "HTTP 500" >&2',
    '    exit 1',
    '  fi',
    '  exit 0',
    'fi',
    'exit 0',
    ''
  ].join('\n');
  writeExecutable(path.join(binDir, 'gh'), fakeGh);
  const baseEnv = {
    ...process.env,
    PATH: `${binDir}:${process.env.PATH}`,
    GITHUB_REPOSITORY: 'gel2701/stihl-decoder',
    GH_LOG: logPath,
    GH_RUNS_JSON: runsPath,
    EBAY_DAILY_DISPATCH_NOW: '2026-12-15T09:05:00Z'
  };
  const script = path.join(ROOT, 'scripts', 'ebay_daily_dispatch_watchdog.mjs');

  // 1. Failed run-list query never becomes an empty run list.
  fs.writeFileSync(runsPath, '[]');
  fs.writeFileSync(logPath, '');
  const state1 = path.join(dir, 'state1.json');
  const ledger1 = path.join(dir, 'ledger1.json');
  const failedQuery = spawnSync('node', [script], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...baseEnv, GH_RUN_LIST_FAIL: '1', EBAY_DAILY_DISPATCH_STATE_PATH: state1, EBAY_DAILY_RUN_LEDGER_PATH: ledger1 }
  });
  assert.equal(failedQuery.status, 1);
  const report1 = JSON.parse(failedQuery.stdout);
  assert.equal(report1.query_error, 'GH_RUN_LIST_FAILED');
  assert.equal(report1.dispatched, false);
  assert.equal(report1.reason, DISPATCH_REASONS.RUN_LIST_QUERY_FAILED);
  assert.equal(readLog(logPath).includes('workflow run'), false);

  // 2. Pending publication reads the ledger and passes real recovery inputs.
  fs.writeFileSync(logPath, '');
  const ledger2 = path.join(dir, 'ledger2.json');
  recordDailyRunOutcome({
    filePath: ledger2,
    outcome: EBAY_DAILY_RUN_OUTCOMES.RELEASE_PENDING,
    windowStartUtc: WINDOW,
    runId: '777',
    now: NOW,
    details: { live_api_calls: 200, active_offers_before: 11070, active_offers_after: 11073, new_active_offers: 3, mode: 'COMMERCIAL' }
  });
  const state2 = path.join(dir, 'state2.json');
  const recovery = spawnSync('node', [script], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...baseEnv, EBAY_DAILY_DISPATCH_STATE_PATH: state2, EBAY_DAILY_RUN_LEDGER_PATH: ledger2 }
  });
  assert.equal(recovery.status, 0, recovery.stderr);
  const report2 = JSON.parse(recovery.stdout);
  assert.equal(report2.ledger_outcome, 'RELEASE_PENDING');
  assert.equal(report2.dispatched, true);
  assert.equal(report2.dispatch_kind, 'RECOVERY');
  assert.deepEqual(report2.recover_run_ids, ['777']);
  const recoveryLog = readLog(logPath);
  assert.match(recoveryLog, /workflow run dual-market-expansion\.yml/);
  assert.match(recoveryLog, /-f recover_run_ids=777/);
  assert.match(recoveryLog, /-f budget=0/);
  assert.match(recoveryLog, /-f skip_live_api=true/);
  assert.match(recoveryLog, /-f force_run=false/);
  assert.equal(loadDispatcherState(state2).last_attempt_status, 'DISPATCHED');

  // 3. A completed commercial ledger record blocks without reading the run list as empty.
  fs.writeFileSync(logPath, '');
  const ledger3 = path.join(dir, 'ledger3.json');
  recordDailyRunOutcome({
    filePath: ledger3,
    outcome: EBAY_DAILY_RUN_OUTCOMES.COMMERCIAL_RUN_COMPLETED,
    windowStartUtc: WINDOW,
    runId: '778',
    now: NOW,
    details: { live_api_calls: 200, active_offers_before: 11070, active_offers_after: 11073, new_active_offers: 3, mode: 'COMMERCIAL' }
  });
  const completed = spawnSync('node', [script], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...baseEnv, EBAY_DAILY_DISPATCH_STATE_PATH: path.join(dir, 'state3.json'), EBAY_DAILY_RUN_LEDGER_PATH: ledger3 }
  });
  assert.equal(completed.status, 0, completed.stderr);
  const report3 = JSON.parse(completed.stdout);
  assert.equal(report3.dispatched, false);
  assert.equal(report3.reason, DISPATCH_REASONS.WINDOW_COMMERCIAL_COMPLETED);
  assert.equal(readLog(logPath).includes('workflow run'), false);

  // 4. Unwritable persistent state blocks commercial dispatch.
  fs.writeFileSync(logPath, '');
  const blockedStatePath = path.join(dir, 'state-directory');
  fs.mkdirSync(blockedStatePath);
  const blocked = spawnSync('node', [script], {
    cwd: ROOT,
    encoding: 'utf8',
    env: {
      ...baseEnv,
      EBAY_DAILY_DISPATCH_STATE_PATH: blockedStatePath,
      EBAY_DAILY_RUN_LEDGER_PATH: path.join(dir, 'empty-ledger.json')
    }
  });
  assert.equal(blocked.status, 1);
  const report4 = JSON.parse(blocked.stdout);
  assert.equal(report4.dispatched, false);
  assert.equal(report4.error_category, 'STATE_PERSIST_FAILED');
  assert.equal(readLog(logPath).includes('workflow run'), false);

  // 5. Persistent UNCERTAIN attempt is reconciled against the run list before retry.
  fs.writeFileSync(logPath, '');
  fs.writeFileSync(runsPath, JSON.stringify([{
    databaseId: 889,
    event: 'workflow_dispatch',
    status: 'in_progress',
    conclusion: null,
    createdAt: '2026-12-15T08:35:20Z',
    displayTitle: 'Dual Market Affiliate Expansion (NL + DE)'
  }]));
  const state5 = path.join(dir, 'state5.json');
  fs.writeFileSync(state5, JSON.stringify({
    schema_version: 'wave10f-ebay-daily-dispatcher-state-v1',
    window_start_utc: WINDOW,
    commercial_dispatches: 0,
    recovery_dispatches: 0,
    commercial_attempts: 1,
    recovery_attempts: 0,
    last_attempt_at: '2026-12-15T08:35:00.000Z',
    last_attempt_kind: 'COMMERCIAL',
    last_attempt_status: 'UNCERTAIN'
  }));
  const reconciled = spawnSync('node', [script], {
    cwd: ROOT,
    encoding: 'utf8',
    env: {
      ...baseEnv,
      EBAY_DAILY_DISPATCH_NOW: '2026-12-15T08:36:00Z',
      EBAY_DAILY_DISPATCH_STATE_PATH: state5,
      EBAY_DAILY_RUN_LEDGER_PATH: path.join(dir, 'empty-ledger.json')
    }
  });
  assert.equal(reconciled.status, 0, reconciled.stderr);
  const report5 = JSON.parse(reconciled.stdout);
  assert.equal(report5.dispatched, false);
  assert.equal(report5.reconciled_run_id, 889);
  assert.equal(report5.reason, DISPATCH_REASONS.RUN_IN_PROGRESS);
  const stateAfter = loadDispatcherState(state5);
  assert.equal(stateAfter.last_attempt_status, 'DISPATCHED_RECONCILED');
  assert.equal(stateAfter.commercial_dispatches, 1);
  assert.equal(readLog(logPath).includes('workflow run'), false);

  fs.rmSync(dir, { recursive: true, force: true });
});

function readLog(logPath) {
  try {
    return fs.readFileSync(logPath, 'utf8');
  } catch {
    return '';
  }
}
