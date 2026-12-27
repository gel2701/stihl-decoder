/**
 * src/affiliate/AmazonOverlayEvidencePolicy.js
 *
 * Phase 116 — evidence review of the runtime-overlay offers under the restored
 * practical matching policy.
 *
 * The runtime overlay publishes offers without a new deploy. Those offers were
 * added under earlier evidence rules. This module answers one question per
 * offer: does its recorded evidence meet the current rule set?
 *
 * Two routes are accepted:
 *   Route A — a dated independent source names this ASIN for this part.
 *   Route B — the recorded, dated Amazon listing names the exact part number and
 *             a physical product type. No independent ASIN document is needed.
 *
 * It never removes a candidate and never writes a store. When the operator turns
 * enforcement on (`AMAZON_OVERLAY_EVIDENCE_ENFORCEMENT=true`), an offer with an
 * evidence gap is withheld from the ACTIVE set and the existing search fallback
 * takes over. With enforcement off the behaviour is unchanged.
 */

import { EVIDENCE_ROUTES, classifyEvidenceRoute } from './AmazonMatchingPolicy.js';
import { explicitDeliveryRefusalFor, recordedCrossBorderNlEvidenceAt } from './AmazonLocalDeliveryPolicy.js';

export const OVERLAY_EVIDENCE_OUTCOMES = Object.freeze({
  FULLY_PROVEN: 'FULLY_PROVEN',
  SUSPEND_AS_VERIFIED_BUY_LINK: 'SUSPEND_AS_VERIFIED_BUY_LINK',
  PROVEN_MISMATCH: 'PROVEN_MISMATCH'
});

/**
 * Inspect the evidence of one overlay offer. Pure: no disk, no network.
 *
 * @param {Object} offer
 * @returns {{ outcome: string, gap: boolean, reason: string|null, missing: Array<string>, evidence_route: string }}
 */
export function reviewOverlayOfferEvidence(offer = {}) {
  const provenance = offer?.evidence_provenance || {};
  const missing = [];

  // One shared policy decides the route for a stored offer and for a new
  // candidate. The stored record supplies the part number, the title, the ASIN,
  // the marketplace and the recorded observation date.
  const route = classifyEvidenceRoute({
    part_number: offer?.part_number,
    asin: offer?.asin,
    marketplace: offer?.marketplace,
    product_title: offer?.product_title || offer?.title || '',
    independent_evidence_url: offer?.independent_evidence_url || provenance.independent_evidence_url || null,
    independent_evidence_scope: offer?.independent_evidence_scope || provenance.independent_evidence_scope || null,
    independent_evidence_checked_at: offer?.independent_evidence_checked_at || provenance.independent_evidence_checked_at || null,
    listing_observed_at: offer?.listing_observed_at || provenance.listing_observed_at || null,
    checked_at: offer?.checked_at || provenance.listing_observed_at || null,
    archive_path: offer?.listing_observation_reference || provenance.listing_observation_reference || null,
    evidence_provenance: provenance
  });
  if (route.route === EVIDENCE_ROUTES.NEEDS_EVIDENCE) {
    missing.push(route.reason || 'EVIDENCE_ROUTE_UNRESOLVED');
  }

  const marketplace = String(offer?.marketplace || '').toLowerCase();
  // Wave 10T — Amazon Local Delivery First. The local marketplace (amazon.nl in
  // NL, amazon.de in DE) needs no separate local shipping proof; only an
  // explicit refusal blocks it. An amazon.de offer on the NL page is
  // cross-border delivery and still needs its recorded NL proof.
  if (marketplace === 'amazon.nl') {
    if (explicitDeliveryRefusalFor(offer, 'NL').refused) missing.push('NL_DELIVERY_REFUSED');
  }
  if (marketplace === 'amazon.de') {
    if (explicitDeliveryRefusalFor(offer, 'DE').refused) missing.push('DE_DELIVERY_REFUSED');
    const nlRefused = explicitDeliveryRefusalFor(offer, 'NL').refused;
    if (nlRefused) missing.push('NL_DELIVERY_REFUSED');
    else if (!recordedCrossBorderNlEvidenceAt(offer) && String(offer?.shipping_to_nl_status || '').toUpperCase() !== 'SHIPS_TO_NL_CONFIRMED') {
      missing.push('NL_DESTINATION_NOT_EVIDENCED');
    }
  }
  if (missing.length === 0) {
    return { outcome: OVERLAY_EVIDENCE_OUTCOMES.FULLY_PROVEN, gap: false, reason: null, missing, evidence_route: route.route };
  }
  return {
    outcome: OVERLAY_EVIDENCE_OUTCOMES.SUSPEND_AS_VERIFIED_BUY_LINK,
    gap: true,
    reason: missing[0],
    missing,
    evidence_route: route.route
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
