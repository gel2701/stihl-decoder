#!/usr/bin/env node
/**
 * scripts/phase121_import_ebay.mjs
 *
 * Phase 121 — import the measured eBay offers from the Phase 121 run store into
 * the committed archive through the existing MeasuredOfferImporter. The importer
 * re-checks the full gate, production admission, duplicate keys and display
 * slots; it is add-only and never touches the persistent store directly.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { importMeasuredOffers, resolveCommittedArchivePath } from '../src/affiliate/MeasuredOfferImporter.js';

const outDir = path.join(projectRoot, 'output', 'phase121');
const readJson = filePath => JSON.parse(fs.readFileSync(filePath, 'utf8'));
const writeJson = (filePath, value) => fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');

const runStorePath = path.join(outDir, 'run_store.json');
const snapshotPath = path.join(outDir, 'buyable_before.json');
const runStore = readJson(runStorePath);
const snapshot = readJson(snapshotPath);
const campaignId = process.env.EBAY_EPN_CAMPAIGN_ID || runStore.campaign_id;
if (campaignId !== '5339245312') throw new Error('Unexpected EBAY_EPN_CAMPAIGN_ID');

const measured = (runStore.offers || []).map(offer => ({
  part_number: offer.part_number,
  marketplace: offer.marketplace,
  item_id: offer.item_id
}));

const receipt = importMeasuredOffers({
  measured,
  sourceStorePath: runStorePath,
  productionSnapshot: snapshot,
  archivePath: resolveCommittedArchivePath(projectRoot),
  campaignId,
  includeRunStoreDeltas: true
});
writeJson(path.join(outDir, 'ebay_import_receipt.json'), receipt);
console.log(JSON.stringify({
  counts: receipt.counts,
  import: receipt.import,
  archive: receipt.archive,
  imported: receipt.imported
}, null, 2));
