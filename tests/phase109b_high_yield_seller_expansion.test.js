/**
 * tests/phase109b_high_yield_seller_expansion.test.js
 *
 * Verification suite for STIHLDecoder — Fase 109B: High-Yield Seller Expansion
 *   1. Phase 109B sweep plan excludes the 58 original Phase 109 sweeps, prioritizes
 *      daltonsatvs, die-moped-metzger, qualitytools4sale, and msg-parts, and adds
 *      new proven sellers + targeted open OEM prefix sweeps.
 *   2. Safe pagination passes `offset`/`limit=200` and skips deeper exhausted pages
 *      without wasting Browse API calls, while preserving Two-Gate & memory limits.
 *   3. `CALL_BUDGET_REACHED` vs `QUOTA_SAFETY_MARGIN_REACHED` stop reasons + exact
 *      per-run delta (`run_metrics`) vs cumulative batch metrics (`cumulative_metrics`).
 *   4. Reconciler scans `/var/data/phase109/batches/` & `phase109b` dirs and attributes
 *      offers ONLY by exact composite key match (`part_number:marketplace:item_id`).
 *   5. Category enrichment derives verified categories from existing catalog metadata
 *      without inventing unproven classifications.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EbayHighYieldDiscoveryEngine,
  loadCompactDiscoveryIndex,
  resolveCatalogCategory
} from '../src/affiliate/EbayHighYieldDiscoveryEngine.js';
import { saveEbayOfferStoreStreaming, loadEbayStoreSummary } from '../src/affiliate/EbayOfferStore.js';
import { reconcileEbayProductionStore } from '../src/affiliate/EbayProductionReconciler.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { validateBrowsePagination } from '../src/affiliate/EbayBrowsePagination.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CAMPAIGN = '5339245312';
const COMPACT_INDEX_PATH = path.join(ROOT, 'output', 'phase109', 'compact_discovery_index.json');
const SWEEP_PLAN_109B_PATH = path.join(ROOT, 'output', 'phase109b', 'sweep_plan_109b.json');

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
    seller_name: 'daltonsatvs',
    affiliate_url: `https://${domain}/itm/${itemId.split('|')[1] || itemId}?campid=${CAMPAIGN}`,
    item_price: 22.9,
    currency: 'EUR',
    ships_to_nl: true,
    shipping_status: 'SHIPS_TO_NL_CONFIRMED',
    shipping_cost_nl: 4.95
  };
}

test('Phase 109B — 1. 109B sweep plan never repeats original 58 sweeps and prioritizes proven sellers', () => {
  const plan109b = JSON.parse(fs.readFileSync(SWEEP_PLAN_109B_PATH, 'utf8'));
  const noEvidenceGroups = new Set(plan109b.original_sweep_evidence.without_evidence);
  assert.equal(plan109b.excludes_original_58_sweeps, noEvidenceGroups.size === 0);
  assert.equal(
    plan109b.original_sweep_evidence.with_evidence +
      plan109b.original_sweep_evidence.without_evidence.length +
      plan109b.original_sweep_evidence.not_planned.length,
    plan109b.original_sweep_evidence.total
  );
  assert.ok(plan109b.total_sweeps >= 100, `Expected >= 100 new 109B sweeps, got ${plan109b.total_sweeps}`);

  const helperClient = new EbayBrowseApiClient({ epnCampaignId: CAMPAIGN, mockToken: 't' });
  const helper = new EbayHighYieldDiscoveryEngine({ apiClient: helperClient, outDir: path.join(ROOT, 'output', 'phase109b') });
  const origKeys = new Set(helper.buildDefaultSweepTasks().map(t => `${t.marketplace}|${t.seller || 'ALL'}|${t.query}|0`));

  for (const t of plan109b.sweeps) {
    const origKey = `${t.marketplace}|${t.seller || 'ALL'}|${t.query}|0`;
    if (origKeys.has(origKey)) {
      // Re-reading an original Phase 109 page is only allowed when no
      // checkpoint proves it was completed (Phase 109B.1 evidence gate).
      assert.ok(noEvidenceGroups.has(t.pagination_group), `Sweep ${t.id} repeats original Phase 109 sweep ${origKey} without evidence`);
    }
    const pagination = validateBrowsePagination({ offset: t.offset, limit: t.limit });
    assert.equal(pagination.valid, true, `Sweep ${t.id} has invalid pagination ${t.offset}/${t.limit}: ${pagination.reason}`);
  }

  // Top prioritized sellers must sit above general OEM/secondary seller sweeps
  const top10Routes = plan109b.sweeps
    .slice()
    .sort((a, b) => b.base_priority - a.base_priority)
    .slice(0, 12)
    .map(t => t.seller);
  for (const requiredSeller of ['daltonsatvs', 'die-moped-metzger', 'qualitytools4sale', 'msg-parts']) {
    assert.ok(top10Routes.includes(requiredSeller), `Expected prioritized top seller ${requiredSeller} in top routes`);
  }

  // Newly discovered proven sellers must be included
  const allSellers = new Set(plan109b.sweeps.map(t => t.seller));
  for (const newSeller of ['kettenfaenger', 'hsparts1', 'csservicecenter', 'dms62', 'suncoastcyclesports']) {
    assert.ok(allSellers.has(newSeller), `Expected new proven seller ${newSeller}`);
  }
});

test('Phase 109B — 2. Safe pagination skips exhausted pages & measures first_buy_links_per_100_calls', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109b-pag-'));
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
    const zeroTargets = [...index.byPart.values()].filter(e => e.is_zero_link && e.category !== 'uncategorized').slice(0, 6);

    const sweepCalls = [];
    const mockClient = {
      preflight: () => ({ ready: true }),
      epnCampaignId: CAMPAIGN,
      getRateLimitQuota: async () => ({ status: 'OK', blocked: false, search_quota: { remaining: 4000 } }),
      searchSweep: async ({ marketplace, seller, query, offset = 0, limit = 200 }) => {
        sweepCalls.push({ marketplace, seller, query, offset, limit });
        if (seller === 'daltonsatvs' && offset === 200) {
          // Simulate only 120 items left -> exhausts pagination group before offset 400 / 600
          return {
            success: true,
            raw_count: 120,
            total: 170,
            summaries: [
              {
                item_id: 'v1|930000001|0',
                marketplace,
                title: `Original STIHL ${zeroTargets[0].part_number} Filter`,
                mpn: zeroTargets[0].part_number,
                brand: 'STIHL',
                seller_name: 'daltonsatvs',
                affiliate_url: `https://www.ebay.nl/itm/930000001?campid=${CAMPAIGN}`,
                item_price: 16.5,
                currency: 'EUR',
                shippingOptions: [{ shipToLocations: ['NL'], shippingCost: { value: 4.5, currency: 'EUR' } }]
              },
              {
                // Unverified campid -> blocked by Two-Gate
                item_id: 'v1|930000002|0',
                marketplace,
                title: `STIHL ${zeroTargets[1].part_number}`,
                mpn: zeroTargets[1].part_number,
                brand: 'STIHL',
                seller_name: 'daltonsatvs',
                affiliate_url: 'https://www.ebay.nl/itm/930000002',
                item_price: 12.0,
                currency: 'EUR'
              }
            ]
          };
        }
        return {
          success: true,
          raw_count: 80,
          total: 80,
          summaries: [{
            item_id: `v1|930000${10 + sweepCalls.length}|0`,
            marketplace,
            title: `Original STIHL ${zeroTargets[2].part_number}`,
            mpn: zeroTargets[2].part_number,
            brand: 'STIHL',
            seller_name: seller,
            affiliate_url: `https://www.ebay.de/itm/930000${10 + sweepCalls.length}?campid=${CAMPAIGN}`,
            item_price: 29.0,
            currency: 'EUR',
            shippingOptions: [{ shipToLocations: ['NL'], shippingCost: { value: 6.9, currency: 'EUR' } }]
          }]
        };
      },
      getItem: async () => ({ success: false, status: 404 })
    };

    const customSweeps = [
      { id: '109B:NL:dalton:off200', pagination_group: 'NL:dalton:STIHL', route: 'SELLER_daltonsatvs', marketplace: 'EBAY_NL', seller: 'daltonsatvs', query: 'STIHL', offset: 200, limit: 200, base_priority: 220 },
      { id: '109B:NL:dalton:off400', pagination_group: 'NL:dalton:STIHL', route: 'SELLER_daltonsatvs', marketplace: 'EBAY_NL', seller: 'daltonsatvs', query: 'STIHL', offset: 400, limit: 200, base_priority: 208 },
      { id: '109B:NL:dalton:off600', pagination_group: 'NL:dalton:STIHL', route: 'SELLER_daltonsatvs', marketplace: 'EBAY_NL', seller: 'daltonsatvs', query: 'STIHL', offset: 600, limit: 200, base_priority: 196 },
      { id: '109B:DE:msg:off200', pagination_group: 'DE:msg:STIHL', route: 'SELLER_msg-parts', marketplace: 'EBAY_DE', seller: 'msg-parts', query: 'STIHL', offset: 200, limit: 200, base_priority: 215 }
    ];

    const runner = new EbayHighYieldDiscoveryEngine({
      apiClient: mockClient,
      storePath: tmpStore,
      outDir: tmpDir,
      batchId: 'p109b_pagination_test',
      batchDelayMs: 0,
      memoryBudgetMb: Math.max(512, rssMb() + 150),
      maxExtraRssMb: 150,
      logger: () => {}
    });

    const res = await runner.run({ index, sweepTasks: customSweeps, runSweeps: true });
    assert.equal(res.complete, true);
    assert.equal(sweepCalls.length, 2, 'Exhausted pagination group must skip off400 and off600');
    assert.equal(res.run_metrics.sweeps_completed, 2);
    assert.equal(res.run_metrics.sweeps_skipped_exhausted, 2);
    assert.equal(res.run_metrics.new_first_buy_links, 2);
    assert.equal(res.run_metrics.total_browse_calls, 2);
    assert.equal(res.run_metrics.first_buy_links_per_100_calls, 100);
    assert.ok(res.run_metrics.extra_rss_mb <= 150);
    assert.equal(res.store.active_after, baseActive + 2);
  } finally {
    if (prevCampaign === undefined) delete process.env.EBAY_EPN_CAMPAIGN_ID;
    else process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 109B — 3. CALL_BUDGET_REACHED vs QUOTA_SAFETY_MARGIN_REACHED & run_metrics vs cumulative_metrics', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109b-budget-'));
  const prevCampaign = process.env.EBAY_EPN_CAMPAIGN_ID;
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
  try {
    const tmpStore = path.join(tmpDir, 'ebay_offers.json');
    fs.copyFileSync(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'), tmpStore);
    const baseActive = loadEbayStoreSummary(tmpStore, { includeRows: false }).active;
    const index = loadCompactDiscoveryIndex({ compactIndexPath: COMPACT_INDEX_PATH, ebayStorePath: tmpStore, includeAmazonOnly: true });
    const zeroTargets = [...index.byPart.values()].filter(e => e.is_zero_link).slice(0, 8);

    const sweeps = [0, 1, 2, 3].map(i => ({
      id: `109B:TEST:S${i}`,
      pagination_group: `G${i}`,
      route: 'SELLER_qualitytools4sale',
      marketplace: 'EBAY_NL',
      seller: 'qualitytools4sale',
      query: 'STIHL',
      offset: i * 200,
      limit: 200,
      base_priority: 210 - i
    }));

    let idx = 0;
    const mockClient = {
      preflight: () => ({ ready: true }),
      epnCampaignId: CAMPAIGN,
      getRateLimitQuota: async () => ({ status: 'OK', blocked: false, search_quota: { remaining: 3800 } }),
      searchSweep: async ({ marketplace }) => {
        const tgt = zeroTargets[idx++];
        return {
          success: true,
          raw_count: 200,
          total: 600,
          summaries: [{
            item_id: `v1|9400000${idx}|0`,
            marketplace,
            title: `Original STIHL ${tgt.part_number}`,
            mpn: tgt.part_number,
            brand: 'STIHL',
            seller_name: 'qualitytools4sale',
            affiliate_url: `https://www.ebay.nl/itm/9400000${idx}?campid=${CAMPAIGN}`,
            item_price: 19.0,
            currency: 'EUR',
            shippingOptions: [{ shipToLocations: ['NL'], shippingCost: { value: 4.95, currency: 'EUR' } }]
          }]
        };
      },
      getItem: async () => ({ success: false, status: 404 })
    };

    // Run 1: bounded by --max-calls 2 (with 3,800 quota remaining -> MUST be CALL_BUDGET_REACHED)
    const run1Engine = new EbayHighYieldDiscoveryEngine({
      apiClient: mockClient,
      storePath: tmpStore,
      outDir: tmpDir,
      batchId: 'p109b_split_batch',
      maxApiCallsThisRun: 2,
      safetyMarginCalls: 500,
      batchDelayMs: 0,
      memoryBudgetMb: Math.max(512, rssMb() + 150),
      logger: () => {}
    });
    const r1 = await run1Engine.run({ index, sweepTasks: sweeps, runSweeps: true });
    assert.equal(r1.stopped, 'CALL_BUDGET_REACHED');
    assert.equal(r1.exit_code, 0);
    assert.equal(r1.run_metrics.total_browse_calls, 2);
    assert.equal(r1.run_metrics.new_first_buy_links, 2);
    assert.equal(r1.cumulative_metrics.new_first_buy_links, 2);

    // Run 2: resume same batchId with --max-calls 1 -> run_metrics shows +1, cumulative_metrics shows 3!
    const run2Engine = new EbayHighYieldDiscoveryEngine({
      apiClient: mockClient,
      storePath: tmpStore,
      outDir: tmpDir,
      batchId: 'p109b_split_batch',
      maxApiCallsThisRun: 1,
      safetyMarginCalls: 500,
      batchDelayMs: 0,
      memoryBudgetMb: Math.max(512, rssMb() + 150),
      logger: () => {}
    });
    const r2 = await run2Engine.run({ index, sweepTasks: sweeps, runSweeps: true });
    assert.equal(r2.stopped, 'CALL_BUDGET_REACHED');
    assert.equal(r2.run_metrics.scope, 'THIS_RUN_ONLY');
    assert.equal(r2.run_metrics.total_browse_calls, 1);
    assert.equal(r2.run_metrics.new_active_offers, 1);
    assert.equal(r2.run_metrics.new_first_buy_links, 1);
    assert.equal(r2.cumulative_metrics.scope, 'CUMULATIVE_BATCH');
    assert.equal(r2.cumulative_metrics.total_browse_calls, 3);
    assert.equal(r2.cumulative_metrics.new_first_buy_links, 3);

    // Run 3: quota margin actually hit (remaining=501 with safetyMargin=500 -> stops with QUOTA_SAFETY_MARGIN_REACHED after 1 call)
    const lowQuotaClient = {
      ...mockClient,
      getRateLimitQuota: async () => ({ status: 'OK', blocked: false, search_quota: { remaining: 501 } })
    };
    const run3Engine = new EbayHighYieldDiscoveryEngine({
      apiClient: lowQuotaClient,
      storePath: tmpStore,
      outDir: tmpDir,
      batchId: 'p109b_quota_margin_test',
      maxApiCallsThisRun: 50,
      safetyMarginCalls: 500,
      batchDelayMs: 0,
      memoryBudgetMb: Math.max(512, rssMb() + 150),
      logger: () => {}
    });
    const r3 = await run3Engine.run({ index, sweepTasks: sweeps, runSweeps: true });
    assert.equal(r3.stopped, 'QUOTA_SAFETY_MARGIN_REACHED');
    assert.equal(r3.run_metrics.total_browse_calls, 1);
  } finally {
    if (prevCampaign === undefined) delete process.env.EBAY_EPN_CAMPAIGN_ID;
    else process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 109B — 4. Reconciler attributes composite keys across /var/data/phase109 & 109b dirs only on exact match', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109b-reconcile-'));
  const prevCampaign = process.env.EBAY_EPN_CAMPAIGN_ID;
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
  try {
    const tmpStore = path.join(tmpDir, 'ebay_offers.json');
    fs.copyFileSync(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'), tmpStore);
    const baseActive = loadEbayStoreSummary(tmpStore, { includeRows: false }).active;

    const cp109 = path.join(tmpDir, 'var_data_phase109_batches');
    const cp109b = path.join(tmpDir, 'var_data_phase109b_batches');
    fs.mkdirSync(cp109, { recursive: true });
    fs.mkdirSync(cp109b, { recursive: true });

    const o109 = makeCanonicalOffer('99900110001', 'v1|950000001|0', 'EBAY_NL');
    const o109b = makeCanonicalOffer('99900110002', 'v1|950000002|0', 'EBAY_DE');
    const oSamePartDifferentItem = makeCanonicalOffer('99900110001', 'v1|959999999|0', 'EBAY_DE');

    saveEbayOfferStoreStreaming(tmpStore, [o109, o109b, oSamePartDifferentItem], { campaignId: CAMPAIGN });

    fs.writeFileSync(path.join(cp109, 'phase109_live_result.json'), JSON.stringify({
      batch_id: 'phase109_live',
      complete: false,
      accepted_offers: [o109]
    }, null, 2));
    fs.writeFileSync(path.join(cp109b, 'phase109b_sellers_result.json'), JSON.stringify({
      batch_id: 'phase109b_sellers',
      complete: true,
      accepted_offers: [o109b]
    }, null, 2));

    const rec = reconcileEbayProductionStore({
      rootDir: ROOT,
      persistentStorePath: tmpStore,
      compactIndexPath: COMPACT_INDEX_PATH,
      checkpointDirs: [cp109, cp109b]
    });

    assert.equal(rec.batch_attribution_mode, 'COMPOSITE_KEY_MATCH_ONLY');
    assert.equal(rec.counts.delta_offers_added, 3);
    assert.equal(rec.provenance_summary['CHECKPOINT:phase109_live'], 1);
    assert.equal(rec.provenance_summary['CHECKPOINT:phase109b_sellers'], 1);
    assert.equal(rec.provenance_summary.UNATTRIBUTED_PREEXISTING_DISK, 1, 'Same part_number with different item_id/marketplace must NOT be misattributed');
    assert.equal(rec.batch_attributions.phase109_live.matched_delta_vs_archive, 1);
    assert.equal(rec.batch_attributions.phase109b_sellers.matched_delta_vs_archive, 1);
    assert.equal(rec.counts.distance_to_4000, Math.max(0, 4000 - rec.counts.persistent_combined_buyable_parts));
  } finally {
    if (prevCampaign === undefined) delete process.env.EBAY_EPN_CAMPAIGN_ID;
    else process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 109B — 5. Catalog category derivation enriches metadata without inventing unproven classifications', () => {
  assert.equal(resolveCatalogCategory({ partName: 'Stihl Air Filter HD2' }), 'filters');
  assert.equal(resolveCatalogCategory({ partName: 'Stihl Carburetor C1Q' }), 'carburateur');
  assert.equal(resolveCatalogCategory({ partName: 'Stihl Ignition Module' }), 'ontsteking');
  assert.equal(resolveCatalogCategory({ partName: 'Stihl Part 123', sectionName: 'Rewind Starter' }), 'starter');
  assert.equal(resolveCatalogCategory({ partName: 'Stihl Special Bracket XYZ', sectionName: 'Unresolved Diagram Section' }), 'overig');
  assert.equal(resolveCatalogCategory({}), 'uncategorized');

  const index = loadCompactDiscoveryIndex({ compactIndexPath: COMPACT_INDEX_PATH, includeAmazonOnly: true });
  const catCounts = {};
  for (const e of index.byPart.values()) {
    const c = e.category || 'uncategorized';
    catCounts[c] = (catCounts[c] || 0) + 1;
  }
  assert.equal(catCounts.uncategorized || 0, 0, 'Catalog parts with names should have derived/fallback categories, never blank uncategorized');
  assert.ok((catCounts.filters || 0) > 100);
  assert.ok((catCounts.carburateur || 0) > 200);
});
