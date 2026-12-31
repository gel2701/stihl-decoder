/**
 * Wave 11B — Quota Accountability & Road to 10.000.
 *
 * Verifies the cross-runtime central quota administration (exclusive lease,
 * shared window/batch accounting, fail-closed reconciliation), stable workflow
 * batch ids with the central token, and the deduplicated GSC priority plan.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EBAY_BROWSE_DAILY_LIMIT,
  EBAY_BROWSE_MAX_BATCH_BUDGET,
  EBAY_BROWSE_SAFETY_RESERVE,
  EbayCallBudgetGuard,
  GUARD_REASONS
} from '../src/affiliate/EbayCallBudgetGuard.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import {
  CENTRAL_QUOTA_REASONS,
  createGitHubCentralQuotaClient
} from '../src/affiliate/CentralQuotaLedger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');

const RESET = '2026-12-31T08:00:00.000Z';
const T0 = Date.parse('2026-12-31T09:00:00.000Z');
const REPO = 'gel2701/stihl-decoder';
const BRANCH = 'quota-state';
const FILE_PATH = 'central_ebay_quota_ledger.json';
const TOKEN = 'test-central-token';

function tempLedgerPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave11b-central-'));
  return path.join(dir, 'ebay_call_budget_ledger.json');
}

function quotaDoc({ used = 0, limit = EBAY_BROWSE_DAILY_LIMIT, reset = RESET, bulkUsed = 0 } = {}) {
  return {
    measured_at: new Date(T0).toISOString(),
    search_quota: { resource: 'buy.browse', limit, count: used, remaining: limit - used, reset, time_window_seconds: 86400 },
    item_bulk_quota: { resource: 'buy.browse.item.bulk', limit, count: bulkUsed, remaining: limit - bulkUsed, reset, time_window_seconds: 86400 }
  };
}

/** Minimal GitHub Contents/Git refs mock with SHA compare-and-swap semantics. */
async function startMockGitHub() {
  const branches = new Map([['main', 'main-sha']]);
  const files = new Map();
  let shaCounter = 0;
  let casConflicts = 0;
  const state = { failAll: false };
  const server = http.createServer((req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (state.failAll) return send(503, { message: 'Service Unavailable' });
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const auth = req.headers.authorization || '';
      if (auth !== `Bearer ${TOKEN}`) return send(401, { message: 'Bad credentials' });
      const url = new URL(req.url, 'http://127.0.0.1');
      let body = null;
      try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null; } catch { body = null; }
      const refMatch = url.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/git\/ref\/heads\/(.+)$/);
      if (req.method === 'GET' && refMatch) {
        const branch = decodeURIComponent(refMatch[3]);
        if (!branches.has(branch)) return send(404, { message: 'Not Found' });
        return send(200, { ref: `refs/heads/${branch}`, object: { sha: branches.get(branch) } });
      }
      const refsMatch = url.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/git\/refs$/);
      if (req.method === 'POST' && refsMatch) {
        const ref = String(body?.ref || '');
        const branch = ref.replace(/^refs\/heads\//, '');
        if (!ref.startsWith('refs/heads/')) return send(422, { message: 'invalid ref' });
        if (branches.has(branch)) return send(422, { message: 'Reference already exists' });
        branches.set(branch, body?.sha || 'main-sha');
        return send(201, { ref, object: { sha: branches.get(branch) } });
      }
      const contentsMatch = url.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/contents\/(.+)$/);
      if (contentsMatch) {
        const filePath = decodeURIComponent(contentsMatch[3]);
        if (req.method === 'GET') {
          const branch = url.searchParams.get('ref') || 'main';
          if (!branches.has(branch)) return send(404, { message: 'Not Found' });
          const key = `${branch}:${filePath}`;
          const file = files.get(key);
          if (!file) return send(404, { message: 'Not Found' });
          return send(200, { type: 'file', path: filePath, sha: file.sha, content: file.content, encoding: 'base64' });
        }
        if (req.method === 'PUT') {
          const branch = body?.branch || 'main';
          if (!branches.has(branch)) return send(422, { message: 'Branch not found' });
          const key = `${branch}:${filePath}`;
          const existing = files.get(key);
          if (existing) {
            if (body?.sha !== existing.sha) {
              casConflicts += 1;
              return send(409, { message: `${filePath} does not match ${body?.sha || 'missing sha'}` });
            }
          } else if (body?.sha) {
            casConflicts += 1;
            return send(409, { message: 'sha given for new file' });
          }
          shaCounter += 1;
          const sha = `blob-${shaCounter}`;
          files.set(key, { sha, content: body?.content || '', message: body?.message || null });
          return send(existing ? 200 : 201, { content: { sha, path: filePath } });
        }
      }
      return send(404, { message: `unhandled ${req.method} ${url.pathname}` });
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    files,
    branches,
    state,
    get casConflicts() { return casConflicts; },
    close: () => new Promise(resolve => server.close(resolve)),
    readState: () => {
      const file = files.get(`${BRANCH}:${FILE_PATH}`);
      if (!file) return null;
      return JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'));
    }
  };
}

function makeCentralGuard(server, overrides = {}) {
  let nowMs = overrides.nowMs ?? T0;
  const env = {
    EBAY_QUOTA_CENTRAL_TOKEN: overrides.token ?? TOKEN,
    EBAY_QUOTA_CENTRAL_REPO: REPO,
    EBAY_QUOTA_CENTRAL_BRANCH: BRANCH,
    EBAY_QUOTA_CENTRAL_PATH: FILE_PATH,
    EBAY_QUOTA_CENTRAL_API_BASE: server.baseUrl
  };
  const client = createGitHubCentralQuotaClient({ env, now: () => nowMs, maxAttempts: 8 });
  const guard = new EbayCallBudgetGuard({
    ledgerPath: overrides.ledgerPath || tempLedgerPath(),
    batchId: overrides.batchId || 'daily',
    clientId: 'client-id-for-test',
    workflow: 'test-workflow',
    agent: 'test-agent',
    centralClient: client,
    centralRequired: true,
    centralOwnerId: overrides.ownerId || 'runtime-a',
    centralLeaseTtlMs: overrides.leaseTtlMs || 30000,
    centralSyncEveryCalls: 10,
    now: () => nowMs,
    ...(overrides.guardOptions || {})
  });
  return {
    guard,
    client,
    setNow: ms => { nowMs = ms; },
    advance: ms => { nowMs += ms; }
  };
}

test('Wave 11B: quota limits stay 5,000 per window, 400 reserve and 1,400 per batch', () => {
  assert.equal(EBAY_BROWSE_DAILY_LIMIT, 5000);
  assert.equal(EBAY_BROWSE_SAFETY_RESERVE, 400);
  assert.equal(EBAY_BROWSE_MAX_BATCH_BUDGET, 1400);
});

test('Wave 11B: central state bootstraps on a dedicated branch and enforces one exclusive lease across runtime ledgers', async () => {
  const server = await startMockGitHub();
  try {
    const a = makeCentralGuard(server, { batchId: 'daily', ownerId: 'runtime-a' });
    const b = makeCentralGuard(server, { batchId: 'wave11a', ownerId: 'runtime-b' });

    const reconA = await a.guard.reconcileQuota(quotaDoc({ used: 0 }));
    assert.equal(reconA.allowed, true, JSON.stringify(reconA));
    assert.equal(reconA.central.granted_calls, 1400);
    assert.equal(server.branches.has(BRANCH), true, 'central branch is created on first use');
    const centralAfterA = server.readState();
    assert.equal(centralAfterA.windows[RESET].lease.owner_id, 'runtime-a');
    assert.equal(centralAfterA.windows[RESET].batches.daily.granted_calls, 1400);

    // A second runtime with its own local ledger and a different batch cannot
    // spend while the first holds the central lease.
    const reconB = await b.guard.reconcileQuota(quotaDoc({ used: 0 }));
    assert.equal(reconB.allowed, false);
    assert.equal(reconB.reason, GUARD_REASONS.CENTRAL_QUOTA_LEASE_HELD);
    assert.equal(reconB.central.lease_id, null);

    // Runtime A spends two guarded calls, reports on finish and releases.
    for (let i = 0; i < 2; i += 1) {
      const decision = await a.guard.beforeBrowseCall({ kind: 'search' });
      assert.equal(decision.allowed, true, JSON.stringify(decision));
      await a.guard.afterBrowseCall({ kind: 'search', http_status: 200 });
    }
    const released = await a.guard.finishCentralLease();
    assert.equal(released.allowed, true);
    assert.equal(released.reason, CENTRAL_QUOTA_REASONS.RELEASED);
    const centralAfterRelease = server.readState();
    assert.equal(centralAfterRelease.windows[RESET].lease, null);
    assert.equal(centralAfterRelease.windows[RESET].batches.daily.calls_reported, 2);
    assert.equal(centralAfterRelease.windows[RESET].batches.daily.released, true);

    // Now the second runtime sees the shared window usage and can acquire.
    const reconB2 = await b.guard.reconcileQuota(quotaDoc({ used: 2 }));
    assert.equal(reconB2.allowed, true, JSON.stringify(reconB2));
    assert.equal(reconB2.central.reported_total, 2, 'window usage from runtime A is visible to runtime B');
    assert.equal(reconB2.central.allocated_total, 1402, 'released batch counts actual usage, active batch its full ceiling');
  } finally {
    await server.close();
  }
});

test('Wave 11B: cumulative batch ceiling survives a restart in a fresh checkout and a crashed batch is stopped conservatively', async () => {
  const server = await startMockGitHub();
  try {
    const first = makeCentralGuard(server, {
      batchId: 'daily',
      ownerId: 'runtime-a1',
      guardOptions: { maxBatchBudget: 3 }
    });
    const start = await first.guard.reconcileQuota(quotaDoc({ used: 0 }));
    assert.equal(start.allowed, true);
    assert.equal(start.central.granted_calls, 3);
    for (let i = 0; i < 2; i += 1) {
      assert.equal((await first.guard.beforeBrowseCall({ kind: 'search' })).allowed, true);
      await first.guard.afterBrowseCall({ kind: 'search', http_status: 200 });
    }
    await first.guard.finishCentralLease();

    // Restart with the same batch id and a different local ledger file: the
    // central record gives the remaining 1 call, it cannot reset to 3.
    const restarted = makeCentralGuard(server, {
      batchId: 'daily',
      ownerId: 'runtime-a2',
      guardOptions: { maxBatchBudget: 3 }
    });
    const recon = await restarted.guard.reconcileQuota(quotaDoc({ used: 2 }));
    assert.equal(recon.allowed, true, JSON.stringify(recon));
    assert.equal(recon.batch_remaining, 1);
    assert.equal((await restarted.guard.beforeBrowseCall({ kind: 'search' })).allowed, true);
    await restarted.guard.afterBrowseCall({ kind: 'search', http_status: 200 });
    const third = await restarted.guard.beforeBrowseCall({ kind: 'search' });
    assert.equal(third.allowed, false);
    assert.equal(third.reason, GUARD_REASONS.CALL_CAP_REACHED);
    // A postflight reconciliation at the cap must not drop the owned lease
    // handle; finishCentralLease still releases the batch cleanly.
    const exhausted = await restarted.guard.reconcileQuota(quotaDoc({ used: 3 }), { trigger: 'postflight' });
    assert.equal(exhausted.allowed, false);
    assert.equal(exhausted.reason, GUARD_REASONS.CALL_CAP_REACHED);
    const releasedAtCap = await restarted.guard.finishCentralLease();
    assert.equal(releasedAtCap.allowed, true, JSON.stringify(releasedAtCap));
    const afterCapState = server.readState();
    assert.equal(afterCapState.windows[RESET].lease, null);
    assert.equal(afterCapState.windows[RESET].batches.daily.released, true);
    assert.equal(afterCapState.windows[RESET].batches.daily.calls_reported, 3);

    // A crashed batch (lease expired, never released) can never resume.
    const crashed = makeCentralGuard(server, {
      batchId: 'crash-batch',
      ownerId: 'runtime-crash-1',
      nowMs: T0 + 100000
    });
    const crashStart = await crashed.guard.reconcileQuota(quotaDoc({ used: 3 }));
    assert.equal(crashStart.allowed, true, JSON.stringify(crashStart));
    assert.equal((await crashed.guard.beforeBrowseCall({ kind: 'search' })).allowed, true);
    await crashed.guard.afterBrowseCall({ kind: 'search', http_status: 200 });

    const resumed = makeCentralGuard(server, {
      batchId: 'crash-batch',
      ownerId: 'runtime-crash-2',
      nowMs: T0 + 100000 + 60000
    });
    const resumedRecon = await resumed.guard.reconcileQuota(quotaDoc({ used: 4 }));
    assert.equal(resumedRecon.allowed, false);
    assert.equal(resumedRecon.reason, GUARD_REASONS.CENTRAL_BATCH_INTERRUPTED_CONSERVATIVE_STOP);
    const state = server.readState();
    assert.equal(state.windows[RESET].batches['crash-batch'].interrupted, true);
    assert.equal(state.windows[RESET].batches['crash-batch'].released, false);
    // The interrupted batch still holds its full ceiling in the window.
    assert.equal(state.windows[RESET].batches['crash-batch'].granted_calls, 1400);
  } finally {
    await server.close();
  }
});

test('Wave 11B: unexplained official usage blocks the window centrally for every runtime', async () => {
  const server = await startMockGitHub();
  try {
    const a = makeCentralGuard(server, { batchId: 'daily', ownerId: 'runtime-a' });
    assert.equal((await a.guard.reconcileQuota(quotaDoc({ used: 0 }))).allowed, true);
    assert.equal((await a.guard.beforeBrowseCall({ kind: 'search' })).allowed, true);
    await a.guard.afterBrowseCall({ kind: 'search', http_status: 200 });

    // Official count jumps to 5,000 while only 1 call is accounted centrally.
    const mismatch = await a.guard.reconcileQuota(quotaDoc({ used: 5000 }), { trigger: 'postflight' });
    assert.equal(mismatch.allowed, false);
    assert.equal(mismatch.reason, GUARD_REASONS.QUOTA_RECONCILIATION_MISMATCH_UNACCOUNTED_USAGE);
    assert.equal(mismatch.central.window_blocked, true);
    const state = server.readState();
    assert.equal(state.windows[RESET].blocked, true);
    assert.equal(state.windows[RESET].blocked_reason, GUARD_REASONS.QUOTA_RECONCILIATION_MISMATCH_UNACCOUNTED_USAGE);

    // Another runtime with a separate local ledger sees the central block.
    const b = makeCentralGuard(server, { batchId: 'wave11a', ownerId: 'runtime-b' });
    const blocked = await b.guard.reconcileQuota(quotaDoc({ used: 5000 }));
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.reason, GUARD_REASONS.BATCH_WINDOW_BLOCKED);
    assert.equal(blocked.central.window_blocked, true);
  } finally {
    await server.close();
  }
});

test('Wave 11B: central window ceiling protects the 400-call reserve across runtimes', async () => {
  const server = await startMockGitHub();
  try {
    // Unreleased batches keep their ceiling counted. Advance past the lease TTL
    // between batches so each new batch can acquire the lease.
    let nowMs = T0;
    const grants = [];
    for (let i = 1; i <= 5; i += 1) {
      const runtime = makeCentralGuard(server, { batchId: `batch-${i}`, ownerId: `runtime-${i}`, nowMs });
      const recon = await runtime.guard.reconcileQuota(quotaDoc({ used: 0 }));
      grants.push({ allowed: recon.allowed, grant: recon.central?.granted_calls ?? 0, reason: recon.reason });
      nowMs += 60000;
    }
    assert.deepEqual(grants.map(row => row.grant), [1400, 1400, 1400, 400, 0]);
    assert.equal(grants[3].allowed, true, 'remaining 400 calls in the window stay usable above the reserve');
    assert.equal(grants[4].allowed, false);
    assert.match(grants[4].reason, /WINDOW_RESERVE_PROTECTED|CALL_CAP_REACHED/);
    const state = server.readState();
    const batches = Object.values(state.windows[RESET].batches);
    const allocated = batches.reduce((sum, batch) => sum + (batch.released ? batch.calls_reported : Math.max(batch.granted_calls, batch.calls_reported)), 0);
    assert.equal(allocated, 4600, '5,000 limit minus 400 reserve');
  } finally {
    await server.close();
  }
});

test('Wave 11B: live credentials fail closed when the central quota store is not configured', async () => {
  const keys = ['NODE_ENV', 'EBAY_ENABLED', 'EBAY_CALL_BUDGET_GUARD', 'EBAY_CALL_BATCH_ID', 'EBAY_CALL_AGENT', 'GITHUB_RUN_ID',
    'EBAY_QUOTA_CENTRAL_TOKEN', 'EBAY_QUOTA_CENTRAL_REPO', 'EBAY_QUOTA_CENTRAL_BRANCH', 'EBAY_QUOTA_CENTRAL_PATH', 'EBAY_QUOTA_CENTRAL_API_BASE',
    'EBAY_BROWSE_API_ENDPOINT', 'EBAY_ITEM_ENDPOINT', 'EBAY_OAUTH_TOKEN_ENDPOINT', 'EBAY_RATE_LIMIT_ENDPOINT'];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  try {
    for (const key of keys) delete process.env[key];
    process.env.NODE_ENV = 'production';
    process.env.EBAY_ENABLED = 'true';
    const client = new EbayBrowseApiClient({
      clientId: 'production-client-id',
      clientSecret: 'production-client-secret',
      fetchFn: async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({}) })
    });
    const guard = await client.resolveBudgetGuard();
    assert.ok(guard);
    assert.equal(guard.centralRequired, true);
    const decision = await guard.reconcileQuota(quotaDoc({ used: 0 }));
    assert.equal(decision.allowed, false);
    assert.equal(decision.reason, GUARD_REASONS.CENTRAL_QUOTA_UNCONFIGURED);
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});

test('Wave 11B: a central store outage during a pre-call probe blocks the call instead of using stale local state', async () => {
  const server = await startMockGitHub();
  try {
    const runtime = makeCentralGuard(server, {
      batchId: 'daily',
      ownerId: 'runtime-a',
      guardOptions: { quotaProvider: async () => quotaDoc({ used: 10 }) }
    });
    assert.equal((await runtime.guard.reconcileQuota(quotaDoc({ used: 0 }))).allowed, true);
    for (let i = 0; i < 10; i += 1) {
      assert.equal((await runtime.guard.beforeBrowseCall({ kind: 'search' })).allowed, true);
      await runtime.guard.afterBrowseCall({ kind: 'search', http_status: 200 });
    }
    // Call 11 triggers an official quota probe (10-call interval) while GitHub
    // is unavailable. Local state is stale; the call must be denied.
    server.state.failAll = true;
    const blocked = await runtime.guard.beforeBrowseCall({ kind: 'search' });
    assert.equal(blocked.allowed, false, JSON.stringify(blocked));
    assert.equal(blocked.reason, GUARD_REASONS.CENTRAL_QUOTA_UNAVAILABLE);
  } finally {
    await server.close();
  }
});

test('Wave 11B: client scripts release the central lease through finishBudgetLease on clean completion', async () => {
  const client = new EbayBrowseApiClient({ clientId: 'production-client-id', clientSecret: 'production-client-secret' });
  assert.deepEqual(await client.finishBudgetLease(), { ok: true, released: false, reason: 'NO_ACTIVE_GUARD' });
  let called = 0;
  client._lazyBudgetGuard = {
    centralActive: () => true,
    finishCentralLease: async () => { called += 1; return { ok: true, allowed: true, reason: CENTRAL_QUOTA_REASONS.RELEASED }; }
  };
  const released = await client.finishBudgetLease();
  assert.equal(called, 1);
  assert.equal(released.reason, CENTRAL_QUOTA_REASONS.RELEASED);
  const source = fs.readFileSync(path.join(root, 'scripts/phase109_ebay_expansion.mjs'), 'utf8');
  const de4c = fs.readFileSync(path.join(root, 'scripts/de4c_refresh_de_evidence.mjs'), 'utf8');
  const wave8h = fs.readFileSync(path.join(root, 'scripts/wave8h_evidence_recovery.mjs'), 'utf8');
  assert.match(source, /finishBudgetLease/);
  assert.match(de4c, /finishBudgetLease/);
  assert.match(wave8h, /finishBudgetLease/);
});

test('Wave 11B: all eBay workflows share the central quota store, stable batch ids and one concurrency group', () => {
  const workflows = [
    '.github/workflows/dual-market-expansion.yml',
    '.github/workflows/affiliate-growth-109g.yml',
    '.github/workflows/de-evidence-refresh.yml',
    '.github/workflows/wave7-ebay-expansion.yml',
    '.github/workflows/wave8j-cloud-knowledge-activation.yml',
    '.github/workflows/wave11a-autonomous-growth.yml'
  ];
  for (const rel of workflows) {
    const doc = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.match(doc, /group:\s*affiliate-ebay-quota-shared/, `${rel} must share the quota concurrency group`);
    assert.match(doc, /permissions:[\s\S]*?contents:\s*write/, `${rel} needs contents: write for the central ledger branch`);
    assert.match(doc, /EBAY_CALL_BUDGET_GUARD:\s*'on'/, `${rel} must force the guard on`);
    assert.match(doc, /EBAY_QUOTA_CENTRAL_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/, `${rel} must pass the central token`);
    assert.doesNotMatch(doc, /EBAY_CALL_BATCH_ID:\s*[^\n]*github\.run_id/, `${rel} must not use a per-run batch id`);
  }
  const daily = fs.readFileSync(path.join(root, '.github/workflows/dual-market-expansion.yml'), 'utf8');
  assert.match(daily, /EBAY_CALL_BATCH_ID:\s*daily\n/);
  const wave11a = fs.readFileSync(path.join(root, '.github/workflows/wave11a-autonomous-growth.yml'), 'utf8');
  assert.doesNotMatch(wave11a, /EBAY_CALL_BATCH_ID:/, 'Wave 11A keeps its stable window-derived batch id');
});

test('Wave 11B: GSC priority plan deduplication is explicit and lossless (7,508 pool entries, 57 overlaps, 7,451 unique)', () => {
  const plan = JSON.parse(fs.readFileSync(path.join(root, 'output/wave11a/ebay/acquisition_plan.json'), 'utf8'));
  const rp = plan.ranked_pool;
  const ordered = rp.ordered_parts;
  assert.equal(ordered.length, 7451);
  assert.equal(new Set(ordered).size, 7451);
  assert.equal(rp.eligible, 7451);
  assert.equal(rp.gsc_zero_buy, 296);
  assert.equal(rp.gsc_zero_buy_with_de1, 0);
  assert.equal(rp.gsc_zero_buy_parts.length, 296);
  assert.deepEqual(ordered.slice(0, 296), rp.gsc_zero_buy_parts, 'all 296 GSC parts stay at the head in rank order');
  assert.deepEqual(rp.tier_pool_sizes, { gsc_zero_buy: 296, fresh_fitment: 4598, unproven_de1_fitment: 2614 });
  assert.equal(rp.pre_dedup_total, 7508);
  assert.equal(rp.duplicate_assignments_removed, 57);
  assert.equal(rp.tier_overlaps.gsc_zero_buy_in_unproven_pool, 57);
  assert.equal(rp.tier_overlaps.gsc_zero_buy_in_fresh_pool, 0);
  assert.equal(rp.tier_overlaps.fresh_fitment_in_unproven_pool, 0);
  assert.deepEqual(rp.tiers, { gsc_zero_buy: 296, fresh_fitment: 4598, unproven_de1_fitment: 2557 });
  assert.equal(Object.values(rp.tiers).reduce((sum, n) => sum + n, 0), 7451);
  const tierCounts = {};
  for (const pn of ordered) tierCounts[rp.tier_by_part[pn]] = (tierCounts[rp.tier_by_part[pn]] || 0) + 1;
  assert.deepEqual(tierCounts, rp.tiers, 'reported tier counts must match the actual unique assignments');
  assert.deepEqual(plan.strategies.de1.targets, ['EBAY_DE:DE'], 'the proven DE de1 strategy stays the first route');
});
