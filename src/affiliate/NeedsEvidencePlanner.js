/**
 * src/affiliate/NeedsEvidencePlanner.js
 *
 * Phase 109G — order the NEEDS_EVIDENCE pool by what the cheapest next step is.
 *
 * The recovery already reuses stored evidence before it spends a Browse call.
 * What it did not do is choose *which* candidate gets the next call: candidates
 * were handled in checkpoint order, so a candidate that already has usable
 * stored evidence could wait behind a candidate that needs a fresh search, and
 * a bounded budget could stop before the free resolutions were reached.
 *
 * This module names the tier of every candidate. The engine sorts on it, so
 * every zero-call resolution happens first and activations per call go up.
 * A tier never weakens a gate: it only changes the order.
 */

export const EVIDENCE_TIER = Object.freeze({
  COVERED_BY_ACTIVE: 0,
  STORED_DETAIL_READY: 1,
  SHARED_PART_EVIDENCE: 2,
  SHIPPING_EVIDENCE_STORED: 3,
  NEEDS_GET_ITEM: 4,
  NO_ITEM_REFERENCE: 5,
  KNOWN_UNAVAILABLE: 6
});

export const EVIDENCE_TIER_LABEL = Object.freeze({
  0: 'COVERED_BY_ACTIVE',
  1: 'STORED_DETAIL_READY',
  2: 'SHARED_PART_EVIDENCE',
  3: 'SHIPPING_EVIDENCE_STORED',
  4: 'NEEDS_GET_ITEM',
  5: 'NO_ITEM_REFERENCE',
  6: 'KNOWN_UNAVAILABLE'
});

function safeCall(fn, fallback = null) {
  if (typeof fn !== 'function') return fallback;
  try {
    return fn();
  } catch {
    return fallback;
  }
}

/**
 * @param {Array<Object>} candidates
 * @param {Object} context
 * @param {Set<string>|Array<string>} [context.activeParts]
 * @param {(partNumber: string) => string} context.normalizePart
 * @param {(candidate: Object) => string} context.candidateKey
 * @param {(itemId: string) => Object|null} [context.getStoredDetail]
 * @param {(itemId: string) => Object|null} [context.getUnavailable]
 * @param {(itemId: string, marketplace: string) => Object|null} [context.getShipping]
 * @param {(candidate: Object, detail: Object|null) => boolean} [context.isDetailUsable]
 * @param {Object} [context.resolutions]
 * @returns {{ ordered: Array<Object>, tiers: Object, zero_call_ready: number, shared_part_evidence: number }}
 */
export function planCandidateOrder(candidates, context = {}) {
  const list = Array.isArray(candidates) ? candidates : [];
  const normalizePart = typeof context.normalizePart === 'function' ? context.normalizePart : value => String(value || '').toUpperCase();
  const candidateKey = typeof context.candidateKey === 'function' ? context.candidateKey : () => '';
  const activeParts = context.activeParts instanceof Set
    ? context.activeParts
    : new Set(Array.from(context.activeParts || [], normalizePart));
  const resolutions = context.resolutions && typeof context.resolutions === 'object' ? context.resolutions : {};
  const isDetailUsable = typeof context.isDetailUsable === 'function' ? context.isDetailUsable : () => true;

  const tiers = {};
  const enriched = [];
  // Usable detail per part number, so a second candidate of the same part can
  // reuse the first candidate's stored listing evidence without a call.
  const detailByPart = new Map();

  for (const candidate of list) {
    const part = normalizePart(candidate?.part_number);
    const marketplace = String(candidate?.marketplace || candidate?.marketplaceId || '').toUpperCase();
    const itemId = candidate?.item_id || null;
    const key = candidateKey(candidate);
    const previous = resolutions[key] || null;
    const detail = itemId ? safeCall(() => context.getStoredDetail(itemId), null) : null;
    const detailUsable = Boolean(detail) && Boolean(safeCall(() => isDetailUsable(candidate, detail), true));
    const unavailable = itemId ? safeCall(() => context.getUnavailable(itemId), null) : null;
    const shipping = itemId ? safeCall(() => context.getShipping(itemId, marketplace), null) : null;

    let tier;
    let sharedFrom = null;
    if (part && activeParts.has(part)) {
      tier = EVIDENCE_TIER.COVERED_BY_ACTIVE;
    } else if (detailUsable) {
      tier = EVIDENCE_TIER.STORED_DETAIL_READY;
    } else if (part && detailByPart.has(part)) {
      tier = EVIDENCE_TIER.SHARED_PART_EVIDENCE;
      sharedFrom = detailByPart.get(part);
    } else if (shipping) {
      tier = EVIDENCE_TIER.SHIPPING_EVIDENCE_STORED;
    } else if (!itemId) {
      tier = EVIDENCE_TIER.NO_ITEM_REFERENCE;
    } else if (unavailable) {
      tier = EVIDENCE_TIER.KNOWN_UNAVAILABLE;
    } else {
      tier = EVIDENCE_TIER.NEEDS_GET_ITEM;
    }

    if (part && detailUsable && !detailByPart.has(part)) detailByPart.set(part, candidate);
    tiers[EVIDENCE_TIER_LABEL[tier]] = (tiers[EVIDENCE_TIER_LABEL[tier]] || 0) + 1;
    enriched.push({ candidate, tier, part, sharedFrom, previous });
  }

  // Stable sort: tier first, original checkpoint order inside a tier.
  const ordered = enriched
    .map((entry, index) => ({ ...entry, index }))
    .sort((a, b) => (a.tier - b.tier) || (a.index - b.index))
    .map(entry => ({
      ...entry.candidate,
      evidence_tier: EVIDENCE_TIER_LABEL[entry.tier],
      ...(entry.sharedFrom && entry.sharedFrom.item_id !== entry.candidate.item_id
        ? { reuse_item_id: entry.sharedFrom.item_id }
        : {})
    }));

  const zeroCallReady = enriched.filter(entry => entry.tier <= EVIDENCE_TIER.SHIPPING_EVIDENCE_STORED).length;
  const sharedPartEvidence = enriched.filter(entry => entry.tier === EVIDENCE_TIER.SHARED_PART_EVIDENCE).length;
  return { ordered, tiers, zero_call_ready: zeroCallReady, shared_part_evidence: sharedPartEvidence };
}
