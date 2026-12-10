/**
 * src/affiliate/EbayProductionReconciler.js
 *
 * Phase 109 / 109A — Low-memory production persistent store reconciliation
 * against git archive, checkpoints, composite keys, and Amazon ∪ eBay buyability.
 *
 * Uses streaming JSON reads (loadEbayStoreSummary) + compact baseline manifest
 * so 24+ MB stores reconcile in < 90 MiB RSS (vs 339+ MiB with full AST loads).
 */

import fs from 'node:fs';
import path from 'node:path';

import { PartNormalizer } from '../parts/PartNormalizer.js';
import { OFFER_STATUSES } from './OfferEvidenceMatcher.js';
import { ebayOfferKey, loadEbayStoreSummary } from './EbayOfferStore.js';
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
 * specified checkpoint directories without retaining oversized ledger files.
 */
export function collectCheckpointReceipts(dirs = []) {
  const receipts = new Map();
  const batchByKey = new Map();
  const checkpointKeysByBatch = new Map();

  for (const dir of dirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    let files;
    try {
      // Process _result.json before _progress.json so finalized metadata takes precedence
      files = fs.readdirSync(dir)
        .filter(f => f.endsWith('_result.json') || f.endsWith('_progress.json'))
        .sort((a, b) => {
          const aRes = a.endsWith('_result.json') ? 0 : 1;
          const bRes = b.endsWith('_result.json') ? 0 : 1;
          return aRes - bRes || a.localeCompare(b);
        });
    } catch {
      continue;
    }
    for (const fname of files) {
      const fullPath = path.join(dir, fname);
      try {
        const st = fs.statSync(fullPath);
        if (fname.endsWith('_progress.json') && st.size > 4 * 1024 * 1024) continue;
      } catch {
        continue;
      }
      const doc = readJsonSafe(fullPath, null);
      if (!doc || typeof doc !== 'object') continue;
      const accepted = Array.isArray(doc.accepted_offers) ? doc.accepted_offers : [];
      const batchId = doc.batch_id || fname.replace(/_(result|progress)\.json$/, '');
      if (!checkpointKeysByBatch.has(batchId)) checkpointKeysByBatch.set(batchId, new Set());
      const batchKeySet = checkpointKeysByBatch.get(batchId);

      if ((fname.endsWith('_result.json') || accepted.length > 0) && !batchByKey.has(batchId)) {
        batchByKey.set(batchId, {
          batch_id: batchId,
          file: fullPath,
          complete: Boolean(doc.complete),
          stopped: doc.stopped || null,
          rate_limited: Boolean(doc.rate_limited),
          accepted_count: accepted.length,
          run_new_offers: doc.run_metrics?.new_active_offers ?? null,
          run_first_links: doc.run_metrics?.new_first_buy_links ?? null,
          generated_at: doc.generated_at || doc.updated_at || null
        });
      }
      for (const offer of accepted) {
        const key = ebayOfferKey(offer?.item_id, offer?.marketplace || offer?.marketplaceId, norm(offer?.part_number));
        if (!key) continue;
        batchKeySet.add(key);
        if (!receipts.has(key)) {
          receipts.set(key, {
            batch_id: batchId,
            source_file: fullPath,
            generated_at: doc.generated_at || doc.updated_at || null
          });
        }
      }
    }
  }
  return { receipts, batchSummaries: [...batchByKey.values()], checkpointKeysByBatch };
}

/**
 * Loads baseline sets either from the compact pre-built manifest (tiny RAM)
 * or by streaming fallback files when custom archive/amazon paths are passed.
 */
function loadArchiveBaselineSets({
  rootDir,
  compactIndexPath,
  archiveStorePath,
  amazonRegistryPath,
  catalogPath,
  usingCustomArchiveOrAmazon
}) {
  const compact = !usingCustomArchiveOrAmazon ? readJsonSafe(compactIndexPath, null) : null;
  const archiveSummary = loadEbayStoreSummary(archiveStorePath, { includeRows: false });
  if (
    compact &&
    Array.isArray(compact.amazon_active_parts) &&
    Array.isArray(compact.archive_ebay_keys) &&
    Number(compact.archive_ebay_active_count) === archiveSummary.active
  ) {
    const amazonParts = new Set(compact.amazon_active_parts);
    const archiveKeys = new Set(compact.archive_ebay_keys);
    const archiveParts = new Set(compact.archive_ebay_parts || []);
    return {
      catalogTotal: Number(compact.catalog_total) || 18480,
      amazonActiveCount: Number(compact.amazon_active_offers) || amazonParts.size,
      amazonParts,
      archiveActiveCount: Number(compact.archive_ebay_active_count) || archiveKeys.size,
      archiveNlCount: Number(compact.archive_ebay_nl) || 0,
      archiveDeCount: Number(compact.archive_ebay_de) || 0,
      archiveKeys,
      archiveParts
    };
  }

  const amazonDoc = readJsonSafe(amazonRegistryPath, { offers: [] });
  const amazonActive = (amazonDoc.offers || []).filter(o => o && o.status === OFFER_STATUSES.ACTIVE);
  const amazonParts = new Set(amazonActive.map(o => norm(o.part_number)).filter(Boolean));
  const amazonActiveCount = amazonActive.length;

  const catDoc = readJsonSafe(catalogPath, { parts: [] });
  const catList = Array.isArray(catDoc) ? catDoc : (catDoc.parts || []);
  const catalogTotal = catList.length;

  return {
    catalogTotal,
    amazonActiveCount,
    amazonParts,
    archiveActiveCount: archiveSummary.active,
    archiveNlCount: archiveSummary.nl,
    archiveDeCount: archiveSummary.de,
    archiveKeys: archiveSummary.activeKeys,
    archiveParts: archiveSummary.activeParts
  };
}

/**
 * Reconciles persistent eBay store vs archive baseline in low-memory streaming mode.
 */
export function reconcileEbayProductionStore(options = {}) {
  const rootDir = options.rootDir || process.cwd();
  const persistentStorePath = options.persistentStorePath || getEbayOfferStorePath();
  const defaultArchivePath = path.join(rootDir, 'data', 'affiliate', 'ebay_offers.json');
  const defaultAmazonPath = path.join(rootDir, 'data', 'affiliate', 'verified_amazon_registry.json');
  const archiveStorePath = options.archiveStorePath || defaultArchivePath;
  const amazonRegistryPath = options.amazonRegistryPath || defaultAmazonPath;
  const catalogPath = options.catalogPath || path.join(rootDir, 'data', 'parts_catalog.json');
  const compactIndexPath = options.compactIndexPath || path.join(rootDir, 'output', 'phase109', 'compact_discovery_index.json');

  const usingCustomArchiveOrAmazon = Boolean(
    (options.archiveStorePath && path.resolve(options.archiveStorePath) !== path.resolve(defaultArchivePath))
    || (options.amazonRegistryPath && path.resolve(options.amazonRegistryPath) !== path.resolve(defaultAmazonPath))
  );

  const checkpointDirs = Array.isArray(options.checkpointDirs)
    ? options.checkpointDirs
    : [
      '/var/data/phase109g/batches',
      '/var/data/phase109f/batches',
      '/var/data/phase109e/batches',
      '/var/data/phase109d/batches',
      '/var/data/phase109b/batches',
      '/var/data/phase109/batches',
      '/var/data/phase108/batches',
      '/var/data/phase107/batches',
      '/var/data/phase80/batches',
      path.join(rootDir, 'output', 'phase109g', 'batches'),
      path.join(rootDir, 'output', 'phase109f', 'batches'),
      path.join(rootDir, 'output', 'phase109e', 'batches'),
      path.join(rootDir, 'output', 'phase109d', 'batches'),
      path.join(rootDir, 'output', 'phase109b', 'batches'),
      path.join(rootDir, 'output', 'phase109', 'batches'),
      path.join(rootDir, 'output', 'phase108', 'batches'),
      path.join(rootDir, 'output', 'phase107', 'batches')
    ];

  const base = loadArchiveBaselineSets({
    rootDir,
    compactIndexPath,
    archiveStorePath,
    amazonRegistryPath,
    catalogPath,
    usingCustomArchiveOrAmazon
  });

  const persistentSummary = loadEbayStoreSummary(persistentStorePath, { includeRows: true });
  const combinedArchive = new Set([...base.amazonParts, ...base.archiveParts]);
  const combinedPersistent = new Set([...base.amazonParts, ...persistentSummary.activeParts]);

  const { receipts, batchSummaries, checkpointKeysByBatch } = collectCheckpointReceipts(checkpointDirs);

  const persistentKeySet = new Set();
  const duplicateKeys = [];
  const deltaOffers = [];
  const provenanceBuckets = {};
  const timestampClusters = {};

  for (const row of (persistentSummary.rows || [])) {
    if (row.status !== OFFER_STATUSES.ACTIVE) continue;
    if (persistentKeySet.has(row.key)) duplicateKeys.push(row.key);
    persistentKeySet.add(row.key);

    if (base.archiveKeys.has(row.key)) continue;

    const receipt = receipts.get(row.key) || null;
    const provenance = receipt
      ? (receipt.batch_id === 'ebay_ne_146_render' ? 'PHASE108_BATCH_B' : `CHECKPOINT:${receipt.batch_id}`)
      : 'UNATTRIBUTED_PREEXISTING_DISK';
    provenanceBuckets[provenance] = (provenanceBuckets[provenance] || 0) + 1;

    const tsDay = String(row.first_seen_at || row.updated_at || 'UNKNOWN').slice(0, 10);
    timestampClusters[tsDay] = (timestampClusters[tsDay] || 0) + 1;

    deltaOffers.push({
      key: row.key,
      part_number: row.part_number,
      marketplace: row.marketplace,
      item_id: row.item_id,
      provenance,
      already_buyable_in_archive: combinedArchive.has(row.part_number),
      first_seen_at: row.first_seen_at,
      updated_at: row.updated_at,
      seller_name: row.seller_name
    });
  }

  const removedCount = [...base.archiveKeys].filter(k => !persistentKeySet.has(k)).length;
  const newlyBuyableParts = [...combinedPersistent].filter(pn => !combinedArchive.has(pn)).sort();
  const newlyBuyableFromBatchB = [...new Set(
    deltaOffers
      .filter(d => d.provenance === 'PHASE108_BATCH_B' && !d.already_buyable_in_archive)
      .map(d => d.part_number)
  )].sort();

  const sameFile = path.resolve(persistentStorePath) === path.resolve(archiveStorePath);

  const batchAttributions = {};
  for (const [batchId, keySet] of checkpointKeysByBatch.entries()) {
    let matchedInPersistentStore = 0;
    let matchedDeltaOffers = 0;
    const firstBuyableParts = new Set();
    for (const k of keySet) {
      if (persistentKeySet.has(k)) matchedInPersistentStore += 1;
    }
    for (const d of deltaOffers) {
      if (receipts.get(d.key)?.batch_id === batchId) {
        matchedDeltaOffers += 1;
        if (!d.already_buyable_in_archive) firstBuyableParts.add(d.part_number);
      }
    }
    batchAttributions[batchId] = {
      attribution_rule: 'COMPOSITE_KEY_MATCH_ONLY',
      checkpoint_composite_keys: keySet.size,
      matched_in_persistent_store: matchedInPersistentStore,
      matched_delta_vs_archive: matchedDeltaOffers,
      matched_first_time_buyable_parts: firstBuyableParts.size
    };
  }

  return {
    generated_at: new Date().toISOString(),
    environment_scope: sameFile ? 'LOCAL_ARCHIVE_ONLY' : 'PERSISTENT_DISK_VS_ARCHIVE',
    batch_attribution_mode: 'COMPOSITE_KEY_MATCH_ONLY',
    paths: {
      persistent_store_path: persistentStorePath,
      archive_store_path: archiveStorePath,
      same_file: sameFile
    },
    counts: {
      catalog_parts: base.catalogTotal,
      amazon_active_offers: base.amazonActiveCount,
      amazon_unique_parts: base.amazonParts.size,
      archive_ebay_active_offers: base.archiveActiveCount,
      archive_ebay_nl: base.archiveNlCount,
      archive_ebay_de: base.archiveDeCount,
      archive_ebay_unique_parts: base.archiveParts.size,
      archive_combined_buyable_parts: combinedArchive.size,
      persistent_ebay_active_offers: persistentSummary.active,
      persistent_ebay_nl: persistentSummary.nl,
      persistent_ebay_de: persistentSummary.de,
      persistent_ebay_unique_parts: persistentSummary.activeParts.size,
      persistent_combined_buyable_parts: combinedPersistent.size,
      zero_link_parts_remaining: base.catalogTotal - combinedPersistent.size,
      distance_to_4000: Math.max(0, 4000 - combinedPersistent.size),
      composite_unique_keys: persistentKeySet.size,
      duplicate_composite_keys: duplicateKeys.length,
      delta_offers_added: deltaOffers.length,
      delta_nl: deltaOffers.filter(d => d.marketplace === 'EBAY_NL').length,
      delta_de: deltaOffers.filter(d => d.marketplace === 'EBAY_DE').length,
      delta_removed_from_archive: removedCount,
      new_first_time_buyable_parts: newlyBuyableParts.length,
      new_first_time_buyable_from_batch_b: newlyBuyableFromBatchB.length,
      delta_offers_on_already_buyable_parts: deltaOffers.filter(d => d.already_buyable_in_archive).length
    },
    provenance_summary: provenanceBuckets,
    batch_attributions: batchAttributions,
    timestamp_day_clusters: timestampClusters,
    newly_buyable_parts: newlyBuyableParts,
    newly_buyable_from_batch_b: newlyBuyableFromBatchB,
    delta_offers_sample: deltaOffers.slice(0, 120),
    checkpoint_batches_found: batchSummaries
  };
}
