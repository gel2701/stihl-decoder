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

test('Wave 10C §7: a missing or unknown independent evidence scope fails closed', () => {
  const unknown = evaluateAmazonCandidate({ candidate: candidate({ independent_evidence_scope: null }), env: ENV, now: NOW });
  assert.equal(unknown.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(unknown.reasons.includes('INDEPENDENT_EVIDENCE_SCOPE_UNKNOWN'), unknown.reasons.join('; '));

  const partOnly = evaluateAmazonCandidate({ candidate: candidate({ independent_evidence_scope: 'PART_ONLY' }), env: ENV, now: NOW });
  assert.equal(partOnly.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(partOnly.reasons.includes('INDEPENDENT_ASIN_RELATION_UNSUPPORTED'));

  const bound = evaluateAmazonCandidate({ candidate: candidate(), env: ENV, now: NOW });
  assert.equal(bound.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, bound.reasons.join('; '));
  assert.equal(bound.offer.evidence_provenance.rules_version, EVIDENCE_RULES_VERSION);
  assert.equal(bound.offer.evidence_provenance.independent_evidence_scope, 'ASIN_PART_RELATION');
  assert.equal(bound.offer.evidence_provenance.independent_evidence_checked_at, '2026-12-01T00:00:00Z');
});

test('Wave 10C §7: an undated independent document is never presented as fresh evidence', () => {
  for (const value of [null, '', 'not-a-date']) {
    const result = evaluateAmazonCandidate({
      candidate: candidate({ independent_evidence_checked_at: value }),
      env: ENV,
      now: NOW
    });
    assert.equal(result.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE, `value ${String(value)}`);
    assert.ok(result.reasons.includes('INDEPENDENT_EVIDENCE_UNDATED'), result.reasons.join('; '));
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
  assert.equal(result.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(result.reasons.includes('BRAND_NOT_VERIFIABLE'), result.reasons.join('; '));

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
  assert.equal(inBody.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(inBody.reasons.includes('TITLE_MISSING_PART_NUMBER_BODY_MENTIONS_PART'), inBody.reasons.join('; '));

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
    evidence_provenance: { independent_evidence_scope: 'ASIN_PART_RELATION', independent_evidence_checked_at: '2026-12-01T00:00:00Z' }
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
        source_payload: candidate({ independent_evidence_scope: null })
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
  assert.equal(gap.reason, 'INDEPENDENT_ASIN_RELATION_UNSUPPORTED');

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
  assert.equal(noDestination.reason, 'NL_DESTINATION_NOT_EVIDENCED');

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
  assert.equal(german.outcome, OVERLAY_EVIDENCE_OUTCOMES.FULLY_PROVEN, 'a German delivery offer needs no Dutch shipping');

  assert.equal(shouldSuspendOverlayOffer({ marketplace: 'amazon.nl', status: 'ACTIVE' }, {}).suspend, false);
  assert.equal(shouldSuspendOverlayOffer({ marketplace: 'amazon.nl', status: 'ACTIVE' }, { AMAZON_OVERLAY_EVIDENCE_ENFORCEMENT: 'true' }).suspend, true);
});
