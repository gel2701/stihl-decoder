/**
 * Wave 10Y — Road to 50%: proven eBay de1 strategy in autonomous acquisition
 * and the individual 49505100301 Nilfisk correction.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildNoBuyLinkDe1Plan,
  buildNoBuyLinkQueryPlan,
  isNoBuyLinkDe1PrimaryVisit,
  noBuyLinkDe1Query
} from '../src/affiliate/CommercialSearchQueues.js';
import { findQaSuspension } from '../src/affiliate/AmazonQaSuspensions.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');

test('Wave 10Y: de1 is the primary first-visit plan for a zero-buy part (EBAY_DE:DE formatted exact)', () => {
  const pn = '11231201612';
  const plan = buildNoBuyLinkDe1Plan({ partNumber: pn, history: null });
  assert.deepEqual(plan, [{ query: '1123 120 1612', strategy: 'formatted' }]);
  assert.equal(noBuyLinkDe1Query(pn), '1123 120 1612');
  assert.equal(noBuyLinkDe1Query('123'), null);
  assert.equal(isNoBuyLinkDe1PrimaryVisit(null), true);
  assert.equal(isNoBuyLinkDe1PrimaryVisit({ query_attempts: [] }), true);
});

test('Wave 10Y: later visits continue with the remaining planned variants, not a repeated de1 query', () => {
  const pn = '11231201612';
  const history = {
    attempts: 1,
    query_attempts: [{ query: '1123 120 1612', strategy: 'formatted', market: 'DE', at: '2026-12-29T09:00:00.000Z' }]
  };
  assert.deepEqual(buildNoBuyLinkDe1Plan({ partNumber: pn, history }), []);
  assert.equal(isNoBuyLinkDe1PrimaryVisit(history), false);
  const dePlan = buildNoBuyLinkQueryPlan({ partNumber: pn, market: 'DE', history, meta: {} });
  assert.ok(dePlan.length > 0);
  assert.ok(!dePlan.some(entry => entry.query.toLowerCase() === '1123 120 1612'));
});

test('Wave 10Y: autonomous daily acquisition uses the proven de1 route and keeps 5000/400/1400 unchanged', () => {
  const script = read('scripts/dual_market_affiliate_expansion.mjs');
  assert.ok(script.includes('buildNoBuyLinkDe1Plan'));
  assert.ok(script.includes('no_buy_link_de1_primary_parts'));
  assert.ok(script.includes("const marketOrder = de1Primary ? ['DE'] : NO_BUY_LINK_MARKET_ORDER"));
  const acquisition = read('scripts/wave10y_ebay_acquisition.mjs');
  assert.match(acquisition, /const DAILY_LIMIT = 5000;/);
  assert.match(acquisition, /const SAFETY_RESERVE = 400;/);
  assert.match(acquisition, /const MAX_BATCH_BUDGET = 1400;/);
  assert.ok(fs.existsSync(path.join(root, 'scripts/wave10y_import_ebay.mjs')));
});

test('Wave 10Y: 49505100301 Nilfisk listing stays individually withheld in both markets', () => {
  for (const marketplace of ['amazon.nl', 'amazon.de']) {
    const suspension = findQaSuspension({ part_number: '49505100301', marketplace, asin: 'B0HN7SMWL3' });
    assert.ok(suspension, `${marketplace} listing must be QA suspended`);
    assert.equal(suspension.reason, 'NON_STIHL_MANUFACTURER_CONFLICT');
  }
  const doc = JSON.parse(read('data/affiliate/amazon_qa_suspended_offers.json'));
  assert.equal(doc.suspended_offers.filter(row => row.reason === 'NON_STIHL_MANUFACTURER_CONFLICT').length, 2);
  assert.equal(doc.suspended_offers.filter(row => row.wave !== '10Y').length, 10, 'earlier QA suspensions stay intact');
});
