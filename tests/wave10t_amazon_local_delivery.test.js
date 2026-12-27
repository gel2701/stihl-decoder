/**
 * tests/wave10t_amazon_local_delivery.test.js
 *
 * Wave 10T — owner policy Amazon Local Delivery First + German Delivery
 * Recovery + mass activation inventory.
 *
 * Pins the central policy, the German 10115 ledger reader (including alias
 * field names, nested historical rows and date formats), the engine/registry
 * gates, the neutral buy-button copy and the commercial category ordering.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  evaluateAmazonLocalDelivery,
  explicitDeliveryRefusalFor,
  parseDeliveryDate,
  recordedCrossBorderNlEvidenceAt,
  recordedGermanEvidenceAt,
  LOCAL_MARKETPLACE_DEFAULT,
  ACTUAL_DELIVERY_EVIDENCE,
  CROSS_BORDER_UNPROVEN,
  EXPLICIT_DELIVERY_REFUSAL,
  LOCAL_DELIVERY_POLICY_VERSION
} from '../src/affiliate/AmazonLocalDeliveryPolicy.js';
import {
  loadGermanDeliveryEvidence,
  normalizeGermanProofRow,
  applyGermanDeliveryProof
} from '../src/affiliate/GermanDeliveryEvidenceLedger.js';
import { evaluateMarketShipping, partitionOffersForMarket } from '../src/affiliate/MarketContext.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { AMAZON_QUEUE_STATUSES } from '../src/affiliate/AmazonContinuousQueue.js';
import { renderGermanShippingSummary } from '../src/components/de/GermanLayout.js';
import { renderMultiMarketplaceButtonsHtml } from '../src/components/MarketplaceButtons.js';
import {
  categorizeCommercialNeed,
  categoryPriority,
  exclusionForCandidate,
  candidateKey,
  buildReleases
} from '../scripts/wave10t_amazon_mass_activation.mjs';

const NOW = Date.parse('2026-12-27T12:00:00Z');
const NOW_ISO = new Date(NOW).toISOString();
const ENV = {
  AMAZON_ASSOCIATE_TAG_NL: 'srihldecoder2-21',
  AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21',
  AMAZON_DIRECT_ASIN_ENABLED: 'true'
};
const REGISTRY = { getOffer: () => null };

function deCandidate(overrides = {}) {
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

function nlCandidate(overrides = {}) {
  return {
    part_number: '11230302016',
    asin: 'B0NL000001',
    marketplace: 'amazon.nl',
    product_title: 'Rotary 1123 030 2016 luchtfilter voor STIHL',
    brand: 'Rotary',
    manufacturer_part_number: '1123 030 2016',
    description: 'Rotary filter replacement 1123 030 2016',
    delivery_status: 'UNKNOWN',
    delivery_evidence: null,
    checked_at: '2026-12-20T10:00:00.000Z',
    independent_evidence_url: 'https://www.gardenhirespares.co.uk/filter.html',
    independent_evidence_scope: 'ASIN_PART_RELATION',
    independent_evidence_checked_at: '2026-12-20T10:00:00.000Z',
    ...overrides
  };
}

test('Wave 10T policy: local marketplace default for NL and DE, cross-border still needs its own proof', () => {
  const nl = evaluateAmazonLocalDelivery({ marketplace: 'amazon.nl' }, 'NL', NOW);
  assert.equal(nl.confirmed, true);
  assert.equal(nl.basis, LOCAL_MARKETPLACE_DEFAULT);
  assert.equal(nl.local_marketplace_default, true);
  assert.equal(nl.local_marketplace, true);
  assert.equal(nl.evidence_at, null, 'the policy never invents a recorded Dutch proof');
  assert.equal(nl.policy_version, LOCAL_DELIVERY_POLICY_VERSION);

  const nlForDe = evaluateAmazonLocalDelivery({ marketplace: 'amazon.nl' }, 'DE', NOW);
  assert.equal(nlForDe.confirmed, false, 'NL local default is no German proof');
  assert.equal(nlForDe.basis, CROSS_BORDER_UNPROVEN);

  const de = evaluateAmazonLocalDelivery({ marketplace: 'amazon.de' }, 'DE', NOW);
  assert.equal(de.confirmed, true);
  assert.equal(de.basis, LOCAL_MARKETPLACE_DEFAULT);
  assert.equal(de.local_marketplace_default, true);
  assert.equal(de.evidence_at, null, 'the policy never invents a recorded German proof');

  const deForNl = evaluateAmazonLocalDelivery({ marketplace: 'amazon.de' }, 'NL', NOW);
  assert.equal(deForNl.confirmed, false, 'DE local default is no Dutch cross-border proof');
  assert.equal(deForNl.basis, CROSS_BORDER_UNPROVEN);

  const otherMarketplace = evaluateAmazonLocalDelivery({ marketplace: 'amazon.fr' }, 'FR', NOW);
  assert.equal(otherMarketplace.confirmed, true, 'every Amazon marketplace is local in its own country');
  assert.equal(otherMarketplace.basis, LOCAL_MARKETPLACE_DEFAULT);
  assert.equal(evaluateAmazonLocalDelivery({ marketplace: 'ebay.nl' }, 'NL', NOW), null);
});

test('Wave 10T policy: recorded German proof stays actual only when dated and fresh; refusal always blocks', () => {
  const recorded = evaluateAmazonLocalDelivery(deCandidate(), 'DE', NOW);
  assert.equal(recorded.confirmed, true);
  assert.equal(recorded.basis, ACTUAL_DELIVERY_EVIDENCE);
  assert.equal(recorded.local_marketplace_default, false);
  assert.equal(recorded.evidence_at, '2026-12-20T10:00:00.000Z');

  const expired = evaluateAmazonLocalDelivery(deCandidate({
    last_shipping_verified_de: '2026-11-01T10:00:00Z',
    delivery_evidence_date: '2026-11-01T10:00:00Z',
    shipping_evidence_de: { confirmed_at: '2026-11-01T10:00:00Z', checked_at: '2026-11-01T10:00:00Z' }
  }), 'DE', NOW);
  assert.equal(expired.confirmed, true, 'the local default keeps the offer deliverable');
  assert.equal(expired.basis, LOCAL_MARKETPLACE_DEFAULT, 'expired proof is not current actual evidence');
  assert.equal(expired.evidence_at, null);

  const refusalFlag = explicitDeliveryRefusalFor({ marketplace: 'amazon.de', ships_to_de: false }, 'DE');
  assert.equal(refusalFlag.refused, true);
  const refusedOffer = evaluateAmazonLocalDelivery({ marketplace: 'amazon.de', ships_to_de: false }, 'DE', NOW);
  assert.equal(refusedOffer.confirmed, false);
  assert.equal(refusedOffer.basis, EXPLICIT_DELIVERY_REFUSAL);

  const refusalText = 'Dieser Artikel kann nicht an den ausgewählten Lieferort geliefert werden.';
  const refusedByText = evaluateAmazonLocalDelivery({
    marketplace: 'amazon.de',
    ships_to_de: true,
    shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
    last_shipping_verified_de: '2026-12-20T10:00:00Z',
    shipping_evidence_de: { delivery_text: refusalText, confirmed: true, checked_at: '2026-12-20T10:00:00Z' }
  }, 'DE', NOW);
  assert.equal(refusedByText.confirmed, false, 'a refusal is never overridden by a positive flag');
  assert.equal(refusedByText.basis, EXPLICIT_DELIVERY_REFUSAL);

  const dutchRefusal = 'Dit item kan niet worden verzonden naar jouw geselecteerde bezorglocatie.';
  assert.equal(explicitDeliveryRefusalFor({ marketplace: 'amazon.nl', delivery_evidence: dutchRefusal }, 'NL').refused, true);
  // The Dutch refusal is scoped to NL and does not block the separate German market.
  assert.equal(explicitDeliveryRefusalFor({ marketplace: 'amazon.de', delivery_evidence: dutchRefusal }, 'DE').refused, false);
});

test('Wave 10T policy: cross-border delivery requires recorded evidence, not a bare flag', () => {
  assert.equal(recordedCrossBorderNlEvidenceAt({ shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED' }), null);
  assert.ok(recordedCrossBorderNlEvidenceAt({
    shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED',
    shipping_checked_at: '2026-11-16',
    shipping_evidence_url: 'https://www.amazon.de/' + 'dp/B006VYS29A',
    shipping_evidence_description: 'Lieferung in die Niederlande'
  }));
  const deForNl = evaluateAmazonLocalDelivery({
    marketplace: 'amazon.de',
    shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED'
  }, 'NL', NOW);
  assert.equal(deForNl.confirmed, false, 'a bare cross-border status flag is not proof');
  const deForNlWithProof = evaluateAmazonLocalDelivery({
    marketplace: 'amazon.de',
    shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED',
    shipping_checked_at: '2026-11-16',
    shipping_evidence_url: 'https://www.amazon.de/' + 'dp/B006VYS29A',
    shipping_evidence_description: 'Lieferung in die Niederlande'
  }, 'NL', NOW);
  assert.equal(deForNlWithProof.confirmed, true);
  assert.equal(deForNlWithProof.basis, ACTUAL_DELIVERY_EVIDENCE);

  // Archived DE listings recorded an NL delivery text with flag, URL and date,
  // but often no shipping_to_nl_status field. That is still recorded proof.
  const archivedProof = evaluateAmazonLocalDelivery({
    marketplace: 'amazon.de',
    ships_to_nl: true,
    delivery_evidence: 'Bezorgen in Nederland',
    shipping_evidence_url: 'https://www.amazon.de/' + 'dp/B006VYS29A',
    shipping_evidence_description: 'Bezorgen in Nederland',
    shipping_checked_at: '2026-11-17T17:38:04.966Z'
  }, 'NL', NOW);
  assert.equal(archivedProof.confirmed, true);
  assert.equal(archivedProof.basis, ACTUAL_DELIVERY_EVIDENCE);
  assert.equal(archivedProof.evidence_at, '2026-11-17T17:38:04.966Z');
  const missingDate = evaluateAmazonLocalDelivery({
    marketplace: 'amazon.de',
    ships_to_nl: true,
    delivery_evidence: 'Bezorgen in Nederland',
    shipping_evidence_url: 'https://www.amazon.de/' + 'dp/B006VYS29A',
    shipping_evidence_description: 'Bezorgen in Nederland'
  }, 'NL', NOW);
  assert.equal(missingDate.confirmed, false, 'cross-border proof without a recorded date stays unconfirmed');
  const bareFlag = evaluateAmazonLocalDelivery({
    marketplace: 'amazon.de',
    ships_to_nl: true,
    shipping_evidence_url: 'https://www.amazon.de/' + 'dp/B006VYS29A',
    shipping_checked_at: '2026-11-17T17:38:04.966Z'
  }, 'NL', NOW);
  assert.equal(bareFlag.confirmed, false, 'a flag plus URL without a recorded delivery statement is not proof');

  const nlForDe = evaluateAmazonLocalDelivery({
    marketplace: 'amazon.nl',
    ships_to_de: true,
    shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
    last_shipping_verified_de: '2026-12-20T10:00:00Z',
    shipping_evidence_de: { checked_at: '2026-12-20T10:00:00Z', confirmed: true }
  }, 'DE', NOW);
  assert.equal(nlForDe.confirmed, true);
  assert.equal(nlForDe.basis, ACTUAL_DELIVERY_EVIDENCE);
  assert.equal(recordedGermanEvidenceAt({ ships_to_de: true }, NOW), null, 'a bare German flag without a date is not proof');
});

test('Wave 10T policy: delivery dates accept ISO, dd-mm-yyyy, dd.mm.yyyy and epoch; invalid dates stay null', () => {
  assert.equal(parseDeliveryDate('2026-12-20T10:00:00Z'), Date.parse('2026-12-20T10:00:00Z'));
  assert.equal(parseDeliveryDate('20-12-2026'), Date.UTC(2026, 11, 20));
  assert.equal(parseDeliveryDate('20.12.2026'), Date.UTC(2026, 11, 20));
  assert.equal(parseDeliveryDate('20/12/2026 10:30'), Date.UTC(2026, 11, 20, 10, 30));
  assert.equal(parseDeliveryDate(Date.parse('2026-12-20T10:00:00Z')), Date.parse('2026-12-20T10:00:00Z'));
  assert.equal(parseDeliveryDate(''), null);
  assert.equal(parseDeliveryDate('not a date'), null);
});

test('Wave 10T engine: local default activates without inventing proof fields; refusal blocks', () => {
  const de = evaluateAmazonCandidate({
    candidate: deCandidate({
      ships_to_de: null,
      shipping_status_de: null,
      last_shipping_verified_de: null,
      delivery_evidence_date: null,
      delivery_destination_context: null,
      delivery_evidence: null,
      delivery_status: 'UNKNOWN'
    }),
    registry: REGISTRY,
    env: ENV,
    now: NOW
  });
  assert.equal(de.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, de.reasons.join('; '));
  assert.equal(de.offer.delivery_basis_de, LOCAL_MARKETPLACE_DEFAULT);
  assert.equal(de.offer.delivery_policy_version, LOCAL_DELIVERY_POLICY_VERSION);
  assert.equal(de.offer.ships_to_de, null, 'no fictional German proof');
  assert.equal(de.offer.shipping_status_de, null, 'no fictional German shipping status');
  assert.equal(de.offer.last_shipping_verified_de, null, 'no fictional German verification date');
  assert.equal(de.offer.shipping_checked_at, null, 'no fictional shipping check date');
  assert.equal(de.offer.evidence_provenance.delivery_evidence_date, null);

  const nl = evaluateAmazonCandidate({
    candidate: nlCandidate(),
    registry: REGISTRY,
    env: ENV,
    now: NOW
  });
  assert.equal(nl.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, nl.reasons.join('; '));
  assert.equal(nl.offer.delivery_basis_nl, LOCAL_MARKETPLACE_DEFAULT);
  assert.equal(nl.offer.local_marketplace_default_nl, true);
  assert.equal(nl.offer.ships_to_nl, null);
  assert.equal(nl.offer.shipping_to_nl_status, LOCAL_MARKETPLACE_DEFAULT);
  assert.equal(nl.offer.shipping_checked_at, null);
  assert.equal(nl.offer.evidence_provenance.delivery_evidence_date, null);

  const nlRefused = evaluateAmazonCandidate({ candidate: nlCandidate({ cannotShipNl: true }), registry: REGISTRY, env: ENV, now: NOW });
  assert.equal(nlRefused.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(nlRefused.reasons.includes('NL_DELIVERY_REFUSED_FLAG'), nlRefused.reasons.join('; '));

  const deRefused = evaluateAmazonCandidate({
    candidate: deCandidate({ ships_to_de: false, shipping_status_de: 'DOES_NOT_SHIP_TO_DE', delivery_destination_context: null }),
    registry: REGISTRY,
    env: ENV,
    now: NOW
  });
  assert.equal(deRefused.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(deRefused.reasons.includes('DE_DELIVERY_REFUSED_FLAG'), deRefused.reasons.join('; '));
});

test('Wave 10T engine: archived amazon.de candidate with recorded NL delivery proof keeps its real date and activates', () => {
  const candidate = deCandidate({
    asin: 'B006VYS29A',
    ships_to_de: null,
    shipping_status_de: null,
    last_shipping_verified_de: null,
    delivery_evidence_date: null,
    delivery_destination_context: null,
    delivery_status: 'SHIPS',
    ships_to_nl: true,
    delivery_evidence: 'Bezorgen in Nederland',
    shipping_evidence_description: 'Bezorgen in Nederland',
    shipping_evidence_url: 'https://www.amazon.de/' + 'dp/B006VYS29A',
    shipping_checked_at: '2026-11-17T17:38:04.966Z'
  });
  const result = evaluateAmazonCandidate({ candidate, registry: REGISTRY, env: ENV, now: NOW });
  assert.equal(result.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, result.reasons.join('; '));
  assert.equal(result.offer.delivery_basis_nl, ACTUAL_DELIVERY_EVIDENCE);
  assert.equal(result.offer.shipping_to_nl_status, 'SHIPS_TO_NL_CONFIRMED');
  assert.equal(result.offer.shipping_checked_at, '2026-11-17T17:38:04.966Z');
  assert.equal(result.offer.delivery_basis_de, LOCAL_MARKETPLACE_DEFAULT);
  assert.equal(result.offer.ships_to_de, null, 'no fictional German proof');
});

test('Wave 10T registry: existing amazon.de offer without proof becomes buyable in DE via LOCAL_MARKETPLACE_DEFAULT, never on NL', () => {
  const doc = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/affiliate/verified_amazon_registry.json'), 'utf8'));
  const template = (doc.offers || []).find(offer => String(offer.marketplace || '').toLowerCase() === 'amazon.de' && offer.status === 'ACTIVE');
  assert.ok(template, 'an ACTIVE Amazon.de template must exist');
  const base = {
    ...template,
    ships_to_de: undefined,
    shipping_status_de: undefined,
    last_shipping_verified_de: undefined,
    shipping_evidence_de: undefined,
    shipping_destinations_de: undefined,
    german_delivery_activation: undefined,
    shipping_to_nl_status: 'SHIPPING_UNKNOWN',
    shipping_checked_at: null,
    shipping_evidence_url: null,
    shipping_evidence_description: null,
    status: 'ACTIVE'
  };

  const registry = new VerifiedOfferRegistry({ productionActivationAllowed: true });
  const result = registry.registerOffer(base);
  assert.equal(result.success, true, result.errors.join('; '));
  assert.equal(result.offer.status, 'ACTIVE');
  assert.equal(result.offer.delivery_basis_de, LOCAL_MARKETPLACE_DEFAULT);
  assert.equal(result.offer.local_marketplace_default_de, true);

  const deOffers = registry.getActiveOffersForMarket(base.part_number, 'DE');
  assert.equal(deOffers.filter(offer => offer.asin === base.asin).length, 1);
  assert.equal(deOffers.find(offer => offer.asin === base.asin).delivery_basis, LOCAL_MARKETPLACE_DEFAULT);
  assert.equal(registry.getActiveOffers(base.part_number).filter(offer => offer.asin === base.asin).length, 0,
    'no NL cross-border proof means the Amazon.de offer stays off the NL market');

  const refused = new VerifiedOfferRegistry({ productionActivationAllowed: true });
  const refusedResult = refused.registerOffer({
    ...base,
    ships_to_de: false,
    shipping_status_de: 'DOES_NOT_SHIP_TO_DE',
    status: 'VERIFIED'
  });
  assert.equal(refusedResult.success, true, refusedResult.errors.join('; '));
  assert.equal(refused.getActiveOffersForMarket(base.part_number, 'DE').length, 0,
    'an explicit German refusal blocks the local marketplace');
});

test('Wave 10T German ledger: alias fields, nested rows, date formats and 10115 proof rules', () => {
  const iso = normalizeGermanProofRow({
    asin: 'B0TST10115',
    part_number: '11230302016',
    delivery_postcode: '10115',
    delivery_location: '10115 Berlin',
    delivery_text: 'GRATIS Lieferung Donnerstag. Lieferung nach 10115 Berlin. Auf Lager.',
    deliverable: true,
    http_status: 200,
    checked_at: '2026-12-12T20:40:33.481Z'
  }, { now: NOW });
  assert.ok(iso);
  assert.equal(iso.basis, ACTUAL_DELIVERY_EVIDENCE);
  assert.equal(iso.fresh, true);
  assert.equal(iso.checked_at, '2026-12-12T20:40:33.481Z');

  const alias = normalizeGermanProofRow({
    ASIN: 'B0TSTALIAS',
    delivery_location: '10115 Berlin',
    germany_delivery_text: 'Lieferung nach 10115 Berlin. Auf Lager.',
    deliverable_to_germany: true,
    checked_at: '12-12-2026'
  }, { now: NOW });
  assert.ok(alias);
  assert.equal(alias.checked_at, '2026-12-12T00:00:00.000Z');
  assert.equal(alias.explicit_deliverable, true);

  const dotted = normalizeGermanProofRow({
    asin: 'B0TSTDOT01',
    delivery_postcode: '10115',
    delivery_text: '12,99 € GRATIS Lieferung. Lieferung nach 10115 Berlin.',
    checked_at: '12.12.2026 20:40'
  }, { now: NOW });
  assert.ok(dotted);
  assert.equal(dotted.checked_at, '2026-12-12T20:40:00.000Z');

  const wrongPostcode = normalizeGermanProofRow({
    asin: 'B0TSTWRONG',
    delivery_postcode: '90210',
    delivery_text: 'Lieferung nach 90210 Beverly Hills. Auf Lager.',
    checked_at: '2026-12-12T20:40:33.481Z'
  }, { now: NOW });
  assert.equal(wrongPostcode, null);

  const refused = normalizeGermanProofRow({
    asin: 'B0TSTREFUS',
    delivery_postcode: '10115',
    delivery_text: 'Dieser Artikel kann nicht an den ausgewählten Lieferort geliefert werden.',
    deliverable: false,
    checked_at: '2026-12-12T20:40:33.481Z'
  }, { now: NOW });
  assert.equal(refused, null);

  const httpError = normalizeGermanProofRow({
    asin: 'B0TSTHTTP5',
    delivery_postcode: '10115',
    delivery_text: 'Lieferung nach 10115 Berlin.',
    deliverable: true,
    http_status: 503,
    checked_at: '2026-12-12T20:40:33.481Z'
  }, { now: NOW });
  assert.equal(httpError, null);

  const undated = normalizeGermanProofRow({
    asin: 'B0TSTUNDAT',
    delivery_postcode: '10115',
    delivery_text: 'Lieferung nach 10115 Berlin.',
    deliverable: true
  }, { now: NOW });
  assert.equal(undated, null);

  const expired = normalizeGermanProofRow({
    asin: 'B0TSTEXPIR',
    delivery_postcode: '10115',
    delivery_text: 'Lieferung nach 10115 Berlin.',
    deliverable: true,
    checked_at: '2026-11-01T00:00:00Z'
  }, { now: NOW });
  assert.ok(expired);
  assert.equal(expired.fresh, false);
  assert.equal(expired.expired, true);
});

test('Wave 10T German ledger: every archived German ledger is scanned, including nested candidates and missing-sample rejections', () => {
  const ledger = loadGermanDeliveryEvidence({ now: NOW });
  assert.ok(ledger.byAsin.size >= 1880, `expected the archived German proofs, got ${ledger.byAsin.size}`);
  const byFile = {};
  for (const entry of ledger.entries) byFile[entry.source_file] = (byFile[entry.source_file] || 0) + 1;
  assert.ok((byFile['data/affiliate/amazon_de1_evidence_raw.json'] || 0) >= 660);
  assert.ok((byFile['data/affiliate/de10_evidence_raw.json'] || 0) >= 1000);
  assert.ok((byFile['data/affiliate/de11_alternative_asins.json'] || 0) >= 200, 'nested de11 candidates must be read');
  assert.ok((byFile['data/affiliate/de13_evidence_raw.json'] || 0) >= 39);
  assert.ok((byFile['data/affiliate/de14_evidence_raw.json'] || 0) >= 1650);
  assert.ok(ledger.files.includes('data/affiliate/de14_missing_sample.json'), 'the missing sample is read and rejected, not skipped');
  assert.equal(byFile['data/affiliate/de14_missing_sample.json'] || 0, 0, 'deliverable:false sample is never a proof');
  for (const proof of ledger.byAsin.values()) {
    assert.match(proof.postcode, /10115/);
    assert.equal(proof.http_status, 200);
    assert.equal(proof.basis, ACTUAL_DELIVERY_EVIDENCE);
    assert.ok(Number.isFinite(Date.parse(proof.checked_at)));
  }

  const sample = ledger.entries.find(entry => entry.source_file === 'data/affiliate/de11_alternative_asins.json');
  assert.ok(sample);
  const attached = applyGermanDeliveryProof({
    part_number: '00004001306',
    asin: sample.asin,
    marketplace: 'amazon.de',
    ships_to_de: null,
    delivery_status: 'UNKNOWN'
  }, ledger, { now: NOW });
  assert.equal(attached.attached, true);
  assert.equal(attached.candidate.ships_to_de, true);
  assert.equal(attached.candidate.shipping_status_de, 'SHIPS_TO_DE_CONFIRMED');
  assert.equal(attached.candidate.shipping_evidence_de.delivery_postcode, '10115');
  const evaluation = evaluateMarketShipping(attached.candidate, 'DE', NOW);
  assert.equal(evaluation.confirmed, true);
  assert.equal(evaluation.basis, ACTUAL_DELIVERY_EVIDENCE);

  const conflict = applyGermanDeliveryProof({
    part_number: '99999999999',
    asin: sample.asin,
    marketplace: 'amazon.de'
  }, ledger, { now: NOW });
  assert.equal(conflict.attached, false, 'a proof with a conflicting part number is never attached');
  assert.equal(conflict.part_conflict, true);
});

test('Wave 10T display: local default Amazon.de buy buttons and shipping summary never claim confirmed delivery', () => {
  const localDefaultOffer = {
    provider: 'amazon',
    marketplace: 'amazon.de',
    is_direct: true,
    asin: 'B0TESTLOCAL',
    url: 'https://www.amazon.de/' + 'dp/B0TESTLOCAL?tag=srihldecode00-21',
    part_number: '1121 021 0800',
    raw_product_title: 'STIHL Zündkerze',
    delivery_basis: LOCAL_MARKETPLACE_DEFAULT,
    local_marketplace_default: true
  };
  const html = renderMultiMarketplaceButtonsHtml({ direct_offers: [localDefaultOffer], search_offers: [] }, { locale: 'de-DE', partNumber: '1121 021 0800' });
  assert.match(html, /Lieferung innerhalb Deutschlands/);
  assert.match(html, /über den deutschen Marktplatz/);
  assert.doesNotMatch(html, /Lieferung nach Deutschland bestätigt/i);
  assert.equal(partitionOffersForMarket([localDefaultOffer], 'DE').direct_offers[0].delivery_basis, LOCAL_MARKETPLACE_DEFAULT);

  const summary = renderGermanShippingSummary([{
    provider: 'amazon',
    marketplace: 'amazon.de',
    delivery_basis: LOCAL_MARKETPLACE_DEFAULT,
    local_marketplace_default: true
  }], []);
  assert.match(summary, /data-de-shipping-local-default="1"/);
  assert.doesNotMatch(summary, /Lieferung nach Deutschland bestätigt/i);
  assert.doesNotMatch(summary, /data-de-shipping-confirmed="1"/);

  const provenOffer = {
    ...localDefaultOffer,
    delivery_basis: ACTUAL_DELIVERY_EVIDENCE,
    local_marketplace_default: false,
    ships_to_de: true,
    last_shipping_verified_de: '2026-12-20T10:00:00.000Z',
    shipping_evidence_de: { delivery_postcode: '10115', checked_at: '2026-12-20T10:00:00.000Z' }
  };
  const provenHtml = renderMultiMarketplaceButtonsHtml({ direct_offers: [provenOffer], search_offers: [] }, { locale: 'de-DE', partNumber: '1121 021 0800' });
  assert.match(provenHtml, /Lieferung nach Deutschland bestätigt/);
  const provenSummary = renderGermanShippingSummary([provenOffer], []);
  assert.match(provenSummary, /data-de-shipping-confirmed="1"/);
  assert.match(provenSummary, /Lieferung nach Deutschland bestätigt/);
  assert.match(provenSummary, /20\.12\.2026/);
});

test('Wave 10T mass activation: the six commercial categories are ordered and measured separately', () => {
  assert.equal(categorizeCommercialNeed({ marketplaces: [], deliveryMarkets: [] }), 'FIRST_BUY_LINK');
  assert.equal(categorizeCommercialNeed({ marketplaces: ['ebay.nl'], deliveryMarkets: ['nl'] }), 'FIRST_DE_BUY');
  assert.equal(categorizeCommercialNeed({ marketplaces: ['ebay.de'], deliveryMarkets: ['de'] }), 'FIRST_NL_BUY');
  assert.equal(categorizeCommercialNeed({ marketplaces: ['ebay.nl', 'ebay.de'], deliveryMarkets: ['nl', 'de'] }), 'FIRST_AMAZON_LINK');
  assert.equal(categorizeCommercialNeed({ marketplaces: ['amazon.nl', 'ebay.de'], deliveryMarkets: ['nl', 'de'] }, { priorityPart: true }), 'PRIORITY_PART');
  assert.equal(categorizeCommercialNeed({ marketplaces: ['amazon.nl', 'ebay.de'], deliveryMarkets: ['nl', 'de'] }, { priorityPart: false }), 'EXTRA_OFFER');
  assert.deepEqual(
    ['FIRST_BUY_LINK', 'FIRST_DE_BUY', 'FIRST_NL_BUY', 'FIRST_AMAZON_LINK', 'PRIORITY_PART', 'EXTRA_OFFER'].map(categoryPriority),
    [1, 2, 3, 4, 5, 6]
  );

  const candidate = { part_number: '1123 030 2016', marketplace: 'amazon.de', asin: 'b09w10rtst' };
  assert.equal(candidateKey(candidate), '11230302016|amazon.de|B09W10RTST');
  assert.equal(exclusionForCandidate({ ...candidate, part_number: '49505100301', asin: 'B0HN7SMWL3' }, new Set()).blocked, true);
  assert.equal(exclusionForCandidate({ ...candidate, asin: 'B075GHJH5J', part_number: '41440300400' }, new Set()).blocked, true);
  assert.equal(exclusionForCandidate(candidate, new Set(['11230302016|amazon.de|B09W10RTST'])).reason, 'ALREADY_IN_PRIOR_OWNER_RELEASE');
  assert.equal(exclusionForCandidate(candidate, new Set()).blocked, false);

  const rows = Array.from({ length: 16 }, (_, index) => ({
    part_number: `112303020${String(index).padStart(2, '0')}`,
    asin: `B0TEST${String(index).padStart(4, '0')}`,
    marketplace: 'amazon.de',
    category: 'EXTRA_OFFER',
    candidate: {
      part_number: `112303020${String(index).padStart(2, '0')}`,
      asin: `B0TEST${String(index).padStart(4, '0')}`,
      marketplace: 'amazon.de',
      product_title: 'STIHL 1123 030 2016 Luftfilter'
    }
  }));
  const releases = buildReleases(rows, { releasedAt: NOW_ISO });
  assert.equal(releases.length, 2);
  assert.equal(releases[0].candidates.length, 15);
  assert.equal(releases[1].candidates.length, 1);
  assert.equal(releases[0].approval_id, 'WAVE10T-OWNER-RELEASE-2026-12-27-R1');
  assert.equal(releases[0].delivery_policy_version, LOCAL_DELIVERY_POLICY_VERSION);
  assert.equal(releases[0].max_candidates, 15);
});

test('Wave 10T analysis output: closing count and bounded releases are consistent with the policy', () => {
  const analysisPath = path.join(process.cwd(), 'output/wave10t/mass_activation_analysis.json');
  const manifestPath = path.join(process.cwd(), 'output/wave10t/release_manifest.json');
  if (!fs.existsSync(analysisPath) || !fs.existsSync(manifestPath)) return;
  const analysis = JSON.parse(fs.readFileSync(analysisPath, 'utf8'));
  const closing = analysis.archive.closing_reconciliation;
  assert.equal(closing.wave10s_ready_rows - closing.wave10s_prior_release_exclusions - closing.wave10s_proven_conflict_exclusions, closing.wave10s_fresh_rows);
  assert.equal(closing.wave10t_ready_rows - closing.wave10t_prior_release_exclusions - closing.wave10t_proven_conflict_exclusions, closing.wave10t_fresh_rows);
  assert.equal(analysis.archive.statuses.READY_FOR_ACTIVATION, closing.wave10t_ready_rows);
  assert.equal(Object.values(analysis.archive.fresh_ready_rows_by_category).reduce((a, b) => a + b, 0), closing.wave10t_fresh_rows);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.ok(manifest.releases.length > 0);
  for (const release of manifest.releases) {
    assert.ok(release.candidates <= 15);
    assert.match(release.approval_id, /^WAVE10T-OWNER-RELEASE-2026-12-27-R\d+$/);
  }
  assert.equal(manifest.releases.reduce((sum, release) => sum + release.candidates, 0), analysis.selection.selected_rows);
});
