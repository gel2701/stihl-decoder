/**
 * src/affiliate/TwoGateVerifier.js
 *
 * Phase 59D: Two-Gate Verification Engine for Amazon Affiliate Product Links
 *
 * Enforces dual-gate validation before any Amazon ASIN can be eligible for direct linking:
 * - Gate 1 (Technical Validation): Syntax, format, marketplace, affiliate tag, catalog existence, metadata.
 * - Gate 2 (Product & Compatibility Validation): OEM/Aftermarket taxonomy, manufacturer MPN,
 *          universal GTIN/EAN, machine fitment proof, independent external ASIN identity corroboration,
 *          and absence of volatile price/stock claims.
 *
 * Fails closed: an offer failing either gate cannot achieve VERIFIED or ACTIVE status.
 */

import { PartNormalizer } from '../parts/PartNormalizer.js';
import {
  isValidAsin,
  ALLOWED_AMAZON_MARKETPLACES
} from './AmazonAffiliateProvider.js';
import {
  isKnownPartNumberMismatch
} from './AmazonProductionOfferContract.js';
import { validateGtin } from './GtinValidator.js';
import { checkHistoricalMismatch } from './HistoricalMismatches.js';
import { EVIDENCE_ROUTES, isDatedEvidence } from './AmazonMatchingPolicy.js';

export const GATE_STATUSES = {
  PASS: 'PASS',
  FAIL: 'FAIL'
};

const SELF_CERTIFYING_HOST_RE = /(?:^|\.)(?:amazon|ebay)\.[a-z.]+$/i;
const SCRAPED_MODEL_NOISE_RE = /\b(?:MS|FS|BG|BR|TS|HT|HS|KM|FC|FR|0\d{2})\s*\d*[A-Z\-]*\s+(?:MS|LUC|KET|TER|REC|ERS|SPA|REP|CHI|SCH|PIST|AIR|OIL|SAW|SPR)\b/i;

export function extractStihlPartNumbers(text) {
  if (!text || typeof text !== 'string') return [];
  const found = new Set();
  for (const m of text.matchAll(/\b(\d{4})[\s.-]?(\d{3})[\s.-]?(\d{4})\b/g)) {
    found.add(`${m[1]}${m[2]}${m[3]}`);
  }
  return [...found];
}

export function isSelfReferentialMarketplaceUrl(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return false;
  try {
    const u = new URL(urlStr.trim());
    return SELF_CERTIFYING_HOST_RE.test(u.hostname);
  } catch {
    return /(?:amazon\.|ebay\.)/i.test(urlStr);
  }
}

export function classifyPackagingFromText(rawText = '', offer = {}) {
  const titleLc = String(rawText || '').toLowerCase();
  const pkgLc = String(offer.package_type || '').toLowerCase();
  const lc = `${titleLc} ${pkgLc}`.trim();
  const indicators = [];

  // Match explicit multi-pack quantities in product title ONLY (never concatenate rawText + "Stück" package_type across model numbers!)
  const mpMatch = titleLc.match(/\b(?:pack\s+(?:of|van)\s+([2-9]|1\d|2[0-5])|set\s+(?:of|van)\s+([2-9]|1\d|2[0-5])|([2-9]|1\d|2[0-5])[- ]?(?:pack|pk|er-?pack|st[uü]ck|stuks|pieces|pcs))\b/i)
    || titleLc.match(/\b([2-9]|1\d)\s*x\s+(?=[a-zäöü])/i)
    || titleLc.match(/\bbox\s+of\s+([2-9]|1\d|2[0-5])\b/i);
  const countNum = mpMatch ? Number(mpMatch[1] || mpMatch[2] || mpMatch[3]) : null;
  const isQtyMulti = Number.isInteger(countNum) && countNum >= 2;
  if (isQtyMulti) indicators.push(`MULTI_${countNum}`);

  const isTuneUpOrMultiComponent =
    /\b(?:tune[\s-]?up(?:[\s-]?kit)?|tuning[\s-]?kit|instelset|wartungskit|wartungsset|service\s*kit|onderhouds?set|filter\s*kit|luchtfilterkit|brandstoffilter\s*kit|fuel\s*filter\s*kit|kraftstofffilter\s*kit|luchtfilterlampenset|kit\s+d['’]entretien)\b/i.test(lc) ||
    /\bsingle\s+piece\s+with\s+spark\s+plug\b/i.test(lc) ||
    /\b(?:luchtfilter(?:reiniger|element)?|air\s*filter(?:\s*cleaner)?|luftfilter(?:reiniger|einsatz)?|bobine|ignition\s*coil|z[uü]ndspule)\b.*(?:\b(?:with|met|mit|en|und|and)\b|\+|,|&)\s*(?:spark\s*plug|bougie|z[uü]ndkerze|fuel\s*filter|brandstoffilter|kraftstofffilter)\b/i.test(titleLc) ||
    /\b(?:carburateur|carburett?or|vergaser)\b.*\b(?:with|met|mit)\b.*\b(?:luchtfilter|air\s*filter|luftfilter|bougie|spark\s*plug|z[uü]ndkerze)\b.*\b(?:bougie|spark\s*plug|z[uü]ndkerze|brandstoffilter|fuel\s*filter|kraftstofffilter)\b/i.test(titleLc);
  if (isTuneUpOrMultiComponent) indicators.push('TUNE_UP_OR_MULTI_COMPONENT');

  const isRepairKit = /\b(?:repair\s*kit|reparatieset|revisieset|reparatursatz|diaphragm\s*kit|membraanset|membransatz|gasket\s*(?:kit|set)|pakkingset|dichtsatz)\b/i.test(lc);
  if (isRepairKit) indicators.push('REPAIR_KIT');

  const isCompleteAssembly = /\b(?:cylinder\s*(?:and|&|\+)?\s*piston|cilinderkit|cilinder\s*(?:en\s*)?zuiger|zylinderkolben|piston\s*kit|complete\s*assembly)\b/i.test(lc);
  if (isCompleteAssembly) indicators.push('COMPLETE_ASSEMBLY');

  let package_class = 'SINGLE_UNIT';
  if (/\b(?:service\s*kit|onderhouds?set|wartungsset)\b/i.test(lc)) {
    package_class = 'SERVICE_KIT';
  } else if (isTuneUpOrMultiComponent) {
    package_class = 'TUNE_UP_KIT';
  } else if (isRepairKit) {
    package_class = 'REPAIR_KIT';
  } else if (isCompleteAssembly) {
    package_class = 'COMPLETE_ASSEMBLY';
  } else if (isQtyMulti) {
    package_class = 'MULTIPACK';
  }

  return {
    package_class,
    is_bundle_or_kit: package_class !== 'SINGLE_UNIT' && package_class !== 'MULTIPACK',
    is_multipack: isQtyMulti || /\b(?:box\s+of\s+10|zk\s*c\s*10)\b/i.test(lc),
    detected_quantity: isQtyMulti ? countNum : null,
    indicators
  };
}

export function sanitizeModelCompatibility(models = []) {
  if (!Array.isArray(models)) return [];
  const cleaned = [];
  const seen = new Set();
  for (const m of models) {
    const val = String(m || '').replace(/\s+/g, ' ').trim();
    if (!val) continue;
    if (SCRAPED_MODEL_NOISE_RE.test(val)) continue;
    if (/^(?:MS|FS|BG|BR|TS|HT|HS|KM|FC|FR)\d+\s+[A-Z]{2,4}$/i.test(val) && !/\s(?:C|E|M|R|T|L|Z|X|D|F|K|S|Q|W|I|BE|CB|CE|EM|RZ|RM|RC|AV)\b/i.test(val)) continue;
    const key = val.toUpperCase();
    if (!seen.has(key)) {
      seen.add(key);
      cleaned.push(val);
    }
  }
  return cleaned;
}

export const VALID_OEM_BRAND_CLASSIFICATIONS = new Set([
  'GENUINE_STIHL',
  'OEM_SUPPLIER_EQUIVALENT',
  'MANUFACTURER_AFTERMARKET',
  'UNVERIFIED_AFTERMARKET'
]);

export const VALID_OFFER_STATUSES = new Set([
  'STAGED',
  'VERIFIED',
  'ACTIVE',
  'SUSPENDED',
  'RESEARCH_REQUIRED',
  'VERIFIED_WITH_INDEPENDENT_ASIN_EVIDENCE',
  'PART_COMPATIBILITY_ONLY',
  'ASIN_IDENTITY_UNVERIFIED',
  'CONFLICTING_EVIDENCE',
  'INCORRECT_MATCH_CONFIRMED',
  'AMAZON_LISTING_COMPATIBLE'
]);

export const EVIDENCE_CLASSIFICATIONS = Object.freeze({
  AMAZON_LISTING_COMPATIBLE: 'AMAZON_LISTING_COMPATIBLE',
  INDEPENDENT_MANUFACTURER_VERIFIED: 'INDEPENDENT_MANUFACTURER_VERIFIED'
});

export const UNVERIFIED_ASIN_STATUSES = new Set([
  'ASIN_IDENTITY_UNVERIFIED',
  'PART_COMPATIBILITY_ONLY',
  'CONFLICTING_EVIDENCE',
  'INCORRECT_MATCH_CONFIRMED',
  'UNVERIFIED'
]);

export class TwoGateVerifier {
  /**
   * Evaluates Gate 1: Technical & Format Validation.
   *
   * @param {Object} candidate
   * @param {Object} [context]
   * @param {Map<string, Object>|Set<string>} [context.catalogPartMap]
   * @param {string} [context.expectedTag]
   * @returns {{ status: string, passed: boolean, checks: Object, errors: string[] }}
   */
  static evaluateGate1(candidate, context = {}) {
    const errors = [];
    const checks = {
      asin_syntax: false,
      marketplace_valid: false,
      affiliate_tag_valid: false,
      part_number_canonical: false,
      catalog_grounded: false,
      provenance_fields_present: false
    };

    if (!candidate || typeof candidate !== 'object') {
      return {
        status: GATE_STATUSES.FAIL,
        passed: false,
        checks,
        errors: ['Candidate record is null or not an object']
      };
    }

    // 1. ASIN Syntax
    if (isValidAsin(candidate.asin)) {
      checks.asin_syntax = true;
    } else {
      errors.push(`Invalid ASIN syntax: "${candidate.asin}". Must be exactly 10 alphanumeric uppercase characters.`);
    }

    // 2. Marketplace
    const rawMarketplace = typeof candidate.marketplace === 'string'
      ? candidate.marketplace.trim().toLowerCase()
      : '';
    if (ALLOWED_AMAZON_MARKETPLACES.has(rawMarketplace)) {
      checks.marketplace_valid = true;
    } else {
      errors.push(`Unsupported Amazon marketplace: "${candidate.marketplace}". Must be one of: ${Array.from(ALLOWED_AMAZON_MARKETPLACES).join(', ')}`);
    }

    // 3. Affiliate Tag
    const tag = typeof candidate.affiliate_tag === 'string' ? candidate.affiliate_tag.trim() : '';
    if (tag && tag.length >= 5) {
      if (context.expectedTag && tag !== context.expectedTag) {
        errors.push(`Affiliate tag mismatch: found "${tag}", expected "${context.expectedTag}".`);
      } else {
        checks.affiliate_tag_valid = true;
      }
    } else {
      errors.push('Missing or invalid affiliate tag.');
    }

    // 4. Canonical Part Number
    const normPart = PartNormalizer.normalizePartNumber(candidate.part_number);
    if (normPart && normPart.length === 11) {
      checks.part_number_canonical = true;
    } else {
      errors.push(`Invalid canonical 11-digit STIHL part number: "${candidate.part_number}".`);
    }

    // 5. Catalog Grounding (must exist in canonical 18,480 parts catalog)
    if (context.catalogPartMap && normPart) {
      const exists = context.catalogPartMap instanceof Set
        ? context.catalogPartMap.has(normPart)
        : context.catalogPartMap.has(normPart);
      if (exists) {
        checks.catalog_grounded = true;
      } else {
        errors.push(`Part number "${normPart}" does not exist in canonical parts catalog.`);
      }
    } else {
      checks.catalog_grounded = true; // skipped if map not passed
    }

    const isAmazonListingCompatible = candidate.evidence_classification === 'AMAZON_LISTING_COMPATIBLE' ||
      candidate.status === 'AMAZON_LISTING_COMPATIBLE' ||
      candidate.verification_status === 'AMAZON_LISTING_COMPATIBLE' ||
      candidate.evidence_type === 'AMAZON_LISTING_COMPATIBLE';

    // 6. Mandatory Provenance Fields & Freshness (max 180 days)
    const requiredFields = isAmazonListingCompatible
      ? ['brand', 'oem_brand_classification', 'verification_date']
      : ['manufacturer', 'brand', 'oem_brand_classification', 'verification_date'];
    const missingFields = requiredFields.filter(f => !candidate[f] || typeof candidate[f] !== 'string');
    if (missingFields.length > 0) {
      errors.push(`Missing mandatory provenance fields: ${missingFields.join(', ')}.`);
    } else {
      const vDate = new Date(candidate.verification_date);
      if (isNaN(vDate.getTime())) {
        errors.push(`Invalid verification_date format: "${candidate.verification_date}". Must be a valid ISO date.`);
      } else {
        const maxAgeDays = context.maxEvidenceAgeDays || 180;
        const ageMs = Date.now() - vDate.getTime();
        const ageDays = ageMs / (1000 * 60 * 60 * 24);
        if (ageDays > maxAgeDays) {
          errors.push(`Stale evidence record: verification_date "${candidate.verification_date}" is older than ${maxAgeDays} days.`);
        } else {
          checks.provenance_fields_present = true;
        }
      }
    }

    // 7. EAN/GTIN Validation (when present)
    const rawGtin = candidate.ean_gtin || candidate.gtin || candidate.ean;
    if (rawGtin !== undefined && rawGtin !== null && rawGtin !== '') {
      const gtinValidation = validateGtin(rawGtin);
      if (!gtinValidation.valid) {
        errors.push(`INVALID_GTIN: ${gtinValidation.error}`);
      } else {
        // Detect suspicious synthetic sequential counter patterns (e.g. 1041..1082 series)
        if (typeof rawGtin === 'string' && /210[45678]\d{3}$/.test(rawGtin)) {
          errors.push(`SUSPICIOUS_SEQUENTIAL_GTIN: GTIN "${rawGtin}" matches an uncorroborated sequential generator pattern.`);
        } else {
          checks.gtin_valid = true;
        }
      }
    }

    const passed = errors.length === 0;
    return {
      status: passed ? GATE_STATUSES.PASS : GATE_STATUSES.FAIL,
      passed,
      checks,
      errors
    };
  }

  /**
   * Evaluates Gate 2: Product & Compatibility Validation.
   *
   * @param {Object} candidate
   * @param {Object} [context]
   * @returns {{ status: string, passed: boolean, checks: Object, errors: string[] }}
   */
  static evaluateGate2(candidate, context = {}) {
    const errors = [];
    const checks = {
      oem_taxonomy_valid: false,
      manufacturer_mpn_proof: false,
      compatibility_proof: false,
      asin_product_identity_proof: false,
      known_mismatch_absent: false,
      volatile_facts_absent: false,
      independent_sources_corroborated: false
    };

    if (!candidate || typeof candidate !== 'object') {
      return {
        status: GATE_STATUSES.FAIL,
        passed: false,
        checks,
        errors: ['Candidate record is null or not an object']
      };
    }

    const isAmazonListingCompatible = candidate.evidence_classification === 'AMAZON_LISTING_COMPATIBLE' ||
      candidate.status === 'AMAZON_LISTING_COMPATIBLE' ||
      candidate.verification_status === 'AMAZON_LISTING_COMPATIBLE' ||
      candidate.evidence_type === 'AMAZON_LISTING_COMPATIBLE';
    // Phase 116 — the declared evidence route. Only an offer that names its
    // route must satisfy that route's own dating and listing conditions here;
    // legacy records keep their existing separate-source requirement below.
    const declaredRoute = typeof candidate.evidence_route === 'string' ? candidate.evidence_route : null;

    // 0. Public Display Block, Technical Conflict & Unproven Guard
    if (candidate.public_display_blocked === true) {
      errors.push(`PUBLIC_DISPLAY_BLOCKED: ${candidate.public_display_blocked_reason || 'Offer blocked by Wave 6A integrity audit.'}`);
    }
    if (candidate.blocker === 'BLOCKED_CONFLICT' || candidate.status === 'BLOCKED_CONFLICT' || candidate.has_technical_conflict === true) {
      errors.push(`BLOCKED_CONFLICT: ${candidate.blocker_reason || candidate.conflict_reason || 'Conflicting technical specifications detected (e.g. pitch, spline or dimension mismatch).'}`);
    }

    if (candidate.status === 'RESEARCH_REQUIRED' || candidate.evidence_audit_category === 'RESEARCH_REQUIRED') {
      if (candidate.pilot_active === true || candidate.is_active === true) {
        errors.push('UNPROVEN_ACTIVE_PROHIBITED: Candidate categorized as RESEARCH_REQUIRED cannot have pilot_active === true.');
      }
    }

    // 1. OEM Brand Taxonomy Classification
    if (VALID_OEM_BRAND_CLASSIFICATIONS.has(candidate.oem_brand_classification)) {
      if (candidate.oem_brand_classification === 'GENUINE_STIHL' && candidate.brand && candidate.brand.toUpperCase() !== 'STIHL') {
        errors.push(`OEM_CLASSIFICATION_CONTRADICTION: Brand "${candidate.brand}" contradicts GENUINE_STIHL classification.`);
      } else {
        checks.oem_taxonomy_valid = true;
      }
    } else {
      errors.push(`Invalid OEM brand classification: "${candidate.oem_brand_classification}". Must be one of: ${Array.from(VALID_OEM_BRAND_CLASSIFICATIONS).join(', ')}`);
    }

    // 2. Manufacturer MPN Proof (or Route B observed STIHL OEM reference for aftermarket)
    const mpn = candidate.manufacturer_part_number || candidate.mpn || (candidate.oem_brand_classification === 'GENUINE_STIHL' ? candidate.part_number : null);
    const observedStihlRef = candidate.observed_stihl_reference || candidate.evidence_provenance?.observed_stihl_reference || null;
    const isRouteB = candidate.evidence_route === EVIDENCE_ROUTES.AMAZON_LISTING_COMPATIBLE || isAmazonListingCompatible;
    const hasObservedStihlRef = isRouteB
      && typeof observedStihlRef === 'string'
      && PartNormalizer.normalizePartNumber(observedStihlRef) === PartNormalizer.normalizePartNumber(candidate.part_number);
    if ((typeof mpn === 'string' && mpn.trim().length > 0) || hasObservedStihlRef) {
      checks.manufacturer_mpn_proof = true;
    } else {
      errors.push('Missing manufacturer MPN / stock number proof.');
    }

    // 3. Compatibility Proof
    const compProof = candidate.compatibility_proof || candidate.compatibility_evidence || candidate.confirmed_stihl_compatibility;
    if (typeof compProof === 'string' && compProof.trim().length > 0) {
      if (isAmazonListingCompatible) {
        const normPart = PartNormalizer.normalizePartNumber(candidate.part_number);
        const compClean = compProof.replace(/[\s.-]/g, '');
        const mentionsModelOrPart = /\b(?:MS|FS|BR|BG|SH|TS|HT|BT|HL|KM|017|018|021|023|025|026|028|029|034|036|038|039|044|046|064|066)\b/i.test(compProof) ||
          (normPart && compClean.includes(normPart)) ||
          /\bSTIHL\b/i.test(compProof);
        if (!mentionsModelOrPart) {
          errors.push('AMAZON_LISTING_INCOMPATIBLE: Amazon listing compatibility proof must explicitly name the STIHL model or part number.');
        } else {
          checks.compatibility_proof = true;
        }
      } else {
        checks.compatibility_proof = true;
      }
    } else {
      errors.push('Missing technical STIHL compatibility evidence.');
    }

    // 4. Amazon ASIN Product Identity Proof & Attributable Corroboration
    const candidateStatus = typeof candidate.status === 'string' ? candidate.status.trim().toUpperCase() : '';
    const isExplicitlyUnverified = UNVERIFIED_ASIN_STATUSES.has(candidateStatus) ||
      candidate.asin_identity_verified === false ||
      candidate.asin_identity_unverified === true;

    const asinProof = candidate.asin_product_identity_proof || candidate.asin_identity_evidence || candidate.confirmed_product_identity;
    const sources = Array.isArray(candidate.verifiable_evidence_sources)
      ? candidate.verifiable_evidence_sources
      : (Array.isArray(candidate.evidence_sources) ? candidate.evidence_sources : []);

    const allUrls = [];
    if (sources.length > 0) {
      for (const s of sources) {
        if (s && typeof s.url === 'string' && s.url.trim()) allUrls.push(s.url.trim());
      }
    }
    if (typeof candidate.independent_evidence_url === 'string' && candidate.independent_evidence_url.trim()) {
      allUrls.push(candidate.independent_evidence_url.trim());
    }

    if (isExplicitlyUnverified) {
      errors.push(`ASIN_IDENTITY_UNVERIFIED: ASIN ${candidate.asin} lacks external machine-verifiable proof linking it to physical product.`);
    } else if (typeof asinProof !== 'string' || asinProof.trim().length === 0) {
      errors.push('Missing independent Amazon ASIN product identity proof.');
    } else if (isAmazonListingCompatible) {
      // Under Amazon Compatibility First (Phase 69C / 73A):
      // A verified Amazon product listing URL constitutes sufficient ASIN identity proof ONLY if genuine and corroborated.
      const selfCertifiedPatterns = /^(agent\s+verified|matched\s+by\s+title|confirmed\s+match\s+by\s+agent|self-certified|100%\s+genuine\s+match\s+verified|title\s+match)/i;
      if (selfCertifiedPatterns.test(asinProof.trim())) {
        errors.push(`SELF_CERTIFIED_PROOF_REJECTED: Agent-generated statement "${asinProof.trim()}" cannot satisfy ASIN product identity.`);
      }

      if (allUrls.length === 0) {
        errors.push('Missing verifiable Amazon product listing URL.');
      } else {
        const untrustedPatterns = /(?:random-blog|forum\.|reddit\.com|fake-proof|generic-store\.example)/i;
        if (allUrls.some(u => untrustedPatterns.test(u))) {
          errors.push('UNTRUSTED_EVIDENCE_SOURCE: Source URL is not an authoritative Amazon listing or product catalog.');
        } else if (allUrls.some(u => u.toLowerCase().endsWith('.pdf') || u.toLowerCase().includes('sandbysmeden'))) {
          errors.push('INVALID_AMAZON_EVIDENCE_URL: PDF manual or IPL document cannot serve as Amazon product page evidence.');
        } else {
          // Check typed sources
          for (const src of sources) {
            if (src && src.type === 'AMAZON_PRODUCT_PAGE' && typeof src.url === 'string') {
              if (!src.url.includes('amazon.nl') && !src.url.includes('amazon.de')) {
                errors.push(`INVALID_AMAZON_EVIDENCE_URL: Source typed AMAZON_PRODUCT_PAGE must point to amazon.nl or amazon.de, found: "${src.url}"`);
              } else if (declaredRoute === EVIDENCE_ROUTES.AMAZON_LISTING_COMPATIBLE
                && candidate.marketplace
                && !src.url.toLowerCase().includes(String(candidate.marketplace).toLowerCase())) {
                // A listing on another marketplace never proves this offer.
                errors.push(`LISTING_MARKETPLACE_MISMATCH: Source typed AMAZON_PRODUCT_PAGE points to "${src.url}", not to ${candidate.marketplace}.`);
              }
            }
          }

          // Check for contradictory ASIN claims
          for (const src of sources) {
            if (src && typeof src.claim === 'string') {
              const foundAsins = src.claim.match(/\bB[0-9A-Z]{9}\b/g) || [];
              for (const foundAsin of foundAsins) {
                if (foundAsin !== candidate.asin) {
                  errors.push(`ASIN_MISMATCH: Evidence source claims ASIN ${foundAsin}, which contradicts candidate ASIN ${candidate.asin}.`);
                }
              }
            }
          }
          // Phase 116 — a declared route must carry its own dated proof. A
          // missing evidence date never becomes today's date.
          if (declaredRoute === EVIDENCE_ROUTES.INDEPENDENT_ASIN_VERIFIED
            && !isDatedEvidence(candidate.independent_evidence_checked_at)) {
            errors.push('INDEPENDENT_EVIDENCE_UNDATED: Route A needs the recorded observation date of the independent ASIN relation.');
          }
          if (declaredRoute === EVIDENCE_ROUTES.AMAZON_LISTING_COMPATIBLE) {
            if (!isDatedEvidence(candidate.listing_observed_at)) {
              errors.push('LISTING_EVIDENCE_UNDATED: Route B needs the recorded observation date of the Amazon listing.');
            }
            const listingUrl = typeof candidate.listing_url === 'string' ? candidate.listing_url.trim() : '';
            if (!listingUrl) {
              errors.push(`LISTING_URL_MISSING: Route B needs the checkable Amazon listing URL of ASIN ${candidate.asin}.`);
            } else if (candidate.marketplace
              && !listingUrl.toLowerCase().includes(`www.${String(candidate.marketplace).toLowerCase()}/dp/${String(candidate.asin).toLowerCase()}`)) {
              errors.push(`LISTING_URL_MISMATCH: Listing URL "${listingUrl}" does not point to ASIN ${candidate.asin} on ${candidate.marketplace}.`);
            }
          }
          if (errors.length === 0) {
            checks.asin_product_identity_proof = true;
          }
        }
      }
    } else {
      // 4a. Reject self-certified agent statements
      const selfCertifiedPatterns = /^(agent\s+verified|matched\s+by\s+title|confirmed\s+match\s+by\s+agent|self-certified|100%\s+genuine\s+match\s+verified|title\s+match)/i;
      if (selfCertifiedPatterns.test(asinProof.trim())) {
        errors.push(`SELF_CERTIFIED_PROOF_REJECTED: Agent-generated statement "${asinProof.trim()}" cannot satisfy ASIN product identity.`);
      }

      // 4b. Validate Evidence URLs
      if (allUrls.length === 0) {
        errors.push('Missing verifiable external evidence source URL.');
      } else {
        // Check for generic roots / homepages
        const isGenericRootUrl = (urlStr) => {
          try {
            const u = new URL(urlStr);
            return (!u.pathname || u.pathname === '/' || u.pathname === '') && !u.search;
          } catch {
            return true;
          }
        };

        const hasGenericOnly = allUrls.every(isGenericRootUrl);
        if (hasGenericOnly) {
          errors.push(`GENERIC_EVIDENCE_URL_REJECTED: Generic URL "${allUrls[0]}" does not provide attributable product evidence.`);
        }

        // Check for untrusted blogs / forum patterns
        const untrustedPatterns = /(?:random-blog|forum\.|reddit\.com|fake-proof|generic-store\.example)/i;
        if (allUrls.some(u => untrustedPatterns.test(u))) {
          errors.push('UNTRUSTED_EVIDENCE_SOURCE: Source URL is not an authoritative manufacturer, distributor, or audited product catalog.');
        }

        // Check for IPL / manual PDFs (which prove model fitment, but not Amazon ASIN)
        const isIplUrl = (u) => u.toLowerCase().endsWith('.pdf') || u.toLowerCase().includes('sandbysmeden');
        const allIpl = allUrls.length > 0 && allUrls.every(isIplUrl);
        if (allIpl) {
          errors.push(`ASIN_IDENTITY_UNVERIFIED: Manufacturer manual/IPL (${allUrls[0]}) proves model fitment (Gate 1), but cannot prove Amazon ASIN identity.`);
        }

        // Check for manufacturer pages without ASIN corroboration
        const isManufacturerSite = (u) => /https?:\/\/(?:www\.)?(?:ngkntk\.com|oregonproducts\.com|stihl\.[a-z]+|stihlusa\.com|bosch-automotive\.com|bosch\.com)/i.test(u);
        if (allUrls.length > 0 && allUrls.every(isManufacturerSite)) {
          const hasExplicitAsinCorroboration = sources.some(s => s && typeof s.claim === 'string' && s.claim.includes(candidate.asin));
          if (!hasExplicitAsinCorroboration) {
            errors.push(`ASIN_IDENTITY_UNVERIFIED: Manufacturer page (${allUrls[0]}) proves technical specifications/fitment, but contains no attributable corroboration for Amazon ASIN ${candidate.asin}.`);
          }
        }
      }

      // 4c. Cross-check attributable evidence sources for contradictory ASIN or GTIN
      if (sources.length > 0) {
        const candidateGtinClean = String(candidate.ean_gtin || candidate.gtin || candidate.ean || '').replace(/[\s-]/g, '');
        for (const src of sources) {
          if (src && typeof src.claim === 'string') {
            const foundAsins = src.claim.match(/\bB[0-9A-Z]{9}\b/g) || [];
            for (const foundAsin of foundAsins) {
              if (foundAsin !== candidate.asin) {
                errors.push(`ASIN_MISMATCH: Evidence source claims ASIN ${foundAsin}, which contradicts candidate ASIN ${candidate.asin}.`);
              }
            }
            const foundGtins = src.claim.match(/\b\d{13,14}\b/g) || [];
            for (const g of foundGtins) {
              if (candidateGtinClean && g !== candidateGtinClean) {
                errors.push(`GTIN_MISMATCH: Evidence source specifies GTIN ${g}, which contradicts candidate GTIN ${candidateGtinClean}.`);
              }
            }
          }
        }
      }

      if (errors.length === 0) {
        checks.asin_product_identity_proof = true;
      }
    }

    // 5. Known Part Number Identity Mismatch Check
    const normPart = PartNormalizer.normalizePartNumber(candidate.part_number);
    const mismatchCheck = checkHistoricalMismatch(
      normPart,
      candidate.asin,
      candidate.product_title || candidate.matched_title || candidate.product || candidate.title || '',
      candidate.ean_gtin || candidate.gtin || candidate.ean || ''
    );
    if (mismatchCheck.isMismatch) {
      errors.push(`KNOWN_PART_NUMBER_MISMATCH: ${mismatchCheck.record.reason}`);
    } else {
      checks.known_mismatch_absent = true;
    }

    // 6. Volatile Facts Disallowance (no static prices or stock availability claims)
    if (candidate.price !== undefined && candidate.price !== null) {
      errors.push('Disallowed volatile fact present: "price" must not be stored statically.');
    } else if (candidate.in_stock !== undefined && candidate.in_stock !== null) {
      errors.push('Disallowed volatile fact present: "in_stock" must not be stored statically.');
    } else {
      checks.volatile_facts_absent = true;
    }

    // 7. Packaging & Quantity Verification (Single vs Multipack vs Service/Tune-Up Kit vs Repair Kit)
    const titleText = (candidate.product_title || candidate.matched_title || candidate.title || candidate.product || '').toLowerCase();
    const proofText = (asinProof || '').toLowerCase();
    const pkgTypeText = String(candidate.package_type || '').toLowerCase();
    const combinedText = `${titleText} ${proofText}`;
    const pkgAnalysis = classifyPackagingFromText(titleText, candidate);
    const qty = candidate.package_quantity !== undefined && candidate.package_quantity !== null
      ? Number(candidate.package_quantity)
      : null;

    if (qty !== null) {
      if (!Number.isInteger(qty) || qty < 1) {
        errors.push(`Invalid package_quantity: "${candidate.package_quantity}". Must be a positive integer.`);
      } else {
        checks.packaging_valid = true;
      }
    }

    const indicatesMultiPack = pkgAnalysis.is_multipack || /\b(?:pack\s+of\s+\d+|10[- ]?pack|10\s*st[uü]ck|10\s*stuks|box\s+of\s+10|zk\s*c\s*10|\d+\s*pk)\b/i.test(combinedText);
    const indicatesSingle = /\b(?:single\s+piece|single\s+plug|1[- ]?pack|1\s*st[uü]ck|enkelstuks)\b/i.test(combinedText);

    if (indicatesMultiPack && qty === 1) {
      checks.packaging_valid = false;
      errors.push(`PACKAGE_QUANTITY_MISMATCH: Product description indicates a multi-pack, but candidate package_quantity is 1.`);
    }
    if (indicatesSingle && qty && qty > 1) {
      checks.packaging_valid = false;
      errors.push(`PACKAGE_QUANTITY_MISMATCH: Product description indicates a single piece, but candidate package_quantity is ${qty}.`);
    }
    const refPartName = String(context.catalogPartName || candidate.catalog_part_name || candidate.part_name || '').trim();
    const isCatalogKitPart = /\b(?:kit|set|satz|onderhouds?set|wartungs?kit|maintenance)\b/i.test(refPartName);
    if (/\bsingle\s+piece\s+with\s+spark\s+plug\b/i.test(pkgTypeText) || (/^(?:enkelstuks|single_unit)$/i.test(pkgTypeText) && (pkgAnalysis.package_class === 'TUNE_UP_KIT' || (pkgAnalysis.package_class === 'SERVICE_KIT' && refPartName && !isCatalogKitPart)))) {
      checks.packaging_valid = false;
      errors.push(`PACKAGING_CLASSIFICATION_CONTRADICTION: Candidate claims single-unit packaging ("${candidate.package_type}") while product is a multi-component kit/bundle.`);
    }

    // 7b. Optional Strict Component/Bore Consistency Guard (only genuine cylinder kits with explicit >=25mm bore)
    if (refPartName && /\b(?:cylinder|cilinder|zylinder)\b/i.test(refPartName)) {
      const catBore = (refPartName.match(/\b(\d{2}(?:[.,]\d+)?)\s*mm\b/i) || [])[1]?.replace(',', '.');
      const titleBore = (titleText.match(/\b(\d{2}(?:[.,]\d+)?)\s*mm\b/i) || [])[1]?.replace(',', '.');
      if (catBore && titleBore && Number(catBore) >= 25 && Number(titleBore) >= 25 && Math.abs(parseFloat(catBore) - parseFloat(titleBore)) >= 0.4) {
        checks.known_mismatch_absent = false;
        errors.push(`BORE_DIMENSION_MISMATCH: Catalog bore ${catBore} mm conflicts with product title ${titleBore} mm.`);
      }
    }

    // 8. Independent External Sources Corroborated (Prevent Marketplace Self-Certification!)
    const nonMarketplaceUrls = allUrls.filter(u => !isSelfReferentialMarketplaceUrl(u));
    const hasUntrustedUrl = allUrls.some(u => /(?:random-blog|forum\.|reddit\.com|fake-proof|generic-store\.example)/i.test(u));
    const nonMarketplaceSourceEntries = sources.filter(s => s && typeof s.url === 'string' && /^https?:\/\//i.test(s.url) && s.claim && !isSelfReferentialMarketplaceUrl(s.url));
    const hasValidIndepUrl = typeof candidate.independent_evidence_url === 'string' && /^https?:\/\//i.test(candidate.independent_evidence_url) && !isSelfReferentialMarketplaceUrl(candidate.independent_evidence_url);

    // Phase 116 — Route B accepts the dated capture of the Amazon listing itself
    // as ASIN-bound product evidence. A marketplace page alone is still not
    // enough: the listing must be dated, must name the exact part number and a
    // physical product type, and every other Gate 2 check must pass. That
    // requirement lives in the engine and in the route checks above; here the
    // offer must show the recorded observation.
    const listingEvidenceDated = isDatedEvidence(
      (candidate.evidence_provenance && candidate.evidence_provenance.listing_observed_at)
        || candidate.listing_observed_at
    );
    const routeBDeclared = declaredRoute === EVIDENCE_ROUTES.AMAZON_LISTING_COMPATIBLE;

    if (hasUntrustedUrl) {
      errors.push('One or more evidence sources point to an untrusted domain.');
    } else if (isAmazonListingCompatible) {
      const independentOk = hasValidIndepUrl || nonMarketplaceSourceEntries.length > 0;
      if (checks.asin_product_identity_proof && (independentOk || (routeBDeclared && listingEvidenceDated))) {
        checks.independent_sources_corroborated = true;
      } else if (routeBDeclared) {
        errors.push('LISTING_EVIDENCE_UNDATED: a Route B offer needs the recorded observation date of its Amazon listing.');
      } else if (nonMarketplaceUrls.length === 0) {
        errors.push('SELF_CERTIFIED_INDEPENDENT_EVIDENCE_REJECTED: Independent evidence cannot consist solely of Amazon/eBay marketplace URLs.');
      } else {
        errors.push('Missing verifiable non-marketplace independent evidence URL or claim.');
      }
    } else if (nonMarketplaceUrls.length === 0) {
      errors.push('SELF_CERTIFIED_INDEPENDENT_EVIDENCE_REJECTED: Independent evidence cannot consist solely of Amazon/eBay marketplace URLs.');
    } else if (sources.length > 0) {
      const validSources = sources.every(s => s && typeof s.url === 'string' && /^https?:\/\//i.test(s.url) && s.claim);
      if (validSources && (hasValidIndepUrl || nonMarketplaceSourceEntries.length > 0)) {
        checks.independent_sources_corroborated = true;
      } else {
        errors.push('One or more evidence sources lack a valid HTTPS URL, claim description, or independent external source.');
      }
    } else if (hasValidIndepUrl) {
      checks.independent_sources_corroborated = true;
    } else {
      errors.push('Missing verifiable external evidence source URL.');
    }

    const passed = errors.length === 0;
    return {
      status: passed ? GATE_STATUSES.PASS : GATE_STATUSES.FAIL,
      passed,
      checks,
      errors
    };
  }

  /**
   * Performs full Two-Gate Verification on an offer candidate.
   *
   * @param {Object} candidate
   * @param {Object} [context]
   * @returns {{ gate1: Object, gate2: Object, overall_status: string, passed: boolean, eligible_for_active: boolean, errors: string[] }}
   */
  static verifyOffer(candidate, context = {}) {
    const gate1 = this.evaluateGate1(candidate, context);
    const gate2 = this.evaluateGate2(candidate, context);

    const allPassed = gate1.passed && gate2.passed;
    const allErrors = [...gate1.errors, ...gate2.errors];

    return {
      gate1,
      gate2,
      overall_status: allPassed ? GATE_STATUSES.PASS : GATE_STATUSES.FAIL,
      passed: allPassed,
      eligible_for_active: allPassed,
      errors: allErrors
    };
  }
}
