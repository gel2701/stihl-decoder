import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  sanitizeClarityOverview, sanitizeClarityPaths, collectClaritySnapshot,
  getClarityPublicSummary
} from '../src/analytics/ClarityExportClient.js';

const summary = [
  { metricName: 'Traffic', information: [{
    totalSessionCount: '46', totalBotSessionCount: '26',
    distantUserCount: '42', userEmail: 'not-for-export@example.com',
    token: 'SECRET', PagesPerSessionPercentage: 2.2
  }] },
  { metricName: 'Dead Click Count', information: [{
    deadClickCount: '7', userId: 'private-id'
  }] }
];
const pages = [
  { metricName: 'Traffic', information: [
    { URL: 'https://www.stihldecoder.nl/de/modelle/?q=MS+260&serial=PRIVATE', totalSessionCount: '14' },
    { URL: 'https://www.stihldecoder.nl/de/modelle/?q=MS+170', totalSessionCount: '5' },
    { URL: 'https://stihldecoder.nl/onderdeelnummer/?q=SECRET', totalSessionCount: '4' },
    { URL: 'https://www.stihldecoder.nl/serienummer/123456789/', totalSessionCount: '1' },
    { URL: 'https://other.example.com/steal', totalSessionCount: '300' }
  ] },
  { metricName: 'Dead Click Count', information: [
    { URL: 'https://www.stihldecoder.nl/de/modelle/?q=SENSITIVE', deadClickCount: '3' }
  ] },
  { metricName: 'SensitiveData', information: [
    { URL: 'https://www.stihldecoder.nl/de/modelle/', secret: 'SECRET' }
  ] }
];

test('Clarity overview drops identifiers and retains only allowlisted numbers', () => {
  const clean = sanitizeClarityOverview(summary);
  assert.equal(clean.Traffic.totalSessionCount, 46);
  assert.equal(clean['Dead Click Count'].deadClickCount, 7);
  assert.ok(!JSON.stringify(clean).includes('not-for-export'));
  assert.ok(!JSON.stringify(clean).includes('SECRET'));
  assert.ok(!JSON.stringify(clean).includes('private-id'));
});

test('URL aggregation removes queries, external hosts and low-volume paths', () => {
  const clean = sanitizeClarityPaths(pages);
  assert.deepEqual(clean.map(x => x.page_path), ['/de/modelle/', '/onderdeelnummer/']);
  assert.equal(clean[0].sessions, 19);
  assert.equal(clean[0].metrics['Dead Click Count'].deadClickCount, 3);
  assert.ok(!JSON.stringify(clean).includes('PRIVATE'));
  assert.ok(!JSON.stringify(clean).includes('SECRET'));
  assert.ok(!JSON.stringify(clean).includes('other.example'));
  assert.throws(() => sanitizeClarityOverview({ invalid: true }), /INVALID_RESPONSE_SHAPE/);
});

test('daily export makes two authorized API requests, writes aggregate snapshot once', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clarity-'));
  const filePath = path.join(dir, 'analytics', 'clarity.json');
  const called = [];
  const fetchImpl = async (url, opts) => {
    called.push(url);
    assert.equal(opts.headers.Authorization, 'Bearer TEST_TOKEN');
    return { ok: true, status: 200, json: async () => url.includes('dimension1=URL') ? pages : summary };
  };
  try {
    const first = await collectClaritySnapshot({
      token: 'TEST_TOKEN', filePath, now: new Date('2026-12-22T10:00:00Z'), fetchImpl
    });
    assert.equal(first.status, 'SUCCESS');
    assert.equal(called.length, 2);
    assert.ok(called.every(url => url.includes('numOfDays=3')));
    const second = await collectClaritySnapshot({
      token: 'TEST_TOKEN', filePath, now: new Date('2026-12-22T13:00:00Z'), fetchImpl
    });
    assert.equal(second.status, 'ALREADY_COLLECTED');
    assert.equal(called.length, 2);
    const publicSummary = getClarityPublicSummary({ filePath, configured: true });
    assert.equal(publicSummary.status, 'READY');
    assert.equal(publicSummary.latest.overview.Traffic.totalSessionCount, 46);
    assert.equal(publicSummary.latest.top_paths[0].page_path, '/de/modelle/');
    const saved = fs.readFileSync(filePath, 'utf8');
    assert.ok(!saved.includes('TEST_TOKEN'));
    assert.ok(!saved.includes('not-for-export'));
    assert.ok(!saved.includes('PRIVATE'));
    assert.ok(!saved.includes('userId'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('API auth errors fail closed and do not retry beyond daily limit', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clarity-'));
  const filePath = path.join(dir, 'clarity.json');
  let calls = 0;
  try {
    const args = {
      token: 'TEST_TOKEN', filePath, now: new Date('2026-12-22T10:00:00Z'),
      fetchImpl: async () => { calls++; return { ok: false, status: 401 }; }
    };
    const first = await collectClaritySnapshot(args);
    assert.equal(first.status, 'ERROR');
    assert.equal(first.error_code, 'API_HTTP_401');
    const second = await collectClaritySnapshot(args);
    assert.equal(second.status, 'DAILY_ATTEMPT_LIMIT');
    assert.equal(calls, 1);
    const summary = getClarityPublicSummary({ filePath, configured: true });
    assert.equal(summary.status, 'LAST_SYNC_FAILED');
    assert.equal(summary.last_error_code, 'API_HTTP_401');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
