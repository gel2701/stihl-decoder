/**
 * Wave 10J — recovery safety contracts:
 *  - newer per-market shipping proof is never downgraded by an older import;
 *  - explicit artifact recovery wins over audit/skip flags and never spends live quota;
 *  - partially known API telemetry is recorded as null, never as zero;
 *  - failed daily runs stay visible in the Database Monitor.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { mergeEbayOfferRecord } from '../src/affiliate/EbayOfferStore.js';
import { evaluateDailyRunGuard } from '../src/affiliate/WorkflowCoordinator.js';
import {
  EBAY_DAILY_RUN_OUTCOMES,
  loadDailyRunLedger,
  recordDailyRunOutcome,
  resolveQuotaWindowStart
} from '../src/affiliate/DailyRunLedger.js';
import { collectCommercialHealthSnapshot } from '../src/databaseMonitor.js';
import { renderDatabaseMonitorHtml } from '../src/components/DatabaseMonitorTemplate.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');

const NEWER = '2026-12-24T08:35:00.000Z';
const OLDER = '2026-12-10T08:35:00.000Z';
const NOW = new Date('2026-12-24T12:00:00.000Z');

function offerWithEvidence(overrides = {}) {
  return {
    item_id: 'v1|515000000001|0',
    part_number: '11460302002',
    marketplace: 'EBAY_NL',
    status: 'ACTIVE',
    decision: 'ACCEPT',
    title: 'STIHL 1146 030 2002 onderdeel',
    mpn: '1146 030 2002',
    checked_at: OLDER,
    ships_to_nl: true,
    shipping_status: 'SHIPS_TO_NL_CONFIRMED',
    shipping_evidence: { confirmed: true, confirmed_at: NEWER, source: 'BROWSE_DELIVERY_COUNTRY_FILTER' },
    last_shipping_verified_nl: NEWER,
    shipping_cost_nl: 4.95,
    affiliate_url: 'https://www.ebay.nl/itm/515000000001?campid=5339245312&mkrid=1346-53482-19255-0&mkcid=1&toolid=10049',
    affiliate_url_nl: 'https://www.ebay.nl/itm/515000000001?campid=5339245312&mkrid=1346-53482-19255-0&mkcid=1&toolid=10049',
    ships_to_de: true,
    shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
    shipping_evidence_de: { confirmed: true, confirmed_at: NEWER, delivery_country: 'DE', source: 'BROWSE_DELIVERY_COUNTRY_FILTER' },
    last_shipping_verified_de: NEWER,
    shipping_cost_de: 4.95,
    affiliate_url_de: 'https://www.ebay.de/itm/515000000001?campid=5339245312&mkrid=707-53477-19255-0&mkcid=1&toolid=10049',
    ...overrides
  };
}

test('Wave 10J — an older recovery artifact never downgrades newer NL/DE shipping proof', () => {
  const stored = offerWithEvidence();
  const olderIncoming = offerWithEvidence({
    checked_at: OLDER,
    shipping_evidence: { confirmed: true, confirmed_at: OLDER, source: 'BROWSE_DELIVERY_COUNTRY_FILTER' },
    last_shipping_verified_nl: OLDER,
    shipping_cost_nl: 8.95,
    shipping_evidence_de: { confirmed: true, confirmed_at: OLDER, delivery_country: 'DE', source: 'BROWSE_DELIVERY_COUNTRY_FILTER' },
    last_shipping_verified_de: OLDER,
    shipping_cost_de: 9.95,
    affiliate_url_de: 'https://www.ebay.de/itm/515000000001?campid=5339245312&mkrid=707-53477-19255-0&mkcid=1&toolid=10049&stale=1',
    title: 'stale older title'
  });
  const { record } = mergeEbayOfferRecord(stored, olderIncoming, NOW.toISOString());
  assert.equal(record.shipping_evidence.confirmed_at, NEWER, 'newer NL evidence must win');
  assert.equal(record.last_shipping_verified_nl, NEWER, 'newer NL verification timestamp must win');
  assert.equal(record.shipping_cost_nl, 4.95, 'newer NL cost must not be replaced by older import');
  assert.equal(record.shipping_evidence_de.confirmed_at, NEWER, 'newer DE evidence must win');
  assert.equal(record.last_shipping_verified_de, NEWER, 'newer DE verification timestamp must win');
  assert.equal(record.shipping_cost_de, 4.95, 'newer DE cost must not be replaced by older import');
  assert.notEqual(record.affiliate_url_de, olderIncoming.affiliate_url_de, 'stale DE affiliate URL must not overwrite');
  assert.equal(record.checked_at, OLDER, 'checked_at must never move backwards');
  assert.equal(record.title, stored.title, 'stale observation must not overwrite title');

  const newerIncoming = offerWithEvidence({
    checked_at: NOW.toISOString(),
    last_shipping_verified_de: NOW.toISOString(),
    shipping_cost_de: 5.95,
    shipping_evidence_de: { confirmed: true, confirmed_at: NOW.toISOString(), delivery_country: 'DE', source: 'BROWSE_DELIVERY_COUNTRY_FILTER' }
  });
  const { record: upgraded } = mergeEbayOfferRecord(record, newerIncoming, NOW.toISOString());
  assert.equal(upgraded.shipping_evidence_de.confirmed_at, NOW.toISOString(), 'strictly newer confirmed evidence is accepted');
  assert.equal(upgraded.last_shipping_verified_de, NOW.toISOString());
  assert.equal(upgraded.shipping_cost_de, 5.95);
  assert.equal(upgraded.shipping_evidence.confirmed_at, NEWER, 'unrelated newer NL evidence stays intact');
});

test('Wave 10J — explicit artifact recovery overrides audit flags and skips live API', () => {
  const window = resolveQuotaWindowStart(NOW).toISOString();
  const ledger = [{
    window_start_utc: window,
    run_id: '999',
    outcome: EBAY_DAILY_RUN_OUTCOMES.COMMERCIAL_RUN_COMPLETED,
    recorded_at: NOW.toISOString()
  }];
  const ids = '50082599021,50265779220,50477106541,50636552915,50762641525,51099797347,51288684707,51547521458';
  const guard = evaluateDailyRunGuard({
    now: NOW,
    eventName: 'workflow_dispatch',
    skipLiveApi: true,
    auditOnly: true,
    recoverRunIds: ids,
    ledger
  });
  assert.equal(guard.should_run, true);
  assert.equal(guard.mode, 'RECOVERY');
  assert.equal(guard.skip_live_api, true);
  assert.deepEqual(guard.recover_run_ids, ids.split(','));

  const audit = evaluateDailyRunGuard({ now: NOW, eventName: 'workflow_dispatch', skipLiveApi: true, ledger });
  assert.equal(audit.mode, 'AUDIT');
});

test('Wave 10J — partial API telemetry is recorded as unknown (null), never zero', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave10j-telemetry-'));
  try {
    fs.mkdirSync(path.join(dir, 'output/dual-market'), { recursive: true });
    const runId = 'test-run-10j';
    const writeReport = (apiTelemetry, apiCalls = 0) => {
      fs.writeFileSync(path.join(dir, 'output/dual-market/DUAL_MARKET_REPORT.json'), JSON.stringify({
        execution: { run_id: runId, api_calls: apiCalls, api_telemetry: apiTelemetry }
      }));
    };
    const runScript = (outcome, ledger, runIdValue, extra = []) => execFileSync(process.execPath, [
      path.join(root, 'scripts/record_ebay_daily_run_outcome.mjs'),
      `--outcome=${outcome}`,
      `--ledger=${ledger}`,
      `--run-id=${runIdValue}`,
      ...extra
    ], { cwd: dir, env: { ...process.env, GITHUB_OUTPUT: '' }, stdio: ['ignore', 'pipe', 'pipe'] });

    const partialLedger = path.join(dir, 'partial.json');
    writeReport({ search_calls: 3, get_item_calls: null, get_items_calls: null, browse_quota_calls: null }, 0);
    runScript('AUDIT_ONLY', partialLedger, runId);
    const partial = loadDailyRunLedger(partialLedger).records[0];
    assert.equal(partial.live_api_calls, null, 'partially known telemetry must not be stored as 0 or a partial sum');
    assert.equal(partial.new_active_offers ?? null, null, 'unknown offer delta stays null');

    const completeLedger = path.join(dir, 'complete.json');
    writeReport({ search_calls: 2, get_item_calls: 1, get_items_calls: 0, browse_quota_calls: null }, 0);
    runScript('AUDIT_ONLY', completeLedger, runId);
    const complete = loadDailyRunLedger(completeLedger).records[0];
    assert.equal(complete.live_api_calls, 3, 'a complete telemetry triple is summed');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Wave 10J — failed daily runs are visible in the Database Monitor and its alert list', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave10j-monitor-'));
  try {
    const ledgerPath = path.join(dir, 'ebay_daily_run_ledger.json');
    const window = resolveQuotaWindowStart(NOW).toISOString();
    const recordedAt = new Date('2026-12-24T08:43:52.861Z');
    recordDailyRunOutcome({
      filePath: ledgerPath,
      outcome: EBAY_DAILY_RUN_OUTCOMES.FAILED,
      windowStartUtc: window,
      runId: '51547521458',
      now: recordedAt,
      details: {
        live_api_calls: null,
        discovery_status: 'FAILED',
        publication_status: 'NOT_PUBLISHED',
        mode: 'COMMERCIAL',
        reason: 'FAILED_BEFORE_PUBLICATION',
        event_name: 'workflow_dispatch'
      }
    });
    const health = collectCommercialHealthSnapshot({
      ledgerPath,
      dispatcherStatePath: path.join(dir, 'dispatcher.json'),
      overlayPath: path.join(dir, 'overlay.json'),
      amazonStatusPath: path.join(dir, 'amazon-status.json'),
      now: NOW
    });
    assert.equal(health.ebay.failed_runs_total, 1);
    assert.equal(health.ebay.window_outcomes.failed, 1);
    assert.equal(health.ebay.last_failed_run.run_id, '51547521458');
    assert.equal(health.ebay.last_failed_run.reason, 'FAILED_BEFORE_PUBLICATION');
    assert.equal(health.ebay.last_failed_run.live_api_calls, null, 'unknown API usage stays null in the monitor');
    assert.ok(health.alerts.some(alert => alert.code === 'EBAY_DAILY_RUN_FAILED'), 'monitor must alert on a failed run in the window');

    const html = renderDatabaseMonitorHtml({ metrics: [], commercialEngines: health });
    assert.ok(html.includes('data-failed-runs'), 'monitor HTML must render failed runs');
    assert.ok(html.includes('51547521458'), 'monitor HTML must show the failed run id');
    assert.ok(html.includes('FAILED_BEFORE_PUBLICATION'));
    assert.ok(html.includes('onbekend (null)') || html.includes('calls onbekend'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
