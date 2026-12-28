/**
 * Wave 10L — measured commercial scaling regression tests:
 *  - run 51758446258 is durably registered as PUBLISHED (PR #509) on main;
 *  - the 25-12 guard blocks a duplicate commercial batch in the same window;
 *  - measured route weights keep a 40% NO_BUY_LINK floor when enough
 *    candidates exist, but do not force it when the queue is too small;
 *  - the budget stays at 5.000 / reserve 400 / max 1.400 calls;
 *  - the 703-part coverage discrepancy was a measurement error: the published
 *    union now counts publishable NL and DE links on the same country basis;
 *  - the workflow persists the PUBLISHED outcome after merge via a
 *    metadata-only follow-up PR without live API calls.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  computeMeasuredRouteWeights,
  COMMERCIAL_QUEUE_WEIGHTS,
  NO_BUY_LINK_MINIMUM_SHARE,
  NO_BUY_LINK_ESTIMATED_CALLS_PER_PART,
  nextPhaseAllowance
} from '../src/affiliate/CommercialSearchQueues.js';
import {
  loadDailyRunLedger
} from '../src/affiliate/DailyRunLedger.js';
import {
  allocateDailyWorkflowBudget,
  evaluateDailyRunGuard
} from '../src/affiliate/WorkflowCoordinator.js';
import { evaluateDispatchWatchdog } from '../src/affiliate/EbayDispatchWatchdog.js';
import { collectDatabaseMonitorStats } from '../src/databaseMonitor.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');

const CAMPAIGN = '5339245312';
const NOW = '2026-12-25T10:00:00.000Z';
const RUN_ID = '51758446258';
const WINDOW = '2026-12-25T08:00:00.000Z';

function nlOffer(partNumber, numericId) {
  const url = `https://www.ebay.nl/itm/${numericId}?mkevt=1&mkcid=1&mkrid=1346-53482-19255-0&campid=${CAMPAIGN}&customid=&toolid=10049`;
  return {
    status: 'ACTIVE',
    decision: 'ACCEPT',
    match_type: 'EXACT_MPN',
    part_number: partNumber,
    marketplace: 'EBAY_NL',
    marketplace_id: 'EBAY_NL',
    item_id: `v1|${numericId}|0`,
    title: `STIHL ${partNumber}`,
    affiliate_url: url,
    price: 19.9,
    currency: 'EUR',
    ships_to_nl: true,
    shipping_status: 'SHIPS_TO_NL_CONFIRMED',
    shipping_evidence: { source: 'TEST_FIXTURE', confirmed: true, confirmed_at: NOW },
    last_shipping_verified_nl: NOW,
    shipping_cost_nl: 4.95,
    checked_at: NOW
  };
}

function deOnlyOffer(partNumber, numericId) {
  const url = `https://www.ebay.de/itm/${numericId}?mkevt=1&mkcid=1&mkrid=707-53477-19255-0&campid=${CAMPAIGN}&customid=&toolid=10049`;
  return {
    status: 'ACTIVE',
    decision: 'ACCEPT',
    match_type: 'EXACT_MPN',
    part_number: partNumber,
    marketplace: 'EBAY_DE',
    marketplace_id: 'EBAY_DE',
    item_id: `v1|${numericId}|0`,
    title: `STIHL ${partNumber}`,
    affiliate_url: url,
    affiliate_url_de: url,
    price: 19.9,
    currency: 'EUR',
    ships_to_nl: false,
    shipping_status: 'SHIPPING_UNKNOWN',
    shipping_evidence: null,
    ships_to_de: true,
    shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
    shipping_evidence_de: { source: 'TEST_FIXTURE', confirmed: true, confirmed_at: NOW },
    last_shipping_verified_de: NOW,
    shipping_cost_de: 4.95,
    checked_at: NOW
  };
}

test('Wave 10L: run 51758446258 is registered as PUBLISHED (PR #509) and blocks a duplicate batch', () => {
  const ledger = loadDailyRunLedger(path.join(root, 'data/affiliate/ebay_daily_run_ledger.json'));
  const record = ledger.records.find(entry => String(entry.run_id) === RUN_ID);
  assert.ok(record, 'the 25 December run must be in the ledger');
  assert.equal(record.window_start_utc, WINDOW);
  assert.equal(record.outcome, 'COMMERCIAL_RUN_COMPLETED');
  assert.equal(record.publication_status, 'PUBLISHED');
  assert.equal(record.pr_number, 509);
  assert.equal(record.mode, 'COMMERCIAL');
  assert.equal(record.reason, 'PUBLISHED');
  assert.equal(record.discovery_status, 'COMPLETED');
  assert.equal(record.live_api_calls, 1341);
  assert.equal(record.new_active_offers, 127);
  assert.equal(record.first_nl_buyable_parts_added, 2);
  assert.equal(record.first_de_buyable_parts_added, 106);
  assert.equal(record.first_any_buyable_parts_added, 10);
  assert.equal(record.recorded_at, '2026-12-25T09:06:55.452Z', 'the original execution timestamp is preserved');
  assert.ok(Date.parse(record.updated_at) > Date.parse(record.recorded_at));

  // EBAY_DAILY_RUN_OUTCOME.json is the latest-run mirror and is overwritten by
  // the next legitimate daily run. Assert only internal consistency with the
  // immutable ledger; the historical assertions above stay on the ledger.
  const outcomeDoc = JSON.parse(fs.readFileSync(path.join(root, 'output/dual-market/EBAY_DAILY_RUN_OUTCOME.json'), 'utf8'));
  const mirrored = ledger.records.find(entry => String(entry.run_id) === String(outcomeDoc.record.run_id));
  assert.ok(mirrored, 'EBAY_DAILY_RUN_OUTCOME.json must mirror a record that exists in the ledger');
  assert.equal(outcomeDoc.record.outcome, mirrored.outcome);
  assert.equal(outcomeDoc.record.publication_status, mirrored.publication_status);
  assert.equal(outcomeDoc.record.pr_number, mirrored.pr_number);

  const failed = ledger.records.find(entry => String(entry.run_id) === '51547521458');
  assert.equal(failed.outcome, 'FAILED');
  assert.equal(failed.live_api_calls, null);

  const guard = evaluateDailyRunGuard({
    now: new Date('2026-12-25T16:00:00.000Z'),
    eventName: 'schedule',
    ledger
  });
  assert.equal(guard.should_run, false);
  assert.equal(guard.window_outcome, 'COMMERCIAL_RUN_COMPLETED');
  assert.equal(guard.reason, 'DAILY_RUN_ALREADY_COMPLETED_IN_QUOTA_WINDOW');

  const watchdog = evaluateDispatchWatchdog({
    runs: [],
    ledger,
    now: new Date('2026-12-25T16:00:00.000Z')
  });
  assert.equal(watchdog.should_dispatch, false, 'a completed window must never get a second commercial dispatch');
});

test('Wave 10L: measured route weights keep at least 40% NO_BUY_LINK when enough candidates exist', () => {
  const budget = allocateDailyWorkflowBudget({
    remainingQuota: 5000,
    limit: 5000,
    safetyReserve: 400,
    requestedCap: 1400
  });
  assert.equal(budget.total_budget, 1400);
  assert.equal(budget.safety_reserve, 400);
  assert.equal(budget.usable_after_reserve, 4600);
  assert.ok(budget.total_budget <= 1400, 'autonomous batch cap stays at 1.400 calls');
  assert.equal(NO_BUY_LINK_MINIMUM_SHARE, 0.40);
  assert.equal(NO_BUY_LINK_ESTIMATED_CALLS_PER_PART, 2);

  // Wave 10X: the daily run overwrites output/dual-market/DUAL_MARKET_REPORT.json
  // with new route measurements. This regression test validates the weighting
  // contract against a frozen three-run measurement (27-12), not the mutable
  // latest run artifact.
  const routePerformance = {
    seller_sweeps: { calls: 126, first_de_links: 0, first_nl_links: 0 },
    direct_de_verification: { calls: 139, first_de_links: 40, first_nl_links: 0 },
    NO_BUY_LINK: { calls: 1600, first_de_links: 49, first_nl_links: 3 },
    NO_NL_LINK: { calls: 85, first_de_links: 0, first_nl_links: 0 },
    NO_DE_LINK: { calls: 1376, first_de_links: 252, first_nl_links: 0 },
    CANDIDATE_MISSING_EVIDENCE: { calls: 126, first_de_links: 0, first_nl_links: 0 },
    EXTRA_OFFER: { calls: 49, first_de_links: 0, first_nl_links: 0 }
  };
  assert.ok(routePerformance?.NO_DE_LINK?.calls > 0, 'frozen route performance must be present');
  assert.ok(routePerformance?.NO_BUY_LINK?.calls > 0, 'frozen NO_BUY_LINK performance must be present');
  const deYield = routePerformance.NO_DE_LINK.first_de_links / routePerformance.NO_DE_LINK.calls;
  const noBuyYield = (routePerformance.NO_BUY_LINK.first_nl_links + routePerformance.NO_BUY_LINK.first_de_links) / routePerformance.NO_BUY_LINK.calls;
  assert.ok(deYield > noBuyYield, 'the frozen run shows the DE route outyields NO_BUY_LINK');

  const required = Math.ceil((budget.total_budget * NO_BUY_LINK_MINIMUM_SHARE) / NO_BUY_LINK_ESTIMATED_CALLS_PER_PART);
  assert.equal(required, 280);

  const plan = computeMeasuredRouteWeights({
    baselineWeights: COMMERCIAL_QUEUE_WEIGHTS,
    routePerformance,
    minimumRouteShares: { NO_BUY_LINK: NO_BUY_LINK_MINIMUM_SHARE },
    availableCandidates: { NO_BUY_LINK: 5000 },
    minimumShareCandidateRequirements: { NO_BUY_LINK: required }
  });
  assert.equal(plan.candidate_requirements.NO_BUY_LINK.applied, true);
  assert.ok(plan.weights.NO_BUY_LINK >= 0.40 - 1e-9, 'NO_BUY_LINK must keep its 40% floor');
  assert.ok(plan.weights.NO_DE_LINK > plan.weights.NO_BUY_LINK, 'the measured DE route keeps a larger share');
  const weightSum = Object.values(plan.weights).reduce((sum, value) => sum + value, 0);
  assert.ok(Math.abs(weightSum - 1) < 1e-9, 'weights sum to 1');
  for (const [name, weight] of Object.entries(plan.weights)) {
    assert.ok(weight >= 0.02 - 1e-9, `${name} keeps the exploration floor`);
  }
  const noBuyBudget = nextPhaseAllowance({ totalBudget: 1400, weight: plan.weights.NO_BUY_LINK, spent: 140 });
  assert.equal(noBuyBudget.planned_calls, 560, '40% of 1.400 calls are reserved for NO_BUY_LINK');

  const noFloorPlan = computeMeasuredRouteWeights({
    baselineWeights: COMMERCIAL_QUEUE_WEIGHTS,
    routePerformance,
    minimumRouteShares: { NO_BUY_LINK: NO_BUY_LINK_MINIMUM_SHARE },
    availableCandidates: { NO_BUY_LINK: 10 },
    minimumShareCandidateRequirements: { NO_BUY_LINK: required }
  });
  assert.equal(noFloorPlan.candidate_requirements.NO_BUY_LINK.applied, false);
  assert.ok(noFloorPlan.weights.NO_BUY_LINK < 0.40, 'a too-small queue does not reserve budget it cannot spend');
});

test('Wave 10L: published NL+DE coverage counts DE-only links and has no false 703-part discrepancy', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave10l-coverage-'));
  const affiliateDir = path.join(dir, 'affiliate');
  fs.mkdirSync(affiliateDir, { recursive: true });
  fs.writeFileSync(path.join(affiliateDir, 'ebay_offers.json'), JSON.stringify({
    schema_version: '1.0.0',
    campaign_id: CAMPAIGN,
    updated_at: NOW,
    offers: [
      nlOffer('11231201612', '900001'),
      deOnlyOffer('11231201613', '900002')
    ]
  }, null, 2), 'utf8');

  const previousDir = process.env.AFFILIATE_DATA_DIR;
  process.env.AFFILIATE_DATA_DIR = dir;
  try {
    const stats = collectDatabaseMonitorStats({}, { cache: false });
    assert.equal(stats.ebayActiveOffers, 2);
    assert.equal(stats.ebayPublishedOffers, 1, 'the NL-only publication gate still publishes the Dutch offer');
    assert.equal(
      stats.dualMarket.overlap.country_union_unique_parts,
      stats.uniquePartsWithBuyOption,
      'country union equals the store union with buy options'
    );
    assert.equal(
      stats.publishedUniquePartsWithBuyOption,
      stats.dualMarket.overlap.country_union_unique_parts,
      'the DE-only offer is a published buy link in the country union, not a discrepancy'
    );
    assert.equal(stats.publishedUniquePartsWithBuyOption, stats.uniquePartsWithBuyOption);
  } finally {
    if (previousDir === undefined) delete process.env.AFFILIATE_DATA_DIR;
    else process.env.AFFILIATE_DATA_DIR = previousDir;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Wave 10L: workflow persists the published outcome after merge via a metadata-only follow-up PR', () => {
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/dual-market-expansion.yml'), 'utf8');
  const recordIdx = workflow.indexOf('Record successful publication outcome');
  const persistIdx = workflow.indexOf('Persist published run outcome to main (metadata-only)');
  assert.ok(recordIdx >= 0, 'the publication recording step must exist');
  assert.ok(persistIdx > recordIdx, 'persistence must run after the publication outcome is recorded');
  const endIdx = workflow.indexOf('Upload autonomous release report artifact', persistIdx);
  const block = workflow.slice(persistIdx, endIdx > persistIdx ? endIdx : undefined);
  assert.match(block, /automation\/daily-run-outcome-/);
  assert.match(block, /wave8n_automerge_helper\.mjs/);
  assert.match(block, /--auto-merge="true"/);
  assert.match(block, /data\/affiliate\/ebay_daily_run_ledger\.json/);
  assert.match(block, /EBAY_DAILY_RUN_OUTCOME\.json/);
  assert.ok(!/dual_market_affiliate_expansion\.mjs/.test(block), 'the follow-up must not run expansion');
  assert.ok(!/--live\b/.test(block), 'the follow-up must not spend eBay API calls');
});
