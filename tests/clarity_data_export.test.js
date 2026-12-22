import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CLARITY_API_ENDPOINT, CLARITY_OVERVIEW_METRICS,
  normalizeClaritySitePath, sanitizeClarityOverview, sanitizeClarityPaths,
  collectClaritySnapshot, getClarityPublicSummary, buildClaritySiteComparison
} from '../src/analytics/ClarityExportClient.js';

const overview = [
  { metricName: 'Traffic', information: [{
    totalSessionCount: '120', totalBotSessionCount: '20', distinctUserCount: '95',
    pagesPerSessionPercentage: 2.4, userEmail: 'not-for-export@example.com', token: 'SECRET'
  }] },
  { metricName: 'EngagementTime', information: [{ totalTime: '4200', activeTime: '3100', userId: 'private-id' }] },
  { metricName: 'ScrollDepth', information: [{ averageScrollDepth: 73 }] },
  { metricName: 'DeadClickCount', information: [{
    sessionsCount: '118', sessionsWithMetricPercentage: 4.2,
    sessionsWithoutMetricPercentage: 95.8, pagesViews: '300', subTotal: '9', secret: 'SECRET'
  }] },
  { metricName: 'RageClickCount', information: [{
    sessionsCount: '118', sessionsWithMetricPercentage: 0.8,
    sessionsWithoutMetricPercentage: 99.2, pagesViews: '300', subTotal: '2'
  }] },
  { metricName: 'QuickbackClick', information: [{
    sessionsCount: '118', sessionsWithMetricPercentage: 2.1,
    sessionsWithoutMetricPercentage: 97.9, pagesViews: '300', subTotal: '4'
  }] },
  { metricName: 'ExcessiveScroll', information: [{
    sessionsCount: '118', sessionsWithMetricPercentage: 1.5,
    sessionsWithoutMetricPercentage: 98.5, pagesViews: '300', subTotal: '3'
  }] },
  { metricName: 'ScriptErrorCount', information: [{ sessionsCount: '118', subTotal: '1' }] },
  { metricName: 'ErrorClickCount', information: [{ sessionsCount: '118', subTotal: '1' }] },
  { metricName: 'Browser', information: [{ pageBrowser: 'Chrome', sessionsCount: '100', secret: 'SECRET' }] }
];

const pages = [
  { metricName: 'Traffic', information: [
    { Url: 'https://www.stihldecoder.nl/de/modelle/?q=MS+260&serial=PRIVATE', totalSessionCount: '14', totalBotSessionCount: '2', distinctUserCount: '11', pagesPerSessionPercentage: 2.1 },
    { Url: 'https://www.stihldecoder.nl/de/modelle/?q=MS+170', totalSessionCount: '5', totalBotSessionCount: '1', distinctUserCount: '5', pagesPerSessionPercentage: 1.4 },
    { Url: 'https://www.stihldecoder.nl/onderdeelnummer/11231201612/?q=SECRET', totalSessionCount: '4', totalBotSessionCount: '0', distinctUserCount: '4', pagesPerSessionPercentage: 1.2 },
    { Url: 'https://www.stihldecoder.nl/serienummer/123456789/?nr=PRIVATE', totalSessionCount: '7', totalBotSessionCount: '0', distinctUserCount: '6', pagesPerSessionPercentage: 1.1 },
    { Url: 'https://www.stihldecoder.nl/paspoort/priv-token-abc123/', totalSessionCount: '4', totalBotSessionCount: '0', distinctUserCount: '4', pagesPerSessionPercentage: 1 },
    { Url: 'https://www.stihldecoder.nl/onbekend/pad/', totalSessionCount: '1' },
    { Url: 'https://other.example.com/steal', totalSessionCount: '300' }
  ] },
  { metricName: 'EngagementTime', information: [
    { Url: 'https://www.stihldecoder.nl/de/modelle/?q=MS+260&serial=PRIVATE', totalTime: '300', activeTime: '220' },
    { Url: 'https://www.stihldecoder.nl/de/modelle/?q=MS+170', totalTime: '75', activeTime: '60' },
    { Url: 'https://www.stihldecoder.nl/onderdeelnummer/11231201612/', totalTime: '50', activeTime: '40' }
  ] },
  { metricName: 'ScrollDepth', information: [
    { Url: 'https://www.stihldecoder.nl/de/modelle/?q=MS+260&serial=PRIVATE', averageScrollDepth: 73 }
  ] },
  { metricName: 'DeadClickCount', information: [
    { Url: 'https://www.stihldecoder.nl/de/modelle/?q=MS+260&serial=PRIVATE', sessionsCount: '14', sessionsWithMetricPercentage: 7.1, sessionsWithoutMetricPercentage: 92.9, pagesViews: '20', subTotal: '3' },
    { Url: 'https://www.stihldecoder.nl/de/modelle/?q=MS+170', sessionsCount: '5', sessionsWithMetricPercentage: 0, sessionsWithoutMetricPercentage: 100, pagesViews: '5', subTotal: '2' }
  ] },
  { metricName: 'RageClickCount', information: [
    { Url: 'https://www.stihldecoder.nl/onderdeelnummer/11231201612/', sessionsCount: '4', sessionsWithMetricPercentage: 25, pagesViews: '4', subTotal: '1' }
  ] },
  { metricName: 'SensitiveData', information: [
    { Url: 'https://www.stihldecoder.nl/de/modelle/', secret: 'SECRET' }
  ] }
];

test('URL normalization keeps only safe STIHLDecoder route names', () => {
  assert.equal(normalizeClaritySitePath('https://www.stihldecoder.nl/'), '/');
  assert.equal(normalizeClaritySitePath('https://www.stihldecoder.nl/de'), '/de/');
  assert.equal(normalizeClaritySitePath('https://www.stihldecoder.nl/de/modelle/?q=MS+260&serial=PRIVATE'), '/de/modelle/');
  assert.equal(normalizeClaritySitePath('https://stihldecoder.nl/onderdeelnummer/?q=SECRET'), '/onderdeelnummer/');
  assert.equal(normalizeClaritySitePath('https://www.stihldecoder.nl/onderdeelnummer/11231201612/?q=PRIVATE'), '/onderdeelnummer/11231201612/');
  assert.equal(normalizeClaritySitePath('https://www.stihldecoder.nl/de/ersatzteil/11231201612/?ref=PRIVATE'), '/de/ersatzteil/11231201612/');
  assert.equal(normalizeClaritySitePath('https://www.stihldecoder.nl/serienummer/123456789/'), '/serienummer/');
  assert.equal(normalizeClaritySitePath('https://www.stihldecoder.nl/serienummer/1234%35%36789/?nr=SECRET'), '/serienummer/');
  assert.equal(normalizeClaritySitePath('https://www.stihldecoder.nl/de/serienummer/SN-ABC-12345/?nr=SECRET'), '/de/serienummer/');
  assert.equal(normalizeClaritySitePath('https://www.stihldecoder.nl/paspoort/priv-token-abc123/'), '/paspoort/');
  assert.equal(normalizeClaritySitePath('https://www.stihldecoder.nl/kettingzagen/ms-261/?q=SECRET'), '/kettingzagen/:model/');
  assert.equal(normalizeClaritySitePath('https://www.stihldecoder.nl/de/kettingzagen/ms-261/ersatzteile/?x=1'), '/de/kettingzagen/:model/ersatzteile/');
  assert.equal(normalizeClaritySitePath('https://www.stihldecoder.nl/gidsen/stihl-kettingzaag-start-niet/?utm=SECRET'), '/gidsen/');
  assert.equal(normalizeClaritySitePath('https://www.stihldecoder.nl/reparatie/foo/'), '/reparatie/');
  assert.equal(normalizeClaritySitePath('https://www.stihldecoder.nl/de/reparatur/foo/'), '/de/reparatur/');
  assert.equal(normalizeClaritySitePath('https://www.stihldecoder.nl/vergelijk/ms-170-vs-180/'), '/vergelijk/');
  assert.equal(normalizeClaritySitePath('https://www.stihldecoder.nl/waarde/ms-261/'), '/waarde/');
  assert.equal(normalizeClaritySitePath('https://www.stihldecoder.nl/onderdeelnummer/123456789/'), null);
  assert.equal(normalizeClaritySitePath('https://www.stihldecoder.nl/serienummer/..%2F..%2Fapi/'), null);
  assert.equal(normalizeClaritySitePath('https://www.stihldecoder.nl/admin/seo-audit/'), null);
  assert.equal(normalizeClaritySitePath('https://www.stihldecoder.nl/api/passports/abcd1234/'), null);
  assert.equal(normalizeClaritySitePath('https://other.example.com/steal'), null);
  assert.equal(normalizeClaritySitePath('javascript:alert(1)'), null);
  assert.equal(normalizeClaritySitePath(null), null);
});

test('Clarity overview keeps canonical API metrics and drops identifiers and extra groups', () => {
  const clean = sanitizeClarityOverview(overview);
  assert.equal(clean.Traffic.totalSessionCount, 120);
  assert.equal(clean.Traffic.totalBotSessionCount, 20);
  assert.equal(clean.EngagementTime.totalTime, 4200);
  assert.equal(clean.ScrollDepth.averageScrollDepth, 73);
  assert.equal(clean.DeadClickCount.sessionsWithMetricPercentage, 4.2);
  assert.equal(clean.RageClickCount.subTotal, 2);
  assert.equal(clean.QuickbackClick.subTotal, 4);
  assert.equal(clean.ExcessiveScroll.subTotal, 3);
  assert.equal(clean.ScriptErrorCount.sessionsCount, 118);
  assert.equal(clean.ErrorClickCount.subTotal, 1);
  assert.ok(!('Browser' in clean));
  const text = JSON.stringify(clean);
  assert.ok(!text.includes('not-for-export'));
  assert.ok(!text.includes('SECRET'));
  assert.ok(!text.includes('private-id'));
  assert.ok(!text.includes('userId'));
});

test('Missing Clarity metrics are absent and never presented as zero', () => {
  const partial = [
    { metricName: 'Traffic', information: [{ totalSessionCount: '5' }] },
    { metricName: 'RageClickCount', information: [] },
    { metricName: 'ScrollDepth', information: [{ averageScrollDepth: 50 }, { averageScrollDepth: 70 }] }
  ];
  const clean = sanitizeClarityOverview(partial);
  assert.deepEqual(Object.keys(clean), ['Traffic']);
  assert.equal(clean.Traffic.totalSessionCount, 5);
  assert.ok(!('RageClickCount' in clean));
  assert.ok(!('ScrollDepth' in clean));
  assert.throws(() => sanitizeClarityOverview({ invalid: true }), /INVALID_RESPONSE_SHAPE/);
  assert.throws(() => sanitizeClarityOverview([{ metricName: 'Traffic', information: {} }]), /INVALID_RESPONSE_SHAPE/);
});

test('URL aggregation removes queries, serials, tokens, external hosts and low-volume paths', () => {
  const clean = sanitizeClarityPaths(pages);
  assert.deepEqual(clean.map(x => x.page_path), [
    '/de/modelle/', '/serienummer/', '/onderdeelnummer/11231201612/', '/paspoort/'
  ]);
  assert.equal(clean[0].sessions, 19);
  assert.equal(clean[0].metrics.Traffic.totalSessionCount, 19);
  assert.equal(clean[0].metrics.Traffic.totalBotSessionCount, 3);
  assert.equal(clean[0].metrics.EngagementTime.totalTime, 375);
  assert.equal(clean[0].metrics.DeadClickCount.subTotal, 5);
  assert.equal(clean[0].metrics.DeadClickCount.sessionsWithMetricPercentage, 0);
  assert.ok(!('RageClickCount' in clean[0].metrics));
  assert.equal(clean[1].sessions, 7);
  assert.equal(clean[2].metrics.RageClickCount.sessionsWithMetricPercentage, 25);
  const text = JSON.stringify(clean);
  assert.ok(!text.includes('PRIVATE'));
  assert.ok(!text.includes('SECRET'));
  assert.ok(!text.includes('123456789'));
  assert.ok(!text.includes('priv-token'));
  assert.ok(!text.includes('other.example'));
});

test('daily export makes two authorized API requests, writes aggregate snapshot once', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clarity-'));
  const filePath = path.join(dir, 'analytics', 'clarity.json');
  const called = [];
  const fetchImpl = async (url, opts) => {
    called.push(url);
    assert.equal(opts.headers.Authorization, 'Bearer TEST_TOKEN');
    assert.equal(opts.headers.Accept, 'application/json');
    return { ok: true, status: 200, json: async () => url.includes('dimension1=URL') ? pages : overview };
  };
  try {
    const first = await collectClaritySnapshot({
      token: 'TEST_TOKEN', filePath, now: new Date('2026-12-22T10:00:00Z'), fetchImpl
    });
    assert.equal(first.status, 'SUCCESS');
    assert.equal(called.length, 2);
    assert.ok(called.every(url => url.startsWith(CLARITY_API_ENDPOINT) && url.includes('numOfDays=3')));
    assert.ok(called[0].includes('dimension1=') === false);
    assert.ok(called[1].includes('dimension1=URL'));
    const second = await collectClaritySnapshot({
      token: 'TEST_TOKEN', filePath, now: new Date('2026-12-22T13:00:00Z'), fetchImpl
    });
    assert.equal(second.status, 'ALREADY_COLLECTED');
    assert.equal(called.length, 2);
    const publicSummary = getClarityPublicSummary({ filePath, configured: true });
    assert.equal(publicSummary.status, 'READY');
    assert.equal(publicSummary.latest.window, 'rolling_previous_72_hours_utc');
    assert.equal(publicSummary.latest.window_hours, 72);
    assert.equal(publicSummary.latest.overlapping_windows, true);
    assert.equal(publicSummary.latest.overview.Traffic.totalSessionCount, 120);
    assert.equal(publicSummary.latest.overview.DeadClickCount.subTotal, 9);
    assert.equal(publicSummary.latest.top_paths[0].page_path, '/de/modelle/');
    assert.equal(publicSummary.latest.data_state, 'MEASURED');
    assert.deepEqual(publicSummary.latest.overview_metrics_available, CLARITY_OVERVIEW_METRICS);
    assert.equal(publicSummary.latest.language_summary.nl.paths, 3);
    assert.equal(publicSummary.latest.language_summary.de.paths, 1);
    const saved = fs.readFileSync(filePath, 'utf8');
    assert.ok(!saved.includes('TEST_TOKEN'));
    assert.ok(!saved.includes('not-for-export'));
    assert.ok(!saved.includes('PRIVATE'));
    assert.ok(!saved.includes('priv-token'));
    assert.ok(!saved.includes('userId'));
    assert.ok(!saved.includes('secret'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('concurrent or repeated collection is protected against duplicate runs', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clarity-'));
  const filePath = path.join(dir, 'clarity.json');
  let calls = 0;
  const fetchImpl = async (url) => {
    calls += 1;
    await new Promise(resolve => setTimeout(resolve, 10));
    return { ok: true, status: 200, json: async () => url.includes('dimension1=URL') ? pages : overview };
  };
  try {
    const args = { token: 'TEST_TOKEN', filePath, now: new Date('2026-12-22T10:00:00Z'), fetchImpl };
    const results = await Promise.all([collectClaritySnapshot(args), collectClaritySnapshot(args)]);
    assert.deepEqual(results.map(r => r.status).sort(), ['ALREADY_COLLECTED', 'SUCCESS']);
    assert.equal(calls, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('historical snapshots are bounded and overlapping windows are never summed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clarity-'));
  const filePath = path.join(dir, 'clarity.json');
  const fetchImpl = async (url) => ({
    ok: true, status: 200, json: async () => url.includes('dimension1=URL') ? pages : overview
  });
  try {
    for (let day = 1; day <= 16; day += 1) {
      const result = await collectClaritySnapshot({
        token: 'TEST_TOKEN', filePath, now: new Date(`2026-12-${String(day).padStart(2, '0')}T10:00:00Z`), fetchImpl
      });
      assert.equal(result.status, 'SUCCESS');
    }
    const summary = getClarityPublicSummary({ filePath, configured: true });
    assert.equal(summary.history.length, 14);
    assert.equal(summary.latest.overlapping_windows, true);
    assert.ok(summary.history.every(entry => !('top_paths' in entry)));
    assert.equal(summary.latest.overview.Traffic.totalSessionCount, 120);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('empty Clarity window is valid and does not fabricate zero statistics', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clarity-'));
  const filePath = path.join(dir, 'clarity.json');
  try {
    const result = await collectClaritySnapshot({
      token: 'TEST_TOKEN', filePath, now: new Date('2026-12-22T10:00:00Z'),
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => [] })
    });
    assert.equal(result.status, 'SUCCESS');
    assert.equal(result.snapshot.data_state, 'EMPTY_WINDOW');
    assert.deepEqual(result.snapshot.overview, {});
    assert.deepEqual(result.snapshot.top_paths, []);
    const summary = getClarityPublicSummary({ filePath, configured: true });
    assert.equal(summary.status, 'READY');
    assert.equal(summary.latest.data_state, 'EMPTY_WINDOW');
    assert.ok(!('Traffic' in summary.latest.overview));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('API auth and quota errors fail closed without storing tokens or raw bodies', async () => {
  for (const status of [401, 403, 429]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clarity-'));
    const filePath = path.join(dir, 'clarity.json');
    let calls = 0;
    try {
      const args = {
        token: 'TEST_TOKEN', filePath, now: new Date('2026-12-22T10:00:00Z'),
        fetchImpl: async () => {
          calls += 1;
          return { ok: false, status, json: async () => ({ error: 'PRIVATE_RAW_BODY' }) };
        }
      };
      const first = await collectClaritySnapshot(args);
      assert.equal(first.status, 'ERROR');
      assert.equal(first.error_code, `API_HTTP_${status}`);
      const second = await collectClaritySnapshot(args);
      assert.equal(second.status, 'DAILY_ATTEMPT_LIMIT');
      assert.equal(calls, 1);
      const summary = getClarityPublicSummary({ filePath, configured: true });
      assert.equal(summary.status, 'LAST_SYNC_FAILED');
      assert.equal(summary.last_error_code, `API_HTTP_${status}`);
      const saved = fs.readFileSync(filePath, 'utf8');
      assert.ok(!saved.includes('TEST_TOKEN'));
      assert.ok(!saved.includes('PRIVATE_RAW_BODY'));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

test('5xx and invalid payloads retry safely within the daily limit and stale failure is reported', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clarity-'));
  const filePath = path.join(dir, 'clarity.json');
  let calls = 0;
  try {
    const args = {
      token: 'TEST_TOKEN', filePath, now: new Date('2026-12-22T10:00:00Z'),
      fetchImpl: async () => { calls += 1; return { ok: false, status: 503 }; }
    };
    const first = await collectClaritySnapshot(args);
    assert.equal(first.error_code, 'API_HTTP_503');
    assert.equal(calls, 1);
    const second = await collectClaritySnapshot(args);
    assert.equal(second.status, 'ERROR');
    assert.equal(calls, 2);
    const third = await collectClaritySnapshot(args);
    assert.equal(third.status, 'DAILY_ATTEMPT_LIMIT');
    assert.equal(calls, 2);

    const okFetch = async (url) => ({
      ok: true, status: 200, json: async () => url.includes('dimension1=URL') ? pages : overview
    });
    const day2 = await collectClaritySnapshot({
      token: 'TEST_TOKEN', filePath, now: new Date('2026-12-23T10:00:00Z'), fetchImpl: okFetch
    });
    assert.equal(day2.status, 'SUCCESS');
    const day3 = await collectClaritySnapshot({
      token: 'TEST_TOKEN', filePath, now: new Date('2026-12-24T10:00:00Z'),
      fetchImpl: async () => ({ ok: false, status: 401 })
    });
    assert.equal(day3.status, 'ERROR');
    const stale = getClarityPublicSummary({ filePath, configured: true });
    assert.equal(stale.status, 'STALE_LAST_SYNC_FAILED');
    assert.equal(stale.last_error_code, 'API_HTTP_401');
    assert.equal(stale.latest.overview.Traffic.totalSessionCount, 120);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('invalid JSON and invalid shape produce safe error codes only', async () => {
  for (const [body, expected] of [[{ json: async () => { throw new Error('bad'); } }, 'INVALID_JSON_RESPONSE'],
    [{ json: async () => ({ not: 'an array' }) }, 'INVALID_RESPONSE_SHAPE']]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clarity-'));
    const filePath = path.join(dir, 'clarity.json');
    try {
      const result = await collectClaritySnapshot({
        token: 'TEST_TOKEN', filePath, now: new Date('2026-12-22T10:00:00Z'),
        fetchImpl: async () => ({ ok: true, status: 200, ...body })
      });
      assert.equal(result.status, 'ERROR');
      assert.equal(result.error_code, expected);
      assert.ok(!fs.readFileSync(filePath, 'utf8').includes('TEST_TOKEN'));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

test('persistence failures fail closed and never spend API quota', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clarity-'));
  const blocker = path.join(dir, 'blocker');
  fs.writeFileSync(blocker, 'not a directory');
  const filePath = path.join(blocker, 'analytics', 'clarity.json');
  let calls = 0;
  try {
    const result = await collectClaritySnapshot({
      token: 'TEST_TOKEN', filePath, now: new Date('2026-12-22T10:00:00Z'),
      fetchImpl: async () => { calls += 1; return { ok: true, status: 200, json: async () => [] }; }
    });
    assert.equal(result.status, 'ERROR');
    assert.equal(result.error_code, 'STATE_WRITE_FAILED');
    assert.equal(calls, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('public summary exposes all required statuses', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clarity-'));
  const filePath = path.join(dir, 'clarity.json');
  try {
    assert.equal(getClarityPublicSummary({ filePath, configured: false }).status, 'UNCONFIGURED');
    assert.equal(getClarityPublicSummary({ filePath, configured: true }).status, 'WAITING_FOR_FIRST_SYNC');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('site comparison joins normalized aggregates without linking visitors or leaking paths', () => {
  const claritySummary = {
    status: 'READY',
    last_success_at: '2026-12-22T10:00:00.000Z',
    latest: {
      window: 'rolling_previous_72_hours_utc',
      window_hours: 72,
      top_paths: [
        { page_path: '/de/modelle/', sessions: 19, metrics: { Traffic: { totalSessionCount: 19 }, DeadClickCount: { subTotal: 5 } } },
        { page_path: '/serienummer/', sessions: 7, metrics: { Traffic: { totalSessionCount: 7 } } }
      ],
      language_summary: {
        nl: { paths: 1, page_sessions_sum: 7 },
        de: { paths: 1, page_sessions_sum: 19 }
      }
    }
  };
  const telemetrySummary = {
    data_status: 'MEASURED_FIRST_PARTY_EVENTS',
    totals: { real_affiliate_clicks: 42, direct_product_clicks: 30, search_link_clicks: 12 },
    by_site_language: { nl: { site_language: 'nl-NL', views: 1000, clicks: 25 }, de: { site_language: 'de-DE', views: 500, clicks: 17 } },
    by_market: {
      nl: { affiliate_clicks: 25, direct_offer_clicks: 18, search_fallback_clicks: 7, total_content_views: 900 },
      de: { affiliate_clicks: 17, direct_offer_clicks: 12, search_fallback_clicks: 5, total_content_views: 500 }
    },
    real_clicks_breakdown: {
      top_pages: [
        { key: '/de/modelle/?q=PRIVATE', count: 9 },
        { key: '/serienummer/123456789/', count: 4 },
        { key: '/api/passports/secret-token/', count: 5 },
        { key: 'https://other.example.com/steal', count: 100 }
      ]
    }
  };
  const gscPriority = {
    gsc: {
      data_available: true, live_api_available: false,
      landing_pages_status: 'NOT_MEASURED_EXPORT_HAS_QUERY_DIMENSION_ONLY',
      source: 'GSC_EXPORT', measurement_start: '2026-11-02', measurement_end: '2026-11-29',
      property_totals: { impressions: 4002, clicks: 143, ctr: 0.0357, average_position: 7.8 }
    },
    summary: { prioritized_count: 500 }
  };
  const comparison = buildClaritySiteComparison({ claritySummary, telemetrySummary, gscPriority });
  assert.equal(comparison.clarity_status, 'READY');
  assert.equal(comparison.sources.first_party_affiliate_clicks.real_affiliate_clicks_total, 42);
  assert.equal(comparison.sources.first_party_affiliate_clicks.direct_product_clicks, 30);
  assert.equal(comparison.sources.search_console.status, 'AGGREGATE_QUERY_DEMAND_ONLY');
  assert.equal(comparison.sources.search_console.landing_pages_status, 'NOT_MEASURED_EXPORT_HAS_QUERY_DIMENSION_ONLY');
  assert.equal(comparison.language_summary.clarity.de.page_sessions_sum, 19);
  assert.equal(comparison.language_summary.first_party_by_site_language.de.clicks, 17);
  assert.equal(comparison.language_summary.first_party_by_market.nl.direct_offer_clicks, 18);
  const deRow = comparison.top_path_comparison.find(row => row.page_path === '/de/modelle/');
  assert.equal(deRow.clarity_sessions, 19);
  assert.equal(deRow.first_party_affiliate_clicks, 9);
  assert.equal(deRow.language, 'de');
  const serialRow = comparison.top_path_comparison.find(row => row.page_path === '/serienummer/');
  assert.equal(serialRow.clarity_sessions, 7);
  assert.equal(serialRow.first_party_affiliate_clicks, 4);
  const text = JSON.stringify(comparison);
  assert.ok(!text.includes('PRIVATE'));
  assert.ok(!text.includes('123456789'));
  assert.ok(!text.includes('secret-token'));
  assert.ok(!text.includes('other.example'));
  assert.ok(comparison.not_combined.some(line => line.includes('72-uursvensters')));
  assert.ok(comparison.not_combined.some(line => line.includes('Google Search Console')));
});
