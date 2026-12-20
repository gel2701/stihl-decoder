#!/usr/bin/env node
/**
 * scripts/phase131_import_ebay.mjs
 *
 * Phase 131 — production-first, add-only import of the already measured and
 * gated eBay offers from the Phase 130 run store whose acceptance was blocked
 * only by the old "one eBay button per part" display assumption. The existing
 * MeasuredOfferImporter admission gate decides every record; no existing ACTIVE
 * offer is changed or removed.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import {
  importMeasuredOffers,
  resolveCommittedArchivePath,
  loadProductionBuyableParts,
  loadProductionMarketplaces,
  loadProductionDeliveryMarkets
} from '../src/affiliate/MeasuredOfferImporter.js';
import { loadEbayStoreSummary } from '../src/affiliate/EbayOfferStore.js';

const CAMPAIGN = '5339245312';
const BASE = 'https://www.stihldecoder.nl';
const outDir = path.join(projectRoot, 'output', 'phase131');
const sourceStorePath = path.join(projectRoot, 'output', 'phase130', 'run_store.json');
const receiptPath = path.join(outDir, 'ebay_import_receipt.json');

const readJson = (filePath, fallback = null) => {
  try {
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback;
  } catch {
    return fallback;
  }
};
const writeJson = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');

if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (process.env.EBAY_EPN_CAMPAIGN_ID !== CAMPAIGN) {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312 for publication.');
  process.exit(2);
}

const sourceDoc = readJson(sourceStorePath, { offers: [] });
const sourceOffers = Array.isArray(sourceDoc.offers) ? sourceDoc.offers : [];
if (sourceOffers.length === 0) throw new Error('Phase 130 run store is empty or missing.');
const measured = sourceOffers
  .map((offer) => ({ part_number: offer.part_number, marketplace: offer.marketplace, item_id: offer.item_id }))
  .filter((offer) => offer.part_number && offer.marketplace && offer.item_id);

// Production-first admission: fresh public snapshot immediately before import.
const snapshotResponse = await fetch(`${BASE}/api/database-monitor/buyable-parts.json`, {
  signal: AbortSignal.timeout(30000)
});
if (!snapshotResponse.ok) throw new Error(`buyable snapshot HTTP ${snapshotResponse.status}`);
const snapshot = await snapshotResponse.json();
writeJson(path.join(outDir, 'buyable_before_import.json'), snapshot);

const archivePath = resolveCommittedArchivePath(projectRoot);
const receipt = importMeasuredOffers({
  measured,
  sourceStorePath,
  productionSnapshot: snapshot,
  archivePath,
  campaignId: CAMPAIGN,
  includeRunStoreDeltas: false
});

// Add the Phase 130 context to the audit trail so the 55 READY offers and the
// 13 non-visible ACTIVE offers can be reported separately.
const phase130Receipt = readJson(path.join(projectRoot, 'output', 'phase130', 'ebay_import_receipt.json'), {});
const importedBefore = new Map((phase130Receipt.imported || []).map((row) => [
  `${norm(row.part_number)}|${String(row.marketplace || '').toUpperCase()}|${row.item_id}`,
  row
]));
const importedNowKeys = new Set(receipt.imported.map((row) => `${row.part_number}|${String(row.marketplace || '').toUpperCase()}|${row.item_id}`));
const ready55 = (phase130Receipt.classifications || []).filter((row) => (
  row.classification === 'READY_TO_ACTIVATE'
  && !importedBefore.has(`${norm(row.part_number)}|${String(row.marketplace || '').toUpperCase()}|${row.item_id}`)
));
const slotFilled243 = (phase130Receipt.classifications || []).filter((row) => (
  row.classification === 'PART_ALREADY_BUYABLE'
  && !importedBefore.has(`${norm(row.part_number)}|${String(row.marketplace || '').toUpperCase()}|${row.item_id}`)
  && ['EBAY_BUTTON_ALREADY_PRESENT', 'OEM_OFFER_ALREADY_ACTIVE'].includes(row.reason)
));
const classByKey = new Map(receipt.classifications.map((row) => [`${norm(row.part_number)}|${String(row.marketplace || '').toUpperCase()}|${row.item_id}`, row]));
const batchDuplicateKeys = new Set((receipt.duplicate_offers || []).map((row) => `${norm(row.part_number)}|${String(row.marketplace || '').toUpperCase()}|${row.item_id}`));
const summarizeGroup = (rows) => {
  const imported = [];
  const duplicates = [];
  const classifications = {};
  for (const row of rows) {
    const key = `${norm(row.part_number)}|${String(row.marketplace || '').toUpperCase()}|${row.item_id}`;
    const cls = classByKey.get(key) || {};
    classifications[cls.reason || cls.classification || 'UNKNOWN'] = (classifications[cls.reason || cls.classification || 'UNKNOWN'] || 0) + 1;
    if (importedNowKeys.has(key)) imported.push({ ...row, seller_name: receipt.imported.find((item) => item.item_id === row.item_id && item.part_number === norm(row.part_number) && item.marketplace === row.marketplace)?.seller_name || null });
    else if (cls.duplicate === true || batchDuplicateKeys.has(key)) duplicates.push({ ...row, duplicate_reason: batchDuplicateKeys.has(key) ? 'SAME_SELLER_DUPLICATE_WITHIN_BATCH' : 'SAME_SELLER_SAME_PRODUCT_OR_GTIN_MPN' });
  }
  return {
    total: rows.length,
    imported: imported.length,
    duplicates: duplicates.length,
    needs_evidence: rows.filter((row) => (classByKey.get(`${norm(row.part_number)}|${String(row.marketplace || '').toUpperCase()}|${row.item_id}`)?.classification) === 'NEEDS_EVIDENCE').length,
    already_active: rows.filter((row) => (classByKey.get(`${norm(row.part_number)}|${String(row.marketplace || '').toUpperCase()}|${row.item_id}`)?.classification) === 'ALREADY_ACTIVE').length,
    classifications,
    imported_rows: imported,
    duplicate_rows: duplicates
  };
};

const archiveSummary = loadEbayStoreSummary(archivePath, { includeRows: false });
const versionDoc = await (await fetch(`${BASE}/api/version`, { signal: AbortSignal.timeout(30000) })).json();
const finalReceipt = {
  schema_version: 'phase131-existing-offer-import-receipt-v1',
  phase: '131',
  generated_at: new Date().toISOString(),
  inputs: {
    source_store: path.relative(projectRoot, sourceStorePath),
    measured_offers: measured.length
  },
  ...receipt,
  phase130_groups: {
    ready_55: summarizeGroup(ready55),
    slot_filled_243: summarizeGroup(slotFilled243)
  },
  archive_after: {
    active: archiveSummary.active,
    nl: archiveSummary.nl,
    de: archiveSummary.de,
    active_parts: archiveSummary.activeParts.size
  },
  production_before_import: {
    production_commit_at_import: versionDoc.commit || null,
    snapshot_generated_at: snapshot.generatedAt || null,
    snapshot_directly_buyable_parts: loadProductionBuyableParts(snapshot).size,
    snapshot_marketplaces_count: loadProductionMarketplaces(snapshot).size,
    snapshot_delivery_markets_count: loadProductionDeliveryMarkets(snapshot).size
  }
};
writeJson(receiptPath, finalReceipt);
console.log(JSON.stringify({
  out: path.relative(projectRoot, receiptPath),
  inputs: finalReceipt.inputs,
  counts: finalReceipt.counts,
  duplicate_offers_skipped: finalReceipt.duplicate_offers_skipped,
  import: finalReceipt.import,
  archive: finalReceipt.archive,
  archive_after: finalReceipt.archive_after,
  ready_55: {
    total: finalReceipt.phase130_groups.ready_55.total,
    imported: finalReceipt.phase130_groups.ready_55.imported,
    duplicates: finalReceipt.phase130_groups.ready_55.duplicates,
    needs_evidence: finalReceipt.phase130_groups.ready_55.needs_evidence,
    already_active: finalReceipt.phase130_groups.ready_55.already_active,
    classifications: finalReceipt.phase130_groups.ready_55.classifications
  },
  slot_filled_243: {
    total: finalReceipt.phase130_groups.slot_filled_243.total,
    imported: finalReceipt.phase130_groups.slot_filled_243.imported,
    duplicates: finalReceipt.phase130_groups.slot_filled_243.duplicates,
    classifications: finalReceipt.phase130_groups.slot_filled_243.classifications
  },
  production_before_import: finalReceipt.production_before_import
}, null, 2));
