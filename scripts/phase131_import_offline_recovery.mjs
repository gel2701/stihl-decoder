#!/usr/bin/env node
/**
 * scripts/phase131_import_offline_recovery.mjs
 *
 * Phase 131 — production-first, add-only import of the offers recovered
 * offline from the persistent evidence registry (central ledger + Phase 130
 * live REVIEW). Uses the existing MeasuredOfferImporter gate; never removes
 * or overwrites an ACTIVE offer.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import {
  importMeasuredOffers,
  resolveCommittedArchivePath
} from '../src/affiliate/MeasuredOfferImporter.js';
import { loadEbayStoreSummary } from '../src/affiliate/EbayOfferStore.js';

const CAMPAIGN = '5339245312';
const BASE = 'https://www.stihldecoder.nl';
const outDir = path.join(projectRoot, 'output', 'phase131');
const sourceStorePath = path.join(outDir, 'run_store_offline_recovery.json');
const receiptPath = path.join(outDir, 'offline_recovery_import_receipt.json');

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

if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (process.env.EBAY_EPN_CAMPAIGN_ID !== CAMPAIGN) {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312 for publication.');
  process.exit(2);
}

const sourceDoc = readJson(sourceStorePath, { offers: [] });
const measured = (sourceDoc.offers || [])
  .map((offer) => ({ part_number: offer.part_number, marketplace: offer.marketplace, item_id: offer.item_id }))
  .filter((offer) => offer.part_number && offer.marketplace && offer.item_id);
if (measured.length === 0) throw new Error('Offline recovery run store is empty or missing.');

const snapshotResponse = await fetch(`${BASE}/api/database-monitor/buyable-parts.json`, {
  signal: AbortSignal.timeout(30000)
});
if (!snapshotResponse.ok) throw new Error(`buyable snapshot HTTP ${snapshotResponse.status}`);
const snapshot = await snapshotResponse.json();
writeJson(path.join(outDir, 'buyable_before_offline_import.json'), snapshot);

const receipt = importMeasuredOffers({
  measured,
  sourceStorePath,
  productionSnapshot: snapshot,
  archivePath: resolveCommittedArchivePath(projectRoot),
  campaignId: CAMPAIGN,
  includeRunStoreDeltas: false
});
const archiveSummary = loadEbayStoreSummary(resolveCommittedArchivePath(projectRoot), { includeRows: false });
const versionDoc = await (await fetch(`${BASE}/api/version`, { signal: AbortSignal.timeout(30000) })).json();
const finalReceipt = {
  schema_version: 'phase131-offline-recovery-import-receipt-v1',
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
    snapshot_directly_buyable_parts: (snapshot.buyable_part_numbers || []).length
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
  production_before_import: finalReceipt.production_before_import,
  imported: finalReceipt.imported.map((row) => ({
    part_number: row.part_number,
    marketplace: row.marketplace,
    item_id: row.item_id,
    seller_name: row.seller_name,
    new_part: row.new_part
  }))
}, null, 2));
