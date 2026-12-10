/**
 * tests/phase109f_expansion.test.js
 *
 * STIHLDecoder — Fase 109F: High-Yield Affiliate Expansion.
 *
 * Regressions covered:
 *   1. The 109F plan only contains proven-but-never-swept sellers, in both
 *      marketplaces, with valid Browse pagination and coverage-aware pages.
 *   2. Its OEM prefixes are disjoint from the 109B/109E prefixes: no already
 *      researched search page is planned again.
 *   3. Routes are ordered by expected new buyable parts per Browse call, and a
 *      measured zero-yield route loses to an unmeasured one.
 *   4. Every getItem attempt is classified per item (new evidence, cache hit,
 *      expired cache, marketplace mismatch, dead listing, missing id, repeat).
 *   5. A marketplace mismatch is not re-bought on consecutive runs.
 *   6. A SHIPPING_NOT_CONFIRMED candidate is resolved by the deliveryCountry:NL
 *      search for the exact listing — and only with confirmed filter evidence.
 *   7. The Amazon audit activates nothing without confirmed NL delivery.
 *   8. `--mode build_109f_plan` writes a valid plan and expansion document.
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
  EVIDENCE_ALTERNATIVE_SEARCH_TTL_MS,
  PHASE109B_OEM_SWEEP_TERMS,
  PHASE109B_SELLER_ROUTES,
  PHASE109D_SELLER_ROUTES,
  PHASE109E_OEM_SWEEP_TERMS,
  PHASE109E_SELLER_ROUTES,
  PHASE109F_OEM_SWEEP_TERMS,
  PHASE109F_SELLER_ROUTES
} from '../src/affiliate/EbayHighYieldDiscoveryEngine.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import {
  classifyGetItemAttempt,
  GET_ITEM_DIAGNOSIS_OUTCOMES,
  summarizeGetItemDiagnosis
} from '../src/affiliate/GetItemWasteDiagnosis.js';
import { analyzeAmazonCandidates } from '../src/affiliate/AmazonCandidateAudit.js';
import { auditSweepPlan, validateBrowsePagination } from '../src/affiliate/EbayBrowsePagination.js';
import { loadEbayStoreSummary, saveEbayOfferStoreStreaming } from '../src/affiliate/EbayOfferStore.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'phase109_ebay_expansion.mjs');
const CAMPAIGN = '5339245312';
const rssMb = () => Math.round(process.memoryUsage().rss / 1048576);
const prevCampaign = process.env.EBAY_EPN_CAMPAIGN_ID;

const ALL_SELLER_ROUTES = [PHASE109B_SELLER_ROUTES, PHASE109D_SELLER_ROUTES, PHASE109E_SELLER_ROUTES];

function routedSellers() {
  const sellers = new Set();
  for (const routes of ALL_SELLER_ROUTES) {
    for (const marketplace of Object.keys(routes)) {
      for (const spec of routes[marketplace]) sellers.add(spec.seller);
    }
  }
  return sellers;
}

function makePlanner() {
  const client = new EbayBrowseApiClient({ epnCampaignId: CAMPAIGN, mockToken: 'plan-build' });
  return new EbayHighYieldDiscoveryEngine({ apiClient: client });
}

function emptySweep() {
  return { success: true, raw_count: 0, total: 0, summaries: [], errors: [] };
}

function makeClient({ calls, getItem = null, searchItems = null } = {}) {
  return {
    preflight: () => ({ ready: true }),
    epnCampaignId: CAMPAIGN,
    getRateLimitQuota: async () => ({ status: 'OK', blocked: false, search_quota: { remaining: 5000 } }),
    searchSweep: async () => {
      if (calls) calls.search += 1;
      return emptySweep();
    },
    searchItems: async params => {
      if (calls) calls.search_items = (calls.search_items || 0) + 1;
      return searchItems ? searchItems(params) : { success: false, items: [], errors: ['not mocked'] };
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
 * Minimal index for the recovery tests: one zero-link part with a known MPN.
 */
function fakeIndex(partNumber, { category = 'filters', name = 'STIHL luchtfilter' } = {}) {
  const only = {
    part_number: partNumber,
    part_name: name,
    category,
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
  const byPart = new Map([[partNumber, only]]);
  return {
    stats: { catalog_total: 1, combined_buyable_before: 0, zero_link_before: 1, indexed_targets: 1, indexed_lookup_mpns: 0 },
    byPart,
    byLookupMpn: new Map([[partNumber, new Set([partNumber])]]),
    ebayParts: new Set(),
    amazonParts: new Set(),
    combinedParts: new Set()
  };
}

function emptyStore(tmpDir, name = 'store.json') {
  const tmpStore = path.join(tmpDir, name);
  saveEbayOfferStoreStreaming(tmpStore, [], { campaignId: CAMPAIGN });
  return tmpStore;
}

test('109F — 1. The plan only deepens proven sellers that no earlier route ever swept', () => {
  const engine = makePlanner();
  const tasks = engine.buildPhase109FSweepTasks({ priorDoneSweeps: {} });
  assert.ok(tasks.length > 0, 'The plan is not empty');

  const routed = routedSellers();
  for (const spec of [...PHASE109F_SELLER_ROUTES.EBAY_NL, ...PHASE109F_SELLER_ROUTES.EBAY_DE]) {
    assert.equal(routed.has(spec.seller), false, `${spec.seller} must be a new seller route`);
  }

  const marketplaces = new Set(tasks.map(task => task.marketplace));
  assert.deepEqual([...marketplaces].sort(), ['EBAY_DE', 'EBAY_NL']);

  const planAudit = auditSweepPlan(tasks);
  assert.equal(planAudit.valid, true, 'The plan has no invalid pages, gaps, overlaps or duplicates');
  for (const task of tasks) {
    assert.equal(task.phase, '109F');
    assert.equal(validateBrowsePagination({ offset: task.offset, limit: task.limit }).valid, true);
    assert.ok(Number.isFinite(task.expected_yield_prior), 'Every 109F route carries a yield prior');
  }
});

test('109F — 2. OEM prefixes are disjoint from 109B/109E, and DONE pages are never planned again', () => {
  const engine = makePlanner();
  const swept = new Set([...PHASE109B_OEM_SWEEP_TERMS, ...PHASE109E_OEM_SWEEP_TERMS].map(term => term.query));
  for (const term of PHASE109F_OEM_SWEEP_TERMS) {
    assert.equal(swept.has(term.query), false, `${term.query} was already swept`);
  }

  const spec = PHASE109F_SELLER_ROUTES.EBAY_NL[0];
  const firstTask = engine.buildPhase109FSweepTasks({ priorDoneSweeps: {} })
    .find(task => task.marketplace === 'EBAY_NL' && task.seller === spec.seller);
  assert.equal(firstTask.offset, 0);

  const doneId = firstTask.id;
  const withDone = engine.buildPhase109FSweepTasks({
    priorDoneSweeps: {
      [doneId]: {
        status: 'DONE',
        marketplace: 'EBAY_NL',
        seller: spec.seller,
        query: 'STIHL',
        offset: 0,
        limit: 200,
        raw_count: 200
      }
    }
  });
  const repeated = withDone.find(task => task.id === doneId);
  assert.equal(repeated, undefined, 'A DONE page is not planned again');
  const next = withDone.find(task => task.marketplace === 'EBAY_NL' && task.seller === spec.seller);
  assert.ok(next && next.offset >= 200, 'The plan continues after the proven page');
});

test('109F — 3. Routes are ordered by expected new buyable parts per Browse call', () => {
  const engine = makePlanner();
  const routeYields = {};
  const high = { route: 'SELLER_high', base_priority: 100, offset: 0, expected_yield_prior: 12 };
  const low = { route: 'SELLER_low', base_priority: 100, offset: 0, expected_yield_prior: 4 };
  const pending = [low, high];
  assert.equal(engine.pickNextSweepTask(pending, routeYields).route, 'SELLER_high', 'The higher prior wins at equal priority');

  // Once the high route provably yields nothing on two pages, it loses.
  routeYields.SELLER_high = { calls: 2, first_links: 0 };
  const pending2 = [structuredClone(high), structuredClone(low)];
  assert.equal(engine.pickNextSweepTask(pending2, routeYields).route, 'SELLER_low', 'A measured zero-yield route loses');

  // Legacy tasks (no prior) keep the Phase 109B–109E scoring.
  const legacyA = { route: 'A', base_priority: 200, offset: 0 };
  const legacyB = { route: 'B', base_priority: 100, offset: 0 };
  assert.equal(engine.pickNextSweepTask([legacyB, legacyA], {}).route, 'A');
});

test('109F — 4. Every getItem attempt is classified per item', () => {
  const now = Date.parse('2026-12-07T00:00:00.000Z');
  const fresh = { available: true, marketplace: 'EBAY_NL', fetched_at: new Date(now - 60_000).toISOString() };
  const stale = { available: true, marketplace: 'EBAY_NL', fetched_at: new Date(now - 8 * 24 * 3600_000).toISOString() };

  assert.equal(classifyGetItemAttempt({ itemId: null, marketplace: 'EBAY_NL', now }).outcome, GET_ITEM_DIAGNOSIS_OUTCOMES.MISSING_ITEM_ID);
  assert.equal(
    classifyGetItemAttempt({ itemId: 'v1|1|0', marketplace: 'EBAY_NL', storedDetail: fresh, now }).outcome,
    GET_ITEM_DIAGNOSIS_OUTCOMES.CACHE_HIT
  );
  assert.equal(
    classifyGetItemAttempt({ itemId: 'v1|1|0', marketplace: 'EBAY_NL', storedDetail: stale, now }).outcome,
    GET_ITEM_DIAGNOSIS_OUTCOMES.CACHE_EXPIRED
  );
  const mismatch = classifyGetItemAttempt({
    itemId: 'v1|1|0',
    marketplace: 'EBAY_NL',
    storedDetail: { ...fresh, marketplace: 'EBAY_DE' },
    now
  });
  assert.equal(mismatch.outcome, GET_ITEM_DIAGNOSIS_OUTCOMES.MARKETPLACE_MISMATCH);
  assert.equal(mismatch.needs_call, false, 'A fresh mismatch is never bought again');
  assert.equal(
    classifyGetItemAttempt({
      itemId: 'v1|1|0',
      marketplace: 'EBAY_NL',
      unavailable: { unavailable: true, reason: 'ITEM_NOT_FOUND' },
      now
    }).outcome,
    GET_ITEM_DIAGNOSIS_OUTCOMES.KNOWN_UNAVAILABLE
  );
  assert.equal(
    classifyGetItemAttempt({ itemId: 'v1|1|0', marketplace: 'EBAY_NL', storedDetail: null, now }).outcome,
    GET_ITEM_DIAGNOSIS_OUTCOMES.NEW_EVIDENCE
  );
  const repeat = classifyGetItemAttempt({
    itemId: 'v1|1|0',
    marketplace: 'EBAY_NL',
    storedDetail: fresh,
    previous: { status: 'NEEDS_EVIDENCE', at: new Date(now - 30_000).toISOString(), detail_fetched_at: fresh.fetched_at, first_blocking_step: 'SHIPPING_NOT_CONFIRMED' },
    blocker: 'SHIPPING_NOT_CONFIRMED',
    now
  });
  assert.equal(repeat.outcome, GET_ITEM_DIAGNOSIS_OUTCOMES.REPEAT_UNCHANGED);
  assert.equal(repeat.needs_call, false);

  const summary = summarizeGetItemDiagnosis([
    { outcome: GET_ITEM_DIAGNOSIS_OUTCOMES.CACHE_HIT, needs_call: false },
    { outcome: GET_ITEM_DIAGNOSIS_OUTCOMES.NEW_EVIDENCE, needs_call: true },
    { outcome: GET_ITEM_DIAGNOSIS_OUTCOMES.MARKETPLACE_MISMATCH, needs_call: false }
  ]);
  assert.equal(summary.total, 3);
  assert.equal(summary.calls_needed, 1);
  assert.equal(summary.calls_avoided, 2);
  assert.equal(summary.wasteful_repeats, 1);
});

test('109F — 5. A marketplace mismatch is not re-bought across consecutive runs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109f-mismatch-'));
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
  try {
    const itemId = 'v1|920000001|0';
    const evidencePath = path.join(tmpDir, 'evidence.json');
    const registry = new EbayEvidenceRegistry({ path: evidencePath });
    registry.record(itemId, {
      item_id: itemId,
      marketplace: 'EBAY_DE',
      title: 'STIHL 1123 120 1613 Luftfilter',
      mpn: '1123 120 1613',
      brand: 'STIHL',
      price: 21.5,
      currency: 'EUR',
      fetched_at: new Date().toISOString()
    });
    registry.save(evidencePath);

    const index = fakeIndex('11231201613');
    const seed = [{ part_number: '11231201613', marketplace: 'EBAY_NL', item_id: itemId }];
    const calls = { get_item: 0, search: 0 };
    const run = () => makeEngine({ tmpDir, tmpStore: emptyStore(tmpDir), client: makeClient({ calls }), batchId: 'p109f_mismatch', evidencePath })
      .run({ index, sweepTasks: [], runSweeps: false, runEvidenceRecovery: true, seedNeedsEvidence: seed });

    const first = await run();
    assert.equal(calls.get_item, 0, 'The fresh mismatch is not bought');
    assert.equal(first.evidence_recovery.marketplace_mismatch_cached, 1);
    const second = await run();
    assert.equal(calls.get_item, 0, 'The second run does not buy it either');
    assert.equal(second.evidence_recovery.marketplace_mismatch_cached, 1);
    const resolution = second.needs_evidence_resolutions[`11231201613|EBAY_NL|${itemId}`];
    assert.equal(resolution.status, 'NEEDS_EVIDENCE', 'The candidate stays blocked, not rejected');
    assert.equal(resolution.get_item_diagnosis, GET_ITEM_DIAGNOSIS_OUTCOMES.MARKETPLACE_MISMATCH);
    assert.ok(second.get_item_diagnosis, 'The run reports its per-item diagnosis');
  } finally {
    process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

function shippingItem(itemId, { confirmed }) {
  return {
    item_id: itemId,
    title: 'STIHL 1123 120 1613 Luftfilter',
    shipping_destinations: ['NL'],
    shipping_cost_nl: 4.95,
    currency: 'EUR',
    shipping_evidence: confirmed
      ? { browse_delivery: { confirmed: true, filter: 'deliveryCountry:NL', api_status: 200, confirmed_at: new Date().toISOString(), queries: ['1123 120 1613'] } }
      : null
  };
}

function shippingSearchResult(itemId, { confirmed }) {
  return {
    success: true,
    items: [shippingItem(itemId, { confirmed })],
    total: 1,
    errors: [],
    delivery_evidence: confirmed
      ? { confirmed: true, filter: 'deliveryCountry:NL', api_status: 200, queries: ['1123 120 1613'] }
      : null
  };
}

test('109F — 6. NL delivery is proven with the exact listing, never assumed', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p109f-shipping-'));
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
  try {
    const index = fakeIndex('11231201613');
    const itemId = 'v1|930000001|0';
    const seed = [{ part_number: '11231201613', marketplace: 'EBAY_NL', item_id: itemId }];
    // The stored detail carries no shipping options: identity is fine, NL
    // delivery is not proven yet.
    const detail = {
      item_id: itemId,
      marketplace: 'EBAY_NL',
      title: 'Original STIHL 1123 120 1613 Luftfilter',
      mpn: '1123 120 1613',
      brand: 'STIHL',
      manufacturer: 'STIHL',
      shipping_options: [],
      affiliate_url: `https://www.ebay.nl/itm/930000001?campid=${CAMPAIGN}`,
      price: 21.5,
      currency: 'EUR',
      condition: 'NEW',
      seller_name: 'daltonsatvs'
    };

    const confirmedCalls = { get_item: 0, search: 0 };
    const confirmed = await makeEngine({
      tmpDir,
      tmpStore: emptyStore(tmpDir, 'confirmed.json'),
      client: makeClient({
        calls: confirmedCalls,
        getItem: async () => ({ success: true, item: { ...detail }, cached: false, errors: [] }),
        searchItems: async () => shippingSearchResult(itemId, { confirmed: true })
      }),
      batchId: 'p109f_shipping_ok',
      evidencePath: path.join(tmpDir, 'evidence-ok.json'),
      extra: { shippingEvidencePath: path.join(tmpDir, 'shipping-ok.json') }
    }).run({ index: fakeIndex('11231201613'), sweepTasks: [], runSweeps: false, runEvidenceRecovery: true, seedNeedsEvidence: seed, maxShippingRecoveries: 5 });

    assert.equal(confirmed.evidence_recovery.shipping_searches, 1, 'Exactly one delivery-filter search');
    assert.equal(confirmed.evidence_recovery.shipping_recovered, 1, 'The confirmed filter evidence is stored');
    assert.equal(confirmedCalls.search_items, 1);
    const shippingDoc = JSON.parse(fs.readFileSync(path.join(tmpDir, 'shipping-ok.json'), 'utf8'));
    const record = Object.values(shippingDoc.items || shippingDoc)[0];
    assert.equal(record.confirmed, true);
    assert.equal(record.delivery_country, 'NL');
    assert.equal(confirmed.evidence_recovery.activated, 1, 'The candidate activates through the existing gates');

    const unconfirmedCalls = { get_item: 0, search: 0 };
    const unconfirmed = await makeEngine({
      tmpDir,
      tmpStore: emptyStore(tmpDir, 'unconfirmed.json'),
      client: makeClient({
        calls: unconfirmedCalls,
        getItem: async () => ({ success: true, item: { ...detail }, cached: false, errors: [] }),
        searchItems: async () => shippingSearchResult(itemId, { confirmed: false })
      }),
      batchId: 'p109f_shipping_no',
      evidencePath: path.join(tmpDir, 'evidence-no.json'),
      extra: { shippingEvidencePath: path.join(tmpDir, 'shipping-no.json') }
    }).run({ index: fakeIndex('11231201613'), sweepTasks: [], runSweeps: false, runEvidenceRecovery: true, seedNeedsEvidence: seed, maxShippingRecoveries: 5 });

    assert.equal(unconfirmed.evidence_recovery.shipping_searches, 1);
    assert.equal(unconfirmed.evidence_recovery.shipping_recovered, 0, 'No confirmation, no evidence');
    assert.equal(unconfirmed.evidence_recovery.activated, 0, 'No activation without confirmed NL delivery');
    assert.equal(unconfirmed.evidence_recovery.needs_evidence, 1, 'The candidate stays NEEDS_EVIDENCE');
  } finally {
    process.env.EBAY_EPN_CAMPAIGN_ID = prevCampaign;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('109F — 7. The Amazon audit activates nothing without confirmed NL delivery', () => {
  const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json'), 'utf8'));
  const audit = analyzeAmazonCandidates(registry);
  assert.equal(audit.total_registered, registry.offers.length);
  assert.ok(audit.active > 0);
  // The invariant is the gate, not a fixed count: a record is only activatable
  // when its own stored evidence confirms NL delivery.
  assert.equal(audit.activatable, audit.activatable_candidates.length);
  for (const candidate of audit.activatable_candidates) {
    const record = registry.offers.find(offer => offer.asin === candidate.asin);
    assert.ok(record, 'Every activatable candidate exists in the registry');
    assert.equal(
      String(record.shipping_to_nl_status || '').toUpperCase() === 'SHIPS_TO_NL_CONFIRMED'
        || record.ships_to_nl === true,
      true,
      `${candidate.asin} is only activatable with confirmed NL delivery`
    );
  }
  assert.equal(audit.blocked_total + audit.active + audit.activatable, audit.total_registered);
  assert.ok(audit.blocked.RESEARCH_REQUIRED > 0);
  assert.ok(audit.blocked.SUSPENDED > 0);

  const synthetic = analyzeAmazonCandidates({
    offers: [
      { part_number: '11231201613', asin: 'B00TEST', marketplace: 'amazon.nl', status: 'VERIFIED', shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED' },
      { part_number: '11231201613', asin: 'B00OTHER', marketplace: 'amazon.nl', status: 'VERIFIED', shipping_to_nl_status: 'SHIPPING_UNKNOWN' }
    ]
  });
  assert.equal(synthetic.activatable, 1, 'Only the record with confirmed NL delivery is activatable');
  assert.equal(synthetic.blocked.SHIPPING_UNCONFIRMED, 1);
  assert.equal(synthetic.partial_asin_families, 1, 'Alternative ASINs are reported per part');
});

test('109F — 8. build_109f_plan writes a valid plan and expansion document', () => {
  const outDir = path.join(ROOT, 'output', 'phase109f');
  const planPath = path.join(outDir, 'sweep_plan_109f.json');
  const expansionPath = path.join(outDir, 'PHASE109F_EXPANSION.json');
  const beforePlan = fs.existsSync(planPath) ? fs.statSync(planPath).mtimeMs : 0;
  execFileSync(process.execPath, [SCRIPT, '--mode', 'build_109f_plan'], { cwd: ROOT, stdio: 'pipe' });

  assert.ok(fs.existsSync(planPath));
  assert.ok(fs.existsSync(expansionPath));
  assert.ok(fs.statSync(planPath).mtimeMs >= beforePlan);
  const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  assert.equal(plan.phase, '109F');
  assert.equal(plan.validation.valid, true);
  assert.equal(plan.validation.invalid_pages, 0);
  assert.equal(plan.validation.gaps, 0);
  assert.equal(plan.validation.overlaps, 0);
  assert.equal(plan.validation.duplicates, 0);
  assert.ok(plan.total_sweeps > 0);
  assert.ok(plan.gsc_direct_plan.total_eligible > 0);

  const expansion = JSON.parse(fs.readFileSync(expansionPath, 'utf8'));
  assert.equal(expansion.phase, '109F');
  assert.ok(expansion.amazon_candidates);
  const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json'), 'utf8'));
  assert.equal(expansion.amazon_candidates.activatable, analyzeAmazonCandidates(registry).activatable);
  assert.equal(expansion.amazon_candidates.policy, 'TWO_GATE_UNCHANGED_NO_ACTIVATION_WITHOUT_CONFIRMED_NL_SHIPPING');
  assert.ok(expansion.render_shell_commands.some(cmd => cmd.includes('--phase 109f') && cmd.includes('--max-shipping-recoveries 25')));
});
