/**
 * Wave 8G — product identity recovery.
 *
 * Locks the evidence rules the recovery pass depends on:
 *  - localized MPN / OEM field names, exact number only,
 *  - model-family corroboration for variant suffixes,
 *  - GTIN check digits, UPC/EAN normalization and placeholder rejection,
 *  - the identity index never uses the candidate listing as its own proof.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { calculateGs1CheckDigit } from '../src/affiliate/GtinValidator.js';
import {
  classifyOffer,
  corroborateProductIdentity,
  isGtinPlaceholder,
  MATCH_TYPES,
  modelFamilyKeys,
  normalizeGtin
} from '../src/affiliate/OfferEvidenceMatcher.js';
import {
  buildProductIdentityIndex,
  lookupIdentity,
  verifiedReplacementRows
} from '../src/affiliate/ProductIdentityIndex.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import {
  emptyLedger,
  markRecovered,
  needsEvidenceKey,
  RECOVERY_STATUS,
  upsertCandidate
} from '../src/affiliate/NeedsEvidenceLedger.js';

const withCheckDigit = payload => `${payload}${calculateGs1CheckDigit(payload)}`;
const EAN = withCheckDigit('400638133393');      // GTIN-13
const UPC = withCheckDigit('01234567890');       // GTIN-12
const OTHER_EAN = withCheckDigit('400638133394');

const PART = '42440071022';

test('an EAN aspect corroborates the part only against a catalog GTIN', () => {
  const identity = classifyOffer({
    targetPart: PART,
    title: `STIHL Düsenrohr 4244 007 1022`,
    aspects: [{ name: 'EAN', value: EAN }],
    catalogGtins: [EAN]
  });
  assert.equal(identity.match_type, MATCH_TYPES.EXACT_PART_NUMBER_WITH_CORROBORATION);
  assert.ok(identity.corroboration.some(c => c.source === 'EBAY_ITEM_GTIN_CORROBORATED'));
});

test('a GTIN without an outside catalog link is not product proof', () => {
  const identity = classifyOffer({
    targetPart: PART,
    title: `STIHL Düsenrohr 4244 007 1022`,
    aspects: [{ name: 'EAN', value: EAN }],
    catalogGtins: []
  });
  assert.equal(identity.match_type, MATCH_TYPES.TITLE_ONLY_NEEDS_EVIDENCE);
  assert.equal(identity.status, 'NEEDS_EVIDENCE');
});

test('a UPC and its EAN-13 form compare equal', () => {
  assert.equal(normalizeGtin(UPC), normalizeGtin(`0${UPC}`));
});

test('placeholder GTIN aspects are never identifiers', () => {
  for (const value of ['Non applicable', 'Nicht zutreffend', 'Does not apply', 'N/A', 'Non specificato', 'Nie dotyczy']) {
    assert.equal(isGtinPlaceholder(value), true, value);
    assert.equal(normalizeGtin(value), null, value);
  }
  const identity = classifyOffer({
    targetPart: PART,
    title: `STIHL Düsenrohr 4244 007 1022`,
    aspects: [{ name: 'EAN', value: 'Nicht zutreffend' }],
    catalogGtins: [EAN]
  });
  assert.equal(identity.match_type, MATCH_TYPES.TITLE_ONLY_NEEDS_EVIDENCE);
});

test('a wrong GS1 check digit is rejected', () => {
  const broken = `${EAN.slice(0, -1)}${(Number(EAN.slice(-1)) + 1) % 10}`;
  assert.equal(normalizeGtin(broken), null);
  const identity = classifyOffer({
    targetPart: PART,
    title: `STIHL Düsenrohr 4244 007 1022`,
    aspects: [{ name: 'GTIN', value: broken }],
    catalogGtins: [broken]
  });
  assert.equal(identity.match_type, MATCH_TYPES.TITLE_ONLY_NEEDS_EVIDENCE);
});

test('localized manufacturer part number fields count when the number is exact', () => {
  const names = [
    'Onderdeelnummer fabrikant',
    'Codice produttore',
    'Número de pieza del fabricante',
    'Numer części producenta',
    'Manufacturer Part Number',
    'Artikelnummer van fabrikant'
  ];
  for (const name of names) {
    const identity = classifyOffer({
      targetPart: PART,
      title: `STIHL Ersatzteil 4244 007 1022`,
      aspects: [{ name, value: '4244-007-1022' }]
    });
    assert.equal(identity.match_type, MATCH_TYPES.EXACT_PART_NUMBER_WITH_CORROBORATION, name);
    assert.ok(identity.corroboration.some(c => c.source === 'EBAY_ITEM_ASPECT_MPN'), name);
  }
});

test('a truncated aspect MPN is not identity evidence', () => {
  // eBay keeps only the first group in "Herstellernummer" on many listings.
  const identity = classifyOffer({
    targetPart: PART,
    title: `STIHL Ersatzteil 4244 007 1022`,
    aspects: [{ name: 'Herstellernummer', value: '4244' }]
  });
  assert.equal(identity.match_type, MATCH_TYPES.TITLE_ONLY_NEEDS_EVIDENCE);
});

test('an OEM cross-reference corroborates only the exact number', () => {
  const exact = classifyOffer({
    targetPart: PART,
    title: `Kolbensatz 46 mm für Stihl MS280 OEM 42440071022`,
    aspects: [{ name: 'OEM-Vergleichsnummer', value: '4244 007 1022' }]
  });
  assert.ok(exact.corroboration.some(c => c.source === 'EBAY_ITEM_ASPECT_OEM_REFERENCE'));

  const other = classifyOffer({
    targetPart: PART,
    title: `Kolbensatz 46 mm für Stihl MS280 OEM 42440071022`,
    aspects: [{ name: 'OEM-Vergleichsnummer', value: '11330302000' }]
  });
  assert.equal(other.corroboration.length, 0);
  assert.equal(other.match_type, MATCH_TYPES.TITLE_ONLY_NEEDS_EVIDENCE);
});

test('a variant suffix still counts as the catalog model family', () => {
  const identity = classifyOffer({
    targetPart: PART,
    title: `STIHL Ersatzteil 4244 007 1022`,
    aspects: [{ name: 'Geeignet für', value: 'MS 150 TC / 151 TC' }],
    catalogModels: ['MS 150', 'MS 151']
  });
  assert.ok(identity.corroboration.some(c => c.source === 'EBAY_ITEM_ASPECT_MODEL_FAMILY'));
  assert.equal(identity.status, 'ACTIVE');
});

test('normalized catalog model tokens keep their family', () => {
  assert.deepEqual(modelFamilyKeys('MS 150 C-BE').sort(), ['MS150']);
  const identity = classifyOffer({
    targetPart: PART,
    title: `STIHL Ersatzteil 4244 007 1022`,
    aspects: [{ name: 'Kompatibles Produkt', value: 'MS150C' }],
    catalogModels: ['ms150tc']
  });
  assert.ok(identity.corroboration.some(c => c.source === 'EBAY_ITEM_ASPECT_MODEL_FAMILY'));
});

test('an unrelated model does not corroborate', () => {
  const identity = classifyOffer({
    targetPart: PART,
    title: `STIHL Ersatzteil 4244 007 1022`,
    aspects: [{ name: 'Geeignet für', value: 'BR 800' }],
    catalogModels: ['MS 150']
  });
  assert.equal(identity.match_type, MATCH_TYPES.TITLE_ONLY_NEEDS_EVIDENCE);
});

test('bare model numbers in a model aspect corroborate known catalog models only', () => {
  const identity = classifyOffer({
    targetPart: '11281226703',
    title: 'STIHL Hochgeschwindigkeitsschraube 1128 122 6703',
    aspects: [{ name: 'Model', value: '460 441 361 290 270' }],
    catalogModels: ['MS 460', 'MS 441', 'MS 361', 'MS 290', 'MS 270']
  });
  assert.equal(identity.status, 'ACTIVE');
  assert.ok(identity.corroboration.some(c => c.source === 'EBAY_ITEM_ASPECT_MODEL_FAMILY' && c.matched.includes('MS460')));
  // A measurement that happens to be a model number is not model evidence.
  const measurement = classifyOffer({
    targetPart: '11281226703',
    title: 'STIHL Hochgeschwindigkeitsschraube 1128 122 6703',
    aspects: [{ name: 'Model', value: '460 mm' }],
    catalogModels: ['MS 460']
  });
  assert.equal(measurement.match_type, MATCH_TYPES.TITLE_ONLY_NEEDS_EVIDENCE);
});

test('USG and HOS family tokens corroborate the matching catalog family', () => {
  const identity = classifyOffer({
    targetPart: '52034350805',
    title: 'STIHL Ein-Aus-Schalter 5203 435 0805',
    aspects: [{ name: 'Model', value: 'Stihl USG or HOS' }],
    catalogModels: ['USG']
  });
  assert.equal(identity.status, 'ACTIVE');
  assert.ok(identity.corroboration.some(c => c.source === 'EBAY_ITEM_ASPECT_MODEL_FAMILY' && c.matched.includes('USG')));
});

test('the identity index builds GTINs only from independent sources', () => {
  const index = buildProductIdentityIndex({
    catalogParts: [{ part_number: PART, part_name: 'Nozzle', part_name_normalized: 'Sproeier', part_name_de: 'Düsenrohr' }],
    storeOffers: [
      { part_number: PART, item_id: 'v1|1|0', status: 'ACTIVE', match_type: 'EXACT_MPN', mpn: '4244 007 1022', gtin: EAN },
      // Same listing as the candidate: never its own proof.
      { part_number: PART, item_id: 'v1|2|0', status: 'ACTIVE', match_type: 'TITLE_ONLY_NEEDS_EVIDENCE', mpn: '', gtin: OTHER_EAN }
    ],
    amazonOffers: [{ part_number: PART, ean_gtin: UPC, manufacturer_part_number: 'AMZ-1' }],
    supersessions: [{ from_part: PART, to_part: '42440071023', provenance_status: 'PROVENANCE_RECONFIRMED', public_active: true, source_id: 'official_stihl' }],
    modelsByPart: new Map([[PART, ['SR 430']]])
  });
  assert.equal(index.stats.with_gtin, 1);
  assert.equal(index.stats.with_models, 1);

  const all = lookupIdentity(index, PART);
  assert.deepEqual(all.gtins.sort(), [normalizeGtin(EAN), normalizeGtin(UPC)].sort());
  assert.equal(all.gtins.includes(normalizeGtin(OTHER_EAN)), false, 'a title-only offer supplies no GTIN');
  assert.deepEqual(all.models, ['SR 430']);
  assert.equal(all.record.name_nl, 'Sproeier');
  assert.equal(all.replacements[0].number, '42440071023');

  const own = lookupIdentity(index, PART, { excludeItemIds: ['v1|1|0'] });
  assert.deepEqual(own.gtins, [normalizeGtin(UPC)], 'the candidate listing cannot corroborate itself');
});

test('verified replacements are shaped for the matcher', () => {
  const rows = verifiedReplacementRows([{ number: '4244 007 1023' }, { number: 'nope' }], PART);
  assert.deepEqual(rows, [{ part_number: PART, replacement_part_number: '42440071023', verified: true }]);
});

test('classifyPart forwards catalog GTINs to the identity decision', () => {
  const engine = new EbayHighVolumeEngine({ apiClient: {}, marketplaces: ['EBAY_NL'] });
  const classification = engine.classifyPart(PART, [{ part_number: PART, description: 'Düsenrohr', category: '', models: ['SR 430'], gtins: [EAN] }]);
  assert.deepEqual(classification.validatedGtins, [EAN]);
  assert.deepEqual(classification.models, ['SR 430']);
});

test('activating one listing never reopens a rejected listing of the same part', () => {
  const ledger = emptyLedger();
  const base = {
    part_number: PART,
    marketplace: 'EBAY_NL',
    title: 'STIHL 4244 007 1022',
    raw_item: { item_id: 'v1|1|0' },
    recovery: { status: RECOVERY_STATUS.OPEN }
  };
  upsertCandidate(ledger, { ...base, key: needsEvidenceKey('EBAY_NL', 'v1|1|0', PART), listing_id: 'v1|1|0', recovery: { status: RECOVERY_STATUS.OPEN } });
  upsertCandidate(ledger, { ...base, key: needsEvidenceKey('EBAY_NL', 'v1|2|0', PART), listing_id: 'v1|2|0', recovery: { status: RECOVERY_STATUS.OPEN } });
  ledger.items[needsEvidenceKey('EBAY_NL', 'v1|2|0', PART)].recovery.status = RECOVERY_STATUS.REJECTED;

  markRecovered(ledger, { part_number: PART, marketplace: 'EBAY_NL' }, { store_key: `${PART}:EBAY_NL:v1|1|0`, note: 'ACTIVATED' });

  assert.equal(ledger.items[needsEvidenceKey('EBAY_NL', 'v1|1|0', PART)].recovery.status, RECOVERY_STATUS.RECOVERED);
  assert.equal(ledger.items[needsEvidenceKey('EBAY_NL', 'v1|2|0', PART)].recovery.status, RECOVERY_STATUS.REJECTED);
});

test('a model family match alone does not bypass the exact part number', () => {
  const identity = classifyOffer({
    targetPart: PART,
    title: 'STIHL Ersatzteil 4244 007 9999',
    aspects: [{ name: 'Geeignet für', value: 'MS 150 TC' }],
    catalogModels: ['MS 150']
  });
  assert.equal(identity.match_type, MATCH_TYPES.CONTRADICTORY_MATCH);
  assert.equal(identity.status, 'REJECTED');
});
