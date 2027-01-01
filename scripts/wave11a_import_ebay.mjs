#!/usr/bin/env node
/**
 * Wave 11A — production-first, add-only import of measured eBay offers from
 * durable Wave 11A / Wave 10Z-runner checkpoints.
 *
 * - No API acquisition call happens here; only the public production snapshot
 *   and /api/version are read.
 * - Every offer is validated for documented supersession direction (old part ->
 *   successor only), deduplicated, then passed to the existing
 *   MeasuredOfferImporter. No existing ACTIVE offer is changed or removed.
 * - A part that was already buyable in one country can still gain its first NL
 *   or DE buy link from a new Wave 11A offer (coverage expansion).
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

const argValue = (name, fallback) => {
  const args = process.argv.slice(2);
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const eq = args.find(arg => arg.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
};
const outDir = path.resolve(projectRoot, argValue('out-dir', 'output/wave11a/ebay'));
const readJson = (filePath, fallback = null) => {
  try { return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback; } catch { return fallback; }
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

const state = readJson(path.join(outDir, 'acquisition_state.json'), { processed_parts: {} });
const armByPart = new Map(Object.entries(state.processed_parts || {}).map(([part, row]) => [part, row.arm || row.wave10z_stage || row.wave11a_stage || null]));
const baseline = readJson(path.join(projectRoot, 'output/wave11a/prod/buyable_before.json'), null)
  || readJson(path.join(outDir, 'buyable_before_live.json'), null)
  || { buyable_part_numbers: [], delivery_markets_by_part: {} };
const baselineBuyable = new Set((baseline.buyable_part_numbers || []).map(norm));
const baselineMarkets = new Map(Object.entries(baseline.delivery_markets_by_part || {}).map(([part, markets]) => [norm(part), new Set((markets || []).map(market => String(market).toLowerCase()))]));
const offerMarket = offer => {
  const raw = String(offer.marketplace || offer.marketplaceId || '').toUpperCase();
  if (raw === 'EBAY_NL' || raw === 'NL') return 'nl';
  if (raw === 'EBAY_DE' || raw === 'DE') return 'de';
  return null;
};

const selected = [];
const excluded = [];
const perSource = {};
const seenKeys = new Set();

function addFromCheckpoint(part, offer, source) {
  const pn = norm(part);
  if (!perSource[source]) perSource[source] = { selected: 0, excluded: 0 };
  if (pn.length !== 11 || !offer?.item_id) {
    excluded.push({ source, part_number: pn, item_id: offer?.item_id || null, reason: 'INVALID_IDENTITY' });
    perSource[source].excluded += 1;
    return;
  }
  const marketplace = String(offer.marketplace || offer.marketplaceId || '').toUpperCase();
  const key = `${pn}|${marketplace}|${offer.item_id}`;
  if (seenKeys.has(key)) {
    excluded.push({ source, part_number: pn, marketplace, item_id: offer.item_id, reason: 'DUPLICATE_KEY' });
    perSource[source].excluded += 1;
    return;
  }
  let coverageExpansion = false;
  let expansionMarket = null;
  if (baselineBuyable.has(pn)) {
    const market = offerMarket(offer);
    const covered = baselineMarkets.get(pn) || new Set();
    if (market && !covered.has(market)) {
      coverageExpansion = true;
      expansionMarket = market;
    } else {
      excluded.push({ source, part_number: pn, marketplace, item_id: offer.item_id, reason: 'ALREADY_BUYABLE_IN_MARKET_BEFORE_WAVE11A' });
      perSource[source].excluded += 1;
      return;
    }
  }
  if (offer.match_type === 'VERIFIED_REPLACEMENT') {
    const allowed = successorMap.get(pn) || new Set();
    const referenced = new Set([...extractPartNumbers(offer.mpn || ''), ...extractPartNumbers(offer.title || '')]);
    const ok = [...allowed].some(number => referenced.has(number));
    if (!ok) {
      excluded.push({ source, part_number: pn, marketplace, item_id: offer.item_id, reason: 'REVERSE_SUPERSESSION_NOT_REPLACEMENT' });
      perSource[source].excluded += 1;
      return;
    }
  }
  seenKeys.add(key);
  selected.push({
    ...offer,
    part_number: pn,
    wave11a_new_unique: !baselineBuyable.has(pn),
    wave11a_coverage_expansion: coverageExpansion,
    wave11a_expansion_market: expansionMarket,
    marketplace,
    marketplace_id: marketplace,
    marketplaceId: marketplace,
    status: 'ACTIVE',
    decision: 'ACCEPT',
    source: offer.source || `WAVE11A_LIVE_${String(armByPart.get(pn) || 'unknown').toUpperCase().replace(/-/g, '_')}`,
    wave11a_import_source: source,
    wave11a_arm: armByPart.get(pn) || null
  });
  perSource[source].selected += 1;
}

const checkpointDir = path.join(outDir, 'live_checkpoints');
if (fs.existsSync(checkpointDir)) {
  for (const name of fs.readdirSync(checkpointDir).filter(file => /^\d{11}\.json$/.test(file)).sort()) {
    const doc = readJson(path.join(checkpointDir, name));
    if (!doc) continue;
    const part = norm(doc.part_number || name.slice(0, 11));
    const source = `checkpoint:${doc.wave10z_stage || doc.wave11a_stage || 'unknown'}`;
    for (const offer of (doc.candidates?.active || [])) addFromCheckpoint(part, offer, source);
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
  schema_version: 'wave11a-ebay-import-selection-v1',
  generated_at: new Date().toISOString(),
  sources: perSource,
  selected_offers: selected.length,
  selected_new_unique_offers: selected.filter(offer => offer.wave11a_new_unique).length,
  selected_new_unique_parts: [...new Set(selected.filter(offer => offer.wave11a_new_unique).map(offer => norm(offer.part_number)))].sort(),
  selected_coverage_expansion_offers: selected.filter(offer => offer.wave11a_coverage_expansion).length,
  selected_first_nl_parts: [...new Set(selected.filter(offer => offer.wave11a_expansion_market === 'nl').map(offer => norm(offer.part_number)))].sort(),
  selected_first_de_parts: [...new Set(selected.filter(offer => offer.wave11a_expansion_market === 'de').map(offer => norm(offer.part_number)))].sort(),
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
  schema_version: 'wave11a-ebay-import-receipt-v1',
  wave: '11A',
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
    new_part: row.new_part,
    wave11a_arm: row.wave11a_arm || null
  }))
}, null, 2));
