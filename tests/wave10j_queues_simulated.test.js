/**
 * Wave 10J — simulated end-to-end regression for all five dynamic commercial
 * search queues.
 *
 * Runs the real CLI (`scripts/dual_market_affiliate_expansion.mjs --live`) in
 * a child process against a local mock eBay API. No live eBay request is made:
 * OAuth, rate-limit, Browse search and getItem all point at 127.0.0.1 through
 * the endpoint overrides. Every queue must actually execute its production
 * code path and persist search history, coverage and queue state.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { COMMERCIAL_QUEUE_NAMES } from '../src/affiliate/CommercialSearchQueues.js';
import { evaluateMarketShipping } from '../src/affiliate/MarketContext.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');

const CAMPAIGN = '5339245312';
const NOW = new Date().toISOString();

function affiliateUrl(site, numericId) {
  const rotation = site === 'de' ? '707-53477-19255-0' : '1346-53482-19255-0';
  return `https://www.ebay.${site}/itm/${numericId}?mkevt=1&mkcid=1&mkrid=${rotation}&campid=${CAMPAIGN}&customid=&toolid=10049`;
}

function nlOffer(partNumber, numericId) {
  const url = affiliateUrl('nl', numericId);
  return {
    status: 'ACTIVE',
    decision: 'ACCEPT',
    match_type: 'EXACT_MPN',
    part_number: partNumber,
    marketplace: 'EBAY_NL',
    marketplace_id: 'EBAY_NL',
    item_id: `v1|${numericId}|0`,
    title: `STIHL ${partNumber}`,
    affiliate_url: url,
    price: 19.9,
    currency: 'EUR',
    ships_to_nl: true,
    shipping_status: 'SHIPS_TO_NL_CONFIRMED',
    shipping_evidence: { source: 'TEST_FIXTURE', confirmed: true, confirmed_at: NOW },
    last_shipping_verified_nl: NOW,
    shipping_cost_nl: 4.95,
    checked_at: NOW
  };
}

function deOffer(partNumber, numericId) {
  const url = affiliateUrl('de', numericId);
  return {
    status: 'ACTIVE',
    decision: 'ACCEPT',
    match_type: 'EXACT_MPN',
    part_number: partNumber,
    marketplace: 'EBAY_DE',
    marketplace_id: 'EBAY_DE',
    item_id: `v1|${numericId}|0`,
    title: `STIHL ${partNumber}`,
    affiliate_url: url,
    affiliate_url_de: url,
    price: 19.9,
    currency: 'EUR',
    ships_to_nl: false,
    shipping_status: 'SHIPPING_UNKNOWN',
    shipping_evidence: null,
    ships_to_de: true,
    shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
    shipping_evidence_de: {
      source: 'BROWSE_DELIVERY_COUNTRY_FILTER',
      delivery_country: 'DE',
      filter: 'deliveryCountry:DE',
      marketplace: 'EBAY_DE',
      api_status: 200,
      confirmed: true,
      confirmed_at: NOW,
      item_count: 1,
      query: partNumber,
      end_user_context: 'affiliateCampaignId=5339245312,contextualLocation=country%3DDE',
      item_id: `v1|${numericId}|0`
    },
    last_shipping_verified_de: NOW,
    shipping_cost_de: 4.95,
    checked_at: NOW
  };
}

function startMockEbay({ candidateItemId, itemHandler, onRequest } = {}) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const record = { method: req.method, pathname: url.pathname, query: Object.fromEntries(url.searchParams.entries()) };
    requests.push(record);
    if (typeof onRequest === 'function') onRequest(record, req, res, server);
    const send = (status, body) => {
      if (res.writableEnded) return;
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === '/oauth') return send(200, { access_token: 'mock-token', expires_in: 7200, token_type: 'Application Access Token' });
    if (url.pathname === '/rate_limit') {
      return send(200, {
        rateLimits: [{
          apiName: 'Browse API',
          resources: [
            { name: 'buy.browse', rates: [{ count: 0, limit: 5000, remaining: 4900, reset: new Date(Date.now() + 86400000).toISOString(), timeWindow: 86400 }] },
            { name: 'buy.browse.item.bulk', rates: [{ count: 0, limit: 5000, remaining: 4900, reset: new Date(Date.now() + 86400000).toISOString(), timeWindow: 86400 }] }
          ]
        }]
      });
    }
    if (url.pathname === '/buyable-parts.json') {
      return send(200, {
        generatedAt: new Date().toISOString(),
        unique_parts_count: 1,
        buyable_part_numbers: ['99999999999'],
        delivery_markets_by_part: { '99999999999': ['nl', 'de'] },
        active_offers_total: 1,
        ebay_active_offers_count: 1,
        amazon_active_offers_count: 0
      });
    }
    if (url.pathname === '/browse') return send(200, { itemSummaries: [], total: 0 });
    if (url.pathname.startsWith('/item/')) {
      const id = decodeURIComponent(url.pathname.slice('/item/'.length));
      if (typeof itemHandler === 'function' && itemHandler({ id, send, req, res }) === true) return;
      if (id !== candidateItemId) return send(404, { errors: [{ message: 'not found' }] });
      return send(200, {
        itemId: id,
        title: 'STIHL Testteil 0000 000 0000',
        mpn: '00000000000',
        brand: 'STIHL',
        price: { value: '19.90', currency: 'EUR' },
        condition: 'Neu',
        quantity: 1,
        seller: { username: 'mock-seller', feedbackPercentage: '99.5' },
        itemAffiliateWebUrl: affiliateUrl('de', '777777777777'),
        shippingOptions: [{
          shippingCost: { value: '4.95', currency: 'EUR' },
          shippingDestination: { countryCode: 'DE' },
          shippingDestinationRegions: ['DE']
        }]
      });
    }
    return send(404, { errors: [{ message: 'unknown mock route' }] });
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, port, requests, base: `http://127.0.0.1:${port}` });
    });
  });
}

function runExpansion(env, extraArgs = [], budget = 25, onSpawn = null) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      path.join(root, 'scripts/dual_market_affiliate_expansion.mjs'),
      '--live', '--auto-budget', `--budget=${budget}`,
      '--max-sellers=0', '--max-parts=0', '--max-seller-pages=0',
      '--max-de-gap-parts=0', '--max-enrichments=0',
      ...extraArgs
    ], { cwd: root, env: { ...process.env, NODE_ENV: 'test', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    if (typeof onSpawn === 'function') onSpawn(child);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
}

test('Wave 10J — all five commercial queues run through simulated eBay API without live calls', async () => {
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'data/parts_catalog.json'), 'utf8'));
  const catalogParts = catalog.parts
    .map(p => String(p.part_number || '').replace(/[^0-9A-Za-z]/g, ''))
    .filter(pn => /^\d{11}$/.test(pn));
  assert.ok(catalogParts.length >= 5, 'catalog must contain at least five valid part numbers');
  const [pnNl, pnDe, pnBoth, pnNone] = catalogParts.slice(0, 4);
  // The candidate must not already be covered by the production snapshot or
  // the repository Amazon registry, otherwise CANDIDATE_MISSING_EVIDENCE skips it.
  const amazonDoc = JSON.parse(fs.readFileSync(path.join(root, 'data/affiliate/verified_amazon_registry.json'), 'utf8'));
  const amazonParts = new Set((amazonDoc.offers || [])
    .filter(o => o && o.status === 'ACTIVE')
    .map(o => String(o.part_number || '').replace(/[^0-9A-Za-z]/g, ''))
    .filter(Boolean));
  const seededPartSet = new Set([pnNl, pnDe, pnBoth, pnNone]);
  const pnCandidate = [...catalogParts].reverse().find(pn => !seededPartSet.has(pn) && !amazonParts.has(pn) && pn !== '99999999999');
  assert.ok(pnCandidate, 'a catalog part without Amazon or production coverage is required for the candidate queue');
  const candidateItemId = 'v1|777777777777|0';

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wave10j-queues-'));
  const storePath = path.join(tmp, 'ebay_offers.json');
  const ledgerPath = path.join(tmp, 'needs_evidence.json');
  const outDir = path.join(tmp, 'out');
  fs.mkdirSync(outDir, { recursive: true });

  const seededOffers = [
    nlOffer(pnNl, '111111111111'),
    deOffer(pnDe, '222222222222'),
    nlOffer(pnBoth, '333333333333'),
    deOffer(pnBoth, '444444444444')
  ];
  assert.equal(evaluateMarketShipping(seededOffers[0], 'NL').confirmed, true, 'fixture NL offer must have NL proof');
  assert.equal(evaluateMarketShipping(seededOffers[0], 'DE').confirmed, false, 'fixture NL offer must lack DE proof');
  assert.equal(evaluateMarketShipping(seededOffers[1], 'DE').confirmed, true, 'fixture DE offer must have DE proof');
  assert.equal(evaluateMarketShipping(seededOffers[1], 'NL').confirmed, false, 'fixture DE offer must lack NL proof');
  fs.writeFileSync(storePath, JSON.stringify({ updated_at: NOW, offers: seededOffers }, null, 2));
  fs.writeFileSync(ledgerPath, JSON.stringify({
    items: {
      'candidate-1': {
        key: 'candidate-1',
        part_number: pnCandidate,
        marketplace: 'EBAY_DE',
        listing_id: candidateItemId,
        blocking_reason: 'MISSING_SHIPPING_EVIDENCE',
        reason_codes: ['NO_DE_PROOF'],
        recovery: { status: 'OPEN' },
        raw_item: {
          item_id: candidateItemId,
          title: 'STIHL Testteil',
          price: { value: '19.90', currency: 'EUR' },
          shipping_options: [{ shippingCost: { value: '4.95', currency: 'EUR' }, shippingDestinationRegions: ['DE'] }],
          affiliate_url: affiliateUrl('de', '777777777777')
        }
      }
    }
  }, null, 2));

  const mock = await startMockEbay({ candidateItemId });
  try {
    const result = await runExpansion({
      EBAY_ENABLED: 'true',
      EBAY_CLIENT_ID: 'mock-client',
      EBAY_CLIENT_SECRET: 'mock-secret',
      EBAY_EPN_CAMPAIGN_ID: CAMPAIGN,
      EBAY_OFFER_STORE_PATH: storePath,
      NEEDS_EVIDENCE_LEDGER_PATH: ledgerPath,
      DUAL_MARKET_OUTPUT_DIR: outDir,
      PRODUCTION_BUYABLE_URL: `${mock.base}/buyable-parts.json`,
      EBAY_OAUTH_TOKEN_ENDPOINT: `${mock.base}/oauth`,
      EBAY_BROWSE_API_ENDPOINT: `${mock.base}/browse`,
      EBAY_ITEM_ENDPOINT: `${mock.base}/item`,
      EBAY_RATE_LIMIT_ENDPOINT: `${mock.base}/rate_limit`
    });
    assert.equal(result.code, 0, `expansion exited ${result.code}: ${result.stderr.slice(-1500)}`);

    const reportPath = path.join(outDir, 'DUAL_MARKET_REPORT.json');
    assert.ok(fs.existsSync(reportPath), 'report must be written');
    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    const coverage = JSON.parse(fs.readFileSync(path.join(outDir, 'coverage.json'), 'utf8'));
    const queues = JSON.parse(fs.readFileSync(path.join(outDir, 'COMMERCIAL_SEARCH_QUEUES.json'), 'utf8'));

    // Every queue must have been populated with its expected fixture and executed.
    assert.ok(queues.queue_totals.NO_DE_LINK >= 1, 'NO_DE_LINK queue must contain the NL-only part');
    assert.ok(queues.queue_totals.NO_NL_LINK >= 1, 'NO_NL_LINK queue must contain the DE-only part');
    assert.ok(queues.queue_totals.EXTRA_OFFER >= 1, 'EXTRA_OFFER queue must contain the dual-market part');
    assert.ok(queues.queue_totals.NO_BUY_LINK >= 1, 'NO_BUY_LINK queue must contain catalog parts');
    assert.ok(queues.queue_totals.CANDIDATE_MISSING_EVIDENCE >= 1, 'candidate queue must contain the open candidate');

    const metrics = report.execution.commercial_search_queue_metrics;
    for (const queueName of COMMERCIAL_QUEUE_NAMES) {
      assert.ok(metrics[queueName], `${queueName} metrics must exist`);
      assert.ok(metrics[queueName].calls >= 1, `${queueName} must make at least one simulated API call`);
      assert.ok(Object.keys(coverage.search_history?.[queueName] || {}).length >= 1, `${queueName} must persist search history`);
    }

    // The actual request paths were exercised against the local mock only.
    const browseRequests = mock.requests.filter(r => r.pathname === '/browse');
    const itemRequests = mock.requests.filter(r => r.pathname.startsWith('/item/'));
    assert.ok(browseRequests.length >= 4, 'Browse search endpoint must be called for search queues');
    assert.ok(itemRequests.length >= 1, 'getItem endpoint must be called for the candidate queue');
    assert.ok(browseRequests.some(r => r.query.filter === 'deliveryCountry:DE'), 'DE delivery filter must be sent');
    assert.ok(browseRequests.some(r => r.query.filter === 'deliveryCountry:NL'), 'NL delivery filter must be sent');
    assert.ok(mock.requests.some(r => r.pathname === '/rate_limit'), 'quota endpoint must be called');
    assert.ok(mock.requests.some(r => r.pathname === '/oauth'), 'OAuth endpoint must be called');
    assert.deepEqual(
      [...new Set(mock.requests.map(r => r.pathname))].sort(),
      ['/browse', '/buyable-parts.json', '/item/v1%7C777777777777%7C0', '/oauth', '/rate_limit'].sort(),
      'only local mock endpoints may be contacted'
    );

    // Simulated API responses must never consume real quota; report matches calls.
    assert.ok(report.execution.api_calls >= 5, 'report must count the simulated API calls');
    assert.equal(report.execution.rate_limited, false);

    // Existing offers survive the run; no accidental discard on empty results.
    const storeAfter = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    const keysAfter = new Set(storeAfter.offers.map(o => `${o.part_number}|${o.marketplace}|${o.item_id}`));
    for (const offer of seededOffers) {
      assert.ok(keysAfter.has(`${offer.part_number}|${offer.marketplace}|${offer.item_id}`), 'seeded ACTIVE offer must be preserved');
    }

    // Queue coverage artifacts must exist after the run.
    assert.ok(coverage.covered_de_parts && typeof coverage.covered_de_parts === 'object');
    assert.ok(coverage.covered_nl_parts && typeof coverage.covered_nl_parts === 'object');
    assert.ok(coverage.covered_extra_parts && typeof coverage.covered_extra_parts === 'object');
  } finally {
    try { if (childRef) childRef.kill('SIGKILL'); } catch { /* already gone */ }
    await new Promise(resolve => mock.server.close(resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Wave 10J — a crash after finding an offer keeps the offer, evidence and checkpoint on disk', async () => {
  const pnA = '11061201610';
  const pnB = '11141201605';
  const idA = 'v1|900000000010|0';
  const idB = 'v1|900000000011|0';
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wave10j-crash-'));
  const storePath = path.join(tmp, 'ebay_offers.json');
  const ledgerPath = path.join(tmp, 'needs_evidence.json');
  const outDir = path.join(tmp, 'out');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(storePath, JSON.stringify({ updated_at: NOW, offers: [] }, null, 2));

  const dePriorEvidence = (itemId, pn) => ({
    browse_delivery: {
      source: 'BROWSE_DELIVERY_COUNTRY_FILTER',
      delivery_country: 'DE',
      filter: 'deliveryCountry:DE',
      marketplace: 'EBAY_DE',
      api_status: 200,
      confirmed: true,
      confirmed_at: NOW,
      item_count: 1,
      query: pn,
      end_user_context: 'affiliateCampaignId=5339245312,contextualLocation=country%3DDE',
      item_id: itemId
    }
  });
  const candidate = (key, pn, itemId, numericId) => ({
    key,
    part_number: pn,
    marketplace: 'EBAY_DE',
    listing_id: itemId,
    blocking_reason: 'MISSING_SHIPPING_EVIDENCE',
    reason_codes: ['NO_DE_PROOF'],
    recovery: { status: 'OPEN' },
    raw_item: {
      item_id: itemId,
      title: `STIHL ${pn.slice(0, 4)} ${pn.slice(4, 7)} ${pn.slice(7)} luchtfilter`,
      mpn: `${pn.slice(0, 4)} ${pn.slice(4, 7)} ${pn.slice(7)}`,
      brand: 'STIHL',
      price: { value: '19.90', currency: 'EUR' },
      shipping_options: [{ shippingCost: { value: '4.95', currency: 'EUR' }, shipToLocations: ['DE'] }],
      affiliate_url: affiliateUrl('de', numericId),
      shipping_evidence: dePriorEvidence(itemId, pn)
    }
  });
  fs.writeFileSync(ledgerPath, JSON.stringify({
    items: {
      'crash-candidate-a': candidate('crash-candidate-a', pnA, idA, '910000000010'),
      'crash-candidate-b': candidate('crash-candidate-b', pnB, idB, '910000000011')
    }
  }, null, 2));

  let itemRequestsSeen = 0;
  let childRef = null;
  const itemsById = new Map([
    [idA, { pn: pnA, numericId: '910000000010' }],
    [idB, { pn: pnB, numericId: '910000000011' }]
  ]);
  const mock = await startMockEbay({
    itemHandler: ({ id, send }) => {
      itemRequestsSeen += 1;
      if (itemRequestsSeen === 2) {
        // Crash while the second evidence lookup is in flight. The first
        // accepted offer is not yet flushed by a phase boundary, so only the
        // SIGTERM checkpoint can persist it.
        setTimeout(() => { if (childRef) childRef.kill('SIGTERM'); }, 50);
        return true;
      }
      const meta = itemsById.get(id);
      if (!meta) return false;
      const { pn, numericId } = meta;
      send(200, {
        itemId: id,
        title: `STIHL ${pn.slice(0, 4)} ${pn.slice(4, 7)} ${pn.slice(7)} luchtfilter`,
        mpn: `${pn.slice(0, 4)} ${pn.slice(4, 7)} ${pn.slice(7)}`,
        brand: 'STIHL',
        price: { value: '19.90', currency: 'EUR' },
        condition: 'NEW',
        quantity: 1,
        seller: { username: 'mock-seller', feedbackPercentage: '99.5' },
        itemAffiliateWebUrl: affiliateUrl('de', numericId),
        shippingOptions: [{
          shippingCost: { value: '4.95', currency: 'EUR' },
          shippingDestinationRegions: ['DE']
        }]
      });
      return true;
    }
  });

  try {
    const runPromise = runExpansion({
      EBAY_ENABLED: 'true',
      EBAY_CLIENT_ID: 'mock-client',
      EBAY_CLIENT_SECRET: 'mock-secret',
      EBAY_EPN_CAMPAIGN_ID: CAMPAIGN,
      EBAY_OFFER_STORE_PATH: storePath,
      NEEDS_EVIDENCE_LEDGER_PATH: ledgerPath,
      DUAL_MARKET_OUTPUT_DIR: outDir,
      PRODUCTION_BUYABLE_URL: `${mock.base}/buyable-parts.json`,
      EBAY_OAUTH_TOKEN_ENDPOINT: `${mock.base}/oauth`,
      EBAY_BROWSE_API_ENDPOINT: `${mock.base}/browse`,
      EBAY_ITEM_ENDPOINT: `${mock.base}/item`,
      EBAY_RATE_LIMIT_ENDPOINT: `${mock.base}/rate_limit`
    }, [], 40, child => { childRef = child; });
    const result = await runPromise;
    assert.equal(itemRequestsSeen, 2, 'the second candidate getItem must be in flight when the crash happens');
    assert.ok(result.code !== 0, `crashed child must exit non-zero (got ${result.code})`);
    assert.ok(!fs.existsSync(path.join(outDir, 'DUAL_MARKET_REPORT.json')), 'a crashed run must not write a completed report');

    const storeAfter = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    const saved = storeAfter.offers.filter(o => o.status === 'ACTIVE' && o.marketplace === 'EBAY_DE' && [pnA, pnB].includes(o.part_number));
    assert.equal(saved.length, 1, 'the offer found before the crash must survive on disk');
    assert.ok(saved[0].shipping_evidence_de?.confirmed === true || saved[0].ships_to_de === true, 'German evidence must survive with the offer');
    assert.ok(saved[0].item_id === idA || saved[0].item_id === idB);

    const coverageAfter = JSON.parse(fs.readFileSync(path.join(outDir, 'coverage.json'), 'utf8'));
    assert.ok(coverageAfter.updated_at, 'coverage checkpoint must be valid JSON');
    const queuesAfter = JSON.parse(fs.readFileSync(path.join(outDir, 'COMMERCIAL_SEARCH_QUEUES.json'), 'utf8'));
    assert.ok(queuesAfter.schema_version, 'queue checkpoint must be valid JSON');
  } finally {
    try { if (childRef) childRef.kill('SIGKILL'); } catch { /* already gone */ }
    await new Promise(resolve => mock.server.close(resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
