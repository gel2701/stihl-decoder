/**
 * src/affiliate/AmazonOverlayEvidencePolicy.js
 *
 * Wave 10C §6 — explicit evidence review of the runtime-overlay offers.
 *
 * The runtime overlay publishes offers without a new deploy. Those offers were
 * added under earlier evidence rules. This module answers one question per
 * offer: does its recorded evidence meet the current rule set?
 *
 * It never removes a candidate and never writes a store. When the operator turns
 * enforcement on (`AMAZON_OVERLAY_EVIDENCE_ENFORCEMENT=true`), an offer with an
 * evidence gap is withheld from the ACTIVE set and the existing search fallback
 * takes over. With enforcement off the behaviour is unchanged.
 */

/** Kept in step with `SUPPORTED_INDEPENDENT_EVIDENCE_SCOPE` in the engine. */
const SUPPORTED_INDEPENDENT_EVIDENCE_SCOPE = 'ASIN_PART_RELATION';

export const OVERLAY_EVIDENCE_OUTCOMES = Object.freeze({
  FULLY_PROVEN: 'FULLY_PROVEN',
  SUSPEND_AS_VERIFIED_BUY_LINK: 'SUSPEND_AS_VERIFIED_BUY_LINK',
  PROVEN_MISMATCH: 'PROVEN_MISMATCH'
});

/**
 * Inspect the evidence of one overlay offer. Pure: no disk, no network.
 *
 * @param {Object} offer
 * @returns {{ outcome: string, gap: boolean, reason: string|null, missing: Array<string> }}
 */
export function reviewOverlayOfferEvidence(offer = {}) {
  const provenance = offer?.evidence_provenance || {};
  const missing = [];
  const scope = String(offer?.independent_evidence_scope || provenance.independent_evidence_scope || '').toUpperCase();
  const independentUrl = offer?.independent_evidence_url || provenance.independent_evidence_url || null;
  if (!independentUrl) {
    missing.push('INDEPENDENT_ASIN_CORROBORATION_MISSING');
  } else if (scope !== SUPPORTED_INDEPENDENT_EVIDENCE_SCOPE) {
    missing.push(scope === 'PART_ONLY' ? 'INDEPENDENT_ASIN_RELATION_UNSUPPORTED' : 'INDEPENDENT_EVIDENCE_SCOPE_UNKNOWN');
  }
  const checkedAt = offer?.independent_evidence_checked_at || provenance.independent_evidence_checked_at || null;
  if (independentUrl && !Number.isFinite(Date.parse(String(checkedAt || '')))) {
    missing.push('INDEPENDENT_EVIDENCE_UNDATED');
  }
  const destinationContext = String(offer?.delivery_destination_context || provenance.delivery_destination_context || '').toUpperCase();
  const marketplace = String(offer?.marketplace || '').toLowerCase();
  if (marketplace === 'amazon.nl') {
    if (offer?.cannotShipNl === true || offer?.ships_to_nl === false) missing.push('NL_DELIVERY_REFUSED');
    else if (destinationContext !== 'NL_CONFIRMED') missing.push('NL_DESTINATION_NOT_EVIDENCED');
  }
  if (marketplace === 'amazon.de') {
    const deOk = offer?.ships_to_de === true && Boolean(offer?.last_shipping_verified_de || offer?.shipping_evidence_de);
    if (!deOk) missing.push('DE_DELIVERY_NOT_EVIDENCED');
  }
  if (missing.length === 0) {
    return { outcome: OVERLAY_EVIDENCE_OUTCOMES.FULLY_PROVEN, gap: false, reason: null, missing };
  }
  return {
    outcome: OVERLAY_EVIDENCE_OUTCOMES.SUSPEND_AS_VERIFIED_BUY_LINK,
    gap: true,
    reason: missing[0],
    missing
  };
}

/**
 * Enforcement is opt-in: the code ships the audit without silently removing
 * live offers.
 *
 * @param {Object} [env]
 * @returns {boolean}
 */
export function isOverlayEvidenceEnforcementEnabled(env = process.env) {
  return env.AMAZON_OVERLAY_EVIDENCE_ENFORCEMENT === 'true';
}

/**
 * True when this overlay offer must be withheld from the ACTIVE set.
 *
 * @param {Object} offer
 * @param {Object} [env]
 * @returns {{ suspend: boolean, reason: string|null }}
 */
export function shouldSuspendOverlayOffer(offer, env = process.env) {
  if (!isOverlayEvidenceEnforcementEnabled(env)) return { suspend: false, reason: null };
  const review = reviewOverlayOfferEvidence(offer);
  return { suspend: review.gap, reason: review.reason };
}
