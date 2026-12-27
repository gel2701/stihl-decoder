/**
 * src/affiliate/AmazonMatchingPolicy.js
 *
 * Phase 116 — the practical Amazon matching policy.
 *
 * One policy, three explicit evidence routes. The owner's decision is that an
 * independent document that names the ASIN is NOT a universal condition for a
 * correct Amazon affiliate link. A controlled Amazon product listing may prove
 * the ASIN-bound product when every other product and compatibility check
 * passes.
 *
 *   Route A — INDEPENDENT_ASIN_VERIFIED
 *     An independent, trustworthy source names the ASIN, the brand or
 *     manufacturer, the MPN and the physical product. Strongest route.
 *
 *   Route B — AMAZON_LISTING_COMPATIBLE
 *     The Amazon listing itself identifies the product: the ASIN comes from a
 *     checkable listing, the stored product text belongs to that ASIN, the exact
 *     canonical STIHL part number is named, the physical product type is named,
 *     the brand/OEM class is resolved, no known contradiction exists, packaging
 *     is resolved, the observation is dated, and marketplace rules hold.
 *
 *   Route C — NEEDS_EVIDENCE
 *     Anything else. Missing evidence is never a proven product error.
 *
 * This module only classifies. Two-Gate, the registry, the engine and the
 * overlay enforcement still decide every activation. Nothing here fetches a page
 * or invents a fact.
 */

import { PartNormalizer } from '../parts/PartNormalizer.js';

/** Version of the evidence rules. Every activation stores it. */
export const EVIDENCE_RULES_VERSION = 'PHASE116-2026-12-14';

/** Version of the matching policy itself, stored next to the evidence route. */
export const MATCHING_POLICY_VERSION = 'PHASE116-PRACTICAL-MATCHING';

export const EVIDENCE_ROUTES = Object.freeze({
  INDEPENDENT_ASIN_VERIFIED: 'INDEPENDENT_ASIN_VERIFIED',
  AMAZON_LISTING_COMPATIBLE: 'AMAZON_LISTING_COMPATIBLE',
  NEEDS_EVIDENCE: 'NEEDS_EVIDENCE'
});

export const EVIDENCE_ROUTE_LABELS = Object.freeze({
  INDEPENDENT_ASIN_VERIFIED: 'A',
  AMAZON_LISTING_COMPATIBLE: 'B',
  NEEDS_EVIDENCE: 'C'
});

/**
 * The only independent scope that supports an ASIN-to-part relation claim.
 * Kept for Route A. It is no longer a condition for Route B.
 */
export const SUPPORTED_INDEPENDENT_EVIDENCE_SCOPE = 'ASIN_PART_RELATION';

/** The ten conditions of Route B, in the wording of the owner instruction. */
export const ROUTE_B_CONDITIONS = Object.freeze([
  'ASIN_FROM_CHECKABLE_LISTING',
  'STORED_PRODUCT_INFO_BOUND_TO_ASIN',
  'EXACT_CANONICAL_PART_NUMBER_NAMED',
  'PHYSICAL_PRODUCT_TYPE_CORRECT',
  'BRAND_AND_MANUFACTURER_CLASSIFIED',
  'OEM_AND_AFTERMARKET_DISTINCT',
  'NO_KNOWN_CONTRADICTION',
  'KIT_OR_MULTIPACK_RECOGNISED',
  'SOURCE_AND_OBSERVATION_DATE_RECORDED',
  'MARKETPLACE_AND_AFFILIATE_TERMS_RESPECTED'
]);

const MARKETPLACE_RE = /^amazon\.(nl|de)$/;

/**
 * Words that never prove that the listing names a physical product type.
 * They are packaging, brand, compatibility, marketplace or filler words.
 */
const NON_PRODUCT_WORDS = new Set([
  'stihl', 'stihl-', 'original', 'originele', 'origineel', 'originalteil', 'genuine', 'echt', 'oem',
  'ersatz', 'ersatzteil', 'ersatzteile', 'vervangend', 'vervanging', 'replacement', 'alternatief',
  'alternative', 'kompatibel', 'compatible', 'geschikt', 'passend', 'geeignet', 'voor', 'fur', 'fuer',
  'for', 'met', 'mit', 'with', 'und', 'and', 'en', 'der', 'die', 'das', 'den', 'dem', 'ein', 'eine',
  'het', 'een', 'van', 'von', 'de', 'the', 'teil', 'deel', 'part', 'parts', 'onderdeel', 'onderdeelnummer',
  'artikelnummer', 'artikel-nr', 'teilenummer', 'mpn', 'nummer', 'number', 'nr', 'no', 'new', 'neu',
  'nieuw', 'nieuwe', 'stuck', 'stk', 'stuks', 'pcs', 'pieces', 'pack', 'set', 'kit', 'inkl', 'incl',
  'inklusive', 'inclusief', 'amazon', 'store', 'shop', 'gmbh', 'top', 'inkl.', 'ca', 'passend'
]);

const MODEL_TOKEN_RE = /\b(?:ms|fs|hs|bg|br|ts|km|fc|fr|ht|hl|bt|se|ps|sp|sr|mm|bs|re|msa|fsa|fse|hsa|bga|bra|rma|srma|iMow)\s?\d{2,4}[a-z]?\b/gi;
const PART_TOKEN_RE = /\b\d{4}[\s.-]?\d{3}[\s.-]?\d{4}\b/g;

/**
 * True when the value is a real, recorded date. A missing date never becomes
 * today's date.
 *
 * @param {*} value
 * @returns {boolean}
 */
export function isDatedEvidence(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  return Number.isFinite(Date.parse(value));
}

/** @param {string} marketplace @param {string} asin @returns {string|null} */
export function listingUrlFor(marketplace, asin) {
  const market = String(marketplace || '').trim().toLowerCase();
  const cleanAsin = String(asin || '').trim().toUpperCase();
  if (!MARKETPLACE_RE.test(market)) return null;
  if (!/^[A-Z0-9]{10}$/.test(cleanAsin)) return null;
  return `https://www.${market}/dp/${cleanAsin}`;
}

/**
 * True when the title names the exact canonical part number, formatted or not.
 *
 * @param {string} text
 * @param {string} partNumber
 * @returns {boolean}
 */
function partNumberRegex(partNumber) {
  const part = PartNormalizer.normalizePartNumber(partNumber);
  if (!part || part.length !== 11) return null;
  return new RegExp(`(?<!\\d)${part.slice(0, 4)}[\\s.-]?${part.slice(4, 7)}[\\s.-]?${part.slice(7)}(?!\\d)`);
}

export function titleMentionsPart(text, partNumber) {
  const value = typeof text === 'string' ? text : '';
  const pattern = partNumberRegex(partNumber);
  if (!pattern) return false;
  return pattern.test(value);
}

export function findPartMentionSnippet(text, partNumber) {
  const value = typeof text === 'string' ? text : '';
  const pattern = partNumberRegex(partNumber);
  if (!pattern) return null;
  const match = value.match(pattern);
  if (!match || match.index === undefined) return null;
  const start = Math.max(0, match.index - 40);
  const end = Math.min(value.length, match.index + match[0].length + 60);
  return value.slice(start, end).trim();
}

/**
 * True when the listing title names a physical product type, not only a brand,
 * a machine model and a part number. A generic model mention is not a product.
 *
 * @param {string} title
 * @returns {boolean}
 */
export function physicalProductTypeNamed(title) {
  const value = String(title || '')
    .replace(PART_TOKEN_RE, ' ')
    .replace(MODEL_TOKEN_RE, ' ');
  for (const raw of value.split(/[^A-Za-zÀ-ÿ0-9-]+/)) {
    const word = raw.trim().toLowerCase();
    if (word.length < 4) continue;
    if (!/[a-zà-ÿ]/i.test(word)) continue;
    if (NON_PRODUCT_WORDS.has(word)) continue;
    if (/^\d+$/.test(word)) continue;
    return true;
  }
  return false;
}

/**
 * Route A evidence: an independent source that names this ASIN for this part.
 *
 * @param {Object} candidate
 * @returns {{ ok: boolean, url: string|null, checked_at: string|null, scope: string|null }}
 */
export function independentRelationEvidence(candidate = {}) {
  const provenance = candidate.evidence_provenance || {};
  const url = candidate.independent_evidence_url || provenance.independent_evidence_url || null;
  const scope = String(candidate.independent_evidence_scope || provenance.independent_evidence_scope || '').toUpperCase() || null;
  const checkedAt = candidate.independent_evidence_checked_at || provenance.independent_evidence_checked_at || null;
  const hasUrl = typeof url === 'string' && /^https?:\/\//i.test(url.trim());
  return {
    ok: hasUrl && scope === SUPPORTED_INDEPENDENT_EVIDENCE_SCOPE && isDatedEvidence(checkedAt),
    url: hasUrl ? url.trim() : null,
    checked_at: isDatedEvidence(checkedAt) ? checkedAt : null,
    scope
  };
}

function normalizeFieldText(value) {
  if (!value) return '';
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) return value.map(normalizeFieldText).filter(Boolean).join(' | ');
  if (typeof value === 'object') {
    return Object.entries(value)
      .map(([k, v]) => `${k}: ${normalizeFieldText(v)}`)
      .filter(Boolean)
      .join(' | ');
  }
  return String(value).trim();
}

export function collectListingFields(candidate = {}) {
  const fields = [
    { source: 'TITLE', text: normalizeFieldText(candidate.product_title || candidate.title || candidate.matched_title) },
    { source: 'DESCRIPTION', text: normalizeFieldText(candidate.description || candidate.product_description) },
    { source: 'BULLETS', text: normalizeFieldText(candidate.bullets || candidate.features) },
    { source: 'TECHNICAL_SPECS', text: normalizeFieldText(candidate.technical_specs || candidate.specs || candidate.product_details || candidate.technical_details) },
    { source: 'OEM_REFERENCE', text: normalizeFieldText(candidate.oem_references || candidate.oem_cross_references || candidate.oem_part_numbers || candidate.observed_stihl_reference) }
  ];
  return fields.filter(f => f.text.length > 0);
}

/**
 * Route B evidence: the recorded, dated capture of the Amazon listing itself.
 *
 * @param {Object} candidate
 * @returns {{ url: string|null, observed_at: string|null, source: string|null, reference: string|null, part_number_named: boolean, part_number_source: string|null, part_number_observed_text: string|null, product_type_named: boolean, product_type_source: string|null, product_type_observed_text: string|null }}
 */
export function listingEvidence(candidate = {}) {
  const provenance = candidate.evidence_provenance || {};
  const marketplace = String(candidate.marketplace || '').trim().toLowerCase();
  const asin = String(candidate.asin || '').trim().toUpperCase();
  const url = listingUrlFor(marketplace, asin);
  const observedAt = candidate.listing_observed_at
    || provenance.listing_observed_at
    || candidate.checked_at
    || null;
  const fields = collectListingFields(candidate);
  let partMatch = null;
  for (const field of fields) {
    const snippet = findPartMentionSnippet(field.text, candidate.part_number);
    if (snippet) {
      partMatch = { source: field.source, observed_text: snippet };
      break;
    }
  }
  let typeMatch = null;
  for (const field of fields) {
    if (field.source === 'OEM_REFERENCE') continue;
    if (physicalProductTypeNamed(field.text)) {
      typeMatch = { source: field.source, observed_text: field.text.slice(0, 200) };
      break;
    }
  }
  const source = candidate.listing_observed_at || provenance.listing_observed_at
    ? 'RECORDED_LISTING_OBSERVATION'
    : (candidate.checked_at ? 'ARCHIVE_LISTING_CAPTURE' : null);
  return {
    url,
    observed_at: isDatedEvidence(observedAt) ? observedAt : null,
    source,
    reference: candidate.archive_path || candidate.evidence_archive || null,
    part_number_named: Boolean(partMatch),
    part_number_source: partMatch?.source || null,
    part_number_observed_text: partMatch?.observed_text || null,
    product_type_named: Boolean(typeMatch),
    product_type_source: typeMatch?.source || null,
    product_type_observed_text: typeMatch?.observed_text || null
  };
}

/**
 * Classify one candidate into Route A, Route B or Route C.
 *
 * It never promotes evidence: only a dated independent ASIN relation gives
 * Route A, and only a dated listing capture with the exact part number and a
 * named physical product type gives Route B.
 *
 * @param {Object} candidate
 * @returns {{ route: string, label: string, reason: string|null, independent: Object, listing: Object }}
 */
export function classifyEvidenceRoute(candidate = {}) {
  const independent = independentRelationEvidence(candidate);
  const listing = listingEvidence(candidate);
  const marketplace = String(candidate.marketplace || '').trim().toLowerCase();
  const asin = String(candidate.asin || '').trim().toUpperCase();

  if (independent.ok) {
    return { route: EVIDENCE_ROUTES.INDEPENDENT_ASIN_VERIFIED, label: 'A', reason: null, independent, listing };
  }

  const listingConditionsMet = listing.url !== null
    && /^[A-Z0-9]{10}$/.test(asin)
    && MARKETPLACE_RE.test(marketplace)
    && listing.observed_at !== null
    && listing.part_number_named
    && listing.product_type_named;

  if (listingConditionsMet) {
    return { route: EVIDENCE_ROUTES.AMAZON_LISTING_COMPATIBLE, label: 'B', reason: null, independent, listing };
  }

  let reason = 'EVIDENCE_ROUTE_UNRESOLVED';
  if (!listing.url) reason = 'LISTING_URL_NOT_DERIVABLE';
  else if (listing.observed_at === null) reason = 'LISTING_EVIDENCE_UNDATED';
  else if (!listing.part_number_named) reason = 'LISTING_PART_NUMBER_NOT_NAMED';
  else if (!listing.product_type_named) reason = 'LISTING_PRODUCT_TYPE_NOT_NAMED';
  else if (independent.url && independent.scope !== SUPPORTED_INDEPENDENT_EVIDENCE_SCOPE) reason = 'INDEPENDENT_ASIN_RELATION_UNSUPPORTED';

  return { route: EVIDENCE_ROUTES.NEEDS_EVIDENCE, label: 'C', reason, independent, listing };
}

/**
 * The exact route fields that are stored on an offer, so a later reviewer can
 * see which route and which policy version produced the activation.
 *
 * @param {Object} classification result of classifyEvidenceRoute()
 * @returns {Object}
 */
export function routeFieldsForOffer(classification = {}) {
  const route = classification.route || EVIDENCE_ROUTES.NEEDS_EVIDENCE;
  return {
    evidence_route: route,
    evidence_route_label: EVIDENCE_ROUTE_LABELS[route] || 'C',
    matching_policy_version: MATCHING_POLICY_VERSION,
    listing_url: classification.listing?.url || null,
    listing_observed_at: classification.listing?.observed_at || null,
    listing_observation_source: classification.listing?.source || null,
    listing_observation_reference: classification.listing?.reference || null,
    listing_part_number_source: classification.listing?.part_number_source || null,
    listing_part_number_observed_text: classification.listing?.part_number_observed_text || null,
    listing_product_type_source: classification.listing?.product_type_source || null
  };
}
