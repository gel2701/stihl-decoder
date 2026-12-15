/**
 * src/affiliate/AmazonEvidenceRecovery.js
 *
 * Phase 117 — recover a missing evidence field from an existing, dated
 * observation of the same ASIN.
 *
 * The archive reader in `AmazonContinuousSources.js` keeps the first capture of
 * a candidate. When that capture lacked a field (a brand mention, a delivery
 * destination, a title with the exact part number), a later or more complete
 * capture of the same ASIN may still hold it. This module only reuses recorded
 * archive facts:
 *
 *   - every recovered field keeps its archive file and observation date,
 *   - an undated observation is never used,
 *   - a title is never recovered when any capture of the same ASIN names a
 *     different part number (that is a contradiction, not evidence),
 *   - a seller name never becomes a brand, and an aftermarket brand never
 *     becomes OEM (the brand derivation of the source layer decides that),
 *   - nothing is fetched and nothing is invented.
 *
 * `evaluateAmazonCandidate()` still decides every status. This module only
 * supplies a better-documented candidate.
 */

import fs from 'node:fs';
import path from 'node:path';

import { deriveBrandEvidence, deliveryFromCheck, gtinEvidenceFromCheck } from './AmazonContinuousSources.js';
import { titleMentionsPart } from './AmazonMatchingPolicy.js';
import { projectRoot } from './AffiliateStoragePaths.js';

const clean = input => (typeof input === 'string' ? input.trim() : '');

/** @param {string} text @returns {Array<string>} canonical 11-digit part numbers */
export function partNumbersInText(text) {
  const found = new Set();
  for (const match of String(text || '').matchAll(/\b(\d{4})[\s.-]?(\d{3})[\s.-]?(\d{4})\b/g)) {
    found.add(`${match[1]}${match[2]}${match[3]}`);
  }
  return [...found];
}

/** @param {string} phase @param {string} marketplace @returns {string} */
export function archiveFileFor(phase, marketplace) {
  return `output/${phase}/product_checks_amazon_${marketplace === 'amazon.nl' ? 'nl' : 'de'}.json`;
}

/**
 * Read every product check of every archive phase once.
 *
 * @param {Object} [options]
 * @param {string} [options.root]
 * @param {number} [options.now]
 * @returns {{ byAsin: Map<string, Array<Object>>, conflictingPartsByAsin: Map<string, Set<string>>, phases: Array<string>, observations_read: number }}
 */
export function buildObservationIndex(options = {}) {
  const root = options.root || projectRoot;
  const phases = fs.readdirSync(path.join(root, 'output'))
    .filter(name => /^phase\d/.test(name))
    .filter(name => fs.existsSync(path.join(root, 'output', name, 'product_checks_amazon_nl.json'))
      || fs.existsSync(path.join(root, 'output', name, 'product_checks_amazon_de.json')))
    .sort();
  const byAsin = new Map();
  const conflictingPartsByAsin = new Map();
  let observationsRead = 0;
  for (const phase of phases) {
    for (const marketplace of ['amazon.nl', 'amazon.de']) {
      const file = path.join(root, archiveFileFor(phase, marketplace));
      if (!fs.existsSync(file)) continue;
      let doc;
      try {
        doc = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch {
        continue;
      }
      const checks = Array.isArray(doc) ? doc : Object.values(doc || {});
      for (const check of checks) {
        const asin = clean(check?.asin).toUpperCase();
        if (!/^[A-Z0-9]{10}$/.test(asin)) continue;
        observationsRead += 1;
        const list = byAsin.get(asin) || [];
        list.push({ phase, marketplace, check });
        byAsin.set(asin, list);
        const named = partNumbersInText(`${check.title || ''} ${check.pageTitle || ''}`);
        if (named.length > 0) {
          const known = conflictingPartsByAsin.get(asin) || new Set();
          for (const part of named) known.add(part);
          conflictingPartsByAsin.set(asin, known);
        }
      }
    }
  }
  return { byAsin, conflictingPartsByAsin, phases, observations_read: observationsRead };
}

/**
 * Score one observation as a supplier of recovered fields for one part.
 * Dated beats undated, a part number in the title beats none, a brand mention
 * beats none, and a usable delivery fact beats none.
 */
function scoreObservation(entry, part, marketplace, nowMs) {
  const check = entry.check;
  const title = String(check.title || check.pageTitle || '');
  const partInTitle = titleMentionsPart(title, part);
  const brand = deriveBrandEvidence(check);
  const delivery = deliveryFromCheck(entry.marketplace, check, { now: nowMs });
  const deliveryUsable = entry.marketplace === marketplace && delivery.status === 'SHIPS';
  const dated = Number.isFinite(Date.parse(clean(check.checked_at)));
  let score = 0;
  if (dated) score += 100;
  if (partInTitle) score += 1000;
  if (brand.brand) score += 100;
  if (deliveryUsable) score += 50;
  const age = dated ? nowMs - Date.parse(check.checked_at) : Number.MAX_SAFE_INTEGER;
  return { score, freshness: -age, partInTitle, brand, delivery, deliveryUsable, dated };
}

/**
 * Recover the missing fields of one candidate from dated observations of the
 * same ASIN.
 *
 * @param {Object} candidate
 * @param {Object} index result of buildObservationIndex()
 * @param {Object} [options]
 * @param {number} [options.now]
 * @returns {{ recovered: Object, provenance: Array<Object>, observation: Object|null, part_conflict: boolean }}
 */
export function recoverCandidateEvidence(candidate = {}, index, options = {}) {
  const nowMs = Number(options.now) || Date.now();
  const list = index?.byAsin?.get(String(candidate.asin || '').toUpperCase()) || [];
  if (list.length === 0) return { recovered: {}, provenance: [], observation: null, part_conflict: false };
  let best = null;
  for (const entry of list) {
    const scored = scoreObservation(entry, candidate.part_number, candidate.marketplace, nowMs);
    if (!scored.dated) continue;
    if (!best || scored.score > best.scored.score
      || (scored.score === best.scored.score && scored.freshness > best.scored.freshness)) {
      best = { entry, scored };
    }
  }
  if (!best) return { recovered: {}, provenance: [], observation: null, part_conflict: false };
  const { entry, scored } = best;
  const check = entry.check;
  const title = clean(check.title || check.pageTitle);
  const namedParts = index.conflictingPartsByAsin?.get(String(candidate.asin).toUpperCase()) || new Set();
  const partConflict = namedParts.size > 0 && [...namedParts].some(part => part !== candidate.part_number);
  const recovered = {};
  const provenance = [];

  if (scored.partInTitle && !partConflict && title && title !== clean(candidate.product_title)) {
    recovered.product_title = title.slice(0, 300);
    provenance.push({
      field: 'product_title',
      source: 'ARCHIVE_ASIN_OBSERVATION',
      archive: archiveFileFor(entry.phase, entry.marketplace),
      checked_at: check.checked_at,
      reason: 'SAME_ASIN_TITLE_NAMES_EXACT_PART_NUMBER'
    });
  }
  if (!clean(candidate.brand) && scored.brand.brand) {
    recovered.brand = scored.brand.brand;
    recovered.brand_source = scored.brand.source;
    recovered.brand_evidence_status = scored.brand.status;
    recovered.brand_evidence_confidence = scored.brand.confidence || null;
    recovered.brand_evidence_snippet = scored.brand.snippet || null;
    provenance.push({
      field: 'brand',
      source: scored.brand.source,
      archive: archiveFileFor(entry.phase, entry.marketplace),
      checked_at: check.checked_at,
      value: scored.brand.brand,
      snippet: scored.brand.snippet || null
    });
  }
  if (scored.deliveryUsable) {
    const delivery = scored.delivery;
    const changes = [];
    const recordedLocation = clean(check.glowLoc || check.deliveryLocation || check.delivery_location);
    const recordedDescription = delivery.evidence
      || clean(candidate.delivery_evidence)
      || clean(candidate.shipping_evidence_description)
      // A recorded delivery location is a fact of the capture, not an invented
      // delivery promise. The wording stays neutral.
      || (recordedLocation ? `Waargenomen bezorglocatie: ${recordedLocation}` : null);
    if (delivery.ships_to_nl === true && candidate.ships_to_nl !== true) {
      const description = recordedDescription;
      recovered.ships_to_nl = true;
      recovered.delivery_status = 'SHIPS';
      recovered.delivery_destination_context = delivery.destination_context || null;
      recovered.delivery_evidence = description;
      recovered.delivery_evidence_date = delivery.evidence_date || check.checked_at || null;
      recovered.delivery_reason = null;
      // The registry requires a checkable shipping source, a description and a
      // check date before a German offer may register as NL-confirmed.
      recovered.shipping_evidence_description = candidate.shipping_evidence_description || description;
      recovered.shipping_checked_at = candidate.shipping_checked_at || delivery.evidence_date || check.checked_at || null;
      recovered.shipping_evidence_url = candidate.shipping_evidence_url
        || `https://www.${entry.marketplace}/dp/${candidate.asin}`;
      changes.push('ships_to_nl');
    }
    if (delivery.ships_to_de === true && candidate.ships_to_de !== true) {
      recovered.ships_to_de = true;
      recovered.last_shipping_verified_de = check.last_shipping_verified_de || check.checked_at || null;
      changes.push('ships_to_de');
    }
    // A candidate that already carries ships_to_nl from the archive reader may
    // still lack the three fields the registry needs for a German offer. They
    // come from this same observation, never from a guess.
    const effectiveNl = recovered.ships_to_nl === true || candidate.ships_to_nl === true;
    if (effectiveNl && recordedDescription) {
      if (!clean(candidate.shipping_evidence_description) && !recovered.shipping_evidence_description) {
        recovered.shipping_evidence_description = recordedDescription;
        changes.push('shipping_evidence_description');
      }
      if (!clean(candidate.shipping_evidence_url) && !recovered.shipping_evidence_url) {
        recovered.shipping_evidence_url = `https://www.${entry.marketplace}/dp/${candidate.asin}`;
        changes.push('shipping_evidence_url');
      }
      if (!clean(candidate.shipping_checked_at) && !recovered.shipping_checked_at) {
        recovered.shipping_checked_at = delivery.evidence_date || check.checked_at || null;
        changes.push('shipping_checked_at');
      }
    }
    if (changes.length > 0) {
      provenance.push({
        field: changes.join(','),
        source: 'ARCHIVE_PRODUCT_PAGE_DELIVERY_CHECK',
        archive: archiveFileFor(entry.phase, entry.marketplace),
        checked_at: delivery.evidence_date || check.checked_at,
        destination_context: delivery.destination_context || null,
        delivery_text: delivery.evidence || null
      });
    }
  }
  if (!clean(candidate.ean_gtin)) {
    const gtin = gtinEvidenceFromCheck(check);
    if (gtin?.gtin) {
      recovered.ean_gtin = gtin.gtin;
      recovered.gtin_source = gtin.source;
      provenance.push({
        field: 'ean_gtin',
        source: gtin.source,
        archive: archiveFileFor(entry.phase, entry.marketplace),
        checked_at: check.checked_at,
        value: gtin.gtin
      });
    }
  }
  if (scored.partInTitle && !partConflict && Number.isFinite(Date.parse(clean(check.checked_at)))) {
    recovered.checked_at = check.checked_at;
    recovered.listing_observed_at = check.checked_at;
    recovered.archive_phase = entry.phase;
    recovered.archive_path = archiveFileFor(entry.phase, entry.marketplace);
  }
  return {
    recovered,
    provenance,
    observation: { phase: entry.phase, marketplace: entry.marketplace, checked_at: check.checked_at || null },
    part_conflict: partConflict
  };
}

/**
 * Enrich one candidate and keep the provenance. An unknown stays absent.
 *
 * @param {Object} candidate
 * @param {Object} index
 * @param {Object} [options]
 * @returns {{ candidate: Object, recovery: Object }}
 */
export function enrichCandidate(candidate = {}, index, options = {}) {
  const recovery = recoverCandidateEvidence(candidate, index, options);
  const enriched = { ...candidate, ...recovery.recovered };
  if (recovery.provenance.length > 0) {
    enriched.evidence_recovery = { recovered_from: recovery.observation, fields: recovery.provenance };
  }
  return { candidate: enriched, recovery };
}
