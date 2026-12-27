import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  APPROVAL_PREFIX,
  COMMERCIAL_CATEGORIES,
  MAX_PER_RELEASE,
  RELEASE_PREFIX,
  buildReleaseCandidate,
  buildReleases,
  candidateKey,
  categorizeCommercialNeed,
  categoryLabel,
  categoryPriority,
  exclusionForCandidate,
  rankRows,
  selectOnePerPart
} from '../scripts/wave10s_commercial_scaling.mjs';
import { loadOwnerRelease } from '../src/affiliate/AmazonContinuousEngine.js';

test('Wave 10S: commercial need categories follow the baseline coverage', () => {
  assert.equal(categorizeCommercialNeed([], []), 'NO_ANY_LINK');
  assert.equal(categorizeCommercialNeed(['ebay.de', 'ebay.nl'], ['nl', 'de']), 'NO_AMAZON');
  assert.equal(categorizeCommercialNeed(['amazon.nl', 'ebay.de'], ['nl']), 'NO_DE');
  assert.equal(categorizeCommercialNeed(['amazon.nl', 'ebay.de'], ['nl', 'de']), 'NO_AMAZON_DE');
  assert.equal(categorizeCommercialNeed(['amazon.de', 'amazon.nl'], ['nl', 'de']), 'HAS_AMAZON_DE');
});

test('Wave 10S: priority order follows the owner instruction', () => {
  const order = ['NO_ANY_LINK', 'NO_AMAZON', 'NO_DE', 'NO_AMAZON_DE', 'HAS_AMAZON_DE'];
  const priorities = order.map(categoryPriority);
  assert.deepEqual(priorities, [...priorities].sort((a, b) => a - b));
  assert.equal(new Set(Object.keys(COMMERCIAL_CATEGORIES)).size, 5);
  assert.equal(categoryLabel('NO_ANY_LINK'), 'FIRST_BUY_OPTION');
  assert.equal(categoryLabel('NO_AMAZON'), 'FIRST_AMAZON_LINK');
  assert.equal(categoryLabel('HAS_AMAZON_DE'), 'EXTRA_AMAZON_DE_OPTION');
});

test('Wave 10S: proven conflicts and prior owner-release keys stay excluded', () => {
  const conflict = exclusionForCandidate({ part_number: '49505100301', asin: 'B0HN7SMWL3', marketplace: 'amazon.de' }, new Set());
  assert.equal(conflict.blocked, true);
  assert.match(conflict.reason, /^PROVEN_CONFLICT/);

  const prior = new Set(['11230302016|amazon.de|B09W10RTST']);
  const blocked = exclusionForCandidate({ part_number: '11230302016', asin: 'B09W10RTST', marketplace: 'amazon.de' }, prior);
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.reason, 'ALREADY_IN_PRIOR_OWNER_RELEASE');

  const rowConflict = exclusionForCandidate({ part_number: '41440300400', asin: 'B075GHJH5J', marketplace: 'amazon.de' }, new Set());
  assert.equal(rowConflict.blocked, true);
  assert.match(rowConflict.reason, /^PROVEN_CONFLICT/);

  const fresh = exclusionForCandidate({ part_number: '11230302016', asin: 'B0NEWASIN1', marketplace: 'amazon.de' }, prior);
  assert.equal(fresh.blocked, false);
  assert.equal(candidateKey({ part_number: '1123-030-2016', asin: 'b0newasin1', marketplace: 'Amazon.DE' }), '11230302016|amazon.de|B0NEWASIN1');
});

test('Wave 10S: selection keeps one row per part, prioritises commercial need, title match and freshness', () => {
  const rows = [
    { part_number: '11111111111', asin: 'B000000001', category: 'HAS_AMAZON_DE', listing_part_number_source: 'TITLE', listing_observed_at: '2026-12-20T00:00:00Z' },
    { part_number: '11111111111', asin: 'B000000002', category: 'NO_AMAZON', listing_part_number_source: 'DESCRIPTION', listing_observed_at: '2026-12-21T00:00:00Z' },
    { part_number: '22222222222', asin: 'B000000003', category: 'NO_AMAZON', listing_part_number_source: 'DESCRIPTION', listing_observed_at: '2026-12-25T00:00:00Z' },
    { part_number: '22222222222', asin: 'B000000004', category: 'NO_AMAZON', listing_part_number_source: 'TITLE', listing_observed_at: '2026-12-19T00:00:00Z' },
    { part_number: '33333333333', asin: 'B000000005', category: 'NO_DE', listing_part_number_source: 'TITLE', listing_observed_at: '2026-12-24T00:00:00Z' }
  ];
  const ranked = rankRows(rows);
  assert.equal(ranked[0].category, 'NO_AMAZON');
  assert.equal(ranked[0].asin, 'B000000004');
  const selected = selectOnePerPart(rows);
  assert.equal(selected.length, 3);
  assert.deepEqual(selected.map(row => row.asin), ['B000000004', 'B000000002', 'B000000005']);
});

test('Wave 10S: releases respect the max-15 bound and reuse the release schema', () => {
  const selected = Array.from({ length: 32 }, (_, index) => ({
    part_number: String(11230000000 + index),
    asin: `B0W10S${String(index).padStart(4, '0')}`,
    marketplace: 'amazon.de',
    category: index < 4 ? 'NO_AMAZON' : 'NO_DE',
    part_name: `Part ${index}`,
    listing_part_number_source: 'TITLE',
    candidate: {
      part_number: String(11230000000 + index),
      asin: `B0W10S${String(index).padStart(4, '0')}`,
      marketplace: 'amazon.de',
      product_title: `STIHL ${11230000000 + index}`,
      checked_at: '2026-12-20T10:00:00Z',
      delivery_evidence: 'Bezorgen in Nederland',
      ships_to_nl: true
    }
  }));
  const releases = buildReleases(selected, { releasedAt: '2026-12-27T11:00:00Z' });
  assert.equal(releases.length, 3);
  assert.deepEqual(releases.map(r => r.candidates.length), [15, 15, 2]);
  for (const release of releases) {
    assert.ok(release.candidates.length <= MAX_PER_RELEASE);
    assert.equal(release.phase, 'WAVE10S');
    assert.equal(release.max_candidates, MAX_PER_RELEASE);
    assert.ok(release.approval_id.startsWith(APPROVAL_PREFIX));
    assert.match(release.release_name, new RegExp(`^${RELEASE_PREFIX}\\d+$`));
    assert.equal(release.evidence_rules_version, 'PHASE116-2026-12-14');
    assert.equal(release.matching_policy_version, 'WAVE10R-PRACTICAL-MATCHING-V2');
    assert.equal(release.candidates.length, release.selection_summary.candidates);
  }
  assert.equal(releases[0].candidates[0].priority, categoryPriority('NO_AMAZON'));
  assert.equal(releases[0].candidates[0].priority_label, 'FIRST_AMAZON_LINK');
});

test('Wave 10S: generated release document is accepted by loadOwnerRelease', () => {
  const row = {
    part_number: '11230302016',
    asin: 'B09W10RTST',
    marketplace: 'amazon.de',
    category: 'NO_AMAZON',
    part_name: 'Luftfilter',
    listing_part_number_source: 'TITLE',
    candidate: {
      part_number: '11230302016',
      asin: 'B09W10RTST',
      marketplace: 'amazon.de',
      product_title: 'STIHL 1123 030 2016 Luftfilter',
      checked_at: '2026-12-20T10:00:00Z',
      delivery_evidence: 'Bezorgen in Nederland',
      ships_to_nl: true
    }
  };
  const [release] = buildReleases([row], { releasedAt: '2026-12-27T11:00:00Z' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave10s-release-'));
  const file = path.join(dir, 'release.json');
  fs.writeFileSync(file, JSON.stringify(release));
  const loaded = loadOwnerRelease(file);
  assert.ok(loaded);
  assert.equal(loaded.approval_id, release.approval_id);
  assert.equal(loaded.max_candidates, 15);
  assert.equal(loaded.candidates.length, 1);
  assert.equal(loaded.candidates[0].part_number, '11230302016');
  assert.equal(loaded.candidates[0].marketplace, 'amazon.de');
  const candidate = buildReleaseCandidate(row);
  assert.equal(candidate.wave10s_category, 'NO_AMAZON');
  assert.equal(candidate.evidence_route_expected, 'AMAZON_LISTING_COMPATIBLE');
  assert.ok(candidate.release_note.includes('NO_AMAZON'));
});

test('Wave 10S: release bound fails closed above 15 candidates', () => {
  const releases = buildReleases(
    Array.from({ length: 16 }, (_, index) => ({
      part_number: String(11230000000 + index),
      asin: `B0W10S${String(index).padStart(4, '0')}`,
      marketplace: 'amazon.de',
      category: 'NO_DE',
      candidate: { part_number: String(11230000000 + index), asin: `B0W10S${String(index).padStart(4, '0')}`, marketplace: 'amazon.de' }
    })),
    { maxPerRelease: 50 }
  );
  assert.equal(releases.length, 2);
  assert.ok(releases.every(release => release.candidates.length <= 15));
});
