/**
 * src/affiliate/GermanRepositoryEvidence.js
 *
 * Phase DE-4B — repository evidence fallback for the German market.
 *
 * The German shipping evidence gathered by DE-2B lives in the committed offer
 * store (`data/affiliate/ebay_offers.json`). On a host whose persistent store
 * never received that evidence, the German pages served only unconfirmed search
 * links even though 2.031 verified German offers exist.
 *
 * This module exposes that verified evidence as a read-only fallback:
 *   - only records that pass the German evidence contract are used,
 *   - the evidence must still be fresh (30-day window, `isDeEvidenceFresh`),
 *   - only the German fact is added; Dutch facts are never inferred or changed,
 *   - nothing is written to disk, so no production record is replaced.
 *
 * Kill switch: DE_REPOSITORY_EVIDENCE_FALLBACK=false.
 */

import fs from 'fs';
import path from 'path';

import { getEbayOfferStorePath, projectRoot } from './AffiliateStoragePaths.js';
import { isDeEvidenceFresh } from './DeMarketActivation.js';
import { streamEbayOfferSlices } from './EbayOfferJsonStream.js';

export const REPOSITORY_EVIDENCE_PATH = path.join(projectRoot, 'data', 'affiliate', 'ebay_offers.json');
const DE_MARKETPLACE = 'EBAY_DE';

/**
 * Adding an offer that is absent from the store is only meaningful for a real
 * production store. A small store (a test fixture, a fresh deployment) is left
 * exactly as it is, so counts there stay deterministic.
 */
export const MIN_STORE_OFFERS_FOR_ADDITIONS = 1000;

/**
 * @param {Object} [env]
 * @returns {number}
 */
export function minStoreOffersForAdditions(env = process.env) {
  const raw = Number(env.DE_REPOSITORY_EVIDENCE_MIN_STORE_OFFERS);
  return Number.isFinite(raw) && raw >= 0 ? raw : MIN_STORE_OFFERS_FOR_ADDITIONS;
}

const snapshotCache = new Map();

/**
 * @param {Object} [env]
 * @returns {boolean}
 */
export function isRepositoryEvidenceFallbackEnabled(env = process.env) {
  return String(env.DE_REPOSITORY_EVIDENCE_FALLBACK || '').trim().toLowerCase() !== 'false';
}

/**
 * True when the active store is not the committed repository store, i.e. the
 * server is reading a persistent/runtime store that may lack German evidence.
 *
 * @param {string} [storePath]
 * @param {Object} [env]
 * @param {(p: string) => boolean} [exists]
 * @returns {boolean}
 */
export function isRuntimeStore(storePath = getEbayOfferStorePath(), env = process.env, exists = fs.existsSync) {
  if (!isRepositoryEvidenceFallbackEnabled(env)) return false;
  if (!exists(storePath)) return false;
  if (!exists(REPOSITORY_EVIDENCE_PATH)) return false;
  return path.resolve(storePath) !== path.resolve(REPOSITORY_EVIDENCE_PATH);
}

/**
 * The German fact of a stored record is only trustworthy when every part of the
 * evidence chain is present and fresh.
 *
 * @param {Object} offer
 * @param {number} [now]
 * @returns {boolean}
 */
export function hasValidGermanEvidence(offer, now = Date.now()) {
  if (!offer || typeof offer !== 'object') return false;
  if (String(offer.marketplace || offer.marketplace_id || '').toUpperCase() !== DE_MARKETPLACE) return false;
  if (offer.ships_to_de !== true) return false;
  if (offer.decision && offer.decision !== 'ACCEPT') return false;
  if (offer.status && offer.status !== 'ACTIVE') return false;
  if (String(offer.shipping_status_de || '') !== 'SHIPS_TO_DE_CONFIRMED') return false;

  const evidence = offer.shipping_evidence_de;
  if (!evidence || typeof evidence !== 'object' || evidence.confirmed !== true) return false;
  if (!isDeEvidenceFresh(evidence, now)) return false;

  // The recorded timestamp must agree with the evidence itself; a record whose
  // two timestamps disagree is not usable as proof.
  const verified = Date.parse(offer.last_shipping_verified_de || '');
  const confirmed = Date.parse(evidence.confirmed_at || '');
  if (!Number.isFinite(verified) || !Number.isFinite(confirmed)) return false;
  return Math.abs(verified - confirmed) <= 60 * 1000;
}

/**
 * Loads and validates the committed German evidence once per file revision.
 *
 * @param {{ filePath?: string, now?: number }} [options]
 * @returns {{ byItem: Map<string, Object>, byPart: Map<string, Array<Object>>, total: number, rejected: number }}
 */
export function loadGermanEvidenceSnapshot(options = {}) {
  const filePath = options.filePath || REPOSITORY_EVIDENCE_PATH;
  const now = options.now ?? Date.now();

  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return { byItem: new Map(), byPart: new Map(), total: 0, rejected: 0 };
  }

  const cacheKey = `${filePath}:${stat.size}:${stat.mtimeMs}`;
  const cached = snapshotCache.get(cacheKey);
  if (cached) return cached;

  const byItem = new Map();
  const byPart = new Map();
  let rejected = 0;
  const acceptOffer = (offer) => {
    if (!hasValidGermanEvidence(offer, now)) {
      if (offer && String(offer.marketplace || offer.marketplace_id || '').toUpperCase() === DE_MARKETPLACE) rejected += 1;
      return;
    }
    const itemId = String(offer.item_id || '');
    const part = String(offer.part_number || '').trim();
    if (!itemId || !part) return;

    const record = {
      ...offer,
      // Marks the read-only source so a stored record and a fallback record can
      // always be told apart in a page, a report or a log line.
      de_activation: {
        ...(offer.de_activation && typeof offer.de_activation === 'object' ? offer.de_activation : {}),
        evidence_source: 'REPOSITORY_EVIDENCE_FALLBACK'
      }
    };

    byItem.set(itemId, record);
    if (!byPart.has(part)) byPart.set(part, []);
    byPart.get(part).push(record);
  };

  try {
    if (Array.isArray(options.records)) {
      // Phase 133: callers that already parsed the store (the German pilot
      // coverage counter) reuse those records instead of streaming the 46 MB
      // file a second time. The validation rules are identical.
      for (const offer of options.records) acceptOffer(offer);
    } else {
      // Phase 131A: stream the 44 MB store instead of parsing the full document.
      // Non-German records are skipped without JSON.parse; only valid German
      // evidence (a small subset) is retained in the snapshot.
      streamEbayOfferSlices(filePath, (rawSlice) => {
        if (!rawSlice.includes('EBAY_DE')) return;
        acceptOffer(JSON.parse(rawSlice));
      });
    }
  } catch {
    return { byItem: new Map(), byPart: new Map(), total: 0, rejected: 0 };
  }

  const snapshot = { byItem, byPart, total: byItem.size, rejected };
  if (!Array.isArray(options.records)) snapshotCache.set(cacheKey, snapshot);
  return snapshot;
}

/**
 * True when the record already carries a stored, valid German confirmation.
 *
 * @param {Object} offer
 * @param {number} [now]
 * @returns {boolean}
 */
export function isStoredGermanConfirmed(offer, now = Date.now()) {
  return hasValidGermanEvidence(offer, now);
}

/**
 * Adds the repository's German fact to a stored record in memory. Nothing on
 * the record except the German evidence fields is touched.
 *
 * @param {Object} offer
 * @param {Object} source
 * @returns {Object}
 */
export function withGermanEvidenceFrom(offer, source) {
  return {
    ...offer,
    ships_to_de: true,
    shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
    shipping_evidence_de: source.shipping_evidence_de,
    last_shipping_verified_de: source.last_shipping_verified_de,
    de_activation: source.de_activation
  };
}

/**
 * Applies the fallback to a map of `partNumber -> offers` (the shape consumed by
 * EbayAffiliateProvider).
 *
 * @param {Map<string, Array<Object>>} map
 * @param {{ storePath?: string, now?: number, env?: Object, exists?: Function }} [options]
 * @returns {{ map: Map<string, Array<Object>>, confirmed: number, added: number }}
 */
export function mergeGermanEvidenceIntoOfferMap(map, options = {}) {
  if (!(map instanceof Map)) return { map, confirmed: 0, added: 0 };
  const storePath = options.storePath || getEbayOfferStorePath(options.env || process.env);
  if (!isRuntimeStore(storePath, options.env || process.env, options.exists || fs.existsSync)) {
    return { map, confirmed: 0, added: 0 };
  }

  const now = options.now ?? Date.now();
  const env = options.env || process.env;

  // Phase 131A: the lazy eBay map defers the repository snapshot until a part
  // is actually requested; the overlay itself is still read-only and applies
  // the exact same validation/merge functions per part.
  if (typeof map.configureGermanEvidenceOverlay === 'function') {
    const storeOffers = Number.isFinite(map.offerCount)
      ? map.offerCount
      : map.size;
    const minStoreOffers = minStoreOffersForAdditions(env);
    map.configureGermanEvidenceOverlay(() => {
      const snapshot = loadGermanEvidenceSnapshot({ now });
      return {
        snapshot,
        now,
        mayAdd: storeOffers >= minStoreOffers,
        minStoreOffers,
        validate: hasValidGermanEvidence,
        withGerman: withGermanEvidenceFrom
      };
    });
    return { map, confirmed: 0, added: 0, lazy: true };
  }

  const snapshot = loadGermanEvidenceSnapshot({ now });
  if (snapshot.total === 0) return { map, confirmed: 0, added: 0 };

  const storeOffers = [...map.values()].reduce((sum, entries) => sum + (Array.isArray(entries) ? entries.length : 1), 0);
  const mayAdd = storeOffers >= minStoreOffersForAdditions(env);

  let confirmed = 0;
  let added = 0;

  for (const [part, entries] of map) {
    const list = Array.isArray(entries) ? entries : [entries].filter(Boolean);
    const next = [];
    const present = new Set();

    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue;
      const itemId = String(entry.item_id || '');
      if (itemId) present.add(itemId);

      if (isStoredGermanConfirmed(entry, now)) {
        next.push(entry);
        confirmed += 1;
        continue;
      }

      const source = itemId ? snapshot.byItem.get(itemId) : null;
      if (source && String(source.part_number || '').trim() === String(part).trim()) {
        next.push(withGermanEvidenceFrom(entry, source));
        confirmed += 1;
      } else {
        next.push(entry);
      }
    }

    // A part whose stored offers never received the German evidence still gets
    // the verified German offers, so a direct buy link stays available. Only a
    // real production store is extended; a small store is left untouched.
    for (const source of (mayAdd ? (snapshot.byPart.get(String(part).trim()) || []) : [])) {
      if (present.has(String(source.item_id || ''))) continue;
      next.push(source);
      confirmed += 1;
      added += 1;
    }

    if (next.length > 0) map.set(part, next);
  }

  return { map, confirmed, added };
}

/**
 * Applies the fallback to a flat offer list (used by the coverage numbers).
 *
 * @param {Array<Object>} offers
 * @param {{ storePath?: string, now?: number, env?: Object, exists?: Function }} [options]
 * @returns {{ offers: Array<Object>, confirmed: number, added: number }}
 */
export function mergeGermanEvidenceIntoOffers(offers, options = {}) {
  const list = Array.isArray(offers) ? offers : [];
  if (list.length === 0) return { offers: list, confirmed: 0, added: 0 };

  const storePath = options.storePath || getEbayOfferStorePath(options.env || process.env);
  if (!isRuntimeStore(storePath, options.env || process.env, options.exists || fs.existsSync)) {
    return { offers: list, confirmed: 0, added: 0 };
  }

  const now = options.now ?? Date.now();
  const snapshot = options.snapshot || loadGermanEvidenceSnapshot({ now });
  if (snapshot.total === 0) return { offers: list, confirmed: 0, added: 0 };

  const present = new Set();
  const counted = new Set();
  let confirmed = 0;
  const next = [];

  for (const offer of list) {
    if (!offer || typeof offer !== 'object') continue;
    const itemId = String(offer.item_id || '');
    if (itemId) present.add(itemId);

    if (isStoredGermanConfirmed(offer, now)) {
      next.push(offer);
      // The same listing can be stored once per part number. A buy link is
      // counted once per listing, so the coverage number stays the number of
      // distinct confirmed German offers.
      if (!itemId || !counted.has(itemId)) {
        if (itemId) counted.add(itemId);
        confirmed += 1;
      }
      continue;
    }

    const source = itemId ? snapshot.byItem.get(itemId) : null;
    if (source
      && !counted.has(itemId)
      && String(source.part_number || '') === String(offer.part_number || '')) {
      counted.add(itemId);
      next.push(withGermanEvidenceFrom(offer, source));
      confirmed += 1;
    } else {
      next.push(offer);
    }
  }

  let added = 0;
  const mayAdd = list.length >= minStoreOffersForAdditions(options.env || process.env);
  for (const source of (mayAdd ? snapshot.byItem.values() : [])) {
    if (present.has(String(source.item_id || ''))) continue;
    next.push(source);
    confirmed += 1;
    added += 1;
  }

  return { offers: next, confirmed, added };
}

/**
 * Test helper.
 */
export function resetGermanEvidenceSnapshotCache() {
  snapshotCache.clear();
}
