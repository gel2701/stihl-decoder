#!/usr/bin/env node
/**
 * scripts/import_failed_ebay_run_outcomes.mjs
 *
 * Wave 10J — imports durable FAILED daily-run outcomes from saved run
 * artifacts into the committed ledger, so failed runs stay visible in the
 * Database Monitor after a recovery. Unknown API usage stays null.
 *
 * Usage:
 *   node scripts/import_failed_ebay_run_outcomes.mjs <outcome.json> [...]
 */

import fs from 'node:fs';
import path from 'node:path';

import {
  EBAY_DAILY_RUN_OUTCOMES,
  getDailyRunLedgerPath,
  recordDailyRunOutcome,
  toNullableNumber
} from '../src/affiliate/DailyRunLedger.js';

const ledgerPath = process.env.EBAY_DAILY_RUN_LEDGER_PATH || getDailyRunLedgerPath(process.env);
const args = process.argv.slice(2);
let imported = 0;
let skipped = 0;

for (const fileArg of args) {
  const filePath = path.resolve(fileArg);
  if (!fs.existsSync(filePath)) {
    skipped += 1;
    continue;
  }
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    skipped += 1;
    continue;
  }
  const record = doc?.record && typeof doc.record === 'object' ? doc.record : doc;
  if (!record || record.window_start_utc == null || String(record.outcome || '').toUpperCase() !== EBAY_DAILY_RUN_OUTCOMES.FAILED) {
    skipped += 1;
    continue;
  }
  const recordedAt = Date.parse(record.recorded_at || '');
  const now = Number.isFinite(recordedAt) ? new Date(recordedAt) : new Date();
  const saved = recordDailyRunOutcome({
    outcome: EBAY_DAILY_RUN_OUTCOMES.FAILED,
    filePath: ledgerPath,
    windowStartUtc: record.window_start_utc,
    runId: record.run_id != null ? String(record.run_id) : null,
    now,
    details: {
      live_api_calls: toNullableNumber(record.live_api_calls),
      active_offers_before: toNullableNumber(record.active_offers_before),
      active_offers_after: toNullableNumber(record.active_offers_after),
      new_active_offers: toNullableNumber(record.new_active_offers),
      first_nl_buyable_parts_added: toNullableNumber(record.first_nl_buyable_parts_added),
      first_de_buyable_parts_added: toNullableNumber(record.first_de_buyable_parts_added),
      first_any_buyable_parts_added: toNullableNumber(record.first_any_buyable_parts_added),
      shipping_proof_improvements: toNullableNumber(record.shipping_proof_improvements),
      shipping_confirmations_nl_to_de: toNullableNumber(record.shipping_confirmations_nl_to_de),
      shipping_confirmations_de_to_nl: toNullableNumber(record.shipping_confirmations_de_to_nl),
      discovery_status: record.discovery_status || 'FAILED',
      publication_status: record.publication_status || 'NOT_PUBLISHED',
      mode: record.mode || 'COMMERCIAL',
      reason: record.reason || 'FAILED_BEFORE_PUBLICATION',
      branch: record.branch || 'main',
      pr_number: record.pr_number ?? null,
      event_name: record.event_name || null
    }
  });
  imported += 1;
  console.log(JSON.stringify({ imported: saved }));
}

console.log(JSON.stringify({ imported, skipped, ledger: ledgerPath }));
