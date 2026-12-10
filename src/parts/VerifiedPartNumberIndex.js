/**
 * Verified Part Number Index
 *
 * Read-only index of STIHL part numbers that carry a verified ACTIVE offer and
 * therefore already have a real public buy route of their own, independent of any
 * model page. Group A/B parts (mowing heads, accessories, parts without a public
 * model record or without fitment rows) were only reachable by typing the exact
 * URL; this index gives them the documented part-number navigation
 * (/onderdeelnummer/ -> /onderdeelnummer/stihl-<serie>/ -> part page).
 *
 * Only data that the existing registries already audited is used:
 *  - the part must exist in the canonical catalog (data/parts_catalog.json);
 *  - the part must carry an ACTIVE verified Amazon offer and/or an ACTIVE eBay
 *    offer according to the existing offer registries.
 *
 * Nothing is derived from a slug, no model compatibility is invented and no
 * marketplace request is made. The index is intentionally a navigation index:
 * the part pages themselves stay `noindex, follow` unless the SEO part registry
 * already made them indexable.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { VerifiedOfferRegistry } from '../affiliate/VerifiedOfferRegistry.js';
import { getEbayOfferStorePath } from '../affiliate/AffiliateStoragePaths.js';
import { loadEbayStoreSummary } from '../affiliate/EbayOfferStore.js';
import { normalizePartNumber } from '../seo/KeywordIntelligence.js';
import { PartNormalizer } from './PartNormalizer.js';
import { PartNameNormalizer } from './PartNameNormalizer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

let cachedIndex = null;
let cachedEbayStorePath = null;
let cachedEbayStoreMtimeMs = null;

function readMtimeMs(filePath) {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return null;
  }
}

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relativePath), 'utf8'));
}

function buildIndex() {
  const activationEnabled = process.env.AMAZON_DIRECT_ASIN_ENABLED !== 'false';
  const amazonRegistry = new VerifiedOfferRegistry({ productionActivationAllowed: activationEnabled });
  amazonRegistry.importRegistry(readJson('data/affiliate/verified_amazon_registry.json'));

  const ebayStorePath = getEbayOfferStorePath();
  const ebayActive = fs.existsSync(ebayStorePath)
    ? loadEbayStoreSummary(ebayStorePath, { includeRows: false }).activeParts
    : new Set(
      (readJson('data/affiliate/ebay_offers.json').offers || [])
        .filter(o => o.status === 'ACTIVE')
        .map(o => normalizePartNumber(o.part_number))
        .filter(Boolean)
    );

  const parts = new Map();
  const series = new Map();
  for (const part of readJson('data/parts_catalog.json').parts) {
    const partNumber = normalizePartNumber(part.part_number);
    if (!partNumber) continue;
    const amazonActive = amazonRegistry.getActiveOffers(partNumber).length > 0;
    const ebayIsActive = ebayActive.has(partNumber);
    if (!amazonActive && !ebayIsActive) continue;

    const entry = {
      part_number: partNumber,
      part_number_display: part.part_number_display || PartNormalizer.formatPartNumber(part.part_number) || partNumber,
      part_name: part.part_name_normalized || PartNameNormalizer.normalizeDisplayName(part.part_name, partNumber) || part.part_name || '',
      part_name_raw: part.part_name || '',
      series_code: partNumber.slice(0, 4),
      amazon_active: amazonActive,
      ebay_active: ebayIsActive
    };
    parts.set(partNumber, entry);
    if (!series.has(entry.series_code)) series.set(entry.series_code, []);
    series.get(entry.series_code).push(entry);
  }

  const bySeries = new Map();
  for (const [code, entries] of series.entries()) {
    entries.sort((a, b) => a.part_number.localeCompare(b.part_number));
    bySeries.set(code, entries);
  }

  return { parts, bySeries };
}

function ensureIndex() {
  const storePath = getEbayOfferStorePath();
  const mtimeMs = readMtimeMs(storePath);
  if (cachedIndex === null || cachedEbayStorePath !== storePath || cachedEbayStoreMtimeMs !== mtimeMs) {
    cachedIndex = buildIndex();
    cachedEbayStorePath = storePath;
    cachedEbayStoreMtimeMs = mtimeMs;
  }
  return cachedIndex;
}

/**
 * All part numbers in the canonical catalog with at least one verified
 * ACTIVE offer (Amazon and/or eBay).
 * @returns {Map<string, Object>}
 */
export function getVerifiedIndexedParts() {
  return ensureIndex().parts;
}

/**
 * Verified ACTIVE part numbers per 4-digit series code.
 * @returns {Map<string, Array<Object>>}
 */
export function getVerifiedPartsBySeries() {
  return ensureIndex().bySeries;
}

/**
 * Sorted series codes that have at least one verified ACTIVE part.
 * @returns {string[]}
 */
export function getVerifiedIndexSeriesCodes() {
  return Array.from(ensureIndex().bySeries.keys()).sort();
}

/**
 * @param {string} seriesCode
 * @returns {boolean}
 */
export function hasVerifiedIndexSeries(seriesCode) {
  if (!seriesCode) return false;
  return ensureIndex().bySeries.has(String(seriesCode));
}

/**
 * @param {string} seriesCode
 * @returns {Array<Object>}
 */
export function getVerifiedIndexPartsForSeries(seriesCode) {
  if (!seriesCode) return [];
  return ensureIndex().bySeries.get(String(seriesCode)) || [];
}

/**
 * @param {string} partNumber
 * @returns {Object|null}
 */
export function getVerifiedIndexedPart(partNumber) {
  const key = normalizePartNumber(partNumber);
  if (!key) return null;
  return ensureIndex().parts.get(key) || null;
}

/**
 * Test helper: drops the lazy cache so a run can re-read the data files.
 */
export function resetVerifiedPartNumberIndexCache() {
  cachedIndex = null;
  cachedEbayStorePath = null;
  cachedEbayStoreMtimeMs = null;
}
