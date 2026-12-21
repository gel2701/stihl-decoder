import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { streamEbayOfferSlices } from '../src/affiliate/EbayOfferJsonStream.js';
import {
  SUPPLIER_PROGRAM_STATUS,
  createSupplierAdapter,
  getSupplierProgram,
  listSupplierPrograms,
  buildSupplierConnectionPlan
} from '../src/affiliate/SupplierFeedAdapter.js';
import {
  AMAZON_QUEUE_STATUSES,
  createAmazonQueue,
  enqueueCandidate,
  recordCandidateResult,
  selectNextCandidate
} from '../src/affiliate/AmazonContinuousQueue.js';
import { renderPartDetailPageHtml } from '../src/components/PartDetailPageTemplate.js';

test('Phase 133 eBay streaming scanner returns identical slices across buffer boundaries and escapes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase133-stream-'));
  try {
    const file = path.join(dir, 'offers.json');
    const longText = `${'"quoted" \\ backslash } brace {'.repeat(12000)}`;
    const offers = [
      { part_number: '00006421239', marketplace: 'EBAY_NL', item_id: '1', status: 'ACTIVE', title: longText, nested: { a: [1, 2, { b: 'x' }] } },
      { part_number: '00006421240', marketplace: 'EBAY_DE', item_id: '2', status: 'ACTIVE', title: 'STIHL "quoted" \\ path } {', unicode: 'Kärcher – ø 3,5 mm' }
    ];
    const body = JSON.stringify({ meta: { offers: 'not-the-array' }, offers }, null, 2);
    // Ensure the first offer crosses the 256 KiB buffer boundary.
    assert.ok(Buffer.byteLength(body) > 280000);
    fs.writeFileSync(file, body);
    const slices = [];
    streamEbayOfferSlices(file, (slice) => slices.push(slice));
    assert.equal(slices.length, offers.length);
    slices.forEach((slice, index) => {
      assert.deepEqual(JSON.parse(slice), offers[index]);
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Phase 133 supplier channel statuses stay closed without owner authorization', () => {
  assert.equal(SUPPLIER_PROGRAM_STATUS.PROGRAM_ENDED, 'PROGRAM_ENDED');
  assert.equal(getSupplierProgram('simon_profi_technik_adcell_12457').status, SUPPLIER_PROGRAM_STATUS.PROGRAM_ENDED);
  const programs = listSupplierPrograms();
  const statuses = new Set(programs.map((program) => program.status));
  for (const required of ['FEED_AVAILABLE', 'NEEDS_AUTHORIZATION', 'NEEDS_EVIDENCE', 'PROGRAM_ENDED', 'UNSUITABLE']) {
    assert.ok(statuses.has(required), `expected a researched program with status ${required}`);
  }
  assert.equal(programs.some((program) => program.status === 'ACTIVE_AUTHORIZED'), false, 'no new contract is claimed');

  const simonAwin = getSupplierProgram('simon_profi_technik_awin_113884');
  assert.equal(simonAwin.status, SUPPLIER_PROGRAM_STATUS.NEEDS_AUTHORIZATION);
  assert.equal(simonAwin.network, 'AWIN');
  assert.equal(simonAwin.program_id, 113884);
  assert.equal(simonAwin.feed_url, null);
  assert.ok(simonAwin.missing_authorization.includes('OWNER_CONTRACT_CONSENT'));

  const stihlDe = getSupplierProgram('stihl_de_awin_20646');
  assert.equal(stihlDe.status, SUPPLIER_PROGRAM_STATUS.FEED_AVAILABLE);
  assert.equal(stihlDe.feed_available, true);
  assert.equal(stihlDe.feed_url, null);
  assert.equal(stihlDe.sem_allowed, false);
  assert.ok(stihlDe.evidence_gaps.includes('PUBLISHER_AUTHORIZATION_MISSING'));

  for (const program of programs) {
    const adapter = createSupplierAdapter(program.id, {
      ownerAuthorizationConfirmed: true,
      authorizedFeedUrl: 'https://feeds.example.test/feed.csv',
      deeplinkTemplate: 'https://track.example.test/click?url={url}'
    });
    assert.ok(adapter);
    assert.equal(adapter.enabled, false, `${program.id} must stay disabled`);
    assert.equal(adapter.getStatus().activation_allowed, false);
    assert.equal(adapter.buildTrackedLink('https://www.simon-profi-technik.de/item.html').valid, false);
  }
  const plan = buildSupplierConnectionPlan();
  assert.ok(plan.every((entry) => entry.activation_allowed === false && entry.adapter_ready === false));
});

test('Phase 133 READY candidate parked by activation policy does not consume daily attention', () => {
  const queue = createAmazonQueue();
  const candidate = {
    part_number: '11230302016',
    asin: 'B012345678',
    marketplace: 'amazon.nl',
    product_title: 'Rotary 1123 030 2016 air filter'
  };
  const { key } = enqueueCandidate(queue, candidate);
  recordCandidateResult(queue, key, {
    status: AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION,
    reasons: ['ACTIVATION_DISABLED_BY_POLICY']
  });
  const item = queue.items[key];
  assert.equal(item.status, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION);
  assert.equal(item.awaiting_new_evidence, true);
  const future = Date.now() + 48 * 3600 * 1000;
  assert.equal(
    selectNextCandidate(queue, { now: future, productionActivationAllowed: false }).reason,
    'NO_RUNNABLE_CANDIDATE'
  );
  const allowed = selectNextCandidate(queue, { now: future, productionActivationAllowed: true });
  assert.equal(allowed.item?.key, key, 'owner-enabled activation can select the proven candidate without new evidence');
});

test('Phase 133 indexed part title keeps the full part name instead of a 9-character truncation', () => {
  const html = renderPartDetailPageHtml({
    part_number: '00006421239',
    part_number_display: '0000 642 1239',
    part_name: 'Ringkettingwiel .325" 9T',
    fitment_count: 10,
    fitments: [],
    compatible_models: []
  }, null, 'https://www.stihldecoder.nl');
  assert.match(html, /<title>STIHL 0000 642 1239 Ringkettingwiel \.325" 9T — Geschikte Modellen \| STIHLDecoder<\/title>/);
  assert.doesNotMatch(html, /Ringkett…/);
  assert.match(html, /<meta\s+name="description"\s+content="Bekijk op welke STIHL machines onderdeel/);
});
