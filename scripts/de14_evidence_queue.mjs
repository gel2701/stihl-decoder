#!/usr/bin/env node
/**
 * scripts/de14_evidence_queue.mjs
 *
 * Phase DE-14 — restartable queue for the renewal of the German Amazon.de proof.
 *
 * The queue is the executable form of the audit: it lists the ASINs that still
 * need a live German delivery check, in priority order, and it keeps its state in
 * a committed file. A second run therefore continues where the first stopped and
 * never re-measures an ASIN that already holds a fresh proof.
 *
 * No proof is written here. `scripts/de14_evidence_batch.cjs` measures the queue
 * in the authorized cloud browser and writes the ledger;
 * `scripts/amazon_de_refresh.mjs --apply` verifies and applies it.
 *
 * Output: data/affiliate/de14_evidence_queue.json
 *
 * Usage:
 *   node scripts/de14_evidence_queue.mjs
 *   node scripts/de14_evidence_queue.mjs --limit=120 --json
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildEvidenceAudit, buildPriorityQueue, planDailyCapacity } from '../src/affiliate/AmazonEvidenceContinuity.js';
import { MAX_GERMAN_EVIDENCE_AGE_MS } from '../src/affiliate/VerifiedOfferRegistry.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const REGISTRY = 'data/affiliate/verified_amazon_registry.json';
const EBAY = 'data/affiliate/ebay_offers.json';
const LEDGER = 'data/affiliate/de14_evidence_raw.json';
const OUT = 'data/affiliate/de14_evidence_queue.json';

function readJson(relativePath) {
  const file = path.join(rootDir, relativePath);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function argValue(flag) {
  const prefix = `${flag}=`;
  const inline = process.argv.find(raw => raw.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = process.argv.indexOf(flag);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : null;
}

/**
 * The measurements that still count: a German delivery fact inside the 30-day
 * lifetime. Anything older is not proof and must be measured again.
 *
 * @param {Object|null} ledger
 * @param {number} now
 * @returns {Map<string, Object>}
 */
export function freshLedgerProofs(ledger, now = Date.now()) {
  const fresh = new Map();
  for (const result of (ledger && Array.isArray(ledger.results) ? ledger.results : [])) {
    if (result.deliverable !== true) continue;
    const at = Date.parse(result.checked_at || '');
    if (!Number.isFinite(at) || now - at > MAX_GERMAN_EVIDENCE_AGE_MS) continue;
    fresh.set(String(result.asin || '').toUpperCase(), result);
  }
  return fresh;
}

/** How long a failed measurement stays out of the queue: a page that just said
 * "no German delivery" is not asked again in the same run or the same day. */
export const DE14_RETRY_AFTER_DAYS = 3;

/**
 * ASINs that were measured very recently without a German proof. They are not
 * proof, so they stay pending, but a restart should not loop on them.
 *
 * @param {Object|null} ledger
 * @param {number} now
 * @returns {Set<string>}
 */
export function recentlyAttempted(ledger, now = Date.now()) {
  const recent = new Set();
  for (const result of (ledger && Array.isArray(ledger.results) ? ledger.results : [])) {
    const at = Date.parse(result.checked_at || '');
    if (!Number.isFinite(at)) continue;
    if (now - at > DE14_RETRY_AFTER_DAYS * 24 * 60 * 60 * 1000) continue;
    recent.add(String(result.asin || '').toUpperCase());
  }
  return recent;
}

function main() {
  const now = Date.now();
  const registry = readJson(REGISTRY);
  const ebay = readJson(EBAY) || { offers: [] };
  const ledger = readJson(LEDGER);

  const audit = buildEvidenceAudit(registry.offers || [], { now, ebayOffers: ebay.offers || [] });
  const capacity = planDailyCapacity(audit, { measuredPerRun: Number(argValue('--per-run') || 40) });
  const full = buildPriorityQueue(audit, { limit: 0 });
  const fresh = freshLedgerProofs(ledger, now);

  const attempts = new Map();
  for (const result of (ledger && Array.isArray(ledger.results) ? ledger.results : [])) {
    const asin = String(result.asin || '').toUpperCase();
    attempts.set(asin, (attempts.get(asin) || 0) + 1);
  }

  const recent = recentlyAttempted(ledger, now);
  const pending = full.entries
    .filter(entry => !fresh.has(entry.asin) && !recent.has(entry.asin))
    .map(entry => ({
      ...entry,
      attempts: attempts.get(entry.asin) || 0,
      last_checked_at: (ledger && Array.isArray(ledger.results)
        ? (ledger.results.find(result => String(result.asin || '').toUpperCase() === entry.asin) || {}).checked_at
        : null) || null
    }));

  const limitArg = Number(argValue('--limit') || capacity.max_per_run || 80);
  const batch = pending.slice(0, Math.max(1, limitArg));

  const byPriority = {};
  for (const entry of pending) byPriority[entry.priority] = (byPriority[entry.priority] || 0) + 1;

  const queue = {
    phase: 'DE-14',
    generated_at: new Date(now).toISOString(),
    registry: REGISTRY,
    ledger: LEDGER,
    audit: {
      active_german_amazon_records: audit.active_german_amazon_records,
      states: audit.states,
      buckets: audit.buckets,
      first_expiry: audit.first_expiry,
      runway_days: audit.runway_days
    },
    capacity,
    progress: {
      measured_with_fresh_proof: fresh.size,
      skipped_recent_attempts: [...full.entries.filter(entry => recent.has(entry.asin) && !fresh.has(entry.asin)).map(entry => entry.asin)].length,
      attempts_recorded: attempts.size,
      pending: pending.length,
      by_priority: byPriority
    },
    // The next run measures exactly this list. It is stable: the same audit gives
    // the same order, and a fresh proof removes an ASIN from the list.
    batch: {
      size: batch.length,
      limit: limitArg,
      entries: batch
    },
    entries: pending,
    verify_command: `node scripts/amazon_de_refresh.mjs --apply --window-days=30 --evidence ${LEDGER} --phase DE-14 --parts=${batch.length}`,
    rules: [
      'A proof is renewed only by a live German delivery observation.',
      'A record that the queue already measured with a fresh proof is skipped.',
      'A record without an accepted observation keeps its state, also when it is expired or missing.'
    ],
    fail_closed: true
  };

  fs.writeFileSync(path.join(rootDir, OUT), `${JSON.stringify(queue, null, 2)}\n`);

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ progress: queue.progress, batch: queue.batch.size, capacity }, null, 2));
    return;
  }
  console.log(`Pending renewals: ${pending.length} (${JSON.stringify(byPriority)})`);
  console.log(`Already measured with fresh proof: ${fresh.size}`);
  console.log(`Measured recently without a German proof (retry after ${DE14_RETRY_AFTER_DAYS} days): ${queue.progress.skipped_recent_attempts}`);
  console.log(`Next batch: ${batch.length} ASINs (limit ${limitArg}); first: ${batch.slice(0, 5).map(entry => entry.asin).join(', ')}`);
  console.log(`Capacity: ${capacity.recommended_per_day}/day recommended, ${capacity.max_per_run}/run`);
  console.log(`Written: ${OUT}`);
  console.log(queue.verify_command);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
