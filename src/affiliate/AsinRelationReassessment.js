/**
 * src/affiliate/AsinRelationReassessment.js
 *
 * Phase 121A — reassess the Wave 10D ASIN-relation-only candidates under the
 * current practical matching policy (Phase 116, Route B).
 *
 * Under the older rules these candidates passed every check except the
 * independent ASIN relation document. Route B no longer requires that external
 * document when the dated Amazon listing itself names the exact canonical part
 * number and a physical product type. This module only classifies and selects;
 * `evaluateAmazonCandidate`, Two-Gate and the registry still decide every
 * activation. No I/O, no network, no invented facts.
 */

import { EVIDENCE_ROUTES, independentRelationEvidence } from './AmazonMatchingPolicy.js';

export const REASSESSMENT_PRIORITY = Object.freeze({
  FIRST_BUY_LINK: 'FIRST_BUY_LINK',
  FIRST_AMAZON_LINK: 'FIRST_AMAZON_LINK',
  EXTRA_AMAZON_OFFER: 'EXTRA_AMAZON_OFFER'
});

export const REASSESSMENT_MAX_BATCH = 15;

const PRIORITY_ORDER = Object.freeze({
  [REASSESSMENT_PRIORITY.FIRST_BUY_LINK]: 0,
  [REASSESSMENT_PRIORITY.FIRST_AMAZON_LINK]: 1,
  [REASSESSMENT_PRIORITY.EXTRA_AMAZON_OFFER]: 2
});

const compact = value => String(value ?? '').replace(/[^0-9]/g, '');

/** Stable candidate key: part|marketplace|asin. */
export function releaseCandidateKey(candidate = {}) {
  return [
    compact(candidate.part_number),
    String(candidate.marketplace || '').trim().toLowerCase(),
    String(candidate.asin || '').trim().toUpperCase()
  ].join('|');
}

/**
 * True when a candidate is READY through Route B (the dated Amazon listing)
 * and has no independent ASIN-relation document (Route A). Exactly the group
 * that the pre-Phase-116 policy blocked on the ASIN relation only.
 *
 * @param {Object} input
 * @param {Object} input.candidate
 * @param {Object} input.evaluation result of evaluateAmazonCandidate()
 * @returns {boolean}
 */
export function isAsinRelationOnlyCandidate(input = {}) {
  const { candidate, evaluation } = input;
  if (!candidate || !evaluation) return false;
  if (evaluation.status !== 'READY_FOR_ACTIVATION') return false;
  const route = evaluation.evidence?.evidence_route
    || evaluation.offer?.evidence_route
    || null;
  if (route !== EVIDENCE_ROUTES.AMAZON_LISTING_COMPATIBLE) return false;
  return !independentRelationEvidence(candidate).ok;
}

/**
 * Acquisition value of one production-ready candidate, measured against the
 * live production buyable snapshot. Presence only; no score is invented.
 *
 * @param {Object} input
 * @param {string} input.partNumber
 * @param {Iterable<string>|Set<string>} [input.buyableParts]
 * @param {Object<string, string[]>} [input.marketplaceByPart]
 * @returns {string} one of REASSESSMENT_PRIORITY
 */
export function classifyAcquisitionPriority(input = {}) {
  const part = compact(input.partNumber);
  const buyable = input.buyableParts instanceof Set
    ? input.buyableParts
    : new Set(Array.from(input.buyableParts || [], compact));
  if (!buyable.has(part)) return REASSESSMENT_PRIORITY.FIRST_BUY_LINK;
  const markets = Array.isArray(input.marketplaceByPart?.[part])
    ? input.marketplaceByPart[part]
    : [];
  const hasAmazon = markets.some(market => /^amazon\./i.test(String(market)));
  return hasAmazon
    ? REASSESSMENT_PRIORITY.EXTRA_AMAZON_OFFER
    : REASSESSMENT_PRIORITY.FIRST_AMAZON_LINK;
}

/**
 * Choose a bounded, deterministic release from the reassessed candidates.
 * Higher acquisition value first, then part number and ASIN. Already released
 * or already active keys are excluded, and at most one candidate per canonical
 * part is selected so one part cannot fill the bounded batch.
 *
 * @param {Object} input
 * @param {Array<Object>} input.ready evaluated READY candidates (raw candidate objects)
 * @param {Iterable<string>|Set<string>} [input.excludedKeys]
 * @param {Iterable<string>|Set<string>} [input.buyableParts]
 * @param {Object<string, string[]>} [input.marketplaceByPart]
 * @param {number} [input.maxCandidates]
 * @returns {{ selected: Array<Object>, summary: Object }}
 */
export function selectBoundedRelease(input = {}) {
  const ready = Array.isArray(input.ready) ? input.ready : [];
  const excluded = input.excludedKeys instanceof Set
    ? input.excludedKeys
    : new Set(input.excludedKeys || []);
  const max = Math.max(1, Math.min(
    REASSESSMENT_MAX_BATCH,
    Number.isSafeInteger(input.maxCandidates) && input.maxCandidates > 0
      ? input.maxCandidates
      : REASSESSMENT_MAX_BATCH
  ));

  const ranked = [];
  let excludedCount = 0;
  for (const candidate of ready) {
    const key = releaseCandidateKey(candidate);
    if (excluded.has(key)) {
      excludedCount += 1;
      continue;
    }
    const priority = classifyAcquisitionPriority({
      partNumber: candidate.part_number,
      buyableParts: input.buyableParts,
      marketplaceByPart: input.marketplaceByPart
    });
    ranked.push({ candidate, key, priority });
  }
  ranked.sort((a, b) => (
    PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]
    || compact(a.candidate.part_number).localeCompare(compact(b.candidate.part_number))
    || String(a.candidate.asin || '').localeCompare(String(b.candidate.asin || ''))
  ));

  const selected = [];
  const selectedKeys = new Set();
  const selectedParts = new Set();
  let skippedDuplicatePart = 0;
  for (const entry of ranked) {
    if (selected.length >= max) break;
    if (selectedKeys.has(entry.key)) continue;
    const part = compact(entry.candidate.part_number);
    if (selectedParts.has(part)) {
      skippedDuplicatePart += 1;
      continue;
    }
    selectedKeys.add(entry.key);
    selectedParts.add(part);
    selected.push({ ...entry.candidate, phase121a_priority: entry.priority, phase121a_key: entry.key });
  }

  const priorityCounts = {};
  for (const entry of ranked) {
    priorityCounts[entry.priority] = (priorityCounts[entry.priority] || 0) + 1;
  }
  return {
    selected,
    summary: {
      ready_candidates: ready.length,
      excluded_already_released_or_active: excludedCount,
      selectable_candidates: ranked.length,
      selectable_unique_parts: new Set(ranked.map(entry => compact(entry.candidate.part_number))).size,
      priority_counts: priorityCounts,
      max_candidates: max,
      selected_candidates: selected.length,
      selected_unique_parts: selectedParts.size,
      skipped_duplicate_part: skippedDuplicatePart
    }
  };
}
