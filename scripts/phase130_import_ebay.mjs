#!/usr/bin/env node
/**
 * scripts/phase130_import_ebay.mjs
 *
 * Phase 130 — production-first, add-only import of the measured eBay offers
 * from the live search and review-evidence pipelines into the committed
 * archive through the existing MeasuredOfferImporter. No existing ACTIVE offer
 * is modified or removed. The public buyable snapshot is fetched fresh before
 * import; when it is unavailable, no import and no first-purchase claim occurs.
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
import {
  saveEbayOfferStoreStreaming,
  loadEbayOfferStore,
  loadEbayStoreSummary
} from '../src/affiliate/EbayOfferStore.js';

const CAMPAIGN = '5339245312';
const BASE = 'https://www.stihldecoder.nl';
const outDir = path.join(projectRoot, 'output', 'phase130');
const combinedStorePath = path.join(outDir, 'run_store.json');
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

const sourceStores = [
  { name: 'review_recovery', path: path.join(outDir, 'run_store_review.json') },
  { name: 'checkpoint_review_recovery', path: path.join(outDir, 'run_store_checkpoint_review.json') },
  { name: 'live_acquisition', path: path.join(outDir, 'run_store_search.json') }
];
const combinedOffers = [];
const sourceSummary = {};
for (const source of sourceStores) {
  const doc = readJson(source.path, { offers: [] });
  const offers = Array.isArray(doc.offers) ? doc.offers : [];
  sourceSummary[source.name] = { path: path.relative(projectRoot, source.path), offers: offers.length };
  combinedOffers.push(...offers);
}
if (combinedOffers.length === 0) {
  const emptyReceipt = {
    schema_version: 'phase130-live-import-receipt-v1',
    phase: '130',
    generated_at: new Date().toISOString(),
    message: 'NO_LIVE_MEASURED_OFFERS',
    counts: { measured_offers: 0, ready_to_activate: 0, needs_evidence: 0, rejected: 0 },
    imported: []
  };
  writeJson(receiptPath, emptyReceipt);
  console.log(JSON.stringify(emptyReceipt, null, 2));
  process.exit(0);
}
const combinedWrite = saveEbayOfferStoreStreaming(combinedStorePath, combinedOffers, { campaignId: CAMPAIGN });
const combinedStore = loadEbayOfferStore(combinedStorePath);
const combinedSummary = loadEbayStoreSummary(combinedStorePath, { includeRows: false });
const measured = (combinedStore.offers || []).map((offer) => ({
  part_number: offer.part_number,
  marketplace: offer.marketplace,
  item_id: offer.item_id
})).filter((offer) => offer.part_number && offer.marketplace && offer.item_id);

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
  sourceStorePath: combinedStorePath,
  productionSnapshot: snapshot,
  archivePath,
  campaignId: CAMPAIGN,
  includeRunStoreDeltas: true
});

const archiveSummary = loadEbayStoreSummary(archivePath, { includeRows: false });
const versionDoc = await (await fetch(`${BASE}/api/version`, { signal: AbortSignal.timeout(30000) })).json();
const productionCheck = {
  production_commit_at_import: versionDoc.commit || null,
  snapshot_generated_at: snapshot.generatedAt || null,
  snapshot_directly_buyable_parts: loadProductionBuyableParts(snapshot).size,
  snapshot_marketplaces_for_imported_parts: [...new Set(measured.map((row) => norm(row.part_number)))].reduce((acc, part) => {
    const markets = loadProductionMarketplaces(snapshot).get(part);
    if (markets) acc[part] = [...markets].sort();
    return acc;
  }, {}),
  snapshot_delivery_markets_for_imported_parts: [...new Set(measured.map((row) => norm(row.part_number)))].reduce((acc, part) => {
    const markets = loadProductionDeliveryMarkets(snapshot).get(part);
    if (markets) acc[part] = [...markets].sort();
    return acc;
  }, {})
};

const finalReceipt = {
  schema_version: 'phase130-live-import-receipt-v1',
  phase: '130',
  generated_at: new Date().toISOString(),
  inputs: {
    source_stores: sourceSummary,
    combined_store: {
      path: path.relative(projectRoot, combinedStorePath),
      write: combinedWrite,
      active_offers: combinedSummary.active,
      active_parts: combinedSummary.activeParts.size
    }
  },
  ...receipt,
  archive_after: {
    active: archiveSummary.active,
    nl: archiveSummary.nl,
    de: archiveSummary.de,
    active_parts: archiveSummary.activeParts.size
  },
  production_before_import: productionCheck
};
writeJson(receiptPath, finalReceipt);
console.log(JSON.stringify({
  out: path.relative(projectRoot, receiptPath),
  inputs: finalReceipt.inputs,
  counts: finalReceipt.counts,
  import: finalReceipt.import,
  archive: finalReceipt.archive,
  archive_after: finalReceipt.archive_after,
  classifications: finalReceipt.classifications,
  imported: finalReceipt.imported.map((row) => ({
    part_number: row.part_number,
    marketplace: row.marketplace,
    item_id: row.item_id,
    title: row.title,
    price: row.price ?? row.item_price ?? null,
    ships_to_nl: row.ships_to_nl,
    ships_to_de: row.ships_to_de
  })),
  production_before_import: finalReceipt.production_before_import
}, null, 2));
