/**
 * src/components/de/dePartIndexation.js
 *
 * Wave 8M (§3) — Single qualification gate for German individual part pages
 * (`/de/ersatzteil/<part_number>/`), shared by both `SitemapGenerator.js` and
 * `GermanPages.js` so `/de/sitemap.xml` and `<meta name="robots">` never drift.
 *
 * Reuses the vetted Dutch indexation allowlist (`isPartIndexable`) and adds
 * strict German quality checks:
 *  1. Exact OEM part number present in the canonical parts catalog.
 *  2. Proven fitment on at least one published German machine model.
 *  3. Valid German technical display name (not bare part number).
 *  4. Confirmed German direct buy offer (`ships_to_de === true`) in the
 *     adjudicated Amazon/eBay stores so visitors actually have a buy path.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { isPartIndexable, getAllIndexablePartsList } from '../../seo/PartIndexationRegistry.js';
import { PartCatalogResolver } from '../../parts/PartCatalogResolver.js';
import { PartNameNormalizer } from '../../parts/PartNameNormalizer.js';
import { getSafeModelSlug } from '../../publicationRules.js';
import { isDePublishedModel } from '../../i18n/dePublication.js';
import { getAffiliateDataDir, getEbayOfferStorePath } from '../../affiliate/AffiliateStoragePaths.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..', '..');

let cachedStoreSignature = null;
let cachedDeDirectPartSet = new Set();

function readJsonSafe(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function resolveStoreSignature(paths) {
  return paths.map((p) => {
    try {
      const st = fs.statSync(p);
      return `${p}:${st.size}:${Math.trunc(st.mtimeMs)}`;
    } catch {
      return `${p}:missing`;
    }
  }).join('|');
}

/**
 * Loads the set of normalized OEM part numbers with at least one confirmed
 * German direct offer (`ships_to_de === true`) from the active affiliate stores.
 * Uses file mtime/size memoization so sitemap generation stays fast while tests
 * or runtime updates see changes immediately.
 *
 * @returns {Set<string>}
 */
export function getConfirmedDeDirectPartNumbers() {
  const ebayPath = getEbayOfferStorePath();
  const amazonPath = path.join(getAffiliateDataDir(), 'verified_amazon_registry.json');
  const repoAmazonFallback = path.join(ROOT_DIR, 'data', 'affiliate', 'verified_amazon_registry.json');
  const repoEbayFallback = path.join(ROOT_DIR, 'data', 'affiliate', 'ebay_offers.json');
  const paths = [...new Set([ebayPath, repoEbayFallback, amazonPath, repoAmazonFallback])];
  const sig = resolveStoreSignature(paths);
  if (cachedStoreSignature === sig && cachedDeDirectPartSet.size > 0) {
    return cachedDeDirectPartSet;
  }

  const deParts = new Set();
  for (const candidateEbay of [...new Set([ebayPath, repoEbayFallback])]) {
    const ebayDoc = readJsonSafe(candidateEbay);
    const offers = Array.isArray(ebayDoc?.offers) ? ebayDoc.offers : [];
    for (const offer of offers) {
      if (!offer || offer.is_direct === false || offer.ships_to_de !== true) continue;
      if (offer.status && offer.status !== 'ACTIVE') continue;
      const pn = String(offer.part_number || '').replace(/[^0-9A-Za-z]/g, '');
      if (pn) deParts.add(pn);
    }
  }

  for (const candidateAmz of [...new Set([amazonPath, repoAmazonFallback])]) {
    const amazonDoc = readJsonSafe(candidateAmz);
    const amazonOffers = Array.isArray(amazonDoc?.offers) ? amazonDoc.offers : [];
    for (const offer of amazonOffers) {
      if (!offer || offer.status !== 'ACTIVE' || offer.ships_to_de !== true) continue;
      const pn = String(offer.part_number || '').replace(/[^0-9A-Za-z]/g, '');
      if (pn) deParts.add(pn);
    }
  }

  cachedStoreSignature = sig;
  cachedDeDirectPartSet = deParts;
  return deParts;
}

export function buildPublishedDeModelKeySet(database = {}) {
  const keys = new Set();
  const models = Array.isArray(database?.models) ? database.models : [];
  for (const model of models) {
    if (!isDePublishedModel(model)) continue;
    for (const raw of [getSafeModelSlug(model), model.slug, model.model_id, model.model_name]) {
      const k = String(raw || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
      if (k) keys.add(k);
    }
  }
  return keys;
}

export function hasPublishedDeCompatibleModel(resolvedPart, publishedModelKeys) {
  const compat = Array.isArray(resolvedPart?.compatible_models) ? resolvedPart.compatible_models : [];
  for (const entry of compat) {
    for (const raw of [entry?.slug, entry?.model_slug, entry?.model_id, entry?.model_name]) {
      const k = String(raw || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
      if (k && publishedModelKeys.has(k)) return true;
    }
  }
  return false;
}

export function hasValidGermanTechnicalPartName(resolvedPart, normalizedPartNumber) {
  const candidate = resolvedPart?.part_name_de
    || PartNameNormalizer.normalizeGermanDisplayName(
      resolvedPart?.part_name_raw || resolvedPart?.part_name || resolvedPart?.part_name_normalized || '',
      resolvedPart?.part_number || normalizedPartNumber
    );
  const clean = String(candidate || '').trim();
  if (!clean || clean.length < 3) return false;
  const digitsOnly = clean.replace(/[^0-9]/g, '');
  if (digitsOnly && digitsOnly === String(normalizedPartNumber || '').replace(/[^0-9]/g, '')) {
    return false;
  }
  return true;
}

/**
 * Determines whether `/de/ersatzteil/<partNumber>/` meets all quality &
 * commercial gates for German Google indexation.
 *
 * @param {string} rawPartNumber
 * @param {Object} [database]
 * @param {{ deDirectParts?: Set<string>, publishedModelKeys?: Set<string> }} [context]
 * @returns {boolean}
 */
export function isDePartQualifiedForIndexation(rawPartNumber, database = {}, context = {}) {
  const normalized = String(rawPartNumber || '').replace(/[^0-9A-Za-z]/g, '');
  if (!normalized || !isPartIndexable(normalized)) return false;

  const deDirectParts = context.deDirectParts || getConfirmedDeDirectPartNumbers();
  if (!deDirectParts.has(normalized)) return false;

  const resolved = PartCatalogResolver.resolvePartNumber(normalized, database);
  if (!resolved) return false;

  if (!hasValidGermanTechnicalPartName(resolved, normalized)) return false;

  const publishedModelKeys = context.publishedModelKeys || buildPublishedDeModelKeySet(database);
  return hasPublishedDeCompatibleModel(resolved, publishedModelKeys);
}

/**
 * Returns the deduplicated, sorted list of normalized part numbers whose
 * `/de/ersatzteil/<pn>/` page qualifies for `/de/sitemap.xml`.
 *
 * @param {Object} [database]
 * @returns {string[]}
 */
export function getDeIndexablePartNumbers(database = {}) {
  const allowlist = getAllIndexablePartsList();
  if (!allowlist.length) return [];

  const deDirectParts = getConfirmedDeDirectPartNumbers();
  const publishedModelKeys = buildPublishedDeModelKeySet(database);
  if (publishedModelKeys.size === 0 || deDirectParts.size === 0) return [];

  const seen = new Set();
  const qualified = [];
  for (const entry of allowlist) {
    const pn = String(entry?.part_number || '').replace(/[^0-9A-Za-z]/g, '');
    if (!pn || seen.has(pn)) continue;
    seen.add(pn);
    if (isDePartQualifiedForIndexation(pn, database, { deDirectParts, publishedModelKeys })) {
      qualified.push(pn);
    }
  }
  return qualified;
}
