/**
 * src/affiliate/AmazonCandidateAudit.js
 *
 * Phase 109F — audits the authorized Amazon.nl / Amazon.de candidates without
 * activating anything.
 *
 * The Amazon activation path is unchanged: only a record that already passed the
 * Two-Gate verification (identity + confirmed NL delivery) may become ACTIVE,
 * and a part that still has no active offer needs *new* evidence before it can.
 * This module therefore reports, per candidate, why it is not active, so the
 * next batch spends its effort on evidence instead of re-checking proven data.
 *
 * @module AmazonCandidateAudit
 */

export const AMAZON_BLOCKER = Object.freeze({
  SHIPPING_UNCONFIRMED: 'SHIPPING_UNCONFIRMED',
  NOT_ONE_TO_ONE: 'NOT_ONE_TO_ONE',
  RESEARCH_REQUIRED: 'RESEARCH_REQUIRED',
  SUSPENDED: 'SUSPENDED',
  NO_ASIN: 'NO_ASIN'
});

const CONFIRMED_SHIPPING = new Set(['SHIPS_TO_NL_CONFIRMED', 'CONFIRMED', 'SHIPPING_CONFIRMED']);

function isConfirmedShipping(record = {}) {
  const status = String(record.shipping_to_nl_status || '').toUpperCase();
  if (CONFIRMED_SHIPPING.has(status)) return true;
  const evidence = record.shipping_evidence || record.shipping_evidence_nl || null;
  return Boolean(evidence && evidence.confirmed === true);
}

/**
 * @param {Object} registry parsed verified_amazon_registry.json
 * @returns {Object} counts, activatable candidates and per-blocker breakdown
 */
export function analyzeAmazonCandidates(registry = {}) {
  const offers = Array.isArray(registry?.offers) ? registry.offers : [];
  const byStatus = {};
  const activatable = [];
  const blocked = {
    [AMAZON_BLOCKER.SHIPPING_UNCONFIRMED]: 0,
    [AMAZON_BLOCKER.NOT_ONE_TO_ONE]: 0,
    [AMAZON_BLOCKER.RESEARCH_REQUIRED]: 0,
    [AMAZON_BLOCKER.SUSPENDED]: 0,
    [AMAZON_BLOCKER.NO_ASIN]: 0
  };
  const asinsByPart = new Map();

  for (const offer of offers) {
    const status = String(offer?.status || 'UNKNOWN').toUpperCase();
    byStatus[status] = (byStatus[status] || 0) + 1;
    const part = String(offer?.part_number || '');
    if (part && offer?.asin) {
      if (!asinsByPart.has(part)) asinsByPart.set(part, new Set());
      asinsByPart.get(part).add(offer.asin);
    }
    if (status === 'ACTIVE') continue;
    if (!offer?.asin) {
      blocked[AMAZON_BLOCKER.NO_ASIN] += 1;
      continue;
    }
    if (status === 'SUSPENDED') {
      blocked[AMAZON_BLOCKER.SUSPENDED] += 1;
      continue;
    }
    if (status === 'RESEARCH_REQUIRED') {
      blocked[AMAZON_BLOCKER.RESEARCH_REQUIRED] += 1;
      continue;
    }
    // VERIFIED (or any other inactive, non-suspended record): Two-Gate still
    // requires confirmed NL delivery. Without it the record stays inactive.
    if (!isConfirmedShipping(offer)) {
      const reason = String(offer?.status_reason || '');
      if (/geen exacte 1:1|not a 1:1|no exact 1:1/i.test(reason)) blocked[AMAZON_BLOCKER.NOT_ONE_TO_ONE] += 1;
      else blocked[AMAZON_BLOCKER.SHIPPING_UNCONFIRMED] += 1;
      continue;
    }
    activatable.push({
      part_number: part || null,
      asin: offer.asin,
      marketplace: offer.marketplace || null,
      status,
      direct_affiliate_url: offer.direct_affiliate_url || null,
      verification_date: offer.verification_date || null
    });
  }

  const alternativeAsins = [];
  for (const [part, asins] of asinsByPart.entries()) {
    if (asins.size > 1) alternativeAsins.push({ part_number: part, asin_count: asins.size });
  }

  return {
    total_registered: offers.length,
    by_status: byStatus,
    active: byStatus.ACTIVE || 0,
    active_nl: offers.filter(o => o?.status === 'ACTIVE' && /nl$/i.test(String(o?.marketplace || ''))).length,
    active_de: offers.filter(o => o?.status === 'ACTIVE' && /de$/i.test(String(o?.marketplace || ''))).length,
    active_unique_parts: new Set(offers.filter(o => o?.status === 'ACTIVE').map(o => String(o.part_number || ''))).size,
    activatable: activatable.length,
    activatable_candidates: activatable,
    blocked,
    blocked_total: Object.values(blocked).reduce((sum, value) => sum + value, 0),
    partial_asin_families: alternativeAsins.length,
    policy: 'TWO_GATE_UNCHANGED_NO_ACTIVATION_WITHOUT_CONFIRMED_NL_SHIPPING'
  };
}
