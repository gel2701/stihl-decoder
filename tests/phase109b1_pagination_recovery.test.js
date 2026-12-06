/**
 * tests/phase109b1_pagination_recovery.test.js
 *
 * STIHLDecoder — Fase 109B.1: eBay pagination & failed-sweep recovery.
 *
 * Regressions covered:
 *   1. Every planned page satisfies the Browse API rule
 *      `offset === 0 || offset % limit === 0`.
 *   2. A pagination group is tiled without gaps or unwanted overlaps.
 *   3. A legacy DONE page with `limit=50` is never treated as a fully
 *      researched `limit=200` page.
 *   4. ERROR sweeps stay recoverable and are retried a bounded number of times
 *      (transient failures retried, invalid requests never re-sent blindly).
 *   5. DONE and SKIPPED_EXHAUSTED_PAGE sweeps are not repeated.
 *   6. Existing ACTIVE offers survive a run unchanged.
 *   7. Checkpoints stay resumable and durable across runs.
 *   8. An invalid pagination request is blocked before it reaches eBay, and the
 *      real eBay error id/message is recorded when a call does fail.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BROWSE_MAX_LIMIT,
  auditSweepPlan,
  buildCoverageIndex,
  classifySweepFailure,
  describeOriginalSweepCoverage,
  isDefinitiveSweepCompletion,
  migrateSweepPagination,
  nextSweepAttemptState,
  planCoveragePages,
  readReportedCount,
  validateBrowsePagination
} from '../src/affiliate/EbayBrowsePagination.js';
import { EbayHighYieldDiscoveryEngine, loadCompactDiscoveryIndex } from '../src/affiliate/EbayHighYieldDiscoveryEngine.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { loadEbayStoreSummary } from '../src/affiliate/EbayOfferStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CAMPAIGN = '5339245312';
const COMPACT_INDEX_PATH = path.join(ROOT, 'output', 'phase109', 'compact_discovery_index.json');
const SWEEP_PLAN_109B_PATH = path.join(ROOT, 'output', 'phase109b', 'sweep_plan_109b.json');
const SELLER_GROUP = 'EBAY_NL|daltonsatvs|STIHL';

const rssMb = () => Math.round(process.memoryUsage().rss / 1048576);

function withTempStore(fn) {
  return async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109b1-'));
    const prevCampaign = process.env.EBAY_EPN_CAMPAIGN_ID;
    process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
    try {
      const tmpStore = path.join(tmpDir, 'ebay_offers.json');
      fs.copyFileSync(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'), tmpStore);
      const index = loadCompactDiscoveryIndex({
        compactIndexPath: COMPACT_INDEX_PATH,
        ebayStorePath: tmpStore,
        includeAmazonOnly: true
      });
      await fn({ tmpDir, tmpStore, index });
    } finally {
      if (prevCampaign === undefined) delete process.env.EBAY_EPN_CAMPAIGN_ID;
      else process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  };
}

function makeEngine({ tmpDir, tmpStore, client, batchId = 'p109b1_test', extra = {} }) {
  return new EbayHighYieldDiscoveryEngine({
    apiClient: client,
    storePath: tmpStore,
    outDir: tmpDir,
    batchId,
    batchDelayMs: 0,
    memoryBudgetMb: Math.max(512, rssMb() + 200),
    maxExtraRssMb: 200,
    logger: () => {},
    ...extra
  });
}

function baseClient(handler) {
  return {
    preflight: () => ({ ready: true }),
    epnCampaignId: CAMPAIGN,
    getRateLimitQuota: async () => ({ status: 'OK', blocked: false, search_quota: { remaining: 5000 } }),
    searchSweep: handler,
    getItem: async () => ({ success: false, status: 404 })
  };
}

function pageTask(offset, limit, id = `109B:NL:test:off${offset}_l${limit}`) {
  return {
    id,
    pagination_group: 'EBAY_NL|daltonsatvs|STIHL',
    route: 'SELLER_daltonsatvs',
    marketplace: 'EBAY_NL',
    seller: 'daltonsatvs',
    query: 'STIHL',
    offset,
    limit,
    base_priority: 200
  };
}

test('109B.1 — 1. Browse pagination contract rejects every offset/limit combination eBay refuses', () => {
  for (const [offset, limit] of [[50, 200], [250, 200], [450, 200], [650, 200], [100, 200], [30, 25]]) {
    const check = validateBrowsePagination({ offset, limit });
    assert.equal(check.valid, false, `offset=${offset} limit=${limit} must be rejected`);
    assert.equal(check.code, 'OFFSET_NOT_MULTIPLE_OF_LIMIT');
  }
  for (const [offset, limit] of [[0, 200], [200, 200], [400, 200], [600, 200], [50, 50], [100, 100], [150, 50], [0, 50]]) {
    assert.equal(validateBrowsePagination({ offset, limit }).valid, true, `offset=${offset} limit=${limit} must be accepted`);
  }
  assert.equal(validateBrowsePagination({ offset: 0, limit: 201 }).valid, false);
  assert.equal(validateBrowsePagination({ offset: -1, limit: 50 }).valid, false);
  assert.equal(validateBrowsePagination({ offset: 10001, limit: 1 }).valid, false);

  const migrated = migrateSweepPagination({ offset: 50, limit: 200 });
  assert.equal(migrated.migrated, true);
  assert.equal(migrated.offset % migrated.limit, 0);
  assert.equal(validateBrowsePagination({ offset: migrated.offset, limit: migrated.limit }).valid, true);
});

test('109B.1 — 2. Generator only plans valid pages that tile each group without holes', () => {
  const helperClient = new EbayBrowseApiClient({ epnCampaignId: CAMPAIGN, mockToken: 'plan' });
  const engine = new EbayHighYieldDiscoveryEngine({ apiClient: helperClient, outDir: path.join(ROOT, 'output', 'phase109b') });
  const tasks = engine.buildPhase109bSweepTasks({});
  assert.ok(tasks.length > 100, `Expected a meaningful plan, got ${tasks.length}`);

  for (const task of tasks) {
    const check = validateBrowsePagination({ offset: task.offset, limit: task.limit });
    assert.equal(check.valid, true, `${task.id} has invalid pagination ${task.offset}/${task.limit}: ${check.reason}`);
  }

  const audit = auditSweepPlan(tasks);
  assert.equal(audit.valid, true, JSON.stringify({ invalid: audit.invalid.slice(0, 2), gaps: audit.gaps.slice(0, 2), overlaps: audit.overlaps.slice(0, 2), duplicates: audit.duplicates.slice(0, 2) }));
  assert.equal(audit.invalid.length, 0);
  assert.equal(audit.gaps.length, 0);
  assert.equal(audit.overlaps.length, 0);

  // Without checkpoint evidence for the original limit=50 sweep, the plan must
  // start at offset 0 and tile the whole range instead of assuming it was read.
  const dalton = tasks.filter(t => t.pagination_group === SELLER_GROUP).sort((a, b) => a.offset - b.offset);
  assert.ok(dalton.length > 0);
  assert.equal(dalton[0].offset, 0);
  assert.equal(dalton[0].limit, 200);
  let cursor = 0;
  for (const page of dalton) {
    assert.equal(page.offset, cursor, 'Pages must tile the group without a gap');
    cursor += page.limit;
  }
});

test('109B.1 — 3. Committed 109B plan contains no invalid offset/limit combination', () => {
  const plan = JSON.parse(fs.readFileSync(SWEEP_PLAN_109B_PATH, 'utf8'));
  assert.equal(plan.pagination_contract.rule, 'offset === 0 || offset % limit === 0');
  assert.equal(plan.pagination_contract.max_limit, BROWSE_MAX_LIMIT);
  assert.ok(Array.isArray(plan.sweeps) && plan.sweeps.length > 100);

  const audit = auditSweepPlan(plan.sweeps);
  assert.equal(audit.invalid.length, 0, JSON.stringify(audit.invalid.slice(0, 3)));
  assert.equal(audit.gaps.length, 0, JSON.stringify(audit.gaps.slice(0, 3)));
  assert.equal(audit.overlaps.length, 0);
  assert.equal(audit.duplicates.length, 0);
  assert.equal(plan.validation.valid, true);
  assert.equal(plan.validation.pages, plan.sweeps.length);
  assert.equal(plan.excludes_original_58_sweeps, plan.original_sweep_evidence.without_evidence.length === 0);
  assert.equal(plan.original_sweep_evidence.total, 58);
  assert.equal(
    plan.original_sweep_evidence.with_evidence +
      plan.original_sweep_evidence.without_evidence.length +
      plan.original_sweep_evidence.not_planned.length,
    58
  );
  assert.ok(
    plan.sweeps.some(s => s.seller === 'saegenspezi_de'),
    'saegenspezi_de must stay in the 109B plan'
  );
});

test('109B.1 — 4. A legacy limit=50 DONE page never counts as a researched limit=200 page', () => {
  const helperClient = new EbayBrowseApiClient({ epnCampaignId: CAMPAIGN, mockToken: 'plan' });
  const engine = new EbayHighYieldDiscoveryEngine({ apiClient: helperClient, outDir: path.join(ROOT, 'output', 'phase109b') });

  // One legacy DONE page of 50 results in a 900-result seller catalogue.
  const oneSmallPage = engine.buildPhase109bSweepTasks({
    priorDoneSweeps: {
      'EBAY_NL:SELLER:daltonsatvs:STIHL': {
        status: 'DONE', marketplace: 'EBAY_NL', seller: 'daltonsatvs', query: 'STIHL',
        offset: 0, limit: 50, raw_count: 50, total: 900
      }
    }
  }).filter(t => t.pagination_group === SELLER_GROUP).sort((a, b) => a.offset - b.offset);

  assert.deepEqual(oneSmallPage.map(t => [t.offset, t.limit]), [[50, 50], [100, 100], [200, 200], [400, 200]]);
  assert.ok(oneSmallPage.every(t => t.limit <= BROWSE_MAX_LIMIT));
  // Results 51-200 are definitely planned, not silently skipped.
  assert.ok(oneSmallPage.some(t => t.offset === 100 && t.limit === 100));

  // Four consecutive legacy pages do cover the whole first 200-block.
  const fourSmallPages = engine.buildPhase109bSweepTasks({
    priorDoneSweeps: {
      a: { status: 'DONE', marketplace: 'EBAY_NL', seller: 'daltonsatvs', query: 'STIHL', offset: 0, limit: 50, raw_count: 50, total: 900 },
      b: { status: 'DONE', marketplace: 'EBAY_NL', seller: 'daltonsatvs', query: 'STIHL', offset: 50, limit: 50, raw_count: 50, total: 900 },
      c: { status: 'DONE', marketplace: 'EBAY_NL', seller: 'daltonsatvs', query: 'STIHL', offset: 100, limit: 50, raw_count: 50, total: 900 },
      d: { status: 'DONE', marketplace: 'EBAY_NL', seller: 'daltonsatvs', query: 'STIHL', offset: 150, limit: 50, raw_count: 50, total: 900 }
    }
  }).filter(t => t.pagination_group === SELLER_GROUP).sort((a, b) => a.offset - b.offset);

  assert.deepEqual(fourSmallPages.map(t => [t.offset, t.limit]), [[200, 200], [400, 200]]);

  // A legacy page that already proved the catalogue ends at 40 needs no page.
  const exhausted = engine.buildPhase109bSweepTasks({
    priorDoneSweeps: {
      only: { status: 'DONE', marketplace: 'EBAY_NL', seller: 'daltonsatvs', query: 'STIHL', offset: 0, limit: 50, raw_count: 40, total: 40 }
    }
  }).filter(t => t.pagination_group === SELLER_GROUP);
  assert.equal(exhausted.length, 0);

  // Coverage bookkeeping is what makes the difference.
  const coverage = buildCoverageIndex({
    a: { status: 'DONE', marketplace: 'EBAY_NL', seller: 'daltonsatvs', query: 'STIHL', offset: 0, limit: 50, raw_count: 50, total: 900 }
  }).get(SELLER_GROUP);
  assert.deepEqual(coverage.intervals, [{ start: 0, end: 50 }]);
  assert.equal(coverage.exhausted_at, null);
  assert.deepEqual(planCoveragePages({ coverage, maxOffset: 200 }).map(p => [p.offset, p.limit]), [[50, 50], [100, 100]]);
});

test('109B.1 — 5. ERROR sweeps stay recoverable and retries are bounded', withTempStore(async ({ tmpDir, tmpStore, index }) => {
  let calls = 0;
  const transientThenOk = makeEngine({
    tmpDir,
    tmpStore,
    batchId: 'p109b1_transient',
    client: baseClient(async ({ offset, limit }) => {
      calls += 1;
      if (calls === 1) return { success: false, http_status: 500, errors: ['eBay Browse API returned HTTP 500'] };
      return { success: true, raw_count: limit, total: 4000, summaries: [], offset };
    })
  });

  const r1 = await transientThenOk.run({ index, sweepTasks: [pageTask(0, 200)], runSweeps: true });
  assert.equal(calls, 2, 'A transient failure must be retried once');
  assert.equal(r1.complete, true);
  const recovered = r1.run_metrics.sweeps_recovered_from_error;
  assert.equal(recovered, 1);
  const progress = JSON.parse(fs.readFileSync(path.join(tmpDir, 'batches', 'p109b1_transient_progress.json'), 'utf8'));
  const entry = progress.done_sweeps['109B:NL:test:off0_l200'];
  assert.equal(entry.status, 'DONE');
  assert.equal(entry.attempts, 1);
  assert.equal(entry.recovered_from_errors, true);
  assert.equal(entry.error_history.length, 1);
  assert.equal(entry.error_history[0].http_status, 500);

  // A permanently failing sweep is retried at most `maxSweepAttempts` times and
  // never becomes DONE.
  let alwaysCalls = 0;
  const alwaysFailing = makeEngine({
    tmpDir,
    tmpStore,
    batchId: 'p109b1_always_500',
    client: baseClient(async () => {
      alwaysCalls += 1;
      return { success: false, http_status: 503, errors: ['eBay Browse API returned HTTP 503'] };
    })
  });
  const r2 = await alwaysFailing.run({ index, sweepTasks: [pageTask(0, 200)], runSweeps: true });
  assert.equal(alwaysCalls, 3, 'Bounded attempts must stop after maxSweepAttempts');
  assert.equal(r2.complete, false);
  assert.equal(r2.metrics.sweeps_completed, 0);
  assert.ok(r2.pending_sweeps.includes('109B:NL:test:off0_l200'));
  const p2 = JSON.parse(fs.readFileSync(path.join(tmpDir, 'batches', 'p109b1_always_500_progress.json'), 'utf8'));
  assert.equal(p2.done_sweeps['109B:NL:test:off0_l200'].status, 'RETRY_EXHAUSTED');

  // An invalid request (HTTP 400) is classified as such, never retried.
  const invalid = classifySweepFailure({ success: false, http_status: 400, error_code: '12001', error_message: 'Invalid request' });
  assert.equal(invalid.category, 'INVALID_REQUEST');
  assert.equal(invalid.retryable, false);
  const state = nextSweepAttemptState({ failure: invalid, maxAttempts: 3 });
  assert.equal(state.status, 'INVALID_REQUEST');
  assert.equal(state.retryable, false);
  assert.equal(state.error_code, '12001');
  assert.equal(state.error_message, 'Invalid request');

  const quota = classifySweepFailure({ success: false, http_status: 429, rate_limited: true });
  assert.equal(quota.category, 'QUOTA');
  assert.equal(quota.retryable, false);
}));

test('109B.1 — 6. An invalid pagination task is blocked before any Browse call is spent', withTempStore(async ({ tmpDir, tmpStore, index }) => {
  const sent = [];
  const engine = makeEngine({
    tmpDir,
    tmpStore,
    batchId: 'p109b1_blocked',
    client: baseClient(async params => {
      sent.push(params);
      return { success: true, raw_count: params.limit, total: 9999, summaries: [] };
    })
  });

  const r = await engine.run({
    index,
    sweepTasks: [pageTask(50, 200, '109B:NL:legacy:off50')],
    runSweeps: true
  });

  assert.equal(sent.length, 0, 'An invalid offset/limit must never reach eBay');
  assert.equal(r.run_metrics.total_browse_calls, 0);
  assert.equal(r.complete, false);
  const progress = JSON.parse(fs.readFileSync(path.join(tmpDir, 'batches', 'p109b1_blocked_progress.json'), 'utf8'));
  const entry = progress.done_sweeps['109B:NL:legacy:off50'];
  assert.equal(entry.status, 'INVALID_PAGINATION');
  assert.equal(entry.rejected_before_send, true);
  assert.equal(entry.error_code, 'OFFSET_NOT_MULTIPLE_OF_LIMIT');
}));

test('109B.1 — 7. The Browse client refuses invalid pagination and records the real eBay error', async () => {
  const prevEnabled = process.env.EBAY_ENABLED;
  process.env.EBAY_ENABLED = 'true';
  try {
    let fetched = 0;
    const client = new EbayBrowseApiClient({
      epnCampaignId: CAMPAIGN,
      mockToken: 'token',
      sleepFn: async () => {},
      fetchFn: async () => {
        fetched += 1;
        return { ok: true, status: 200, json: async () => ({ itemSummaries: [], total: 0 }) };
      }
    });

    const blocked = await client.searchSweep({ query: 'STIHL', marketplace: 'EBAY_NL', offset: 50, limit: 200 });
    assert.equal(fetched, 0, 'No HTTP request may be made for an invalid page');
    assert.equal(blocked.success, false);
    assert.equal(blocked.pagination_rejected, true);
    assert.equal(blocked.error_code, 'OFFSET_NOT_MULTIPLE_OF_LIMIT');

    const failing = new EbayBrowseApiClient({
      epnCampaignId: CAMPAIGN,
      mockToken: 'token',
      sleepFn: async () => {},
      fetchFn: async () => ({
        ok: false,
        status: 400,
        headers: { get: () => null },
        json: async () => ({
          errors: [{ errorId: 12001, message: 'Invalid request', longMessage: 'The request has errors. For help, see the documentation.' }]
        })
      })
    });
    const failed = await failing.searchSweep({ query: 'STIHL', marketplace: 'EBAY_NL', offset: 0, limit: 200 });
    assert.equal(failed.success, false);
    assert.equal(failed.http_status, 400);
    assert.equal(failed.error_code, '12001');
    assert.match(failed.error_message, /Invalid request/);
    assert.equal(failed.ebay_errors.length, 1);
  } finally {
    if (prevEnabled === undefined) delete process.env.EBAY_ENABLED;
    else process.env.EBAY_ENABLED = prevEnabled;
  }
});

test('109B.1 — 8. DONE and SKIPPED_EXHAUSTED_PAGE sweeps are not repeated on a resume', withTempStore(async ({ tmpDir, tmpStore, index }) => {
  const sent = [];
  const client = baseClient(async ({ offset, limit }) => {
    sent.push({ offset, limit });
    return { success: true, raw_count: limit, total: 400, summaries: [] };
  });
  const sweeps = [pageTask(0, 200, 'A'), pageTask(200, 200, 'B'), pageTask(400, 200, 'C')];

  const run1 = await makeEngine({ tmpDir, tmpStore, batchId: 'p109b1_resume', client }).run({ index, sweepTasks: sweeps, runSweeps: true });
  assert.equal(sent.length, 2, 'offset=200 reaches total=400 and must skip deeper pages');
  assert.equal(run1.complete, true);
  assert.equal(run1.run_metrics.sweeps_skipped_exhausted, 1);
  assert.equal(isDefinitiveSweepCompletion({ status: 'SKIPPED_EXHAUSTED_PAGE' }), true);
  assert.equal(isDefinitiveSweepCompletion({ status: 'ERROR' }), false);

  const run2 = await makeEngine({ tmpDir, tmpStore, batchId: 'p109b1_resume', client }).run({ index, sweepTasks: sweeps, runSweeps: true });
  assert.equal(sent.length, 2, 'A resumed run must not repeat DONE or SKIPPED pages');
  assert.equal(run2.complete, true);
  assert.equal(run2.run_metrics.total_browse_calls, 0);
}));

test('109B.1 — 9. null/undefined counts never prove zero results', () => {
  const base = {
    status: 'DONE', marketplace: 'EBAY_NL', seller: 'daltonsatvs', query: 'STIHL', offset: 0, limit: 200
  };

  for (const total of [null, undefined, '', Number.NaN]) {
    const coverage = buildCoverageIndex({ a: { ...base, raw_count: 200, total } }).get(SELLER_GROUP);
    assert.equal(coverage.exhausted_at, null, `total=${String(total)} must not mark the group exhausted`);
    assert.deepEqual(coverage.intervals, [{ start: 0, end: 200 }]);
    assert.deepEqual(
      planCoveragePages({ coverage, maxOffset: 600 }).map(p => [p.offset, p.limit]),
      [[200, 200], [400, 200]],
      'a full page with an unknown total must keep the follow-up pages'
    );
  }

  // Missing raw_count, summaries and total prove nothing at all: no coverage,
  // no exhaustion, the page is searched again.
  const unknown = buildCoverageIndex({
    a: { ...base, raw_count: null, summaries: undefined, total: null }
  }).get(SELLER_GROUP);
  assert.deepEqual(unknown.intervals, []);
  assert.equal(unknown.exhausted_at, null);
  assert.deepEqual(
    planCoveragePages({ coverage: unknown, maxOffset: 400 }).map(p => [p.offset, p.limit]),
    [[0, 200], [200, 200]]
  );

  // An explicit total: 0 is a real empty result set.
  const zero = buildCoverageIndex({ a: { ...base, raw_count: 0, total: 0 } }).get(SELLER_GROUP);
  assert.equal(zero.exhausted_at, 0);
  assert.deepEqual(planCoveragePages({ coverage: zero, maxOffset: 600 }), []);

  assert.equal(readReportedCount(null), null);
  assert.equal(readReportedCount(undefined), null);
  assert.equal(readReportedCount(''), null);
  assert.equal(readReportedCount(Number.NaN), null);
  assert.equal(readReportedCount(-1), null);
  assert.equal(readReportedCount(0), 0);
  assert.equal(readReportedCount('200'), 200);
});

test('109B.1 — 10. A full page with an unknown total keeps the next page in the run', withTempStore(async ({ tmpDir, tmpStore, index }) => {
  const sent = [];
  const client = baseClient(async ({ offset, limit }) => {
    sent.push(offset);
    return { success: true, raw_count: limit, total: null, summaries: [] };
  });
  const sweeps = [pageTask(0, 200, 'A'), pageTask(200, 200, 'B')];

  const r = await makeEngine({ tmpDir, tmpStore, batchId: 'p109b1_unknown_total', client })
    .run({ index, sweepTasks: sweeps, runSweeps: true });

  assert.deepEqual(sent, [0, 200], 'An unknown total must not skip the follow-up page');
  assert.equal(r.run_metrics.sweeps_skipped_exhausted, 0);
  assert.equal(r.complete, true);
  const progress = JSON.parse(fs.readFileSync(path.join(tmpDir, 'batches', 'p109b1_unknown_total_progress.json'), 'utf8'));
  assert.equal(progress.done_sweeps.A.total, null);
  assert.equal(progress.done_sweeps.A.status, 'DONE');
}));

test('109B.1 — 11. Original 58 pages only count as researched with checkpoint evidence', () => {
  const helperClient = new EbayBrowseApiClient({ epnCampaignId: CAMPAIGN, mockToken: 'plan' });
  const engine = new EbayHighYieldDiscoveryEngine({ apiClient: helperClient, outDir: path.join(ROOT, 'output', 'phase109b') });
  const originalGroups = engine.buildDefaultSweepTasks().map(t => `${t.marketplace}|${t.seller || 'ALL'}|${t.query}`);

  const withoutEvidence = engine.buildPhase109bSweepTasks({});
  const daltonNoEvidence = withoutEvidence.filter(t => t.pagination_group === SELLER_GROUP).sort((a, b) => a.offset - b.offset);
  assert.equal(daltonNoEvidence[0].offset, 0, 'Without evidence the planned page starts at 0');
  const noEvidenceSummary = describeOriginalSweepCoverage(withoutEvidence, originalGroups);
  assert.equal(noEvidenceSummary.total, 58);
  assert.ok(noEvidenceSummary.without_evidence.includes(SELLER_GROUP));
  assert.equal(noEvidenceSummary.with_evidence, 0);

  const withEvidence = engine.buildPhase109bSweepTasks({
    priorDoneSweeps: {
      legacy: {
        status: 'DONE', marketplace: 'EBAY_NL', seller: 'daltonsatvs', query: 'STIHL',
        offset: 0, limit: 50, raw_count: 50, total: null
      }
    }
  });
  const daltonWithEvidence = withEvidence.filter(t => t.pagination_group === SELLER_GROUP).sort((a, b) => a.offset - b.offset);
  assert.equal(daltonWithEvidence[0].offset, 50, 'A proven limit=50 page lets the plan continue at 50');
  const evidenceSummary = describeOriginalSweepCoverage(withEvidence, originalGroups);
  assert.ok(evidenceSummary.with_evidence >= 1);
  assert.equal(evidenceSummary.without_evidence.includes(SELLER_GROUP), false);
});

test('109B.1 — 12. Existing ACTIVE offers stay intact and checkpoints resume after a call budget stop', withTempStore(async ({ tmpDir, tmpStore, index }) => {
  const before = loadEbayStoreSummary(tmpStore, { includeRows: false });
  const sent = [];
  const client = baseClient(async ({ offset, limit }) => {
    sent.push(offset);
    return { success: true, raw_count: limit, total: 4000, summaries: [] };
  });
  const sweeps = [pageTask(0, 200, 'A'), pageTask(200, 200, 'B'), pageTask(400, 200, 'C')];

  const run1 = await makeEngine({ tmpDir, tmpStore, batchId: 'p109b1_budget', client, extra: { maxApiCallsThisRun: 1 } })
    .run({ index, sweepTasks: sweeps, runSweeps: true });
  assert.equal(run1.stopped, 'CALL_BUDGET_REACHED');
  assert.deepEqual(sent, [0]);

  const checkpoint = JSON.parse(fs.readFileSync(path.join(tmpDir, 'batches', 'p109b1_budget_progress.json'), 'utf8'));
  assert.equal(checkpoint.done_sweeps.A.status, 'DONE');
  assert.equal(checkpoint.done_sweeps.B, undefined);

  const run2 = await makeEngine({ tmpDir, tmpStore, batchId: 'p109b1_budget', client })
    .run({ index, sweepTasks: sweeps, runSweeps: true });
  assert.deepEqual(sent, [0, 200, 400], 'Resume continues where the budget stopped');
  assert.equal(run2.complete, true);
  assert.equal(run2.cumulative_metrics.sweeps_completed, 3);

  const after = loadEbayStoreSummary(tmpStore, { includeRows: false });
  assert.equal(after.active, before.active, 'No existing ACTIVE offer may be dropped');
  assert.ok(after.active >= before.active);
}));
