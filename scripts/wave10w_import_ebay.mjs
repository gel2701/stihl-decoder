#!/usr/bin/env node
/**
 * Wave 10W — production-first, add-only import of the measured eBay offers.
 *
 * Combines offline recovery, official-kit recovery, supersession and
 * comparative-arm run stores, applies the documented supersession direction
 * (old part -> successor only), then uses the existing MeasuredOfferImporter.
 * The public buyable snapshot is fetched fresh immediately before import.
 * No existing ACTIVE offer is changed or removed.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import {
  importMeasuredOffers,
  resolveCommittedArchivePath,
  loadProductionBuyableParts
} from '../src/affiliate/MeasuredOfferImporter.js';
import { loadEbayStoreSummary, saveEbayOfferStoreStreaming } from '../src/affiliate/EbayOfferStore.js';
import { extractPartNumbers } from '../src/affiliate/OfferEvidenceMatcher.js';

const CAMPAIGN = '5339245312';
const BASE = 'https://www.stihldecoder.nl';
const DRY_RUN = process.argv.includes('--dry-run');
if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (process.env.EBAY_EPN_CAMPAIGN_ID !== CAMPAIGN) {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312 for publication.');
  process.exit(2);
}

const outDir = path.join(projectRoot, 'output/wave10w/ebay');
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
const norm = value => String(value || '').replace(/\D/g, '');

const supersessionsDoc = readJson(path.join(projectRoot, 'data/parts_supersessions.json'), { relations: [] });
const successorMap = new Map();
for (const relation of (supersessionsDoc.relations || [])) {
  if (relation?.provenance_status !== 'PROVENANCE_RECONFIRMED' || relation?.public_active !== true) continue;
  const from = norm(relation.from_part);
  const to = norm(relation.to_part);
  if (from.length !== 11 || to.length !== 11 || from === to) continue;
  if (!successorMap.has(from)) successorMap.set(from, new Set());
  successorMap.get(from).add(to);
}

const stores = [
  { source: 'offline_recovery', file: path.join(outDir, 'run_store_offline_recovery.json') },
  { source: 'kit_recovery', file: path.join(outDir, 'run_store_kit_recovery.json') },
  { source: 'supersession', file: path.join(outDir, 'run_store_supersession.json') },
  { source: 'arm_a', file: path.join(outDir, 'run_store_arm_a.json') },
  { source: 'arm_b', file: path.join(outDir, 'run_store_arm_b.json') }
];

const selected = [];
const excluded = [];
const seenKeys = new Set();
const perSource = {};
for (const { source, file } of stores) {
  const doc = readJson(file, { offers: [] });
  const offers = Array.isArray(doc.offers) ? doc.offers : [];
  perSource[source] = { file: path.relative(projectRoot, file), offers: offers.length, selected: 0, excluded: 0 };
  for (const offer of offers) {
    const part = norm(offer.part_number);
    const key = `${part}|${String(offer.marketplace || '').toUpperCase()}|${offer.item_id}`;
    if (seenKeys.has(key)) {
      excluded.push({ source, part_number: part, marketplace: offer.marketplace, item_id: offer.item_id, reason: 'DUPLICATE_KEY' });
      perSource[source].excluded += 1;
      continue;
    }
    if (offer.match_type === 'VERIFIED_REPLACEMENT') {
      const allowed = successorMap.get(part) || new Set();
      const referenced = new Set([...extractPartNumbers(offer.mpn || ''), ...extractPartNumbers(offer.title || '')]);
      const ok = [...allowed].some(number => referenced.has(number));
      if (!ok) {
        excluded.push({ source, part_number: part, marketplace: offer.marketplace, item_id: offer.item_id, reason: 'REVERSE_SUPERSESSION_NOT_REPLACEMENT' });
        perSource[source].excluded += 1;
        continue;
      }
    }
    seenKeys.add(key);
    selected.push({ ...offer, wave10w_import_source: source });
    perSource[source].selected += 1;
  }
}

const combinedStorePath = path.join(outDir, 'run_store_import.json');
fs.rmSync(combinedStorePath, { force: true });
if (selected.length > 0) {
  saveEbayOfferStoreStreaming(combinedStorePath, selected, { campaignId: CAMPAIGN });
}
const measured = selected.map(offer => ({
  part_number: offer.part_number,
  marketplace: offer.marketplace,
  item_id: offer.item_id
}));
const selectionDoc = {
  schema_version: 'wave10w-ebay-import-selection-v1',
  generated_at: new Date().toISOString(),
  sources: perSource,
  selected_offers: selected.length,
  selected_parts: [...new Set(selected.map(offer => norm(offer.part_number)))].sort(),
  excluded,
  combined_store: path.relative(projectRoot, combinedStorePath)
};
writeJson(path.join(outDir, 'import_selection.json'), selectionDoc);

if (measured.length === 0 || DRY_RUN) {
  console.log(JSON.stringify(selectionDoc, null, 2));
  process.exit(0);
}

const snapshotResponse = await fetch(`${BASE}/api/database-monitor/buyable-parts.json`, { signal: AbortSignal.timeout(30000) });
if (!snapshotResponse.ok) throw new Error(`buyable snapshot HTTP ${snapshotResponse.status}`);
const snapshot = await snapshotResponse.json();
writeJson(path.join(outDir, 'buyable_before_import.json'), snapshot);

const archivePath = resolveCommittedArchivePath(projectRoot);
const summaryBefore = loadEbayStoreSummary(archivePath, { includeRows: false });
const receipt = importMeasuredOffers({
  measured,
  sourceStorePath: combinedStorePath,
  productionSnapshot: snapshot,
  archivePath,
  campaignId: CAMPAIGN,
  includeRunStoreDeltas: false
});
const archiveSummary = loadEbayStoreSummary(archivePath, { includeRows: false });
const versionDoc = await (await fetch(`${BASE}/api/version`, { signal: AbortSignal.timeout(30000) })).json();
const finalReceipt = {
  schema_version: 'wave10w-ebay-import-receipt-v1',
  wave: '10W',
  generated_at: new Date().toISOString(),
  selection: path.relative(projectRoot, path.join(outDir, 'import_selection.json')),
  ...receipt,
  archive_before_import: {
    active: summaryBefore.active,
    nl: summaryBefore.nl,
    de: summaryBefore.de,
    active_parts: summaryBefore.activeParts.size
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
    snapshot_directly_buyable_parts: loadProductionBuyableParts(snapshot).size
  }
};
writeJson(path.join(outDir, 'ebay_import_receipt.json'), finalReceipt);
console.log(JSON.stringify({
  selection: selectionDoc,
  out: path.relative(projectRoot, path.join(outDir, 'ebay_import_receipt.json')),
  counts: finalReceipt.counts,
  import: finalReceipt.import,
  archive: finalReceipt.archive,
  archive_after: finalReceipt.archive_after,
  production_before_import: finalReceipt.production_before_import,
  imported: (finalReceipt.imported || []).map(row => ({
    part_number: row.part_number,
    marketplace: row.marketplace,
    item_id: row.item_id,
    match_type: row.match_type,
    new_part: row.new_part
  }))
}, null, 2));
