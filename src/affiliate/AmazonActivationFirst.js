/**
 * src/affiliate/AmazonActivationFirst.js
 *
 * Phase 108D — Amazon activation-first routing.
 *
 * The Amazon Creators API credentials are still absent in the workspace. That
 * may only block *discovery* (live Amazon search and live ASIN verification);
 * it must never switch off the evidence-to-activation routes that are already
 * permitted: the verified offer registry and the cached Bulk Engine 2 product
 * evidence that passed Two-Gate / MPN / GTIN / shipping checks.
 *
 * Nothing is relaxed here: Two-Gate, per-marketplace caps, kill-switches,
 * shipping rules and evidence norms stay exactly as they are. Only the route
 * that needs a credential is reported as blocked.
 */

export const AMAZON_ACTIVATION_ROUTES = Object.freeze({
  VERIFIED_REGISTRY_EVIDENCE: 'VERIFIED_REGISTRY_EVIDENCE',
  BULK_ENGINE_2_CACHED_EVIDENCE: 'BULK_ENGINE_2_CACHED_EVIDENCE',
  LIVE_DISCOVERY: 'LIVE_DISCOVERY',
  LIVE_ASIN_VERIFICATION: 'LIVE_ASIN_VERIFICATION'
});

export const AMAZON_ACTIVATION_STATUS = Object.freeze({
  READY: 'AMAZON_CREATORS_READY',
  CREDENTIALS_MISSING: 'AMAZON_CREATORS_CREDENTIALS_MISSING',
  ACTIVATION_ALLOWED: 'EVIDENCE_TO_ACTIVATION_ALLOWED'
});

const CREATOR_CREDENTIAL_KEYS = ['AMAZON_CREATORS_CLIENT_ID', 'AMAZON_CREATORS_CLIENT_SECRET'];

/**
 * @param {Object} [env]
 * @returns {boolean}
 */
export function hasAmazonCreatorsCredentials(env = process.env) {
  return CREATOR_CREDENTIAL_KEYS.every(key => typeof env[key] === 'string' && env[key].trim().length > 0);
}

/**
 * Splits Amazon work into credential-bound discovery and evidence activation.
 *
 * @param {Object} [env]
 * @param {Object} [options]
 * @param {boolean} [options.evidenceActivationEnabled=true] explicit operator kill-switch
 * @returns {Object}
 */
export function inspectAmazonActivationFirst(env = process.env, options = {}) {
  const creds = hasAmazonCreatorsCredentials(env);
  const activationEnabled = options.evidenceActivationEnabled !== false
    && env.AMAZON_DIRECT_ASIN_ENABLED !== 'false'
    && env.AMAZON_AFFILIATE_ENABLED !== 'false';

  return {
    discovery: {
      ready: creds,
      status: creds ? AMAZON_ACTIVATION_STATUS.READY : AMAZON_ACTIVATION_STATUS.CREDENTIALS_MISSING,
      blocked_routes: creds
        ? []
        : [AMAZON_ACTIVATION_ROUTES.LIVE_DISCOVERY, AMAZON_ACTIVATION_ROUTES.LIVE_ASIN_VERIFICATION]
    },
    activation: {
      allowed: activationEnabled,
      status: activationEnabled
        ? AMAZON_ACTIVATION_STATUS.ACTIVATION_ALLOWED
        : 'AMAZON_EVIDENCE_ACTIVATION_DISABLED_BY_OPERATOR',
      allowed_routes: [
        AMAZON_ACTIVATION_ROUTES.VERIFIED_REGISTRY_EVIDENCE,
        AMAZON_ACTIVATION_ROUTES.BULK_ENGINE_2_CACHED_EVIDENCE
      ],
      marketplaces: ['amazon.nl', 'amazon.de'],
      two_gate_unchanged: true,
      caps_unchanged: true,
      kill_switches_unchanged: true,
      shipping_rules_unchanged: true,
      evidence_norms_unchanged: true
    }
  };
}

/**
 * Evidence-backed Amazon offers that may keep being served while the Creators
 * API is not configured: ACTIVE registry records with an affiliate URL.
 *
 * @param {{ offers?: Array<Object> }} registryDoc
 * @returns {Array<Object>}
 */
export function selectEvidenceBackedAmazonOffers(registryDoc) {
  const offers = Array.isArray(registryDoc?.offers) ? registryDoc.offers : [];
  return offers.filter(offer => offer
    && offer.status === 'ACTIVE'
    && typeof offer.part_number === 'string'
    && Boolean(offer.affiliate_url || offer.direct_affiliate_url || offer.url));
}

export default inspectAmazonActivationFirst;
