#!/usr/bin/env node
/**
 * scripts/phase132_import_offline.mjs
 *
 * Phase 132 — offline recovery of already accepted eBay offers from older
 * measured run stores that the pre-Phase-131 "one eBay button per part"
 * admission had left out of the committed archive. Uses only the existing
 * production-first, add-only MeasuredOfferImporter; no network calls except
 * the read-only production buyable snapshot and version endpoint.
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
const outDir = path.join(projectRoot, 'output', 'phase132');
const sourceStorePath = path.join(outDir, 'run_store_old_store_candidates.json');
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
const sourceOffers = Array.isArray(sourceDoc.offers) ? sourceDoc.offers : [];
if (sourceOffers.length === 0) throw new Error('Phase 132 old run store candidate file is empty or missing.');
const measured = sourceOffers
  .map((offer) => ({ part_number: offer.part_number, marketplace: offer.marketplace, item_id: offer.item_id }))
  .filter((offer) => offer.part_number && offer.marketplace && offer.item_id);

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

const archiveSummary = loadEbayStoreSummary(archivePath, { includeRows: false });
const versionDoc = await (await fetch(`${BASE}/api/version`, { signal: AbortSignal.timeout(30000) })).json();
const finalReceipt = {
  schema_version: 'phase132-offline-recovery-import-receipt-v1',
  phase: '132',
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
    directly_buyable_parts: (snapshot.buyable_part_numbers || []).length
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
  archive_after: finalReceipt.archive_after
}, null, 2));
