#!/usr/bin/env node
/**
 * scripts/check_daily_ebay_run_guard.mjs
 *
 * Idempotent missed-run guard for `.github/workflows/dual-market-expansion.yml`.
 * Ensures primary + fallback crons run at most one full expansion per UTC eBay
 * quota window (08:00 UTC reset), while allowing catch-up on missed crons.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { evaluateDailyRunGuard } from '../src/affiliate/WorkflowCoordinator.js';

const repo = process.env.GITHUB_REPOSITORY || 'gel2701/stihl-decoder';
const eventName = process.env.GITHUB_EVENT_NAME || 'schedule';
const forceRun = process.env.FORCE_RUN === 'true';
const skipLiveApi = process.env.SKIP_LIVE_API === 'true';
const recoverRunIds = process.env.RECOVER_RUN_IDS || '';
const currentRunId = process.env.GITHUB_RUN_ID || null;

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
    { encoding: 'utf8', timeout: 15000 }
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
  recoverRunIds,
  currentRunId
});

const payload = {
  ...decision,
  event_name: eventName,
  query_error: queryError
};

if (process.env.GITHUB_OUTPUT) {
  const out = [
    `should_run=${decision.should_run ? 'true' : 'false'}`,
    `reason=${decision.reason}`
  ].join('\n') + '\n';
  fs.appendFileSync(process.env.GITHUB_OUTPUT, out, 'utf8');
}

console.log(JSON.stringify(payload, null, 2));
