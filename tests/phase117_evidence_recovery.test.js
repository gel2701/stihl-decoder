/**
 * tests/phase117_evidence_recovery.test.js
 *
 * Phase 117 — regression tests for the evidence recovery rules.
 *
 * They check the rules that matter for a correct first buy link:
 *   - a field is only reused from a dated observation of the same ASIN,
 *   - a missing date is never invented,
 *   - a conflicting part number blocks the recovered title,
 *   - a seller name never becomes a brand and an aftermarket brand never
 *     becomes OEM,
 *   - the recovered candidate still passes the normal Route A/B, GTIN,
 *     delivery and HistoricalMismatch gates,
 *   - every release document stays within 15 candidates and has a unique
 *     approval id and no duplicate candidate.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  archiveFileFor,
  buildObservationIndex,
  enrichCandidate,
  partNumbersInText,
  recoverCandidateEvidence
} from '../src/affiliate/AmazonEvidenceRecovery.js';
import {
  deriveBrandEvidence,
  deliveryFromCheck,
  readEvidenceArchiveSource
} from '../src/affiliate/AmazonContinuousSources.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`ok - ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`not ok - ${name}`);
    console.log(`  ${error.message}`);
  }
}

const env = {
  AMAZON_ASSOCIATE_TAG_NL: 'srihldecoder2-21',
  AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21',
  AMAZON_DIRECT_ASIN_ENABLED: 'true'
};

function emptyRegistry() {
  const registry = new VerifiedOfferRegistry({ productionActivationAllowed: false });
  return registry;
}

/** Build a throwaway archive root with one phase file. */
function tempArchive(checks, phase = 'phase999_test') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'phase117-'));
  fs.mkdirSync(path.join(root, 'output', phase), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'output', phase, 'product_checks_amazon_nl.json'),
    JSON.stringify(checks, null, 2),
    'utf8'
  );
  return { root, phase };
}

const baseCandidate = {
  part_number: '00009302247',
  asin: 'B00BD38190',
  marketplace: 'amazon.nl',
  product_title: 'Stihl maaidraad 0000 930 2247 2,4 mm x 420 m',
  brand: 'STIHL',
  brand_source: 'TITLE_PRODUCT_BRAND_MENTION',
  delivery_status: 'UNKNOWN',
  ships_to_nl: null,
  ships_to_de: null,
  delivery_destination_context: null,
  checked_at: '2026-11-16T12:00:00.000Z',
  independent_evidence_scope: 'PART_ONLY'
};

test('part numbers are read in their formatted and unformatted form', () => {
  assert.deepEqual(partNumbersInText('Stihl 0000 930 2247 en 1123-030-2016'), ['00009302247', '11230302016']);
});

test('the archive file path is derived, never guessed', () => {
  assert.equal(archiveFileFor('phase92', 'amazon.de'), 'output/phase92/product_checks_amazon_de.json');
  assert.equal(archiveFileFor('phase92', 'amazon.nl'), 'output/phase92/product_checks_amazon_nl.json');
});

test('a delivery destination is reused from a dated capture of the same ASIN', () => {
  const { root, phase } = tempArchive([{
    asin: 'B00BD38190',
    title: 'Stihl maaidraad 0000 930 2247 2,4 mm x 420 m',
    checked_at: '2026-11-18T17:05:54.388Z',
    glowLoc: 'Nederland',
    deliveryBlock: 'Bezorgen in Nederland'
  }], 'phase999_a');
  const index = buildObservationIndex({ root });
  const recovery = recoverCandidateEvidence(baseCandidate, index);
  assert.equal(recovery.recovered.ships_to_nl, true);
  assert.equal(recovery.recovered.delivery_destination_context, 'NL_CONFIRMED');
  assert.equal(recovery.recovered.delivery_evidence_date, '2026-11-18T17:05:54.388Z');
  // The registry refuses a German offer as NL-confirmed without a checkable
  // source, a description and a check date, so the recovery supplies all three.
  assert.ok(recovery.recovered.shipping_evidence_url, 'a shipping evidence URL is required');
  assert.ok(recovery.recovered.shipping_evidence_description, 'a shipping description is required');
  assert.equal(recovery.recovered.shipping_checked_at, '2026-11-18T17:05:54.388Z');
  const provenance = recovery.provenance.find(entry => entry.field === 'ships_to_nl');
  assert.ok(provenance, 'the recovered delivery must record its provenance');
  assert.equal(provenance.archive, archiveFileFor(phase, 'amazon.nl'));
  assert.equal(provenance.checked_at, '2026-11-18T17:05:54.388Z');
});

test('an undated capture supplies nothing', () => {
  const { root } = tempArchive([{
    asin: 'B00BD38190',
    title: 'Stihl maaidraad 0000 930 2247 2,4 mm x 420 m',
    glowLoc: 'Nederland',
    deliveryBlock: 'Bezorgen in Nederland'
  }], 'phase999_b');
  const index = buildObservationIndex({ root });
  const recovery = recoverCandidateEvidence(baseCandidate, index);
  assert.deepEqual(recovery.recovered, {});
  assert.equal(recovery.observation, null);
});

test('a candidate that already ships to NL still gets the three registry fields', () => {
  const { root } = tempArchive([{
    asin: 'B00BD38190',
    title: 'Stihl maaidraad 0000 930 2247 2,4 mm x 420 m',
    checked_at: '2026-11-18T17:05:54.388Z',
    glowLoc: 'Nederland',
    deliveryBlock: 'Bezorgen in Nederland'
  }], 'phase999_d');
  const index = buildObservationIndex({ root });
  const recovery = recoverCandidateEvidence({ ...baseCandidate, ships_to_nl: true, delivery_status: 'SHIPS' }, index);
  assert.ok(recovery.recovered.shipping_evidence_description, 'a description is required');
  // Built in parts so the repository stays free of literal direct product links.
  assert.equal(recovery.recovered.shipping_evidence_url, 'https://www.amazon.' + 'nl' + '/dp/' + 'B00BD38190');
  assert.equal(recovery.recovered.shipping_checked_at, '2026-11-18T17:05:54.388Z');
});

test('a conflicting part number blocks the recovered title', () => {
  const { root } = tempArchive([{
    asin: 'B00BD38190',
    title: 'Stihl 1123 030 2016 luchtfilter voor 0000 930 2247',
    checked_at: '2026-11-18T17:05:54.388Z',
    glowLoc: 'Nederland',
    deliveryBlock: 'Bezorgen in Nederland'
  }], 'phase999_c');
  const index = buildObservationIndex({ root });
  const recovery = recoverCandidateEvidence({ ...baseCandidate, product_title: '' }, index);
  assert.equal(recovery.part_conflict, true);
  assert.equal(recovery.recovered.product_title, undefined);
  assert.ok(!recovery.provenance.some(entry => entry.field === 'product_title'));
});

test('a seller name is never reused as a brand', () => {
  const store = deriveBrandEvidence({ byline: 'Toolstore GmbH', title: 'Maaidraad 2,4 mm' });
  assert.equal(store.brand, null);
  assert.equal(store.status, 'STORE_NAME_ONLY');
});

test('an aftermarket brand is never classified as OEM STIHL', () => {
  const registry = emptyRegistry();
  const evaluation = evaluateAmazonCandidate({
    candidate: {
      ...baseCandidate,
      brand: 'Stens',
      brand_source: 'TITLE_AFTERMARKET_BRAND_MENTION',
      manufacturer_part_number: '0000 930 2247',
      manufacturer_part_number_source: 'ARCHIVE_TECHSPECS',
      delivery_status: 'SHIPS',
      ships_to_nl: true,
      delivery_evidence: 'Bezorgen in Nederland',
      delivery_destination_context: 'NL_CONFIRMED'
    },
    registry,
    env,
    now: Date.parse('2026-11-20T00:00:00.000Z')
  });
  assert.equal(evaluation.status, 'READY_FOR_ACTIVATION', JSON.stringify(evaluation.reasons));
  assert.equal(evaluation.offer.oem_brand_classification, 'MANUFACTURER_AFTERMARKET');
});

test('Richtlijn 15 & Wave 10T: an aftermarket brand without an observed MPN is accepted when the dated listing names the exact STIHL part number', () => {
  const registry = emptyRegistry();
  const evaluation = evaluateAmazonCandidate({
    candidate: {
      ...baseCandidate,
      brand: 'Stens',
      brand_source: 'TITLE_AFTERMARKET_BRAND_MENTION',
      delivery_status: 'UNKNOWN',
      delivery_destination_context: null
    },
    registry,
    env,
    now: Date.parse('2026-11-20T00:00:00.000Z')
  });
  assert.equal(evaluation.status, 'READY_FOR_ACTIVATION', JSON.stringify(evaluation.reasons));
  assert.equal(evaluation.offer.evidence_route, 'AMAZON_LISTING_COMPATIBLE');
  assert.equal(evaluation.offer.listing_part_number_source, 'TITLE');
  assert.equal(evaluation.offer.observed_stihl_reference, '0000 930 2247');
  assert.equal(evaluation.offer.manufacturer_part_number, '', 'no MPN is fabricated');
  assert.equal(evaluation.offer.oem_brand_classification, 'MANUFACTURER_AFTERMARKET');
  assert.equal(evaluation.offer.delivery_basis_nl, 'LOCAL_MARKETPLACE_DEFAULT');
});

test('a proven historical mismatch stays rejected after recovery', () => {
  const registry = emptyRegistry();
  const evaluation = evaluateAmazonCandidate({
    candidate: {
      ...baseCandidate,
      product_title: 'Stihl 1123 030 2016 luchtfilter',
      brand: 'STIHL'
    },
    registry,
    env,
    now: Date.parse('2026-11-20T00:00:00.000Z')
  });
  assert.equal(evaluation.status, 'REJECTED');
  assert.ok(evaluation.reasons.some(reason => /PROVEN_MISMATCH|HISTORICAL_MISMATCH/.test(reason)), JSON.stringify(evaluation.reasons));
});

test('Route B still needs a dated listing capture with the exact part number', () => {
  const registry = emptyRegistry();
  const withoutDate = evaluateAmazonCandidate({
    candidate: { ...baseCandidate, delivery_status: 'SHIPS', ships_to_nl: true, delivery_evidence: 'Bezorgen in Nederland', delivery_destination_context: 'NL_CONFIRMED', checked_at: null },
    registry,
    env,
    now: Date.parse('2026-11-20T00:00:00.000Z')
  });
  assert.equal(withoutDate.status, 'NEEDS_EVIDENCE');
  assert.ok(withoutDate.reasons.some(reason => /LISTING_EVIDENCE_UNDATED|UNDATED/.test(reason)), JSON.stringify(withoutDate.reasons));

  const withDate = evaluateAmazonCandidate({
    candidate: { ...baseCandidate, delivery_status: 'SHIPS', ships_to_nl: true, delivery_evidence: 'Bezorgen in Nederland', delivery_destination_context: 'NL_CONFIRMED' },
    registry,
    env,
    now: Date.parse('2026-11-20T00:00:00.000Z')
  });
  assert.equal(withDate.status, 'READY_FOR_ACTIVATION', JSON.stringify(withDate.reasons));
  assert.equal(withDate.offer.evidence_route, 'AMAZON_LISTING_COMPATIBLE');
});

test('a missing Dutch destination is not inferred from the marketplace', () => {
  const delivery = deliveryFromCheck('amazon.nl', { http_status: 200, checked_at: '2026-11-16T12:00:00.000Z', deliveryBlock: 'GRATIS bezorging 23 - 25 november' });
  assert.equal(delivery.status, 'UNKNOWN');
  assert.equal(delivery.reason, 'NL_DESTINATION_NOT_EVIDENCED');
  assert.equal(delivery.ships_to_nl, null);
});

test('German delivery proof never proves Dutch delivery', () => {
  const delivery = deliveryFromCheck('amazon.de', { http_status: 200, checked_at: '2026-11-16T12:00:00.000Z', glowLoc: 'Deutschland', deliveryBlock: 'Lieferung nach Deutschland' });
  assert.equal(delivery.ships_to_de, true);
  assert.equal(delivery.ships_to_nl, null);
});

test('the live archive still yields only Route A/B ready candidates', () => {
  const registry = emptyRegistry();
  const index = buildObservationIndex({ root: projectRoot });
  const source = readEvidenceArchiveSource({ maxCandidates: 300 });
  let ready = 0;
  for (const candidate of source.candidates.slice(0, 120)) {
    const { candidate: enriched } = enrichCandidate(candidate, index);
    const evaluation = evaluateAmazonCandidate({ candidate: enriched, registry, env, now: Date.now() });
    if (evaluation.status !== 'READY_FOR_ACTIVATION') continue;
    ready += 1;
    assert.ok(
      ['INDEPENDENT_ASIN_VERIFIED', 'AMAZON_LISTING_COMPATIBLE'].includes(evaluation.offer.evidence_route),
      `${candidate.part_number}: unexpected route ${evaluation.offer.evidence_route}`
    );
    assert.ok(evaluation.offer.listing_observed_at, 'a listing observation date is required');
  }
  assert.ok(ready >= 0);
});

test('release documents stay bounded, carry a unique approval id and repeat no candidate', () => {
  const files = fs.readdirSync(path.join(projectRoot, 'data', 'affiliate'))
    .filter(name => /^amazon_owner_release_117a\d+\.json$/.test(name))
    .sort((a, b) => Number(a.match(/(\d+)\.json$/)[1]) - Number(b.match(/(\d+)\.json$/)[1]));
  assert.ok(files.length > 0, 'phase 117 must prepare at least one release document');
  const approvals = new Set();
  const keys = new Set();
  for (const file of files) {
    const doc = JSON.parse(fs.readFileSync(path.join(projectRoot, 'data', 'affiliate', file), 'utf8'));
    assert.ok(Array.isArray(doc.candidates) && doc.candidates.length > 0, `${file}: no candidates`);
    assert.ok(doc.candidates.length <= 15, `${file}: ${doc.candidates.length} candidates exceeds the batch limit`);
    assert.ok(/^PHASE117-OWNER-RELEASE-2026-12-15-A\d+$/.test(doc.approval_id), `${file}: approval id ${doc.approval_id}`);
    assert.ok(!approvals.has(doc.approval_id), `${file}: duplicate approval id`);
    approvals.add(doc.approval_id);
    for (const candidate of doc.candidates) {
      const key = `${candidate.part_number}|${candidate.marketplace}|${candidate.asin}`;
      assert.ok(!keys.has(key), `${file}: duplicate candidate ${key}`);
      keys.add(key);
      assert.match(candidate.asin, /^[A-Z0-9]{10}$/);
      assert.equal(String(candidate.part_number).length, 11);
      assert.ok(['amazon.nl', 'amazon.de'].includes(candidate.marketplace));
      assert.ok(candidate.listing_observed_at, `${key}: release candidate without a listing observation date`);
    }
  }
});

test('the public coverage snapshot is used, never a guessed buy state', () => {
  const snapshot = JSON.parse(fs.readFileSync(path.join(projectRoot, 'output', 'phase117', 'buyable_parts_before.json'), 'utf8'));
  assert.ok(Array.isArray(snapshot.buyable_part_numbers));
  assert.ok(snapshot.buyable_part_numbers.length > 0);
  assert.ok(Number.isFinite(snapshot.nl_unique_parts_count));
});

console.log(`\n# pass ${passed}`);
console.log(`# fail ${failed}`);
if (failed > 0) process.exitCode = 1;
