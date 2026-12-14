import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PRIORITY,
  buildCandidateDeliveryPackage,
  classifyCommercialPriority,
  detectGtinConflicts,
  evidenceFields,
  groupAlternativeAsins,
  isMaintenanceSection,
  isRepairSection,
  isServiceKitSection,
  normalizeMarketKey
} from '../src/affiliate/AmazonEvidenceExpansion.js';

test('Wave 10D §4: the commercial priority follows the owner order', () => {
  const noBuyLink = classifyCommercialPriority({
    partNumber: '11230302016',
    productionMarkets: [],
    ebayMarkets: [],
    amazonMarkets: [],
    productionAvailable: true
  });
  assert.equal(noBuyLink.primary_priority, PRIORITY.P1_NO_BUY_LINK);

  const ebayOnly = classifyCommercialPriority({
    partNumber: '11230302016',
    productionMarkets: ['ebay.nl'],
    ebayMarkets: ['nl'],
    amazonMarkets: [],
    productionAvailable: true
  });
  assert.equal(ebayOnly.primary_priority, PRIORITY.P2_EBAY_WITHOUT_AMAZON);

  const nlOnly = classifyCommercialPriority({
    partNumber: '11230302016',
    productionMarkets: ['amazon.nl', 'ebay.nl'],
    ebayMarkets: ['nl'],
    amazonMarkets: ['amazon.nl'],
    productionAvailable: true
  });
  assert.equal(nlOnly.primary_priority, PRIORITY.P3_NL_WITHOUT_DE);

  const gsc = classifyCommercialPriority({
    partNumber: '11230302016',
    productionMarkets: ['ebay.nl', 'ebay.de'],
    ebayMarkets: ['nl', 'de'],
    amazonMarkets: [],
    gscPriorityModels: ['ms_440'],
    productionAvailable: true
  });
  assert.equal(gsc.primary_priority, PRIORITY.P2_EBAY_WITHOUT_AMAZON);
  assert.ok(gsc.priorities.some(tag => tag.priority === PRIORITY.P4_GSC_PRIORITY_MODEL));

  const serviceKit = classifyCommercialPriority({
    partNumber: '11230302016',
    productionMarkets: ['amazon.nl', 'amazon.de'],
    sections: ['Service Kit 25'],
    productionAvailable: true
  });
  assert.equal(serviceKit.primary_priority, PRIORITY.P7_SERVICE_KIT);
});

test('Wave 10D §4: without a live snapshot no buy-link priority is claimed', () => {
  const result = classifyCommercialPriority({
    partNumber: '11230302016',
    productionMarkets: [],
    ebayMarkets: [],
    productionAvailable: false,
    sections: ['Luftfilter']
  });
  assert.equal(result.primary_priority, PRIORITY.P5_MAINTENANCE_PART);
  assert.ok(!result.priorities.some(tag => tag.priority <= PRIORITY.P3_NL_WITHOUT_DE));
});

test('Wave 10D §4: section keywords stay conservative', () => {
  assert.equal(isServiceKitSection('Service Kit 25'), true);
  assert.equal(isServiceKitSection('Wartungsset'), true);
  assert.equal(isMaintenanceSection('Luftfilter'), true);
  assert.equal(isMaintenanceSection('Zündkerze'), true);
  assert.equal(isRepairSection('Vergaser'), true);
  assert.equal(isRepairSection('Kurbelgehäuse'), true);
  assert.equal(isRepairSection('Kettenschutz'), false);
  assert.equal(normalizeMarketKey('amazon.de'), 'de');
  assert.equal(normalizeMarketKey('EBAY_NL'), 'nl');
  assert.equal(normalizeMarketKey('bol.com'), null);
});

test('Wave 10D §4: a rejected ASIN never hides a second ASIN for the same part', () => {
  const result = groupAlternativeAsins([
    { part_number: '11230302016', asin: 'B0REJECTED', marketplace: 'amazon.nl', status: 'REJECTED' },
    { part_number: '11230302016', asin: 'B0SECOND01', marketplace: 'amazon.nl', status: 'NEEDS_EVIDENCE' },
    { part_number: '11230302016', asin: 'B0SECOND01', marketplace: 'amazon.nl', status: 'NEEDS_EVIDENCE' },
    { part_number: '11230302016', asin: 'B0SINGLE01', marketplace: 'amazon.de', status: 'NEEDS_EVIDENCE' }
  ]);
  assert.equal(result.parts_with_multiple_asins, 1);
  assert.equal(result.parts_with_rejected_and_alternative, 1);
  const group = result.groups[0];
  assert.equal(group.marketplace, 'nl');
  assert.deepEqual(group.rejected_asins, ['B0REJECTED']);
  assert.deepEqual(group.alternative_asins, ['B0SECOND01']);
  assert.equal(group.unaffected_by_rejection, true);
});

test('Wave 10D §6: a GTIN on two parts is a conflict, not identity', () => {
  const result = detectGtinConflicts([
    { part_number: '11230302016', asin: 'B0AAAAAAA1', marketplace: 'amazon.nl', gtin: '4001234567890' },
    { part_number: '11230302016', asin: 'B0AAAAAAA1', marketplace: 'amazon.de', gtin: '4001234567890' },
    { part_number: '11230302017', asin: 'B0BBBBBBB2', marketplace: 'amazon.nl', gtin: '4001234567890' },
    { part_number: '11230302018', asin: 'B0CCCCCCC3', marketplace: 'amazon.nl', gtin: null }
  ]);
  assert.equal(result.gtins, 1);
  assert.equal(result.conflicting_gtins, 1);
  assert.deepEqual(result.conflicts[0].parts, ['11230302016', '11230302017']);
  assert.equal(result.cross_marketplace_gtins, 0);
});

test('Wave 10D §5: evidence fields report what is recorded and what is missing', () => {
  const fields = evidenceFields({
    brand: 'STIHL',
    manufacturer_part_number: '1123 030 2016',
    ean_gtin: null,
    product_title: 'STIHL 1123 030 2016 Luftfilter',
    independent_evidence_url: 'https://www.gardenhirespares.co.uk/filter.html',
    ships_to_nl: true,
    ships_to_de: null
  });
  assert.ok(fields.filled.includes('BRAND'));
  assert.ok(fields.filled.includes('MANUFACTURER_PART_NUMBER'));
  assert.ok(fields.filled.includes('DELIVERY_NL'));
  assert.ok(fields.missing.includes('GTIN'));
  assert.ok(fields.missing.includes('DELIVERY_DE'));
});

test('Wave 10D §9: the delivery package keeps the owner-release field names and adds gaps', () => {
  const rows = [
    {
      part_number: '11230302016',
      asin: 'B0SECOND01',
      marketplace: 'amazon.nl',
      status: 'NEEDS_EVIDENCE',
      brand: 'STIHL',
      ean_gtin: '4001234567890',
      product_title: 'STIHL 1123 030 2016 Luftfilter',
      independent_evidence_url: 'https://www.gardenhirespares.co.uk/filter.html',
      independent_evidence_scope: 'PART_ONLY',
      ships_to_nl: true
    },
    {
      part_number: '11230302017',
      asin: 'B0REJECTED',
      marketplace: 'amazon.nl',
      status: 'REJECTED'
    }
  ];
  const alternatives = new Map([['11230302016|nl', ['B0SECOND01', 'B0REJECTED']]]);
  const pkg = buildCandidateDeliveryPackage({ rows, alternativesByPartMarket: alternatives, maxRows: 10 });
  assert.equal(pkg.schema_version, 'amazon-candidate-evidence-package-v1');
  assert.equal(pkg.measured_not_activated, true);
  assert.equal(pkg.candidates.length, 1, 'a rejected ASIN is not delivered as a candidate');
  const [entry] = pkg.candidates;
  assert.equal(entry.part_number, '11230302016');
  assert.deepEqual(entry.alternative_asins, ['B0REJECTED']);
  assert.ok(entry.evidence_missing.includes('DELIVERY_DE'));
});
