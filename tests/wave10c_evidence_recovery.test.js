import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EVIDENCE_RULES_VERSION,
  activateContinuousOffer,
  evaluateAmazonCandidate,
  reconcileQueueEvaluations
} from '../src/affiliate/AmazonContinuousEngine.js';
import {
  deriveBrandEvidence,
  productBrandMention
} from '../src/affiliate/AmazonContinuousSources.js';
import { AMAZON_QUEUE_STATUSES } from '../src/affiliate/AmazonContinuousQueue.js';
import {
  OVERLAY_EVIDENCE_OUTCOMES,
  reviewOverlayOfferEvidence,
  shouldSuspendOverlayOffer
} from '../src/affiliate/AmazonOverlayEvidencePolicy.js';

const ENV = {
  AMAZON_ASSOCIATE_TAG_NL: 'srihldecoder2-21',
  AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21',
  AMAZON_DIRECT_ASIN_ENABLED: 'true',
  AMAZON_CONTINUOUS_ACTIVATION_ENABLED: 'true'
};

const NOW = Date.parse('2026-12-14T16:00:00Z');

function candidate(overrides = {}) {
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
    independent_evidence_url: 'https://www.gardenhirespares.co.uk/filter.html',
    independent_evidence_scope: 'ASIN_PART_RELATION',
    independent_evidence_checked_at: '2026-12-01T00:00:00Z',
    checked_at: '2026-12-13T10:00:00Z',
    ...overrides
  };
}

test('Wave 10C §7: an undated or unbound independent source never reaches Route A', () => {
  // Phase 116: a PART_ONLY source is no longer a universal blocker. Without a
  // dated listing capture it still is: no route can then prove the ASIN-bound
  // product.
  const unknown = evaluateAmazonCandidate({ candidate: candidate({ independent_evidence_scope: null, checked_at: null }), env: ENV, now: NOW });
  assert.equal(unknown.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(unknown.reasons.includes('LISTING_EVIDENCE_UNDATED'), unknown.reasons.join('; '));

  const partOnly = evaluateAmazonCandidate({ candidate: candidate({ independent_evidence_scope: 'PART_ONLY', checked_at: null }), env: ENV, now: NOW });
  assert.equal(partOnly.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(partOnly.reasons.includes('LISTING_EVIDENCE_UNDATED'));

  // The same PART_ONLY source no longer blocks a dated listing capture.
  const listingRoute = evaluateAmazonCandidate({ candidate: candidate({ independent_evidence_scope: 'PART_ONLY' }), env: ENV, now: NOW });
  assert.equal(listingRoute.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, listingRoute.reasons.join('; '));
  assert.equal(listingRoute.evidence.evidence_route, 'AMAZON_LISTING_COMPATIBLE');
  assert.equal(listingRoute.offer.evidence_provenance.independent_evidence_scope, 'PART_ONLY', 'the source scope is never upgraded');

  const bound = evaluateAmazonCandidate({ candidate: candidate(), env: ENV, now: NOW });
  assert.equal(bound.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, bound.reasons.join('; '));
  assert.equal(bound.offer.evidence_provenance.rules_version, EVIDENCE_RULES_VERSION);
  assert.equal(bound.offer.evidence_provenance.independent_evidence_scope, 'ASIN_PART_RELATION');
  assert.equal(bound.offer.evidence_provenance.independent_evidence_checked_at, '2026-12-01T00:00:00Z');
});

test('Wave 10C §7: an undated document is never presented as fresh evidence', () => {
  // Phase 116: the route decides which date must exist. Without any recorded
  // date the candidate stays in NEEDS_EVIDENCE; today's date is never used.
  for (const value of [null, '', 'not-a-date']) {
    const result = evaluateAmazonCandidate({
      candidate: candidate({ independent_evidence_checked_at: value, checked_at: null, listing_observed_at: null }),
      env: ENV,
      now: NOW
    });
    assert.equal(result.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE, `value ${String(value)}`);
    assert.ok(result.reasons.includes('LISTING_EVIDENCE_UNDATED'), result.reasons.join('; '));
    assert.equal(result.offer, null);
  }
});

test('Wave 10C §4: a product-brand mention in the title is brand evidence, a compatibility mention is not', () => {
  const oem = productBrandMention('Stihl OEM 1123 030 2016 luchtfilter');
  assert.equal(oem?.brand, 'STIHL');
  assert.equal(oem?.source, 'TITLE_PRODUCT_BRAND_MENTION');

  const partNumber = productBrandMention('STIHL 0000 930 2246 maaidraad rond 2,4 mm');
  assert.equal(partNumber?.brand, 'STIHL');

  const compatibility = productBrandMention('Luchtfilter geschikt voor Stihl MS 261');
  assert.equal(compatibility, null, 'a machine reference is not a brand claim');

  const replacement = productBrandMention('65 BG85 Gebläse ersetzt Stihl 4229-120-1800');
  assert.equal(replacement, null, 'a replacement notice is not a brand claim');

  const store = deriveBrandEvidence({ byline: 'De YINETTECH Store openen', title: 'Stihl OEM 1123 030 2016 luchtfilter' });
  assert.equal(store.brand, 'STIHL');
  assert.equal(store.source, 'TITLE_PRODUCT_BRAND_MENTION');

  const storeOnly = deriveBrandEvidence({ byline: 'De YINETTECH Store openen', title: 'Luchtfilter geschikt voor Stihl MS 261' });
  assert.equal(storeOnly.brand, null);
  assert.equal(storeOnly.status, 'STORE_NAME_ONLY');
});

test('Wave 10C §4: a seller name never becomes a manufacturer brand', () => {
  const result = evaluateAmazonCandidate({
    candidate: candidate({
      brand: 'De YINETTECH Store openen',
      product_title: 'Luchtfilter geschikt voor Stihl MS 261 1123 030 2016'
    }),
    env: ENV,
    now: NOW
  });
  assert.equal(result.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, result.reasons.join('; '));
  assert.equal(result.offer.oem_brand_classification, 'UNVERIFIED_AFTERMARKET');
  assert.equal(result.offer.evidence_provenance.brand_source, 'UNSPECIFIED_COMPATIBLE_AFTERMARKET');

  const recovered = evaluateAmazonCandidate({
    candidate: candidate({
      brand: 'De YINETTECH Store openen',
      product_title: 'Stihl OEM 1123 030 2016 luchtfilter'
    }),
    env: ENV,
    now: NOW
  });
  assert.equal(recovered.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, recovered.reasons.join('; '));
  assert.equal(recovered.offer.evidence_provenance.brand_source, 'TITLE_PRODUCT_BRAND_MENTION');
});

test('Wave 10C §5: a missing part number in the title is unresolved evidence, not a proven mismatch', () => {
  const inBody = evaluateAmazonCandidate({
    candidate: candidate({
      product_title: 'Originele luchtfilter voor STIHL',
      description: 'Past op STIHL 1123 030 2016 en 1123 030 2017'
    }),
    env: ENV,
    now: NOW
  });
  assert.equal(inBody.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, inBody.reasons.join('; '));
  assert.equal(inBody.offer.listing_part_number_source, 'DESCRIPTION');

  const undecided = evaluateAmazonCandidate({
    candidate: candidate({ product_title: 'Originele luchtfilter', description: 'Luchtfilter voor STIHL' }),
    env: ENV,
    now: NOW
  });
  assert.equal(undecided.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(undecided.reasons.includes('TITLE_MISSING_PART_NUMBER'));

  const mismatch = evaluateAmazonCandidate({
    candidate: candidate({ product_title: 'Rotary 1123 030 2017 luchtfilter' }),
    env: ENV,
    now: NOW
  });
  assert.equal(mismatch.status, AMAZON_QUEUE_STATUSES.REJECTED);
  assert.ok(mismatch.reasons.includes('PROVEN_MISMATCH_DIFFERENT_PART_NUMBER'), mismatch.reasons.join('; '));
});

test('Wave 10C §7: no activation path accepts an offer from an older rule set', () => {
  const offer = {
    part_number: '11230302016',
    asin: 'B0NL000001',
    marketplace: 'amazon.nl',
    evidence_route: 'INDEPENDENT_ASIN_VERIFIED',
    evidence_provenance: {
      evidence_route: 'INDEPENDENT_ASIN_VERIFIED',
      independent_evidence_scope: 'ASIN_PART_RELATION',
      independent_evidence_checked_at: '2026-12-01T00:00:00Z'
    }
  };
  const stale = activateContinuousOffer({ offer, env: ENV, now: NOW });
  assert.equal(stale.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION);
  assert.deepEqual(stale.reasons, ['EVIDENCE_RULES_VERSION_STALE']);

  const wrongScope = activateContinuousOffer({
    offer: { ...offer, evidence_provenance: { ...offer.evidence_provenance, rules_version: EVIDENCE_RULES_VERSION, independent_evidence_scope: null } },
    env: ENV,
    now: NOW
  });
  assert.deepEqual(wrongScope.reasons, ['INDEPENDENT_EVIDENCE_SCOPE_UNKNOWN']);

  const undated = activateContinuousOffer({
    offer: { ...offer, evidence_provenance: { ...offer.evidence_provenance, rules_version: EVIDENCE_RULES_VERSION, independent_evidence_checked_at: null } },
    env: ENV,
    now: NOW
  });
  assert.deepEqual(undated.reasons, ['INDEPENDENT_EVIDENCE_UNDATED']);

  // Phase 116: Route B needs its own dated listing evidence at activation time.
  const routeB = {
    part_number: '11230302016',
    asin: 'B0NL000001',
    marketplace: 'amazon.nl',
    evidence_route: 'AMAZON_LISTING_COMPATIBLE',
    evidence_provenance: {
      evidence_route: 'AMAZON_LISTING_COMPATIBLE',
      listing_url: 'https://www.amazon.nl/dp/B0NL000001',
      listing_observed_at: null,
      rules_version: EVIDENCE_RULES_VERSION
    }
  };
  assert.deepEqual(activateContinuousOffer({ offer: routeB, env: ENV, now: NOW }).reasons, ['LISTING_EVIDENCE_UNDATED']);
  const datedRouteB = activateContinuousOffer({
    offer: { ...routeB, evidence_provenance: { ...routeB.evidence_provenance, listing_observed_at: '2026-12-13T10:00:00Z' } },
    env: ENV,
    now: NOW
  });
  assert.equal(
    (datedRouteB.reasons || []).includes('LISTING_EVIDENCE_UNDATED'),
    false,
    'a dated Route B offer passes the route guard and is decided by the remaining gates'
  );
});

test('Wave 10C §8: a stale READY status is re-evaluated and an ACTIVE offer is never touched', () => {
  const queue = {
    items: {
      'a|amazon.nl|B0NL000001': {
        key: 'a|amazon.nl|B0NL000001',
        part_number: '11230302016',
        asin: 'B0NL000001',
        marketplace: 'amazon.nl',
        status: AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION,
        attempts: 0,
        source_payload: candidate({ independent_evidence_scope: null, checked_at: null })
      },
      'b|amazon.nl|B0NL000002': {
        key: 'b|amazon.nl|B0NL000002',
        part_number: '11230302016',
        asin: 'B0NL000002',
        marketplace: 'amazon.nl',
        status: AMAZON_QUEUE_STATUSES.ACTIVE,
        attempts: 0,
        source_payload: candidate({ asin: 'B0NL000002' })
      }
    }
  };
  const result = reconcileQueueEvaluations(queue, { env: ENV, now: NOW, apply: true });
  assert.equal(result.rules_version, EVIDENCE_RULES_VERSION);
  assert.equal(result.evaluated, 1, 'an ACTIVE offer is not re-opened');
  assert.equal(result.changed, 1);
  assert.equal(queue.items['a|amazon.nl|B0NL000001'].status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.equal(queue.items['a|amazon.nl|B0NL000001'].evidence_rules_version, EVIDENCE_RULES_VERSION);
  assert.equal(queue.items['b|amazon.nl|B0NL000002'].status, AMAZON_QUEUE_STATUSES.ACTIVE);
});

test('Wave 10C §6: the overlay evidence review flags a gap and suspends only when enforcement is on', () => {
  const gap = reviewOverlayOfferEvidence({
    part_number: '11230302016',
    asin: 'B0NL000001',
    marketplace: 'amazon.nl',
    status: 'ACTIVE',
    independent_evidence_url: 'https://www.gardenhirespares.co.uk/filter.html',
    independent_evidence_scope: 'PART_ONLY',
    delivery_destination_context: 'NL_CONFIRMED'
  });
  assert.equal(gap.outcome, OVERLAY_EVIDENCE_OUTCOMES.SUSPEND_AS_VERIFIED_BUY_LINK);
  // Phase 116: a PART_ONLY source no longer blocks on its own; the missing
  // dated listing capture is the gap.
  assert.equal(gap.reason, 'LISTING_EVIDENCE_UNDATED');

  const noDestination = reviewOverlayOfferEvidence({
    part_number: '11230302016',
    asin: 'B0NL000001',
    marketplace: 'amazon.nl',
    status: 'ACTIVE',
    independent_evidence_url: 'https://www.gardenhirespares.co.uk/filter.html',
    independent_evidence_scope: 'ASIN_PART_RELATION',
    independent_evidence_checked_at: '2026-12-01T00:00:00Z',
    delivery_destination_context: 'MARKETPLACE_DEFAULT_ONLY'
  });
  // Wave 10T — amazon.nl is deliverable in NL by LOCAL_MARKETPLACE_DEFAULT; a
  // missing destination is no longer an evidence gap by itself.
  assert.equal(noDestination.outcome, OVERLAY_EVIDENCE_OUTCOMES.FULLY_PROVEN);
  assert.equal(noDestination.reason, null);

  const refusedOverlay = reviewOverlayOfferEvidence({
    part_number: '11230302016',
    asin: 'B0NL000001',
    marketplace: 'amazon.nl',
    status: 'ACTIVE',
    independent_evidence_url: 'https://www.gardenhirespares.co.uk/filter.html',
    independent_evidence_scope: 'ASIN_PART_RELATION',
    independent_evidence_checked_at: '2026-12-01T00:00:00Z',
    delivery_destination_context: 'MARKETPLACE_DEFAULT_ONLY',
    delivery_evidence: 'Dit item kan niet worden verzonden naar jouw geselecteerde bezorglocatie.'
  });
  assert.equal(refusedOverlay.outcome, OVERLAY_EVIDENCE_OUTCOMES.SUSPEND_AS_VERIFIED_BUY_LINK);
  assert.equal(refusedOverlay.reason, 'NL_DELIVERY_REFUSED');

  const proven = reviewOverlayOfferEvidence({
    part_number: '11230302016',
    asin: 'B0NL000001',
    marketplace: 'amazon.nl',
    status: 'ACTIVE',
    independent_evidence_url: 'https://www.gardenhirespares.co.uk/filter.html',
    independent_evidence_scope: 'ASIN_PART_RELATION',
    independent_evidence_checked_at: '2026-12-01T00:00:00Z',
    delivery_destination_context: 'NL_CONFIRMED'
  });
  assert.equal(proven.outcome, OVERLAY_EVIDENCE_OUTCOMES.FULLY_PROVEN);

  const german = reviewOverlayOfferEvidence({
    part_number: '11230302016',
    asin: 'B0DE000001',
    marketplace: 'amazon.de',
    status: 'ACTIVE',
    independent_evidence_url: 'https://www.gardenhirespares.co.uk/filter.html',
    independent_evidence_scope: 'ASIN_PART_RELATION',
    independent_evidence_checked_at: '2026-12-01T00:00:00Z',
    ships_to_de: true,
    last_shipping_verified_de: '2026-12-01T00:00:00Z'
  });
  // Wave 10T: the German local proof does not prove cross-border NL delivery;
  // an amazon.de offer on the NL page still needs its own recorded NL proof.
  assert.equal(german.outcome, OVERLAY_EVIDENCE_OUTCOMES.SUSPEND_AS_VERIFIED_BUY_LINK);
  assert.equal(german.reason, 'NL_DESTINATION_NOT_EVIDENCED');

  assert.equal(shouldSuspendOverlayOffer({ marketplace: 'amazon.nl', status: 'ACTIVE' }, {}).suspend, false);
  assert.equal(shouldSuspendOverlayOffer({ marketplace: 'amazon.nl', status: 'ACTIVE' }, { AMAZON_OVERLAY_EVIDENCE_ENFORCEMENT: 'true' }).suspend, true);
});

test('Wave 10X: a component listing that names its chainsaw is not rejected as a complete machine', () => {
  const component = evaluateAmazonCandidate({
    candidate: candidate({
      part_number: '11210302003',
      asin: 'B0DPWRV3ST',
      product_title: '44.7mm Zuiger 10mm Pin Ring Compatibel met Stihl 026 MS260 Benzine Kettingzaag Vervangen 1121 030 2003',
      brand: 'Luxuyvarna',
      manufacturer_part_number: '1121 030 2003',
      independent_evidence_url: 'https://example.test/listing/11210302003',
      independent_evidence_scope: 'ASIN_PART_RELATION',
      delivery_status: 'UNKNOWN',
      ships_to_nl: null
    }),
    env: ENV,
    now: NOW
  });
  assert.equal(component.reasons.includes('PRODUCT_TYPE_MISMATCH_COMPLETE_MACHINE'), false, component.reasons.join('; '));

  // Guard stays fail-closed for real complete machines and complete sprayers.
  const complete = evaluateAmazonCandidate({
    candidate: candidate({
      part_number: '11210302003',
      product_title: 'STIHL MS 261 benzinekettingzaag 45 cm 1121 030 2003',
      brand: 'STIHL',
      manufacturer_part_number: '1121 030 2003'
    }),
    env: ENV,
    now: NOW
  });
  assert.equal(complete.reasons.includes('PRODUCT_TYPE_MISMATCH_COMPLETE_MACHINE'), true);

  const sprayer = evaluateAmazonCandidate({
    candidate: candidate({
      part_number: '42550194930',
      asin: 'B0TESTG31X',
      product_title: 'Stihl handsproeier, SG 31, oranje, 20 x 20 x 40 cm, 42550194930',
      brand: 'STIHL',
      manufacturer_part_number: '4255 019 4930'
    }),
    env: ENV,
    now: NOW
  });
  assert.equal(sprayer.reasons.includes('PRODUCT_TYPE_MISMATCH_COMPLETE_MACHINE'), true);
});
