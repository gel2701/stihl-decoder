/**
 * tests/de4c_german_durability.test.js
 *
 * Phase DE-4C — contract tests for the durable German delivery evidence:
 *  - freshness is measured per record, and expired proof is never "usable",
 *  - a refresh only queries the part numbers whose proof is due,
 *  - new proof is accepted only from a successful HTTP 200 German search that
 *    actually returned that listing,
 *  - a refresh never adds, removes or rewrites Dutch facts, prices or URLs,
 *  - without API access nothing is written and expired proof stays expired,
 *  - the commit audit detects duplicates and mixed marketplace parameters.
 *
 * Run: node tests/de4c_german_durability.test.js
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const {
  classifyGermanEvidence,
  summarizeGermanEvidence,
  planGermanEvidenceRefresh,
  applyGermanEvidenceRefreshResult,
  shouldAcceptRefreshedEvidence,
  resolveRefreshBudget,
  planGermanRefreshCapacity,
  isEvidenceRefreshDue,
  germanEvidenceOffers,
  mergeNewerGermanEvidence
} = await import('../src/affiliate/DeEvidenceRefresh.js');

const {
  runGermanEvidenceRefresh,
  buildRefreshQueries,
  buildRefreshQueryPlan
} = await import('../scripts/de4c_refresh_de_evidence.mjs');

const {
  auditGermanEvidenceStore,
  auditGermanAffiliateUrl
} = await import('../scripts/de4c_evidence_audit.mjs');

const NOW = Date.parse('2026-12-07T00:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

const results = [];
let failures = 0;

async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`✅ ${name}`);
  } catch (error) {
    failures += 1;
    results.push({ name, ok: false, error: error.message });
    console.error(`❌ ${name}`);
    console.error(`   ${error.message}`);
  }
}

/**
 * A record that satisfies the complete German evidence contract.
 */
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
    ships_to_nl: true,
    affiliate_url: 'https://www.ebay.de/itm/296803077798?mkrid=707-53477-19255-0&campid=5339245312&toolid=10049',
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

function iso(offsetMs) {
  return new Date(NOW - offsetMs).toISOString();
}

// ------------------------------------------------------------ freshness model
await test('freshness separates usable, expiring, expired and incomplete proof', () => {
  const offers = [
    deRecord('A|1|0', '00006421239', iso(2 * DAY)),
    deRecord('B|2|0', '00006421240', iso(25 * DAY)), // expires in 5 days
    deRecord('C|3|0', '00006421241', iso(40 * DAY)), // expired
    deRecord('D|4|0', '00006421242', iso(40 * DAY), {
      shipping_evidence_de: { delivery_country: 'DE', confirmed: true }
    }) // incomplete chain
  ];
  const summary = summarizeGermanEvidence(offers, { now: NOW, windowDays: 7 });
  assert.equal(summary.total, 4);
  assert.equal(summary.usable, 2);
  assert.equal(summary.expiring, 1);
  assert.equal(summary.expired, 1);
  assert.equal(summary.invalid, 1);
  assert.equal(summary.due, 3);
  assert.equal(summary.unique_items, 4);
  assert.equal(summary.unique_parts, 4);
  assert.equal(summary.next_expiry, new Date(NOW + 5 * DAY).toISOString());
  assert.equal(summary.runway_days, 5);
  assert.equal(isEvidenceRefreshDue(summary), true, 'a five-day runway must be treated as due');
});

await test('expired proof is classified as expired instead of usable', () => {
  assert.equal(classifyGermanEvidence(deRecord('A|1|0', '00006421239', iso(40 * DAY)), NOW), 'EXPIRED');
  assert.equal(classifyGermanEvidence(deRecord('A|1|0', '00006421239', iso(1 * DAY)), NOW), 'USABLE');
  assert.equal(classifyGermanEvidence({ ships_to_de: true, marketplace: 'EBAY_DE' }, NOW), 'INVALID');
});

await test('a healthy store has no refresh due and a long runway', () => {
  const offers = [deRecord('A|1|0', '00006421239', iso(2 * DAY))];
  const summary = summarizeGermanEvidence(offers, { now: NOW, windowDays: 7 });
  assert.equal(summary.usable, 1);
  assert.equal(summary.due, 0);
  assert.equal(summary.runway_days, 28);
  assert.equal(isEvidenceRefreshDue(summary), false);
});

// --------------------------------------------------------------- refresh plan
await test('the refresh plan only selects part numbers whose proof is due', () => {
  const offers = [
    deRecord('A|1|0', '00006421239', iso(2 * DAY)), // fresh
    deRecord('B|2|0', '00006421240', iso(25 * DAY)), // expiring within 7 days
    deRecord('C|3|0', '00006421241', iso(40 * DAY)) // expired
  ];
  const plan = planGermanEvidenceRefresh(offers, { now: NOW, windowDays: 7 });
  assert.equal(plan.parts_total, 3);
  assert.equal(plan.parts_fresh, 1);
  assert.equal(plan.parts_due, 2);
  assert.equal(plan.offers_due, 2);
  assert.deepEqual(plan.verify.map(entry => entry.part_number).sort(), ['00006421240', '00006421241']);
  const expired = plan.verify.find(entry => entry.part_number === '00006421241');
  assert.equal(expired.reason, 'EXPIRED');
});

await test('the plan can be limited to explicit part numbers and a maximum', () => {
  const offers = [
    deRecord('A|1|0', '00006421239', iso(40 * DAY)),
    deRecord('B|2|0', '00006421240', iso(40 * DAY))
  ];
  const limited = planGermanEvidenceRefresh(offers, { now: NOW, maxParts: 1 });
  assert.equal(limited.verify.length, 1);
  const explicit = planGermanEvidenceRefresh(offers, { now: NOW, partNumbers: ['00006421240'] });
  assert.deepEqual(explicit.verify.map(entry => entry.part_number), ['00006421240']);
});

// ------------------------------------------------------------- refresh apply
function browseAnswer(itemIds, overrides = {}) {
  return {
    success: true,
    http_status: 200,
    filter: 'deliveryCountry:DE',
    marketplace: 'EBAY_DE',
    query: '0000 642 1239',
    items: itemIds.map(itemId => ({ item_id: itemId })),
    total: itemIds.length,
    errors: [],
    ...overrides
  };
}

await test('only the listings the German search returned receive a new proof', () => {
  const expiredAt = iso(40 * DAY);
  const offers = [
    deRecord('A|1|0', '00006421239', expiredAt),
    deRecord('B|2|0', '00006421239', expiredAt)
  ];
  const plan = planGermanEvidenceRefresh(offers, { now: NOW });
  const entry = plan.verify[0];
  const applied = applyGermanEvidenceRefreshResult(offers, entry, browseAnswer(['A|1|0']), { now: NOW });

  assert.equal(applied.accepted, true);
  assert.equal(applied.refreshed, 1);
  assert.equal(applied.not_returned, 1);
  const refreshed = applied.offers.find(offer => offer.item_id === 'A|1|0');
  const untouched = applied.offers.find(offer => offer.item_id === 'B|2|0');
  assert.equal(refreshed.shipping_evidence_de.confirmed_at, new Date(NOW).toISOString());
  assert.equal(refreshed.last_shipping_verified_de, new Date(NOW).toISOString());
  assert.equal(refreshed.de_activation.refresh_reason, 'EXPIRED');
  assert.equal(untouched.shipping_evidence_de.confirmed_at, expiredAt,
    'an unreturned listing must keep its old (expired) timestamp');
  assert.equal(classifyGermanEvidence(untouched, NOW), 'EXPIRED',
    'unreturned evidence must stay expired, never become current');
  assert.equal(applied.offers.length, offers.length, 'no record may be added');
});

await test('a failed or non-200 answer never extends any evidence', () => {
  const expiredAt = iso(40 * DAY);
  const offers = [deRecord('A|1|0', '00006421239', expiredAt)];
  const entry = planGermanEvidenceRefresh(offers, { now: NOW }).verify[0];

  for (const answer of [
    browseAnswer([], { success: false, errors: ['eBay Browse API returned HTTP 429'] }),
    browseAnswer([], { http_status: 500 }),
    browseAnswer(['A|1|0'], { http_status: 204 }),
    null
  ]) {
    const applied = applyGermanEvidenceRefreshResult(offers, entry, answer, { now: NOW });
    assert.equal(applied.accepted, false);
    assert.equal(applied.refreshed, 0);
    assert.deepEqual(applied.offers[0], offers[0], 'the record must be byte-identical');
  }
  assert.equal(shouldAcceptRefreshedEvidence(browseAnswer(['A|1|0'])), true);
});

await test('a refresh keeps the product match, price, title, Dutch facts and URL', () => {
  const offers = [deRecord('A|1|0', '00006421239', iso(40 * DAY))];
  const entry = planGermanEvidenceRefresh(offers, { now: NOW }).verify[0];
  const applied = applyGermanEvidenceRefreshResult(offers, entry, browseAnswer(['A|1|0']), { now: NOW });
  const next = applied.offers[0];
  for (const field of ['part_number', 'item_id', 'title', 'item_price', 'affiliate_url', 'match_type', 'decision', 'ships_to_nl', 'marketplace']) {
    assert.deepEqual(next[field], offers[0][field], `${field} must be copied unchanged`);
  }
  assert.equal(Object.keys(next).length, Object.keys(offers[0]).length, 'no extra fields may appear on the record');
});

await test('the refresh budget follows the measured Browse quota', () => {
  const open = resolveRefreshBudget({ budget: 500, quota: null });
  assert.equal(open.limit, 500);
  assert.equal(open.source, 'REQUESTED');

  const measured = resolveRefreshBudget({ budget: 500, quota: { search_quota: { remaining: 100 } } });
  assert.equal(measured.limit, 50, 'a 50-call reserve must be kept free');
  assert.equal(measured.source, 'QUOTA_AWARE');

  const exhausted = resolveRefreshBudget({ budget: 500, quota: { search_quota: { remaining: 20 } } });
  assert.equal(exhausted.limit, 0);
});

// ------------------------------------------------------- capacity and scheduling
await test('the refresh capacity spreads a due backlog over the days that are left', () => {
  const offers = [];
  for (let index = 0; index < 40; index += 1) {
    offers.push(deRecord(`A|${index}|0`, `0000642${String(1000 + index)}`, iso(21 * DAY)));
  }
  const plan = planGermanEvidenceRefresh(offers, { now: NOW, windowDays: 14 });
  assert.equal(plan.parts_due, 40);
  const capacity = planGermanRefreshCapacity(plan, {
    now: NOW,
    queriesPerPart: 3,
    quota: { search_quota: { remaining: 5000 } }
  });
  assert.equal(capacity.days_left, 9, 'proof written 21 days ago expires in 9 days');
  assert.equal(capacity.parts_per_day_required, 5, '40 parts in 9 days is five parts per day');
  assert.equal(capacity.parts_planned, 5);
  assert.equal(capacity.calls_planned, 15);
  assert.equal(capacity.sufficient, true);
  assert.equal(capacity.daily_runs_required, true);
});

await test('the capacity planner reports an insufficient quota instead of silently skipping evidence', () => {
  const offers = [];
  for (let index = 0; index < 20; index += 1) {
    offers.push(deRecord(`B|${index}|0`, `0000643${String(1000 + index)}`, iso(28 * DAY)));
  }
  const plan = planGermanEvidenceRefresh(offers, { now: NOW, windowDays: 14 });
  const capacity = planGermanRefreshCapacity(plan, {
    now: NOW,
    queriesPerPart: 3,
    quota: { search_quota: { remaining: 80 } }
  });
  assert.equal(capacity.calls_available, 30, 'a 50-call reserve is kept free');
  assert.equal(capacity.parts_per_day_required, 10);
  assert.equal(capacity.calls_planned, 30);
  assert.equal(capacity.sufficient, true, 'exactly the available quota is still sufficient');

  const tight = planGermanRefreshCapacity(plan, {
    now: NOW,
    queriesPerPart: 4,
    perDay: 'all',
    quota: { search_quota: { remaining: 80 } }
  });
  assert.equal(tight.calls_planned, 80);
  assert.equal(tight.sufficient, false, 'an 80-call backlog may not be planned against 30 available calls');
});

await test('parts that would lose their only German buy link are refreshed first', () => {
  const offers = [
    deRecord('A|1|0', '00006421239', iso(40 * DAY)),
    deRecord('B|2|0', '00006421239', iso(40 * DAY)),
    deRecord('C|3|0', '00006421240', iso(29 * DAY)),
    deRecord('D|4|0', '00006421241', iso(27 * DAY))
  ];
  const plan = planGermanEvidenceRefresh(offers, { now: NOW, windowDays: 14 });
  assert.equal(plan.verify[0].part_number, '00006421240', 'the single-link part comes before the two-link part');
  assert.equal(plan.verify[0].single_listing, true);
  assert.equal(plan.verify[2].part_number, '00006421239');
  assert.equal(plan.verify[2].single_listing, false);
  assert.equal(plan.verify[0].german_buy_links, 1);
  assert.equal(plan.verify[2].german_buy_links, 2);
});

await test('the query ladder keeps every additional variant a part with several listings needs', () => {
  const offers = [deRecord('A|1|0', '00006421239', iso(40 * DAY))];
  const queries = buildRefreshQueries(offers, 6);
  assert.deepEqual(queries, [
    '0000 642 1239',
    'STIHL 00006421239',
    '0000-642-1239',
    'ersatzteil 0000 642 1239',
    '00006421239'
  ]);
  // The first proven query stays first, so a refresh repeats the search that
  // already returned the listing before falling back to broader variants.
  const withHistory = buildRefreshQueries([
    deRecord('A|1|0', '00006421239', iso(40 * DAY), {
      shipping_evidence_de: { confirmed: true, confirmed_at: iso(40 * DAY), query: '00006421239 ersatzteil' }
    })
  ], 6);
  assert.equal(withHistory[0], '00006421239 ersatzteil');
});

await test('the query ladder uses the GTIN and title variants instead of cutting them off', () => {
  const offers = [deRecord('A|1|0', '00006421239', iso(40 * DAY), { gtin: '4006381333931' })];
  const queries = buildRefreshQueries(offers, 6);
  assert.ok(queries.includes('4006381333931'), 'a valid GTIN must be one of the searched variants');
  assert.ok(queries.includes('ersatzteil 0000 642 1239'), 'the title-words rung must survive the cap');
  assert.equal(new Set(queries).size, queries.length, 'no variant may be repeated');
  assert.ok(queries.length <= 6, 'the ladder stays bounded');
  assert.equal(buildRefreshQueries(offers, 2).length, 2, 'an explicit smaller cap is still honoured');
});

// -------------------------------------------------------------- refresh runner
function tempStore(offers) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'de4c-refresh-'));
  const storePath = path.join(dir, 'ebay_offers.json');
  fs.writeFileSync(storePath, JSON.stringify({ updated_at: '2026-12-05T00:00:00Z', offers }, null, 2));
  return { dir, storePath, reportPath: path.join(dir, 'report.json') };
}

function fakeClient(handler) {
  return {
    preflight: () => ({ enabled: true, ready: true, missing: [] }),
    isConfigured: () => true,
    getRateLimitQuota: async () => ({ status: 'OK', search_quota: { remaining: 5000 } }),
    searchPartSummariesForDelivery: handler
  };
}

function readStore(storePath) {
  return JSON.parse(fs.readFileSync(storePath, 'utf8'));
}

await test('a dry run reports new proof without writing the store', async () => {
  const expiredAt = iso(40 * DAY);
  const { dir, storePath, reportPath } = tempStore([deRecord('A|1|0', '00006421239', expiredAt)]);
  const before = fs.readFileSync(storePath, 'utf8');
  const report = await runGermanEvidenceRefresh({
    storePath,
    reportPath,
    apply: false,
    now: NOW,
    client: fakeClient(async () => browseAnswer(['A|1|0']))
  });

  assert.equal(report.status, 'REFRESHED');
  assert.equal(report.results.items_refreshed, 1);
  assert.equal(report.store_written, false);
  assert.equal(fs.readFileSync(storePath, 'utf8'), before, 'a dry run must not change the store');
  assert.equal(report.evidence_after.usable, 1, 'the report still shows the result of the run');
  assert.ok(fs.existsSync(reportPath), 'the run must leave a report');
  fs.rmSync(dir, { recursive: true, force: true });
});

await test('--apply writes the store atomically with a backup', async () => {
  const expiredAt = iso(40 * DAY);
  const { dir, storePath, reportPath } = tempStore([deRecord('A|1|0', '00006421239', expiredAt)]);
  const report = await runGermanEvidenceRefresh({
    storePath,
    reportPath,
    apply: true,
    now: NOW,
    client: fakeClient(async () => browseAnswer(['A|1|0']))
  });

  assert.equal(report.status, 'REFRESHED');
  assert.equal(report.store_written, true);
  assert.ok(report.backup_path && fs.existsSync(report.backup_path), 'a backup must exist');
  const stored = readStore(storePath).offers[0];
  assert.equal(stored.shipping_evidence_de.confirmed_at, new Date(NOW).toISOString());
  assert.equal(stored.item_price, 19.99, 'the price must be unchanged');
  assert.equal(classifyGermanEvidence(stored, NOW), 'USABLE');
  fs.rmSync(dir, { recursive: true, force: true });
});

await test('without API access nothing is written and expired proof stays expired', async () => {
  const expiredAt = iso(40 * DAY);
  const { dir, storePath, reportPath } = tempStore([deRecord('A|1|0', '00006421239', expiredAt)]);
  const before = fs.readFileSync(storePath, 'utf8');
  const report = await runGermanEvidenceRefresh({
    storePath,
    reportPath,
    apply: true,
    now: NOW,
    client: {
      preflight: () => ({ enabled: false, ready: false, missing: ['EBAY_CLIENT_ID', 'EBAY_CLIENT_SECRET'] }),
      isConfigured: () => false,
      searchPartSummariesForDelivery: async () => {
        throw new Error('the refresh must not call the API without access');
      }
    }
  });

  assert.equal(report.status, 'BLOCKED_NO_CREDENTIALS');
  assert.equal(report.store_written, false);
  assert.equal(fs.readFileSync(storePath, 'utf8'), before);
  assert.equal(classifyGermanEvidence(readStore(storePath).offers[0], NOW), 'EXPIRED');
  fs.rmSync(dir, { recursive: true, force: true });
});

await test('a rate-limited answer stops the run without extending evidence', async () => {
  const expiredAt = iso(40 * DAY);
  const { dir, storePath, reportPath } = tempStore([deRecord('A|1|0', '00006421239', expiredAt)]);
  const before = fs.readFileSync(storePath, 'utf8');
  const report = await runGermanEvidenceRefresh({
    storePath,
    reportPath,
    apply: true,
    now: NOW,
    client: fakeClient(async () => ({
      success: false,
      items: [],
      http_status: 429,
      rate_limited: true,
      errors: ['eBay Browse API returned HTTP 429']
    }))
  });

  assert.equal(report.status, 'RATE_LIMITED');
  assert.equal(report.results.rate_limited, true);
  assert.equal(fs.readFileSync(storePath, 'utf8'), before);
  fs.rmSync(dir, { recursive: true, force: true });
});

await test('a store that is not due is left completely alone', async () => {
  const { dir, storePath, reportPath } = tempStore([deRecord('A|1|0', '00006421239', iso(2 * DAY))]);
  const before = fs.readFileSync(storePath, 'utf8');
  const report = await runGermanEvidenceRefresh({
    storePath,
    reportPath,
    apply: true,
    now: NOW,
    client: fakeClient(async () => {
      throw new Error('no API call may be made for fresh evidence');
    })
  });
  assert.equal(report.status, 'NO_WORK');
  assert.equal(fs.readFileSync(storePath, 'utf8'), before);
  fs.rmSync(dir, { recursive: true, force: true });
});

await test('a part with several listings keeps querying until every listing is proven', async () => {
  const expiredAt = iso(40 * DAY);
  const offers = [
    deRecord('A|1|0', '00006421239', expiredAt),
    deRecord('B|2|0', '00006421239', expiredAt)
  ];
  const { dir, storePath, reportPath } = tempStore(offers);
  const seen = [];
  const report = await runGermanEvidenceRefresh({
    storePath,
    reportPath,
    apply: true,
    now: NOW,
    queriesPerPart: 4,
    client: fakeClient(async ({ query }) => {
      seen.push(query);
      if (query === '0000 642 1239') return browseAnswer(['A|1|0']);
      if (query === '0000-642-1239') return browseAnswer(['B|2|0']);
      return browseAnswer([]);
    })
  });

  assert.deepEqual(seen, ['0000 642 1239', 'STIHL 00006421239', '0000-642-1239'],
    'every distinct variant must run until the listing the first answer did not return is proven');
  assert.equal(seen.length, 3, 'and the runner stops as soon as all targeted listings are proven');
  assert.equal(report.results.api_calls, 3);
  assert.equal(report.results.items_refreshed, 2);
  assert.equal(report.parts[0].outcome, 'REFRESHED');
  assert.equal(report.parts[0].items_not_returned, 0);
  const stored = readStore(storePath).offers;
  assert.equal(stored.length, 2);
  assert.ok(stored.every(offer => classifyGermanEvidence(offer, NOW) === 'USABLE'));
  fs.rmSync(dir, { recursive: true, force: true });
});

await test('a part whose listings never come back stays expired after all query variants', async () => {
  const expiredAt = iso(40 * DAY);
  const offers = [deRecord('A|1|0', '00006421239', expiredAt)];
  const { dir, storePath, reportPath } = tempStore(offers);
  const before = fs.readFileSync(storePath, 'utf8');
  const report = await runGermanEvidenceRefresh({
    storePath,
    reportPath,
    apply: true,
    now: NOW,
    queriesPerPart: 3,
    client: fakeClient(async () => browseAnswer([]))
  });
  assert.equal(report.results.api_calls, 3, 'all three variants are tried before giving up');
  assert.equal(report.parts[0].outcome, 'NOT_RETURNED');
  assert.equal(fs.readFileSync(storePath, 'utf8'), before, 'nothing is written without new proof');
  assert.equal(classifyGermanEvidence(readStore(storePath).offers[0], NOW), 'EXPIRED');
  fs.rmSync(dir, { recursive: true, force: true });
});

await test('a daily run refreshes its share and the next run continues where the previous stopped', async () => {
  const records = [];
  for (let index = 0; index < 10; index += 1) {
    records.push(deRecord(`C|${index}|0`, `0000644${String(1000 + index)}`, iso(25 * DAY)));
  }
  const { dir, storePath, reportPath } = tempStore(records);
  const byPart = new Map(records.map(record => [record.part_number, record.item_id]));
  const client = fakeClient(async ({ partNumber }) => browseAnswer([byPart.get(partNumber)]));

  const runs = [];
  for (let attempt = 0; attempt < 15; attempt += 1) {
    const report = await runGermanEvidenceRefresh({ storePath, reportPath, apply: true, now: NOW, client });
    runs.push(report);
    if (report.status === 'NO_WORK') break;
  }

  assert.equal(runs[0].status, 'REFRESHED');
  assert.equal(runs[0].plan.parts_checked, 2, 'the backlog is spread: 10 parts over 5 days is 2 per run');
  assert.equal(runs[0].plan.parts_remaining, 8);
  const last = runs[runs.length - 1];
  assert.equal(last.status, 'NO_WORK', 'the work is finished instead of looping forever');
  assert.ok(runs.every(run => run.plan.parts_checked <= 5), 'no run refreshes the whole cliff at once');
  assert.equal(runs.reduce((total, run) => total + run.results.items_refreshed, 0), 10);
  const stored = readStore(storePath).offers;
  assert.equal(stored.length, 10);
  assert.ok(stored.every(offer => classifyGermanEvidence(offer, NOW) === 'USABLE'));
  assert.ok(stored.every(offer => offer.shipping_evidence_de.confirmed_at !== iso(25 * DAY)),
    'every listing was re-proven at run time');
  fs.rmSync(dir, { recursive: true, force: true });
});

await test('a run stopped by the budget can be restarted and skips what it already proved', async () => {
  const expiredAt = iso(40 * DAY);
  const offers = [
    deRecord('A|1|0', '00006421239', expiredAt),
    deRecord('B|2|0', '00006421240', expiredAt)
  ];
  const { dir, storePath, reportPath } = tempStore(offers);
  const client = fakeClient(async ({ partNumber }) => browseAnswer([
    offers.find(offer => offer.part_number === partNumber).item_id
  ]));

  const first = await runGermanEvidenceRefresh({
    storePath, reportPath, apply: true, now: NOW, budget: 1, queriesPerPart: 2, perDay: 'all', client
  });
  assert.equal(first.status, 'REFRESHED');
  assert.equal(first.results.api_calls, 1);
  assert.equal(first.plan.parts_remaining, 1);

  const second = await runGermanEvidenceRefresh({
    storePath, reportPath, apply: true, now: NOW, budget: 4, queriesPerPart: 2, perDay: 'all', client
  });
  assert.equal(second.plan.parts_due, 1, 'the first part is no longer due');
  assert.equal(second.results.items_refreshed, 1);
  assert.equal(second.plan.parts_remaining, 0);
  assert.ok(readStore(storePath).offers.every(offer => classifyGermanEvidence(offer, NOW) === 'USABLE'));
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------- audit
await test('the audit flags duplicates, broken timestamps and mixed marketplace parameters', () => {
  const record = deRecord('A|1|0', '00006421239', iso(2 * DAY));
  const report = auditGermanEvidenceStore({
    offers: [
      record,
      { ...record }, // duplicate
      deRecord('B|2|0', '00006421240', iso(2 * DAY), {
        affiliate_url: 'https://www.ebay.de/itm/2?mkrid=1346-53482-19255-0&campid=5339245312'
      }),
      deRecord('C|3|0', '00006421241', iso(2 * DAY), { last_shipping_verified_de: iso(10 * DAY) })
    ]
  }, { now: NOW, runtimeDoc: null, runtimePath: null });

  assert.equal(report.status, 'VIOLATIONS');
  assert.equal(report.duplicates.item_part.length, 1);
  const codes = report.violations.map(violation => violation.code);
  assert.ok(codes.includes('NL_ROTATION_IN_DE_LINK'));
  assert.ok(codes.includes('EVIDENCE_TIMESTAMPS_DISAGREE'));
  assert.equal(report.exit_code, 2);
});

await test('the German affiliate URL audit accepts only the German rotation and campaign', () => {
  assert.equal(auditGermanAffiliateUrl('https://www.ebay.de/itm/1?mkrid=707-53477-19255-0&campid=5339245312').ok, true);
  assert.equal(auditGermanAffiliateUrl('https://www.ebay.nl/itm/1?mkrid=707-53477-19255-0&campid=5339245312').ok, false);
  assert.equal(auditGermanAffiliateUrl('https://www.ebay.de/itm/1?mkrid=707-53477-19255-0&campid=1').ok, false);
  assert.equal(auditGermanAffiliateUrl('').ok, false);
});

await test('the committed German evidence passes the audit', () => {
  const doc = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'affiliate', 'ebay_offers.json'), 'utf8'));
  const report = auditGermanEvidenceStore(doc, { runtimeDoc: null, runtimePath: null });
  assert.equal(report.violations.length, 0, `unexpected violations: ${JSON.stringify(report.violations.slice(0, 5))}`);
  // DE-9 baseline was 2,151 offers across 1,028 parts; Dual Market (NL+DE) must preserve >= baseline without violations.
  assert.ok(report.evidence.total >= 2151, `expected >= 2151 DE evidence records, got ${report.evidence.total}`);
  assert.equal(report.evidence.unique_items, report.evidence.total);
  assert.ok(report.evidence.unique_parts >= 1028, `expected >= 1028 DE unique parts, got ${report.evidence.unique_parts}`);
  assert.equal(germanEvidenceOffers(doc.offers).length, report.evidence.total);
});

// ------------------------------------- DE-4E query selection and evidence carry-over
await test('the six-query cap drops the compact duplicate, never the GTIN or the title words', () => {
  const offers = [deRecord('A|1|0', '00006421239', iso(40 * DAY), {
    gtin: '4006381333931',
    shipping_evidence_de: { confirmed: true, confirmed_at: iso(40 * DAY), query: '00006421239 ersatzteil' }
  })];
  const plan = buildRefreshQueryPlan(offers, 6);
  const strategies = plan.map(entry => entry.strategy);

  assert.equal(plan.length, 6, 'the ladder stays bounded to six queries');
  assert.equal(strategies[0], 'previous', 'the query that proved the listing stays first');
  for (const required of ['part', 'gtin', 'title']) {
    assert.ok(strategies.includes(required), `${required} must stay reachable within six queries`);
  }
  assert.ok(!strategies.includes('part-raw'), 'only the compact duplicate may fall off the ladder');
  assert.equal(new Set(plan.map(entry => entry.query.toLowerCase())).size, plan.length,
    'no variant may be searched twice');
});

await test('a part with several earlier queries still keeps the GTIN and title variants', () => {
  const offers = ['00006421239 ersatzteil', 'stihl 0000 642 1239', 'kettensage 00006421239'].map((query, index) =>
    deRecord(`A|${index}|0`, '00006421239', iso(40 * DAY), {
      gtin: '4006381333931',
      shipping_evidence_de: { confirmed: true, confirmed_at: iso(40 * DAY), query }
    })
  );
  const plan = buildRefreshQueryPlan(offers, 6);
  const strategies = plan.map(entry => entry.strategy);

  assert.equal(plan.length, 6);
  assert.equal(plan[0].strategy, 'previous');
  assert.ok(strategies.includes('gtin'), 'the GTIN may not be pushed out by earlier queries');
  assert.ok(strategies.includes('title'), 'the title words may not be pushed out by earlier queries');
  assert.deepEqual(plan.map(entry => entry.strategy).slice(-3).sort(), ['gtin', 'part', 'title'].sort(),
    'the identity variants are the ones pulled forward');
});

await test('an open refresh branch carries its newer evidence instead of being overwritten', () => {
  const base = [
    deRecord('A|1|0', '00006421239', iso(20 * DAY)),
    deRecord('B|2|0', '00006421240', iso(1 * DAY))
  ];
  const incoming = [
    deRecord('A|1|0', '00006421239', iso(2 * DAY), { item_price: 99, title: 'andere titel' }),
    deRecord('B|2|0', '00006421240', iso(20 * DAY)),
    deRecord('C|3|0', '00006421241', iso(2 * DAY))
  ];
  const merged = mergeNewerGermanEvidence(base, incoming);

  assert.equal(merged.adopted, 1, 'exactly the record with newer proof is carried over');
  assert.equal(merged.kept, 1, 'a newer proof in the base store is never replaced');
  assert.equal(merged.offers.length, 2, 'no record may be added or removed');

  const a = merged.offers.find(offer => offer.item_id === 'A|1|0');
  assert.equal(a.shipping_evidence_de.confirmed_at, iso(2 * DAY));
  assert.equal(classifyGermanEvidence(a, NOW), 'USABLE');
  assert.equal(a.item_price, 19.99, 'only the German fields may be carried over');
  assert.equal(a.title, 'STIHL Ersatzteil 00006421239', 'the product title must stay unchanged');

  const b = merged.offers.find(offer => offer.item_id === 'B|2|0');
  assert.equal(b.shipping_evidence_de.confirmed_at, iso(1 * DAY));
});

await test('the daily workflow carries over an open refresh branch before it writes new evidence', () => {
  const workflow = fs.readFileSync(path.join(rootDir, '.github/workflows/de-evidence-refresh.yml'), 'utf8');
  const carryIndex = workflow.indexOf('de4e_carry_over_evidence.mjs');
  const refreshIndex = workflow.indexOf('de4c_refresh_de_evidence.mjs');

  assert.ok(carryIndex > 0, 'the workflow must carry over the open refresh branch');
  assert.ok(refreshIndex > 0, 'the workflow must still run the refresh');
  assert.ok(carryIndex < refreshIndex, 'carry-over must run before the refresh writes anything');
  assert.ok(/DE_REFRESH_AUTO_MERGE/.test(workflow), 'merging stays behind an explicit opt-in switch');
  assert.ok(/workflow_dispatch/.test(workflow), 'the workflow stays manually dispatchable');
});

await test('a refresh of the German twin never stamps the Dutch record of the same listing', () => {
  // The store holds the same eBay listing once per marketplace. Only the
  // EBAY_DE record is planned for a German refresh, so only that record may
  // receive German proof; the EBAY_NL record must stay byte-identical.
  const german = deRecord('X|9|0', '00001958200', iso(40 * DAY));
  const dutch = {
    ...german,
    marketplace: 'EBAY_NL',
    marketplace_id: 'EBAY_NL',
    ships_to_de: undefined,
    shipping_status_de: undefined,
    shipping_evidence_de: undefined,
    last_shipping_verified_de: undefined,
    de_activation: undefined
  };
  const offers = [german, dutch];
  const entry = planGermanEvidenceRefresh(offers, { now: NOW }).verify[0];
  const applied = applyGermanEvidenceRefreshResult(offers, entry, browseAnswer(['X|9|0']), { now: NOW });

  assert.equal(applied.refreshed, 1, 'only the German record is refreshed');
  assert.equal(applied.offers[1].ships_to_de, undefined, 'the Dutch record keeps no German shipping claim');
  assert.equal(applied.offers[1].shipping_evidence_de, undefined, 'the Dutch record keeps no German evidence');
  assert.deepEqual(applied.offers[1], dutch, 'the Dutch record must be byte-identical');
});

await test('the carry-over never copies German evidence onto the Dutch twin of a listing', () => {
  const older = iso(30 * DAY);
  const dutch = deRecord('Y|7|0', '00006421239', older, { marketplace: 'EBAY_NL', marketplace_id: 'EBAY_NL' });
  const base = [{ ...dutch, ships_to_de: undefined, shipping_status_de: undefined, shipping_evidence_de: undefined, last_shipping_verified_de: undefined, de_activation: undefined }];
  const incoming = [{ ...dutch, marketplace: 'EBAY_DE', shipping_evidence_de: { ...dutch.shipping_evidence_de, confirmed_at: iso(1 * DAY) } }];

  const merged = mergeNewerGermanEvidence(base, incoming);
  assert.equal(merged.adopted, 0, 'cross-marketplace evidence is not adopted');
  assert.deepEqual(merged.offers[0], base[0], 'the Dutch record stays unchanged');
});

console.log('===============================================================');
console.log(`DE-4C suites: ${results.length} | passed: ${results.length - failures} | failed: ${failures}`);
console.log('===============================================================');
process.exit(failures > 0 ? 1 : 0);
