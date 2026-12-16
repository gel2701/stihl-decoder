import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  COMMERCIAL_QUEUE_WEIGHTS,
  accumulateRoutePerformance,
  buildCommercialSearchQueues,
  computeMeasuredRouteWeights,
  orderRoutesByMeasuredYield
} from '../src/affiliate/CommercialSearchQueues.js';
import {
  CLAIM_TYPE,
  assessProductionSnapshot,
  buildProductionSnapshot,
  classifyProductionClaim,
  summarizeProductionSnapshot
} from '../src/affiliate/ProductionAdmission.js';
import {
  allocateDailyWorkflowBudget,
  DEFAULT_SAFETY_QUOTA_RESERVE
} from '../src/affiliate/WorkflowCoordinator.js';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');
const NOW = Date.parse('2026-12-17T09:00:00.000Z');

test('Wave 10H queues use reliable production coverage for both providers and reclassify NL/DE separately', () => {
  const productionMarketsByPart = new Map([
    ['P1', new Set(['ebay.nl'])],
    ['P2', new Set(['amazon.de'])],
    ['P3', new Set(['amazon.nl', 'amazon.de'])],
    ['P4', new Set(['ebay.nl', 'amazon.de'])],
    ['P5', new Set(['ebay.nl', 'ebay.de'])]
  ]);
  const doc = buildCommercialSearchQueues({
    catalogPartNumbers: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'],
    // Repository has P5 NL-only; production adds DE so it must reclassify to
    // extra offers instead of receiving another first-DE search.
    ebayOffers: [{ status: 'ACTIVE', part_number: 'P5', marketplace: 'EBAY_NL', ships_to_nl: true, ships_to_de: false }],
    productionMarketsByPart,
    productionCoverageReliable: true,
    now: NOW
  });
  assert.deepEqual(doc.queues.NO_BUY_LINK.map(entry => entry.part_number), ['P6']);
  assert.deepEqual(doc.queues.NO_NL_LINK.map(entry => entry.part_number), ['P2']);
  assert.deepEqual(doc.queues.NO_DE_LINK.map(entry => entry.part_number), ['P1']);
  assert.deepEqual(doc.queues.EXTRA_OFFER.map(entry => entry.part_number).sort(), ['P3', 'P4', 'P5']);
  assert.equal(doc.production_coverage.reliable, true);
  assert.equal(doc.production_coverage.nl_parts, 4);
  assert.equal(doc.production_coverage.de_parts, 4);
  assert.equal(doc.coverage_counts.production_coverage_reliable, true);
  assert.deepEqual(doc.production_coverage.market_counts, {
    'ebay.nl': 3,
    'ebay.de': 1,
    'amazon.de': 3,
    'amazon.nl': 1
  });

  // Unreliable production data never reclassifies parts or proves first links.
  const untrusted = buildCommercialSearchQueues({
    catalogPartNumbers: ['P1', 'P6'],
    productionMarketsByPart,
    productionCoverageReliable: false,
    now: NOW
  });
  assert.equal(untrusted.production_coverage.reliable, false);
  assert.deepEqual(untrusted.queues.NO_BUY_LINK.map(entry => entry.part_number).sort(), ['P1', 'P6']);
  assert.equal(untrusted.coverage_counts.production_nl_parts, 0);
});

test('Wave 10H production snapshot reliability fails closed on missing, stale and inconsistent data', () => {
  const payload = {
    generatedAt: '2026-12-17T08:00:00.000Z',
    unique_parts_count: 2,
    active_offers_total: 3,
    amazon_active_offers_count: 1,
    ebay_active_offers_count: 2,
    buyable_part_numbers: ['00000071900', '00000071902'],
    marketplace_by_part: {
      '00000071900': ['amazon.nl', 'ebay.nl'],
      '00000071902': ['ebay.de']
    }
  };
  const fresh = buildProductionSnapshot(payload);
  const assessment = assessProductionSnapshot(fresh, { now: NOW, maxAgeHours: 24 });
  assert.equal(assessment.reliable, true);
  assert.equal(assessment.reasons.length, 0);
  const summary = summarizeProductionSnapshot(fresh);
  assert.equal(summary.unique_parts, 2);
  assert.equal(summary.nl_parts, 1);
  assert.equal(summary.de_parts, 1);
  assert.equal(summary.by_marketplace['ebay.nl'], 1);
  assert.equal(summary.by_marketplace['ebay.de'], 1);

  assert.equal(assessProductionSnapshot(buildProductionSnapshot(null)).reliable, false);
  const stale = buildProductionSnapshot({ ...payload, generatedAt: '2026-12-14T08:00:00.000Z' });
  assert.ok(assessProductionSnapshot(stale, { now: NOW, maxAgeHours: 24 }).reasons.includes('STALE_SNAPSHOT'));
  const undated = buildProductionSnapshot({ ...payload, generatedAt: null });
  assert.ok(assessProductionSnapshot(undated, { now: NOW }).reasons.includes('MISSING_GENERATED_AT'));
  const inconsistent = buildProductionSnapshot({ ...payload, unique_parts_count: 99 });
  assert.ok(assessProductionSnapshot(inconsistent, { now: NOW }).reasons.includes('INCONSISTENT_SNAPSHOT_COUNT'));
  const empty = buildProductionSnapshot({ generatedAt: payload.generatedAt, unique_parts_count: 0, buyable_part_numbers: [], marketplace_by_part: {} });
  assert.ok(assessProductionSnapshot(empty, { now: NOW }).reasons.includes('EMPTY_SNAPSHOT'));
});

test('Wave 10H delivery-market coverage from production classifies NL/DE separately including cross-border', () => {
  const payload = {
    generatedAt: '2026-12-17T08:00:00.000Z',
    unique_parts_count: 3,
    active_offers_total: 3,
    amazon_active_offers_count: 0,
    ebay_active_offers_count: 3,
    buyable_part_numbers: ['00000071900', '00000071902', '00000071903'],
    marketplace_by_part: {
      '00000071900': ['ebay.nl'],
      '00000071902': ['ebay.de'],
      '00000071903': ['ebay.de']
    },
    delivery_markets_by_part: {
      // 71900: NL only; 71902: cross-border DE offer confirmed to NL only;
      // 71903: NL and DE.
      '00000071900': ['nl'],
      '00000071902': ['nl'],
      '00000071903': ['nl', 'de']
    }
  };
  const snapshot = buildProductionSnapshot(payload);
  assert.equal(assessProductionSnapshot(snapshot, { now: NOW }).reliable, true);
  const summary = summarizeProductionSnapshot(snapshot);
  assert.equal(summary.nl_parts, 3);
  assert.equal(summary.de_parts, 1);
  assert.equal(summary.delivery_market_aware, true);

  const deClaim = classifyProductionClaim({ partNumber: '00000071902', marketplace: 'ebay.de', production: snapshot });
  assert.equal(deClaim.firsts.includes(CLAIM_TYPE.FIRST_NL_OPPORTUNITY), false);
  assert.equal(deClaim.firsts.includes(CLAIM_TYPE.FIRST_DE_OPPORTUNITY), true);
  assert.equal(deClaim.firsts.includes(CLAIM_TYPE.FIRST_DIRECT_LINK), false);
  const nlClaim = classifyProductionClaim({ partNumber: '00000071900', marketplace: 'ebay.nl', production: snapshot });
  assert.equal(nlClaim.firsts.includes(CLAIM_TYPE.FIRST_NL_OPPORTUNITY), false);
  assert.equal(nlClaim.firsts.length, 0);

  const doc = buildCommercialSearchQueues({
    catalogPartNumbers: ['00000071900', '00000071902', '00000071903', '00000071904'],
    ebayOffers: [
      { status: 'ACTIVE', part_number: '00000071900', marketplace: 'EBAY_NL', ships_to_nl: true, ships_to_de: false },
      { status: 'ACTIVE', part_number: '00000071902', marketplace: 'EBAY_DE', ships_to_nl: false, ships_to_de: false },
      { status: 'ACTIVE', part_number: '00000071903', marketplace: 'EBAY_DE', ships_to_nl: true, ships_to_de: true }
    ],
    productionMarketsByPart: snapshot.delivery_parts,
    productionCoverageReliable: true,
    now: NOW
  });
  assert.deepEqual(doc.queues.NO_BUY_LINK.map(entry => entry.part_number), ['00000071904']);
  assert.deepEqual(doc.queues.NO_DE_LINK.map(entry => entry.part_number).sort(), ['00000071900', '00000071902']);
  assert.deepEqual(doc.queues.NO_NL_LINK, []);
  assert.deepEqual(doc.queues.EXTRA_OFFER.map(entry => entry.part_number), ['00000071903']);
});

test('Wave 10H quota safety: unknown remaining quota grants zero budget, reserve and batch cap stay intact', () => {
  for (const unknown of [null, undefined, '', false, 'abc']) {
    const blocked = allocateDailyWorkflowBudget({ remainingQuota: unknown, requestedCap: 1400 });
    assert.equal(blocked.status, 'QUOTA_UNKNOWN');
    assert.equal(blocked.total_budget, 0);
    assert.equal(blocked.remaining_quota, null);
  }
  const reserveProtected = allocateDailyWorkflowBudget({ remainingQuota: 350, safetyReserve: DEFAULT_SAFETY_QUOTA_RESERVE });
  assert.equal(reserveProtected.status, 'RESERVE_PROTECTED');
  assert.equal(reserveProtected.total_budget, 0);

  const capped = allocateDailyWorkflowBudget({
    remainingQuota: 5000,
    limit: 5000,
    safetyReserve: 400,
    requestedCap: 1400
  });
  assert.equal(capped.status, 'ALLOCATED');
  assert.equal(capped.total_budget, 1400);
  assert.equal(capped.usable_after_reserve, 4600);

  const highRemaining = allocateDailyWorkflowBudget({
    remainingQuota: 5000,
    limit: 5000,
    safetyReserve: 400,
    requestedCap: 5000
  });
  assert.equal(highRemaining.total_budget, 4600, 'daily limit minus reserve is the hard ceiling');
});

test('Wave 10H search history records failed attempts, enforces cooldown and rotates lower-ranked parts in', () => {
  const fresh = new Date(NOW - 24 * 60 * 60 * 1000).toISOString();
  const expired = new Date(NOW - 5 * 24 * 60 * 60 * 1000).toISOString();
  const future = new Date(NOW + 2 * 24 * 60 * 60 * 1000).toISOString();
  const doc = buildCommercialSearchQueues({
    catalogPartNumbers: ['A1', 'A2', 'A3'],
    partMeta: new Map([
      ['A1', { gsc_tier: 1, models: ['MS 261'], sections: ['Maintenance'], maintenance: true }],
      ['A2', { gsc_tier: 0, models: ['MS 170'], sections: ['General'], repair: false }],
      ['A3', { gsc_tier: 0, models: ['MS 180'], sections: ['General'] }]
    ]),
    coverage: {
      search_history: {
        NO_BUY_LINK: {
          A1: { attempts: 2, last_attempt_at: fresh, next_eligible_at: future, consecutive_failures: 2 },
          A2: { attempts: 3, last_attempt_at: expired, next_eligible_at: expired, consecutive_failures: 0 }
        }
      }
    },
    now: NOW
  });
  assert.deepEqual(doc.queues.NO_BUY_LINK.map(entry => entry.part_number), ['A3', 'A2'],
    'fresh A1 is skipped; expired A2 returns; never-attempted A3 comes first');
  assert.equal(doc.skipped_recently_covered.NO_BUY_LINK, 1);
  const a2 = doc.queues.NO_BUY_LINK.find(entry => entry.part_number === 'A2');
  assert.equal(a2.search_attempts, 3);
  assert.equal(a2.last_attempt_at, expired);

  // Same-rank parts rotate: the part with fewer attempts is ordered first.
  const rotation = buildCommercialSearchQueues({
    catalogPartNumbers: ['B1', 'B2'],
    coverage: { search_history: { NO_BUY_LINK: { B1: { attempts: 4, last_attempt_at: expired }, B2: { attempts: 1, last_attempt_at: expired } } } },
    now: NOW
  });
  assert.deepEqual(rotation.queues.NO_BUY_LINK.map(entry => entry.part_number), ['B2', 'B1']);
});

test('Wave 10H budget weights follow measured route yield and keep an exploration floor', () => {
  const baseline = computeMeasuredRouteWeights({ baselineWeights: COMMERCIAL_QUEUE_WEIGHTS, routePerformance: {} });
  assert.equal(baseline.source, 'BASELINE_PRIOR');
  const baselineSum = Object.values(baseline.weights).reduce((sum, value) => sum + value, 0);
  assert.ok(Math.abs(baselineSum - 1) < 1e-4);

  const measured = computeMeasuredRouteWeights({
    baselineWeights: COMMERCIAL_QUEUE_WEIGHTS,
    routePerformance: {
      NO_BUY_LINK: { calls: 100, first_nl_links: 0, first_de_links: 8 },
      NO_DE_LINK: { calls: 100, first_nl_links: 0, first_de_links: 0 },
      EXTRA_OFFER: { calls: 50, first_nl_links: 1, first_de_links: 0 }
    }
  });
  assert.equal(measured.source, 'MEASURED_WITH_PRIOR');
  assert.ok(measured.weights.NO_BUY_LINK > baseline.weights.NO_BUY_LINK);
  assert.ok(measured.weights.NO_BUY_LINK > measured.weights.NO_DE_LINK);
  assert.ok(measured.weights.NO_DE_LINK < baseline.weights.NO_DE_LINK);
  assert.ok(measured.weights.NO_DE_LINK >= measured.floor);
  const sum = Object.values(measured.weights).reduce((total, value) => total + value, 0);
  assert.ok(Math.abs(sum - 1) < 1e-4);
  assert.equal(measured.route_metrics.NO_BUY_LINK.measured_yield, 0.08);

  const order = orderRoutesByMeasuredYield(
    ['NO_DE_LINK', 'NO_BUY_LINK', 'EXTRA_OFFER'],
    measured.weights,
    ['NO_BUY_LINK', 'NO_DE_LINK', 'EXTRA_OFFER']
  );
  assert.equal(order[0], 'NO_BUY_LINK');

  const cumulative = accumulateRoutePerformance({
    previous: { NO_BUY_LINK: { runs: 1, calls: 100, first_nl_links: 0, first_de_links: 8, activated_offers: 8, parts_attempted: 50 } },
    runMetrics: { NO_BUY_LINK: { calls: 100, first_nl_links: 0, first_de_links: 2, activated_offers: 2, parts_attempted: 50 } },
    now: NOW
  });
  assert.equal(cumulative.NO_BUY_LINK.calls, 200);
  assert.equal(cumulative.NO_BUY_LINK.first_de_links, 10);
  assert.equal(cumulative.NO_BUY_LINK.runs, 2);
  assert.equal(cumulative.NO_BUY_LINK.measured_yield, 0.05);
});

test('Wave 10H Amazon delivery contains new candidates and evidence enrichments, not only the same 267 rows', () => {
  const previous = JSON.parse(fs.readFileSync(path.join(ROOT, 'output', 'wave10g', 'wave10g_candidate_delivery.json'), 'utf8'));
  const delivery = JSON.parse(fs.readFileSync(path.join(ROOT, 'output', 'wave10h', 'wave10h_candidate_delivery.json'), 'utf8'));
  const summary = JSON.parse(fs.readFileSync(path.join(ROOT, 'output', 'wave10h', 'wave10h_candidate_evidence_expansion.json'), 'utf8'));
  const previousKeys = new Set((previous.candidates || []).map(row => `${row.part_number}|${row.marketplace}|${row.asin}`));
  const rows = delivery.candidates || [];
  assert.equal(delivery.previous_delivery_rows_excluded, 267);
  assert.ok(rows.length >= 400, 'new delivery is larger than the old 267 rows');
  assert.equal(rows.filter(row => previousKeys.has(`${row.part_number}|${row.marketplace}|${row.asin}`)).length, 0);
  assert.equal(delivery.matching_policy_changed, false);
  assert.equal(delivery.missing_independent_asin_is_not_rejection, true);
  assert.equal(delivery.alternative_asins_preserved, true);
  assert.equal(delivery.amazon_creators_api_used, undefined);
  assert.ok(rows.some(row => row.marketplace === 'amazon.nl'));
  assert.ok(rows.some(row => row.marketplace === 'amazon.de'));
  assert.ok(rows.some(row => row.status === 'READY_FOR_ACTIVATION'));
  assert.ok(rows.some(row => (row.alternative_asins || []).length > 0));
  assert.ok(rows.some(row => (row.evidence_enrichment?.fitment_evidence_observations || 0) > 0));
  assert.ok(rows.some(row => (row.evidence_enrichment?.same_asin_recovered_fields || []).length > 0));
  assert.ok(rows.some(row => (row.evidence_enrichment?.documentary_fitments_count || 0) > 0));
  assert.ok(rows.some(row => row.evidence_enrichment?.official_parts_documentation));
  assert.ok(rows.some(row => (row.evidence_enrichment?.supersessions_count || 0) > 0));
  assert.equal(rows.filter(row => row.status === 'REJECTED').length, 0);
  assert.equal(delivery.new_candidates_not_in_previous_delivery, summary.new_candidates.non_rejected_available);
  assert.ok(summary.new_candidates.non_rejected_available > 267);
  assert.equal(summary.policy.amazon_creators_api_used, false);
  assert.equal(summary.policy.amazon_nl_and_de_checked_separately, true);
});
