/**
 * tests/phase108c_ebay_live_recovery.test.js
 *
 * Phase 108C — Fixture-based end-to-end verification of EbayLiveRecoveryRunner
 * and `scripts/phase108_ebay_recovery_run.mjs --mode live_ebay`:
 *   1. Full evidence (MPN/PRODUCT container + NL shipping + valid campaign) -> ACTIVE
 *      & GTIN/GHS/model independent evidence reuse -> ACTIVE.
 *   2. Missing corroboration / evidence -> NEEDS_EVIDENCE (never persisted as ACTIVE).
 *   3. Conflicting MPN or component type conflict -> REJECTED.
 *   4. Unknown NL shipping -> stays NEEDS_EVIDENCE when Browse search does not confirm NL;
 *      becomes ACTIVE when `deliveryCountry:NL` search confirms the exact item.
 *   5. Pre-existing ACTIVE offers in EbayOfferStore are preserved intact (0 extra API calls).
 *   6. Re-running the completed batch produces 0 duplicate activations and 0 duplicate API calls.
 *   7. Pre-batch quota exhausted (`remaining: 0`) & mid-batch HTTP 429 stop cleanly,
 *      persist partial progress + already-proven ACTIVE offers, and resume ONLY remaining parts.
 *   8. CLI `--mode live_ebay` fails closed when credentials are missing (0 Browse requests)
 *      and `output/phase108/batches/ebay_ne_146_render.json` (146 candidates) loads cleanly.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayLiveRecoveryRunner, loadLightweightEnrichmentMap } from '../src/affiliate/EbayLiveRecoveryRunner.js';
import { loadEbayOfferStore, saveEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';
import { AffiliateOfferResolver } from '../src/affiliate/AffiliateOfferResolver.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CAMPAIGN_ID = '5339245312';

function withTempWorkspace(fn) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p108c-'));
  const prevEnv = {
    EBAY_ENABLED: process.env.EBAY_ENABLED,
    EBAY_CLIENT_ID: process.env.EBAY_CLIENT_ID,
    EBAY_CLIENT_SECRET: process.env.EBAY_CLIENT_SECRET,
    EBAY_EPN_CAMPAIGN_ID: process.env.EBAY_EPN_CAMPAIGN_ID
  };
  process.env.EBAY_ENABLED = 'true';
  process.env.EBAY_CLIENT_ID = 'test-client-id';
  process.env.EBAY_CLIENT_SECRET = 'test-client-secret';
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN_ID;
  return Promise.resolve()
    .then(() => fn(tmpDir))
    .finally(() => {
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });
}

function makeMockResponse(status, body, headers = {}) {
  const headerMap = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: name => headerMap.get(String(name).toLowerCase()) ?? null },
    async json() { return body; }
  };
}

function createFixtureFetch({ rateRemaining = 4000, items = {}, searchResponses = {}, failOnGetItemAtCall = null }) {
  const counts = { oauth: 0, rateLimit: 0, getItem: 0, search: 0, getItemIds: [], searchQueries: [] };
  const fetchFn = async (rawUrl) => {
    const u = String(rawUrl);
    if (u.includes('/oauth2/token')) {
      counts.oauth += 1;
      return makeMockResponse(200, { access_token: 'mock-token', expires_in: 7200 });
    }
    if (u.includes('/developer/analytics/v1_beta/rate_limit')) {
      counts.rateLimit += 1;
      if (rateRemaining === 429) return makeMockResponse(429, { errors: [{ message: 'Too many requests' }] });
      return makeMockResponse(200, {
        rateLimits: [{
          apiName: 'Browse',
          resources: [
            { name: 'buy.browse', rates: [{ count: 5000 - rateRemaining, limit: 5000, remaining: rateRemaining, reset: '2026-12-06T08:00:00.000Z', timeWindow: 86400 }] }
          ]
        }]
      });
    }
    if (u.includes('/buy/browse/v1/item/')) {
      counts.getItem += 1;
      const idEncoded = u.split('/buy/browse/v1/item/')[1].split('?')[0];
      const itemId = decodeURIComponent(idEncoded);
      counts.getItemIds.push(itemId);
      if (failOnGetItemAtCall && counts.getItem === failOnGetItemAtCall) {
        return makeMockResponse(429, { errors: [{ message: 'Too many requests' }] }, {
          'x-ratelimit-limit': '5000',
          'x-ratelimit-remaining': '0',
          'x-ratelimit-reset': '2026-12-06T08:00:00.000Z'
        });
      }
      const fixture = items[itemId];
      if (!fixture) return makeMockResponse(404, { errors: [{ errorId: 11001, message: 'Item not found' }] });
      return makeMockResponse(200, fixture);
    }
    if (u.includes('/buy/browse/v1/item_summary/search')) {
      counts.search += 1;
      const parsed = new URL(u);
      const q = parsed.searchParams.get('q') || '';
      counts.searchQueries.push(q);
      const resp = searchResponses[q] || { itemSummaries: [] };
      if (resp.status === 429) {
        return makeMockResponse(429, { errors: [{ message: 'Too many requests' }] }, { 'x-ratelimit-remaining': '0' });
      }
      return makeMockResponse(200, resp);
    }
    return makeMockResponse(404, { errors: [{ message: 'Unexpected URL in fixture' }] });
  };
  return { fetchFn, counts };
}

test('Phase 108C — 1. Full MPN, GTIN/GHS corroboration, missing evidence, conflict MPN & type rejection, and NL shipping gates', async () => {
  await withTempWorkspace(async tmpDir => {
    const storePath = path.join(tmpDir, 'ebay_offers.json');
    const evidencePath = path.join(tmpDir, 'ebay_evidence_registry.json');
    const shippingPath = path.join(tmpDir, 'ebay_shipping_evidence.json');
    const outDir = path.join(tmpDir, 'out');

    // Pre-existing ACTIVE offer that must be preserved intact
    saveEbayOfferStore(storePath, [{
      part_number: '11231602001',
      item_id: 'v1|999999999001|0',
      marketplace: 'EBAY_NL',
      decision: 'ACCEPT',
      status: 'ACTIVE',
      match_type: 'EXACT_MPN',
      title: 'Existing STIHL 1123 160 2001 Clutch',
      mpn: '11231602001',
      ships_to_nl: true,
      shipping_status: 'SHIPS_TO_NL_CONFIRMED',
      affiliate_url: `https://www.ebay.nl/itm/999999999001?campid=${CAMPAIGN_ID}`,
      itemAffiliateWebUrl: `https://www.ebay.nl/itm/999999999001?campid=${CAMPAIGN_ID}`
    }], { campaignId: CAMPAIGN_ID });

    const { fetchFn, counts } = createFixtureFetch({
      items: {
        // Case A: Full MPN + NL shipping -> ACTIVE
        'v1|100000000001|0': {
          itemId: 'v1|100000000001|0',
          title: 'Original STIHL Halter 0000 121 2301',
          product: { mpns: ['0000 121 2301'] },
          shippingOptions: [{ shipToLocations: ['NL'], shippingCost: { value: '4.95', currency: 'EUR' } }],
          price: { value: '12.50', currency: 'EUR' },
          seller: { username: 'stihl_pro_de' },
          itemAffiliateWebUrl: `https://www.ebay.de/itm/100000000001?campid=${CAMPAIGN_ID}`
        },
        // Case B: Title has PN + GTIN matches validated GTIN, NL shipping in options -> ACTIVE
        'v1|100000000002|0': {
          itemId: 'v1|100000000002|0',
          title: 'Stihl Plug 0000 430 4801 OEM',
          product: { gtins: ['0795711048011'] },
          shippingOptions: [{ shipToLocations: [{ country: 'NL' }] }],
          price: { value: '5.50', currency: 'EUR' },
          seller: { username: 'dealer_nl' },
          itemAffiliateWebUrl: `https://www.ebay.nl/itm/100000000002?campid=${CAMPAIGN_ID}`
        },
        // Case C: Title-only, NO MPN/model/GTIN corroboration -> NEEDS_EVIDENCE
        'v1|100000000003|0': {
          itemId: 'v1|100000000003|0',
          title: 'Stihl Lead Retainer 0000 448 1250',
          shippingOptions: [{ shipToLocations: [{ country: 'NL' }] }],
          price: { value: '6.00', currency: 'EUR' },
          seller: { username: 'parts_unknown' },
          itemAffiliateWebUrl: `https://www.ebay.nl/itm/100000000003?campid=${CAMPAIGN_ID}`
        },
        // Case D: Conflicting 11-digit MPN -> REJECTED
        'v1|100000000004|0': {
          itemId: 'v1|100000000004|0',
          title: 'Stihl 0000 350 0525 Cap (replaces nothing) 0000 350 0599',
          mpn: '0000 350 0599',
          shippingOptions: [{ shipToLocations: [{ country: 'NL' }] }],
          price: { value: '9.00', currency: 'EUR' },
          itemAffiliateWebUrl: `https://www.ebay.de/itm/100000000004?campid=${CAMPAIGN_ID}`
        },
        // Case E: Unknown NL shipping (no shippingOptions in getItem & Browse deliveryCountry:NL returns empty) -> NEEDS_EVIDENCE
        'v1|100000000005|0': {
          itemId: 'v1|100000000005|0',
          title: 'Original STIHL Filter 1121 120 1612',
          mpn: '11211201612',
          shippingOptions: [],
          price: { value: '14.00', currency: 'EUR' },
          itemAffiliateWebUrl: `https://www.ebay.de/itm/100000000005?campid=${CAMPAIGN_ID}`
        },
        // Case F: Empty shippingOptions in getItem, BUT Browse deliveryCountry:NL returns this exact item -> ACTIVE
        'v1|100000000006|0': {
          itemId: 'v1|100000000006|0',
          title: 'Original STIHL Kettingwiel 1125 640 2004',
          mpn: '1125 640 2004',
          shippingOptions: [],
          price: { value: '19.90', currency: 'EUR' },
          itemAffiliateWebUrl: `https://www.ebay.de/itm/100000000006?campid=${CAMPAIGN_ID}`
        },
        // Case G: Product type conflict (spark plug expected, carburetor in title) -> REJECTED
        'v1|100000000007|0': {
          itemId: 'v1|100000000007|0',
          title: 'Vergaser Carburetor Stihl 0000 400 7000',
          mpn: '00004007000',
          shippingOptions: [{ shipToLocations: [{ country: 'NL' }] }],
          price: { value: '29.00', currency: 'EUR' },
          itemAffiliateWebUrl: `https://www.ebay.de/itm/100000000007?campid=${CAMPAIGN_ID}`
        }
      },
      searchResponses: {
        '1125 640 2004': {
          itemSummaries: [{
            itemId: 'v1|100000000006|0',
            title: 'Original STIHL Kettingwiel 1125 640 2004',
            mpn: '1125 640 2004',
            itemAffiliateWebUrl: `https://www.ebay.de/itm/100000000006?campid=${CAMPAIGN_ID}`
          }]
        }
      }
    });

    const apiClient = new EbayBrowseApiClient({ fetchFn, sleepFn: async () => {}, epnCampaignId: CAMPAIGN_ID });
    const runner = new EbayLiveRecoveryRunner({
      apiClient, storePath, evidencePath, shippingEvidencePath: shippingPath, outDir,
      batchId: 'fixture_b1', batchDelayMs: 0, sleepFn: async () => {}
    });

    const batch = {
      batch_id: 'fixture_b1',
      parts: [
        { part_number: '11231602001', part_name: 'Clutch', candidate_item_ids: [{ item_id: 'v1|999999999001|0', marketplace: 'EBAY_NL' }] },
        { part_number: '00001212301', part_name: 'Stihl Holder Bracket', models: ['MS 261'], candidate_item_ids: [{ item_id: 'v1|100000000001|0', marketplace: 'EBAY_DE' }], independent_evidence: { ghs_source_url: 'https://www.gardenhirespares.co.uk/0000-121-2301.html' } },
        { part_number: '00004304801', part_name: 'Stihl Plug', candidate_item_ids: [{ item_id: 'v1|100000000002|0', marketplace: 'EBAY_NL' }], independent_evidence: { validated_gtins: ['0795711048011'] } },
        { part_number: '00004481250', part_name: 'Lead Retainer', candidate_item_ids: [{ item_id: 'v1|100000000003|0', marketplace: 'EBAY_NL' }] },
        { part_number: '00003500525', part_name: 'Fuel Cap', candidate_item_ids: [{ item_id: 'v1|100000000004|0', marketplace: 'EBAY_DE' }] },
        { part_number: '11211201612', part_name: 'Air Filter', candidate_item_ids: [{ item_id: 'v1|100000000005|0', marketplace: 'EBAY_DE' }] },
        { part_number: '11256402004', part_name: 'Sprocket', candidate_item_ids: [{ item_id: 'v1|100000000006|0', marketplace: 'EBAY_DE' }] },
        { part_number: '00004007000', part_name: 'Spark plug Bosch WSR6F', candidate_item_ids: [{ item_id: 'v1|100000000007|0', marketplace: 'EBAY_DE' }] }
      ]
    };

    const report = await runner.run(batch);
    assert.strictEqual(report.complete, true);
    assert.strictEqual(report.metrics.parts_skipped_already_active, 1);
    assert.strictEqual(report.metrics.new_active_offers, 3);
    assert.strictEqual(report.metrics.new_active_parts, 3);
    assert.strictEqual(report.metrics.new_active_de, 2);
    assert.strictEqual(report.metrics.new_active_nl, 1);
    assert.strictEqual(report.metrics.needs_evidence_parts, 2);
    assert.strictEqual(report.metrics.rejected_parts, 2);
    assert.strictEqual(counts.getItemIds.includes('v1|999999999001|0'), false, 'Pre-existing ACTIVE part must not trigger getItem');

    const storeAfter = loadEbayOfferStore(storePath);
    assert.strictEqual(storeAfter.offers.filter(o => o.status === 'ACTIVE').length, 4);
    assert.ok(storeAfter.offers.some(o => o.part_number === '11231602001' && o.item_id === 'v1|999999999001|0'));

    const resolver = new AffiliateOfferResolver({ ebayStorePath: storePath });
    assert.ok(resolver.resolveOffers({ partNumber: '00001212301', partName: '' }).some(o => o.provider === 'ebay'));
    assert.ok(resolver.resolveOffers({ partNumber: '00004304801', partName: '' }).some(o => o.provider === 'ebay'));
    assert.strictEqual(resolver.resolveOffers({ partNumber: '11211201612', partName: '' }).some(o => o.provider === 'ebay'), false);

    // Double execution on the exact same batch -> 0 new activations, 0 extra getItem calls
    const getItemBeforeSecond = counts.getItem;
    const secondRunner = new EbayLiveRecoveryRunner({
      apiClient, storePath, evidencePath, shippingEvidencePath: shippingPath, outDir,
      batchId: 'fixture_b1', batchDelayMs: 0, sleepFn: async () => {}
    });
    const secondReport = await secondRunner.run(batch);
    assert.strictEqual(secondReport.complete, true);
    assert.strictEqual(secondReport.metrics.parts_processed_this_run, 0);
    assert.strictEqual(counts.getItem, getItemBeforeSecond, 'Second run must execute zero duplicate API calls');
    assert.strictEqual(loadEbayOfferStore(storePath).offers.filter(o => o.status === 'ACTIVE').length, 4);
  });
});

test('Phase 108C — 2. Pre-batch exhausted quota stops before Browse calls; mid-batch HTTP 429 checkpoints & resumes ONLY remaining parts', async () => {
  await withTempWorkspace(async tmpDir => {
    const storePath = path.join(tmpDir, 'ebay_offers.json');
    const evidencePath = path.join(tmpDir, 'ebay_evidence_registry.json');
    const shippingPath = path.join(tmpDir, 'ebay_shipping_evidence.json');
    const outDir = path.join(tmpDir, 'out');

    // A) Pre-batch quota = 0 -> stops without calling getItem
    const exhaustedFixture = createFixtureFetch({ rateRemaining: 0 });
    const exhaustedClient = new EbayBrowseApiClient({ fetchFn: exhaustedFixture.fetchFn, sleepFn: async () => {}, epnCampaignId: CAMPAIGN_ID });
    const blockedRunner = new EbayLiveRecoveryRunner({
      apiClient: exhaustedClient, storePath, evidencePath, shippingEvidencePath: shippingPath, outDir,
      batchId: 'quota_stop', batchDelayMs: 0, sleepFn: async () => {}
    });
    const batch = {
      batch_id: 'resume_batch',
      parts: [
        { part_number: '00001212301', part_name: 'Holder', candidate_item_ids: [{ item_id: 'v1|200000000001|0', marketplace: 'EBAY_DE' }] },
        { part_number: '00004304801', part_name: 'Plug', candidate_item_ids: [{ item_id: 'v1|200000000002|0', marketplace: 'EBAY_NL' }] },
        { part_number: '11256402004', part_name: 'Sprocket', candidate_item_ids: [{ item_id: 'v1|200000000003|0', marketplace: 'EBAY_DE' }] }
      ]
    };
    const qReport = await blockedRunner.run(batch);
    assert.strictEqual(qReport.stopped, 'EBAY_QUOTA_EXHAUSTED');
    assert.strictEqual(qReport.exit_code, 3);
    assert.strictEqual(exhaustedFixture.counts.getItem, 0, 'Must never spend Browse quota when remaining=0');

    // B) Mid-batch HTTP 429 on 2nd getItem call -> 1st part saved ACTIVE, 2nd & 3rd stay open
    const items = {
      'v1|200000000001|0': {
        itemId: 'v1|200000000001|0',
        title: 'STIHL 0000 121 2301',
        mpn: '00001212301',
        shippingOptions: [{ shipToLocations: [{ country: 'NL' }] }],
        itemAffiliateWebUrl: `https://www.ebay.de/itm/200000000001?campid=${CAMPAIGN_ID}`
      },
      'v1|200000000002|0': {
        itemId: 'v1|200000000002|0',
        title: 'STIHL 0000 430 4801',
        mpn: '00004304801',
        shippingOptions: [{ shipToLocations: [{ country: 'NL' }] }],
        itemAffiliateWebUrl: `https://www.ebay.nl/itm/200000000002?campid=${CAMPAIGN_ID}`
      },
      'v1|200000000003|0': {
        itemId: 'v1|200000000003|0',
        title: 'STIHL 1125 640 2004',
        mpn: '11256402004',
        shippingOptions: [{ shipToLocations: [{ country: 'NL' }] }],
        itemAffiliateWebUrl: `https://www.ebay.de/itm/200000000003?campid=${CAMPAIGN_ID}`
      }
    };

    const run1Fx = createFixtureFetch({ rateRemaining: 10, items, failOnGetItemAtCall: 2 });
    const run1Client = new EbayBrowseApiClient({ fetchFn: run1Fx.fetchFn, sleepFn: async () => {}, epnCampaignId: CAMPAIGN_ID });
    const run1 = new EbayLiveRecoveryRunner({
      apiClient: run1Client, storePath, evidencePath, shippingEvidencePath: shippingPath, outDir,
      batchId: 'resume_batch', batchDelayMs: 0, sleepFn: async () => {}
    });
    const res1 = await run1.run(batch);
    assert.strictEqual(res1.stopped, 'EBAY_RATE_LIMITED');
    assert.strictEqual(res1.rate_limited, true);
    assert.strictEqual(res1.complete, false);
    assert.strictEqual(res1.metrics.new_active_offers, 1);
    assert.strictEqual(res1.metrics.remaining_parts, 2);
    assert.strictEqual(loadEbayOfferStore(storePath).offers.filter(o => o.status === 'ACTIVE').length, 1);

    // C) Resume after quota reset -> processes ONLY parts 2 and 3 (never re-queries v1|200000000001|0)
    const run2Fx = createFixtureFetch({ rateRemaining: 4998, items });
    const run2Client = new EbayBrowseApiClient({ fetchFn: run2Fx.fetchFn, sleepFn: async () => {}, epnCampaignId: CAMPAIGN_ID });
    const run2 = new EbayLiveRecoveryRunner({
      apiClient: run2Client, storePath, evidencePath, shippingEvidencePath: shippingPath, outDir,
      batchId: 'resume_batch', batchDelayMs: 0, sleepFn: async () => {}
    });
    const res2 = await run2.run(batch);
    assert.strictEqual(res2.complete, true);
    assert.strictEqual(res2.stopped, null);
    assert.deepStrictEqual(run2Fx.counts.getItemIds, ['v1|200000000002|0', 'v1|200000000003|0']);
    assert.strictEqual(res2.metrics.new_active_offers, 3);
    assert.strictEqual(loadEbayOfferStore(storePath).offers.filter(o => o.status === 'ACTIVE').length, 3);
  });
});

test('Phase 108C — 3. CLI `--mode live_ebay` fails closed locally without credentials and loads all 146 batch candidates cleanly', () => {
  const meta = loadLightweightEnrichmentMap({
    enrichmentPath: path.join(ROOT, 'output/phase108/enriched_ebay_146_candidates.json'),
    catalogPath: path.join(ROOT, 'data/parts_catalog.json')
  });
  const batch146 = JSON.parse(fs.readFileSync(path.join(ROOT, 'output/phase108/batches/ebay_ne_146_render.json'), 'utf8'));
  assert.strictEqual(batch146.parts.length, 146);
  assert.strictEqual(meta.enrichmentByPart.size, 146);

  // Verify fail-closed CLI behavior when EBAY_CLIENT_ID / SECRET / CAMPAIGN are stripped
  const cleanEnv = { ...process.env };
  delete cleanEnv.EBAY_CLIENT_ID;
  delete cleanEnv.EBAY_CLIENT_SECRET;
  delete cleanEnv.EBAY_EPN_CAMPAIGN_ID;
  let exitStatus = 0;
  let stderr = '';
  try {
    execFileSync(process.execPath, [
      'scripts/phase108_ebay_recovery_run.mjs',
      '--mode', 'live_ebay',
      '--input', 'output/phase108/batches/ebay_ne_146_render.json'
    ], { cwd: ROOT, env: cleanEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    exitStatus = err.status;
    stderr = err.stderr || '';
  }
  assert.strictEqual(exitStatus, 2);
  const jsonMatch = stderr.match(/\{[\s\S]*\}/);
  assert.ok(jsonMatch, `Expected JSON error output on stderr, got: ${stderr}`);
  const parsed = JSON.parse(jsonMatch[0]);
  assert.strictEqual(parsed.status, 'BLOCKED_NO_LOCAL_CREDENTIALS');
  assert.strictEqual(parsed.browse_calls, 0);
});
