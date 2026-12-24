#!/usr/bin/env node
/**
 * scripts/record_ebay_daily_run_outcome.mjs
 *
 * Wave 10B §7 / Wave 10G — writes the durable per-quota-window outcome of one
 * eBay daily invocation. Called by `.github/workflows/dual-market-expansion.yml`
 * after discovery and after publication, so skip, audit, recovery, discovery and
 * publication can never be confused again.
 *
 * Wave 10G fixes:
 *  - missing values stay null and are never converted to 0;
 *  - only the report of the current GitHub run is accepted;
 *  - API calls come from `api_telemetry` when present, with
 *    `execution.api_calls` as fallback;
 *  - discovery status and publication status are recorded separately.
 *
 * Usage:
 *   node scripts/record_ebay_daily_run_outcome.mjs --outcome=COMMERCIAL_RUN_COMPLETED
 *   node scripts/record_ebay_daily_run_outcome.mjs --outcome=RELEASE_PENDING --pr=387
 */

import fs from 'node:fs';
import path from 'node:path';

import {
  EBAY_DAILY_RUN_OUTCOMES,
  getDailyRunLedgerPath,
  loadDailyRunLedger,
  recordDailyRunOutcome,
  toNullableNumber
} from '../src/affiliate/DailyRunLedger.js';

const args = process.argv.slice(2);
const argValue = (name, fallback = null) => {
  const prefix = `--${name}=`;
  const found = args.find(item => item.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
};
const numeric = toNullableNumber;

const outcome = String(argValue('outcome', '') || '').toUpperCase();
if (!Object.values(EBAY_DAILY_RUN_OUTCOMES).includes(outcome)) {
  console.error(`Invalid --outcome. Allowed: ${Object.values(EBAY_DAILY_RUN_OUTCOMES).join(', ')}`);
  process.exit(2);
}

const ledgerPath = argValue('ledger', getDailyRunLedgerPath(process.env));
const reportPath = path.resolve('output/dual-market/DUAL_MARKET_REPORT.json');
const currentRunId = argValue('run-id', process.env.GITHUB_RUN_ID || null);
let report = null;
let reportIgnoredReason = null;
try {
  if (fs.existsSync(reportPath)) {
    const parsed = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    const reportRunId = parsed?.execution?.run_id != null && String(parsed.execution.run_id).trim() !== ''
      ? String(parsed.execution.run_id).trim()
      : null;
    if (currentRunId && reportRunId && reportRunId !== String(currentRunId)) {
      reportIgnoredReason = 'REPORT_RUN_ID_MISMATCH';
    } else if (currentRunId && !reportRunId) {
      reportIgnoredReason = 'REPORT_RUN_ID_MISSING';
    } else {
      report = parsed;
    }
  }
} catch {
  report = null;
  reportIgnoredReason = 'REPORT_INVALID';
}

const exec = report?.execution && typeof report.execution === 'object' ? report.execution : {};
const telemetry = exec.api_telemetry && typeof exec.api_telemetry === 'object' ? exec.api_telemetry : {};
const telemetryScore = [numeric(telemetry.search_calls), numeric(telemetry.get_item_calls), numeric(telemetry.get_items_calls)];
// Wave 10J: a partially written report must not turn unknown API usage into a
// lower number (or zero). Only a complete telemetry triple is a known sum.
const telemetrySum = telemetryScore.every(value => value !== null)
  ? telemetryScore.reduce((sum, value) => sum + value, 0)
  : null;
const browseQuotaCalls = numeric(telemetry.browse_quota_calls);
const reportApiCalls = numeric(exec.api_calls);
// A report that carries telemetry keys but an incomplete triple has unknown
// usage; the placeholder execution.api_calls (often 0) must not mask it.
const telemetryDeclared = Boolean(exec.api_telemetry && typeof exec.api_telemetry === 'object'
  && Object.keys(exec.api_telemetry).length > 0);
const liveApiCalls = numeric(argValue('live-api-calls'))
  ?? browseQuotaCalls
  ?? telemetrySum
  ?? (telemetryDeclared ? null : reportApiCalls);

const reportBefore = numeric(report?.ebay_before?.total);
const reportAfter = numeric(report?.ebay_after?.total);
const before = numeric(argValue('offers-before')) ?? reportBefore;
const after = numeric(argValue('offers-after')) ?? reportAfter;
const newActive = numeric(argValue('new-active'))
  ?? (before !== null && after !== null ? Math.max(0, after - before) : null);

const firstNl = numeric(argValue('first-nl')) ?? numeric(exec.first_nl_buyable_parts_added);
const firstDe = numeric(argValue('first-de')) ?? numeric(exec.first_de_buyable_parts_added);
const firstAny = numeric(argValue('first-any')) ?? numeric(exec.first_any_buyable_parts_added);

const shippingFields = [
  numeric(exec.ebay_nl_confirmed_to_de_new),
  numeric(exec.ebay_de_direct_confirmed_to_de_new),
  numeric(exec.ebay_de_confirmed_to_nl_new)
];
const reportShipping = shippingFields.some(value => value !== null)
  ? shippingFields.reduce((sum, value) => sum + (value ?? 0), 0)
  : null;
const shippingImprovements = numeric(argValue('shipping-improvements'))
  ?? numeric(exec.shipping_proof_improvements)
  ?? reportShipping;
const confirmedNlToDe = numeric(exec.ebay_nl_confirmed_to_de_new);
const confirmedDeToNl = numeric(exec.ebay_de_confirmed_to_nl_new);

const mode = String(argValue('mode', '') || '').toUpperCase() || null;
let discoveryStatus = argValue('discovery-status');
if (!discoveryStatus) {
  if (mode === 'RECOVERY' || mode === 'PUBLICATION_RECOVERY' || outcome === 'RECOVERY_ONLY') discoveryStatus = 'NOT_RUN';
  else if (mode === 'AUDIT' || outcome === 'AUDIT_ONLY') discoveryStatus = 'AUDIT_ONLY';
  else if (mode === 'COMMERCIAL' && report) discoveryStatus = 'COMPLETED';
  else if (outcome === 'FAILED') discoveryStatus = liveApiCalls === 0 ? 'FAILED_BEFORE_API' : 'FAILED';
  else if (outcome === 'RELEASE_PENDING' || outcome === 'PUBLICATION_FAILED' || outcome === 'COMMERCIAL_RUN_COMPLETED' || outcome === 'COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS') {
    discoveryStatus = report ? 'COMPLETED' : 'UNKNOWN';
  } else discoveryStatus = 'UNKNOWN';
}
let publicationStatus = argValue('publication-status');
if (!publicationStatus) {
  if (outcome === 'RELEASE_PENDING') publicationStatus = 'PENDING';
  else if (outcome === 'PUBLICATION_FAILED') publicationStatus = 'FAILED';
  else if (outcome === 'FAILED') publicationStatus = 'NOT_PUBLISHED';
  else if (['AUDIT_ONLY', 'SKIPPED', 'RECOVERY_ONLY'].includes(outcome)) publicationStatus = 'NOT_APPLICABLE';
  else publicationStatus = null;
}

const prArg = argValue('pr');
const envRunId = process.env.GITHUB_RUN_ID ? String(process.env.GITHUB_RUN_ID) : null;
const eventNameForRecord = (!envRunId || !currentRunId || String(currentRunId) === envRunId)
  ? (process.env.GITHUB_EVENT_NAME || null)
  : null;
const record = recordDailyRunOutcome({
  outcome,
  filePath: ledgerPath,
  windowStartUtc: argValue('window-start') || null,
  runId: currentRunId,
  details: {
    live_api_calls: liveApiCalls,
    active_offers_before: before,
    active_offers_after: after,
    new_active_offers: newActive,
    first_nl_buyable_parts_added: firstNl,
    first_de_buyable_parts_added: firstDe,
    first_any_buyable_parts_added: firstAny,
    shipping_proof_improvements: shippingImprovements,
    shipping_confirmations_nl_to_de: confirmedNlToDe,
    shipping_confirmations_de_to_nl: confirmedDeToNl,
    discovery_status: discoveryStatus,
    publication_status: publicationStatus,
    mode,
    reason: argValue('reason'),
    branch: argValue('branch', process.env.GITHUB_REF_NAME || null),
    pr_number: prArg,
    event_name: eventNameForRecord
  }
});

const outDir = path.resolve('output/dual-market');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(
  path.join(outDir, 'EBAY_DAILY_RUN_OUTCOME.json'),
  JSON.stringify({
    generated_at: new Date().toISOString(),
    ledger: ledgerPath,
    report_run_id: report?.execution?.run_id ?? null,
    report_ignored_reason: reportIgnoredReason,
    live_api_calls_source: argValue('live-api-calls') !== null
      ? 'argument'
      : (browseQuotaCalls !== null
        ? 'api_telemetry.browse_quota_calls'
        : (telemetrySum !== null ? 'api_telemetry.sum' : (reportApiCalls !== null ? 'execution.api_calls' : null))),
    record,
    records_in_ledger: loadDailyRunLedger(ledgerPath).records.length
  }, null, 2) + '\n',
  'utf8'
);

if (process.env.GITHUB_OUTPUT) {
  const lines = [
    `outcome=${record.outcome}`,
    `window_start_utc=${record.window_start_utc}`,
    `new_active_offers=${record.new_active_offers ?? ''}`,
    `active_offers_after=${record.active_offers_after ?? ''}`
  ].join('\n') + '\n';
  fs.appendFileSync(process.env.GITHUB_OUTPUT, lines, 'utf8');
}

console.log(JSON.stringify(record, null, 2));
