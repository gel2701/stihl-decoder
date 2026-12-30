/**
 * tests/wave10u_first_buy_coverage.test.js
 *
 * Wave 10U — First Buy Coverage Acceleration.
 * Pins marketplace-effect categorisation, review safety flags, conflict
 * blocking, bounded release building, the Wave 10T label explanation and the
 * eBay workstock handover.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { collectAmazonActiveOfferSet } from '../src/affiliate/AmazonActiveOfferSet.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { findQaSuspension } from '../src/affiliate/AmazonQaSuspensions.js';
import {
  REVIEWED_SELECTION,
  MAX_PER_RELEASE,
  COMMERCIAL_CATEGORIES,
  CONFLICT_PARTS,
  CONFLICT_ASINS,
  candidateKey,
  exclusionForCandidate,
  safetyFlagsForRow,
  categorizeCandidate,
  classifyArchiveNeed,
  buildReleases,
  explainWave10T
} from '../scripts/wave10u_first_buy_coverage.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const readJson = rel => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));

test('Wave 10U: category uses the candidate marketplace effect, not only the part state', () => {
  const nlOnlyViaEbay = { buyable: true, marketplaces: ['ebay.nl'], deliveryMarkets: ['nl'] };
  assert.equal(
    categorizeCandidate({ marketplace: 'amazon.nl' }, nlOnlyViaEbay),
    'FIRST_AMAZON_LINK',
    'an amazon.nl offer does not add German delivery to an NL-only part'
  );
  assert.equal(
    categorizeCandidate({ marketplace: 'amazon.de' }, nlOnlyViaEbay),
    'FIRST_DE_BUY'
  );
  const deOnly = { buyable: true, marketplaces: ['ebay.de'], deliveryMarkets: ['de'] };
  assert.equal(categorizeCandidate({ marketplace: 'amazon.nl' }, deOnly), 'FIRST_NL_BUY');
  assert.equal(categorizeCandidate({ marketplace: 'amazon.de' }, deOnly), 'FIRST_AMAZON_LINK');
  const zero = { buyable: false, marketplaces: [], deliveryMarkets: [] };
  assert.equal(categorizeCandidate({ marketplace: 'amazon.de' }, zero), 'FIRST_BUY_LINK');
  const bothWithAmazon = { buyable: true, marketplaces: ['amazon.nl', 'ebay.nl'], deliveryMarkets: ['nl', 'de'] };
  assert.equal(categorizeCandidate({ marketplace: 'amazon.de' }, bothWithAmazon), 'EXTRA_OFFER');
  assert.equal(categorizeCandidate({ marketplace: 'amazon.de' }, bothWithAmazon, { priorityPart: true }), 'PRIORITY_PART');
});

test('Wave 10U: archive need classification separates NL-only, DE-only and zero-buy', () => {
  const nlOnly = { buyable: true, marketplaces: ['ebay.nl'], deliveryMarkets: ['nl'] };
  assert.equal(classifyArchiveNeed({ marketplace: 'amazon.de' }, nlOnly), 'NL_ONLY_NEEDS_DE');
  assert.equal(classifyArchiveNeed({ marketplace: 'amazon.nl' }, nlOnly), 'NL_ALREADY_HAS_NL');
  assert.equal(classifyArchiveNeed({ marketplace: 'amazon.nl' }, { buyable: false, deliveryMarkets: [] }), 'ZERO_BUY');
  assert.equal(classifyArchiveNeed({ marketplace: 'amazon.nl' }, { buyable: true, deliveryMarkets: ['de'] }), 'DE_ONLY_NEEDS_NL');
});

test('Wave 10U: safety flags hold obvious multipacks and kits from search-hit captures', () => {
  assert.deepEqual(safetyFlagsForRow({ product_title: '2er Pack Dichtung für Schalldämpfergehäuse' }), ['MULTIPACK_OR_QUANTITY']);
  assert.deepEqual(safetyFlagsForRow({ product_title: '2 Stks Kettingzaag Rotor Katrol 4144 195 0402' }), ['MULTIPACK_OR_QUANTITY']);
  assert.deepEqual(safetyFlagsForRow({ product_title: 'perfektGarten 2 x 48,5 cm mulchmessen' }), ['MULTIPACK_OR_QUANTITY']);
  assert.ok(safetyFlagsForRow({ product_title: 'Riemenspanner Kit 4238-660-0400' }, 'Stihl Clamping Lever').includes('KIT_OR_SET_WORD'));
  assert.ok(safetyFlagsForRow({ product_title: 'Choke Hebel Kit' }, 'Stihl Choke Shutter').includes('KIT_OR_SET_WORD'));
  assert.deepEqual(safetyFlagsForRow({ product_title: '4224 007 1012 für STIHL Dichtungssatz Öldichtungssatz TS700' }, 'Stihl Set Of Gaskets'), [], 'official catalogue gasket set stays allowed');
  assert.deepEqual(safetyFlagsForRow({ product_title: '1144 790 1702 Lenker für Stihl MS661 ersetzt 1144 790 1700' }, 'MS651, MS661 Handlebar'), []);
});

test('Wave 10U: proven conflicts and prior releases stay blocked', () => {
  assert.ok(CONFLICT_PARTS.has('49505100301'));
  assert.ok(CONFLICT_ASINS.has('41440300400|B075GHJH5J'));
  assert.equal(exclusionForCandidate({ part_number: '49505100301', asin: 'B0HN7SMWL3', marketplace: 'amazon.de' }).blocked, true);
  assert.match(exclusionForCandidate({ part_number: '41440300400', asin: 'B075GHJH5J', marketplace: 'amazon.nl' }).reason, /^PROVEN_CONFLICT:/);
  const prior = new Set(['11447901700|amazon.de|B0DHZGQR9H']);
  assert.equal(exclusionForCandidate({ part_number: '11447901700', asin: 'B0DHZGQR9H', marketplace: 'amazon.de' }, prior).blocked, true);
  assert.equal(exclusionForCandidate({ part_number: '11447901700', asin: 'B0DHZGQR9H', marketplace: 'amazon.de' }, new Set()).blocked, false);
});

test('Wave 10U: reviewed selection and bounded releases are valid', () => {
  assert.equal(REVIEWED_SELECTION.length, 33);
  const keys = new Set();
  for (const row of REVIEWED_SELECTION) {
    assert.match(row.part_number, /^\d{11}$/);
    assert.match(row.asin, /^[A-Z0-9]{10}$/);
    assert.ok(['amazon.nl', 'amazon.de'].includes(row.marketplace));
    assert.ok(COMMERCIAL_CATEGORIES[row.category]);
    assert.equal(exclusionForCandidate(row, new Set()).blocked, false, `${row.part_number} must not be a proven conflict`);
    const key = candidateKey(row);
    assert.equal(keys.has(key), false, `duplicate reviewed key ${key}`);
    keys.add(key);
  }
  const releases = buildReleases(REVIEWED_SELECTION.map(row => ({
    ...row,
    candidate: { part_number: row.part_number, asin: row.asin, marketplace: row.marketplace, product_title: 'test title', checked_at: '2026-12-01T00:00:00Z', listing_observed_at: '2026-12-01T00:00:00Z', source: 'ARCHIVE_SEARCH_HIT_CAPTURE', archive_path: 'output/phase100_amazon/search_hits_amazon_de.json', listing_part_number_source: 'TITLE' },
    reviewed: row
  })), { releasedAt: '2026-12-27T16:00:00Z' });
  assert.equal(releases.length, 3);
  assert.equal(releases.every(r => r.candidates.length <= MAX_PER_RELEASE && r.candidates.length > 0), true);
  assert.deepEqual(releases.map(r => r.release_name), ['wave10u1', 'wave10u2', 'wave10u3']);
  assert.deepEqual(releases.map(r => r.approval_id), [
    'WAVE10U-OWNER-RELEASE-2026-12-27-R1',
    'WAVE10U-OWNER-RELEASE-2026-12-27-R2',
    'WAVE10U-OWNER-RELEASE-2026-12-27-R3'
  ]);
  assert.equal(releases.reduce((sum, r) => sum + r.candidates.length, 0), 33);
  const first = releases[0];
  assert.equal(first.policy, 'AMAZON_LOCAL_DELIVERY_FIRST_LOCAL_MARKETPLACE_DEFAULT');
  assert.equal(first.max_candidates, 15);
  assert.equal(first.candidates[0].wave10u_category, 'FIRST_BUY_LINK');
  assert.equal(first.candidates[0].archive_path.startsWith('output/phase'), true);
  assert.equal(first.candidates[0].listing_observed_at, '2026-12-01T00:00:00Z');
});

test('Wave 10U: Wave 10T FIRST_DE_BUY explanation uses stale vs real pre-apply snapshot', () => {
  const result = explainWave10T(root);
  assert.equal(result.labeled_first_de_parts, 123);
  assert.equal(result.labeled_first_de_rows, 327);
  assert.equal(result.stale_snapshot.generated_at, '2026-12-27T12:25:13.503Z');
  assert.equal(result.stale_snapshot.label_parts_with_de, 0, 'the stale snapshot labelled all 123 parts as without DE');
  assert.equal(result.real_pre_apply_snapshot.generated_at, '2026-12-27T13:11:44.957Z');
  assert.equal(result.real_pre_apply_snapshot.label_parts_already_de, 82);
  assert.equal(result.real_pre_apply_snapshot.label_parts_still_nl_only, 41);
  assert.equal(result.still_nl_only_breakdown.only_amazon_nl_rows, 36);
  assert.equal(result.still_nl_only_breakdown.with_amazon_de_row, 5);
  assert.equal(result.gained_de_count, 5);
  assert.deepEqual(result.gained_de_parts, ['11224402201', '11236401704', '41401211605', '42384300501', '63367036900']);
  assert.equal(result.after_apply.de_parts - result.real_pre_apply_snapshot.de_parts, 6);
});

test('Wave 10U: QA suspensions are individual, valid and actually withheld from overlay reads', () => {
  const doc = readJson('data/affiliate/amazon_qa_suspended_offers.json');
  const rows = doc.suspended_offers;
  assert.equal(rows.length, 12, '10 Wave 10U suspensions + 2 Wave 10Y Nilfisk corrections');
  assert.equal(new Set(rows.map(r => `${r.part_number}|${r.marketplace}|${r.asin}`)).size, rows.length);
  // Every suspension must point to an offer that exists in a real owner release.
  const releasedKeys = new Set();
  const releasedByWave = { '10T': new Set(), '10X': new Set() };
  for (const name of fs.readdirSync(path.join(root, 'data/affiliate'))) {
    const match = name.match(/^amazon_owner_release_wave(10t|10x)\d+\.json$/);
    if (!match) continue;
    const wave = match[1].toUpperCase();
    const release = readJson(`data/affiliate/${name}`);
    for (const c of release.candidates || []) {
      const key = `${c.part_number}|${c.marketplace}|${c.asin}`;
      releasedKeys.add(key);
      releasedByWave[wave].add(key);
    }
  }
  for (const row of rows) {
    assert.match(row.part_number, /^\d{11}$/);
    assert.ok(['amazon.nl', 'amazon.de'].includes(row.marketplace));
    assert.match(row.asin, /^[A-Z0-9]{10}$/);
    assert.ok(row.reason && row.proof && row.proof.length > 40);
    const key = `${row.part_number}|${row.marketplace}|${row.asin}`;
    assert.equal(releasedKeys.has(key), true, `${row.asin} must be a real owner-release offer`);
    if (row.wave === '10Y') assert.equal(releasedByWave['10X'].has(key), true, 'Wave 10Y correction must point to a Wave 10X offer');
    else assert.equal(releasedByWave['10T'].has(key), true, 'Wave 10U suspension must point to a Wave 10T offer');
    assert.ok(findQaSuspension({ part_number: row.part_number, marketplace: row.marketplace, asin: row.asin }));
  }
  const nilfisk = rows.filter(r => r.wave === '10Y');
  assert.deepEqual(nilfisk.map(r => `${r.part_number}|${r.marketplace}|${r.asin}|${r.reason}`).sort(), [
    '49505100301|amazon.de|B0HN7SMWL3|NON_STIHL_MANUFACTURER_CONFLICT',
    '49505100301|amazon.nl|B0HN7SMWL3|NON_STIHL_MANUFACTURER_CONFLICT'
  ]);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wave10u-qa-'));
  try {
    const suspensionsPath = path.join(tmp, 'qa.json');
    const registryPath = path.join(tmp, 'registry.json');
    const overlayPath = path.join(tmp, 'overlay.json');
    const target = rows[0];
    fs.writeFileSync(suspensionsPath, JSON.stringify({ suspended_offers: [target] }));
    fs.writeFileSync(registryPath, JSON.stringify({ offers: [] }));
    fs.writeFileSync(overlayPath, JSON.stringify({ offers: [{
      part_number: target.part_number,
      marketplace: target.marketplace,
      asin: target.asin,
      status: 'ACTIVE'
    }] }));

    const set = collectAmazonActiveOfferSet({
      registryPath,
      overlayPath,
      env: { ...process.env, AMAZON_QA_SUSPENSIONS_PATH: suspensionsPath }
    });
    assert.equal(set.overlay_accepted, 0);
    assert.equal(set.overlay_rejected, 1);
    assert.ok(set.overlay_rejected_reasons.some(r => String(r.reason).startsWith('QA_SUSPENDED:')));

    const registry = new VerifiedOfferRegistry({ registryPath, productionActivationAllowed: true });
    let registerCalls = 0;
    registry.registerOffer = () => { registerCalls += 1; return { success: false }; };
    process.env.AMAZON_QA_SUSPENSIONS_PATH = suspensionsPath;
    const imported = registry.importActiveOverlay(overlayPath);
    delete process.env.AMAZON_QA_SUSPENSIONS_PATH;
    assert.equal(registerCalls, 0, 'a QA-suspended overlay offer must never reach the runtime registry');
    assert.equal(imported.rejected, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Wave 10U: committed release documents and eBay handover stay consistent', () => {
  for (const name of ['wave10u1', 'wave10u2', 'wave10u3']) {
    const doc = readJson(`data/affiliate/amazon_owner_release_${name}.json`);
    assert.equal(doc.phase, 'WAVE10U');
    assert.equal(doc.max_candidates, 15);
    assert.ok(doc.candidates.length >= 1 && doc.candidates.length <= 15);
    assert.equal(doc.approval_id, `WAVE10U-OWNER-RELEASE-2026-12-27-R${name.slice(-1)}`);
  }
  const coordination = readJson('output/wave10u/EBAY_WORKSTOCK_COORDINATION.json');
  assert.equal(coordination.autonomous_daily_run_changed, false);
  assert.equal(coordination.quota_terms_unchanged.daily_limit, 5000);
  assert.equal(coordination.quota_terms_unchanged.safety_reserve, 400);
  assert.equal(coordination.quota_terms_unchanged.dispatch_budget, 1400);
  const workstock = readJson('output/wave10u/ebay_zero_buy_workstock.json');
  assert.equal(workstock.zero_buy_parts_count, workstock.zero_buy_parts.length);
  assert.equal(workstock.zero_buy_parts.includes('11447901700'), true, 'zero-buy handlebar is still in the pre-apply handover');
  assert.equal(new Set(workstock.zero_buy_parts).size, workstock.zero_buy_parts.length);
});
