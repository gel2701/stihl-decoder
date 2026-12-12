/**
 * src/affiliate/ModelFamilySafetyReview.js
 *
 * Wave 8H — risk review of model-family corroboration.
 *
 * Wave 8G introduced `EBAY_ITEM_ASPECT_MODEL_FAMILY`: a seller model field
 * ("MS 150 TC / 151 TC") corroborates a part when the family and number are
 * proven fitments for that part, even when the variant suffix differs.
 *
 * A family match alone does not prove that a specific part fits every machine
 * the seller names. This module checks what the evidence can actually support:
 *
 *  - the matched family must have variant-level fitment evidence for the part;
 *  - a claimed variant suffix must not contradict the proven variants;
 *  - seller claims for other families are recorded as overreach (they do not
 *    make the target part wrong, so they never demote a correct offer);
 *  - an MPN/OEM aspect that names a different STIHL part number is a conflict.
 *
 * It returns a verdict. The caller decides; nothing is invented here.
 */

import {
  extractPartNumbers,
  isModelAspectName,
  isMpnAspectName,
  isOemReferenceAspectName,
  modelFamilyKeys,
  normalizeModelToken
} from './OfferEvidenceMatcher.js';

const FAMILY_ID_PATTERN = /^(imow|rma|fsa|bga|hla|kma|fse|hsa|msa|ms|fs|br|bg|sh|ts|ht|bt|hl|km|fc|hs|re|rm|mb|sp|se|sr|mm)(\d{2,4})$/i;
const FAMILY_CLAIM_PATTERN = /\b(imow|rma|fsa|bga|hla|kma|fse|hsa|msa|ms|fs|br|bg|sh|ts|ht|bt|hl|km|fc|hs|re|rm|mb|sp|se|sr|mm)\s*-?\s*(\d{2,4})(?!\d)/gi;
const FAMILY_PREFIXES = new Set(['IMOW', 'RMA', 'FSA', 'BGA', 'HLA', 'KMA', 'FSE', 'HSA', 'MSA', 'MS', 'FS', 'BR', 'BG', 'SH', 'TS', 'HT', 'BT', 'HL', 'KM', 'FC', 'HS', 'RE', 'RM', 'MB', 'SP', 'SE', 'SR', 'MM']);

const alnum = value => String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
// Words that follow a model number but are not a variant suffix.
const VARIANT_STOPWORDS = new Set(['UND', 'AND', 'EN', 'FUR', 'FOR', 'MIT', 'WITH', 'SET', 'NEU', 'NEW', 'OEM', 'TOP', 'INCL', 'AB', 'DER', 'DIE', 'DAS']);

/**
 * Family id ("MS150") of a catalog model id, tolerant to separators
 * ("ms_150_c_be" -> "MS150").
 *
 * @param {string} modelId
 * @returns {string|null}
 */
export function familyIdOf(modelId) {
  const compactId = String(modelId || '').replace(/^stihl_/i, '').replace(/[^a-z0-9]/gi, '');
  const match = compactId.match(/^(imow|rma|fsa|bga|hla|kma|fse|hsa|msa|ms|fs|br|bg|sh|ts|ht|bt|hl|km|fc|hs|re|rm|mb|sp|se|sr|mm)(\d{2,4})/i);
  if (!match) return null;
  const key = `${match[1]}${match[2]}`;
  return FAMILY_ID_PATTERN.test(key) ? key.toUpperCase() : null;
}

/**
 * Parses the model claims in a listing text into family + optional variant.
 *
 * @param {string} text
 * @returns {Array<{family: string, variant: string|null, raw: string}>}
 */
export function parseModelClaims(text) {
  const source = String(text || '');
  const claims = [];
  const seen = new Set();
  const pattern = new RegExp(FAMILY_CLAIM_PATTERN.source, 'gi');
  let match;
  while ((match = pattern.exec(source))) {
    const family = `${match[1]}${match[2]}`.toUpperCase();
    if (!FAMILY_ID_PATTERN.test(family)) continue;
    // The next word after the model number is the variant suffix, unless it is
    // the start of another model ("MS241 MS251") or a filler word.
    const rest = source.slice(match.index + match[0].length);
    const suffix = rest.match(/^\s*([A-Za-z]{1,3}(?:-[A-Za-z]{1,3})?)(?![\w-])/);
    const rawVariant = suffix ? alnum(suffix[1]) : null;
    const variant = rawVariant
      && !VARIANT_STOPWORDS.has(rawVariant)
      && !FAMILY_PREFIXES.has(rawVariant)
      ? rawVariant
      : null;
    const key = `${family}|${variant || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    claims.push({ family, variant, raw: match[0].trim() });
  }
  return claims;
}

/**
 * Checks one stored Wave 8G family-corroborated offer.
 *
 * @param {Object} params
 * @param {string} params.targetPart canonical 11-digit part number
 * @param {Array} [params.aspects] stored raw_item aspects
 * @param {Array} [params.corroboration] stored identity_latest.corroboration
 * @param {Array} [params.fitments] index fitments for the part
 * @param {string[]} [params.verifiedReplacements] proven replacement numbers
 * @returns {{
 *   verdict: 'VERIFIED'|'UNPROVEN_FITMENT'|'CONFLICTING_ASPECT_PART_NUMBER',
 *   matched_families: string[],
 *   proven_models: string[],
 *   variant_claims: Array<{family: string, variant: string}>,
 *   unproven_variants: Array<{family: string, variant: string, proven: string[]}>,
 *   seller_overreach: string[],
 *   conflicting_part_numbers: string[]
 * }}
 */
export function reviewModelFamilyEvidence(params = {}) {
  const targetPart = String(params.targetPart || '').replace(/\D/g, '');
  const aspects = Array.isArray(params.aspects) ? params.aspects : [];
  const fitments = Array.isArray(params.fitments) ? params.fitments : [];
  const corroboration = Array.isArray(params.corroboration) ? params.corroboration : [];
  const verifiedReplacements = new Set((Array.isArray(params.verifiedReplacements) ? params.verifiedReplacements : [])
    .map(value => String(value).replace(/\D/g, ''))
    .filter(value => /^\d{11}$/.test(value)));

  const provenFamilies = new Map();
  const provenVariants = new Map();
  for (const fitment of fitments) {
    // Accept both the index shape (`model_id`) and the raw DB row shape.
    const modelId = fitment.model_id || fitment.canonical_model_id;
    const family = familyIdOf(modelId);
    if (!family) continue;
    if (!provenFamilies.has(family)) provenFamilies.set(family, new Set());
    provenFamilies.get(family).add(modelId);
    if (!provenVariants.has(family)) provenVariants.set(family, new Set());
    if (fitment.variant_key) provenVariants.get(family).add(alnum(fitment.variant_key));
  }

  const matchedFamilies = new Set();
  for (const entry of corroboration) {
    if (!/MODEL_FAMILY/.test(String(entry?.source || ''))) continue;
    for (const key of (Array.isArray(entry.matched) ? entry.matched : [])) matchedFamilies.add(String(key).toUpperCase());
  }

  const modelTexts = aspects.filter(aspect => isModelAspectName(aspect?.name)).map(aspect => String(aspect.value || ''));
  const claims = modelTexts.flatMap(parseModelClaims);

  const variantClaims = [];
  const unprovenVariants = [];
  const sellerOverreach = new Set();
  for (const claim of claims) {
    if (claim.variant) {
      variantClaims.push({ family: claim.family, variant: claim.variant });
      const proven = [...(provenVariants.get(claim.family) || [])];
      const compatible = proven.length === 0
        || proven.includes('BASE')
        || proven.some(value => value === claim.variant || value.startsWith(claim.variant) || claim.variant.startsWith(value));
      if (proven.length > 0 && !compatible) {
        unprovenVariants.push({ family: claim.family, variant: claim.variant, proven });
      }
    }
    if (matchedFamilies.size > 0 && !matchedFamilies.has(claim.family) && !provenFamilies.has(claim.family)) {
      sellerOverreach.add(claim.family);
    }
  }

  const conflictingPartNumbers = [];
  for (const aspect of aspects) {
    const name = String(aspect?.name || '');
    if (!isMpnAspectName(name) && !isOemReferenceAspectName(name)) continue;
    for (const number of extractPartNumbers(String(aspect?.value || ''))) {
      if (number === targetPart || verifiedReplacements.has(number)) continue;
      if (!conflictingPartNumbers.includes(number)) conflictingPartNumbers.push(number);
    }
  }

  // A family claim is only usable when the part has variant-level fitment proof
  // for that family. A wrong extra part number in a structured MPN field is a
  // conflict regardless of the family.
  const hasProvenFamily = [...matchedFamilies].some(family => provenFamilies.has(family));
  const verdict = !hasProvenFamily
    ? 'UNPROVEN_FITMENT'
    : (conflictingPartNumbers.length > 0 ? 'CONFLICTING_ASPECT_PART_NUMBER' : 'VERIFIED');

  const provenModels = [];
  for (const family of matchedFamilies) {
    for (const modelId of (provenFamilies.get(family) || [])) provenModels.push(normalizeModelToken(modelId));
  }

  return {
    verdict,
    matched_families: [...matchedFamilies],
    proven_models: [...new Set(provenModels)].slice(0, 20),
    variant_claims: variantClaims.slice(0, 20),
    unproven_variants: unprovenVariants.slice(0, 20),
    seller_overreach: [...sellerOverreach].slice(0, 20),
    conflicting_part_numbers: conflictingPartNumbers.slice(0, 20)
  };
}

export { modelFamilyKeys };
