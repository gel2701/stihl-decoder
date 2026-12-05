/**
 * src/affiliate/EbayProductionReconciler.js
 *
 * Phase 109 — Production persistent store reconciliation against git archive,
 * checkpoints, composite keys, and combined Amazon ∪ eBay buyability.
 *
 * Strictly proves provenance ONLY from matching accepted checkpoint entries
 * (`part_number:marketplace:item_id`). Any remaining persistent-disk offers not
 * matched by a recorded batch receipt are reported honestly as
 * `UNATTRIBUTED_PREEXISTING_DISK` rather than guessed.
 */

import fs from 'node:fs';
import path from 'node:path';

import { PartNormalizer } from '../parts/PartNormalizer.js';
import { OFFER_STATUSES } from './OfferEvidenceMatcher.js';
import { ebayOfferKey, loadEbayOfferStore } from './EbayOfferStore.js';
import { getEbayOfferStorePath } from './AffiliateStoragePaths.js';

const norm = p => PartNormalizer.normalizePartNumber(p);

function readJsonSafe(filePath, fallback = null) {
  try {
    return filePath && fs.existsSync(filePath)
      ? JSON.parse(fs.readFileSync(filePath, 'utf8'))
      : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Collects accepted offer keys recorded inside result/progress JSON files across
 * specified checkpoint directories.
 */
export function collectCheckpointReceipts(dirs = []) {
  const receipts = new Map(); // ebayOfferKey -> { batch_id, source_file, generated_at }
  const batchSummaries = [];

  for (const dir of dirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    let files;
    try {
      files = fs.readdirSync(dir).filter(f => f.endsWith('_result.json') || f.endsWith('_progress.json')).sort();
    } catch {
      continue;
    }
    for (const fname of files) {
      const fullPath = path.join(dir, fname);
      const doc = readJsonSafe(fullPath, null);
      if (!doc || typeof doc !== 'object') continue;
      const accepted = Array.isArray(doc.accepted_offers) ? doc.accepted_offers : [];
      const batchId = doc.batch_id || fname.replace(/_(result|progress)\.json$/, '');
      if (fname.endsWith('_result.json') || accepted.length > 0) {
        batchSummaries.push({
          batch_id: batchId,
          file: fullPath,
          complete: Boolean(doc.complete),
          rate_limited: Boolean(doc.rate_limited),
          accepted_count: accepted.length,
          generated_at: doc.generated_at || doc.updated_at || null
        });
      }
      for (const offer of accepted) {
        const key = ebayOfferKey(offer?.item_id, offer?.marketplace || offer?.marketplaceId, norm(offer?.part_number));
        if (!key || receipts.has(key)) continue;
        receipts.set(key, {
          batch_id: batchId,
          source_file: fullPath,
          generated_at: doc.generated_at || doc.updated_at || null
        });
      }
    }
  }
  return { receipts, batchSummaries };
}

/**
 * Reconciles persistent eBay store vs committed archive baseline and computes
 * exact new buyable parts across Amazon ∪ eBay.
 */
export function reconcileEbayProductionStore(options = {}) {
  const rootDir = options.rootDir || process.cwd();
  const persistentStorePath = options.persistentStorePath || getEbayOfferStorePath();
  const archiveStorePath = options.archiveStorePath || path.join(rootDir, 'data', 'affiliate', 'ebay_offers.json');
  const amazonRegistryPath = options.amazonRegistryPath || path.join(rootDir, 'data', 'affiliate', 'verified_amazon_registry.json');
  const catalogPath = options.catalogPath || path.join(rootDir, 'data', 'parts_catalog.json');

  const checkpointDirs = Array.isArray(options.checkpointDirs)
    ? options.checkpointDirs
    : [
      '/var/data/phase108/batches',
      '/var/data/phase107/batches',
      '/var/data/phase80/batches',
      path.join(rootDir, 'output', 'phase108', 'batches'),
      path.join(rootDir, 'output', 'phase107', 'batches'),
      path.join(rootDir, 'output', 'phase102', 'batches'),
      path.join(rootDir, 'output', 'phase101', 'batches'),
      path.join(rootDir, 'output', 'phase100', 'batches')
    ];

  const persistentDoc = loadEbayOfferStore(persistentStorePath);
  const archiveDoc = loadEbayOfferStore(archiveStorePath);
  const amazonDoc = readJsonSafe(amazonRegistryPath, { offers: [] });
  const catalogDoc = readJsonSafe(catalogPath, { parts: [] });

  const catalogList = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
  const catalogSet = new Set(catalogList.map(p => norm(p.part_number)).filter(Boolean));

  const amazonActive = (amazonDoc.offers || []).filter(o => o && o.status === OFFER_STATUSES.ACTIVE);
  const amazonParts = new Set(amazonActive.map(o => norm(o.part_number)).filter(Boolean));

  const archiveActive = (archiveDoc.offers || []).filter(o => o && o.status === OFFER_STATUSES.ACTIVE);
  const archiveKeys = new Map();
  const archiveParts = new Set();
  for (const offer of archiveActive) {
    const pn = norm(offer.part_number);
    const key = ebayOfferKey(offer.item_id, offer.marketplace, pn);
    archiveKeys.set(key, offer);
    if (pn) archiveParts.add(pn);
  }

  const persistentActive = (persistentDoc.offers || []).filter(o => o && o.status === OFFER_STATUSES.ACTIVE);
  const persistentKeySet = new Set();
  const duplicateKeys = [];
  const persistentParts = new Set();
  for (const offer of persistentActive) {
    const pn = norm(offer.part_number);
    const key = ebayOfferKey(offer.item_id, offer.marketplace, pn);
    if (persistentKeySet.has(key)) duplicateKeys.push(key);
    persistentKeySet.add(key);
    if (pn) persistentParts.add(pn);
  }

  const combinedArchive = new Set([...amazonParts, ...archiveParts]);
  const combinedPersistent = new Set([...amazonParts, ...persistentParts]);

  const { receipts, batchSummaries } = collectCheckpointReceipts(checkpointDirs);

  const deltaOffers = [];
  const provenanceBuckets = {};
  const timestampClusters = {};

  for (const offer of persistentActive) {
    const pn = norm(offer.part_number);
    const key = ebayOfferKey(offer.item_id, offer.marketplace, pn);
    if (archiveKeys.has(key)) continue;

    const receipt = receipts.get(key) || null;
    const provenance = receipt
      ? (receipt.batch_id === 'ebay_ne_146_render' ? 'PHASE108_BATCH_B' : `CHECKPOINT:${receipt.batch_id}`)
      : 'UNATTRIBUTED_PREEXISTING_DISK';
    provenanceBuckets[provenance] = (provenanceBuckets[provenance] || 0) + 1;

    const tsDay = String(offer.first_seen_at || offer.checked_at || offer.updated_at || 'UNKNOWN').slice(0, 10);
    timestampClusters[tsDay] = (timestampClusters[tsDay] || 0) + 1;

    deltaOffers.push({
      key,
      part_number: pn,
      marketplace: offer.marketplace,
      item_id: offer.item_id,
      provenance,
      already_buyable_in_archive: combinedArchive.has(pn),
      first_seen_at: offer.first_seen_at || offer.checked_at || null,
      updated_at: offer.updated_at || null,
      seller_name: offer.seller_name || null
    });
  }

  const removedFromArchive = [...archiveKeys.keys()].filter(k => !persistentKeySet.has(k));
  const newlyBuyableParts = [...combinedPersistent].filter(pn => !combinedArchive.has(pn)).sort();
  const newlyBuyableFromBatchB = [...new Set(
    deltaOffers
      .filter(d => d.provenance === 'PHASE108_BATCH_B' && !d.already_buyable_in_archive)
      .map(d => d.part_number)
  )].sort();

  const sameFile = path.resolve(persistentStorePath) === path.resolve(archiveStorePath);

  return {
    generated_at: new Date().toISOString(),
    environment_scope: sameFile ? 'LOCAL_ARCHIVE_ONLY' : 'PERSISTENT_DISK_VS_ARCHIVE',
    paths: {
      persistent_store_path: persistentStorePath,
      archive_store_path: archiveStorePath,
      same_file: sameFile
    },
    counts: {
      catalog_parts: catalogSet.size,
      amazon_active_offers: amazonActive.length,
      amazon_unique_parts: amazonParts.size,
      archive_ebay_active_offers: archiveActive.length,
      archive_ebay_nl: archiveActive.filter(o => o.marketplace === 'EBAY_NL').length,
      archive_ebay_de: archiveActive.filter(o => o.marketplace === 'EBAY_DE').length,
      archive_ebay_unique_parts: archiveParts.size,
      archive_combined_buyable_parts: combinedArchive.size,
      persistent_ebay_active_offers: persistentActive.length,
      persistent_ebay_nl: persistentActive.filter(o => o.marketplace === 'EBAY_NL').length,
      persistent_ebay_de: persistentActive.filter(o => o.marketplace === 'EBAY_DE').length,
      persistent_ebay_unique_parts: persistentParts.size,
      persistent_combined_buyable_parts: combinedPersistent.size,
      zero_link_parts_remaining: catalogSet.size - combinedPersistent.size,
      composite_unique_keys: persistentKeySet.size,
      duplicate_composite_keys: duplicateKeys.length,
      delta_offers_added: deltaOffers.length,
      delta_nl: deltaOffers.filter(d => d.marketplace === 'EBAY_NL').length,
      delta_de: deltaOffers.filter(d => d.marketplace === 'EBAY_DE').length,
      delta_removed_from_archive: removedFromArchive.length,
      new_first_time_buyable_parts: newlyBuyableParts.length,
      new_first_time_buyable_from_batch_b: newlyBuyableFromBatchB.length,
      delta_offers_on_already_buyable_parts: deltaOffers.filter(d => d.already_buyable_in_archive).length
    },
    provenance_summary: provenanceBuckets,
    timestamp_day_clusters: timestampClusters,
    newly_buyable_parts: newlyBuyableParts,
    newly_buyable_from_batch_b: newlyBuyableFromBatchB,
    delta_offers_sample: deltaOffers.slice(0, 120),
    checkpoint_batches_found: batchSummaries
  };
}
