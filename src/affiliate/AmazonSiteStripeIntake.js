/**
 * src/affiliate/AmazonSiteStripeIntake.js
 *
 * Phase 114 — a secure, batched SiteStripe link import for the operator.
 *
 * A SiteStripe link proves only this: the owner copied ASIN X from marketplace
 * Y with the correct PartnerNet tag. It never proves that the ASIN is the right
 * physical STIHL part. Every accepted row therefore starts as
 * `ASIN_IDENTITY_UNVERIFIED` / `NEEDS_EVIDENCE` and must still pass Two-Gate.
 *
 * The rows are written to the same persistent store the continuous engine reads
 * (`amazon_sitestripe_candidates.json`), so a restart does not lose them, and
 * they are added to the existing continuous queue immediately.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { TwoGateVerifier } from './TwoGateVerifier.js';
import { PartNormalizer } from '../parts/PartNormalizer.js';
import { parseSiteStripe } from './AmazonSiteStripeCandidate.js';
import { collectAmazonActiveOfferSet, activeOfferKey } from './AmazonActiveOfferSet.js';
import { enqueueCandidate, loadAmazonQueue, saveAmazonQueue } from './AmazonContinuousQueue.js';
import { getAffiliateDataDir } from './AffiliateStoragePaths.js';

export const SITESTRIPE_BATCH_MAX = 500;

/** @param {Object} [env] @returns {string} */
export function resolveSiteStripeStorePath(env = process.env) {
  return path.join(getAffiliateDataDir(env), 'amazon_sitestripe_candidates.json');
}

function readStore(storePath) {
  try {
    if (!fs.existsSync(storePath)) return { candidates: [] };
    const doc = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    return { candidates: Array.isArray(doc?.candidates) ? doc.candidates : [] };
  } catch {
    return { candidates: [] };
  }
}

function writeStoreAtomic(storePath, doc) {
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  const tmp = `${storePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, storePath);
}

/**
 * Import one SiteStripe batch.
 *
 * @param {Array<Object>} rows `[{ part_number, url }]`
 * @param {Object} [options]
 * @param {string} [options.storePath]
 * @param {string} [options.queuePath] when set, accepted rows are queued here too
 * @param {Set<string>} [options.activeKeys] pre-computed ACTIVE keys (tests)
 * @param {Object} [options.env]
 * @param {number} [options.now]
 * @returns {Object} summary with per-row results
 */
export function importSiteStripeBatch(rows, options = {}) {
  const env = options.env || process.env;
  const nowMs = Number(options.now) || Date.now();
  const storePath = options.storePath || resolveSiteStripeStorePath(env);

  if (!Array.isArray(rows)) {
    return { applied: false, reason: 'INVALID_BATCH', results: [], added: 0, duplicates: 0, rejected: 0 };
  }
  if (rows.length === 0 || rows.length > SITESTRIPE_BATCH_MAX) {
    return { applied: false, reason: 'BATCH_SIZE_OUT_OF_RANGE', max: SITESTRIPE_BATCH_MAX, results: [], added: 0, duplicates: 0, rejected: 0 };
  }

  const activeKeys = options.activeKeys instanceof Set
    ? options.activeKeys
    : new Set(
      collectAmazonActiveOfferSet({ env })
        .merged_offers
        .filter(offer => String(offer.status || '').toUpperCase() === 'ACTIVE')
        .map(activeOfferKey)
        .filter(Boolean)
    );

  const store = readStore(storePath);
  const pending = new Map();
  for (const candidate of store.candidates) {
    const key = activeOfferKey(candidate);
    if (key) pending.set(key, candidate);
  }

  const results = [];
  const accepted = [];
  let added = 0;
  let duplicates = 0;
  let rejected = 0;

  for (const row of rows) {
    const partHint = PartNormalizer.normalizePartNumber(row?.part_number) || null;
    let candidate;
    try {
      candidate = parseSiteStripe({ part_number: row?.part_number, url: row?.url }, env);
    } catch (error) {
      rejected += 1;
      results.push({ part_number: partHint, url: row?.url ?? null, status: 'REJECTED', reason: String(error.message || error) });
      continue;
    }

    const key = activeOfferKey(candidate);
    if (activeKeys.has(key)) {
      duplicates += 1;
      results.push({ part_number: candidate.part_number, asin: candidate.asin, marketplace: candidate.marketplace, status: 'ALREADY_ACTIVE', reason: 'ACTIVE_OFFER_EXISTS' });
      continue;
    }
    if (pending.has(key)) {
      duplicates += 1;
      results.push({ part_number: candidate.part_number, asin: candidate.asin, marketplace: candidate.marketplace, status: 'DUPLICATE', reason: 'ALREADY_IN_PENDING_STORE' });
      continue;
    }

    // A SiteStripe link must never verify an ASIN by itself.
    const gate = TwoGateVerifier.verifyOffer(candidate);
    if (gate.passed) {
      rejected += 1;
      results.push({ part_number: candidate.part_number, asin: candidate.asin, marketplace: candidate.marketplace, status: 'REJECTED', reason: 'UNEXPECTED_VERIFIED_ASIN' });
      continue;
    }

    const record = {
      ...candidate,
      intake_at: new Date(nowMs).toISOString(),
      intake_source: 'ADMIN_SITESTRIPE_BATCH',
      two_gate: 'FAIL',
      two_gate_errors: (gate.errors || []).slice(0, 5)
    };
    pending.set(key, record);
    accepted.push(record);
    added += 1;
    results.push({
      part_number: candidate.part_number,
      asin: candidate.asin,
      marketplace: candidate.marketplace,
      status: 'ACCEPTED_NEEDS_EVIDENCE',
      missing_evidence: candidate.missing_evidence
    });
  }

  if (added > 0) {
    writeStoreAtomic(storePath, {
      schema_version: '1.0.0',
      phase: '114',
      updated_at: new Date(nowMs).toISOString(),
      policy: 'SITESTRIPE_LINK_ONLY_PROVES_ASIN_AND_TAG',
      candidates: [...pending.values()]
    });
  }

  let queued = 0;
  if (added > 0 && options.queuePath) {
    const queue = loadAmazonQueue(options.queuePath);
    for (const candidate of accepted) {
      const result = enqueueCandidate(queue, candidate, { source: 'SITESTRIPE', now: nowMs });
      if (result.added) queued += 1;
    }
    saveAmazonQueue(options.queuePath, queue);
  }

  return {
    applied: true,
    store_path: storePath,
    pending_total: pending.size,
    added,
    duplicates,
    rejected,
    queued,
    results
  };
}
