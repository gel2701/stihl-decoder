import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import {
  SERIAL4_PRIORITY_RESERVE_SHARE,
  SERIAL4_PRIORITY_WINDOW_SIZE,
  computeSerial4RotationStep,
  interleaveSerial4PriorityQueue,
  commercialPartRank,
  buildCommercialSearchQueues
} from '../src/affiliate/CommercialSearchQueues.js';
import {
  buildMaintenancePriorityIndex,
  MAINTENANCE_GAP_CATEGORY_KEYS
} from '../src/affiliate/MaintenanceCommercialPriority.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const DAY = 24 * 60 * 60 * 1000;

function serial4List(serialCount = 48, regularCount = 300) {
  const list = [];
  for (let i = 0; i < regularCount; i += 1) {
    list.push({ part_number: String(10000000000 + i), serial4_verified_priority: false });
  }
  for (let i = 0; i < serialCount; i += 1) {
    list.push({ part_number: String(48500000000 + i), serial4_verified_priority: true });
  }
  return list;
}

test('Wave 10P: 12% SERIAL-4 reserve keeps the top 88% and spreads reserved slots over the reachable front', () => {
  assert.equal(SERIAL4_PRIORITY_RESERVE_SHARE, 0.12);
  assert.equal(SERIAL4_PRIORITY_WINDOW_SIZE, 250);
  const list = serial4List();
  const out = interleaveSerial4PriorityQueue(list, 5000, SERIAL4_PRIORITY_RESERVE_SHARE, { rotationStep: 1 });
  // All regular parts plus only the 30 rotated SERIAL-4 parts are selected;
  // the other 18 wait for a later rotation day.
  assert.equal(out.length, 330);
  const topWindow = out.slice(0, 250);
  assert.equal(topWindow.filter((x) => !x.serial4_verified_priority).length, 220);
  assert.equal(topWindow.filter((x) => x.serial4_verified_priority).length, 30);
  // All top 220 regular priority parts remain in the priority window.
  const topRegular = list.filter((x) => !x.serial4_verified_priority).slice(0, 220).map((x) => x.part_number);
  const topWindowRegular = new Set(topWindow.filter((x) => !x.serial4_verified_priority).map((x) => x.part_number));
  assert.ok(topRegular.every((pn) => topWindowRegular.has(pn)));
  // Reserved slots are reachable early, not parked at the unreachable end.
  const firstReserveIndex = out.findIndex((x) => x.serial4_verified_priority);
  assert.ok(firstReserveIndex >= 0 && firstReserveIndex < 15, `first reserve index ${firstReserveIndex}`);
  const reserveInFirst120 = out.slice(0, 120).filter((x) => x.serial4_verified_priority).length;
  assert.equal(reserveInFirst120, 30);
});

test('Wave 10P: daily rotation gives all 48 SERIAL-4 P1 parts a turn and never includes more than 30 at once', () => {
  const list = serial4List();
  const seen = new Set();
  const windows = new Map();
  for (let step = 0; step < 8; step += 1) {
    const out = interleaveSerial4PriorityQueue(list, 5000, SERIAL4_PRIORITY_RESERVE_SHARE, { rotationStep: step });
    const selected = out.slice(0, 250).filter((x) => x.serial4_verified_priority).map((x) => x.part_number);
    assert.equal(selected.length, 30);
    const key = [...selected].sort().join(',');
    windows.set(key, (windows.get(key) || 0) + 1);
    selected.forEach((pn) => seen.add(pn));
  }
  assert.equal(seen.size, 48, 'every SERIAL-4 priority part must rotate through the window');
  assert.equal(windows.size, 8, 'consecutive days must rotate the selected pool');
});

test('Wave 10P: the 12 P1 parts outside the old top-250 enter the rotation window on step 1', () => {
  const list = serial4List(48, 300);
  const oldSelection = interleaveSerial4PriorityQueue(list, 5000, SERIAL4_PRIORITY_RESERVE_SHARE, { rotationStep: 0 })
    .slice(0, 250).filter((x) => x.serial4_verified_priority).map((x) => x.part_number);
  const newSelection = interleaveSerial4PriorityQueue(list, 5000, SERIAL4_PRIORITY_RESERVE_SHARE, { rotationStep: 1 })
    .slice(0, 250).filter((x) => x.serial4_verified_priority).map((x) => x.part_number);
  const oldOnly = oldSelection.filter((pn) => !newSelection.includes(pn));
  assert.ok(oldOnly.length >= 12, `expected >= 12 parts to rotate out, got ${oldOnly.length}`);
  assert.ok(oldOnly.every((pn) => newSelection.length === 30 && !newSelection.includes(pn)));
  const step = computeSerial4RotationStep(Date.parse('2026-12-27T08:30:00.000Z'));
  assert.equal(step, 1);
  assert.equal(computeSerial4RotationStep(Date.parse('2026-12-27T23:59:00.000Z')), 1);
  assert.equal(computeSerial4RotationStep(Date.parse('2026-12-28T00:00:01.000Z')), 2);
});

test('Wave 10P: proven maintenance parts rank before generic maintenance names without changing demand or budget', () => {
  const base = {
    gsc_tier: 0,
    gsc_impressions: 0,
    user_demand_score: 0,
    serial4_verified_priority: false,
    maintenance: true,
    maintenance_wear: false,
    models: ['MS 271']
  };
  const proven = commercialPartRank('00004007028', {
    ...base,
    maintenance_proven_priority: true,
    maintenance_item_keys: ['spark_plug']
  });
  const generic = commercialPartRank('99999999999', base);
  assert.ok(proven.maintenance_proven_rank < generic.maintenance_proven_rank);
  assert.equal(proven.demand_tier, generic.demand_tier);
});

test('Wave 10P: proven maintenance parts with manual evidence sort before generic maintenance names with the same demand', () => {
  const doc = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'maintenance_commerce.json'), 'utf8'));
  const meta = new Map();
  meta.set('00004007028', {
    models: ['MS 271', 'MS 261', 'MS 260', 'MS 250'],
    sections: ['Maintenance'],
    gsc_models: [],
    gsc_tier: 0,
    maintenance: true,
    maintenance_wear: true,
    maintenance_proven_priority: true,
    maintenance_item_keys: ['spark_plug'],
    part_name: 'ZK H 10',
    serial4_verified_priority: false
  });
  for (let i = 0; i < 300; i += 1) {
    meta.set(String(20000000000 + i), {
      models: [],
      sections: [],
      gsc_models: [],
      gsc_tier: 0,
      maintenance: true,
      maintenance_wear: true,
      part_name: 'Carburettor generic',
      serial4_verified_priority: false
    });
  }
  const queues = buildCommercialSearchQueues({
    catalogPartNumbers: [...meta.keys()],
    ebayOffers: [],
    amazonOffers: [],
    partMeta: meta,
    productionMarketsByPart: new Map(),
    productionCoverageReliable: true,
    limitPerQueue: 5000,
    serial4RotationStep: 1,
    now: Date.parse('2026-12-27T08:30:00.000Z')
  });
  const noBuy = queues.queues.NO_BUY_LINK;
  assert.equal(noBuy.slice(0, 25).some((entry) => entry.part_number === '00004007028'), true);
  assert.ok(doc.models && Object.keys(doc.models).length === 130);
});

test('Wave 10P: maintenance priority index covers all 80 proven parts from the official maintenance dataset', () => {
  const doc = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'maintenance_commerce.json'), 'utf8'));
  const index = buildMaintenancePriorityIndex(doc);
  assert.equal(index.size, 80);
  assert.ok(MAINTENANCE_GAP_CATEGORY_KEYS.includes('spark_plug'));
  assert.ok(MAINTENANCE_GAP_CATEGORY_KEYS.includes('cleaning_maintenance'));
  for (const key of ['00004007026', '00004007028', '00004007030', '36100020039', '48127106062', '30030006817']) {
    assert.ok(index.has(key), `missing proven maintenance part ${key}`);
  }
  for (const entry of index.values()) {
    assert.ok(entry.item_keys.length > 0);
    assert.ok(entry.manual_refs.length > 0, `${entry.part_number} lacks official manual reference`);
  }
});

test('Wave 10P: commercial queue builder passes the rotation step and keeps queue limit/budget semantics', () => {
  const doc = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'maintenance_commerce.json'), 'utf8'));
  const meta = new Map();
  const pn = '00004007028';
  meta.set(pn, {
    models: ['MS 271'],
    sections: ['Maintenance'],
    gsc_models: [],
    gsc_tier: 0,
    maintenance: true,
    maintenance_wear: false,
    maintenance_proven_priority: true,
    maintenance_item_keys: ['spark_plug'],
    part_name: 'ZK C 10',
    serial4_verified_priority: false
  });
  for (let i = 0; i < 300; i += 1) {
    meta.set(String(20000000000 + i), { models: [], sections: [], gsc_tier: 0, maintenance: false });
  }
  const catalog = [...meta.keys()];
  const queues = buildCommercialSearchQueues({
    catalogPartNumbers: catalog,
    ebayOffers: [],
    amazonOffers: [],
    partMeta: meta,
    productionMarketsByPart: new Map(),
    productionCoverageReliable: true,
    limitPerQueue: 5000,
    serial4RotationStep: 1,
    now: Date.parse('2026-12-27T08:30:00.000Z')
  });
  assert.equal(queues.queues.NO_BUY_LINK.length, 301);
  assert.ok(queues.queues.NO_BUY_LINK.slice(0, 25).some((entry) => entry.part_number === pn));
  const provenEntry = queues.queues.NO_BUY_LINK.find((entry) => entry.part_number === pn);
  assert.equal(provenEntry.maintenance_proven_priority, true);
  assert.deepEqual(provenEntry.maintenance_item_keys, ['spark_plug']);
  assert.ok(doc.models && Object.keys(doc.models).length === 130);
});

test('Wave 10P: dual-market script wires the rotation step and maintenance priority into the live queue build', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'dual_market_affiliate_expansion.mjs'), 'utf8');
  assert.ok(src.includes('computeSerial4RotationStep(now)'));
  assert.ok(src.includes('serial4RotationStep,'));
  assert.ok(src.includes('buildQueueSnapshot(commercialQueues, report.execution.run_id, serial4RotationStep)'));
  assert.ok(src.includes('buildMaintenancePriorityIndex(maintenanceCommerceDoc)'));
  assert.ok(src.includes('enforced_batch_budget_cap: MAX_BATCH_BUDGET_CALLS'));
});
