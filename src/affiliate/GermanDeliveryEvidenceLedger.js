/**
 * src/affiliate/GermanDeliveryEvidenceLedger.js
 *
 * Wave 10T §5 — reuse every recorded German delivery proof from the existing
 * archive ledgers (postcode 10115 Berlin).
 *
 * The historical German check runs stored their observations under different
 * field names (`delivery_text`, `germany_delivery_text`, `deliverable`,
 * `deliverable_to_germany`, `delivery_postcode`, `delivery_location`,
 * `checked_at`) than the continuous archive checks (`deliveryBlock`, `glowLoc`,
 * `checked_at`). Some also used date formats other than ISO. This module reads
 * all of those shapes, keeps the original source and date, and only accepts a
 * proof when the observed postcode is 10115 Berlin, the page was live, the
 * observation is dated and no delivery refusal is present.
 *
 * It never invents a proof and never changes a refusal into a proof.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from './AffiliateStoragePaths.js';
import { parseDeliveryDate, MAX_DELIVERY_EVIDENCE_AGE_MS } from './AmazonLocalDeliveryPolicy.js';

const CLEAN = value => (typeof value === 'string' ? value.trim() : '');

const REFUSAL_TEXT_RE = /(?:kann\s+nicht\s+an|nicht\s+an\s+den\s+ausgew[äa]hlten\s+lieferort|nicht\s+an\s+ihre\s+ausgew[äa]hlte\s+lieferadresse|cannot\s+be\s+dispatched|cannot\s+be\s+shipped|can['’]t\s+be\s+shipped|kan\s+niet\s+worden\s+verzonden|leider\s+nicht\s+an|nicht\s+lieferbar|niet\s+leverbare?\s+aan|nicht\s+(?:nach|in)\s+(?:die\s+|den\s+)?deutschland|keine\s+lieferung[^.]{0,40}deutschland|does\s+not\s+ship\s+to\s+germany|niet\s+(?:naar|in)\s+duitsland)/i;

const DELIVERED_TEXT_RE = /(?:lieferung|versand|zustellung|geliefert)[^.]{0,80}(?:10115|berlin)|(?:10115|berlin)[^.]{0,80}(?:lieferung|versand|zustellung|geliefert)|lieferung\s+f[üu]r\s+\d+[,.]\d{2}\s*€|gratis\s+lieferung|kostenloser\s+versand|auf\s+lager|in\s+den\s+einkaufswagen|jetzt\s+kaufen/i;

/**
 * Normalise one ledger row into a proof candidate. Returns null when the row
 * carries no ASIN or no usable German 10115 observation.
 *
 * @param {Object} row
 * @param {Object} context
 * @returns {Object|null}
 */
export function normalizeGermanProofRow(row, context = {}) {
  if (!row || typeof row !== 'object') return null;
  const asin = CLEAN(row.asin || row.ASIN || row.product_asin).toUpperCase();
  if (!/^[A-Z0-9]{10}$/.test(asin)) return null;
  const postcode = CLEAN(String(row.delivery_postcode || row.postcode || row.zip_code || row.zip || row.deliveryPostcode || ''));
  const location = CLEAN(String(row.delivery_location || row.deliveryLocation || row.glowLoc || row.location || ''));
  const deliveryText = CLEAN(String(
    row.delivery_text
    || row.germany_delivery_text
    || row.deliveryBlock
    || row.delivery_evidence
    || row.shipping_evidence_description
    || (Array.isArray(row.delivery) ? row.delivery[0] : '')
    || ''
  ));
  const availabilityText = CLEAN(String(row.availability_text || row.shipping_evidence_de?.availability_text || ''));
  const combinedText = `${deliveryText} ${availabilityText}`.trim();
  const berlin = postcode === '10115'
    || /\b10115\b/.test(location)
    || /\b10115\b/.test(deliveryText)
    || /\b10115\b\s*(?:berlin)?/i.test(combinedText)
    || /(?:berlin\s+10115)/i.test(location);
  if (!berlin) return null;

  const httpStatus = Number(row.http_status ?? row.httpStatus ?? 200);
  if (Number.isFinite(httpStatus) && httpStatus !== 200) return null;
  if (row.isDead === true) return null;

  const refusalText = `${combinedText}`;
  if (REFUSAL_TEXT_RE.test(refusalText)) return null;
  if (row.signals && typeof row.signals === 'object') {
    const signals = row.signals;
    if (signals.blocked === true || signals.notAvailable === true || signals.captcha === true || signals.robot === true) return null;
  }

  const explicitDeliverable = row.deliverable === true
    || row.deliverable_to_germany === true
    || row.ships_to_de === true
    || String(row.shipping_status_de || '').toUpperCase() === 'SHIPS_TO_DE_CONFIRMED';
  const explicitNotDeliverable = row.deliverable === false || row.deliverable_to_germany === false || row.ships_to_de === false;
  if (explicitNotDeliverable) return null;
  const textProvesDelivery = DELIVERED_TEXT_RE.test(combinedText);
  if (!explicitDeliverable && !textProvesDelivery) return null;

  const rawDate = row.checked_at
    || row.delivery_checked_at
    || row.shipping_checked_at
    || row.last_shipping_verified_de
    || row.verified_at
    || row.observed_at
    || row.date
    || null;
  const atMs = parseDeliveryDate(rawDate);
  if (atMs === null) return null;

  const nowMs = Number(context.now) || Date.now();
  const fresh = (nowMs - atMs) <= MAX_DELIVERY_EVIDENCE_AGE_MS;
  return {
    asin,
    part_number: CLEAN(String(row.part_number || row.canonical_part_number || '')) || null,
    source_file: context.file || null,
    source_phase: context.phase || CLEAN(row.phase) || null,
    checked_at: new Date(atMs).toISOString(),
    checked_at_raw: rawDate,
    fresh,
    expired: !fresh,
    postcode: postcode || '10115',
    delivery_location: location || null,
    delivery_text: deliveryText ? deliveryText.slice(0, 500) : null,
    explicit_deliverable: explicitDeliverable,
    text_proves_delivery: textProvesDelivery,
    http_status: Number.isFinite(httpStatus) ? httpStatus : 200,
    url: CLEAN(row.url || row.product_url) || `https://www.amazon.de/dp/${asin}`,
    basis: 'ACTUAL_DELIVERY_EVIDENCE'
  };
}

/**
 * Files in data/affiliate that hold recorded German delivery observations.
 * The scan is content-agnostic: every JSON document with a `results` or `rows`
 * array is read; rows without a 10115 Berlin observation are ignored.
 *
 * @param {Object} [options]
 * @param {string} [options.root]
 * @param {Array<string>} [options.files]
 * @returns {{ byAsin: Map<string, Object>, entries: Array<Object>, files: Array<string>, rows_read: number, rejected: number }}
 */
export function loadGermanDeliveryEvidence(options = {}) {
  const root = options.root || projectRoot;
  const nowMs = Number(options.now) || Date.now();
  const dir = path.join(root, 'data', 'affiliate');
  // Content-agnostic scan of every historical JSON ledger in data/affiliate
  // (release documents, the live registry, the eBay store and the large
  // needs-evidence set are not delivery ledgers). Rows are accepted only by
  // normalizeGermanProofRow(), so unrelated files contribute nothing.
  const files = Array.isArray(options.files)
    ? options.files
    : (fs.existsSync(dir) ? fs.readdirSync(dir)
      .filter(name => /\.json$/.test(name))
      .filter(name => !/amazon_owner_release_|verified_amazon_registry|ebay_offers|needs_evidence/.test(name))
      .sort()
      : []);

  const byAsin = new Map();
  const entries = [];
  let rowsRead = 0;
  let rejected = 0;
  const filesRead = [];

  for (const name of files) {
    const file = path.isAbsolute(name) ? name : path.join(dir, name);
    let doc;
    try {
      doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    const rows = Array.isArray(doc)
      ? doc
      : (Array.isArray(doc?.results) ? doc.results : (Array.isArray(doc?.rows) ? doc.rows : []));
    if (rows.length === 0) continue;
    filesRead.push(path.relative(root, file));
    const phase = CLEAN(doc?.phase) || null;
    for (const row of rows) {
      // Some historical ledgers (de11_alternative_asins.json) store the
      // observed ASIN rows in a nested `candidates` array while the date and
      // part number live on the parent row.
      const items = (row && Array.isArray(row.candidates) && row.candidates.length > 0)
        ? row.candidates.map(candidate => ({
            ...candidate,
            part_number: candidate.part_number || row.part_number || null,
            checked_at: candidate.checked_at || row.checked_at || null,
            phase: candidate.phase || row.phase || null
          }))
        : [row];
      for (const item of items) {
        rowsRead += 1;
        const proof = normalizeGermanProofRow(item, { file: path.relative(root, file), phase, now: nowMs });
        if (!proof) { rejected += 1; continue; }
        entries.push(proof);
        const existing = byAsin.get(proof.asin);
        // Keep the freshest proof per ASIN; ties keep the explicit observation.
        if (!existing || String(proof.checked_at) > String(existing.checked_at)) {
          byAsin.set(proof.asin, proof);
        }
      }
    }
  }

  return { byAsin, entries, files: filesRead, rows_read: rowsRead, rejected };
}

/**
 * Attach a recorded, fresh German delivery proof to an amazon.de candidate
 * when the ledger holds one for the same ASIN. The part number in the proof
 * row (when present) must agree with the candidate. A conflicting part number
 * is never overwritten by the proof.
 *
 * @param {Object} candidate
 * @param {Object} germanEvidence result of loadGermanDeliveryEvidence()
 * @param {{ now?: number }} [options]
 * @returns {{ candidate: Object, attached: boolean, proof: Object|null }}
 */
export function applyGermanDeliveryProof(candidate = {}, germanEvidence, options = {}) {
  const marketplace = String(candidate.marketplace || '').trim().toLowerCase();
  if (marketplace !== 'amazon.de') return { candidate, attached: false, proof: null };
  if (candidate.ships_to_de === true && (candidate.last_shipping_verified_de || candidate.shipping_evidence_de)) {
    return { candidate, attached: false, proof: null, already_evidenced: true };
  }
  const asin = String(candidate.asin || '').trim().toUpperCase();
  const proof = germanEvidence?.byAsin?.get(asin) || null;
  if (!proof || proof.fresh !== true) return { candidate, attached: false, proof: null };
  const candidatePart = String(candidate.part_number || '').replace(/[^0-9]/g, '');
  const proofPart = String(proof.part_number || '').replace(/[^0-9]/g, '');
  if (proofPart && candidatePart && proofPart !== candidatePart) {
    return { candidate, attached: false, proof: null, part_conflict: true };
  }
  const evidence = {
    source: 'GERMAN_DELIVERY_EVIDENCE_LEDGER',
    source_file: proof.source_file,
    marketplace: 'amazon.de',
    asin,
    url: proof.url,
    delivery_postcode: proof.postcode,
    delivery_location: proof.delivery_location,
    delivery_text: proof.delivery_text,
    checked_at: proof.checked_at,
    confirmed: true,
    confirmed_at: proof.checked_at
  };
  const next = {
    ...candidate,
    ships_to_de: true,
    shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
    last_shipping_verified_de: proof.checked_at,
    shipping_evidence_de: evidence,
    shipping_evidence_description: candidate.shipping_evidence_description || proof.delivery_text || `Lieferung nach ${proof.postcode} Berlin beobachtet`,
    shipping_checked_at_de: proof.checked_at,
    delivery_evidence_date: proof.checked_at,
    german_delivery_recovery: {
      source: 'GERMAN_DELIVERY_EVIDENCE_LEDGER',
      source_file: proof.source_file,
      checked_at: proof.checked_at,
      postcode: proof.postcode
    }
  };
  return { candidate: next, attached: true, proof };
}
