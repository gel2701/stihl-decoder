#!/usr/bin/env node
/**
 * scripts/phase131_import_search.mjs
 *
 * Phase 131 — production-first, add-only import of the gated ACCEPT offers
 * from the Phase 131 resumed live acquisition (Priority D checkpoints).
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
const sourceStorePath = path.join(outDir, 'run_store_search.json');
const receiptPath = path.join(outDir, 'search_import_receipt.json');

if (fs.existsSync(path.join(projectRoot, '.env'))) process.loadEnvFile(path.join(projectRoot, '.env'));
if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (process.env.EBAY_EPN_CAMPAIGN_ID !== CAMPAIGN) {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312 for publication.');
  process.exit(2);
}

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

const sourceDoc = readJson(sourceStorePath, { offers: [] });
const measured = (sourceDoc.offers || [])
  .map((offer) => ({ part_number: offer.part_number, marketplace: offer.marketplace, item_id: offer.item_id }))
  .filter((offer) => offer.part_number && offer.marketplace && offer.item_id);
if (measured.length === 0) throw new Error('Phase 131 search run store is empty or missing.');

const snapshotResponse = await fetch(`${BASE}/api/database-monitor/buyable-parts.json`, {
  signal: AbortSignal.timeout(30000)
});
if (!snapshotResponse.ok) throw new Error(`buyable snapshot HTTP ${snapshotResponse.status}`);
const snapshot = await snapshotResponse.json();
writeJson(path.join(outDir, 'buyable_before_search_import.json'), snapshot);

const archivePath = resolveCommittedArchivePath(projectRoot);
const receipt = importMeasuredOffers({
  measured,
  sourceStorePath,
  productionSnapshot: snapshot,
  archivePath,
  campaignId: CAMPAIGN,
  includeRunStoreDeltas: false
});
const archiveSummary = loadEbayStoreSummary(archivePath, { includeRows: true });
const versionDoc = await (await fetch(`${BASE}/api/version`, { signal: AbortSignal.timeout(30000) })).json();
const finalReceipt = {
  schema_version: 'phase131-search-import-receipt-v1',
  phase: '131',
  generated_at: new Date().toISOString(),
  inputs: {
    source_store: path.relative(projectRoot, sourceStorePath),
    measured_offers: measured.length
  },
  ...receipt,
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
  imported: finalReceipt.imported.map((row) => ({
    part_number: row.part_number,
    marketplace: row.marketplace,
    item_id: row.item_id,
    seller_name: row.seller_name,
    new_part: row.new_part,
    ships_to_nl: row.ships_to_nl,
    ships_to_de: row.ships_to_de,
    title: row.title,
    item_price: row.item_price,
    shipping_cost_nl: row.shipping_cost_nl
  }))
}, null, 2));
