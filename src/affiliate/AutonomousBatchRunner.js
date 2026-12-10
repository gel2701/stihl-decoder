/**
 * src/affiliate/AutonomousBatchRunner.js
 *
 * Phase 109G — the resumable production procedure.
 *
 * The runner owns three things and nothing else:
 *   1. the decision which batch runs next (or why it must not run),
 *   2. the durable state that makes a restart continue instead of repeat,
 *   3. the live status document an operator reads.
 *
 * It never searches, never activates and never changes a gate. It calls the
 * existing live batch, which keeps every MPN, Two-Gate, shipping, affiliate and
 * marketplace check. A batch that produced no new link is remembered, so the
 * runner can stop and re-plan instead of spending quota on a finished route.
 */

import fs from 'node:fs';
import path from 'node:path';

import { evaluateStructuralYield, PHASE109G_TARGET_UNIQUE_BUYABLE } from './Phase109GDiscovery.js';
import { acquireBatchLock, releaseBatchLock, heartbeatBatchLock, DEFAULT_LOCK_TTL_MS } from './AffiliateBatchLock.js';

export const AUTONOMOUS_STATE_VERSION = 1;

/** @param {string} filePath @param {*} fallback */
function readJsonSafe(filePath, fallback = null) {
  try {
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback;
  } catch {
    return fallback;
  }
}

/** @param {string} filePath @param {*} value */
function writeJsonAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2).replace(/\r\n/g, '\n') + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
}

/**
 * @param {Object} [seed]
 * @returns {Object}
 */
export function createAutonomousState(seed = {}) {
  return {
    version: AUTONOMOUS_STATE_VERSION,
    phase: '109G',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    target_unique_buyable: Number(seed.target_unique_buyable) || PHASE109G_TARGET_UNIQUE_BUYABLE,
    baseline: {
      combined_buyable: Number(seed.combined_buyable) || null,
      distance_to_target: Number.isFinite(Number(seed.combined_buyable))
        ? Math.max(0, (Number(seed.target_unique_buyable) || PHASE109G_TARGET_UNIQUE_BUYABLE) - Number(seed.combined_buyable))
        : null,
      source: seed.baseline_source || null
    },
    batches_completed: 0,
    batches_failed: 0,
    zero_yield_streak: 0,
    reprioritizations: 0,
    totals: {
      new_active_ebay_nl: 0,
      new_active_ebay_de: 0,
      new_first_buy_links: 0,
      browse_calls: 0,
      needs_evidence_activated: 0,
      shipping_recovered: 0,
      amazon_activated: 0
    },
    current_batch: null,
    last_run: null,
    last_stop: null,
    resume: null,
    history: []
  };
}

/**
 * @param {string} statePath
 * @returns {Object}
 */
export function loadAutonomousState(statePath) {
  const doc = readJsonSafe(statePath, null);
  if (!doc || typeof doc !== 'object') return createAutonomousState();
  return { ...createAutonomousState(), ...doc, totals: { ...createAutonomousState().totals, ...(doc.totals || {}) } };
}

/**
 * @param {string} statePath
 * @param {Object} state
 */
export function saveAutonomousState(statePath, state) {
  const next = { ...state, updated_at: new Date().toISOString() };
  writeJsonAtomic(statePath, next);
  return next;
}

/** Next UTC midnight — the moment the eBay daily quota resets. */
export function nextQuotaResetIso(now = Date.now()) {
  const date = new Date(now);
  const next = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1, 0, 0, 0, 0);
  return new Date(next).toISOString();
}

/**
 * Decide whether a batch may run.
 *
 * @param {Object} input
 * @param {Object} input.state
 * @param {number|null} [input.quota_remaining]
 * @param {number} [input.safety_margin]
 * @param {number} [input.combined_buyable]
 * @param {number} [input.target]
 * @param {number} [input.now]
 * @param {boolean} [input.rate_limited]
 * @returns {{ action: 'RUN'|'WAIT_QUOTA'|'REPRIORITIZE'|'STOP', reason: string|null, resume_after: string|null }}
 */
export function decideBatchAction(input = {}) {
  const state = input.state || createAutonomousState();
  const target = Number(input.target) || Number(state.target_unique_buyable) || PHASE109G_TARGET_UNIQUE_BUYABLE;
  const combined = Number(input.combined_buyable);
  const now = Number(input.now) || Date.now();

  if (Number.isFinite(combined) && combined >= target) {
    return { action: 'STOP', reason: 'TARGET_REACHED', resume_after: null };
  }
  if (input.rate_limited === true) {
    return { action: 'WAIT_QUOTA', reason: 'EBAY_RATE_LIMITED', resume_after: nextQuotaResetIso(now) };
  }
  const structural = evaluateStructuralYield({
    zero_yield_streak: state.zero_yield_streak,
    reprioritizations: state.reprioritizations
  });
  if (structural.action === 'STOP') {
    return { action: 'STOP', reason: structural.reason, resume_after: null };
  }
  if (structural.action === 'REPRIORITIZE') {
    return { action: 'REPRIORITIZE', reason: structural.reason, resume_after: null };
  }
  const quota = Number(input.quota_remaining);
  const margin = Math.max(0, Number(input.safety_margin) || 0);
  if (Number.isFinite(quota) && (quota - margin) <= 0) {
    return { action: 'WAIT_QUOTA', reason: 'QUOTA_SAFETY_MARGIN_REACHED', resume_after: nextQuotaResetIso(now) };
  }
  return { action: 'RUN', reason: null, resume_after: null };
}

/**
 * Fold one finished batch into the durable state.
 *
 * @param {Object} state
 * @param {Object} run result of the live batch (`run_metrics` is the per-run scope)
 * @param {Object} [options]
 * @returns {Object} new state
 */
export function applyRunResult(state, run = {}, options = {}) {
  const metrics = run.run_metrics || {};
  const firstLinks = Number(metrics.new_first_buy_links) || 0;
  const next = {
    ...state,
    totals: {
      ...state.totals,
      new_active_ebay_nl: (state.totals.new_active_ebay_nl || 0) + (Number(metrics.new_active_ebay_nl) || 0),
      new_active_ebay_de: (state.totals.new_active_ebay_de || 0) + (Number(metrics.new_active_ebay_de) || 0),
      new_first_buy_links: (state.totals.new_first_buy_links || 0) + firstLinks,
      browse_calls: (state.totals.browse_calls || 0) + (Number(metrics.total_browse_calls) || 0),
      needs_evidence_activated: (state.totals.needs_evidence_activated || 0) + (Number(metrics.needs_evidence_activated) || 0),
      shipping_recovered: (state.totals.shipping_recovered || 0) + (Number(metrics.shipping_recovered) || 0),
      amazon_activated: (state.totals.amazon_activated || 0) + (Number(options.amazon_activated) || 0)
    },
    batches_completed: (state.batches_completed || 0) + 1,
    zero_yield_streak: firstLinks > 0 ? 0 : (state.zero_yield_streak || 0) + 1,
    current_batch: null,
    last_run: {
      batch_id: run.batch_id || null,
      at: new Date().toISOString(),
      complete: Boolean(run.complete),
      stopped: run.stopped || null,
      new_first_buy_links: firstLinks,
      new_active_ebay_nl: Number(metrics.new_active_ebay_nl) || 0,
      new_active_ebay_de: Number(metrics.new_active_ebay_de) || 0,
      browse_calls: Number(metrics.total_browse_calls) || 0,
      needs_evidence_activated: Number(metrics.needs_evidence_activated) || 0,
      combined_buyable_after_run: Number(metrics.combined_buyable_after_run) || null
    },
    history: [
      ...(Array.isArray(state.history) ? state.history : []),
      {
        batch_id: run.batch_id || null,
        at: new Date().toISOString(),
        first_buy_links: firstLinks,
        browse_calls: Number(metrics.total_browse_calls) || 0,
        stopped: run.stopped || null
      }
    ].slice(-50)
  };
  if (Number.isFinite(Number(metrics.combined_buyable_after_run))) {
    next.baseline = {
      ...next.baseline,
      combined_buyable: Number(metrics.combined_buyable_after_run),
      distance_to_target: Math.max(0, (Number(next.target_unique_buyable) || PHASE109G_TARGET_UNIQUE_BUYABLE) - Number(metrics.combined_buyable_after_run))
    };
  }
  return next;
}

/**
 * The live status overview. Every number is copied from a measured document;
 * a field without a measurement stays null instead of becoming a guess.
 *
 * @param {Object} input
 * @param {Object} input.state
 * @param {Object} [input.reconcile] phase109 reconcile document
 * @param {Object} [input.plan] 109G plan document
 * @param {Object} [input.amazon] Amazon audit document
 * @param {Object} [input.quota] `{remaining, limit, reset_at}`
 * @param {Object} [input.candidates] `{investigated, remaining, resolved}`
 * @param {Object} [input.decision] result of `decideBatchAction`
 * @param {number} [input.now]
 * @returns {Object}
 */
export function buildLiveStatus(input = {}) {
  const state = input.state || createAutonomousState();
  const reconcile = input.reconcile || null;
  const plan = input.plan || null;
  const amazon = input.amazon || null;
  const quota = input.quota || null;
  const candidates = input.candidates || null;
  const decision = input.decision || null;
  const target = Number(state.target_unique_buyable) || PHASE109G_TARGET_UNIQUE_BUYABLE;
  const combined = Number(
    state.baseline?.combined_buyable
    ?? reconcile?.counts?.combined_buyable_parts
    ?? reconcile?.counts?.archive_combined_buyable_parts
  );
  const distance = Number.isFinite(combined) ? Math.max(0, target - combined) : null;

  return {
    phase: '109G',
    generated_at: new Date(Number(input.now) || Date.now()).toISOString(),
    status: decision?.action === 'RUN' ? 'RUNNING_OR_READY' : (decision?.action || (state.current_batch ? 'RUNNING' : 'IDLE')),
    current_batch: state.current_batch || null,
    last_run: state.last_run || null,
    target_unique_buyable: target,
    combined_buyable_parts: Number.isFinite(combined) ? combined : null,
    distance_to_target: distance,
    new_activations: {
      ebay_nl: state.totals?.new_active_ebay_nl || 0,
      ebay_de: state.totals?.new_active_ebay_de || 0,
      ebay_total: (state.totals?.new_active_ebay_nl || 0) + (state.totals?.new_active_ebay_de || 0),
      amazon: state.totals?.amazon_activated || 0,
      unique_buyable_parts: state.totals?.new_first_buy_links || 0
    },
    api_quota: quota ? {
      remaining: Number.isFinite(Number(quota.remaining)) ? Number(quota.remaining) : null,
      limit: Number.isFinite(Number(quota.limit)) ? Number(quota.limit) : null,
      safety_margin: Number.isFinite(Number(quota.safety_margin)) ? Number(quota.safety_margin) : null,
      reset_at: quota.reset_at || null
    } : null,
    candidates: candidates ? {
      investigated: Number(candidates.investigated) || 0,
      remaining: Number(candidates.remaining) || 0,
      resolved: Number(candidates.resolved) || 0
    } : null,
    needs_evidence: {
      resolved_total: state.totals?.needs_evidence_activated || 0,
      shipping_recovered_total: state.totals?.shipping_recovered || 0
    },
    batches: {
      completed: state.batches_completed || 0,
      failed: state.batches_failed || 0,
      zero_yield_streak: state.zero_yield_streak || 0,
      reprioritizations: state.reprioritizations || 0
    },
    plan: plan ? {
      total_sweeps: plan.total_sweeps ?? null,
      seller_routes: Array.isArray(plan.seller_routes) ? plan.seller_routes.length : null,
      marketplace_counts: plan.marketplace_counts || null,
      generated_at: plan.generated_at || null
    } : null,
    amazon: amazon ? {
      active: amazon.active ?? null,
      activatable: amazon.activatable ?? null,
      blocked: amazon.blocked ?? null
    } : null,
    stop_reason: state.last_stop?.reason || null,
    resume: state.resume || null,
    decision: decision ? { action: decision.action, reason: decision.reason, resume_after: decision.resume_after } : null
  };
}

/**
 * Run batches until a stop condition, the batch limit, or the work is done.
 *
 * All side effects are injected, so the loop is testable without eBay:
 * `runBatch` performs one live batch, `reprioritize` rebuilds the plan and
 * returns `{ routes: number }`, `reconcile` refreshes the measured baseline.
 *
 * @param {Object} options
 * @param {string} options.statePath
 * @param {string} options.lockPath
 * @param {string} [options.statusPath]
 * @param {number} [options.maxBatches]
 * @param {number} [options.safetyMargin]
 * @param {number} [options.target]
 * @param {number} [options.ttlMs]
 * @param {number} [options.now]
 * @param {(ctx: Object) => Promise<Object>} options.runBatch
 * @param {(ctx: Object) => Promise<Object>} [options.reprioritize]
 * @param {(ctx: Object) => Promise<Object>} [options.reconcile]
 * @param {(ctx: Object) => Promise<Object>} [options.amazonAudit]
 * @param {(ctx: Object) => Promise<Object>} [options.quota]
 * @param {(ctx: Object) => Promise<Object>} [options.candidates]
 * @param {boolean} [options.waitForQuota] wait for the quota reset instead of stopping
 * @param {number} [options.maxWaitMs] longest single wait when `waitForQuota` is on
 * @param {number} [options.maxQuotaWaits] how often one run may wait for a reset
 * @param {(ms: number) => Promise<void>} [options.wait] injectable sleep
 * @param {(message: string) => void} [options.logger]
 * @returns {Promise<Object>}
 */
export async function runAutonomousBatches(options = {}) {
  const logger = typeof options.logger === 'function' ? options.logger : () => {};
  const waitForQuota = options.waitForQuota === true;
  const maxWaitMs = Math.max(0, Number(options.maxWaitMs) || 6 * 60 * 60 * 1000);
  const maxQuotaWaits = Math.max(0, Number(options.maxQuotaWaits) || 2);
  const wait = typeof options.wait === 'function'
    ? options.wait
    : ms => new Promise(resolve => setTimeout(resolve, ms));
  let quotaWaits = 0;
  const maxBatches = Math.max(1, Number(options.maxBatches) || 1);
  const safetyMargin = Math.max(0, Number(options.safetyMargin) || 0);
  const target = Number(options.target) || PHASE109G_TARGET_UNIQUE_BUYABLE;
  const now = () => Number(options.now) || Date.now();
  const statePath = options.statePath;
  const lockPath = options.lockPath;
  const statusPath = options.statusPath || path.join(path.dirname(statePath), 'live_status.json');

  const lock = acquireBatchLock(lockPath, {
    ttlMs: Number(options.ttlMs) || DEFAULT_LOCK_TTL_MS,
    now: now(),
    batch_id: 'phase109g_autonomous'
  });
  if (!lock.acquired) {
    const state = loadAutonomousState(statePath);
    const decision = { action: 'STOP', reason: lock.reason, resume_after: null };
    const status = buildLiveStatus({ state, decision, now: now() });
    writeJsonAtomic(statusPath, status);
    return { ran: 0, stopped: lock.reason, held_by: lock.held_by, status };
  }

  let state = loadAutonomousState(statePath);
  const owner = lock.lock.owner;
  const summary = { ran: 0, stopped: null, batches: [], status: null };
  try {
    for (let index = 0; index < maxBatches; index += 1) {
      heartbeatBatchLock(lockPath, { owner, now: now() });
      const quota = typeof options.quota === 'function' ? await options.quota({ state }) : null;
      const reconcile = typeof options.reconcile === 'function' ? await options.reconcile({ state }) : null;
      const combined = Number(
        reconcile?.counts?.combined_buyable_parts
        ?? reconcile?.counts?.archive_combined_buyable_parts
        ?? state.baseline?.combined_buyable
      );
      const decision = decideBatchAction({
        state,
        quota_remaining: quota?.remaining,
        safety_margin: safetyMargin,
        combined_buyable: Number.isFinite(combined) ? combined : undefined,
        target,
        now: now()
      });

      if (decision.action === 'WAIT_QUOTA' && waitForQuota && quotaWaits < maxQuotaWaits) {
        // The eBay quota resets on a fixed moment. Waiting inside the same run
        // is what makes a restart after the reset need no operator command.
        const resumeAt = Date.parse(decision.resume_after || '');
        const waitMs = Number.isFinite(resumeAt) ? Math.max(0, resumeAt - now()) : 0;
        if (waitMs <= maxWaitMs) {
          quotaWaits += 1;
          state = {
            ...state,
            resume: {
              reason: decision.reason,
              at: new Date(now()).toISOString(),
              next_action: 'WAITING_FOR_QUOTA_RESET',
              resume_after: decision.resume_after,
              waited_ms: waitMs
            }
          };
          saveAutonomousState(statePath, state);
          logger(`[109g] waiting ${Math.round(waitMs / 60000)} min for the quota reset (${decision.resume_after})`);
          await wait(waitMs);
          continue;
        }
      }

      if (decision.action === 'STOP' || decision.action === 'WAIT_QUOTA') {
        state = {
          ...state,
          last_stop: { reason: decision.reason, at: new Date(now()).toISOString(), resume_after: decision.resume_after },
          resume: decision.action === 'WAIT_QUOTA'
            ? { reason: decision.reason, at: new Date(now()).toISOString(), next_action: 'RESUME_AFTER_QUOTA_RESET', resume_after: decision.resume_after }
            : null
        };
        summary.stopped = decision.reason;
        break;
      }

      if (decision.action === 'REPRIORITIZE') {
        const rebuilt = typeof options.reprioritize === 'function' ? await options.reprioritize({ state }) : { routes: 0 };
        const routes = Number(rebuilt?.routes) || 0;
        state = {
          ...state,
          reprioritizations: (state.reprioritizations || 0) + 1,
          zero_yield_streak: routes > 0 ? 0 : state.zero_yield_streak,
          last_stop: { reason: decision.reason, at: new Date(now()).toISOString(), rebuilt_routes: routes }
        };
        logger(`[109g] reprioritized: ${routes} new routes`);
        if (routes <= 0) {
          summary.stopped = 'NO_NEW_ROUTES_AFTER_REPRIORITIZATION';
          break;
        }
        continue;
      }

      const batchId = `phase109g_auto_${String((state.batches_completed || 0) + 1).padStart(3, '0')}`;
      state = { ...state, current_batch: { batch_id: batchId, status: 'RUNNING', started_at: new Date(now()).toISOString() } };
      saveAutonomousState(statePath, state);
      logger(`[109g] batch ${batchId} start`);

      let run;
      try {
        run = await options.runBatch({ state, batch_id: batchId, quota, reconcile });
      } catch (error) {
        state = {
          ...state,
          batches_failed: (state.batches_failed || 0) + 1,
          current_batch: null,
          last_stop: { reason: 'BATCH_ERROR', at: new Date(now()).toISOString(), message: String(error?.message || error) }
        };
        summary.stopped = 'BATCH_ERROR';
        break;
      }

      // A run without credentials or without a ready API is not a zero-yield
      // batch: it must never push the runner into reprioritisation.
      if (run?.status === 'BLOCKED_NO_LOCAL_CREDENTIALS' || run?.stopped === 'EBAY_BROWSE_API_NOT_READY') {
        state = {
          ...state,
          current_batch: null,
          last_stop: { reason: 'BLOCKED_NO_CREDENTIALS', at: new Date(now()).toISOString(), missing: run?.missing || null }
        };
        summary.stopped = 'BLOCKED_NO_CREDENTIALS';
        break;
      }

      const amazon = typeof options.amazonAudit === 'function' ? await options.amazonAudit({ state, run }) : null;
      state = applyRunResult(state, run, { amazon_activated: amazon?.newly_activated });
      summary.ran += 1;
      summary.batches.push({
        batch_id: batchId,
        first_buy_links: state.last_run?.new_first_buy_links || 0,
        browse_calls: state.last_run?.browse_calls || 0,
        stopped: run?.stopped || null
      });
      saveAutonomousState(statePath, state);

      const candidates = typeof options.candidates === 'function' ? await options.candidates({ state, run }) : null;
      const status = buildLiveStatus({
        state,
        reconcile: reconcile || null,
        plan: options.plan || null,
        amazon,
        quota,
        candidates,
        decision: { action: 'RUN', reason: null, resume_after: null },
        now: now()
      });
      writeJsonAtomic(statusPath, status);
      summary.status = status;

      if (run?.rate_limited === true) {
        state = {
          ...state,
          last_stop: { reason: 'EBAY_RATE_LIMITED', at: new Date(now()).toISOString(), resume_after: nextQuotaResetIso(now()) },
          resume: { reason: 'EBAY_RATE_LIMITED', at: new Date(now()).toISOString(), next_action: 'RESUME_AFTER_QUOTA_RESET', resume_after: nextQuotaResetIso(now()) }
        };
        summary.stopped = 'EBAY_RATE_LIMITED';
        break;
      }
    }
  } finally {
    releaseBatchLock(lockPath, { owner });
  }

  state = saveAutonomousState(statePath, state);
  const finalDecision = summary.stopped
    ? { action: summary.stopped === 'EBAY_RATE_LIMITED' ? 'WAIT_QUOTA' : 'STOP', reason: summary.stopped, resume_after: state.resume?.resume_after || null }
    : { action: 'RUN', reason: null, resume_after: null };
  summary.status = buildLiveStatus({ state, decision: finalDecision, now: now() });
  writeJsonAtomic(statusPath, summary.status);
  return summary;
}
