#!/usr/bin/env node
/**
 * scripts/phase113_amazon_continuous_worker.mjs
 *
 * Phase 113 — operator and scheduler entry point for the Amazon continuous
 * engine. One cycle processes exactly one candidate.
 *
 * Usage:
 *   node scripts/phase113_amazon_continuous_worker.mjs --once
 *   node scripts/phase113_amazon_continuous_worker.mjs --cycles 5 --interval 60
 *   node scripts/phase113_amazon_continuous_worker.mjs --status
 *   node scripts/phase113_amazon_continuous_worker.mjs --pause|--resume
 *   node scripts/phase113_amazon_continuous_worker.mjs --kill-on|--kill-off
 *   node scripts/phase113_amazon_continuous_worker.mjs --refresh --once
 *
 * The worker never scrapes Amazon. It reads the allowed local sources, reuses
 * the existing evidence archives, and leaves every gate and activation policy
 * untouched.
 */

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  runAmazonContinuousCycle,
  isActivationAllowed,
  saveAmazonContinuousStatus
} from '../src/affiliate/AmazonContinuousEngine.js';
import {
  buildAmazonQueueStatus,
  loadAmazonQueue,
  pauseAmazonQueue,
  resumeAmazonQueue,
  saveAmazonQueue,
  setAmazonQueueKillSwitch
} from '../src/affiliate/AmazonContinuousQueue.js';
import {
  getAmazonContinuousQueuePath,
  getAmazonContinuousStatusPath
} from '../src/affiliate/AffiliateStoragePaths.js';

const args = process.argv.slice(2);
const has = flag => args.includes(flag);
const value = (flag, fallback = null) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : fallback);
const queuePath = value('--queue', getAmazonContinuousQueuePath());
const statusPath = value('--status-path', getAmazonContinuousStatusPath());

function readStatus() {
  try {
    if (fs.existsSync(statusPath)) return JSON.parse(fs.readFileSync(statusPath, 'utf8'));
  } catch {
    // fall through to a measured queue summary
  }
  const queue = loadAmazonQueue(queuePath);
  return buildAmazonQueueStatus(queue, { productionActivationAllowed: isActivationAllowed() });
}

if (has('--status')) {
  console.log(JSON.stringify(readStatus(), null, 2));
  process.exit(0);
}

if (has('--pause') || has('--resume') || has('--kill-on') || has('--kill-off')) {
  let queue = loadAmazonQueue(queuePath);
  if (has('--pause')) pauseAmazonQueue(queue, value('--reason', 'operator'));
  if (has('--resume')) resumeAmazonQueue(queue);
  if (has('--kill-on')) setAmazonQueueKillSwitch(queue, true, value('--reason', 'operator_kill_switch'));
  if (has('--kill-off')) setAmazonQueueKillSwitch(queue, false);
  queue = saveAmazonQueue(queuePath, queue);
  const status = buildAmazonQueueStatus(queue, { productionActivationAllowed: isActivationAllowed() });
  saveAmazonContinuousStatus(statusPath, status);
  console.log(JSON.stringify({ paused: status.paused, killed: status.killed, queue_total: status.queue_total }, null, 2));
  process.exit(0);
}

const once = has('--once');
const cycles = once ? 1 : Math.max(1, Number(value('--cycles', 1)) || 1);
const intervalSeconds = Math.max(0, Number(value('--interval', 0)) || 0);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const results = [];
for (let index = 0; index < cycles; index += 1) {
  if (index > 0 && intervalSeconds > 0) await sleep(intervalSeconds * 1000);
  const result = await runAmazonContinuousCycle({
    queuePath,
    statusPath,
    refreshSources: has('--refresh') || index === 0,
    dailyLimit: value('--daily-limit') != null ? Number(value('--daily-limit')) : undefined
  });
  results.push({
    processed: result.processed,
    reason: result.reason || null,
    candidate_status: result.candidate_status || null,
    key: result.key || null,
    reasons: result.reasons || []
  });
  if (result.reason && ['KILL_SWITCH_ACTIVE', 'PAUSED', 'DAILY_LIMIT_REACHED', 'LOCK_HELD_BY_ACTIVE_WORKER', 'NO_RUNNABLE_CANDIDATE'].includes(result.reason)) break;
}

console.log(JSON.stringify({
  phase: '113',
  cycles: results.length,
  processed: results.reduce((total, item) => total + (item.processed || 0), 0),
  results,
  status: readStatus()
}, null, 2));
