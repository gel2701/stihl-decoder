/**
 * tests/phase109_ebay_expansion.test.js
 *
 * Verification suite for STIHLDecoder — Fase 109: eBay High-Volume First Buy Expansion
 *   1. Persistent eBay store hot-visibility across databaseMonitor, VerifiedPartNumberIndex,
 *      and AffiliateOfferResolver without requiring restart.
 *   2. Production store reconciliation (+79 delta = 7,973 simulation with 3 Batch B receipts
 *      and 76 unattributed preexisting disk offers; zero unverified guesses).
 *   3. High-yield multi-result sweeps + Inverted MPN Index + getItem enrichment + quota
 *      safety margin reservation (500 calls) + dynamic yield ranking + HTTP 429 resume.
 *   4. Generated output/phase109/ queue invariants & fail-closed `--mode live` CLI.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { saveEbayOfferStore, loadEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';
import { reconcileEbayProductionStore } from '../src/affiliate/EbayProductionReconciler.js';
import {
  EbayHighYieldDiscoveryEngine,
  buildZeroLinkMpnIndex
} from '../src/affiliate/EbayHighYieldDiscoveryEngine.js';
import { collectDatabaseMonitorStats, resetDatabaseMonitorCache } from '../src/databaseMonitor.js';
import { getVerifiedIndexedParts, resetVerifiedPartNumberIndexCache } from '../src/parts/VerifiedPartNumberIndex.js';
import { AffiliateOfferResolver } from '../src/affiliate/AffiliateOfferResolver.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CAMPAIGN = '5339245312';

function makeMockResponse(status, body, headers = {}) {
  const map = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: name => map.get(String(name).toLowerCase()) ?? null },
    async json() { return body; }
  };
}

test('Phase 109 — 1. databaseMonitor, VerifiedPartNumberIndex & AffiliateOfferResolver reflect persistent eBay store additions', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109-sync-'));
  const prevEnv = {
    AFFILIATE_DATA_DIR: process.env.AFFILIATE_DATA_DIR,
    EBAY_ENABLED: process.env.EBAY_ENABLED,
    EBAY_EPN_CAMPAIGN_ID: process.env.EBAY_EPN_CAMPAIGN_ID,
    EBAY_CLIENT_ID: process.env.EBAY_CLIENT_ID,
    EBAY_CLIENT_SECRET: process.env.EBAY_CLIENT_SECRET
  };
  try {
    const affDir = path.join(tmpDir, 'affiliate');
    fs.mkdirSync(affDir, { recursive: true });
    const baseStore = loadEbayOfferStore(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'));
    const storePath = path.join(affDir, 'ebay_offers.json');

    // Add 1 verified zero-link catalog part (e.g. 11411400600 or pick an unlinked catalog part)
    const amz = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json'), 'utf8'));
    const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'parts_catalog.json'), 'utf8')).parts;
    const activeSet = new Set([
      ...amz.offers.filter(o => o.status === 'ACTIVE').map(o => PartNormalizer.normalizePartNumber(o.part_number)),
      ...baseStore.offers.filter(o => o.status === 'ACTIVE').map(o => PartNormalizer.normalizePartNumber(o.part_number))
    ]);
    const zeroPart = cat.find(p => !activeSet.has(PartNormalizer.normalizePartNumber(p.part_number)));
    assert.ok(zeroPart);
    const pn = PartNormalizer.normalizePartNumber(zeroPart.part_number);

    const newOffer = {
      part_number: pn,
      item_id: 'v1|777777777001|0',
      marketplace: 'EBAY_NL',
      decision: 'ACCEPT',
      status: 'ACTIVE',
      match_type: 'EXACT_MPN',
      title: `Original STIHL ${pn} Part`,
      mpn: pn,
      ships_to_nl: true,
      shipping_status: 'SHIPS_TO_NL_CONFIRMED',
      affiliate_url: `https://www.ebay.nl/itm/777777777001?campid=${CAMPAIGN}`,
      itemAffiliateWebUrl: `https://www.ebay.nl/itm/777777777001?campid=${CAMPAIGN}`
    };

    process.env.AFFILIATE_DATA_DIR = tmpDir;
    process.env.EBAY_ENABLED = 'true';
    process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
    process.env.EBAY_CLIENT_ID = 'test-client-id';
    process.env.EBAY_CLIENT_SECRET = 'test-client-secret';

    saveEbayOfferStore(storePath, baseStore.offers, { campaignId: CAMPAIGN });
    resetDatabaseMonitorCache();
    resetVerifiedPartNumberIndexCache();
    const beforeStats = collectDatabaseMonitorStats({ models: [] }, { cache: true });
    assert.strictEqual(beforeStats.ebayActiveOffers, baseStore.offers.length);

    // Force mtime change and write +1 persistent offer
    saveEbayOfferStore(storePath, [...baseStore.offers, newOffer], { campaignId: CAMPAIGN });
    const future = new Date(Date.now() + 5000);
    fs.utimesSync(storePath, future, future);

    const afterStats = collectDatabaseMonitorStats({ models: [] }, { cache: true });
    assert.strictEqual(afterStats.ebayActiveOffers, baseStore.offers.length + 1);
    assert.strictEqual(afterStats.ebayMarketplaceCounts.EBAY_NL, baseStore.offers.filter(o => o.marketplace === 'EBAY_NL').length + 1);

    const indexed = getVerifiedIndexedParts();
    assert.ok(indexed.has(pn), 'VerifiedPartNumberIndex must automatically detect updated persistent store');

    const resolver = new AffiliateOfferResolver({ ebayStorePath: storePath });
    const resolved = resolver.resolveOffers({ partNumber: pn, partName: '' });
    assert.ok(resolved.some(o => o.provider === 'ebay' && o.item_id === 'v1|777777777001|0'));
  } finally {
    resetDatabaseMonitorCache();
    resetVerifiedPartNumberIndexCache();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 109 — 2. reconcileEbayProductionStore attributes Batch B proven receipts & leaves unverified disk delta unattributed', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109-rec-'));
  const prevCampaign = process.env.EBAY_EPN_CAMPAIGN_ID;
  try {
    process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
    const archivePath = path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json');
    const archive = loadEbayOfferStore(archivePath);
    const persistentPath = path.join(tmpDir, 'persistent_ebay_offers.json');
    const cpDir = path.join(tmpDir, 'checkpoints');
    fs.mkdirSync(cpDir, { recursive: true });

    const amz = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json'), 'utf8'));
    const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'parts_catalog.json'), 'utf8')).parts;
    const existingSet = new Set([
      ...amz.offers.filter(o => o.status === 'ACTIVE').map(o => PartNormalizer.normalizePartNumber(o.part_number)),
      ...archive.offers.filter(o => o.status === 'ACTIVE').map(o => PartNormalizer.normalizePartNumber(o.part_number))
    ]);
    const openParts = cat
      .map(p => PartNormalizer.normalizePartNumber(p.part_number))
      .filter(pn => pn && !existingSet.has(pn))
      .slice(0, 5);

    const makeOffer = (pn, idx, mkt = 'EBAY_NL') => ({
      part_number: pn,
      item_id: `v1|88000000${idx}|0`,
      marketplace: mkt,
      decision: 'ACCEPT',
      status: 'ACTIVE',
      match_type: 'EXACT_MPN',
      title: `STIHL ${pn}`,
      mpn: pn,
      ships_to_nl: true,
      shipping_status: 'SHIPS_TO_NL_CONFIRMED',
      affiliate_url: `https://www.ebay.nl/itm/88000000${idx}?campid=${CAMPAIGN}`,
      itemAffiliateWebUrl: `https://www.ebay.nl/itm/88000000${idx}?campid=${CAMPAIGN}`,
      first_seen_at: '2026-12-05T02:15:00.000Z'
    });

    const batchBOffers = [makeOffer(openParts[0], 1), makeOffer(openParts[1], 2), makeOffer(openParts[2], 3)];
    const extraUnattributed = [
      makeOffer(openParts[3], 4, 'EBAY_NL'),
      makeOffer(openParts[4], 5, 'EBAY_DE')
    ];

    saveEbayOfferStore(persistentPath, [...archive.offers, ...batchBOffers, ...extraUnattributed], { campaignId: CAMPAIGN });
    fs.writeFileSync(path.join(cpDir, 'ebay_ne_146_render_result.json'), JSON.stringify({
      batch_id: 'ebay_ne_146_render',
      complete: true,
      accepted_offers: batchBOffers
    }, null, 2));

    const rec = reconcileEbayProductionStore({
      rootDir: ROOT,
      persistentStorePath: persistentPath,
      checkpointDirs: [cpDir]
    });

    assert.strictEqual(rec.environment_scope, 'PERSISTENT_DISK_VS_ARCHIVE');
    assert.strictEqual(rec.counts.delta_offers_added, 5);
    assert.strictEqual(rec.counts.duplicate_composite_keys, 0);
    assert.strictEqual(rec.provenance_summary.PHASE108_BATCH_B, 3);
    assert.strictEqual(rec.provenance_summary.UNATTRIBUTED_PREEXISTING_DISK, 2);
    assert.strictEqual(rec.counts.new_first_time_buyable_parts, 5);
    assert.strictEqual(rec.counts.new_first_time_buyable_from_batch_b, 3);
  } finally {
    if (prevCampaign === undefined) delete process.env.EBAY_EPN_CAMPAIGN_ID;
    else process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 109 — 3. High-yield sweeps + Inverted MPN index + 500 safety margin + HTTP 429 safe resume', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109-disc-'));
  const prevEnv = {
    EBAY_ENABLED: process.env.EBAY_ENABLED,
    EBAY_CLIENT_ID: process.env.EBAY_CLIENT_ID,
    EBAY_CLIENT_SECRET: process.env.EBAY_CLIENT_SECRET,
    EBAY_EPN_CAMPAIGN_ID: process.env.EBAY_EPN_CAMPAIGN_ID
  };
  try {
    process.env.EBAY_ENABLED = 'true';
    process.env.EBAY_CLIENT_ID = 'mock-id';
    process.env.EBAY_CLIENT_SECRET = 'mock-secret';
    process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;

    const storePath = path.join(tmpDir, 'ebay_offers.json');
    const evidencePath = path.join(tmpDir, 'ebay_evidence.json');
    const shippingPath = path.join(tmpDir, 'ebay_shipping.json');
    const outDir = path.join(tmpDir, 'out109');

    // Find 2 genuinely zero-link catalog parts & 1 Amazon-only part
    const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'parts_catalog.json'), 'utf8')).parts;
    const amz = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json'), 'utf8'));
    const eb = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'), 'utf8'));
    const amzSet = new Set(amz.offers.filter(o => o.status === 'ACTIVE').map(o => PartNormalizer.normalizePartNumber(o.part_number)));
    const ebSet = new Set(eb.offers.filter(o => o.status === 'ACTIVE').map(o => PartNormalizer.normalizePartNumber(o.part_number)));

    const zeroA = PartNormalizer.normalizePartNumber(cat.find(p => {
      const pn = PartNormalizer.normalizePartNumber(p.part_number);
      return pn && !amzSet.has(pn) && !ebSet.has(pn);
    }).part_number);
    const zeroB = PartNormalizer.normalizePartNumber(cat.find(p => {
      const pn = PartNormalizer.normalizePartNumber(p.part_number);
      return pn && pn !== zeroA && !amzSet.has(pn) && !ebSet.has(pn);
    }).part_number);
    const amzOnlyC = PartNormalizer.normalizePartNumber(cat.find(p => {
      const pn = PartNormalizer.normalizePartNumber(p.part_number);
      return pn && amzSet.has(pn) && !ebSet.has(pn);
    }).part_number);

    const index = buildZeroLinkMpnIndex({
      rootDir: ROOT,
      ebayStorePath: storePath,
      includeAmazonOnly: true
    });

    // Ensure safety margin stops before calling searchSweep when remaining <= 500
    const lowQuotaFetch = async (url) => {
      if (String(url).includes('/oauth2/token')) return makeMockResponse(200, { access_token: 'tok', expires_in: 7200 });
      if (String(url).includes('/rate_limit')) {
        return makeMockResponse(200, { rateLimits: [{ apiName: 'Browse', resources: [{ name: 'buy.browse', rates: [{ count: 4505, limit: 5000, remaining: 495, reset: '2026-12-06T08:00:00.000Z', timeWindow: 86400 }] }] }] });
      }
      throw new Error('Must NOT call Browse when remaining <= safety margin 500');
    };
    const lowClient = new EbayBrowseApiClient({ fetchFn: lowQuotaFetch, sleepFn: async () => {}, epnCampaignId: CAMPAIGN });
    const blockedRunner = new EbayHighYieldDiscoveryEngine({
      apiClient: lowClient, storePath, evidencePath, shippingEvidencePath: shippingPath, outDir,
      batchId: 'safety_stop', safetyMarginCalls: 500, memoryBudgetMb: 2048, batchDelayMs: 0, sleepFn: async () => {}
    });
    const blockedRes = await blockedRunner.run({ index, runSweeps: true });
    assert.strictEqual(blockedRes.stopped, 'QUOTA_SAFETY_MARGIN_REACHED');
    assert.strictEqual(blockedRes.metrics.total_browse_calls, 0);

    // Full sweep + 429 stop + resume
    let failSecondSweep = true;
    const apiLog = [];
    const mockFetch = async (url) => {
      const u = String(url);
      if (u.includes('/oauth2/token')) return makeMockResponse(200, { access_token: 'tok', expires_in: 7200 });
      if (u.includes('/rate_limit')) {
        return makeMockResponse(200, { rateLimits: [{ apiName: 'Browse', resources: [{ name: 'buy.browse', rates: [{ count: 820, limit: 5000, remaining: 4180, reset: '2026-12-06T08:00:00.000Z', timeWindow: 86400 }] }] }] });
      }
      if (u.includes('/item_summary/search')) {
        const parsed = new URL(u);
        const q = parsed.searchParams.get('q');
        apiLog.push(`SEARCH:${q}`);
        if (q === 'SWEEP_2' && failSecondSweep) {
          failSecondSweep = false;
          return makeMockResponse(429, { errors: [{ message: 'Too many requests' }] }, { 'x-ratelimit-remaining': '0' });
        }
        if (q === 'SWEEP_1') {
          return makeMockResponse(200, {
            itemSummaries: [
              // Zero-link A: direct EXACT_MPN + NL delivery
              {
                itemId: 'v1|910000000001|0',
                title: `Original STIHL ${zeroA}`,
                mpn: zeroA,
                seller: { username: 'newgardenstore' },
                itemAffiliateWebUrl: `https://www.ebay.nl/itm/910000000001?campid=${CAMPAIGN}`
              },
              // Zero-link B: title only -> needs getItem
              {
                itemId: 'v1|910000000002|0',
                title: `Original STIHL ${zeroB}`,
                seller: { username: 'qualitytools4sale' },
                itemAffiliateWebUrl: `https://www.ebay.nl/itm/910000000002?campid=${CAMPAIGN}`
              },
              // Already buyable via Amazon C: exact MPN -> active offer but NOT a first-ever link
              {
                itemId: 'v1|910000000003|0',
                title: `Original STIHL ${amzOnlyC}`,
                mpn: amzOnlyC,
                seller: { username: 'msg-parts' },
                itemAffiliateWebUrl: `https://www.ebay.de/itm/910000000003?campid=${CAMPAIGN}`
              },
              // Bundle / Kit -> rejected
              {
                itemId: 'v1|910000000004|0',
                title: `Tune-Up Kit Set ${zeroA}`,
                mpn: zeroA,
                seller: { username: 'msg-parts' },
                itemAffiliateWebUrl: `https://www.ebay.de/itm/910000000004?campid=${CAMPAIGN}`
              }
            ]
          });
        }
        return makeMockResponse(200, { itemSummaries: [] });
      }
      if (u.includes('/buy/browse/v1/item/')) {
        const id = decodeURIComponent(u.split('/buy/browse/v1/item/')[1].split('?')[0]);
        apiLog.push(`GET:${id}`);
        return makeMockResponse(200, {
          itemId: id,
          title: `Original STIHL ${zeroB}`,
          product: { mpns: [zeroB] },
          shippingOptions: [{ shipToLocations: [{ country: 'NL' }] }],
          seller: { username: 'qualitytools4sale' },
          itemAffiliateWebUrl: `https://www.ebay.nl/itm/910000000002?campid=${CAMPAIGN}`
        });
      }
      return makeMockResponse(404, {});
    };

    const client = new EbayBrowseApiClient({ fetchFn: mockFetch, sleepFn: async () => {}, epnCampaignId: CAMPAIGN });
    const runner = new EbayHighYieldDiscoveryEngine({
      apiClient: client, storePath, evidencePath, shippingEvidencePath: shippingPath, outDir,
      batchId: 'sweep_run_1', safetyMarginCalls: 500, memoryBudgetMb: 2048, batchDelayMs: 0, sleepFn: async () => {}
    });

    const sweepTasks = [
      { id: 'EBAY_NL:S1', route: 'SELLER_newgardenstore', marketplace: 'EBAY_NL', seller: 'newgardenstore', query: 'SWEEP_1', base_priority: 100, limit: 50 },
      { id: 'EBAY_NL:S2', route: 'MS_201_1145', marketplace: 'EBAY_NL', seller: 'ALL', query: 'SWEEP_2', base_priority: 50, limit: 50 }
    ];

    const res1 = await runner.run({ index, sweepTasks, runSweeps: true });
    assert.strictEqual(res1.stopped, 'EBAY_RATE_LIMITED');
    assert.strictEqual(res1.metrics.new_active_offers, 3);
    assert.strictEqual(res1.metrics.new_first_buy_links, 2);
    assert.strictEqual(res1.metrics.new_offers_on_already_buyable, 1);

    // Resume must skip already-done SWEEP_1 and execute ONLY SWEEP_2
    apiLog.length = 0;
    const res2 = await runner.run({ index, sweepTasks, runSweeps: true });
    assert.strictEqual(res2.complete, true);
    assert.deepStrictEqual(apiLog, ['SEARCH:SWEEP_2']);
    assert.strictEqual(loadEbayOfferStore(storePath).offers.filter(o => o.status === 'ACTIVE').length, 3);
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 109 — 4. Output queues, report artifacts & fail-closed live CLI', () => {
  const doc = JSON.parse(fs.readFileSync(path.join(ROOT, 'output/phase109/PHASE109_EXPANSION.json'), 'utf8'));
  const report = fs.readFileSync(path.join(ROOT, 'output/phase109/PHASE109_REPORT.md'), 'utf8');
  assert.strictEqual(doc.phase108_administrative_closure.batch_a.processed, 40);
  assert.strictEqual(doc.phase108_administrative_closure.batch_b.processed, 146);
  assert.strictEqual(doc.phase108_administrative_closure.batch_b.accepted_ebay_nl, 3);
  assert.strictEqual(doc.discovery_pool.batches.length, 5);
  assert.strictEqual(doc.discovery_pool.queued_parts_across_batches, 1000);
  assert.strictEqual(doc.discovery_pool.reserved_safety_margin_calls, 500);
  assert.ok(report.includes('NOT_EXECUTED'));

  const ne146 = JSON.parse(fs.readFileSync(path.join(ROOT, 'output/phase108/batches/ebay_ne_146_render.json'), 'utf8'));
  const neSet = new Set(ne146.parts.map(p => PartNormalizer.normalizePartNumber(p.part_number)));
  for (const bInfo of doc.discovery_pool.batches) {
    const bDoc = JSON.parse(fs.readFileSync(path.join(ROOT, bInfo.file), 'utf8'));
    assert.strictEqual(bDoc.parts.length, 200);
    for (const p of bDoc.parts) {
      assert.strictEqual(neSet.has(p.part_number), false, `Must exclude Phase 108 open NE part ${p.part_number}`);
    }
  }

  const cleanEnv = { ...process.env };
  delete cleanEnv.EBAY_CLIENT_ID;
  delete cleanEnv.EBAY_CLIENT_SECRET;
  delete cleanEnv.EBAY_EPN_CAMPAIGN_ID;
  let exitStatus = 0;
  let stderr = '';
  try {
    execFileSync(process.execPath, ['scripts/phase109_ebay_expansion.mjs', '--mode', 'live'], {
      cwd: ROOT, env: cleanEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']
    });
  } catch (err) {
    exitStatus = err.status;
    stderr = err.stderr || '';
  }
  assert.strictEqual(exitStatus, 2);
  const parsed = JSON.parse(stderr.match(/\{[\s\S]*\}/)[0]);
  assert.strictEqual(parsed.status, 'BLOCKED_NO_LOCAL_CREDENTIALS');
  assert.strictEqual(parsed.browse_calls, 0);
});
