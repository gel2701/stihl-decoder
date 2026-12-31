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

  // --- GATE 1: Technical & Format ---
  if (!partNumber) {
    rejectionReasons.push('INVALID_STIHL_PART_NUMBER');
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

  const mentionedParts = extractStihlPartNumbers(combinedText);
  const exactPartMentioned = Boolean(partNumber && mentionedParts.includes(partNumber));
  const provenGtinMatch = Boolean(gtinRaw && candidate.gtin_verified_for_part === true);

  if (partNumber && mentionedParts.length > 0 && !exactPartMentioned && !provenGtinMatch) {
    // Mentions a different 11-digit STIHL part number without our part number
    // (unless explicitly documented as supersession/kit equivalence).
    if (candidate.supersession_verified !== true) {
      rejectionReasons.push(`DIFFERENT_STIHL_PART_NUMBER_IN_LISTING:${mentionedParts.join(',')}`);
    }
  }

  if (!exactPartMentioned && !provenGtinMatch) {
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
  const nlOrderable = candidate.ships_to_nl === true
    && Boolean(candidate.shipping_evidence_nl && String(candidate.shipping_evidence_nl).trim())
    && Boolean(candidate.last_shipping_verified_nl && !Number.isNaN(Date.parse(String(candidate.last_shipping_verified_nl))));
  const nlUnavailable = candidate.ships_to_nl === false;
  if (!nlOrderable && !nlUnavailable) {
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

  const pkgInfo = classifyPackagingFromText(title, candidate);

  const productMatchStatus = rejectionReasons.length > 0
    ? 'CONFLICT'
    : (missingEvidence.length === 0 ? 'VERIFIED' : 'NEEDS_EVIDENCE');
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

  return {
    part_number: partNumber || candidate.part_number || null,
    bol_product_id: productCheck.bolProductId || candidate.bol_product_id || null,
    gtin: gtinRaw || null,
    provider: 'bol',
    marketplace: BOL_MARKETPLACE,
    market: 'NL',
    status,
    product_match_status: productMatchStatus,
    availability_status: availabilityStatus,
    unavailability_reason: nlUnavailable ? 'BOL_NL_NOT_ORDERABLE' : null,
    title,
    brand: brandClean || (isGenuineStihl ? 'STIHL' : null),
    oem_brand_classification: oemClassification,
    is_genuine_oem: isGenuineStihl,
    package_class: pkgInfo.package_class,
    package_quantity: pkgInfo.detected_quantity || 1,
    is_multipack: pkgInfo.is_multipack,
    product_url: productCheck.productUrl || candidate.product_url || null,
    affiliate_url: affiliateCheck.url || null,
    site_id: siteId,
    tracking_format: 'TXL',
    match_basis: exactPartMentioned ? (provenGtinMatch ? 'EXACT_PART_AND_GTIN' : 'EXACT_PART_NUMBER') : (provenGtinMatch ? 'VERIFIED_GTIN' : 'UNRESOLVED'),
    source: candidate.source || 'BOL_PUBLIC_PAGE',
    observed_at: observedAt,
    checked_at: observedAt,
    ships_to_nl: nlOrderable ? true : (nlUnavailable ? false : null),
    shipping_status: nlOrderable ? 'SHIPS_TO_NL_CONFIRMED' : (nlUnavailable ? 'BOL_NL_UNAVAILABLE' : 'NEEDS_EVIDENCE'),
    shipping_evidence_nl: candidate.shipping_evidence_nl || null,
    last_shipping_verified_nl: candidate.last_shipping_verified_nl || null,
    evidence_reused_from: candidate.evidence_reused_from || null,
    missing_evidence: missingEvidence,
    rejection_reasons: rejectionReasons
  };
}
