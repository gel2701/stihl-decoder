/**
 * tests/phase114_amazon_discovery_feed.test.js
 *
 * Phase 114 — one ACTIVE set for public coverage, and a secure SiteStripe batch
 * import that feeds the existing continuous queue.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  activeOfferKey,
  collectAmazonActiveOfferSet,
  countActiveAmazonOffers
} from '../src/affiliate/AmazonActiveOfferSet.js';
import { buildContinuousOffer, loadOwnerRelease, resolveOwnerReleasePath, runReleasedActivation, RELEASED_ACTIVATION_MAX } from '../src/affiliate/AmazonContinuousEngine.js';
import { ARCHIVE_PHASES, readEvidenceArchiveSource } from '../src/affiliate/AmazonContinuousSources.js';
import { importSiteStripeBatch, SITESTRIPE_BATCH_MAX } from '../src/affiliate/AmazonSiteStripeIntake.js';
import { buildAmazonGrowthReport } from '../src/affiliate/AmazonGrowthReport.js';
import { loadAmazonQueue } from '../src/affiliate/AmazonContinuousQueue.js';
import { enqueueCandidate, createAmazonQueue, recordCandidateResult, saveAmazonQueue } from '../src/affiliate/AmazonContinuousQueue.js';

const PART = '11230302016';
const ASIN = 'B001OK9XF8';
const OTHER_PART = '11104007005';
const TAG_NL = 'srihldecoder2-21';
const env = {
  AMAZON_ASSOCIATE_TAG_NL: TAG_NL,
  AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21'
};

function offerFixture(overrides = {}) {
  const candidate = {
    part_number: PART,
    asin: ASIN,
    marketplace: 'amazon.nl',
    product_title: 'Rotary 1123 030 2016 air filter for STIHL chainsaw',
    brand: 'Rotary',
    manufacturer_part_number: '1123 030 2016',
    ean_gtin: null,
    delivery_status: 'SHIPS',
    delivery_evidence: 'Levering naar Nederland bevestigd',
    checked_at: '2026-12-13T10:00:00.000Z',
    independent_evidence_url: 'https://www.gardenhirespares.co.uk/1123-030-2016-genuine-stihl-filter.html',
    independent_evidence_title: 'Garden Hire Spares STIHL parts catalog',
    independent_evidence_checked_at: '2026-12-13T10:00:00.000Z',
    ...overrides
  };
  return buildContinuousOffer({
    candidate,
    brand: candidate.brand,
    classification: 'MANUFACTURER_AFTERMARKET',
    partName: 'Filter',
    tag: TAG_NL,
    now: Date.parse('2026-12-13T10:00:00Z')
  });
}

function tempWorkspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase114-'));
  return {
    dir,
    registryPath: path.join(dir, 'verified_amazon_registry.json'),
    overlayPath: path.join(dir, 'amazon_active_overlay.json'),
    storePath: path.join(dir, 'amazon_sitestripe_candidates.json'),
    queuePath: path.join(dir, 'amazon_continuous_queue.json'),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true })
  };
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
}

test('the ACTIVE set merges registry and overlay, dedupes and rejects bad overlay rows', () => {
  const workspace = tempWorkspace();
  try {
    const registryOffer = offerFixture({ asin: 'B00BASE123', product_title: 'Rotary 1123 030 2016 filter baseline' });
    writeJson(workspace.registryPath, { schema_version: '1.0.0', offers: [{ ...registryOffer, status: 'ACTIVE' }] });
    const overlayOffer = { ...offerFixture(), status: 'ACTIVE' };
    writeJson(workspace.overlayPath, {
      schema_version: '1.0.0',
      offers: [
        overlayOffer,
        { ...overlayOffer },
        { ...overlayOffer, asin: 'SHORT', part_number: PART },
        { ...offerFixture({ asin: 'B00NOTACT' }), status: 'VERIFIED' }
      ]
    });

    const set = collectAmazonActiveOfferSet({ registryPath: workspace.registryPath, overlayPath: workspace.overlayPath, env });
    assert.equal(set.available, true);
    assert.equal(set.baseline_offers.length, 1);
    assert.equal(set.overlay_records, 4);
    assert.equal(set.overlay_accepted, 1, 'only the valid, ACTIVE, Two-Gate passing row counts');
    assert.equal(set.duplicate_keys, 1);
    assert.equal(set.overlay_rejected, 2);
    assert.equal(set.merged_offers.length, 2, 'the baseline ACTIVE offer and the new overlay offer');

    const keys = set.merged_offers.map(activeOfferKey);
    assert.equal(new Set(keys).size, keys.length, 'no duplicate keys in the merged set');
  } finally {
    workspace.cleanup();
  }
});

test('an overlay copy of an existing ACTIVE offer is counted once', () => {
  const workspace = tempWorkspace();
  try {
    const existing = { ...offerFixture(), status: 'ACTIVE' };
    writeJson(workspace.registryPath, { schema_version: '1.0.0', offers: [existing] });
    writeJson(workspace.overlayPath, { schema_version: '1.0.0', offers: [{ ...existing }] });

    const set = collectAmazonActiveOfferSet({ registryPath: workspace.registryPath, overlayPath: workspace.overlayPath, env });
    assert.equal(set.overlay_accepted, 0);
    assert.equal(set.duplicate_keys, 1);
    assert.equal(set.merged_offers.length, 1);
    assert.equal(countActiveAmazonOffers(set.merged_offers, 'NL').active, 1);
  } finally {
    workspace.cleanup();
  }
});

test('a missing registry fails closed instead of inventing zero ACTIVE offers', () => {
  const workspace = tempWorkspace();
  try {
    const set = collectAmazonActiveOfferSet({ registryPath: workspace.registryPath, overlayPath: workspace.overlayPath, env });
    assert.equal(set.available, false);
    assert.deepEqual(set.merged_offers, []);
    assert.equal(set.overlay_accepted, 0);
  } finally {
    workspace.cleanup();
  }
});

test('unique parts are counted once even with several offers per part', () => {
  const counts = countActiveAmazonOffers([
    { part_number: PART, marketplace: 'amazon.nl', asin: 'B001OK9XF8', status: 'ACTIVE' },
    { part_number: PART, marketplace: 'amazon.nl', asin: 'B001OK9XF9', status: 'ACTIVE' },
    { part_number: OTHER_PART, marketplace: 'amazon.de', asin: 'B001OK9XG0', status: 'ACTIVE' },
    { part_number: OTHER_PART, marketplace: 'amazon.nl', asin: 'B001OK9XG1', status: 'VERIFIED' }
  ], 'ALL');
  assert.equal(counts.active, 3);
  assert.equal(counts.unique_parts, 2);
  assert.equal(counts.marketplaces['amazon.nl'], 2);
  assert.equal(counts.marketplaces['amazon.de'], 1);
});

test('SiteStripe import stores accepted rows as evidence work and queues them once', () => {
  const workspace = tempWorkspace();
  const previousDataDir = process.env.AFFILIATE_DATA_DIR;
  process.env.AFFILIATE_DATA_DIR = workspace.dir;
  try {
    const url = `https://www.amazon.nl/dp/${ASIN}?tag=${TAG_NL}`;
    const first = importSiteStripeBatch([{ part_number: PART, url }], {
      storePath: workspace.storePath,
      queuePath: workspace.queuePath,
      env
    });
    assert.equal(first.applied, true);
    assert.equal(first.added, 1, JSON.stringify(first.results));
    assert.equal(first.queued, 1);
    assert.equal(first.results[0].status, 'ACCEPTED_NEEDS_EVIDENCE');
    assert.ok(first.results[0].missing_evidence.includes('TWO_GATE'));

    const store = JSON.parse(fs.readFileSync(workspace.storePath, 'utf8'));
    assert.equal(store.candidates.length, 1);
    assert.equal(store.candidates[0].asin, ASIN);
    assert.equal(store.candidates[0].two_gate, 'FAIL', 'a SiteStripe link never verifies the ASIN');

    const queue = loadAmazonQueue(workspace.queuePath);
    const item = Object.values(queue.items).find(entry => entry.asin === ASIN);
    assert.ok(item, 'the candidate is in the continuous queue');
    assert.equal(item.sources[0], 'SITESTRIPE');

    const second = importSiteStripeBatch([{ part_number: PART, url }], {
      storePath: workspace.storePath,
      queuePath: workspace.queuePath,
      env
    });
    assert.equal(second.added, 0);
    assert.equal(second.duplicates, 1);
    assert.equal(second.results[0].status, 'DUPLICATE');
  } finally {
    if (previousDataDir === undefined) delete process.env.AFFILIATE_DATA_DIR;
    else process.env.AFFILIATE_DATA_DIR = previousDataDir;
    workspace.cleanup();
  }
});

test('SiteStripe import rejects the wrong marketplace, ASIN, tag and part number', () => {
  const workspace = tempWorkspace();
  try {
    const result = importSiteStripeBatch([
      { part_number: PART, url: `https://www.amazon.de/dp/${ASIN}?tag=${TAG_NL}` },
      { part_number: PART, url: `https://www.amazon.nl/dp/B001OK9X?tag=${TAG_NL}` },
      { part_number: PART, url: `https://www.amazon.com/dp/${ASIN}?tag=${TAG_NL}` },
      { part_number: '123', url: `https://www.amazon.nl/dp/${ASIN}?tag=${TAG_NL}` }
    ], { storePath: workspace.storePath, env });
    assert.equal(result.added, 0);
    assert.equal(result.rejected, 4);
    const reasons = result.results.map(entry => entry.reason);
    assert.deepEqual(reasons, ['AFFILIATE_TAG_MISMATCH', 'INVALID_ASIN_URL', 'INVALID_MARKETPLACE_URL', 'INVALID_CANONICAL_PART']);
    assert.equal(fs.existsSync(workspace.storePath), false, 'nothing is written when every row is rejected');
  } finally {
    workspace.cleanup();
  }
});

test('SiteStripe import bounds the batch and refuses a non-array', () => {
  const tooMany = Array.from({ length: SITESTRIPE_BATCH_MAX + 1 }, () => ({ part_number: PART, url: `https://www.amazon.nl/dp/${ASIN}?tag=${TAG_NL}` }));
  assert.equal(importSiteStripeBatch(tooMany, { env }).reason, 'BATCH_SIZE_OUT_OF_RANGE');
  assert.equal(importSiteStripeBatch('nope', { env }).reason, 'INVALID_BATCH');
  assert.equal(importSiteStripeBatch([], { env }).reason, 'BATCH_SIZE_OUT_OF_RANGE');
});

test('an already ACTIVE offer is refused by the import instead of duplicated', () => {
  const workspace = tempWorkspace();
  try {
    const result = importSiteStripeBatch([{ part_number: PART, url: `https://www.amazon.nl/dp/${ASIN}?tag=${TAG_NL}` }], {
      storePath: workspace.storePath,
      activeKeys: new Set([`${PART}|amazon.nl|${ASIN}`]),
      env
    });
    assert.equal(result.added, 0);
    assert.equal(result.results[0].status, 'ALREADY_ACTIVE');
  } finally {
    workspace.cleanup();
  }
});

test('the growth report reads the merged ACTIVE set and the persistent queue', () => {
  const workspace = tempWorkspace();
  const previousDataDir = process.env.AFFILIATE_DATA_DIR;
  process.env.AFFILIATE_DATA_DIR = workspace.dir;
  process.env.AMAZON_ASSOCIATE_TAG_NL = TAG_NL;
  try {
    const baseline = { ...offerFixture({ asin: 'B00BASE123' }), status: 'ACTIVE' };
    writeJson(path.join(workspace.dir, 'affiliate', 'verified_amazon_registry.json'), { schema_version: '1.0.0', offers: [baseline] });
    writeJson(path.join(workspace.dir, 'affiliate', 'amazon_active_overlay.json'), {
      schema_version: '1.0.0',
      offers: [{ ...offerFixture(), status: 'ACTIVE' }]
    });

    const queue = createAmazonQueue({ now: Date.now() });
    const added = enqueueCandidate(queue, {
      part_number: PART,
      asin: ASIN,
      marketplace: 'amazon.nl',
      source: 'SITESTRIPE',
      product_title: 'Rotary 1123 030 2016 air filter for STIHL chainsaw',
      brand: 'Rotary',
      delivery_status: 'SHIPS'
    }, { source: 'SITESTRIPE' });
    recordCandidateResult(queue, added.key, { status: 'NEEDS_EVIDENCE', reasons: ['INDEPENDENT_ASIN_CORROBORATION_MISSING'] });
    saveAmazonQueue(workspace.queuePath, queue);

    const report = buildAmazonGrowthReport({
      queuePath: workspace.queuePath,
      registryPath: path.join(workspace.dir, 'affiliate', 'verified_amazon_registry.json'),
      overlayPath: path.join(workspace.dir, 'affiliate', 'amazon_active_overlay.json'),
      env: process.env
    });
    assert.equal(report.active.total, 2, 'baseline plus overlay, after the runtime gate');
    assert.equal(report.active.unique_parts_with_direct_link, 1);
    assert.equal(report.deviations.registry_active, 1);
    assert.equal(report.deviations.overlay_accepted, 1);
    assert.equal(report.deviations.public_endpoints_use_same_function, true);
    assert.equal(report.growth.needs_evidence, 1);
    assert.ok(report.growth.new_asins_discovered_total >= 1);
    assert.ok(report.last_automatic_cycle_at === null || typeof report.last_automatic_cycle_at === 'string');
    assert.equal(report.automatic_cycles, 0);
  } finally {
    if (previousDataDir === undefined) delete process.env.AFFILIATE_DATA_DIR;
    else process.env.AFFILIATE_DATA_DIR = previousDataDir;
    workspace.cleanup();
  }
});

// ---------------------------------------------------------------------------
// Phase 115 — the archive reader must cover every archive, and the bounded
// owner release must stay valid.
// ---------------------------------------------------------------------------

test('the configured archive phases cover every product-check archive on disk', () => {
  const outputDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'output');
  const onDisk = fs.readdirSync(outputDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .filter(name => ['nl', 'de'].some(suffix => fs.existsSync(path.join(outputDir, name, `product_checks_amazon_${suffix}.json`))))
    .sort();
  assert.ok(onDisk.length > 0, 'the repository contains product-check archives');
  const missing = onDisk.filter(name => !ARCHIVE_PHASES.includes(name));
  assert.deepEqual(missing, [], 'every archive on disk is read by source B');
});

test('the archive reader turns a newly registered archive phase into a candidate', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'phase115-archive-'));
  try {
    writeJson(path.join(root, 'output', 'phase113_wave7', 'product_checks_amazon_nl.json'), [{
      asin: ASIN,
      title: 'Rotary 1123 030 2016 luchtfilter voor STIHL',
      pageTitle: 'Rotary 1123 030 2016 luchtfilter',
      description: 'Luchtfilter voor STIHL motorkettingzaag',
      techSpecs: 'Merk: Rotary | Partnummer: 1123 030 2016',
      bullets: ['Past op STIHL'],
      deliveryBlock: 'Bezorgen in Nederland',
      checked_at: '2026-12-14T09:00:00.000Z',
      http_status: 200
    }]);
    const source = readEvidenceArchiveSource({ root, phases: ['phase113_wave7'] });
    assert.equal(source.status, 'READY');
    assert.equal(source.candidates.length, 1);
    assert.equal(source.candidates[0].part_number, PART);
    assert.equal(source.candidates[0].asin, ASIN);
    assert.equal(source.candidates[0].archive_phase, 'phase113_wave7');
    assert.equal(source.candidates[0].delivery_status, 'SHIPS');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the phase 115 owner release is bounded, unique and free of set titles', () => {
  const releasePath = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'data', 'affiliate', 'amazon_owner_release_115a.json');
  const release = loadOwnerRelease(releasePath);
  assert.ok(release, 'the release document is valid');
  assert.equal(release.approval_id, 'PHASE115-OWNER-RELEASE-2026-12-14');
  assert.ok(release.candidates.length > 0 && release.candidates.length <= RELEASED_ACTIVATION_MAX);
  const parts = new Set(release.candidates.map(candidate => candidate.part_number));
  assert.equal(parts.size, release.candidates.length, 'one candidate per part');
  for (const candidate of release.candidates) {
    assert.match(candidate.asin, /^[A-Z0-9]{10}$/);
    assert.ok(['amazon.nl', 'amazon.de'].includes(candidate.marketplace));
    assert.ok(candidate.independent_evidence_url, 'every released candidate has independent evidence');
    assert.doesNotMatch(
      String(candidate.product_title || ''),
      /(?:^|\s)\d{1,3}\s*(?:stk|stks|stuks|st[üu]ck|stueck|st\.|pieces|pcs|teil|teile|tlg)\b|(?:set|satz|kit)\b|kompleet|compleet|complete\b|vollst[äa]ndig/i,
      'no released title names a quantity or a set'
    );
  }
});

test('every phase 115B owner release is bounded, unique and free of set titles', () => {
  const dir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'data', 'affiliate');
  // A 115B document exists only while it holds a candidate that passes the
  // current evidence rules; the planner withdraws it otherwise.
  const files = fs.readdirSync(dir).filter(name => /^amazon_owner_release_115b\d+\.json$/.test(name)).sort();
  const approvals = new Set();
  for (const file of files) {
    const release = loadOwnerRelease(path.join(dir, file));
    assert.ok(release, `${file} is valid`);
    assert.ok(release.candidates.length > 0 && release.candidates.length <= RELEASED_ACTIVATION_MAX, `${file} stays inside the batch bound`);
    assert.match(release.approval_id, /^PHASE115B-OWNER-RELEASE-2026-12-14-B\d+$/);
    assert.equal(approvals.has(release.approval_id), false, 'every release has its own approval id');
    approvals.add(release.approval_id);
    const keys = new Set();
    const parts = new Set();
    for (const candidate of release.candidates) {
      const key = `${candidate.part_number}|${candidate.marketplace}|${candidate.asin}`;
      assert.equal(keys.has(key), false, `${file} lists a combination once`);
      assert.equal(parts.has(candidate.part_number), false, `${file} keeps one candidate per part`);
      keys.add(key);
      parts.add(candidate.part_number);
      assert.match(candidate.asin, /^[A-Z0-9]{10}$/);
      assert.ok(candidate.independent_evidence_url, 'every released candidate has independent evidence');
      assert.doesNotMatch(
        String(candidate.product_title || ''),
        /(?:^|\s)\d{1,3}\s*(?:stk|stks|stuks|st[üu]ck|stueck|st\.|pieces|pcs|teil|teile|tlg)\b|(?:set|satz|kit)\b|kompleet|compleet|complete\b|vollst[äa]ndig/i,
        'no released title names a quantity or a set'
      );
    }
  }
});

test('an owner release selector is whitelisted and anything else fails closed', async () => {
  assert.match(resolveOwnerReleasePath({}, '115a'), /amazon_owner_release_115a\.json$/);
  assert.match(resolveOwnerReleasePath({}, ''), /amazon_owner_release_113d\.json$/);
  assert.equal(resolveOwnerReleasePath({}, '../escape'), '');
  assert.equal(resolveOwnerReleasePath({}, 'a/b'), '');
  assert.equal(resolveOwnerReleasePath({}, 'has space'), '');

  const result = await runReleasedActivation({ approvalId: 'NOT-RELEASED', releaseName: 'does-not-exist', dryRun: true });
  assert.equal(result.applied, false);
  assert.equal(result.reason, 'OWNER_RELEASE_MISSING_OR_INVALID');
});
