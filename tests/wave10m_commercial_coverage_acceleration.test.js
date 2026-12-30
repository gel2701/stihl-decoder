/**
 * Wave 10M — Commercial Coverage Acceleration regression tests:
 *  - NO_BUY_LINK gets a per-market query plan from existing evidence
 *    (GSC checkpoint, proven supersessions, valid candidate GTIN, NL/DE names);
 *  - queries that were already tried for a marketplace are never repeated;
 *  - commercial ranking follows the owner priority: measured GSC part demand,
 *    maintenance/wear first links, GSC model reach, then the rest;
 *  - the effective NO_BUY_LINK phase searches DE first and records every query;
 *  - DE evidence refresh keeps seller-scoped queries, defers failed parts for
 *    three days via retry_state, and only carries over EBAY_DE evidence;
 *  - the Amazon evidence pack covers the 14 priority parts for both markets
 *    without activating anything or treating missing ASIN verification as REJECTED.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildNoBuyLinkQueryPlan,
  isMaintenanceOrWearName,
  commercialPartRank,
  buildCommercialSearchQueues,
  NO_BUY_LINK_MINIMUM_SHARE,
  NO_BUY_LINK_MAX_QUERIES_PER_MARKET,
  NO_BUY_LINK_MARKET_ORDER
} from '../src/affiliate/CommercialSearchQueues.js';
import {
  mergeNewerGermanEvidence
} from '../src/affiliate/DeEvidenceRefresh.js';
import {
  buildRefreshQueryPlan,
  runGermanEvidenceRefresh,
  RETRY_DEFER_DAYS
} from '../scripts/de4c_refresh_de_evidence.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');
const NOW = Date.parse('2026-12-25T17:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const PN = '11251224200';
const FORMATTED = '1125 122 4200';

test('Wave 10M: NO_BUY_LINK query plan uses untried checkpoint queries before further spellings', () => {
  const plan = buildNoBuyLinkQueryPlan({
    partNumber: PN,
    market: 'DE',
    meta: {
      gsc_checkpoint: {
        complete: true,
        plans: [FORMATTED],
        untried_queries: ['STIHL 11251224200', '11251224200']
      },
      part_name_de: 'Zündkerze',
      part_name: 'Bougie'
    },
    history: { query_attempts: [{ query: FORMATTED, market: 'DE', success: true }] }
  });
  assert.equal(NO_BUY_LINK_MAX_QUERIES_PER_MARKET, 2);
  assert.deepEqual(plan, [
    { query: 'STIHL 11251224200', strategy: 'checkpoint-untried' },
    { query: '11251224200', strategy: 'checkpoint-untried' }
  ]);
});

test('Wave 10M: NO_BUY_LINK query plan adds proven supersessions and valid candidate GTIN only', () => {
  const plan = buildNoBuyLinkQueryPlan({
    partNumber: PN,
    market: 'DE',
    meta: {
      supersession_targets: ['11251224201', PN, 'bad'],
      open_candidate_gtins: ['4006381333931', '4006381333932']
    },
    history: null,
    maxQueries: 6
  });
  assert.equal(plan[0].strategy, 'supersession');
  assert.equal(plan[0].query, '1125 122 4201');
  assert.ok(plan.some(entry => entry.strategy === 'gtin' && entry.query === '4006381333931'));
  assert.ok(!plan.some(entry => entry.query === '4006381333932'), 'invalid check-digit GTIN must be dropped');
});

test('Wave 10M: NO_BUY_LINK never repeats an attempted query for the same marketplace', () => {
  const meta = {
    part_name: 'Onderhoudsset 36',
    part_name_normalized: 'Onderhoudsset 36',
    part_name_de: 'Wartungsset 36'
  };
  const deHistory = {
    query_attempts: [
      { query: FORMATTED, market: 'DE' },
      { query: PN, market: 'DE' },
      { query: `STIHL ${PN}`, market: 'DE' }
    ]
  };
  const dePlan = buildNoBuyLinkQueryPlan({ partNumber: PN, market: 'DE', meta, history: deHistory, maxQueries: 6 });
  assert.ok(dePlan.some(entry => entry.strategy === 'title-words' && entry.query.toLowerCase().includes('wartungsset')));
  assert.ok(!dePlan.some(entry => entry.query === FORMATTED || entry.query === PN || entry.query === `STIHL ${PN}`));
  // A DE attempt does not block the NL spelling plan.
  const nlPlan = buildNoBuyLinkQueryPlan({ partNumber: PN, market: 'NL', meta, history: deHistory });
  assert.equal(nlPlan[0].query, FORMATTED);
  assert.equal(nlPlan[0].strategy, 'formatted');
  // Once every useful spelling for a market is tried, the plan is empty instead of repeating.
  const allSpellings = buildNoBuyLinkQueryPlan({ partNumber: PN, market: 'NL', meta, history: null, maxQueries: 6 });
  const exhausted = buildNoBuyLinkQueryPlan({
    partNumber: PN,
    market: 'NL',
    meta,
    history: {
      query_attempts: allSpellings.map(entry => ({ query: entry.query, market: 'NL' }))
    }
  });
  assert.deepEqual(exhausted, []);
});

test('Wave 10M: commercial ranking puts GSC demand first, then maintenance/wear, then GSC model tier', () => {
  const demand = commercialPartRank('11111111111', { gsc_impressions: 120, gsc_workstock_rank: 5, part_name: 'Schroef' });
  const maintenance = commercialPartRank('22222222222', { part_name: 'Onderhoudsset 36' });
  const gscModel = commercialPartRank('33333333333', { gsc_tier: 2, part_name: 'Deksel' });
  const rest = commercialPartRank('44444444444', { part_name: 'Deksel' });
  assert.equal(demand.demand_tier, 0);
  assert.equal(maintenance.demand_tier, 1);
  assert.equal(gscModel.demand_tier, 2);
  assert.equal(rest.demand_tier, 3);
  assert.equal(isMaintenanceOrWearName('Onderhoudsset 36'), true);
  assert.equal(isMaintenanceOrWearName('Bougiestekker'), true);
  assert.equal(isMaintenanceOrWearName('Tankbehuizing'), false);
});

test('Wave 10M: queues carry the new demand/maintenance/checkpoint metadata', () => {
  const queues = buildCommercialSearchQueues({
    catalogPartNumbers: [PN],
    ebayOffers: [],
    amazonOffers: [],
    candidateRecords: [],
    partMeta: new Map([[PN, {
      part_name: 'Onderhoudsset 36',
      part_name_normalized: 'Onderhoudsset 36',
      part_name_de: 'Wartungsset 36',
      gsc_impressions: 95,
      gsc_clicks: 4,
      gsc_workstock_rank: 7,
      gsc_checkpoint: { complete: true, plans: [FORMATTED], untried_queries: [PN] },
      untried_queries: [PN],
      supersession_targets: ['11251224201'],
      open_candidate_count: 1,
      open_candidate_gtins: ['4006381333931'],
      kb_records: 2
    }]]),
    coverage: { covered_de_parts: {}, covered_nl_parts: {}, covered_seller_pages: {} },
    now: NOW
  });
  const entry = queues.queues.NO_BUY_LINK[0];
  assert.equal(entry.part_number, PN);
  assert.equal(entry.gsc_impressions, 95);
  assert.equal(entry.maintenance_wear, true);
  assert.deepEqual(entry.untried_queries, [PN]);
  assert.equal(entry.open_candidate_count, 1);
  assert.equal(entry.kb_records, 2);
  assert.ok(entry.gsc_checkpoint);
  assert.equal(NO_BUY_LINK_MINIMUM_SHARE, 0.4);
  assert.deepEqual(NO_BUY_LINK_MARKET_ORDER, ['DE', 'NL']);
});

test('Wave 10M: exhausted NO_BUY_LINK query plans are excluded before the queue limit', () => {
  const otherPn = '11251224201';
  const meta = new Map([
    [PN, { part_name: 'Onderhoudsset 36', part_name_normalized: 'Onderhoudsset 36', part_name_de: 'Wartungsset 36' }],
    [otherPn, { part_name: 'Zündkerze', part_name_normalized: 'Bougie', part_name_de: 'Zündkerze' }]
  ]);
  const metaPn = meta.get(PN);
  const attempted = [];
  for (const market of ['DE', 'NL']) {
    const all = buildNoBuyLinkQueryPlan({ partNumber: PN, market, meta: metaPn, history: null, maxQueries: 6 });
    for (const entry of all) attempted.push({ query: entry.query, market });
  }
  const queues = buildCommercialSearchQueues({
    catalogPartNumbers: [PN, otherPn],
    ebayOffers: [],
    amazonOffers: [],
    candidateRecords: [],
    partMeta: meta,
    coverage: {
      covered_de_parts: {}, covered_nl_parts: {}, covered_seller_pages: {},
      search_history: { NO_BUY_LINK: { [PN]: { attempts: attempted.length, query_attempts: attempted } } }
    },
    limitPerQueue: 1,
    now: NOW
  });
  assert.equal(queues.queues.NO_BUY_LINK.length, 1, 'the queue limit must be filled by a part with unused queries');
  assert.equal(queues.queues.NO_BUY_LINK[0].part_number, otherPn);
  assert.equal(queues.skipped_exhausted_by_query_plan.NO_BUY_LINK, 1);
});

test('Wave 10M: NO_BUY_LINK phase is DE-first, skips NL after DE activation and records query history', () => {
  const source = fs.readFileSync(path.join(root, 'scripts/dual_market_affiliate_expansion.mjs'), 'utf8');
  assert.ok(source.includes('const runNoBuyLinkPhase = async'));
  assert.ok(source.includes("const marketOrder = de1Primary ? ['DE'] : NO_BUY_LINK_MARKET_ORDER"));
  assert.ok(source.includes('for (const market of marketOrder)'));
  assert.ok(source.includes("if (market === 'NL' && deActivated) break;"));
  assert.ok(source.includes('query: queryPlan.query'));
  assert.ok(source.includes('query_attempts: queryAttempts'));
  assert.ok(source.includes('const topupOrder = [...queuePhaseOrder]'), 'topup follows fixed commercial priority');
  assert.ok(!source.includes('orderRoutesByMeasuredYield(queuePhaseOrder'), 'topup no longer depends on measured yield');
});

// ---------------------------------------------------------- DE refresh tests
function deRecord(itemId, partNumber, confirmedAt, overrides = {}) {
  return {
    part_number: partNumber,
    item_id: itemId,
    marketplace: 'EBAY_DE',
    marketplace_id: 'EBAY_DE',
    status: 'ACTIVE',
    decision: 'ACCEPT',
    match_type: 'EXACT_MPN',
    title: `STIHL Ersatzteil ${partNumber}`,
    item_price: 19.99,
    ships_to_de: true,
    shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
    shipping_evidence_de: {
      source: 'BROWSE_DELIVERY_COUNTRY_FILTER',
      delivery_country: 'DE',
      filter: 'deliveryCountry:DE',
      confirmed: true,
      confirmed_at: confirmedAt
    },
    last_shipping_verified_de: confirmedAt,
    de_activation: { status: 'SHIPS_TO_DE_CONFIRMED', attempts: 1 },
    ...overrides
  };
}

function browseAnswer(query, itemIds) {
  return {
    success: true,
    http_status: 200,
    filter: 'deliveryCountry:DE',
    marketplace: 'EBAY_DE',
    query,
    items: itemIds.map(itemId => ({ item_id: itemId })),
    total: itemIds.length,
    errors: []
  };
}

function tempStore(offers) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave10m-de-'));
  const storePath = path.join(dir, 'ebay_offers.json');
  const reportPath = path.join(dir, 'report.json');
  fs.writeFileSync(storePath, JSON.stringify({ updated_at: new Date(NOW).toISOString(), offers }, null, 2));
  return { dir, storePath, reportPath };
}

function fakeClient(handler, calls) {
  return {
    preflight: () => ({ enabled: true, ready: true, missing: [] }),
    isConfigured: () => true,
    getRateLimitQuota: async () => ({ status: 'OK', search_quota: { remaining: 5000 } }),
    searchPartSummariesForDelivery: async (params) => {
      calls.push(params);
      return handler(params);
    }
  };
}

test('Wave 10M: DE refresh repeats a proven seller filter and keeps it inside the query cap', () => {
  const sellerOffer = deRecord('S|1|0', '11356470600', new Date(NOW - 20 * DAY).toISOString(), {
    gtin: '4006381333931',
    title: 'Originale Ölpumpe Zylinder',
    shipping_evidence_de: {
      source: 'BROWSE_DELIVERY_COUNTRY_FILTER',
      delivery_country: 'DE',
      filter: 'deliveryCountry:DE,sellers:{daltonsatvs}',
      confirmed: true,
      confirmed_at: new Date(NOW - 20 * DAY).toISOString(),
      query: 'STIHL'
    }
  });
  const plan = buildRefreshQueryPlan([sellerOffer], 6);
  const sellerEntries = plan.filter(entry => entry.seller === 'daltonsatvs');
  assert.ok(sellerEntries.length >= 1, 'seller-scoped offer must get seller-scoped refresh queries');
  assert.ok(sellerEntries.some(entry => entry.strategy === 'seller-part' && entry.query === '1135 647 0600'));
  assert.ok(sellerEntries.some(entry => entry.strategy === 'seller-previous' && entry.query === 'STIHL'));
  assert.ok(plan.length <= 6);
});

test('Wave 10M: DE refresh defers failed parts for three days via retry_state without touching evidence', async () => {
  assert.equal(RETRY_DEFER_DAYS, 3);
  const expired = new Date(NOW - 40 * DAY).toISOString();
  const offers = [
    deRecord('A|1|0', '00006421239', expired),
    deRecord('B|2|0', '00006421240', expired)
  ];
  const { dir, storePath, reportPath } = tempStore(offers);
  const calls = [];
  const client = fakeClient(({ partNumber }) => browseAnswer('q',
    partNumber === '00006421239' ? ['A|1|0'] : []), calls);

  const first = await runGermanEvidenceRefresh({
    storePath, reportPath, apply: true, now: NOW, budget: 10, queriesPerPart: 1, perDay: 'all', client
  });
  assert.equal(first.results.items_refreshed, 1);
  assert.equal(first.retry_state['00006421240']?.failures, 1);
  assert.equal(Date.parse(first.retry_state['00006421240'].defer_until), NOW + 3 * DAY);
  assert.ok(!first.retry_state['00006421239'], 'a refreshed part is removed from retry_state');
  const failedRecord = JSON.parse(fs.readFileSync(storePath, 'utf8')).offers.find(o => o.item_id === 'B|2|0');
  assert.equal(failedRecord.shipping_evidence_de.confirmed_at, expired, 'a failed refresh never extends evidence');

  const secondCalls = [];
  const second = await runGermanEvidenceRefresh({
    storePath, reportPath, apply: true, now: NOW + DAY, budget: 10, queriesPerPart: 1, perDay: 'all',
    previousReport: first,
    client: fakeClient(({ partNumber }) => browseAnswer('q', partNumber === '00006421240' ? ['B|2|0'] : []), secondCalls)
  });
  assert.equal(second.status, 'NO_WORK');
  assert.equal(second.plan.parts_deferred, 1);
  assert.equal(second.plan.parts_due, 0);
  assert.equal(secondCalls.length, 0, 'a deferred part is not queried again during the three-day deferral');
  assert.ok(second.retry_state['00006421240'], 'the deferred state is carried to the next report');

  const thirdCalls = [];
  const third = await runGermanEvidenceRefresh({
    storePath, reportPath, apply: true, now: NOW + 3 * DAY + 1000, budget: 10, queriesPerPart: 1, perDay: 'all',
    previousReport: second,
    client: fakeClient(({ partNumber }) => browseAnswer('q', partNumber === '00006421240' ? ['B|2|0'] : []), thirdCalls)
  });
  assert.equal(third.status, 'REFRESHED');
  assert.equal(third.results.items_refreshed, 1);
  assert.ok(thirdCalls.some(call => call.partNumber === '00006421240'), 'the part returns after the deferral');
  assert.ok(!third.retry_state['00006421240']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Wave 10M: DE refresh sends the stored seller filter to the Browse client', async () => {
  const expired = new Date(NOW - 40 * DAY).toISOString();
  const sellerOffer = deRecord('S|9|0', '11356470600', expired, {
    title: 'Originale Ölpumpe Zylinder',
    shipping_evidence_de: {
      source: 'BROWSE_DELIVERY_COUNTRY_FILTER',
      delivery_country: 'DE',
      filter: 'deliveryCountry:DE,sellers:{daltonsatvs}',
      confirmed: true,
      confirmed_at: expired,
      query: 'STIHL'
    }
  });
  const { dir, storePath, reportPath } = tempStore([sellerOffer]);
  const calls = [];
  const report = await runGermanEvidenceRefresh({
    storePath, reportPath, apply: false, now: NOW, budget: 10, queriesPerPart: 2, perDay: 'all',
    client: fakeClient(({ query, seller }) => browseAnswer(query, query === '1135 647 0600' && seller === 'daltonsatvs' ? ['S|9|0'] : []), calls)
  });
  assert.ok(calls.some(call => call.seller === 'daltonsatvs' && call.query === '1135 647 0600'));
  assert.equal(report.results.items_refreshed, 1);
  assert.ok(report.parts[0].query_details.some(detail => detail.seller === 'daltonsatvs'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Wave 10M: carry-over never adopts newer German fields from an EBAY_NL record', () => {
  const older = new Date(NOW - 20 * DAY).toISOString();
  const base = [deRecord('Z|1|0', '00006421239', older)];
  const incoming = [{
    ...deRecord('Z|1|0', '00006421239', new Date(NOW - DAY).toISOString()),
    marketplace: 'EBAY_NL',
    marketplace_id: 'EBAY_NL'
  }];
  const merged = mergeNewerGermanEvidence(base, incoming);
  assert.equal(merged.adopted, 0);
  assert.deepEqual(merged.offers[0], base[0]);
});

test('Wave 10M: workflow default budget is 1800 and passes the previous refresh report', () => {
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/de-evidence-refresh.yml'), 'utf8');
  assert.ok(workflow.includes("default: '1800'"));
  assert.ok(workflow.includes("DE_REFRESH_MAX_API_CALLS: ${{ github.event.inputs.budget || '1800' }}"));
  assert.ok(workflow.includes('--previous-report='));
  assert.ok(workflow.includes('previous-refresh-report.json'));
  assert.ok(workflow.includes('git diff --quiet -- data/affiliate/ebay_offers.json data/affiliate/de4c_refresh_report.json'),
    'report-only retry_state changes must still be committed and carried forward');
});

// ------------------------------------------------------- Amazon evidence pack
test('Wave 10M: Amazon evidence pack covers 14 priority parts for NL and DE without activating', () => {
  const pack = JSON.parse(fs.readFileSync(path.join(root, 'output/wave10m/wave10m_amazon_evidence_pack.json'), 'utf8'));
  assert.equal(pack.parts.length, 14);
  assert.equal(pack.owner, 'Agent 1');
  assert.equal(pack.agent1_processing_status.parts_still_without_any_buy_option, 14);
  assert.equal(pack.agent1_processing_status.amazon_activations_observed_for_priority_parts, 0);
  assert.equal(pack.invariants.amazon_creators_api_used, false);
  assert.equal(pack.invariants.activation_performed_by_agent2, false);
  assert.equal(pack.invariants.agent1_still_owner, true);
  assert.equal(pack.invariants.missing_independent_asin_verification_is_not_rejection, true);
  assert.equal(pack.invariants.compatibility_first_preserved, true);
  assert.equal(pack.invariants.activation_first_preserved, true);
  assert.equal(pack.invariants.route_a_b_c_unchanged, true);
  assert.equal(pack.invariants.two_gate_unchanged, true);
  assert.ok(pack.totals.archive_candidates > 28, 'more concrete alternatives than the handover list');
  assert.ok(pack.totals.new_asins_vs_wave10k > 0);
  assert.equal(pack.totals.per_market['amazon.nl'].parts_with_candidates, 12);
  assert.equal(pack.totals.per_market['amazon.de'].parts_with_candidates, 11);
  for (const part of pack.parts) {
    for (const market of ['amazon.nl', 'amazon.de']) {
      assert.ok(part.markets[market], `${part.part_number} must have ${market} section`);
      assert.ok(Array.isArray(part.markets[market].archive_candidates));
      assert.ok(part.markets[market].concrete_evidence_actions.length >= 3);
    }
  }
  const searcher = pack.parts.find(part => part.part_number === '11330201200');
  assert.ok(searcher.markets['amazon.nl'].archive_candidates.some(c => c.asin === 'B0CLLT1FGD'));
  assert.ok(searcher.markets['amazon.de'].archive_candidates.some(c => c.asin === 'B0BL2N6L3G'));
});
