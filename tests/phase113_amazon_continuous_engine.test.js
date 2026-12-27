import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  AMAZON_QUEUE_STATUSES,
  createAmazonQueue,
  enqueueCandidate,
  loadAmazonQueue,
  pauseAmazonQueue,
  recordCandidateResult,
  saveAmazonQueue,
  selectNextCandidate,
  setAmazonQueueKillSwitch,
  buildAmazonQueueStatus
} from '../src/affiliate/AmazonContinuousQueue.js';
import {
  buildContinuousOffer,
  evaluateAmazonCandidate,
  isActivationAllowed,
  loadOwnerRelease,
  runAmazonContinuousCycle,
  runReleasedActivation,
  titleMentionsPart
} from '../src/affiliate/AmazonContinuousEngine.js';
import {
  readCreatorsApiSource,
  readEvidenceArchiveSource,
  readSiteStripeSource
} from '../src/affiliate/AmazonContinuousSources.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { acquireBatchLock } from '../src/affiliate/AffiliateBatchLock.js';
import {
  getAmazonActiveOverlayPath,
  getAmazonContinuousQueuePath,
  getAmazonContinuousStatusPath,
  resolveStorageRoot
} from '../src/affiliate/AffiliateStoragePaths.js';

const PART = '11230302016';
const ASIN = 'B001OK9XF8';
const INDEPENDENT = 'https://www.gardenhirespares.co.uk/1123-030-2016-genuine-stihl-filter.html';
const env = {
  AMAZON_ASSOCIATE_TAG_NL: 'srihldecoder2-21',
  AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21',
  AMAZON_DIRECT_ASIN_ENABLED: 'true'
};

function fullCandidate(overrides = {}) {
  return {
    part_number: PART,
    asin: ASIN,
    marketplace: 'amazon.nl',
    source: 'TEST_FIXTURE',
    product_title: 'Rotary 1123 030 2016 air filter for STIHL chainsaw',
    brand: 'Rotary',
    manufacturer_part_number: '1123 030 2016',
    ean_gtin: null,
    description: 'Rotary air filter replacement for STIHL 1123 030 2016',
    delivery_status: 'SHIPS',
    delivery_evidence: 'Levering naar Nederland bevestigd',
    checked_at: '2026-12-12T10:00:00.000Z',
    independent_evidence_url: INDEPENDENT,
    // Wave 10C §7: an independent source must name the ASIN relation.
    independent_evidence_scope: 'ASIN_PART_RELATION',
    independent_evidence_title: 'Garden Hire Spares STIHL parts catalog',
    independent_evidence_checked_at: '2026-12-12T10:00:00.000Z',
    ...overrides
  };
}

function releaseDocument(candidates, overrides = {}) {
  return {
    schema_version: '1.0.0',
    phase: '113D',
    approval_id: 'TEST-APPROVAL',
    released_by: 'owner',
    released_at: '2026-12-14T00:00:00.000Z',
    max_candidates: 15,
    candidates,
    ...overrides
  };
}

function tempWorkspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase113-'));
  const registryPath = path.join(dir, 'registry.json');
  fs.writeFileSync(registryPath, JSON.stringify({ schema_version: '1.0.0', offers: [] }));
  return {
    dir,
    queuePath: path.join(dir, 'queue.json'),
    statusPath: path.join(dir, 'status.json'),
    overlayPath: path.join(dir, 'overlay.json'),
    lockPath: path.join(dir, 'queue.lock'),
    registryPath,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true })
  };
}

function source(candidates, overrides = {}) {
  return { source: 'TEST_FIXTURE', status: 'READY', candidates, errors: [], reason: null, ...overrides };
}

test('queue deduplicates, reopens only on new evidence and keeps a checkpoint', () => {
  const queue = createAmazonQueue();
  const first = enqueueCandidate(queue, fullCandidate(), { source: 'SITESTRIPE' });
  const second = enqueueCandidate(queue, fullCandidate(), { source: 'SITESTRIPE' });
  assert.equal(first.added, true);
  assert.equal(second.added, false);
  assert.equal(second.reason, 'DUPLICATE');
  assert.equal(Object.keys(queue.items).length, 1);

  const key = first.key;
  recordCandidateResult(queue, key, { status: AMAZON_QUEUE_STATUSES.REJECTED, reasons: ['EXACT_PART_NUMBER_NOT_IN_TITLE'] });
  const same = enqueueCandidate(queue, fullCandidate(), { source: 'SITESTRIPE' });
  assert.equal(same.reopened, false);
  assert.equal(queue.items[key].status, AMAZON_QUEUE_STATUSES.REJECTED);
  const changed = enqueueCandidate(queue, fullCandidate({ product_title: 'Rotary air filter STIHL 1123 030 2016' }), { source: 'SITESTRIPE' });
  assert.equal(changed.reopened, true);
  assert.equal(queue.items[key].status, AMAZON_QUEUE_STATUSES.DISCOVERED);
});

test('technical match, wrong part, wrong product type, missing brand and missing delivery', () => {
  const registry = { getOffer: () => null };
  const ok = evaluateAmazonCandidate({ candidate: fullCandidate(), registry, env, now: Date.parse('2026-12-13T12:00:00Z') });
  assert.equal(ok.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, ok.reasons.join('; '));
  assert.ok(ok.offer);

  const wrongPart = evaluateAmazonCandidate({ candidate: fullCandidate({ product_title: 'Rotary 1123 030 2017 air filter for STIHL' }), registry, env });
  assert.equal(wrongPart.status, AMAZON_QUEUE_STATUSES.REJECTED);
  // Wave 10C §5: a different part number in the title is a proven mismatch. A
  // title without any part number is unresolved evidence, not a rejection.
  assert.deepEqual(wrongPart.reasons, ['PROVEN_MISMATCH_DIFFERENT_PART_NUMBER', 'TITLE_NAMES_11230302017']);

  const machine = evaluateAmazonCandidate({ candidate: fullCandidate({ product_title: 'Akku-Kettensäge MS 201 1123 030 2016' }), registry, env });
  assert.equal(machine.status, AMAZON_QUEUE_STATUSES.REJECTED);
  assert.deepEqual(machine.reasons, ['PRODUCT_TYPE_MISMATCH_COMPLETE_MACHINE']);

  // Wave 10C §4: a product-brand mention in the title supplies the brand; a
  // title that only names STIHL as the compatible machine does not.
  const derived = evaluateAmazonCandidate({ candidate: fullCandidate({ brand: '' }), registry, env });
  assert.equal(derived.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, derived.reasons.join('; '));
  assert.equal(derived.offer.brand, 'Rotary');
  assert.equal(derived.offer.evidence_provenance.brand_source, 'TITLE_AFTERMARKET_BRAND_MENTION');

  const noBrand = evaluateAmazonCandidate({
    candidate: fullCandidate({ brand: '', product_title: 'Luchtfilter 1123 030 2016 voor STIHL' }),
    registry,
    env
  });
  assert.equal(noBrand.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, noBrand.reasons.join('; '));
  assert.equal(noBrand.offer.oem_brand_classification, 'UNVERIFIED_AFTERMARKET');
  assert.notEqual(noBrand.offer.brand, 'STIHL');

  // Wave 10T — Amazon Local Delivery First: amazon.nl is deliverable in NL by
  // default without a separate shipping proof; only an explicit refusal blocks.
  const noDelivery = evaluateAmazonCandidate({ candidate: fullCandidate({ delivery_status: 'UNKNOWN' }), registry, env });
  assert.equal(noDelivery.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, noDelivery.reasons.join('; '));
  assert.equal(noDelivery.offer.delivery_basis_nl, 'LOCAL_MARKETPLACE_DEFAULT');
  assert.equal(noDelivery.offer.local_marketplace_default_nl, true);
  assert.equal(noDelivery.offer.ships_to_nl, null, 'the local default never invents a recorded NL proof');
  assert.equal(noDelivery.offer.shipping_checked_at, null, 'the local default never invents a check date');

  const refused = evaluateAmazonCandidate({ candidate: fullCandidate({ cannotShipNl: true }), registry, env });
  assert.equal(refused.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(refused.reasons.includes('NL_DELIVERY_REFUSED_FLAG'), refused.reasons.join('; '));
});

test('ambiguous part numbers and kits need evidence instead of a final rejection', () => {
  const registry = { getOffer: () => null };
  const multiple = evaluateAmazonCandidate({
    candidate: fullCandidate({ product_title: 'Rotary filter 1123 030 2016 en 1123 030 2017 voor STIHL' }),
    registry,
    env
  });
  assert.equal(multiple.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.deepEqual(multiple.reasons, ['AMBIGUOUS_MULTIPLE_PART_NUMBERS']);

  const kit = evaluateAmazonCandidate({
    candidate: fullCandidate({ product_title: 'Rotary tune-up kit 1123 030 2016 voor STIHL' }),
    registry,
    env
  });
  assert.equal(kit.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.match(kit.reasons[0], /^AMBIGUOUS_KIT_OR_ASSEMBLY:/);

  const setWithPlug = evaluateAmazonCandidate({
    candidate: fullCandidate({ product_title: 'Luchtfilter voor Stihl FS120, vervanging 1123 030 2016, luchtfilter set met BPMR7A bougie benzine filter' }),
    registry,
    env
  });
  assert.equal(setWithPlug.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.match(setWithPlug.reasons[0], /^AMBIGUOUS_KIT_OR_ASSEMBLY:/);
});

test('existing ACTIVE offer is recognised and never overwritten', () => {
  const registry = { getOffer: () => ({ status: 'ACTIVE', kill_switch_id: 'KILL_AMAZON_NL_11230302016' }) };
  const result = evaluateAmazonCandidate({ candidate: fullCandidate(), registry, env });
  assert.equal(result.status, AMAZON_QUEUE_STATUSES.ALREADY_ACTIVE);
  assert.deepEqual(result.reasons, ['EXISTING_ACTIVE_OFFER_KEPT']);
  assert.equal(result.offer, null);
});

test('missing affiliate authorisation blocks only that candidate', () => {
  const result = evaluateAmazonCandidate({
    candidate: fullCandidate(),
    registry: { getOffer: () => null },
    env: { AMAZON_DIRECT_ASIN_ENABLED: 'true' }
  });
  assert.equal(result.status, AMAZON_QUEUE_STATUSES.SOURCE_UNAVAILABLE);
  assert.deepEqual(result.reasons, ['AFFILIATE_TAG_NOT_CONFIGURED']);
});

test('SiteStripe candidate is held as evidence work, not activated', () => {
  const result = evaluateAmazonCandidate({
    candidate: { part_number: PART, asin: ASIN, marketplace: 'amazon.nl', source: 'MANUAL_SITESTRIPE_URL', affiliate_tag: env.AMAZON_ASSOCIATE_TAG_NL },
    registry: { getOffer: () => null },
    env
  });
  assert.equal(result.status, AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE);
  assert.ok(result.reasons.length > 0);
});

test('source adapters fail closed and do not invent data', () => {
  const creators = readCreatorsApiSource({});
  assert.equal(creators.status, 'SOURCE_UNAVAILABLE');
  assert.deepEqual(creators.candidates, []);
  assert.ok(creators.missing.includes('AMAZON_CREATORS_CLIENT_ID'));

  assert.equal(readSiteStripeSource({}).status, 'SOURCE_UNAVAILABLE');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase113-src-'));
  try {
    const broken = path.join(dir, 'broken.json');
    fs.writeFileSync(broken, '{not json');
    const supplier = readSiteStripeSource({ file: broken });
    assert.equal(supplier.status, 'SOURCE_ERROR');
    assert.equal(supplier.candidates.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('persistent SiteStripe intake store feeds source A', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase113-store-'));
  const store = path.join(dir, 'affiliate', 'amazon_sitestripe_candidates.json');
  fs.mkdirSync(path.dirname(store), { recursive: true });
  fs.writeFileSync(store, JSON.stringify({
    candidates: [{ part_number: PART, asin: ASIN, marketplace: 'amazon.nl', status: 'ASIN_IDENTITY_UNVERIFIED' }]
  }));
  const previous = process.env.AFFILIATE_DATA_DIR;
  process.env.AFFILIATE_DATA_DIR = dir;
  try {
    const result = readSiteStripeSource({});
    assert.equal(result.status, 'READY');
    assert.equal(result.candidates.length, 1);
    assert.equal(result.candidates[0].source, 'SITESTRIPE');
    assert.equal(result.candidates[0].priority, 100);
  } finally {
    if (previous === undefined) delete process.env.AFFILIATE_DATA_DIR;
    else process.env.AFFILIATE_DATA_DIR = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('archive source reuses existing product checks without scraping', () => {
  const archive = readEvidenceArchiveSource({ phases: ['phase110_amazon'], maxCandidates: 200 });
  assert.equal(archive.status, 'READY');
  assert.ok(archive.candidates.length > 0);
  for (const candidate of archive.candidates.slice(0, 20)) {
    assert.match(candidate.asin, /^[A-Z0-9]{10}$/);
    assert.match(candidate.part_number, /^\d{11}$/);
    assert.equal(candidate.source, 'EVIDENCE_ARCHIVE');
  }
});

test('two workers cannot process at the same time', async () => {
  const workspace = tempWorkspace();
  try {
    const lock = acquireBatchLock(workspace.lockPath, { batch_id: 'other-worker' });
    assert.equal(lock.acquired, true);
    const result = await runAmazonContinuousCycle({
      ...workspace,
      env,
      sources: [source([fullCandidate()])],
      refreshSources: true
    });
    assert.equal(result.processed, 0);
    assert.equal(result.reason, 'LOCK_HELD_BY_ACTIVE_WORKER');
  } finally {
    workspace.cleanup();
  }
});

test('kill switch, pause and daily limit stop the queue', () => {
  const queue = createAmazonQueue();
  enqueueCandidate(queue, fullCandidate());
  assert.equal(selectNextCandidate(queue, { killSwitch: true }).reason, 'KILL_SWITCH_ACTIVE');
  pauseAmazonQueue(queue);
  assert.equal(selectNextCandidate(queue).reason, 'PAUSED');
  const resumed = { ...queue, control: { ...queue.control, paused: false } };
  resumed.daily = { ...resumed.daily, processed: resumed.daily.limit };
  assert.equal(selectNextCandidate(resumed).reason, 'DAILY_LIMIT_REACHED');
});

test('candidate without new evidence is not retried forever', () => {
  const queue = createAmazonQueue();
  const { key } = enqueueCandidate(queue, fullCandidate());
  for (let attempt = 0; attempt < 5; attempt += 1) {
    recordCandidateResult(queue, key, { status: AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE, reasons: ['INDEPENDENT_ASIN_CORROBORATION_MISSING'] });
  }
  const item = queue.items[key];
  assert.equal(item.parked, true);
  assert.equal(item.attempts, 5);
  assert.equal(selectNextCandidate(queue, { now: Date.now() + 365 * 24 * 3600 * 1000 }).reason, 'NO_RUNNABLE_CANDIDATE');
});

test('one cycle processes exactly one candidate and resumes after a restart', async () => {
  const workspace = tempWorkspace();
  try {
    const firstCandidate = fullCandidate();
    const secondCandidate = fullCandidate({ asin: 'B00SECOND1', product_title: 'Rotary 1123 030 2016 replacement filter' });
    const firstRun = await runAmazonContinuousCycle({
      ...workspace,
      env,
      sources: [source([firstCandidate, secondCandidate])],
      refreshSources: true
    });
    assert.equal(firstRun.processed, 1);
    assert.equal(firstRun.candidate_status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION);

    const saved = loadAmazonQueue(workspace.queuePath);
    assert.equal(saved.daily.processed, 1);
    assert.equal(saved.totals.processed, 1);

    const secondRun = await runAmazonContinuousCycle({ ...workspace, env, dailyLimit: 2 });
    assert.equal(secondRun.processed, 1);
    assert.equal(loadAmazonQueue(workspace.queuePath).totals.processed, 2);

    const thirdRun = await runAmazonContinuousCycle({ ...workspace, env, dailyLimit: 2 });
    assert.equal(thirdRun.processed, 0);
    assert.equal(thirdRun.reason, 'DAILY_LIMIT_REACHED');
  } finally {
    workspace.cleanup();
  }
});

test('full allowed activation writes the overlay and keeps existing ACTIVE offers', async () => {
  const workspace = tempWorkspace();
  try {
    // A valid committed baseline with an ACTIVE offer for the same part but a
    // different ASIN. The engine must keep it and add the new ASIN beside it.
    const baselineCandidate = fullCandidate({ asin: 'B00BASE123', product_title: 'Rotary 1123 030 2016 air filter' });
    const baselineSeed = new VerifiedOfferRegistry({ productionActivationAllowed: true, registryPath: workspace.registryPath });
    const baselineOffer = buildContinuousOffer({
      candidate: baselineCandidate,
      brand: 'Rotary',
      classification: 'MANUFACTURER_AFTERMARKET',
      partName: 'Filter',
      tag: env.AMAZON_ASSOCIATE_TAG_NL,
      now: Date.parse('2026-12-12T10:00:00Z')
    });
    const seeded = baselineSeed.registerOffer({ ...baselineOffer, status: 'ACTIVE' });
    assert.equal(seeded.success, true, seeded.errors.join('; '));
    baselineSeed.saveToFile();
    const activationEnv = { ...env, AMAZON_CONTINUOUS_ACTIVATION_ENABLED: 'true' };
    assert.equal(isActivationAllowed(activationEnv), true);
    const registry = new VerifiedOfferRegistry({
      productionActivationAllowed: true,
      registryPath: workspace.registryPath,
      overlayPath: workspace.overlayPath
    });
    const result = await runAmazonContinuousCycle({
      ...workspace,
      env: activationEnv,
      registry,
      sources: [source([fullCandidate()])],
      refreshSources: true
    });
    assert.equal(result.candidate_status, AMAZON_QUEUE_STATUSES.ACTIVE, result.reasons.join('; '));

    const overlay = JSON.parse(fs.readFileSync(workspace.overlayPath, 'utf8'));
    assert.equal(overlay.offers.length, 1);
    assert.equal(overlay.offers[0].part_number, PART);
    assert.equal(overlay.offers[0].marketplace, 'amazon.nl');
    assert.equal(overlay.offers[0].status, 'ACTIVE');

    const reloaded = new VerifiedOfferRegistry({
      productionActivationAllowed: true,
      registryPath: workspace.registryPath,
      overlayPath: workspace.overlayPath
    });
    reloaded.loadFromFile();
    assert.equal(reloaded.getOffer(PART, 'amazon.nl', 'B00BASE123')?.status, 'ACTIVE');
    assert.equal(reloaded.getOffer(PART, 'amazon.nl', ASIN)?.status, 'ACTIVE');
    assert.equal(reloaded.listOffers({ status: 'ACTIVE' }).length, 2);
  } finally {
    workspace.cleanup();
  }
});

test('activation stays closed when the owner has not enabled it', async () => {
  const workspace = tempWorkspace();
  try {
    const result = await runAmazonContinuousCycle({
      ...workspace,
      env,
      sources: [source([fullCandidate()])],
      refreshSources: true
    });
    assert.equal(result.candidate_status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION);
    assert.ok(result.reasons.includes('ACTIVATION_DISABLED_BY_POLICY'));
    assert.equal(fs.existsSync(workspace.overlayPath), false);
  } finally {
    workspace.cleanup();
  }
});

test('a broken source does not stop the other sources', async () => {
  const workspace = tempWorkspace();
  try {
    const result = await runAmazonContinuousCycle({
      ...workspace,
      env,
      sources: [
        { source: 'BROKEN', status: 'SOURCE_ERROR', candidates: [], errors: [{ code: 'INVALID_JSON' }], reason: 'SOURCE_FILE_UNREADABLE' },
        source([fullCandidate()])
      ],
      refreshSources: true
    });
    assert.equal(result.processed, 1);
    const queue = loadAmazonQueue(workspace.queuePath);
    assert.equal(queue.source_status.BROKEN.status, 'SOURCE_ERROR');
    assert.equal(queue.source_status.TEST_FIXTURE.status, 'READY');
    const status = buildAmazonQueueStatus(queue);
    assert.equal(status.source_errors.length, 1);
    assert.deepEqual(status.active_sources, ['TEST_FIXTURE']);
  } finally {
    workspace.cleanup();
  }
});

test('the queue paths follow the persistent Render disk', () => {
  const env = { RENDER_DISK_PATH: '/var/data' };
  const storage = resolveStorageRoot(env, () => false);
  assert.equal(storage.persistent, true);
  assert.equal(storage.root, '/var/data');
  assert.equal(storage.source, 'RENDER_DISK_PATH');
  assert.equal(getAmazonContinuousQueuePath(env, () => false), '/var/data/affiliate/amazon_continuous_queue.json');
  assert.equal(getAmazonContinuousStatusPath(env, () => false), '/var/data/affiliate/amazon_continuous_status.json');
  assert.equal(getAmazonActiveOverlayPath(env, () => false), '/var/data/affiliate/amazon_active_overlay.json');
  const fallback = resolveStorageRoot({}, () => false);
  assert.equal(fallback.persistent, false, 'without a persistent disk the engine must report a non-persistent path');
});

test('title matching is exact and formatted numbers are accepted', () => {
  assert.equal(titleMentionsPart('Filter 1123 030 2016 voor STIHL', PART), true);
  assert.equal(titleMentionsPart('Filter 1123-030-2016 voor STIHL', PART), true);
  assert.equal(titleMentionsPart('Filter 11230302016 voor STIHL', PART), true);
  assert.equal(titleMentionsPart('Filter 1123 030 2017 voor STIHL', PART), false);
});

// --- Phase 113D: the scheduler counter ---------------------------------------

test('every real cycle increments totals.cycles exactly once and the count survives a restart', async () => {
  const workspace = tempWorkspace();
  try {
    const first = await runAmazonContinuousCycle({
      ...workspace,
      env,
      sources: [source([fullCandidate()])],
      refreshSources: true
    });
    assert.equal(first.processed, 1);
    assert.equal(loadAmazonQueue(workspace.queuePath).totals.cycles, 1, 'one processed candidate is one cycle');

    // A restart reads the same document and continues the sequence.
    const second = await runAmazonContinuousCycle({
      ...workspace,
      env,
      sources: [source([fullCandidate({ asin: 'B00SECOND1', product_title: 'Rotary 1123 030 2016 replacement filter' })])],
      refreshSources: true
    });
    assert.equal(second.processed, 1);
    const saved = loadAmazonQueue(workspace.queuePath);
    assert.equal(saved.totals.cycles, 2);
    assert.equal(saved.totals.processed, 2, 'the existing counters keep their own meaning');

    // A cycle without a runnable candidate is still a cycle, not a counted candidate.
    const third = await runAmazonContinuousCycle({ ...workspace, env, sources: false, dailyLimit: 0 });
    assert.equal(third.processed, 0);
    assert.equal(loadAmazonQueue(workspace.queuePath).totals.cycles, 3);
    assert.equal(loadAmazonQueue(workspace.queuePath).totals.processed, 2);
  } finally {
    workspace.cleanup();
  }
});

test('a rejected lock attempt is not counted as a cycle', async () => {
  const workspace = tempWorkspace();
  try {
    const lock = acquireBatchLock(workspace.lockPath, { batch_id: 'other-worker' });
    assert.equal(lock.acquired, true);
    const result = await runAmazonContinuousCycle({
      ...workspace,
      env,
      sources: [source([fullCandidate()])],
      refreshSources: true
    });
    assert.equal(result.reason, 'LOCK_HELD_BY_ACTIVE_WORKER');
    const queue = loadAmazonQueue(workspace.queuePath);
    assert.equal(queue.totals.cycles, 0, 'a second worker never adds a cycle');
    assert.equal(queue.totals.processed, 0);
  } finally {
    workspace.cleanup();
  }
});

// --- Phase 113D: prioritisation ---------------------------------------------

test('parts without a direct buy link and GSC models go first', () => {
  const queue = createAmazonQueue();
  const covered = fullCandidate({ part_number: '11104007005', asin: 'B0068M5NAG', product_title: 'Rotary 1110 400 7005 bougie' });
  const uncovered = fullCandidate({ part_number: '00009302246', asin: 'B007TJKHYE', product_title: 'Rotary 0000 930 2246 maaidraad' });
  enqueueCandidate(queue, covered);
  enqueueCandidate(queue, uncovered);
  const withoutSnapshot = selectNextCandidate(queue, { now: Date.now() });
  assert.ok(withoutSnapshot.item, 'without a live snapshot the queue still runs');
  const withSnapshot = selectNextCandidate(queue, { now: Date.now(), buyableParts: new Set(['11104007005']) });
  assert.equal(withSnapshot.item.asin, 'B007TJKHYE', 'a part without a direct link is worth more');

  const second = createAmazonQueue();
  const plain = fullCandidate({ part_number: '42287106050', asin: 'B01H5K2UU0', product_title: 'Rotary 4228 710 6050 filter' });
  const gsc = fullCandidate({ part_number: '30050003905', asin: 'B003RJPS58', product_title: 'Rotary 3005 000 3905 filter', model_compatibility: ['MS 261'] });
  enqueueCandidate(second, plain);
  enqueueCandidate(second, gsc);
  const priority = selectNextCandidate(second, { now: Date.now() });
  assert.equal(priority.item.asin, 'B003RJPS58', 'a GSC priority model goes before a candidate without one');
});

// --- Phase 113D: the explicit owner release ---------------------------------

test('the release document is validated and never accepted half-read', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase113-release-'));
  try {
    const good = path.join(dir, 'release.json');
    fs.writeFileSync(good, JSON.stringify(releaseDocument([fullCandidate()])));
    const loaded = loadOwnerRelease(good);
    assert.equal(loaded.approval_id, 'TEST-APPROVAL');
    assert.equal(loaded.candidates.length, 1);
    assert.equal(loaded.candidates[0].part_number, PART);

    const badPart = path.join(dir, 'bad-part.json');
    fs.writeFileSync(badPart, JSON.stringify(releaseDocument([fullCandidate({ part_number: '123' })])));
    assert.equal(loadOwnerRelease(badPart), null);

    const noId = path.join(dir, 'no-id.json');
    fs.writeFileSync(noId, JSON.stringify(releaseDocument([fullCandidate()], { approval_id: '' })));
    assert.equal(loadOwnerRelease(noId), null);

    assert.equal(loadOwnerRelease(path.join(dir, 'missing.json')), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the owner release activates only the listed candidates and only once', async () => {
  const workspace = tempWorkspace();
  try {
    const releasePath = path.join(workspace.dir, 'release.json');
    fs.writeFileSync(releasePath, JSON.stringify(releaseDocument([fullCandidate()])));
    const activationEnv = { ...env };
    assert.equal(isActivationAllowed(activationEnv), false, 'the automatic gate stays off');

    const first = await runReleasedActivation({
      ...workspace,
      releasePath,
      approvalId: 'TEST-APPROVAL',
      env: activationEnv
    });
    assert.equal(first.applied, true, first.reason || '');
    assert.equal(first.activated, 1, JSON.stringify(first.results));
    assert.equal(first.results.length, 1, 'nothing outside the release document is touched');

    const overlay = JSON.parse(fs.readFileSync(workspace.overlayPath, 'utf8'));
    assert.equal(overlay.offers.length, 1);
    assert.equal(overlay.offers[0].status, 'ACTIVE');
    assert.equal(overlay.offers[0].part_number, PART);

    // The committed baseline is never rewritten by a release.
    const baseline = JSON.parse(fs.readFileSync(workspace.registryPath, 'utf8'));
    assert.equal((baseline.offers || []).length, 0);

    // Running the same release again neither duplicates nor demotes.
    const second = await runReleasedActivation({
      ...workspace,
      releasePath,
      approvalId: 'TEST-APPROVAL',
      env: activationEnv
    });
    assert.equal(second.activated, 0);
    assert.equal(second.already_active, 1);
    assert.equal(JSON.parse(fs.readFileSync(workspace.overlayPath, 'utf8')).offers.length, 1);

    // The bookkeeping keeps the offer it proved: it is ACTIVE, not "kept from
    // the committed baseline".
    const queue = loadAmazonQueue(workspace.queuePath);
    const item = Object.values(queue.items).find(entry => entry.asin === ASIN);
    assert.equal(item.status, AMAZON_QUEUE_STATUSES.ACTIVE);
  } finally {
    workspace.cleanup();
  }
});

test('the owner release fails closed on a wrong approval id, a kill switch or an oversized batch', async () => {
  const workspace = tempWorkspace();
  try {
    const releasePath = path.join(workspace.dir, 'release.json');
    fs.writeFileSync(releasePath, JSON.stringify(releaseDocument([fullCandidate()])));

    const wrong = await runReleasedActivation({ ...workspace, releasePath, approvalId: 'OTHER', env });
    assert.equal(wrong.applied, false);
    assert.equal(wrong.reason, 'APPROVAL_ID_MISMATCH');
    assert.equal(fs.existsSync(workspace.overlayPath), false);

    const killed = await runReleasedActivation({
      ...workspace,
      releasePath,
      approvalId: 'TEST-APPROVAL',
      env: { ...env, AMAZON_CONTINUOUS_KILL_SWITCH: 'true' }
    });
    assert.equal(killed.applied, false);
    assert.equal(killed.reason, 'KILL_SWITCH_ACTIVE');
    assert.equal(fs.existsSync(workspace.overlayPath), false);

    const tooMany = [];
    for (let index = 0; index < 16; index += 1) {
      tooMany.push(fullCandidate({ asin: `B${String(index).padStart(9, '0')}` }));
    }
    const oversizedPath = path.join(workspace.dir, 'oversized.json');
    fs.writeFileSync(oversizedPath, JSON.stringify(releaseDocument(tooMany, { max_candidates: 16 })));
    const oversized = await runReleasedActivation({ ...workspace, releasePath: oversizedPath, approvalId: 'TEST-APPROVAL', env });
    assert.equal(oversized.applied, false);
    assert.equal(oversized.reason, 'RELEASE_EXCEEDS_BATCH_LIMIT');

    const missing = await runReleasedActivation({
      ...workspace,
      releasePath: path.join(workspace.dir, 'none.json'),
      approvalId: 'TEST-APPROVAL',
      env
    });
    assert.equal(missing.applied, false);
    assert.equal(missing.reason, 'OWNER_RELEASE_MISSING_OR_INVALID');
  } finally {
    workspace.cleanup();
  }
});
