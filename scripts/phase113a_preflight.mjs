#!/usr/bin/env node
/**
 * scripts/phase113a_preflight.mjs
 *
 * Phase 113A — preflight before the continuous Amazon worker is enabled.
 *
 * It measures, and never changes, the production prerequisites:
 *   - the persistent storage root and whether it survives a deploy,
 *   - write and read rights on the affiliate directory,
 *   - the single-worker lock,
 *   - the committed registry (ACTIVE offers and unique parts),
 *   - the runtime overlay and its Two-Gate re-check,
 *   - the admin authentication configuration (presence only, never a value),
 *   - the scheduler configuration and the activation flags,
 *   - the queue checkpoint and its counters.
 *
 * No secret value is printed. Exit code 1 means a blocking finding.
 *
 * Usage:
 *   node scripts/phase113a_preflight.mjs
 *   node scripts/phase113a_preflight.mjs --json
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { TwoGateVerifier } from '../src/affiliate/TwoGateVerifier.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { acquireBatchLock, releaseBatchLock } from '../src/affiliate/AffiliateBatchLock.js';
import {
  getAffiliateDataDir,
  getAmazonActiveOverlayPath,
  getAmazonContinuousQueuePath,
  getAmazonContinuousStatusPath,
  isPersistentStorageConfigured,
  projectRoot,
  resolveStorageRoot
} from '../src/affiliate/AffiliateStoragePaths.js';
import { AMAZON_QUEUE_STATUSES, buildAmazonQueueStatus, loadAmazonQueue } from '../src/affiliate/AmazonContinuousQueue.js';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const env = process.env;

const checks = [];
const record = (name, ok, detail) => checks.push({ name, ok, detail: detail ?? null });

const storage = resolveStorageRoot(env);
const affiliateDir = getAffiliateDataDir(env);
record('persistent_storage', isPersistentStorageConfigured(env), { root: storage.root, source: storage.source });

fs.mkdirSync(affiliateDir, { recursive: true });
const probe = path.join(affiliateDir, `.preflight-${crypto.randomBytes(4).toString('hex')}.tmp`);
let writeOk = false;
try {
  fs.writeFileSync(probe, 'ok', 'utf8');
  writeOk = fs.readFileSync(probe, 'utf8') === 'ok';
} catch (error) {
  writeOk = false;
  record('write_error', false, String(error.message || error));
} finally {
  try { fs.unlinkSync(probe); } catch { /* nothing to clean */ }
}
record('write_rights', writeOk, { directory: affiliateDir });

const lockPath = path.join(affiliateDir, 'amazon_continuous.lock');
const first = acquireBatchLock(lockPath, { batch_id: 'preflight' });
const second = first.acquired ? acquireBatchLock(lockPath, { batch_id: 'preflight-second' }) : { acquired: true };
if (first.acquired) releaseBatchLock(lockPath, { owner: first.lock?.owner });
record('single_worker_lock', first.acquired === true && second.acquired === false, {
  first_acquired: first.acquired,
  second_acquired: second.acquired
});

const registry = new VerifiedOfferRegistry({
  productionActivationAllowed: true,
  registryPath: path.join(projectRoot, 'data', 'affiliate', 'verified_amazon_registry.json')
});
registry.loadFromFile();
const active = registry.listOffers({ status: 'ACTIVE' });
const activeParts = new Set(active.map(offer => offer.part_number));
const invalid = active.filter(offer => !/^\d{11}$/.test(String(offer.part_number || ''))
  || !/^[A-Z0-9]{10}$/.test(String(offer.asin || '').toUpperCase())
  || !['amazon.nl', 'amazon.de'].includes(String(offer.marketplace || '').toLowerCase()));
record('registry_integrity', invalid.length === 0, {
  total_records: registry.listOffers({}).length,
  active: active.length,
  active_nl: active.filter(offer => (offer.marketplace || 'amazon.nl') === 'amazon.nl').length,
  active_de: active.filter(offer => offer.marketplace === 'amazon.de').length,
  unique_parts_with_active_offer: activeParts.size,
  invalid_records: invalid.length
});

const overlayPath = getAmazonActiveOverlayPath(env);
let overlayOffers = [];
try {
  if (fs.existsSync(overlayPath)) {
    const doc = JSON.parse(fs.readFileSync(overlayPath, 'utf8'));
    overlayOffers = Array.isArray(doc.offers) ? doc.offers : [];
  }
} catch {
  overlayOffers = [];
}
const overlayRejected = overlayOffers.filter(offer => !TwoGateVerifier.verifyOffer(offer).passed).length;
record('active_overlay', overlayRejected === 0, {
  file: overlayPath,
  offers: overlayOffers.length,
  failing_two_gate: overlayRejected
});

const adminKeys = ['INTERNAL_DASHBOARD_KEY', 'ADMIN_AUDIT_KEY', 'ADMIN_KEY']
  .filter(key => typeof env[key] === 'string' && env[key].trim().length > 0);
record('admin_authentication', adminKeys.length > 0, { configured_keys: adminKeys });

const queuePath = getAmazonContinuousQueuePath(env);
const statusPath = getAmazonContinuousStatusPath(env);
const queue = loadAmazonQueue(queuePath);
const status = buildAmazonQueueStatus(queue, { productionActivationAllowed: env.AMAZON_CONTINUOUS_ACTIVATION_ENABLED === 'true' });
record('queue_checkpoint', true, {
  file: queuePath,
  exists: fs.existsSync(queuePath),
  status_file: statusPath,
  status_exists: fs.existsSync(statusPath),
  items: status.queue_total,
  statuses: Object.fromEntries(Object.entries(status.statuses).filter(([, count]) => count > 0)),
  daily_limit: status.daily_limit,
  paused: status.paused,
  killed: status.killed,
  last_cycle_at: status.last_cycle_at
});

record('scheduler_configuration', true, {
  AMAZON_CONTINUOUS_ENABLED: env.AMAZON_CONTINUOUS_ENABLED === 'true',
  AMAZON_CONTINUOUS_INTERVAL_SECONDS: env.AMAZON_CONTINUOUS_INTERVAL_SECONDS || null,
  AMAZON_CONTINUOUS_ACTIVATION_ENABLED: env.AMAZON_CONTINUOUS_ACTIVATION_ENABLED === 'true',
  AMAZON_DIRECT_ASIN_ENABLED: env.AMAZON_DIRECT_ASIN_ENABLED || null,
  AMAZON_CONTINUOUS_KILL_SWITCH: env.AMAZON_CONTINUOUS_KILL_SWITCH === 'true'
});

const activationSafe = env.AMAZON_CONTINUOUS_ACTIVATION_ENABLED !== 'true';
record('automatic_activation_disabled', activationSafe, {
  AMAZON_CONTINUOUS_ACTIVATION_ENABLED: env.AMAZON_CONTINUOUS_ACTIVATION_ENABLED === 'true'
});

const tagNl = Boolean(env.AMAZON_ASSOCIATE_TAG_NL);
const tagDe = Boolean(env.AMAZON_ASSOCIATE_TAG_DE);
record('affiliate_tags_configured', tagNl && tagDe, { nl: tagNl, de: tagDe });

const blocking = checks.filter(check => check.ok !== true);
const result = {
  phase: '113A',
  generated_at: new Date().toISOString(),
  blocking_findings: blocking.map(check => check.name),
  ready_for_engine: blocking.length === 0,
  checks
};

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`Phase 113A preflight — ${result.ready_for_engine ? 'READY' : 'BLOCKED'}`);
  for (const check of checks) {
    console.log(`${check.ok ? 'PASS' : 'FAIL'}  ${check.name}  ${check.detail ? JSON.stringify(check.detail) : ''}`);
  }
  console.log(`Storage root: ${storage.root} (${storage.source}, persistent=${isPersistentStorageConfigured(env)})`);
  console.log(`Queue statuses: ${JSON.stringify(Object.fromEntries(Object.entries(AMAZON_QUEUE_STATUSES).map(([key, value]) => [key, value])))}`);
}
process.exit(blocking.length === 0 ? 0 : 1);
