#!/usr/bin/env node
/**
 * scripts/phase138_apply_ledger_decisions.mjs
 *
 * Phase 138 — persist the measured Phase 138 evidence-recovery verdicts in the
 * central NEEDS_EVIDENCE ledger (no network calls, no invented evidence).
 *  - ACCEPT offers whose ledger entry is still OPEN after archive reconcile
 *    have resolved evidence (the offer is evidence-complete; an equivalent
 *    active offer or an admission slot already covers it) -> RECOVERED;
 *  - engine REJECT verdicts are proven conflicts -> REJECTED with reason codes;
 *  - every candidate with missing evidence stays OPEN.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const eq = args.find(a => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
};
const recoveryPath = path.resolve(projectRoot, argValue('recovery', 'output/phase138/ledger_recovery.json'));
const ledgerPath = path.resolve(projectRoot, argValue('ledger', 'data/affiliate/needs_evidence_candidates.json'));
const outPath = path.resolve(projectRoot, argValue('out', 'output/phase138/ledger_decisions.json'));
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');

const recovery = JSON.parse(fs.readFileSync(recoveryPath, 'utf8'));
const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
const now = new Date().toISOString();
const keyOf = (row) => `${String(row.marketplace || '').toUpperCase()}|${row.item_id}|${norm(row.part_number)}`;

let acceptedRecovered = 0;
let rejectedApplied = 0;
const acceptedNotFound = [];
const rejectedNotFound = [];

for (const row of (recovery.accepted || [])) {
  const key = keyOf(row);
  const item = ledger.items?.[key];
  if (!item) {
    acceptedNotFound.push(key);
    continue;
  }
  if (String(item.recovery?.status || 'OPEN').toUpperCase() !== 'OPEN') continue;
  item.recovery = {
    ...(item.recovery || {}),
    status: 'RECOVERED',
    attempts: Number(item.recovery?.attempts || 0) + 1,
    last_attempt_at: now,
    last_decision: 'ACCEPT',
    recovered_at: now,
    note: 'PHASE138_EVIDENCE_ACCEPTED',
    store_key: `${norm(item.part_number)}:${item.marketplace}:${item.listing_id}`
  };
  item.last_reviewed_at = now;
  item.evidence_strategy = item.evidence_strategy || 'PHASE138_EVIDENCE_ACCEPTED';
  item.evidence_at = now;
  acceptedRecovered += 1;
}

for (const row of (recovery.rejected || [])) {
  const key = keyOf(row);
  const item = ledger.items?.[key];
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
    note: 'PHASE138_ENGINE_PROVEN_CONFLICT',
    reason_codes: row.reason_codes || (row.primary_reason ? [row.primary_reason] : [])
  };
  item.review_count = Number(item.review_count || 0) + 1;
  item.last_reviewed_at = now;
  rejectedApplied += 1;
}

const counts = { open: 0, recovered: 0, rejected: 0, stale: 0, total: 0 };
for (const item of Object.values(ledger.items || {})) {
  const status = String(item.recovery?.status || 'OPEN').toUpperCase();
  if (status === 'RECOVERED') counts.recovered += 1;
  else if (status === 'REJECTED') counts.rejected += 1;
  else if (status === 'STALE') counts.stale += 1;
  else counts.open += 1;
  counts.total += 1;
}
const openParts = new Set(Object.values(ledger.items || {})
  .filter((item) => String(item.recovery?.status || 'OPEN').toUpperCase() === 'OPEN')
  .map((item) => norm(item.part_number))
  .filter(Boolean));
ledger.updated_at = now;
ledger.item_count = counts.total;
ledger.stats = { ...(ledger.stats || {}), ...counts, last_batch: 'phase138_ledger_evidence_decisions' };
fs.writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2) + '\n', 'utf8');

const summary = {
  schema_version: 'phase138-ledger-decisions-v1',
  phase: '138',
  generated_at: now,
  accepted_recovered_applied: acceptedRecovered,
  rejected_applied: rejectedApplied,
  accepted_not_in_ledger: acceptedNotFound.length,
  rejected_not_in_ledger: rejectedNotFound.length,
  ledger_after: { ...counts, open_unique_parts: openParts.size },
  ledger_after_stats: ledger.stats
};
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(summary, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(summary, null, 2));
