/**
 * src/affiliate/PartnershipReadiness.js
 * Phase 105 — eerlijke toegangsstatus voor marketplace-API's
 *
 * Dit is een pure classificatie: geen netwerk, geen credentials en geen
 * aannames over toegang. Alleen een gemeten HTTP-status, een gemeten
 * configuratiecontrole of een gemeten foutcode leidt tot een status.
 *
 * Er wordt nooit toegang geclaimd die niet is aangetoond, en er wordt nooit
 * een aankoop of kunstmatige activiteit gebruikt om een drempel te halen.
 */

export const PARTNERSHIP_STATUS = Object.freeze({
  ACCESS_OK: 'ACCESS_OK',
  NOT_ENABLED: 'NOT_ENABLED',
  BLOCKED_NO_CREDENTIALS: 'BLOCKED_NO_CREDENTIALS',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  ACCESS_FORBIDDEN: 'ACCESS_FORBIDDEN',
  QUOTA_LIMITED: 'QUOTA_LIMITED',
  TRANSPORT_ERROR: 'TRANSPORT_ERROR',
  NOT_PROBED: 'NOT_PROBED',
  READY_NOT_PROBED: 'READY_NOT_PROBED',
  INVALID_ARGUMENTS: 'INVALID_ARGUMENTS'
});

function httpStatusFromError(authError) {
  const match = /HTTP\s+(\d{3})/.exec(String(authError || ''));
  return match ? Number(match[1]) : null;
}

/**
 * Classificeert eBay-toegang op basis van de bestaande client-preflight en een
 * werkelijke tokenrespons. `preflight()` doet geen netwerkoproep.
 *
 * @param {object} input
 * @param {boolean} input.enabled    EBAY_ENABLED === 'true'
 * @param {boolean} input.ready      preflight().ready
 * @param {string[]} [input.missing] preflight().missing (namen, geen waarden)
 * @param {number|null} [input.httpStatus]
 * @param {string|null} [input.authError]
 */
export function classifyEbayAccess({ enabled = false, ready = false, missing = [], httpStatus = null, authError = null } = {}) {
  if (!enabled) {
    return {
      status: PARTNERSHIP_STATUS.NOT_ENABLED,
      reason: 'EBAY_ENABLED is niet op true gezet; er is geen zoekverkeer uitgevoerd.',
      missing_env_vars: Array.isArray(missing) ? missing : []
    };
  }
  if (!ready) {
    return {
      status: PARTNERSHIP_STATUS.BLOCKED_NO_CREDENTIALS,
      reason: 'De eBay-client is niet volledig geconfigureerd; zonder autorisatie is er niets opgevraagd.',
      missing_env_vars: Array.isArray(missing) ? missing : []
    };
  }
  const resolved = Number.isFinite(httpStatus) ? httpStatus : httpStatusFromError(authError);
  if (resolved === 200) {
    return { status: PARTNERSHIP_STATUS.ACCESS_OK, reason: 'Geautoriseerde tokenrespons ontvangen.', missing_env_vars: [] };
  }
  if (resolved === 401) {
    return { status: PARTNERSHIP_STATUS.INVALID_CREDENTIALS, reason: 'De eBay-API wees de credentials af (HTTP 401).', missing_env_vars: [] };
  }
  if (resolved === 403) {
    return {
      status: PARTNERSHIP_STATUS.ACCESS_FORBIDDEN,
      reason: 'HTTP 403: de credentials zijn bekend, maar deze toepassing of scope heeft geen toegang.',
      missing_env_vars: []
    };
  }
  if (resolved === 429) {
    return { status: PARTNERSHIP_STATUS.QUOTA_LIMITED, reason: 'HTTP 429: het API-quotum is bereikt; er is niet opnieuw geprobeerd.', missing_env_vars: [] };
  }
  if (resolved && resolved >= 500) {
    return { status: PARTNERSHIP_STATUS.TRANSPORT_ERROR, reason: `HTTP ${resolved} van de eBay-API.`, missing_env_vars: [] };
  }
  if (!httpStatus && authError) {
    return { status: PARTNERSHIP_STATUS.TRANSPORT_ERROR, reason: String(authError).slice(0, 200), missing_env_vars: [] };
  }
  return { status: PARTNERSHIP_STATUS.NOT_PROBED, reason: 'Niet geconfigureerd en niet aangeroepen.', missing_env_vars: [] };
}

function probeStatus(probe) {
  if (!probe) return { status: 'NOT_PROBED', missing_env_vars: [] };
  if (probe.status && typeof probe.status === 'object' && probe.status.code === 'MISSING_ENV') {
    return { status: PARTNERSHIP_STATUS.BLOCKED_NO_CREDENTIALS, missing_env_vars: probe.status.missingEnvKeys || [] };
  }
  if (probe.status === 'READY') return { status: PARTNERSHIP_STATUS.READY_NOT_PROBED, missing_env_vars: [] };
  if (probe.status === 'INVALID_ARGUMENTS') return { status: PARTNERSHIP_STATUS.INVALID_ARGUMENTS, missing_env_vars: [] };
  return { status: PARTNERSHIP_STATUS.NOT_PROBED, missing_env_vars: [] };
}

/**
 * Beschrijft Creators-readiness met de bestaande preflight (geen netwerkoproep)
 * en de bestaande adapter-eligibility. De preflight controleert alleen of de
 * vereiste omgevingsvariabelen aanwezig en geldig van vorm zijn.
 *
 * @param {object} input
 * @param {object|null} [input.preflightNl] uitkomst van runCreatorsProbe(['--preflight', '--marketplace', 'amazon.nl'])
 * @param {object|null} [input.preflightDe] idem voor amazon.de
 * @param {object|null} [input.eligibility] uitkomst van AmazonCreatorsAdapter.checkEligibility()
 */
export function describeCreatorsReadiness({ preflightNl = null, preflightDe = null, eligibility = null } = {}) {
  const nl = probeStatus(preflightNl);
  const de = probeStatus(preflightDe);
  const blocked = nl.status === PARTNERSHIP_STATUS.BLOCKED_NO_CREDENTIALS || de.status === PARTNERSHIP_STATUS.BLOCKED_NO_CREDENTIALS;
  return {
    status: blocked ? PARTNERSHIP_STATUS.BLOCKED_NO_CREDENTIALS : (nl.status === PARTNERSHIP_STATUS.READY_NOT_PROBED && de.status === PARTNERSHIP_STATUS.READY_NOT_PROBED ? PARTNERSHIP_STATUS.READY_NOT_PROBED : PARTNERSHIP_STATUS.NOT_PROBED),
    credential_status: blocked ? 'MISSING' : 'PRESENT',
    marketplaces: {
      'amazon.nl': nl,
      'amazon.de': de
    },
    eligibility: eligibility
      ? {
          eligible: eligibility.eligible === true,
          qualifying_sales: eligibility.salesCount,
          sales_required: eligibility.salesRequired,
          sales_remaining: eligibility.salesRemaining,
          reason: eligibility.reason,
          artificial_purchases_used: false
        }
      : { eligible: null, reason: 'Niet gemeten.' },
    note: 'Preflight controleert uitsluitend de vorm van de configuratie; een READY-preflight is geen bewezen API-toegang en er is geen netwerkoproep gedaan.'
  };
}
