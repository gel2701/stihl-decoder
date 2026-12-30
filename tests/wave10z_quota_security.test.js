/**
 * Wave 10Z — durable eBay Browse call budget, central pre-call guard,
 * official quota reconciliation and supplementary batch coordination.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  EBAY_BROWSE_DAILY_LIMIT,
  EBAY_BROWSE_MAX_BATCH_BUDGET,
  EBAY_BROWSE_SAFETY_RESERVE,
  EbayCallBudgetGuard,
  GUARD_REASONS,
  evaluateSupplementaryBatchCoordination,
  getCallBudgetLedgerPath,
  loadCallBudgetLedger,
  normalizeOfficialQuota
} from '../src/affiliate/EbayCallBudgetGuard.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';

const RESET = '2026-12-31T08:00:00.000Z';
const WINDOW_START = '2026-12-30T08:00:00.000Z';

function tempLedgerPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave10z-guard-'));
  return path.join(dir, 'ebay_call_budget_ledger.json');
}

function quotaDoc({ used = 0, limit = EBAY_BROWSE_DAILY_LIMIT, reset = RESET, bulkUsed = 0 } = {}) {
  return {
    measured_at: '2026-12-30T22:55:00.000Z',
    search_quota: { resource: 'buy.browse', limit, count: used, remaining: limit - used, reset, time_window_seconds: 86400 },
    item_bulk_quota: { resource: 'buy.browse.item.bulk', limit, count: bulkUsed, remaining: limit - bulkUsed, reset, time_window_seconds: 86400 }
  };
}

function makeGuard(overrides = {}) {
  return new EbayCallBudgetGuard({
    ledgerPath: tempLedgerPath(),
    batchId: 'batch-a',
    clientId: 'client-id-for-test',
    workflow: 'test-workflow',
    agent: 'test-agent',
    ...overrides
  });
}

test('Wave 10Z: quota constants keep 5,000 calls, 400 reserve and 1,400 per autonomous batch', () => {
  assert.equal(EBAY_BROWSE_DAILY_LIMIT, 5000);
  assert.equal(EBAY_BROWSE_SAFETY_RESERVE, 400);
  assert.equal(EBAY_BROWSE_MAX_BATCH_BUDGET, 1400);
  const guard = makeGuard({ maxBatchBudget: 9999 });
  assert.equal(guard.maxBatchBudget, 1400, 'a caller can never raise the batch cap above 1,400');
  assert.equal(getCallBudgetLedgerPath({}), path.resolve('data/affiliate/ebay_call_budget_ledger.json'));
});

test('Wave 10Z: batch budget is durable across restarts with the same batch id', async () => {
  const ledgerPath = tempLedgerPath();
  const first = makeGuard({ ledgerPath, batchId: 'wave10z-restart', maxBatchBudget: 3 });
  const reconciled = await first.reconcileQuota(quotaDoc({ used: 0 }));
  assert.equal(reconciled.allowed, true);

  for (let i = 0; i < 3; i += 1) {
    const decision = await first.beforeBrowseCall({ kind: 'search' });
    assert.equal(decision.allowed, true, `call ${i + 1} must be allowed`);
    await first.afterBrowseCall({ kind: 'search', http_status: 200 });
  }
  const capped = await first.beforeBrowseCall({ kind: 'search' });
  assert.equal(capped.allowed, false);
  assert.equal(capped.reason, GUARD_REASONS.CALL_CAP_REACHED);

  // Simulated restart: a new process and new guard instance, same batch id.
  const restarted = makeGuard({ ledgerPath, batchId: 'wave10z-restart', maxBatchBudget: 3 });
  const afterRestart = await restarted.beforeBrowseCall({ kind: 'search' });
  assert.equal(afterRestart.allowed, false, 'restart must not reset consumed batch budget');
  assert.equal(afterRestart.reason, GUARD_REASONS.CALL_CAP_REACHED);
  const snapshot = await restarted.getSnapshot();
  assert.equal(snapshot.batch.calls_total, 3);
  assert.equal(snapshot.batch.remaining, 0);
  assert.equal(snapshot.remaining_batch_budget, 0);
});

test('Wave 10Z: a new batch in the same window shares the durable window accounting', async () => {
  const ledgerPath = tempLedgerPath();
  const batchA = makeGuard({ ledgerPath, batchId: 'batch-a' });
  await batchA.reconcileQuota(quotaDoc({ used: 0 }));
  assert.equal((await batchA.beforeBrowseCall({ kind: 'search' })).allowed, true);
  assert.equal((await batchA.beforeBrowseCall({ kind: 'get_item' })).allowed, true);

  const batchB = makeGuard({ ledgerPath, batchId: 'batch-b' });
  const recon = await batchB.reconcileQuota(quotaDoc({ used: 2 }), { trigger: 'test_start_batch_b' });
  assert.equal(recon.allowed, true, '2 official calls match the 2 locally recorded buy.browse calls');
  assert.equal(recon.window_calls_for_resource, 2);
  assert.equal((await batchB.beforeBrowseCall({ kind: 'search' })).allowed, true);
  assert.equal((await batchB.beforeBrowseCall({ kind: 'get_items' })).allowed, true, 'item bulk is a separate resource');

  const snapshot = await batchB.getSnapshot();
  assert.equal(snapshot.window.calls_total, 4);
  assert.equal(snapshot.window.resources['buy.browse'].calls, 3);
  assert.equal(snapshot.window.resources['buy.browse.item.bulk'].calls, 1);
  assert.equal(snapshot.batch.calls_total, 2);
  assert.equal(snapshot.window.batches.length, 2);
  assert.ok(snapshot.window.batches.every(row => row.client_id_fingerprint && row.client_id_fingerprint !== 'client-id-for-test'), 'only a client id fingerprint is stored');
});

test('Wave 10Z: window cap protects the 400-call reserve across batches', async () => {
  const ledgerPath = tempLedgerPath();
  // Smaller limits keep the test fast, with the same arithmetic as 5,000 - 400.
  const small = { dailyLimit: 10, safetyReserve: 3, maxBatchBudget: 5 };
  const batchA = makeGuard({ ledgerPath, batchId: 'window-a', ...small });
  await batchA.reconcileQuota(quotaDoc({ used: 0, limit: 10, bulkUsed: 0 }));
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await batchA.beforeBrowseCall({ kind: 'search' })).allowed, true);
  }
  const batchB = makeGuard({ ledgerPath, batchId: 'window-b', ...small });
  const recon = await batchB.reconcileQuota(quotaDoc({ used: 5, limit: 10 }));
  assert.equal(recon.allowed, true);
  assert.equal(recon.window_usable_for_resource, 2, '10 - 3 reserve - 5 used = 2 usable');
  assert.equal((await batchB.beforeBrowseCall({ kind: 'search' })).allowed, true);
  assert.equal((await batchB.beforeBrowseCall({ kind: 'search' })).allowed, true);
  const blocked = await batchB.beforeBrowseCall({ kind: 'search' });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, GUARD_REASONS.WINDOW_RESERVE_PROTECTED);
  const snapshot = await batchB.getSnapshot();
  assert.equal(snapshot.window.resources['buy.browse'].calls, 7);
});

test('Wave 10Z: official remaining quota is authoritative and protects the reserve', async () => {
  // Isolate the reserve rule from the reconciliation mismatch rule.
  const guard = makeGuard({ reconciliationTolerance: 10000 });
  // 401 remaining => one call leaves exactly 400 (the reserve boundary).
  await guard.reconcileQuota(quotaDoc({ used: 4599, limit: 5000 }));
  const atBoundary = await guard.beforeBrowseCall({ kind: 'search' });
  assert.equal(atBoundary.allowed, true);

  const other = makeGuard({ reconciliationTolerance: 10000 });
  await other.reconcileQuota(quotaDoc({ used: 4600, limit: 5000 }));
  const belowReserve = await other.beforeBrowseCall({ kind: 'search' });
  assert.equal(belowReserve.allowed, false);
  assert.equal(belowReserve.reason, GUARD_REASONS.RESERVE_PROTECTED);

  const exhausted = makeGuard();
  const recon = await exhausted.reconcileQuota(quotaDoc({ used: 5000, limit: 5000 }));
  assert.equal(recon.allowed, false, '5,000 official calls with 0 local ledger calls is a mismatch');
  const call = await exhausted.beforeBrowseCall({ kind: 'search' });
  assert.equal(call.allowed, false);
  assert.equal(call.reason, GUARD_REASONS.BATCH_WINDOW_BLOCKED);
});

test('Wave 10Z: unknown or malformed official quota never permits a call', async () => {
  const guard = makeGuard();
  const recon = await guard.reconcileQuota({}, { trigger: 'test' });
  assert.equal(recon.allowed, false);
  assert.equal(recon.reason, GUARD_REASONS.QUOTA_UNKNOWN);
  const call = await guard.beforeBrowseCall({ kind: 'search' });
  assert.equal(call.allowed, false);

  assert.deepEqual(normalizeOfficialQuota({ search_quota: { limit: 5000, remaining: 100 } }), { search: null, bulk: null, browse: [] });
  const noBatch = new EbayCallBudgetGuard({ ledgerPath: tempLedgerPath(), batchId: null, env: {} });
  const denied = await noBatch.beforeBrowseCall({ kind: 'search' });
  assert.equal(denied.allowed, false);
  assert.equal(denied.reason, GUARD_REASONS.BATCH_ID_REQUIRED);
});

test('Wave 10Z: reconciliation mismatch stops conservatively in both directions', async () => {
  const unaccountedLedger = tempLedgerPath();
  const guardA = makeGuard({ ledgerPath: unaccountedLedger, batchId: 'recon-a' });
  await guardA.reconcileQuota(quotaDoc({ used: 0 }));
  assert.equal((await guardA.beforeBrowseCall({ kind: 'search' })).allowed, true);
  // Official count jumps by 50 while the ledger recorded 1: another consumer uses the same credentials.
  const mismatch = await guardA.reconcileQuota(quotaDoc({ used: 50 }), { trigger: 'after' });
  assert.equal(mismatch.allowed, false);
  assert.equal(mismatch.reason, GUARD_REASONS.QUOTA_RECONCILIATION_MISMATCH_UNACCOUNTED_USAGE);
  assert.equal(mismatch.details.official_used, 50);
  assert.equal(mismatch.details.local_ledger_used, 1);
  const blocked = await guardA.beforeBrowseCall({ kind: 'search' });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, GUARD_REASONS.BATCH_WINDOW_BLOCKED);
  const ledger = loadCallBudgetLedger(unaccountedLedger).ledger;
  assert.equal(ledger.windows[RESET].blocked, true);
  assert.equal(ledger.windows[RESET].blocked_reason, GUARD_REASONS.QUOTA_RECONCILIATION_MISMATCH_UNACCOUNTED_USAGE);

  const exceedsLedger = tempLedgerPath();
  const guardB = makeGuard({ ledgerPath: exceedsLedger, batchId: 'recon-b' });
  await guardB.reconcileQuota(quotaDoc({ used: 0 }));
  for (let i = 0; i < 6; i += 1) {
    assert.equal((await guardB.beforeBrowseCall({ kind: 'search' })).allowed, true);
  }
  const reverse = await guardB.reconcileQuota(quotaDoc({ used: 0 }), { trigger: 'after' });
  assert.equal(reverse.allowed, false);
  assert.equal(reverse.reason, GUARD_REASONS.QUOTA_RECONCILIATION_MISMATCH_LOCAL_EXCEEDS_OFFICIAL);
});

test('Wave 10Z: quota provider is probed and a reserve error blocks the window', async () => {
  const ledgerPath = tempLedgerPath();
  let probe = 0;
  const guard = makeGuard({
    ledgerPath,
    batchId: 'probe-batch',
    reconcileEveryCalls: 1,
    quotaProvider: async () => {
      probe += 1;
      return quotaDoc({ used: 0 });
    }
  });
  const first = await guard.beforeBrowseCall({ kind: 'search' });
  assert.equal(first.allowed, true);
  assert.ok(probe >= 1, 'official quota must be probed before the first call');
  assert.equal((await guard.beforeBrowseCall({ kind: 'search', query: 'retry' })).allowed, true);
  assert.ok(probe >= 2, 'each retry is checked against the guard and counts as a new call');
});

test('Wave 10Z: client blocks HTTP before sending when the guard is at its cap, and every call counts', async () => {
  const ledgerPath = tempLedgerPath();
  const guard = makeGuard({ ledgerPath, batchId: 'client-batch', maxBatchBudget: 1 });
  await guard.reconcileQuota(quotaDoc({ used: 0 }));
  const previousEnabled = process.env.EBAY_ENABLED;
  const previousGuardEnv = process.env.EBAY_CALL_BUDGET_GUARD;
  process.env.EBAY_ENABLED = 'true';
  delete process.env.EBAY_CALL_BUDGET_GUARD;
  try {
    let fetchCalls = 0;
    const client = new EbayBrowseApiClient({
      mockToken: 'test-token',
      epnCampaignId: '5339245312',
      marketplaceId: 'EBAY_DE',
      deliveryCountry: 'DE',
      budgetGuard: guard,
      fetchFn: async () => {
        fetchCalls += 1;
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'x-ratelimit-remaining': '4999' }),
          json: async () => ({ itemSummaries: [] })
        };
      }
    });
    const first = await client.searchPartSummariesForDelivery({
      partNumber: '11231201612',
      query: '1123 120 1612',
      country: 'DE',
      marketplace: 'EBAY_DE'
    });
    assert.equal(first.success, true);
    assert.equal(fetchCalls, 1);
    let snapshot = await guard.getSnapshot();
    assert.equal(snapshot.batch.calls_total, 1);
    assert.equal(snapshot.batch.search_calls, 1);

    const second = await client.searchPartSummariesForDelivery({
      partNumber: '11231201612',
      query: '1123 120 1612',
      country: 'DE',
      marketplace: 'EBAY_DE'
    });
    assert.equal(second.success, false);
    assert.equal(second.quota_guard_blocked, true);
    assert.equal(second.quota_guard_reason, GUARD_REASONS.CALL_CAP_REACHED);
    assert.equal(fetchCalls, 1, 'blocked Browse call must never reach fetch');
    snapshot = await guard.getSnapshot();
    assert.equal(snapshot.batch.calls_total, 1);
  } finally {
    if (previousEnabled === undefined) delete process.env.EBAY_ENABLED;
    else process.env.EBAY_ENABLED = previousEnabled;
    if (previousGuardEnv === undefined) delete process.env.EBAY_CALL_BUDGET_GUARD;
    else process.env.EBAY_CALL_BUDGET_GUARD = previousGuardEnv;
  }
});

test('Wave 10Z: a retry after HTTP 429 goes through the guard and a 429 blocks further calls', async () => {
  const ledgerPath = tempLedgerPath();
  const guard = makeGuard({ ledgerPath, batchId: 'client-429', maxBatchBudget: 5 });
  await guard.reconcileQuota(quotaDoc({ used: 0 }));
  const previousEnabled = process.env.EBAY_ENABLED;
  process.env.EBAY_ENABLED = 'true';
  try {
    let fetchCalls = 0;
    const client = new EbayBrowseApiClient({
      mockToken: 'test-token',
      epnCampaignId: '5339245312',
      marketplaceId: 'EBAY_DE',
      deliveryCountry: 'DE',
      budgetGuard: guard,
      fetchFn: async () => {
        fetchCalls += 1;
        return {
          ok: false,
          status: 429,
          headers: new Headers({ 'x-ratelimit-remaining': '400', 'retry-after': '1' }),
          json: async () => ({})
        };
      }
    });
    const first = await client.searchPartSummariesForDelivery({
      partNumber: '11231201612',
      query: '1123 120 1612',
      country: 'DE',
      marketplace: 'EBAY_DE'
    });
    assert.equal(first.success, false);
    assert.equal(first.rate_limited, true);
    assert.equal(fetchCalls, 1);
    const retry = await client.searchPartSummariesForDelivery({
      partNumber: '11231201612',
      query: '1123 120 1612',
      country: 'DE',
      marketplace: 'EBAY_DE'
    });
    assert.equal(retry.success, false);
    assert.equal(retry.quota_guard_blocked, true);
    assert.equal(retry.quota_guard_reason, GUARD_REASONS.BATCH_WINDOW_BLOCKED);
    assert.equal(fetchCalls, 1, 'retry must be blocked by the guard after a 429');
    const snapshot = await guard.getSnapshot();
    assert.equal(snapshot.batch.calls_total, 1);
    assert.equal(snapshot.blocked, true);
    assert.equal(snapshot.block_reason, GUARD_REASONS.RATE_LIMITED_429);
  } finally {
    if (previousEnabled === undefined) delete process.env.EBAY_ENABLED;
    else process.env.EBAY_ENABLED = previousEnabled;
  }
});

test('Wave 10Z: supplementary batch requires a completed daily run in the same window', () => {
  const completed = {
    schema_version: 1,
    records: [{
      run_id: '52718823431',
      window_start_utc: WINDOW_START,
      outcome: 'COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS',
      mode: 'COMMERCIAL',
      live_api_calls: 0,
      recorded_at: '2026-12-30T09:30:00.000Z'
    }]
  };
  const allowed = evaluateSupplementaryBatchCoordination({ dailyLedger: completed, windowStartUtc: WINDOW_START });
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.reason, 'DAILY_RUN_COMPLETED_IN_WINDOW');
  assert.equal(allowed.daily_run.run_id, '52718823431');

  const missing = evaluateSupplementaryBatchCoordination({ dailyLedger: { records: [] }, windowStartUtc: WINDOW_START });
  assert.equal(missing.allowed, false);
  assert.equal(missing.reason, 'DAILY_RUN_NOT_COMPLETED_IN_WINDOW');

  const failed = {
    records: [
      { run_id: '1', window_start_utc: WINDOW_START, outcome: 'FAILED', mode: 'COMMERCIAL', live_api_calls: 0, recorded_at: '2026-12-30T08:30:00.000Z' },
      completed.records[0]
    ]
  };
  const blocked = evaluateSupplementaryBatchCoordination({ dailyLedger: failed, windowStartUtc: WINDOW_START });
  assert.equal(blocked.allowed, false);
  assert.match(blocked.reason, /^DAILY_RUN_FAILED_IN_WINDOW:/);
});
