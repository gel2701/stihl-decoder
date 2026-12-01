/**
 * tests/phase101_filter_diagnostics.test.js
 *
 * Phase 101 — explaining (and not hiding) the Browse client's pre-filter.
 *
 * Phase 100 finished 130 parts with "listings found, every one filtered out",
 * but the checkpoint only stored the *count*, never the reason. These tests pin
 * the opt-in diagnostics that record why a listing was dropped before
 * evaluateOffer(), and pin the rule that a title-only listing which carries the
 * exact part number is still handed to the engine instead of being dropped.
 *
 * The default response shape must not change: activation runs are not
 * diagnostics runs.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

process.env.EBAY_ENABLED = 'true';
process.env.EBAY_EPN_CAMPAIGN_ID = '5339245312';

const { EbayBrowseApiClient } = await import('../src/affiliate/EbayBrowseApiClient.js');
const { EbayResumablePartSearch } = await import('../src/affiliate/EbayPlannedSearch.js');

const PART = '11226642200';
const AFFILIATE = `https://www.ebay.nl/itm/123456789012?campid=5339245312`;

const deliveryEvidence = () => ({
  source: 'BROWSE_DELIVERY_COUNTRY_FILTER',
  delivery_country: 'NL',
  filter: 'deliveryCountry:NL',
  marketplace: 'EBAY_NL',
  api_status: 200,
  confirmed: true,
  confirmed_at: new Date().toISOString(),
  item_count: 1
});

function summary(overrides = {}) {
  return {
    itemId: 'v1|123456789012|0',
    title: `STIHL ${PART} Vergaser`,
    itemAffiliateWebUrl: AFFILIATE,
    price: { value: '24.95', currency: 'EUR' },
    seller: { username: 'demo_seller', feedbackPercentage: '99.4' },
    shippingOptions: [{ shippingCost: { value: '4.95', currency: 'EUR' }, shipToLocations: ['NL'] }],
    ...overrides
  };
}

test('Phase 101 — 1. the default search funnel stays exactly as before (no diagnostics payload)', () => {
  const client = new EbayBrowseApiClient({ mockToken: 'test' });
  const parse = client.parseItemSummariesDetailed(
    [summary({ itemId: 'v1|1|0', title: 'Kettensäge Zündspule für MS 260' })],
    PART,
    [],
    { marketplace: 'EBAY_NL', deliveryEvidence: deliveryEvidence() }
  );

  assert.equal(parse.rejected_count, 1);
  assert.deepEqual(parse.rejection_reasons, { PART_NUMBER_MISMATCH: 1 });
  assert.equal(Object.prototype.hasOwnProperty.call(parse, 'rejected_items'), false,
    'the default parse must not grow a diagnostics field');
});

test('Phase 101 — 2. diagnostics record the reason, the title and the numbers it did carry', () => {
  const client = new EbayBrowseApiClient({ mockToken: 'test' });
  const collected = [];
  const parse = client.parseItemSummariesDetailed(
    [
      summary({ itemId: 'v1|1|0', title: 'Kettensäge Zündspule für MS 260' }),
      summary({ itemId: 'v1|2|0', title: `Vergaser 1122 664 2201 passend` })
    ],
    PART,
    [],
    { marketplace: 'EBAY_NL', deliveryEvidence: deliveryEvidence(), collectRejected: collected }
  );

  assert.equal(parse.rejected_count, 2);
  assert.equal(collected.length, 2);
  assert.deepEqual(collected.map(entry => entry.reason), [
    'PART_NUMBER_MISMATCH',
    'CONFLICTING_TITLE_PART_NUMBER'
  ]);
  assert.equal(collected[0].title, 'Kettensäge Zündspule für MS 260');
  assert.deepEqual(collected[0].part_numbers_in_title, []);
  assert.deepEqual(collected[1].part_numbers_in_title, ['11226642201']);
  assert.equal(collected[1].has_affiliate_url, true);
});

test('Phase 101 — 3. a title-only listing with the exact number is not dropped before evaluateOffer()', () => {
  const client = new EbayBrowseApiClient({ mockToken: 'test' });
  const parse = client.parseItemSummariesDetailed(
    [summary({ title: `Vergaser STIHL ${PART} MS 260 MS 361` })],
    PART,
    [],
    { marketplace: 'EBAY_NL', deliveryEvidence: deliveryEvidence() }
  );

  assert.equal(parse.rejected_count, 0);
  assert.equal(parse.items.length, 1);
  assert.equal(parse.items[0].match_type, 'TITLE_ONLY_NEEDS_EVIDENCE');
  assert.equal(parse.items[0].ships_to_nl, true);
});

function scriptedClient(stats) {
  const calls = [];
  return {
    calls,
    async searchItems(params = {}) {
      calls.push({ marketplace: params.marketplace, query: params.queryPlan?.[0] ?? null, diagnostics: params.diagnostics === true });
      return {
        success: true,
        items: [],
        total: 0,
        errors: [],
        stats: {
          raw_count: stats.raw_count ?? 2,
          client_passed_count: 0,
          client_rejected_count: stats.client_rejected_count ?? 2,
          client_rejection_reasons: stats.client_rejection_reasons || { PART_NUMBER_MISMATCH: 2 },
          query_count: 1,
          ...(stats.rejected_items ? { rejected_items: stats.rejected_items } : {})
        }
      };
    },
    async getItem() {
      return { success: false, item: null, errors: ['not used'] };
    }
  };
}

const fakeEngine = () => ({
  classifyPart: () => ({ type: 'generic_part', confidence: 0.8, models: [] }),
  evaluateOffer: () => ({ decision: 'REJECT', reason_codes: [], first_blocking_step: null, offer: null, match_type: null, evidence_gaps: [] }),
  enrichCandidate: async () => null
});

test('Phase 101 — 4. the ledger keeps the filter reasons and a resume does not count them twice', async () => {
  const client = scriptedClient({
    rejected_items: [{ item_id: 'v1|1|0', title: 'Kettensäge Zündspule', reason: 'PART_NUMBER_MISMATCH', part_numbers_in_title: [] }]
  });
  const search = new EbayResumablePartSearch({ apiClient: client, engine: fakeEngine(), diagnostics: true });
  const outcome = await search.searchPart({ partNumber: PART, knownPart: { part_number: PART } });

  assert.equal(outcome.decision, 'LISTINGS_FILTERED_OUT');
  // Three planned queries on each of two marketplaces, two rejections per query.
  assert.deepEqual(outcome.client_rejection_reasons, { PART_NUMBER_MISMATCH: 12 });
  assert.equal(outcome.rejected_items.length, 6, 'one recorded summary per planned query and marketplace');
  assert.equal(outcome.rejected_items[0].marketplace, 'EBAY_NL');
  assert.equal(outcome.ledger.marketplaces.EBAY_NL.client_rejection_reasons.PART_NUMBER_MISMATCH, 6);
  assert.equal(client.calls.every(call => call.diagnostics === true), true);

  // Every planned query is DONE, so a resume buys nothing and adds no reason.
  const resume = scriptedClient({});
  const resumed = new EbayResumablePartSearch({ apiClient: resume, engine: fakeEngine(), diagnostics: true });
  const after = await resumed.searchPart({ partNumber: PART, knownPart: { part_number: PART }, ledger: outcome.ledger });
  assert.equal(resume.calls.length, 0);
  assert.deepEqual(after.client_rejection_reasons, { PART_NUMBER_MISMATCH: 12 });
  assert.equal(after.decision, 'LISTINGS_FILTERED_OUT');
});

test('Phase 101 — 6. a ledger persisted before Phase 101 resumes without the diagnostics fields', async () => {
  // Shape written by Phase 100: no client_rejection_reasons / rejected_items.
  const partLedger = {
    part_number: PART,
    planned_at: '2026-11-30T00:00:00.000Z',
    plan: ['1122 664 2200', PART, `STIHL ${PART}`],
    marketplaces: {
      EBAY_NL: {
        planned_queries: [{ query: '1122 664 2200', status: 'OPEN', attempts: 1 }],
        answered_queries: [],
        open_queries: 1,
        api_calls: 0,
        raw_results: 0,
        client_passed: 0,
        client_rejected: 0,
        items_seen: 0,
        errors: [],
        last_error: null,
        last_attempt_at: null
      },
      EBAY_DE: { planned_queries: [{ query: '1122 664 2200', status: 'OPEN', attempts: 1 }], answered_queries: [], open_queries: 1, api_calls: 0, raw_results: 0, client_passed: 0, client_rejected: 0, items_seen: 0, errors: [], last_error: null, last_attempt_at: null }
    },
    candidates: { active: [], review: [], rejected: [] },
    complete: false,
    decision: null
  };

  const client = scriptedClient({
    client_rejection_reasons: { PART_NUMBER_MISMATCH: 2 },
    rejected_items: [{ item_id: 'v1|9|0', title: 'Zündspule für MS 260', reason: 'PART_NUMBER_MISMATCH', part_numbers_in_title: [] }]
  });
  const search = new EbayResumablePartSearch({ apiClient: client, engine: fakeEngine(), diagnostics: true });
  const outcome = await search.searchPart({ partNumber: PART, knownPart: { part_number: PART }, ledger: partLedger });

  assert.equal(client.calls.length, 2, 'both marketplaces resume their open query');
  assert.deepEqual(outcome.client_rejection_reasons, { PART_NUMBER_MISMATCH: 4 });
  assert.equal(outcome.ledger.marketplaces.EBAY_NL.rejected_items.length, 1);
  assert.equal(outcome.decision, 'LISTINGS_FILTERED_OUT');
});

test('Phase 101 — 5. a shortened plan buys exactly the queries it planned', async () => {
  const client = scriptedClient({});
  const search = new EbayResumablePartSearch({ apiClient: client, engine: fakeEngine() });
  const outcome = await search.searchPart({ partNumber: PART, knownPart: { part_number: PART }, maxQueries: 2 });

  assert.deepEqual(outcome.ledger.plan, ['1122 664 2200', PART]);
  assert.equal(outcome.planned_queries, 4, 'two planned queries on each of two marketplaces');
  assert.equal(outcome.summary.done_queries, 4);
  assert.deepEqual(client.calls.map(call => `${call.marketplace}:${call.query}`), [
    `EBAY_NL:1122 664 2200`, `EBAY_NL:${PART}`,
    `EBAY_DE:1122 664 2200`, `EBAY_DE:${PART}`
  ]);
  assert.equal(outcome.decision, 'LISTINGS_FILTERED_OUT');
});
