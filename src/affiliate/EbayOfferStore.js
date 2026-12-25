/**
 * src/affiliate/EbayOfferStore.js
 *
 * Phase 80 — Canonical eBay offer store (the missing publication link).
 *
 * The validation engine produces canonical offers; the public provider can only
 * publish what was actually adjudicated. This store is that boundary:
 *
 *  - Only offers with decision ACCEPT and status ACTIVE are written.
 *  - A REVIEW / NEEDS_EVIDENCE offer is never persisted as ACTIVE.
 *  - Existing valid ACTIVE offers are preserved when a later batch does not
 *    mention them; a batch never deletes what it did not examine.
 *  - The store is the single record the provider reads, so the public chain can
 *    resolve a direct affiliate link from stored evidence without re-running a
 *    weaker product match.
 */

import fs from 'fs';
import path from 'path';
import { StringDecoder } from 'node:string_decoder';

import { PartNormalizer } from '../parts/PartNormalizer.js';
import { MATCH_TYPES, OFFER_STATUSES } from './OfferEvidenceMatcher.js';
import { SHIPPING_STATUS } from './EbayShippingEvidence.js';
import { DE_SHIPPING_STATUS, isGermanAffiliateUrl } from './DeMarketActivation.js';
import { getEbayOfferStorePath } from './AffiliateStoragePaths.js';
import { mergeGermanEvidenceIntoOfferMap } from './GermanRepositoryEvidence.js';
import { streamEbayOfferSlices } from './EbayOfferJsonStream.js';

export const EBAY_OFFER_STORE_SCHEMA_VERSION = '1.0.0';

const ALLOWED_MARKETPLACES = new Set(['EBAY_NL', 'EBAY_DE']);
const ACTIVE_MATCH_TYPES = new Set([
  MATCH_TYPES.EXACT_MPN,
  MATCH_TYPES.EXACT_PART_NUMBER_WITH_CORROBORATION,
  MATCH_TYPES.VERIFIED_REPLACEMENT
]);

/**
 * Composite key: one listing can legitimately be proven for more than one
 * canonical part number, so part_number is part of the identity.
 *
 * @param {string} itemId
 * @param {string} marketplace
 * @param {string} [partNumber]
 * @returns {string}
 */
export function ebayOfferKey(itemId, marketplace, partNumber = '') {
  return `${String(partNumber || '')}:${String(marketplace || '').toUpperCase()}:${String(itemId || '')}`;
}

const commercialDigits = (value) => String(value || '').replace(/[^0-9]/g, '');
const commercialTitle = (value) => String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Phase 131: two different item ids from the same seller on the same
 * marketplace can still describe the same physical offer (the same GTIN, MPN
 * or listing title, for example a renewed or sale copy). Those are exact
 * commercial duplicates and must not create a second buy button. A different
 * seller, marketplace, GTIN or packaging remains a distinct option.
 *
 * @param {Object} a
 * @param {Object} b
 * @returns {boolean}
 */
export function sameCommercialEbayOffer(a, b) {
  if (!a || !b) return false;
  const mktOf = (offer) => {
    const raw = String(offer.marketplace || offer.marketplaceId || '').toUpperCase().replace(/[^A-Z]/g, '_');
    if (raw === 'EBAY_NL') return 'EBAY_NL';
    if (raw === 'EBAY_DE') return 'EBAY_DE';
    return raw;
  };
  const mktA = mktOf(a);
  const mktB = mktOf(b);
  if (!mktA || mktA !== mktB) return false;
  const sellerA = String(a.seller_name || '').trim().toLowerCase();
  const sellerB = String(b.seller_name || '').trim().toLowerCase();
  if (!sellerA || sellerA !== sellerB) return false;
  const isGenuine = (offer) => /^stihl$/i.test(String(offer.brand || '').trim())
    || String(offer.oem_brand_classification || '').toUpperCase() === 'GENUINE_STIHL'
    || /\b(?:genuine|original|origineel)\s+stihl\b/i.test(String(offer.title || offer.raw_product_title || ''));
  if (isGenuine(a) !== isGenuine(b)) return false;
  const gtinA = commercialDigits(a.gtin);
  const gtinB = commercialDigits(b.gtin);
  if (gtinA && gtinB && gtinA === gtinB) return true;
  const mpnA = commercialDigits(a.mpn);
  const mpnB = commercialDigits(b.mpn);
  if (mpnA && mpnB && mpnA === mpnB) return true;
  const titleA = commercialTitle(a.title || a.raw_product_title);
  const titleB = commercialTitle(b.title || b.raw_product_title);
  return Boolean(titleA && titleA === titleB);
}

/**
 * Validates an eBay affiliate URL: https, ebay.nl/de/com host, exactly the
 * configured EPN campaign id.
 *
 * @param {string} rawUrl
 * @param {string} [campaignId]
 * @returns {{ valid: boolean, url: string, reason?: string }}
 */
export function validateEbayAffiliateUrl(rawUrl, campaignId = process.env.EBAY_EPN_CAMPAIGN_ID) {
  if (typeof rawUrl !== 'string' || !rawUrl) return { valid: false, url: '', reason: 'AFFILIATE_URL_INVALID' };
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, url: '', reason: 'AFFILIATE_URL_INVALID' };
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
    return { valid: false, url: '', reason: 'AFFILIATE_URL_INVALID' };
  }
  if (!/^(?:[a-z0-9-]+\.)*ebay\.(?:de|nl|com)$/i.test(parsed.hostname)) {
    return { valid: false, url: '', reason: 'AFFILIATE_URL_INVALID' };
  }
  const ids = [...parsed.searchParams.getAll('campid'), ...parsed.searchParams.getAll('affiliateCampaignId')];
  if (!campaignId || ids.length !== 1 || ids[0] !== String(campaignId)) {
    return { valid: false, url: '', reason: 'CAMPAIGN_ID_MISMATCH' };
  }
  return { valid: true, url: parsed.toString() };
}

/**
 * Normalizes an adjudicated engine offer to the canonical store record.
 * Returns null when the offer may never be published.
 *
 * @param {Object} offer
 * @param {Object} [options]
 * @param {string} [options.campaignId]
 * @returns {Object|null}
 */
export function toCanonicalEbayOffer(offer, options = {}) {
  if (!offer || typeof offer !== 'object') return null;
  const part = PartNormalizer.normalizePartNumber(offer.part_number);
  if (!part || part.length !== 11) return null;
  const marketplace = String(offer.marketplaceId || offer.marketplace || '').toUpperCase();
  if (!ALLOWED_MARKETPLACES.has(marketplace)) return null;
  const itemId = typeof offer.item_id === 'string' ? offer.item_id : '';
  if (!itemId) return null;

  const decision = offer.decision;
  const status = offer.status;
  if (decision !== 'ACCEPT') return null;
  if (status && status !== OFFER_STATUSES.ACTIVE) return null;
  if (!ACTIVE_MATCH_TYPES.has(offer.match_type)) return null;

  // Phase DE-2: the store is destination-bound. An offer is publishable when at
  // least one market has its own confirmed shipping fact; each market keeps its
  // own flag, status, evidence and verification date.
  const shipsToNl = offer.ships_to_nl === true
    && (offer.shipping_status || SHIPPING_STATUS.CONFIRMED) === SHIPPING_STATUS.CONFIRMED;
  const shipsToDe = offer.ships_to_de === true
    && String(offer.shipping_status_de || '') === DE_SHIPPING_STATUS.CONFIRMED
    && Boolean(offer.shipping_evidence_de && offer.shipping_evidence_de.confirmed === true);
  if (!shipsToNl && !shipsToDe) return null;

  // The affiliate URL must belong to the market the offer is publishable for.
  const affiliate = validateEbayAffiliateUrl(offer.affiliate_url || offer.itemAffiliateWebUrl, options.campaignId);
  if (!affiliate.valid) return null;
  if (!shipsToNl && !isGermanAffiliateUrl(affiliate.url)) return null;

  const itemPrice = Number.isFinite(Number(offer.item_price ?? offer.price)) ? Number(offer.item_price ?? offer.price) : null;
  const shippingCost = Number.isFinite(Number(offer.shipping_cost_nl ?? offer.shipping_cost))
    ? Number(offer.shipping_cost_nl ?? offer.shipping_cost)
    : null;

  const relatedParts = [...new Set([
    part,
    ...(Array.isArray(offer.related_part_numbers) ? offer.related_part_numbers.map(p => PartNormalizer.normalizePartNumber(p)).filter(Boolean) : [])
  ])];

  return {
    part_number: part,
    related_part_numbers: relatedParts,
    item_id: itemId,
    marketplace,
    marketplace_id: marketplace,
    status: OFFER_STATUSES.ACTIVE,
    decision: 'ACCEPT',
    match_type: offer.match_type,
    match_basis: offer.match_basis || null,
    title: typeof offer.title === 'string' ? offer.title : '',
    mpn: offer.mpn || '',
    brand: offer.brand || '',
    gtin: offer.gtin || null,
    seller_name: offer.seller_name || '',
    item_price: itemPrice,
    shipping_cost_nl: shippingCost,
    currency: offer.currency || 'EUR',
    ships_to_nl: shipsToNl,
    shipping_status: shipsToNl ? SHIPPING_STATUS.CONFIRMED : SHIPPING_STATUS.UNKNOWN,
    shipping_evidence: offer.shipping_evidence || offer.evidence?.shipping || null,
    last_shipping_verified_nl: offer.last_shipping_verified_nl || (shipsToNl ? (offer.shipping_evidence?.confirmed_at || offer.checked_at || null) : null),
    shipping_destinations_nl: Array.isArray(offer.shipping_destinations_nl) ? offer.shipping_destinations_nl : null,
    affiliate_url_nl: offer.affiliate_url_nl || (marketplace === 'EBAY_NL' ? affiliate.url : null),
    product_evidence: offer.product_evidence || offer.evidence?.product || null,
    // German market facts (Phase DE-2). Written only from German evidence.
    ships_to_de: shipsToDe,
    shipping_status_de: shipsToDe ? DE_SHIPPING_STATUS.CONFIRMED : (offer.shipping_status_de || null),
    shipping_evidence_de: offer.shipping_evidence_de || null,
    last_shipping_verified_de: offer.last_shipping_verified_de || null,
    shipping_cost_de: Number.isFinite(Number(offer.shipping_cost_de)) ? Number(offer.shipping_cost_de) : null,
    shipping_destinations_de: Array.isArray(offer.shipping_destinations_de) ? offer.shipping_destinations_de : null,
    affiliate_url_de: offer.affiliate_url_de || (isGermanAffiliateUrl(affiliate.url) ? affiliate.url : null),
    de_activation: offer.de_activation || null,
    cross_market_source_marketplace: offer.cross_market_source_marketplace || null,
    affiliate_url: affiliate.url,
    item_url: affiliate.url,
    itemAffiliateWebUrl: affiliate.url,
    campaign_id: String(options.campaignId || process.env.EBAY_EPN_CAMPAIGN_ID || ''),
    condition: offer.condition || null,
    checked_at: offer.checked_at || new Date().toISOString(),
    updated_at: new Date().toISOString()
  };
}

/**
 * Reads the store; always returns a well-formed document.
 *
 * @param {string} [filePath]
 * @returns {{ schema_version: string, updated_at: string|null, offers: Array<Object> }}
 */
export function loadEbayOfferStore(filePath = getEbayOfferStorePath()) {
  try {
    if (!filePath || !fs.existsSync(filePath)) {
      return { schema_version: EBAY_OFFER_STORE_SCHEMA_VERSION, updated_at: null, offers: [] };
    }
    const doc = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return {
      schema_version: doc.schema_version || EBAY_OFFER_STORE_SCHEMA_VERSION,
      updated_at: doc.updated_at || null,
      offers: Array.isArray(doc.offers) ? doc.offers : []
    };
  } catch {
    return { schema_version: EBAY_OFFER_STORE_SCHEMA_VERSION, updated_at: null, offers: [] };
  }
}

/**
 * Merges adjudicated offers into the store without deleting untouched ACTIVE
 * records, then writes atomically.
 *
 * @param {string} filePath
 * @param {Array<Object>} offers
 * @param {Object} [options]
 * @returns {{ written: number, preserved: number, rejected: number, doc: Object }}
 */
/**
 * Fields that carry adjudicated evidence. A re-import that does not mention
 * them (because the batch payload never contained them) must not erase them.
 */
const EVIDENCE_FIELDS = [
  'shipping_evidence',
  'product_evidence',
  'gtin',
  'mpn',
  'brand',
  'title',
  'seller_name',
  'match_basis',
  'condition',
  'item_price',
  'shipping_cost_nl',
  'last_shipping_verified_nl',
  'shipping_destinations_nl',
  'affiliate_url_nl',
  'shipping_cost_de',
  'last_shipping_verified_de',
  'shipping_destinations_de',
  'affiliate_url_de'
];

/**
 * Fields where two non-empty, different values are a real conflict: the newer
 * batch claims a different identity for the same listing. The stored value wins
 * and the conflict is recorded instead of silently merged.
 */
const CONFLICT_FIELDS = new Set(['match_type', 'mpn', 'gtin', 'title']);

const isEmptyValue = (value) =>
  value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

// Wave 10J: a later batch may be older than the stored state when a failed run
// artifact is recovered or when parallel branches touch the same offer. Keep
// the newest valid evidence per country; never downgrade a confirmed market
// with older proof or overwrite a newer observation with stale listing data.
const parseOfferTimestamp = (value) => {
  const parsed = Date.parse(String(value || ''));
  return Number.isFinite(parsed) ? parsed : null;
};
const nlOfferConfirmed = (offer) => Boolean(offer && (offer.ships_to_nl === true || offer.shipping_status === SHIPPING_STATUS.CONFIRMED));
const deOfferConfirmed = (offer) => Boolean(offer && (offer.ships_to_de === true || String(offer.shipping_status_de || '') === DE_SHIPPING_STATUS.CONFIRMED));
const nlOfferEvidenceTs = (offer) => parseOfferTimestamp(offer?.last_shipping_verified_nl)
  ?? parseOfferTimestamp(offer?.shipping_evidence?.confirmed_at)
  ?? parseOfferTimestamp(offer?.shipping_evidence?.checked_at);
const deOfferEvidenceTs = (offer) => parseOfferTimestamp(offer?.last_shipping_verified_de)
  ?? parseOfferTimestamp(offer?.shipping_evidence_de?.confirmed_at)
  ?? parseOfferTimestamp(offer?.shipping_evidence_de?.checked_at);
const NL_MARKET_FIELDS = new Set([
  'ships_to_nl', 'shipping_status', 'shipping_evidence', 'shipping_cost_nl',
  'shipping_destinations_nl', 'last_shipping_verified_nl', 'affiliate_url_nl'
]);
const DE_MARKET_FIELDS = new Set([
  'ships_to_de', 'shipping_status_de', 'shipping_evidence_de', 'shipping_cost_de',
  'shipping_destinations_de', 'last_shipping_verified_de', 'affiliate_url_de', 'de_activation'
]);
const OBSERVATION_FIELDS = new Set([
  'item_price', 'title', 'mpn', 'gtin', 'brand', 'seller_name', 'condition',
  'package_class', 'product_evidence', 'affiliate_url', 'item_url',
  'itemAffiliateWebUrl', 'cross_market_source_marketplace'
]);

const isSameEvidence = (left, right) => {
  try {
    return JSON.stringify(left) === JSON.stringify(right);
  } catch {
    return false;
  }
};

/**
 * Field-level merge of an incoming canonical offer over the stored record.
 *
 * - empty incoming fields never overwrite stored values;
 * - contradictory identity fields keep the stored value and are logged;
 * - related part numbers are unioned so a listing stays findable from both;
 * - the original first_seen_at is preserved for lifecycle reporting.
 *
 * @param {Object} previous
 * @param {Object} incoming
 * @param {string} now
 * @returns {{ record: Object, conflicts: Array<Object> }}
 */
export function mergeEbayOfferRecord(previous, incoming, now = new Date().toISOString()) {
  const conflicts = [];
  if (!previous) {
    return {
      record: { ...incoming, first_seen_at: incoming.checked_at || now },
      conflicts
    };
  }

  const record = { ...previous };
  const previousNlConfirmed = nlOfferConfirmed(previous);
  const incomingNlConfirmed = nlOfferConfirmed(incoming);
  const previousDeConfirmed = deOfferConfirmed(previous);
  const incomingDeConfirmed = deOfferConfirmed(incoming);
  const previousNlTs = nlOfferEvidenceTs(previous);
  const incomingNlTs = nlOfferEvidenceTs(incoming);
  const previousDeTs = deOfferEvidenceTs(previous);
  const incomingDeTs = deOfferEvidenceTs(incoming);
  const protectNl = previousNlConfirmed && (
    !incomingNlConfirmed
    || (previousNlTs !== null && (incomingNlTs === null || incomingNlTs < previousNlTs))
  );
  const protectDe = previousDeConfirmed && (
    !incomingDeConfirmed
    || (previousDeTs !== null && (incomingDeTs === null || incomingDeTs < previousDeTs))
  );
  const previousCheckedTs = parseOfferTimestamp(previous.checked_at);
  const incomingCheckedTs = parseOfferTimestamp(incoming.checked_at);
  const staleObservation = previousCheckedTs !== null
    && incomingCheckedTs !== null
    && incomingCheckedTs < previousCheckedTs;
  for (const [field, value] of Object.entries(incoming)) {
    if (field === 'related_part_numbers') continue;
    if (field === 'first_seen_at') continue;
    if (isEmptyValue(value)) continue;
    const stored = previous[field];
    if (field === 'checked_at') {
      if (previousCheckedTs !== null && incomingCheckedTs !== null && incomingCheckedTs <= previousCheckedTs) continue;
      record[field] = value;
      continue;
    }
    if (protectNl && NL_MARKET_FIELDS.has(field)) continue;
    if (protectDe && DE_MARKET_FIELDS.has(field)) continue;
    if (staleObservation && OBSERVATION_FIELDS.has(field) && !isEmptyValue(stored)) continue;
    if ((field === 'ships_to_nl' || field === 'ships_to_de') && stored === true && value === false) {
      continue;
    }
    // A confirmed country shipping status is never downgraded by an unproven
    // or empty status from a later batch; each country is protected separately.
    if (field === 'shipping_status' && stored === SHIPPING_STATUS.CONFIRMED && value !== SHIPPING_STATUS.CONFIRMED) {
      continue;
    }
    if (field === 'shipping_status_de' && stored === DE_SHIPPING_STATUS.CONFIRMED && value !== DE_SHIPPING_STATUS.CONFIRMED) {
      continue;
    }
    if (CONFLICT_FIELDS.has(field) && !isEmptyValue(stored) && String(stored) !== String(value)) {
      conflicts.push({ field, stored, incoming: value, at: now });
      continue;
    }
    if (EVIDENCE_FIELDS.includes(field) && field.endsWith('_evidence') && !isEmptyValue(stored) && !isSameEvidence(stored, value)) {
      const storedConfirmed = Boolean(stored && typeof stored === 'object' && stored.confirmed === true);
      const incomingConfirmed = Boolean(value && typeof value === 'object' && value.confirmed === true);
      if (incomingConfirmed && !storedConfirmed) {
        // A confirmed proof for the same market is a strict upgrade over an
        // earlier unconfirmed/negative observation; never keep the weaker proof.
        record[field] = value;
        continue;
      }
      if (incomingConfirmed && storedConfirmed) {
        const storedTs = parseOfferTimestamp(stored.confirmed_at || stored.checked_at || stored.verified_at);
        const incomingTs = parseOfferTimestamp(value.confirmed_at || value.checked_at || value.verified_at);
        if (incomingTs !== null && (storedTs === null || incomingTs > storedTs)) {
          // Both proofs are confirmed: the newest valid proof wins.
          record[field] = value;
          continue;
        }
      }
      // Different, both non-empty evidence objects: keep the stored proof and log it.
      conflicts.push({ field, stored, incoming: value, at: now });
      continue;
    }
    record[field] = value;
  }

  record.related_part_numbers = [...new Set([
    ...(Array.isArray(previous.related_part_numbers) ? previous.related_part_numbers : []),
    ...(Array.isArray(incoming.related_part_numbers) ? incoming.related_part_numbers : [])
  ])];
  record.first_seen_at = previous.first_seen_at || previous.checked_at || now;
  record.updated_at = now;
  if (conflicts.length) {
    record.evidence_conflicts = [...(Array.isArray(previous.evidence_conflicts) ? previous.evidence_conflicts : []), ...conflicts];
  } else if (Array.isArray(previous.evidence_conflicts)) {
    record.evidence_conflicts = previous.evidence_conflicts;
  }
  return { record, conflicts };
}

export function saveEbayOfferStore(filePath = getEbayOfferStorePath(), offers = [], options = {}) {
  const existing = loadEbayOfferStore(filePath);
  const merged = new Map();
  for (const record of existing.offers) {
    if (!record || typeof record !== 'object') continue;
    const key = ebayOfferKey(record.item_id, record.marketplace, record.part_number);
    merged.set(key, record);
  }
  const now = new Date().toISOString();
  let written = 0;
  let added = 0;
  let updated = 0;
  let rejected = 0;
  let conflictCount = 0;
  const preservedKeys = new Set(merged.keys());
  for (const offer of (Array.isArray(offers) ? offers : [])) {
    const canonical = toCanonicalEbayOffer(offer, options);
    if (!canonical) {
      rejected++;
      continue;
    }
    const key = ebayOfferKey(canonical.item_id, canonical.marketplace, canonical.part_number);
    const previous = merged.get(key);
    const { record, conflicts } = mergeEbayOfferRecord(previous, canonical, now);
    conflictCount += conflicts.length;
    merged.set(key, record);
    preservedKeys.delete(key);
    written++;
    if (previous) updated++;
    else added++;
  }
  const doc = {
    schema_version: EBAY_OFFER_STORE_SCHEMA_VERSION,
    updated_at: new Date().toISOString(),
    campaign_id: String(options.campaignId || process.env.EBAY_EPN_CAMPAIGN_ID || ''),
    policy: {
      activatable_match_types: [...ACTIVE_MATCH_TYPES],
      requires_shipping: SHIPPING_STATUS.CONFIRMED,
      commerce_disclosure: 'sponsored nofollow noopener'
    },
    metrics: {
      total: merged.size,
      active: [...merged.values()].filter(o => o.status === OFFER_STATUSES.ACTIVE).length
    },
    offers: [...merged.values()]
  };
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
  return { written, added, updated, preserved: preservedKeys.size, rejected, conflicts: conflictCount, doc };
}

function extractJsonStringProp(raw, propName) {
  const token = `"${propName}"`;
  const idx = raw.indexOf(token);
  if (idx === -1) return null;
  const colon = raw.indexOf(':', idx + token.length);
  if (colon === -1) return null;
  const q1 = raw.indexOf('"', colon + 1);
  if (q1 === -1) return null;
  const q2 = raw.indexOf('"', q1 + 1);
  if (q2 === -1) return null;
  return raw.slice(q1 + 1, q2);
}

function flatString(str) {
  // Detach V8 SlicedString/ConsString references to 64 KiB stream chunks
  return Buffer.from(String(str), 'utf8').toString('utf8');
}

function extractOfferSummaryFields(rawSlice) {
  const part_number = extractJsonStringProp(rawSlice, 'part_number');
  const marketplace = extractJsonStringProp(rawSlice, 'marketplace');
  const item_id = extractJsonStringProp(rawSlice, 'item_id');
  const status = extractJsonStringProp(rawSlice, 'status');
  if (part_number && marketplace && item_id && status) {
    return {
      part_number: flatString(part_number),
      marketplace: flatString(marketplace),
      item_id: flatString(item_id),
      status: flatString(status)
    };
  }
  return null;
}

/**
 * Streams each offer slice inside an eBay store JSON file ("offers": [ ... ])
 * using a 64 KiB buffer + StringDecoder so 24+ MB stores scan in < 20 MiB RSS.
 *
 * @param {string} filePath
 * @param {(record: Object|null, rawSlice: string) => void} onOffer
 * @param {{ rawOnly?: boolean }} [options]
 */
export function streamEbayOfferRecords(filePath = getEbayOfferStorePath(), onOffer, options = {}) {
  if (!filePath || !fs.existsSync(filePath) || typeof onOffer !== 'function') return;
  const rawOnly = options.rawOnly === true;
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(65536);
  const decoder = new StringDecoder('utf8');
  let carry = '';
  let inOffers = false;
  let depth = 0;
  let inStr = false;
  let escaped = false;
  let objStart = -1;
  let bytesRead;
  try {
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      const prevLen = carry.length;
      const chunk = carry + decoder.write(buf.subarray(0, bytesRead));
      let scanFrom = 0;
      if (!inOffers) {
        const idx = chunk.indexOf('"offers"');
        if (idx === -1) {
          carry = chunk.slice(-16);
          continue;
        }
        const br = chunk.indexOf('[', idx);
        if (br === -1) {
          carry = chunk.slice(idx);
          continue;
        }
        inOffers = true;
        scanFrom = br + 1;
      } else if (objStart !== -1) {
        scanFrom = prevLen;
      }
      for (let i = scanFrom; i < chunk.length; i++) {
        const ch = chunk[i];
        if (inStr) {
          if (escaped) { escaped = false; continue; }
          if (ch === '\\') { escaped = true; continue; }
          if (ch === '"') inStr = false;
          continue;
        }
        if (ch === '"') { inStr = true; continue; }
        if (ch === '{') {
          if (depth === 0) objStart = i;
          depth++;
        } else if (ch === '}') {
          depth--;
          if (depth === 0 && objStart !== -1) {
            const rawSlice = chunk.slice(objStart, i + 1);
            if (rawOnly) {
              onOffer(null, rawSlice);
            } else {
              const rec = JSON.parse(rawSlice);
              if (rec && typeof rec === 'object') onOffer(rec, rawSlice);
            }
            objStart = -1;
          }
        } else if (ch === ']' && depth === 0) {
          return;
        }
      }
      carry = objStart !== -1 ? chunk.slice(objStart) : '';
      if (objStart !== -1) objStart = 0;
    }
    const tail = carry + decoder.end();
    if (inOffers && objStart !== -1) {
      const endIdx = tail.lastIndexOf('}');
      if (endIdx > objStart) {
        const rawSlice = tail.slice(objStart, endIdx + 1);
        if (rawOnly) {
          onOffer(null, rawSlice);
        } else {
          const rec = JSON.parse(rawSlice);
          if (rec && typeof rec === 'object') onOffer(rec, rawSlice);
        }
      }
    }
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Loads lightweight store summary (counts, composite keys, and tiny metadata per offer)
 * without keeping 24+ MB evidence payloads in memory.
 */
export function loadEbayStoreSummary(filePath = getEbayOfferStorePath(), { includeRows = false } = {}) {
  let total = 0;
  let active = 0;
  let nl = 0;
  let de = 0;
  const activeParts = new Set();
  const activeKeys = new Set();
  const rows = includeRows ? [] : null;
  streamEbayOfferRecords(filePath, rec => {
    total += 1;
    const pn = PartNormalizer.normalizePartNumber(rec.part_number);
    const key = ebayOfferKey(rec.item_id, rec.marketplace, pn || rec.part_number);
    if (rec.status === OFFER_STATUSES.ACTIVE) {
      active += 1;
      if (rec.marketplace === 'EBAY_NL') nl += 1;
      else if (rec.marketplace === 'EBAY_DE') de += 1;
      if (pn) activeParts.add(pn);
      activeKeys.add(key);
    }
    if (rows) {
      rows.push({
        key,
        part_number: pn || rec.part_number,
        marketplace: rec.marketplace,
        item_id: rec.item_id,
        status: rec.status,
        first_seen_at: rec.first_seen_at || rec.checked_at || null,
        updated_at: rec.updated_at || null,
        seller_name: rec.seller_name || null
      });
    }
  });
  return { total, active, nl, de, activeParts, activeKeys, rows };
}

/**
 * Low-memory atomic store merge/append writer using streaming reads and sequential
 * object serialization so merging into 24+ MB stores stays under ~30 MiB extra RSS.
 */
export function saveEbayOfferStoreStreaming(filePath = getEbayOfferStorePath(), offers = [], options = {}) {
  const now = new Date().toISOString();
  const incomingMap = new Map();
  let rejected = 0;
  for (const offer of (Array.isArray(offers) ? offers : [])) {
    const canonical = toCanonicalEbayOffer(offer, options);
    if (!canonical) {
      rejected++;
      continue;
    }
    const key = ebayOfferKey(canonical.item_id, canonical.marketplace, canonical.part_number);
    incomingMap.set(key, canonical);
  }

  let existingTotal = 0;
  let existingActive = 0;
  let updated = 0;
  const existingMatchedKeys = new Set();

  if (fs.existsSync(filePath)) {
    const seenExistingKeys = new Set();
    streamEbayOfferRecords(filePath, (_, rawSlice) => {
      const quick = extractOfferSummaryFields(rawSlice);
      const quickKey = quick
        ? flatString(ebayOfferKey(quick.item_id, quick.marketplace, PartNormalizer.normalizePartNumber(quick.part_number) || quick.part_number))
        : null;
      const rec = (quick && !incomingMap.has(quickKey)) ? quick : JSON.parse(rawSlice);
      const pn = PartNormalizer.normalizePartNumber(rec.part_number) || rec.part_number;
      const key = quickKey || flatString(ebayOfferKey(rec.item_id, rec.marketplace, pn));
      if (seenExistingKeys.has(key)) return;
      seenExistingKeys.add(key);
      existingTotal += 1;
      if (incomingMap.has(key)) {
        existingMatchedKeys.add(key);
        const { record } = mergeEbayOfferRecord(rec, incomingMap.get(key), now);
        if (record.status === OFFER_STATUSES.ACTIVE) existingActive += 1;
      } else if (rec.status === OFFER_STATUSES.ACTIVE) {
        existingActive += 1;
      }
    }, { rawOnly: true });
    seenExistingKeys.clear();
  }

  let added = 0;
  let addedActive = 0;
  for (const [key, canonical] of incomingMap.entries()) {
    if (existingMatchedKeys.has(key)) continue;
    added += 1;
    if (canonical.status === OFFER_STATUSES.ACTIVE) addedActive += 1;
  }

  const totalCount = existingTotal + added;
  const activeCount = existingActive + addedActive;
  const preserved = Math.max(0, existingTotal - existingMatchedKeys.size);
  let written = 0;
  let conflictCount = 0;

  const headerObj = {
    schema_version: EBAY_OFFER_STORE_SCHEMA_VERSION,
    updated_at: now,
    campaign_id: String(options.campaignId || process.env.EBAY_EPN_CAMPAIGN_ID || ''),
    policy: {
      activatable_match_types: [...ACTIVE_MATCH_TYPES],
      requires_shipping: SHIPPING_STATUS.CONFIRMED,
      commerce_disclosure: 'sponsored nofollow noopener'
    },
    metrics: {
      total: totalCount,
      active: activeCount
    }
  };
  const headerJson = JSON.stringify(headerObj, null, 2);
  const openPrefix = headerJson.slice(0, -2) + ',\n  "offers": [\n';

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  const outFd = fs.openSync(tmp, 'w');
  let firstOut = true;
  const formatOffer = obj => '    ' + JSON.stringify(obj, null, 2).replace(/\n/g, '\n    ');

  try {
    let outBuf = [openPrefix];
    let outLen = openPrefix.length;
    const flushOut = (force = false) => {
      if ((force && outBuf.length > 0) || outLen >= 65536) {
        fs.writeSync(outFd, outBuf.join(''), null, 'utf8');
        outBuf = [];
        outLen = 0;
      }
    };
    const appendOut = chunk => {
      outBuf.push(chunk);
      outLen += chunk.length;
      if (outLen >= 65536) flushOut(true);
    };

    const writtenKeys = new Set();

    if (fs.existsSync(filePath)) {
      streamEbayOfferRecords(filePath, (_, rawSlice) => {
        const quick = extractOfferSummaryFields(rawSlice);
        const quickKey = quick
          ? flatString(ebayOfferKey(quick.item_id, quick.marketplace, PartNormalizer.normalizePartNumber(quick.part_number) || quick.part_number))
          : null;
        const rec = (quick && !incomingMap.has(quickKey)) ? quick : JSON.parse(rawSlice);
        const pn = PartNormalizer.normalizePartNumber(rec.part_number) || rec.part_number;
        const key = quickKey || flatString(ebayOfferKey(rec.item_id, rec.marketplace, pn));
        if (writtenKeys.has(key)) return;
        writtenKeys.add(key);

        let serialized;
        if (incomingMap.has(key)) {
          const { record, conflicts } = mergeEbayOfferRecord(rec, incomingMap.get(key), now);
          conflictCount += conflicts.length;
          updated += 1;
          written += 1;
          serialized = formatOffer(record);
        } else {
          serialized = rawSlice.endsWith('\n    }')
            ? `    ${rawSlice}`
            : formatOffer(quick ? JSON.parse(rawSlice) : rec);
        }
        if (!firstOut) appendOut(',\n');
        appendOut(serialized);
        firstOut = false;
      }, { rawOnly: true });
    }

    for (const [key, canonical] of incomingMap.entries()) {
      if (writtenKeys.has(key)) continue;
      writtenKeys.add(key);
      const { record, conflicts } = mergeEbayOfferRecord(null, canonical, now);
      conflictCount += conflicts.length;
      written += 1;
      const serialized = formatOffer(record);
      if (!firstOut) appendOut(',\n');
      appendOut(serialized);
      firstOut = false;
    }

    appendOut('\n  ]\n}\n');
    flushOut(true);
    // Phase 109C: flush the bytes to disk before the atomic rename so a
    // checkpoint written right after this call can never reference an offer
    // that only existed in the page cache when the process was killed.
    fs.fsyncSync(outFd);
  } catch (err) {
    try { fs.closeSync(outFd); } catch { /* already closed */ }
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { /* best effort */ }
    throw err;
  } finally {
    try { fs.closeSync(outFd); } catch { /* closed in the catch above */ }
  }
  fs.renameSync(tmp, filePath);

  return {
    written,
    added,
    updated,
    preserved,
    rejected,
    conflicts: conflictCount,
    metrics: { total: totalCount, active: activeCount }
  };
}

const LAZY_PART_CACHE_LIMIT = 64;
const RUNTIME_EBAY_ROW_FIELDS = [
  'item_id', 'title', 'marketplace', 'marketplaceId', 'marketplace_id', 'status', 'decision',
  'match_type', 'part_number', 'verified_replacements', 'seller_name', 'brand', 'mpn', 'gtin',
  'item_price', 'price', 'shipping_cost_nl', 'shipping_cost_de', 'currency',
  'ships_to_nl', 'shipping_status', 'shipping_evidence', 'last_shipping_verified_nl', 'affiliate_url_nl',
  'ships_to_de', 'shipping_status_de', 'shipping_evidence_de', 'last_shipping_verified_de', 'affiliate_url_de',
  'affiliate_url', 'itemAffiliateWebUrl', 'checked_at', 'updated_at',
  'cross_market_source_marketplace', 'de_activation', 'activated_at', 'verified_at', 'created_at'
];

function extractLazyIndexFields(rawSlice) {
  return {
    part_number: extractJsonStringProp(rawSlice, 'part_number'),
    status: extractJsonStringProp(rawSlice, 'status'),
    decision: extractJsonStringProp(rawSlice, 'decision')
  };
}

/**
 * Lazily indexed `partNumber -> ACTIVE/ACCEPT offers` map.
 *
 * Phase 131A: the 44 MB store used to be parsed into one giant object tree on
 * every server start. This map scans the raw bytes once, keeps only byte
 * offsets per canonical part and parses an offer record when that part is
 * actually requested. It still extends Map, so existing providers and
 * resolvers keep the same interface. The German repository-evidence fallback
 * is applied lazily per requested part and only when the overlay is enabled.
 */
class LazyEbayOfferMap extends Map {
  constructor(filePath) {
    super();
    this._filePath = filePath;
    this._fd = null;
    this._offsetsByPart = new Map();
    this._offerCount = 0;
    this._cache = new Map();
    this._overlayLoader = null;
    this._overlay = null;
    this._buildIndex();
  }

  get offerCount() {
    return this._offerCount;
  }

  _buildIndex() {
    if (!this._filePath || !fs.existsSync(this._filePath)) return;
    let fd = null;
    try {
      fd = fs.openSync(this._filePath, 'r');
      this._fd = fd;
      const fileSize = fs.fstatSync(fd).size;
      const header = Buffer.allocUnsafe(Math.min(fileSize, 65536));
      const headerRead = fs.readSync(fd, header, 0, header.length, 0);
      const headerText = header.subarray(0, headerRead).toString('utf8');
      const offersKey = headerText.indexOf('"offers"');
      if (offersKey === -1) return;
      const arrayStart = headerText.indexOf('[', offersKey);
      if (arrayStart === -1) return;
      let position = Buffer.byteLength(headerText.slice(0, arrayStart + 1), 'utf8');
      let depth = 0;
      let inStr = false;
      let escaped = false;
      let objectParts = [];
      let objectChunkStart = -1;
      const CHUNK = 1024 * 1024;

      while (position < fileSize) {
        const len = Math.min(CHUNK, fileSize - position);
        const buf = Buffer.allocUnsafe(len);
        const read = fs.readSync(fd, buf, 0, len, position);
        if (read <= 0) break;
        if (depth > 0) objectChunkStart = 0;
        for (let i = 0; i < read; i++) {
          const b = buf[i];
          if (inStr) {
            if (escaped) { escaped = false; continue; }
            if (b === 0x5c) { escaped = true; continue; }
            if (b === 0x22) inStr = false;
            continue;
          }
          if (b === 0x22) { inStr = true; continue; }
          if (b === 0x7b) {
            if (depth === 0) { objectParts = []; objectChunkStart = i; }
            depth++;
          } else if (b === 0x7d) {
            depth--;
            if (depth === 0 && objectChunkStart >= 0) {
              objectParts.push(buf.subarray(objectChunkStart, i + 1));
              const rawSlice = Buffer.concat(objectParts).toString('utf8');
              objectParts = [];
              objectChunkStart = -1;
              this._indexRecord(rawSlice, position + i + 1);
              this._offerCount += 1;
            }
          } else if (b === 0x5d && depth === 0) {
            return;
          }
        }
        if (depth > 0 && objectChunkStart >= 0) {
          objectParts.push(buf.subarray(objectChunkStart));
          objectChunkStart = 0;
        }
        position += read;
      }
    } catch {
      // A missing/corrupt store behaves like the old loader: an empty map.
      this._offsetsByPart.clear();
      this._offerCount = 0;
    }
  }

  _indexRecord(rawSlice, endOffset) {
    const fields = extractLazyIndexFields(rawSlice);
    if (!fields.part_number || fields.decision !== 'ACCEPT' || fields.status !== OFFER_STATUSES.ACTIVE) return;
    const part = PartNormalizer.normalizePartNumber(fields.part_number);
    if (!part) return;
    const startOffset = endOffset - Buffer.byteLength(rawSlice, 'utf8');
    const length = endOffset - startOffset;
    if (length <= 0) return;
    if (!this._offsetsByPart.has(part)) this._offsetsByPart.set(part, []);
    this._offsetsByPart.get(part).push({ start: startOffset, length });
  }

  _readBaseEntries(part) {
    const ranges = this._offsetsByPart.get(part);
    if (!ranges || ranges.length === 0) return undefined;
    const entries = [];
    for (const { start, length } of ranges) {
      const buffer = Buffer.allocUnsafe(length);
      const read = fs.readSync(this._fd, buffer, 0, length, start);
      if (read !== length) continue;
      try {
        entries.push(JSON.parse(buffer.toString('utf8')));
      } catch {
        // Ignore an unreadable record instead of breaking the whole part.
      }
    }
    return entries;
  }

  configureGermanEvidenceOverlay(loader) {
    this._overlayLoader = typeof loader === 'function' ? loader : null;
    this._overlay = null;
    this._cache.clear();
  }

  _ensureOverlay() {
    if (!this._overlayLoader || this._overlay) return;
    this._overlay = this._overlayLoader() || { snapshot: null, mayAdd: false };
    this._cache.clear();
  }

  _applyOverlay(part, entries) {
    this._ensureOverlay();
    const overlay = this._overlay;
    if (!overlay || !overlay.snapshot || overlay.snapshot.total === 0) return entries;
    const { snapshot, mayAdd, now, validate, withGerman, minStoreOffers } = overlay;
    const list = Array.isArray(entries) ? entries : [entries].filter(Boolean);
    const next = [];
    const present = new Set();
    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue;
      const itemId = String(entry.item_id || '');
      if (itemId) present.add(itemId);
      if (validate(entry, now)) {
        next.push(entry);
        continue;
      }
      const source = itemId ? snapshot.byItem.get(itemId) : null;
      if (source && String(source.part_number || '').trim() === String(part).trim()) {
        next.push(withGerman(entry, source));
      } else {
        next.push(entry);
      }
    }
    if (mayAdd && (minStoreOffers === null || this._offerCount >= minStoreOffers)) {
      for (const source of (snapshot.byPart.get(String(part).trim()) || [])) {
        if (present.has(String(source.item_id || ''))) continue;
        next.push(source);
      }
    }
    return next;
  }

  get(part) {
    const key = String(part);
    const cached = this._cache.get(key);
    if (cached) return cached;
    const base = this._readBaseEntries(key);
    if (base === undefined) return undefined;
    const merged = this._applyOverlay(key, base);
    if (this._cache.size >= LAZY_PART_CACHE_LIMIT) {
      const oldest = this._cache.keys().next().value;
      this._cache.delete(oldest);
    }
    this._cache.set(key, merged);
    return merged;
  }

  has(part) {
    return this._offsetsByPart.has(String(part));
  }

  get size() {
    return this._offsetsByPart.size;
  }

  *keys() {
    yield* this._offsetsByPart.keys();
  }

  *values() {
    for (const key of this._offsetsByPart.keys()) {
      const value = this.get(key);
      if (value !== undefined) yield value;
    }
  }

  *entries() {
    for (const key of this._offsetsByPart.keys()) {
      const value = this.get(key);
      if (value !== undefined) yield [key, value];
    }
  }

  [Symbol.iterator]() {
    return this.entries();
  }

  forEach(callback, thisArg) {
    for (const [key, value] of this.entries()) callback.call(thisArg, value, key, this);
  }
}

/**
 * Loads ACTIVE eBay rows in a compact, streamed form for monitor/coverage
 * calculations. Heavy `product_evidence` payloads are not retained; the
 * publication and shipping gates only need the projected runtime fields.
 *
 * @param {string} [filePath]
 * @returns {{ available: boolean, rows: Array<Object>|null, total: number|null, active: number|null }}
 */
export function loadEbayRuntimeRows(filePath = getEbayOfferStorePath()) {
  if (!filePath || !fs.existsSync(filePath)) {
    return { available: false, rows: null, total: null, active: null };
  }
  const rows = [];
  let total = 0;
  let active = 0;
  try {
    streamEbayOfferSlices(filePath, (rawSlice) => {
      total += 1;
      const quick = extractLazyIndexFields(rawSlice);
      if (quick.status !== OFFER_STATUSES.ACTIVE) return;
      let record;
      try {
        record = JSON.parse(rawSlice);
      } catch {
        return;
      }
      if (!record || record.status !== OFFER_STATUSES.ACTIVE) return;
      active += 1;
      const row = {};
      for (const field of RUNTIME_EBAY_ROW_FIELDS) {
        if (Object.prototype.hasOwnProperty.call(record, field)) row[field] = record[field];
      }
      rows.push(row);
    });
  } catch {
    return { available: false, rows: null, total: null, active: null };
  }
  return { available: true, rows, total, active };
}

/**
 * Builds the Map consumed by EbayAffiliateProvider.
 *
 * @param {string} [filePath]
 * @returns {Map<string, Array<Object>>}
 */
export function loadEbayCachedOffers(filePath = getEbayOfferStorePath(), options = {}) {
  const map = new LazyEbayOfferMap(filePath);
  // A persistent store can lag behind the committed German evidence. The
  // fallback only adds the verified German fact (read-only); it never rewrites
  // a stored record and never touches the Dutch facts. For the lazy map the
  // snapshot is loaded only when a part is actually requested.
  mergeGermanEvidenceIntoOfferMap(map, { storePath: filePath, ...options });
  return map;
}
