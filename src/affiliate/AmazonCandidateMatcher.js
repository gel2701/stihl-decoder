import { PartNormalizer } from '../parts/PartNormalizer.js';
import { isValidAsin, ALLOWED_AMAZON_MARKETPLACES, isProductionVerifiedAmazonOffer } from './AmazonProductionOfferContract.js';
import { TwoGateVerifier, extractStihlPartNumbers } from './TwoGateVerifier.js';
import { checkHistoricalMismatch } from './HistoricalMismatches.js';
import { validateGtin } from './GtinValidator.js';
import { evaluateTechnicalFit95, cleanBrand95 } from '../../scripts/phase95_screener.mjs';

export const CANDIDATE_STATUSES = Object.freeze({
  VERIFIED: 'VERIFIED',
  STAGED: 'STAGED',
  REJECTED: 'REJECTED',
  INSUFFICIENT_EVIDENCE: 'INSUFFICIENT_EVIDENCE'
});

const value = input => typeof input === 'string' ? input.trim().toUpperCase() : '';
const part = input => typeof input === 'string' ? PartNormalizer.normalizePartNumber(input) : null;
const gtin = input => input?.ean_gtin ?? input?.gtin ?? input?.ean;
const mpn = input => input?.manufacturer_part_number ?? input?.mpn ?? input?.manufacturer_part;
const title = input => input?.product_title ?? input?.matched_title ?? input?.product ?? input?.title ?? '';
const classification = input => input?.oem_brand_classification ?? input?.product_type;
const kind = input => {
  const label = value(classification(input));
  if (label === 'OEM' || label === 'GENUINE_STIHL' || label === 'OEM_SUPPLIER_EQUIVALENT') return 'OEM';
  if (label === 'AFTERMARKET' || label === 'MANUFACTURER_AFTERMARKET' || label === 'UNVERIFIED_AFTERMARKET') return 'AFTERMARKET';
  return '';
};

export class AmazonCandidateMatcher {
  static evaluateExactPartNumberListing(candidate, listing, context = {}) {
    const reasons = [];
    const partNumber = part(candidate?.part_number);
    const listingTitle = typeof listing?.title === 'string' ? listing.title : '';
    const description = typeof listing?.description === 'string' ? listing.description : '';
    const numbers = [...new Set(extractStihlPartNumbers(`${listingTitle} ${description}`))];
    const titleNumbers = extractStihlPartNumbers(listingTitle);
    const observedAsin = String(listing?.asin || '').toUpperCase();
    const market = String(listing?.marketplace || '').toLowerCase();
    if (!partNumber || partNumber.length !== 11 || !context.catalogPartMap?.has(partNumber)) reasons.push('CANONICAL_PART_REQUIRED');
    if (!isValidAsin(observedAsin) || observedAsin !== String(candidate?.asin || '').toUpperCase()) reasons.push('ASIN_MISMATCH_OR_INVALID');
    if (!ALLOWED_AMAZON_MARKETPLACES.has(market) || market !== candidate?.marketplace) reasons.push('MARKETPLACE_MISMATCH');
    if (!numbers.includes(partNumber)) reasons.push('EXACT_PART_NUMBER_ABSENT');
    if (numbers.some(number => number !== partNumber)) reasons.push('CONFLICTING_PART_NUMBER');
    if (titleNumbers.some(number => number !== partNumber)) reasons.push('CONFLICTING_TITLE_PART_NUMBER');
    if (!listingTitle && !description) reasons.push('LISTING_CONTENT_MISSING');
    if (listing?.listed !== true || listing?.http_status !== 200 || !listing?.checked_at || !listing?.source_file) reasons.push('PRODUCT_PAGE_PROVENANCE_REQUIRED');
    const brand = listing?.byline || listing?.brand ? cleanBrand95(listing) : '';
    if (!brand) reasons.push('BRAND_UNCONFIRMED');
    const gtinValue = listing?.ean_gtin || listing?.gtin || listing?.ean;
    if (gtinValue && !validateGtin(gtinValue).valid) reasons.push('INVALID_GTIN');
    const historical = checkHistoricalMismatch(partNumber, observedAsin, `${listingTitle} ${description}`, gtinValue || '');
    if (historical.isMismatch) reasons.push(`HISTORICAL_MISMATCH:${historical.record.id}`);
    if (partNumber && brand && listingTitle) {
      const fit = evaluateTechnicalFit95(partNumber, context.catalogPartName || '', listing, brand);
      if (!fit.ok) reasons.push(fit.reason);
    }
    if (!/\b(?:kit|set|satz)\b/i.test(context.catalogPartName || '') && /\b(?:kit|set|satz)\b/i.test(listingTitle)) reasons.push('KIT_COMPONENT_MISMATCH');
    const taxonomy = /^stihl$/i.test(brand) ? 'OEM' : brand ? 'AFTERMARKET' : 'UNKNOWN';
    if (taxonomy === 'AFTERMARKET' && !/\bstihl\b/i.test(`${listingTitle} ${description}`)) reasons.push('AFTERMARKET_REFERENCE_UNCONFIRMED');
    return {
      verification_method: 'AMAZON_EXACT_PART_NUMBER_LISTING_EVIDENCE',
      technical_match: reasons.length === 0,
      match_type: reasons.length ? 'INSUFFICIENT_OR_CONFLICTING' : taxonomy === 'OEM' ? 'OEM_EXACT' : 'AFTERMARKET_REPLACEMENT',
      brand: brand || null,
      taxonomy,
      matched_part_number: numbers.includes(partNumber) ? partNumber : null,
      reasons
    };
  }

  static matchCandidate(registered, observation, context = {}) {
    const conflicts = [];
    const missing = [];
    if (!observation || typeof observation !== 'object' || Array.isArray(observation)) {
      return { status: CANDIDATE_STATUSES.INSUFFICIENT_EVIDENCE, reasons: ['Missing catalog observation'] };
    }
    if (observation.error || observation.temporary_error) {
      return { status: CANDIDATE_STATUSES.INSUFFICIENT_EVIDENCE, reasons: ['Catalog observation unavailable'] };
    }
    const observedPart = part(observation.part_number);
    if (!observedPart || observedPart.length !== 11) conflicts.push('Invalid observed part number');
    if (!isValidAsin(observation.asin)) missing.push('Valid observed ASIN required');
    const observedMarket = typeof observation.marketplace === 'string' ? observation.marketplace.trim().toLowerCase() : '';
    if (!ALLOWED_AMAZON_MARKETPLACES.has(observedMarket)) missing.push('Supported observed marketplace required');
    const observedGtin = gtin(observation);
    const checkedGtin = observedGtin == null || observedGtin === '' ? null : validateGtin(observedGtin);
    if (checkedGtin && !checkedGtin.valid) conflicts.push('Invalid observed GTIN');
    const historical = checkHistoricalMismatch(observedPart, observation.asin, `${title(observation)} ${value(mpn(observation))}`, checkedGtin?.normalized || '');
    if (historical.isMismatch) conflicts.push(`Historical mismatch: ${historical.record.id}`);
    if (registered && typeof registered === 'object' && !Array.isArray(registered)) {
      if (observedPart && part(registered.part_number) !== observedPart) conflicts.push('Part number mismatch');
      if (isValidAsin(observation.asin) && value(registered.asin) !== value(observation.asin)) conflicts.push('ASIN mismatch');
      if (observedMarket && value(registered.marketplace) !== value(observedMarket)) conflicts.push('Marketplace mismatch');
      for (const [label, left, right] of [
        ['Manufacturer', registered.manufacturer, observation.manufacturer],
        ['Brand', registered.brand, observation.brand],
        ['MPN', mpn(registered), mpn(observation)],
        ['Product model', registered.trade_number, observation.trade_number],
        ['Variant', registered.variant, observation.variant],
        ['OEM/aftermarket', kind(registered), kind(observation)]
      ]) {
        if (value(left) && value(right) && value(left) !== value(right)) conflicts.push(`${label} mismatch`);
        else if (value(left) && !value(right)) missing.push(`Observed ${label.toLowerCase()} required`);
      }
      if (registered.package_quantity != null) {
        const expected = Number(registered.package_quantity);
        const actual = Number(observation.package_quantity);
        if (!Number.isInteger(expected) || expected < 1 || (observation.package_quantity != null && (!Number.isInteger(actual) || actual < 1 || actual !== expected))) conflicts.push('Package quantity mismatch');
        else if (observation.package_quantity == null) missing.push('Observed package quantity required');
      }
      if (gtin(registered) != null && gtin(registered) !== '') {
        const known = validateGtin(gtin(registered));
        if (!known.valid) conflicts.push('Invalid registered GTIN');
        else if (checkedGtin?.valid && known.normalized !== checkedGtin.normalized) conflicts.push('GTIN mismatch');
        else if (!checkedGtin) missing.push('Observed GTIN required');
      }
      if (registered.specifications && typeof registered.specifications === 'object') {
        for (const [key, expected] of Object.entries(registered.specifications)) {
          const actual = observation.specifications?.[key];
          if (actual == null) missing.push(`Observed specification ${key} required`);
          else if (value(String(expected)) !== value(String(actual))) conflicts.push(`Specification ${key} mismatch`);
        }
      }
    } else missing.push('Registered product identity corroboration required');
    if (conflicts.length) return { status: CANDIDATE_STATUSES.REJECTED, reasons: conflicts };
    if (missing.length) return { status: CANDIDATE_STATUSES.INSUFFICIENT_EVIDENCE, reasons: missing };
    const verified = registered.status === 'VERIFIED' || registered.status === 'ACTIVE' || registered.verification_status === 'VERIFIED_EXACT_MATCH';
    if (verified && TwoGateVerifier.verifyOffer(registered, context).passed && (registered.status === 'VERIFIED' || registered.status === 'ACTIVE' || isProductionVerifiedAmazonOffer(registered))) {
      return { status: CANDIDATE_STATUSES.VERIFIED, reasons: [] };
    }
    return { status: CANDIDATE_STATUSES.STAGED, reasons: ['Independent ASIN corroboration and two-gate verification required'] };
  }

  static matchCandidates(registeredCandidates, observations, context = {}) {
    if (!Array.isArray(registeredCandidates) || !Array.isArray(observations)) throw new TypeError('Candidates and observations must be arrays');
    return observations.map(observation => {
      const matches = registeredCandidates.filter(candidate => part(candidate?.part_number) === part(observation?.part_number));
      const registered = matches.find(candidate => value(candidate.asin) === value(observation?.asin) && value(candidate.marketplace) === value(observation?.marketplace)) ?? matches[0];
      return { observation, registered: registered ?? null, ...this.matchCandidate(registered, observation, context) };
    });
  }
}
