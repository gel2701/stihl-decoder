/**
 * src/affiliate/AmazonActiveOfferSet.js
 *
 * Phase 114 — one shared source of truth for the Amazon offers that are ACTIVE
 * in production.
 *
 * Two stores exist and both are real:
 *   1. the committed `verified_amazon_registry.json` (the audited baseline),
 *   2. the persistent `amazon_active_overlay.json` (offers the continuous
 *      engine proved ACTIVE at runtime).
 *
 * The public coverage endpoints used to read only the baseline, so runtime
 * activations were missing from the reported numbers. This module merges both
 * stores once, deduplicates on `(part_number, marketplace, asin)`, and re-checks
 * every overlay record before it can count as ACTIVE.
 *
 * It never writes a store and never activates anything.
 */

import fs from 'node:fs';
import path from 'node:path';

import { PartNormalizer } from '../parts/PartNormalizer.js';
import { TwoGateVerifier } from './TwoGateVerifier.js';
import { shouldSuspendOverlayOffer } from './AmazonOverlayEvidencePolicy.js';
import { findQaSuspension } from './AmazonQaSuspensions.js';
import {
  getAffiliateDataDir,
  getAmazonActiveOverlayPath,
  projectRoot
} from './AffiliateStoragePaths.js';

const clean = input => (typeof input === 'string' ? input.trim() : '');

/** @param {Object} offer @returns {string|null} */
export function activeOfferKey(offer) {
  const part = PartNormalizer.normalizePartNumber(offer?.part_number);
  const marketplace = clean(offer?.marketplace).toLowerCase();
  const asin = clean(offer?.asin).toUpperCase();
  if (!part || !/^[0-9]{11}$/.test(part)) return null;
  if (marketplace !== 'amazon.nl' && marketplace !== 'amazon.de') return null;
  if (!/^[A-Z0-9]{10}$/.test(asin)) return null;
  return `${part}|${marketplace}|${asin}`;
}

/** The registry file the runtime reads: the persistent copy wins. */
export function resolveAmazonRegistryPath(env = process.env) {
  const persistent = path.join(getAffiliateDataDir(env), 'verified_amazon_registry.json');
  if (fs.existsSync(persistent)) return persistent;
  return path.join(projectRoot, 'data', 'affiliate', 'verified_amazon_registry.json');
}

function readJson(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Merge the committed registry with the runtime overlay.
 *
 * @param {Object} [options]
 * @param {string} [options.registryPath]
 * @param {string} [options.overlayPath]
 * @param {Object} [options.env]
 * @returns {{
 *   available: boolean,
 *   registry_path: string|null,
 *   overlay_path: string|null,
 *   baseline_offers: Array<Object>,
 *   overlay_records: number,
 *   overlay_accepted: number,
 *   overlay_rejected: number,
 *   overlay_rejected_reasons: Array<Object>,
 *   duplicate_keys: number,
 *   merged_offers: Array<Object>
 * }}
 */
export function collectAmazonActiveOfferSet(options = {}) {
  const env = options.env || process.env;
  const registryPath = options.registryPath || resolveAmazonRegistryPath(env);
  const overlayPath = options.overlayPath || getAmazonActiveOverlayPath(env);

  const registryDoc = readJson(registryPath);
  if (!registryDoc || !Array.isArray(registryDoc.offers)) {
    return {
      available: false,
      registry_path: registryPath,
      overlay_path: overlayPath,
      baseline_offers: [],
      overlay_records: 0,
      overlay_accepted: 0,
      overlay_rejected: 0,
      overlay_rejected_reasons: [],
      duplicate_keys: 0,
      merged_offers: []
    };
  }

  const baseline = registryDoc.offers.filter(offer => offer && typeof offer === 'object');
  const merged = new Map();
  const baselineActiveKeys = new Set();
  for (const offer of baseline) {
    const key = activeOfferKey(offer);
    if (key) {
      merged.set(key, offer);
      if (offer.status === 'ACTIVE') baselineActiveKeys.add(key);
    }
  }

  const overlayDoc = readJson(overlayPath);
  const overlayRows = Array.isArray(overlayDoc?.offers) ? overlayDoc.offers : [];
  const acceptedOffers = [];
  let accepted = 0;
  let rejected = 0;
  let duplicates = 0;
  const rejectedReasons = [];

  for (const row of overlayRows) {
    const key = activeOfferKey(row);
    if (!key) {
      rejected += 1;
      rejectedReasons.push({ key: null, reason: 'INVALID_KEY' });
      continue;
    }
    if (clean(row.status).toUpperCase() !== 'ACTIVE') {
      rejected += 1;
      rejectedReasons.push({ key, reason: 'NOT_ACTIVE' });
      continue;
    }
    // Wave 10U §6 — individual QA suspension for a concrete proven error in
    // this exact Wave 10T offer. Only this (part, marketplace, ASIN) is
    // withheld; the rest of the overlay and the committed registry stay intact.
    const qaSuspension = findQaSuspension(row, {
      env: options.env,
      suspensionsPath: options.suspensionsPath,
      suspensions: options.suspensions
    });
    if (qaSuspension) {
      rejected += 1;
      rejectedReasons.push({ key, reason: `QA_SUSPENDED:${qaSuspension.reason || 'CONCRETE_ERROR'}` });
      continue;
    }
    // Wave 10C §6 — an overlay offer whose recorded evidence does not meet the
    // current rule set is withheld from the ACTIVE set when the operator turns
    // enforcement on. The candidate stays in the registry; the page falls back
    // to its search link. Enforcement is off by default.
    const evidenceReview = shouldSuspendOverlayOffer(row, env);
    if (evidenceReview.suspend) {
      rejected += 1;
      rejectedReasons.push({ key, reason: `EVIDENCE_SUSPENDED:${evidenceReview.reason}` });
      continue;
    }
    if (baselineActiveKeys.has(key)) {
      // The same offer is already ACTIVE in the baseline: count it once.
      duplicates += 1;
      continue;
    }
    const existing = merged.get(key);
    if (existing && existing.status === 'ACTIVE') {
      duplicates += 1;
      continue;
    }
    const gate = TwoGateVerifier.verifyOffer({ ...row, status: 'ACTIVE' });
    if (!gate.passed) {
      rejected += 1;
      rejectedReasons.push({ key, reason: (gate.errors || ['TWO_GATE_FAILED']).slice(0, 3).join('; ') });
      continue;
    }
    merged.set(key, row);
    acceptedOffers.push(row);
    accepted += 1;
  }

  return {
    available: true,
    registry_path: registryPath,
    overlay_path: overlayPath,
    baseline_offers: baseline,
    overlay_records: overlayRows.length,
    overlay_accepted: accepted,
    overlay_offers: acceptedOffers,
    overlay_rejected: rejected,
    overlay_rejected_reasons: rejectedReasons.slice(0, 50),
    duplicate_keys: duplicates,
    merged_offers: [...merged.values()]
  };
}

/**
 * Count the ACTIVE records per marketplace in a merged offer list. Used by the
 * growth report so the numbers cannot drift from the coverage endpoints.
 *
 * @param {Array<Object>} offers
 * @param {string} [marketCode] 'NL', 'DE' or 'ALL'
 * @returns {{ active: number, unique_parts: number, marketplaces: Object<string, number> }}
 */
export function countActiveAmazonOffers(offers, marketCode = 'ALL') {
  const market = String(marketCode || 'ALL').toUpperCase();
  const marketplaces = { 'amazon.nl': 0, 'amazon.de': 0 };
  const parts = new Set();
  let active = 0;
  for (const offer of Array.isArray(offers) ? offers : []) {
    if (clean(offer?.status).toUpperCase() !== 'ACTIVE') continue;
    const marketplace = clean(offer.marketplace).toLowerCase();
    if (market === 'NL' && marketplace !== 'amazon.nl') continue;
    if (market === 'DE' && marketplace !== 'amazon.de') continue;
    active += 1;
    if (marketplaces[marketplace] !== undefined) marketplaces[marketplace] += 1;
    const part = PartNormalizer.normalizePartNumber(offer.part_number);
    if (part) parts.add(part);
  }
  return { active, unique_parts: parts.size, marketplaces };
}
