/**
 * tests/de11_amazon_refresh.test.js
 *
 * Phase DE-11 — limited, restartable refresh of the Amazon.de delivery proof.
 *
 * Pins the refresh rules that protect the German buy buttons:
 *
 *  1. fresh proof is reused and never planned again
 *  2. proof that expires inside the window is planned first
 *  3. expired proof is planned, and stays expired without new proof (fail closed)
 *  4. a record without proof is planned only when the run asks for it
 *  5. an observation is accepted only with HTTP 200, a German delivery address,
 *     the same ASIN and a recent timestamp
 *  6. applying an accepted observation changes the German fields only: status,
 *     product match and every Dutch fact stay the same
 *  7. a rejected observation never creates or extends German proof
 *  8. the dry run changes nothing
 *
 * Run: node tests/de11_amazon_refresh.test.js
 */

import assert from 'node:assert/strict';

const {
  applyAmazonGermanEvidenceRefresh,
  amazonGermanEvidenceTimestamp,
  classifyAmazonGermanEvidence,
  planAmazonGermanEvidenceRefresh,
  shouldAcceptAmazonRefreshObservation,
  summarizeAmazonGermanEvidence
} = await import('../src/affiliate/AmazonDeEvidenceRefresh.js');

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-11T12:00:00.000Z');
const iso = (offsetDays) => new Date(NOW - offsetDays * DAY).toISOString();

let passed = 0;
const check = (name, fn) => {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
};

const germanOffer = (overrides = {}) => ({
  part_number: '11211903300',
  asin: 'B0TEST0001',
  marketplace: 'amazon.de',
  status: 'ACTIVE',
  product_title: 'Stihl Kupplung 1121 190 3300',
  // A direct product URL is built by the affiliate provider, never by a test.
  direct_affiliate_url: 'https://www.amazon.de/angebot/B0TEST0001?tag=srihldecode00-21',
  shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED',
  ...overrides
});

const withProof = (daysOld, overrides = {}) => germanOffer({
  ships_to_de: true,
  shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
  last_shipping_verified_de: iso(daysOld),
  shipping_evidence_de: {
    source: 'LIVE_PRODUCT_PAGE_DELIVERY_CHECK',
    checked_at: iso(daysOld),
    confirmed: true,
    delivery_postcode: '10115'
  },
  ...overrides
});

const observation = (overrides = {}) => ({
  asin: 'B0TEST0001',
  part_number: '11211903300',
  url: 'https://www.amazon.de/angebot/B0TEST0001',
  http_status: 200,
  delivery_location: '10115\u200c Berlin',
  delivery_postcode: '10115',
  buy_control: true,
  deliverable: true,
  checked_at: iso(1),
  delivery_text: 'Kostenlose Lieferung nach Berlin 10115',
  ...overrides
});

/* 1 ------------------------------------------------------------------ fresh */

check('fresh proof is reused, not planned', () => {
  const offer = withProof(3);
  assert.equal(classifyAmazonGermanEvidence(offer, NOW, { windowDays: 7 }), 'USABLE');
  const plan = planAmazonGermanEvidenceRefresh([offer], { now: NOW, windowDays: 7, includeMissing: true });
  assert.equal(plan.entries.length, 0);
  assert.equal(plan.due_total, 0);
});

/* 2 --------------------------------------------------------------- expiring */

check('proof that runs out inside the window is planned first', () => {
  const expiring = withProof(27);
  const missing = germanOffer({ asin: 'B0TEST0002', part_number: '11211903301' });
  assert.equal(classifyAmazonGermanEvidence(expiring, NOW, { windowDays: 7 }), 'EXPIRING');
  const plan = planAmazonGermanEvidenceRefresh([missing, expiring], { now: NOW, windowDays: 7, includeMissing: true });
  assert.equal(plan.entries.length, 2);
  assert.equal(plan.entries[0].asin, 'B0TEST0001');
  assert.equal(plan.entries[0].reason, 'EXPIRING');
  assert.equal(plan.entries[1].reason, 'MISSING');
});

/* 3 ---------------------------------------------------------------- expired */

check('expired proof is planned and stays expired without new proof', () => {
  const expired = withProof(40);
  assert.equal(classifyAmazonGermanEvidence(expired, NOW, { windowDays: 7 }), 'EXPIRED');
  const plan = planAmazonGermanEvidenceRefresh([expired], { now: NOW, windowDays: 7 });
  assert.equal(plan.entries.length, 1);
  const result = applyAmazonGermanEvidenceRefresh([expired], [], { now: NOW, apply: true, phase: 'DE-11' });
  assert.equal(result.refreshed, 0);
  assert.equal(result.offers[0].last_shipping_verified_de, iso(40));
  assert.equal(classifyAmazonGermanEvidence(result.offers[0], NOW, { windowDays: 7 }), 'EXPIRED');
});

/* 4 ------------------------------------------------------------ missing one */

check('a record without proof is planned only when asked', () => {
  const missing = germanOffer();
  assert.equal(classifyAmazonGermanEvidence(missing, NOW, { windowDays: 7 }), 'MISSING');
  assert.equal(planAmazonGermanEvidenceRefresh([missing], { now: NOW, windowDays: 7 }).entries.length, 0);
  assert.equal(planAmazonGermanEvidenceRefresh([missing], { now: NOW, windowDays: 7, includeMissing: true }).entries.length, 1);
});

/* 5 ------------------------------------------------------------- acceptance */

check('acceptance needs HTTP 200, a German address, the same ASIN and a recent check', () => {
  const base = { now: NOW };
  assert.equal(shouldAcceptAmazonRefreshObservation(observation(), { ...base, asin: 'B0TEST0001' }).accepted, true);
  assert.equal(shouldAcceptAmazonRefreshObservation(observation({ http_status: 503 }), base).accepted, false);
  assert.equal(shouldAcceptAmazonRefreshObservation(observation({ deliverable: false }), base).accepted, false);
  assert.equal(shouldAcceptAmazonRefreshObservation(observation({ delivery_location: '1017 Amsterdam' }), base).accepted, false);
  assert.equal(shouldAcceptAmazonRefreshObservation(observation({ asin: 'B0OTHER001' }), { ...base, asin: 'B0TEST0001' }).accepted, false);
  assert.equal(shouldAcceptAmazonRefreshObservation(observation({ checked_at: iso(31) }), base).accepted, false);
  assert.equal(shouldAcceptAmazonRefreshObservation(observation({ captcha: true }), base).accepted, false);
  assert.equal(shouldAcceptAmazonRefreshObservation(observation({ checked_at: 'not a date' }), base).accepted, false);
});

/* 6 ------------------------------------------------------------------ apply */

check('apply changes the German fields only and leaves Dutch records alone', () => {
  const dutch = {
    part_number: '11211903302',
    asin: 'B0TESTNL001',
    marketplace: 'amazon.nl',
    status: 'ACTIVE',
    shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED',
    direct_affiliate_url: 'https://www.amazon.nl/aanbod/B0TESTNL001?tag=srihldecoder2-21'
  };
  const target = germanOffer();
  const offers = [dutch, target];
  const beforeDutch = JSON.stringify(dutch);
  const result = applyAmazonGermanEvidenceRefresh(offers, [observation()], { now: NOW, apply: true, phase: 'DE-11' });
  assert.equal(result.refreshed, 1);
  assert.equal(result.offers.length, 2);
  assert.equal(JSON.stringify(result.offers[0]), beforeDutch);
  const next = result.offers[1];
  assert.equal(next.status, 'ACTIVE');
  assert.equal(next.ships_to_de, true);
  assert.equal(next.shipping_status_de, 'SHIPS_TO_DE_CONFIRMED');
  assert.equal(next.last_shipping_verified_de, iso(1));
  assert.equal(next.shipping_evidence_de.checked_at, iso(1));
  assert.equal(next.shipping_evidence_de.delivery_postcode, '10115');
  assert.equal(next.direct_affiliate_url, target.direct_affiliate_url);
  assert.equal(next.product_title, target.product_title);
  assert.equal(next.shipping_to_nl_status, target.shipping_to_nl_status);
  assert.equal(classifyAmazonGermanEvidence(next, NOW, { windowDays: 7 }), 'USABLE');
});

/* 7 --------------------------------------------------------------- rejected */

check('a rejected observation never creates or extends German proof', () => {
  const missing = germanOffer();
  const expired = withProof(45, { asin: 'B0TEST0003', part_number: '11211903303' });
  const rejected = [
    observation({ http_status: 429 }),
    observation({ asin: 'B0TEST0003', http_status: 200, deliverable: false }),
    observation({ asin: 'B0TEST0003', delivery_location: '1017 Amsterdam' })
  ];
  const result = applyAmazonGermanEvidenceRefresh([missing, expired], rejected, { now: NOW, apply: true });
  assert.equal(result.refreshed, 0);
  assert.equal(result.rejected.length, 3);
  assert.equal(result.offers[0].ships_to_de, undefined);
  assert.equal(result.offers[1].last_shipping_verified_de, iso(45));
  assert.equal(classifyAmazonGermanEvidence(result.offers[1], NOW, { windowDays: 7 }), 'EXPIRED');
});

/* 8 ---------------------------------------------------------------- dry run */

check('the dry run plans the refresh but writes nothing', () => {
  const target = withProof(32);
  const result = applyAmazonGermanEvidenceRefresh([target], [observation()], { now: NOW, apply: false });
  assert.equal(result.refreshed, 1);
  assert.equal(result.applied, false);
  assert.equal(result.offers[0], target);
  assert.equal(amazonGermanEvidenceTimestamp(result.offers[0]), Date.parse(iso(32)));
});

/* 9 ---------------------------------------------------------------- summary */

check('the summary counts usable, expiring, expired and missing proof', () => {
  const offers = [withProof(2), withProof(28, { asin: 'B0TEST0004' }), withProof(35, { asin: 'B0TEST0005' }), germanOffer({ asin: 'B0TEST0006' })];
  const summary = summarizeAmazonGermanEvidence(offers, { now: NOW, windowDays: 7 });
  assert.equal(summary.total, 4);
  assert.equal(summary.usable, 1);
  assert.equal(summary.expiring, 1);
  assert.equal(summary.expired, 1);
  assert.equal(summary.missing, 1);
  assert.equal(summary.due, 2);
  assert.equal(summary.needs_proof, 1);
});

console.log(`\nDE-11 Amazon.de refresh: ${passed} checks passed`);
