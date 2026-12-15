#!/usr/bin/env node
/**
 * scripts/ebay_daily_dispatch_watchdog.mjs
 *
 * Wave 10E §2 — starts the daily eBay commercial run when its own cron did not.
 *
 * The script only reads the run list of `dual-market-expansion.yml` and, when
 * the current quota window is past its primary slot and has no run at all,
 * dispatches that workflow on `main` with the standard bounded budget. It never
 * touches the offer store, never spends eBay quota itself and never retries a
 * run that already exists in the window.
 */

import { execFileSync } from 'node:child_process';

import {
  EBAY_DAILY_WORKFLOW_FILE,
  buildDispatchInputs,
  evaluateDispatchWatchdog
} from '../src/affiliate/EbayDispatchWatchdog.js';

const repo = process.env.GITHUB_REPOSITORY || 'gel2701/stihl-decoder';

function gh(args, { allowFail = false } = {}) {
  try {
    return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (error) {
    if (allowFail) return null;
    throw new Error(`gh ${args.join(' ')} failed: ${error.stderr || error.message}`);
  }
}

const rawRuns = gh([
  'run', 'list',
  '--repo', repo,
  '--workflow', EBAY_DAILY_WORKFLOW_FILE,
  '--branch', 'main',
  '--limit', '40',
  '--json', 'databaseId,event,status,conclusion,createdAt,displayTitle'
], { allowFail: true });

let runs = [];
let queryError = null;
try {
  runs = rawRuns ? JSON.parse(rawRuns || '[]') : [];
} catch (error) {
  queryError = String(error.message || error);
}

const decision = evaluateDispatchWatchdog({ runs, now: new Date() });

const report = {
  schema_version: 'wave10e-ebay-daily-dispatch-watchdog-v1',
  generated_at: new Date().toISOString(),
  repo,
  workflow: EBAY_DAILY_WORKFLOW_FILE,
  trigger_event: process.env.WATCHDOG_EVENT_NAME || null,
  runs_checked: runs.length,
  query_error: queryError,
  ...decision,
  dispatched: false,
  dispatch_error: null
};

if (decision.should_dispatch && !queryError) {
  const inputs = buildDispatchInputs();
  const args = ['workflow', 'run', EBAY_DAILY_WORKFLOW_FILE, '--repo', repo, '--ref', 'main'];
  for (const [key, value] of Object.entries(inputs)) args.push('-f', `${key}=${value}`);
  try {
    gh(args);
    report.dispatched = true;
  } catch (error) {
    report.dispatch_error = String(error.message || error);
  }
}

if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = [
    '## eBay Daily Dispatch Watchdog',
    '',
    `- **decision**: ${decision.should_dispatch ? 'DISPATCH' : 'NO_DISPATCH'} (${decision.reason})`,
    `- **quota window start (UTC)**: ${decision.window_start_utc}`,
    `- **primary slot (UTC)**: ${decision.primary_slot_utc}`,
    `- **runs in window**: ${decision.runs_in_window}`,
    `- **dispatched**: ${report.dispatched}`,
    report.dispatch_error ? `- **dispatch error**: ${report.dispatch_error}` : '',
    ''
  ].filter(Boolean);
  try {
    const fs = await import('node:fs');
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n'));
  } catch {
    // A missing summary file never fails the watchdog.
  }
}

console.log(JSON.stringify(report, null, 2));

if (report.dispatch_error) process.exit(1);
