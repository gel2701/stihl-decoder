/**
 * tests/phase109g_autonomous.test.js
 *
 * STIHLDecoder — Fase 109G: Autonomous Affiliate Growth Engine.
 *
 * Regressions covered:
 *   1. Seller routes are derived from ACTIVE production offers only, are
 *      disjoint from every earlier phase, and a German route needs proven NL
 *      delivery.
 *   2. OEM prefixes come from catalogue families with open parts, skip used
 *      prefixes and apparel families, and are ordered by open parts.
 *   3. The 109G planner is coverage-aware: a DONE page is never planned again.
 *   4. The evidence planner orders the cheapest resolution first and names the
 *      tier of every candidate.
 *   5. A candidate without its own listing reference activates from a stored
 *      detail of the same part and marketplace, with zero getItem calls.
 *   6. The batch lock allows one owner, refuses a live second owner and takes
 *      over only a stale lock.
 *   7. The runner stops on the target, waits for quota, and reprioritises on
 *      structural zero yield instead of burning calls.
 *   8. The autonomous loop resumes from state, writes the live status and
 *      releases the lock; a credential block is not counted as zero yield.
 *   9. `--mode build_109g_plan` writes a valid plan that is disjoint from 109F.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  EbayHighYieldDiscoveryEngine,
  PHASE109F_SELLER_ROUTES
} from '../src/affiliate/EbayHighYieldDiscoveryEngine.js';
import {
  buildPhase109GRouteInputs,
  deriveSellerRoutesFromStore,
  deriveUnusedOemPrefixes,
  evaluateStructuralYield,
  PHASE109G_TARGET_UNIQUE_BUYABLE
} from '../src/affiliate/Phase109GDiscovery.js';
import {
  EVIDENCE_TIER,
  planCandidateOrder
} from '../src/affiliate/NeedsEvidencePlanner.js';
import {
  acquireBatchLock,
  isBatchLockStale,
  readBatchLock,
  releaseBatchLock
} from '../src/affiliate/AffiliateBatchLock.js';
import {
  applyRunResult,
  buildLiveStatus,
  createAutonomousState,
  decideBatchAction,
  loadAutonomousState,
  runAutonomousBatches
} from '../src/affiliate/AutonomousBatchRunner.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { EbayShippingEvidenceRegistry } from '../src/affiliate/EbayShippingEvidenceRegistry.js';
import { auditSweepPlan, validateBrowsePagination } from '../src/affiliate/EbayBrowsePagination.js';
import { saveEbayOfferStoreStreaming } from '../src/affiliate/EbayOfferStore.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'phase109_ebay_expansion.mjs');
const CAMPAIGN = '5339245312';
const rssMb = () => Math.round(process.memoryUsage().rss / 1048576);
const prevCampaign = process.env.EBAY_EPN_CAMPAIGN_ID;

function offer(partNumber, marketplace, seller, extra = {}) {
  return {
    part_number: partNumber,
    marketplace,
    seller_name: seller,
    status: 'ACTIVE',
    ships_to_nl: marketplace === 'EBAY_NL',
    shipping_status: marketplace === 'EBAY_NL' ? 'SHIPS_TO_NL_CONFIRMED' : 'SHIPPING_UNKNOWN',
    ...extra
  };
}

test('109G — 1. Seller routes come from proven ACTIVE offers and never repeat a phase', () => {
  const offers = [];
  for (let i = 0; i < 9; i += 1) offers.push(offer(`1123120161${i}`, 'EBAY_NL', 'proven-nl'));
  for (let i = 0; i < 8; i += 1) {
    offers.push(offer(`1130120161${i}`, 'EBAY_DE', 'proven-de', {
      ships_to_nl: i < 6,
      shipping_status: i < 6 ? 'SHIPS_TO_NL_CONFIRMED' : 'SHIPPING_UNKNOWN'
    }));
  }
  for (let i = 0; i < 8; i += 1) offers.push(offer(`1140120161${i}`, 'EBAY_DE', 'de-without-nl'));
  for (let i = 0; i < 8; i += 1) offers.push(offer(`1150120161${i}`, 'EBAY_NL', 'already-routed'));
  for (let i = 0; i < 3; i += 1) offers.push(offer(`1160120161${i}`, 'EBAY_NL', 'too-small'));
  offers.push({ ...offer('11701201610', 'EBAY_NL', 'not-active'), status: 'NEEDS_EVIDENCE' });

  const { routes, stats } = deriveSellerRoutesFromStore(offers, {
    priorRoutedPairs: ['EBAY_NL|already-routed'],
    minProvenParts: 6
  });

  assert.deepEqual(routes.EBAY_NL.map(r => r.seller), ['proven-nl']);
  assert.deepEqual(routes.EBAY_DE.map(r => r.seller), ['proven-de'], 'A DE seller without NL delivery is not routed');
  assert.equal(routes.EBAY_DE[0].proven_nl_delivery_parts, 6);
  assert.equal(routes.EBAY_NL[0].proven_unique_parts, 9);
  assert.ok(routes.EBAY_NL[0].expected_yield_prior >= 3);
  assert.ok(stats.candidates >= 4);
});

test('109G — 2. OEM prefixes are unused catalogue families, never apparel', () => {
  const catalogParts = [];
  for (let i = 0; i < 60; i += 1) catalogParts.push({ part_number: `1111${String(i).padStart(7, '0')}`, part_name: 'Stihl Filter' });
  for (let i = 0; i < 60; i += 1) catalogParts.push({ part_number: `2222${String(i).padStart(7, '0')}`, part_name: 'Stihl Filter' });
  for (let i = 0; i < 60; i += 1) catalogParts.push({ part_number: `3333${String(i).padStart(7, '0')}`, part_name: 'Stihl Function Jacket' });
  for (let i = 0; i < 10; i += 1) catalogParts.push({ part_number: `4444${String(i).padStart(7, '0')}`, part_name: 'Stihl Bolt' });
  const linked = ['11110000000'];

  const { terms, stats } = deriveUnusedOemPrefixes(catalogParts, linked, {
    usedPrefixes: ['2222'],
    minOpenParts: 40,
    limit: 5
  });

  assert.deepEqual(terms.map(t => t.query), ['STIHL 1111']);
  assert.equal(terms[0].open_parts, 59, 'A linked part is not open');
  assert.equal(stats.skipped_apparel_families, 1);
  assert.ok(terms[0].priority > 0);
});

test('109G — 3. The planner is coverage-aware and every page is valid', () => {
  const client = new EbayBrowseApiClient({ epnCampaignId: CAMPAIGN, mockToken: 'plan-build' });
  const engine = new EbayHighYieldDiscoveryEngine({ apiClient: client });
  const sellerRoutes = {
    EBAY_NL: [{ seller: 'proven-nl', maxOffset: 400, priority: 300, expected_yield_prior: 9 }],
    EBAY_DE: []
  };
  const oemTerms = [{ query: 'STIHL 1111', family: 'OEM_1111', blocks: 1, priority: 200, expected_yield_prior: 5 }];

  const tasks = engine.buildPhase109GSweepTasks({ priorDoneSweeps: {}, sellerRoutes, oemTerms });
  assert.ok(tasks.length > 0);
  assert.equal(auditSweepPlan(tasks).valid, true);
  for (const task of tasks) {
    assert.equal(task.phase, '109G');
    assert.ok(task.id.startsWith('109G:'));
    assert.equal(validateBrowsePagination({ offset: task.offset, limit: task.limit }).valid, true);
    assert.ok(Number.isFinite(task.expected_yield_prior));
  }

  const first = tasks.find(task => task.marketplace === 'EBAY_NL' && task.seller === 'proven-nl');
  assert.equal(first.offset, 0);
  const withDone = engine.buildPhase109GSweepTasks({
    priorDoneSweeps: {
      [first.id]: { status: 'DONE', marketplace: 'EBAY_NL', seller: 'proven-nl', query: 'STIHL', offset: 0, limit: 200, raw_count: 200 }
    },
    sellerRoutes,
    oemTerms
  });
  assert.equal(withDone.find(task => task.id === first.id), undefined, 'A DONE page is never planned again');
  assert.ok(withDone.some(task => task.marketplace === 'EBAY_NL' && task.seller === 'proven-nl' && task.offset >= 200));
});

test('109G — 4. The evidence planner puts the cheapest resolution first', () => {
  const candidates = [
    { part_number: '11111111111', marketplace: 'EBAY_NL', item_id: 'v1|1|0' },
    { part_number: '22222222222', marketplace: 'EBAY_NL', item_id: 'v1|2|0' },
    { part_number: '33333333333', marketplace: 'EBAY_NL', item_id: 'v1|3|0' },
    { part_number: '44444444444', marketplace: 'EBAY_NL', item_id: null },
    { part_number: '55555555555', marketplace: 'EBAY_NL', item_id: 'v1|5|0' }
  ];
  const details = {
    'v1|2|0': { item_id: 'v1|2|0', marketplace: 'EBAY_NL', title: 'STIHL 2222 222 2222' },
    'v1|5|0': { item_id: 'v1|5|0', marketplace: 'EBAY_DE', title: 'wrong marketplace' }
  };
  const result = planCandidateOrder(candidates, {
    activeParts: new Set(['11111111111']),
    normalizePart: value => String(value || '').toUpperCase(),
    candidateKey: candidate => `${candidate.part_number}|${candidate.marketplace}|${candidate.item_id || ''}`,
    getStoredDetail: itemId => details[itemId] || null,
    getUnavailable: () => null,
    getShipping: () => null,
    isDetailUsable: (candidate, detail) => detail.marketplace === candidate.marketplace
  });

  assert.equal(result.ordered[0].part_number, '11111111111', 'Covered candidates are free');
  assert.equal(result.ordered[0].evidence_tier, 'COVERED_BY_ACTIVE');
  assert.equal(result.ordered[1].part_number, '22222222222', 'A usable stored detail is next');
  assert.equal(result.ordered[1].evidence_tier, 'STORED_DETAIL_READY');
  assert.equal(result.ordered[2].part_number, '33333333333');
  assert.equal(result.ordered[2].evidence_tier, 'NEEDS_GET_ITEM');
  assert.equal(result.ordered[3].part_number, '55555555555', 'A detail of another marketplace proves nothing');
  assert.equal(result.ordered[3].evidence_tier, 'NEEDS_GET_ITEM');
  assert.equal(result.ordered[4].part_number, '44444444444', 'A candidate without a listing reference is handled last');
  assert.equal(result.ordered[4].evidence_tier, 'NO_ITEM_REFERENCE');
  assert.equal(result.zero_call_ready, 2);
  assert.equal(result.tiers[EVIDENCE_TIER_LABEL(EVIDENCE_TIER.NEEDS_GET_ITEM)], 2);
});

function EVIDENCE_TIER_LABEL(tier) {
  return {
    [EVIDENCE_TIER.COVERED_BY_ACTIVE]: 'COVERED_BY_ACTIVE',
    [EVIDENCE_TIER.STORED_DETAIL_READY]: 'STORED_DETAIL_READY',
    [EVIDENCE_TIER.SHARED_PART_EVIDENCE]: 'SHARED_PART_EVIDENCE',
    [EVIDENCE_TIER.SHIPPING_EVIDENCE_STORED]: 'SHIPPING_EVIDENCE_STORED',
    [EVIDENCE_TIER.NEEDS_GET_ITEM]: 'NEEDS_GET_ITEM',
    [EVIDENCE_TIER.NO_ITEM_REFERENCE]: 'NO_ITEM_REFERENCE',
    [EVIDENCE_TIER.KNOWN_UNAVAILABLE]: 'KNOWN_UNAVAILABLE'
  }[tier];
}

function fakeIndex(partNumber) {
  const only = {
    part_number: partNumber,
    part_name: 'STIHL luchtfilter',
    category: 'filters',
    is_zero_link: true,
    already_researched_direct: false,
    in_142_needs_evidence: false,
    gsc_priority_model: true,
    gsc_priority_models: ['MS 261'],
    gsc_score: 400,
    models: ['MS 261'],
    model_count: 1,
    is_repair_wear: false,
    ghs_source_url: null,
    validated_gtins: [],
    verified_replacements: []
  };
  return {
    stats: { catalog_total: 1, combined_buyable_before: 0, zero_link_before: 1, indexed_targets: 1, indexed_lookup_mpns: 0 },
    byPart: new Map([[partNumber, only]]),
    byLookupMpn: new Map([[partNumber, new Set([partNumber])]]),
    ebayParts: new Set(),
    amazonParts: new Set(),
    combinedParts: new Set()
  };
}

function makeClient({ calls } = {}) {
  return {
    preflight: () => ({ ready: true }),
    epnCampaignId: CAMPAIGN,
    getRateLimitQuota: async () => ({ status: 'OK', blocked: false, search_quota: { remaining: 5000 } }),
    searchSweep: async () => ({ success: true, raw_count: 0, total: 0, summaries: [], errors: [] }),
    searchItems: async () => ({ success: false, items: [], errors: ['not mocked'] }),
    getItem: async () => {
      if (calls) calls.get_item += 1;
      return { success: false, item: null, cached: false, errors: ['eBay getItem returned HTTP 404'], http_status: 404 };
    }
  };
}

test('109G — 5. A stored detail of the same part activates a candidate without its own listing', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109g-shared-'));
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
  try {
    const partNumber = '11231201613';
    const sharedItemId = 'v1|950000001|0';
    const evidencePath = path.join(tmpDir, 'evidence.json');
    const registry = new EbayEvidenceRegistry({ path: evidencePath });
    registry.record(sharedItemId, {
      item_id: sharedItemId,
      marketplace: 'EBAY_NL',
      title: 'Original STIHL 1123 120 1613 Luftfilter',
      mpn: '1123 120 1613',
      brand: 'STIHL',
      manufacturer: 'STIHL',
      price: 21.5,
      currency: 'EUR',
      condition: 'NEW',
      seller_name: 'proven-nl',
      shipping_destinations: ['NL'],
      shipping_cost_nl: 4.95,
      affiliate_url: `https://www.ebay.nl/itm/950000001?campid=${CAMPAIGN}`,
      fetched_at: new Date().toISOString()
    });
    registry.save(evidencePath);
    // NL delivery is proven for that exact listing, so the shared detail can
    // pass the unchanged shipping gate.
    const shippingPath = path.join(tmpDir, 'shipping.json');
    const shippingRegistry = new EbayShippingEvidenceRegistry({ path: shippingPath });
    shippingRegistry.record(sharedItemId, 'EBAY_NL', {
      confirmed: true,
      shipping_cost_nl: 4.95,
      confirmed_at: new Date().toISOString(),
      source: 'TEST_FIXTURE'
    });
    shippingRegistry.save(shippingPath);

    const tmpStore = path.join(tmpDir, 'store.json');
    saveEbayOfferStoreStreaming(tmpStore, [], { campaignId: CAMPAIGN });
    const calls = { get_item: 0 };
    const engine = new EbayHighYieldDiscoveryEngine({
      apiClient: makeClient({ calls }),
      storePath: tmpStore,
      outDir: tmpDir,
      batchId: 'p109g_shared',
      batchDelayMs: 0,
      skipQuotaCheck: true,
      memoryBudgetMb: Math.max(512, rssMb() + 250),
      maxExtraRssMb: 250,
      evidencePath,
      shippingEvidencePath: shippingPath,
      logger: () => {}
    });

    // First run: the candidate with its own listing activates from the stored
    // detail. Second run: the candidate without a listing reference reuses that
    // stored detail of the same part and marketplace.
    const first = await engine.run({
      index: fakeIndex(partNumber),
      sweepTasks: [],
      runSweeps: false,
      runEvidenceRecovery: true,
      seedNeedsEvidence: [{ part_number: partNumber, marketplace: 'EBAY_NL', item_id: sharedItemId }]
    });
    assert.equal(first.evidence_recovery.activated, 1);
    assert.equal(calls.get_item, 0, 'No getItem call is needed');

    const second = await engine.run({
      index: fakeIndex(partNumber),
      sweepTasks: [],
      runSweeps: false,
      runEvidenceRecovery: true,
      seedNeedsEvidence: [
        { part_number: partNumber, marketplace: 'EBAY_NL', item_id: sharedItemId },
        { part_number: partNumber, marketplace: 'EBAY_NL', item_id: null }
      ]
    });

    assert.equal(calls.get_item, 0, 'The shared detail costs no call');
    assert.equal(second.evidence_recovery.activated, 1, 'The stored sibling detail activates the candidate');
    assert.equal(second.evidence_recovery.shared_part_evidence_used, 1);
    assert.ok(second.evidence_recovery.evidence_order, 'The run reports the evidence order');
    assert.equal(second.evidence_recovery.zero_call_ready >= 1, true);
  } finally {
    process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('109G — 6. One batch at a time: the lock refuses a live owner and takes over a stale one', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109g-lock-'));
  try {
    const lockPath = path.join(tmpDir, 'autonomous.lock');
    const first = acquireBatchLock(lockPath, { owner: 'run-a', now: Date.parse('2026-12-10T10:00:00Z') });
    assert.equal(first.acquired, true);

    const second = acquireBatchLock(lockPath, { owner: 'run-b', now: Date.parse('2026-12-10T10:05:00Z') });
    assert.equal(second.acquired, false);
    assert.equal(second.reason, 'LOCK_HELD_BY_ACTIVE_BATCH');
    assert.equal(second.held_by.owner, 'run-a');

    const stale = acquireBatchLock(lockPath, { owner: 'run-c', now: Date.parse('2026-12-10T20:00:00Z'), ttlMs: 6 * 3600_000 });
    assert.equal(stale.acquired, true);
    assert.equal(stale.reason, 'STALE_LOCK_TAKEN_OVER');
    assert.equal(readBatchLock(lockPath).owner, 'run-c');

    assert.equal(releaseBatchLock(lockPath, { owner: 'run-a' }), false, 'A non-owner cannot release the lock');
    assert.equal(releaseBatchLock(lockPath, { owner: 'run-c' }), true);
    assert.equal(isBatchLockStale(null), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('109G — 7. The runner stops on the target, waits for quota and reprioritises on zero yield', () => {
  const state = createAutonomousState({ combined_buyable: 6583 });

  assert.equal(decideBatchAction({ state, combined_buyable: 7500 }).reason, 'TARGET_REACHED');
  assert.equal(decideBatchAction({ state, combined_buyable: 6583, quota_remaining: 400, safety_margin: 500 }).action, 'WAIT_QUOTA');
  const wait = decideBatchAction({ state, quota_remaining: 0, safety_margin: 500, now: Date.parse('2026-12-10T10:00:00Z') });
  assert.equal(wait.resume_after, '2026-12-11T00:00:00.000Z', 'Resume is planned after the quota reset');
  assert.equal(decideBatchAction({ state, quota_remaining: 5000, safety_margin: 500 }).action, 'RUN');

  const zero = { ...state, zero_yield_streak: 3, reprioritizations: 0 };
  assert.equal(decideBatchAction({ state: zero, quota_remaining: 5000 }).action, 'REPRIORITIZE');
  const twice = { ...state, zero_yield_streak: 3, reprioritizations: 2 };
  assert.equal(decideBatchAction({ state: twice, quota_remaining: 5000 }).reason, 'STRUCTURAL_ZERO_YIELD_AFTER_REPRIORITIZATION');
  assert.equal(evaluateStructuralYield({ zero_yield_streak: 2 }).action, 'CONTINUE');
});

test('109G — 8. The loop resumes from state, writes the live status and releases the lock', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109g-loop-'));
  try {
    const statePath = path.join(tmpDir, 'autonomous_state.json');
    const lockPath = path.join(tmpDir, 'autonomous.lock');
    const statusPath = path.join(tmpDir, 'live_status.json');
    let batches = 0;

    const summary = await runAutonomousBatches({
      statePath,
      lockPath,
      statusPath,
      maxBatches: 5,
      safetyMargin: 500,
      quota: async () => ({ remaining: 5000, limit: 5000, safety_margin: 500 }),
      reconcile: async () => ({ counts: { combined_buyable_parts: 6583 } }),
      runBatch: async ({ batch_id }) => {
        batches += 1;
        return {
          batch_id,
          complete: false,
          stopped: null,
          run_metrics: {
            new_first_buy_links: batches === 1 ? 4 : 0,
            new_active_ebay_nl: batches === 1 ? 3 : 0,
            new_active_ebay_de: batches === 1 ? 1 : 0,
            total_browse_calls: 120,
            needs_evidence_activated: 2,
            shipping_recovered: 1,
            combined_buyable_after_run: 6583 + batches
          }
        };
      },
      reprioritize: async () => ({ routes: 0 }),
      logger: () => {}
    });

    assert.equal(summary.ran, 4, 'Four batches run before the zero-yield rule fires');
    assert.equal(summary.stopped, 'NO_NEW_ROUTES_AFTER_REPRIORITIZATION');
    assert.equal(fs.existsSync(lockPath), false, 'The lock is released');
    const state = loadAutonomousState(statePath);
    assert.equal(state.batches_completed, 4);
    assert.equal(state.totals.new_first_buy_links, 4);
    assert.equal(state.totals.new_active_ebay_nl, 3);
    assert.equal(state.totals.needs_evidence_activated, 8);
    assert.equal(state.reprioritizations, 1);

    const status = JSON.parse(fs.readFileSync(statusPath, 'utf8'));
    assert.equal(status.phase, '109G');
    assert.equal(status.new_activations.ebay_nl, 3);
    assert.equal(status.new_activations.unique_buyable_parts, 4);
    assert.equal(status.distance_to_target, 7500 - 6587);
    assert.equal(status.needs_evidence.resolved_total, 8);
    assert.ok(status.stop_reason);

    // A second process cannot start while the first holds the lock.
    const held = acquireBatchLock(lockPath, { owner: 'other' });
    assert.equal(held.acquired, true);
    const blocked = await runAutonomousBatches({
      statePath,
      lockPath,
      statusPath,
      maxBatches: 1,
      runBatch: async () => { throw new Error('must not run'); }
    });
    assert.equal(blocked.ran, 0);
    assert.equal(blocked.stopped, 'LOCK_HELD_BY_ACTIVE_BATCH');
    releaseBatchLock(lockPath, { owner: 'other' });

    // A credential block is not a zero-yield batch.
    const blockedStatePath = path.join(tmpDir, 'blocked_state.json');
    const blockedRun = await runAutonomousBatches({
      statePath: blockedStatePath,
      lockPath: path.join(tmpDir, 'blocked.lock'),
      statusPath: path.join(tmpDir, 'blocked_status.json'),
      maxBatches: 2,
      runBatch: async () => ({ status: 'BLOCKED_NO_LOCAL_CREDENTIALS', missing: ['EBAY_CLIENT_ID'] })
    });
    assert.equal(blockedRun.stopped, 'BLOCKED_NO_CREDENTIALS');
    assert.equal(loadAutonomousState(blockedStatePath).zero_yield_streak, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('109G — 8b. The runner waits for the quota reset instead of stopping', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109g-wait-'));
  try {
    const waits = [];
    let quotaCalls = 0;
    const summary = await runAutonomousBatches({
      statePath: path.join(tmpDir, 'state.json'),
      lockPath: path.join(tmpDir, 'lock'),
      statusPath: path.join(tmpDir, 'status.json'),
      maxBatches: 2,
      safetyMargin: 500,
      waitForQuota: true,
      maxWaitMs: 24 * 3600_000,
      maxQuotaWaits: 1,
      now: Date.parse('2026-12-10T10:00:00Z'),
      wait: async ms => { waits.push(ms); },
      quota: async () => {
        quotaCalls += 1;
        return quotaCalls === 1 ? { remaining: 100, limit: 5000 } : { remaining: 5000, limit: 5000 };
      },
      runBatch: async ({ batch_id }) => ({
        batch_id,
        run_metrics: { new_first_buy_links: 1, new_active_ebay_nl: 1, total_browse_calls: 50 }
      }),
      logger: () => {}
    });

    assert.equal(waits.length, 1, 'One wait for the reset');
    assert.equal(waits[0], 14 * 3600_000, 'The wait lasts until the next UTC midnight');
    assert.equal(summary.ran, 1, 'The batch runs after the reset');
    assert.equal(summary.stopped, null);
    const state = loadAutonomousState(path.join(tmpDir, 'state.json'));
    assert.equal(state.totals.new_first_buy_links, 1);
    assert.equal(state.resume.next_action, 'WAITING_FOR_QUOTA_RESET');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('109G — 9. build_109g_plan writes a valid plan that is disjoint from 109F', () => {
  const outDir = path.join(ROOT, 'output', 'phase109g');
  const planPath = path.join(outDir, 'sweep_plan_109g.json');
  const expansionPath = path.join(outDir, 'PHASE109G_EXPANSION.json');
  execFileSync(process.execPath, [SCRIPT, '--mode', 'build_109g_plan'], { cwd: ROOT, stdio: 'pipe' });

  assert.ok(fs.existsSync(planPath));
  assert.ok(fs.existsSync(expansionPath));
  const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  assert.equal(plan.phase, '109G');
  assert.equal(plan.validation.valid, true);
  assert.equal(plan.validation.invalid_pages, 0);
  assert.equal(plan.validation.gaps, 0);
  assert.equal(plan.validation.overlaps, 0);
  assert.equal(plan.validation.duplicates, 0);
  assert.ok(plan.total_sweeps > 0);
  assert.equal(plan.goal_unique_buyable_parts, PHASE109G_TARGET_UNIQUE_BUYABLE);

  const routedBefore = new Set();
  for (const marketplace of Object.keys(PHASE109F_SELLER_ROUTES)) {
    for (const spec of PHASE109F_SELLER_ROUTES[marketplace]) routedBefore.add(`${marketplace}|${spec.seller}`);
  }
  for (const marketplace of Object.keys(plan.route_inputs.seller_routes)) {
    for (const spec of plan.route_inputs.seller_routes[marketplace]) {
      assert.equal(routedBefore.has(`${marketplace}|${spec.seller}`), false, `${spec.seller} was already routed`);
    }
  }
  for (const task of plan.sweeps) {
    assert.equal(task.phase, '109G');
    assert.equal(validateBrowsePagination({ offset: task.offset, limit: task.limit }).valid, true);
  }

  const expansion = JSON.parse(fs.readFileSync(expansionPath, 'utf8'));
  assert.equal(expansion.phase, '109G');
  assert.ok(expansion.route_derivation.seller.selected.EBAY_NL > 0);
  assert.ok(expansion.render_shell_commands.some(cmd => cmd.includes('--mode autonomous')));
  assert.ok(expansion.render_shell_commands.some(cmd => cmd.includes('--mode status')));
});
