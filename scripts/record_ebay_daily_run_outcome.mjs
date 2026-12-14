#!/usr/bin/env node
/**
 * scripts/record_ebay_daily_run_outcome.mjs
 *
 * Wave 10B §7 — writes the durable per-quota-window outcome of one eBay daily
 * invocation. Called by `.github/workflows/dual-market-expansion.yml` after the
 * batch and after the publication attempt, so a skip, an audit, a recovery and
 * a commercial batch can never be confused again.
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
  recordDailyRunOutcome
} from '../src/affiliate/DailyRunLedger.js';

const args = process.argv.slice(2);
const argValue = (name, fallback = null) => {
  const prefix = `--${name}=`;
  const found = args.find(item => item.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
};

const outcome = String(argValue('outcome', '') || '').toUpperCase();
if (!Object.values(EBAY_DAILY_RUN_OUTCOMES).includes(outcome)) {
  console.error(`Invalid --outcome. Allowed: ${Object.values(EBAY_DAILY_RUN_OUTCOMES).join(', ')}`);
  process.exit(2);
}

const ledgerPath = argValue('ledger', getDailyRunLedgerPath(process.env));
const reportPath = path.resolve('output/dual-market/DUAL_MARKET_REPORT.json');
let report = null;
try {
  report = fs.existsSync(reportPath) ? JSON.parse(fs.readFileSync(reportPath, 'utf8')) : null;
} catch {
  report = null;
}

const numeric = value => (Number.isFinite(Number(value)) ? Number(value) : null);
const before = numeric(argValue('offers-before')) ?? numeric(report?.ebay_before?.total);
const after = numeric(argValue('offers-after')) ?? numeric(report?.ebay_after?.total);
const newActive = before != null && after != null ? Math.max(0, after - before) : numeric(argValue('new-active'));

const record = recordDailyRunOutcome({
  outcome,
  filePath: ledgerPath,
  windowStartUtc: argValue('window-start') || null,
  runId: argValue('run-id', process.env.GITHUB_RUN_ID || null),
  details: {
    live_api_calls: numeric(argValue('live-api-calls')) ?? numeric(report?.execution?.api_calls),
    active_offers_before: before,
    active_offers_after: after,
    new_active_offers: newActive,
    first_nl_buyable_parts_added: numeric(report?.execution?.first_nl_buyable_parts_added),
    first_de_buyable_parts_added: numeric(report?.execution?.first_de_buyable_parts_added),
    mode: argValue('mode'),
    reason: argValue('reason'),
    branch: argValue('branch', process.env.GITHUB_REF_NAME || null),
    pr_number: argValue('pr'),
    event_name: process.env.GITHUB_EVENT_NAME || null
  }
});

const outDir = path.resolve('output/dual-market');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(
  path.join(outDir, 'EBAY_DAILY_RUN_OUTCOME.json'),
  JSON.stringify({ generated_at: new Date().toISOString(), ledger: ledgerPath, record, records_in_ledger: loadDailyRunLedger(ledgerPath).records.length }, null, 2) + '\n',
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
