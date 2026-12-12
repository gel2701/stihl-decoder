/**
 * src/affiliate/NeedsEvidenceLedger.js
 *
 * Wave 8E — persistent NEEDS_EVIDENCE candidate ledger.
 *
 * The Activation-First Policy says an offer that only lacks evidence must be
 * kept, never dropped. Before Wave 8E the search runners counted REVIEW
 * candidates and then threw the rows away: 299 Wave 8D candidates could not be
 * found back in any batch file afterwards.
 *
 * This ledger keeps one record per (marketplace, listing, canonical part) with
 * everything a later pass needs to re-adjudicate the candidate without paying
 * for the same Browse search again:
 *
 *  - canonical part number, marketplace, listing id (ASIN is stored as null for
 *    eBay; the field exists so Amazon candidates use the same ledger),
 *  - product title and model compatibility context,
 *  - present and missing evidence, exact blocking reason, reason codes,
 *  - the delivery classification per audience (NL / DE / unknown),
 *  - a compact raw item snapshot (price, shipping options, aspects, affiliate
 *    URL) so `evaluateOffer()` can run offline,
 *  - original evidence date, last review date, search source, recovery status.
 *
 * The ledger never publishes. Rows stay NEEDS_EVIDENCE until the existing
 * `EbayHighVolumeEngine.evaluateOffer()` returns ACCEPT.
 */

import fs from 'node:fs';
import path from 'node:path';

import { getNeedsEvidenceLedgerPath } from './AffiliateStoragePaths.js';
import { collectShippingDestinations, SHIPPING_STATUS } from './EbayShippingEvidence.js';

export const LEDGER_SCHEMA_VERSION = '1.0.0';

export const RECOVERY_STATUS = Object.freeze({
  OPEN: 'OPEN',
  RECOVERED: 'RECOVERED',
  REJECTED: 'REJECTED',
  STALE: 'STALE'
});

/** Rejections that prove the candidate is a wrong match (never a missing gap). */
const PROVEN_REJECT_CODES = new Set([
  'PART_NUMBER_MISMATCH',
  'CONFLICTING_MPN',
  'CONFLICTING_TITLE_PART_NUMBER',
  'PRODUCT_TYPE_CONFLICT',
  'BUNDLE_OR_KIT',
  'HISTORICAL_MISMATCH',
  'INCORRECT_MATCH'
]);

const EVIDENCE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * @param {string} marketplace
 * @param {string} itemId
 * @param {string} partNumber
 * @returns {string}
 */
export function needsEvidenceKey(marketplace, itemId, partNumber) {
  return `${marketplace || 'UNKNOWN'}|${itemId || ''}|${partNumber || ''}`;
}

/**
 * @param {string} [filePath]
 * @returns {{schema_version: string, updated_at: string|null, policy: string, item_count: number, stats: Object, items: Object<string, Object>}}
 */
export function emptyLedger() {
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    updated_at: null,
    policy: 'CANDIDATES_ARE_KEPT_AS_NEEDS_EVIDENCE_AND_NEVER_PUBLISHED_AS_ACTIVE',
    item_count: 0,
    stats: { open: 0, recovered: 0, rejected: 0, stale: 0, last_batch: null },
    items: {}
  };
}

/**
 * @param {string} [filePath]
 * @returns {Object} ledger document (empty document when the file is missing)
 */
export function loadNeedsEvidenceLedger(filePath = getNeedsEvidenceLedgerPath()) {
  try {
    const doc = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!doc || typeof doc !== 'object' || !doc.items || typeof doc.items !== 'object') return emptyLedger();
    return { ...emptyLedger(), ...doc, items: doc.items };
  } catch {
    return emptyLedger();
  }
}

/**
 * Atomic write: a crash mid-write must not lose the earlier candidates.
 *
 * @param {Object} doc
 * @param {string} [filePath]
 * @returns {Object} the written document
 */
export function saveNeedsEvidenceLedger(doc, filePath = getNeedsEvidenceLedgerPath()) {
  const next = { ...doc, updated_at: new Date().toISOString() };
  next.item_count = Object.keys(next.items || {}).length;
  next.stats = summarizeLedger(next);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
  fs.renameSync(tmp, filePath);
  return next;
}

/**
 * @param {Object} doc
 * @returns {{open: number, recovered: number, rejected: number, stale: number, total: number, last_batch: string|null}}
 */
export function summarizeLedger(doc) {
  const stats = { open: 0, recovered: 0, rejected: 0, stale: 0, total: 0, last_batch: doc?.stats?.last_batch || null };
  for (const record of Object.values(doc?.items || {})) {
    stats.total += 1;
    const status = record?.recovery?.status;
    if (status === RECOVERY_STATUS.RECOVERED) stats.recovered += 1;
    else if (status === RECOVERY_STATUS.REJECTED) stats.rejected += 1;
    else if (status === RECOVERY_STATUS.STALE) stats.stale += 1;
    else stats.open += 1;
  }
  return stats;
}

/**
 * Compact copy of the Browse summary / getItem detail, enough to re-adjudicate
 * offline. Kept small on purpose: the ledger is committed and read by hand.
 *
 * @param {Object} item
 * @returns {Object}
 */
export function snapshotItem(item = {}) {
  const detail = item.item_detail || item.itemDetail || null;
  const shipping = item.shipping_options || item.shippingOptions
    || (Array.isArray(detail?.shipping_options) ? detail.shipping_options : []);
  const shippingOptions = (Array.isArray(shipping) ? shipping : []).slice(0, 5).map(option => ({
    shippingServiceCode: option?.shippingServiceCode ?? null,
    type: option?.type ?? null,
    shipToLocations: (Array.isArray(option?.shipToLocations) ? option.shipToLocations : [])
      .slice(0, 20)
      .map(location => (typeof location === 'string' ? location : location?.country))
      .filter(Boolean),
    shippingCost: option?.shippingCost?.value != null
      ? { value: String(option.shippingCost.value), currency: option.shippingCost.currency || 'EUR' }
      : null,
    // Calculated shipping states the destination it was estimated for instead
    // of `shipToLocations`; keeping it preserves the NL proof offline.
    shipToLocationUsedForEstimate: option?.shipToLocationUsedForEstimate?.country
      ? {
          country: option.shipToLocationUsedForEstimate.country,
          postalCode: option.shipToLocationUsedForEstimate.postalCode ?? null
        }
      : null
  }));
  const aspects = [
    ...(Array.isArray(item.aspects) ? item.aspects : []),
    ...(Array.isArray(detail?.aspects) ? detail.aspects : []),
    ...(Array.isArray(detail?.localizedAspects) ? detail.localizedAspects : [])
  ].slice(0, 40).map(aspect => ({ name: aspect?.name || null, value: aspect?.value || null }));
  const priceValue = item.price?.value ?? item.item_price ?? detail?.price?.value ?? null;
  // The Browse `deliveryCountry:NL` answer that produced this candidate is NL
  // delivery evidence. Dropping it used to turn a proven listing into
  // SHIPPING_UNKNOWN on the next offline recovery pass.
  const browse = item.shipping_evidence?.browse_delivery
    || item.shipping_evidence
    || item.browse_delivery_evidence
    || item.evidence?.shipping?.browse_delivery
    || detail?.shipping_evidence?.browse_delivery
    || null;
  const shippingEvidence = browse && browse.confirmed === true
    ? {
        source: browse.source || 'BROWSE_DELIVERY_COUNTRY_FILTER',
        delivery_country: browse.delivery_country || 'NL',
        filter: browse.filter || null,
        marketplace: browse.marketplace || null,
        api_status: browse.api_status ?? null,
        confirmed: true,
        confirmed_at: browse.confirmed_at || null
      }
    : null;
  return {
    item_id: item.item_id || item.itemId || detail?.item_id || null,
    marketplace: item.marketplace || item.marketplaceId || null,
    title: item.title || detail?.title || '',
    mpn: item.mpn || detail?.mpn || '',
    brand: item.brand || detail?.brand || '',
    manufacturer: item.manufacturer || detail?.manufacturer || '',
    gtin: item.gtin || detail?.gtin || null,
    gtins: [...new Set([
      ...(Array.isArray(item.gtins) ? item.gtins : []),
      ...(Array.isArray(detail?.gtins) ? detail.gtins : [])
    ].filter(Boolean))].slice(0, 5),
    price: priceValue != null
      ? { value: Number(priceValue), currency: item.price?.currency || item.currency || detail?.currency || 'EUR' }
      : null,
    seller_name: item.seller_name || item.seller?.username || detail?.seller?.username || null,
    condition: item.condition || detail?.condition || null,
    affiliate_url: item.itemAffiliateWebUrl || item.affiliate_url || detail?.affiliate_url || '',
    shipping_options: shippingOptions,
    shipping_evidence: shippingEvidence,
    aspects,
    has_item_detail: Boolean(detail)
  };
}

/**
 * Delivery classification per audience. Evidence only: no destination means
 * unknown, never "probably fine".
 *
 * @param {Object} item
 * @returns {{destinations: string[], nl: string, de: string, audiences: string[], marketplace_audience: string}}
 */
export function classifyDelivery(item = {}, marketplace = null) {
  const snapshot = item.shipping_options || item.shippingOptions ? item : snapshotItem(item);
  const { destinations } = collectShippingDestinations(snapshot.shipping_options || []);
  const known = destinations.length > 0;
  const nl = destinations.includes('NL') ? 'CONFIRMED' : (known ? 'DOES_NOT_SHIP' : 'UNKNOWN');
  const de = destinations.includes('DE') ? 'CONFIRMED' : (known ? 'DOES_NOT_SHIP' : 'UNKNOWN');
  const audiences = [];
  if (nl === 'CONFIRMED') audiences.push('NL');
  if (de === 'CONFIRMED') audiences.push('DE');
  return {
    destinations,
    nl,
    de,
    audiences,
    marketplace_audience: marketplace === 'EBAY_DE' ? 'DE' : 'NL'
  };
}

/**
 * Builds one ledger record from a REVIEW verdict of the existing evaluator.
 *
 * @param {Object} input
 * @param {string} input.part_number
 * @param {string} input.marketplace
 * @param {Object} input.item raw Browse summary or enriched item
 * @param {Object} input.verdict evaluateOffer() result (decision REVIEW)
 * @param {string[]} [input.model_compatibility]
 * @param {string} [input.search_source] e.g. "STIHL MS 151|offset 200|MODEL_DEEP"
 * @param {string} [input.batch_id]
 * @param {string} [input.evidence_at] original evidence timestamp
 * @param {string} [input.reviewed_at]
 * @returns {Object}
 */
export function buildCandidateRecord(input = {}) {
  const item = input.item || {};
  const offer = input.verdict?.offer || {};
  const verdict = input.verdict || {};
  const marketplace = String(input.marketplace || offer.marketplace || offer.marketplaceId || item.marketplace || '');
  const partNumber = String(input.part_number || offer.part_number || '');
  const snapshot = snapshotItem({ ...item, marketplace });
  const listingId = String(snapshot.item_id || '');
  const evidenceAt = input.evidence_at || offer.checked_at || new Date().toISOString();
  const missing = [...new Set([
    ...(Array.isArray(verdict.evidence_gaps) ? verdict.evidence_gaps : []),
    ...(verdict.first_blocking_step ? [verdict.first_blocking_step] : [])
  ])];
  const present = [];
  if (/^\d{11}$/.test(partNumber)) present.push('CANONICAL_PART_NUMBER');
  if (offer.mpn) present.push('LISTING_MPN');
  if (String(offer.title || snapshot.title || '').replace(/\D/g, '').includes(partNumber)) present.push('TITLE_PART_NUMBER');
  if (offer.brand || snapshot.brand) present.push('BRAND');
  if (offer.gtin || snapshot.gtin) present.push('GTIN');
  if (offer.affiliate_url || snapshot.affiliate_url) present.push('AFFILIATE_URL');
  if (offer.shipping_status === SHIPPING_STATUS.CONFIRMED) present.push('SHIPPING_TO_NL');
  if (Array.isArray(input.model_compatibility) && input.model_compatibility.length > 0) present.push('MODEL_COMPATIBILITY_CONTEXT');
  const delivery = classifyDelivery(snapshot, marketplace);
  return {
    key: needsEvidenceKey(marketplace, listingId, partNumber),
    part_number: partNumber,
    marketplace,
    listing_id: listingId,
    asin: null,
    title: snapshot.title || offer.title || '',
    model_compatibility: Array.isArray(input.model_compatibility) ? input.model_compatibility.slice(0, 12) : [],
    evidence: {
      match_type: verdict.match_type || offer.match_type || null,
      mpn: offer.mpn || snapshot.mpn || null,
      brand: offer.brand || snapshot.brand || null,
      gtin: offer.gtin || snapshot.gtin || null,
      price: offer.item_price ?? snapshot.price?.value ?? null,
      currency: offer.currency || snapshot.price?.currency || null,
      shipping_status: offer.shipping_status || null,
      affiliate_url_present: Boolean(offer.affiliate_url || snapshot.affiliate_url)
    },
    evidence_present: present,
    evidence_missing: missing,
    blocking_reason: verdict.first_blocking_step || verdict.reason_codes?.[0] || null,
    reason_codes: Array.isArray(verdict.reason_codes) ? verdict.reason_codes.slice(0, 12) : [],
    delivery,
    raw_item: snapshot,
    search_source: input.search_source || null,
    batch_id: input.batch_id || null,
    original_evidence_at: evidenceAt,
    last_reviewed_at: input.reviewed_at || new Date().toISOString(),
    review_count: 1,
    recovery: {
      status: RECOVERY_STATUS.OPEN,
      attempts: 0,
      last_attempt_at: null,
      last_decision: 'REVIEW',
      recovered_at: null,
      store_key: null,
      note: null
    }
  };
}

/**
 * Adds or refreshes one candidate. Later evidence replaces earlier evidence,
 * but a RECOVERED candidate is never downgraded and a REJECTED one only reopens
 * when a new evaluation still only lacks evidence.
 *
 * @param {Object} doc
 * @param {Object} record
 * @returns {Object} the stored record
 */
export function upsertCandidate(doc, record) {
  if (!doc.items || typeof doc.items !== 'object') doc.items = {};
  if (!record || !record.key || !record.part_number || !record.listing_id) return null;
  const previous = doc.items[record.key];
  if (!previous) {
    doc.items[record.key] = record;
    return record;
  }
  const merged = {
    ...previous,
    ...record,
    original_evidence_at: previous.original_evidence_at || record.original_evidence_at,
    last_reviewed_at: record.last_reviewed_at || new Date().toISOString(),
    review_count: (previous.review_count || 1) + 1,
    recovery: { ...previous.recovery }
  };
  if (previous.recovery?.status === RECOVERY_STATUS.RECOVERED) {
    merged.recovery = { ...previous.recovery, last_decision: 'REVIEW' };
  } else if (previous.recovery?.status === RECOVERY_STATUS.REJECTED) {
    // A rejection is a fact about one listing. Seeing the same listing again
    // with the same missing evidence must not reopen it.
    merged.recovery = { ...previous.recovery, last_decision: 'REVIEW' };
  } else {
    merged.recovery = {
      ...previous.recovery,
      status: RECOVERY_STATUS.OPEN,
      last_decision: 'REVIEW',
      attempts: previous.recovery?.attempts || 0
    };
  }
  doc.items[record.key] = merged;
  return merged;
}

/**
 * @param {Object} doc
 * @param {{part_number: string, marketplace: string, item_id?: string}} target
 * @param {{store_key?: string, note?: string}} [info]
 * @returns {number} number of records marked recovered
 */
export function markRecovered(doc, target, info = {}) {
  let marked = 0;
  for (const record of Object.values(doc?.items || {})) {
    if (record.part_number !== target.part_number || record.marketplace !== target.marketplace) continue;
    if (record.recovery?.status === RECOVERY_STATUS.RECOVERED) continue;
    // A rejection is a fact about one listing, never about the part. Activating
    // a different listing of the same part must not reopen it.
    if (record.recovery?.status === RECOVERY_STATUS.REJECTED) continue;
    record.recovery = {
      ...record.recovery,
      status: RECOVERY_STATUS.RECOVERED,
      recovered_at: new Date().toISOString(),
      last_decision: 'ACCEPT',
      store_key: info.store_key || record.recovery?.store_key || null,
      note: info.note || 'ACTIVATED_BY_EXISTING_EVIDENCE'
    };
    marked += 1;
  }
  return marked;
}

/**
 * Marks one record after a re-evaluation that did not accept.
 *
 * @param {Object} doc
 * @param {string} key
 * @param {{decision: string, blocking_reason?: string|null, blocking_reasons?: string[], reason_codes?: string[], evidence_missing?: string[], evidence_present?: string[], note?: string|null}} result
 * @returns {Object|null}
 */
export function markReviewed(doc, key, result = {}) {
  const record = doc?.items?.[key];
  if (!record) return null;
  const provenWrong = (result.reason_codes || []).some(code => PROVEN_REJECT_CODES.has(code));
  record.recovery = {
    ...record.recovery,
    status: provenWrong ? RECOVERY_STATUS.REJECTED : record.recovery.status,
    attempts: (record.recovery?.attempts || 0) + 1,
    last_attempt_at: new Date().toISOString(),
    last_decision: result.decision || record.recovery?.last_decision || 'REVIEW',
    note: result.note || (provenWrong ? 'PROVEN_WRONG_MATCH' : null)
  };
  record.last_reviewed_at = new Date().toISOString();
  if (result.blocking_reason !== undefined) record.blocking_reason = result.blocking_reason;
  // Wave 8H: a candidate can lack more than one proof at once. The single
  // `blocking_reason` stays for older readers; `blocking_reasons` records every
  // missing condition so a later pass never treats a double gap as one gap.
  if (Array.isArray(result.blocking_reasons)) record.blocking_reasons = [...new Set(result.blocking_reasons)].slice(0, 8);
  if (Array.isArray(result.reason_codes)) record.reason_codes = result.reason_codes.slice(0, 12);
  if (Array.isArray(result.evidence_missing)) record.evidence_missing = result.evidence_missing;
  if (Array.isArray(result.evidence_present)) record.evidence_present = result.evidence_present;
  return record;
}

/**
 * Candidates that may still be recovered, newest evidence first.
 *
 * @param {Object} doc
 * @param {{limit?: number, includeStale?: boolean, marketplaces?: string[], maxAgeMs?: number, now?: number}} [options]
 * @returns {Array<Object>}
 */
export function openCandidates(doc, options = {}) {
  const now = options.now ?? Date.now();
  const maxAgeMs = options.maxAgeMs ?? EVIDENCE_MAX_AGE_MS;
  const includeStale = options.includeStale === true;
  const marketplaces = Array.isArray(options.marketplaces) && options.marketplaces.length
    ? new Set(options.marketplaces)
    : null;
  const rows = [];
  for (const record of Object.values(doc?.items || {})) {
    const status = record.recovery?.status;
    if (status === RECOVERY_STATUS.RECOVERED || status === RECOVERY_STATUS.REJECTED) continue;
    if (marketplaces && !marketplaces.has(record.marketplace)) continue;
    const at = Date.parse(record.last_reviewed_at || record.original_evidence_at || '');
    const stale = !Number.isFinite(at) || (now - at) > maxAgeMs;
    if (stale && !includeStale) continue;
    rows.push(record);
  }
  rows.sort((a, b) => String(b.original_evidence_at).localeCompare(String(a.original_evidence_at)));
  return Number.isFinite(options.limit) ? rows.slice(0, options.limit) : rows;
}
