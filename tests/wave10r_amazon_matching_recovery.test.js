import test from 'node:test';
import assert from 'node:assert/strict';

import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { AMAZON_QUEUE_STATUSES } from '../src/affiliate/AmazonContinuousQueue.js';
import { EVIDENCE_ROUTES, listingEvidence, titleMentionsPart } from '../src/affiliate/AmazonMatchingPolicy.js';
import { TwoGateVerifier } from '../src/affiliate/TwoGateVerifier.js';

const NOW = Date.parse('2026-12-27T08:00:00Z');
const ENV = {
  AMAZON_ASSOCIATE_TAG_NL: 'srihldecoder2-21',
  AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21'
};
const REGISTRY = { getOffer: () => null };

function baseDeCandidate(overrides = {}) {
  return {
    part_number: '11230302016',
    asin: 'B09W10RTST',
    marketplace: 'amazon.de',
    product_title: 'STIHL 1123 030 2016 Luftfilter',
    brand: 'STIHL',
    listing_observed_at: '2026-12-20T10:00:00Z',
    checked_at: '2026-12-20T10:00:00Z',
    delivery_status: 'SHIPS',
    ships_to_de: true,
    shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
    last_shipping_verified_de: '2026-12-20T10:00:00Z',
    delivery_evidence_date: '2026-12-20T10:00:00Z',
    delivery_destination_context: 'DE_CONFIRMED',
    ...overrides
  };
}

test('Wave 10R §9.1: exact part number in title is accepted', () => {
  const res = evaluateAmazonCandidate({
    candidate: baseDeCandidate(),
    registry: REGISTRY,
    env: ENV,
    now: NOW
  });
  assert.equal(res.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, res.reasons.join('; '));
  assert.equal(res.offer.evidence_route, EVIDENCE_ROUTES.AMAZON_LISTING_COMPATIBLE);
  assert.equal(res.offer.listing_part_number_source, 'TITLE');
});

test('Wave 10R §9.2: exact part number ONLY in description is accepted via Route B', () => {
  const res = evaluateAmazonCandidate({
    candidate: baseDeCandidate({
      product_title: 'STIHL Luftfilter für Motorsäge MS 210 MS 230 MS 250',
      description: 'Original STIHL Ersatzteil. Vergleichsnummer: 1123 030 2016. Passend für MS 230.'
    }),
    registry: REGISTRY,
    env: ENV,
    now: NOW
  });
  assert.equal(res.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, res.reasons.join('; '));
  assert.equal(res.offer.evidence_route, EVIDENCE_ROUTES.AMAZON_LISTING_COMPATIBLE);
  assert.equal(res.offer.listing_part_number_source, 'DESCRIPTION');
  assert.ok(res.offer.listing_part_number_observed_text.includes('1123 030 2016'));
});

test('Wave 10R §9.3: exact part number ONLY in technical specs, bullets, or OEM references is accepted', () => {
  const specsRes = evaluateAmazonCandidate({
    candidate: baseDeCandidate({
      product_title: 'Rotary Luftfilter passend für STIHL Motorsäge',
      brand: 'Rotary',
      technical_specs: { Herstellerartikelnummer: '1123-030-2016', Produkttyp: 'Luftfilter' }
    }),
    registry: REGISTRY,
    env: ENV,
    now: NOW
  });
  assert.equal(specsRes.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, specsRes.reasons.join('; '));
  assert.equal(specsRes.offer.listing_part_number_source, 'TECHNICAL_SPECS');

  const bulletsRes = evaluateAmazonCandidate({
    candidate: baseDeCandidate({
      product_title: 'Rotary Luftfilter passend für STIHL Motorsäge',
      brand: 'Rotary',
      bullets: ['Hochwertiger Luftfilter', 'Ersetzt STIHL 1123 030 2016']
    }),
    registry: REGISTRY,
    env: ENV,
    now: NOW
  });
  assert.equal(bulletsRes.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, bulletsRes.reasons.join('; '));
  assert.equal(bulletsRes.offer.listing_part_number_source, 'BULLETS');

  const oemRes = evaluateAmazonCandidate({
    candidate: baseDeCandidate({
      product_title: 'Rotary Luftfilter passend für STIHL Motorsäge',
      brand: 'Rotary',
      oem_references: ['STIHL 1123 030 2016']
    }),
    registry: REGISTRY,
    env: ENV,
    now: NOW
  });
  assert.equal(oemRes.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, oemRes.reasons.join('; '));
  assert.equal(oemRes.offer.listing_part_number_source, 'OEM_REFERENCE');
});

test('Wave 10R §9.4 & §9.5: Route B aftermarket succeeds without independent ASIN relation or separate manufacturer MPN, and unknown brand stays UNVERIFIED_AFTERMARKET', () => {
  const res = evaluateAmazonCandidate({
    candidate: baseDeCandidate({
      brand: '',
      manufacturer_part_number: null,
      independent_evidence_url: null,
      product_title: 'Luftfilter Ersatzteil passend für STIHL MS 230',
      description: 'Kompatibler Luftfilter, ersetzt OEM 1123 030 2016 und 1123 030 2017'
    }),
    registry: REGISTRY,
    env: ENV,
    now: NOW
  });
  assert.equal(res.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, res.reasons.join('; '));
  assert.equal(res.offer.evidence_route, EVIDENCE_ROUTES.AMAZON_LISTING_COMPATIBLE);
  assert.equal(res.offer.oem_brand_classification, 'UNVERIFIED_AFTERMARKET');
  assert.notEqual(res.offer.oem_brand_classification, 'GENUINE_STIHL');
  assert.equal(res.offer.manufacturer_part_number, '');
  assert.equal(res.offer.observed_stihl_reference, '1123 030 2016');

  const gate = TwoGateVerifier.verifyOffer(res.offer);
  assert.equal(gate.passed, true, gate.errors.join('; '));
});

test('Wave 10R §9.6 & §9.7: German 10115 delivery and Dutch delivery proofs stay strictly isolated', () => {
  const deOnly = evaluateAmazonCandidate({
    candidate: baseDeCandidate(),
    registry: REGISTRY,
    env: ENV,
    now: NOW
  });
  assert.equal(deOnly.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, deOnly.reasons.join('; '));
  assert.equal(deOnly.offer.ships_to_de, true);
  assert.equal(deOnly.offer.shipping_status_de, 'SHIPS_TO_DE_CONFIRMED');
  assert.equal(deOnly.offer.ships_to_nl, null);

  // NL-only delivery proof on amazon.nl must not be satisfied by DE proof
  const nlMissing = evaluateAmazonCandidate({
    candidate: baseDeCandidate({
      marketplace: 'amazon.nl',
      ships_to_nl: null,
      delivery_destination_context: null,
      delivery_evidence: 'Lieferung nach 10115 Berlin'
    }),
    registry: REGISTRY,
    env: ENV,
    now: NOW
  });
  assert.equal(nlMissing.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(nlMissing.reasons.includes('NL_DESTINATION_NOT_EVIDENCED'));
});

test('Wave 10R §9.8: complete machines, wrong part numbers, and accidental digit runs remain blocked', () => {
  assert.equal(titleMentionsPart('Artikel 911230302016', '11230302016'), false);
  assert.equal(titleMentionsPart('Code 1123 und 0302016', '11230302016'), false);

  const wrongPart = evaluateAmazonCandidate({
    candidate: baseDeCandidate({ product_title: 'STIHL 1123 030 2017 Luftfilter' }),
    registry: REGISTRY,
    env: ENV,
    now: NOW
  });
  assert.equal(wrongPart.status, AMAZON_QUEUE_STATUSES.REJECTED);
  assert.ok(wrongPart.reasons.includes('PROVEN_MISMATCH_DIFFERENT_PART_NUMBER'));

  const completeMachine = evaluateAmazonCandidate({
    candidate: baseDeCandidate({ product_title: 'STIHL 1123 030 2016 Benzin-Kettensäge ohne Akku' }),
    registry: REGISTRY,
    env: ENV,
    now: NOW
  });
  assert.equal(completeMachine.status, AMAZON_QUEUE_STATUSES.REJECTED);
  assert.ok(completeMachine.reasons.includes('PRODUCT_TYPE_MISMATCH_COMPLETE_MACHINE'));
});

test('Wave 10R §9.9 & §7: existing ACTIVE offers are preserved and official kit part numbers are not blocked for packaging', () => {
  const activeRes = evaluateAmazonCandidate({
    candidate: baseDeCandidate(),
    registry: { getOffer: () => ({ status: 'ACTIVE', kill_switch_id: 'KS-TEST-1' }) },
    env: ENV,
    now: NOW
  });
  assert.equal(activeRes.status, AMAZON_QUEUE_STATUSES.ALREADY_ACTIVE);
  assert.ok(activeRes.reasons.includes('EXISTING_ACTIVE_OFFER_KEPT'));

  const kitRes = evaluateAmazonCandidate({
    candidate: baseDeCandidate({
      part_number: '11230302016',
      official_kit_part: true,
      product_title: 'STIHL Service Kit 1123 030 2016 Luftfilter mit Zündkerze und Kraftstofffilter'
    }),
    registry: REGISTRY,
    env: ENV,
    now: NOW
  });
  assert.equal(kitRes.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, kitRes.reasons.join('; '));

  const evidence = listingEvidence({
    part_number: '11230302016',
    asin: 'B09W10RTST',
    marketplace: 'amazon.de',
    product_title: 'Luftfilter für STIHL',
    description: 'Passend als Ersatz für 1123 030 2016',
    listing_observed_at: '2026-12-20T10:00:00Z'
  });
  assert.equal(evidence.part_number_named, true);
  assert.equal(evidence.part_number_source, 'DESCRIPTION');
  assert.equal(evidence.product_type_named, true);
  assert.equal(evidence.product_type_source, 'TITLE');
});

test('Wave 10R §5: an explicit delivery refusal is never overridden by a positive flag', () => {
  const refusalNl = 'Dit item kan niet worden verzonden naar jouw geselecteerde bezorglocatie. Kies een andere bezorglocatie.';
  const onDe = evaluateAmazonCandidate({
    candidate: baseDeCandidate({
      ships_to_de: null,
      shipping_status_de: null,
      last_shipping_verified_de: null,
      delivery_destination_context: 'NL_CONFIRMED',
      delivery_evidence: refusalNl
    }),
    registry: REGISTRY,
    env: ENV,
    now: NOW
  });
  assert.equal(onDe.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(onDe.reasons.includes('MISSING_DE_OR_NL_DELIVERY_PROOF'));

  const onNl = evaluateAmazonCandidate({
    candidate: baseDeCandidate({
      marketplace: 'amazon.nl',
      ships_to_nl: true,
      delivery_destination_context: 'NL_CONFIRMED',
      delivery_evidence: refusalNl
    }),
    registry: REGISTRY,
    env: ENV,
    now: NOW
  });
  assert.equal(onNl.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(onNl.reasons.includes('MISSING_DELIVERY_PROOF'));

  const onDeProof = evaluateAmazonCandidate({
    candidate: baseDeCandidate({
      shipping_evidence_de: {
        source: 'LIVE_PRODUCT_PAGE_DELIVERY_CHECK',
        deliverable: false,
        delivery_location: '10115 Berlin',
        delivery_text: 'Dieser Artikel kann nicht an den ausgewählten Lieferort geliefert werden.',
        checked_at: '2026-12-20T10:00:00Z',
        confirmed: true
      }
    }),
    registry: REGISTRY,
    env: ENV,
    now: NOW
  });
  assert.equal(onDeProof.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(onDeProof.reasons.includes('MISSING_DE_OR_NL_DELIVERY_PROOF'));

  const bareNlFlag = evaluateAmazonCandidate({
    candidate: baseDeCandidate({
      ships_to_de: null,
      shipping_status_de: null,
      last_shipping_verified_de: null,
      delivery_evidence: null,
      shipping_evidence_description: null,
      ships_to_nl: true,
      shipping_evidence_url: 'https://example.com/listing/B09W10RTST',
      delivery_destination_context: 'NL_CONFIRMED'
    }),
    registry: REGISTRY,
    env: ENV,
    now: NOW
  });
  assert.equal(bareNlFlag.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(bareNlFlag.reasons.includes('MISSING_DE_OR_NL_DELIVERY_PROOF'));
});
