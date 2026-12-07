/**
 * tests/phase109d_high_yield_expansion.test.js
 *
 * STIHLDecoder — Fase 109D: High-Yield Seller Expansion & Evidence Recovery.
 *
 * Regressions covered:
 *   1. The deepen plan continues exactly where the real checkpoints end
 *      (600/800/1000 after a proven [0,600) range), in both marketplaces.
 *   2. The committed plan is valid, never repeats covered pages, includes the
 *      12 proven sellers plus `saegenspezi_de`, and uses valid pagination.
 *   3. Stored evidence activates a preserved NEEDS_EVIDENCE candidate through
 *      the existing gates without any new Browse call.
 *   4. Missing evidence stays NEEDS_EVIDENCE; a provably wrong listing becomes
 *      REJECTED; existing ACTIVE offers are preserved.
 *   5. A resumed 109D run reuses its own resolutions instead of investigating
 *      the same candidate again.
 *   6. `combined_buyable_after_run` reports the persistent Amazon ∪ eBay
 *      coverage, never the stale in-memory index size.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EbayHighYieldDiscoveryEngine,
  loadCompactDiscoveryIndex
} from '../src/affiliate/EbayHighYieldDiscoveryEngine.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { loadEbayStoreSummary, saveEbayOfferStoreStreaming } from '../src/affiliate/EbayOfferStore.js';
import { auditSweepPlan, validateBrowsePagination } from '../src/affiliate/EbayBrowsePagination.js';
import { formatPart } from '../src/affiliate/BulkMatchingEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CAMPAIGN = '5339245312';
const COMPACT_INDEX_PATH = path.join(ROOT, 'output', 'phase109', 'compact_discovery_index.json');
const PLAN_109D_PATH = path.join(ROOT, 'output', 'phase109d', 'sweep_plan_109d.json');
const DALTON_NL = 'EBAY_NL|daltonsatvs|STIHL';
const REQUIRED_SELLERS = [
  'daltonsatvs',
  'die-moped-metzger',
  'kettenfaenger',
  'newgardenstore',
  'msg-parts',
  'adjusterc152-4',
  'robzgarage',
  'shoresmallenginepartsandaccessories',
  'suncoastcyclesports',
  'eqsalesmiami',
  'grocer_3749',
  'qualitytools4sale',
  'saegenspezi_de'
];

const rssMb = () => Math.round(process.memoryUsage().rss / 1048576);
const prevCampaign = process.env.EBAY_EPN_CAMPAIGN_ID;

function planEngine() {
  const client = new EbayBrowseApiClient({ epnCampaignId: CAMPAIGN, mockToken: 'plan' });
  return new EbayHighYieldDiscoveryEngine({ apiClient: client, outDir: path.join(ROOT, 'output', 'phase109d') });
}

function donePage(offset, rawCount = 200, total = 2000) {
  return {
    status: 'DONE',
    marketplace: 'EBAY_NL',
    seller: 'daltonsatvs',
    query: 'STIHL',
    offset,
    limit: 200,
    raw_count: rawCount,
    total
  };
}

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
    title: `Original STIHL ${formatPart(partNumber)} Ersatzteil`,
    mpn: partNumber,
    brand: 'STIHL',
    seller_name: 'daltonsatvs',
    affiliate_url: `https://${domain}/itm/${String(itemId).replace(/\D/g, '') || '1'}?campid=${CAMPAIGN}`,
    item_price: 22.9,
    currency: 'EUR',
    ships_to_nl: true,
    shipping_status: 'SHIPS_TO_NL_CONFIRMED',
    shipping_cost_nl: 4.95
  };
}

function makeClient({ searchSweep = null, getItem = null, calls } = {}) {
  return {
    preflight: () => ({ ready: true }),
    epnCampaignId: CAMPAIGN,
    getRateLimitQuota: async () => ({ status: 'OK', blocked: false, search_quota: { remaining: 5000 } }),
    searchSweep: async params => {
      if (calls) calls.search += 1;
      if (searchSweep) return searchSweep(params);
      throw new Error('searchSweep must not be called for a stored-evidence recovery');
    },
    getItem: async (itemId, options) => {
      if (calls) calls.get_item += 1;
      if (getItem) return getItem(itemId, options);
      return { success: false, status: 404 };
    }
  };
}

function makeEngine({ tmpDir, tmpStore, client, batchId, evidenceRegistry, extra = {} }) {
  return new EbayHighYieldDiscoveryEngine({
    apiClient: client,
    storePath: tmpStore,
    outDir: tmpDir,
    batchId,
    batchDelayMs: 0,
    skipQuotaCheck: true,
    memoryBudgetMb: Math.max(512, rssMb() + 250),
    maxExtraRssMb: 250,
    evidencePath: path.join(tmpDir, 'ebay_evidence_registry.json'),
    shippingEvidencePath: path.join(tmpDir, 'ebay_shipping_evidence.json'),
    evidenceRegistry,
    logger: () => {},
    ...extra
  });
}

function rankingTargets(index, count = 3) {
  return [...index.byPart.values()]
    .filter(entry => entry.is_zero_link && entry.category === 'filters' && entry.models.length > 0)
    .slice(0, count);
}

function detailFor(partNumber, itemId, overrides = {}) {
  return {
    item_id: itemId,
    marketplace: 'EBAY_NL',
    title: `Original STIHL ${formatPart(partNumber)} Air Filter`,
    mpn: partNumber,
    brand: 'STIHL',
    manufacturer: 'STIHL',
    aspects: [],
    shipping_options: [{ shipToLocations: ['NL'], shippingCost: { value: 4.95, currency: 'EUR' } }],
    affiliate_url: `https://www.ebay.nl/itm/${itemId.replace(/\D/g, '')}?campid=${CAMPAIGN}`,
    price: 21.5,
    currency: 'EUR',
    condition: 'NEW',
    seller_name: 'daltonsatvs',
    fetched_at: new Date().toISOString(),
    ...overrides
  };
}

async function runEvidenceCase({ detailOverrides, useDetail = true, expectedStatus, batchId, expectedSearchCalls = 0 }) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109d-evidence-'));
  const tmpStore = path.join(tmpDir, 'ebay_offers.json');
  fs.copyFileSync(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'), tmpStore);
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
  try {
    const index = loadCompactDiscoveryIndex({
      compactIndexPath: COMPACT_INDEX_PATH,
      ebayStorePath: tmpStore,
      includeAmazonOnly: true
    });
    const targets = rankingTargets(index);
    assert.ok(targets.length >= 1, 'Expected zero-link filter targets in the compact index');
    const target = targets[0];
    const itemId = `v1|${batchId.replace(/\D/g, '') || '970000001'}|0`;
    const evidencePath = path.join(tmpDir, 'evidence.json');
    const registry = new EbayEvidenceRegistry({ path: evidencePath });
    if (useDetail) registry.record(itemId, detailFor(target.part_number, itemId, detailOverrides));

    const calls = { search: 0, get_item: 0 };
    const engine = makeEngine({
      tmpDir,
      tmpStore,
      client: makeClient({
        calls,
        // Alternative-listing research is allowed here; it must not run when
        // stored evidence already proves the candidate.
        searchSweep: async () => ({ success: true, raw_count: 0, total: 0, summaries: [] })
      }),
      batchId,
      evidenceRegistry: registry
    });
    const before = loadEbayStoreSummary(tmpStore, { includeRows: false });
    const report = await engine.run({
      index,
      sweepTasks: [],
      directParts: [],
      runSweeps: false,
      runEvidenceRecovery: true,
      seedNeedsEvidence: [{ part_number: target.part_number, marketplace: 'EBAY_NL', item_id: itemId }]
    });
    const after = loadEbayStoreSummary(tmpStore, { includeRows: false });
    const progress = JSON.parse(fs.readFileSync(path.join(tmpDir, 'batches', `${batchId}_progress.json`), 'utf8'));
    const resolution = progress.needs_evidence_resolutions[`${target.part_number}|EBAY_NL|${itemId}`];
    assert.ok(resolution, 'Expected a persisted resolution for the candidate');
    assert.equal(resolution.status, expectedStatus);
    assert.equal(calls.search, expectedSearchCalls, 'Alternative searches are only spent when stored evidence cannot prove the candidate');
    assert.equal(calls.get_item, 0, 'Stored evidence must never spend a getItem call');
    return { report, before, after, progress, resolution, target, itemId, tmpDir, tmpStore };
  } finally {
    process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

test('109D — 1. Deepen plan continues exactly after proven checkpoint coverage', () => {
  const engine = planEngine();
  const continued = engine.buildPhase109DSweepTasks({
    priorDoneSweeps: {
      a: donePage(0),
      b: donePage(200),
      c: donePage(400)
    }
  }).filter(task => task.pagination_group === DALTON_NL).sort((a, b) => a.offset - b.offset);

  assert.deepEqual(continued.map(task => [task.offset, task.limit]), [[600, 200], [800, 200], [1000, 200]]);
  assert.ok(continued.every(task => validateBrowsePagination(task).valid));
  assert.ok(continued.every(task => task.offset >= 600), 'A proven range must never be researched again');

  // An exhausted catalogue needs no deeper page at all.
  const exhausted = engine.buildPhase109DSweepTasks({
    priorDoneSweeps: { a: donePage(0, 40, 40) }
  }).filter(task => task.pagination_group === DALTON_NL);
  assert.equal(exhausted.length, 0);

  // ERROR / missing evidence proves nothing and stays planned.
  const errored = engine.buildPhase109DSweepTasks({
    priorDoneSweeps: {
      a: { ...donePage(0), status: 'ERROR', attempts: 3 },
      b: { ...donePage(200), raw_count: null, total: null }
    }
  }).filter(task => task.pagination_group === DALTON_NL).sort((a, b) => a.offset - b.offset);
  assert.ok(errored.some(task => task.offset === 0), 'An ERROR page must be investigated again');
  assert.ok(errored.some(task => task.offset === 200), 'A page without a reported count proves no coverage');
});

test('109D — 2. Committed 109D plan is valid and prioritizes every proven seller in both marketplaces', () => {
  const plan = JSON.parse(fs.readFileSync(PLAN_109D_PATH, 'utf8'));
  assert.equal(plan.phase, '109D');
  assert.equal(plan.goal_unique_buyable_parts, 7500);
  assert.equal(plan.pagination_contract.rule, 'offset === 0 || offset % limit === 0');
  assert.ok(Array.isArray(plan.sweeps) && plan.sweeps.length > 100);
  assert.equal(plan.validation.valid, true);
  assert.equal(plan.validation.invalid_pages, 0);
  assert.equal(plan.validation.gaps, 0);
  assert.equal(plan.validation.overlaps, 0);
  assert.equal(plan.validation.duplicates, 0);

  const audit = auditSweepPlan(plan.sweeps);
  assert.equal(audit.valid, true, JSON.stringify({ invalid: audit.invalid[0], gaps: audit.gaps[0], overlaps: audit.overlaps[0] }));
  for (const task of plan.sweeps) {
    assert.equal(validateBrowsePagination(task).valid, true, `${task.id} has invalid pagination`);
    assert.match(task.id, /^109D:/, 'Every deepen task must carry its own phase id');
  }

  const sellersByMarket = { EBAY_NL: new Set(), EBAY_DE: new Set() };
  for (const task of plan.sweeps) sellersByMarket[task.marketplace]?.add(task.seller);
  for (const seller of REQUIRED_SELLERS) {
    assert.ok(sellersByMarket.EBAY_NL.has(seller), `EBAY_NL plan is missing ${seller}`);
    assert.ok(sellersByMarket.EBAY_DE.has(seller), `EBAY_DE plan is missing ${seller}`);
  }

  const loadedIndex = loadCompactDiscoveryIndex({ compactIndexPath: COMPACT_INDEX_PATH, includeAmazonOnly: true });
  const gscEntries = [...loadedIndex.byPart.values()].filter(entry => entry.gsc_priority_model);
  assert.ok(gscEntries.length > 0, 'The production index must contain GSC-priority targets');
  assert.ok(
    gscEntries.some(entry => entry.gsc_priority_models.length > 0),
    'GSC priority model names must be resolvable for the production report'
  );

  const saegenspezi = plan.sweeps.filter(task => task.seller === 'saegenspezi_de');
  assert.ok(saegenspezi.length > 0, 'saegenspezi_de must stay a Phase 109D candidate');
  const topPriority = Math.max(...plan.sweeps.map(task => task.base_priority));
  assert.ok(
    saegenspezi.every(task => task.base_priority < topPriority),
    'saegenspezi_de must sit below the proven higher-yield sellers'
  );
});

test('109D — 3. Stored evidence activates a preserved candidate without a Browse call', async () => {
  const result = await runEvidenceCase({ batchId: 'p109d_evidence_accept', expectedStatus: 'ACTIVE' });
  assert.equal(result.report.evidence_recovery.activated, 1);
  assert.equal(result.report.evidence_recovery.evidence_reused, 1);
  assert.equal(result.report.evidence_recovery.detail_fetched, 0);
  assert.equal(result.report.run_metrics.needs_evidence_activated, 1);
  assert.equal(result.after.active, result.before.active + 1, 'Exactly one new ACTIVE offer is expected');
  assert.ok(result.after.activeParts.has(result.target.part_number), 'The recovered part must be buyable');
  assert.equal([...result.before.activeParts].every(pn => result.after.activeParts.has(pn)), true, 'Every pre-existing ACTIVE part must survive');
  assert.equal(result.report.metrics.combined_buyable_source, 'PERSISTENT_AMAZON_UNION_EBAY_STORE');
  assert.equal(typeof result.report.run_metrics.gsc_priority_models_with_new_coverage, 'object');

  // Resume with the same 109D checkpoint: the resolved candidate is skipped.
  const resumed = await (async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109d-resume-'));
    const tmpStore = path.join(tmpDir, 'ebay_offers.json');
    fs.copyFileSync(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'), tmpStore);
    process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
    try {
      const index = loadCompactDiscoveryIndex({ compactIndexPath: COMPACT_INDEX_PATH, ebayStorePath: tmpStore, includeAmazonOnly: true });
      const target = rankingTargets(index)[0];
      const itemId = 'v1|970000001|0';
      const registry = new EbayEvidenceRegistry({ path: path.join(tmpDir, 'evidence.json') });
      registry.record(itemId, detailFor(target.part_number, itemId));
      const engine = makeEngine({ tmpDir, tmpStore, client: makeClient(), batchId: 'p109d_resume', evidenceRegistry: registry });
      const first = await engine.run({ index, sweepTasks: [], directParts: [], runSweeps: false, runEvidenceRecovery: true, seedNeedsEvidence: [{ part_number: target.part_number, marketplace: 'EBAY_NL', item_id: itemId }] });
      const storeAfterFirst = loadEbayStoreSummary(tmpStore, { includeRows: false });
      const second = await engine.run({ index, sweepTasks: [], directParts: [], runSweeps: false, runEvidenceRecovery: true, seedNeedsEvidence: [{ part_number: target.part_number, marketplace: 'EBAY_NL', item_id: itemId }] });
      const storeAfterSecond = loadEbayStoreSummary(tmpStore, { includeRows: false });
      return { first, second, storeAfterFirst, storeAfterSecond };
    } finally {
      process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  })();
  assert.equal(resumed.first.evidence_recovery.activated, 1);
  assert.equal(resumed.second.evidence_recovery.activated, 0, 'A resolved candidate must not be activated twice');
  assert.equal(resumed.second.evidence_recovery.attempted, 0, 'A resolved candidate must not be investigated twice');
  assert.equal(resumed.storeAfterSecond.active, resumed.storeAfterFirst.active, 'A resume must not add a duplicate offer');
});

test('109D — 4. Missing evidence stays NEEDS_EVIDENCE and wrong matches become REJECTED', async () => {
  const missing = await runEvidenceCase({
    batchId: 'p109d_evidence_missing',
    expectedStatus: 'NEEDS_EVIDENCE',
    expectedSearchCalls: 2,
    detailOverrides: { mpn: '', title: `STIHL ${formatPart(rankingTargets(loadCompactDiscoveryIndex({ compactIndexPath: COMPACT_INDEX_PATH, includeAmazonOnly: true }))[0].part_number)} replacement part` }
  });
  assert.equal(missing.report.evidence_recovery.needs_evidence, 1);
  assert.equal(missing.report.evidence_recovery.rejected, 0);
  assert.equal(missing.after.active, missing.before.active, 'Unproven evidence must never activate');
  assert.equal(missing.report.run_metrics.needs_evidence_remaining, 1);

  const wrong = await runEvidenceCase({
    batchId: 'p109d_evidence_wrong',
    expectedStatus: 'REJECTED',
    detailOverrides: { mpn: '99999999999', title: 'STIHL 9999 999 9999 Air Filter' }
  });
  assert.equal(wrong.report.evidence_recovery.rejected, 1);
  assert.equal(wrong.report.evidence_recovery.activated, 0);
  assert.equal(wrong.after.active, wrong.before.active, 'A rejected match must never be stored as ACTIVE');
});

test('109D — 5. combined_buyable_after_run equals persistent Amazon ∪ eBay, never the stale index size', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109d-combined-'));
  const tmpStore = path.join(tmpDir, 'ebay_offers.json');
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
  try {
    const offerA = makeOffer('99900110001', 'v1|960000001|0');
    const offerB = makeOffer('99900110002', 'v1|960000002|0');
    saveEbayOfferStoreStreaming(tmpStore, [offerA, offerB], { campaignId: CAMPAIGN });
    const amazonPart = '99900110001';
    const index = {
      stats: { indexed_targets: 0, combined_buyable_before: 3 },
      byPart: new Map(),
      byLookupMpn: new Map(),
      ebayParts: new Set([offerA.part_number, offerB.part_number]),
      // Simulates the stale in-memory set: its size (3) is not the persistent truth (2).
      combinedParts: new Set([offerA.part_number, offerB.part_number, '99900110003']),
      amazonParts: new Set([amazonPart])
    };
    const engine = makeEngine({
      tmpDir,
      tmpStore,
      client: makeClient(),
      batchId: 'p109d_combined'
    });
    const report = await engine.run({ index, sweepTasks: [], directParts: [], runSweeps: false });

    assert.equal(report.metrics.combined_buyable_after_run, 2, 'Amazon ∪ persistent eBay store must be 2');
    assert.notEqual(report.metrics.combined_buyable_after_run, index.combinedParts.size);
    assert.equal(report.metrics.combined_buyable_source, 'PERSISTENT_AMAZON_UNION_EBAY_STORE');
    assert.equal(report.metrics.combined_buyable_amazon_parts, 1);
    assert.equal(report.metrics.combined_buyable_ebay_parts, 2);
  } finally {
    process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
