/**
 * tests/phase109e_evidence_recovery.test.js
 *
 * STIHLDecoder — Fase 109E: Evidence Recovery Fix & Affiliate Growth.
 *
 * Regressions covered:
 *   1. A dead listing (getItem 404) is bought exactly once across consecutive
 *      runs; the second run reuses the negative evidence and repeats no
 *      alternative search.
 *   2. Negative evidence has per-failure retry windows and is cleared by new
 *      positive evidence.
 *   3. getItem failures are classified (terminal 404 vs transient 5xx vs 429).
 *   4. A legacy marketplace spelling ('NL') does not cause a spurious refetch;
 *      evidence from the *other* marketplace still does, and is counted.
 *   5. An alternative search is retried once its window has expired, so a
 *      candidate is never locked out permanently.
 *   6. The blocker classifier reports the actual first blocking condition with
 *      counts and GSC priority, and excludes resolved candidates.
 *   7. The 109E plan is coverage-aware, valid, expands both marketplaces with
 *      new proven sellers, and the GSC direct plan excludes researched parts.
 *   8. `--mode audit_evidence` classifies a real checkpoint file end-to-end.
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
  loadCompactDiscoveryIndex,
  normalizeMarketplaceId,
  EVIDENCE_ALTERNATIVE_SEARCH_TTL_MS
} from '../src/affiliate/EbayHighYieldDiscoveryEngine.js';
import {
  EbayEvidenceRegistry,
  classifyGetItemFailure,
  GET_ITEM_FAILURE_CODES,
  EBAY_EVIDENCE_TERMINAL_RETRY_MS,
  EBAY_EVIDENCE_TRANSIENT_RETRY_MS
} from '../src/affiliate/EbayEvidenceRegistry.js';
import {
  BLOCKER_TYPES,
  summarizeEvidenceBlockers,
  renderEvidenceBlockerTable
} from '../src/affiliate/EbayEvidenceBlockerClassifier.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { loadEbayStoreSummary, saveEbayOfferStoreStreaming } from '../src/affiliate/EbayOfferStore.js';
import { auditSweepPlan, validateBrowsePagination } from '../src/affiliate/EbayBrowsePagination.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'phase109_ebay_expansion.mjs');
const CAMPAIGN = '5339245312';
const COMPACT_INDEX_PATH = path.join(ROOT, 'output', 'phase109', 'compact_discovery_index.json');
const PLAN_109E_PATH = path.join(ROOT, 'output', 'phase109e', 'sweep_plan_109e.json');
const rssMb = () => Math.round(process.memoryUsage().rss / 1048576);
const prevCampaign = process.env.EBAY_EPN_CAMPAIGN_ID;

function emptySweep() {
  return { success: true, raw_count: 0, total: 0, summaries: [], errors: [] };
}

function makeClient({ calls, getItem = null, searchSweep = null } = {}) {
  return {
    preflight: () => ({ ready: true }),
    epnCampaignId: CAMPAIGN,
    getRateLimitQuota: async () => ({ status: 'OK', blocked: false, search_quota: { remaining: 5000 } }),
    searchSweep: async params => {
      if (calls) calls.search += 1;
      return searchSweep ? searchSweep(params) : emptySweep();
    },
    getItem: async (itemId, options) => {
      if (calls) calls.get_item += 1;
      return getItem
        ? getItem(itemId, options)
        : { success: false, item: null, cached: false, errors: ['eBay getItem returned HTTP 404'], http_status: 404 };
    }
  };
}

function makeEngine({ tmpDir, tmpStore, client, batchId, evidencePath, extra = {} }) {
  return new EbayHighYieldDiscoveryEngine({
    apiClient: client,
    storePath: tmpStore,
    outDir: tmpDir,
    batchId,
    batchDelayMs: 0,
    skipQuotaCheck: true,
    memoryBudgetMb: Math.max(512, rssMb() + 250),
    maxExtraRssMb: 250,
    evidencePath,
    shippingEvidencePath: path.join(tmpDir, 'ebay_shipping_evidence.json'),
    logger: () => {},
    ...extra
  });
}

/**
 * Index with `count` GSC-priority zero-link parts, so the batch selection can
 * be tested without the production catalogue.
 */
function fakeGscIndex(count, { active = [] } = {}) {
  const byPart = new Map();
  for (let i = 0; i < count; i += 1) {
    const partNumber = String(10000000000 + i);
    byPart.set(partNumber, {
      part_number: partNumber,
      part_name: `GSC onderdeel ${i}`,
      category: 'filters',
      is_zero_link: !active.includes(partNumber),
      already_researched_direct: false,
      in_142_needs_evidence: false,
      gsc_priority_model: true,
      gsc_priority_models: ['MS 261'],
      gsc_score: 500 - i,
      models: ['MS 261'],
      model_count: 1,
      is_repair_wear: false,
      ghs_source_url: null,
      validated_gtins: [],
      verified_replacements: []
    });
  }
  return {
    stats: {
      catalog_total: count,
      combined_buyable_before: active.length,
      zero_link_before: count - active.length,
      indexed_targets: byPart.size,
      indexed_lookup_mpns: 0
    },
    byPart,
    byLookupMpn: new Map(),
    ebayParts: new Set(active),
    amazonParts: new Set(),
    combinedParts: new Set(active)
  };
}

function emptyStorePath(tmpDir) {
  const tmpStore = path.join(tmpDir, 'gsc_store.json');
  saveEbayOfferStoreStreaming(tmpStore, [], { campaignId: CAMPAIGN });
  return tmpStore;
}

function prepareWorkspace(prefix) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const tmpStore = path.join(tmpDir, 'ebay_offers.json');
  fs.copyFileSync(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'), tmpStore);
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
  const index = loadCompactDiscoveryIndex({
    compactIndexPath: COMPACT_INDEX_PATH,
    ebayStorePath: tmpStore,
    includeAmazonOnly: true
  });
  const target = [...index.byPart.values()]
    .filter(entry => entry.is_zero_link && entry.category === 'filters' && entry.models.length > 0)[0];
  assert.ok(target, 'Expected a zero-link filter target in the compact index');
  return { tmpDir, tmpStore, index, target, evidencePath: path.join(tmpDir, 'ebay_evidence_registry.json') };
}

function detailFor(partNumber, itemId, marketplace = 'EBAY_NL', overrides = {}) {
  const domain = marketplace === 'EBAY_DE' ? 'www.ebay.de' : 'www.ebay.nl';
  return {
    item_id: itemId,
    marketplace,
    title: `Original STIHL ${partNumber} Air Filter`,
    mpn: partNumber,
    brand: 'STIHL',
    manufacturer: 'STIHL',
    aspects: [],
    shipping_options: [{ shipToLocations: ['NL'], shippingCost: { value: 4.95, currency: 'EUR' } }],
    affiliate_url: `https://${domain}/itm/${String(itemId).replace(/\D/g, '')}?campid=${CAMPAIGN}`,
    price: 21.5,
    currency: 'EUR',
    condition: 'NEW',
    seller_name: 'daltonsatvs',
    fetched_at: new Date().toISOString(),
    ...overrides
  };
}

test('109E — 1. A dead listing is bought once, not on every consecutive run', async () => {
  const { tmpDir, tmpStore, index, target, evidencePath } = prepareWorkspace('p109e-dead-listing-');
  try {
    const itemId = 'v1|910000001|0';
    const seed = [{ part_number: target.part_number, marketplace: 'EBAY_NL', item_id: itemId }];
    const calls = { get_item: 0, search: 0 };

    const first = await makeEngine({
      tmpDir,
      tmpStore,
      client: makeClient({ calls }),
      batchId: 'p109e_dead',
      evidencePath
    }).run({ index, sweepTasks: [], directParts: [], runSweeps: false, runEvidenceRecovery: true, seedNeedsEvidence: seed });

    assert.equal(calls.get_item, 1, 'The first run buys the missing detail exactly once');
    assert.equal(first.evidence_recovery.detail_unavailable, 1);
    assert.equal(first.evidence_recovery.get_item_failures[GET_ITEM_FAILURE_CODES.ITEM_NOT_FOUND], 1);
    assert.equal(first.evidence_recovery.alternative_searches, 2, 'Both marketplaces are searched once');
    assert.ok(calls.search >= 2);

    // The negative record must be on disk before the next run starts.
    const stored = JSON.parse(fs.readFileSync(evidencePath, 'utf8'));
    assert.equal(stored.items[itemId].available, false);
    assert.equal(stored.items[itemId].reason, GET_ITEM_FAILURE_CODES.ITEM_NOT_FOUND);

    const searchesAfterFirst = calls.search;
    const second = await makeEngine({
      tmpDir,
      tmpStore,
      client: makeClient({ calls }),
      batchId: 'p109e_dead',
      evidencePath
    }).run({ index, sweepTasks: [], directParts: [], runSweeps: false, runEvidenceRecovery: true, seedNeedsEvidence: seed });

    assert.equal(calls.get_item, 1, 'The second run must not buy the same dead listing again');
    assert.equal(calls.search, searchesAfterFirst, 'An unchanged alternative search is not repeated');
    assert.equal(second.evidence_recovery.detail_unavailable_cached, 1);
    assert.equal(second.evidence_recovery.detail_fetched, 0);
    assert.equal(second.evidence_recovery.alternative_searches, 0);
    assert.equal(second.evidence_recovery.alternative_searches_skipped, 1);
    assert.ok(second.evidence_recovery.browse_calls_saved >= 2, 'The saved calls are reported');

    const resolution = second.needs_evidence_resolutions[`${target.part_number}|EBAY_NL|${itemId}`];
    assert.ok(resolution, 'The candidate stays in the checkpoint with a resolution');
    assert.equal(resolution.status, 'NEEDS_EVIDENCE');
    assert.equal(resolution.get_item_unavailable_reason, GET_ITEM_FAILURE_CODES.ITEM_NOT_FOUND);
    assert.ok(resolution.alternative_search?.marketplaces?.includes('EBAY_NL'));
  } finally {
    process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('109E — 2. Negative evidence has real retry windows and is cleared by positive evidence', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109e-negative-'));
  try {
    const evidencePath = path.join(tmpDir, 'registry.json');
    const registry = new EbayEvidenceRegistry({ path: evidencePath });
    const now = Date.parse('2026-12-07T00:00:00.000Z');
    registry.recordUnavailable('v1|1|0', {
      reason: GET_ITEM_FAILURE_CODES.ITEM_NOT_FOUND,
      marketplace: 'EBAY_NL',
      retryAfterMs: EBAY_EVIDENCE_TERMINAL_RETRY_MS,
      now
    });

    assert.equal(registry.get('v1|1|0', { now }), null, 'A negative record is never returned as detail');
    assert.equal(registry.isUnavailable('v1|1|0', { now: now + 60_000 })?.reason, GET_ITEM_FAILURE_CODES.ITEM_NOT_FOUND);
    assert.equal(
      registry.isUnavailable('v1|1|0', { now: now + EBAY_EVIDENCE_TERMINAL_RETRY_MS + 1 }),
      null,
      'A terminal failure is retried after its window'
    );

    registry.record('v1|1|0', detailFor('11230071061', 'v1|1|0'));
    assert.equal(registry.isUnavailable('v1|1|0', { now: now + 60_000 }), null, 'Positive evidence clears the negative record');
    assert.ok(registry.get('v1|1|0', { now: Date.now() }).mpn, 'The positive detail is usable');

    registry.save(evidencePath);
    const reloaded = new EbayEvidenceRegistry({ path: evidencePath });
    assert.ok(reloaded.summary().size >= 1);
    assert.equal(reloaded.stats.negative_recorded, 0, 'Load starts with clean counters');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('109E — 3. getItem failures are classified into terminal and transient windows', () => {
  const notFound = classifyGetItemFailure({ success: false, http_status: 404, errors: ['eBay getItem returned HTTP 404'] });
  assert.equal(notFound.code, GET_ITEM_FAILURE_CODES.ITEM_NOT_FOUND);
  assert.equal(notFound.terminal, true);
  assert.equal(notFound.retry_after_ms, EBAY_EVIDENCE_TERMINAL_RETRY_MS);

  const noItem = classifyGetItemFailure({ success: false, errors: ['eBay getItem returned no item.'] });
  assert.equal(noItem.code, GET_ITEM_FAILURE_CODES.ITEM_NOT_FOUND);

  const unparseable = classifyGetItemFailure({ success: false, errors: ['eBay getItem response could not be parsed.'] });
  assert.equal(unparseable.code, GET_ITEM_FAILURE_CODES.ITEM_UNPARSEABLE);
  assert.equal(unparseable.terminal, true);

  const transient = classifyGetItemFailure({ success: false, http_status: 503, errors: ['eBay getItem request failed.'] });
  assert.equal(transient.code, GET_ITEM_FAILURE_CODES.TRANSIENT_ERROR);
  assert.equal(transient.terminal, false);
  assert.equal(transient.retry_after_ms, EBAY_EVIDENCE_TRANSIENT_RETRY_MS);

  const rateLimited = classifyGetItemFailure({ success: false, http_status: 429, errors: ['HTTP 429'] });
  assert.equal(rateLimited.code, GET_ITEM_FAILURE_CODES.RATE_LIMITED);
  assert.equal(rateLimited.terminal, false);

  const config = classifyGetItemFailure({ success: false, errors: ['eBay Browse API not configured.'] });
  assert.equal(config.code, GET_ITEM_FAILURE_CODES.CONFIGURATION_MISSING);
});

test('109E — 4. Marketplace identity is normalized, but cross-marketplace evidence still refetches', async () => {
  const { tmpDir, tmpStore, index, target, evidencePath } = prepareWorkspace('p109e-marketplace-');
  try {
    const calls = { get_item: 0, search: 0 };
    const itemId = 'v1|920000001|0';
    const registry = new EbayEvidenceRegistry({ path: evidencePath });
    registry.record(itemId, detailFor(target.part_number, itemId, 'EBAY_NL'));
    registry.save(evidencePath);

    // A legacy checkpoint can call the same marketplace 'NL'; that is the same
    // listing and must not cause a refetch.
    const legacy = await makeEngine({
      tmpDir,
      tmpStore,
      client: makeClient({ calls }),
      batchId: 'p109e_legacy_marketplace',
      evidencePath
    }).run({
      index,
      sweepTasks: [],
      directParts: [],
      runSweeps: false,
      runEvidenceRecovery: true,
      seedNeedsEvidence: [{ part_number: target.part_number, marketplace: 'NL', item_id: itemId }]
    });
    assert.equal(calls.get_item, 0, 'A marketplace alias reuses the stored detail');
    assert.equal(legacy.evidence_recovery.evidence_reused, 1);
    assert.equal(legacy.evidence_recovery.marketplace_mismatch_refetch, 0);
    assert.equal(legacy.evidence_recovery.activated, 1);
    assert.ok(legacy.needs_evidence_resolutions[`${target.part_number}|EBAY_NL|${itemId}`]);
    assert.equal(normalizeMarketplaceId('ebay-NL'), 'EBAY_NL');

    // Evidence stored for another marketplace proves nothing about this
    // listing. Phase 109F: that is a deterministic fact, so the pair is not
    // bought again on every run (it used to be one getItem per run forever).
    const otherPart = [...index.byPart.values()]
      .filter(entry => entry.is_zero_link && entry.category === 'filters' && entry.part_number !== target.part_number)[0];
    const otherItem = 'v1|920000002|0';
    const deRegistryPath = path.join(tmpDir, 'de_registry.json');
    const deRegistry = new EbayEvidenceRegistry({ path: deRegistryPath });
    deRegistry.record(otherItem, detailFor(otherPart.part_number, otherItem, 'EBAY_DE'));
    deRegistry.save(deRegistryPath);
    const crossCalls = { get_item: 0, search: 0 };
    const cross = await makeEngine({
      tmpDir,
      tmpStore,
      client: makeClient({
        calls: crossCalls,
        getItem: async (id) => ({ success: true, item: detailFor(otherPart.part_number, id, 'EBAY_NL') })
      }),
      batchId: 'p109e_cross_marketplace',
      evidencePath: deRegistryPath
    }).run({
      index,
      sweepTasks: [],
      directParts: [],
      runSweeps: false,
      runEvidenceRecovery: true,
      seedNeedsEvidence: [{ part_number: otherPart.part_number, marketplace: 'EBAY_NL', item_id: otherItem }]
    });
    assert.equal(crossCalls.get_item, 0, 'A fresh cross-marketplace detail is not re-bought');
    assert.equal(cross.evidence_recovery.marketplace_mismatch_cached, 1);
    assert.equal(cross.evidence_recovery.marketplace_mismatch_refetch, 0);
    assert.equal(
      cross.needs_evidence_resolutions[`${otherPart.part_number}|EBAY_NL|${otherItem}`].status,
      'NEEDS_EVIDENCE',
      'The candidate stays blocked instead of being rejected'
    );
  } finally {
    process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('109E — 5. An alternative search is retried after its window expires', async () => {
  const { tmpDir, tmpStore, index, target, evidencePath } = prepareWorkspace('p109e-search-window-');
  try {
    const itemId = 'v1|930000001|0';
    const seed = [{ part_number: target.part_number, marketplace: 'EBAY_NL', item_id: itemId }];
    const firstCalls = { get_item: 0, search: 0 };
    await makeEngine({
      tmpDir,
      tmpStore,
      client: makeClient({ calls: firstCalls }),
      batchId: 'p109e_search_window',
      evidencePath
    }).run({ index, sweepTasks: [], directParts: [], runSweeps: false, runEvidenceRecovery: true, seedNeedsEvidence: seed });

    // Age the recorded search beyond the freshness window.
    const progressPath = path.join(tmpDir, 'batches', 'p109e_search_window_progress.json');
    const progress = JSON.parse(fs.readFileSync(progressPath, 'utf8'));
    const key = `${target.part_number}|EBAY_NL|${itemId}`;
    progress.needs_evidence_resolutions[key].alternative_search = {
      at: new Date(Date.now() - EVIDENCE_ALTERNATIVE_SEARCH_TTL_MS - 60_000).toISOString(),
      marketplaces: ['EBAY_NL', 'EBAY_DE']
    };
    fs.writeFileSync(progressPath, JSON.stringify(progress, null, 2));

    const secondCalls = { get_item: 0, search: 0 };
    const second = await makeEngine({
      tmpDir,
      tmpStore,
      client: makeClient({ calls: secondCalls }),
      batchId: 'p109e_search_window',
      evidencePath
    }).run({ index, sweepTasks: [], directParts: [], runSweeps: false, runEvidenceRecovery: true, seedNeedsEvidence: seed });

    assert.equal(secondCalls.get_item, 0, 'The negative record still prevents a getItem refetch');
    assert.equal(second.evidence_recovery.alternative_searches, 2, 'Expired search memory is retried');
    assert.equal(second.evidence_recovery.alternative_searches_skipped, 0);
    assert.equal(secondCalls.search, 2);
  } finally {
    process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('109E — 6. Blocker classification reports the first blocking condition with GSC priority', () => {
  const candidates = [
    { part_number: '11111111111', marketplace: 'EBAY_NL', item_id: null },
    { part_number: '22222222222', marketplace: 'EBAY_NL', item_id: 'v1|1|0' },
    { part_number: '33333333333', marketplace: 'EBAY_DE', item_id: 'v1|2|0' },
    { part_number: '44444444444', marketplace: 'EBAY_NL', item_id: 'v1|3|0' },
    { part_number: '55555555555', marketplace: 'EBAY_NL', item_id: 'v1|4|0' },
    { part_number: '66666666666', marketplace: 'EBAY_NL', item_id: 'v1|5|0' }
  ];
  const resolutions = {
    '22222222222|EBAY_NL|v1|1|0': { status: 'NEEDS_EVIDENCE', get_item_unavailable_reason: 'ITEM_NOT_FOUND' },
    '33333333333|EBAY_DE|v1|2|0': { status: 'NEEDS_EVIDENCE', first_blocking_step: 'SHIPPING_NOT_CONFIRMED', reason_codes: ['SHIPPING_NOT_CONFIRMED'] },
    '44444444444|EBAY_NL|v1|3|0': { status: 'NEEDS_EVIDENCE', first_blocking_step: 'PRODUCT_IDENTITY_EVIDENCE_MISSING', reason_codes: ['TITLE_ONLY_NEEDS_EVIDENCE'] },
    '55555555555|EBAY_NL|v1|4|0': { status: 'NEEDS_EVIDENCE', reason_codes: ['CONFLICTING_MPN'] },
    '66666666666|EBAY_NL|v1|5|0': { status: 'ACTIVE' }
  };
  const gscByPart = new Map([
    ['33333333333', { gscPriority: true, models: ['MS 261'] }],
    ['44444444444', { gscPriority: true, models: ['MS 261', 'MS 362'] }]
  ]);
  const summary = summarizeEvidenceBlockers(candidates, resolutions, { gscByPart });

  assert.equal(summary.candidates_total, 6);
  assert.equal(summary.resolved_candidates, 1);
  assert.equal(summary.open_candidates, 5);
  assert.equal(summary.gsc_priority_open, 2);
  const counts = Object.fromEntries(summary.by_blocker.map(row => [row.blocker, row.count]));
  assert.equal(counts[BLOCKER_TYPES.LISTING_REFERENCE_MISSING], 1);
  assert.equal(counts[BLOCKER_TYPES.LISTING_UNAVAILABLE], 1);
  assert.equal(counts[BLOCKER_TYPES.SHIPPING_NOT_CONFIRMED], 1);
  assert.equal(counts[BLOCKER_TYPES.PRODUCT_IDENTITY_EVIDENCE_MISSING], 1);
  assert.equal(counts[BLOCKER_TYPES.CONFLICTING_EVIDENCE], 1);

  const shipping = summary.by_blocker.find(row => row.blocker === BLOCKER_TYPES.SHIPPING_NOT_CONFIRMED);
  assert.equal(shipping.gsc_priority_count, 1);
  assert.deepEqual(shipping.gsc_priority_models, [{ model: 'MS 261', count: 1 }]);
  assert.equal(shipping.automatic, true, 'Shipping can be resolved automatically');

  const conflict = summary.by_blocker.find(row => row.blocker === BLOCKER_TYPES.CONFLICTING_EVIDENCE);
  assert.equal(conflict.automatic, false, 'A conflicting MPN needs adjudication, not a relaxed gate');

  const table = renderEvidenceBlockerTable(summary);
  assert.match(table, /NL-verzending niet bevestigd/);
  assert.match(table, /Tegenstrijdig bewijs/);
});

test('109E — 7. The 109E plan is coverage-aware, expands both marketplaces and excludes researched GSC parts', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109e-plan-'));
  try {
    const engine = new EbayHighYieldDiscoveryEngine({
      apiClient: new EbayBrowseApiClient({ epnCampaignId: CAMPAIGN, mockToken: 'plan' }),
      outDir: tmpDir
    });
    const full = engine.buildPhase109ESweepTasks({ priorDoneSweeps: {} });
    const daltonGroup = 'EBAY_NL|daltonsatvs|STIHL';
    const daltonOffsets = full
      .filter(task => task.pagination_group === daltonGroup)
      .sort((a, b) => a.offset - b.offset)
      .map(task => task.offset);
    assert.deepEqual(daltonOffsets, [0, 200, 400, 600, 800, 1000, 1200, 1400, 1600, 1800]);

    const done = {};
    daltonOffsets.forEach((offset, index) => {
      done[`p${index}`] = {
        status: 'DONE',
        marketplace: 'EBAY_NL',
        seller: 'daltonsatvs',
        query: 'STIHL',
        offset,
        limit: 200,
        raw_count: 200,
        total: 5000
      };
    });
    const continued = engine.buildPhase109ESweepTasks({ priorDoneSweeps: done })
      .filter(task => task.pagination_group === daltonGroup);
    assert.equal(continued.length, 0, 'A fully proven range is never researched again');

    const partial = engine.buildPhase109ESweepTasks({ priorDoneSweeps: { a: done.p0, b: done.p1 } })
      .filter(task => task.pagination_group === daltonGroup)
      .sort((a, b) => a.offset - b.offset);
    assert.deepEqual(partial.map(task => task.offset), [400, 600, 800, 1000, 1200, 1400, 1600, 1800]);

    const plan = JSON.parse(fs.readFileSync(PLAN_109E_PATH, 'utf8'));
    assert.equal(plan.phase, '109E');
    assert.equal(plan.goal_unique_buyable_parts, 7500);
    assert.equal(plan.validation.valid, true);
    assert.equal(plan.validation.invalid_pages, 0);
    const audit = auditSweepPlan(plan.sweeps);
    assert.equal(audit.valid, true, JSON.stringify({ invalid: audit.invalid[0], gaps: audit.gaps[0] }));
    for (const task of plan.sweeps) {
      assert.match(task.id, /^109E:/);
      assert.equal(validateBrowsePagination(task).valid, true, `${task.id} has invalid pagination`);
    }
    const marketplaces = new Set(plan.sweeps.map(task => task.marketplace));
    assert.deepEqual([...marketplaces].sort(), ['EBAY_DE', 'EBAY_NL']);
    const nlSellers = new Set(plan.sweeps.filter(task => task.marketplace === 'EBAY_NL').map(task => task.seller));
    for (const seller of ['daltonsatvs', 'hatch4045', 'sawpartsbybechtold', 'hsparts1', 'saegenspezi_de']) {
      assert.ok(nlSellers.has(seller), `The 109E plan must expand proven seller ${seller}`);
    }
    assert.ok(plan.gsc_direct_plan.total_eligible > 0);
    assert.ok(plan.gsc_direct_plan.by_model.length > 0);
    const directParts = plan.gsc_direct_plan.sample_parts.map(part => part.part_number);
    assert.equal(new Set(directParts).size, directParts.length, 'The GSC direct plan has no duplicate parts');

    const fakeIndex = {
      byPart: new Map([
        ['11111111111', {
          part_number: '11111111111', part_name: 'Cover', category: 'covers', is_zero_link: true,
          already_researched_direct: false, in_142_needs_evidence: false, gsc_priority_model: true,
          gsc_score: 42, gsc_priority_models: ['MS 261'], models: ['MS 261'], model_count: 1,
          is_repair_wear: false, ghs_source_url: null, validated_gtins: [], verified_replacements: []
        }],
        ['22222222222', {
          part_number: '22222222222', part_name: 'Cover', category: 'covers', is_zero_link: true,
          already_researched_direct: true, in_142_needs_evidence: false, gsc_priority_model: true,
          gsc_score: 90, gsc_priority_models: ['MS 362'], models: ['MS 362'], model_count: 1,
          is_repair_wear: false, ghs_source_url: null, validated_gtins: [], verified_replacements: []
        }],
        ['33333333333', {
          part_number: '33333333333', part_name: 'Cover', category: 'covers', is_zero_link: true,
          already_researched_direct: false, in_142_needs_evidence: false, gsc_priority_model: false,
          gsc_score: 0, gsc_priority_models: [], models: [], model_count: 0,
          is_repair_wear: false, ghs_source_url: null, validated_gtins: [], verified_replacements: []
        }]
      ])
    };
    const direct = engine.buildPhase109EDirectParts(fakeIndex);
    assert.deepEqual(direct.parts.map(part => part.part_number), ['11111111111']);
    assert.equal(direct.total_eligible, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('109E — 8. audit_evidence classifies a real checkpoint file into per-blocker counts', () => {
  const fixtureDir = path.join(ROOT, 'output', 'phase109e', 'batches');
  const fixturePath = path.join(fixtureDir, 'phase109e_audit_fixture_progress.json');
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109e-audit-'));
  fs.mkdirSync(fixtureDir, { recursive: true });
  fs.writeFileSync(fixturePath, JSON.stringify({
    batch_id: 'phase109e_audit_fixture',
    needs_evidence_candidates: [
      { part_number: '11230071061', marketplace: 'NL', item_id: 'v1|1|0', first_blocking_step: 'SHIPPING_NOT_CONFIRMED' },
      { part_number: '11230071062', marketplace: 'EBAY_NL', item_id: 'v1|2|0' },
      { part_number: '11230071063', marketplace: 'EBAY_NL', item_id: 'v1|3|0' }
    ],
    needs_evidence_resolutions: {
      '11230071062|EBAY_NL|v1|2|0': { status: 'NEEDS_EVIDENCE', get_item_unavailable_reason: 'ITEM_NOT_FOUND' },
      '11230071063|EBAY_NL|v1|3|0': { status: 'NEEDS_EVIDENCE', reason_codes: ['CONFLICTING_MPN'] }
    }
  }, null, 2));

  try {
    const stdout = execFileSync(process.execPath, [
      SCRIPT, '--mode', 'audit_evidence', '--phase', '109e', '--out-dir', outDir
    ], { cwd: ROOT, encoding: 'utf8' });
    const printed = JSON.parse(stdout);
    assert.equal(printed.status, 'OK');
    assert.equal(printed.browse_calls, 0, 'The audit spends no Browse call');

    const written = JSON.parse(fs.readFileSync(path.join(outDir, 'NEEDS_EVIDENCE_BLOCKERS.json'), 'utf8'));
    assert.equal(written.source, 'REAL_PRODUCTION_CHECKPOINTS');
    // The audit reads every real checkpoint on this host, so the fixture is
    // classified next to the production backlog instead of replacing it.
    assert.ok(written.candidates_total >= 3);
    assert.ok(written.open_candidates >= 3);
    const counts = Object.fromEntries(written.by_blocker.map(row => [row.blocker, row.count]));
    assert.ok(counts[BLOCKER_TYPES.SHIPPING_NOT_CONFIRMED] >= 1);
    assert.ok(counts[BLOCKER_TYPES.LISTING_UNAVAILABLE] >= 1);
    assert.ok(counts[BLOCKER_TYPES.CONFLICTING_EVIDENCE] >= 1);
    const markdown = fs.readFileSync(path.join(outDir, 'NEEDS_EVIDENCE_BLOCKERS.md'), 'utf8');
    assert.match(markdown, /NEEDS_EVIDENCE-blokkades/);
    assert.match(markdown, /NL-verzending niet bevestigd/);
  } finally {
    fs.rmSync(fixturePath, { force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test('109E.1 — 9. Consecutive runs continue through 250 GSC parts in batches of 100', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109e-gsc-progression-'));
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
  try {
    const tmpStore = emptyStorePath(tmpDir);
    const index = fakeGscIndex(250);
    const calls = { get_item: 0, search: 0 };
    const engine = makeEngine({
      tmpDir,
      tmpStore,
      client: makeClient({ calls }),
      batchId: 'p109e_gsc_progression',
      evidencePath: path.join(tmpDir, 'evidence.json')
    });

    const plans = [];
    for (let run = 0; run < 3; run += 1) {
      const report = await engine.run({
        index,
        sweepTasks: [],
        directParts: [],
        gscDirectPartsMax: 100,
        runSweeps: false
      });
      plans.push(report.gsc_direct_plan);
    }

    assert.deepEqual(plans.map(plan => plan.selected_total), [100, 100, 50], 'Each run takes the next unresearched batch');
    assert.deepEqual(plans.map(plan => plan.total_eligible), [250, 150, 50], 'The eligible pool shrinks by exactly the processed parts');
    const batches = plans.map(plan => new Set(plan.selected_parts));
    assert.equal([...batches[0]].filter(pn => batches[1].has(pn)).length, 0, 'Run 2 must not repeat run 1');
    assert.equal([...batches[1]].filter(pn => batches[2].has(pn)).length, 0, 'Run 3 must not repeat run 2');
    assert.equal(new Set(plans.flatMap(plan => plan.selected_parts)).size, 250, 'All 250 parts are covered exactly once');
    assert.equal(calls.search, 500, '250 parts × 2 marketplaces: no part is searched twice');
    assert.equal(calls.get_item, 0);

    const progress = JSON.parse(fs.readFileSync(path.join(tmpDir, 'batches', 'p109e_gsc_progression_progress.json'), 'utf8'));
    assert.equal(progress.done_direct_parts.length, 250);
    assert.equal(progress.api_calls.direct_searches, 500);
    assert.equal(progress.gsc_direct_plan.selection_rule, 'EXCLUDES_CHECKPOINT_DONE_AND_ACTIVE_BUY_LINKS');

    // A part that already has a buy link is excluded before truncation as well.
    const withActive = fakeGscIndex(5, { active: ['10000000000'] });
    const selection = engine.buildPhase109EDirectParts(withActive, { maxParts: 10 });
    assert.equal(selection.total_eligible, 4);
    assert.equal(selection.parts.some(part => part.part_number === '10000000000'), false);
  } finally {
    process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('109E.1 — 10. GSC parts are processed before an open sweep backlog can spend the budget', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109e-gsc-first-'));
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
  try {
    const tmpStore = emptyStorePath(tmpDir);
    const index = fakeGscIndex(40);
    const sweepTasks = Array.from({ length: 25 }, (_, i) => ({
      id: `sweep_${i}`,
      pagination_group: `EBAY_NL|proven_seller|STIHL`,
      marketplace: i % 2 === 0 ? 'EBAY_NL' : 'EBAY_DE',
      seller: 'proven_seller',
      query: 'STIHL',
      offset: (i % 10) * 200,
      limit: 200,
      route: 'SELLER_proven_seller',
      base_priority: 100
    }));
    const calls = { get_item: 0, search: 0 };
    const engine = makeEngine({
      tmpDir,
      tmpStore,
      client: makeClient({ calls }),
      batchId: 'p109e_gsc_first',
      evidencePath: path.join(tmpDir, 'evidence.json'),
      extra: { maxApiCallsThisRun: 20, maxSweeps: 25 }
    });

    const report = await engine.run({
      index,
      sweepTasks,
      directParts: [],
      gscDirectPartsMax: 10,
      runSweeps: true
    });
    const progress = JSON.parse(fs.readFileSync(path.join(tmpDir, 'batches', 'p109e_gsc_first_progress.json'), 'utf8'));

    assert.equal(progress.gsc_direct_plan.selected_total, 10);
    assert.equal(progress.done_direct_parts.length, 10, 'All 10 selected GSC parts are processed');
    assert.equal(progress.api_calls.direct_searches, 20, '20 calls: 10 parts × 2 marketplaces');
    assert.equal(progress.api_calls.sweep_searches, 0, 'The GSC stage claimed the budget before any sweep');
    assert.equal(calls.search, 20);
    assert.equal(report.stopped, 'CALL_BUDGET_REACHED');
    assert.equal(report.run_metrics.total_browse_calls, 20);
    assert.equal(report.complete, false, 'A budget stop is never reported as complete');
  } finally {
    process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
