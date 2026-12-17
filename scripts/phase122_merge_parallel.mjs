#!/usr/bin/env node
/**
 * scripts/phase122_merge_parallel.mjs
 *
 * Merges the per-batch run stores and evidence registries written by the
 * parallel Phase 122 acquisition workers into the canonical Phase 122 run
 * store and the shared evidence registry. Add-only; existing records win.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { saveEbayOfferStoreStreaming, loadEbayStoreSummary } from '../src/affiliate/EbayOfferStore.js';

const outDir = path.join(projectRoot, 'output', 'phase122');
const parallelDir = path.join(outDir, 'parallel');
const mainRunStore = path.join(outDir, 'run_store.json');
const evidencePath = path.join(projectRoot, 'data', 'affiliate', 'ebay_evidence_registry.json');
const campaignId = process.env.EBAY_EPN_CAMPAIGN_ID || '5339245312';
if (campaignId !== '5339245312') throw new Error('Unexpected EBAY_EPN_CAMPAIGN_ID');

const readJson = filePath => JSON.parse(fs.readFileSync(filePath, 'utf8'));
const offers = [];
const seen = new Set();
const addOffers = (filePath) => {
  if (!fs.existsSync(filePath)) return 0;
  const doc = readJson(filePath);
  let added = 0;
  for (const offer of (doc.offers || [])) {
    const key = `${String(offer.part_number || '').replace(/[^0-9]/g, '')}|${String(offer.marketplace || '').toUpperCase()}|${offer.item_id}`;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    offers.push(offer);
    added += 1;
  }
  return added;
};

const mainBefore = loadEbayStoreSummary(mainRunStore, { includeRows: false });
addOffers(mainRunStore);
const parallelFiles = fs.existsSync(parallelDir)
  ? fs.readdirSync(parallelDir).filter(name => /^run_store_\d+\.json$/.test(name)).sort()
  : [];
let parallelOffers = 0;
for (const name of parallelFiles) parallelOffers += addOffers(path.join(parallelDir, name));
const write = offers.length > 0
  ? saveEbayOfferStoreStreaming(mainRunStore, offers, { campaignId })
  : { added: 0, updated: 0, preserved: 0, rejected: 0, conflicts: 0 };
const mainAfter = loadEbayStoreSummary(mainRunStore, { includeRows: false });

const registry = new EbayEvidenceRegistry({ path: evidencePath });
let mergedEvidence = 0;
for (const name of parallelFiles) {
  const evidenceFile = path.join(parallelDir, name.replace('run_store_', 'evidence_'));
  if (!fs.existsSync(evidenceFile)) continue;
  const doc = readJson(evidenceFile);
  for (const [itemId, record] of Object.entries(doc.items || {})) {
    const current = registry.items.get(itemId);
    const currentAt = Date.parse(current?.fetched_at || '') || 0;
    const nextAt = Date.parse(record?.fetched_at || '') || 0;
    if (!current || nextAt >= currentAt) {
      registry.items.set(itemId, record);
      mergedEvidence += 1;
    }
  }
}
registry.save();

console.log(JSON.stringify({
  run_store: {
    path: 'output/phase122/run_store.json',
    active_before: mainBefore.active,
    active_after: mainAfter.active,
    active_parts_after: mainAfter.activeParts.size,
    parallel_files: parallelFiles.length,
    parallel_offers: parallelOffers,
    write
  },
  evidence_registry: {
    path: 'data/affiliate/ebay_evidence_registry.json',
    item_count: registry.items.size,
    merged_records: mergedEvidence
  }
}, null, 2));
