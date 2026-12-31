/**
 * src/affiliate/CentralQuotaLedger.js
 *
 * Wave 11B — cross-runtime, durable eBay Browse quota administration.
 *
 * Why this exists:
 *  - A local ledger file only coordinates processes that share that file. A
 *    GitHub Actions runner, a Render process and a hand-run script each have
 *    their own copy. GitHub's concurrency group only serialises workflows in
 *    this repository; it cannot stop another runtime from spending the same
 *    shared eBay credentials.
 *  - Every live Browse call must therefore be guarded by one central state:
 *    an exclusive lease per quota window plus cumulative window and batch
 *    accounting, independent of any local checkout.
 *
 * Design:
 *  - The central state is a small JSON document stored on a dedicated branch
 *    of the repository (`quota-state`) and updated with GitHub's Contents API
 *    using the file SHA as an atomic compare-and-swap (optimistic locking).
 *    No other runtime can silently diverge from it.
 *  - The guard reserves a whole batch ceiling (max 1,400 calls) in the central
 *    window before the first call. The window ceiling is 5,000 minus the
 *    400-call reserve. Actual usage is reported periodically (before every
 *    official reconciliation and at clean finish); a crashed batch keeps its
 *    reservation and cannot resume in the same window, so a restart can never
 *    reset the cumulative 1,400 batch ceiling.
 *  - Reconciliation is against the official eBay count. Any unexplained
 *    consumption above the reconciliation tolerance blocks the window
 *    centrally, so every runtime sees the block at its next call.
 *  - Missing token, unknown quota, a corrupt state or a failed GitHub API call
 *    always fails closed (no calls).
 */

import crypto from 'node:crypto';

export const CENTRAL_QUOTA_SCHEMA_VERSION = 'wave11b-central-quota-ledger-v1';
export const CENTRAL_QUOTA_DEFAULT_REPO = 'gel2701/stihl-decoder';
export const CENTRAL_QUOTA_DEFAULT_BRANCH = 'quota-state';
export const CENTRAL_QUOTA_DEFAULT_PATH = 'central_ebay_quota_ledger.json';
export const CENTRAL_QUOTA_DEFAULT_API_BASE = 'https://api.github.com';

export const BROWSE_RESOURCE = 'buy.browse';
export const BULK_RESOURCE = 'buy.browse.item.bulk';

export const CENTRAL_QUOTA_REASONS = Object.freeze({
  ALLOWED: 'ALLOWED',
  RELEASED: 'RELEASED',
  UNCONFIGURED: 'CENTRAL_QUOTA_UNCONFIGURED',
  UNAVAILABLE: 'CENTRAL_QUOTA_UNAVAILABLE',
  INVALID: 'CENTRAL_QUOTA_LEDGER_INVALID',
  LEASE_HELD: 'CENTRAL_QUOTA_LEASE_HELD',
  LEASE_LOST: 'CENTRAL_QUOTA_LEASE_LOST',
  NOT_SYNCHRONIZED: 'CENTRAL_QUOTA_NOT_SYNCHRONIZED',
  INTERRUPTED: 'CENTRAL_BATCH_INTERRUPTED_CONSERVATIVE_STOP',
  WINDOW_UNKNOWN: 'CENTRAL_QUOTA_WINDOW_UNKNOWN',
  BATCH_WINDOW_BLOCKED: 'BATCH_WINDOW_BLOCKED',
  QUOTA_UNKNOWN: 'QUOTA_UNKNOWN',
  WINDOW_RESET_MISMATCH: 'WINDOW_RESET_MISMATCH',
  QUOTA_RECONCILIATION_MISMATCH_UNACCOUNTED_USAGE: 'QUOTA_RECONCILIATION_MISMATCH_UNACCOUNTED_USAGE',
  QUOTA_RECONCILIATION_MISMATCH_LOCAL_EXCEEDS_OFFICIAL: 'QUOTA_RECONCILIATION_MISMATCH_LOCAL_EXCEEDS_OFFICIAL',
  CALL_CAP_REACHED: 'CALL_CAP_REACHED',
  WINDOW_RESERVE_PROTECTED: 'WINDOW_RESERVE_PROTECTED',
  RESERVE_PROTECTED: 'RESERVE_PROTECTED'
});

const MAX_BATCH_BUDGET_HARD = 1400;
const DAILY_LIMIT_HARD = 5000;
const safetyInt = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
};
const iso = ms => new Date(ms).toISOString();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** @param {Object} [env] */
export function getCentralQuotaConfig(env = process.env) {
  const token = String(env.EBAY_QUOTA_CENTRAL_TOKEN || '').trim();
  return {
    token,
    configured: Boolean(token),
    repo: String(env.EBAY_QUOTA_CENTRAL_REPO || CENTRAL_QUOTA_DEFAULT_REPO).trim() || CENTRAL_QUOTA_DEFAULT_REPO,
    branch: String(env.EBAY_QUOTA_CENTRAL_BRANCH || CENTRAL_QUOTA_DEFAULT_BRANCH).trim() || CENTRAL_QUOTA_DEFAULT_BRANCH,
    path: String(env.EBAY_QUOTA_CENTRAL_PATH || CENTRAL_QUOTA_DEFAULT_PATH).trim() || CENTRAL_QUOTA_DEFAULT_PATH,
    apiBase: String(env.EBAY_QUOTA_CENTRAL_API_BASE || CENTRAL_QUOTA_DEFAULT_API_BASE).replace(/\/+$/, '') || CENTRAL_QUOTA_DEFAULT_API_BASE
  };
}

function emptyState(nowMs) {
  return {
    schema_version: CENTRAL_QUOTA_SCHEMA_VERSION,
    created_at: iso(nowMs),
    updated_at: iso(nowMs),
    windows: {}
  };
}

function freshWindowEntry(official, nowMs) {
  const nowIso = iso(nowMs);
  return {
    window_reset_utc: official.search.reset,
    window_start_utc: official.search.window_start_utc || null,
    created_at: nowIso,
    updated_at: nowIso,
    blocked: false,
    blocked_reason: null,
    blocked_at: null,
    blocked_details: null,
    official_quota: null,
    last_reconciliation: null,
    lease: null,
    batches: {}
  };
}

function allocationOf(batch) {
  const reported = Number(batch?.calls_reported || 0);
  if (batch?.released) return reported;
  return Math.max(Number(batch?.granted_calls || 0), reported);
}

/**
 * Summary of one central window. Allocation is conservative: a non-released
 * batch holds its full granted ceiling in the window until it releases cleanly.
 */
export function summariseCentralWindow(window, { dailyLimit = DAILY_LIMIT_HARD, safetyReserve = 400, officialLimit = DAILY_LIMIT_HARD, syncInterval = 10 } = {}) {
  const batches = Object.values(window?.batches || {});
  let reportedTotal = 0;
  let allocatedTotal = 0;
  let searchTotal = 0;
  let getItemTotal = 0;
  let getItemsTotal = 0;
  let expectedUpperBrowse = 0;
  let expectedUpperBulk = 0;
  for (const batch of batches) {
    const reported = Number(batch.calls_reported || 0);
    const search = Number(batch.search_calls || 0);
    const getItem = Number(batch.get_item_calls || 0);
    const getItems = Number(batch.get_items_calls || 0);
    reportedTotal += reported;
    allocatedTotal += allocationOf(batch);
    searchTotal += search;
    getItemTotal += getItem;
    getItemsTotal += getItems;
    const browseBase = search + getItem;
    const bulkBase = getItems;
    if (batch.released) {
      expectedUpperBrowse += browseBase;
      expectedUpperBulk += bulkBase;
    } else {
      const slack = Math.max(0, Math.floor(Number(syncInterval) || 0));
      // A running batch reports exact counts before reconciling; an interrupted
      // batch may have spent at most `syncInterval` unreported calls before it
      // died. Both stay within its granted ceiling.
      expectedUpperBrowse += Math.min(Number(batch.granted_calls || 0), browseBase + slack);
      expectedUpperBulk += Math.min(Number(batch.granted_calls || 0), bulkBase + slack);
    }
  }
  const windowCap = Math.max(0, Math.min(Number(dailyLimit) || DAILY_LIMIT_HARD, Number(officialLimit) || DAILY_LIMIT_HARD) - safetyInt(safetyReserve, 400));
  return {
    window_reset_utc: window?.window_reset_utc || null,
    window_start_utc: window?.window_start_utc || null,
    blocked: Boolean(window?.blocked),
    blocked_reason: window?.blocked_reason || null,
    window_cap: windowCap,
    allocated_total: allocatedTotal,
    reported_total: reportedTotal,
    browse_reported: searchTotal + getItemTotal,
    bulk_reported: getItemsTotal,
    expected_upper_browse: expectedUpperBrowse,
    expected_upper_bulk: expectedUpperBulk,
    expected_upper_total: expectedUpperBrowse + expectedUpperBulk,
    resource_counts: {
      [BROWSE_RESOURCE]: {
        calls: searchTotal + getItemTotal,
        search_calls: searchTotal,
        get_item_calls: getItemTotal
      },
      [BULK_RESOURCE]: {
        calls: getItemsTotal,
        get_items_calls: getItemsTotal
      }
    },
    lease: window?.lease || null,
    batches: batches.map(batch => ({
      batch_id: batch.batch_id,
      workflow: batch.workflow || null,
      agent: batch.agent || null,
      granted_calls: Number(batch.granted_calls || 0),
      calls_reported: Number(batch.calls_reported || 0),
      max_batch_budget: Number(batch.max_batch_budget || 0),
      released: batch.released === true,
      interrupted: batch.interrupted === true,
      blocked: batch.blocked === true,
      block_reason: batch.block_reason || null
    }))
  };
}

function officialUsed(rate) {
  if (!rate) return null;
  const count = Number(rate.count);
  if (Number.isFinite(count)) return Math.max(0, count);
  const limit = Number(rate.limit);
  const remaining = Number(rate.remaining);
  if (Number.isFinite(limit) && Number.isFinite(remaining)) return Math.max(0, limit - remaining);
  return null;
}

function blockWindow(window, batch, reason, details, nowIso) {
  if (!window.blocked) {
    window.blocked = true;
    window.blocked_reason = reason;
    window.blocked_at = nowIso;
    window.blocked_details = details || null;
  }
  if (batch && !batch.blocked) {
    batch.blocked = true;
    batch.block_reason = reason;
    batch.blocked_at = nowIso;
  }
}

function updateBatchCounts(batch, localBatch) {
  const reported = Math.max(0, Math.floor(Number(localBatch?.calls_total) || 0));
  const search = Math.max(0, Math.floor(Number(localBatch?.search_calls) || 0));
  const getItem = Math.max(0, Math.floor(Number(localBatch?.get_item_calls) || 0));
  const getItems = Math.max(0, Math.floor(Number(localBatch?.get_items_calls) || 0));
  batch.calls_reported = Math.max(Number(batch.calls_reported || 0), reported, search + getItem + getItems);
  batch.search_calls = Math.max(Number(batch.search_calls || 0), search);
  batch.get_item_calls = Math.max(Number(batch.get_item_calls || 0), getItem);
  batch.get_items_calls = Math.max(Number(batch.get_items_calls || 0), getItems);
}

/**
 * Pure transition for a pre-call / preflight sync. Returns
 * `{ changed, result }`. `changed === false` means the state must not be
 * written (denied without mutation).
 */
export function applyCentralSync(state, input = {}) {
  const official = input.official || {};
  if (!official.search?.reset) {
    return { changed: false, result: { ok: true, allowed: false, reason: CENTRAL_QUOTA_REASONS.QUOTA_UNKNOWN, details: { error: 'official buy.browse quota missing' } } };
  }
  if (official.bulk && official.search.window_start_utc !== official.bulk.window_start_utc) {
    return {
      changed: false,
      result: {
        ok: true,
        allowed: false,
        reason: CENTRAL_QUOTA_REASONS.WINDOW_RESET_MISMATCH,
        details: { search_reset: official.search.reset, bulk_reset: official.bulk.reset }
      }
    };
  }
  const nowMs = Number.isFinite(Number(input.nowMs)) ? Number(input.nowMs) : Date.now();
  const nowIso = iso(nowMs);
  const reset = official.search.reset;
  const window = state.windows[reset] || freshWindowEntry(official, nowMs);
  state.windows[reset] = window;
  const syncInterval = Math.max(1, Math.floor(Number(input.syncInterval) || 10));
  const safetyReserve = safetyInt(input.safetyReserve, 400);
  const dailyLimit = Math.max(1, Math.min(DAILY_LIMIT_HARD, Number(input.dailyLimit) || DAILY_LIMIT_HARD));
  const tolerance = safetyInt(input.tolerance, 3);
  const leaseTtlMs = Math.max(30000, Number(input.leaseTtlMs) || 600000);
  const batchId = String(input.batchId || '').trim();
  if (!batchId) {
    return { changed: false, result: { ok: true, allowed: false, reason: 'BATCH_ID_REQUIRED' } };
  }

  const lease = window.lease || null;
  const leaseActive = Boolean(lease && Date.parse(lease.expires_at) > nowMs);
  const callerMatchesLease = Boolean(lease && lease.owner_id === input.ownerId && lease.batch_id === batchId);
  const existing = window.batches?.[batchId] || null;

  if (window.blocked) {
    return {
      changed: false,
      result: {
        ok: true,
        allowed: false,
        reason: CENTRAL_QUOTA_REASONS.BATCH_WINDOW_BLOCKED,
        batch_id: batchId,
        window_reset_utc: reset,
        window_start_utc: window.window_start_utc,
        window_blocked: true,
        batch_blocked: Boolean(existing?.blocked),
        details: { window_block_reason: window.blocked_reason, window_blocked_details: window.blocked_details || null }
      }
    };
  }
  if (existing?.blocked) {
    return {
      changed: false,
      result: {
        ok: true,
        allowed: false,
        reason: existing.block_reason || CENTRAL_QUOTA_REASONS.INTERRUPTED,
        batch_id: batchId,
        window_reset_utc: reset,
        window_start_utc: window.window_start_utc,
        window_blocked: false,
        batch_blocked: true,
        details: { batch_block_reason: existing.block_reason || null }
      }
    };
  }
  if (leaseActive && !callerMatchesLease) {
    return {
      changed: false,
      result: {
        ok: true,
        allowed: false,
        reason: CENTRAL_QUOTA_REASONS.LEASE_HELD,
        batch_id: batchId,
        window_reset_utc: reset,
        window_start_utc: window.window_start_utc,
        window_blocked: false,
        batch_blocked: false,
        details: {
          lease_batch_id: lease.batch_id,
          lease_owner_id: lease.owner_id,
          lease_expires_at: lease.expires_at
        }
      }
    };
  }
  // A batch that started under another process and never released (crash,
  // killed runner, expired lease) can never resume in the same window. Its
  // full ceiling stays counted in the window; a restart cannot reset it.
  if (existing && !existing.released && !callerMatchesLease) {
    existing.interrupted = true;
    existing.blocked = true;
    existing.block_reason = CENTRAL_QUOTA_REASONS.INTERRUPTED;
    existing.blocked_at = nowIso;
    existing.updated_at = nowIso;
    if (lease && lease.batch_id === batchId && !leaseActive) window.lease = null;
    window.updated_at = nowIso;
    return {
      changed: true,
      result: {
        ok: true,
        allowed: false,
        reason: CENTRAL_QUOTA_REASONS.INTERRUPTED,
        batch_id: batchId,
        window_reset_utc: reset,
        window_start_utc: window.window_start_utc,
        window_blocked: false,
        batch_blocked: true,
        details: {
          previous_owner_id: lease?.owner_id || null,
          previous_lease_expired_at: lease?.expires_at || null,
          calls_reported: Number(existing.calls_reported || 0),
          granted_calls: Number(existing.granted_calls || 0)
        }
      }
    };
  }

  // Evaluate the batch ceiling before mutating the live state.
  let grant = existing ? Number(existing.granted_calls || 0) : 0;
  const requestedCap = Math.max(1, Math.min(MAX_BATCH_BUDGET_HARD, Number(input.maxBatchBudget) || MAX_BATCH_BUDGET_HARD));
  const maxBatchBudget = Math.max(1, Math.min(
    MAX_BATCH_BUDGET_HARD,
    requestedCap,
    existing ? Math.max(1, Number(existing.max_batch_budget) || requestedCap) : requestedCap
  ));
  const windowCap = Math.max(0, Math.min(dailyLimit, Number(official.search.limit) || dailyLimit) - safetyReserve);
  const reportedBefore = existing ? Math.max(Number(existing.calls_reported || 0), Math.floor(Number(input.localBatch?.calls_total) || 0)) : 0;
  const officialBudget = Math.max(0, Number(official.search.remaining) - safetyReserve);

  // Merge the caller's reported counts first, then reconcile official usage
  // against the central ledger BEFORE any ceiling or reserve decision. That
  // way unexplained usage always blocks the whole window with the mismatch
  // reason instead of being masked by a generic reserve/cap refusal.
  window.official_quota = {
    measured_at: nowIso,
    resources: {
      ...(official.search ? { [BROWSE_RESOURCE]: { ...official.search } } : {}),
      ...(official.bulk ? { [BULK_RESOURCE]: { ...official.bulk } } : {})
    }
  };
  const batch = existing || {
    batch_id: batchId,
    first_seen_at: nowIso,
    calls_reported: 0,
    search_calls: 0,
    get_item_calls: 0,
    get_items_calls: 0,
    granted_calls: 0,
    max_batch_budget: maxBatchBudget,
    released: false,
    released_at: null,
    interrupted: false,
    blocked: false,
    block_reason: null
  };
  batch.workflow = input.workflow ?? batch.workflow ?? null;
  batch.agent = input.agent ?? batch.agent ?? null;
  batch.client_id_fingerprint = input.fingerprint ?? batch.client_id_fingerprint ?? null;
  batch.metadata = input.metadata ?? batch.metadata ?? null;
  batch.max_batch_budget = maxBatchBudget;
  batch.granted_calls = grant;
  batch.updated_at = nowIso;
  updateBatchCounts(batch, input.localBatch || {});
  window.batches[batchId] = batch;

  const preSummary = summariseCentralWindow(window, { dailyLimit, safetyReserve, officialLimit: official.search.limit, syncInterval });
  const preChecks = [];
  const preOfficialBrowseUsed = officialUsed(official.search);
  const preOfficialBulkUsed = officialUsed(official.bulk);
  const preResources = [[BROWSE_RESOURCE, official.search, preOfficialBrowseUsed, preSummary.browse_reported, preSummary.expected_upper_browse]];
  if (official.bulk && preOfficialBulkUsed !== null) {
    preResources.push([BULK_RESOURCE, official.bulk, preOfficialBulkUsed, preSummary.bulk_reported, preSummary.expected_upper_bulk]);
  }
  for (const [resource, offQuota, offUsed, centralReported, expectedUpper] of preResources) {
    if (offUsed === null || offUsed === undefined) continue;
    const row = {
      resource,
      trigger: input.trigger || 'sync',
      measured_at: nowIso,
      official_used: offUsed,
      official_remaining: Number(offQuota.remaining),
      official_limit: Number(offQuota.limit),
      central_reported: centralReported,
      central_expected_upper: expectedUpper,
      unaccounted: offUsed - expectedUpper,
      over_reported: centralReported - offUsed,
      tolerance
    };
    row.ok = row.unaccounted <= tolerance && row.over_reported <= tolerance;
    preChecks.push(row);
    if (row.unaccounted > tolerance || row.over_reported > tolerance) {
      const reason = row.unaccounted > tolerance
        ? CENTRAL_QUOTA_REASONS.QUOTA_RECONCILIATION_MISMATCH_UNACCOUNTED_USAGE
        : CENTRAL_QUOTA_REASONS.QUOTA_RECONCILIATION_MISMATCH_LOCAL_EXCEEDS_OFFICIAL;
      blockWindow(window, batch, reason, row, nowIso);
      window.last_reconciliation = row;
      window.updated_at = nowIso;
      return {
        changed: true,
        result: {
          ok: true,
          allowed: false,
          reason,
          batch_id: batchId,
          window_reset_utc: reset,
          window_start_utc: window.window_start_utc,
          window_blocked: true,
          batch_blocked: true,
          details: row,
          window: summariseCentralWindow(window, { dailyLimit, safetyReserve, officialLimit: official.search.limit, syncInterval })
        }
      };
    }
  }
  window.last_reconciliation = preChecks.find(row => row.resource === BROWSE_RESOURCE) || preChecks[0] || null;

  if (!existing) {
    const otherAllocated = Object.values(window.batches || {})
      .filter(batch => batch.batch_id !== batchId)
      .reduce((sum, batch) => sum + allocationOf(batch), 0);
    const available = Math.min(Math.max(0, windowCap - otherAllocated), officialBudget);
    grant = Math.min(maxBatchBudget, available);
    if (grant <= 0) {
      const reason = Number(official.search.remaining) - 1 < safetyReserve
        ? CENTRAL_QUOTA_REASONS.RESERVE_PROTECTED
        : (windowCap - otherAllocated <= 0 ? CENTRAL_QUOTA_REASONS.WINDOW_RESERVE_PROTECTED : CENTRAL_QUOTA_REASONS.CALL_CAP_REACHED);
      return {
        changed: false,
        result: {
          ok: true,
          allowed: false,
          reason,
          batch_id: batchId,
          window_reset_utc: reset,
          window_start_utc: window.window_start_utc,
          window_blocked: false,
          batch_blocked: false,
          details: {
            requested_max_batch_budget: maxBatchBudget,
            window_cap: windowCap,
            window_allocated_by_other_batches: otherAllocated,
            official_remaining: Number(official.search.remaining),
            safety_reserve: safetyReserve
          }
        }
      };
    }
  } else {
    const otherAllocated = Object.values(window.batches || {})
      .filter(batch => batch.batch_id !== batchId)
      .reduce((sum, batch) => sum + allocationOf(batch), 0);
    if (grant - reportedBefore <= 0) {
      return {
        changed: false,
        result: {
          ok: true,
          allowed: false,
          reason: CENTRAL_QUOTA_REASONS.CALL_CAP_REACHED,
          batch_id: batchId,
          window_reset_utc: reset,
          window_start_utc: window.window_start_utc,
          window_blocked: false,
          batch_blocked: false,
          details: { granted_calls: grant, calls_reported: reportedBefore, max_batch_budget: maxBatchBudget }
        }
      };
    }
    if (Number(official.search.remaining) - 1 < safetyReserve) {
      return {
        changed: false,
        result: {
          ok: true,
          allowed: false,
          reason: CENTRAL_QUOTA_REASONS.RESERVE_PROTECTED,
          batch_id: batchId,
          window_reset_utc: reset,
          window_start_utc: window.window_start_utc,
          window_blocked: false,
          batch_blocked: false,
          details: { official_remaining: Number(official.search.remaining), safety_reserve: safetyReserve }
        }
      };
    }
    if (otherAllocated + grant > windowCap) {
      return {
        changed: false,
        result: {
          ok: true,
          allowed: false,
          reason: CENTRAL_QUOTA_REASONS.WINDOW_RESERVE_PROTECTED,
          batch_id: batchId,
          window_reset_utc: reset,
          window_start_utc: window.window_start_utc,
          window_blocked: false,
          batch_blocked: false,
          details: { granted_calls: grant, window_cap: windowCap, other_allocated: otherAllocated }
        }
      };
    }
  }

  batch.granted_calls = grant;
  batch.released = false;
  batch.released_at = null;
  batch.updated_at = nowIso;

  const leaseId = callerMatchesLease && lease ? lease.lease_id : crypto.randomUUID();
  window.lease = {
    lease_id: leaseId,
    owner_id: input.ownerId || null,
    batch_id: batchId,
    acquired_at: callerMatchesLease && lease?.acquired_at ? lease.acquired_at : nowIso,
    renewed_at: nowIso,
    expires_at: iso(nowMs + leaseTtlMs)
  };
  window.updated_at = nowIso;

  const finalSummary = summariseCentralWindow(window, { dailyLimit, safetyReserve, officialLimit: official.search.limit, syncInterval });
  return {
    changed: true,
    result: {
      ok: true,
      allowed: true,
      reason: CENTRAL_QUOTA_REASONS.ALLOWED,
      trigger: input.trigger || null,
      window_reset_utc: reset,
      window_start_utc: window.window_start_utc,
      window: finalSummary,
      batch: {
        batch_id: batch.batch_id,
        granted_calls: Number(batch.granted_calls || 0),
        max_batch_budget: Number(batch.max_batch_budget || 0),
        calls_reported: Number(batch.calls_reported || 0),
        search_calls: Number(batch.search_calls || 0),
        get_item_calls: Number(batch.get_item_calls || 0),
        get_items_calls: Number(batch.get_items_calls || 0),
        remaining: Math.max(0, Number(batch.granted_calls || 0) - Number(batch.calls_reported || 0)),
        released: false,
        blocked: false
      },
      lease: { ...window.lease },
      reconciliation: window.last_reconciliation,
      official_quota: window.official_quota
    }
  };
}

/** Pure transition for periodic progress reporting (no official probe). */
export function applyCentralReport(state, input = {}) {
  const nowMs = Number.isFinite(Number(input.nowMs)) ? Number(input.nowMs) : Date.now();
  const nowIso = iso(nowMs);
  const window = state.windows?.[input.reset];
  if (!window) {
    return { changed: false, result: { ok: true, allowed: false, reason: CENTRAL_QUOTA_REASONS.WINDOW_UNKNOWN } };
  }
  const batchId = String(input.batchId || '').trim();
  const batch = window.batches?.[batchId];
  if (!batch) {
    return { changed: false, result: { ok: true, allowed: false, reason: CENTRAL_QUOTA_REASONS.WINDOW_UNKNOWN } };
  }
  if (window.blocked) {
    return {
      changed: false,
      result: {
        ok: true,
        allowed: false,
        reason: CENTRAL_QUOTA_REASONS.BATCH_WINDOW_BLOCKED,
        window_blocked: true,
        batch_blocked: Boolean(batch.blocked),
        details: { window_block_reason: window.blocked_reason, window_blocked_details: window.blocked_details || null }
      }
    };
  }
  if (batch.blocked) {
    return {
      changed: false,
      result: {
        ok: true,
        allowed: false,
        reason: batch.block_reason || CENTRAL_QUOTA_REASONS.INTERRUPTED,
        window_blocked: false,
        batch_blocked: true
      }
    };
  }
  const lease = window.lease || null;
  const callerMatches = Boolean(lease
    && lease.owner_id === input.ownerId
    && lease.batch_id === batchId
    && (!input.leaseId || lease.lease_id === input.leaseId));
  if (!callerMatches) {
    const active = Boolean(lease && Date.parse(lease.expires_at) > nowMs);
    return {
      changed: false,
      result: {
        ok: true,
        allowed: false,
        reason: active ? CENTRAL_QUOTA_REASONS.LEASE_HELD : CENTRAL_QUOTA_REASONS.LEASE_LOST,
        window_blocked: false,
        batch_blocked: false,
        details: { lease_batch_id: lease?.batch_id || null, lease_expires_at: lease?.expires_at || null }
      }
    };
  }
  if (batch.released) {
    return { changed: false, result: { ok: true, allowed: false, reason: CENTRAL_QUOTA_REASONS.LEASE_LOST, window_blocked: false, batch_blocked: false } };
  }
  updateBatchCounts(batch, input.localBatch || {});
  batch.updated_at = nowIso;
  const leaseTtlMs = Math.max(30000, Number(input.leaseTtlMs) || 600000);
  window.lease = {
    ...lease,
    renewed_at: nowIso,
    expires_at: iso(nowMs + leaseTtlMs)
  };
  window.updated_at = nowIso;
  const summary = summariseCentralWindow(window, {
    dailyLimit: input.dailyLimit || DAILY_LIMIT_HARD,
    safetyReserve: input.safetyReserve ?? 400,
    officialLimit: input.officialLimit || DAILY_LIMIT_HARD,
    syncInterval: input.syncInterval || 10
  });
  return {
    changed: true,
    result: {
      ok: true,
      allowed: true,
      reason: CENTRAL_QUOTA_REASONS.ALLOWED,
      window_reset_utc: input.reset,
      window: summary,
      batch: {
        batch_id: batch.batch_id,
        granted_calls: Number(batch.granted_calls || 0),
        calls_reported: Number(batch.calls_reported || 0),
        remaining: Math.max(0, Number(batch.granted_calls || 0) - Number(batch.calls_reported || 0)),
        released: false,
        blocked: false
      },
      lease: { ...window.lease }
    }
  };
}

/** Pure transition for a clean batch finish: exact counts, release unused ceiling. */
export function applyCentralFinish(state, input = {}) {
  const nowMs = Number.isFinite(Number(input.nowMs)) ? Number(input.nowMs) : Date.now();
  const nowIso = iso(nowMs);
  const window = state.windows?.[input.reset];
  if (!window) {
    return { changed: false, result: { ok: true, allowed: false, reason: CENTRAL_QUOTA_REASONS.WINDOW_UNKNOWN } };
  }
  const batchId = String(input.batchId || '').trim();
  const batch = window.batches?.[batchId];
  if (!batch) {
    return { changed: false, result: { ok: true, allowed: false, reason: CENTRAL_QUOTA_REASONS.WINDOW_UNKNOWN } };
  }
  updateBatchCounts(batch, input.localBatch || {});
  batch.released = true;
  batch.released_at = nowIso;
  batch.updated_at = nowIso;
  const lease = window.lease || null;
  const ownsLease = Boolean(lease
    && lease.owner_id === input.ownerId
    && lease.batch_id === batchId
    && (!input.leaseId || lease.lease_id === input.leaseId));
  if (ownsLease) window.lease = null;
  window.updated_at = nowIso;
  const summary = summariseCentralWindow(window, {
    dailyLimit: input.dailyLimit || DAILY_LIMIT_HARD,
    safetyReserve: input.safetyReserve ?? 400,
    officialLimit: input.officialLimit || DAILY_LIMIT_HARD,
    syncInterval: input.syncInterval || 10
  });
  return {
    changed: true,
    result: {
      ok: true,
      allowed: true,
      reason: CENTRAL_QUOTA_REASONS.RELEASED,
      window_reset_utc: input.reset,
      window: summary,
      batch: {
        batch_id: batch.batch_id,
        granted_calls: Number(batch.granted_calls || 0),
        calls_reported: Number(batch.calls_reported || 0),
        remaining: 0,
        released: true,
        blocked: Boolean(batch.blocked),
        block_reason: batch.block_reason || null
      }
    }
  };
}

/**
 * GitHub Contents API backed central store. All mutations use the file SHA as
 * an optimistic lock and retry on conflict. Any transport/API error returns a
 * fail-closed `CENTRAL_QUOTA_UNAVAILABLE` result; no calls are allowed.
 */
export function createGitHubCentralQuotaClient(options = {}) {
  const env = options.env || process.env;
  const cfg = getCentralQuotaConfig(env);
  const fetchFn = options.fetchFn || globalThis.fetch;
  const now = typeof options.now === 'function' ? options.now : (() => Date.now());
  const maxAttempts = Math.max(1, Number(options.maxAttempts) || 6);
  const baseHeaders = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'stihldecoder-central-quota/1.0'
  };
  const configured = Boolean(cfg.token && cfg.repo && cfg.branch && cfg.path && typeof fetchFn === 'function');

  function authHeaders() {
    return { ...baseHeaders, Authorization: `Bearer ${cfg.token}` };
  }

  async function ghRequest(url, init = {}) {
    const response = await fetchFn(url, {
      ...init,
      headers: { ...authHeaders(), ...(init.headers || {}) },
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(15000) : undefined
    });
    let body = null;
    try { body = await response.json(); } catch { body = null; }
    return { status: Number(response.status) || 0, ok: response.ok, body };
  }

  const contentsUrl = (query = '') => `${cfg.apiBase}/repos/${cfg.repo}/contents/${cfg.path.split('/').map(encodeURIComponent).join('/')}${query}`;

  async function ensureBranchAndInitialFile() {
    // Branch existence: GET ref. If missing, branch from main.
    const refRes = await ghRequest(`${cfg.apiBase}/repos/${cfg.repo}/git/ref/heads/${encodeURIComponent(cfg.branch)}`);
    if (refRes.status === 401 || refRes.status === 403) {
      return { ok: false, status: refRes.status, error: 'GITHUB_AUTH_FAILED' };
    }
    if (!refRes.ok) {
      const mainRes = await ghRequest(`${cfg.apiBase}/repos/${cfg.repo}/git/ref/heads/main`);
      if (!mainRes.ok || !mainRes.body?.object?.sha) {
        return { ok: false, status: mainRes.status || refRes.status, error: 'CENTRAL_BRANCH_BOOTSTRAP_FAILED' };
      }
      const createRef = await ghRequest(`${cfg.apiBase}/repos/${cfg.repo}/git/refs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref: `refs/heads/${cfg.branch}`, sha: mainRes.body.object.sha })
      });
      if (createRef.status === 401 || createRef.status === 403) {
        return { ok: false, status: createRef.status, error: 'GITHUB_AUTH_FAILED' };
      }
      // 422 = branch was created concurrently; that is fine.
      if (!createRef.ok && createRef.status !== 422) {
        return { ok: false, status: createRef.status, error: 'CENTRAL_BRANCH_BOOTSTRAP_FAILED' };
      }
    }
    const initial = emptyState(now());
    const put = await ghRequest(contentsUrl(), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: 'chore(quota): initialise central eBay quota ledger',
        content: Buffer.from(`${JSON.stringify(initial, null, 2)}\n`, 'utf8').toString('base64'),
        branch: cfg.branch
      })
    });
    if (put.status === 401 || put.status === 403) {
      return { ok: false, status: put.status, error: 'GITHUB_AUTH_FAILED' };
    }
    // 422/409 means another runtime created the file first; the caller retries GET.
    if (!put.ok && put.status !== 422 && put.status !== 409) {
      return { ok: false, status: put.status, error: 'CENTRAL_LEDGER_BOOTSTRAP_FAILED' };
    }
    return { ok: true };
  }

  async function readState() {
    if (!configured) {
      return { ok: false, reason: CENTRAL_QUOTA_REASONS.UNCONFIGURED, error: 'EBAY_QUOTA_CENTRAL_TOKEN or GitHub configuration missing' };
    }
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const res = await ghRequest(contentsUrl(`?ref=${encodeURIComponent(cfg.branch)}`));
        if (res.status === 401 || res.status === 403) {
          return { ok: false, reason: CENTRAL_QUOTA_REASONS.UNAVAILABLE, error: `GITHUB_AUTH_FAILED:${res.status}`, status: res.status };
        }
        if (res.status === 404) {
          const boot = await ensureBranchAndInitialFile();
          if (!boot.ok) return { ok: false, reason: CENTRAL_QUOTA_REASONS.UNAVAILABLE, error: boot.error, status: boot.status };
          continue;
        }
        if (!res.ok || !res.body || typeof res.body.content !== 'string') {
          return { ok: false, reason: CENTRAL_QUOTA_REASONS.UNAVAILABLE, error: `GITHUB_CONTENTS_HTTP_${res.status}`, status: res.status };
        }
        let state;
        try {
          const text = Buffer.from(res.body.content.replace(/\n/g, ''), 'base64').toString('utf8');
          state = JSON.parse(text);
        } catch (error) {
          return { ok: false, reason: CENTRAL_QUOTA_REASONS.INVALID, error: `CENTRAL_LEDGER_PARSE_FAILED:${error?.message || error}` };
        }
        if (!state || typeof state !== 'object' || state.schema_version !== CENTRAL_QUOTA_SCHEMA_VERSION || !state.windows || typeof state.windows !== 'object') {
          return { ok: false, reason: CENTRAL_QUOTA_REASONS.INVALID, error: 'CENTRAL_LEDGER_SCHEMA_INVALID' };
        }
        return { ok: true, sha: res.body.sha, state };
      }
      return { ok: false, reason: CENTRAL_QUOTA_REASONS.UNAVAILABLE, error: 'CENTRAL_LEDGER_BOOTSTRAP_RACE' };
    } catch (error) {
      return { ok: false, reason: CENTRAL_QUOTA_REASONS.UNAVAILABLE, error: `CENTRAL_LEDGER_FETCH_FAILED:${error?.message || error}` };
    }
  }

  async function putState(state, sha, message) {
    try {
      const res = await ghRequest(contentsUrl(), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message,
          content: Buffer.from(`${JSON.stringify(state, null, 2)}\n`, 'utf8').toString('base64'),
          sha,
          branch: cfg.branch
        })
      });
      if (res.status === 409 || res.status === 422) return { ok: false, conflict: true, status: res.status };
      if (res.status === 401 || res.status === 403) return { ok: false, status: res.status, error: 'GITHUB_AUTH_FAILED' };
      if (!res.ok) return { ok: false, status: res.status, error: `GITHUB_CONTENTS_PUT_HTTP_${res.status}` };
      return { ok: true };
    } catch (error) {
      return { ok: false, error: `CENTRAL_LEDGER_PUT_FAILED:${error?.message || error}` };
    }
  }

  async function mutate(mutator, message) {
    if (!configured) {
      return { ok: false, allowed: false, reason: CENTRAL_QUOTA_REASONS.UNCONFIGURED, error: 'EBAY_QUOTA_CENTRAL_TOKEN or GitHub configuration missing' };
    }
    let lastReason = CENTRAL_QUOTA_REASONS.UNAVAILABLE;
    let lastError = 'CENTRAL_LEDGER_CAS_RETRY_EXHAUSTED';
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const loaded = await readState();
      if (!loaded.ok) {
        return { ok: false, allowed: false, reason: loaded.reason || CENTRAL_QUOTA_REASONS.UNAVAILABLE, error: loaded.error || null };
      }
      const nextState = structuredClone(loaded.state);
      const outcome = mutator(nextState, { nowMs: now() });
      if (!outcome || outcome.changed !== true) {
        const result = outcome?.result || { ok: true, allowed: false, reason: CENTRAL_QUOTA_REASONS.UNAVAILABLE };
        return { ...result, ok: result.ok !== false };
      }
      nextState.updated_at = iso(now());
      const put = await putState(nextState, loaded.sha, message);
      if (put.ok) return { ...outcome.result, ok: outcome.result?.ok !== false };
      if (put.conflict) {
        lastReason = CENTRAL_QUOTA_REASONS.UNAVAILABLE;
        lastError = 'CENTRAL_LEDGER_CAS_CONFLICT';
        await sleep(40 * (attempt + 1));
        continue;
      }
      return { ok: false, allowed: false, reason: CENTRAL_QUOTA_REASONS.UNAVAILABLE, error: put.error || 'CENTRAL_LEDGER_WRITE_FAILED', status: put.status || null };
    }
    return { ok: false, allowed: false, reason: lastReason, error: lastError };
  }

  return {
    configured,
    isConfigured: () => configured,
    config: { repo: cfg.repo, branch: cfg.branch, path: cfg.path, api_base: cfg.apiBase },
    async sync(input = {}) {
      return mutate(state => applyCentralSync(state, { ...input, nowMs: input.nowMs ?? now() }), `chore(quota): sync ${input.batchId || 'batch'} (${input.trigger || 'sync'})`);
    },
    async report(input = {}) {
      return mutate(state => applyCentralReport(state, { ...input, nowMs: input.nowMs ?? now() }), `chore(quota): progress ${input.batchId || 'batch'}`);
    },
    async finish(input = {}) {
      return mutate(state => applyCentralFinish(state, { ...input, nowMs: input.nowMs ?? now() }), `chore(quota): release ${input.batchId || 'batch'}`);
    }
  };
}

export function isCentralQuotaTestIsolation(env = process.env) {
  return String(env.NODE_ENV || '').toLowerCase() === 'test'
    || Boolean(env.EBAY_OAUTH_TOKEN_ENDPOINT || env.EBAY_BROWSE_API_ENDPOINT || env.EBAY_ITEM_ENDPOINT || env.EBAY_RATE_LIMIT_ENDPOINT);
}
