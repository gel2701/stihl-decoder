#!/usr/bin/env node
/**
 * scripts/phase123_import_ebay.mjs
 *
 * Phase 123 — add-only import of measured eBay offers into the committed
 * archive through the existing MeasuredOfferImporter, plus a separate,
 * non-duplicating update of existing ACTIVE listings that gained trustworthy
 * shipping evidence for their second destination country (NL or DE).
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import {
  importMeasuredOffers,
  resolveCommittedArchivePath,
  loadProductionBuyableParts,
  loadProductionMarketplaces,
  loadProductionDeliveryMarkets,
  buildArchiveDisplayIndex
} from '../src/affiliate/MeasuredOfferImporter.js';
import {
  toCanonicalEbayOffer,
  saveEbayOfferStoreStreaming,
  loadEbayOfferStore,
  loadEbayStoreSummary,
  ebayOfferKey
} from '../src/affiliate/EbayOfferStore.js';

const outDir = path.join(projectRoot, 'output', 'phase123');
const readJson = filePath => JSON.parse(fs.readFileSync(filePath, 'utf8'));
const writeJson = (filePath, value) => fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
const norm = value => String(value || '').replace(/[^0-9]/g, '');

const runStorePath = path.join(outDir, 'run_store.json');
const snapshotPath = path.join(outDir, 'buyable_before.json');
const archivePath = resolveCommittedArchivePath(projectRoot);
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
  archivePath,
  campaignId,
  includeRunStoreDeltas: true
});

// Phase 123: existing ACTIVE listing gaining delivery proof for the other
// destination country. Same key (item_id + marketplace + part_number), so the
// streaming writer updates the existing record and adds no duplicate ACTIVE.
const sourceByKey = new Map();
for (const offer of (runStore.offers || [])) {
  const canonical = toCanonicalEbayOffer(offer, { campaignId });
  if (!canonical) continue;
  const key = ebayOfferKey(canonical.item_id, canonical.marketplace, canonical.part_number);
  if (key) sourceByKey.set(key, canonical);
}
const archiveBefore = loadEbayOfferStore(archivePath);
const archiveByKey = new Map();
for (const record of archiveBefore.offers || []) {
  const key = ebayOfferKey(record.item_id, record.marketplace, record.part_number);
  if (key) archiveByKey.set(key, record);
}
const upgrades = [];
const upgradeSkipped = [];
for (const [key, incoming] of sourceByKey.entries()) {
  const previous = archiveByKey.get(key);
  if (!previous || String(previous.status || '').toUpperCase() !== 'ACTIVE') continue;
  const previousNl = previous.ships_to_nl === true;
  const previousDe = previous.ships_to_de === true
    && Boolean(previous.shipping_evidence_de && previous.shipping_evidence_de.confirmed === true)
    && Boolean(previous.affiliate_url_de);
  const incomingNl = incoming.ships_to_nl === true;
  const incomingDe = incoming.ships_to_de === true
    && Boolean(incoming.shipping_evidence_de && incoming.shipping_evidence_de.confirmed === true)
    && Boolean(incoming.affiliate_url_de);
  const addsNl = incomingNl && !previousNl;
  const addsDe = incomingDe && !previousDe;
  if (!addsNl && !addsDe) continue;
  if (incomingDe && !incoming.affiliate_url_de) {
    upgradeSkipped.push({ key, reason: 'DE_AFFILIATE_URL_UNAVAILABLE' });
    continue;
  }
  upgrades.push({
    key,
    previous,
    record: {
      ...incoming,
      part_number: previous.part_number,
      marketplace: previous.marketplace,
      item_id: previous.item_id,
      checked_at: incoming.checked_at || previous.checked_at,
      source_update: 'PHASE123_SECOND_COUNTRY_EVIDENCE'
    },
    adds_nl: addsNl,
    adds_de: addsDe
  });
}
let upgradeWrite = { applied: false, reason: 'NO_ACTIVE_UPGRADES' };
if (upgrades.length > 0) {
  const activeBefore = archiveBefore.offers.filter(offer => String(offer.status || '').toUpperCase() === 'ACTIVE').length;
  const result = saveEbayOfferStoreStreaming(archivePath, upgrades.map(upgrade => upgrade.record), { campaignId });
  const summaryAfter = loadEbayStoreSummary(archivePath, { includeRows: false });
  upgradeWrite = {
    applied: true,
    candidates: upgrades.length,
    added: result.added,
    updated: result.updated,
    rejected_by_gate: result.rejected,
    conflicts: result.conflicts,
    active_before: activeBefore,
    active_after: summaryAfter.active,
    active_count_unchanged: summaryAfter.active === activeBefore && result.added === 0
  };
}

const finalReceipt = {
  ...receipt,
  phase123_active_country_upgrades: {
    upgrades_considered: upgrades.length,
    skipped: upgradeSkipped,
    write: upgradeWrite,
    upgrades: upgrades.map(upgrade => ({
      part_number: norm(upgrade.previous.part_number),
      marketplace: upgrade.previous.marketplace,
      item_id: upgrade.previous.item_id,
      adds_nl: upgrade.adds_nl,
      adds_de: upgrade.adds_de,
      shipping_nl_decision: upgrade.record.shipping_nl_decision || null,
      shipping_de_decision: upgrade.record.shipping_de_decision || null,
      shipping_nl_evidence: upgrade.record.shipping_nl_evidence || null,
      shipping_de_evidence: upgrade.record.shipping_de_evidence || null
    }))
  }
};
writeJson(path.join(outDir, 'ebay_import_receipt.json'), finalReceipt);
console.log(JSON.stringify({
  counts: finalReceipt.counts,
  import: finalReceipt.import,
  archive: finalReceipt.archive,
  imported: finalReceipt.imported,
  active_country_upgrades: {
    upgrades_considered: finalReceipt.phase123_active_country_upgrades.upgrades_considered,
    write: finalReceipt.phase123_active_country_upgrades.write
  }
}, null, 2));
