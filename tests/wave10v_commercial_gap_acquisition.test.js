/**
 * tests/wave10v_commercial_gap_acquisition.test.js
 *
 * Wave 10V — Commercial Gap Acquisition.
 * Pins the manually reviewed selection, the bounded max-15 release builder,
 * the READY queue reactivation keys and the prior-release dedupe.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import nodePath from 'node:path';

import {
  REVIEWED_SELECTION,
  REACTIVATION_KEYS,
  MAX_PER_RELEASE,
  APPROVAL_PREFIX,
  COMMERCIAL_CATEGORIES,
  candidateKey,
  exclusionForCandidate,
  readPriorReleaseKeys,
  candidateFromQueueReadyItem,
  buildReleases
} from '../scripts/wave10v_commercial_gap_acquisition.mjs';

const root = nodePath.resolve(nodePath.dirname(new URL(import.meta.url).pathname), '..');
const readJson = rel => JSON.parse(fs.readFileSync(nodePath.join(root, rel), 'utf8'));

test('Wave 10V: reviewed selection has valid, unique and conflict-free keys', () => {
  assert.equal(REVIEWED_SELECTION.length, 25);
  const keys = new Set();
  for (const row of REVIEWED_SELECTION) {
    assert.match(row.part_number, /^\d{11}$/);
    assert.match(row.asin, /^[A-Z0-9]{10}$/);
    assert.ok(['amazon.nl', 'amazon.de'].includes(row.marketplace));
    assert.ok(COMMERCIAL_CATEGORIES[row.category]);
    assert.equal(exclusionForCandidate(row, new Set()).blocked, false);
    const key = candidateKey(row);
    assert.equal(keys.has(key), false, `duplicate reviewed key ${key}`);
    keys.add(key);
  }
  // Known multipacks, kits and ambiguous rows stay out of the selection.
  for (const excluded of [
    '11211227000|amazon.de|B0H31JM4YW',
    '41337172000|amazon.de|B0HGCYD5PZ',
    '11436479403|amazon.de|B0H4VB28GJ',
    '11411625801|amazon.nl|B0GYMTT325',
    '42287106050|amazon.nl|B07Y55DJVH',
    '42287106050|amazon.de|B0CKBYW1JF'
  ]) {
    assert.equal(keys.has(excluded), false, `${excluded} must stay excluded`);
  }
});

test('Wave 10V: READY queue reactivation keys and queue item mapping', () => {
  assert.deepEqual([...REACTIVATION_KEYS].sort(), [
    '11410201203|amazon.de|B0B8XBT7W4',
    '42827016300|amazon.de|B0HRRCHZBR'
  ]);
  const candidate = candidateFromQueueReadyItem({
    key: '11410201203|amazon.de|B0B8XBT7W4',
    part_number: '11410201203',
    asin: 'B0B8XBT7W4',
    marketplace: 'amazon.de',
    candidate: {
      product_title: 'Spertek Cilinder- en zuigerset voor Stihl kettingzaag Ms271, Ms271c Rep 1141 020 1203, 44,7 mm',
      checked_at: '2026-11-17T20:29:06.536Z',
      listing_observed_at: null,
      source: 'EVIDENCE_ARCHIVE',
      archive_path: 'output/phase90/product_checks_amazon_de.json',
      delivery_status: 'SHIPS',
      ships_to_nl: true,
      ships_to_de: null
    }
  });
  assert.equal(candidate.part_number, '11410201203');
  assert.equal(candidate.asin, 'B0B8XBT7W4');
  assert.equal(candidate.marketplace, 'amazon.de');
  assert.equal(candidate.checked_at, '2026-11-17T20:29:06.536Z');
  assert.equal(candidate.listing_observed_at, '2026-11-17T20:29:06.536Z');
  assert.equal(candidate.source, 'EVIDENCE_ARCHIVE');
});

test('Wave 10V: bounded max-15 releases and prior-release dedupe', () => {
  const rows = REVIEWED_SELECTION.map(row => ({
    ...row,
    candidate: {
      part_number: row.part_number,
      asin: row.asin,
      marketplace: row.marketplace,
      product_title: 'test title',
      checked_at: '2026-12-01T00:00:00Z',
      listing_observed_at: '2026-12-01T00:00:00Z',
      source: 'ARCHIVE_SEARCH_HIT_CAPTURE',
      archive_path: 'output/phase100_amazon/search_hits_amazon_de.json',
      listing_part_number_source: 'TITLE'
    },
    reviewed: row
  }));
  const queueRows = [...REACTIVATION_KEYS].map(key => {
    const [part_number, marketplace, asin] = key.split('|');
    const category = part_number === '11410201203' ? 'FIRST_DE_BUY' : 'EXTRA_OFFER';
    return {
      part_number,
      asin,
      marketplace,
      category,
      candidate: candidateFromQueueReadyItem({ part_number, marketplace, asin, candidate: {
        product_title: 'queue test title',
        checked_at: '2026-11-17T20:30:43.908Z',
        source: 'EVIDENCE_ARCHIVE',
        archive_path: 'output/phase90/product_checks_amazon_de.json'
      } }),
      reviewed: { part_number, marketplace, asin, category, note: 'queue ready' }
    };
  });
  const releases = buildReleases([...rows, ...queueRows], { releasedAt: '2026-12-27T19:30:00Z' });
  assert.equal(releases.length, 2);
  assert.equal(releases.every(r => r.candidates.length <= MAX_PER_RELEASE && r.candidates.length > 0), true);
  assert.deepEqual(releases.map(r => r.release_name), ['wave10v1', 'wave10v2']);
  assert.deepEqual(releases.map(r => r.approval_id), [
    `${APPROVAL_PREFIX}-R1`,
    `${APPROVAL_PREFIX}-R2`
  ]);
  assert.equal(releases.reduce((sum, r) => sum + r.candidates.length, 0), 27);
  assert.equal(releases[0].candidates[0].wave10v_category, 'FIRST_DE_BUY');
  assert.equal(releases[0].policy, 'AMAZON_LOCAL_DELIVERY_FIRST_LOCAL_MARKETPLACE_DEFAULT');
  assert.equal(releases.some(r => r.candidates.some(c => c.part_number === '11410201203')), true);
  assert.equal(releases.some(r => r.candidates.some(c => c.part_number === '42827016300')), true);

  const prior = readPriorReleaseKeys(root);
  assert.ok(prior.files > 0);
  assert.equal(prior.keys.has('11447901700|amazon.de|B0DHZGQR9H'), true, 'Wave 10U keys stay prior');
  assert.equal(prior.keys.has('11071911200|amazon.de|B0GZTK6L4M'), false, 'Wave 10V own releases are not prior');
  assert.equal(prior.perRelease.some(r => /wave10v\d+\.json$/.test(r.file)), false);
});

test('Wave 10V: written releases exist and respect the owner limits', () => {
  const releases = ['wave10v1', 'wave10v2'].map(name => readJson(`data/affiliate/amazon_owner_release_${name}.json`));
  assert.equal(releases.length, 2);
  assert.equal(releases.reduce((sum, r) => sum + r.candidates.length, 0), 27);
  for (const release of releases) {
    assert.equal(release.phase, 'WAVE10V');
    assert.equal(release.max_candidates, 15);
    assert.ok(release.candidates.length <= 15);
    assert.match(release.approval_id, /^WAVE10V-OWNER-RELEASE-2026-12-27-R\d+$/);
    const keys = release.candidates.map(candidateKey);
    assert.equal(new Set(keys).size, keys.length);
  }
});
