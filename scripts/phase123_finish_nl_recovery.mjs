#!/usr/bin/env node
/**
 * Offline completion of the Phase 123 NL recovery for 00001903421.
 * Reuses the stored registry item detail and the Browse deliveryCountry=NL
 * evidence from the single recovery search; no network calls are made.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { loadEbayOfferStore, saveEbayOfferStoreStreaming } from '../src/affiliate/EbayOfferStore.js';

const PART = '00001903421';
const ITEM = 'v1|306099451117|0';
const outDir = path.join(projectRoot, 'output', 'phase123');
const readJson = filePath => JSON.parse(fs.readFileSync(filePath, 'utf8'));
const writeJson = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
};

if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (process.env.EBAY_EPN_CAMPAIGN_ID !== '5339245312') {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312.');
  process.exit(2);
}

const recovery = readJson(path.join(outDir, 'recovery_nl_00001903421.json'));
const checkpoint = readJson(path.join(outDir, 'recovery_nl_checkpoint_00001903421.json'));
const archivePath = path.join(projectRoot, 'data', 'affiliate', 'ebay_offers.json');
const archive = loadEbayOfferStore(archivePath);
const existing = archive.offers.find(offer => offer.part_number === PART && offer.item_id === ITEM && offer.marketplace === 'EBAY_DE');
if (!existing) throw new Error('Existing DE archive record missing');
if (!existing.shipping_evidence_de?.confirmed) throw new Error('Existing DE shipping evidence missing');

const evidenceRegistry = new EbayEvidenceRegistry({
  path: path.join(projectRoot, 'data', 'affiliate', 'ebay_evidence_registry.json')
});
const detail = evidenceRegistry.get(ITEM);
if (!detail) throw new Error('Registry detail missing');

const reviewRow = (checkpoint.candidates?.review || []).find(row => row.item_id === ITEM);
const nlEvidence = reviewRow?.shipping_nl_evidence;
if (!nlEvidence?.confirmed) throw new Error('NL shipping evidence missing');

const engine = new EbayHighVolumeEngine({
  apiClient: {},
  marketplaces: ['EBAY_NL', 'EBAY_DE'],
  vendors: ['ALL']
});
const workstock = readJson(path.join(outDir, 'commercial_workstock.json'));
const partRow = workstock.candidates.find(row => row.part_number === PART);
const knownPart = {
  part_number: PART,
  description: `${partRow?.part_description || ''} ${partRow?.part_name || ''}`.trim(),
  category: partRow?.part_category || '',
  models: Array.isArray(partRow?.compatible_models) ? partRow.compatible_models : []
};
const classification = engine.classifyPart(PART, [knownPart]);
const item = {
  itemId: ITEM,
  title: detail.title || existing.title,
  mpn: detail.mpn || existing.mpn,
  brand: detail.brand || existing.brand,
  gtin: detail.gtin || existing.gtin,
  seller: { username: detail.seller_name || existing.seller_name },
  price: { value: String(existing.item_price ?? detail.price ?? 0), currency: existing.currency || 'EUR' },
  shippingOptions: Array.isArray(detail.shipping_options) ? detail.shipping_options : [],
  itemAffiliateWebUrl: existing.affiliate_url,
  condition: existing.condition || detail.condition || 'NEW',
  marketplace: 'EBAY_DE',
  item_detail: detail
};
const verdict = engine.evaluateOffer(item, PART, classification, {
  evaluateBothMarkets: true,
  browseDeliveryEvidenceNl: nlEvidence,
  browseDeliveryEvidenceDe: existing.shipping_evidence_de
});
if (verdict.decision !== 'ACCEPT' || !verdict.offer) {
  throw new Error(`Recovery evaluation did not ACCEPT: ${verdict.decision} ${JSON.stringify(verdict.reason_codes)}`);
}
const activeOffer = {
  part_number: PART,
  marketplace: 'EBAY_DE',
  marketplaceId: 'EBAY_DE',
  ...verdict.offer,
  match_type: verdict.match_type,
  decision: 'ACCEPT',
  status: 'ACTIVE',
  source: 'PHASE123_NL_RECOVERY',
  commercial_priority: { group: 'P1', rank: partRow?.rank ?? null }
};
const runStoreWrite = saveEbayOfferStoreStreaming(
  path.join(outDir, 'recovery_nl_run_store.json'),
  [activeOffer],
  { campaignId: process.env.EBAY_EPN_CAMPAIGN_ID }
);
const archiveWrite = saveEbayOfferStoreStreaming(
  archivePath,
  [activeOffer],
  { campaignId: process.env.EBAY_EPN_CAMPAIGN_ID }
);
const updated = loadEbayOfferStore(archivePath).offers.find(offer => offer.part_number === PART && offer.item_id === ITEM && offer.marketplace === 'EBAY_DE');

writeJson(path.join(outDir, 'recovery_nl_00001903421.json'), {
  ...recovery,
  offline_completion: {
    completed_at: new Date().toISOString(),
    network_calls: 0,
    detail_source: 'EUR-REGISTRY-REUSE',
    decision: verdict.decision,
    match_type: verdict.match_type,
    reason_codes: verdict.reason_codes
  },
  decision: verdict.decision,
  active_count: 1,
  review: [],
  active: [{
    part_number: PART,
    marketplace: 'EBAY_DE',
    item_id: ITEM,
    title: activeOffer.title,
    mpn: activeOffer.mpn,
    brand: activeOffer.brand,
    match_type: activeOffer.match_type,
    ships_to_nl: activeOffer.ships_to_nl,
    ships_to_de: activeOffer.ships_to_de,
    shipping_status: activeOffer.shipping_status,
    shipping_status_de: activeOffer.shipping_status_de,
    shipping_nl_decision: activeOffer.shipping_nl_decision,
    shipping_de_decision: activeOffer.shipping_de_decision,
    shipping_nl_evidence: activeOffer.shipping_nl_evidence,
    shipping_de_evidence: activeOffer.shipping_de_evidence,
    affiliate_url: activeOffer.affiliate_url
  }],
  archive_write: {
    added: archiveWrite.added,
    updated: archiveWrite.updated,
    rejected: archiveWrite.rejected,
    conflicts: archiveWrite.conflicts
  },
  run_store_write: {
    added: runStoreWrite.added,
    updated: runStoreWrite.updated,
    rejected: runStoreWrite.rejected,
    conflicts: runStoreWrite.conflicts
  }
});
console.log(JSON.stringify({
  part: PART,
  decision: verdict.decision,
  ships_to_nl: updated.ships_to_nl,
  ships_to_de: updated.ships_to_de,
  shipping_status: updated.shipping_status,
  shipping_status_de: updated.shipping_status_de,
  archive_write: { added: archiveWrite.added, updated: archiveWrite.updated },
  network_calls: 0
}, null, 2));
