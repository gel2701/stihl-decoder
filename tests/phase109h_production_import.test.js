/**
 * tests/phase109h_production_import.test.js
 *
 * Phase 109H/109I — the explicit import path from an externally measured batch
 * into the committed archive. The tests pin the five classifications, the
 * add-only behaviour, the evidence gate, the display-slot rule for extra offers
 * on parts that already sell, and idempotency.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  IMPORT_CLASSIFICATIONS,
  classifyMeasuredOffer,
  collectProductionNewRecords,
  importMeasuredOffers,
  loadProductionBuyableParts,
  loadProductionMarketplaces,
  measureDisplaySlot,
  buildArchiveDisplayIndex
} from '../src/affiliate/MeasuredOfferImporter.js';
import { loadEbayStoreSummary, saveEbayOfferStoreStreaming } from '../src/affiliate/EbayOfferStore.js';

const CAMPAIGN = '5339245312';

function makeOffer(partNumber, itemId, marketplace = 'EBAY_NL', extra = {}) {
  const domain = marketplace === 'EBAY_DE' ? 'www.ebay.de' : 'www.ebay.nl';
  return {
    part_number: partNumber,
    item_id: itemId,
    marketplace,
    marketplaceId: marketplace,
    decision: 'ACCEPT',
    status: 'ACTIVE',
    match_type: 'EXACT_MPN',
    title: `Original STIHL ${partNumber} Ersatzteil`,
    mpn: partNumber,
    brand: 'STIHL',
    seller_name: 'importer_seller',
    affiliate_url: `https://${domain}/itm/123456789?campid=${CAMPAIGN}`,
    item_price: 19.95,
    currency: 'EUR',
    ships_to_nl: true,
    shipping_status: 'SHIPS_TO_NL_CONFIRMED',
    shipping_cost_nl: 4.95,
    ...extra
  };
}

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'p109h-'));
}

function seedArchive(filePath, offers = []) {
  if (!fs.existsSync(filePath)) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify({ schema_version: '1.0.0', offers: [] }, null, 2));
  }
  if (offers.length) saveEbayOfferStoreStreaming(filePath, offers, { campaignId: CAMPAIGN });
  return filePath;
}

test('classifies the identical listing as ALREADY_ACTIVE', () => {
  const dir = tmpDir();
  const archivePath = seedArchive(path.join(dir, 'archive', 'ebay_offers.json'), [makeOffer('11231201613', 'v1|1|0')]);
  const result = classifyMeasuredOffer({
    measured: { part_number: '11231201613', marketplace: 'EBAY_NL', item_id: 'v1|1|0' },
    sourceRecord: makeOffer('11231201613', 'v1|1|0'),
    productionParts: new Set(['11231201613']),
    archiveIndex: buildArchiveDisplayIndex(archivePath),
    campaignId: CAMPAIGN
  });
  assert.equal(result.classification, IMPORT_CLASSIFICATIONS.ALREADY_ACTIVE);
  assert.equal(result.reason, 'SAME_LISTING_ALREADY_ACTIVE');
});

test('classifies a new listing for a buyable part as PART_ALREADY_BUYABLE', () => {
  const result = classifyMeasuredOffer({
    measured: { part_number: '11231201613', marketplace: 'EBAY_NL', item_id: 'v1|2|0' },
    sourceRecord: makeOffer('11231201613', 'v1|2|0'),
    productionParts: new Set(['11231201613']),
    campaignId: CAMPAIGN
  });
  assert.equal(result.classification, IMPORT_CLASSIFICATIONS.PART_ALREADY_BUYABLE);
  assert.equal(result.reason, 'OEM_OFFER_PREFERRED');
});

test('classifies a gated offer for a production-missing part as READY_TO_ACTIVATE', () => {
  const result = classifyMeasuredOffer({
    measured: { part_number: '11231201613', marketplace: 'EBAY_NL', item_id: 'v1|3|0' },
    sourceRecord: makeOffer('11231201613', 'v1|3|0'),
    productionParts: new Set(),
    campaignId: CAMPAIGN
  });
  assert.equal(result.classification, IMPORT_CLASSIFICATIONS.READY_TO_ACTIVATE);
  assert.equal(result.reason, null);
});

test('classifies a missing evidence record as NEEDS_EVIDENCE, never as REJECTED', () => {
  const result = classifyMeasuredOffer({
    measured: { part_number: '11231201613', marketplace: 'EBAY_NL', item_id: 'v1|4|0' },
    sourceRecord: null,
    productionParts: new Set(),
    campaignId: CAMPAIGN
  });
  assert.equal(result.classification, IMPORT_CLASSIFICATIONS.NEEDS_EVIDENCE);
  assert.equal(result.reason, 'EVIDENCE_RECORD_NOT_STORED');
});

test('an offer that fails the delivery gate stays NEEDS_EVIDENCE', () => {
  const result = classifyMeasuredOffer({
    measured: { part_number: '11231201613', marketplace: 'EBAY_NL', item_id: 'v1|5|0' },
    sourceRecord: makeOffer('11231201613', 'v1|5|0', 'EBAY_NL', { ships_to_nl: false, shipping_status: 'SHIPPING_UNKNOWN' }),
    productionParts: new Set(),
    campaignId: CAMPAIGN
  });
  assert.equal(result.classification, IMPORT_CLASSIFICATIONS.NEEDS_EVIDENCE);
  assert.equal(result.reason, 'EXISTING_GATE_NOT_PASSED');
});

test('REJECTED only on a proven contradiction', () => {
  const wrongPart = classifyMeasuredOffer({
    measured: { part_number: '11231201613', marketplace: 'EBAY_NL', item_id: 'v1|6|0' },
    sourceRecord: makeOffer('11231201699', 'v1|6|0'),
    productionParts: new Set(),
    campaignId: CAMPAIGN
  });
  assert.equal(wrongPart.classification, IMPORT_CLASSIFICATIONS.REJECTED);
  assert.equal(wrongPart.reason, 'PART_NUMBER_CONTRADICTION');

  const wrongMarket = classifyMeasuredOffer({
    measured: { part_number: '11231201613', marketplace: 'EBAY_NL', item_id: 'v1|7|0' },
    sourceRecord: makeOffer('11231201613', 'v1|7|0', 'EBAY_DE'),
    productionParts: new Set(),
    campaignId: CAMPAIGN
  });
  assert.equal(wrongMarket.classification, IMPORT_CLASSIFICATIONS.REJECTED);
  assert.equal(wrongMarket.reason, 'MARKETPLACE_CONTRADICTION');
});

test('a second aftermarket offer on the same marketplace is not visible', () => {
  const dir = tmpDir();
  const archivePath = seedArchive(path.join(dir, 'archive', 'ebay_offers.json'), [
    makeOffer('11231201613', 'v1|10|0', 'EBAY_NL', { brand: 'Nachbau', title: 'STIHL passend 1123 120 1613' })
  ]);
  const archiveIndex = buildArchiveDisplayIndex(archivePath);
  const slot = measureDisplaySlot({
    part: '11231201613',
    offer: makeOffer('11231201613', 'v1|11|0', 'EBAY_NL', { brand: 'Ander merk', title: 'STIHL 1123 120 1613' }),
    archiveIndex,
    productionMarketplaces: new Map([['11231201613', new Set(['ebay.nl'])]])
  });
  assert.equal(slot.visible, false);
  assert.equal(slot.reason, 'EBAY_BUTTON_ALREADY_PRESENT');
});

test('a genuine STIHL offer upgrades an aftermarket slot and is imported', () => {
  const dir = tmpDir();
  const storePath = seedArchive(path.join(dir, 'run', 'ebay_offers.json'), [
    makeOffer('11231201613', 'v1|20|0', 'EBAY_NL', { brand: 'STIHL' })
  ]);
  const archivePath = seedArchive(path.join(dir, 'archive', 'ebay_offers.json'), [
    makeOffer('11231201613', 'v1|21|0', 'EBAY_NL', { brand: 'Nachbau', title: 'STIHL passend 1123 120 1613' })
  ]);
  const receipt = importMeasuredOffers({
    measured: [{ part_number: '11231201613', marketplace: 'EBAY_NL', item_id: 'v1|20|0' }],
    sourceStorePath: storePath,
    productionSnapshot: {
      buyable_part_numbers: ['11231201613'],
      marketplace_by_part: { '11231201613': ['ebay.nl'] }
    },
    archivePath,
    campaignId: CAMPAIGN,
    includeRunStoreDeltas: false
  });
  assert.equal(receipt.counts.part_already_buyable, 1);
  assert.equal(receipt.counts.extra_offer_visible, 1);
  assert.equal(receipt.import.records_selected, 1);
  assert.equal(receipt.import.extra_offers_on_buyable_parts, 1);
  assert.equal(receipt.import.expected_new_production_parts, 0);
  assert.equal(receipt.import.verified, true);
});

test('a distinct eBay offer on another marketplace is imported as a verified alternative', () => {
  const dir = tmpDir();
  const storePath = seedArchive(path.join(dir, 'run', 'ebay_offers.json'), [
    makeOffer('11231201613', 'v1|30|0', 'EBAY_DE', {
      brand: 'Nachbau',
      title: 'STIHL passend 1123 120 1613 Nachbau',
      ships_to_nl: false,
      shipping_status: 'SHIPPING_UNKNOWN',
      ships_to_de: true,
      shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
      shipping_evidence_de: { confirmed: true, confirmed_at: '2026-12-13T00:00:00.000Z', destination: '10115' }
    })
  ]);
  const archivePath = seedArchive(path.join(dir, 'archive', 'ebay_offers.json'), [
    makeOffer('11231201613', 'v1|31|0', 'EBAY_NL', { brand: 'Nachbau', title: 'STIHL passend 1123 120 1613' })
  ]);
  const receipt = importMeasuredOffers({
    measured: [{ part_number: '11231201613', marketplace: 'EBAY_DE', item_id: 'v1|30|0' }],
    sourceStorePath: storePath,
    productionSnapshot: {
      buyable_part_numbers: ['11231201613'],
      marketplace_by_part: { '11231201613': ['ebay.nl'] }
    },
    archivePath,
    campaignId: CAMPAIGN,
    includeRunStoreDeltas: false
  });
  assert.equal(receipt.counts.extra_offer_visible, 1, 'a second marketplace is a distinct buy option');
  assert.equal(receipt.counts.extra_offer_slot_filled, 0);
  assert.equal(receipt.import.records_selected, 1);
});

test('import writes only production-missing records and preserves existing ones', () => {
  const dir = tmpDir();
  const storePath = path.join(dir, 'run', 'ebay_offers.json');
  const archivePath = path.join(dir, 'archive', 'ebay_offers.json');
  seedArchive(storePath, [
    makeOffer('11231201613', 'v1|40|0'),
    makeOffer('11231201614', 'v1|41|0', 'EBAY_NL', { brand: 'Nachbau', title: 'STIHL passend 1123 120 1614' })
  ]);
  seedArchive(archivePath, [makeOffer('00009990601', 'v1|99|0')]);

  const receipt = importMeasuredOffers({
    measured: [
      { part_number: '11231201613', marketplace: 'EBAY_NL', item_id: 'v1|40|0' },
      { part_number: '11231201614', marketplace: 'EBAY_NL', item_id: 'v1|41|0' }
    ],
    sourceStorePath: storePath,
    productionSnapshot: {
      buyable_part_numbers: ['00009990601', '11231201614'],
      marketplace_by_part: { '00009990601': ['ebay.nl'], '11231201614': ['ebay.nl'] }
    },
    archivePath,
    campaignId: CAMPAIGN
  });

  assert.equal(receipt.counts.ready_to_activate, 1);
  assert.equal(receipt.counts.part_already_buyable, 1);
  assert.equal(receipt.counts.extra_offer_visible, 1, 'a distinct extra offer on a production-buyable part stays reachable');
  assert.equal(receipt.import.added, 2);
  assert.equal(receipt.import.verified, true);
  assert.equal(receipt.import.expected_new_production_parts, 1);

  const summary = loadEbayStoreSummary(archivePath, { includeRows: true });
  assert.equal(summary.active, 3);
  assert.ok(summary.activeParts.has('00009990601'), 'existing production offer must survive');
  assert.ok(summary.activeParts.has('11231201613'));
  assert.ok(summary.activeParts.has('11231201614'), 'the separately gated extra offer is added add-only');

  // Idempotent: the same input adds nothing the second time.
  const again = importMeasuredOffers({
    measured: [{ part_number: '11231201613', marketplace: 'EBAY_NL', item_id: 'v1|40|0' }],
    sourceStorePath: storePath,
    productionSnapshot: { buyable_part_numbers: ['00009990601', '11231201614'] },
    archivePath,
    campaignId: CAMPAIGN
  });
  assert.equal(again.import.added, 0);
  assert.equal(again.import.verified_active_after, 3);
});

test('collectProductionNewRecords returns only ACTIVE records for unknown parts', () => {
  const dir = tmpDir();
  const storePath = seedArchive(path.join(dir, 'run', 'ebay_offers.json'), [
    makeOffer('11231201613', 'v1|50|0'),
    makeOffer('11231201614', 'v1|51|0')
  ]);
  const records = collectProductionNewRecords(storePath, new Set(['11231201614']));
  assert.equal(records.length, 1);
  assert.equal(records[0].part_number, '11231201613');
});

test('loadProductionBuyableParts normalizes both array and document shapes', () => {
  assert.deepEqual([...loadProductionBuyableParts(['1123 120 1613'])], ['11231201613']);
  assert.deepEqual([...loadProductionBuyableParts({ buyable_part_numbers: ['11231201613', 'bad'] })], ['11231201613']);
});

test('loadProductionMarketplaces reads the per-part marketplace map', () => {
  const map = loadProductionMarketplaces({
    buyable_part_numbers: ['11231201613'],
    marketplace_by_part: { '1123 120 1613': ['ebay.nl', 'ebay.de'] }
  });
  assert.deepEqual([...map.get('11231201613')], ['ebay.nl', 'ebay.de']);
});

test('a gate-failing record is never written by the importer', () => {
  const dir = tmpDir();
  const storePath = seedArchive(path.join(dir, 'run', 'ebay_offers.json'), [
    makeOffer('11231201613', 'v1|60|0', 'EBAY_NL', { ships_to_nl: false, shipping_status: 'SHIPPING_UNKNOWN' })
  ]);
  const archivePath = seedArchive(path.join(dir, 'archive', 'ebay_offers.json'));
  const receipt = importMeasuredOffers({
    measured: [{ part_number: '11231201613', marketplace: 'EBAY_NL', item_id: 'v1|60|0' }],
    sourceStorePath: storePath,
    productionSnapshot: { buyable_part_numbers: [] },
    archivePath,
    campaignId: CAMPAIGN,
    includeRunStoreDeltas: false
  });
  assert.equal(receipt.import.applied, false);
  assert.equal(receipt.counts.needs_evidence, 1);
  assert.equal(loadEbayStoreSummary(archivePath).active, 0);
});
