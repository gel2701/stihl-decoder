#!/usr/bin/env node
/**
 * Phase DE-11 — limited, restartable refresh of the Amazon.de delivery proof.
 *
 * Reads the Amazon.de observations of `scripts/de10_evidence_runner.cjs` and
 * re-records the German delivery fact of the matching ACTIVE amazon.de records.
 * It is the Amazon counterpart of `scripts/de4c_refresh_de_evidence.mjs`:
 *
 *   - dry run by default; nothing is written without `--apply`,
 *   - only the German fields of an existing record can change,
 *   - a new fact needs an accepted observation (HTTP 200, German delivery
 *     location, buy control, timestamp inside the 30-day lifetime),
 *   - expired proof stays expired when no new observation exists (fail closed),
 *   - proof that runs out soon is planned first,
 *   - no record is added, removed, activated or deactivated,
 *   - no Dutch fact is touched and nothing is published automatically.
 *
 * Usage:
 *   node scripts/amazon_de_refresh.mjs                           # dry run
 *   node scripts/amazon_de_refresh.mjs --apply                   # write + backup
 *   node scripts/amazon_de_refresh.mjs --window-days=14 --parts=50 --json
 *   node scripts/amazon_de_refresh.mjs --now=2027-01-20T00:00:00Z   # expiry check
 *
 * Exit codes: 0 no problem (also "nothing due"), 2 the registry could not be
 * read or written.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  applyAmazonGermanEvidenceRefresh,
  planAmazonGermanEvidenceRefresh,
  summarizeAmazonGermanEvidence
} from '../src/affiliate/AmazonDeEvidenceRefresh.js';
import { MAX_GERMAN_EVIDENCE_AGE_MS } from '../src/affiliate/VerifiedOfferRegistry.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');

const REGISTRY_PATH = path.join(root, 'data', 'affiliate', 'verified_amazon_registry.json');
const EVIDENCE_PATH = path.join(root, 'data', 'affiliate', 'de10_evidence_raw.json');
const REPORT_PATH = path.join(root, 'data', 'affiliate', 'de11_refresh_report.json');

const DRY_RUN = !process.argv.includes('--apply');
const AS_JSON = process.argv.includes('--json');
// `--status` answers "when does the Amazon.de proof run out" without touching
// the evidence ledger. It is the command the operations schedule calls between
// refresh runs.
const STATUS_ONLY = process.argv.includes('--status');

function argValue(flag) {
  // Accept `--flag value` and `--flag=value`: both forms appear in the docs and
  // in the workflows of this repository.
  const prefix = `${flag}=`;
  const inline = process.argv.find(raw => raw.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = process.argv.indexOf(flag);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : null;
}

const PHASE = argValue('--phase') || 'DE-11';
const WINDOW_DAYS = Number(argValue('--window-days') || 7);
const MAX_OFFERS = Number(argValue('--parts') || 0) || null;
const NOW = argValue('--now') ? Date.parse(argValue('--now')) : Date.now();
const EVIDENCE_FILE = path.resolve(root, argValue('--evidence') || EVIDENCE_PATH);
const REPORT_FILE = path.resolve(root, argValue('--report') || REPORT_PATH);

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeAtomic(filePath, doc) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  let backup = null;
  if (fs.existsSync(filePath)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    backup = `${filePath}.bak-${stamp}`;
    fs.copyFileSync(filePath, backup);
  }
  const temp = `${filePath}.tmp-${process.pid}`;
  fs.writeFileSync(temp, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, filePath);
  return backup;
}

const now = Number.isFinite(NOW) ? NOW : Date.now();
const registry = readJson(REGISTRY_PATH);
const offers = Array.isArray(registry.offers) ? registry.offers : [];

const before = summarizeAmazonGermanEvidence(offers, { now, windowDays: WINDOW_DAYS });

if (STATUS_ONLY) {
  const status = {
    phase: PHASE,
    generated_at: new Date(now).toISOString(),
    mode: 'STATUS',
    evidence: before,
    // Fail closed: every record lands in exactly one bucket, and expired proof
    // is never counted as usable.
    evidence_buckets_sum_to_total: before.usable + before.expiring + before.expired + before.missing === before.total,
    refresh_command: 'node scripts/amazon_de_refresh.mjs --apply --window-days=14',
    runbook: 'docs/DE_EVIDENCE_REFRESH_OPERATIONS.md'
  };
  console.log(AS_JSON
    ? JSON.stringify(status, null, 2)
    : `Amazon.de German proof: ${before.usable} usable, ${before.expiring} expiring, ${before.expired} expired, ${before.missing} missing (${before.total} records)\nnext expiry: ${before.next_expiry || 'none'} (${before.runway_days ?? '-'} days)`);
  process.exit(0);
}

const evidenceDoc = readJson(EVIDENCE_FILE);
const plan = planAmazonGermanEvidenceRefresh(offers, {
  now,
  windowDays: WINDOW_DAYS,
  maxOffers: MAX_OFFERS,
  includeMissing: true
});

const result = applyAmazonGermanEvidenceRefresh(offers, evidenceDoc.results || [], {
  now,
  maxAgeMs: MAX_GERMAN_EVIDENCE_AGE_MS,
  phase: PHASE,
  apply: !DRY_RUN,
  // Only the planned records may be replaced: fresh proof is reused as it is.
  planAsins: plan.entries.map(entry => entry.asin)
});

const nextOffers = result.offers;
const after = summarizeAmazonGermanEvidence(nextOffers, { now, windowDays: WINDOW_DAYS });

const dutchBefore = offers
  .map((offer, index) => ({ offer, index }))
  .filter(({ offer }) => String(offer.marketplace || 'amazon.nl').toLowerCase() === 'amazon.nl');
const dutchChanged = dutchBefore.filter(({ offer, index }) => JSON.stringify(offer) !== JSON.stringify(nextOffers[index])).length;

const report = {
  phase: PHASE,
  generated_at: new Date(now).toISOString(),
  mode: DRY_RUN ? 'DRY_RUN' : 'APPLY',
  status: result.refreshed === 0 ? 'NO_NEW_PROOF' : (DRY_RUN ? 'WOULD_REFRESH' : 'REFRESHED'),
  evidence: {
    ledger: path.relative(root, EVIDENCE_FILE),
    observations: (evidenceDoc.results || []).length,
    rejected: result.rejected.length,
    rejected_by_reason: result.rejected.reduce((acc, entry) => {
      acc[entry.reason] = (acc[entry.reason] || 0) + 1;
      return acc;
    }, {})
  },
  plan: {
    window_days: WINDOW_DAYS,
    due_total: plan.due_total,
    planned: plan.entries.length,
    remaining: plan.remaining,
    expiring: plan.entries.filter(entry => entry.reason === 'EXPIRING').length,
    expired: plan.entries.filter(entry => entry.reason === 'EXPIRED').length,
    without_proof: plan.entries.filter(entry => entry.reason === 'MISSING').length
  },
  results: {
    offers_refreshed: result.refreshed,
    offers_unchanged: result.unchanged,
    refreshed: result.refreshed_offers.slice(0, 25)
  },
  evidence_before: before,
  evidence_after: after,
  preservation: {
    offers_total_before: offers.length,
    offers_total_after: nextOffers.length,
    dutch_records_changed: dutchChanged,
    statuses_changed: offers.reduce((count, offer, index) => (offer.status !== nextOffers[index].status ? count + 1 : count), 0)
  }
};

let backup = null;
if (!DRY_RUN && result.refreshed > 0) {
  registry.offers = nextOffers;
  registry.generated_at = new Date(now).toISOString();
  registry.amazon_de_refresh = {
    phase: PHASE,
    refreshed_at: report.generated_at,
    offers_refreshed: result.refreshed,
    evidence_source: 'LIVE_PRODUCT_PAGE_DELIVERY_CHECK'
  };
  backup = writeAtomic(REGISTRY_PATH, registry);
  report.backup = backup ? path.relative(root, backup) : null;
}

if (!DRY_RUN) {
  fs.mkdirSync(path.dirname(REPORT_FILE), { recursive: true });
  fs.writeFileSync(REPORT_FILE, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}

if (AS_JSON) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`status: ${report.status}`);
  console.log(`refreshed: ${result.refreshed} (dry run: ${DRY_RUN})`);
  console.log(`due: ${plan.due_total}, planned: ${plan.entries.length}, remaining: ${plan.remaining}`);
  console.log(`usable before: ${before.usable}/${before.total}, after: ${after.usable}/${after.total}`);
  console.log(`dutch records changed: ${dutchChanged}`);
}
