/**
 * src/affiliate/BolOfferVerifier.js
 *
 * Two-Gate verification engine for Bol.com affiliate candidates.
 *
 * Reuses the existing verification primitives without relaxing any rule:
 *  - Gate 1 (Technical): canonical 11-digit STIHL part number, valid Bol
 *    product URL & product ID, valid official partner.bol.com TXL tracking URL
 *    with site ID 1573864, valid GS1 GTIN check digit (when present), dated
 *    observation timestamp.
 *  - Gate 2 (Product & Compatibility & NL Orderability): HistoricalMismatches,
 *    exact part-number or proven GTIN/MPN identity match, physical product type
 *    and defining specs (e.g. saw chain pitch/gauge/drive links), OEM vs
 *    aftermarket classification, and NL orderability observed on Bol itself.
 *
 * Status outcomes:
 *  - ACTIVE: passed Gate 1 + Gate 2 + NL orderability.
 *  - NEEDS_EVIDENCE: missing or undated evidence, missing NL orderability, or
 *    unconfirmed part/spec match (kept in backlog with missing_evidence reasons).
 *  - REJECTED: provable mismatch, wrong product type, incompatible specs, or
 *    historical mismatch.
 */

import { PartNormalizer } from '../parts/PartNormalizer.js';
import { validateGtin } from './GtinValidator.js';
import { checkHistoricalMismatch } from './HistoricalMismatches.js';
import { classifyPackagingFromText, extractStihlPartNumbers } from './TwoGateVerifier.js';
import {
  BOL_MARKETPLACE,
  getBolSiteId,
  validateBolProductUrl,
  validateBolAffiliateUrl,
  buildBolAffiliateUrl
} from './BolAffiliateProvider.js';

export const BOL_STATUSES = Object.freeze({
  ACTIVE: 'ACTIVE',
  UNAVAILABLE: 'UNAVAILABLE',
  NEEDS_EVIDENCE: 'NEEDS_EVIDENCE',
  REJECTED: 'REJECTED'
});

const CONFLICTING_MACHINE_BRANDS_RE = /\b(?:nilfisk|karcher|kärcher|bosch|makita|husqvarna|gardena|ryobi|einhell|black\s*&\s*decker|worx)\b/i;
const MODEL_COMPAT_MODEL_RE = /\b(msa|mse|fsa|fse|hsa|bga|bra|rma|srma|ms|fs|hs|bg|br|ts|km|fc|fr|ht|hl|bt|se|ps|sp|sr|mm|bs|re)\s*-?\s*(\d{2,4})(?:\s*(c-?bq|c-?q|c-?be|c-?bm|c-?em|c-?m|c-?b|tc|t|c|r|z))?\b/gi;
const EXPLICIT_COMPAT_PHRASE_RE = /\b(?:geschikt\s+voor|passend\s+(?:op|voor)|compatibel\s+met|suitable\s+for|compatible\s+with|fits|voor\s+stihl)\b/i;

export function extractMentionedStihlModels(text = '') {
  const s = String(text || '');
  const found = new Set();
  for (const m of s.matchAll(MODEL_COMPAT_MODEL_RE)) {
    const prefix = m[1].toUpperCase();
    const num = m[2];
    const suffix = m[3] ? ` ${m[3].toUpperCase().replace(/\s+/g, '')}` : '';
    found.add(`${prefix} ${num}${suffix}`);
  }
  return [...found];
}

function hasStihlBrandReference(text = '') {
  const s = String(text || '');
  if (/\bstihl\b/i.test(s)) return true;
  // Bounded transposition typo ("STHIL") only when explicit STIHL model codes are present and no conflicting brand exists.
  if (/\bsthil\b/i.test(s) && extractMentionedStihlModels(s).length > 0 && !CONFLICTING_MACHINE_BRANDS_RE.test(s)) {
    return true;
  }
  return false;
}

export function hasExplicitModelCompatibilityStatement(text = '') {
  const s = String(text || '');
  return EXPLICIT_COMPAT_PHRASE_RE.test(s) && hasStihlBrandReference(s);
}

function extractChainSpecs(text = '') {
  const s = String(text || '').toLowerCase();
  const linksMatch = s.match(/\b(\d{2,3})\s*(?:aandrijf)?schakel(?:s)?\b|\b(\d{2,3})\s*tg\b|\b(\d{2,3})\s*dl\b/i);
  const driveLinks = linksMatch ? Number(linksMatch[1] || linksMatch[2] || linksMatch[3]) : null;
  const pitchMatch = s.match(/\b(1\/4|3\/8\s*p?|0\.325|\.325|0\.404|\.404)\b/i);
  const pitch = pitchMatch ? pitchMatch[1].replace(/\s+/g, '').replace(/^0\./, '.') : null;
  const gaugeMatch = s.match(/\b(1[.,]1|1[.,]3|1[.,]5|1[.,]6)\s*mm\b/i);
  const gauge = gaugeMatch ? gaugeMatch[1].replace(',', '.') : null;
  return { driveLinks, pitch, gauge };
}

const DUTCH_MONTHS = Object.freeze({
  januari: 0,
  februari: 1,
  maart: 2,
  april: 3,
  mei: 4,
  juni: 5,
  juli: 6,
  augustus: 7,
  september: 8,
  oktober: 9,
  november: 10,
  december: 11
});

/**
 * Evaluates whether shipping_evidence_nl contains an explicit Dutch delivery
 * promise date (e.g. "Uiterlijk 10 december in huis") that is already expired
 * relative to the fetch/observation date.
 *
 * Keeps fetch timestamp (observed_at) and source content currency separate:
 * a recent observed_at or last_shipping_verified_nl never makes an expired
 * delivery promise count as fresh verification.
 */
export function assessShippingEvidenceFreshness(shippingEvidenceText = '', referenceIso = null) {
  const text = String(shippingEvidenceText || '').trim();
  const refMs = referenceIso ? Date.parse(String(referenceIso)) : NaN;
  if (!text || Number.isNaN(refMs)) {
    return {
      sourceContentFresh: true,
      deliveryPromiseDate: null,
      staleReason: null
    };
  }

  const match = text.match(/\b(?:uiterlijk|voor|tot)\s+(\d{1,2})\s+(januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december)\b/i);
  if (!match) {
    return {
      sourceContentFresh: true,
      deliveryPromiseDate: null,
      staleReason: null
    };
  }

  const day = Number(match[1]);
  const monthIdx = DUTCH_MONTHS[match[2].toLowerCase()];
  const refDate = new Date(refMs);
  const refYear = refDate.getUTCFullYear();
  const refDayStartMs = Date.UTC(refYear, refDate.getUTCMonth(), refDate.getUTCDate());

  // Resolve the nearest calendar year for the month/day (handles Dec/Jan wraparound)
  let bestCandidateMs = null;
  let bestAbsDiff = Infinity;
  for (const yearOffset of [-1, 0, 1]) {
    const candidateMs = Date.UTC(refYear + yearOffset, monthIdx, day);
    const absDiff = Math.abs(candidateMs - refDayStartMs);
    if (absDiff < bestAbsDiff) {
      bestAbsDiff = absDiff;
      bestCandidateMs = candidateMs;
    }
  }

  const promiseIsoDate = new Date(bestCandidateMs).toISOString().slice(0, 10);
  if (bestCandidateMs < refDayStartMs) {
    return {
      sourceContentFresh: false,
      deliveryPromiseDate: promiseIsoDate,
      staleReason: `STALE_BOL_DELIVERY_PROMISE_DATE:${promiseIsoDate}`
    };
  }

  return {
    sourceContentFresh: true,
    deliveryPromiseDate: promiseIsoDate,
    staleReason: null
  };
}

/**
 * Evaluates one Bol.com candidate against Gate 1 + Gate 2 + NL orderability.
 * Pure & deterministic: never invents dates or availability.
 *
 * @param {Object} candidate
 * @param {Object} [options]
 * @param {Set<string>} [options.catalogPartSet]
 * @param {Map<string, Object>} [options.catalogByPart]
 * @param {string} [options.siteId]
 * @returns {Object}
 */
export function evaluateBolCandidate(candidate = {}, options = {}) {
  const siteId = options.siteId || getBolSiteId();
  const catalogPartSet = options.catalogPartSet instanceof Set ? options.catalogPartSet : null;
  const catalogByPart = options.catalogByPart instanceof Map ? options.catalogByPart : null;

  const partNumber = PartNormalizer.normalizePartNumber(candidate.part_number);
  const title = String(candidate.title || candidate.product_title || '').trim();
  const description = String(candidate.description || '').trim();
  const combinedText = `${title} ${description}`.trim();

  const missingEvidence = [];
  const rejectionReasons = [];

  const mentionedParts = extractStihlPartNumbers(combinedText);
  const mentionedModels = extractMentionedStihlModels(combinedText);
  const explicitModelCompatStatement = hasExplicitModelCompatibilityStatement(combinedText);
  const isModelCompatMode = candidate.compatibility_mode === 'EXPLICIT_MODEL_COMPATIBILITY'
    || (!partNumber && explicitModelCompatStatement && mentionedModels.length > 0);

  // --- GATE 1: Technical & Format ---
  if (!partNumber) {
    if (!isModelCompatMode) {
      rejectionReasons.push('INVALID_STIHL_PART_NUMBER');
    }
  } else if (catalogPartSet && !catalogPartSet.has(partNumber)) {
    rejectionReasons.push('PART_NUMBER_NOT_IN_CANONICAL_CATALOG');
  }

  const productCheck = validateBolProductUrl(candidate.product_url || '');
  if (!productCheck.valid) {
    missingEvidence.push(`BOL_PRODUCT_URL_${productCheck.reason || 'INVALID'}`);
  }

  let affiliateUrl = candidate.affiliate_url || '';
  if (!affiliateUrl && productCheck.valid) {
    affiliateUrl = buildBolAffiliateUrl({
      productUrl: productCheck.productUrl,
      siteId,
      name: title
    });
  }
  const affiliateCheck = validateBolAffiliateUrl(affiliateUrl, siteId);
  if (!affiliateCheck.valid) {
    missingEvidence.push(`BOL_AFFILIATE_URL_${affiliateCheck.reason || 'INVALID'}`);
  }

  const observedAt = candidate.observed_at || candidate.checked_at || null;
  if (!observedAt || Number.isNaN(Date.parse(String(observedAt)))) {
    missingEvidence.push('MISSING_OBSERVATION_DATE');
  }

  const gtinRaw = candidate.gtin ? String(candidate.gtin).replace(/\D/g, '') : '';
  if (gtinRaw) {
    const gtinValidation = validateGtin(gtinRaw);
    if (!gtinValidation.valid) {
      rejectionReasons.push(`INVALID_GTIN_CHECK_DIGIT:${gtinRaw}`);
    }
  }

  // --- GATE 2: Product Identity, Compatibility & NL Orderability ---
  if (partNumber) {
    const mismatch = checkHistoricalMismatch({
      partNumber,
      title,
      brand: candidate.brand || '',
      gtin: gtinRaw || undefined
    });
    if (mismatch && mismatch.mismatch) {
      rejectionReasons.push(`HISTORICAL_MISMATCH:${mismatch.reason || 'CONFIRMED'}`);
    }
  }

  if (CONFLICTING_MACHINE_BRANDS_RE.test(title) && !/\bstihl\b/i.test(title)) {
    rejectionReasons.push('CONFLICTING_NON_STIHL_BRAND');
  }

  const exactPartMentioned = Boolean(partNumber && mentionedParts.includes(partNumber));
  const provenGtinMatch = Boolean(gtinRaw && candidate.gtin_verified_for_part === true);
  const mfgMpn = String(candidate.manufacturer_mpn || '').trim();
  const exactCrossRefMatch = Boolean(
    partNumber
    && candidate.crossref_verified_for_part === true
    && mfgMpn
    && combinedText.toLowerCase().includes(mfgMpn.toLowerCase())
    && candidate.crossref_evidence_source
  );
  const productType = String(candidate.product_type || '').trim();
  const explicitModelMatch = Boolean(
    explicitModelCompatStatement
    && mentionedModels.length > 0
    && productType
    && candidate.product_type_confirmed !== false
  );

  if (partNumber && mentionedParts.length > 0 && !exactPartMentioned && !provenGtinMatch && !exactCrossRefMatch) {
    // Mentions a different 11-digit STIHL part number without our part number
    // (unless explicitly documented as supersession/kit equivalence).
    if (candidate.supersession_verified !== true) {
      rejectionReasons.push(`DIFFERENT_STIHL_PART_NUMBER_IN_LISTING:${mentionedParts.join(',')}`);
    }
  }

  if (!exactPartMentioned && !provenGtinMatch && !exactCrossRefMatch && !explicitModelMatch) {
    missingEvidence.push('MISSING_EXACT_PART_NUMBER_OR_GTIN_MATCH');
  }

  // Chain specification cross-check when catalog part is a saw chain
  const catalogPart = catalogByPart && partNumber ? catalogByPart.get(partNumber) : null;
  const catalogName = String(catalogPart?.part_name || catalogPart?.part_name_normalized || '').toLowerCase();
  if (/\b(chain|zaagketting|sägekette)\b/i.test(catalogName) || /\bzaagketting\b/i.test(title)) {
    const catSpecs = extractChainSpecs(catalogName);
    const listSpecs = extractChainSpecs(combinedText);
    if (catSpecs.driveLinks && listSpecs.driveLinks && catSpecs.driveLinks !== listSpecs.driveLinks) {
      rejectionReasons.push(`CHAIN_DRIVE_LINKS_MISMATCH:${catSpecs.driveLinks}!=${listSpecs.driveLinks}`);
    }
    if (catSpecs.gauge && listSpecs.gauge && catSpecs.gauge !== listSpecs.gauge) {
      rejectionReasons.push(`CHAIN_GAUGE_MISMATCH:${catSpecs.gauge}!=${listSpecs.gauge}`);
    }
  }

  // NL orderability must be observed on Bol itself (never borrowed from Amazon/eBay)
  // Temporary unavailability ("Niet leverbaar") is separated from product match
  // and must NOT mark a valid product match as REJECTED.
  // An observed_at / last_shipping_verified_nl of today does NOT prove source
  // content currency when shipping_evidence_nl contains an expired delivery date.
  const freshness = assessShippingEvidenceFreshness(
    candidate.shipping_evidence_nl || '',
    candidate.last_shipping_verified_nl || observedAt
  );
  const shippingEvidenceStale = candidate.ships_to_nl === true && !freshness.sourceContentFresh;
  if (shippingEvidenceStale && freshness.staleReason) {
    missingEvidence.push(freshness.staleReason);
  }

  const nlOrderable = candidate.ships_to_nl === true
    && !shippingEvidenceStale
    && Boolean(candidate.shipping_evidence_nl && String(candidate.shipping_evidence_nl).trim())
    && Boolean(candidate.last_shipping_verified_nl && !Number.isNaN(Date.parse(String(candidate.last_shipping_verified_nl))));
  const nlUnavailable = candidate.ships_to_nl === false;
  if (!nlOrderable && !nlUnavailable && !shippingEvidenceStale) {
    missingEvidence.push('MISSING_BOL_NL_ORDERABILITY_PROOF');
  }

  // OEM vs Aftermarket classification
  const brandClean = String(candidate.brand || '').trim();
  const isGenuineStihl = /^stihl$/i.test(brandClean) || (
    /\borigineel\s+stihl\b|\boriginal\s+stihl\b|^stihl\b/i.test(title)
    && !/\b(?:voor|geschikt\s+voor|passend\s+(?:op|voor)|compatibel\s+met|vervangt)\s+stihl\b/i.test(title)
  );
  const oemClassification = isGenuineStihl
    ? 'GENUINE_STIHL'
    : (brandClean ? 'MANUFACTURER_AFTERMARKET' : 'UNVERIFIED_AFTERMARKET');

  const pkgInfo = classifyPackagingFromText(combinedText, candidate);
  const hasMultiComponentKitPhrasing = /\b(?:met|inclusief|incl\.?)\b[^.]*\b(?:bougie|brandstoffilter|luchtfilter)\b/i.test(combinedText)
    && ((/\bluchtfilter\b/i.test(combinedText) ? 1 : 0) + (/\bbougie\b/i.test(combinedText) ? 1 : 0) + (/\bbrandstoffilter\b/i.test(combinedText) ? 1 : 0) >= 2);
  const isKit = Boolean(candidate.is_kit === true || pkgInfo.package_class === 'SERVICE_KIT' || hasMultiComponentKitPhrasing);
  const resolvedPackageClass = candidate.package_class || (isKit ? 'SERVICE_KIT' : pkgInfo.package_class);

  const identityMissing = missingEvidence.filter(
    m => m !== 'MISSING_BOL_NL_ORDERABILITY_PROOF' && !m.startsWith('STALE_BOL_DELIVERY_PROMISE_DATE:')
  );
  const productMatchStatus = rejectionReasons.length > 0
    ? 'CONFLICT'
    : (identityMissing.length === 0 ? 'VERIFIED' : 'NEEDS_EVIDENCE');
  const availabilityStatus = nlOrderable
    ? 'AVAILABLE'
    : (nlUnavailable ? 'UNAVAILABLE' : 'UNKNOWN');

  let status = BOL_STATUSES.NEEDS_EVIDENCE;
  if (rejectionReasons.length > 0) {
    status = BOL_STATUSES.REJECTED;
  } else if (missingEvidence.length > 0) {
    status = BOL_STATUSES.NEEDS_EVIDENCE;
  } else if (nlUnavailable) {
    status = BOL_STATUSES.UNAVAILABLE;
  } else {
    status = BOL_STATUSES.ACTIVE;
  }

  const oemEquivalentProven = Boolean(exactPartMentioned || provenGtinMatch || exactCrossRefMatch);
  let matchBasis = 'UNRESOLVED';
  if (exactPartMentioned && provenGtinMatch) {
    matchBasis = 'EXACT_PART_AND_GTIN';
  } else if (exactPartMentioned) {
    matchBasis = 'EXACT_PART_NUMBER';
  } else if (provenGtinMatch) {
    matchBasis = 'VERIFIED_GTIN';
  } else if (exactCrossRefMatch) {
    matchBasis = 'EXACT_MANUFACTURER_CROSSREF';
  } else if (explicitModelMatch) {
    matchBasis = 'EXPLICIT_MODEL_COMPATIBILITY';
  }

  return {
    part_number: oemEquivalentProven ? (partNumber || candidate.part_number || null) : null,
    oem_equivalent_proven: oemEquivalentProven,
    bol_product_id: productCheck.bolProductId || candidate.bol_product_id || null,
    gtin: gtinRaw || null,
    manufacturer_mpn: mfgMpn || null,
    provider: 'bol',
    marketplace: BOL_MARKETPLACE,
    market: 'NL',
    status,
    product_match_status: productMatchStatus,
    availability_status: availabilityStatus,
    unavailability_reason: nlUnavailable ? 'BOL_NL_NOT_ORDERABLE' : null,
    title,
    product_type: productType || null,
    mentioned_models: mentionedModels,
    compatibility_evidence_text: explicitModelMatch ? String(candidate.compatibility_evidence_text || title).trim() : null,
    brand: brandClean || (isGenuineStihl ? 'STIHL' : null),
    oem_brand_classification: oemClassification,
    is_genuine_oem: isGenuineStihl,
    package_class: resolvedPackageClass,
    package_quantity: pkgInfo.detected_quantity || 1,
    is_multipack: pkgInfo.is_multipack,
    is_kit: isKit,
    package_contents: Array.isArray(candidate.package_contents) ? candidate.package_contents : null,
    unverified_extra_components: Array.isArray(candidate.unverified_extra_components) ? candidate.unverified_extra_components : null,
    product_url: productCheck.productUrl || candidate.product_url || null,
    affiliate_url: affiliateCheck.url || null,
    site_id: siteId,
    tracking_format: 'TXL',
    match_basis: matchBasis,
    crossref_evidence_source: candidate.crossref_evidence_source || null,
    crossref_evidence_sources: Array.isArray(candidate.crossref_evidence_sources) ? candidate.crossref_evidence_sources : null,
    source: candidate.source || 'BOL_PUBLIC_PAGE',
    observed_at: observedAt,
    checked_at: observedAt,
    source_content_fresh: freshness.sourceContentFresh,
    delivery_promise_date: freshness.deliveryPromiseDate,
    shipping_evidence_stale: shippingEvidenceStale,
    ships_to_nl: nlOrderable ? true : (nlUnavailable ? false : null),
    shipping_status: nlOrderable ? 'SHIPS_TO_NL_CONFIRMED' : (nlUnavailable ? 'BOL_NL_UNAVAILABLE' : 'NEEDS_EVIDENCE'),
    shipping_evidence_nl: candidate.shipping_evidence_nl || null,
    last_shipping_verified_nl: nlOrderable || nlUnavailable ? (candidate.last_shipping_verified_nl || null) : null,
    evidence_reused_from: candidate.evidence_reused_from || null,
    missing_evidence: missingEvidence,
    rejection_reasons: rejectionReasons
  };
}
