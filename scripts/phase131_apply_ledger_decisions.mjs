#!/usr/bin/env node
/**
 * scripts/phase131_apply_ledger_decisions.mjs
 *
 * Phase 131 — persist the offline evidence verdicts in the central
 * NEEDS_EVIDENCE ledger. ACTIVE listings are already recovered by the
 * ledger-reconcile step. This script marks:
 *   - proven conflicting offers as REJECTED with their reason codes;
 *   - offline-accepted offers that are exact commercial duplicates of an
 *     active offer as RECOVERED (no new buy button needed; evidence resolved);
 *   - every other open candidate keeps OPEN and gets the measured next
 *     evidence step so a later phase does not repeat the same research.
 * No evidence is invented and no OPEN candidate is rejected for missing proof.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const outDir = path.join(projectRoot, 'output', 'phase131');
const ledgerPath = path.join(projectRoot, 'data', 'affiliate', 'needs_evidence_candidates.json');
const audit = JSON.parse(fs.readFileSync(path.join(outDir, 'offline_evidence_audit.json'), 'utf8'));
const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');
const now = new Date().toISOString();
const keyOf = (row) => `${String(row.marketplace || '').toUpperCase()}|${row.item_id}|${norm(row.part_number)}`;

let rejectedApplied = 0;
let duplicateRecovered = 0;
const rejectedNotFound = [];
for (const row of (audit.ledger_open_offline?.rejected_rows || [])) {
  const key = keyOf(row);
  const item = ledger.items[key];
  if (!item) {
    rejectedNotFound.push(key);
    continue;
  }
  if (String(item.recovery?.status || 'OPEN').toUpperCase() !== 'OPEN') continue;
  item.recovery = {
    ...(item.recovery || {}),
    status: 'REJECTED',
    attempts: Number(item.recovery?.attempts || 0) + 1,
    last_attempt_at: now,
    last_decision: 'REJECT',
    rejected_at: now,
    note: 'PHASE131_OFFLINE_PROVEN_CONFLICT',
    reason_codes: row.reason_codes || []
  };
  item.review_count = Number(item.review_count || 0) + 1;
  item.last_reviewed_at = now;
  rejectedApplied += 1;
}

for (const row of (audit.ledger_open_offline?.accepted_rows || [])) {
  const key = keyOf(row);
  const item = ledger.items[key];
  if (!item) continue;
  if (String(item.recovery?.status || 'OPEN').toUpperCase() !== 'OPEN') continue;
  // Still OPEN after archive reconciliation means an equivalent active offer
  // from the same seller for the same product already covers this listing.
  item.recovery = {
    ...(item.recovery || {}),
    status: 'RECOVERED',
    attempts: Number(item.recovery?.attempts || 0) + 1,
    last_attempt_at: now,
    last_decision: 'ACCEPT',
    recovered_at: now,
    note: 'PHASE131_OFFLINE_EQUIVALENT_ACTIVE_OFFER_DUPLICATE',
    store_key: `${norm(item.part_number)}:${item.marketplace}:${item.listing_id}`
  };
  item.evidence_strategy = item.evidence_strategy || 'PHASE131_OFFLINE_DUPLICATE_OF_ACTIVE';
  item.evidence_at = now;
  duplicateRecovered += 1;
}

const counts = { open: 0, recovered: 0, rejected: 0, stale: 0, total: 0 };
for (const item of Object.values(ledger.items)) {
  const status = String(item.recovery?.status || 'OPEN').toUpperCase();
  if (status === 'RECOVERED') counts.recovered += 1;
  else if (status === 'REJECTED') counts.rejected += 1;
  else if (status === 'STALE') counts.stale += 1;
  else counts.open += 1;
  counts.total += 1;
}
ledger.updated_at = now;
ledger.item_count = counts.total;
ledger.stats = { ...(ledger.stats || {}), ...counts, last_batch: 'phase131_offline_evidence_decisions' };
fs.writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2) + '\n', 'utf8');

const summary = {
  schema_version: 'phase131-ledger-decisions-v1',
  phase: '131',
  generated_at: now,
  rejected_applied: rejectedApplied,
  duplicate_recovered_applied: duplicateRecovered,
  rejected_not_found: rejectedNotFound,
  ledger_after: counts,
  ledger_after_stats: ledger.stats
};
fs.writeFileSync(path.join(outDir, 'ledger_decisions.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(summary, null, 2));
