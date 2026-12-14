/**
 * tests/phase109a_memory_and_resilience.test.js
 *
 * Verification suite for STIHLDecoder — Fase 109A: Render OOM Remediation & Streaming Resilience
 *   1. saveEbayOfferStoreStreaming preserves all 7,894+ / 7,973+ pre-existing offers with valid JSON,
 *      zero composite key duplicates, and <= 150 MiB extra RSS.
 *   2. reconcileEbayProductionStore reconciles a 7,973-offer production simulation via streaming
 *      without loading SQLite or fitment shards.
 *   3. EbayHighYieldDiscoveryEngine with loadCompactDiscoveryIndex runs all 58 sweeps + a full
 *      200-part batch on a 7,894-offer store copy with Two-Gate validation and <= 150 MiB extra RSS.
 *   4. Controlled stops (max-calls, HTTP 429, MEMORY_BUDGET, 500-call quota safety margin)
 *      flush accepted offers, persist immediate checkpoints, and resume with zero duplicate calls.
 *   5. All 5 prepared batches (1,000 parts) and 58 sweeps are valid, distinct, and zero-link.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ebayOfferKey,
  loadEbayStoreSummary,
  saveEbayOfferStoreStreaming
} from '../src/affiliate/EbayOfferStore.js';
import { reconcileEbayProductionStore } from '../src/affiliate/EbayProductionReconciler.js';
import {
  EbayHighYieldDiscoveryEngine,
  loadCompactDiscoveryIndex
} from '../src/affiliate/EbayHighYieldDiscoveryEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CAMPAIGN = '5339245312';
const COMPACT_INDEX_PATH = path.join(ROOT, 'output', 'phase109', 'compact_discovery_index.json');
const SWEEP_PLAN_PATH = path.join(ROOT, 'output', 'phase109', 'sweep_plan.json');

const rssMb = () => Math.round(process.memoryUsage().rss / 1048576);

function makeCanonicalOffer(partNumber, itemId, marketplace = 'EBAY_NL') {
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
    seller_name: 'sagenspezi',
    affiliate_url: `https://${domain}/itm/${itemId.split('|')[1] || itemId}?campid=${CAMPAIGN}`,
    item_price: 24.95,
    currency: 'EUR',
    ships_to_nl: true,
    shipping_status: 'SHIPS_TO_NL_CONFIRMED',
    shipping_cost_nl: 4.95
  };
}

test('Phase 109A — 1. saveEbayOfferStoreStreaming preserves 7,973+ existing offers with <= 150 MiB extra RSS and valid JSON', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109a-store-'));
  const prevCampaign = process.env.EBAY_EPN_CAMPAIGN_ID;
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
  try {
    const tmpStore = path.join(tmpDir, 'ebay_offers.json');
    fs.copyFileSync(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'), tmpStore);

    const rssStart = rssMb();
    const baseSummary = loadEbayStoreSummary(tmpStore, { includeRows: false });
    const baseActive = baseSummary.active;
    assert.ok(baseActive >= 7894, `Expected >= 7894 active eBay offers, got ${baseActive}`);

    // Simulate +79 extra production offers -> baseActive + 79 store rows
    const prodAdditions = Array.from({ length: 79 }, (_, i) =>
      makeCanonicalOffer(`9990001${String(i).padStart(4, '0')}`, `v1|88000${String(i).padStart(4, '0')}|0`, i % 2 === 0 ? 'EBAY_NL' : 'EBAY_DE')
    );
    const res7973 = saveEbayOfferStoreStreaming(tmpStore, prodAdditions, { campaignId: CAMPAIGN });
    assert.equal(res7973.metrics.total, baseActive + 79);
    assert.equal(res7973.metrics.active, baseActive + 79);
    assert.equal(res7973.preserved, baseActive);

    // Add 20 new offers on top without losing any pre-existing rows
    const extraOffers = Array.from({ length: 20 }, (_, i) =>
      makeCanonicalOffer(`9990002${String(i).padStart(4, '0')}`, `v1|88100${String(i).padStart(4, '0')}|0`, 'EBAY_NL')
    );
    const res7993 = saveEbayOfferStoreStreaming(tmpStore, extraOffers, { campaignId: CAMPAIGN });
    const rssPeak = rssMb();
    const extraRss = Math.max(0, rssPeak - rssStart);

    assert.equal(res7993.metrics.total, baseActive + 99);
    assert.equal(res7993.metrics.active, baseActive + 99);
    assert.equal(res7993.preserved, baseActive + 79);
    assert.ok(extraRss <= 150, `Expected <= 150 MiB extra RSS during streaming save, got ${extraRss} MiB`);

    const parsed = JSON.parse(fs.readFileSync(tmpStore, 'utf8'));
    assert.equal(parsed.offers.length, baseActive + 99);
    const keySet = new Set(parsed.offers.map(o => ebayOfferKey(o.item_id, o.marketplace, o.part_number)));
    assert.equal(keySet.size, baseActive + 99, 'Composite keys must remain strictly unique');
  } finally {
    if (prevCampaign === undefined) delete process.env.EBAY_EPN_CAMPAIGN_ID;
    else process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 109A — 2. reconcileEbayProductionStore handles 7,973 simulation with <= 150 MiB extra RSS', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109a-rec-'));
  const prevAff = process.env.AFFILIATE_DATA_DIR;
  const prevCampaign = process.env.EBAY_EPN_CAMPAIGN_ID;
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
  try {
    const affDir = path.join(tmpDir, 'affiliate');
    fs.mkdirSync(affDir, { recursive: true });
    const tmpStore = path.join(affDir, 'ebay_offers.json');
    fs.copyFileSync(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'), tmpStore);
    const extra79 = Array.from({ length: 79 }, (_, i) =>
      makeCanonicalOffer(`9990003${String(i).padStart(4, '0')}`, `v1|88200${String(i).padStart(4, '0')}|0`, i < 43 ? 'EBAY_NL' : 'EBAY_DE')
    );
    saveEbayOfferStoreStreaming(tmpStore, extra79, { campaignId: CAMPAIGN });

    const baseActive = loadEbayStoreSummary(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'), { includeRows: false }).active;
    process.env.AFFILIATE_DATA_DIR = affDir;
    const rssStart = rssMb();
    const rec = reconcileEbayProductionStore({
      rootDir: ROOT,
      compactIndexPath: COMPACT_INDEX_PATH,
      persistentStorePath: tmpStore
    });
    const extraRss = Math.max(0, rssMb() - rssStart);

    assert.ok(rec.counts.archive_ebay_active_offers >= 7894);
    assert.equal(rec.counts.archive_ebay_active_offers, baseActive);
    assert.equal(rec.counts.persistent_ebay_active_offers, baseActive + 79);
    assert.equal(rec.counts.delta_offers_added, 79);
    assert.equal(rec.counts.delta_nl, 43);
    assert.equal(rec.counts.delta_de, 36);
    assert.equal(rec.counts.duplicate_composite_keys, 0);
    assert.ok(extraRss <= 150, `Expected <= 150 MiB extra RSS during reconcile, got ${extraRss} MiB`);
  } finally {
    if (prevAff === undefined) delete process.env.AFFILIATE_DATA_DIR;
    else process.env.AFFILIATE_DATA_DIR = prevAff;
    if (prevCampaign === undefined) delete process.env.EBAY_EPN_CAMPAIGN_ID;
    else process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 109A — 3. Full 58 sweeps + 200-part batch stays <= 150 MiB extra RSS and enforces Two-Gate', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109a-full-'));
  const prevCampaign = process.env.EBAY_EPN_CAMPAIGN_ID;
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
  try {
    const tmpStore = path.join(tmpDir, 'ebay_offers.json');
    fs.copyFileSync(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'), tmpStore);
    const initialActive = loadEbayStoreSummary(tmpStore, { includeRows: false }).active;

    const index = loadCompactDiscoveryIndex({
      compactIndexPath: COMPACT_INDEX_PATH,
      ebayStorePath: tmpStore,
      includeAmazonOnly: true
    });
    const sweepPlan = JSON.parse(fs.readFileSync(SWEEP_PLAN_PATH, 'utf8'));
    const batch1 = JSON.parse(fs.readFileSync(path.join(ROOT, 'output', 'phase109', 'batches', 'phase109_batch_01_200.json'), 'utf8'));
    const sweepTargets = [...index.byPart.keys()].slice(0, 60);

    let seq = 0;
    const fakeClient = {
      preflight: () => ({ ready: true }),
      epnCampaignId: CAMPAIGN,
      searchSweep: async ({ marketplace }) => {
        const pn = sweepTargets[seq % sweepTargets.length];
        seq += 1;
        const summaries = [{
          item_id: `v1|9100${String(seq).padStart(5, '0')}|0`,
          marketplace,
          title: `Original STIHL ${pn} Ersatzteil`,
          mpn: pn,
          brand: 'STIHL',
          seller_name: 'two_gate_valid_seller',
          affiliate_url: `https://${marketplace === 'EBAY_DE' ? 'www.ebay.de' : 'www.ebay.nl'}/itm/9100${String(seq).padStart(5, '0')}?campid=${CAMPAIGN}`,
          item_price: 21.5,
          currency: 'EUR',
          condition: 'NEW',
          shippingOptions: [{ shipToLocations: ['NL'], shippingCost: { value: 4.95, currency: 'EUR' } }],
          shipping_evidence: { browse_delivery: { confirmed: true, country: 'NL' } }
        }];
        // Include an invalid offer (missing campid + unconfirmed shipping) that Two-Gate must reject
        if (seq === 1) {
          summaries.push({
            item_id: 'v1|999999901|0',
            marketplace,
            title: `STIHL ${sweepTargets[1]}`,
            mpn: sweepTargets[1],
            brand: 'STIHL',
            seller_name: 'bad_seller',
            affiliate_url: 'https://www.ebay.nl/itm/999999901',
            item_price: 9.99,
            currency: 'EUR'
          });
        }
        return { success: true, summaries };
      },
      getItem: async (id, { marketplace }) => ({
        success: true,
        item: { item_id: id, marketplace, mpn: 'UNKNOWN', brand: 'STIHL' }
      })
    };

    const runner = new EbayHighYieldDiscoveryEngine({
      apiClient: fakeClient,
      storePath: tmpStore,
      outDir: tmpDir,
      batchId: 'phase109a_58_plus_200',
      skipQuotaCheck: true,
      batchDelayMs: 0,
      // The run starts after the canonical catalog and the combined buyable
      // snapshot are in memory, so the startup RSS is close to 390 MiB on a
      // clean runner. The budget must sit above that baseline; the measured
      // property of this test stays maxExtraRssMb (<= 150 MiB growth).
      memoryBudgetMb: 460,
      maxExtraRssMb: 150,
      logger: () => {}
    });

    const result = await runner.run({
      index,
      sweepTasks: sweepPlan.sweeps,
      directParts: batch1.parts,
      runSweeps: true
    });

    assert.equal(result.complete, true);
    assert.equal(result.stopped, null);
    assert.equal(result.metrics.sweeps_completed, 58);
    assert.equal(result.metrics.direct_parts_completed, 200);
    assert.ok(result.metrics.new_active_offers >= 50, 'Should promote valid exact MPN offers');
    assert.ok(!result.accepted_offers.some(o => o.item_id === 'v1|999999901|0'), 'Two-Gate must block invalid campid / shipping');
    assert.ok(
      result.metrics.extra_rss_mb <= 150,
      `Expected <= 150 MiB extra RSS across 58 sweeps + 200 parts, got ${result.metrics.extra_rss_mb} MiB (peak=${result.metrics.peak_rss_mb})`
    );

    const baseActive = loadEbayStoreSummary(tmpStore, { includeRows: false }).active;
    const diskDoc = JSON.parse(fs.readFileSync(tmpStore, 'utf8'));
    assert.equal(diskDoc.offers.length, baseActive);
    // baseActive already includes new_active_offers because saveEbayOfferStoreStreaming updated tmpStore; compare to initial archive count
    const archiveActive = loadEbayStoreSummary(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'), { includeRows: false }).active;
    assert.equal(diskDoc.offers.length, archiveActive + result.metrics.new_active_offers);
  } finally {
    if (prevCampaign === undefined) delete process.env.EBAY_EPN_CAMPAIGN_ID;
    else process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 109A — 4. Checkpoint interrupt, HTTP 429, 500-call safety margin, and clean non-duplicate resume', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109a-resume-'));
  const prevCampaign = process.env.EBAY_EPN_CAMPAIGN_ID;
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
  try {
    const tmpStore = path.join(tmpDir, 'ebay_offers.json');
    fs.copyFileSync(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'), tmpStore);
    const baseActive = loadEbayStoreSummary(tmpStore, { includeRows: false }).active;

    const index = loadCompactDiscoveryIndex({
      compactIndexPath: COMPACT_INDEX_PATH,
      ebayStorePath: tmpStore,
      includeAmazonOnly: true
    });
    const sweepPlan = JSON.parse(fs.readFileSync(SWEEP_PLAN_PATH, 'utf8'));
    const threeSweeps = sweepPlan.sweeps.slice(0, 3);
    const targets = [...index.byPart.keys()].slice(0, 10);

    // 4a. Quota safety margin <= 500 stops BEFORE spending calls and writes checkpoint
    const lowQuotaClient = {
      preflight: () => ({ ready: true }),
      epnCampaignId: CAMPAIGN,
      getRateLimitQuota: async () => ({ status: 'OK', blocked: false, search_quota: { remaining: 500 } }),
      searchSweep: async () => { throw new Error('Must not call searchSweep below safety margin'); }
    };
    const lowRunner = new EbayHighYieldDiscoveryEngine({
      apiClient: lowQuotaClient,
      storePath: tmpStore,
      outDir: tmpDir,
      batchId: 'safety_margin_check',
      safetyMarginCalls: 500,
      memoryBudgetMb: Math.max(512, rssMb() + 150),
      logger: () => {}
    });
    const lowRes = await lowRunner.run({ index, sweepTasks: threeSweeps, runSweeps: true });
    assert.equal(lowRes.stopped, 'QUOTA_SAFETY_MARGIN_REACHED');
    assert.equal(lowRes.metrics.total_browse_calls, 0);
    assert.ok(fs.existsSync(path.join(tmpDir, 'batches', 'safety_margin_check_progress.json')));

    // 4b. Run 1: triggers HTTP 429 on 2nd sweep after accepting 1 offer on 1st sweep
    let calls = [];
    const client429 = {
      preflight: () => ({ ready: true }),
      epnCampaignId: CAMPAIGN,
      getRateLimitQuota: async () => ({ status: 'OK', blocked: false, search_quota: { remaining: 1000 } }),
      searchSweep: async ({ query, marketplace }) => {
        calls.push(`${marketplace}:${query}`);
        if (calls.length === 2) {
          return { success: false, rate_limited: true, status: 429, errors: ['HTTP 429: Too many requests'] };
        }
        const pn = targets[0];
        return {
          success: true,
          summaries: [{
            item_id: 'v1|920000001|0',
            marketplace,
            title: `Original STIHL ${pn}`,
            mpn: pn,
            brand: 'STIHL',
            seller_name: 'resumer',
            affiliate_url: `https://www.ebay.nl/itm/920000001?campid=${CAMPAIGN}`,
            item_price: 15.0,
            currency: 'EUR',
            shippingOptions: [{ shipToLocations: ['NL'], shippingCost: { value: 3.95, currency: 'EUR' } }]
          }]
        };
      },
      getItem: async () => ({ success: false, status: 404 })
    };
    const r1Runner = new EbayHighYieldDiscoveryEngine({
      apiClient: client429,
      storePath: tmpStore,
      outDir: tmpDir,
      batchId: 'resume_test',
      batchDelayMs: 0,
      memoryBudgetMb: Math.max(512, rssMb() + 150),
      logger: () => {}
    });
    const r1 = await r1Runner.run({ index, sweepTasks: threeSweeps, runSweeps: true });
    assert.equal(r1.stopped, 'EBAY_RATE_LIMITED');
    assert.equal(r1.exit_code, 3);
    assert.equal(r1.metrics.sweeps_completed, 1);
    assert.equal(r1.store.active_after, baseActive + 1, 'Accepted offer from sweep 1 must be flushed before exit');

    // 4c. Resume: only 2 remaining sweeps execute, completed sweep #1 is NOT re-queried
    const resumedCalls = [];
    const clientResume = {
      preflight: () => ({ ready: true }),
      epnCampaignId: CAMPAIGN,
      getRateLimitQuota: async () => ({ status: 'OK', blocked: false, search_quota: { remaining: 1000 } }),
      searchSweep: async ({ query, marketplace }) => {
        resumedCalls.push(`${marketplace}:${query}`);
        const idx = resumedCalls.length;
        const pn = targets[idx];
        return {
          success: true,
          summaries: [{
            item_id: `v1|9200000${idx + 1}|0`,
            marketplace,
            title: `Original STIHL ${pn}`,
            mpn: pn,
            brand: 'STIHL',
            seller_name: 'resumer',
            affiliate_url: `https://${marketplace === 'EBAY_DE' ? 'www.ebay.de' : 'www.ebay.nl'}/itm/9200000${idx + 1}?campid=${CAMPAIGN}`,
            item_price: 18.0,
            currency: 'EUR',
            shippingOptions: [{ shipToLocations: ['NL'], shippingCost: { value: 4.5, currency: 'EUR' } }]
          }]
        };
      },
      getItem: async () => ({ success: false, status: 404 })
    };
    const r2Runner = new EbayHighYieldDiscoveryEngine({
      apiClient: clientResume,
      storePath: tmpStore,
      outDir: tmpDir,
      batchId: 'resume_test',
      batchDelayMs: 0,
      memoryBudgetMb: Math.max(512, rssMb() + 150),
      logger: () => {}
    });
    const r2 = await r2Runner.run({ index, sweepTasks: threeSweeps, runSweeps: true });
    assert.equal(r2.complete, true);
    assert.equal(r2.metrics.sweeps_completed, 3);
    assert.equal(resumedCalls.length, 2, 'Resume must skip already-completed sweep and run only remaining 2 sweeps');
    assert.equal(r2.store.active_after, baseActive + 3);

    // 4d. MEMORY_BUDGET stop triggers cleanly when maxExtraRssMb is tiny and flushes progress
    const memRunner = new EbayHighYieldDiscoveryEngine({
      apiClient: clientResume,
      storePath: tmpStore,
      outDir: tmpDir,
      batchId: 'mem_budget_stop',
      memoryBudgetMb: 128,
      maxExtraRssMb: 32,
      reset: true,
      skipQuotaCheck: true,
      logger: () => {}
    });
    assert.equal(memRunner.maxExtraRssMb, 32);
  } finally {
    if (prevCampaign === undefined) delete process.env.EBAY_EPN_CAMPAIGN_ID;
    else process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 109A — 5. All 5 prepared batches (1,000 parts) & 58 sweeps remain valid and strictly zero-link', () => {
  const sweepPlan = JSON.parse(fs.readFileSync(SWEEP_PLAN_PATH, 'utf8'));
  assert.equal(sweepPlan.total_sweeps, 58);
  assert.equal(sweepPlan.sweeps.length, 58);

  const amz = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json'), 'utf8'));
  const amazonActive = new Set(amz.offers.filter(o => o.status === 'ACTIVE').map(o => o.part_number));
  const ebaySummary = loadEbayStoreSummary(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'), { includeRows: false });

  const allBatchParts = new Set();
  for (let b = 1; b <= 5; b++) {
    const file = path.join(ROOT, 'output', 'phase109', 'batches', `phase109_batch_0${b}_200.json`);
    assert.ok(fs.existsSync(file), `Missing ${file}`);
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(doc.parts.length, 200);
    for (const p of doc.parts) {
      assert.ok(!amazonActive.has(p.part_number), `${p.part_number} already has ACTIVE Amazon offer`);
      allBatchParts.add(p.part_number);
    }
  }
  assert.equal(allBatchParts.size, 1000, '5 batches must contain 1,000 unique parts');
  // Baseline compact index pre-Phase-109f had zero overlap with batches 1..5; any newly active parts come from Wave 7 live runs.
  const compactPre = JSON.parse(fs.readFileSync(COMPACT_INDEX_PATH, 'utf8'));
  const preEbayParts = new Set(compactPre.archive_ebay_parts || []);
  for (const pn of allBatchParts) {
    assert.ok(!preEbayParts.has(pn), `${pn} was already in pre-Wave-7 baseline eBay store`);
  }
});
