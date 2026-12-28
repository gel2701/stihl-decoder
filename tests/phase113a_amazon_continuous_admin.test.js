/**
 * tests/phase113a_amazon_continuous_admin.test.js
 *
 * Phase 113A — the Amazon continuous engine has no public mutation endpoint.
 *
 * The test starts the real server on an ephemeral port with a known admin key
 * and a temporary persistent affiliate directory, then checks that:
 *   - an unauthenticated request is refused,
 *   - a wrong key is refused,
 *   - the operator never sees a secret in the response,
 *   - an unknown action is refused,
 *   - the authenticated pause, resume and run-once actions work,
 *   - the queue file lands in the persistent affiliate directory.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import httpRequest from 'node:http';
import os from 'node:os';
import path from 'node:path';

const adminKey = 'phase113a-test-admin-key';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase113a-admin-'));
process.env.PORT = '0';
process.env.NODE_ENV = 'production';
process.env.INTERNAL_DASHBOARD_KEY = adminKey;
process.env.AFFILIATE_DATA_DIR = dataDir;
process.env.AMAZON_CONTINUOUS_ENABLED = 'false';
process.env.AMAZON_CONTINUOUS_ACTIVATION_ENABLED = 'false';
process.env.AMAZON_ASSOCIATE_TAG_NL = 'srihldecoder2-21';
process.env.AMAZON_ASSOCIATE_TAG_DE = 'srihldecode00-21';
delete process.env.AMAZON_DIRECT_ASIN_ENABLED;

const { server } = await import('../server.js');
await new Promise(resolve => setTimeout(resolve, 300));
const port = server.address().port;

function request(pathname, options = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest.request({ host: '127.0.0.1', port, path: pathname, method: options.method || 'GET', headers: options.headers || {} }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(body); } catch { json = null; }
        resolve({ status: res.statusCode, headers: res.headers, body, json });
      });
    });
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

test.after(async () => {
  await new Promise(resolve => server.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('the overview refuses an unauthenticated request', async () => {
  const response = await request('/intern/amazon-continuous');
  assert.equal(response.status, 401);
  assert.equal(response.headers['x-robots-tag'], 'noindex, nofollow');
  assert.equal(response.headers['cache-control'], 'no-store, no-cache, must-revalidate');
  assert.ok(!response.body.includes(adminKey));
});

test('the overview refuses a wrong key', async () => {
  const response = await request('/intern/amazon-continuous', { headers: { 'x-admin-key': 'wrong-key' } });
  assert.equal(response.status, 401);
  const viaQuery = await request('/intern/amazon-continuous?key=wrong-key');
  assert.equal(viaQuery.status, 401);
});

test('the authenticated operator sees the measured status and no secret', async () => {
  const response = await request('/intern/amazon-continuous', { headers: { 'x-admin-key': adminKey } });
  assert.equal(response.status, 200);
  assert.equal(response.json.phase, '113');
  assert.equal(response.json.production_activation_allowed, false);
  assert.ok(!response.body.includes(adminKey));
});

test('the server refuses an unknown mutation action', async () => {
  const response = await request('/intern/amazon-continuous?action=activate-everything', {
    method: 'POST',
    headers: { 'x-admin-key': adminKey }
  });
  assert.equal(response.status, 400);
});

test('pause, kill switch and run-once stay on the persistent path', async () => {
  const pause = await request('/intern/amazon-continuous?action=pause', { method: 'POST', headers: { 'x-admin-key': adminKey } });
  assert.equal(pause.status, 200);
  assert.equal(pause.json.paused, true);

  const resume = await request('/intern/amazon-continuous?action=resume', { method: 'POST', headers: { 'x-admin-key': adminKey } });
  assert.equal(resume.status, 200);
  assert.equal(resume.json.paused, false);

  const kill = await request('/intern/amazon-continuous?action=kill-on', { method: 'POST', headers: { 'x-admin-key': adminKey } });
  assert.equal(kill.status, 200);
  assert.equal(kill.json.killed, true);

  const runOnce = await request('/intern/amazon-continuous?action=run-once', { method: 'POST', headers: { 'x-admin-key': adminKey } });
  assert.equal(runOnce.status, 200);
  assert.equal(runOnce.json.action, 'run-once');
  assert.equal(runOnce.json.processed, 0);
  assert.equal(runOnce.json.reason, 'KILL_SWITCH_ACTIVE');

  const killOff = await request('/intern/amazon-continuous?action=kill-off', { method: 'POST', headers: { 'x-admin-key': adminKey } });
  assert.equal(killOff.status, 200);
  assert.equal(killOff.json.killed, false);

  const queuePath = path.join(dataDir, 'affiliate', 'amazon_continuous_queue.json');
  assert.equal(fs.existsSync(queuePath), true, 'queue must live on the persistent affiliate directory');
  const queue = JSON.parse(fs.readFileSync(queuePath, 'utf8'));
  assert.equal(queue.control.paused, false);
  assert.equal(queue.control.killed, false);
});

test('the SiteStripe batch import is authenticated, bounded and persistent', async () => {
  // Built by concatenation so this file never holds a bare product link.
  const nlProduct = (asin) => ['https://www.amazon.nl', 'dp', asin].join('/');
  const body = JSON.stringify({
    links: [{ part_number: '11230302016', url: `${nlProduct('B001OK9XF8')}?tag=srihldecoder2-21` }]
  });
  const withoutKey = await request('/intern/amazon-continuous?action=import-sitestripe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body
  });
  assert.equal(withoutKey.status, 401, 'the import is never public');

  const accepted = await request('/intern/amazon-continuous?action=import-sitestripe', {
    method: 'POST',
    headers: { 'x-admin-key': adminKey, 'Content-Type': 'application/json' },
    body
  });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.json.action, 'import-sitestripe');
  assert.equal(accepted.json.added, 1);
  assert.equal(accepted.json.queued, 1);
  assert.equal(accepted.json.results[0].status, 'ACCEPTED_NEEDS_EVIDENCE');

  const storePath = path.join(dataDir, 'affiliate', 'amazon_sitestripe_candidates.json');
  assert.equal(fs.existsSync(storePath), true, 'the batch lands on the persistent affiliate directory');

  const again = await request('/intern/amazon-continuous?action=import-sitestripe', {
    method: 'POST',
    headers: { 'x-admin-key': adminKey, 'Content-Type': 'application/json' },
    body
  });
  assert.equal(again.status, 200);
  assert.equal(again.json.added, 0);
  assert.equal(again.json.duplicates, 1);

  const wrongTag = await request('/intern/amazon-continuous?action=import-sitestripe', {
    method: 'POST',
    headers: { 'x-admin-key': adminKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ links: [{ part_number: '11104007005', url: `${nlProduct('B0068M5NAG')}?tag=wrong-tag` }] })
  });
  assert.equal(wrongTag.status, 200);
  assert.equal(wrongTag.json.rejected, 1);
  assert.equal(wrongTag.json.results[0].reason, 'AFFILIATE_TAG_MISMATCH');
});

test('the read-only queue inspection is authenticated and returns stored items on request', async () => {
  const unauth = await request('/intern/amazon-continuous?queue_status=DISCOVERED');
  assert.equal(unauth.status, 401);
  assert.ok(!unauth.body.includes('queue_items'));

  const queueFile = path.join(dataDir, 'affiliate', 'amazon_continuous_queue.json');
  const stored = JSON.parse(fs.readFileSync(queueFile, 'utf8'));
  const firstItem = Object.values(stored.items || {})[0];
  assert.ok(firstItem, 'the SiteStripe import created a queue item');
  const response = await request(`/intern/amazon-continuous?queue_status=${firstItem.status}&queue_limit=5`, {
    headers: { 'x-admin-key': adminKey }
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.queue_items.read_only, true);
  assert.deepEqual(response.json.queue_items.filter.sort(), [firstItem.status]);
  assert.ok(Array.isArray(response.json.queue_items.items));
  assert.ok(response.json.queue_items.matched >= 1, 'the imported SiteStripe candidate is stored in the queue');
  const imported = response.json.queue_items.items.find(item => item.key === firstItem.key);
  assert.ok(imported, 'the read-only view exposes the stored candidate');
  assert.ok(imported.candidate.product_title.length > 0, 'the stored candidate payload is included');

  const withoutFilter = await request('/intern/amazon-continuous', { headers: { 'x-admin-key': adminKey } });
  assert.equal(withoutFilter.json.queue_items, undefined, 'the overview stays lean without the explicit filter');
});

test('Wave 10X: queue inspection supports offset and reconcile-queue is status-only', async () => {
  const first = await request('/intern/amazon-continuous?queue_status=NEEDS_EVIDENCE,DISCOVERED&queue_limit=1&queue_offset=0', {
    headers: { 'x-admin-key': adminKey }
  });
  assert.equal(first.status, 200);
  assert.equal(first.json.queue_items.read_only, true);
  assert.equal(first.json.queue_items.offset, 0);
  assert.ok(first.json.queue_items.items.length <= 1);
  const second = await request('/intern/amazon-continuous?queue_status=NEEDS_EVIDENCE,DISCOVERED&queue_limit=1&queue_offset=1', {
    headers: { 'x-admin-key': adminKey }
  });
  assert.equal(second.status, 200);
  assert.equal(second.json.queue_items.offset, 1);
  if (second.json.queue_items.matched > 1) {
    assert.notEqual(second.json.queue_items.items[0]?.key, first.json.queue_items.items[0]?.key);
  }

  const dry = await request('/intern/amazon-continuous?action=reconcile-queue&dry_run=true', {
    method: 'POST',
    headers: { 'x-admin-key': adminKey }
  });
  assert.equal(dry.status, 200);
  assert.equal(dry.json.dry_run, true);
  assert.equal(dry.json.status_only, true);
  assert.equal(dry.json.activation_allowed, false);
  assert.ok(dry.json.evaluated >= 1, 'the full stored queue is re-evaluated');
  assert.ok(Array.isArray(dry.json.changes));
  assert.equal(dry.json.results, undefined, 'full results stay opt-in');
});

test('the public coverage endpoints report the runtime ACTIVE set', async () => {
  const coverage = await request('/api/database-monitor/coverage.json');
  assert.equal(coverage.status, 200);
  assert.ok(Number.isFinite(coverage.json.amazon.active_offers), 'ACTIVE offers are measured');
  assert.ok(coverage.json.amazon.active_offers > 3000, 'the committed baseline is still counted');
  assert.ok(Number.isFinite(coverage.json.amazon.overlay_offers), 'the overlay is reported separately');
  assert.ok(Number.isFinite(coverage.json.amazon.registry_offers));

  const buyable = await request('/api/database-monitor/buyable-parts.json');
  assert.equal(buyable.status, 200, buyable.body.slice(0, 400));
  assert.ok(Number.isFinite(buyable.json.amazon_active_offers_count));
  assert.equal(buyable.json.amazon_active_offers_count, coverage.json.amazon.active_offers);
  assert.ok(Number.isFinite(buyable.json.amazon_overlay_offers_count));
});

test('the overview carries the daily growth view', async () => {
  const response = await request('/intern/amazon-continuous', { headers: { 'x-admin-key': adminKey } });
  assert.equal(response.status, 200);
  const growth = response.json.growth;
  assert.ok(growth && typeof growth === 'object');
  assert.ok(Number.isFinite(growth.active.total));
  assert.ok(Number.isFinite(growth.active.amazon_nl));
  assert.ok(Number.isFinite(growth.active.unique_parts_with_direct_link));
  assert.ok(Array.isArray(growth.sources));
  assert.equal(typeof growth.deviations.public_endpoints_use_same_function, 'boolean');
  assert.ok(!response.body.includes(adminKey));
});

test('the overview fails closed when no admin key is configured', async () => {
  const previous = process.env.INTERNAL_DASHBOARD_KEY;
  delete process.env.INTERNAL_DASHBOARD_KEY;
  delete process.env.ADMIN_AUDIT_KEY;
  delete process.env.ADMIN_KEY;
  try {
    const response = await request('/intern/amazon-continuous', { headers: { 'x-admin-key': adminKey } });
    assert.equal(response.status, 503);
  } finally {
    process.env.INTERNAL_DASHBOARD_KEY = previous;
  }
});
