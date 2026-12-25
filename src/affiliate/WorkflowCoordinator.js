/**
 * src/affiliate/WorkflowCoordinator.js
 *
 * Wave 8N §2-§3 — Shared eBay quota coordination, yield-weighted dynamic
 * call allocation, and lossless parallel store reconciliation across
 * automated GitHub Actions commercial workflows.
 *
 * Uses the existing `EbayOfferStore` canonical rules (`toCanonicalEbayOffer`
 * & `mergeEbayOfferRecord`) rather than duplicating matching/activation logic.
 */

import { PartNormalizer } from '../parts/PartNormalizer.js';
import {
  EBAY_OFFER_STORE_SCHEMA_VERSION,
  ebayOfferKey,
  mergeEbayOfferRecord,
  toCanonicalEbayOffer
} from './EbayOfferStore.js';
import { SHIPPING_STATUS } from './EbayShippingEvidence.js';
import { MATCH_TYPES } from './OfferEvidenceMatcher.js';
import { COMMITTED_EBAY_CAMPAIGN_ID } from './MarketContext.js';
import {
  COMPLETED_COMMERCIAL_OUTCOMES,
  EBAY_DAILY_RUN_OUTCOMES,
  PENDING_PUBLICATION_OUTCOMES,
  evaluateWindowCommercialFailures,
  findDailyRunOutcome,
  resolveQuotaWindowStart
} from './DailyRunLedger.js';

export const DEFAULT_SAFETY_QUOTA_RESERVE = 400;

/**
 * Dynamically allocates available eBay Browse calls across existing high-yield
 * channels, weighted by measured first-buyable-parts-per-call yield while
 * protecting a mandatory quota reserve and coordinating across concurrent workflows.
 *
 * @param {Object} params
 * @param {number} params.remainingQuota
 * @param {number} [params.limit=5000]
 * @param {number} [params.safetyReserve=400]
 * @param {number} [params.requestedCap=Infinity]
 * @param {number} [params.recentSiblingCallsUsed=0]
 * @param {Object} [params.historicalYield]
 * @returns {Object}
 */
export function allocateDailyWorkflowBudget({
  remainingQuota,
  limit = 5000,
  safetyReserve = DEFAULT_SAFETY_QUOTA_RESERVE,
  requestedCap = Infinity,
  recentSiblingCallsUsed = 0,
  historicalYield = null
} = {}) {
  // Wave 10H: unknown remaining quota is not available quota. Never fall back
  // to the full batch budget when the API quota state is missing or invalid.
  const remainingRaw = remainingQuota;
  const remainingKnown = remainingRaw !== null && remainingRaw !== undefined && remainingRaw !== ''
    && typeof remainingRaw !== 'boolean' && Number.isFinite(Number(remainingRaw));
  const safeRemaining = remainingKnown ? Math.max(0, Math.floor(Number(remainingRaw))) : 0;
  const safeLimit = Number.isFinite(Number(limit)) && limit !== null && limit !== '' ? Math.max(0, Math.floor(Number(limit))) : 5000;
  const reserve = Math.max(0, Math.floor(Number(safetyReserve) || 0));
  const siblingDeduction = Math.max(0, Math.floor(Number(recentSiblingCallsUsed) || 0));
  if (!remainingKnown) {
    return {
      status: 'QUOTA_UNKNOWN',
      remaining_quota: null,
      limit: safeLimit,
      safety_reserve: reserve,
      sibling_deduction: siblingDeduction,
      usable_after_reserve: 0,
      total_budget: 0,
      allocations: {
        proven_seller_sweep: 0,
        dual_market_shipping_sync: 0,
        evidence_recovery: 0
      },
      weights: {
        proven_seller_sweep: 0,
        dual_market_shipping_sync: 0,
        evidence_recovery: 0
      }
    };
  }

  const usableAfterReserve = Math.max(0, safeRemaining - reserve - siblingDeduction);
  const hardCap = Number.isFinite(Number(requestedCap)) && Number(requestedCap) >= 0
    ? Math.floor(Number(requestedCap))
    : usableAfterReserve;
  const totalBudget = Math.min(usableAfterReserve, hardCap);

  if (totalBudget <= 0) {
    return {
      status: safeRemaining <= reserve ? 'RESERVE_PROTECTED' : 'BUDGET_ZERO',
      remaining_quota: safeRemaining,
      limit: safeLimit,
      safety_reserve: reserve,
      sibling_deduction: siblingDeduction,
      usable_after_reserve: usableAfterReserve,
      total_budget: 0,
      allocations: {
        proven_seller_sweep: 0,
        dual_market_shipping_sync: 0,
        evidence_recovery: 0
      },
      weights: {
        proven_seller_sweep: 0,
        dual_market_shipping_sync: 0,
        evidence_recovery: 0
      }
    };
  }

  // Yield scores: new buyable parts discovered per Browse call. Defaults
  // reflect measured Wave 8I-8M performance (PROVEN_SELLER & Dual Market
  // shipping sweeps outperform cold part-by-part gap searches).
  const ySeller = Math.max(0.05, Number(historicalYield?.proven_seller_yield) || 0.40);
  const yDual = Math.max(0.05, Number(historicalYield?.dual_market_yield) || 0.35);
  const yRecovery = Math.max(0.02, Number(historicalYield?.evidence_recovery_yield) || 0.15);
  const ySum = ySeller + yDual + yRecovery;

  const wSeller = ySeller / ySum;
  const wDual = yDual / ySum;
  const wRecovery = yRecovery / ySum;

  const sellerCalls = Math.floor(totalBudget * wSeller);
  const dualCalls = Math.floor(totalBudget * wDual);
  const recoveryCalls = Math.max(0, totalBudget - sellerCalls - dualCalls);

  return {
    status: 'ALLOCATED',
    remaining_quota: safeRemaining,
    limit: safeLimit,
    safety_reserve: reserve,
    sibling_deduction: siblingDeduction,
    usable_after_reserve: usableAfterReserve,
    total_budget: totalBudget,
    allocations: {
      proven_seller_sweep: sellerCalls,
      dual_market_shipping_sync: dualCalls,
      evidence_recovery: recoveryCalls
    },
    weights: {
      proven_seller_sweep: Number(wSeller.toFixed(4)),
      dual_market_shipping_sync: Number(wDual.toFixed(4)),
      evidence_recovery: Number(wRecovery.toFixed(4))
    }
  };
}

/**
 * Losslessly reconciles two eBay offer arrays (e.g., base branch + incoming PR
 * branch after parallel automation commits) without ever dropping ACTIVE offers
 * or discarding per-country NL/DE shipping confirmations.
 *
 * @param {Array<Object>} baseOffers
 * @param {Array<Object>} incomingOffers
 * @param {Object} [options]
 * @returns {{ offers: Array<Object>, metrics: { total: number, active: number }, stats: { base_count: number, incoming_count: number, added: number, enriched: number, preserved: number, conflicts: number } }}
 */
export function reconcileEbayOfferArrays(baseOffers = [], incomingOffers = [], options = {}) {
  const now = options.now || new Date().toISOString();
  const campaignId = String(options.campaignId || process.env.EBAY_EPN_CAMPAIGN_ID || COMMITTED_EBAY_CAMPAIGN_ID);
  const merged = new Map();

  const normalizeKey = (rec) => {
    const pn = PartNormalizer.normalizePartNumber(rec.part_number) || rec.part_number;
    return ebayOfferKey(rec.item_id, rec.marketplace || rec.marketplaceId, pn);
  };

  for (const raw of (Array.isArray(baseOffers) ? baseOffers : [])) {
    if (!raw || typeof raw !== 'object' || !raw.item_id) continue;
    const key = normalizeKey(raw);
    if (!merged.has(key)) merged.set(key, raw);
  }

  const baseCount = merged.size;
  let added = 0;
  let enriched = 0;
  let conflictsTotal = 0;

  for (const rawIncoming of (Array.isArray(incomingOffers) ? incomingOffers : [])) {
    if (!rawIncoming || typeof rawIncoming !== 'object' || !rawIncoming.item_id) continue;
    const canonical = toCanonicalEbayOffer(rawIncoming, { campaignId }) || rawIncoming;
    if (!canonical.item_id) continue;
    // Preserve unverified NEEDS_EVIDENCE state instead of letting canonical coercion
    // turn omitted market booleans into synthetic DOES_NOT_SHIP (false).
    if (canonical.ships_to_de === false && rawIncoming.ships_to_de !== false && !rawIncoming.shipping_status_de) {
      canonical.ships_to_de = rawIncoming.ships_to_de ?? null;
    }
    if (canonical.ships_to_nl === false && rawIncoming.ships_to_nl !== false && !rawIncoming.shipping_status) {
      canonical.ships_to_nl = rawIncoming.ships_to_nl ?? null;
    }
    const key = normalizeKey(canonical);
    const prev = merged.get(key);
    if (!prev) {
      merged.set(key, canonical);
      added += 1;
      continue;
    }

    const { record, conflicts } = mergeEbayOfferRecord(prev, canonical, now);
    conflictsTotal += conflicts.length;

    // Preserve strongest confirmed market flags & URLs from either branch.
    if (prev.ships_to_nl === true && record.ships_to_nl !== true) {
      record.ships_to_nl = true;
      record.shipping_status = prev.shipping_status || SHIPPING_STATUS.CONFIRMED;
      record.shipping_evidence = prev.shipping_evidence || record.shipping_evidence;
      record.affiliate_url_nl = prev.affiliate_url_nl || record.affiliate_url_nl;
      record.last_shipping_verified_nl = prev.last_shipping_verified_nl || record.last_shipping_verified_nl;
    }
    if (prev.ships_to_de === true && record.ships_to_de !== true) {
      record.ships_to_de = true;
      record.shipping_status_de = prev.shipping_status_de || 'SHIPS_TO_DE_CONFIRMED';
      record.shipping_evidence_de = prev.shipping_evidence_de || record.shipping_evidence_de;
      record.affiliate_url_de = prev.affiliate_url_de || record.affiliate_url_de;
      record.last_shipping_verified_de = prev.last_shipping_verified_de || record.last_shipping_verified_de;
    }
    if (prev.status === 'ACTIVE' && record.status !== 'ACTIVE' && rawIncoming.status !== 'RETRACTED' && rawIncoming.status !== 'SUSPENDED') {
      record.status = 'ACTIVE';
    }
    const stripUpdatedAt = (obj) => {
      const copy = { ...obj };
      delete copy.updated_at;
      return JSON.stringify(copy);
    };
    if (stripUpdatedAt(prev) === stripUpdatedAt(record)) {
      merged.set(key, prev);
    } else {
      merged.set(key, record);
      enriched += 1;
    }
  }

  const offers = [...merged.values()];
  const active = offers.filter((o) => o && o.status === 'ACTIVE').length;

  return {
    schema_version: EBAY_OFFER_STORE_SCHEMA_VERSION,
    updated_at: now,
    campaign_id: campaignId,
    policy: {
      activatable_match_types: [
        MATCH_TYPES.EXACT_MPN,
        MATCH_TYPES.EXACT_PART_NUMBER_WITH_CORROBORATION,
        MATCH_TYPES.VERIFIED_REPLACEMENT
      ],
      requires_shipping: SHIPPING_STATUS.CONFIRMED,
      commerce_disclosure: 'sponsored nofollow noopener'
    },
    metrics: {
      total: offers.length,
      active
    },
    offers,
    stats: {
      base_count: baseCount,
      incoming_count: Array.isArray(incomingOffers) ? incomingOffers.length : 0,
      added,
      enriched,
      preserved: Math.max(0, baseCount - enriched),
      conflicts: conflictsTotal
    }
  };
}

/**
 * Classifies one GitHub Actions run of the eBay daily workflow. The class is
 * the outcome, not the job conclusion: a skipped or audit-only invocation also
 * finishes with `conclusion: success`.
 *
 * @param {Object} run
 * @returns {string} one of EBAY_DAILY_RUN_OUTCOMES
 */
export function classifyWorkflowRun(run) {
  if (!run || typeof run !== 'object') return EBAY_DAILY_RUN_OUTCOMES.FAILED;
  const conclusion = String(run.conclusion || '').toLowerCase();
  if (conclusion === 'skipped' || conclusion === 'cancelled' || conclusion === 'neutral') {
    return EBAY_DAILY_RUN_OUTCOMES.SKIPPED;
  }
  if (run.status && run.status !== 'completed') return EBAY_DAILY_RUN_OUTCOMES.RELEASE_PENDING;
  if (conclusion !== 'success') return EBAY_DAILY_RUN_OUTCOMES.FAILED;
  const title = String(run.displayTitle || run.name || '').toLowerCase();
  if (/\baudit\b|skip_live_api|recovery[- ]only/.test(title)) return EBAY_DAILY_RUN_OUTCOMES.AUDIT_ONLY;
  // Older run records carry no event; the workflow is schedule-first, so an
  // unlabelled successful run is treated as a scheduled commercial run.
  const event = String(run.event || 'schedule');
  // Wave 10G: non-audit workflow_dispatch runs are commercial dispatches from
  // the watchdog/Render and must count as a completed commercial run.
  if (event === 'schedule' || event === 'workflow_dispatch') return EBAY_DAILY_RUN_OUTCOMES.COMMERCIAL_RUN_COMPLETED;
  return EBAY_DAILY_RUN_OUTCOMES.AUDIT_ONLY;
}

/**
 * Evaluates whether an eBay dual-market workflow invocation should run, and in
 * which mode, for the current eBay quota window (starting at 08:00 UTC).
 *
 * Wave 10B §7: only a recorded COMMERCIAL_* outcome blocks a second commercial
 * batch. An audit-only, recovery-only or skipped invocation never blocks a
 * commercial run, never counts as a completed batch and never authorises extra
 * API calls. A failed GitHub query fails closed. A batch whose only remaining
 * step is publication is restored without live API calls.
 *
 * @param {Object} [params]
 * @param {Array<Object>} [params.runs]
 * @param {string} [params.eventName='schedule']
 * @param {boolean} [params.forceRun=false]
 * @param {boolean} [params.skipLiveApi=false]
 * @param {string} [params.recoverRunIds='']
 * @param {Date|number|string} [params.now]
 * @param {number} [params.resetHourUtc=8]
 * @param {number|string|null} [params.currentRunId=null]
 * @param {boolean} [params.auditOnly=false]
 * @param {string|null} [params.queryError=null]
 * @param {Array<Object>|Object|null} [params.ledger=null]
 * @param {number|null} [params.storeActiveCount=null]
 * @returns {Object}
 */
export function evaluateDailyRunGuard({
  runs = [],
  eventName = 'schedule',
  forceRun = false,
  skipLiveApi = false,
  recoverRunIds = '',
  now = new Date(),
  resetHourUtc = 8,
  currentRunId = null,
  auditOnly = false,
  queryError = null,
  ledger = null,
  storeActiveCount = null
} = {}) {
  const nowDate = now instanceof Date ? now : new Date(now || Date.now());
  const windowStart = resolveQuotaWindowStart(nowDate, resetHourUtc);
  const windowStartMs = windowStart.getTime();
  const windowStartIso = windowStart.toISOString();
  const currentIdStr = currentRunId != null ? String(currentRunId) : null;

  const ledgerRecords = (Array.isArray(ledger) ? ledger : (Array.isArray(ledger?.records) ? ledger.records : []));
  const windowRecord = findDailyRunOutcome(ledgerRecords, windowStartIso);
  // Wave 10K: evaluate every commercial FAILED record in the window. Later
  // audit, recovery-only or publication records never mask an earlier failure.
  const failureEvaluation = evaluateWindowCommercialFailures(ledgerRecords, windowStartIso);

  const runsInWindow = (Array.isArray(runs) ? runs : []).filter((r) => {
    if (!r || typeof r !== 'object') return false;
    const rid = r.databaseId ?? r.id ?? null;
    if (currentIdStr && rid != null && String(rid) === currentIdStr) return false;
    const createdMs = Date.parse(r.createdAt || r.created_at || '');
    return Number.isFinite(createdMs) && createdMs >= windowStartMs;
  });
  const runOutcomes = runsInWindow.map(run => ({ run, outcome: classifyWorkflowRun(run) }));
  const completedRunIds = runOutcomes
    .filter(entry => COMPLETED_COMMERCIAL_OUTCOMES.includes(entry.outcome))
    .map(entry => entry.run.databaseId ?? entry.run.id)
    .filter(id => id != null);

  const base = {
    window_start_utc: windowStartIso,
    mode: 'NONE',
    skip_live_api: false,
    recover_run_ids: [],
    window_outcome: windowRecord?.outcome || null,
    window_record: windowRecord || null,
    matching_success_run_ids: [],
    run_outcomes: runOutcomes.map(entry => ({
      run_id: entry.run.databaseId ?? entry.run.id ?? null,
      outcome: entry.outcome,
      event: entry.run.event || null,
      conclusion: entry.run.conclusion || null
    }))
  };

  if (forceRun) {
    return { ...base, should_run: true, mode: 'COMMERCIAL', reason: 'FORCE_RUN_ENABLED' };
  }

  // Wave 10J: explicit artifact recovery always wins over an audit flag. A
  // recovery never spends live API quota, even when the dispatcher also sets
  // skip_live_api, so existing results can be restored without a new batch.
  const explicitRecovery = String(recoverRunIds || '').trim();
  if (explicitRecovery) {
    return {
      ...base,
      should_run: true,
      mode: 'RECOVERY',
      skip_live_api: true,
      recover_run_ids: explicitRecovery.split(',').map(id => id.trim()).filter(Boolean),
      reason: 'RECOVERY_ONLY_NO_LIVE_API'
    };
  }

  // An audit never spends quota, so it is always allowed and never blocks a
  // later commercial batch.
  if (skipLiveApi || auditOnly) {
    return {
      ...base,
      should_run: true,
      mode: 'AUDIT',
      skip_live_api: true,
      reason: 'AUDIT_ONLY_NO_COMMERCIAL_CREDIT'
    };
  }

  // A batch that finished but did not land yet: restore the publication from
  // its artifact, never a second live batch.
  if (windowRecord && PENDING_PUBLICATION_OUTCOMES.includes(windowRecord.outcome)) {
    const publishedAfter = Number(windowRecord.active_offers_after);
    const alreadyPublished = Number.isFinite(Number(storeActiveCount))
      && Number.isFinite(publishedAfter)
      && Number(storeActiveCount) >= publishedAfter;
    if (alreadyPublished) {
      return {
        ...base,
        should_run: false,
        reason: 'COMMERCIAL_RUN_ALREADY_PUBLISHED_IN_QUOTA_WINDOW',
        matching_success_run_ids: windowRecord.run_id ? [String(windowRecord.run_id)] : []
      };
    }
    return {
      ...base,
      should_run: true,
      mode: 'PUBLICATION_RECOVERY',
      skip_live_api: true,
      recover_run_ids: windowRecord.run_id ? [String(windowRecord.run_id)] : [],
      reason: 'PUBLICATION_RECOVERY_WITHOUT_LIVE_API'
    };
  }

  if (windowRecord && COMPLETED_COMMERCIAL_OUTCOMES.includes(windowRecord.outcome)) {
    return {
      ...base,
      should_run: false,
      reason: 'DAILY_RUN_ALREADY_COMPLETED_IN_QUOTA_WINDOW',
      matching_success_run_ids: windowRecord.run_id ? [String(windowRecord.run_id)] : []
    };
  }

  // Wave 10K: a recorded commercial FAILED outcome blocks a new batch unless
  // the ledger proves zero API usage. Unknown or positive consumption fails closed.
  if (failureEvaluation.classification === 'AFTER_API') {
    return {
      ...base,
      should_run: false,
      reason: 'GUARD_FAILED_AFTER_API_USE',
      window_outcome: EBAY_DAILY_RUN_OUTCOMES.FAILED,
      window_record: failureEvaluation.record,
      failure_records_in_window: failureEvaluation.records
    };
  }
  if (failureEvaluation.classification === 'UNKNOWN_API') {
    return {
      ...base,
      should_run: false,
      reason: 'GUARD_FAILED_WITHOUT_API_EVIDENCE',
      window_outcome: EBAY_DAILY_RUN_OUTCOMES.FAILED,
      window_record: failureEvaluation.record,
      failure_records_in_window: failureEvaluation.records
    };
  }
  if (failureEvaluation.classification === 'BEFORE_API') {
    if (failureEvaluation.counts.before_api > 1) {
      return {
        ...base,
        should_run: false,
        reason: 'GUARD_FAILED_RETRY_EXHAUSTED',
        window_outcome: EBAY_DAILY_RUN_OUTCOMES.FAILED,
        window_record: failureEvaluation.record,
        failure_records_in_window: failureEvaluation.records
      };
    }
    return {
      ...base,
      should_run: true,
      mode: 'COMMERCIAL',
      reason: 'RETRY_FAILED_BEFORE_API',
      window_outcome: EBAY_DAILY_RUN_OUTCOMES.FAILED,
      window_record: failureEvaluation.record,
      failure_records_in_window: failureEvaluation.records
    };
  }

  if (queryError) {
    return {
      ...base,
      should_run: false,
      reason: 'GUARD_QUERY_FAILED_FAIL_CLOSED',
      query_error: String(queryError)
    };
  }

  // Without a durable ledger record, a failed run may already have consumed
  // API quota. Fail closed so a queued second dispatch never starts another
  // commercial batch in the same window.
  if (!windowRecord && runOutcomes.some(entry => entry.outcome === EBAY_DAILY_RUN_OUTCOMES.FAILED)) {
    return {
      ...base,
      should_run: false,
      reason: 'GUARD_RUN_FAILED_WITHOUT_LEDGER'
    };
  }

  if (windowRecord && windowRecord.outcome === EBAY_DAILY_RUN_OUTCOMES.SKIPPED) {
    return { ...base, should_run: true, mode: 'COMMERCIAL', reason: 'MISSED_OR_PENDING_DAILY_RUN' };
  }

  // Bootstrap: without any durable ledger record the GitHub history is the only
  // signal. A successful scheduled run then still counts as commercial; a
  // skipped or audit run never does.
  if (!windowRecord && completedRunIds.length > 0) {
    return {
      ...base,
      should_run: false,
      reason: 'DAILY_RUN_ALREADY_COMPLETED_IN_QUOTA_WINDOW',
      matching_success_run_ids: completedRunIds
    };
  }

  return { ...base, should_run: true, mode: 'COMMERCIAL', reason: 'MISSED_OR_PENDING_DAILY_RUN' };
}
