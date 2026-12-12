/**
 * tests/de17_evidence_monitor.test.js
 *
 * Phase DE-17 — the daily watch on the German Amazon.de proof.
 *
 * Pins what the monitor may and may not say:
 *
 *  1. the report counts the three stores the way the planner does
 *  2. an expiry group is only "on time" when its renewal is planned before the
 *     expiry day
 *  3. proofs that expire first are planned first
 *  4. a record without any German proof is never due for a renewal run
 *  5. the cooldown of a failed measurement is reported with its retry moment
 *  6. no browser run is asked for when nothing is due
 *  7. one issue, found by its marker, never a second copy
 *  8. a comment is written only when the alert state changes
 *  9. the issue body carries the marker and the measured numbers
 *
 * Run: node tests/de17_evidence_monitor.test.js
 */

import assert from 'node:assert/strict';

const {
  buildMonitorReport,
  renderIssueBody,
  decideIssueAction,
  parseIssueState,
  syncIssue,
  DE17_ISSUE_MARKER
} = await import('../scripts/de17_evidence_monitor.mjs');

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-12T00:00:00.000Z');
const iso = days => new Date(NOW - days * DAY).toISOString();

let passed = 0;
const check = async (name, fn) => {
  await fn();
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

const reportOf = (offers, options = {}) => buildMonitorReport({
  registry: { offers },
  ebay: { offers: [] },
  ledger: { results: [] },
  now: NOW,
  ...options
});

await check('1. the report counts the stores the way the planner does', () => {
  const offers = [
    germanOffer({ asin: 'B0USABLE001', part_number: '11111111111' }),
    germanOffer({ asin: 'B0USABLE002', part_number: '22222222222' }),
    withoutProof({ asin: 'B0MISSING01', part_number: '33333333333' })
  ];
  const report = reportOf(offers);
  assert.equal(report.evidence.active_german_amazon_records, 3);
  assert.equal(report.evidence.usable, 2);
  assert.equal(report.evidence.missing, 1);
  assert.equal(report.capacity.proofs_to_renew, 2);
  assert.equal(report.capacity.per_day, 88);
});

await check('2. a group is only on time when its renewal is planned before the expiry day', () => {
  // Two proofs that run out tomorrow with room for one check per day: the second
  // one lands on the expiry day itself, which is not "in time".
  const offers = [
    germanOffer({ asin: 'B0LATE00001', part_number: '11111111112', last_shipping_verified_de: iso(29), shipping_evidence_de: { checked_at: iso(29) } }),
    germanOffer({ asin: 'B0LATE00002', part_number: '22222222223', last_shipping_verified_de: iso(29), shipping_evidence_de: { checked_at: iso(29) } })
  ];
  const report = reportOf(offers, { capacityPerDay: 1 });
  assert.equal(report.expiry_groups.length, 1);
  assert.equal(report.expiry_groups[0].proofs, 2);
  assert.equal(report.expiry_groups[0].margin_days, 0);
  assert.equal(report.expiry_groups[0].on_time, true);
  assert.equal(report.expiry_groups[0].tight, true);
  assert.equal(report.early_expiry_on_time, true);
});

await check('3. proofs that expire first are planned first, with margin', () => {
  const offers = [
    germanOffer({ asin: 'B0EARLY0001', part_number: '11111111113', last_shipping_verified_de: iso(24), shipping_evidence_de: { checked_at: iso(24) } }),
    ...Array.from({ length: 40 }, (_, index) => germanOffer({
      asin: `B0LATER${String(index).padStart(4, '0')}`,
      part_number: `1122${String(700000 + index)}`
    }))
  ];
  const report = reportOf(offers);
  assert.equal(report.expiry_groups.length, 2);
  const [early, later] = report.expiry_groups;
  // 6 days left against 30: the early proof gets its own late slot and does not
  // pull the 40 fresh proofs forward.
  assert.ok(early.expiry < later.expiry);
  assert.equal(early.last_renewal_day, early.expiry);
  assert.equal(early.margin_days, 0);
  assert.equal(early.tight, true);
  assert.equal(early.on_time, true);
  assert.equal(later.first_renewal_day, '2027-01-09');
  assert.equal(later.margin_days, 2);
  assert.equal(report.early_expiry_on_time, true);
});

await check('4. a record without any German proof is never due for a renewal run', () => {
  const report = reportOf([withoutProof({ asin: 'B0NOPROOF02', part_number: '44444444444' })]);
  assert.equal(report.due_today.scheduled, 0);
  assert.equal(report.due_today.ready, 0);
  assert.equal(report.missing_workstock.records, 1);
  assert.equal(report.expiry_groups.length, 0);
});

await check('5. the cooldown of a failed measurement is reported with its retry moment', () => {
  const report = buildMonitorReport({
    registry: { offers: [withoutProof({ asin: 'B0COOLDOWN1', part_number: '55555555555' })] },
    ebay: { offers: [] },
    ledger: { results: [{ asin: 'B0COOLDOWN1', checked_at: iso(1), deliverable: false }] },
    now: NOW
  });
  assert.equal(report.missing_workstock.records, 1);
  assert.equal(report.missing_workstock.blocked_by_cooldown, 1);
  assert.equal(report.missing_workstock.ready, 0);
  assert.equal(report.missing_workstock.retry_after, new Date(NOW - DAY + 3 * DAY).toISOString());
});

await check('6. no browser run is asked for when nothing is due', () => {
  const idle = reportOf([germanOffer({ asin: 'B0IDLE00001', part_number: '66666666666' })]);
  assert.equal(idle.due_today.ready, 0);
  assert.equal(idle.alert, false);
  assert.equal(idle.actions.needs_browser_run, false);
  assert.equal(idle.alert_key, 'CAPACITY_OK|IDLE');

  // Proof that already expired is work for today.
  const busy = reportOf([germanOffer({
    asin: 'B0EXPIRED02',
    part_number: '77777777777',
    last_shipping_verified_de: iso(45),
    shipping_evidence_de: { checked_at: iso(45) }
  })]);
  assert.equal(busy.evidence.expired, 1);
  assert.equal(busy.due_today.ready, 1);
  assert.equal(busy.alert, true);
  assert.equal(busy.alert_key, 'CAPACITY_OK|DUE');
});

await check('7. one issue, found by its marker, never a second copy', async () => {
  const report = reportOf([germanOffer({ asin: 'B0ISSUE0001', part_number: '88888888888' })]);
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: (init && init.method) || 'GET' });
    if (String(url).includes('/issues?state=open')) {
      return {
        ok: true,
        json: async () => ([
          { number: 7, body: 'een ander issue', pull_request: false },
          { number: 12, body: `${DE17_ISSUE_MARKER}\n<!-- de17-monitor:state=x alert=CAPACITY_OK|IDLE -->`, pull_request: false }
        ])
      };
    }
    return { ok: true, json: async () => ({ number: 12, html_url: 'https://example/12' }) };
  };
  const globalFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    const result = await syncIssue(report, { token: 'test', repo: 'o/r' });
    assert.equal(result.action, 'update');
    assert.equal(result.issue, 12);
    assert.equal(calls.some(call => call.method === 'POST' && String(call.url).endsWith('/issues')), false, 'no second issue');
    assert.equal(calls.some(call => call.method === 'PATCH'), true);
  } finally {
    globalThis.fetch = globalFetch;
  }
});

await check('8. a comment is written only when the alert state changes', () => {
  const idle = { alert: false, alert_key: 'CAPACITY_OK|IDLE' };
  const due = { alert: true, alert_key: 'CAPACITY_OK|DUE' };
  assert.equal(decideIssueAction(null, null, idle), 'create');
  assert.equal(decideIssueAction('state', 'CAPACITY_OK|IDLE', idle), 'update');
  assert.equal(decideIssueAction('state', 'CAPACITY_OK|IDLE', due), 'comment');
  assert.equal(decideIssueAction('state', 'CAPACITY_OK|DUE', due), 'update');
  assert.equal(decideIssueAction('state', 'CAPACITY_SHORT|IDLE', idle), 'comment');
});

await check('9. the issue body carries the marker and the measured numbers', () => {
  const report = reportOf([
    germanOffer({ asin: 'B0BODY00001', part_number: '99999999991' }),
    withoutProof({ asin: 'B0BODY00002', part_number: '99999999992' })
  ]);
  const body = renderIssueBody(report);
  assert.ok(body.includes(DE17_ISSUE_MARKER));
  assert.ok(body.includes(`state=${report.state_key}`));
  assert.ok(body.includes('2027-01-11'));
  assert.ok(body.includes('Zonder Duits bewijs: **1**'));
  const parsed = parseIssueState(body);
  assert.equal(parsed.stateKey, report.state_key);
  assert.equal(parsed.alertKey, report.alert_key);
});

console.log(`\n${passed} checks passed`);
