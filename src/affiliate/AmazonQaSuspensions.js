/**
 * src/affiliate/AmazonQaSuspensions.js
 *
 * Wave 10U §6 — explicit, per-offer QA suspensions for concrete proven errors
 * in the Wave 10T runtime overlay. This is deliberately a small denylist keyed
 * on (part_number, marketplace, asin): it never suspends a part or a whole
 * batch, never rewrites the committed registry and never strengthens the
 * generic matching policy. The overlay stores themselves are left untouched;
 * suspended offers are withheld when the runtime and monitor read them.
 */

import fs from 'node:fs';
import path from 'node:path';

import { PartNormalizer } from '../parts/PartNormalizer.js';
import { projectRoot } from './AffiliateStoragePaths.js';

export function getQaSuspensionsPath(env = process.env) {
  const override = typeof env.AMAZON_QA_SUSPENSIONS_PATH === 'string'
    ? env.AMAZON_QA_SUSPENSIONS_PATH.trim()
    : '';
  if (override) return path.resolve(override);
  return path.join(projectRoot, 'data', 'affiliate', 'amazon_qa_suspended_offers.json');
}

function offerKey(partNumber, marketplace, asin) {
  const part = PartNormalizer.normalizePartNumber(partNumber);
  const market = String(marketplace || '').trim().toLowerCase();
  const cleanAsin = String(asin || '').trim().toUpperCase();
  if (!part || !/^[0-9]{11}$/.test(part)) return null;
  if (market !== 'amazon.nl' && market !== 'amazon.de') return null;
  if (!/^[A-Z0-9]{10}$/.test(cleanAsin)) return null;
  return `${part}|${market}|${cleanAsin}`;
}

let cache = { path: null, mtimeMs: null, size: null, entries: new Map() };

/**
 * Reads the QA suspension denylist. Returns a Map keyed by
 * `part|marketplace|asin`, value is the suspension record.
 *
 * @param {Object} [options]
 * @param {string} [options.env]
 * @param {string} [options.suspensionsPath]
 * @returns {Map<string, Object>}
 */
export function loadQaSuspensions(options = {}) {
  const env = options.env || process.env;
  const filePath = path.resolve(options.suspensionsPath || getQaSuspensionsPath(env));
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return new Map();
  }
  if (cache.path === filePath && cache.mtimeMs === stat.mtimeMs && cache.size === stat.size) {
    return cache.entries;
  }
  const entries = new Map();
  try {
    const doc = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    for (const row of Array.isArray(doc?.suspended_offers) ? doc.suspended_offers : []) {
      const key = offerKey(row?.part_number, row?.marketplace, row?.asin);
      if (key) entries.set(key, row);
    }
  } catch {
    return new Map();
  }
  cache = { path: filePath, mtimeMs: stat.mtimeMs, size: stat.size, entries };
  return entries;
}

/**
 * @param {Object} offer
 * @param {Object} [options] { env, suspensionsPath, suspensions }
 * @returns {Object|null} suspension record when this exact offer is withheld
 */
export function findQaSuspension(offer, options = {}) {
  const key = offerKey(offer?.part_number, offer?.marketplace, offer?.asin);
  if (!key) return null;
  const entries = options.suspensions instanceof Map
    ? options.suspensions
    : loadQaSuspensions(options);
  return entries.get(key) || null;
}

export function isQaSuspendedOffer(offer, options = {}) {
  return Boolean(findQaSuspension(offer, options));
}
