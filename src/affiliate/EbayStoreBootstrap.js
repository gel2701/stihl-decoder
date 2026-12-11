/**
 * src/affiliate/EbayStoreBootstrap.js
 *
 * Phase 96 — Publish committed eBay offers into the persistent store.
 * Wave 8 — Streaming, verified reconciliation.
 *
 * Why this exists: the eBay offer store the site reads lives on the persistent
 * disk (`/var/data/affiliate/ebay_offers.json` on Render). A batch that proves
 * new offers writes them into the repository copy
 * (`data/affiliate/ebay_offers.json`), and a deploy never touched the disk copy,
 * so proven offers stayed invisible on the product pages.
 *
 * This bootstrap only ever ADDS. Every record it copies is already an
 * adjudicated `decision: ACCEPT` / `status: ACTIVE` offer from the committed
 * archive, and it is written through the existing streaming store route, which
 * re-validates each record (campaign id, affiliate URL, match type, delivery)
 * and preserves everything already stored.
 *
 * Wave 8 root cause: the previous version parsed the full 28 MB archive and the
 * full persistent store into memory at boot. On the 512 MiB Render starter that
 * is the same full-AST load Phase 109A measured at ~339 MiB, so a boot could be
 * killed or skipped half-way and only part of the committed offers arrived. The
 * reconciliation now streams both files, keeps only the missing records in
 * memory, and verifies the result against the store itself.
 */

import fs from 'fs';
import path from 'path';

import { PartNormalizer } from '../parts/PartNormalizer.js';
import {
  ebayOfferKey,
  loadEbayStoreSummary,
  saveEbayOfferStoreStreaming,
  streamEbayOfferRecords
} from './EbayOfferStore.js';
import { loadNeedsEvidenceLedger, saveNeedsEvidenceLedger } from './NeedsEvidenceLedger.js';

const norm = (part) => PartNormalizer.normalizePartNumber(part);

/**
 * Reads the composite keys that already exist in the store, without parsing the
 * full document.
 *
 * @param {string} storePath
 * @returns {Set<string>}
 */
function readStoreKeys(storePath) {
  const keys = new Set();
  if (!storePath || !fs.existsSync(storePath)) return keys;
  streamEbayOfferRecords(storePath, (record) => {
    if (!record || typeof record !== 'object') return;
    const part = norm(record.part_number) || record.part_number;
    const key = ebayOfferKey(record.item_id, record.marketplace, part);
    if (key) keys.add(key);
  });
  return keys;
}

/**
 * Collects the publishable archive records that are absent from the store. Only
 * the missing records are retained, so memory use is proportional to the delta
 * instead of to the whole archive.
 *
 * @param {string} archivePath
 * @param {Set<string>} presentKeys
 * @returns {{ missing: Array<Object>, archiveActive: number }}
 */
function collectMissingArchiveOffers(archivePath, presentKeys) {
  const missing = [];
  let archiveActive = 0;
  streamEbayOfferRecords(archivePath, (record) => {
    if (!record || typeof record !== 'object') return;
    if (record.decision !== 'ACCEPT' || record.status !== 'ACTIVE' || !record.affiliate_url) return;
    archiveActive += 1;
    const part = norm(record.part_number) || record.part_number;
    const key = ebayOfferKey(record.item_id, record.marketplace, part);
    if (!key || presentKeys.has(key)) return;
    missing.push(record);
  });
  return { missing, archiveActive };
}

/**
 * @param {Object} [options]
 * @param {string} options.archivePath committed store (repository copy)
 * @param {string} options.storePath store the site reads
 * @param {string} [options.campaignId]
 * @returns {{ applied: boolean, reason?: string, archive_offers?: number, already_present?: number, added?: number, rejected?: number, verified_active_after?: number, verified_delta?: number, verified?: boolean }}
 */
export function reconcileEbayStoreFromArchive(options = {}) {
  const archivePath = options.archivePath;
  const storePath = options.storePath;
  if (!archivePath || !storePath) return { applied: false, reason: 'PATHS_MISSING' };
  if (path.resolve(archivePath) === path.resolve(storePath)) {
    return { applied: false, reason: 'SAME_STORE' };
  }
  if (!fs.existsSync(archivePath)) return { applied: false, reason: 'NO_ARCHIVE' };

  // Read only the document header: the full archive is 28 MB and must never be
  // parsed just to learn the campaign id that the writer already stamped there.
  let archiveCampaignId = '';
  try {
    const fd = fs.openSync(archivePath, 'r');
    const head = Buffer.allocUnsafe(8192);
    const bytes = fs.readSync(fd, head, 0, head.length, 0);
    fs.closeSync(fd);
    const match = head.subarray(0, bytes).toString('utf8').match(/"campaign_id"\s*:\s*"(\d+)"/);
    archiveCampaignId = match ? match[1] : '';
  } catch {
    archiveCampaignId = '';
  }

  // The batch already stamped every record with the EPN campaign it was verified
  // with. The store guard re-validates against that same id, so the id is taken
  // from the archive when the process environment does not define it.
  const campaignId = options.campaignId
    || archiveCampaignId
    || process.env.EBAY_EPN_CAMPAIGN_ID
    || '';

  const presentKeys = readStoreKeys(storePath);
  const { missing, archiveActive } = collectMissingArchiveOffers(archivePath, presentKeys);
  if (archiveActive === 0) return { applied: false, reason: 'ARCHIVE_EMPTY' };

  if (missing.length === 0) {
    return { applied: false, reason: 'ALREADY_IN_SYNC', archive_offers: archiveActive, already_present: archiveActive };
  }

  const beforeSummary = loadEbayStoreSummary(storePath, { includeRows: false });
  const result = saveEbayOfferStoreStreaming(storePath, missing, { campaignId });
  const afterSummary = loadEbayStoreSummary(storePath, { includeRows: false });

  const expectedActive = beforeSummary.active + result.added;
  const verified = afterSummary.active === expectedActive;

  return {
    applied: true,
    archive_offers: archiveActive,
    already_present: archiveActive - missing.length,
    added: result.added,
    rejected: result.rejected,
    conflicts: result.conflicts,
    verified_active_before: beforeSummary.active,
    verified_active_after: afterSummary.active,
    verified_delta: afterSummary.active - beforeSummary.active,
    verified
  };
}

/**
 * Wave 8E — publish committed NEEDS_EVIDENCE candidates into the persistent
 * ledger. Candidates are evidence only: this bootstrap never touches the offer
 * store and never activates anything.
 *
 * @param {Object} [options]
 * @param {string} options.archivePath committed ledger (repository copy)
 * @param {string} options.storePath ledger the runners read and write
 * @returns {{ applied: boolean, reason?: string, archive_candidates?: number, added?: number, total_after?: number }}
 */
export function reconcileNeedsEvidenceLedgerFromArchive(options = {}) {
  const archivePath = options.archivePath;
  const storePath = options.storePath;
  if (!archivePath || !storePath) return { applied: false, reason: 'PATHS_MISSING' };
  if (path.resolve(archivePath) === path.resolve(storePath)) return { applied: false, reason: 'SAME_STORE' };
  if (!fs.existsSync(archivePath)) return { applied: false, reason: 'NO_ARCHIVE' };
  const archive = loadNeedsEvidenceLedger(archivePath);
  if (!archive.item_count) return { applied: false, reason: 'ARCHIVE_EMPTY' };
  const store = loadNeedsEvidenceLedger(storePath);
  let added = 0;
  for (const [key, record] of Object.entries(archive.items)) {
    // The persistent ledger is newer than the committed copy; never overwrite
    // a record that already lives on the disk (it may be RECOVERED by now).
    if (store.items[key]) continue;
    store.items[key] = record;
    added += 1;
  }
  if (added === 0) {
    return { applied: false, reason: 'ALREADY_IN_SYNC', archive_candidates: archive.item_count };
  }
  saveNeedsEvidenceLedger(store, storePath);
  return {
    applied: true,
    archive_candidates: archive.item_count,
    added,
    total_after: Object.keys(store.items).length
  };
}
