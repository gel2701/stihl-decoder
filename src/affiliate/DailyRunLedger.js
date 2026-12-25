/**
 * src/affiliate/DailyRunLedger.js
 *
 * Wave 10B §7 — durable, per-quota-window result record for the eBay daily
 * commercial run.
 *
 * The GitHub run history alone cannot tell a completed commercial batch from
 * an audit-only, recovery-only or skipped invocation: a skipped scheduled run
 * also ends with `conclusion: success`. This ledger stores the outcome of every
 * real invocation so `evaluateDailyRunGuard()` can block a second commercial
 * batch without blocking an audit, and can restore a batch whose publication
 * is still pending without spending a single API call.
 *
 * The file is plain JSON so the article workflow can commit it together with
 * the offer store, which makes the record survive the runner.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');

export const EBAY_DAILY_RUN_LEDGER_SCHEMA_VERSION = 'wave10b-ebay-daily-run-ledger-v1';

/**
 * The explicit outcome taxonomy. A commercial batch is only "done" when one of
 * the two COMMERCIAL_* outcomes is recorded for the current quota window.
 */
export const EBAY_DAILY_RUN_OUTCOMES = Object.freeze({
  COMMERCIAL_RUN_COMPLETED: 'COMMERCIAL_RUN_COMPLETED',
  COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS: 'COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS',
  AUDIT_ONLY: 'AUDIT_ONLY',
  RECOVERY_ONLY: 'RECOVERY_ONLY',
  SKIPPED: 'SKIPPED',
  FAILED: 'FAILED',
  RELEASE_PENDING: 'RELEASE_PENDING',
  PUBLICATION_FAILED: 'PUBLICATION_FAILED'
});

export const COMPLETED_COMMERCIAL_OUTCOMES = Object.freeze([
  EBAY_DAILY_RUN_OUTCOMES.COMMERCIAL_RUN_COMPLETED,
  EBAY_DAILY_RUN_OUTCOMES.COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS
]);

export const PENDING_PUBLICATION_OUTCOMES = Object.freeze([
  EBAY_DAILY_RUN_OUTCOMES.RELEASE_PENDING,
  EBAY_DAILY_RUN_OUTCOMES.PUBLICATION_FAILED
]);

const VALID_OUTCOMES = new Set(Object.values(EBAY_DAILY_RUN_OUTCOMES));
const MAX_RECORDS = 240;
const NON_COMMERCIAL_MODES = new Set(['AUDIT', 'RECOVERY', 'PUBLICATION_RECOVERY']);

/** @param {string} outcome */
export function isValidDailyRunOutcome(outcome) {
  return VALID_OUTCOMES.has(String(outcome || ''));
}

/**
 * Start of the active eBay Browse quota window (08:00 UTC by default).
 *
 * @param {Date|number|string} [now]
 * @param {number} [resetHourUtc=8]
 * @returns {Date}
 */
export function resolveQuotaWindowStart(now = new Date(), resetHourUtc = 8) {
  const nowDate = now instanceof Date ? now : new Date(now || Date.now());
  const hour = Math.max(0, Math.min(23, Math.floor(Number(resetHourUtc) || 0)));
  const start = new Date(Date.UTC(
    nowDate.getUTCFullYear(),
    nowDate.getUTCMonth(),
    nowDate.getUTCDate(),
    hour,
    0,
    0,
    0
  ));
  if (nowDate.getUTCHours() < hour) start.setUTCDate(start.getUTCDate() - 1);
  return start;
}

/**
 * Persisted ledger path. The committed repository file is the default so every
 * runner and the production monitor read the same durable record.
 *
 * @param {Object} [env]
 * @returns {string}
 */
export function getDailyRunLedgerPath(env = process.env) {
  const configured = typeof env.EBAY_DAILY_RUN_LEDGER_PATH === 'string' ? env.EBAY_DAILY_RUN_LEDGER_PATH.trim() : '';
  return configured || path.join(REPO_ROOT, 'data', 'affiliate', 'ebay_daily_run_ledger.json');
}

/**
 * Read the ledger without throwing. A missing or broken file is an empty
 * ledger: it never becomes permission to spend extra API quota.
 *
 * @param {string} [filePath]
 * @returns {{ schema_version: string, updated_at: string|null, records: Array<Object> }}
 */
export function loadDailyRunLedger(filePath = getDailyRunLedgerPath()) {
  const empty = { schema_version: EBAY_DAILY_RUN_LEDGER_SCHEMA_VERSION, updated_at: null, records: [] };
  try {
    if (!filePath || !fs.existsSync(filePath)) return empty;
    const doc = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const records = Array.isArray(doc?.records) ? doc.records : [];
    return {
      schema_version: doc?.schema_version || EBAY_DAILY_RUN_LEDGER_SCHEMA_VERSION,
      updated_at: doc?.updated_at || null,
      records
    };
  } catch {
    return empty;
  }
}

/**
 * Wave 10G: null-safe numeric conversion. Missing, empty or non-numeric values
 * stay `null`; they are never converted to 0. `Number(null) === 0` was the
 * root cause of the ledger storing `live_api_calls: 0` while a run used 200
 * API calls.
 */
export function toNullableNumber(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function normaliseLedger(input) {
  if (Array.isArray(input)) return input;
  if (input && Array.isArray(input.records)) return input.records;
  return [];
}

/**
 * Latest record for a quota window.
 *
 * @param {Array<Object>|Object} ledger
 * @param {string} windowStartUtc
 * @returns {Object|null}
 */
export function findDailyRunOutcome(ledger, windowStartUtc) {
  const window = String(windowStartUtc || '');
  if (!window) return null;
  const matches = normaliseLedger(ledger).filter(record => record && record.window_start_utc === window);
  if (matches.length === 0) return null;
  // A later audit/recovery-only invocation must never hide an already recorded
  // commercial completion or pending publication in the same window.
  const priority = (outcome) => {
    if (outcome === EBAY_DAILY_RUN_OUTCOMES.COMMERCIAL_RUN_COMPLETED
      || outcome === EBAY_DAILY_RUN_OUTCOMES.COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS) return 5;
    if (outcome === EBAY_DAILY_RUN_OUTCOMES.RELEASE_PENDING
      || outcome === EBAY_DAILY_RUN_OUTCOMES.PUBLICATION_FAILED) return 4;
    if (outcome === EBAY_DAILY_RUN_OUTCOMES.FAILED) return 3;
    if (outcome === EBAY_DAILY_RUN_OUTCOMES.RECOVERY_ONLY) return 2;
    return 1;
  };
  return matches.slice().sort((a, b) => {
    const diff = priority(b.outcome) - priority(a.outcome);
    if (diff !== 0) return diff;
    return Date.parse(b.recorded_at || '') - Date.parse(a.recorded_at || '');
  })[0];
}

/**
 * Wave 10K: a FAILED record only blocks a commercial retry when it belongs to
 * a commercial invocation. Audit and recovery records never spend live quota
 * and must not be treated as a failed commercial batch.
 */
export function isCommercialFailureRecord(record) {
  if (!record || record.outcome !== EBAY_DAILY_RUN_OUTCOMES.FAILED) return false;
  const mode = String(record.mode || '').trim().toUpperCase();
  return !NON_COMMERCIAL_MODES.has(mode);
}

/**
 * Classify the recorded live API usage of a commercial FAILED record.
 * Only a proven zero is safe for a bounded retry. Unknown, invalid or
 * positive usage all fail closed.
 */
export function classifyFailureApiUsage(record) {
  const raw = record?.live_api_calls;
  if (raw === 0 || raw === '0') return 'BEFORE_API';
  if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') return 'UNKNOWN_API';
  const numeric = Number(raw);
  if (Number.isFinite(numeric) && numeric > 0) return 'AFTER_API';
  return 'UNKNOWN_API';
}

/**
 * Evaluate ALL commercial FAILED records in the quota window, regardless of
 * later audit, recovery-only or recovery-publication records. The latest
 * record must never hide an earlier failed commercial batch.
 *
 * @param {Array<Object>|Object} ledger
 * @param {string} windowStartUtc
 * @returns {{ classification: 'NONE'|'BEFORE_API'|'UNKNOWN_API'|'AFTER_API', record: Object|null, records: Array<Object>, counts: { before_api: number, unknown_api: number, after_api: number } }}
 */
export function evaluateWindowCommercialFailures(ledger, windowStartUtc) {
  const window = String(windowStartUtc || '');
  const records = window
    ? normaliseLedger(ledger)
      .filter(record => record && record.window_start_utc === window && isCommercialFailureRecord(record))
      .sort((a, b) => Date.parse(a.recorded_at || '') - Date.parse(b.recorded_at || ''))
    : [];
  const before = [];
  const unknown = [];
  const after = [];
  for (const record of records) {
    const usage = classifyFailureApiUsage(record);
    if (usage === 'BEFORE_API') before.push(record);
    else if (usage === 'AFTER_API') after.push(record);
    else unknown.push(record);
  }
  const classification = after.length > 0
    ? 'AFTER_API'
    : (unknown.length > 0 ? 'UNKNOWN_API' : (before.length > 0 ? 'BEFORE_API' : 'NONE'));
  const record = after.length > 0
    ? after[after.length - 1]
    : (unknown.length > 0 ? unknown[unknown.length - 1] : (before.length > 0 ? before[before.length - 1] : null));
  return {
    classification,
    record,
    records,
    counts: { before_api: before.length, unknown_api: unknown.length, after_api: after.length }
  };
}

/**
 * Append (or replace) one outcome record for a quota window and run id.
 * Idempotent: the same window + run id is written once.
 *
 * @param {Object} params
 * @param {string} params.outcome
 * @param {string} [params.filePath]
 * @param {string} [params.windowStartUtc]
 * @param {string|number|null} [params.runId]
 * @param {Date|number|string} [params.now]
 * @param {Object} [params.details]
 * @returns {Object} the stored record
 */
export function recordDailyRunOutcome({
  outcome,
  filePath = getDailyRunLedgerPath(),
  windowStartUtc = null,
  runId = null,
  now = new Date(),
  details = {}
} = {}) {
  if (!isValidDailyRunOutcome(outcome)) {
    throw new Error(`INVALID_DAILY_RUN_OUTCOME:${outcome}`);
  }
  const nowDate = now instanceof Date ? now : new Date(now || Date.now());
  const windowStart = windowStartUtc || resolveQuotaWindowStart(nowDate).toISOString();
  const ledger = loadDailyRunLedger(filePath);
  const runKey = runId != null && String(runId).trim() !== '' ? String(runId).trim() : null;

  const previous = ledger.records.find(entry => entry
    && entry.window_start_utc === windowStart
    && runKey != null
    && String(entry.run_id ?? '') === runKey) || null;
  const numberField = (key) => {
    const current = toNullableNumber(details[key]);
    return current !== null ? current : toNullableNumber(previous?.[key]);
  };
  const stringField = (key) => {
    if (details[key] != null && String(details[key]).trim() !== '') return String(details[key]);
    if (previous?.[key] != null && String(previous[key]).trim() !== '') return String(previous[key]);
    return null;
  };

  const record = {
    window_start_utc: windowStart,
    run_id: runKey,
    outcome,
    recorded_at: previous?.recorded_at || nowDate.toISOString(),
    updated_at: nowDate.toISOString(),
    live_api_calls: numberField('live_api_calls'),
    active_offers_before: numberField('active_offers_before'),
    active_offers_after: numberField('active_offers_after'),
    new_active_offers: numberField('new_active_offers'),
    first_nl_buyable_parts_added: numberField('first_nl_buyable_parts_added'),
    first_de_buyable_parts_added: numberField('first_de_buyable_parts_added'),
    first_any_buyable_parts_added: numberField('first_any_buyable_parts_added'),
    shipping_proof_improvements: numberField('shipping_proof_improvements'),
    shipping_confirmations_nl_to_de: numberField('shipping_confirmations_nl_to_de'),
    shipping_confirmations_de_to_nl: numberField('shipping_confirmations_de_to_nl'),
    discovery_status: stringField('discovery_status'),
    publication_status: stringField('publication_status'),
    mode: details.mode != null && String(details.mode).trim() !== '' ? String(details.mode) : (previous?.mode || null),
    reason: details.reason != null && String(details.reason).trim() !== '' ? String(details.reason) : (previous?.reason || null),
    branch: details.branch != null && String(details.branch).trim() !== '' ? String(details.branch) : (previous?.branch || null),
    pr_number: details.pr_number != null && String(details.pr_number).trim() !== '' ? details.pr_number : (previous?.pr_number ?? null),
    event_name: details.event_name != null && String(details.event_name).trim() !== '' ? String(details.event_name) : (previous?.event_name || null)
  };

  const records = ledger.records.filter(entry => {
    if (!entry) return false;
    if (entry.window_start_utc !== windowStart) return true;
    // A re-run of the same workflow run replaces its earlier record; a new run
    // in the same window is kept as history.
    return !(runKey && entry.run_id === runKey);
  });
  records.push(record);
  const trimmed = records
    .sort((a, b) => Date.parse(a.recorded_at || '') - Date.parse(b.recorded_at || ''))
    .slice(-MAX_RECORDS);

  const doc = {
    schema_version: EBAY_DAILY_RUN_LEDGER_SCHEMA_VERSION,
    updated_at: nowDate.toISOString(),
    note: 'Durable outcome per eBay quota window. A commercial day run is only complete on COMMERCIAL_RUN_COMPLETED or COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS.',
    records: trimmed
  };
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
  return record;
}
