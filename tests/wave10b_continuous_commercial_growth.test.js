import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { evaluateDailyRunGuard, classifyWorkflowRun } from '../src/affiliate/WorkflowCoordinator.js';
import {
  EBAY_DAILY_RUN_OUTCOMES,
  loadDailyRunLedger,
  recordDailyRunOutcome,
  resolveQuotaWindowStart
} from '../src/affiliate/DailyRunLedger.js';
import {
  deliveryFromCheck,
  readEvidenceArchiveSource
} from '../src/affiliate/AmazonContinuousSources.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { AMAZON_QUEUE_STATUSES } from '../src/affiliate/AmazonContinuousQueue.js';
import {
  collectCommercialHealthSnapshot,
  collectDatabaseMonitorStats,
  resetDatabaseMonitorCache
} from '../src/databaseMonitor.js';
import { renderDatabaseMonitorHtml } from '../src/components/DatabaseMonitorTemplate.js';

const ENV = {
  AMAZON_ASSOCIATE_TAG_NL: 'srihldecoder2-21',
  AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21',
  AMAZON_DIRECT_ASIN_ENABLED: 'true',
  AMAZON_CONTINUOUS_ACTIVATION_ENABLED: 'true'
};

const NOW = new Date('2026-12-14T15:00:00Z');
const WINDOW = resolveQuotaWindowStart(NOW).toISOString();

function run(overrides = {}) {
  return {
    databaseId: 900,
    status: 'completed',
    conclusion: 'success',
    event: 'schedule',
    createdAt: '2026-12-14T08:31:00Z',
    displayTitle: 'Dual Market Affiliate Expansion (NL + DE)',
    ...overrides
  };
}

function tempLedger(records = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave10b-ledger-'));
  const filePath = path.join(dir, 'ebay_daily_run_ledger.json');
  for (const record of records) {
    recordDailyRunOutcome({ filePath, ...record });
  }
  return { dir, filePath, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('Wave 10B §7: only a recorded commercial outcome blocks a second commercial batch', () => {
  const completed = evaluateDailyRunGuard({
    now: NOW,
    ledger: [{ window_start_utc: WINDOW, run_id: '1', outcome: EBAY_DAILY_RUN_OUTCOMES.COMMERCIAL_RUN_COMPLETED, recorded_at: NOW.toISOString() }],
    runs: []
  });
  assert.equal(completed.should_run, false);
  assert.equal(completed.reason, 'DAILY_RUN_ALREADY_COMPLETED_IN_QUOTA_WINDOW');
  assert.deepEqual(completed.matching_success_run_ids, ['1']);

  const noNewOffers = evaluateDailyRunGuard({
    now: NOW,
    ledger: [{ window_start_utc: WINDOW, run_id: '2', outcome: EBAY_DAILY_RUN_OUTCOMES.COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS, recorded_at: NOW.toISOString() }],
    runs: []
  });
  assert.equal(noNewOffers.should_run, false, 'a valid commercial batch without new offers is still a completed batch');

  const auditRecord = evaluateDailyRunGuard({
    now: NOW,
    ledger: [{ window_start_utc: WINDOW, run_id: '3', outcome: EBAY_DAILY_RUN_OUTCOMES.AUDIT_ONLY, recorded_at: NOW.toISOString() }],
    runs: []
  });
  assert.equal(auditRecord.should_run, true, 'an audit-only record never blocks the commercial run');
  assert.equal(auditRecord.mode, 'COMMERCIAL');
});

test('Wave 10B §7: an audit or a skipped run never counts as a completed commercial batch', () => {
  const skippedRun = evaluateDailyRunGuard({
    now: NOW,
    runs: [run({ databaseId: 901, conclusion: 'skipped' })],
    eventName: 'schedule'
  });
  assert.equal(skippedRun.should_run, true);
  assert.equal(skippedRun.reason, 'MISSED_OR_PENDING_DAILY_RUN');

  const cancelledRun = evaluateDailyRunGuard({
    now: NOW,
    runs: [run({ databaseId: 902, conclusion: 'cancelled' })]
  });
  assert.equal(cancelledRun.should_run, true);

  const auditMode = evaluateDailyRunGuard({ now: NOW, skipLiveApi: true, runs: [run()] });
  assert.equal(auditMode.should_run, true);
  assert.equal(auditMode.mode, 'AUDIT');
  assert.equal(auditMode.skip_live_api, true);

  const auditOnlyFlag = evaluateDailyRunGuard({ now: NOW, auditOnly: true, runs: [] });
  assert.equal(auditOnlyFlag.mode, 'AUDIT');
  assert.equal(auditOnlyFlag.skip_live_api, true);

  assert.equal(classifyWorkflowRun(run({ conclusion: 'skipped' })), EBAY_DAILY_RUN_OUTCOMES.SKIPPED);
  assert.equal(classifyWorkflowRun(run({ event: 'workflow_dispatch', displayTitle: 'Audit only' })), EBAY_DAILY_RUN_OUTCOMES.AUDIT_ONLY);
});

test('Wave 10B §7: a manual dispatch no longer bypasses the window, unless force_run is explicit', () => {
  const ledger = [{ window_start_utc: WINDOW, run_id: '4', outcome: EBAY_DAILY_RUN_OUTCOMES.COMMERCIAL_RUN_COMPLETED, recorded_at: NOW.toISOString() }];
  const dispatch = evaluateDailyRunGuard({ now: NOW, eventName: 'workflow_dispatch', ledger });
  assert.equal(dispatch.should_run, false);
  assert.equal(dispatch.reason, 'DAILY_RUN_ALREADY_COMPLETED_IN_QUOTA_WINDOW');

  const forced = evaluateDailyRunGuard({ now: NOW, eventName: 'workflow_dispatch', forceRun: true, ledger });
  assert.equal(forced.should_run, true);
  assert.equal(forced.reason, 'FORCE_RUN_ENABLED');

  const freeDispatch = evaluateDailyRunGuard({ now: NOW, eventName: 'workflow_dispatch', ledger: [] });
  assert.equal(freeDispatch.should_run, true);
  assert.equal(freeDispatch.mode, 'COMMERCIAL');
});

test('Wave 10B §7: a failed GitHub query fails closed and never authorises extra API use', () => {
  const failed = evaluateDailyRunGuard({ now: NOW, runs: [], queryError: 'gh: HTTP 502' });
  assert.equal(failed.should_run, false);
  assert.equal(failed.reason, 'GUARD_QUERY_FAILED_FAIL_CLOSED');

  const withLedger = evaluateDailyRunGuard({
    now: NOW,
    runs: [],
    queryError: 'gh: HTTP 502',
    ledger: [{ window_start_utc: WINDOW, run_id: '5', outcome: EBAY_DAILY_RUN_OUTCOMES.COMMERCIAL_RUN_COMPLETED, recorded_at: NOW.toISOString() }]
  });
  assert.equal(withLedger.should_run, false, 'a durable record still blocks, even without GitHub');

  const forced = evaluateDailyRunGuard({ now: NOW, runs: [], queryError: 'gh: HTTP 502', forceRun: true });
  assert.equal(forced.should_run, true);
});

test('Wave 10B §7: publication-only recovery runs without live API calls', () => {
  const pending = [{ window_start_utc: WINDOW, run_id: '777', outcome: EBAY_DAILY_RUN_OUTCOMES.RELEASE_PENDING, recorded_at: NOW.toISOString(), active_offers_after: 13650 }];

  const recovery = evaluateDailyRunGuard({ now: NOW, ledger: pending, storeActiveCount: 13567 });
  assert.equal(recovery.should_run, true);
  assert.equal(recovery.mode, 'PUBLICATION_RECOVERY');
  assert.equal(recovery.skip_live_api, true);
  assert.deepEqual(recovery.recover_run_ids, ['777']);

  const landed = evaluateDailyRunGuard({ now: NOW, ledger: pending, storeActiveCount: 13650 });
  assert.equal(landed.should_run, false);
  assert.equal(landed.reason, 'COMMERCIAL_RUN_ALREADY_PUBLISHED_IN_QUOTA_WINDOW');

  const failedPublication = evaluateDailyRunGuard({
    now: NOW,
    ledger: [{ ...pending[0], outcome: EBAY_DAILY_RUN_OUTCOMES.PUBLICATION_FAILED }],
    storeActiveCount: 13567
  });
  assert.equal(failedPublication.mode, 'PUBLICATION_RECOVERY');
  assert.equal(failedPublication.skip_live_api, true);
});

test('Wave 10B §7: the durable ledger keeps one record per run and resolves the window start', () => {
  const workspace = tempLedger();
  try {
    const base = { windowStartUtc: WINDOW, runId: '42', now: NOW, details: { new_active_offers: 3, active_offers_after: 13650 } };
    recordDailyRunOutcome({ ...base, filePath: workspace.filePath, outcome: EBAY_DAILY_RUN_OUTCOMES.COMMERCIAL_RUN_COMPLETED });
    recordDailyRunOutcome({ ...base, filePath: workspace.filePath, outcome: EBAY_DAILY_RUN_OUTCOMES.RELEASE_PENDING });
    const ledger = loadDailyRunLedger(workspace.filePath);
    assert.equal(ledger.records.length, 1, 'a re-run of the same run replaces its record');
    assert.equal(ledger.records[0].outcome, EBAY_DAILY_RUN_OUTCOMES.RELEASE_PENDING);
    assert.equal(ledger.records[0].new_active_offers, 3);
    assert.equal(resolveQuotaWindowStart(new Date('2026-12-14T07:59:00Z')).toISOString(), new Date('2026-12-13T08:00:00.000Z').toISOString());
  } finally {
    workspace.cleanup();
  }
});

function archiveFixture({ withMpn = false, asin = 'B0ARCHIVE1', independentAsin = null, deliveryBlock = 'EUR 4,95 bezorging 23 - 30 december . Gegevens' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wave10b-archive-'));
  const phase = 'phase999';
  fs.mkdirSync(path.join(root, 'output', phase), { recursive: true });
  fs.mkdirSync(path.join(root, 'data', 'sources'), { recursive: true });
  fs.writeFileSync(path.join(root, 'output', phase, 'product_checks_amazon_nl.json'), JSON.stringify([{
    asin,
    marketplace: 'amazon.nl',
    http_status: 200,
    checked_at: '2026-12-13T10:00:00Z',
    title: 'Rotary 1123 030 2016 luchtfilter voor STIHL',
    byline: 'Merk: Rotary',
    deliveryBlock,
    techSpecs: `${withMpn ? 'Onderdeelnummer: 1123 030 2016 | ' : ''}Fabrikant: Rotary`,
    description: 'Luchtfilter voor STIHL 1123 030 2016'
  }]));
  fs.writeFileSync(path.join(root, 'data', 'sources', 'ghs_stihl_source_ledger.json'), JSON.stringify({
    records: [{
      part_number: '11230302016',
      source_url: 'https://www.gardenhirespares.co.uk/1123-030-2016-genuine-stihl-filter.html',
      authority: 'Garden Hire Spares catalog',
      retrieved_at: '2026-12-01T00:00:00Z',
      ...(independentAsin ? { asin: independentAsin } : {})
    }]
  }));
  return { root, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('Wave 10B §8 Problem A: the searched part number is never reported as an observed manufacturer part number', () => {
  const fixture = archiveFixture({ withMpn: false });
  try {
    const source = readEvidenceArchiveSource({ root: fixture.root, phases: ['phase999'] });
    assert.equal(source.status, 'READY');
    assert.equal(source.candidates.length, 1);
    const candidate = source.candidates[0];
    assert.equal(candidate.canonical_part_number, '11230302016');
    assert.equal(candidate.searched_part_number, '11230302016');
    assert.equal(candidate.manufacturer_part_number, null, 'no observed MPN must not be replaced by the searched part number');
    assert.equal(candidate.manufacturer_part_number_source, null);
    assert.equal(candidate.gtin_source, null);
  } finally {
    fixture.cleanup();
  }

  const withMpn = archiveFixture({ withMpn: true });
  try {
    const candidate = readEvidenceArchiveSource({ root: withMpn.root, phases: ['phase999'] }).candidates[0];
    assert.equal(String(candidate.manufacturer_part_number).replace(/[^0-9]/g, ''), '11230302016');
    assert.equal(candidate.manufacturer_part_number_source, 'ARCHIVE_TECHSPECS');
  } finally {
    withMpn.cleanup();
  }
});

test('Wave 10B §8 Problem C: a delivery block without a recorded destination is not NL delivery proof', () => {
  const genericNl = deliveryFromCheck('amazon.nl', { http_status: 200, deliveryBlock: 'EUR 4,95 bezorging 23 - 30 december', checked_at: '2026-12-13T10:00:00Z' });
  assert.equal(genericNl.status, 'UNKNOWN');
  assert.equal(genericNl.ships_to_nl, null);
  assert.equal(genericNl.reason, 'NL_DESTINATION_NOT_EVIDENCED');
  assert.equal(genericNl.destination_context, 'MARKETPLACE_DEFAULT_ONLY');

  const explicitNl = deliveryFromCheck('amazon.nl', { http_status: 200, deliveryBlock: 'Gratis bezorging. Bezorgen in Nederland', checked_at: '2026-12-13T10:00:00Z' });
  assert.equal(explicitNl.status, 'SHIPS');
  assert.equal(explicitNl.ships_to_nl, true);
  assert.equal(explicitNl.destination_context, 'NL_CONFIRMED');

  const refused = deliveryFromCheck('amazon.nl', { http_status: 200, cannotShipNl: true, deliveryBlock: 'Bezorgen in Nederland' });
  assert.equal(refused.status, 'DOES_NOT_SHIP');
  assert.equal(refused.ships_to_nl, false);

  const undated = deliveryFromCheck('amazon.nl', { http_status: 200, deliveryBlock: 'Bezorgen in Nederland' });
  assert.ok(undated.warnings.includes('EVIDENCE_UNDATED'));

  const stale = deliveryFromCheck('amazon.nl', { http_status: 200, deliveryBlock: 'Bezorgen in Nederland', checked_at: '2026-10-01T00:00:00Z' }, { now: NOW.getTime() });
  assert.ok(stale.warnings.includes('EVIDENCE_STALE'));
  assert.equal(stale.evidence_date, '2026-10-01T00:00:00.000Z');

  // The archive records the delivery location that the page really showed.
  const recordedLocation = deliveryFromCheck('amazon.nl', { http_status: 200, deliveryBlock: 'EUR 25,98 bezorging 23 - 30 december', glowLoc: 'Nederland', checked_at: '2026-12-13T10:00:00Z' });
  assert.equal(recordedLocation.status, 'SHIPS');
  assert.equal(recordedLocation.ships_to_nl, true);
  assert.equal(recordedLocation.destination_context, 'NL_CONFIRMED');

  const otherCountry = deliveryFromCheck('amazon.nl', { http_status: 200, deliveryBlock: 'EUR 25,98 bezorging', glowLoc: 'Vereinigte Staate...' });
  assert.equal(otherCountry.status, 'UNKNOWN');
  assert.equal(otherCountry.reason, 'DESTINATION_OUTSIDE_SUPPORTED_MARKETS');

  const noBlock = deliveryFromCheck('amazon.nl', { http_status: 200, glowLoc: 'Nederland' });
  assert.equal(noBlock.status, 'UNKNOWN');
  assert.equal(noBlock.reason, 'NO_DELIVERY_FACT');
});

test('Wave 10B §8 Problem C: amazon.de delivery facts never prove the other country', () => {
  const nlOnDe = deliveryFromCheck('amazon.de', { http_status: 200, deliveryBlock: 'EUR 3 bezorging. Bezorgen in Nederland', checked_at: '2026-12-13T10:00:00Z' });
  assert.equal(nlOnDe.ships_to_nl, true);
  assert.equal(nlOnDe.ships_to_de, null, 'an NL destination never proves German delivery');

  const deOnDe = deliveryFromCheck('amazon.de', { http_status: 200, deliveryBlock: 'GRATIS Lieferung Donnerstag nach 10115 Berlin', checked_at: '2026-12-13T10:00:00Z' });
  assert.equal(deOnDe.ships_to_de, true);
  assert.equal(deOnDe.ships_to_nl, null, 'a German destination never proves Dutch delivery');

  const conflicting = deliveryFromCheck('amazon.de', { http_status: 200, cannotShipNl: true, deliveryBlock: 'Bezorgen in Nederland' });
  assert.equal(conflicting.status, 'CONFLICTING');
  assert.equal(conflicting.reason, 'CONFLICTING_NL_DELIVERY_EVIDENCE');

  const refused = deliveryFromCheck('amazon.de', { http_status: 200, deliveryBlock: 'Bezorgen in Nederland. Niet bezorgen in Nederland' });
  assert.equal(refused.ships_to_nl, false);
});

test('Wave 10B §8 Problem B: part-level evidence is never upgraded to an ASIN relation', () => {
  const fixture = archiveFixture({ withMpn: true, independentAsin: null, deliveryBlock: 'Bezorgen in Nederland' });
  try {
    const candidate = readEvidenceArchiveSource({ root: fixture.root, phases: ['phase999'] }).candidates[0];
    assert.equal(candidate.independent_evidence_scope, 'PART_ONLY');
    const result = evaluateAmazonCandidate({ candidate, env: ENV, now: NOW.getTime() });
    // Phase 116: the candidate is decided by the dated listing capture (Route B).
    // The stored source scope stays PART_ONLY and is never presented as an ASIN
    // relation.
    assert.equal(result.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, result.reasons.join('; '));
    assert.equal(result.evidence.evidence_route, 'AMAZON_LISTING_COMPATIBLE');
    assert.equal(result.offer.evidence_provenance.independent_evidence_scope, 'PART_ONLY');
    assert.equal(result.offer.listing_observed_at, '2026-12-13T10:00:00Z');
  } finally {
    fixture.cleanup();
  }

  const undated = archiveFixture({ withMpn: true, independentAsin: null, deliveryBlock: 'Bezorgen in Nederland' });
  try {
    const file = path.join(undated.root, 'output', 'phase999', 'product_checks_amazon_nl.json');
    const checks = JSON.parse(fs.readFileSync(file, 'utf8'));
    delete checks[0].checked_at;
    fs.writeFileSync(file, JSON.stringify(checks));
    const candidate = readEvidenceArchiveSource({ root: undated.root, phases: ['phase999'] }).candidates[0];
    const result = evaluateAmazonCandidate({ candidate, env: ENV, now: NOW.getTime() });
    assert.equal(result.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
    assert.ok(result.reasons.includes('LISTING_EVIDENCE_UNDATED'), result.reasons.join('; '));
  } finally {
    undated.cleanup();
  }

  const bound = archiveFixture({ withMpn: true, independentAsin: 'B0ARCHIVE1' });
  try {
    const candidate = readEvidenceArchiveSource({ root: bound.root, phases: ['phase999'] }).candidates[0];
    assert.equal(candidate.independent_evidence_scope, 'ASIN_PART_RELATION');
  } finally {
    bound.cleanup();
  }
});

test('Wave 10B §8 & Wave 10T: the local NL marketplace default is used, recorded NL proof stays actual only when fresh, and refusal blocks', () => {
  const base = {
    part_number: '11230302016',
    asin: 'B0NL000001',
    marketplace: 'amazon.nl',
    product_title: 'Rotary 1123 030 2016 luchtfilter voor STIHL',
    brand: 'Rotary',
    manufacturer_part_number: '1123 030 2016',
    delivery_status: 'SHIPS',
    delivery_evidence: 'EUR 4,95 bezorging 23 - 30 december',
    independent_evidence_url: 'https://www.gardenhirespares.co.uk/filter.html',
    independent_evidence_scope: 'ASIN_PART_RELATION',
    // Wave 10C §7 requires a recorded evidence date on every independent source.
    independent_evidence_checked_at: '2026-12-01T00:00:00Z',
    checked_at: '2026-12-13T10:00:00Z'
  };
  // Wave 10T — a generic delivery block without a recorded destination is not
  // actual NL proof, but amazon.nl is still deliverable in NL by the local
  // marketplace default; no proof is fabricated.
  const generic = evaluateAmazonCandidate({ candidate: base, env: ENV, now: NOW.getTime() });
  assert.equal(generic.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, generic.reasons.join('; '));
  assert.equal(generic.offer.delivery_basis_nl, 'LOCAL_MARKETPLACE_DEFAULT');
  assert.equal(generic.offer.local_marketplace_default_nl, true);
  assert.equal(generic.offer.ships_to_nl, null);
  assert.equal(generic.offer.shipping_to_nl_status, 'LOCAL_MARKETPLACE_DEFAULT');

  const proven = evaluateAmazonCandidate({
    candidate: { ...base, delivery_evidence: 'Bezorgen in Nederland', delivery_destination_context: 'NL_CONFIRMED' },
    env: ENV,
    now: NOW.getTime()
  });
  assert.equal(proven.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, proven.reasons.join('; '));
  assert.equal(proven.offer.delivery_basis_nl, 'ACTUAL_DELIVERY_EVIDENCE');
  assert.equal(proven.offer.ships_to_nl, true);

  // A stale recorded NL proof is no longer presented as actual evidence; the
  // local marketplace default keeps the offer deliverable in NL.
  const stale = evaluateAmazonCandidate({
    candidate: {
      ...base,
      delivery_evidence: 'Bezorgen in Nederland',
      delivery_destination_context: 'NL_CONFIRMED',
      delivery_evidence_date: '2026-10-01T00:00:00Z',
      shipping_checked_at: '2026-10-01T00:00:00Z'
    },
    env: ENV,
    now: NOW.getTime()
  });
  assert.equal(stale.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, stale.reasons.join('; '));
  assert.equal(stale.offer.delivery_basis_nl, 'LOCAL_MARKETPLACE_DEFAULT');
  assert.equal(stale.offer.ships_to_nl, null);

  const refused = evaluateAmazonCandidate({
    candidate: { ...base, cannotShipNl: true, delivery_evidence: 'Bezorgen in Nederland' },
    env: ENV,
    now: NOW.getTime()
  });
  assert.equal(refused.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(refused.reasons.includes('NL_DELIVERY_REFUSED_FLAG'), refused.reasons.join('; '));
});

test('Wave 10B §13: the monitor reports the quota-window outcome and pending publication separately', () => {
  const workspace = tempLedger();
  const overlayPath = path.join(workspace.dir, 'amazon_active_overlay.json');
  const statusPath = path.join(workspace.dir, 'amazon_continuous_status.json');
  const ledgerPath = workspace.filePath;
  try {
    recordDailyRunOutcome({
      filePath: ledgerPath,
      windowStartUtc: WINDOW,
      runId: '888',
      now: NOW,
      outcome: EBAY_DAILY_RUN_OUTCOMES.RELEASE_PENDING,
      details: { active_offers_after: 13650, new_active_offers: 83 }
    });
    fs.writeFileSync(overlayPath, JSON.stringify({ offers: [{
      part_number: '11230302016',
      marketplace: 'amazon.nl',
      asin: 'B0NL000001',
      updated_at: NOW.toISOString(),
      evidence_provenance: { delivery_destination_context: null, observed_manufacturer_part_number: null }
    }] }));
    fs.writeFileSync(statusPath, JSON.stringify({ statuses: { REJECTED: 2, SOURCE_UNAVAILABLE: 1 }, processed_today: 4 }));

    const pending = collectCommercialHealthSnapshot({
      now: NOW,
      ledgerPath,
      overlayPath,
      amazonStatusPath: statusPath,
      ebayActiveRows: [{ status: 'ACTIVE' }, { status: 'ACTIVE' }],
      repoActiveCount: 13567
    });
    assert.equal(pending.ebay.window_outcome, EBAY_DAILY_RUN_OUTCOMES.RELEASE_PENDING);
    assert.equal(pending.ebay.publication_pending, true);
    assert.equal(pending.ebay.commercial_run_completed, false);
    assert.ok(pending.alerts.some(alert => alert.code === 'EBAY_PUBLICATION_PENDING'));
    assert.equal(pending.amazon.overlay_offers_without_nl_destination_evidence, 1);
    assert.equal(pending.amazon.overlay_offers_without_observed_mpn, 1);
    assert.equal(pending.commercial_outcomes.rejected, 2);
    assert.equal(pending.commercial_outcomes.monitor_corrections, 0);

    const landed = collectCommercialHealthSnapshot({
      now: NOW,
      ledgerPath,
      overlayPath,
      amazonStatusPath: statusPath,
      ebayActiveRows: new Array(13650).fill({ status: 'ACTIVE' }),
      repoActiveCount: 13650
    });
    assert.equal(landed.ebay.window_outcome, EBAY_DAILY_RUN_OUTCOMES.COMMERCIAL_RUN_COMPLETED);
    assert.equal(landed.ebay.commercial_run_completed, true);
    assert.equal(landed.ebay.publication_pending, false);
  } finally {
    workspace.cleanup();
  }
});

test('Wave 10B §13: the monitor page shows the daily-run outcome line', () => {
  const prevDataDir = process.env.AFFILIATE_DATA_DIR;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave10b-mon-'));
  const affiliateDir = path.join(dir, 'affiliate');
  fs.mkdirSync(affiliateDir, { recursive: true });
  process.env.AFFILIATE_DATA_DIR = dir;
  resetDatabaseMonitorCache();
  try {
    const stats = collectDatabaseMonitorStats({ models: [] }, { cache: false });
    const html = renderDatabaseMonitorHtml(stats);
    assert.ok(html.includes('Quotumvenster'));
    assert.ok(html.includes('Commerciële batch afgerond'));
    assert.ok(!html.includes('undefined') && !html.includes('NaN'));
  } finally {
    if (prevDataDir === undefined) delete process.env.AFFILIATE_DATA_DIR;
    else process.env.AFFILIATE_DATA_DIR = prevDataDir;
    resetDatabaseMonitorCache();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
