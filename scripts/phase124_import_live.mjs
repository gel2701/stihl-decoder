#!/usr/bin/env node
/**
 * scripts/phase124_import_live.mjs
 *
 * Phase 124 — add-only import of the live-resumed measured eBay offers into
 * the committed archive through the existing MeasuredOfferImporter, plus a
 * separate non-duplicating upgrade of existing ACTIVE listings that gained
 * trustworthy, country-specific shipping evidence for their second market.
 *
 * Production-first admission: the public buyable snapshot is fetched fresh
 * immediately before the import.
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
  toCanonicalEbayOffer,
  saveEbayOfferStoreStreaming,
  loadEbayOfferStore,
  loadEbayStoreSummary,
  ebayOfferKey
} from '../src/affiliate/EbayOfferStore.js';

const CAMPAIGN = '5339245312';
const BASE = 'https://www.stihldecoder.nl';
const liveDir = path.join(projectRoot, 'output', 'phase124', 'live');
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
const norm = value => String(value || '').replace(/[^0-9]/g, '');

if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (process.env.EBAY_EPN_CAMPAIGN_ID !== CAMPAIGN) {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312 for publication.');
  process.exit(2);
}

const runStorePath = path.join(liveDir, 'run_store.json');
const runStore = readJson(runStorePath, { offers: [] });
const measured = (runStore.offers || []).map(offer => ({
  part_number: offer.part_number,
  marketplace: offer.marketplace,
  item_id: offer.item_id
})).filter(offer => offer.part_number && offer.marketplace && offer.item_id);

if (measured.length === 0) {
  const emptyReceipt = {
    schema_version: 'phase124-live-import-receipt-v1',
    phase: '124',
    generated_at: new Date().toISOString(),
    message: 'NO_LIVE_MEASURED_OFFERS',
    counts: { measured_offers: 0, ready_to_activate: 0, needs_evidence: 0, rejected: 0 },
    imported: []
  };
  writeJson(path.join(liveDir, 'ebay_import_receipt.json'), emptyReceipt);
  console.log(JSON.stringify(emptyReceipt, null, 2));
  process.exit(0);
}

const snapshotResponse = await fetch(`${BASE}/api/database-monitor/buyable-parts.json`, {
  signal: AbortSignal.timeout(30000)
});
if (!snapshotResponse.ok) throw new Error(`buyable snapshot HTTP ${snapshotResponse.status}`);
const snapshot = await snapshotResponse.json();
writeJson(path.join(liveDir, 'buyable_before_import.json'), snapshot);

const archivePath = resolveCommittedArchivePath(projectRoot);
const receipt = importMeasuredOffers({
  measured,
  sourceStorePath: runStorePath,
  productionSnapshot: snapshot,
  archivePath,
  campaignId: CAMPAIGN,
  includeRunStoreDeltas: true
});

// Existing ACTIVE listing gaining delivery proof for the other destination
// country. Same key (item_id + marketplace + part_number), so the streaming
// writer updates the existing record and adds no duplicate ACTIVE.
const sourceByKey = new Map();
for (const offer of (runStore.offers || [])) {
  const canonical = toCanonicalEbayOffer(offer, { campaignId: CAMPAIGN });
  if (!canonical) continue;
  const key = ebayOfferKey(canonical.item_id, canonical.marketplace, canonical.part_number);
  if (key) sourceByKey.set(key, canonical);
}
const archiveAfterImport = loadEbayOfferStore(archivePath);
const archiveByKey = new Map();
for (const record of archiveAfterImport.offers || []) {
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
      source_update: 'PHASE124_LIVE_SECOND_COUNTRY_EVIDENCE'
    },
    adds_nl: addsNl,
    adds_de: addsDe
  });
}
let upgradeWrite = { applied: false, reason: 'NO_ACTIVE_UPGRADES' };
if (upgrades.length > 0) {
  const activeBefore = archiveAfterImport.offers.filter(offer => String(offer.status || '').toUpperCase() === 'ACTIVE').length;
  const result = saveEbayOfferStoreStreaming(archivePath, upgrades.map(upgrade => upgrade.record), { campaignId: CAMPAIGN });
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

const archiveSummary = loadEbayStoreSummary(archivePath, { includeRows: false });
const productionCheck = {
  production_commit_at_import: (await (await fetch(`${BASE}/api/version`, { signal: AbortSignal.timeout(30000) })).json()).commit || null,
  snapshot_generated_at: snapshot.generatedAt || null,
  snapshot_directly_buyable_parts: loadProductionBuyableParts(snapshot).size,
  snapshot_marketplaces_for_imported_parts: [...new Set(measured.map(row => norm(row.part_number)))].reduce((acc, part) => {
    const markets = loadProductionMarketplaces(snapshot).get(part);
    if (markets) acc[part] = [...markets].sort();
    return acc;
  }, {}),
  snapshot_delivery_markets_for_imported_parts: [...new Set(measured.map(row => norm(row.part_number)))].reduce((acc, part) => {
    const markets = loadProductionDeliveryMarkets(snapshot).get(part);
    if (markets) acc[part] = [...markets].sort();
    return acc;
  }, {})
};

const finalReceipt = {
  schema_version: 'phase124-live-import-receipt-v1',
  phase: '124',
  ...receipt,
  archive_after_upgrades: {
    active: archiveSummary.active,
    nl: archiveSummary.nl,
    de: archiveSummary.de,
    active_parts: archiveSummary.activeParts.size
  },
  phase124_live_active_country_upgrades: {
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
      shipping_de_decision: upgrade.record.shipping_de_decision || null
    }))
  },
  production_before_import: productionCheck
};
writeJson(path.join(liveDir, 'ebay_import_receipt.json'), finalReceipt);
console.log(JSON.stringify({
  counts: finalReceipt.counts,
  import: finalReceipt.import,
  archive: finalReceipt.archive,
  archive_after_upgrades: finalReceipt.archive_after_upgrades,
  imported: finalReceipt.imported,
  active_country_upgrades: {
    upgrades_considered: finalReceipt.phase124_live_active_country_upgrades.upgrades_considered,
    write: finalReceipt.phase124_live_active_country_upgrades.write
  }
}, null, 2));
