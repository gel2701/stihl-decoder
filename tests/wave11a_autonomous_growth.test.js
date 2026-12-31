/**
 * Wave 11A — Autonomous Commercial Growth & Quota Integrity.
 *
 * Verifies the structural quota guard default-on, de1 priority planning for
 * the 296 GSC zero-buy parts, the supplementary batch coordination order,
 * the add-only publication workflow, and the committed priority plan.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EBAY_BROWSE_DAILY_LIMIT,
  EBAY_BROWSE_MAX_BATCH_BUDGET,
  EBAY_BROWSE_SAFETY_RESERVE
} from '../src/affiliate/EbayCallBudgetGuard.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import {
  buildCommercialSearchQueues,
  buildNoBuyLinkDe1Plan,
  historyHasDe1Attempt,
  noBuyLinkDe1Query
} from '../src/affiliate/CommercialSearchQueues.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

test('Wave 11A: quota limits 5,000 / 400 reserve / 1,400 per autonomous batch stay unchanged', () => {
  assert.equal(EBAY_BROWSE_DAILY_LIMIT, 5000);
  assert.equal(EBAY_BROWSE_SAFETY_RESERVE, 400);
  assert.equal(EBAY_BROWSE_MAX_BATCH_BUDGET, 1400);
});

test('Wave 11A: de1 history detection avoids duplicate DE queries across daily run and supplementary batch', () => {
  const pn = '11141227400';
  const formatted = noBuyLinkDe1Query(pn);
  assert.equal(formatted, '1114 122 7400');
  assert.equal(historyHasDe1Attempt(null, pn), false);
  assert.equal(historyHasDe1Attempt({ query_attempts: [] }, pn), false);
  assert.equal(historyHasDe1Attempt({
    query_attempts: [{ query: formatted, market: 'NL', at: '2026-12-31T08:40:00.000Z' }]
  }, pn), false, 'an NL query is not the DE de1 attempt');
  assert.equal(historyHasDe1Attempt({
    query_attempts: [{ query: formatted, market: 'DE', at: '2026-12-31T08:40:00.000Z' }]
  }, pn), true);
  assert.deepEqual(
    buildNoBuyLinkDe1Plan({ partNumber: pn, history: null }),
    [{ query: formatted, strategy: 'formatted' }]
  );
  assert.deepEqual(
    buildNoBuyLinkDe1Plan({ partNumber: pn, history: { attempts: 1, query_attempts: [{ query: 'STIHL' }] } }),
    [],
    'normal first-visit helper keeps old non-de1 history excluded; the daily force path passes null history'
  );
});

test('Wave 11A: GSC priority parts are forced to the head of NO_BUY_LINK with de1 first', () => {
  const now = Date.parse('2026-12-31T09:00:00.000Z');
  const gscA = '11141227400';
  const gscB = '00009890814';
  const fresh = '11231229000';
  const other = '11291226802';
  const future = '2026-12-31T12:00:00.000Z';
  const queues = buildCommercialSearchQueues({
    catalogPartNumbers: [other, fresh, gscA, gscB],
    coverage: {
      search_history: {
        NO_BUY_LINK: {
          [gscA]: {
            attempts: 2,
            last_attempt_at: '2026-12-30T10:00:00.000Z',
            next_eligible_at: future,
            query_attempts: [
              { query: 'STIHL 11141227400', strategy: 'plain', market: 'DE', at: '2026-12-30T10:00:00.000Z' },
              { query: '11141227400', strategy: 'plain', market: 'NL', at: '2026-12-30T10:00:00.000Z' }
            ]
          },
          [gscB]: {
            attempts: 1,
            last_attempt_at: '2026-12-30T10:00:00.000Z',
            next_eligible_at: future,
            query_attempts: [{ query: 'STIHL 00009890814', strategy: 'plain', market: 'DE', at: '2026-12-30T10:00:00.000Z' }]
          }
        }
      }
    },
    now,
    priorityOrder: [gscA, gscB, fresh, other],
    forceIncludeParts: [gscA, gscB],
    forceDe1Parts: [gscA, gscB]
  });
  const list = queues.queues.NO_BUY_LINK;
  assert.deepEqual(list.slice(0, 4).map(entry => entry.part_number), [gscA, gscB, fresh, other]);
  assert.equal(list[0].force_de1_primary, true);
  assert.equal(list[1].force_de1_primary, true);
  assert.equal(list[2].force_de1_primary, false);
  assert.equal(list[0].priority_order, 0);
  assert.equal(list[1].priority_order, 1);
});

test('Wave 11A: real production credentials use the durable guard by default without opt-in env', async () => {
  const keys = ['NODE_ENV', 'EBAY_CALL_BUDGET_GUARD', 'EBAY_CALL_BATCH_ID', 'EBAY_CALL_AGENT', 'GITHUB_RUN_ID', 'EBAY_ENABLED',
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
    assert.ok(guard, 'guard must be active by default for real live credentials');
    assert.equal(guard.batchId, 'manual-shared', 'manual/external process gets a stable batch id across restarts');
    assert.equal(guard.safetyReserve, 400);
    assert.equal(guard.maxBatchBudget, 1400);
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});

test('Wave 11A: test endpoints remain isolated from the live guard unless explicitly enabled', async () => {
  const keys = ['NODE_ENV', 'EBAY_CALL_BUDGET_GUARD', 'EBAY_BROWSE_API_ENDPOINT'];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  try {
    process.env.NODE_ENV = 'test';
    delete process.env.EBAY_CALL_BUDGET_GUARD;
    const mocked = new EbayBrowseApiClient({
      clientId: 'mock-client',
      clientSecret: 'mock-secret',
      browseApiEndpoint: 'http://127.0.0.1:9999/browse',
      fetchFn: async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({}) })
    });
    assert.equal(await mocked.resolveBudgetGuard(), null);

    process.env.NODE_ENV = 'production';
    process.env.EBAY_BROWSE_API_ENDPOINT = 'http://127.0.0.1:9999/browse';
    const overridden = new EbayBrowseApiClient({
      clientId: 'production-client-id',
      clientSecret: 'production-client-secret',
      fetchFn: async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({}) })
    });
    assert.equal(await overridden.resolveBudgetGuard(), null, 'overridden endpoints never trigger paid live guard');
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});

test('Wave 11A: committed priority plan orders 296 GSC zero-buy first, then fresh fitment, then unproven', () => {
  const planPath = path.join(root, 'output/wave11a/ebay/acquisition_plan.json');
  assert.ok(fs.existsSync(planPath), 'Wave 11A priority plan must be committed for the daily run');
  const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  assert.equal(plan.ranked_pool.gsc_zero_buy_without_de1, 296);
  assert.equal(plan.ranked_pool.tiers.gsc_zero_buy, 296);
  assert.equal(plan.ranked_pool.eligible, 7451);
  assert.equal(plan.ranked_pool.ordered_parts.length, 7451);
  assert.equal(plan.ranked_pool.gsc_zero_buy_parts.length, 296);
  assert.deepEqual(
    plan.ranked_pool.ordered_parts.slice(0, 296),
    plan.ranked_pool.gsc_zero_buy_parts,
    'all 296 GSC priority parts must be at the head of the ordered pool'
  );
  assert.equal(plan.ranked_pool.tiers.fresh_fitment, 4598);
  assert.equal(plan.ranked_pool.tiers.unproven_de1_fitment, 2557);
  assert.equal(plan.ranked_pool.tiers.gsc_zero_buy + plan.ranked_pool.tiers.fresh_fitment + plan.ranked_pool.tiers.unproven_de1_fitment, 7451);
  assert.equal(plan.ranked_pool.pre_dedup_total, 7508);
  assert.equal(plan.ranked_pool.duplicate_assignments_removed, 57);
  assert.equal(plan.ranked_pool.tier_overlaps.gsc_zero_buy_in_unproven_pool, 57);
  assert.equal(plan.ranked_pool.tier_overlaps.gsc_zero_buy_in_fresh_pool, 0);
  assert.equal(plan.ranked_pool.tier_pool_sizes.unproven_de1_fitment, 2614);
});

test('Wave 11A: supplementary workflow shares quota lock, guard on, stable batch, add-only publication and CI merge', () => {
  const workflowPath = path.join(root, '.github/workflows/wave11a-autonomous-growth.yml');
  assert.ok(fs.existsSync(workflowPath));
  const workflow = fs.readFileSync(workflowPath, 'utf8');
  assert.match(workflow, /group:\s*affiliate-ebay-quota-shared/);
  assert.match(workflow, /cancel-in-progress:\s*false/);
  assert.match(workflow, /EBAY_CALL_BUDGET_GUARD:\s*'on'/);
  assert.doesNotMatch(workflow, /EBAY_CALL_BATCH_ID:/, 'stable batch id is derived from the quota window, never per run');
  assert.match(workflow, /--batch-prefix=wave11a/);
  assert.match(workflow, /--max-calls="\$\{MAX_CALLS:-1400\}"/);
  assert.match(workflow, /wave11a_import_ebay\.mjs/);
  assert.match(workflow, /wave8n_automerge_helper\.mjs/);
  assert.match(workflow, /cron:\s*'20 9 \* \* \*'/);
  const runner = fs.readFileSync(path.join(root, 'scripts/wave10z_ebay_acquisition.mjs'), 'utf8');
  assert.match(runner, /reconciliation_skipped: true/);
  assert.match(runner, /const guardStart = coordination\.allowed/);
  assert.match(runner, /windowDe1HistoryParts/);
  assert.match(runner, /ordered_parts: rankedPool/);
  assert.match(runner, /gsc_zero_buy_parts: gscZeroBuyWithoutDe1\.map/);
  const importer = fs.existsSync(path.join(root, 'scripts/wave11a_import_ebay.mjs'));
  assert.equal(importer, true);
  const daily = fs.readFileSync(path.join(root, 'scripts/dual_market_affiliate_expansion.mjs'), 'utf8');
  assert.match(daily, /forceIncludeParts: wave11aGscZeroBuy/);
  assert.match(daily, /forceDe1Parts: wave11aGscZeroBuy/);
  assert.match(daily, /priorityOrder: wave11aPriorityOrder/);
  assert.match(daily, /daily-local-shared/);
});
