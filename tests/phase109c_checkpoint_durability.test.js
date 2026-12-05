/**
 * tests/phase109c_checkpoint_durability.test.js
 *
 * Phase 109C — Render OOM & checkpoint consistency contracts.
 *
 *   1. A store write interrupted mid-file (simulated fs failure) leaves the
 *      previous valid store untouched, removes its temporary file and never
 *      exposes a half-written JSON document.
 *   2. A failed durable store write blocks the checkpoint: the part is not
 *      marked done and the checkpoint does not list an offer that is not on
 *      disk. A resume repeats the part and persists it exactly once.
 *   3. On restart every accepted checkpoint offer that is missing from the
 *      persistent store is re-verified through the existing evidence and safety
 *      checks; proven offers are restored, unproven ones stay NEEDS_EVIDENCE and
 *      their part is reopened. Running recovery twice is a no-op.
 *   4. The container-wide memory guard stops before the instance limit, counting
 *      the whole cgroup instead of only this Node process.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  ebayOfferKey,
  loadEbayStoreSummary,
  saveEbayOfferStoreStreaming
} from '../src/affiliate/EbayOfferStore.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import {
  EbayHighYieldDiscoveryEngine
} from '../src/affiliate/EbayHighYieldDiscoveryEngine.js';
import { evaluateInstanceMemory, readContainerMemory } from '../src/affiliate/InstanceMemoryGuard.js';

const CAMPAIGN = '5339245312';
const mb = value => value * 1048576;

function makeOffer(partNumber, itemId, marketplace = 'EBAY_NL') {
  const domain = marketplace === 'EBAY_DE' ? 'www.ebay.de' : 'www.ebay.nl';
  return {
    part_number: partNumber,
    item_id: itemId,
    marketplace,
    marketplaceId: marketplace,
    decision: 'ACCEPT',
    status: 'ACTIVE',
    match_type: 'EXACT_MPN',
    title: `Original STIHL ${partNumber} Ersatzteil`,
    mpn: partNumber,
    brand: 'STIHL',
    seller_name: 'durability_seller',
    affiliate_url: `https://${domain}/itm/${String(itemId).split('|')[1] || itemId}?campid=${CAMPAIGN}`,
    item_price: 19.95,
    currency: 'EUR',
    ships_to_nl: true,
    shipping_status: 'SHIPS_TO_NL_CONFIRMED',
    shipping_cost_nl: 4.95
  };
}

function makeIndex(parts) {
  const byPart = new Map();
  const byLookupMpn = new Map();
  for (const pn of parts) {
    byPart.set(pn, {
      part_number: pn,
      part_name: 'Stihl Filter',
      category: 'overig',
      models: [],
      validated_gtins: [],
      verified_replacements: [],
      in_142_needs_evidence: false,
      blocked_item_ids: new Set()
    });
    byLookupMpn.set(pn, new Set([pn]));
  }
  return {
    stats: { indexed_targets: byPart.size },
    combinedParts: new Set(),
    ebayParts: new Set(),
    byPart,
    byLookupMpn
  };
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

test('Phase 109C — 1. an interrupted store write keeps the previous valid store', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109c-atomic-'));
  const prevCampaign = process.env.EBAY_EPN_CAMPAIGN_ID;
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
  try {
    const storePath = path.join(tmpDir, 'ebay_offers.json');
    const base = [
      makeOffer('11411605502', 'v1|700000001|0'),
      makeOffer('11414421600', 'v1|700000002|0'),
      makeOffer('11417906100', 'v1|700000003|0', 'EBAY_DE')
    ];
    saveEbayOfferStoreStreaming(storePath, base, { campaignId: CAMPAIGN });
    const beforeBytes = fs.readFileSync(storePath, 'utf8');

    const originalWriteSync = fs.writeSync;
    let writes = 0;
    fs.writeSync = function patchedWriteSync(...args) {
      writes += 1;
      if (writes >= 1) throw new Error('simulated power loss during store write');
      return originalWriteSync.apply(fs, args);
    };
    try {
      assert.throws(
        () => saveEbayOfferStoreStreaming(storePath, [makeOffer('11451626600', 'v1|700000004|0')], { campaignId: CAMPAIGN }),
        /simulated power loss/
      );
    } finally {
      fs.writeSync = originalWriteSync;
    }

    assert.equal(fs.readFileSync(storePath, 'utf8'), beforeBytes, 'Interrupted write must not modify the store');
    assert.equal(loadEbayStoreSummary(storePath).active, 3);
    const leftovers = fs.readdirSync(tmpDir).filter(name => name.includes('.tmp'));
    assert.deepEqual(leftovers, [], 'An interrupted write must clean up its temporary file');

    // A normal write afterwards still succeeds and stays valid JSON.
    saveEbayOfferStoreStreaming(storePath, [makeOffer('11451626600', 'v1|700000004|0')], { campaignId: CAMPAIGN });
    assert.equal(loadEbayStoreSummary(storePath).active, 4);
  } finally {
    if (prevCampaign === undefined) delete process.env.EBAY_EPN_CAMPAIGN_ID;
    else process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 109C — 2. checkpoint never advances past a failed durable store write', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109c-gate-'));
  const prevCampaign = process.env.EBAY_EPN_CAMPAIGN_ID;
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
  try {
    const storePath = path.join(tmpDir, 'ebay_offers.json');
    const pn = '11411605502';
    saveEbayOfferStoreStreaming(storePath, [makeOffer('11499999999', 'v1|710000000|0')], { campaignId: CAMPAIGN });

    const index = makeIndex([pn]);
    const fakeClient = {
      preflight: () => ({ ready: true }),
      epnCampaignId: CAMPAIGN,
      getRateLimitQuota: async () => ({ status: 'OK', blocked: false, search_quota: { remaining: 4000 } }),
      searchSweep: async ({ marketplace }) => ({
        success: true,
        summaries: [{
          item_id: 'v1|710000001|0',
          marketplace,
          title: `Original STIHL ${pn} Ersatzteil`,
          mpn: pn,
          brand: 'STIHL',
          seller_name: 'durability_seller',
          affiliate_url: `https://${marketplace === 'EBAY_DE' ? 'www.ebay.de' : 'www.ebay.nl'}/itm/710000001?campid=${CAMPAIGN}`,
          item_price: 21.5,
          currency: 'EUR',
          shippingOptions: [{ shipToLocations: ['NL'], shippingCost: { value: 4.95, currency: 'EUR' } }],
          shipping_evidence: { browse_delivery: { confirmed: true, country: 'NL' } }
        }]
      }),
      getItem: async () => ({ success: false, status: 404 })
    };
    const batchId = 'batch4_durability_gate';
    const batchDoc = { batch_id: batchId, parts: [{ part_number: pn, gsc_priority_model: true }] };
    const inputPath = path.join(tmpDir, 'batch.json');
    fs.writeFileSync(inputPath, JSON.stringify(batchDoc));

    const makeRunner = () => new EbayHighYieldDiscoveryEngine({
      apiClient: fakeClient,
      storePath,
      evidencePath: path.join(tmpDir, 'evidence.json'),
      shippingEvidencePath: path.join(tmpDir, 'shipping.json'),
      outDir: tmpDir,
      batchId,
      skipQuotaCheck: true,
      batchDelayMs: 0,
      memoryBudgetMb: 4096,
      maxExtraRssMb: 4096,
      logger: () => {}
    });

    // Block the store's temporary file path: the write itself fails, like a
    // process interruption at the exact moment the batch is persisted.
    const blockedTmp = `${storePath}.${process.pid}.tmp`;
    fs.mkdirSync(blockedTmp);
    await assert.rejects(
      makeRunner().run({ index, directParts: batchDoc.parts, runSweeps: false }),
      /EISDIR|illegal operation|directory/i
    );
    fs.rmdirSync(blockedTmp);

    const progressFile = path.join(tmpDir, 'batches', `${batchId}_progress.json`);
    const afterFailure = readJson(progressFile);
    assert.equal(afterFailure.accepted_offers.length, 0, 'Checkpoint must not claim an offer that failed to persist');
    assert.deepEqual(afterFailure.done_direct_parts, [], 'Part must stay open after a failed store write');
    assert.equal(loadEbayStoreSummary(storePath).active, 1, 'Store must keep its previous ACTIVE offers only');

    // Resume in a fresh process (fresh index), exactly like Render after an OOM.
    const resumed = await makeRunner().run({ index: makeIndex([pn]), directParts: batchDoc.parts, runSweeps: false });
    assert.equal(resumed.complete, true);
    const afterResume = readJson(progressFile);
    assert.equal(afterResume.accepted_offers.length, 1);
    assert.deepEqual(afterResume.done_direct_parts, [pn]);
    const storeAfter = loadEbayStoreSummary(storePath);
    assert.equal(storeAfter.active, 2);
    const acceptedKey = ebayOfferKey('v1|710000001|0', 'EBAY_NL', pn);
    assert.equal(storeAfter.activeKeys.has(acceptedKey), true, 'Checkpoint offer must exist in the store');

    // A second resume is a no-op and never duplicates the offer.
    const repeated = await makeRunner().run({ index: makeIndex([pn]), directParts: batchDoc.parts, runSweeps: false });
    assert.equal(repeated.complete, true);
    assert.equal(loadEbayStoreSummary(storePath).active, 2);
    assert.equal(readJson(progressFile).accepted_offers.length, 1);
  } finally {
    if (prevCampaign === undefined) delete process.env.EBAY_EPN_CAMPAIGN_ID;
    else process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 109C — 3. restart recovery restores missing offers and keeps unproven ones as NEEDS_EVIDENCE', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109c-recover-'));
  const prevCampaign = process.env.EBAY_EPN_CAMPAIGN_ID;
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
  try {
    const storePath = path.join(tmpDir, 'ebay_offers.json');
    saveEbayOfferStoreStreaming(storePath, [makeOffer('11111111111', 'v1|720000000|0')], { campaignId: CAMPAIGN });

    const recoverable = '11411605502';
    const unproven = '11414421600';
    const index = makeIndex([recoverable, unproven]);

    const evidencePath = path.join(tmpDir, 'evidence.json');
    const registry = new EbayEvidenceRegistry({ path: evidencePath });
    registry.record('v1|720000001|0', {
      item_id: 'v1|720000001|0',
      marketplace: 'EBAY_NL',
      title: `Original STIHL ${recoverable} Filter`,
      mpn: recoverable,
      brand: 'STIHL',
      price: 17.5,
      currency: 'EUR',
      seller: 'recovery_seller',
      affiliate_url: `https://www.ebay.nl/itm/720000001?campid=${CAMPAIGN}`,
      shippingOptions: [{ shipToLocations: ['NL'], shippingCost: { value: 3.95, currency: 'EUR' } }],
      fetched_at: new Date().toISOString()
    });
    registry.save(evidencePath);

    const batchId = 'phase109_batch_04_200';
    const batchDir = path.join(tmpDir, 'batches');
    fs.mkdirSync(batchDir, { recursive: true });
    const progressFile = path.join(batchDir, `${batchId}_progress.json`);
    fs.writeFileSync(progressFile, JSON.stringify({
      batch_id: batchId,
      done_sweeps: {},
      done_direct_parts: [recoverable, unproven],
      accepted_offers: [
        {
          part_number: recoverable,
          marketplace: 'EBAY_NL',
          item_id: 'v1|720000001|0',
          seller_name: 'recovery_seller',
          category: 'overig',
          title: `Original STIHL ${recoverable} Filter`,
          affiliate_url: `https://www.ebay.nl/itm/720000001?campid=${CAMPAIGN}`,
          is_first_ever_purchase_link: true,
          route: 'DIRECT_GSC_PRIORITY'
        },
        {
          part_number: unproven,
          marketplace: 'EBAY_NL',
          item_id: 'v1|720000002|0',
          seller_name: 'no_evidence_seller',
          category: 'overig',
          title: `Original STIHL ${unproven} Filter`,
          affiliate_url: `https://www.ebay.nl/itm/720000002?campid=${CAMPAIGN}`,
          is_first_ever_purchase_link: true,
          route: 'DIRECT_GSC_PRIORITY'
        }
      ],
      needs_evidence_candidates: [],
      seller_stats: {},
      category_stats: {},
      route_yields: {},
      api_calls: { quota_check: 0, sweep_searches: 0, direct_searches: 0, get_item: 0, get_item_reused: 0 }
    }, null, 2));

    let getItemCalls = 0;
    const fakeClient = {
      preflight: () => ({ ready: true }),
      epnCampaignId: CAMPAIGN,
      getRateLimitQuota: async () => ({ status: 'OK', blocked: false, search_quota: { remaining: 4000 } }),
      searchSweep: async () => { throw new Error('Recovery must never start a new search'); },
      getItem: async (itemId, { marketplace }) => {
        getItemCalls += 1;
        // The unproven listing has no NL shipping option, so it can never be ACTIVE.
        return {
          success: true,
          item: {
            item_id: itemId,
            marketplace,
            title: `STIHL ${unproven}`,
            mpn: unproven,
            brand: 'STIHL',
            seller: 'no_evidence_seller',
            affiliate_url: `https://www.ebay.nl/itm/720000002?campid=${CAMPAIGN}`,
            price: 12,
            currency: 'EUR'
          }
        };
      }
    };

    const runner = new EbayHighYieldDiscoveryEngine({
      apiClient: fakeClient,
      storePath,
      evidencePath,
      shippingEvidencePath: path.join(tmpDir, 'shipping.json'),
      outDir: tmpDir,
      batchId,
      skipQuotaCheck: true,
      batchDelayMs: 0,
      memoryBudgetMb: 4096,
      maxExtraRssMb: 4096,
      memoryLimitMb: 4096,
      logger: () => {}
    });

    const result = await runner.run({
      index,
      sweepTasks: [],
      directParts: [],
      runSweeps: false,
      recoveryOnly: true
    });

    assert.equal(result.recovery.recovered, 1);
    assert.equal(result.recovery.needs_evidence, 1);
    assert.equal(getItemCalls, 1, 'The registry evidence must be reused without a new API call');
    assert.equal(result.store.active_after, 2, 'Recovered offer must be written to the persistent store');

    const afterRecovery = readJson(progressFile);
    assert.equal(afterRecovery.accepted_offers.length, 1, 'Checkpoint may only list the durable offer');
    assert.equal(afterRecovery.accepted_offers[0].part_number, recoverable);
    assert.ok(afterRecovery.needs_evidence_candidates.some(n => n.part_number === unproven && n.source === 'CHECKPOINT_STORE_MISMATCH'));
    assert.deepEqual(afterRecovery.done_direct_parts, [recoverable], 'Unproven part must be reopened, never left as done');
    assert.equal(afterRecovery.pending_recovery_offers.length, 0);
    assert.equal(
      loadEbayStoreSummary(storePath).activeKeys.has(ebayOfferKey('v1|720000001|0', 'EBAY_NL', recoverable)),
      true
    );

    // Idempotent: a second recovery adds nothing and keeps the checkpoint stable.
    const again = await runner.run({
      index,
      sweepTasks: [],
      directParts: [],
      runSweeps: false,
      recoveryOnly: true
    });
    assert.equal(again.recovery.recovered, 0);
    assert.equal(again.recovery.needs_evidence, 0);
    assert.equal(again.store.active_after, 2);
    assert.equal(readJson(progressFile).accepted_offers.length, 1);
  } finally {
    if (prevCampaign === undefined) delete process.env.EBAY_EPN_CAMPAIGN_ID;
    else process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 109C — 4. container-wide memory guard stops before the instance limit', () => {
  const files = {
    '/sys/fs/cgroup/memory.current': String(mb(430)),
    '/sys/fs/cgroup/memory.max': String(mb(512))
  };
  const readFile = file => files[file] ?? null;

  assert.equal(readContainerMemory({ readFile }).source, 'CGROUP_V2');
  const stop = evaluateInstanceMemory({
    rssBytes: mb(120),
    startupRssBytes: mb(80),
    limitMb: 512,
    headroomMb: 96,
    memoryBudgetMb: 4096,
    maxExtraRssMb: 4096,
    readFile
  });
  assert.equal(stop.stop, true, '430 MiB container usage must stop a 512 MiB instance with 96 MiB headroom');
  assert.equal(stop.reason, 'CONTAINER_MEMORY_HEADROOM_REACHED');
  assert.equal(stop.stop_at_mb, 416);
  assert.equal(stop.instance_used_mb, 430);

  const room = evaluateInstanceMemory({
    rssBytes: mb(120),
    startupRssBytes: mb(80),
    limitMb: 512,
    headroomMb: 96,
    memoryBudgetMb: 4096,
    maxExtraRssMb: 4096,
    readFile: file => (file === '/sys/fs/cgroup/memory.current' ? String(mb(300)) : (file === '/sys/fs/cgroup/memory.max' ? String(mb(512)) : null))
  });
  assert.equal(room.stop, false);
  assert.equal(room.reason, null);

  const unlimited = evaluateInstanceMemory({
    rssBytes: mb(120),
    startupRssBytes: mb(80),
    limitMb: null,
    headroomMb: 96,
    memoryBudgetMb: 4096,
    maxExtraRssMb: 4096,
    readFile: file => (file === '/sys/fs/cgroup/memory.current' ? String(mb(300)) : (file === '/sys/fs/cgroup/memory.max' ? 'max' : null))
  });
  assert.equal(unlimited.stop, false, 'An unlimited cgroup must not stop the run');
  assert.equal(unlimited.instance_limit_mb, null);

  const processBudget = evaluateInstanceMemory({
    rssBytes: mb(250),
    startupRssBytes: mb(100),
    limitMb: 512,
    headroomMb: 96,
    memoryBudgetMb: 220,
    maxExtraRssMb: 1000,
    readFile: () => null
  });
  assert.equal(processBudget.stop, true);
  assert.equal(processBudget.reason, 'MEMORY_BUDGET');

  const v1 = readContainerMemory({
    readFile: file => {
      if (file === '/sys/fs/cgroup/memory/memory.usage_in_bytes') return String(mb(100));
      if (file === '/sys/fs/cgroup/memory/memory.limit_in_bytes') return String(mb(512));
      return null;
    }
  });
  assert.equal(v1.source, 'CGROUP_V1');
  assert.equal(v1.used_bytes, mb(100));
  assert.equal(v1.limit_bytes, mb(512));
});

test('Phase 109C — 5. evidence registry saves stream a valid, reloadable document', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109c-evidence-'));
  try {
    const evidencePath = path.join(tmpDir, 'evidence.json');
    const registry = new EbayEvidenceRegistry({ path: evidencePath });
    registry.record('v1|730000001|0', { item_id: 'v1|730000001|0', title: 'A', mpn: '11411605502', fetched_at: new Date().toISOString() });
    registry.record('v1|730000002|0', { item_id: 'v1|730000002|0', title: 'B', mpn: '11414421600', fetched_at: new Date().toISOString() });
    registry.save(evidencePath);

    const doc = readJson(evidencePath);
    assert.equal(doc.item_count, 2);
    assert.equal(Object.keys(doc.items).length, 2);

    const reloaded = new EbayEvidenceRegistry({ path: evidencePath });
    assert.equal(reloaded.get('v1|730000001|0')?.mpn, '11411605502');
    assert.equal(reloaded.get('v1|730000002|0')?.mpn, '11414421600');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 109C — 6. recordPromotions only accepts an offer after the durable store write', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109c-single-route-'));
  const prevCampaign = process.env.EBAY_EPN_CAMPAIGN_ID;
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
  try {
    const storePath = path.join(tmpDir, 'ebay_offers.json');
    const pn = '11411605502';
    saveEbayOfferStoreStreaming(storePath, [makeOffer('11111111111', 'v1|740000000|0')], { campaignId: CAMPAIGN });

    const runner = new EbayHighYieldDiscoveryEngine({
      apiClient: { preflight: () => ({ ready: true }), epnCampaignId: CAMPAIGN },
      storePath,
      evidencePath: path.join(tmpDir, 'evidence.json'),
      shippingEvidencePath: path.join(tmpDir, 'shipping.json'),
      outDir: tmpDir,
      batchId: 'single_route',
      skipQuotaCheck: true,
      logger: () => {}
    });
    const progress = {
      accepted_offers: [],
      seller_stats: {},
      category_stats: {},
      route_yields: {}
    };
    const promotion = {
      offer: { ...makeOffer(pn, 'v1|740000001|0') },
      isFirstEver: true,
      category: 'overig',
      seller: 'durability_seller',
      routeKey: 'DIRECT_GSC_PRIORITY'
    };

    // A failed write must leave the offer uncounted, even with a forced flush.
    const blockedTmp = `${storePath}.${process.pid}.tmp`;
    fs.mkdirSync(blockedTmp);
    assert.throws(
      () => runner.recordPromotions([promotion], progress, CAMPAIGN, [], true),
      /EISDIR|illegal operation|directory/i
    );
    fs.rmdirSync(blockedTmp);
    assert.equal(progress.accepted_offers.length, 0, 'Rejected store write must not count as accepted');
    assert.equal(progress.seller_stats.durability_seller, undefined);
    assert.equal(loadEbayStoreSummary(storePath).active, 1);

    // The same promotion succeeds once the store is writable again.
    runner.recordPromotions([promotion], progress, CAMPAIGN, [], true);
    assert.equal(progress.accepted_offers.length, 1);
    const summary = loadEbayStoreSummary(storePath);
    assert.equal(summary.active, 2);
    assert.equal(summary.activeKeys.has(ebayOfferKey('v1|740000001|0', 'EBAY_NL', pn)), true);
  } finally {
    if (prevCampaign === undefined) delete process.env.EBAY_EPN_CAMPAIGN_ID;
    else process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 109C — 7. a part reopened by recovery is actually processed again in the same run', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109c-reopen-'));
  const prevCampaign = process.env.EBAY_EPN_CAMPAIGN_ID;
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
  try {
    const storePath = path.join(tmpDir, 'ebay_offers.json');
    saveEbayOfferStoreStreaming(storePath, [makeOffer('11111111111', 'v1|750000000|0')], { campaignId: CAMPAIGN });
    const pn = '11414421600';
    const index = makeIndex([pn]);

    const batchId = 'phase109_batch_04_reopen';
    const batchDir = path.join(tmpDir, 'batches');
    fs.mkdirSync(batchDir, { recursive: true });
    const progressFile = path.join(batchDir, `${batchId}_progress.json`);
    fs.writeFileSync(progressFile, JSON.stringify({
      batch_id: batchId,
      done_sweeps: {},
      done_direct_parts: [pn],
      accepted_offers: [{
        part_number: pn,
        marketplace: 'EBAY_NL',
        item_id: 'v1|750000001|0',
        seller_name: 'old_seller',
        category: 'overig',
        title: `STIHL ${pn}`,
        affiliate_url: `https://www.ebay.nl/itm/750000001?campid=${CAMPAIGN}`,
        is_first_ever_purchase_link: true,
        route: 'DIRECT_GSC_PRIORITY'
      }],
      needs_evidence_candidates: [],
      seller_stats: { old_seller: 1 },
      category_stats: { overig: 1 },
      route_yields: {},
      api_calls: { quota_check: 0, sweep_searches: 0, direct_searches: 0, get_item: 0, get_item_reused: 0 }
    }, null, 2));

    let searches = 0;
    const fakeClient = {
      preflight: () => ({ ready: true }),
      epnCampaignId: CAMPAIGN,
      getRateLimitQuota: async () => ({ status: 'OK', blocked: false, search_quota: { remaining: 4000 } }),
      getItem: async (itemId, { marketplace }) => ({
        success: true,
        item: {
          item_id: itemId,
          marketplace,
          title: `STIHL ${pn}`,
          mpn: pn,
          brand: 'STIHL',
          seller: 'old_seller',
          affiliate_url: `https://www.ebay.nl/itm/750000001?campid=${CAMPAIGN}`,
          price: 11,
          currency: 'EUR'
          // No NL shipping evidence: recovery must reopen the part.
        }
      }),
      searchSweep: async ({ marketplace }) => {
        searches += 1;
        if (marketplace !== 'EBAY_NL') return { success: true, summaries: [] };
        return {
          success: true,
          summaries: [{
            item_id: 'v1|750000002|0',
            marketplace,
            title: `Original STIHL ${pn} Filter`,
            mpn: pn,
            brand: 'STIHL',
            seller_name: 'fresh_seller',
            affiliate_url: `https://${marketplace === 'EBAY_DE' ? 'www.ebay.de' : 'www.ebay.nl'}/itm/750000002?campid=${CAMPAIGN}`,
            item_price: 22,
            currency: 'EUR',
            shippingOptions: [{ shipToLocations: ['NL'], shippingCost: { value: 4.95, currency: 'EUR' } }],
            shipping_evidence: { browse_delivery: { confirmed: true, country: 'NL' } }
          }]
        };
      }
    };

    const result = await new EbayHighYieldDiscoveryEngine({
      apiClient: fakeClient,
      storePath,
      evidencePath: path.join(tmpDir, 'evidence.json'),
      shippingEvidencePath: path.join(tmpDir, 'shipping.json'),
      outDir: tmpDir,
      batchId,
      skipQuotaCheck: true,
      batchDelayMs: 0,
      memoryBudgetMb: 4096,
      maxExtraRssMb: 4096,
      memoryLimitMb: 4096,
      logger: () => {}
    }).run({
      index,
      sweepTasks: [],
      directParts: [{ part_number: pn, gsc_priority_model: true }],
      runSweeps: false
    });

    assert.equal(searches, 2, 'Reopened part must not be skipped by a stale doneDirectSet (both marketplaces)');
    assert.equal(result.recovery.needs_evidence, 1);
    assert.equal(result.recovery.reopened_parts.includes(pn), true);
    assert.equal(result.complete, true);
    const after = readJson(progressFile);
    assert.deepEqual(after.done_direct_parts, [pn]);
    assert.equal(after.accepted_offers.length, 1);
    assert.equal(after.accepted_offers[0].item_id, 'v1|750000002|0');
    const summary = loadEbayStoreSummary(storePath);
    assert.equal(summary.active, 2);
    assert.equal(summary.activeKeys.has(ebayOfferKey('v1|750000002|0', 'EBAY_NL', pn)), true);
    assert.equal(summary.activeKeys.has(ebayOfferKey('v1|750000001|0', 'EBAY_NL', pn)), false);
  } finally {
    if (prevCampaign === undefined) delete process.env.EBAY_EPN_CAMPAIGN_ID;
    else process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 109C — 8. a deferred recovery candidate is never counted as ACTIVE and can be retried', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109c-deferred-'));
  const prevCampaign = process.env.EBAY_EPN_CAMPAIGN_ID;
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
  try {
    const storePath = path.join(tmpDir, 'ebay_offers.json');
    saveEbayOfferStoreStreaming(storePath, [makeOffer('11111111111', 'v1|760000000|0')], { campaignId: CAMPAIGN });
    const pn = '11417906100';
    const index = makeIndex([pn]);

    const batchId = 'phase109_batch_04_deferred';
    const batchDir = path.join(tmpDir, 'batches');
    fs.mkdirSync(batchDir, { recursive: true });
    const progressFile = path.join(batchDir, `${batchId}_progress.json`);
    const checkpoint = {
      batch_id: batchId,
      done_sweeps: {},
      done_direct_parts: [pn],
      accepted_offers: [{
        part_number: pn,
        marketplace: 'EBAY_NL',
        item_id: 'v1|760000001|0',
        seller_name: 'deferred_seller',
        category: 'overig',
        title: `STIHL ${pn}`,
        affiliate_url: `https://www.ebay.nl/itm/760000001?campid=${CAMPAIGN}`,
        is_first_ever_purchase_link: true,
        route: 'DIRECT_GSC_PRIORITY'
      }],
      needs_evidence_candidates: [],
      seller_stats: { deferred_seller: 1 },
      category_stats: { overig: 1 },
      route_yields: {},
      api_calls: { quota_check: 0, sweep_searches: 0, direct_searches: 0, get_item: 0, get_item_reused: 0 }
    };
    fs.writeFileSync(progressFile, JSON.stringify(checkpoint, null, 2));

    const validDetail = (itemId, marketplace) => ({
      success: true,
      item: {
        item_id: itemId,
        marketplace,
        title: `Original STIHL ${pn} Filter`,
        mpn: pn,
        brand: 'STIHL',
        seller: 'deferred_seller',
        affiliate_url: `https://www.ebay.nl/itm/760000001?campid=${CAMPAIGN}`,
        price: 15,
        currency: 'EUR',
        shippingOptions: [{ shipToLocations: ['NL'], shippingCost: { value: 4.5, currency: 'EUR' } }]
      }
    });
    const makeRunner = maxApiCallsThisRun => new EbayHighYieldDiscoveryEngine({
      apiClient: {
        preflight: () => ({ ready: true }),
        epnCampaignId: CAMPAIGN,
        getRateLimitQuota: async () => ({ status: 'OK', blocked: false, search_quota: { remaining: 4000 } }),
        getItem: async (itemId, { marketplace }) => validDetail(itemId, marketplace),
        searchSweep: async () => { throw new Error('deferred recovery must not search'); }
      },
      storePath,
      evidencePath: path.join(tmpDir, 'evidence.json'),
      shippingEvidencePath: path.join(tmpDir, 'shipping.json'),
      outDir: tmpDir,
      batchId,
      skipQuotaCheck: true,
      batchDelayMs: 0,
      maxApiCallsThisRun,
      memoryBudgetMb: 4096,
      maxExtraRssMb: 4096,
      memoryLimitMb: 4096,
      logger: () => {}
    });

    // Quota/API budget exhausted: candidate must stay out of the ACTIVE counts.
    const deferred = await makeRunner(0).run({
      index,
      sweepTasks: [],
      directParts: [],
      runSweeps: false,
      recoveryOnly: true
    });
    assert.equal(deferred.recovery.deferred, 1);
    assert.equal(deferred.recovery.recovered, 0);
    assert.equal(deferred.metrics.new_active_offers, 0);
    assert.equal(deferred.metrics.new_active_ebay_nl, 0);
    assert.equal(deferred.store.active_after, 1, 'Deferred candidate must not be written as ACTIVE');
    const afterDefer = readJson(progressFile);
    assert.equal(afterDefer.accepted_offers.length, 0, 'Deferred candidate may not stay in accepted_offers');
    assert.equal(afterDefer.pending_recovery_offers.length, 1);
    assert.equal(afterDefer.pending_recovery_offers[0].deferred_reason, 'CALL_BUDGET_REACHED');
    assert.deepEqual(afterDefer.seller_stats, {});
    assert.deepEqual(afterDefer.done_direct_parts, [pn], 'Deferred retry keeps the part finished');

    // Next run: the retry list is picked up and the offer becomes durable.
    const retried = await makeRunner(Infinity).run({
      index,
      sweepTasks: [],
      directParts: [],
      runSweeps: false,
      recoveryOnly: true
    });
    assert.equal(retried.recovery.recovered, 1);
    assert.equal(retried.recovery.deferred, 0);
    assert.equal(retried.store.active_after, 2);
    const afterRetry = readJson(progressFile);
    assert.equal(afterRetry.accepted_offers.length, 1);
    assert.equal(afterRetry.pending_recovery_offers.length, 0);
    assert.equal(afterRetry.seller_stats.deferred_seller, 1);
  } finally {
    if (prevCampaign === undefined) delete process.env.EBAY_EPN_CAMPAIGN_ID;
    else process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
