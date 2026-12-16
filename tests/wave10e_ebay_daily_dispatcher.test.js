import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  readDispatcherConfig,
  runDispatcherTick,
  startEbayDailyDispatchScheduler
} from '../src/affiliate/EbayDailyDispatcher.js';

function fakeFetch({ runs = [], dispatchStatus = 204 } = {}) {
  const calls = [];
  const impl = async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET' });
    if (String(options.method || 'GET') === 'POST') {
      return { ok: dispatchStatus >= 200 && dispatchStatus < 300, status: dispatchStatus, text: async () => '' };
    }
    return { ok: true, status: 200, json: async () => ({ workflow_runs: runs }) };
  };
  impl.calls = calls;
  return impl;
}

const NO_LEDGER_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wave10e-ledger-')), 'ledger.json');
const ENABLED_ENV = {
  EBAY_DAILY_DISPATCH_ENABLED: 'true',
  EBAY_DAILY_DISPATCH_TOKEN: 'test-token',
  GITHUB_REPOSITORY: 'gel2701/stihl-decoder',
  EBAY_DAILY_RUN_LEDGER_PATH: NO_LEDGER_PATH
};

function tempStatePath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave10e-dispatcher-'));
  return path.join(dir, 'state.json');
}

test('Wave 10E §2: the dispatcher stays off without the owner switch', () => {
  const config = readDispatcherConfig({});
  assert.equal(config.enabled, false);
  assert.equal(config.reason, 'DISPATCHER_DISABLED');
  const withoutToken = readDispatcherConfig({ EBAY_DAILY_DISPATCH_ENABLED: 'true' });
  assert.equal(withoutToken.enabled, false);
  assert.equal(withoutToken.reason, 'MISSING_EBAY_DAILY_DISPATCH_TOKEN');
});

test('Wave 10E §2: a window without a run is dispatched from Render', async () => {
  const fetchImpl = fakeFetch({ runs: [{ databaseId: 1, status: 'completed', conclusion: 'success', createdAt: '2026-12-14T08:31:00.000Z' }] });
  const report = await runDispatcherTick({
    fetchImpl,
    config: readDispatcherConfig(ENABLED_ENV),
    now: new Date('2026-12-15T08:35:00.000Z'),
    statePath: tempStatePath()
  });
  assert.equal(report.should_dispatch, true);
  assert.equal(report.reason, 'NO_RUN_IN_WINDOW');
  assert.equal(report.dispatched, true);
  assert.equal(fetchImpl.calls.filter(call => call.method === 'POST').length, 1);
  assert.match(fetchImpl.calls.at(-1).url, /dispatches$/);
});

test('Wave 10E §2: an existing completed run in the window is never dispatched twice', async () => {
  const fetchImpl = fakeFetch({ runs: [{ databaseId: 2, status: 'completed', conclusion: 'success', createdAt: '2026-12-15T08:31:00.000Z' }] });
  const report = await runDispatcherTick({
    fetchImpl,
    config: readDispatcherConfig(ENABLED_ENV),
    now: new Date('2026-12-15T09:05:00.000Z'),
    statePath: tempStatePath()
  });
  assert.equal(report.should_dispatch, false);
  assert.equal(report.reason, 'WINDOW_ALREADY_HAS_RUN');
  assert.equal(report.dispatched, false);
  assert.equal(fetchImpl.calls.filter(call => call.method === 'POST').length, 0);
});

test('Wave 10E §2: before the primary slot nothing is dispatched', async () => {
  const fetchImpl = fakeFetch({ runs: [] });
  const report = await runDispatcherTick({
    fetchImpl,
    config: readDispatcherConfig(ENABLED_ENV),
    now: new Date('2026-12-15T08:05:00.000Z'),
    statePath: tempStatePath()
  });
  assert.equal(report.should_dispatch, false);
  assert.equal(report.reason, 'BEFORE_PRIMARY_SLOT');
  assert.equal(report.dispatched, false);
});

test('Wave 10E §2: a GitHub error is reported and never crashes the service', async () => {
  const failingFetch = async () => ({ ok: false, status: 502, text: async () => 'bad gateway' });
  const report = await runDispatcherTick({
    fetchImpl: failingFetch,
    config: readDispatcherConfig(ENABLED_ENV),
    now: new Date('2026-12-15T09:05:00.000Z'),
    statePath: tempStatePath()
  });
  assert.equal(report.dispatched, false);
  assert.match(report.error, /502/);
  assert.equal(report.error_category, 'SERVER_ERROR');
});

test('Wave 10E §2: the scheduler refuses to start when disabled', () => {
  const result = startEbayDailyDispatchScheduler({ env: {}, fetchImpl: fakeFetch(), log: () => {} });
  assert.equal(result.started, false);
  assert.equal(result.reason, 'DISPATCHER_DISABLED');
  result.stop();
});
