/**
 * tests/phase116_amazon_practical_matching.test.js
 *
 * Phase 116 regression suite for the restored practical Amazon matching policy.
 *
 * Route A — INDEPENDENT_ASIN_VERIFIED: an independent source names the ASIN.
 * Route B — AMAZON_LISTING_COMPATIBLE: the dated Amazon listing itself proves
 *           the ASIN-bound product. No external ASIN document is required.
 * Route C — NEEDS_EVIDENCE: everything else. Missing evidence is never a
 *           proven product error.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  EVIDENCE_ROUTES,
  EVIDENCE_RULES_VERSION,
  MATCHING_POLICY_VERSION,
  classifyEvidenceRoute,
  physicalProductTypeNamed
} from '../src/affiliate/AmazonMatchingPolicy.js';
import {
  activateContinuousOffer,
  evaluateAmazonCandidate
} from '../src/affiliate/AmazonContinuousEngine.js';
import { AMAZON_QUEUE_STATUSES } from '../src/affiliate/AmazonContinuousQueue.js';
import { TwoGateVerifier } from '../src/affiliate/TwoGateVerifier.js';
import { reviewOverlayOfferEvidence, OVERLAY_EVIDENCE_OUTCOMES } from '../src/affiliate/AmazonOverlayEvidencePolicy.js';
import {
  collectAmazonActiveOfferSet,
  countActiveAmazonOffers
} from '../src/affiliate/AmazonActiveOfferSet.js';

const ENV = {
  AMAZON_ASSOCIATE_TAG_NL: 'srihldecoder2-21',
  AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21',
  AMAZON_DIRECT_ASIN_ENABLED: 'true',
  AMAZON_CONTINUOUS_ACTIVATION_ENABLED: 'true'
};

const NOW = Date.parse('2026-12-14T22:00:00Z');

/**
 * A Route B candidate: the archived capture of the Amazon listing names the
 * exact part number and the physical product type, and it is dated. There is no
 * independent ASIN document.
 */
function listingCandidate(overrides = {}) {
  return {
    part_number: '11230302016',
    asin: 'B0NL000001',
    marketplace: 'amazon.nl',
    product_title: 'Rotary 1123 030 2016 luchtfilter voor STIHL',
    brand: 'Rotary',
    manufacturer_part_number: '1123 030 2016',
    delivery_status: 'SHIPS',
    delivery_evidence: 'Bezorgen in Nederland',
    delivery_destination_context: 'NL_CONFIRMED',
    checked_at: '2026-12-13T10:00:00Z',
    independent_evidence_url: null,
    independent_evidence_scope: null,
    independent_evidence_checked_at: null,
    ...overrides
  };
}

function routeACandidate(overrides = {}) {
  return listingCandidate({
    independent_evidence_url: 'https://www.gardenhirespares.co.uk/filter.html',
    independent_evidence_scope: 'ASIN_PART_RELATION',
    independent_evidence_checked_at: '2026-12-01T00:00:00Z',
    ...overrides
  });
}

test('Phase 116 Route A: a dated independent ASIN relation still activates', () => {
  const result = evaluateAmazonCandidate({ candidate: routeACandidate(), env: ENV, now: NOW });
  assert.equal(result.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, result.reasons.join('; '));
  assert.equal(result.evidence.evidence_route, EVIDENCE_ROUTES.INDEPENDENT_ASIN_VERIFIED);
  assert.equal(result.offer.evidence_route, EVIDENCE_ROUTES.INDEPENDENT_ASIN_VERIFIED);
  assert.equal(result.offer.evidence_provenance.evidence_route, EVIDENCE_ROUTES.INDEPENDENT_ASIN_VERIFIED);
  assert.equal(result.offer.evidence_provenance.independent_evidence_scope, 'ASIN_PART_RELATION');
  assert.equal(result.offer.evidence_provenance.rules_version, EVIDENCE_RULES_VERSION);
  assert.equal(result.offer.evidence_provenance.matching_policy_version, MATCHING_POLICY_VERSION);
});

test('Phase 116 Route B: a dated Amazon listing activates without any external ASIN document', () => {
  const candidate = listingCandidate();
  const result = evaluateAmazonCandidate({ candidate, env: ENV, now: NOW });
  assert.equal(result.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, result.reasons.join('; '));
  assert.equal(result.evidence.evidence_route, EVIDENCE_ROUTES.AMAZON_LISTING_COMPATIBLE);
  assert.equal(result.offer.evidence_route, EVIDENCE_ROUTES.AMAZON_LISTING_COMPATIBLE);
  assert.equal(result.offer.evidence_route_label, 'B');
  assert.equal(result.offer.listing_observed_at, '2026-12-13T10:00:00Z');
  assert.equal(result.offer.listing_url, 'https://www.amazon.nl/dp/B0NL000001');
  assert.equal(result.offer.evidence_provenance.independent_evidence_url, null, 'no independent ASIN document is required or invented');
  assert.equal(result.offer.evidence_provenance.listing_observed_at, '2026-12-13T10:00:00Z');
  assert.ok(
    result.offer.verifiable_evidence_sources.some(source => source.type === 'AMAZON_PRODUCT_PAGE' && source.url.includes('B0NL000001')),
    'the checkable Amazon listing is the recorded source'
  );
});

test('Phase 116 Route B: the observation date is the archived capture, never today', () => {
  const result = evaluateAmazonCandidate({ candidate: listingCandidate(), env: ENV, now: NOW });
  assert.equal(result.offer.listing_observed_at, '2026-12-13T10:00:00Z');
  assert.notEqual(result.offer.listing_observed_at, '2026-12-14');
  assert.equal(result.offer.evidence_provenance.delivery_evidence_date, '2026-12-13T10:00:00Z');
});

test('Phase 116 Route B: an undated listing never counts as ASIN-bound evidence', () => {
  for (const value of [null, '', 'not-a-date']) {
    const result = evaluateAmazonCandidate({
      candidate: listingCandidate({ checked_at: value, listing_observed_at: value }),
      env: ENV,
      now: NOW
    });
    assert.equal(result.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE, `value ${String(value)}`);
    assert.ok(result.reasons.includes('LISTING_EVIDENCE_UNDATED'), result.reasons.join('; '));
    assert.equal(result.offer, null);
  }
});

test('Phase 116 Route B: a malformed or foreign ASIN never becomes a listing', () => {
  const badAsin = evaluateAmazonCandidate({ candidate: listingCandidate({ asin: 'B0NL01' }), env: ENV, now: NOW });
  assert.equal(badAsin.status, AMAZON_QUEUE_STATUSES.REJECTED);
  assert.ok(badAsin.reasons.includes('INVALID_ASIN'));

  const badMarketplace = evaluateAmazonCandidate({ candidate: listingCandidate({ marketplace: 'amazon.fr' }), env: ENV, now: NOW });
  assert.equal(badMarketplace.status, AMAZON_QUEUE_STATUSES.REJECTED);
  assert.ok(badMarketplace.reasons.includes('UNSUPPORTED_MARKETPLACE'));

  const classified = classifyEvidenceRoute(listingCandidate({ asin: 'B0NL01' }));
  assert.equal(classified.route, EVIDENCE_ROUTES.NEEDS_EVIDENCE);
});

test('Phase 116: a model name alone is not a product identification', () => {
  const modelOnly = evaluateAmazonCandidate({
    candidate: listingCandidate({ product_title: 'STIHL MS 261' }),
    env: ENV,
    now: NOW
  });
  assert.equal(modelOnly.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(modelOnly.reasons.includes('TITLE_MISSING_PART_NUMBER'), modelOnly.reasons.join('; '));

  const partAndModelOnly = evaluateAmazonCandidate({
    candidate: listingCandidate({ product_title: 'STIHL 1123 030 2016 MS 261 C-M' }),
    env: ENV,
    now: NOW
  });
  assert.equal(partAndModelOnly.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(partAndModelOnly.reasons.includes('LISTING_PRODUCT_TYPE_NOT_NAMED'), partAndModelOnly.reasons.join('; '));

  assert.equal(physicalProductTypeNamed('STIHL MS 261 1123 030 2016'), false);
  assert.equal(physicalProductTypeNamed('Rotary 1123 030 2016 luchtfilter'), true);
});

test('Phase 116: a different part number in the listing is a proven mismatch', () => {
  const result = evaluateAmazonCandidate({
    candidate: listingCandidate({ product_title: 'Rotary 1123 030 2017 luchtfilter' }),
    env: ENV,
    now: NOW
  });
  assert.equal(result.status, AMAZON_QUEUE_STATUSES.REJECTED);
  assert.ok(result.reasons.includes('PROVEN_MISMATCH_DIFFERENT_PART_NUMBER'));
});

test('Phase 116: a complete machine is a proven product-type mismatch', () => {
  const result = evaluateAmazonCandidate({
    candidate: listingCandidate({ product_title: 'STIHL 1123 030 2016 accu-kettingzaag MS 261 C-M zonder accu en oplader' }),
    env: ENV,
    now: NOW
  });
  assert.equal(result.status, AMAZON_QUEUE_STATUSES.REJECTED);
  assert.ok(result.reasons.includes('PRODUCT_TYPE_MISMATCH_COMPLETE_MACHINE'));
});

test('Phase 116: an unknown brand is never classified as OEM', () => {
  const unknown = evaluateAmazonCandidate({
    candidate: listingCandidate({ brand: 'De YINETTECH Store openen', product_title: 'Luchtfilter geschikt voor Stihl MS 261 1123 030 2016' }),
    env: ENV,
    now: NOW
  });
  assert.equal(unknown.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, unknown.reasons.join('; '));
  assert.equal(unknown.offer.oem_brand_classification, 'UNVERIFIED_AFTERMARKET');
  assert.notEqual(unknown.offer.oem_brand_classification, 'GENUINE_STIHL');

  const genuine = evaluateAmazonCandidate({
    candidate: listingCandidate({ brand: 'STIHL', product_title: 'STIHL 1123 030 2016 luchtfilter' }),
    env: ENV,
    now: NOW
  });
  assert.equal(genuine.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, genuine.reasons.join('; '));
  assert.equal(genuine.offer.oem_brand_classification, 'GENUINE_STIHL');

  const aftermarket = evaluateAmazonCandidate({
    candidate: listingCandidate({ brand: 'Rotary', product_title: 'Rotary 1123 030 2016 luchtfilter' }),
    env: ENV,
    now: NOW
  });
  assert.equal(aftermarket.offer.oem_brand_classification, 'MANUFACTURER_AFTERMARKET', 'aftermarket stays distinct from OEM');
});

test('Phase 116: kits and multipacks are recognised and never activated as a single part', () => {
  const kit = evaluateAmazonCandidate({
    candidate: listingCandidate({ product_title: 'Luchtfilter set met bougie 1123 030 2016' }),
    env: ENV,
    now: NOW
  });
  assert.equal(kit.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(kit.reasons.some(reason => reason.startsWith('AMBIGUOUS_KIT_OR_ASSEMBLY')), kit.reasons.join('; '));

  const multipack = evaluateAmazonCandidate({
    candidate: listingCandidate({ product_title: '2 stuks luchtfilter 1123 030 2016' }),
    env: ENV,
    now: NOW
  });
  assert.equal(multipack.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.equal(multipack.offer, null);
  assert.ok(
    multipack.reasons.some(reason => /MULTIPACK|PACKAGE_QUANTITY/.test(reason)),
    `a multipack is not a single part: ${multipack.reasons.join('; ')}`
  );
});

test('Phase 116: a known historical mismatch stays blocked', () => {
  const result = evaluateAmazonCandidate({
    candidate: listingCandidate({
      part_number: '00006421223',
      asin: 'B000IBWVWG',
      product_title: 'Kettingtandwiel 0000 642 1223 .325 7T SD7'
    }),
    env: ENV,
    now: NOW
  });
  assert.equal(result.status, AMAZON_QUEUE_STATUSES.REJECTED);
  assert.ok(result.reasons.some(reason => reason.startsWith('HISTORICAL_MISMATCH')), result.reasons.join('; '));
});

test('Phase 116 & Wave 10T: an unknown local destination uses LOCAL_MARKETPLACE_DEFAULT; an explicit refusal still blocks', () => {
  const result = evaluateAmazonCandidate({
    candidate: listingCandidate({ delivery_destination_context: null, delivery_evidence: 'GRATIS bezorging donderdag' }),
    env: ENV,
    now: NOW
  });
  assert.equal(result.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, result.reasons.join('; '));
  assert.equal(result.offer.delivery_basis_nl, 'LOCAL_MARKETPLACE_DEFAULT');
  assert.equal(result.offer.local_marketplace_default_nl, true);
  assert.equal(result.offer.ships_to_nl, null, 'the local default never invents a recorded NL proof');
  assert.equal(result.offer.shipping_checked_at, null, 'the local default never invents a check date');

  const deUnknown = evaluateAmazonCandidate({
    candidate: listingCandidate({
      marketplace: 'amazon.de',
      delivery_destination_context: null,
      delivery_evidence: null,
      delivery_status: 'UNKNOWN',
      ships_to_de: null,
      ships_to_nl: null
    }),
    env: ENV,
    now: NOW
  });
  assert.equal(deUnknown.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, deUnknown.reasons.join('; '));
  assert.equal(deUnknown.offer.delivery_basis_de, 'LOCAL_MARKETPLACE_DEFAULT');
  assert.equal(deUnknown.offer.ships_to_de, null);
  assert.equal(deUnknown.offer.shipping_status_de, null);

  const refusedNl = evaluateAmazonCandidate({
    candidate: listingCandidate({ cannotShipNl: true, delivery_destination_context: null }),
    env: ENV,
    now: NOW
  });
  assert.equal(refusedNl.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(refusedNl.reasons.includes('NL_DELIVERY_REFUSED_FLAG'), refusedNl.reasons.join('; '));

  const refusedDe = evaluateAmazonCandidate({
    candidate: listingCandidate({
      marketplace: 'amazon.de',
      ships_to_de: false,
      shipping_status_de: 'DOES_NOT_SHIP_TO_DE',
      delivery_destination_context: null,
      delivery_evidence: null,
      delivery_status: 'UNKNOWN',
      ships_to_nl: null
    }),
    env: ENV,
    now: NOW
  });
  assert.equal(refusedDe.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(refusedDe.reasons.includes('DE_DELIVERY_REFUSED_FLAG'), refusedDe.reasons.join('; '));
});

test('Phase 116: an existing ACTIVE offer is kept, never re-opened', () => {
  const registry = {
    getOffer: () => ({ status: 'ACTIVE', kill_switch_id: 'KILL_KEEP' })
  };
  const result = evaluateAmazonCandidate({ candidate: listingCandidate(), registry, env: ENV, now: NOW });
  assert.equal(result.status, AMAZON_QUEUE_STATUSES.ALREADY_ACTIVE);
  assert.equal(result.offer, null);
});

test('Phase 116: activation stores the route and the policy version, and the overlay stays consistent', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase116-overlay-'));
  try {
    const overlayPath = path.join(dir, 'amazon_active_overlay.json');
    const registryPath = path.join(dir, 'verified_amazon_registry.json');
    const evaluation = evaluateAmazonCandidate({ candidate: listingCandidate(), env: ENV, now: NOW });
    const activation = activateContinuousOffer({
      offer: evaluation.offer,
      env: ENV,
      now: NOW,
      overlayPath,
      registryPath
    });
    assert.equal(activation.status, AMAZON_QUEUE_STATUSES.ACTIVE, activation.reasons.join('; '));

    const overlay = JSON.parse(fs.readFileSync(overlayPath, 'utf8'));
    assert.equal(overlay.offers.length, 1);
    const stored = overlay.offers[0];
    assert.equal(stored.evidence_route, EVIDENCE_ROUTES.AMAZON_LISTING_COMPATIBLE);
    assert.equal(stored.evidence_provenance.matching_policy_version, MATCHING_POLICY_VERSION);
    assert.equal(stored.evidence_provenance.rules_version, EVIDENCE_RULES_VERSION);
    assert.equal(stored.listing_observed_at, '2026-12-13T10:00:00Z');

    const review = reviewOverlayOfferEvidence(stored);
    assert.equal(review.outcome, OVERLAY_EVIDENCE_OUTCOMES.FULLY_PROVEN, review.missing.join('; '));

    fs.writeFileSync(registryPath, JSON.stringify({ schema_version: '1.0.0', offers: [] }), 'utf8');
    const merged = collectAmazonActiveOfferSet({ env: ENV, registryPath, overlayPath });
    assert.equal(merged.available, true);
    assert.equal(merged.overlay_accepted, 1);
    assert.equal(merged.overlay_rejected, 0);
    assert.equal(countActiveAmazonOffers(merged.merged_offers).active, 1);
    assert.equal(countActiveAmazonOffers(merged.merged_offers, 'NL').active, 1);
    assert.equal(countActiveAmazonOffers(merged.merged_offers, 'DE').active, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Phase 116: Two-Gate rejects an undated Route B offer and accepts a dated one', () => {
  const base = {
    part_number: '11230302016',
    asin: 'B0NL000001',
    marketplace: 'amazon.nl',
    affiliate_tag: 'srihldecoder2-21',
    manufacturer: 'Rotary',
    brand: 'Rotary',
    oem_brand_classification: 'MANUFACTURER_AFTERMARKET',
    manufacturer_part_number: '1123 030 2016',
    product_title: 'Rotary 1123 030 2016 luchtfilter voor STIHL',
    compatibility_proof: 'Amazon.nl-vermelding B0NL000001 koppelt "Rotary 1123 030 2016 luchtfilter" aan STIHL-onderdeel 1123 030 2016.',
    asin_product_identity_proof: 'De amazon.nl-productpagina B0NL000001 noemt het exacte onderdeelnummer 1123 030 2016.',
    evidence_classification: 'AMAZON_LISTING_COMPATIBLE',
    evidence_route: EVIDENCE_ROUTES.AMAZON_LISTING_COMPATIBLE,
    listing_url: 'https://www.amazon.nl/dp/B0NL000001',
    listing_observed_at: '2026-12-13T10:00:00Z',
    verifiable_evidence_sources: [{
      type: 'AMAZON_PRODUCT_PAGE',
      url: 'https://www.amazon.nl/dp/B0NL000001',
      claim: 'De amazon.nl-vermelding B0NL000001 noemt het exacte STIHL-onderdeelnummer 1123 030 2016 in titel of omschrijving (waargenomen 2026-12-13T10:00:00Z).',
      retrieved_at: '2026-12-13T10:00:00Z'
    }],
    verification_date: '2026-12-14',
    package_type: 'Enkelstuks',
    package_quantity: 1
  };

  const dated = TwoGateVerifier.verifyOffer(base);
  assert.equal(dated.passed, true, dated.errors.join('; '));

  const undated = TwoGateVerifier.verifyOffer({ ...base, listing_observed_at: null });
  assert.equal(undated.passed, false);
  assert.ok(undated.errors.some(error => error.startsWith('LISTING_EVIDENCE_UNDATED')), undated.errors.join('; '));

  const wrongMarket = TwoGateVerifier.verifyOffer({ ...base, listing_url: 'https://www.amazon.de/dp/B0NL000001' });
  assert.equal(wrongMarket.passed, false);
  assert.ok(wrongMarket.errors.some(error => error.startsWith('LISTING_URL_MISMATCH')), wrongMarket.errors.join('; '));

  const noRoute = TwoGateVerifier.verifyOffer({ ...base, evidence_route: null, listing_observed_at: null });
  assert.equal(noRoute.passed, false, 'a marketplace page alone is still not independent evidence');
});

test('Phase 116: the automatic activation switch still gates the scheduler', () => {
  const evaluation = evaluateAmazonCandidate({ candidate: listingCandidate(), env: ENV, now: NOW });
  assert.equal(evaluation.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION);
  const blocked = activateContinuousOffer({
    offer: evaluation.offer,
    env: { ...ENV, AMAZON_CONTINUOUS_ACTIVATION_ENABLED: 'false' },
    now: NOW
  });
  assert.equal(blocked.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION);
  assert.deepEqual(blocked.reasons, ['ACTIVATION_DISABLED_BY_POLICY']);

  const killSwitch = activateContinuousOffer({
    offer: evaluation.offer,
    env: { ...ENV, AMAZON_DIRECT_ASIN_ENABLED: 'false' },
    now: NOW
  });
  assert.equal(killSwitch.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION);
  assert.deepEqual(killSwitch.reasons, ['ACTIVATION_DISABLED_BY_POLICY']);
});

test('Phase 116: activation refuses an offer whose route is unsupported or stale', () => {
  const evaluation = evaluateAmazonCandidate({ candidate: listingCandidate(), env: ENV, now: NOW });
  const stale = activateContinuousOffer({
    offer: { ...evaluation.offer, evidence_provenance: { ...evaluation.offer.evidence_provenance, rules_version: 'WAVE10C-2026-12-14' } },
    env: ENV,
    now: NOW
  });
  assert.deepEqual(stale.reasons, ['EVIDENCE_RULES_VERSION_STALE']);

  const noRoute = activateContinuousOffer({
    offer: { ...evaluation.offer, evidence_route: null, evidence_provenance: { ...evaluation.offer.evidence_provenance, evidence_route: null } },
    env: ENV,
    now: NOW
  });
  assert.deepEqual(noRoute.reasons, ['EVIDENCE_ROUTE_UNSUPPORTED']);
});
