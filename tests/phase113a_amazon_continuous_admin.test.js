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
