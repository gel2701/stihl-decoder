import assert from 'node:assert/strict';
import { AmazonCandidateMatcher, CANDIDATE_STATUSES as S } from '../src/affiliate/AmazonCandidateMatcher.js';
import { TwoGateVerifier } from '../src/affiliate/TwoGateVerifier.js';

const registered = {
  part_number: '11104007005', asin: 'B0068M5NAG', marketplace: 'amazon.nl',
  status: 'VERIFIED', affiliate_tag: 'test-tag', manufacturer: 'Bosch', brand: 'Bosch',
  manufacturer_part_number: 'WSR6F', oem_brand_classification: 'OEM_SUPPLIER_EQUIVALENT',
  verification_date: new Date().toISOString(), package_quantity: 1, ean_gtin: '0087295133651',
  variant: 'single', specifications: { thread: 'M14' },
  compatibility_proof: 'Manufacturer catalog fitment',
  asin_product_identity_proof: 'Independent distributor corroborates Amazon ASIN',
  independent_evidence_url: 'https://example.org/catalog/plug',
  verifiable_evidence_sources: [{ url: 'https://example.org/catalog/plug', claim: 'ASIN B0068M5NAG is Bosch WSR6F' }]
};
const observation = {
  part_number: registered.part_number, asin: registered.asin, marketplace: registered.marketplace,
  manufacturer: registered.manufacturer, brand: registered.brand, manufacturer_part_number: registered.manufacturer_part_number,
  oem_brand_classification: registered.oem_brand_classification, package_quantity: 1,
  ean_gtin: registered.ean_gtin, variant: 'single', specifications: { thread: 'M14' }
};
const match = (changes = {}, existing = registered) => AmazonCandidateMatcher.matchCandidate(existing, { ...observation, ...changes });
assert.equal(match().status, S.VERIFIED);
assert.equal(match({}, { ...registered, status: 'STAGED' }).status, S.STAGED);
assert.equal(match({ asin: 'B001RM8J76' }).status, S.REJECTED);
assert.equal(match({ manufacturer: 'NGK' }).status, S.REJECTED);
assert.equal(match({ brand: 'NGK' }).status, S.REJECTED);
assert.equal(match({ package_quantity: 10 }).status, S.REJECTED);
assert.equal(match({ marketplace: 'amazon.de' }).status, S.REJECTED);
assert.equal(match({ ean_gtin: '0087295133652' }).status, S.REJECTED);
assert.equal(match({ ean_gtin: '4006381333931' }).status, S.REJECTED);
assert.equal(match({ specifications: { thread: 'M10' } }).status, S.REJECTED);
assert.equal(match({ oem_brand_classification: 'MANUFACTURER_AFTERMARKET' }).status, S.REJECTED);
assert.equal(match({ ean_gtin: null }).status, S.INSUFFICIENT_EVIDENCE);
assert.equal(match({ error: 'timeout' }).status, S.INSUFFICIENT_EVIDENCE);
assert.equal(match({ temporary_error: true }).status, S.INSUFFICIENT_EVIDENCE);
assert.equal(match({}, { ...registered, asin_product_identity_proof: '' }).status, S.STAGED);
assert.equal(match({}, null).status, S.INSUFFICIENT_EVIDENCE);
const results = AmazonCandidateMatcher.matchCandidates([registered], [observation, { ...observation, marketplace: 'amazon.de' }]);
assert.deepEqual(results.map(result => result.status), [S.VERIFIED, S.REJECTED]);
assert.equal(registered.status, 'VERIFIED');
assert.equal(observation.status, undefined);
const listingCandidate = { part_number: '00003500520', asin: 'B01A9F2XRS', marketplace: 'amazon.nl' };
const listing = { asin: 'B01A9F2XRS', marketplace: 'amazon.nl', title: 'STENS 610-296 tankdeksel, vervangt Stihl 0000 350 0520', byline: 'Merk: STENS', listed: true, http_status: 200, checked_at: new Date().toISOString(), source_file: 'authorized-fixture' };
const context = { catalogPartMap: new Map([['00003500520', {}]]), catalogPartName: 'Stihl Fuel Tank Cap' };
const technical = (changes = {}, candidate = listingCandidate) => AmazonCandidateMatcher.evaluateExactPartNumberListing(candidate, { ...listing, ...changes }, context);
assert.equal(technical().verification_method, 'AMAZON_EXACT_PART_NUMBER_LISTING_EVIDENCE');
assert.equal(technical().technical_match, true);
assert.equal(technical().match_type, 'AFTERMARKET_REPLACEMENT');
assert.equal(technical({ title: 'STENS tankdeksel, vervangt Stihl 00003500520' }).technical_match, true);
assert.equal(technical({ title: 'STENS tankdeksel, vervangt Stihl 0000-350-0520' }).technical_match, true);
assert.equal(technical({ title: 'STENS tankdeksel', description: 'Vervangt Stihl 0000 350 0520' }).technical_match, true);
assert.equal(technical({ title: 'Stihl 0000 350 0520 tankdeksel', byline: 'Merk: STIHL' }).match_type, 'OEM_EXACT');
assert.equal(technical({ title: 'STENS 610-296 luchtfilter vervangt Stihl 0000 350 0520' }).technical_match, false);
assert.equal(technical({ title: 'STENS tankdeksel vervangt Stihl 0000 350 0520 en 0000 350 0510' }).technical_match, false);
assert.equal(technical({ title: 'STENS 2 stuks tankdeksel vervangt Stihl 0000 350 0520' }).technical_match, false);
assert.equal(technical({ title: 'STENS tankdeksel kit vervangt Stihl 0000 350 0520' }).technical_match, false);
assert.equal(technical({ byline: '' }).technical_match, false);
assert.equal(technical({ listed: false }).technical_match, false);
assert.equal(technical({ source_file: '' }).technical_match, false);
assert.equal(technical({ asin: 'B001RM8J76' }).technical_match, false);
assert.equal(technical({ marketplace: 'amazon.de' }).technical_match, false);
assert.equal(technical({ gtin: '4006381333932' }).technical_match, false);
assert.equal(technical({}, { ...listingCandidate, part_number: '00003500521' }).technical_match, false);
assert.equal(technical().technical_match && TwoGateVerifier.verifyOffer({ ...listingCandidate, status: 'ASIN_IDENTITY_UNVERIFIED' }).passed, false);
console.log('Phase 65 candidate matcher: PASS');
