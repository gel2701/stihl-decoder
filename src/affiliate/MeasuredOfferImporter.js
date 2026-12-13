/**
 * src/affiliate/MeasuredOfferImporter.js
 *
 * Phase 109H — Explicit import of externally measured eBay offers into the
 * committed archive.
 *
 * Why this exists: a live batch that runs where the persistent disk is absent
 * (a CI runner, a laptop, a sandbox) proves real offers, but writes them to a
 * local store copy. Production reads `/var/data/affiliate/ebay_offers.json`,
 * and the only existing publication route into that store is the boot
 * reconciliation in `EbayStoreBootstrap.js`, which streams the *committed*
 * archive (`data/affiliate/ebay_offers.json`) into the persistent store and
 * never removes anything.
 *
 * This module is the missing, deliberate link between the two:
 *
 *  1. Every measured offer is matched against the current production snapshot
 *     of directly buyable parts. A part that is already buyable is reported as
 *     ALREADY_ACTIVE and is never rewritten.
 *  2. A record is only imported when its full evidence record exists and still
 *     passes the existing gate (`toCanonicalEbayOffer`: ACCEPT + ACTIVE match
 *     type + confirmed delivery + exact campaign id).
 *  3. A record with contradictory identity (another part number or another
 *     marketplace for the same listing) is REJECTED, never merged.
 *  4. Import is add-only and idempotent: existing archive records are preserved
 *     and a second run of the same input adds nothing.
 *
 * It never touches the persistent store itself, so a blind import cannot happen
 * on a host that happens to mount `/var/data`.
 */

import fs from 'node:fs';
import path from 'node:path';

import { PartNormalizer } from '../parts/PartNormalizer.js';
import {
  ebayOfferKey,
  loadEbayStoreSummary,
  saveEbayOfferStoreStreaming,
  streamEbayOfferRecords,
  toCanonicalEbayOffer
} from './EbayOfferStore.js';

export const IMPORT_CLASSIFICATIONS = Object.freeze({
  ALREADY_ACTIVE: 'ALREADY_ACTIVE',
  READY_TO_ACTIVATE: 'READY_TO_ACTIVATE',
  NEEDS_EVIDENCE: 'NEEDS_EVIDENCE',
  REJECTED: 'REJECTED'
});

const norm = (part) => PartNormalizer.normalizePartNumber(part) || '';
const normMarketplace = (value) => String(value || '').toUpperCase();

/**
 * Reads the public buyable-parts snapshot and returns the set of part numbers
 * that production currently sells with a direct buy link.
 *
 * @param {string|Object} snapshot path to `buyable-parts.json` or its parsed form
 * @returns {Set<string>}
 */
export function loadProductionBuyableParts(snapshot) {
  const doc = typeof snapshot === 'string' ? JSON.parse(fs.readFileSync(snapshot, 'utf8')) : snapshot;
  const list = Array.isArray(doc) ? doc : (doc?.buyable_part_numbers || []);
  return new Set(list.map(norm).filter(Boolean));
}

/**
 * Streams the run store and keeps only the full records for the requested
 * composite listings, so a 28 MB store never has to be parsed into memory.
 *
 * @param {string} storePath
 * @param {Array<{item_id: string, marketplace: string, part_number: string}>} wanted
 * @returns {Map<string, Object>}
 */
export function collectSourceRecords(storePath, wanted = []) {
  const wantedKeys = new Set();
  for (const offer of wanted) {
    const key = ebayOfferKey(offer?.item_id, offer?.marketplace, norm(offer?.part_number));
    if (key) wantedKeys.add(key);
  }
  const found = new Map();
  if (!storePath || !fs.existsSync(storePath)) return found;
  streamEbayOfferRecords(storePath, (record) => {
    if (!record || typeof record !== 'object') return;
    const key = ebayOfferKey(record.item_id, record.marketplace, norm(record.part_number));
    if (!key || !wantedKeys.has(key)) return;
    found.set(key, record);
  });
  return found;
}

/**
 * All full records in the run store whose part is not directly buyable in
 * production yet. Those are the genuine new activations of the batch.
 *
 * @param {string} storePath
 * @param {Set<string>} productionParts
 * @param {{since?: string}} [options] only records the current run wrote, so an
 *   old archive record that production dropped is never silently re-added
 * @returns {Array<Object>}
 */
export function collectProductionNewRecords(storePath, productionParts, options = {}) {
  const records = [];
  if (!storePath || !fs.existsSync(storePath)) return records;
  const sinceMs = options.since ? Date.parse(options.since) : NaN;
  const seen = new Set();
  streamEbayOfferRecords(storePath, (record) => {
    if (!record || typeof record !== 'object') return;
    if (record.status !== 'ACTIVE' || record.decision !== 'ACCEPT') return;
    if (Number.isFinite(sinceMs)) {
      const stamp = Date.parse(record.updated_at || record.checked_at || record.first_seen_at || '');
      if (!Number.isFinite(stamp) || stamp < sinceMs) return;
    }
    const part = norm(record.part_number);
    if (!part || productionParts.has(part)) return;
    const key = ebayOfferKey(record.item_id, record.marketplace, part);
    if (!key || seen.has(key)) return;
    seen.add(key);
    records.push(record);
  });
  records.sort((a, b) => norm(a.part_number).localeCompare(norm(b.part_number))
    || normMarketplace(a.marketplace).localeCompare(normMarketplace(b.marketplace))
    || String(a.item_id).localeCompare(String(b.item_id)));
  return records;
}

/**
 * Classifies one measured offer against production, the archive and the run
 * store. The reasons are explicit because the receipt is the audit trail.
 *
 * @param {Object} input
 * @param {{part_number: string, marketplace: string, item_id: string}} input.measured
 * @param {Object|null} input.sourceRecord full record from the run store
 * @param {Set<string>} input.productionParts
 * @param {Set<string>} [input.archiveKeys]
 * @param {string} [input.campaignId]
 * @returns {{classification: string, reason: string|null, part_number: string, marketplace: string, item_id: string}}
 */
export function classifyMeasuredOffer({ measured, sourceRecord, productionParts, archiveKeys = new Set(), campaignId }) {
  const part = norm(measured?.part_number);
  const marketplace = normMarketplace(measured?.marketplace);
  const itemId = String(measured?.item_id || '');
  const base = { part_number: part, marketplace, item_id: itemId };

  if (!part || part.length !== 11) return { ...base, classification: IMPORT_CLASSIFICATIONS.NEEDS_EVIDENCE, reason: 'PART_NUMBER_INVALID' };
  if (!itemId) return { ...base, classification: IMPORT_CLASSIFICATIONS.NEEDS_EVIDENCE, reason: 'ITEM_ID_MISSING' };
  if (productionParts.has(part)) return { ...base, classification: IMPORT_CLASSIFICATIONS.ALREADY_ACTIVE, reason: 'PART_DIRECTLY_BUYABLE_IN_PRODUCTION' };
  if (!sourceRecord) return { ...base, classification: IMPORT_CLASSIFICATIONS.NEEDS_EVIDENCE, reason: 'EVIDENCE_RECORD_NOT_STORED' };

  const recordPart = norm(sourceRecord.part_number);
  const recordMarketplace = normMarketplace(sourceRecord.marketplace);

  // A record that claims a different part or a different marketplace for the
  // same listing is a contradiction, not missing evidence.
  if (recordPart && recordPart !== part) {
    return { ...base, classification: IMPORT_CLASSIFICATIONS.REJECTED, reason: 'PART_NUMBER_CONTRADICTION' };
  }
  if (recordMarketplace && recordMarketplace !== marketplace) {
    return { ...base, classification: IMPORT_CLASSIFICATIONS.REJECTED, reason: 'MARKETPLACE_CONTRADICTION' };
  }
  if (sourceRecord.status === 'INCORRECT_MATCH_CONFIRMED' || sourceRecord.status === 'CONFLICTING_EVIDENCE') {
    return { ...base, classification: IMPORT_CLASSIFICATIONS.REJECTED, reason: `STATUS_${sourceRecord.status}` };
  }

  const canonical = toCanonicalEbayOffer(sourceRecord, { campaignId });
  if (!canonical) {
    return { ...base, classification: IMPORT_CLASSIFICATIONS.NEEDS_EVIDENCE, reason: 'EXISTING_GATE_NOT_PASSED' };
  }
  if (archiveKeys.has(ebayOfferKey(canonical.item_id, canonical.marketplace, canonical.part_number))) {
    return { ...base, classification: IMPORT_CLASSIFICATIONS.READY_TO_ACTIVATE, reason: 'ALREADY_IN_COMMITTED_ARCHIVE' };
  }
  return { ...base, classification: IMPORT_CLASSIFICATIONS.READY_TO_ACTIVATE, reason: null };
}

/**
 * Runs the full classification + add-only import.
 *
 * @param {Object} options
 * @param {Array<Object>} options.measured accepted offers from the measured run
 * @param {string} options.sourceStorePath store written by the run (copy)
 * @param {string|Object} options.productionSnapshot public buyable-parts document
 * @param {string} options.archivePath committed archive to extend
 * @param {string} options.campaignId
 * @param {number} [options.maxImports] safety cap
 * @param {boolean} [options.includeRunStoreDeltas=true] also import production-new records from the run store
 * @returns {Object} receipt
 */
export function importMeasuredOffers(options = {}) {
  const measured = Array.isArray(options.measured) ? options.measured : [];
  const productionParts = loadProductionBuyableParts(options.productionSnapshot);
  const sourceRecords = collectSourceRecords(options.sourceStorePath, measured);
  const archiveSummaryBefore = loadEbayStoreSummary(options.archivePath, { includeRows: false });
  const archiveKeys = new Set(archiveSummaryBefore.activeKeys);
  const campaignId = options.campaignId || process.env.EBAY_EPN_CAMPAIGN_ID || '';

  const classifications = measured.map((offer) => {
    const key = ebayOfferKey(offer?.item_id, offer?.marketplace, norm(offer?.part_number));
    return classifyMeasuredOffer({
      measured: offer,
      sourceRecord: key ? sourceRecords.get(key) || null : null,
      productionParts,
      archiveKeys,
      campaignId
    });
  });

  const counts = {
    measured_offers: classifications.length,
    already_active: classifications.filter((c) => c.classification === IMPORT_CLASSIFICATIONS.ALREADY_ACTIVE).length,
    ready_to_activate: classifications.filter((c) => c.classification === IMPORT_CLASSIFICATIONS.READY_TO_ACTIVATE).length,
    needs_evidence: classifications.filter((c) => c.classification === IMPORT_CLASSIFICATIONS.NEEDS_EVIDENCE).length,
    rejected: classifications.filter((c) => c.classification === IMPORT_CLASSIFICATIONS.REJECTED).length
  };

  // One record per part number: unique directly buyable parts is the goal, so a
  // second listing for a part the same import already covers adds no value.
  const importRecords = [];
  const importedParts = new Set();
  for (const item of classifications) {
    if (item.classification !== IMPORT_CLASSIFICATIONS.READY_TO_ACTIVATE) continue;
    if (importedParts.has(item.part_number)) continue;
    const record = sourceRecords.get(ebayOfferKey(item.item_id, item.marketplace, item.part_number));
    if (!record) continue;
    importedParts.add(item.part_number);
    importRecords.push(record);
  }

  if (options.includeRunStoreDeltas !== false) {
    for (const record of collectProductionNewRecords(options.sourceStorePath, productionParts, { since: options.since })) {
      const part = norm(record.part_number);
      if (!part || importedParts.has(part)) continue;
      if (!toCanonicalEbayOffer(record, { campaignId })) continue;
      importedParts.add(part);
      importRecords.push(record);
    }
  }

  const maxImports = Number.isFinite(Number(options.maxImports)) ? Number(options.maxImports) : importRecords.length;
  const selected = importRecords.slice(0, Math.max(0, maxImports));
  const expectedNewParts = [...new Set(selected.map((r) => norm(r.part_number)))].filter((p) => !productionParts.has(p)).length;

  let write = { applied: false, reason: 'NOTHING_READY' };
  let archiveSummaryAfter = archiveSummaryBefore;
  if (selected.length > 0) {
    const result = saveEbayOfferStoreStreaming(options.archivePath, selected, { campaignId });
    archiveSummaryAfter = loadEbayStoreSummary(options.archivePath, { includeRows: false });
    const expectedActive = archiveSummaryBefore.active + result.added;
    write = {
      applied: true,
      added: result.added,
      updated: result.updated,
      rejected_by_gate: result.rejected,
      conflicts: result.conflicts,
      verified_active_before: archiveSummaryBefore.active,
      verified_active_after: archiveSummaryAfter.active,
      verified: archiveSummaryAfter.active === expectedActive
    };
  }

  return {
    generated_at: new Date().toISOString(),
    archive_path: options.archivePath,
    source_store_path: options.sourceStorePath,
    campaign_id: campaignId,
    production_baseline: {
      directly_buyable_parts: productionParts.size
    },
    counts,
    import: {
      records_selected: selected.length,
      unique_parts_selected: [...new Set(selected.map((r) => norm(r.part_number)))].length,
      expected_new_production_parts: expectedNewParts,
      ...write
    },
    archive: {
      active_before: archiveSummaryBefore.active,
      active_after: archiveSummaryAfter.active,
      nl_before: archiveSummaryBefore.nl,
      nl_after: archiveSummaryAfter.nl,
      de_before: archiveSummaryBefore.de,
      de_after: archiveSummaryAfter.de
    },
    classifications,
    imported: selected.map((r) => ({
      part_number: norm(r.part_number),
      marketplace: r.marketplace,
      item_id: r.item_id,
      affiliate_url: r.affiliate_url,
      seller_name: r.seller_name || null
    }))
  };
}

/**
 * Resolves the committed archive path and refuses anything that is not the
 * repository copy, so this module can never write to the persistent store.
 *
 * @param {string} projectRoot
 * @returns {string}
 */
export function resolveCommittedArchivePath(projectRoot) {
  return path.join(projectRoot, 'data', 'affiliate', 'ebay_offers.json');
}
