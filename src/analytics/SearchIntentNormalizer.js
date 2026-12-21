/**
 * src/analytics/SearchIntentNormalizer.js
 *
 * Phase 120 — safe, minimal first-party telemetry for on-site searches.
 * It stores no raw free-text query. Only canonical part numbers, canonical
 * STIHL model families, recognised part-type categories, result counts and a
 * short non-reversible hash for unmatched text are returned.
 */

import crypto from 'node:crypto';
import { PartNormalizer } from '../parts/PartNormalizer.js';
import { detectPartTypes } from '../seo/PartTypeLexicon.js';

const clean = value => (typeof value === 'string' ? value.trim() : '');
const hashText = text => crypto.createHash('sha256').update(String(text)).digest('hex').slice(0, 10);

function canonicalPart(value) {
  const normalized = PartNormalizer.normalizePartNumber(value);
  return /^[0-9]{11}$/.test(normalized) ? normalized : null;
}

function detectModelFamily(query) {
  const value = clean(query);
  if (!value) return null;
  const forward = /\b(msa|ms|br|bga|bge|fs|fsa|fse|bg|sh|hs|hsa|hse|ht|hl|hla|km|sp|sr|bt|ts|tsa|re|se|rb|fr)\s*-?\s*(\d{2,4})\b/i.exec(value);
  if (forward) return `${forward[1].toUpperCase()} ${forward[2]}`;
  const glued = /\b(msa|ms|br|bga|bge|fs|fsa|fse|bg|sh|hs|hsa|hse|ht|hl|hla|km|sp|sr|bt|ts|tsa)(\d{2,4})\b/i.exec(value);
  if (glued) return `${glued[1].toUpperCase()} ${glued[2]}`;
  const reversed = /\b(\d{2,4})\s*-?\s*([a-z]{0,3})\s+(msa|ms|br|bga|bge|fs|fsa|fse|bg|sh|hs|hsa|hse|ht|hl|hla|km|sp|sr|bt|ts|tsa|re|se|rb|fr)\b/i.exec(value);
  if (reversed) return `${reversed[3].toUpperCase()} ${reversed[1]}`;
  return null;
}

/**
 * @param {Object} input
 * @param {string} input.query raw query (used only transiently, never returned)
 * @param {Array<Object>} [input.results] search results (for matched parts and direct-buy status)
 * @param {number} [input.totalMatches]
 * @param {boolean} [input.isExactPartLookup]
 * @param {Object} [input.resolvedPart]
 * @returns {Object|null} whitelisted metadata fields only
 */
export function normalizeSearchIntentTelemetry({
  query,
  results = [],
  totalMatches,
  isExactPartLookup = false,
  resolvedPart = null
} = {}) {
  const raw = clean(query);
  if (!raw) return null;
  const resultList = Array.isArray(results) ? results : [];
  const canonicalResults = [];
  const seenParts = new Set();
  for (const result of resultList) {
    const part = canonicalPart(result?.part_number || result?.partNumber);
    if (!part || seenParts.has(part)) continue;
    seenParts.add(part);
    canonicalResults.push(part);
    if (canonicalResults.length >= 3) break;
  }
  const count = Number.isFinite(Number(totalMatches)) ? Math.max(0, Number(totalMatches)) : resultList.length;
  const hasOfferData = resultList.some(result => result && (Object.prototype.hasOwnProperty.call(result, 'purchase_offer') || Object.prototype.hasOwnProperty.call(result, 'purchase_offers')));
  const directAvailable = count === 0
    ? false
    : (hasOfferData ? resultList.some(result => result?.purchase_offer?.is_direct === true) : null);

  const normalizedPart = canonicalPart(raw);
  const resolvedCanonical = canonicalPart(resolvedPart?.part_number);
  if (isExactPartLookup || normalizedPart) {
    const part = resolvedCanonical || normalizedPart || canonicalResults[0] || null;
    if (part) {
      return {
        query_type: 'part_number',
        search_query_normalized: `PART:${part}`,
        part_number: part,
        matched_model: null,
        matched_part_numbers: [part],
        result_count: count,
        direct_buy_available: directAvailable
      };
    }
  }

  const model = detectModelFamily(raw);
  const types = detectPartTypes(raw);
  const typeCode = types[0] || null;
  const partNumbers = canonicalResults.length > 0 ? canonicalResults : (resolvedCanonical ? [resolvedCanonical] : []);
  let queryType = 'text_search';
  let normalized = `TEXT_SHA256:${hashText(raw.toLowerCase())}`;

  if (model && typeCode) {
    queryType = 'model_part';
    normalized = `MODEL:${model}|TYPE:${typeCode}`;
  } else if (model) {
    queryType = 'model';
    normalized = `MODEL:${model}`;
  } else if (typeCode) {
    queryType = 'part_type';
    normalized = `TYPE:${typeCode}|TEXT_SHA256:${hashText(raw.toLowerCase())}`;
  } else {
    const series = /\b(\d{4})(?:\s*\/\s*\d{2}|[\s-]\d{2,3})?\b/.exec(raw);
    if (series) {
      queryType = 'series_prefix';
      normalized = `SERIES:${series[1]}`;
    }
  }

  return {
    query_type: queryType,
    search_query_normalized: normalized,
    part_number: null,
    matched_model: model,
    matched_part_numbers: partNumbers,
    result_count: count,
    direct_buy_available: directAvailable
  };
}
