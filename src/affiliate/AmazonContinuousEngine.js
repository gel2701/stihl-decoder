/**
 * src/affiliate/AmazonContinuousEngine.js
 *
 * Phase 113 — the continuous Amazon processing engine.
 *
 * One cycle does exactly one candidate:
 *   1. take the lock (a second worker stops),
 *   2. pick the next runnable candidate from the persistent queue,
 *   3. enrich it from the existing evidence archives,
 *   4. run the existing Two-Gate verification,
 *   5. activate through the existing VerifiedOfferRegistry when every condition
 *      passes, otherwise leave it in the working stock with a reason,
 *   6. save the checkpoint and the operator status.
 *
 * It never scrapes Amazon and never invents a product. A missing authorised
 * source is reported as SOURCE_UNAVAILABLE and blocks only that source.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { PartNormalizer } from '../parts/PartNormalizer.js';
import { PartCatalogResolver } from '../parts/PartCatalogResolver.js';
import { TwoGateVerifier, classifyPackagingFromText } from './TwoGateVerifier.js';
import { VerifiedOfferRegistry } from './VerifiedOfferRegistry.js';
import { checkHistoricalMismatch } from './HistoricalMismatches.js';
import { validateGtin } from './GtinValidator.js';
import { acquireBatchLock, releaseBatchLock } from './AffiliateBatchLock.js';
import {
  getAmazonActiveOverlayPath,
  getAmazonContinuousQueuePath,
  getAmazonContinuousStatusPath,
  projectRoot
} from './AffiliateStoragePaths.js';
import {
  AMAZON_QUEUE_STATUSES,
  buildAmazonQueueStatus,
  candidateKey,
  enqueueCandidate,
  loadAmazonQueue,
  recordCandidateResult,
  recordCycleCompletion,
  recordSourceStatus,
  saveAmazonQueue,
  selectNextCandidate
} from './AmazonContinuousQueue.js';
import { readAllAmazonSources, deriveBrandEvidence, isManufacturerBrandName } from './AmazonContinuousSources.js';
import {
  EVIDENCE_ROUTES,
  EVIDENCE_RULES_VERSION,
  MATCHING_POLICY_VERSION,
  SUPPORTED_INDEPENDENT_EVIDENCE_SCOPE,
  classifyEvidenceRoute,
  isDatedEvidence,
  listingEvidence,
  routeFieldsForOffer,
  titleMentionsPart as policyTitleMentionsPart
} from './AmazonMatchingPolicy.js';
import {
  ACTUAL_DELIVERY_EVIDENCE,
  CROSS_BORDER_UNPROVEN,
  EXPLICIT_DELIVERY_REFUSAL,
  LOCAL_DELIVERY_POLICY_VERSION,
  LOCAL_MARKETPLACE_DEFAULT,
  evaluateAmazonLocalDelivery,
  explicitDeliveryRefusalFor
} from './AmazonLocalDeliveryPolicy.js';

/**
 * Phase 116 — the evidence rules and the matching policy live in one module.
 * Every activation records both, and an offer whose stored rules version is not
 * the current one is never activated: it is re-evaluated first.
 */
export { EVIDENCE_RULES_VERSION, MATCHING_POLICY_VERSION, SUPPORTED_INDEPENDENT_EVIDENCE_SCOPE };

const TAG_BY_MARKETPLACE = {
  'amazon.nl': 'AMAZON_ASSOCIATE_TAG_NL',
  'amazon.de': 'AMAZON_ASSOCIATE_TAG_DE'
};

const COMPLETE_MACHINE_RE = /\b(?:accu[- ]?kettingzaag|akku[- ]?kettensäge|accu[- ]?bosmaaier|benzine[- ]?bosmaaier|benzine[- ]?kettingzaag|benzin[- ]?kettensäge|zonder accu en oplader|ohne akku|handsproeier)\b/i;
// Wave 10X: a component listing often names the machine it fits ("zuiger voor
// Stihl 026 benzinekettingzaag"). Those are parts, not complete machines; only
// keep the complete-machine rejection when no component noun is named. The
// list deliberately excludes generic machine-adjacent words (ketting, zwaard,
// kettensäge, handsproeier) so a complete machine with bar/chain specs or a
// complete SG 31 sprayer is still rejected.
const PART_COMPONENT_RE = /(?:onderde|ersatzteil|zuiger|piston|kolben|pakking|gasket|dichtung|vliegwiel|flywheel|polrad|uitlaat|exhaust|muffler|schalld|cilinder|cylinder|zylinder|carburateur|carburator|vergaser|luftfilter|luchtfilter|filter|bougie|z[uü]ndkerze|z[uü]ndspule|membran|tandwiel|sprocket|kettenrad|ritzel|kupplung|koppeling|clutch|kurbelwelle|kurbelgeh|pleuelstange|schneckengetriebe|[öo]lpumpe|oliepomp|oil\s*pump|r[üu]cklaufstarter|starter|seilzug|trommel|drum|kugellager|lager|bearing|dichtring|oil\s*seal|wellendichtring|abdeckung|haube|cover|deckel|geh[äa]use|housing|behuizing|schraube|bout|screw|mutter|moer|feder|veer|spring|messer|blade|düse|nozzle|ventil|klep|valve|pumpe|pomp|spule|spoel|reparatur|reparatie|handvat|handgreep|stuur|griff)/i;
const AFTERMARKET_BRAND_RE = /\b(?:stens|sägenspezi|saegenspezi|hipa|adefol|oregon|rotary|gartenwelt|proline|vhbw|mtanlo|haishine|shentian)\b/i;
// A listing that combines the part with a second component is a set. The part
// number alone then does not prove that the buyer receives that single part, so
// the candidate needs evidence instead of activation.
const MULTI_COMPONENT_SET_RE = /\b(?:luchtfilter|luftfilter|air\s*filter|bobine|ignition\s*coil|z[uü]ndspule|filter)\b.*\b(?:set|kit|met|mit|und|en|with|and)\b.*\b(?:bougie|z[uü]ndkerze|spark\s*plug|benzinefilter|brandstoffilter|kraftstofffilter)\b/i;

const today = now => new Date(Number(now) || Date.now()).toISOString().split('T')[0];

function writeJsonAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
}

/** @param {string} marketplace @param {Object} [env] @returns {string|null} */
export function resolveAffiliateTag(marketplace, env = process.env) {
  const key = TAG_BY_MARKETPLACE[String(marketplace || '').toLowerCase()];
  if (!key) return null;
  const value = typeof env[key] === 'string' ? env[key].trim() : '';
  return value || null;
}

/** @param {Object} [env] */
export function isActivationAllowed(env = process.env) {
  return env.AMAZON_CONTINUOUS_ACTIVATION_ENABLED === 'true' && env.AMAZON_DIRECT_ASIN_ENABLED !== 'false';
}

/**
 * True when the title names an exact part number. Delegates to the shared
 * matching policy so the engine and the verifier use one definition.
 *
 * @param {string} text
 * @param {string} partNumber
 * @returns {boolean}
 */
export function titleMentionsPart(text, partNumber) {
  return policyTitleMentionsPart(text, partNumber);
}

function partNumbersInText(text) {
  const found = new Set();
  for (const match of String(text || '').matchAll(/(?<!\d)(\d{4})[\s.-]?(\d{3})[\s.-]?(\d{4})(?!\d)/g)) {
    const part = PartNormalizer.normalizePartNumber(`${match[1]}${match[2]}${match[3]}`);
    if (part) found.add(part);
  }
  return [...found];
}

const COMPATIBILITY_REF_RE = /\b(?:ersetzt|vervangt|replaces|passend\s+f[üu]r|geschikt\s+voor|compatible\s+(?:with|met)|kompatibel\s+(?:mit|zu)|oem(?:\s*[-:]?\s*nr)?|referenz|referentie|vergelijkbaar|kompatibilit[äa]t)\b/i;
const OFFICIAL_KIT_PART_RE = /\b(?:service\s*kit|onderhoudsset|wartungsset|wartungskit|kit|set|satz|pakket|multipack|dichtsatz)\b/i;

function isOfficialKitOrMultipackPart(partEntry, candidate = {}) {
  if (candidate.official_kit_part === true) return true;
  const name = String(partEntry?.part_name || partEntry?.name || '');
  return OFFICIAL_KIT_PART_RE.test(name);
}

function isSupersessionPair(partA, partB) {
  const a = PartCatalogResolver.resolvePartNumber(partA);
  const b = PartCatalogResolver.resolvePartNumber(partB);
  return a?.supersession?.replaced_by === partB || b?.supersession?.replaced_by === partA;
}

function areOtherPartsCompatibleRefs(targetPart, otherParts, text) {
  if (otherParts.length === 0) return true;
  if (otherParts.every(other => isSupersessionPair(targetPart, other))) return true;
  return COMPATIBILITY_REF_RE.test(String(text || ''));
}

/**
 * Build the offer record that the existing Two-Gate verifier and registry
 * expect. Every field comes from a measured source; an unknown stays absent.
 *
 * @param {Object} input
 * @returns {Object}
 */
const MAX_GERMAN_EVIDENCE_AGE_MS = 30 * 24 * 60 * 60 * 1000;

// Wave 10R §5 — an explicit refusal is a negative delivery fact. A positive
// flag recorded next to a refusal sentence must never turn into a buy link.
const DELIVERY_REFUSAL_RE = /(?:kann\s+nicht\s+an|nicht\s+an\s+den\s+ausgew[äa]hlten\s+lieferort|cannot\s+be\s+dispatched|nicht\s+an\s+ihre\s+ausgew[äa]hlte\s+lieferadresse|leider\s+nicht\s+an|kan\s+niet\s+worden\s+verzonden|cannot\s+be\s+shipped|can['’]t\s+be\s+shipped|does\s+not\s+ship\s+to|nicht\s+lieferbar|niet\s+leverbare?\s+aan)/i;

function deliveryTextsFor(candidate) {
  return [
    candidate?.delivery_evidence,
    candidate?.shipping_evidence_description,
    candidate?.shipping_evidence_nl?.delivery_text,
    candidate?.shipping_evidence_de?.delivery_text,
    candidate?.shipping_evidence_de?.availability_text
  ].filter(Boolean).map(value => String(value)).join(' ');
}

function hasConfirmedNlDeliveryOnDe(candidate) {
  if (!candidate || typeof candidate !== 'object') return false;
  const marketplace = String(candidate.marketplace || 'amazon.de').toLowerCase();
  if (marketplace !== 'amazon.de') return false;
  // Wave 10T — reuse the single central policy; no duplicate NL rule here.
  return evaluateAmazonLocalDelivery({ ...candidate, marketplace }, 'NL')?.confirmed === true;
}

function hasFreshDeDelivery(candidate, nowMs) {
  if (!candidate || candidate.ships_to_de === false) return false;
  if (explicitDeliveryRefusalFor(candidate, 'DE').refused) return false;
  const statusDe = String(candidate.shipping_status_de || '').toUpperCase();
  if (statusDe === 'DOES_NOT_SHIP_TO_DE' || statusDe === 'SHIPPING_REJECTED_DE') return false;
  const confirmed = candidate.ships_to_de === true || statusDe === 'SHIPS_TO_DE_CONFIRMED';
  if (!confirmed) return false;
  const rawAt = candidate.last_shipping_verified_de
    || candidate.shipping_checked_at_de
    || (candidate.shipping_evidence_de && (candidate.shipping_evidence_de.confirmed_at || candidate.shipping_evidence_de.checked_at))
    || null;
  const parsedAt = Date.parse(rawAt || '');
  if (!Number.isFinite(parsedAt)) return false;
  return (nowMs - parsedAt) <= MAX_GERMAN_EVIDENCE_AGE_MS;
}

export function buildContinuousOffer(input) {
  const { candidate, brand, classification, partName, tag, now } = input;
  const routeEvidence = input.routeEvidence || classifyEvidenceRoute(candidate);
  const routeFields = routeFieldsForOffer(routeEvidence);
  const nowMs = Number(now) || Date.now();
  const formatted = `${candidate.part_number.slice(0, 4)} ${candidate.part_number.slice(4, 7)} ${candidate.part_number.slice(7)}`;
  const title = String(candidate.product_title || '').slice(0, 240);
  const marketplace = candidate.marketplace;
  const amazonUrl = `https://www.${marketplace}/dp/${candidate.asin}`;
  const independentUrl = candidate.independent_evidence_url || null;
  const shippingUrl = candidate.shipping_evidence_url || amazonUrl;
  const candidateCheckedAt = candidate.shipping_checked_at || candidate.checked_at || null;
  const observedAt = routeFields.listing_observed_at;
  const observedStihlRef = routeFields.listing_part_number_source ? formatted : null;
  const sources = [{
    type: 'AMAZON_PRODUCT_PAGE',
    url: amazonUrl,
    title: title.slice(0, 180) || `Amazon ${marketplace} listing ${candidate.asin}`,
    claim: `De ${marketplace}-vermelding ${candidate.asin} noemt het exacte STIHL-onderdeelnummer ${formatted} in ${routeFields.listing_part_number_source || 'titel of omschrijving'}${observedAt ? ` (waargenomen ${observedAt})` : ''}.`,
    // Phase 116 — the observation date of the listing is the recorded capture
    // date. It is never replaced by today's date.
    retrieved_at: observedAt
  }];
  if (independentUrl) {
    sources.push({
      type: 'INDEPENDENT_DEALER_CATALOG',
      url: independentUrl,
      title: candidate.independent_evidence_title || 'Independent STIHL parts catalog',
      claim: `Onafhankelijke onderdelencatalogus vermeldt STIHL-onderdeel ${formatted}`,
      // Wave 10C §7: an undated document is never presented as fresh evidence.
      // The evaluation refuses an activation without a recorded evidence date.
      retrieved_at: candidate.independent_evidence_checked_at || null
    });
  }

  // Wave 10T — Amazon Local Delivery First. The local marketplace is
  // deliverable by default; recorded proof is kept when present, a recorded
  // refusal blocks only that market, and cross-border delivery still needs its
  // own proof. No postcode check or proof is invented for the local default.
  const policyCandidate = { ...candidate, marketplace };
  const nlPolicy = evaluateAmazonLocalDelivery(policyCandidate, 'NL', nowMs) || {};
  const dePolicy = evaluateAmazonLocalDelivery(policyCandidate, 'DE', nowMs) || {};
  const nlRefused = nlPolicy.refused === true;
  const deRefused = dePolicy.refused === true;
  const nlActual = marketplace === 'amazon.nl' && nlPolicy.basis === ACTUAL_DELIVERY_EVIDENCE;
  const nlConfirmed = marketplace === 'amazon.nl'
    ? nlActual
    : (marketplace === 'amazon.de' && nlPolicy.confirmed === true);
  const deConfirmed = marketplace === 'amazon.de' && dePolicy.basis === ACTUAL_DELIVERY_EVIDENCE;
  // Wave 10T: a local marketplace default never invents a shipping check date;
  // a recorded cross-border NL proof keeps its real recorded date.
  const shippingCheckedAt = nlPolicy.basis === ACTUAL_DELIVERY_EVIDENCE
    ? (nlPolicy.evidence_at || null)
    : null;
  const deliveryBasisNl = marketplace === 'amazon.nl'
    ? (nlActual ? ACTUAL_DELIVERY_EVIDENCE : LOCAL_MARKETPLACE_DEFAULT)
    : (nlConfirmed ? ACTUAL_DELIVERY_EVIDENCE : CROSS_BORDER_UNPROVEN);
  const deliveryBasisDe = marketplace === 'amazon.de'
    ? (deConfirmed ? ACTUAL_DELIVERY_EVIDENCE : (deRefused ? EXPLICIT_DELIVERY_REFUSAL : LOCAL_MARKETPLACE_DEFAULT))
    : null;

  const offer = {
    part_number: candidate.part_number,
    asin: candidate.asin,
    marketplace,
    affiliate_tag: tag,
    manufacturer: candidate.manufacturer || brand,
    brand,
    product_title: title,
    manufacturer_part_number: candidate.manufacturer_part_number || (classification === 'GENUINE_STIHL' ? formatted : ''),
    // The canonical STIHL number is the MPN for a genuine part, but the source
    // must say so: it is not an observed page value.
    manufacturer_part_number_source: candidate.manufacturer_part_number_source
      || (classification === 'GENUINE_STIHL' ? 'CANONICAL_STIHL_PART_NUMBER' : null),
    observed_stihl_reference: observedStihlRef,
    ean_gtin: candidate.ean_gtin || null,
    package_quantity: candidate.package_quantity || 1,
    oem_brand_classification: classification,
    evidence_classification: 'AMAZON_LISTING_COMPATIBLE',
    evidence_route: routeFields.evidence_route,
    evidence_route_label: routeFields.evidence_route_label,
    matching_policy_version: routeFields.matching_policy_version,
    listing_url: routeFields.listing_url,
    listing_observed_at: routeFields.listing_observed_at,
    listing_observation_source: routeFields.listing_observation_source,
    listing_observation_reference: routeFields.listing_observation_reference,
    listing_part_number_source: routeFields.listing_part_number_source,
    listing_part_number_observed_text: routeFields.listing_part_number_observed_text,
    listing_product_type_source: routeFields.listing_product_type_source,
    model_compatibility: Array.isArray(candidate.model_compatibility) ? candidate.model_compatibility : null,
    compatibility_proof: `${marketplace}-vermelding ${candidate.asin} koppelt "${title.slice(0, 110)}" aan STIHL-onderdeel ${formatted}${partName ? ` (${partName})` : ''}.`,
    asin_product_identity_proof: `De ${marketplace}-productpagina ${candidate.asin} noemt het exacte onderdeelnummer ${formatted} in ${routeFields.listing_part_number_source || 'een controleerbare producttitel of omschrijving'}.`,
    independent_evidence_url: independentUrl,
    // Phase 116 — the route's own evidence fields live on the offer as well, so
    // Two-Gate and the registry can re-check the same facts.
    independent_evidence_scope: candidate.independent_evidence_scope || null,
    independent_evidence_checked_at: candidate.independent_evidence_checked_at || null,
    delivery_destination_context: candidate.delivery_destination_context || null,
    delivery_basis_nl: deliveryBasisNl,
    delivery_basis_de: deliveryBasisDe,
    local_marketplace_default_nl: marketplace === 'amazon.nl' && !nlActual && !nlRefused,
    local_marketplace_default_de: marketplace === 'amazon.de' && !deConfirmed && !deRefused,
    delivery_policy_version: LOCAL_DELIVERY_POLICY_VERSION,
    evidence_provenance: {
      searched_part_number: candidate.searched_part_number || null,
      canonical_part_number: candidate.part_number,
      observed_manufacturer_part_number: candidate.manufacturer_part_number || null,
      manufacturer_part_number_source: candidate.manufacturer_part_number_source || null,
      observed_stihl_reference: observedStihlRef,
      gtin: candidate.ean_gtin || null,
      gtin_source: candidate.gtin_source || null,
      brand_source: candidate.brand_source || 'CANDIDATE_BRAND_FIELD',
      brand_evidence_confidence: candidate.brand_evidence_confidence || null,
      independent_evidence_url: independentUrl,
      independent_evidence_scope: candidate.independent_evidence_scope || null,
      independent_evidence_checked_at: candidate.independent_evidence_checked_at || null,
      delivery_destination_context: candidate.delivery_destination_context || null,
      delivery_basis_nl: deliveryBasisNl,
      delivery_basis_de: deliveryBasisDe,
      delivery_policy_version: LOCAL_DELIVERY_POLICY_VERSION,
      delivery_evidence_date: candidate.delivery_evidence_date
        || ((nlActual || deConfirmed) ? candidate.checked_at || null : null),
      evidence_route: routeFields.evidence_route,
      evidence_route_label: routeFields.evidence_route_label,
      matching_policy_version: routeFields.matching_policy_version,
      listing_url: routeFields.listing_url,
      listing_observed_at: routeFields.listing_observed_at,
      listing_observation_source: routeFields.listing_observation_source,
      listing_observation_reference: routeFields.listing_observation_reference,
      listing_part_number_source: routeFields.listing_part_number_source,
      listing_part_number_observed_text: routeFields.listing_part_number_observed_text,
      listing_product_type_source: routeFields.listing_product_type_source,
      rules_version: EVIDENCE_RULES_VERSION,
      rules_evaluated_at: new Date(nowMs).toISOString()
    },
    verifiable_evidence_sources: sources,
    verification_date: today(nowMs),
    verification_status: 'VERIFIED_EXACT_MATCH',
    verification_method: 'CONTINUOUS_EVIDENCE_ARCHIVE_REUSE',
    ships_to_nl: marketplace === 'amazon.nl'
      ? (nlActual ? true : (nlRefused ? false : null))
      : (nlConfirmed ? true : (nlRefused || candidate.ships_to_nl === false ? false : null)),
    shipping_to_nl_status: marketplace === 'amazon.nl'
      ? (nlRefused ? 'DOES_NOT_SHIP_TO_NL' : (nlActual ? 'SHIPS_TO_NL_CONFIRMED' : LOCAL_MARKETPLACE_DEFAULT))
      : (nlConfirmed ? 'SHIPS_TO_NL_CONFIRMED' : (nlRefused ? 'DOES_NOT_SHIP_TO_NL' : 'SHIPPING_UNKNOWN')),
    shipping_checked_at: shippingCheckedAt,
    shipping_evidence_url: (marketplace === 'amazon.nl' ? nlActual : nlConfirmed) ? shippingUrl : (candidate.shipping_evidence_url || null),
    shipping_evidence_description: candidate.delivery_evidence || candidate.shipping_evidence_description || null,
    package_type: 'Enkelstuks',
    status: 'READY_FOR_ACTIVATION'
  };

  if (marketplace === 'amazon.de' && deRefused) {
    // An explicit refusal blocks only the German market; the offer may still
    // stay active for the Dutch market when a separate NL proof exists.
    offer.ships_to_de = false;
    offer.shipping_status_de = 'DOES_NOT_SHIP_TO_DE';
    offer.last_shipping_verified_de = null;
  } else if (deConfirmed) {
    const deVerifiedAt = candidate.last_shipping_verified_de
      || candidate.shipping_checked_at_de
      || candidate.shipping_evidence_de?.confirmed_at
      || candidate.shipping_evidence_de?.checked_at
      || candidateCheckedAt;
    offer.ships_to_de = true;
    offer.shipping_status_de = 'SHIPS_TO_DE_CONFIRMED';
    offer.last_shipping_verified_de = deVerifiedAt;
    offer.shipping_evidence_de = typeof candidate.shipping_evidence_de === 'object' && candidate.shipping_evidence_de
      ? candidate.shipping_evidence_de
      : {
          source: 'CONTINUOUS_DELIVERY_EVIDENCE',
          marketplace,
          asin: candidate.asin,
          url: amazonUrl,
          delivery_text: candidate.delivery_evidence || null,
          checked_at: deVerifiedAt,
          confirmed: true,
          confirmed_at: deVerifiedAt
        };
  } else if (marketplace === 'amazon.de') {
    // Local marketplace default: deliverable in Germany without claiming a
    // recorded German proof or verification date.
    offer.ships_to_de = null;
    offer.shipping_status_de = null;
    offer.last_shipping_verified_de = null;
  }

  return offer;
}

function rejectionReasons(errors = []) {
  const hard = /MISMATCH|CONTRADICTION|UNTRUSTED|SELF_CERTIFIED|INVALID|PROHIBITED|DISALLOWED|KNOWN_PART_NUMBER|BORE_DIMENSION|PUBLIC_DISPLAY_BLOCKED|BLOCKED_CONFLICT/i;
  // A quantity contradiction is an unresolved ambiguity, not proof that the
  // physical part is wrong. Those candidates go back to NEEDS_EVIDENCE.
  return errors.some(error => hard.test(error) && !/^PACKAGE_QUANTITY_MISMATCH/i.test(String(error)));
}

/**
 * Evaluate one candidate against the existing gates. Pure: no disk writes, no
 * network. The caller decides what to persist.
 *
 * @param {Object} input
 * @param {Object} input.candidate
 * @param {Object} [input.registry] VerifiedOfferRegistry instance with a loaded baseline
 * @param {Object} [input.env]
 * @param {number} [input.now]
 * @returns {{ status: string, reasons: Array<string>, offer: Object|null, evidence: Object }}
 */
export function evaluateAmazonCandidate(input) {
  const candidate = input.candidate || {};
  const env = input.env || process.env;
  const nowMs = Number(input.now) || Date.now();
  const reasons = [];
  const partNumber = PartNormalizer.normalizePartNumber(candidate.part_number);
  const marketplace = String(candidate.marketplace || '').toLowerCase();
  const asin = String(candidate.asin || '').toUpperCase();

  if (!partNumber || partNumber.length !== 11 || !PartCatalogResolver.resolvePartNumber(partNumber)) {
    return { status: AMAZON_QUEUE_STATUSES.REJECTED, reasons: ['INVALID_CANONICAL_PART'], offer: null, evidence: {} };
  }
  if (!/^[A-Z0-9]{10}$/.test(asin)) {
    return { status: AMAZON_QUEUE_STATUSES.REJECTED, reasons: ['INVALID_ASIN'], offer: null, evidence: {} };
  }
  if (marketplace !== 'amazon.nl' && marketplace !== 'amazon.de') {
    return { status: AMAZON_QUEUE_STATUSES.REJECTED, reasons: ['UNSUPPORTED_MARKETPLACE'], offer: null, evidence: {} };
  }

  const tag = resolveAffiliateTag(marketplace, env);
  if (!tag) {
    return { status: AMAZON_QUEUE_STATUSES.SOURCE_UNAVAILABLE, reasons: ['AFFILIATE_TAG_NOT_CONFIGURED'], offer: null, evidence: { marketplace } };
  }

  const historical = checkHistoricalMismatch(partNumber, asin, candidate.product_title || '');
  if (historical.isMismatch) {
    return { status: AMAZON_QUEUE_STATUSES.REJECTED, reasons: [`HISTORICAL_MISMATCH:${historical.record.id}`], offer: null, evidence: {} };
  }

  if (input.registry && typeof input.registry.getOffer === 'function') {
    const existing = input.registry.getOffer(partNumber, marketplace, asin);
    if (existing && existing.status === 'ACTIVE') {
      return { status: AMAZON_QUEUE_STATUSES.ALREADY_ACTIVE, reasons: ['EXISTING_ACTIVE_OFFER_KEPT'], offer: null, evidence: { kept_activation_id: existing.kill_switch_id || null } };
    }
  }

  const partEntry = PartCatalogResolver.resolvePartNumber(partNumber);
  const officialKitPart = isOfficialKitOrMultipackPart(partEntry, candidate);
  const listingInfo = listingEvidence(candidate);
  const title = String(candidate.product_title || '');
  if (!title.trim()) reasons.push('MISSING_PRODUCT_TITLE');
  if (!listingInfo.part_number_named) {
    const otherParts = partNumbersInText(title).filter(part => part !== partNumber);
    if (otherParts.length > 0) {
      return {
        status: AMAZON_QUEUE_STATUSES.REJECTED,
        reasons: ['PROVEN_MISMATCH_DIFFERENT_PART_NUMBER', `TITLE_NAMES_${otherParts[0]}`],
        offer: null,
        evidence: { part_numbers_in_title: otherParts }
      };
    }
    return {
      status: AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE,
      reasons: ['TITLE_MISSING_PART_NUMBER'],
      offer: null,
      evidence: { part_number_in_body: false, title }
    };
  }
  const mentioned = partNumbersInText(title);
  const otherTitleParts = mentioned.filter(part => part !== partNumber);
  const fullListingText = [
    title,
    candidate.description,
    ...(Array.isArray(candidate.bullets) ? candidate.bullets : (candidate.bullets ? [candidate.bullets] : [])),
    typeof candidate.technical_specs === 'string' ? candidate.technical_specs : '',
    typeof candidate.oem_references === 'string' ? candidate.oem_references : ''
  ].filter(Boolean).join(' ');
  if (otherTitleParts.length > 0 && !areOtherPartsCompatibleRefs(partNumber, otherTitleParts, fullListingText)) {
    if (listingInfo.part_number_source !== 'TITLE') {
      return {
        status: AMAZON_QUEUE_STATUSES.REJECTED,
        reasons: ['PROVEN_MISMATCH_DIFFERENT_PART_NUMBER', `TITLE_NAMES_${otherTitleParts[0]}`],
        offer: null,
        evidence: { part_numbers_in_title: otherTitleParts }
      };
    }
    return {
      status: AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE,
      reasons: ['AMBIGUOUS_MULTIPLE_PART_NUMBERS'],
      offer: null,
      evidence: { part_numbers_in_title: mentioned }
    };
  }
  if (COMPLETE_MACHINE_RE.test(title) && !PART_COMPONENT_RE.test(title)) {
    return { status: AMAZON_QUEUE_STATUSES.REJECTED, reasons: ['PRODUCT_TYPE_MISMATCH_COMPLETE_MACHINE'], offer: null, evidence: {} };
  }

  if (!officialKitPart && MULTI_COMPONENT_SET_RE.test(title)) {
    return {
      status: AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE,
      reasons: ['AMBIGUOUS_KIT_OR_ASSEMBLY:MULTI_COMPONENT_SET'],
      offer: null,
      evidence: { multi_component_set: true }
    };
  }

  const packaging = classifyPackagingFromText(title, candidate);
  if (!officialKitPart && packaging.package_class !== 'SINGLE_UNIT' && packaging.package_class !== 'MULTIPACK') {
    // A kit or assembly can contain the part, so the match is not proven wrong.
    // It needs disambiguating evidence and stays out of the ACTIVE stock.
    return {
      status: AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE,
      reasons: [`AMBIGUOUS_KIT_OR_ASSEMBLY:${packaging.package_class}`],
      offer: null,
      evidence: { package_class: packaging.package_class }
    };
  }
  if (!officialKitPart && packaging.is_multipack) reasons.push('MULTIPACK_LISTING_REVIEW');

  // Wave 10C §4 + Wave 10R §3C — brand evidence with provenance. When brand is
  // unknown on a valid Route B listing, classify honestly as UNVERIFIED_AFTERMARKET
  // instead of GENUINE_STIHL or blocking.
  const brandEvidence = isManufacturerBrandName(candidate.brand)
    ? { brand: String(candidate.brand).trim(), source: candidate.brand_source || 'CANDIDATE_BRAND_FIELD', status: 'RECORDED' }
    : deriveBrandEvidence({ ...candidate, byline: candidate.byline || candidate.brand });
  let brand = String(brandEvidence.brand || '').trim();
  let classification = 'GENUINE_STIHL';
  if (!brand) {
    if (listingInfo.part_number_named && listingInfo.product_type_named) {
      brand = 'Aftermarket (compatibel)';
      classification = 'UNVERIFIED_AFTERMARKET';
      candidate.brand_source = brandEvidence.source || 'UNSPECIFIED_COMPATIBLE_AFTERMARKET';
      candidate.brand_evidence_status = brandEvidence.status || 'UNKNOWN_COMPATIBLE';
      candidate.brand_evidence_confidence = brandEvidence.confidence || null;
    } else {
      const reason = brandEvidence.status === 'STORE_NAME_ONLY' ? 'BRAND_NOT_VERIFIABLE' : 'MISSING_BRAND';
      return {
        status: AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE,
        reasons: [reason],
        offer: null,
        evidence: { missing: [reason], brand_evidence_status: brandEvidence.status, brand_evidence_source: brandEvidence.source || null }
      };
    }
  } else {
    candidate.brand_source = brandEvidence.source || candidate.brand_source || null;
    candidate.brand_evidence_status = brandEvidence.status;
    candidate.brand_evidence_confidence = brandEvidence.confidence || candidate.brand_evidence_confidence || null;
    if (!/^stihl$/i.test(brand)) {
      classification = AFTERMARKET_BRAND_RE.test(brand)
        ? 'MANUFACTURER_AFTERMARKET'
        : 'UNVERIFIED_AFTERMARKET';
    }
  }

  const gtin = candidate.ean_gtin ? validateGtin(candidate.ean_gtin) : null;
  if (candidate.ean_gtin && (!gtin || gtin.valid !== true)) {
    return { status: AMAZON_QUEUE_STATUSES.REJECTED, reasons: ['INVALID_GTIN'], offer: null, evidence: {} };
  }

  const delivery = String(candidate.delivery_status || '').toUpperCase();
  // Wave 10T — Amazon Local Delivery First. A local marketplace is deliverable
  // by default without a separate shipping proof. Only an explicit recorded
  // refusal blocks that delivery market. Cross-border delivery (an Amazon.de
  // offer for NL) still requires its own recorded NL proof.
  if (marketplace === 'amazon.nl') {
    const nlRefusal = explicitDeliveryRefusalFor(candidate, 'NL');
    if (nlRefusal.refused) {
      return {
        status: AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE,
        reasons: [candidate.delivery_reason || nlRefusal.reason || 'NL_DELIVERY_REFUSED'],
        offer: null,
        evidence: { delivery_status: delivery || null, marketplace, delivery_refusal: nlRefusal.reason }
      };
    }
  } else if (marketplace === 'amazon.de') {
    const deRefusal = explicitDeliveryRefusalFor(candidate, 'DE');
    const nlRefusal = explicitDeliveryRefusalFor(candidate, 'NL');
    const deOk = !deRefusal.refused;
    const nlOk = !nlRefusal.refused && hasConfirmedNlDeliveryOnDe(candidate);
    if (!deOk && !nlOk) {
      return {
        status: AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE,
        reasons: [deRefusal.reason || candidate.delivery_reason || 'DE_DELIVERY_REFUSED'],
        offer: null,
        evidence: { delivery_status: delivery || null, ships_to_de: false, ships_to_nl: Boolean(nlOk), marketplace, delivery_refusal: deRefusal.reason }
      };
    }
  }

  // Phase 116 — the practical matching policy. Two routes may prove the
  // ASIN-bound product:
  //   A: an independent source names this ASIN for this part (strongest);
  //   B: the recorded, dated Amazon listing itself names the exact canonical
  //      part number and a physical product type.
  // A missing independent ASIN document is no longer a universal blocker; a
  // missing observation date or an unnamed product type still is.
  const routeEvidence = classifyEvidenceRoute(candidate);
  if (routeEvidence.route === EVIDENCE_ROUTES.NEEDS_EVIDENCE) {
    return {
      status: AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE,
      reasons: [routeEvidence.reason],
      offer: null,
      evidence: {
        evidence_route: routeEvidence.route,
        listing_url: routeEvidence.listing.url,
        listing_observed_at: routeEvidence.listing.observed_at,
        independent_evidence_url: routeEvidence.independent.url,
        independent_evidence_scope: routeEvidence.independent.scope
      }
    };
  }
  candidate.evidence_route = routeEvidence.route;
  candidate.listing_observed_at = routeEvidence.listing.observed_at;

  const partName = partEntry?.part_name || partEntry?.name || null;
  const offer = buildContinuousOffer({
    candidate: { ...candidate, part_number: partNumber, asin, marketplace, ean_gtin: gtin?.valid ? gtin.normalized : null },
    brand,
    classification,
    partName,
    tag,
    routeEvidence,
    now: nowMs
  });
  const gate = TwoGateVerifier.verifyOffer(offer);
  if (!gate.passed) {
    return {
      status: rejectionReasons(gate.errors) ? AMAZON_QUEUE_STATUSES.REJECTED : AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE,
      reasons: gate.errors,
      offer: null,
      evidence: { gate1: gate.gate1.checks, gate2: gate.gate2.checks }
    };
  }
  if (reasons.length > 0) {
    return { status: AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE, reasons, offer: null, evidence: {} };
  }
  return {
    status: AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION,
    reasons: [],
    offer,
    evidence: {
      part_name: partName,
      oem_brand_classification: classification,
      evidence_route: routeEvidence.route,
      gateway: routeEvidence.label,
      listing_observed_at: routeEvidence.listing.observed_at,
      gate1: gate.gate1.checks,
      gate2: gate.gate2.checks
    }
  };
}

/** @param {string} overlayPath @returns {Array<Object>} */
export function readActiveOverlay(overlayPath) {
  try {
    if (!fs.existsSync(overlayPath)) return [];
    const doc = JSON.parse(fs.readFileSync(overlayPath, 'utf8'));
    return Array.isArray(doc?.offers) ? doc.offers : [];
  } catch {
    return [];
  }
}

/**
 * Persist an activated offer for the runtime. Existing entries are kept and a
 * duplicate key is replaced by the newer, still Two-Gate-passing record.
 *
 * @param {string} overlayPath
 * @param {Object} offer
 * @returns {{ added: boolean, total: number }}
 */
export function appendActiveOverlay(overlayPath, offer) {
  const list = readActiveOverlay(overlayPath);
  const key = `${offer.part_number}|${offer.marketplace}|${offer.asin}`;
  const index = list.findIndex(item => `${item.part_number}|${item.marketplace}|${item.asin}` === key);
  if (index >= 0) list[index] = offer;
  else list.push(offer);
  writeJsonAtomic(overlayPath, {
    schema_version: '1.0.0',
    phase: '113',
    updated_at: new Date().toISOString(),
    policy: 'ONLY_TWO_GATE_PASSING_ACTIVE_OFFERS_ARE_ADDED',
    offers: list
  });
  return { added: index < 0, total: list.length };
}

/**
 * Try to activate a fully verified candidate through the existing registry.
 *
 * @param {Object} options
 * @param {Object} options.offer
 * @param {VerifiedOfferRegistry} [options.registry]
 * @param {string} [options.overlayPath]
 * @param {Object} [options.env]
 * @param {number} [options.now]
 * @returns {{ status: string, reasons: Array<string>, activation: Object|null }}
 */
export function activateContinuousOffer(options) {
  const env = options.env || process.env;
  const offer = options.offer;
  if (!isActivationAllowed(env)) {
    return { status: AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, reasons: ['ACTIVATION_DISABLED_BY_POLICY'], activation: null };
  }
  // Wave 10C §7/§8 — no activation path may activate on older rules, an
  // unknown evidence scope or an undated document. The offer is re-evaluated
  // first; this guard is the last line for every caller.
  const provenance = offer?.evidence_provenance || {};
  if (provenance.rules_version !== EVIDENCE_RULES_VERSION) {
    return { status: AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, reasons: ['EVIDENCE_RULES_VERSION_STALE'], activation: null };
  }
  // Phase 116 — the activation route must be one of the two allowed routes, and
  // its own dating condition must hold. Route B never needs an independent ASIN
  // document; Route A always needs a dated ASIN-to-part relation.
  const route = provenance.evidence_route || offer?.evidence_route || null;
  if (route === EVIDENCE_ROUTES.INDEPENDENT_ASIN_VERIFIED) {
    if (provenance.independent_evidence_scope !== SUPPORTED_INDEPENDENT_EVIDENCE_SCOPE) {
      return { status: AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, reasons: ['INDEPENDENT_EVIDENCE_SCOPE_UNKNOWN'], activation: null };
    }
    if (!isDatedEvidence(provenance.independent_evidence_checked_at)) {
      return { status: AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, reasons: ['INDEPENDENT_EVIDENCE_UNDATED'], activation: null };
    }
  } else if (route === EVIDENCE_ROUTES.AMAZON_LISTING_COMPATIBLE) {
    if (!isDatedEvidence(provenance.listing_observed_at)) {
      return { status: AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, reasons: ['LISTING_EVIDENCE_UNDATED'], activation: null };
    }
    if (!provenance.listing_url) {
      return { status: AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, reasons: ['LISTING_URL_MISSING'], activation: null };
    }
  } else {
    return { status: AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, reasons: ['EVIDENCE_ROUTE_UNSUPPORTED'], activation: null };
  }
  const registry = options.registry || new VerifiedOfferRegistry({
    productionActivationAllowed: true,
    registryPath: options.registryPath
  });
  const result = registry.registerOffer({ ...offer, status: 'ACTIVE', status_reason: 'Phase 113 continuous engine: all gates passed' });
  if (!result.success) {
    return { status: AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, reasons: result.errors, activation: null };
  }
  if (result.offer.status !== 'ACTIVE') {
    return { status: AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, reasons: [result.offer.status_reason || 'ACTIVATION_DEMOTED'], activation: null };
  }
  const overlay = appendActiveOverlay(options.overlayPath || getAmazonActiveOverlayPath(env), result.offer);
  return {
    status: AMAZON_QUEUE_STATUSES.ACTIVE,
    reasons: [],
    activation: {
      at: new Date(Number(options.now) || Date.now()).toISOString(),
      marketplace: result.offer.marketplace,
      part_number: result.offer.part_number,
      asin: result.offer.asin,
      kill_switch_id: result.offer.kill_switch_id,
      overlay_total: overlay.total
    }
  };
}

let priorityPartsCache = null;

/**
 * Phase 114 — reuse the Phase 112 zero-link work queue as the discovery stock.
 * Only the confirmed part numbers are read; nothing is generated.
 *
 * @param {Object} [options]
 * @returns {Set<string>}
 */
export function readDiscoveryPriorityParts(options = {}) {
  if (priorityPartsCache && !options.force) return priorityPartsCache;
  const file = options.file || path.join(projectRoot, 'output', 'phase112_wave6', 'GSC_COMMERCIAL_WORKQUEUE.json');
  const parts = new Set();
  try {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const row of (Array.isArray(doc?.priority_zero_link_top500) ? doc.priority_zero_link_top500 : [])) {
      const part = PartNormalizer.normalizePartNumber(row?.part_number);
      if (part && part.length === 11) parts.add(part);
    }
  } catch {
    return parts;
  }
  priorityPartsCache = parts;
  return parts;
}

function shouldRefreshSources(queue, options, nowMs) {
  if (options.refreshSources === true) return true;
  if (options.sources === false) return false;
  if (Object.keys(queue.items || {}).length === 0) return true;
  const last = Date.parse(queue.last_source_refresh_at || '');
  const interval = Number(options.sourceRefreshIntervalMs) || 6 * 60 * 60 * 1000;
  return !Number.isFinite(last) || (nowMs - last) >= interval;
}

function ingestSources(queue, options, nowMs) {
  if (typeof options.sourceReader === 'function') {
    const source = options.sourceReader();
    const list = Array.isArray(source) ? source : [source];
    return { sources: list, ingested: enqueueSourceResults(queue, list, nowMs) };
  }
  const sourceList = Array.isArray(options.sources) ? options.sources : readAllAmazonSources(options.sourceOptions || {});
  return { sources: sourceList, ingested: enqueueSourceResults(queue, sourceList, nowMs) };
}

function enqueueSourceResults(queue, sourceList, nowMs) {
  const summary = { added: 0, duplicates: 0, errors: 0, unavailable: 0 };
  for (const source of sourceList) {
    if (!source || typeof source !== 'object') continue;
    recordSourceStatus(queue, source.source || 'UNKNOWN', source, nowMs);
    if (source.status !== 'READY') {
      summary.unavailable += 1;
      queue.totals.source_unavailable = (queue.totals.source_unavailable || 0) + 1;
    }
    for (const candidate of Array.isArray(source.candidates) ? source.candidates : []) {
      const result = enqueueCandidate(queue, candidate, { source: source.source, now: nowMs });
      if (result.added) summary.added += 1;
      else if (result.reason === 'DUPLICATE' || result.reason === 'ALREADY_COVERED') summary.duplicates += 1;
    }
    summary.errors += Array.isArray(source.errors) ? source.errors.length : 0;
  }
  queue.last_source_refresh_at = new Date(nowMs).toISOString();
  return summary;
}

/** @param {string} statusPath @param {Object} status */
export function saveAmazonContinuousStatus(statusPath, status) {
  writeJsonAtomic(statusPath, status);
}

/**
 * Run one processing cycle. Exactly one candidate is attempted.
 *
 * @param {Object} [options]
 * @param {string} [options.queuePath]
 * @param {string} [options.statusPath]
 * @param {string} [options.lockPath]
 * @param {string} [options.overlayPath]
 * @param {string} [options.registryPath]
 * @param {Object} [options.env]
 * @param {number} [options.now]
 * @param {number} [options.dailyLimit]
 * @param {boolean} [options.refreshSources]
 * @param {Array<Object>|Function} [options.sources] pre-read source results (tests)
 * @param {Object} [options.sourceOptions]
 * @param {Set<string>} [options.buyableParts] live snapshot for prioritisation
 * @param {Object} [options.registry] pre-built registry (tests)
 * @returns {Promise<Object>}
 */
export async function runAmazonContinuousCycle(options = {}) {
  const env = options.env || process.env;
  const nowMs = Number(options.now) || Date.now();
  const queuePath = options.queuePath || getAmazonContinuousQueuePath(env);
  const statusPath = options.statusPath || getAmazonContinuousStatusPath(env);
  const overlayPath = options.overlayPath || getAmazonActiveOverlayPath(env);
  const lockPath = options.lockPath || path.join(path.dirname(queuePath), 'amazon_continuous.lock');
  const killSwitch = options.killSwitch === true || env.AMAZON_CONTINUOUS_KILL_SWITCH === 'true';
  const rawBatchSize = options.batchSize ?? env.AMAZON_CONTINUOUS_BATCH_SIZE ?? 1;
  const batchSize = Math.min(25, Math.max(1, Math.floor(Number(rawBatchSize) || 1)));

  const lock = acquireBatchLock(lockPath, { now: nowMs, batch_id: 'phase113_amazon_continuous', ttlMs: options.lockTtlMs });
  if (!lock.acquired) {
    const queue = loadAmazonQueue(queuePath);
    const status = buildAmazonQueueStatus(queue, { now: nowMs, productionActivationAllowed: isActivationAllowed(env) });
    status.lock = { held: true, holder: lock.held_by, reason: lock.reason };
    saveAmazonContinuousStatus(statusPath, status);
    return { processed: 0, reason: 'LOCK_HELD_BY_ACTIVE_WORKER', status };
  }

  let queue = loadAmazonQueue(queuePath);
  try {
    if (Number.isSafeInteger(options.dailyLimit) && options.dailyLimit >= 0) queue.daily.limit = options.dailyLimit;

    let sourceSummary = null;
    if (shouldRefreshSources(queue, options, nowMs)) {
      const ingested = ingestSources(queue, options, nowMs);
      sourceSummary = ingested.ingested;
    }

    const registry = options.registry || new VerifiedOfferRegistry({
      productionActivationAllowed: isActivationAllowed(env),
      registryPath: options.registryPath,
      overlayPath
    });
    if (!options.registry && typeof registry.loadFromFile === 'function') {
      try { registry.loadFromFile(options.registryPath, { overlayPath }); } catch { /* baseline absent: fail closed */ }
    }

    // Wave 10X: stale READY_FOR_ACTIVATION rows (already ACTIVE in the registry or
    // overlay, or no longer matching the current approved rules) must never stay
    // stuck forever. Reconcile only that status before selecting work; status-only,
    // never removes an offer and never touches ACTIVE/ALREADY_ACTIVE rows.
    if (!options.skipReadyReconcile) {
      const readyReconcile = reconcileQueueEvaluations(queue, {
        registry,
        env,
        now: nowMs,
        apply: true,
        statuses: [AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION]
      });
      if (readyReconcile.changed > 0) queue = saveAmazonQueue(queuePath, queue);
    }

    const batchResults = [];
    let stopReason = null;
    let consecutiveSourceErrors = 0;

    for (let idx = 0; idx < batchSize; idx += 1) {
      const stepNowMs = nowMs + idx;
      const selection = selectNextCandidate(queue, {
        now: stepNowMs,
        dailyLimit: options.dailyLimit,
        buyableParts: options.buyableParts,
        priorityParts: options.priorityParts || readDiscoveryPriorityParts(),
        productionActivationAllowed: isActivationAllowed(env),
        killSwitch
      });
      if (!selection.item) {
        stopReason = selection.reason;
        break;
      }

      const item = selection.item;
      const evaluation = evaluateAmazonCandidate({ candidate: item.source_payload || {}, registry, env, now: stepNowMs });
      evaluation.rules_version = EVIDENCE_RULES_VERSION;
      let outcome = evaluation;
      if (evaluation.status === AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION) {
        outcome = { ...evaluation, ...activateContinuousOffer({ offer: evaluation.offer, registry, overlayPath, env, now: stepNowMs }) };
      }

      recordCandidateResult(queue, item.key, outcome, { now: stepNowMs, by: 'phase113_engine' });
      batchResults.push({
        key: item.key,
        part_number: item.part_number,
        asin: item.asin,
        marketplace: item.marketplace,
        status: outcome.status,
        reasons: (outcome.reasons || []).slice(0, 10)
      });

      if (outcome.status === AMAZON_QUEUE_STATUSES.SOURCE_UNAVAILABLE) {
        consecutiveSourceErrors += 1;
        if (consecutiveSourceErrors >= 3) {
          stopReason = 'SOURCE_UNAVAILABLE_BACKOFF';
          break;
        }
      } else {
        consecutiveSourceErrors = 0;
      }
    }

    if (batchResults.length === 0) {
      recordCycleCompletion(queue, nowMs, { reason: stopReason });
      queue = saveAmazonQueue(queuePath, queue);
      const status = buildAmazonQueueStatus(queue, { now: nowMs, productionActivationAllowed: isActivationAllowed(env) });
      status.last_cycle_reason = stopReason;
      status.last_batch_size = 0;
      status.source_refresh = sourceSummary;
      saveAmazonContinuousStatus(statusPath, status);
      return { processed: 0, reason: stopReason, status };
    }

    const lastResult = batchResults[batchResults.length - 1];
    recordCycleCompletion(queue, nowMs, { key: lastResult.key, reason: stopReason });
    queue = saveAmazonQueue(queuePath, queue);
    const status = buildAmazonQueueStatus(queue, { now: nowMs, productionActivationAllowed: isActivationAllowed(env) });
    status.last_cycle_reason = stopReason;
    status.last_batch_size = batchResults.length;
    status.last_candidate = lastResult;
    status.last_batch = batchResults;
    status.source_refresh = sourceSummary;
    saveAmazonContinuousStatus(statusPath, status);
    return {
      processed: batchResults.length,
      key: lastResult.key,
      candidate_status: lastResult.status,
      reasons: lastResult.reasons,
      batch_results: batchResults,
      reason: stopReason,
      status
    };
  } finally {
    releaseBatchLock(lockPath, { owner: lock.lock.owner });
  }
}

/** Phase 113D — the hard upper bound of one owner-released activation batch. */
export const RELEASED_ACTIVATION_MAX = 15;

const RELEASE_PATH_DEFAULT = path.join(projectRoot, 'data', 'affiliate', 'amazon_owner_release_113d.json');

/**
 * Path of the owner release document. The file records the owner's explicit
 * release of a fixed, small list of candidates; it is not a discovery source.
 *
 * Phase 115 — a later release lives in its own committed document, so the
 * operator names it with a strict, whitelisted selector (`release=115a` reads
 * `data/affiliate/amazon_owner_release_115a.json`). Anything outside the
 * pattern returns an empty path, which makes the release fail closed.
 *
 * @param {Object} [env]
 * @param {string} [releaseName]
 * @returns {string}
 */
export function resolveOwnerReleasePath(env = process.env, releaseName = '') {
  const configured = typeof env.AMAZON_OWNER_RELEASE_PATH === 'string' ? env.AMAZON_OWNER_RELEASE_PATH.trim() : '';
  if (configured) return configured;
  const name = typeof releaseName === 'string' ? releaseName.trim() : '';
  if (!name) return RELEASE_PATH_DEFAULT;
  if (!/^[a-z0-9][a-z0-9_-]{0,30}$/.test(name)) return '';
  return path.join(projectRoot, 'data', 'affiliate', `amazon_owner_release_${name}.json`);
}

/**
 * Read and validate the owner release document. Fails closed: an unreadable or
 * incomplete document returns null, never a partial list.
 *
 * @param {string} releasePath
 * @returns {Object|null}
 */
export function loadOwnerRelease(releasePath) {
  try {
    if (!releasePath || !fs.existsSync(releasePath)) return null;
    const doc = JSON.parse(fs.readFileSync(releasePath, 'utf8'));
    if (!doc || typeof doc !== 'object') return null;
    const approvalId = String(doc.approval_id || '').trim();
    const candidates = Array.isArray(doc.candidates) ? doc.candidates : [];
    if (!approvalId || candidates.length === 0) return null;
    const normalised = [];
    for (const item of candidates) {
      const part = String(item?.part_number || '').replace(/[^0-9]/g, '');
      const asin = String(item?.asin || '').trim().toUpperCase();
      const marketplace = String(item?.marketplace || '').trim().toLowerCase();
      if (part.length !== 11 || !/^[A-Z0-9]{10}$/.test(asin)) return null;
      if (marketplace !== 'amazon.nl' && marketplace !== 'amazon.de') return null;
      normalised.push({ ...item, part_number: part, asin, marketplace });
    }
    return {
      approval_id: approvalId,
      phase: doc.phase || null,
      released_by: doc.released_by || null,
      released_at: doc.released_at || null,
      instruction: doc.instruction || null,
      max_candidates: Number.isSafeInteger(doc.max_candidates) ? doc.max_candidates : RELEASED_ACTIVATION_MAX,
      candidates: normalised
    };
  } catch {
    return null;
  }
}

/**
 * Phase 113D — activate one owner-released batch through the existing route.
 *
 * The automatic engine stays policy-gated by `AMAZON_CONTINUOUS_ACTIVATION_ENABLED`.
 * This function is the separate, explicit release that the owner instruction
 * asks for: it runs only for the exact candidates in the committed release
 * document, only with the matching approval id, only while the kill switch is
 * off, and it re-runs the same evidence evaluation, Two-Gate check, duplicate
 * check and registry rules for every candidate. It never adds a second gate and
 * never writes the committed baseline: activations go to the persistent runtime
 * overlay.
 *
 * @param {Object} [options]
 * @param {string} [options.approvalId] must equal the release document id
 * @param {string} [options.releasePath]
 * @param {string} [options.queuePath]
 * @param {string} [options.statusPath]
 * @param {string} [options.overlayPath]
 * @param {string} [options.registryPath]
 * @param {Object} [options.env]
 * @param {number} [options.now]
 * @param {boolean} [options.dryRun]
 * @returns {Promise<Object>}
 */
export async function runReleasedActivation(options = {}) {
  const env = options.env || process.env;
  const nowMs = Number(options.now) || Date.now();
  const releasePath = options.releasePath || resolveOwnerReleasePath(env, options.releaseName);
  const queuePath = options.queuePath || getAmazonContinuousQueuePath(env);
  const statusPath = options.statusPath || getAmazonContinuousStatusPath(env);
  const overlayPath = options.overlayPath || getAmazonActiveOverlayPath(env);
  const killSwitch = options.killSwitch === true || env.AMAZON_CONTINUOUS_KILL_SWITCH === 'true';

  if (killSwitch) return { applied: false, reason: 'KILL_SWITCH_ACTIVE', activation_allowed_by: null, results: [] };

  const release = loadOwnerRelease(releasePath);
  if (!release) return { applied: false, reason: 'OWNER_RELEASE_MISSING_OR_INVALID', release_path: releasePath, results: [] };
  if (String(options.approvalId || '').trim() !== release.approval_id) {
    return { applied: false, reason: 'APPROVAL_ID_MISMATCH', approval_id: release.approval_id, results: [] };
  }
  const limit = Math.min(Number(release.max_candidates) || RELEASED_ACTIVATION_MAX, RELEASED_ACTIVATION_MAX);
  if (release.candidates.length > limit) {
    return { applied: false, reason: 'RELEASE_EXCEEDS_BATCH_LIMIT', batch_limit: limit, results: [] };
  }

  const queue = loadAmazonQueue(queuePath);
  if (queue.control?.killed === true) {
    return { applied: false, reason: 'KILL_SWITCH_ACTIVE', killed_reason: queue.control?.killed_reason || null, results: [] };
  }

  const registry = new VerifiedOfferRegistry({
    productionActivationAllowed: true,
    registryPath: options.registryPath,
    overlayPath
  });
  if (typeof registry.loadFromFile === 'function') {
    try { registry.loadFromFile(options.registryPath, { overlayPath }); } catch { /* baseline absent: fail closed */ }
  }

  // The explicit release is the authorisation for this bounded batch. The
  // automatic scheduler keeps its own environment gate and stays off.
  const activationEnv = { ...env, AMAZON_CONTINUOUS_ACTIVATION_ENABLED: 'true' };
  const overlayKey = offer => `${offer.part_number}|${offer.marketplace}|${offer.asin}`;
  const overlayKeys = new Set(readActiveOverlay(overlayPath).map(overlayKey));
  const results = [];
  for (const candidate of release.candidates) {
    const evaluation = evaluateAmazonCandidate({ candidate, registry, env, now: nowMs });
    evaluation.rules_version = EVIDENCE_RULES_VERSION;
    let outcome = evaluation;
    if (!options.dryRun && evaluation.status === AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION) {
      outcome = {
        ...evaluation,
        ...activateContinuousOffer({ offer: evaluation.offer, registry, overlayPath, env: activationEnv, now: nowMs })
      };
    }
    const entry = {
      part_number: candidate.part_number,
      asin: candidate.asin,
      marketplace: candidate.marketplace,
      status: outcome.status,
      reasons: (outcome.reasons || []).slice(0, 10),
      activation: outcome.activation || null
    };
    results.push(entry);

    if (!options.dryRun) {
      const key = candidateKey(candidate);
      if (key && !queue.items[key]) enqueueCandidate(queue, candidate, { source: 'OWNER_RELEASE', now: nowMs });
      if (key && outcome.status === AMAZON_QUEUE_STATUSES.ACTIVE) overlayKeys.add(key);
      if (key && queue.items[key]) {
        // An offer that this release already proved ACTIVE stays ACTIVE. A
        // repeated run must not relabel it as ALREADY_ACTIVE, because
        // ALREADY_ACTIVE means "kept from the committed baseline".
        if (outcome.status === AMAZON_QUEUE_STATUSES.ALREADY_ACTIVE && overlayKeys.has(key)) {
          queue.items[key] = {
            ...queue.items[key],
            status: AMAZON_QUEUE_STATUSES.ACTIVE,
            updated_at: new Date(nowMs).toISOString()
          };
        } else {
          recordCandidateResult(queue, key, outcome, { now: nowMs, by: `owner_release:${release.approval_id}` });
        }
      }
    }
  }

  const summary = {
    applied: options.dryRun !== true,
    approval_id: release.approval_id,
    released_at: release.released_at,
    batch_limit: limit,
    evaluated: results.length,
    activated: results.filter(r => r.status === AMAZON_QUEUE_STATUSES.ACTIVE).length,
    already_active: results.filter(r => r.status === AMAZON_QUEUE_STATUSES.ALREADY_ACTIVE).length,
    needs_evidence: results.filter(r => r.status === AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE).length,
    rejected: results.filter(r => r.status === AMAZON_QUEUE_STATUSES.REJECTED).length,
    results
  };

  if (options.dryRun) return summary;

  const saved = saveAmazonQueue(queuePath, queue);
  const status = buildAmazonQueueStatus(saved, { now: nowMs, productionActivationAllowed: isActivationAllowed(env) });
  status.owner_release = {
    approval_id: summary.approval_id,
    at: new Date(nowMs).toISOString(),
    evaluated: summary.evaluated,
    activated: summary.activated,
    already_active: summary.already_active,
    needs_evidence: summary.needs_evidence,
    rejected: summary.rejected
  };
  saveAmazonContinuousStatus(statusPath, status);
  return summary;
}

/**
 * Wave 10C §8 — re-run the stored queue statuses through the current evidence
 * rules.
 *
 * A stored READY_FOR_ACTIVATION is a claim from the rule set that produced it.
 * This function re-evaluates every open candidate with the current rules,
 * records the rules version and writes the new status. It never activates, never
 * removes a candidate and never touches an ACTIVE or ALREADY_ACTIVE offer.
 *
 * @param {Object} queue loaded queue document
 * @param {Object} [options]
 * @param {Object} [options.registry] loaded registry (duplicate check)
 * @param {Object} [options.env]
 * @param {number} [options.now]
 * @param {boolean} [options.apply] write the new status into the queue object
 * @returns {{ rules_version: string, evaluated: number, changed: number, statuses: Object, results: Array<Object> }}
 */
export function reconcileQueueEvaluations(queue, options = {}) {
  const env = options.env || process.env;
  const nowMs = Number(options.now) || Date.now();
  const results = [];
  const statuses = {};
  const items = queue && typeof queue.items === 'object' ? queue.items : {};
  const onlyStatuses = Array.isArray(options.statuses)
    ? new Set(options.statuses.map(value => String(value || '').toUpperCase()).filter(Boolean))
    : null;
  for (const [key, item] of Object.entries(items)) {
    if (!item || item.status === AMAZON_QUEUE_STATUSES.ACTIVE || item.status === AMAZON_QUEUE_STATUSES.ALREADY_ACTIVE) continue;
    if (onlyStatuses && !onlyStatuses.has(String(item.status || '').toUpperCase())) continue;
    const evaluation = evaluateAmazonCandidate({ candidate: item.source_payload || {}, registry: options.registry, env, now: nowMs });
    statuses[evaluation.status] = (statuses[evaluation.status] || 0) + 1;
    const changed = evaluation.status !== item.status;
    results.push({
      key,
      part_number: item.part_number || null,
      asin: item.asin || null,
      marketplace: item.marketplace || null,
      previous_status: item.status,
      status: evaluation.status,
      changed,
      reasons: (evaluation.reasons || []).slice(0, 8),
      previous_rules_version: item.evidence_rules_version || null,
      rules_version: EVIDENCE_RULES_VERSION
    });
    if (options.apply) {
      items[key] = {
        ...item,
        status: evaluation.status,
        last_reasons: (evaluation.reasons || []).slice(0, 20),
        evidence_rules_version: EVIDENCE_RULES_VERSION,
        last_evaluated_at: new Date(nowMs).toISOString(),
        awaiting_new_evidence: evaluation.status === AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE,
        // A re-evaluated candidate may run again: the rules changed, not the evidence.
        attempts: evaluation.status === AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE ? 0 : item.attempts,
        next_attempt_at: new Date(nowMs).toISOString(),
        history: [...(item.history || []), {
          at: new Date(nowMs).toISOString(),
          status: evaluation.status,
          reasons: (evaluation.reasons || []).slice(0, 5),
          by: `reconcile:${EVIDENCE_RULES_VERSION}`
        }].slice(-25)
      };
    }
  }
  return {
    rules_version: EVIDENCE_RULES_VERSION,
    evaluated: results.length,
    changed: results.filter(row => row.changed).length,
    statuses,
    results
  };
}
