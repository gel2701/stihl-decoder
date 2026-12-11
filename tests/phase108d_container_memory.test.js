/**
 * tests/phase108d_container_memory.test.js
 *
 * Phase 108D — Container Memory Safety & Production Evidence Activation.
 *
 *   1. cgroup v2 / v1 / RSS-fallback readings, `max`, unlimited v1 values and
 *      OOM counters; a guard that reserves room for the production web server.
 *   2. A tight container stops the runner BEFORE the full store load (0
 *      Browse requests, every proven offer intact, checkpoint kept).
 *   3. A mid-batch container-memory stop keeps the proven offer, stops before
 *      the next API request and resumes ONLY the remaining parts.
 *   4. The global store lock (same store, different batch ids) prevents two
 *      runners from rewriting one persistent store; a stale lock is taken over.
 *   5. Checkpoints are atomic and the closing report counts the store without
 *      a second full reload (and never claims offers that were not persisted).
 *   6. Candidates with independent OEM evidence are processed first (order
 *      only; no evidence norm, cap or Two-Gate rule is relaxed).
 *   7. `--mode live_ebay` stops with CONTAINER_MEMORY_BUDGET before any OAuth
 *      request when the container is tight, and still fails closed without
 *      credentials when it is not.
 *   8. Amazon activation-first: absent Creators credentials block discovery
 *      only, never the permitted evidence-to-activation routes.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  ContainerMemoryGuard,
  MEMORY_GUARD_STATUS,
  CONTAINER_MEMORY_SOURCES,
  parseCgroupMemoryValue,
  parseCgroupEvents,
  readContainerMemory
} from '../src/affiliate/ContainerMemoryGuard.js';
import {
  acquireAffiliateStoreLock,
  STORE_LOCK_ERROR_CODE
} from '../src/affiliate/AffiliateStoreLock.js';
import {
  inspectAmazonActivationFirst,
  selectEvidenceBackedAmazonOffers,
  AMAZON_ACTIVATION_ROUTES
} from '../src/affiliate/AmazonActivationFirst.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayLiveRecoveryRunner } from '../src/affiliate/EbayLiveRecoveryRunner.js';
import { loadEbayOfferStore, saveEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CAMPAIGN_ID = '5339245312';

function withTempWorkspace(fn) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p108d-'));
  const prevEnv = {
    EBAY_ENABLED: process.env.EBAY_ENABLED,
    EBAY_CLIENT_ID: process.env.EBAY_CLIENT_ID,
    EBAY_CLIENT_SECRET: process.env.EBAY_CLIENT_SECRET,
    EBAY_EPN_CAMPAIGN_ID: process.env.EBAY_EPN_CAMPAIGN_ID
  };
  process.env.EBAY_ENABLED = 'true';
  process.env.EBAY_CLIENT_ID = 'test-client-id';
  process.env.EBAY_CLIENT_SECRET = 'test-client-secret';
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN_ID;
  return Promise.resolve()
    .then(() => fn(tmpDir))
    .finally(() => {
      for (const [key, value] of Object.entries(prevEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });
}

function makeMockResponse(status, body, headers = {}) {
  const headerMap = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: name => headerMap.get(String(name).toLowerCase()) ?? null },
    async json() { return body; }
  };
}

/**
 * Fixture Browse API: quota, getItem and search. `failOnGetItemAtCall` makes a
 * chosen getItem answer 429; everything else answers from the fixture.
 */
function createFixtureFetch({ rateRemaining = 4000, items = {}, searchResponses = {} } = {}) {
  const counts = { oauth: 0, rateLimit: 0, getItem: 0, search: 0, getItemIds: [] };
  const fetchFn = async rawUrl => {
    const url = String(rawUrl);
    if (url.includes('/oauth2/token')) {
      counts.oauth += 1;
      return makeMockResponse(200, { access_token: 'mock-token', expires_in: 7200 });
    }
    if (url.includes('/developer/analytics/v1_beta/rate_limit')) {
      counts.rateLimit += 1;
      return makeMockResponse(200, {
        rateLimits: [{
          apiName: 'Browse',
          resources: [{
            name: 'buy.browse',
            rates: [{
              count: 5000 - rateRemaining,
              limit: 5000,
              remaining: rateRemaining,
              reset: '2026-12-06T08:00:00.000Z',
              timeWindow: 86400
            }]
          }]
        }]
      });
    }
    if (url.includes('/buy/browse/v1/item/')) {
      counts.getItem += 1;
      const itemId = decodeURIComponent(url.split('/buy/browse/v1/item/')[1].split('?')[0]);
      counts.getItemIds.push(itemId);
      const fixture = items[itemId];
      if (!fixture) return makeMockResponse(404, { errors: [{ errorId: 11001, message: 'Item not found' }] });
      return makeMockResponse(200, fixture);
    }
    if (url.includes('/buy/browse/v1/item_summary/search')) {
      counts.search += 1;
      const query = new URL(url).searchParams.get('q') || '';
      return makeMockResponse(200, searchResponses[query] || { itemSummaries: [] });
    }
    return makeMockResponse(404, { errors: [{ message: 'Unexpected URL in fixture' }] });
  };
  return { fetchFn, counts };
}

function containerReader(sequence) {
  let index = 0;
  return () => {
    const reading = sequence[Math.min(index, sequence.length - 1)];
    index += 1;
    return reading;
  };
}

const cgroupReading = (usageMb, limitMb = 512) => ({
  source: CONTAINER_MEMORY_SOURCES.CGROUP_V2,
  limit_mb: limitMb,
  usage_mb: usageMb,
  oom: 0,
  oom_kill: 0
});

const OK_MEMORY = cgroupReading(300);

function makeItem(itemId, mpn, marketplace, options = {}) {
  const host = marketplace === 'EBAY_NL' ? 'ebay.nl' : 'ebay.de';
  return {
    itemId,
    title: `Original STIHL ${mpn.slice(0, 4)} ${mpn.slice(4, 7)} ${mpn.slice(7)}`,
    mpn: `${mpn.slice(0, 4)} ${mpn.slice(4, 7)} ${mpn.slice(7)}`,
    shippingOptions: [{ shipToLocations: [{ country: 'NL' }] }],
    price: { value: '12.50', currency: 'EUR' },
    ...(options.counterfeit ? { manufacturer: 'Not STIHL' } : {}),
    itemAffiliateWebUrl: `https://www.${host}/itm/${itemId.split('|')[1]}?campid=${CAMPAIGN_ID}`
  };
}

function makeRunner({ storePath, evidencePath, shippingPath, outDir, batchId, fetchFn, memorySequence = [OK_MEMORY] }) {
  const client = new EbayBrowseApiClient({
    fetchFn,
    sleepFn: async () => {},
    epnCampaignId: CAMPAIGN_ID
  });
  return new EbayLiveRecoveryRunner({
    apiClient: client,
    storePath,
    evidencePath,
    shippingEvidencePath: shippingPath,
    outDir,
    batchId,
    batchDelayMs: 0,
    sleepFn: async () => {},
    readContainerMemory: containerReader(memorySequence),
    memoryReserveMb: 64,
    minAvailableMemoryMb: 96
  });
}

test('Phase 108D — 1. Reads the real container limit/usage (cgroup v2, v1 and RSS fallback) and reserves web-server headroom', () => {
  assert.deepStrictEqual(parseCgroupMemoryValue('max'), { unlimited: true, mb: null });
  assert.deepStrictEqual(parseCgroupMemoryValue(String(512 * 1048576)), { unlimited: false, mb: 512 });
  assert.deepStrictEqual(parseCgroupMemoryValue('9223372036854771712'), { unlimited: true, mb: null });
  assert.deepStrictEqual(parseCgroupEvents('low 0\nhigh 0\nmax 4\noom 1\noom_kill 2\noom_group_kill 0'), {
    low: 0, high: 0, max: 4, oom: 1, oom_kill: 2, oom_group_kill: 0
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p108d-cgroup-'));
  try {
    const v2Dir = path.join(tmpDir, 'v2');
    const v1Dir = path.join(tmpDir, 'v1');
    fs.mkdirSync(v2Dir, { recursive: true });
    fs.writeFileSync(path.join(v2Dir, 'memory.max'), `${512 * 1048576}\n`);
    fs.writeFileSync(path.join(v2Dir, 'memory.current'), `${470 * 1048576}\n`);
    fs.writeFileSync(path.join(v2Dir, 'memory.events'), 'low 0\nhigh 0\nmax 2\noom 1\noom_kill 1\n');

    const v2 = readContainerMemory({ paths: { v2Dir, v1Dir } });
    assert.strictEqual(v2.source, CONTAINER_MEMORY_SOURCES.CGROUP_V2);
    assert.strictEqual(v2.limit_mb, 512);
    assert.strictEqual(v2.usage_mb, 470);
    assert.strictEqual(v2.oom_kill, 1);

    const tight = new ContainerMemoryGuard({
      readContainer: containerReader([{ ...v2 }]),
      rssMb: () => 120
    });
    const tightReading = tight.check('BEFORE_API_REQUEST');
    assert.strictEqual(tightReading.ok, false);
    assert.strictEqual(tightReading.status, MEMORY_GUARD_STATUS.CONTAINER_MEMORY_BUDGET);
    assert.strictEqual(tightReading.available_mb, 512 - 470 - 64);

    const roomy = new ContainerMemoryGuard({
      readContainer: containerReader([cgroupReading(300)]),
      rssMb: () => 120
    });
    assert.strictEqual(roomy.check('BEFORE_API_REQUEST').ok, true);

    fs.mkdirSync(v1Dir, { recursive: true });
    fs.writeFileSync(path.join(v1Dir, 'memory.limit_in_bytes'), `${512 * 1048576}\n`);
    fs.writeFileSync(path.join(v1Dir, 'memory.usage_in_bytes'), `${350 * 1048576}\n`);
    fs.writeFileSync(path.join(v1Dir, 'memory.oom_control'), 'oom_kill_disable 0\nunder_oom 0\noom_kill 3\n');
    const v1 = readContainerMemory({ paths: { v2Dir: path.join(tmpDir, 'none'), v1Dir } });
    assert.strictEqual(v1.source, CONTAINER_MEMORY_SOURCES.CGROUP_V1);
    assert.strictEqual(v1.limit_mb, 512);
    assert.strictEqual(v1.usage_mb, 350);
    assert.strictEqual(v1.oom_kill, 3);

    // No cgroup at all: keep the 400 MiB process budget as fallback signal.
    const fallback = new ContainerMemoryGuard({
      readContainer: () => ({ source: CONTAINER_MEMORY_SOURCES.PROCESS_RSS, limit_mb: null, usage_mb: null }),
      rssMb: () => 420
    });
    const fallbackReading = fallback.check('BEFORE_API_REQUEST');
    assert.strictEqual(fallbackReading.source, CONTAINER_MEMORY_SOURCES.PROCESS_RSS);
    assert.strictEqual(fallbackReading.ok, false);
    assert.strictEqual(fallback.peak.process_rss_mb, 420);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 108D — 2. Tight container stops BEFORE the full store load: 0 API calls, offers intact, checkpoint kept', async () => {
  await withTempWorkspace(async tmpDir => {
    const storePath = path.join(tmpDir, 'ebay_offers.json');
    const evidencePath = path.join(tmpDir, 'ebay_evidence_registry.json');
    const shippingPath = path.join(tmpDir, 'ebay_shipping_evidence.json');
    const outDir = path.join(tmpDir, 'out');

    saveEbayOfferStore(storePath, [{
      part_number: '11231602001',
      item_id: 'v1|999999999001|0',
      marketplace: 'EBAY_NL',
      decision: 'ACCEPT',
      status: 'ACTIVE',
      match_type: 'EXACT_MPN',
      title: 'Bestaande STIHL 1123 160 2001',
      mpn: '11231602001',
      ships_to_nl: true,
      shipping_status: 'SHIPS_TO_NL_CONFIRMED',
      affiliate_url: `https://www.ebay.nl/itm/999999999001?campid=${CAMPAIGN_ID}`,
    }], { campaignId: CAMPAIGN_ID });

    const { fetchFn, counts } = createFixtureFetch({
      items: { 'v1|310000000001|0': makeItem('v1|310000000001|0', '00001212301', 'EBAY_DE') }
    });
    const runner = makeRunner({
      storePath, evidencePath, shippingPath, outDir, batchId: 'tight_container',
      fetchFn, memorySequence: [cgroupReading(470)]
    });

    const report = await runner.run({
      batch_id: 'tight_container',
      parts: [{ part_number: '00001212301', part_name: 'Halter', candidate_item_ids: [{ item_id: 'v1|310000000001|0', marketplace: 'EBAY_DE' }] }]
    });

    assert.strictEqual(report.stopped, MEMORY_GUARD_STATUS.CONTAINER_MEMORY_BUDGET);
    assert.strictEqual(report.exit_code, 4);
    assert.strictEqual(report.complete, false);
    assert.strictEqual(counts.oauth, 0, 'No OAuth request under a tight container');
    assert.strictEqual(counts.rateLimit, 0, 'No quota request under a tight container');
    assert.strictEqual(counts.getItem, 0);
    assert.strictEqual(report.memory.publication, 'MEMORY_SAFE_FORECAST');
    assert.strictEqual(report.store.after_source, 'MEMORY_SAFE_FORECAST_UNAVAILABLE');
    assert.strictEqual(report.store.active_after, null, 'Store is not loaded when the guard blocks it');
    assert.strictEqual(report.memory_stop.status, MEMORY_GUARD_STATUS.CONTAINER_MEMORY_BUDGET);
    assert.strictEqual(report.memory_stop.stage, 'BEFORE_REGISTRY_LOAD');

    const progress = JSON.parse(fs.readFileSync(path.join(outDir, 'batches', 'tight_container_progress.json'), 'utf8'));
    assert.deepStrictEqual(progress.processed_parts, []);
    assert.deepStrictEqual(progress.accepted_offers, []);
    assert.strictEqual(loadEbayOfferStore(storePath).offers.filter(o => o.status === 'ACTIVE').length, 1);
    assert.strictEqual(fs.existsSync(`${storePath}.lock`), false, 'Store lock must be released after a controlled stop');
  });
});

test('Phase 108D — 3. Mid-batch container stop keeps the proven offer and resumes ONLY the remaining parts', async () => {
  await withTempWorkspace(async tmpDir => {
    const storePath = path.join(tmpDir, 'ebay_offers.json');
    const evidencePath = path.join(tmpDir, 'ebay_evidence_registry.json');
    const shippingPath = path.join(tmpDir, 'ebay_shipping_evidence.json');
    const outDir = path.join(tmpDir, 'out');
    const items = {
      'v1|320000000001|0': makeItem('v1|320000000001|0', '00001212301', 'EBAY_DE'),
      'v1|320000000002|0': makeItem('v1|320000000002|0', '00004304801', 'EBAY_NL')
    };
    const batch = {
      batch_id: 'memory_resume',
      parts: [
        { part_number: '00001212301', part_name: 'Halter', candidate_item_ids: [{ item_id: 'v1|320000000001|0', marketplace: 'EBAY_DE' }] },
        { part_number: '00004304801', part_name: 'Plug', candidate_item_ids: [{ item_id: 'v1|320000000002|0', marketplace: 'EBAY_NL' }] }
      ]
    };

    const run1Fx = createFixtureFetch({ items });
    const run1 = makeRunner({
      storePath, evidencePath, shippingPath, outDir, batchId: 'memory_resume',
      fetchFn: run1Fx.fetchFn,
      // registry load -> quota -> part1 (part check + item check) -> part2 check
      memorySequence: [OK_MEMORY, OK_MEMORY, OK_MEMORY, OK_MEMORY, cgroupReading(500)]
    });
    const res1 = await run1.run(batch);
    assert.strictEqual(res1.stopped, MEMORY_GUARD_STATUS.CONTAINER_MEMORY_BUDGET);
    assert.strictEqual(res1.exit_code, 4);
    assert.strictEqual(res1.metrics.new_active_offers, 1);
    assert.strictEqual(res1.metrics.remaining_parts, 1);
    assert.strictEqual(run1Fx.counts.getItem, 1, 'Second part must not spend an API request');
    assert.strictEqual(res1.memory_stop.stage, 'BEFORE_API_REQUEST');
    assert.strictEqual(loadEbayOfferStore(storePath).offers.filter(o => o.status === 'ACTIVE').length, 1);

    const progress = JSON.parse(fs.readFileSync(path.join(outDir, 'batches', 'memory_resume_progress.json'), 'utf8'));
    assert.deepStrictEqual(progress.processed_parts, ['00001212301']);
    assert.strictEqual(progress.accepted_offers.length, 1);

    const run2Fx = createFixtureFetch({ items });
    const run2 = makeRunner({
      storePath, evidencePath, shippingPath, outDir, batchId: 'memory_resume',
      fetchFn: run2Fx.fetchFn
    });
    const res2 = await run2.run(batch);
    assert.strictEqual(res2.complete, true);
    assert.strictEqual(res2.stopped, null);
    assert.deepStrictEqual(run2Fx.counts.getItemIds, ['v1|320000000002|0']);
    assert.strictEqual(res2.metrics.new_active_offers, 2);
    assert.strictEqual(res2.store.after_source, 'INCREMENTAL_STORE_FORECAST');
    assert.strictEqual(res2.store.active_after, 2);
    const actualActive = loadEbayOfferStore(storePath).offers.filter(o => o.status === 'ACTIVE').length;
    assert.strictEqual(res2.store.active_after, actualActive, 'Forecast must equal the actual store');
    assert.strictEqual(actualActive, 2);
  });
});

test('Phase 108D — 3b. A memory stop inside the item loop leaves the interrupted part unprocessed', async () => {
  await withTempWorkspace(async tmpDir => {
    const storePath = path.join(tmpDir, 'ebay_offers.json');
    const evidencePath = path.join(tmpDir, 'ebay_evidence_registry.json');
    const shippingPath = path.join(tmpDir, 'ebay_shipping_evidence.json');
    const outDir = path.join(tmpDir, 'out');
    const firstItem = 'v1|320000000011|0';
    const secondItem = 'v1|320000000012|0';
    const items = {
      [firstItem]: makeItem(firstItem, '00001212301', 'EBAY_DE'),
      [secondItem]: makeItem(secondItem, '00001212301', 'EBAY_DE')
    };
    const batch = {
      batch_id: 'memory_item_stop',
      parts: [{
        part_number: '00001212301',
        part_name: 'Halter',
        candidate_item_ids: [
          { item_id: firstItem, marketplace: 'EBAY_DE' },
          { item_id: secondItem, marketplace: 'EBAY_DE' }
        ]
      }]
    };

    const run1Fx = createFixtureFetch({ items });
    const run1 = makeRunner({
      storePath, evidencePath, shippingPath, outDir, batchId: 'memory_item_stop',
      fetchFn: run1Fx.fetchFn,
      // registry load -> quota -> part check -> first candidate item check
      memorySequence: [OK_MEMORY, OK_MEMORY, OK_MEMORY, cgroupReading(500)]
    });
    const res1 = await run1.run(batch);
    assert.strictEqual(res1.stopped, MEMORY_GUARD_STATUS.CONTAINER_MEMORY_BUDGET);
    assert.strictEqual(res1.exit_code, 4);
    assert.strictEqual(run1Fx.counts.getItem, 0, 'The interrupted item never spends an API request');

    const progress = JSON.parse(fs.readFileSync(path.join(outDir, 'batches', 'memory_item_stop_progress.json'), 'utf8'));
    assert.deepStrictEqual(progress.processed_parts, [], 'The interrupted part must not be marked processed');
    assert.strictEqual(progress.accepted_offers.length, 0);

    const run2Fx = createFixtureFetch({ items });
    const run2 = makeRunner({
      storePath, evidencePath, shippingPath, outDir, batchId: 'memory_item_stop',
      fetchFn: run2Fx.fetchFn
    });
    const res2 = await run2.run(batch);
    assert.strictEqual(res2.complete, true);
    assert.deepStrictEqual(run2Fx.counts.getItemIds, [firstItem], 'The resume re-examines the interrupted item');
  });
});

test('Phase 108D — 4. One global atomic store lock blocks any other batch; a stale lock is taken over', async () => {
  await withTempWorkspace(async tmpDir => {
    const storePath = path.join(tmpDir, 'ebay_offers.json');
    const evidencePath = path.join(tmpDir, 'ebay_evidence_registry.json');
    const shippingPath = path.join(tmpDir, 'ebay_shipping_evidence.json');
    const outDir = path.join(tmpDir, 'out');
    const batch = { batch_id: 'lock_a', parts: [] };

    const outer = acquireAffiliateStoreLock({ storePath, kind: 'TEST_OUTER', batchId: 'batch_outer' });
    assert.strictEqual(outer.acquired, true);

    const blockedFx = createFixtureFetch({});
    const blockedRunner = makeRunner({
      storePath, evidencePath, shippingPath, outDir, batchId: 'lock_b', fetchFn: blockedFx.fetchFn
    });
    await assert.rejects(
      () => blockedRunner.run({ ...batch, batch_id: 'lock_b' }),
      error => error.code === STORE_LOCK_ERROR_CODE && error.exitCode === 5
    );
    assert.strictEqual(blockedFx.counts.getItem, 0);
    assert.strictEqual(fs.existsSync(`${storePath}.lock`), true, 'Foreign lock must not be removed');

    outer.release();
    assert.strictEqual(fs.existsSync(`${storePath}.lock`), false);

    // Stale lock of a stopped runner (dead pid) is taken over.
    fs.writeFileSync(`${storePath}.lock`, JSON.stringify({ pid: 999999999, kind: 'TEST_DEAD', store_path: storePath }));
    const retry = acquireAffiliateStoreLock({ storePath, kind: 'TEST_RETRY' });
    assert.strictEqual(retry.acquired, true);
    retry.release();

    // An empty/unreadable holder of a fresh lock is NOT stale: a live runner
    // may still be publishing it, so the acquire fails closed.
    fs.writeFileSync(`${storePath}.lock`, '');
    assert.throws(
      () => acquireAffiliateStoreLock({ storePath, kind: 'TEST_EMPTY' }),
      error => error.code === STORE_LOCK_ERROR_CODE
    );
    assert.strictEqual(fs.existsSync(`${storePath}.lock`), true, 'A fresh unreadable lock must not be removed');

    // Only an old, unreadable lock (no live writer can still own it) is taken over.
    fs.writeFileSync(`${storePath}.lock`, 'garbage');
    const old = new Date(Date.now() - 60000);
    fs.utimesSync(`${storePath}.lock`, old, old);
    const garbageTakeover = acquireAffiliateStoreLock({ storePath, kind: 'TEST_GARBAGE' });
    assert.strictEqual(garbageTakeover.acquired, true);
    garbageTakeover.release();

    // Different batches, same store: the second one is refused while the first runs.
    const first = acquireAffiliateStoreLock({ storePath, kind: 'TEST_BATCH_1', batchId: 'q1' });
    assert.throws(
      () => acquireAffiliateStoreLock({ storePath, kind: 'TEST_BATCH_2', batchId: 'q2' }),
      error => error.code === STORE_LOCK_ERROR_CODE
    );
    first.release();
  });
});

test('Phase 108D — 5. Evidence-backed candidates are processed first (order only, no rule relaxed)', async () => {
  await withTempWorkspace(async tmpDir => {
    const storePath = path.join(tmpDir, 'ebay_offers.json');
    const evidencePath = path.join(tmpDir, 'ebay_evidence_registry.json');
    const shippingPath = path.join(tmpDir, 'ebay_shipping_evidence.json');
    const outDir = path.join(tmpDir, 'out');
    const { fetchFn } = createFixtureFetch({});
    const runner = makeRunner({
      storePath, evidencePath, shippingPath, outDir, batchId: 'evidence_order', fetchFn
    });

    const report = await runner.run({
      batch_id: 'evidence_order',
      parts: [
        { part_number: '00001212301', part_name: 'Geen bewijs', candidate_item_ids: [] },
        { part_number: '00004304801', part_name: 'GTIN bewijs', candidate_item_ids: [], independent_evidence: { validated_gtins: ['0795711048011'] } },
        { part_number: '11211201612', part_name: 'GHS bewijs', candidate_item_ids: [], independent_evidence: { ghs_source_url: 'https://www.gardenhirespares.co.uk/x.html' } }
      ]
    });

    assert.strictEqual(report.metrics.evidence_priority_parts, 2);
    const progress = JSON.parse(fs.readFileSync(path.join(outDir, 'batches', 'evidence_order_progress.json'), 'utf8'));
    assert.deepStrictEqual(progress.processed_parts, ['00004304801', '11211201612', '00001212301']);
  });
});

test('Phase 108D — 6. `--mode live_ebay` stops on container memory before OAuth, and still fails closed without credentials', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p108d-cli-'));
  try {
    const cgroupDir = path.join(tmpDir, 'cgroup');
    fs.mkdirSync(cgroupDir, { recursive: true });
    fs.writeFileSync(path.join(cgroupDir, 'memory.max'), `${512 * 1048576}\n`);
    fs.writeFileSync(path.join(cgroupDir, 'memory.current'), `${500 * 1048576}\n`);
    fs.writeFileSync(path.join(cgroupDir, 'memory.events'), 'oom 0\noom_kill 0\n');

    const baseEnv = { ...process.env };
    delete baseEnv.EBAY_CLIENT_ID;
    delete baseEnv.EBAY_CLIENT_SECRET;
    delete baseEnv.EBAY_EPN_CAMPAIGN_ID;

    let tightStatus = 0;
    let tightStderr = '';
    try {
      execFileSync(process.execPath, [
        'scripts/phase108_ebay_recovery_run.mjs',
        '--mode', 'live_ebay',
        '--input', 'output/phase108/batches/ebay_ne_146_render.json'
      ], {
        cwd: ROOT,
        env: { ...baseEnv, CONTAINER_MEMORY_CGROUP_DIR: cgroupDir },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (error) {
      tightStatus = error.status;
      tightStderr = error.stderr || '';
    }
    assert.strictEqual(tightStatus, 4);
    const tightJson = JSON.parse(tightStderr.match(/\{[\s\S]*\}/)[0]);
    assert.strictEqual(tightJson.status, MEMORY_GUARD_STATUS.CONTAINER_MEMORY_BUDGET);
    assert.strictEqual(tightJson.stage, 'BEFORE_API_REQUEST');
    assert.strictEqual(tightJson.browse_calls, 0);
    assert.strictEqual(tightJson.memory.container_limit_mb, 512);
    assert.strictEqual(tightJson.memory.container_usage_mb, 500);

    fs.writeFileSync(path.join(cgroupDir, 'memory.current'), `${300 * 1048576}\n`);
    let openStatus = 0;
    let openStderr = '';
    try {
      execFileSync(process.execPath, [
        'scripts/phase108_ebay_recovery_run.mjs',
        '--mode', 'live_ebay',
        '--input', 'output/phase108/batches/ebay_ne_146_render.json'
      ], {
        cwd: ROOT,
        env: { ...baseEnv, CONTAINER_MEMORY_CGROUP_DIR: cgroupDir },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (error) {
      openStatus = error.status;
      openStderr = error.stderr || '';
    }
    assert.strictEqual(openStatus, 2, 'Without credentials the CLI still fails closed (exit 2)');
    const openJson = JSON.parse(openStderr.match(/\{[\s\S]*\}/)[0]);
    assert.strictEqual(openJson.status, 'BLOCKED_NO_LOCAL_CREDENTIALS');
    assert.strictEqual(openJson.browse_calls, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 108D — 7. Amazon activation-first: missing Creators credentials block discovery only', () => {
  const withoutCreators = inspectAmazonActivationFirst({});
  assert.strictEqual(withoutCreators.discovery.ready, false);
  assert.strictEqual(withoutCreators.discovery.status, 'AMAZON_CREATORS_CREDENTIALS_MISSING');
  assert.deepStrictEqual(withoutCreators.discovery.blocked_routes, [
    AMAZON_ACTIVATION_ROUTES.LIVE_DISCOVERY,
    AMAZON_ACTIVATION_ROUTES.LIVE_ASIN_VERIFICATION
  ]);
  assert.strictEqual(withoutCreators.activation.allowed, true);
  assert.deepStrictEqual(withoutCreators.activation.allowed_routes, [
    AMAZON_ACTIVATION_ROUTES.VERIFIED_REGISTRY_EVIDENCE,
    AMAZON_ACTIVATION_ROUTES.BULK_ENGINE_2_CACHED_EVIDENCE
  ]);
  assert.deepStrictEqual(withoutCreators.activation.marketplaces, ['amazon.nl', 'amazon.de']);
  assert.strictEqual(withoutCreators.activation.two_gate_unchanged, true);
  assert.strictEqual(withoutCreators.activation.caps_unchanged, true);
  assert.strictEqual(withoutCreators.activation.evidence_norms_unchanged, true);

  const withCreators = inspectAmazonActivationFirst({
    AMAZON_CREATORS_CLIENT_ID: 'client',
    AMAZON_CREATORS_CLIENT_SECRET: 'secret'
  });
  assert.strictEqual(withCreators.discovery.ready, true);
  assert.deepStrictEqual(withCreators.discovery.blocked_routes, []);

  const operatorDisabled = inspectAmazonActivationFirst({}, { evidenceActivationEnabled: false });
  assert.strictEqual(operatorDisabled.activation.allowed, false);
  assert.strictEqual(operatorDisabled.discovery.ready, false);

  const evidence = selectEvidenceBackedAmazonOffers({
    offers: [
      { part_number: '00007025000', status: 'ACTIVE', marketplace: 'amazon.nl', affiliate_url: 'https://www.amazon.nl/affiliate/B000000000?tag=x-21' },
      { part_number: '00008825900', status: 'SUSPENDED', marketplace: 'amazon.de', affiliate_url: 'https://www.amazon.de/affiliate/B000000001?tag=x-21' },
      { part_number: '00000000000', status: 'ACTIVE', marketplace: 'amazon.nl' }
    ]
  });
  assert.deepStrictEqual(evidence.map(offer => offer.part_number), ['00007025000']);
});
