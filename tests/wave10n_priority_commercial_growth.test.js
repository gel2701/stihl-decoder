import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  SERIAL4_PRIORITY_RESERVE_SHARE,
  NO_BUY_LINK_MINIMUM_SHARE,
  buildNoBuyLinkQueryPlan,
  interleaveSerial4PriorityQueue
} from '../src/affiliate/CommercialSearchQueues.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const EXPANSION_SCRIPT_PATH = path.join(ROOT, 'scripts', 'dual_market_affiliate_expansion.mjs');

test('Wave 10N §2: bounded 12% SERIAL-4 reserve protects top 88% GSC/demand/maintenance priorities', () => {
  assert.ok(SERIAL4_PRIORITY_RESERVE_SHARE >= 0.10 && SERIAL4_PRIORITY_RESERVE_SHARE <= 0.15);
  assert.equal(NO_BUY_LINK_MINIMUM_SHARE, 0.40);

  const list = [];
  for (let i = 0; i < 300; i++) {
    list.push({ part_number: String(10000000000 + i), serial4_verified_priority: false });
  }
  for (let i = 0; i < 48; i++) {
    list.push({ part_number: String(48500000000 + i), serial4_verified_priority: true });
  }

  const out = interleaveSerial4PriorityQueue(list, 250, SERIAL4_PRIORITY_RESERVE_SHARE);
  assert.equal(out.length, 250);
  // Top 88% (220 non-SERIAL-4 items) stay intact inside the 250-slot window;
  // Wave 10P spreads the 30 reserved slots over the reachable front. The
  // detailed placement/rotation is covered by tests/wave10p_commercial_growth.test.js.
  assert.equal(out.filter((x) => !x.serial4_verified_priority).length, 220);
  assert.equal(out.filter((x) => x.serial4_verified_priority).length, 30);
  const keptRegular = new Set(out.filter((x) => !x.serial4_verified_priority).map((x) => x.part_number));
  for (let i = 0; i < 220; i += 1) assert.ok(keptRegular.has(String(10000000000 + i)));
});

test('Wave 10N §3: NO_BUY_LINK query plan supports compact supersession, NL targeted names, alt_names, and never repeats', () => {
  const planNl = buildNoBuyLinkQueryPlan({
    partNumber: '48504900400',
    market: 'NL',
    meta: {
      part_name_nl: 'Draagsysteem AP',
      supersession_targets: ['48504900401'],
      alt_names: ['Accu rugzak']
    },
    history: {
      query_attempts: [
        { market: 'NL', query: '4850 490 0401' },
        { market: 'NL', query: '4850 490 0400' }
      ]
    },
    maxQueries: 8
  });

  const queries = planNl.map((p) => p.query);
  assert.ok(!queries.includes('4850 490 0401'), 'Already attempted supersession must not repeat');
  assert.ok(!queries.includes('4850 490 0400'), 'Already attempted formatted number must not repeat');
  assert.ok(queries.includes('48504900401'), 'Compact supersession must be included');
  assert.ok(planNl.some((p) => p.strategy === 'nl-targeted-name'), 'NL targeted name strategy must be included');
  assert.ok(planNl.some((p) => p.strategy === 'alt-name'), 'Alternative name strategy must be included');
});

test('Wave 10N §5: dry-run never overwrites historical LIVE DUAL_MARKET_REPORT.json', () => {
  const src = fs.readFileSync(EXPANSION_SCRIPT_PATH, 'utf8');
  assert.ok(src.includes('DUAL_MARKET_DRY_RUN_REPORT.json'), 'DRY_RUN_REPORT_PATH must be defined');
  assert.ok(!src.includes('fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\\n`);\n    console.log'), 'Non-live branch must write to DRY_RUN_REPORT_PATH');
  assert.ok(src.includes('dryRun ? DRY_RUN_REPORT_PATH : REPORT_PATH'), 'Live dry-run must write to DRY_RUN_REPORT_PATH');
});

test('Wave 10N §2: the queue builder keeps bounded SERIAL-4 priority parts in NO_BUY_LINK and NO_DE_LINK', () => {
  // Wave 10X: validate the rotation contract on deterministic queues instead of
  // the mutable daily-run COMMERCIAL_SEARCH_QUEUES.json artifact (whose eligible
  // SERIAL-4 population changes as parts become buyable or rotate).
  const noBuyQueue = [
    ...Array.from({ length: 300 }, (_, i) => ({ part_number: String(10000000000 + i), serial4_verified_priority: false })),
    ...Array.from({ length: 48 }, (_, i) => ({ part_number: String(48500000000 + i), serial4_verified_priority: true }))
  ];
  const noDeQueue = [
    ...Array.from({ length: 200 }, (_, i) => ({ part_number: String(20000000000 + i), serial4_verified_priority: false })),
    ...Array.from({ length: 24 }, (_, i) => ({ part_number: String(48600000000 + i), serial4_verified_priority: true }))
  ];
  const noBuyWindow = interleaveSerial4PriorityQueue(noBuyQueue, 250, SERIAL4_PRIORITY_RESERVE_SHARE);
  const noDeWindow = interleaveSerial4PriorityQueue(noDeQueue, 250, SERIAL4_PRIORITY_RESERVE_SHARE);
  const noBuyS4 = noBuyWindow.filter((x) => x.serial4_verified_priority === true).length;
  const noDeS4 = noDeWindow.filter((x) => x.serial4_verified_priority === true).length;
  assert.ok(noBuyS4 >= 30, `Expected >= 30 SERIAL-4 priority parts in NO_BUY_LINK, got ${noBuyS4}`);
  assert.ok(noDeS4 >= 15, `Expected >= 15 SERIAL-4 priority parts in NO_DE_LINK, got ${noDeS4}`);
});
