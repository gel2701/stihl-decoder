/**
 * src/affiliate/GetItemWasteDiagnosis.js
 *
 * Phase 109F — Per-item diagnosis of the `getItem` calls that do not activate.
 *
 * Fase 109D/109E bought roughly 135–137 `getItem` details per run without a
 * single new ACTIVE link. Phase 109E removed the biggest cause (a failed
 * `getItem` was never written down). The remaining calls are not one thing, and
 * guessing which one they are is exactly how a leak survives a fix. This module
 * classifies a single attempt from facts that are already persisted, so the run
 * can report *per item* whether it was:
 *
 *   NEW_EVIDENCE          — no stored detail: the call is the only way forward
 *   CACHE_HIT             — fresh detail for this marketplace: no call needed
 *   CACHE_EXPIRED         — stored detail older than the freshness window
 *   MARKETPLACE_MISMATCH  — stored detail belongs to another marketplace
 *   KNOWN_UNAVAILABLE     — previous failure is still inside its retry window
 *   MISSING_ITEM_ID       — the candidate has no listing reference at all
 *   REPEAT_UNCHANGED      — identical evidence and identical blocker as the
 *                           stored resolution: a retry has no grounded reason
 *
 * Only `NEW_EVIDENCE`, `CACHE_EXPIRED` and a first `MARKETPLACE_MISMATCH` may
 * spend a Browse call. A repeat mismatch is remembered (recorded at fetch time
 * in the evidence registry) and therefore cannot be bought again every run.
 */

export const GET_ITEM_DIAGNOSIS_OUTCOMES = Object.freeze({
  NEW_EVIDENCE: 'NEW_EVIDENCE',
  CACHE_HIT: 'CACHE_HIT',
  CACHE_EXPIRED: 'CACHE_EXPIRED',
  MARKETPLACE_MISMATCH: 'MARKETPLACE_MISMATCH',
  KNOWN_UNAVAILABLE: 'KNOWN_UNAVAILABLE',
  MISSING_ITEM_ID: 'MISSING_ITEM_ID',
  REPEAT_UNCHANGED: 'REPEAT_UNCHANGED'
});

const DEFAULT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * @param {Object} input
 * @param {string|null} [input.itemId]
 * @param {string} [input.marketplace]
 * @param {Object|null} [input.storedDetail] evidence registry record (raw, may be stale)
 * @param {{unavailable:boolean, reason?:string, retry_after_at?:string}|null} [input.unavailable]
 * @param {Object|null} [input.previous] stored resolution for this candidate
 * @param {string|null} [input.blocker] the blocker the previous resolution recorded
 * @param {string|null} [input.newerEvidenceAt] timestamp of new evidence (shipping confirmation)
 * @param {number} [input.now]
 * @param {number} [input.maxAgeMs]
 * @param {boolean} [input.mismatchRemembered] the registry already proved this item
 *   belongs to another marketplace for this marketplace id
 * @returns {{ outcome: string, needs_call: boolean, detail_usable: boolean,
 *   marketplace_mismatch: boolean, repeat_suppressed: boolean, age_ms: number|null }}
 */
export function classifyGetItemAttempt(input = {}) {
  const now = Number.isFinite(input.now) ? input.now : Date.now();
  const maxAgeMs = Number.isFinite(input.maxAgeMs) ? input.maxAgeMs : DEFAULT_MAX_AGE_MS;
  const base = { needs_call: false, detail_usable: false, marketplace_mismatch: false, repeat_suppressed: false, age_ms: null };

  if (!input.itemId) {
    return { ...base, outcome: GET_ITEM_DIAGNOSIS_OUTCOMES.MISSING_ITEM_ID };
  }

  const detail = input.storedDetail && input.storedDetail.available !== false ? input.storedDetail : null;
  const fetchedAt = detail ? Date.parse(detail.fetched_at || '') : NaN;
  const ageMs = Number.isFinite(fetchedAt) ? now - fetchedAt : null;
  const fresh = Number.isFinite(fetchedAt) && ageMs <= maxAgeMs;
  const detailMarketplace = detail && detail.marketplace ? String(detail.marketplace).toUpperCase().replace(/[\s-]+/g, '_') : null;
  const wantedMarketplace = String(input.marketplace || '').toUpperCase().replace(/[\s-]+/g, '_') || null;
  const mismatch = Boolean(detail && detailMarketplace && wantedMarketplace && detailMarketplace !== wantedMarketplace);

  // A fresh detail that belongs to another marketplace proves the pair is not
  // usable here (eBay item ids are global). Re-asking inside the evidence
  // window returned the same record on every previous run, so it is not bought
  // again; once the detail expires it becomes CACHE_EXPIRED and is refreshed.
  if (mismatch && fresh) {
    return { ...base, outcome: GET_ITEM_DIAGNOSIS_OUTCOMES.MARKETPLACE_MISMATCH, marketplace_mismatch: true, age_ms: ageMs };
  }

  const previous = input.previous && typeof input.previous === 'object' ? input.previous : null;
  const previousDetailAt = previous?.detail_fetched_at || null;
  const sameDetail = Boolean(detail && previousDetailAt && detail.fetched_at === previousDetailAt);
  const sameBlocker = Boolean(previous?.first_blocking_step) && previous.first_blocking_step === (input.blocker || previous.first_blocking_step);
  const evidenceAt = Date.parse(input.newerEvidenceAt || '');
  const resolutionAt = Date.parse(previous?.at || '');
  const newEvidence = Number.isFinite(evidenceAt) && (!Number.isFinite(resolutionAt) || evidenceAt > resolutionAt);
  if (previous?.status === 'NEEDS_EVIDENCE' && sameDetail && sameBlocker && !newEvidence) {
    return { ...base, outcome: GET_ITEM_DIAGNOSIS_OUTCOMES.REPEAT_UNCHANGED, detail_usable: Boolean(detail), repeat_suppressed: true, age_ms: ageMs };
  }

  if (detail && fresh) {
    return { ...base, outcome: GET_ITEM_DIAGNOSIS_OUTCOMES.CACHE_HIT, detail_usable: true, age_ms: ageMs };
  }

  const unavailable = input.unavailable && input.unavailable.unavailable === true ? input.unavailable : null;
  if (unavailable) {
    return { ...base, outcome: GET_ITEM_DIAGNOSIS_OUTCOMES.KNOWN_UNAVAILABLE, age_ms: ageMs };
  }

  return {
    ...base,
    outcome: detail ? GET_ITEM_DIAGNOSIS_OUTCOMES.CACHE_EXPIRED : GET_ITEM_DIAGNOSIS_OUTCOMES.NEW_EVIDENCE,
    needs_call: true,
    age_ms: ageMs
  };
}

/**
 * Aggregates a list of classifications into the run/report counters.
 *
 * @param {Array<{outcome:string, needs_call?:boolean}>} attempts
 * @returns {{ total:number, by_outcome:Object<string,number>, calls_needed:number, calls_avoided:number, wasteful_repeats:number }}
 */
export function summarizeGetItemDiagnosis(attempts = []) {
  const byOutcome = {};
  let callsNeeded = 0;
  let callsAvoided = 0;
  let wastefulRepeats = 0;
  for (const attempt of (Array.isArray(attempts) ? attempts : [])) {
    const outcome = attempt?.outcome || 'UNKNOWN';
    byOutcome[outcome] = (byOutcome[outcome] || 0) + 1;
    if (attempt?.needs_call === true) callsNeeded += 1;
    else callsAvoided += 1;
    if (outcome === GET_ITEM_DIAGNOSIS_OUTCOMES.REPEAT_UNCHANGED
      || outcome === GET_ITEM_DIAGNOSIS_OUTCOMES.MARKETPLACE_MISMATCH) {
      wastefulRepeats += 1;
    }
  }
  return {
    total: Array.isArray(attempts) ? attempts.length : 0,
    by_outcome: byOutcome,
    calls_needed: callsNeeded,
    calls_avoided: callsAvoided,
    wasteful_repeats: wastefulRepeats
  };
}
