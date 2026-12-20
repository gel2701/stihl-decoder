#!/usr/bin/env node
/**
 * scripts/phase131_annotate_ledger_blockers.mjs
 *
 * Persist the measured next evidence step for every still-open central ledger
 * candidate from the Phase 131 offline audit, so a later phase does not repeat
 * the same research. Never closes or invents evidence.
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

const rows = audit.ledger_open_offline?.needs_evidence_rows || [];
let annotated = 0;
let missing = 0;
const blockerCounts = {};
for (const row of rows) {
  const key = keyOf(row);
  const item = ledger.items[key];
  if (!item) { missing += 1; continue; }
  if (String(item.recovery?.status || 'OPEN').toUpperCase() !== 'OPEN') continue;
  const blocker = row.first_blocking_step || row.reason_codes?.[0] || 'PRODUCT_IDENTITY_EVIDENCE_MISSING';
  blockerCounts[blocker] = (blockerCounts[blocker] || 0) + 1;
  item.phase131_offline_review = {
    reviewed_at: now,
    decision: 'NEEDS_EVIDENCE',
    first_blocking_step: blocker,
    reason_codes: row.reason_codes || [],
    evidence_gaps: Array.isArray(row.evidence_gaps) ? row.evidence_gaps.slice(0, 8) : [],
    network_calls: 0
  };
  item.evidence_at = item.evidence_at || now;
  annotated += 1;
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
ledger.stats = { ...(ledger.stats || {}), ...counts, last_batch: 'phase131_open_ledger_annotations' };
fs.writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2) + '\n', 'utf8');
const summary = {
  schema_version: 'phase131-ledger-blocker-annotations-v1',
  generated_at: now,
  open_ledger_items: rows.length,
  annotated,
  missing_in_ledger: missing,
  first_blocking_step_counts: blockerCounts,
  ledger_after: counts
};
fs.writeFileSync(path.join(outDir, 'ledger_blocker_annotations.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(summary, null, 2));
