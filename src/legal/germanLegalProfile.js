/**
 * src/legal/germanLegalProfile.js
 *
 * Phase DE-3 — Operator identity for the German imprint (§ 5 DDG) and the
 * German privacy notice (Art. 13 GDPR).
 *
 * Only facts that are actually documented in this repository may be asserted:
 *  - the operator name comes from the public author identity (`package.json`
 *    author, `SITE_AUTHOR` in src/config.js);
 *  - the site name and origin come from src/config.js;
 *  - everything else (postal address, e-mail, phone, commercial register,
 *    VAT ID, the person responsible under § 18 (2) MStV) must be supplied by
 *    the operator through environment variables.
 *
 * Nothing is invented. A missing mandatory field is returned as a blocker so
 * the launch-readiness check can refuse publication and the page can say so
 * instead of printing a fake address.
 */

import { SITE_AUTHOR, PRIMARY_HOST, PRIMARY_ORIGIN } from '../config.js';

export const LEGAL_ENV_KEYS = Object.freeze({
  companyName: 'LEGAL_COMPANY_NAME',
  address: 'LEGAL_POSTAL_ADDRESS',
  email: 'LEGAL_CONTACT_EMAIL',
  phone: 'LEGAL_PHONE',
  registry: 'LEGAL_COMMERCIAL_REGISTER',
  vatId: 'LEGAL_VAT_ID',
  responsiblePerson: 'LEGAL_RESPONSIBLE_PERSON',
  responsibleAddress: 'LEGAL_RESPONSIBLE_ADDRESS'
});

/** Fields that § 5 DDG requires before the German site may go public. */
export const LEGAL_MANDATORY_FIELDS = Object.freeze(['address', 'email']);

export const LEGAL_FIELD_LABELS_DE = Object.freeze({
  companyName: 'Vollständiger Name bzw. Firma',
  address: 'Ladungsfähige Postanschrift',
  email: 'E-Mail-Adresse',
  phone: 'Telefonnummer (optional)',
  registry: 'Handelsregistereintrag (falls vorhanden)',
  vatId: 'Umsatzsteuer-Identifikationsnummer (falls vorhanden)',
  responsiblePerson: 'Verantwortliche Person nach § 18 Abs. 2 MStV',
  responsibleAddress: 'Anschrift der verantwortlichen Person'
});

/**
 * Splits a multi-line address environment value into printable lines.
 * @param {string} value
 * @returns {string[]}
 */
function splitAddress(value) {
  return String(value || '')
    .split(/\r?\n|\|/)
    .map(line => line.trim())
    .filter(Boolean);
}

function clean(value) {
  const text = String(value == null ? '' : value).trim();
  return text || null;
}

/**
 * Reads the operator identity from the environment.
 *
 * @param {Record<string, string|undefined>} [env]
 * @returns {{
 *   siteName: string,
 *   origin: string,
 *   host: string,
 *   operatorName: string,
 *   companyName: string|null,
 *   addressLines: string[],
 *   email: string|null,
 *   phone: string|null,
 *   registry: string|null,
 *   vatId: string|null,
 *   responsiblePerson: string|null,
 *   responsibleAddressLines: string[],
 *   missing: string[],
 *   mandatoryMissing: string[],
 *   ready: boolean
 * }}
 */
export function getGermanLegalProfile(env = process.env) {
  const companyName = clean(env[LEGAL_ENV_KEYS.companyName]);
  const addressLines = splitAddress(env[LEGAL_ENV_KEYS.address]);
  const email = clean(env[LEGAL_ENV_KEYS.email]);
  const phone = clean(env[LEGAL_ENV_KEYS.phone]);
  const registry = clean(env[LEGAL_ENV_KEYS.registry]);
  const vatId = clean(env[LEGAL_ENV_KEYS.vatId]);
  const responsiblePerson = clean(env[LEGAL_ENV_KEYS.responsiblePerson]);
  const responsibleAddressLines = splitAddress(env[LEGAL_ENV_KEYS.responsibleAddress]);

  const values = { addressLines, email, phone, registry, vatId, responsiblePerson, responsibleAddressLines };
  const missing = [];
  if (addressLines.length === 0) missing.push('address');
  if (!email) missing.push('email');
  if (!phone) missing.push('phone');
  if (!registry) missing.push('registry');
  if (!vatId) missing.push('vatId');
  if (!responsiblePerson) missing.push('responsiblePerson');

  const mandatoryMissing = LEGAL_MANDATORY_FIELDS.filter(field => missing.includes(field));

  return {
    siteName: 'STIHLDecoder',
    origin: PRIMARY_ORIGIN,
    host: PRIMARY_HOST,
    operatorName: SITE_AUTHOR.name,
    companyName,
    addressLines,
    email,
    phone,
    registry,
    vatId,
    responsiblePerson,
    responsibleAddressLines,
    missing,
    mandatoryMissing,
    ready: mandatoryMissing.length === 0
  };
}

/**
 * Machine-readable blocker list for reports and the launch-readiness gate.
 * @param {ReturnType<typeof getGermanLegalProfile>} [profile]
 * @returns {Array<{field: string, label_de: string, env_var: string, mandatory: boolean}>}
 */
export function getGermanLegalBlockers(profile = getGermanLegalProfile()) {
  return profile.missing.map((field) => ({
    field,
    label_de: LEGAL_FIELD_LABELS_DE[field] || field,
    env_var: LEGAL_ENV_KEYS[field] || field,
    mandatory: LEGAL_MANDATORY_FIELDS.includes(field)
  }));
}
