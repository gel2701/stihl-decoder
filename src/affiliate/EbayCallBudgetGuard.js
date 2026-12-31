/**
 * src/affiliate/EbayCallBudgetGuard.js
 *
 * Wave 10Z — durable, centrally enforced eBay Browse API call budget.
 *
 * Why this exists:
 *  - Wave 10Y restarted a second acquisition process while the first one was
 *    still running. Both used the same quota window and double-processed 860
 *    parts. The runner's in-memory counter was reset per invocation.
 *  - The official eBay `buy.browse` quota is shared by every agent, workflow
 *    and tool that uses the same EBAY_CLIENT_ID. A local counter alone can
 *    never prove how much of the shared window is already gone.
 *
 * Design:
 *  - Every Browse API call (search, getItem, getItems, including retries) is
 *    preceded by `beforeBrowseCall()`. That method reserves one unit in a
 *    durable ledger file BEFORE the HTTP request leaves the process.
 *  - The ledger is keyed by quota window (eBay's reset timestamp) and batch id.
 *    Restarts with the same batch id continue from the persisted count and can
 *    never reset the consumed batch budget.
 *  - The guard enforces:
 *      * 1,400 Browse calls per batch (all Browse resources together),
 *      * 5,000 calls per window per resource with a 400-call reserve,
 *      * official remaining quota minus 1 must stay >= the reserve,
 *      * reconciliation between local ledger usage and eBay's official count;
 *        any deviation above the tolerance stops conservatively.
 *  - `0` official remaining is not permission to spend; unknown quota is also
 *    never permission to spend.
 *
 * No eBay Browse call is made by this module itself. A caller may supply a
 * `quotaProvider` (the free Developer Analytics `/rate_limit` probe), which is
 * used for reconciliation only.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  COMPLETED_COMMERCIAL_OUTCOMES,
  evaluateWindowCommercialFailures,
  findDailyRunOutcome
} from './DailyRunLedger.js';
import { CENTRAL_QUOTA_REASONS } from './CentralQuotaLedger.js';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');

export const EBAY_BROWSE_DAILY_LIMIT = 5000;
export const EBAY_BROWSE_SAFETY_RESERVE = 400;
export const EBAY_BROWSE_MAX_BATCH_BUDGET = 1400;
export const EBAY_CALL_BUDGET_LEDGER_SCHEMA_VERSION = 'wave10z-ebay-call-budget-ledger-v1';
export const EBAY_QUOTA_RECONCILIATION_TOLERANCE = 3;

export const BROWSE_RESOURCE = 'buy.browse';
export const BULK_RESOURCE = 'buy.browse.item.bulk';

export const CALL_KINDS = Object.freeze({
  search: { kind: 'search', resource: BROWSE_RESOURCE, column: 'search_calls' },
  get_item: { kind: 'get_item', resource: BROWSE_RESOURCE, column: 'get_item_calls' },
  get_items: { kind: 'get_items', resource: BULK_RESOURCE, column: 'get_items_calls' }
});

export const GUARD_REASONS = Object.freeze({
  ALLOWED: 'ALLOWED',
  BATCH_ID_REQUIRED: 'BATCH_ID_REQUIRED',
  LEDGER_UNREADABLE: 'LEDGER_UNREADABLE',
  QUOTA_UNKNOWN: 'QUOTA_UNKNOWN',
  QUOTA_UNVERIFIED: 'QUOTA_UNVERIFIED',
  WINDOW_RESET_MISMATCH: 'WINDOW_RESET_MISMATCH',
  QUOTA_RECONCILIATION_MISMATCH_UNACCOUNTED_USAGE: 'QUOTA_RECONCILIATION_MISMATCH_UNACCOUNTED_USAGE',
  QUOTA_RECONCILIATION_MISMATCH_LOCAL_EXCEEDS_OFFICIAL: 'QUOTA_RECONCILIATION_MISMATCH_LOCAL_EXCEEDS_OFFICIAL',
  BATCH_WINDOW_BLOCKED: 'BATCH_WINDOW_BLOCKED',
  CALL_CAP_REACHED: 'CALL_CAP_REACHED',
  WINDOW_RESERVE_PROTECTED: 'WINDOW_RESERVE_PROTECTED',
  RESERVE_PROTECTED: 'RESERVE_PROTECTED',
  RATE_LIMITED_429: 'RATE_LIMITED_429',
  INVALID_CALL_KIND: 'INVALID_CALL_KIND',
  QUOTA_PROBE_FAILED: 'QUOTA_PROBE_FAILED',
  // Wave 11B: cross-runtime central quota administration (fail closed).
  CENTRAL_QUOTA_UNCONFIGURED: CENTRAL_QUOTA_REASONS.UNCONFIGURED,
  CENTRAL_QUOTA_UNAVAILABLE: CENTRAL_QUOTA_REASONS.UNAVAILABLE,
  CENTRAL_QUOTA_LEDGER_INVALID: CENTRAL_QUOTA_REASONS.INVALID,
  CENTRAL_QUOTA_LEASE_HELD: CENTRAL_QUOTA_REASONS.LEASE_HELD,
  CENTRAL_QUOTA_LEASE_LOST: CENTRAL_QUOTA_REASONS.LEASE_LOST,
  CENTRAL_QUOTA_NOT_SYNCHRONIZED: CENTRAL_QUOTA_REASONS.NOT_SYNCHRONIZED,
  CENTRAL_BATCH_INTERRUPTED_CONSERVATIVE_STOP: CENTRAL_QUOTA_REASONS.INTERRUPTED
});

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** @param {Object} [env] @returns {string} */
export function getCallBudgetLedgerPath(env = process.env) {
  const configured = typeof env.EBAY_CALL_BUDGET_LEDGER_PATH === 'string' ? env.EBAY_CALL_BUDGET_LEDGER_PATH.trim() : '';
  return configured || path.join(REPO_ROOT, 'data', 'affiliate', 'ebay_call_budget_ledger.json');
}

/** @param {string|null|undefined} clientId @returns {string|null} */
export function clientIdFingerprint(clientId) {
  const value = String(clientId || '').trim();
  if (!value) return null;
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 16);
}

function emptyLedger() {
  return {
    schema_version: EBAY_CALL_BUDGET_LEDGER_SCHEMA_VERSION,
    updated_at: null,
    note: 'Durable cumulative eBay Browse API budget per quota window and batch. A restart with the same batch id cannot reset this counter. Calls are reserved before the HTTP request is made.',
    windows: {}
  };
}

/** @param {string} filePath @returns {{ledger: Object, error: string|null}} */
export function loadCallBudgetLedger(filePath = getCallBudgetLedgerPath()) {
  if (!filePath || !fs.existsSync(filePath)) return { ledger: emptyLedger(), error: null };
  try {
    const doc = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!doc || typeof doc !== 'object' || !doc.windows || typeof doc.windows !== 'object') {
      return { ledger: emptyLedger(), error: 'LEDGER_SCHEMA_INVALID' };
    }
    return { ledger: doc, error: null };
  } catch (error) {
    return { ledger: emptyLedger(), error: `LEDGER_UNREADABLE:${error?.message || error}` };
  }
}

function normaliseRate(rate, resource) {
  if (!rate || typeof rate !== 'object') return null;
  const limit = Number(rate.limit);
  const remaining = Number(rate.remaining);
  const count = rate.count == null || rate.count === '' ? null : Number(rate.count);
  if (!Number.isFinite(limit) || !Number.isFinite(remaining) || !rate.reset) return null;
  const resetMs = Date.parse(rate.reset);
  if (!Number.isFinite(resetMs)) return null;
  return {
    resource,
    limit,
    remaining,
    count: Number.isFinite(count) ? count : Math.max(0, limit - remaining),
    reset: new Date(resetMs).toISOString(),
    window_start_utc: new Date(resetMs - 24 * 3600 * 1000).toISOString(),
    time_window_seconds: Number(rate.time_window_seconds ?? rate.timeWindow ?? 86400) || 86400
  };
}

/**
 * Extracts the official Browse quota per resource from either the API client's
 * `getRateLimitQuota()` result or the phase102 snapshot shape.
 *
 * @param {Object} quotaDoc
 * @returns {{search: Object|null, bulk: Object|null, browse: Array<Object>}}
 */
export function normalizeOfficialQuota(quotaDoc) {
  if (!quotaDoc || typeof quotaDoc !== 'object') return { search: null, bulk: null, browse: [] };
  const browse = [];
  for (const row of (Array.isArray(quotaDoc.browse) ? quotaDoc.browse : [])) {
    const entry = normaliseRate(row, row?.resource);
    if (entry) browse.push(entry);
  }
  let search = normaliseRate(quotaDoc.search_quota, BROWSE_RESOURCE);
  let bulk = normaliseRate(quotaDoc.item_bulk_quota, BULK_RESOURCE);
  if (!search) search = browse.find(row => row.resource === BROWSE_RESOURCE) || null;
  if (!bulk) bulk = browse.find(row => row.resource === BULK_RESOURCE) || null;
  return { search, bulk, browse };
}

function freshWindowEntry(reset, windowStart) {
  return {
    window_reset_utc: reset,
    window_start_utc: windowStart,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    blocked: false,
    blocked_reason: null,
    blocked_at: null,
    official_quota: null,
    last_reconciliation: null,
    resources: {
      [BROWSE_RESOURCE]: { calls: 0, search_calls: 0, get_item_calls: 0 },
      [BULK_RESOURCE]: { calls: 0, get_items_calls: 0 }
    },
    calls_total: 0,
    batches: {}
  };
}

function freshBatchEntry({ batchId, workflow, agent, fingerprint, maxBatchBudget, batchMetadata }) {
  return {
    batch_id: batchId,
    workflow: workflow || null,
    agent: agent || null,
    client_id_fingerprint: fingerprint || null,
    metadata: batchMetadata || null,
    started_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    max_batch_budget: maxBatchBudget,
    calls_total: 0,
    search_calls: 0,
    get_item_calls: 0,
    get_items_calls: 0,
    resources: {
      [BROWSE_RESOURCE]: 0,
      [BULK_RESOURCE]: 0
    },
    blocked: false,
    block_reason: null,
    blocked_at: null,
    outcomes: { reserved: 0, http_2xx: 0, http_429: 0, http_4xx: 0, http_5xx: 0, errors: 0 }
  };
}

function pair(value) {
  return value && typeof value === 'object' ? value : null;
}

function outcomeShape(result) {
  return {
    allowed: result.allowed === true,
    reason: result.reason || (result.allowed ? GUARD_REASONS.ALLOWED : 'BLOCKED'),
    batch_id: result.batch_id || null,
    resource: result.resource || null,
    kind: result.kind || null,
    window_reset_utc: result.window_reset_utc || null,
    window_start_utc: result.window_start_utc || null,
    batch_calls: result.batch_calls ?? null,
    batch_limit: result.batch_limit ?? null,
    batch_remaining: result.batch_remaining ?? null,
    window_calls_for_resource: result.window_calls_for_resource ?? null,
    window_usable_for_resource: result.window_usable_for_resource ?? null,
    official_remaining: result.official_remaining ?? null,
    official_limit: result.official_limit ?? null,
    official_count: result.official_count ?? null,
    official_reset: result.official_reset || null,
    safety_reserve: result.safety_reserve ?? null,
    details: result.details || null,
    central: result.central || null
  };
}

export class EbayCallBudgetGuard {
  /**
   * @param {Object} [options]
   * @param {string} [options.ledgerPath]
   * @param {string|null} [options.batchId] Stable id for one logical batch. Restarts MUST reuse it.
   * @param {string|null} [options.clientId] EBAY_CLIENT_ID (only a hash is stored).
   * @param {string|null} [options.workflow]
   * @param {string|null} [options.agent]
   * @param {boolean} [options.isDailyRun]
   * @param {number} [options.dailyLimit]
   * @param {number} [options.safetyReserve]
   * @param {number} [options.maxBatchBudget]
   * @param {number} [options.reconciliationTolerance]
   * @param {number} [options.reconcileEveryCalls]
   * @param {Function|null} [options.quotaProvider] async () => official quota doc
   * @param {Function} [options.now]
   * @param {Object} [options.batchMetadata]
   */
  constructor(options = {}) {
    this.ledgerPath = options.ledgerPath || getCallBudgetLedgerPath();
    this.env = options.env || process.env;
    this.batchId = String(options.batchId ?? this.env.EBAY_CALL_BATCH_ID ?? '').trim()
      || (this.env.GITHUB_RUN_ID ? `gh-run-${this.env.GITHUB_RUN_ID}` : '');
    this.batchId = this.batchId || null;
    this.clientId = options.clientId ?? this.env.EBAY_CLIENT_ID ?? null;
    this.fingerprint = clientIdFingerprint(this.clientId);
    this.workflow = options.workflow ?? this.env.GITHUB_WORKFLOW ?? null;
    this.agent = options.agent ?? this.env.EBAY_CALL_AGENT ?? null;
    this.isDailyRun = options.isDailyRun === true;
    this.dailyLimit = Math.max(1, Number(options.dailyLimit) || EBAY_BROWSE_DAILY_LIMIT);
    this.safetyReserve = Math.max(0, Number.isFinite(Number(options.safetyReserve)) ? Number(options.safetyReserve) : EBAY_BROWSE_SAFETY_RESERVE);
    this.maxBatchBudget = Math.max(1, Math.min(
      EBAY_BROWSE_MAX_BATCH_BUDGET,
      Number.isFinite(Number(options.maxBatchBudget)) ? Number(options.maxBatchBudget) : EBAY_BROWSE_MAX_BATCH_BUDGET
    ));
    this.reconciliationTolerance = Math.max(0, Number.isFinite(Number(options.reconciliationTolerance))
      ? Number(options.reconciliationTolerance)
      : EBAY_QUOTA_RECONCILIATION_TOLERANCE);
    this.reconcileEveryCalls = Math.max(1, Number(options.reconcileEveryCalls) || 10);
    this.quotaProvider = typeof options.quotaProvider === 'function' ? options.quotaProvider : null;
    this.now = typeof options.now === 'function' ? options.now : (() => Date.now());
    this.batchMetadata = options.batchMetadata || null;
    // Wave 11B: cross-runtime central store (required for real live traffic).
    this.centralClient = options.centralClient && typeof options.centralClient === 'object' ? options.centralClient : null;
    this.centralRequired = options.centralRequired === true;
    this.centralSyncEveryCalls = Math.max(1, Number(options.centralSyncEveryCalls) || 10);
    this.centralLeaseTtlMs = Math.max(30000, Number(options.centralLeaseTtlMs) || 600000);
    this.centralOwnerId = String(options.centralOwnerId || '').trim()
      || `${os.hostname()}:${process.pid}:${this.batchId || 'unknown'}`;
    this._centralLease = null;
    this.lockPath = `${this.ledgerPath}.lock`;
    this.lockTimeoutMs = Math.max(500, Number(options.lockTimeoutMs) || 8000);
    // A broken ledger is never permission to spend.
    const probe = loadCallBudgetLedger(this.ledgerPath);
    this.initialLoadError = probe.error;
  }

  _isoNow() {
    return new Date(this.now()).toISOString();
  }

  async _acquireLock() {
    fs.mkdirSync(path.dirname(this.ledgerPath), { recursive: true });
    const deadline = Date.now() + this.lockTimeoutMs;
    for (;;) {
      try {
        const fd = fs.openSync(this.lockPath, 'wx');
        fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
        fs.closeSync(fd);
        return true;
      } catch (error) {
        if (error?.code !== 'EEXIST') throw error;
        try {
          const stat = fs.statSync(this.lockPath);
          if (Date.now() - stat.mtimeMs > 30000) {
            fs.rmSync(this.lockPath, { force: true });
            continue;
          }
        } catch { /* lock removed between stat and rm */ }
        if (Date.now() >= deadline) return false;
        await sleep(20);
      }
    }
  }

  _releaseLock() {
    try { fs.rmSync(this.lockPath, { force: true }); } catch { /* ignore */ }
  }

  async _mutate(mutator) {
    if (this.initialLoadError) {
      return outcomeShape({ allowed: false, reason: GUARD_REASONS.LEDGER_UNREADABLE, batch_id: this.batchId, details: { error: this.initialLoadError } });
    }
    const locked = await this._acquireLock();
    if (!locked) {
      return outcomeShape({ allowed: false, reason: GUARD_REASONS.LEDGER_UNREADABLE, batch_id: this.batchId, details: { error: 'LEDGER_LOCK_TIMEOUT' } });
    }
    try {
      const { ledger, error } = loadCallBudgetLedger(this.ledgerPath);
      if (error) {
        return outcomeShape({ allowed: false, reason: GUARD_REASONS.LEDGER_UNREADABLE, batch_id: this.batchId, details: { error } });
      }
      const { result, changed } = await mutator(ledger);
      if (changed) {
        ledger.updated_at = this._isoNow();
        const tmp = `${this.ledgerPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(ledger, null, 2) + '\n', 'utf8');
        fs.renameSync(tmp, this.ledgerPath);
      }
      return result;
    } finally {
      this._releaseLock();
    }
  }

  _windowFor(ledger, reset) {
    return ledger.windows[reset] || null;
  }

  _ensureBatch(windowEntry) {
    if (!this.batchId) return null;
    if (!windowEntry.batches[this.batchId]) {
      windowEntry.batches[this.batchId] = freshBatchEntry({
        batchId: this.batchId,
        workflow: this.workflow,
        agent: this.agent,
        fingerprint: this.fingerprint,
        maxBatchBudget: this.maxBatchBudget,
        batchMetadata: this.batchMetadata
      });
    }
    return windowEntry.batches[this.batchId];
  }

  _applyQuotaToWindow(windowEntry, official) {
    if (!official) return;
    windowEntry.official_quota = {
      measured_at: official.measured_at || this._isoNow(),
      resources: {
        ...(official.search ? { [BROWSE_RESOURCE]: { ...official.search } } : {}),
        ...(official.bulk ? { [BULK_RESOURCE]: { ...official.bulk } } : {})
      }
    };
  }

  _blockWindowAndBatch(windowEntry, batch, reason, details) {
    const at = this._isoNow();
    if (!windowEntry.blocked) {
      windowEntry.blocked = true;
      windowEntry.blocked_reason = reason;
      windowEntry.blocked_at = at;
      windowEntry.blocked_details = details || null;
    }
    if (batch && !batch.blocked) {
      batch.blocked = true;
      batch.block_reason = reason;
      batch.blocked_at = at;
    }
  }

  _reconcileInWindow(windowEntry, batch, official, trigger) {
    if (!official) {
      this._blockWindowAndBatch(windowEntry, batch, GUARD_REASONS.QUOTA_UNKNOWN, { trigger });
      return { ok: false, reason: GUARD_REASONS.QUOTA_UNKNOWN };
    }
    this._applyQuotaToWindow(windowEntry, { ...official, measured_at: this._isoNow() });
    if (official.search && official.bulk && official.search.reset !== official.bulk.reset) {
      this._blockWindowAndBatch(windowEntry, batch, GUARD_REASONS.WINDOW_RESET_MISMATCH, {
        trigger,
        search_reset: official.search.reset,
        bulk_reset: official.bulk.reset
      });
      return { ok: false, reason: GUARD_REASONS.WINDOW_RESET_MISMATCH };
    }
    const checks = [];
    for (const [resource, rate] of Object.entries({ [BROWSE_RESOURCE]: official.search, [BULK_RESOURCE]: official.bulk })) {
      if (!rate) continue;
      const localUsed = Number(windowEntry.resources?.[resource]?.calls || 0);
      const officialUsed = Math.max(0, Number(rate.count ?? (rate.limit - rate.remaining)) || 0);
      const difference = officialUsed - localUsed;
      const row = {
        resource,
        trigger,
        measured_at: this._isoNow(),
        official_used: officialUsed,
        official_remaining: rate.remaining,
        official_limit: rate.limit,
        local_ledger_used: localUsed,
        difference,
        tolerance: this.reconciliationTolerance,
        ok: Math.abs(difference) <= this.reconciliationTolerance
      };
      checks.push(row);
      if (difference > this.reconciliationTolerance) {
        const reason = GUARD_REASONS.QUOTA_RECONCILIATION_MISMATCH_UNACCOUNTED_USAGE;
        this._blockWindowAndBatch(windowEntry, batch, reason, row);
        windowEntry.last_reconciliation = row;
        return { ok: false, reason, details: row };
      }
      if (-difference > this.reconciliationTolerance) {
        const reason = GUARD_REASONS.QUOTA_RECONCILIATION_MISMATCH_LOCAL_EXCEEDS_OFFICIAL;
        this._blockWindowAndBatch(windowEntry, batch, reason, row);
        windowEntry.last_reconciliation = row;
        return { ok: false, reason, details: row };
      }
    }
    const last = checks.find(row => row.resource === BROWSE_RESOURCE) || checks[0] || null;
    if (last) windowEntry.last_reconciliation = last;
    return { ok: true, reason: GUARD_REASONS.ALLOWED, checks };
  }

  /**
   * Reconciles the official eBay quota with the durable ledger. Creates the
   * window entry on first use. Any unexplained deviation blocks the window and
   * the current batch conservatively.
   *
   * @param {Object} quotaDoc result of getRateLimitQuota() (or phase102 snapshot)
   * @param {Object} [meta]
   */
  centralActive() {
    return Boolean(this.centralClient || this.centralRequired);
  }

  async reconcileQuota(quotaDoc, meta = {}) {
    if (this.centralActive()) return this._reconcileQuotaCentral(quotaDoc, meta);
    return this._reconcileQuotaLocal(quotaDoc, meta);
  }

  async _reconcileQuotaLocal(quotaDoc, meta = {}) {
    const official = normalizeOfficialQuota(quotaDoc);
    return this._mutate(async ledger => {
      if (!this.batchId) {
        return { result: outcomeShape({ allowed: false, reason: GUARD_REASONS.BATCH_ID_REQUIRED }), changed: false };
      }
      if (!official.search) {
        return { result: outcomeShape({ allowed: false, reason: GUARD_REASONS.QUOTA_UNKNOWN, batch_id: this.batchId }), changed: false };
      }
      const reset = official.search.reset;
      if (official.search.window_start_utc !== official.bulk?.window_start_utc && official.bulk) {
        return { result: outcomeShape({ allowed: false, reason: GUARD_REASONS.WINDOW_RESET_MISMATCH, batch_id: this.batchId, window_reset_utc: reset, window_start_utc: official.search.window_start_utc }), changed: false };
      }
      const windowEntry = ledger.windows[reset] || freshWindowEntry(reset, official.search.window_start_utc);
      ledger.windows[reset] = windowEntry;
      const batch = this._ensureBatch(windowEntry);
      batch.updated_at = this._isoNow();
      const reconciled = this._reconcileInWindow(windowEntry, batch, official, meta.trigger || 'reconcile');
      const searchRate = official.search;
      return {
        result: outcomeShape({
          allowed: reconciled.ok && !windowEntry.blocked && !batch.blocked,
          reason: reconciled.reason,
          batch_id: this.batchId,
          resource: BROWSE_RESOURCE,
          window_reset_utc: reset,
          window_start_utc: windowEntry.window_start_utc,
          batch_calls: batch.calls_total,
          batch_limit: batch.max_batch_budget,
          batch_remaining: Math.max(0, batch.max_batch_budget - batch.calls_total),
          window_calls_for_resource: windowEntry.resources[BROWSE_RESOURCE].calls,
          window_usable_for_resource: Math.max(0, Math.min(this.dailyLimit, searchRate.limit) - this.safetyReserve - windowEntry.resources[BROWSE_RESOURCE].calls),
          official_remaining: searchRate.remaining,
          official_limit: searchRate.limit,
          official_count: searchRate.count,
          official_reset: reset,
          safety_reserve: this.safetyReserve,
          details: reconciled.details || null
        }),
        changed: true
      };
    });
  }

  /**
   * Wave 11B: central, cross-runtime reconciliation and batch/lease sync. The
   * central store is authoritative for the window block, lease, allocation and
   * cumulative batch ceiling; the local ledger mirrors it for per-call checks.
   */
  async _reconcileQuotaCentral(quotaDoc, meta = {}) {
    const official = normalizeOfficialQuota(quotaDoc);
    const base = {
      batch_id: this.batchId,
      window_reset_utc: official.search?.reset || null,
      window_start_utc: official.search?.window_start_utc || null,
      safety_reserve: this.safetyReserve
    };
    if (!this.batchId) return outcomeShape({ allowed: false, reason: GUARD_REASONS.BATCH_ID_REQUIRED });
    if (!official.search) return outcomeShape({ ...base, allowed: false, reason: GUARD_REASONS.QUOTA_UNKNOWN });
    if (official.bulk && official.search.window_start_utc !== official.bulk.window_start_utc) {
      return outcomeShape({ ...base, allowed: false, reason: GUARD_REASONS.WINDOW_RESET_MISMATCH });
    }
    if (!this.centralClient || typeof this.centralClient.sync !== 'function'
      || (typeof this.centralClient.isConfigured === 'function' && !this.centralClient.isConfigured())) {
      this._centralLease = null;
      return outcomeShape({
        ...base,
        allowed: false,
        reason: GUARD_REASONS.CENTRAL_QUOTA_UNCONFIGURED,
        details: { error: 'Central quota store is required for live eBay Browse calls.' }
      });
    }
    const reset = official.search.reset;
    const { ledger: currentLedger } = loadCallBudgetLedger(this.ledgerPath);
    const localBatch = currentLedger?.windows?.[reset]?.batches?.[this.batchId] || null;
    const localCounts = {
      calls_total: Number(localBatch?.calls_total || 0),
      search_calls: Number(localBatch?.search_calls || 0),
      get_item_calls: Number(localBatch?.get_item_calls || 0),
      get_items_calls: Number(localBatch?.get_items_calls || 0)
    };
    let central;
    try {
      central = await this.centralClient.sync({
        official,
        batchId: this.batchId,
        workflow: this.workflow,
        agent: this.agent,
        fingerprint: this.fingerprint,
        metadata: this.batchMetadata,
        maxBatchBudget: this.maxBatchBudget,
        dailyLimit: this.dailyLimit,
        safetyReserve: this.safetyReserve,
        tolerance: this.reconciliationTolerance,
        syncInterval: this.centralSyncEveryCalls,
        leaseTtlMs: this.centralLeaseTtlMs,
        ownerId: this.centralOwnerId,
        trigger: meta.trigger || 'reconcile',
        localBatch: localCounts
      });
    } catch (error) {
      central = { ok: false, allowed: false, reason: GUARD_REASONS.CENTRAL_QUOTA_UNAVAILABLE, error: String(error?.message || error) };
    }
    if (!central || central.ok === false) {
      this._centralLease = null;
      return outcomeShape({
        ...base,
        allowed: false,
        reason: central?.reason || GUARD_REASONS.CENTRAL_QUOTA_UNAVAILABLE,
        details: { central_unavailable: true, error: central?.error || null }
      });
    }
    let result = null;
    await this._mutate(async ledger => {
      const windowEntry = ledger.windows[reset] || freshWindowEntry(reset, official.search.window_start_utc);
      ledger.windows[reset] = windowEntry;
      windowEntry.updated_at = this._isoNow();
      const batch = this._ensureBatch(windowEntry);
      batch.updated_at = this._isoNow();
      this._applyQuotaToWindow(windowEntry, { ...official, measured_at: new Date(this.now()).toISOString() });
      const cb = central.batch || null;
      const cw = central.window || {};
      if (cb) {
        batch.central_max_batch_budget = Number(cb.max_batch_budget) || batch.central_max_batch_budget || batch.max_batch_budget;
        batch.central_granted_calls = Number.isFinite(Number(cb.granted_calls)) ? Number(cb.granted_calls) : (batch.central_granted_calls ?? null);
        batch.search_calls = Math.max(Number(batch.search_calls || 0), Number(cb.search_calls || 0));
        batch.get_item_calls = Math.max(Number(batch.get_item_calls || 0), Number(cb.get_item_calls || 0));
        batch.get_items_calls = Math.max(Number(batch.get_items_calls || 0), Number(cb.get_items_calls || 0));
        batch.calls_total = Math.max(Number(batch.calls_total || 0), Number(cb.calls_reported || 0), batch.search_calls + batch.get_item_calls + batch.get_items_calls);
        batch.resources = batch.resources || {};
        batch.resources[BROWSE_RESOURCE] = Number(batch.search_calls || 0) + Number(batch.get_item_calls || 0);
        batch.resources[BULK_RESOURCE] = Number(batch.get_items_calls || 0);
      }
      for (const [resource, info] of Object.entries(cw.resource_counts || {})) {
        if (!windowEntry.resources[resource]) windowEntry.resources[resource] = { calls: 0, search_calls: 0, get_item_calls: 0, get_items_calls: 0 };
        const target = windowEntry.resources[resource];
        target.calls = Math.max(Number(target.calls || 0), Number(info.calls || 0));
        if (info.search_calls != null) target.search_calls = Math.max(Number(target.search_calls || 0), Number(info.search_calls || 0));
        if (info.get_item_calls != null) target.get_item_calls = Math.max(Number(target.get_item_calls || 0), Number(info.get_item_calls || 0));
        if (info.get_items_calls != null) target.get_items_calls = Math.max(Number(target.get_items_calls || 0), Number(info.get_items_calls || 0));
      }
      windowEntry.calls_total = Math.max(Number(windowEntry.calls_total || 0), Number(cw.reported_total || 0));
      batch.central_synced_at = this._isoNow();
      batch.central_trigger = meta.trigger || null;

      const localPermanentBlock = (windowEntry.blocked && ['RATE_LIMITED_429', 'RESERVE_PROTECTED', 'LEDGER_UNREADABLE'].includes(windowEntry.blocked_reason))
        || (batch.blocked && ['RATE_LIMITED_429', 'RESERVE_PROTECTED', 'LEDGER_UNREADABLE'].includes(batch.block_reason));
      if (central.allowed === true) {
        if (!localPermanentBlock) {
          windowEntry.blocked = Boolean(cw.blocked);
          windowEntry.blocked_reason = cw.blocked_reason || null;
          windowEntry.blocked_at = windowEntry.blocked ? (windowEntry.blocked_at || this._isoNow()) : null;
          batch.blocked = Boolean(cb?.blocked);
          batch.block_reason = cb?.block_reason || null;
          batch.blocked_at = batch.blocked ? (batch.blocked_at || this._isoNow()) : null;
        }
        if (central.lease) {
          batch.central_lease_id = central.lease.lease_id || null;
          batch.central_owner_id = central.lease.owner_id || null;
          batch.central_lease_expires_at = central.lease.expires_at || null;
        }
      } else if (central.window_blocked === true || /RECONCILIATION/.test(central.reason || '')) {
        const at = this._isoNow();
        windowEntry.blocked = true;
        windowEntry.blocked_reason = central.reason;
        windowEntry.blocked_at = at;
        windowEntry.blocked_details = central.details || null;
        batch.blocked = true;
        batch.block_reason = central.reason;
        batch.blocked_at = at;
      } else if (central.batch_blocked === true) {
        batch.blocked = true;
        batch.block_reason = central.reason;
        batch.blocked_at = this._isoNow();
      }
      const grant = central.allowed === true
        ? (Number.isFinite(Number(batch.central_granted_calls)) ? Number(batch.central_granted_calls) : Number(batch.max_batch_budget || this.maxBatchBudget))
        : (Number.isFinite(Number(cb?.granted_calls)) ? Number(cb.granted_calls) : 0);
      const effectiveBatchLimit = Math.max(0, Math.min(Number(batch.max_batch_budget || this.maxBatchBudget), grant));
      const batchCalls = Number(batch.calls_total || 0);
      const windowCap = Number.isFinite(Number(cw.window_cap))
        ? Number(cw.window_cap)
        : Math.max(0, Math.min(this.dailyLimit, Number(official.search.limit) || this.dailyLimit) - this.safetyReserve);
      const reportedTotal = Number(cw.reported_total || 0);
      const blockedNow = central.allowed !== true || localPermanentBlock || Boolean(windowEntry.blocked || batch.blocked);
      const reason = central.allowed !== true
        ? central.reason
        : (blockedNow ? (batch.block_reason || windowEntry.blocked_reason || GUARD_REASONS.BATCH_WINDOW_BLOCKED) : GUARD_REASONS.ALLOWED);
      result = outcomeShape({
        ...base,
        allowed: !blockedNow,
        reason,
        resource: BROWSE_RESOURCE,
        batch_calls: batchCalls,
        batch_limit: effectiveBatchLimit,
        batch_remaining: Math.max(0, effectiveBatchLimit - batchCalls),
        window_calls_for_resource: Number(windowEntry.resources?.[BROWSE_RESOURCE]?.calls || 0),
        window_usable_for_resource: Math.max(0, windowCap - reportedTotal),
        official_remaining: official.search.remaining,
        official_limit: official.search.limit,
        official_count: official.search.count,
        official_reset: reset,
        details: central.details || null,
        central: {
          allowed: central.allowed === true,
          reason: central.reason || null,
          granted_calls: grant,
          calls_reported: Number(cb?.calls_reported || 0),
          window_cap: windowCap,
          allocated_total: Number(cw.allocated_total || 0),
          reported_total: reportedTotal,
          expected_upper_total: Number.isFinite(Number(cw.expected_upper_total)) ? Number(cw.expected_upper_total) : null,
          window_blocked: central.window_blocked === true || Boolean(windowEntry.blocked),
          batch_blocked: central.batch_blocked === true || Boolean(batch.blocked),
          lease_id: central.lease?.lease_id || null,
          lease_expires_at: central.lease?.expires_at || null,
          reconciliation: central.reconciliation || null
        }
      });
      return { result, changed: true };
    });
    if (result?.allowed === true && central.lease) {
      this._centralLease = {
        reset,
        leaseId: central.lease.lease_id,
        ownerId: central.lease.owner_id,
        batchId: this.batchId,
        expiresAt: central.lease.expires_at
      };
    } else if (central && central.allowed === false
      && [CENTRAL_QUOTA_REASONS.CALL_CAP_REACHED, CENTRAL_QUOTA_REASONS.RESERVE_PROTECTED, CENTRAL_QUOTA_REASONS.WINDOW_RESERVE_PROTECTED].includes(central.reason)
      && this._centralLease && this._centralLease.reset === reset && this._centralLease.batchId === this.batchId) {
      // Spending is denied but this process still owns the lease. Keep the
      // handle so finishCentralLease() can release the batch cleanly.
    } else {
      this._centralLease = null;
    }
    return result;
  }

  async _centralRenewProgress() {
    if (!this.centralClient || !this._centralLease) {
      return { ok: false, allowed: false, reason: GUARD_REASONS.CENTRAL_QUOTA_NOT_SYNCHRONIZED };
    }
    const lease = this._centralLease;
    const { ledger } = loadCallBudgetLedger(this.ledgerPath);
    const batch = ledger?.windows?.[lease.reset]?.batches?.[lease.batchId] || null;
    const localBatch = {
      calls_total: Number(batch?.calls_total || 0),
      search_calls: Number(batch?.search_calls || 0),
      get_item_calls: Number(batch?.get_item_calls || 0),
      get_items_calls: Number(batch?.get_items_calls || 0)
    };
    let res;
    try {
      res = await this.centralClient.report({
        reset: lease.reset,
        batchId: lease.batchId,
        ownerId: lease.ownerId,
        leaseId: lease.leaseId,
        leaseTtlMs: this.centralLeaseTtlMs,
        localBatch,
        dailyLimit: this.dailyLimit,
        safetyReserve: this.safetyReserve,
        syncInterval: this.centralSyncEveryCalls
      });
    } catch (error) {
      res = { ok: false, allowed: false, reason: GUARD_REASONS.CENTRAL_QUOTA_UNAVAILABLE, error: String(error?.message || error) };
    }
    if (!res?.ok || res.allowed !== true) {
      const outcome = res || { ok: false, allowed: false, reason: GUARD_REASONS.CENTRAL_QUOTA_UNAVAILABLE };
      if (outcome.ok === false || outcome.window_blocked === true || outcome.batch_blocked === true || outcome.reason === GUARD_REASONS.CENTRAL_QUOTA_LEASE_LOST) {
        await this._blockLocalFromCentral(outcome, lease.reset);
      }
      this._centralLease = null;
      return outcome;
    }
    if (res.lease?.expires_at) this._centralLease.expiresAt = res.lease.expires_at;
    await this._mutate(async ledger2 => {
      const b = ledger2.windows?.[lease.reset]?.batches?.[lease.batchId];
      if (!b) return { result: null, changed: false };
      b.central_last_reported_at = this._isoNow();
      if (Number.isFinite(Number(res.batch?.granted_calls))) b.central_granted_calls = Number(res.batch.granted_calls);
      b.central_lease_expires_at = res.lease?.expires_at || b.central_lease_expires_at || null;
      return { result: null, changed: true };
    });
    return res;
  }

  async _blockLocalFromCentral(central, reset = null) {
    if (!central) return;
    await this._mutate(async ledger => {
      const windows = reset && ledger.windows?.[reset] ? [ledger.windows[reset]] : Object.values(ledger.windows || {});
      const windowEntry = windows.sort((a, b) => Date.parse(b.window_reset_utc || 0) - Date.parse(a.window_reset_utc || 0))[0];
      if (!windowEntry) return { result: null, changed: false };
      const batch = this.batchId ? this._ensureBatch(windowEntry) : null;
      const at = this._isoNow();
      if (central.window_blocked === true) {
        if (!windowEntry.blocked) {
          windowEntry.blocked = true;
          windowEntry.blocked_reason = central.reason || GUARD_REASONS.BATCH_WINDOW_BLOCKED;
          windowEntry.blocked_at = at;
          windowEntry.blocked_details = central.details || null;
        }
        if (batch && !batch.blocked) {
          batch.blocked = true;
          batch.block_reason = central.reason || GUARD_REASONS.BATCH_WINDOW_BLOCKED;
          batch.blocked_at = at;
        }
      } else if (central.batch_blocked === true || central.reason === GUARD_REASONS.CENTRAL_BATCH_INTERRUPTED_CONSERVATIVE_STOP) {
        if (batch && !batch.blocked) {
          batch.blocked = true;
          batch.block_reason = central.reason || GUARD_REASONS.CENTRAL_BATCH_INTERRUPTED_CONSERVATIVE_STOP;
          batch.blocked_at = at;
        }
      } else if (central.ok === false) {
        if (batch && !batch.blocked) {
          batch.blocked = true;
          batch.block_reason = central.reason || GUARD_REASONS.CENTRAL_QUOTA_UNAVAILABLE;
          batch.blocked_at = at;
        }
      }
      return { result: null, changed: true };
    });
  }

  /** Releases the central lease and frees the unused ceiling after a clean run. */
  async finishCentralLease() {
    if (!this.centralClient || !this._centralLease) return null;
    const lease = this._centralLease;
    const { ledger } = loadCallBudgetLedger(this.ledgerPath);
    const batch = ledger?.windows?.[lease.reset]?.batches?.[lease.batchId] || null;
    const localBatch = {
      calls_total: Number(batch?.calls_total || 0),
      search_calls: Number(batch?.search_calls || 0),
      get_item_calls: Number(batch?.get_item_calls || 0),
      get_items_calls: Number(batch?.get_items_calls || 0)
    };
    let res;
    try {
      res = await this.centralClient.finish({
        reset: lease.reset,
        batchId: lease.batchId,
        ownerId: lease.ownerId,
        leaseId: lease.leaseId,
        localBatch,
        dailyLimit: this.dailyLimit,
        safetyReserve: this.safetyReserve
      });
    } catch (error) {
      res = { ok: false, allowed: false, reason: GUARD_REASONS.CENTRAL_QUOTA_UNAVAILABLE, error: String(error?.message || error) };
    }
    this._centralLease = null;
    if (res?.ok && res.allowed !== false) {
      await this._mutate(async ledger2 => {
        const b = ledger2.windows?.[lease.reset]?.batches?.[lease.batchId];
        if (!b) return { result: null, changed: false };
        b.central_released_at = this._isoNow();
        b.central_release_reason = res.reason || GUARD_REASONS.ALLOWED;
        b.central_lease_id = null;
        b.central_synced_at = b.central_synced_at || this._isoNow();
        return { result: null, changed: true };
      });
    }
    return res;
  }

  async _needsQuotaProbe() {
    const { ledger, error } = loadCallBudgetLedger(this.ledgerPath);
    if (error) return false;
    const windows = Object.values(ledger.windows || {});
    if (windows.length === 0) return true;
    // Probe when the latest window has no official snapshot yet, or when the
    // persisted call count reaches the next reconciliation interval.
    const latest = windows.sort((a, b) => Date.parse(b.updated_at || 0) - Date.parse(a.updated_at || 0))[0];
    if (!latest?.official_quota) return true;
    const callsTotal = Number(latest.calls_total || 0);
    if (callsTotal === 0) return true;
    if (callsTotal % this.reconcileEveryCalls === 0) return true;
    const measured = Date.parse(latest.official_quota.measured_at || 0);
    return !Number.isFinite(measured) || (this.now() - measured) > 60000;
  }

  async _probeOfficialQuota(trigger) {
    if (!this.quotaProvider) return null;
    let quota;
    try {
      quota = await this.quotaProvider();
    } catch (error) {
      await this._mutate(async ledger => {
        const windows = Object.values(ledger.windows || {});
        const latest = windows.sort((a, b) => Date.parse(b.updated_at || 0) - Date.parse(a.updated_at || 0))[0];
        if (!latest || !this.batchId) return { result: null, changed: false };
        const batch = this._ensureBatch(latest);
        this._blockWindowAndBatch(latest, batch, GUARD_REASONS.QUOTA_PROBE_FAILED, { trigger, error: String(error?.message || error) });
        batch.updated_at = this._isoNow();
        return { result: null, changed: true };
      });
      return null;
    }
    return this.reconcileQuota(quota, { trigger });
  }

  /**
   * Central pre-call check and durable reservation. Must be awaited before
   * every Browse HTTP request, including retries.
   *
   * @param {{kind?: string, marketplace?: string|null, query?: string|null}} [meta]
   * @returns {Promise<Object>} decision; only `allowed === true` permits the call.
   */
  async beforeBrowseCall(meta = {}) {
    const kind = String(meta.kind || '').trim();
    const spec = CALL_KINDS[kind];
    if (!spec) {
      return outcomeShape({ allowed: false, reason: GUARD_REASONS.INVALID_CALL_KIND, kind, batch_id: this.batchId });
    }
    if (!this.batchId) {
      return outcomeShape({ allowed: false, reason: GUARD_REASONS.BATCH_ID_REQUIRED, kind, resource: spec.resource });
    }
    if (this.centralActive()) {
      if (!this.centralClient || (typeof this.centralClient.isConfigured === 'function' && !this.centralClient.isConfigured())) {
        return outcomeShape({ allowed: false, reason: GUARD_REASONS.CENTRAL_QUOTA_UNCONFIGURED, kind, resource: spec.resource, batch_id: this.batchId });
      }
      const lease = this._centralLease;
      const needsLease = !lease || lease.batchId !== this.batchId;
      const leaseNearExpiry = Boolean(lease && Date.parse(lease.expiresAt || 0) - this.now() < 30000);
      if (needsLease || leaseNearExpiry) {
        if (this.quotaProvider) {
          const probe = await this._probeOfficialQuota(needsLease ? 'central_lease_required' : 'central_lease_renew');
          if (!probe || probe.allowed !== true) {
            return { ...(probe || outcomeShape({ allowed: false, reason: GUARD_REASONS.CENTRAL_QUOTA_UNAVAILABLE, batch_id: this.batchId })), kind, resource: spec.resource };
          }
        } else if (leaseNearExpiry) {
          const renewed = await this._centralRenewProgress();
          if (!renewed?.allowed) {
            return outcomeShape({ allowed: false, reason: renewed?.reason || GUARD_REASONS.CENTRAL_QUOTA_LEASE_LOST, kind, resource: spec.resource, batch_id: this.batchId, details: renewed?.details || null });
          }
        } else {
          return outcomeShape({ allowed: false, reason: GUARD_REASONS.CENTRAL_QUOTA_NOT_SYNCHRONIZED, kind, resource: spec.resource, batch_id: this.batchId });
        }
      }
    }
    if (this.quotaProvider && await this._needsQuotaProbe()) {
      const probe = await this._probeOfficialQuota('pre_call');
      if (probe && probe.allowed === false && probe.details) {
        // Reconciliation and central-store failures block immediately. Every
        // CENTRAL_* denial must propagate before a local reservation is made,
        // so a GitHub outage can never fall back to stale local state.
        if (/RECONCILIATION|QUOTA_UNKNOWN|WINDOW_RESET|LEDGER|QUOTA_PROBE|CENTRAL_/.test(probe.reason || '')) {
          return { ...probe, kind, resource: spec.resource };
        }
      }
    }
    return this._mutate(async ledger => {
      const windowEntries = Object.values(ledger.windows || {});
      if (windowEntries.length === 0) {
        const result = outcomeShape({ allowed: false, reason: GUARD_REASONS.QUOTA_UNVERIFIED, kind, resource: spec.resource, batch_id: this.batchId });
        return { result, changed: false };
      }
      const windowEntry = windowEntries.sort((a, b) => Date.parse(b.window_reset_utc || 0) - Date.parse(a.window_reset_utc || 0))[0];
      const batch = this._ensureBatch(windowEntry);
      const rate = windowEntry.official_quota?.resources?.[spec.resource] || null;
      const base = {
        batch_id: this.batchId,
        kind,
        resource: spec.resource,
        window_reset_utc: windowEntry.window_reset_utc,
        window_start_utc: windowEntry.window_start_utc,
        safety_reserve: this.safetyReserve
      };
      if (windowEntry.blocked || batch.blocked) {
        return {
          result: outcomeShape({
            ...base,
            allowed: false,
            reason: GUARD_REASONS.BATCH_WINDOW_BLOCKED,
            details: {
              window_block_reason: windowEntry.blocked_reason,
              batch_block_reason: batch.block_reason,
              window_blocked_details: windowEntry.blocked_details || null
            },
            batch_calls: batch.calls_total,
            batch_limit: batch.max_batch_budget,
            batch_remaining: Math.max(0, batch.max_batch_budget - batch.calls_total),
            official_remaining: rate?.remaining ?? null,
            official_limit: rate?.limit ?? null,
            official_count: rate?.count ?? null,
            official_reset: windowEntry.window_reset_utc
          }),
          changed: false
        };
      }
      if (!rate) {
        return {
          result: outcomeShape({ ...base, allowed: false, reason: GUARD_REASONS.QUOTA_UNVERIFIED, details: { error: 'No official quota snapshot for this resource.' } }),
          changed: false
        };
      }
      const resourceCalls = Number(windowEntry.resources?.[spec.resource]?.calls || 0);
      const batchCalls = Number(batch.calls_total || 0);
      const limit = Math.min(this.dailyLimit, Number(rate.limit) || this.dailyLimit);
      const windowCap = Math.max(0, limit - this.safetyReserve);
      const common = {
        ...base,
        batch_calls: batchCalls,
        batch_limit: batch.max_batch_budget,
        batch_remaining: Math.max(0, batch.max_batch_budget - batchCalls),
        window_calls_for_resource: resourceCalls,
        window_usable_for_resource: Math.max(0, windowCap - resourceCalls),
        official_remaining: rate.remaining,
        official_limit: rate.limit,
        official_count: rate.count,
        official_reset: windowEntry.window_reset_utc
      };
      if (batchCalls + 1 > batch.max_batch_budget) {
        return { result: outcomeShape({ ...common, allowed: false, reason: GUARD_REASONS.CALL_CAP_REACHED }), changed: false };
      }
      const centralGrant = Number.isFinite(Number(batch.central_granted_calls)) ? Number(batch.central_granted_calls) : null;
      if (centralGrant !== null && batchCalls + 1 > centralGrant) {
        return {
          result: outcomeShape({
            ...common,
            allowed: false,
            reason: GUARD_REASONS.CALL_CAP_REACHED,
            details: { central_granted_calls: centralGrant, central_lease_required: true }
          }),
          changed: false
        };
      }
      if (resourceCalls + 1 > windowCap) {
        return { result: outcomeShape({ ...common, allowed: false, reason: GUARD_REASONS.WINDOW_RESERVE_PROTECTED }), changed: false };
      }
      if (Number(rate.remaining) - 1 < this.safetyReserve) {
        return { result: outcomeShape({ ...common, allowed: false, reason: GUARD_REASONS.RESERVE_PROTECTED }), changed: false };
      }

      // Reserve the call durably before the request leaves the process.
      const nowIso = this._isoNow();
      const res = windowEntry.resources[spec.resource];
      res.calls += 1;
      res[spec.column] = (Number(res[spec.column]) || 0) + 1;
      windowEntry.calls_total += 1;
      windowEntry.updated_at = nowIso;
      batch.calls_total += 1;
      batch[spec.column] = (Number(batch[spec.column]) || 0) + 1;
      batch.resources[spec.resource] = (Number(batch.resources[spec.resource]) || 0) + 1;
      batch.outcomes.reserved += 1;
      batch.updated_at = nowIso;
      return {
        result: outcomeShape({
          ...common,
          allowed: true,
          reason: GUARD_REASONS.ALLOWED,
          batch_calls: batch.calls_total,
          batch_remaining: Math.max(0, batch.max_batch_budget - batch.calls_total),
          window_calls_for_resource: res.calls,
          window_usable_for_resource: Math.max(0, windowCap - res.calls),
          official_remaining: Math.max(0, Number(rate.remaining) - 1),
          call_sequence: batch.calls_total
        }),
        changed: true
      };
    });
  }

  /**
   * Records the HTTP outcome of a reserved call. Never reserves another call.
   *
   * @param {{kind?: string, http_status?: number|null, rate_limit?: Object|null, error?: string|null}} meta
   */
  async afterBrowseCall(meta = {}) {
    const kind = String(meta.kind || '').trim();
    const spec = CALL_KINDS[kind];
    if (!spec || !this.batchId) return null;
    const status = Number(meta.http_status) || null;
    const localOutcome = await this._mutate(async ledger => {
      const windows = Object.values(ledger.windows || {});
      if (windows.length === 0) return { result: null, changed: false };
      const windowEntry = windows.sort((a, b) => Date.parse(b.window_reset_utc || 0) - Date.parse(a.window_reset_utc || 0))[0];
      const batch = this._ensureBatch(windowEntry);
      const nowIso = this._isoNow();
      batch.updated_at = nowIso;
      let reason = null;
      if (status === 429) {
        batch.outcomes.http_429 += 1;
        reason = GUARD_REASONS.RATE_LIMITED_429;
      } else if (status >= 200 && status < 300) batch.outcomes.http_2xx += 1;
      else if (status >= 400 && status < 500) batch.outcomes.http_4xx += 1;
      else if (status >= 500) batch.outcomes.http_5xx += 1;
      if (meta.error) batch.outcomes.errors += 1;
      // If a response reports a remaining count below the reserve, stop
      // conservatively for the rest of this window.
      const headerRemaining = meta.rate_limit?.remaining != null && meta.rate_limit.remaining !== ''
        ? Number(meta.rate_limit.remaining)
        : null;
      if (Number.isFinite(headerRemaining) && headerRemaining < this.safetyReserve && !windowEntry.blocked) {
        reason = GUARD_REASONS.RESERVE_PROTECTED;
      }
      if (reason) {
        this._blockWindowAndBatch(windowEntry, batch, reason, {
          kind,
          http_status: status,
          rate_limit: meta.rate_limit || null,
          header_remaining: Number.isFinite(headerRemaining) ? headerRemaining : null
        });
        return { result: { blocked: true, reason, batch_id: this.batchId }, changed: true };
      }
      return { result: { blocked: false, batch_id: this.batchId }, changed: true };
    });
    if (this.centralActive() && this.centralClient && this._centralLease) {
      const { ledger } = loadCallBudgetLedger(this.ledgerPath);
      const batch = ledger?.windows?.[this._centralLease.reset]?.batches?.[this._centralLease.batchId];
      const callsTotal = Number(batch?.calls_total || 0);
      if (callsTotal > 0 && callsTotal % this.centralSyncEveryCalls === 0) {
        await this._centralRenewProgress();
      }
    }
    return localOutcome;
  }

  /** Marks the current batch (and optionally the window) blocked by an external stop reason. */
  async block(reason, details = null, { blockWindow = false } = {}) {
    if (!this.batchId) return null;
    return this._mutate(async ledger => {
      const windows = Object.values(ledger.windows || {});
      if (windows.length === 0) return { result: null, changed: false };
      const windowEntry = windows.sort((a, b) => Date.parse(b.window_reset_utc || 0) - Date.parse(a.window_reset_utc || 0))[0];
      const batch = this._ensureBatch(windowEntry);
      const nowIso = this._isoNow();
      if (!batch.blocked) {
        batch.blocked = true;
        batch.block_reason = reason;
        batch.blocked_at = nowIso;
        batch.blocked_details = details || null;
        batch.updated_at = nowIso;
      }
      if (blockWindow) this._blockWindowAndBatch(windowEntry, batch, reason, details);
      return { result: { blocked: true, reason, batch_id: this.batchId }, changed: true };
    });
  }

  /** Read-only status snapshot for reports and preflight. */
  async getSnapshot() {
    const { ledger, error } = loadCallBudgetLedger(this.ledgerPath);
    const windows = Object.values(ledger.windows || {});
    const windowEntry = windows.sort((a, b) => Date.parse(b.window_reset_utc || 0) - Date.parse(a.window_reset_utc || 0))[0] || null;
    const batch = windowEntry && this.batchId ? windowEntry.batches?.[this.batchId] || null : null;
    const resources = {};
    for (const [resource, row] of Object.entries(windowEntry?.resources || {})) {
      const rate = windowEntry.official_quota?.resources?.[resource] || null;
      const limit = rate ? Math.min(this.dailyLimit, Number(rate.limit) || this.dailyLimit) : this.dailyLimit;
      resources[resource] = {
        calls: Number(row.calls || 0),
        local_usable_after_reserve: Math.max(0, limit - this.safetyReserve - Number(row.calls || 0)),
        official_limit: rate?.limit ?? null,
        official_remaining: rate?.remaining ?? null,
        official_count: rate?.count ?? null
      };
    }
    const batchRemaining = batch ? Math.max(0, Number(batch.max_batch_budget || this.maxBatchBudget) - Number(batch.calls_total || 0)) : this.maxBatchBudget;
    const windowUsable = Object.values(resources).length > 0
      ? Math.min(...Object.values(resources).map(row => row.local_usable_after_reserve))
      : 0;
    return {
      schema_version: EBAY_CALL_BUDGET_LEDGER_SCHEMA_VERSION,
      ledger_path: this.ledgerPath,
      ledger_error: error || null,
      batch_id: this.batchId,
      workflow: this.workflow,
      agent: this.agent,
      client_id_fingerprint: this.fingerprint,
      window_reset_utc: windowEntry?.window_reset_utc || null,
      window_start_utc: windowEntry?.window_start_utc || null,
      batch: batch ? {
        calls_total: batch.calls_total,
        search_calls: batch.search_calls,
        get_item_calls: batch.get_item_calls,
        get_items_calls: batch.get_items_calls,
        max_batch_budget: batch.max_batch_budget,
        remaining: batchRemaining,
        blocked: batch.blocked,
        block_reason: batch.block_reason,
        outcomes: batch.outcomes
      } : null,
      window: windowEntry ? {
        calls_total: windowEntry.calls_total,
        blocked: windowEntry.blocked,
        blocked_reason: windowEntry.blocked_reason,
        resources,
        batches: Object.values(windowEntry.batches || {}).map(row => ({
          batch_id: row.batch_id,
          workflow: row.workflow,
          agent: row.agent,
          client_id_fingerprint: row.client_id_fingerprint,
          calls_total: row.calls_total,
          max_batch_budget: row.max_batch_budget,
          blocked: row.blocked,
          block_reason: row.block_reason,
          updated_at: row.updated_at
        })),
        last_reconciliation: windowEntry.last_reconciliation
      } : null,
      official_quota: windowEntry?.official_quota || null,
      remaining_batch_budget: batchRemaining,
      remaining_window_budget: windowUsable,
      usable_calls_now: windowEntry?.blocked || batch?.blocked ? 0 : Math.min(batchRemaining, windowUsable),
      blocked: Boolean(windowEntry?.blocked || batch?.blocked),
      block_reason: batch?.block_reason || windowEntry?.blocked_reason || null,
      central_required: this.centralRequired,
      central_configured: Boolean(this.centralClient && (typeof this.centralClient.isConfigured !== 'function' || this.centralClient.isConfigured())),
      central_lease: this._centralLease ? { ...this._centralLease } : null,
      central: batch && (batch.central_granted_calls != null || batch.central_synced_at) ? {
        granted_calls: batch.central_granted_calls ?? null,
        max_batch_budget: batch.central_max_batch_budget ?? null,
        sync_trigger: batch.central_trigger ?? null,
        synced_at: batch.central_synced_at ?? null,
        lease_id: batch.central_lease_id ?? null,
        lease_expires_at: batch.central_lease_expires_at ?? null,
        released_at: batch.central_released_at ?? null,
        release_reason: batch.central_release_reason ?? null
      } : null
    };
  }
}

/**
 * Coordination for supplementary Wave acquisition batches: a Wave batch may
 * only spend live calls in a window where the daily commercial run has already
 * completed successfully. This prevents an extra batch from bypassing the
 * daily-run guard or racing the daily run for the same quota window.
 *
 * @param {{dailyLedger: Object, windowStartUtc: string}} params
 * @returns {{allowed: boolean, reason: string, daily_run: Object|null, failures: Object}}
 */
export function evaluateSupplementaryBatchCoordination({ dailyLedger, windowStartUtc }) {
  const window = String(windowStartUtc || '');
  const failures = evaluateWindowCommercialFailures(dailyLedger, window);
  const outcome = findDailyRunOutcome(dailyLedger, window);
  const dailyRun = outcome ? {
    run_id: outcome.run_id ?? null,
    outcome: outcome.outcome,
    recorded_at: outcome.recorded_at || null,
    live_api_calls: outcome.live_api_calls ?? null
  } : null;
  if (!window) return { allowed: false, reason: 'WINDOW_START_UNKNOWN', daily_run: dailyRun, failures };
  if (failures.classification !== 'NONE') {
    return { allowed: false, reason: `DAILY_RUN_FAILED_IN_WINDOW:${failures.classification}`, daily_run: dailyRun, failures };
  }
  if (!outcome) return { allowed: false, reason: 'DAILY_RUN_NOT_COMPLETED_IN_WINDOW', daily_run: null, failures };
  if (!COMPLETED_COMMERCIAL_OUTCOMES.includes(outcome.outcome)) {
    return { allowed: false, reason: `DAILY_RUN_NOT_COMPLETED:${outcome.outcome}`, daily_run: dailyRun, failures };
  }
  return { allowed: true, reason: 'DAILY_RUN_COMPLETED_IN_WINDOW', daily_run: dailyRun, failures };
}
