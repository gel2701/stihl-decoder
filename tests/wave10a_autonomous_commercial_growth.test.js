import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { evaluateDailyRunGuard } from '../src/affiliate/WorkflowCoordinator.js';
import { deliveryFromCheck } from '../src/affiliate/AmazonContinuousSources.js';
import {
  buildContinuousOffer,
  evaluateAmazonCandidate,
  runAmazonContinuousCycle
} from '../src/affiliate/AmazonContinuousEngine.js';
import {
  AMAZON_QUEUE_STATUSES,
  buildAmazonQueueStatus,
  createAmazonQueue,
  enqueueCandidate,
  loadAmazonQueue,
  recordCandidateResult,
  selectNextCandidate
} from '../src/affiliate/AmazonContinuousQueue.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import {
  collectBuyablePartsSnapshot,
  collectCommercialHealthSnapshot,
  collectDatabaseMonitorStats,
  resetDatabaseMonitorCache
} from '../src/databaseMonitor.js';
import { renderDatabaseMonitorHtml } from '../src/components/DatabaseMonitorTemplate.js';

const ENV = {
  AMAZON_ASSOCIATE_TAG_NL: 'srihldecoder2-21',
  AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21',
  AMAZON_DIRECT_ASIN_ENABLED: 'true',
  AMAZON_CONTINUOUS_ACTIVATION_ENABLED: 'true'
};

function tempWorkspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave10a-'));
  const queuePath = path.join(dir, 'amazon_continuous_queue.json');
  const statusPath = path.join(dir, 'amazon_continuous_status.json');
  const lockPath = path.join(dir, 'amazon_continuous.lock');
  const overlayPath = path.join(dir, 'amazon_active_overlay.json');
  const registryPath = path.join(dir, 'verified_amazon_registry.json');
  fs.writeFileSync(registryPath, JSON.stringify({ offers: [] }, null, 2));
  return {
    dir,
    queuePath,
    statusPath,
    lockPath,
    overlayPath,
    registryPath,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true })
  };
}

test('Wave 10A §2: idempotent missed-run guard skips duplicate same-day crons and recovers missed days', () => {
  const now = new Date('2026-12-14T11:42:00Z');

  // 08:30Z missed -> fallback 11:42Z runs
  const missed = evaluateDailyRunGuard({
    now,
    eventName: 'schedule',
    runs: [
      { databaseId: 100, status: 'completed', conclusion: 'success', createdAt: '2026-12-13T21:39:00Z' },
      { databaseId: 101, status: 'completed', conclusion: 'failure', createdAt: '2026-12-14T08:31:00Z' }
    ]
  });
  assert.equal(missed.should_run, true);
  assert.equal(missed.reason, 'MISSED_OR_PENDING_DAILY_RUN');

  // Previous run succeeded after 08:00Z -> fallback skips cleanly without spending quota
  const done = evaluateDailyRunGuard({
    now,
    eventName: 'schedule',
    runs: [
      { databaseId: 102, status: 'completed', conclusion: 'success', createdAt: '2026-12-14T08:32:00Z' }
    ]
  });
  assert.equal(done.should_run, false);
  assert.equal(done.reason, 'DAILY_RUN_ALREADY_COMPLETED_IN_QUOTA_WINDOW');
  assert.deepEqual(done.matching_success_run_ids, [102]);

  // Manual dispatch / force run always executes
  const forced = evaluateDailyRunGuard({
    now,
    eventName: 'schedule',
    forceRun: true,
    runs: [{ databaseId: 102, status: 'completed', conclusion: 'success', createdAt: '2026-12-14T08:32:00Z' }]
  });
  assert.equal(forced.should_run, true);
});

test('Wave 10A §4: amazon.de DE-for-DE activates strictly for DE without SHIPS_TO_NL_NOT_RECORDED, and stays hidden on NL', async () => {
  const workspace = tempWorkspace();
  const now = Date.parse('2026-12-14T12:00:00Z');
  try {
    const deOnlyCandidate = {
      part_number: '11236403200',
      asin: 'B0CGF1XXF1',
      marketplace: 'amazon.de',
      source: 'EVIDENCE_ARCHIVE',
      product_title: 'vhbw Oliepomp vervanging voor Stihl 1123 640 3200',
      brand: 'vhbw',
      manufacturer_part_number: '11236403200',
      independent_evidence_url: 'https://www.sparepartsworld.co.uk/test/P123',
      // Wave 10C §7: an independent source must name the ASIN relation and carry a date.
      independent_evidence_scope: 'ASIN_PART_RELATION',
      independent_evidence_checked_at: '2026-12-10T10:00:00Z',
      delivery_status: 'SHIPS',
      delivery_evidence: 'GRATIS Lieferung nach 10115 Berlin',
      ships_to_de: true,
      last_shipping_verified_de: '2026-12-13T10:00:00Z'
    };

    const evalRes = evaluateAmazonCandidate({ candidate: deOnlyCandidate, env: ENV, now });
    assert.equal(evalRes.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, evalRes.reasons.join('; '));
    assert.equal(evalRes.offer.ships_to_de, true);
    assert.equal(evalRes.offer.ships_to_nl, null);
    assert.equal(evalRes.offer.shipping_to_nl_status, 'SHIPPING_UNKNOWN');

    const cycle = await runAmazonContinuousCycle({
      ...workspace,
      env: ENV,
      now,
      sources: [{ source: 'TEST', status: 'READY', candidates: [deOnlyCandidate], errors: [] }],
      refreshSources: true
    });
    assert.equal(cycle.candidate_status, AMAZON_QUEUE_STATUSES.ACTIVE, cycle.reasons.join('; '));

    const reg = new VerifiedOfferRegistry({
      productionActivationAllowed: true,
      registryPath: workspace.registryPath,
      overlayPath: workspace.overlayPath
    });
    reg.loadFromFile();
    assert.equal(reg.getActiveOffers('11236403200').length, 0, 'DE-only offer must NEVER display on NL');
    assert.equal(reg.getActiveOffersForMarket('11236403200', 'DE').length, 1, 'DE-only offer must display on DE');
  } finally {
    workspace.cleanup();
  }
});

test('Wave 10A §4: deliveryFromCheck separates NL-in-Nederland vs DE-10115 on amazon.de checks strictly', () => {
  const nlScrapedDe = deliveryFromCheck('amazon.de', {
    http_status: 200,
    isDead: false,
    cannotShipNl: false,
    deliveryBlock: '€3 bezorging 24 - 25 november. Gegevens | Bezorgen in Nederland'
  });
  assert.equal(nlScrapedDe.status, 'SHIPS');
  assert.equal(nlScrapedDe.ships_to_nl, true);
  assert.equal(nlScrapedDe.ships_to_de, null, 'NL block on amazon.de never proves DE delivery');

  const deScrapedDe = deliveryFromCheck('amazon.de', {
    http_status: 200,
    isDead: false,
    cannotShipNl: true,
    deliveryBlock: 'GRATIS Lieferung Donnerstag nach 10115 Berlin'
  });
  assert.equal(deScrapedDe.status, 'SHIPS');
  assert.equal(deScrapedDe.ships_to_de, true);
  assert.equal(deScrapedDe.ships_to_nl, false);
});

test('Wave 10A §5: priority scoring orders uncovered & READY_FOR_ACTIVATION ahead of DISCOVERED/NEEDS_EVIDENCE and stops unchanged churn', async () => {
  const now = Date.parse('2026-12-14T12:00:00Z');
  const queue = createAmazonQueue({ now });

  const discoveredCovered = {
    part_number: '11104007005',
    asin: 'B000DISC01',
    marketplace: 'amazon.nl',
    product_title: 'Rotary 1110 400 7005 filter',
    brand: 'Rotary',
    delivery_status: 'SHIPS',
    delivery_evidence: 'Bezorging morgen. Bezorgen in Nederland'
  };
  const readyUncovered = {
    part_number: '00009302246',
    asin: 'B000READ01',
    marketplace: 'amazon.nl',
    product_title: 'Rotary 0000 930 2246 maaidraad',
    brand: 'Rotary',
    delivery_status: 'SHIPS',
    delivery_evidence: 'Bezorging morgen. Bezorgen in Nederland',
    independent_evidence_url: 'https://www.sparepartsworld.co.uk/test/P1',
    // Wave 10C §7: an independent source must name the ASIN relation.
    independent_evidence_scope: 'ASIN_PART_RELATION'
  };
  const { key: keyDisc } = enqueueCandidate(queue, discoveredCovered, { now });
  const { key: keyReady } = enqueueCandidate(queue, readyUncovered, { now });
  queue.items[keyReady].status = AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION;

  const picked = selectNextCandidate(queue, { now, buyableParts: new Set(['11104007005']) });
  assert.equal(picked.item.key, keyReady);

  // Static NEEDS_EVIDENCE stops churning until fingerprint updates
  recordCandidateResult(queue, keyDisc, { status: AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE, reasons: ['BRAND_NOT_VERIFIABLE'] }, { now });
  assert.equal(queue.items[keyDisc].awaiting_new_evidence, true);

  // Even 48h later with unchanged fingerprint, NEEDS_EVIDENCE awaiting_new_evidence is skipped
  queue.items[keyReady].status = AMAZON_QUEUE_STATUSES.ACTIVE;
  const skipped = selectNextCandidate(queue, { now: now + 48 * 3600 * 1000 });
  assert.equal(skipped.item, null);
  assert.equal(skipped.reason, 'NO_RUNNABLE_CANDIDATE');

  // Updating candidate with new evidence immediately reopens it cleanly
  const update = enqueueCandidate(queue, { ...discoveredCovered, brand: 'STIHL', independent_evidence_url: 'https://www.sparepartsworld.co.uk/test/P2' }, { now: now + 49 * 3600 * 1000 });
  assert.equal(update.reopened, true);
  assert.equal(queue.items[keyDisc].status, AMAZON_QUEUE_STATUSES.DISCOVERED);
  assert.equal(queue.items[keyDisc].awaiting_new_evidence, false);

  const status = buildAmazonQueueStatus(queue, { now });
  assert.ok(Array.isArray(status.top_blocked_reasons));
});

test('Wave 10A §5: runAmazonContinuousCycle supports bounded batchSize while counting one cycle per call', async () => {
  const workspace = tempWorkspace();
  const now = Date.parse('2026-12-14T12:00:00Z');
  try {
    const c1 = {
      part_number: '11230302016',
      asin: 'B0BATCH001',
      marketplace: 'amazon.nl',
      product_title: 'Rotary 1123 030 2016 air filter',
      brand: 'Rotary',
      manufacturer_part_number: '1123 030 2016',
      delivery_status: 'SHIPS',
      delivery_evidence: 'Bezorging morgen. Bezorgen in Nederland',
      independent_evidence_url: 'https://www.sparepartsworld.co.uk/test/1',
      // Wave 10C §7: an independent source must name the ASIN relation and carry a date.
      independent_evidence_scope: 'ASIN_PART_RELATION',
      independent_evidence_checked_at: '2026-12-10T10:00:00Z'
    };
    const c2 = { ...c1, asin: 'B0BATCH002' };
    const c3 = { ...c1, asin: 'B0BATCH003' };

    const res = await runAmazonContinuousCycle({
      ...workspace,
      env: ENV,
      now,
      batchSize: 3,
      sources: [{ source: 'TEST', status: 'READY', candidates: [c1, c2, c3], errors: [] }],
      refreshSources: true
    });
    assert.equal(res.processed, 3);
    assert.equal(res.status.totals.cycles, 1);
    assert.equal(res.status.totals.activated, 3);
    assert.equal(JSON.parse(fs.readFileSync(workspace.overlayPath, 'utf8')).offers.length, 3);
  } finally {
    workspace.cleanup();
  }
});

test('Wave 10A §8: databaseMonitor includes runtime overlay offers and reports commercial health cleanly', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave10a-mon-'));
  const affiliateDir = path.join(dir, 'affiliate');
  fs.mkdirSync(affiliateDir, { recursive: true });

  const prevDataDir = process.env.AFFILIATE_DATA_DIR;
  const prevOverlayEnv = process.env.AMAZON_ACTIVE_OVERLAY_PATH;
  process.env.AFFILIATE_DATA_DIR = dir;
  resetDatabaseMonitorCache();

  try {
    const overlayOffer = buildContinuousOffer({
      candidate: {
        part_number: '11236403200',
        asin: 'B0OVERL001',
        marketplace: 'amazon.nl',
        product_title: 'Rotary 1123 640 3200 oliepomp',
        brand: 'Rotary',
        manufacturer_part_number: '1123 640 3200',
        delivery_status: 'SHIPS',
        delivery_evidence: 'Bezorging morgen',
        independent_evidence_url: 'https://www.sparepartsworld.co.uk/test/ov1',
        // Wave 10C §7: an independent source must name the ASIN relation.
        independent_evidence_scope: 'ASIN_PART_RELATION'
      },
      brand: 'Rotary',
      classification: 'MANUFACTURER_AFTERMARKET',
      partName: 'Oil Pump',
      tag: 'srihldecoder2-21',
      now: Date.parse('2026-12-14T11:00:00Z')
    });
    overlayOffer.status = 'ACTIVE';
    fs.writeFileSync(path.join(affiliateDir, 'amazon_active_overlay.json'), JSON.stringify({ offers: [overlayOffer] }));
    fs.writeFileSync(path.join(affiliateDir, 'amazon_continuous_status.json'), JSON.stringify({
      last_cycle_at: new Date().toISOString(),
      totals: { cycles: 12 },
      processed_today: 5,
      ready_for_activation: 0,
      top_blocked_reasons: [{ reason: 'BRAND_NOT_VERIFIABLE', count: 10 }]
    }));

    const stats = collectDatabaseMonitorStats({ models: [] }, { cache: false });
    const snap = collectBuyablePartsSnapshot();
    assert.ok(stats.activeAmazonOfferCount >= 3447, `expected >= 3447 with overlay, got ${stats.activeAmazonOfferCount}`);
    assert.ok(snap.amazon_active_offers_count >= 3447);
    assert.equal(stats.commercialEngines.amazon.runtime_overlay_offers, 1);
    assert.equal(stats.commercialEngines.amazon.cycles_total, 12);
    assert.equal(stats.commercialEngines.targets.nl_buyable_parts.target_1, 8000);
    assert.equal(stats.commercialEngines.targets.de_buyable_parts.target_1, 4000);

    const health = collectCommercialHealthSnapshot();
    assert.equal(health.amazon.runtime_overlay_offers, 1);

    const html = renderDatabaseMonitorHtml(stats);
    assert.ok(html.includes('data-database-coverage="commercial-engines"'));
    assert.ok(html.includes('BRAND_NOT_VERIFIABLE'));
    assert.ok(html.includes('8.000'));
    assert.ok(!html.includes('undefined') && !html.includes('NaN'));
  } finally {
    if (prevDataDir === undefined) delete process.env.AFFILIATE_DATA_DIR;
    else process.env.AFFILIATE_DATA_DIR = prevDataDir;
    if (prevOverlayEnv === undefined) delete process.env.AMAZON_ACTIVE_OVERLAY_PATH;
    else process.env.AMAZON_ACTIVE_OVERLAY_PATH = prevOverlayEnv;
    resetDatabaseMonitorCache();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
