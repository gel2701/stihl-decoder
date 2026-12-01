/**
 * tests/phase100_ebay_partial_failure.test.js
 *
 * Phase 100 — a partial API failure must never be stored as "no listing found".
 *
 * Regression: eBay.nl answers every planned query with a successful, empty
 * result; eBay.de answers the first query and then returns HTTP 429. The part
 * has to stay unfinished, and the resume may only redo the queries that are
 * still open on eBay.de — the answers eBay.nl already gave are paid for once.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

process.env.EBAY_ENABLED = 'true';
process.env.EBAY_EPN_CAMPAIGN_ID = '5339245312';

const { EbayResumablePartSearch, buildQueryPlan } = await import('../src/affiliate/EbayPlannedSearch.js');

const PART = '11226642200';

/**
 * Scripted stand-in for EbayBrowseApiClient.searchItems with per-query control.
 * @param {Object} script marketplace → query → 'ok' | '429'
 * @param {Object} [options] { itemsByQuery }
 */
function scriptedClient(script, options = {}) {
  const calls = [];
  const client = {
    calls,
    async searchItems(params = {}) {
      const query = params.queryPlan?.[0] ?? null;
      calls.push({ marketplace: params.marketplace, query });
      const behaviour = script[params.marketplace]?.[query] ?? 'ok';
      if (behaviour === '429') {
        return {
          success: false,
          items: [],
          total: 0,
          errors: ['eBay Browse API returned HTTP 429'],
          rate_limit: { http_status: 429, retry_after: '3600', limit: null, remaining: '0', reset: null }
        };
      }
      const items = options.itemsByQuery?.[`${params.marketplace}:${query}`] || [];
      return {
        success: true,
        items,
        total: items.length,
        errors: [],
        stats: { raw_count: items.length, client_passed_count: items.length, client_rejected_count: 0, query_count: 1 }
      };
    },
    async getItem() {
      return { success: false, item: null, errors: ['not used in this test'] };
    }
  };
  return client;
}

function fakeEngine(verdicts = {}) {
  return {
    classifyPart: () => ({ type: 'generic_part', confidence: 0.8, models: [] }),
    evaluateOffer: (item) => verdicts[item.item_id] || {
      decision: 'REJECT',
      reason_codes: ['PART_NUMBER_MISMATCH'],
      first_blocking_step: 'PART_NUMBER_MISMATCH',
      offer: null,
      match_type: null,
      evidence_gaps: []
    },
    enrichCandidate: async () => null
  };
}

test('Phase 100 — 1. the exact-number ladder is the planned query set', () => {
  assert.deepEqual(buildQueryPlan(PART), ['1122 664 2200', PART, `STIHL ${PART}`]);
  assert.deepEqual(
    buildQueryPlan(PART, { extraQueries: [`STIHL ${PART} Vergaser`], mode: 'alternatives' }),
    [`STIHL ${PART} Vergaser`]
  );
  assert.deepEqual(buildQueryPlan(PART, { mode: 'alternatives' }), ['1122 664 2200', PART, `STIHL ${PART}`]);
});

test('Phase 100 — 2. eBay.de 429 leaves the part unfinished and NO_LISTING_FOUND is not recorded', async () => {
  const client = scriptedClient({ EBAY_DE: { [PART]: '429' } });
  const search = new EbayResumablePartSearch({ apiClient: client, engine: fakeEngine() });

  const outcome = await search.searchPart({ partNumber: PART, knownPart: { part_number: PART } });

  assert.equal(outcome.unfinished, true, 'the part must stay unfinished');
  assert.notEqual(outcome.decision, 'NO_LISTING_FOUND');
  assert.equal(outcome.decision, 'UNFINISHED');
  assert.equal(outcome.ledger.complete, false);
  assert.equal(outcome.open_queries, 2);

  const nl = outcome.ledger.marketplaces.EBAY_NL;
  const de = outcome.ledger.marketplaces.EBAY_DE;
  assert.deepEqual(nl.planned_queries.map(entry => entry.status), ['DONE', 'DONE', 'DONE']);
  assert.deepEqual(de.planned_queries.map(entry => entry.status), ['DONE', 'OPEN', 'OPEN']);
  assert.equal(de.planned_queries[1].last_error, 'eBay Browse API returned HTTP 429');
  assert.deepEqual(outcome.open_query_list.EBAY_NL, []);
  assert.deepEqual(outcome.open_query_list.EBAY_DE, [PART, `STIHL ${PART}`]);
  assert.deepEqual(outcome.quota.EBAY_DE.retry_after, '3600');

  // The 429 stopped eBay.de after the failing query: the third was never bought.
  assert.deepEqual(
    client.calls.filter(call => call.marketplace === 'EBAY_DE').map(call => call.query),
    ['1122 664 2200', PART]
  );
});

test('Phase 100 — 3. the resume redoes only the open eBay.de queries', async () => {
  const first = scriptedClient({ EBAY_DE: { [PART]: '429' } });
  const search = new EbayResumablePartSearch({ apiClient: first, engine: fakeEngine() });
  const firstOutcome = await search.searchPart({ partNumber: PART, knownPart: { part_number: PART } });
  assert.equal(firstOutcome.unfinished, true);

  const resume = scriptedClient({});
  const resumed = new EbayResumablePartSearch({ apiClient: resume, engine: fakeEngine() });
  const outcome = await resumed.searchPart({
    partNumber: PART,
    knownPart: { part_number: PART },
    ledger: firstOutcome.ledger
  });

  assert.equal(outcome.unfinished, false);
  assert.equal(outcome.ledger.complete, true);
  assert.equal(outcome.decision, 'NO_LISTING_FOUND');
  assert.deepEqual(
    resume.calls.map(call => `${call.marketplace}:${call.query}`),
    [`EBAY_DE:${PART}`, `EBAY_DE:STIHL ${PART}`],
    'eBay.nl must not be searched again, and the answered eBay.de query must be skipped'
  );
  assert.deepEqual(
    outcome.ledger.marketplaces.EBAY_DE.planned_queries.map(entry => entry.status),
    ['DONE', 'DONE', 'DONE']
  );
});

test('Phase 100 — 4. candidates found before the failure are kept and published', async () => {
  const found = {
    item_id: 'v1|123456789012|0',
    title: `STIHL ${PART} Vergaser`,
    mpn: PART,
    marketplace: 'EBAY_NL',
    affiliate_url: `https://www.ebay.nl/itm/123456789012?campid=5339245312`,
    itemAffiliateWebUrl: `https://www.ebay.nl/itm/123456789012?campid=5339245312`,
    ships_to_nl: true
  };
  const verdicts = {
    'v1|123456789012|0': {
      decision: 'ACCEPT',
      reason_codes: [],
      first_blocking_step: null,
      match_type: 'EXACT_MPN',
      evidence_gaps: [],
      offer: { item_id: 'v1|123456789012|0', title: found.title, affiliate_url: found.affiliate_url, ships_to_nl: true }
    }
  };
  const client = scriptedClient(
    { EBAY_DE: { '1122 664 2200': '429' } },
    { itemsByQuery: { [`EBAY_NL:1122 664 2200`]: [found] } }
  );
  const search = new EbayResumablePartSearch({ apiClient: client, engine: fakeEngine(verdicts) });
  const outcome = await search.searchPart({ partNumber: PART, knownPart: { part_number: PART } });

  assert.equal(outcome.unfinished, true);
  assert.equal(outcome.new_candidates.active.length, 1);
  assert.equal(outcome.ledger.candidates.active.length, 1);

  // Resuming must not evaluate or duplicate the same listing again.
  const resume = scriptedClient({});
  const resumed = new EbayResumablePartSearch({ apiClient: resume, engine: fakeEngine(verdicts) });
  const after = await resumed.searchPart({
    partNumber: PART,
    knownPart: { part_number: PART },
    ledger: outcome.ledger
  });
  assert.equal(after.unfinished, false);
  assert.equal(after.decision, 'ACCEPT');
  assert.equal(after.ledger.candidates.active.length, 1);
  assert.equal(after.new_candidates.active.length, 0);
});
