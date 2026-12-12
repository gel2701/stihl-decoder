import assert from 'node:assert/strict';
import test from 'node:test';

import { buildProductIdentityIndex, lookupIdentity } from '../src/affiliate/ProductIdentityIndex.js';
import { reviewModelFamilyEvidence, familyIdOf, parseModelClaims } from '../src/affiliate/ModelFamilySafetyReview.js';
import { emptyLedger, markReviewed, upsertCandidate } from '../src/affiliate/NeedsEvidenceLedger.js';
import { buildModelNameResolver } from '../src/affiliate/StihlModelNameResolver.js';

const fitment = (part_number, canonical_model_id, variant_key = 'base') => ({
  part_number,
  canonical_model_id,
  variant_key,
  configuration_key: null,
  configuration_name: null,
  section_name: 'Carburetor',
  fitment_scope: 'EXACT_CONFIGURATION',
  source_id: 'sparepartsworld'
});

test('the identity index keeps variant-level fitment proof per part', () => {
  const { parts, stats } = buildProductIdentityIndex({
    catalogParts: [{ part_number: '11439890600', part_name: 'Carburetor' }],
    fitmentEvidence: [
      fitment('11439890600', 'ms_241', 'c_m'),
      fitment('11439890600', 'ms_241', 'c')
    ]
  });
  const record = parts.get('11439890600');
  assert.equal(record.fitments.length, 2);
  assert.equal(stats.with_fitment_evidence, 1);
  const facts = lookupIdentity({ parts }, '11439890600');
  assert.deepEqual(facts.fitments.map(f => f.variant_key).sort(), ['c', 'c_m']);
});

test('a family id is parsed from underscored and suffixed model ids', () => {
  assert.equal(familyIdOf('ms_150_c_be'), 'MS150');
  assert.equal(familyIdOf('hsa_94'), 'HSA94');
  assert.equal(familyIdOf('fs_560'), 'FS560');
  assert.equal(familyIdOf('not_a_model'), null);
});

test('model claims keep the variant suffix and ignore filler words', () => {
  const claims = parseModelClaims('MS 150 TC / MS 151 und 170, FS 560 C-EM');
  assert.deepEqual(claims.map(c => c.family), ['MS150', 'MS151', 'FS560']);
  assert.equal(claims[0].variant, 'TC');
  assert.equal(claims[1].variant, null);
});

test('a family claim without proven fitment is not usable', () => {
  const review = reviewModelFamilyEvidence({
    targetPart: '11439890600',
    aspects: [{ name: 'Model', value: 'MS 251' }],
    corroboration: [{ source: 'EBAY_ITEM_ASPECT_MODEL_FAMILY', matched: ['MS251'] }],
    fitments: [fitment('11439890600', 'ms_241', 'c_m')]
  });
  assert.equal(review.verdict, 'UNPROVEN_FITMENT');
});

test('a family claim on a proven fitment is verified, extra models are overreach only', () => {
  const review = reviewModelFamilyEvidence({
    targetPart: '11439890600',
    aspects: [{ name: 'Model', value: 'MS241 MS251' }],
    corroboration: [{ source: 'EBAY_ITEM_ASPECT_MODEL_FAMILY', matched: ['MS241'] }],
    fitments: [fitment('11439890600', 'ms_241', 'c_m')]
  });
  assert.equal(review.verdict, 'VERIFIED');
  assert.deepEqual(review.seller_overreach, ['MS251']);
  assert.deepEqual(review.unproven_variants, []);
});

test('a variant suffix that contradicts the proven variants is reported', () => {
  const review = reviewModelFamilyEvidence({
    targetPart: '41481822800',
    aspects: [{ name: 'Model', value: 'FS560 C-m' }],
    corroboration: [{ source: 'EBAY_ITEM_ASPECT_MODEL_FAMILY', matched: ['FS560'] }],
    fitments: [fitment('41481822800', 'fs_560', 'c_em')]
  });
  assert.equal(review.verdict, 'VERIFIED');
  assert.equal(review.unproven_variants.length, 1);
  assert.equal(review.unproven_variants[0].variant, 'CM');
});

test('a matching variant suffix is not reported as risk', () => {
  const review = reviewModelFamilyEvidence({
    targetPart: '48691602100',
    aspects: [{ name: 'Model', value: 'HSA 94R' }],
    corroboration: [{ source: 'EBAY_ITEM_ASPECT_MODEL_FAMILY', matched: ['HSA94'] }],
    fitments: [fitment('48691602100', 'hsa_94', 'r')]
  });
  assert.equal(review.verdict, 'VERIFIED');
  assert.deepEqual(review.unproven_variants, []);
});

test('a second part number in an MPN aspect is a conflict', () => {
  const review = reviewModelFamilyEvidence({
    targetPart: '11439890600',
    aspects: [
      { name: 'Model', value: 'MS 241' },
      { name: 'Herstellernummer', value: '1143 989 0601' }
    ],
    corroboration: [{ source: 'EBAY_ITEM_ASPECT_MODEL_FAMILY', matched: ['MS241'] }],
    fitments: [fitment('11439890600', 'ms_241', 'c_m')]
  });
  assert.equal(review.verdict, 'CONFLICTING_ASPECT_PART_NUMBER');
  assert.deepEqual(review.conflicting_part_numbers, ['11439890601']);
});

test('a proven replacement number in an MPN aspect is not a conflict', () => {
  const review = reviewModelFamilyEvidence({
    targetPart: '11439890600',
    aspects: [{ name: 'Herstellernummer', value: '1143 989 0601' }],
    corroboration: [{ source: 'EBAY_ITEM_ASPECT_MODEL_FAMILY', matched: ['MS241'] }],
    fitments: [fitment('11439890600', 'ms_241', 'c_m')],
    verifiedReplacements: ['11439890601']
  });
  assert.equal(review.verdict, 'VERIFIED');
  assert.deepEqual(review.conflicting_part_numbers, []);
});

test('fitment model ids resolve through variants instead of being dropped', () => {
  const resolver = buildModelNameResolver(
    [
      { id: 'stihl_ms_170', model_name: 'MS 170' },
      { id: 'stihl_ms_201_tcm', model_name: 'MS 201 TC-M' }
    ],
    [
      { canonical_model_id: '010av', base_model_name: '010 AV' }
    ]
  );
  assert.equal(resolver.resolve('ms_170'), 'MS 170');
  assert.equal(resolver.resolve('ms_201'), 'MS 201 TC-M');
  assert.equal(resolver.resolve('010av'), '010 AV');
  assert.equal(resolver.resolve('unknown_model'), null);
  assert.equal(JSON.parse(JSON.stringify(resolver.stats)).unresolved, 1);
});

test('a rejected listing is not reopened by the same missing evidence', () => {
  const ledger = emptyLedger();
  const record = {
    key: 'EBAY_NL|v1|1|0|11439890600',
    part_number: '11439890600',
    marketplace: 'EBAY_NL',
    listing_id: 'v1|1|0',
    recovery: { status: 'REJECTED', attempts: 1, note: 'PROVEN_WRONG_MATCH' }
  };
  ledger.items[record.key] = record;
  upsertCandidate(ledger, { ...record, recovery: { status: 'OPEN', attempts: 0 } });
  assert.equal(ledger.items[record.key].recovery.status, 'REJECTED');
});

test('the ledger records every missing proof, not only the first', () => {
  const ledger = emptyLedger();
  ledger.items.key = {
    key: 'key',
    part_number: '11439890600',
    marketplace: 'EBAY_NL',
    listing_id: 'v1|1|0',
    recovery: { status: 'OPEN', attempts: 0 }
  };
  const updated = markReviewed(ledger, 'key', {
    decision: 'REVIEW',
    blocking_reason: 'PRODUCT_IDENTITY_EVIDENCE',
    blocking_reasons: ['PRODUCT_IDENTITY_EVIDENCE', 'SHIPPING_TO_NL'],
    evidence_missing: ['PRODUCT_IDENTITY_EVIDENCE', 'SHIPPING_TO_NL'],
    reason_codes: ['SHIPPING_NOT_CONFIRMED']
  });
  assert.equal(updated.blocking_reason, 'PRODUCT_IDENTITY_EVIDENCE');
  assert.deepEqual(updated.blocking_reasons, ['PRODUCT_IDENTITY_EVIDENCE', 'SHIPPING_TO_NL']);
  assert.deepEqual(updated.evidence_missing, ['PRODUCT_IDENTITY_EVIDENCE', 'SHIPPING_TO_NL']);
});
