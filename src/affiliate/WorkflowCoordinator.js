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
  const safeRemaining = Number.isFinite(Number(remainingQuota)) ? Math.max(0, Math.floor(Number(remainingQuota))) : 0;
  const safeLimit = Number.isFinite(Number(limit)) ? Math.max(0, Math.floor(Number(limit))) : 5000;
  const reserve = Math.max(0, Math.floor(Number(safetyReserve) || 0));
  const siblingDeduction = Math.max(0, Math.floor(Number(recentSiblingCallsUsed) || 0));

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
