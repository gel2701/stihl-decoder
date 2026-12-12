/**
 * tests/de16_rolling_renewal.test.js
 *
 * Phase DE-16 — the rolling renewal of the German Amazon.de proof.
 *
 * Pins the rules that keep the German buy buttons alive without a new cliff:
 *
 *  1. every working proof is scheduled exactly once
 *  2. no day receives more proofs than the measured browser capacity
 *  3. the schedule starts as late as the capacity allows and never in the past
 *  4. inside one expiry day the only German buy option goes first
 *  5. the new expiry dates spread instead of one new cliff
 *  6. a plan that cannot reach its deadlines says so, and overdue proof starts today
 *  7. a record without any German proof is never scheduled
 *  8. a run on a later day catches up the work it skipped
 *  9. the cooldown blocks a failed measurement, and only for its three days
 *
 * Run: node tests/de16_rolling_renewal.test.js
 */

import assert from 'node:assert/strict';

const { buildEvidenceAudit } = await import('../src/affiliate/AmazonEvidenceContinuity.js');
const {
  buildRollingRenewalPlan,
  renewalEntriesDueOn,
  splitByCooldown
} = await import('../src/affiliate/AmazonRollingRenewal.js');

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
  last_shipping_verified_de: iso(0),
  shipping_evidence_de: { checked_at: iso(0) },
  ...overrides
});

const withoutProof = (overrides = {}) => germanOffer({
  ships_to_de: false,
  shipping_status_de: 'UNKNOWN',
  last_shipping_verified_de: null,
  shipping_evidence_de: null,
  ...overrides
});

const planOf = (offers, options = {}) => buildRollingRenewalPlan(
  buildEvidenceAudit(offers, { now: NOW }),
  { now: NOW, ...options }
);

check('1. every working proof is scheduled exactly once', () => {
  const offers = Array.from({ length: 100 }, (_, index) => germanOffer({
    asin: `B0SPREAD${String(index).padStart(2, '0')}`,
    part_number: `1121${String(900000 + index)}`
  }));
  const plan = planOf(offers, { capacityPerDay: 88 });
  const scheduled = plan.schedule.flatMap(day => day.asins);
  assert.equal(scheduled.length, 100);
  assert.equal(new Set(scheduled).size, 100);
  assert.equal(plan.proofs.to_renew, 100);
  assert.equal(plan.proofs.unscheduled, 0);
});

check('2. no day exceeds the measured capacity', () => {
  const offers = Array.from({ length: 200 }, (_, index) => germanOffer({
    asin: `B0CAP${String(index).padStart(6, '0')}`,
    part_number: `1122${String(800000 + index)}`
  }));
  const plan = planOf(offers, { capacityPerDay: 88 });
  assert.equal(plan.capacity.per_day, 88);
  assert.equal(plan.capacity.days_of_work, 3);
  for (const day of plan.schedule) assert.ok(day.count <= 88, `${day.date} has ${day.count}`);
  assert.equal(plan.schedule.reduce((sum, day) => sum + day.count, 0), 200);
});

check('3. the schedule starts as late as the capacity allows, never in the past', () => {
  const offers = Array.from({ length: 100 }, (_, index) => germanOffer({
    asin: `B0LATE${String(index).padStart(6, '0')}`,
    part_number: `1123${String(700000 + index)}`
  }));
  const plan = planOf(offers, { capacityPerDay: 88, marginDays: 2 });
  // All proof expires on 11 January 2027; two days of work end two days before it.
  assert.equal(plan.before.peak.date, '2027-01-11');
  assert.equal(plan.before.peak.proofs, 100);
  assert.equal(plan.capacity.first_renewal_date, '2027-01-08');
  assert.equal(plan.capacity.last_renewal_date, '2027-01-09');
  for (const day of plan.schedule) assert.ok(day.date >= '2026-12-12', `${day.date} is in the past`);
});

check('4. inside one expiry day the only German buy option goes first', () => {
  const offers = [
    germanOffer({ asin: 'B0ZZZ00001', part_number: '11111111111' }),
    germanOffer({ asin: 'B0AAA00001', part_number: '22222222222' }),
    germanOffer({ asin: 'B0AAA00002', part_number: '22222222222' })
  ];
  const audit = buildEvidenceAudit(offers, { now: NOW });
  const plan = buildRollingRenewalPlan(audit, { now: NOW, capacityPerDay: 10 });
  const order = plan.schedule[0].entries.map(entry => entry.asin);
  // B0ZZZ00001 is the only German option of its part, so it is measured first
  // even though its ASIN sorts last.
  assert.equal(order[0], 'B0ZZZ00001');
  assert.equal(plan.schedule[0].only_german_option, 1);
});

check('5. the new expiry dates spread instead of one new cliff', () => {
  const offers = Array.from({ length: 200 }, (_, index) => germanOffer({
    asin: `B0FAN${String(index).padStart(6, '0')}`,
    part_number: `1124${String(600000 + index)}`
  }));
  const plan = planOf(offers, { capacityPerDay: 88 });
  assert.equal(plan.before.peak.proofs, 200);
  assert.ok(plan.after.peak.proofs <= 88, `peak after renewal is ${plan.after.peak.proofs}`);
  assert.ok(plan.after.expiry_by_day.length >= 3, 'the proof lands on several expiry dates');
  const afterTotal = plan.after.expiry_by_day.reduce((sum, row) => sum + row.proofs, 0);
  assert.equal(afterTotal, 200);
  assert.equal(plan.capacity.steady_state_per_day, Math.ceil(200 / 30));
});

check('6. a plan that cannot reach its deadlines says so, and overdue proof starts today', () => {
  const many = Array.from({ length: 300 }, (_, index) => germanOffer({
    asin: `B0SHORT${String(index).padStart(5, '0')}`,
    part_number: `1125${String(500000 + index)}`
  }));
  const short = planOf(many, { capacityPerDay: 10, marginDays: 2 });
  // 300 proofs at 10 per day do not fit in the days before 11 January.
  assert.equal(short.capacity.capacity_sufficient, false);
  assert.equal(short.proofs.unscheduled + short.schedule.reduce((sum, day) => sum + day.count, 0), 300);

  const expired = planOf([
    germanOffer({ asin: 'B0EXPIRED1', part_number: '11219999999', last_shipping_verified_de: iso(45), shipping_evidence_de: { checked_at: iso(45) } }),
    germanOffer({ asin: 'B0FRESH001', part_number: '11219999998' })
  ], { capacityPerDay: 10 });
  // The 45-day-old proof already expired: it is today's work, not a future slot.
  assert.equal(expired.proofs.already_expired, 1);
  assert.equal(expired.schedule[0].date, '2026-12-12');
  assert.equal(expired.capacity.capacity_sufficient, true);
});

check('7. a record without any German proof is never scheduled', () => {
  const plan = planOf([
    germanOffer({ asin: 'B0WITHPROOF', part_number: '11211903303' }),
    withoutProof({ asin: 'B0NOPROOF01', part_number: '11211903304' })
  ], { capacityPerDay: 10 });
  assert.equal(plan.proofs.to_renew, 1);
  assert.equal(plan.missing_workstock.records, 1);
  assert.deepEqual(plan.missing_workstock.part_numbers, ['11211903304']);
  assert.equal(plan.schedule.flatMap(day => day.asins).includes('B0NOPROOF01'), false);
  assert.ok(plan.missing_workstock.retry_after_days >= 1);
});

check('8. a run on a later day catches up the work it skipped', () => {
  const offers = Array.from({ length: 100 }, (_, index) => germanOffer({
    asin: `B0CATCH${String(index).padStart(5, '0')}`,
    part_number: `1126${String(400000 + index)}`
  }));
  const plan = planOf(offers, { capacityPerDay: 88 });
  assert.equal(renewalEntriesDueOn(plan, '2027-01-08').length, 88);
  assert.equal(renewalEntriesDueOn(plan, '2027-01-07').length, 0);
  // One skipped day means the next run takes both days.
  assert.equal(renewalEntriesDueOn(plan, '2027-01-09').length, 100);
});

check('9. the cooldown blocks a failed measurement, and only for its three days', () => {
  const due = [
    { asin: 'B0FAILED01' },
    { asin: 'B0FAILED02' },
    { asin: 'B0WORKED01' }
  ];
  const ledger = {
    results: [
      { asin: 'B0FAILED01', checked_at: iso(1), deliverable: false },
      { asin: 'B0FAILED02', checked_at: iso(4), deliverable: false },
      { asin: 'B0WORKED01', checked_at: iso(1), deliverable: true }
    ]
  };
  const { ready, blocked } = splitByCooldown(due, ledger, { now: NOW });
  assert.deepEqual(ready.map(entry => entry.asin), ['B0FAILED02', 'B0WORKED01']);
  assert.deepEqual(blocked.map(entry => entry.asin), ['B0FAILED01']);
  assert.ok(blocked[0].retry_after > iso(0));
});

console.log(`\n${passed} checks passed`);
