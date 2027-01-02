/**
 * src/affiliate/BolOfferStore.js
 *
 * Persistent store for Bol.com affiliate offers (ACTIVE, NEEDS_EVIDENCE, REJECTED).
 * Deduplicates by (part_number, bol_product_id) and tracks EAN/GTIN deduplication.
 * Preserves existing ACTIVE offers during add-only/update merges.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PartNormalizer } from '../parts/PartNormalizer.js';
import { getBolOfferStorePath } from './AffiliateStoragePaths.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_BOL_OFFER_STORE_PATH = path.resolve(__dirname, '..', '..', 'data', 'affiliate', 'bol_offers.json');

export function createEmptyBolOfferStore() {
  return {
    schema_version: 'bol-offers-v1',
    site_id: '1573864',
    tracking_format: 'TXL',
    updated_at: null,
    offers: []
  };
}

const bolOfferStoreCache = new Map();

export function invalidateBolOfferStoreCache() {
  bolOfferStoreCache.clear();
}

function getBolFileSignature(filePath) {
  if (!filePath) return 'none';
  try {
    const st = fs.statSync(filePath);
    return `${st.mtimeMs}:${st.size}:${st.ino || 0}`;
  } catch {
    return 'missing';
  }
}

// A seed must name the exact stale check on the same offer. Never replace
// a later decision or resolve a separate compatibility gap by shipping proof.
function replacesStaleShippingCheck(existing, seed) {
  return seed.supersedes_stale_check_at === existing.checked_at
    && Date.parse(seed.last_shipping_verified_nl) > Date.parse(existing.checked_at)
    && existing.status === 'NEEDS_EVIDENCE'
    && existing.product_match_status === 'VERIFIED'
    && existing.shipping_evidence_stale === true
    && existing.missing_evidence?.length === 1
    && existing.missing_evidence[0] === `STALE_BOL_DELIVERY_PROMISE_DATE:${existing.delivery_promise_date}`
    && !existing.rejection_reasons?.length
    && seed.status === 'ACTIVE'
    && seed.product_match_status === 'VERIFIED'
    && seed.availability_status === 'AVAILABLE'
    && seed.shipping_evidence_stale === false
    && seed.ships_to_nl === true;
}

export function loadBolOfferStore(storePath = getBolOfferStorePath()) {
  let effectivePath = storePath;
  const hasExplicitOverride = Boolean(
    (typeof process.env.AFFILIATE_DATA_DIR === 'string' && process.env.AFFILIATE_DATA_DIR.trim())
    || (typeof process.env.BOL_OFFER_STORE_PATH === 'string' && process.env.BOL_OFFER_STORE_PATH.trim())
  );
  if (!hasExplicitOverride && (!effectivePath || !fs.existsSync(effectivePath)) && storePath === getBolOfferStorePath() && fs.existsSync(REPO_BOL_OFFER_STORE_PATH)) {
    effectivePath = REPO_BOL_OFFER_STORE_PATH;
  }
  const shouldMergeSeed = Boolean(
    !hasExplicitOverride
    && storePath === getBolOfferStorePath()
    && effectivePath !== REPO_BOL_OFFER_STORE_PATH
    && fs.existsSync(REPO_BOL_OFFER_STORE_PATH)
  );
  const cacheKey = `${effectivePath || ''}||${shouldMergeSeed ? REPO_BOL_OFFER_STORE_PATH : ''}`;
  const sig = `${getBolFileSignature(effectivePath)}||${shouldMergeSeed ? getBolFileSignature(REPO_BOL_OFFER_STORE_PATH) : 'noseed'}`;
  const cached = bolOfferStoreCache.get(cacheKey);
  if (cached && cached.sig === sig) {
    return cached.store;
  }

  let store = createEmptyBolOfferStore();
  if (effectivePath && fs.existsSync(effectivePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(effectivePath, 'utf8'));
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.offers)) {
        store = {
          ...createEmptyBolOfferStore(),
          ...parsed,
          offers: parsed.offers.filter(Boolean)
        };
      }
    } catch {
      store = createEmptyBolOfferStore();
    }
  }

  // On Render persistent disk, if bol_offers.json already exists from an earlier
  // deploy/run, add new offers and apply only the explicit migrations below.
  if (shouldMergeSeed) {
    try {
      const repoParsed = JSON.parse(fs.readFileSync(REPO_BOL_OFFER_STORE_PATH, 'utf8'));
      if (repoParsed && Array.isArray(repoParsed.offers)) {
        const existingIndexByKey = new Map();
        for (let i = 0; i < store.offers.length; i += 1) {
          if (store.offers[i]) existingIndexByKey.set(bolOfferKey(store.offers[i]), i);
        }
        for (const seedOffer of repoParsed.offers) {
          if (!seedOffer) continue;
          const key = bolOfferKey(seedOffer);
          if (!existingIndexByKey.has(key)) {
            existingIndexByKey.set(key, store.offers.length);
            store.offers.push(seedOffer);
          } else {
            const existingIdx = existingIndexByKey.get(key);
            const existing = store.offers[existingIdx];
            if (
              (existing?.status === 'REJECTED'
                && existing?.rejection_reason === 'BOL_NL_NOT_ORDERABLE'
                && seedOffer.status === 'UNAVAILABLE')
              || (existing?.status === 'ACTIVE'
                && seedOffer.status === 'NEEDS_EVIDENCE'
                && seedOffer.shipping_evidence_stale === true)
              || (existing?.status === 'NEEDS_EVIDENCE'
                && seedOffer.status === 'REJECTED')
              || replacesStaleShippingCheck(existing, seedOffer)
            ) {
              store.offers[existingIdx] = seedOffer;
            }
          }
        }
      }
    } catch {
      // Keep existing persistent store untouched if repo seed cannot be read
    }
  }
  bolOfferStoreCache.set(cacheKey, { sig, store });
  return store;
}

export function bolOfferKey(offer = {}) {
  const part = PartNormalizer.normalizePartNumber(offer.part_number) || String(offer.part_number || '').trim() || 'MODEL_COMPAT';
  const bolId = String(offer.bol_product_id || '').trim();
  return `${part}::${bolId}`;
}

/**
 * Merges incoming verified/evaluated Bol candidates into the store with
 * deduplication on (part_number, bol_product_id) and EAN/GTIN per part.
 * Existing ACTIVE offers are preserved unless explicitly superseded by a newer
 * verified record for the exact same key.
 */
export function mergeBolOffersIntoStore(baseStore, incomingOffers = [], nowIso = new Date().toISOString()) {
  const store = baseStore && typeof baseStore === 'object'
    ? { ...createEmptyBolOfferStore(), ...baseStore, offers: [...(baseStore.offers || [])] }
    : createEmptyBolOfferStore();

  const indexByKey = new Map();
  const eanByPart = new Map();

  for (let i = 0; i < store.offers.length; i += 1) {
    const row = store.offers[i];
    if (!row) continue;
    const key = bolOfferKey(row);
    indexByKey.set(key, i);
    if (row.gtin && row.part_number) {
      const part = PartNormalizer.normalizePartNumber(row.part_number) || row.part_number;
      if (!eanByPart.has(part)) eanByPart.set(part, new Set());
      eanByPart.get(part).add(String(row.gtin));
    }
  }

  let added = 0;
  let updated = 0;
  let deduplicated = 0;

  for (const incoming of (Array.isArray(incomingOffers) ? incomingOffers : [])) {
    if (!incoming || typeof incoming !== 'object') continue;
    const part = PartNormalizer.normalizePartNumber(incoming.part_number) || incoming.part_number || (incoming.match_basis === 'EXPLICIT_MODEL_COMPATIBILITY' ? 'MODEL_COMPAT' : '');
    const bolId = String(incoming.bol_product_id || '').trim();
    if (!part || !bolId) continue;

    const key = `${part}::${bolId}`;
    if (indexByKey.has(key)) {
      const idx = indexByKey.get(key);
      const existing = store.offers[idx];
      // Never downgrade an existing valid ACTIVE offer to NEEDS_EVIDENCE,
      // unless its shipping evidence was explicitly flagged as stale/expired.
      if (existing.status === 'ACTIVE' && incoming.status === 'NEEDS_EVIDENCE' && incoming.shipping_evidence_stale !== true) {
        deduplicated += 1;
        continue;
      }
      store.offers[idx] = { ...existing, ...incoming };
      updated += 1;
      continue;
    }

    if (incoming.gtin) {
      const gtinSet = eanByPart.get(part) || new Set();
      if (gtinSet.has(String(incoming.gtin))) {
        // Same part + same EAN already represented by another Bol product ID:
        // keep existing ACTIVE if present, otherwise skip duplicate EAN.
        const hasActiveSameEan = store.offers.some(
          o => (PartNormalizer.normalizePartNumber(o.part_number) || o.part_number) === part
            && String(o.gtin || '') === String(incoming.gtin)
            && o.status === 'ACTIVE'
        );
        if (hasActiveSameEan) {
          deduplicated += 1;
          continue;
        }
      }
      gtinSet.add(String(incoming.gtin));
      eanByPart.set(part, gtinSet);
    }

    indexByKey.set(key, store.offers.length);
    store.offers.push(incoming);
    added += 1;
  }

  store.updated_at = nowIso;
  return { store, added, updated, deduplicated };
}

export function saveBolOfferStore(store, storePath = getBolOfferStorePath()) {
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  fs.writeFileSync(storePath, `${JSON.stringify(store, null, 2)}\n`, 'utf8');
  invalidateBolOfferStoreCache();
  return storePath;
}
