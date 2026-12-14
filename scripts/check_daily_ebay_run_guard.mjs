#!/usr/bin/env node
/**
 * scripts/check_daily_ebay_run_guard.mjs
 *
 * Wave 10B §7 — idempotent, outcome-aware guard for
 * `.github/workflows/dual-market-expansion.yml`.
 *
 * One commercial batch per eBay quota window (08:00 UTC reset). Audit-only,
 * recovery-only and skipped invocations never count as a completed batch, and a
 * batch that only needs publication is restored without live API calls.
 *
 * Outputs (GITHUB_OUTPUT): should_run, reason, mode, skip_live_api,
 * recover_run_ids.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { evaluateDailyRunGuard } from '../src/affiliate/WorkflowCoordinator.js';
import { getDailyRunLedgerPath, loadDailyRunLedger } from '../src/affiliate/DailyRunLedger.js';

const repo = process.env.GITHUB_REPOSITORY || 'gel2701/stihl-decoder';
const eventName = process.env.GITHUB_EVENT_NAME || 'schedule';
const forceRun = process.env.FORCE_RUN === 'true';
const skipLiveApi = process.env.SKIP_LIVE_API === 'true';
const budget = String(process.env.BUDGET || '').trim();
const auditOnly = !skipLiveApi && budget === '0';
const recoverRunIds = process.env.RECOVER_RUN_IDS || '';
const currentRunId = process.env.GITHUB_RUN_ID || null;

const ledgerPath = process.env.EBAY_DAILY_RUN_LEDGER_PATH || getDailyRunLedgerPath(process.env);
let ledger = null;
let ledgerError = null;
try {
  ledger = loadDailyRunLedger(ledgerPath);
} catch (error) {
  ledgerError = String(error.message || error);
}

let storeActiveCount = null;
try {
  const storePath = path.resolve('data/affiliate/ebay_offers.json');
  if (fs.existsSync(storePath)) {
    const doc = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    const offers = Array.isArray(doc?.offers) ? doc.offers : [];
    storeActiveCount = offers.filter(offer => offer && offer.status === 'ACTIVE').length;
  }
} catch {
  storeActiveCount = null;
}

let runs = [];
let queryError = null;
try {
  const stdout = execFileSync(
    'gh',
    [
      'run',
      'list',
      '--repo',
      repo,
      '--workflow=dual-market-expansion.yml',
      '--branch',
      'main',
      '--limit',
      '25',
      '--json',
      'databaseId,status,conclusion,event,createdAt,updatedAt,displayTitle'
    ],
    { encoding: 'utf8', timeout: 20000 }
  );
  runs = JSON.parse(stdout || '[]');
} catch (err) {
  queryError = String(err.message || err);
}

const decision = evaluateDailyRunGuard({
  runs,
  eventName,
  forceRun,
  skipLiveApi,
  auditOnly,
  recoverRunIds,
  currentRunId,
  queryError,
  ledger,
  storeActiveCount
});

const payload = {
  ...decision,
  event_name: eventName,
  budget_input: budget || null,
  ledger_path: ledgerPath,
  ledger_records: Array.isArray(ledger?.records) ? ledger.records.length : 0,
  ledger_error: ledgerError,
  store_active_count: storeActiveCount,
  query_error: queryError
};

if (process.env.GITHUB_OUTPUT) {
  const out = [
    `should_run=${decision.should_run ? 'true' : 'false'}`,
    `reason=${decision.reason}`,
    `mode=${decision.mode || 'NONE'}`,
    `skip_live_api=${decision.skip_live_api ? 'true' : 'false'}`,
    `recover_run_ids=${(decision.recover_run_ids || []).join(',')}`
  ].join('\n') + '\n';
  fs.appendFileSync(process.env.GITHUB_OUTPUT, out, 'utf8');
}

console.log(JSON.stringify(payload, null, 2));
