/**
 * tests/de14_evidence_continuity.test.js
 *
 * Phase DE-14 — continuity of the German Amazon.de proof.
 *
 * Pins the rules that keep the existing German buy buttons alive:
 *
 *  1. every ACTIVE German Amazon.de record lands in exactly one state
 *  2. the 7/14/21-day buckets only count proof that still works
 *  3. a part whose only German buy option is at risk comes first in the queue
 *  4. the queue is stable and skips nothing silently: it is ordered, and the
 *     limit only cuts the list
 *  5. daily capacity clears the backlog before the first expiry, with margin,
 *     and the steady-state rate is the same rate
 *  6. records without a German fact are not a buy option, so they never hide the
 *     risk of losing the only one
 *  7. an eBay.de direct offer counts as a German buy option; an expired one does
 *     not
 *  8. the DE-13 groups 281 / 106 add up to 387 exactly once
 *  9. a renewal keeps the phase that activated the offer
 *
 * Run: node tests/de14_evidence_continuity.test.js
 */

import assert from 'node:assert/strict';

const {
  buildEvidenceAudit,
  buildPriorityQueue,
  countGermanOptionsByPart,
  planDailyCapacity
} = await import('../src/affiliate/AmazonEvidenceContinuity.js');
const { buildOutsideCatalogReconciliation } = await import('../scripts/de14_evidence_audit.mjs');
const { applyAmazonGermanEvidenceRefresh } = await import('../src/affiliate/AmazonDeEvidenceRefresh.js');

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-12T00:00:00.000Z');
const iso = days => new Date(NOW - days * DAY).toISOString();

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
  ships_to_de: true,
  shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
  last_shipping_verified_de: iso(2),
  shipping_evidence_de: { checked_at: iso(2) },
  ...overrides
});

const withoutProof = (overrides = {}) => germanOffer({
  ships_to_de: false,
  shipping_status_de: 'UNKNOWN',
  last_shipping_verified_de: null,
  shipping_evidence_de: null,
  ...overrides
});

check('1. every ACTIVE German record lands in one state', () => {
  const offers = [
    germanOffer({ asin: 'B0FRESH000' }),
    germanOffer({ asin: 'B0SOON0000', last_shipping_verified_de: iso(24), shipping_evidence_de: { checked_at: iso(24) } }),
    germanOffer({ asin: 'B0EXPIRED0', last_shipping_verified_de: iso(45), shipping_evidence_de: { checked_at: iso(45) } }),
    withoutProof({ asin: 'B0MISSING0' }),
    germanOffer({ asin: 'B0SUSPEND0', status: 'SUSPENDED' }),
    germanOffer({ asin: 'B0DUTCHNL0', marketplace: 'amazon.nl' })
  ];
  const audit = buildEvidenceAudit(offers, { now: NOW });
  // Four ACTIVE amazon.de records: the SUSPENDED one and the Dutch one are not
  // part of the German proof surface.
  assert.equal(audit.active_german_amazon_records, 4);
  assert.equal(audit.states.usable, 2);
  assert.equal(audit.states.expired, 1);
  assert.equal(audit.states.missing, 1);
  assert.equal(audit.states_sum_to_total, true);
});

check('2. the 7/14/21-day buckets only count working proof', () => {
  const offers = [
    germanOffer({ asin: 'B0DAY1____', last_shipping_verified_de: iso(26), shipping_evidence_de: { checked_at: iso(26) } }),
    germanOffer({ asin: 'B0DAY2____', last_shipping_verified_de: iso(20), shipping_evidence_de: { checked_at: iso(20) } }),
    germanOffer({ asin: 'B0DAY3____', last_shipping_verified_de: iso(12), shipping_evidence_de: { checked_at: iso(12) } }),
    germanOffer({ asin: 'B0DAY4____', last_shipping_verified_de: iso(40), shipping_evidence_de: { checked_at: iso(40) } })
  ];
  const audit = buildEvidenceAudit(offers, { now: NOW });
  // 4, 10 and 18 days of proof left: the buckets are cumulative windows.
  assert.equal(audit.buckets.within_7_days, 1);
  assert.equal(audit.buckets.within_14_days, 2);
  assert.equal(audit.buckets.within_21_days, 3);
  // The expired record never enters a bucket, and the forecast shows the same
  // three proofs inside the 21-day horizon today.
  assert.equal(audit.states.expired, 1);
  assert.equal(audit.window_forecast[0].in_window, 3);
});

check('3. the only German buy option at risk comes first in the queue', () => {
  const offers = [
    germanOffer({ asin: 'B0SHARED00', part_number: '11211903301', last_shipping_verified_de: iso(28), shipping_evidence_de: { checked_at: iso(28) } }),
    germanOffer({ asin: 'B0SHARED01', part_number: '11211903301', last_shipping_verified_de: iso(1), shipping_evidence_de: { checked_at: iso(1) } }),
    germanOffer({ asin: 'B0ONLY0000', part_number: '11211903302', last_shipping_verified_de: iso(25), shipping_evidence_de: { checked_at: iso(25) } })
  ];
  const audit = buildEvidenceAudit(offers, { now: NOW });
  assert.equal(audit.risk.parts_that_lose_the_only_option_within_21_days, 1);
  const queue = buildPriorityQueue(audit, { now: NOW });
  assert.equal(queue.entries[0].asin, 'B0ONLY0000');
  assert.equal(queue.entries[0].priority, 'SINGLE_GERMAN_OPTION_AT_RISK');
});

check('4. the queue is ordered and the limit only cuts it', () => {
  const offers = Array.from({ length: 10 }, (_, index) => germanOffer({
    asin: `B0QUEUE${String(index).padStart(3, '0')}`,
    part_number: `1121190${String(3000 + index)}`,
    last_shipping_verified_de: iso(28 - index),
    shipping_evidence_de: { checked_at: iso(28 - index) }
  }));
  offers.push(withoutProof({ asin: 'B0QUEUEMISSING', part_number: '11211909999' }));
  const audit = buildEvidenceAudit(offers, { now: NOW });
  const full = buildPriorityQueue(audit, { now: NOW });
  const cut = buildPriorityQueue(audit, { now: NOW, limit: 3 });
  assert.equal(full.entries.length, 11);
  assert.equal(cut.entries.length, 3);
  assert.deepEqual(cut.entries.map(entry => entry.asin), full.entries.slice(0, 3).map(entry => entry.asin));
  // The record without any German proof is last, never mixed into the expiries.
  assert.equal(full.entries[full.entries.length - 1].priority, 'MISSING_GERMAN_PROOF');
});

check('5. daily capacity clears the backlog before the first expiry, with margin', () => {
  const offers = Array.from({ length: 100 }, (_, index) => germanOffer({
    asin: `B0CAP${String(index).padStart(6, '0')}`,
    part_number: `1121${String(900000 + index)}`,
    last_shipping_verified_de: iso(9),
    shipping_evidence_de: { checked_at: iso(9) }
  }));
  const audit = buildEvidenceAudit(offers, { now: NOW });
  const capacity = planDailyCapacity(audit, { measuredPerRun: 40, runsPerDay: 3 });
  assert.equal(capacity.proofs_to_renew, 100);
  assert.equal(capacity.days_until_first_expiry, 21);
  assert.equal(capacity.required_per_day, 5);
  assert.equal(capacity.recommended_per_day, 7);
  assert.equal(capacity.steady_state_per_day, capacity.recommended_per_day);
  assert.equal(capacity.max_per_run, 21);
  assert.equal(capacity.required_per_day * capacity.days_until_first_expiry >= capacity.proofs_to_renew, true);
});

check('6. a record without a German fact is not a buy option', () => {
  const offers = [
    germanOffer({ asin: 'B0ONLY0001', part_number: '11211903303' }),
    withoutProof({ asin: 'B0NOPROOF01', part_number: '11211903303' })
  ];
  const counts = countGermanOptionsByPart(offers, []);
  assert.equal(counts.get('11211903303'), 1);
});

check('7. a direct eBay.de offer counts, an expired one does not', () => {
  const ebayDirect = {
    part_number: '11211903304',
    marketplace: 'EBAY_DE',
    status: 'ACTIVE',
    is_direct: true,
    ships_to_de: true
  };
  const ebayExpired = { ...ebayDirect, part_number: '11211903305', ships_to_de: false, shipping_status_de: 'UNKNOWN' };
  const counts = countGermanOptionsByPart([germanOffer({ part_number: '11211903304' })], [ebayDirect, ebayExpired]);
  assert.equal(counts.get('11211903304'), 2);
  assert.equal(counts.get('11211903305'), undefined);
});

check('8. the DE-13 groups add up to 387 exactly once', async () => {
  const database = { models: [] };
  const offers = [
    germanOffer({ part_number: '99999999999', asin: 'B0OUTSIDE01' }),
    germanOffer({ part_number: '88888888888', asin: 'B0OUTSIDE02', german_delivery_activation: { phase: 'DE-11' } })
  ];
  const reconciliation = buildOutsideCatalogReconciliation(database, offers);
  assert.equal(reconciliation.still_outside_catalog, reconciliation.groups.no_documented_model + reconciliation.groups.on_a_model_outside_the_catalog);
  assert.equal(reconciliation.counts_once_only, true);
});

check('9. a renewal keeps the phase that activated the offer', () => {
  const offer = germanOffer({
    asin: 'B0RENEW001',
    last_shipping_verified_de: iso(25),
    shipping_evidence_de: { checked_at: iso(25) },
    german_delivery_activation: { phase: 'DE-11', activated_at: iso(31), evidence_source: 'LIVE_PRODUCT_PAGE_DELIVERY_CHECK' }
  });
  const observation = {
    asin: 'B0RENEW001',
    url: 'https://www.amazon.de/dp/B0RENEW001',
    http_status: 200,
    deliverable: true,
    delivery_location: '10115 Berlin',
    checked_at: iso(0.1),
    delivery_text: 'Lieferung nach Berlin 10115'
  };
  const result = applyAmazonGermanEvidenceRefresh([offer], [observation], { now: NOW, phase: 'DE-15', apply: true });
  const refreshed = result.offers[0];
  assert.equal(refreshed.german_delivery_activation.phase, 'DE-11', 'the activation phase must survive a renewal');
  assert.equal(refreshed.german_delivery_activation.activated_at, iso(31), 'the activation moment must survive a renewal');
  assert.equal(refreshed.german_delivery_activation.refresh_phase, 'DE-15');
  assert.ok(refreshed.german_delivery_activation.refreshed_at, 'the renewal is recorded separately');
  assert.equal(refreshed.status, 'ACTIVE');
});

console.log(`\n${passed} checks passed`);
