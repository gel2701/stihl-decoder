import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import {
  fetchAllAnalyticsRows,
  getOutboundTelemetrySummary,
  invalidateTelemetrySummaryCache,
  summarizeAnalyticsRows
} from '../src/components/AnalyticsTracker.js';

const NOW_MS = Date.parse('2026-12-20T12:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

function wrapDb(syncDb) {
  return {
    all(sql, params, callback) {
      if (typeof params === 'function') {
        callback = params;
        params = [];
      }
      try {
        const stmt = syncDb.prepare(sql);
        const rows = stmt.all(...(params || []));
        callback(null, rows);
      } catch (error) {
        callback(error);
      }
    },
    close() {
      syncDb.close();
    }
  };
}

function createAnalyticsDb() {
  const syncDb = new DatabaseSync(':memory:');
  syncDb.exec(`
    CREATE TABLE analytics_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT UNIQUE,
      event_type VARCHAR(50) NOT NULL,
      model_slug VARCHAR(100),
      page_path VARCHAR(250),
      metadata_json TEXT,
      is_test INTEGER DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX idx_analytics_event_type ON analytics_events(event_type);
    CREATE INDEX idx_analytics_created_at ON analytics_events(created_at);
    CREATE INDEX idx_analytics_model_slug ON analytics_events(model_slug);
    CREATE INDEX idx_analytics_test ON analytics_events(is_test);
  `);
  return { syncDb, db: wrapDb(syncDb) };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

function buildFixtureRows(count = 5000, seed = 129) {
  const rng = mulberry32(seed);
  const models = [null, 'MS 261', 'ms 261', ' MS 261 ', 'MS 170', 'MS 200', 'MS 210', 'MS 362', 'MS 440', 'MS 880', 'BR 500', 'BR 600', '044', '066', 'FS 80', ''];
  const modelSlugs = [null, 'MS 261', 'ms-261', 'MS 170', 'BR 600', 'FS 80', '  MS 261  ', ''];
  const pagePaths = [
    '/', '/de/', '/paspoort/', '/de/maschinenpass/abc', '/model/ms-261/', '/model/ms-261/onderdelen/',
    '/de/modelle/ms-261/ersatzteile/', '/onderdelen/ms-170/', '/onderdeelnummer/11231200605/',
    '/de/ersatzteilnummer/11231200605/', '/de/bladblazers/sha-56/ersatzteile/', '/zoeken/', ' /model/ms-261/ '
  ];
  const eventTypes = [
    'model_page_view', 'model_page_view', 'model_page_view', 'model_parts_page_view', 'model_parts_page_view',
    'model_parts_page_view', 'part_page_view', 'part_page_view', 'passport_view', 'passport_view',
    'decoder_used', 'affiliate_click', 'affiliate_click', 'affiliate_click', 'passport_created',
    'machine_added', 'internal_model_search', 'parts_search_results', 'maintenance_added'
  ];
  const providers = ['amazon', 'Amazon', 'ebay', 'eBay', '', null, 'other'];
  const marketplaces = ['amazon.nl', 'amazon.de', 'ebay.nl', 'ebay.de', 'amazon.nl', '', null, 'unknown'];
  const linkTypes = ['DIRECT_OFFER', 'DIRECT_ASIN', 'DIRECT_EBAY_ITEM', 'SEARCH_FALLBACK', 'search_fallback', '', null, 'OTHER'];
  const countries = ['NL', 'DE', 'BE', 'AT', 'US', ' nl ', 'XX', 'T1', 'DE', 'NL', '', null];
  const langValues = ['nl-NL', 'de-DE', 'de', 'nl', '', null];
  const partNumbers = ['11231200605', '11251224200', '00009890814', '11411214730', '11456402050', '', null];
  const offsets = [
    0, 1000, 12 * 60 * 60 * 1000, DAY_MS, 2 * DAY_MS, 6 * DAY_MS, 7 * DAY_MS, 8 * DAY_MS,
    27 * DAY_MS, 28 * DAY_MS, 29 * DAY_MS, 30 * DAY_MS, 45 * DAY_MS, 89 * DAY_MS, 90 * DAY_MS,
    91 * DAY_MS, 120 * DAY_MS, -60 * 60 * 1000
  ];

  const rows = [];
  for (let i = 0; i < count; i += 1) {
    const eventType = pick(rng, eventTypes);
    const model = pick(rng, models);
    const modelSlug = pick(rng, modelSlugs);
    const pagePath = pick(rng, pagePaths);
    const isClick = eventType === 'affiliate_click';
    const meta = {};

    if (rng() < 0.82) meta.page_path = pagePath;
    if (rng() < 0.55) meta.model = model;
    if (rng() < 0.25) meta.market = pick(rng, ['NL', 'DE', 'de', 'nl', 'BE', '']);
    if (rng() < 0.45) meta.site_language = pick(rng, langValues);
    if (rng() < 0.2) meta.language = pick(rng, langValues);
    if (rng() < 0.2) meta.locale = pick(rng, langValues);
    if (rng() < 0.75) meta.visitor_country = pick(rng, countries);
    if (isClick || rng() < 0.15) {
      meta.provider = pick(rng, providers);
      meta.marketplace = pick(rng, marketplaces);
      meta.link_type = pick(rng, linkTypes);
      meta.product_verified = rng() < 0.4 ? true : (rng() < 0.5 ? false : 'true');
      meta.is_genuine_oem = rng() < 0.4 ? true : (rng() < 0.6 ? false : null);
      meta.offer_position = pick(rng, [0, 1, 2, 3, null, undefined, '']);
      meta.part_number = pick(rng, partNumbers);
    }

    let metadataJson = JSON.stringify(meta);
    if (i % 197 === 0) metadataJson = '{malformed';
    else if (i % 211 === 0) metadataJson = '';
    else if (i % 227 === 0) metadataJson = '[]';
    else if (i % 229 === 0) metadataJson = '"plain-string"';
    else if (i % 233 === 0 && !isClick) metadataJson = 'null';

    const offsetIndex = i % 23 === 0 ? 0 : Math.floor(rng() * offsets.length);
    let createdAt = new Date(NOW_MS - offsets[offsetIndex]).toISOString();
    if (i % 251 === 0) createdAt = 'not-a-date';
    else if (i % 257 === 0) createdAt = new Date(NOW_MS - 2 * DAY_MS).toISOString().replace('T', ' ').replace('Z', '');
    else if (i % 263 === 0) createdAt = '';

    rows.push({
      event_id: `evt_fixture_${i}`,
      event_type: eventType,
      model_slug: modelSlug,
      page_path: pagePath,
      metadata_json: metadataJson,
      is_test: i % 29 === 0 ? 1 : 0,
      created_at: createdAt
    });
  }
  return rows;
}

function insertRows(syncDb, rows) {
  const insert = syncDb.prepare(
    `INSERT INTO analytics_events (event_id, event_type, model_slug, page_path, metadata_json, is_test, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  syncDb.exec('BEGIN');
  try {
    for (const row of rows) {
      insert.run(row.event_id, row.event_type, row.model_slug, row.page_path, row.metadata_json, row.is_test, row.created_at);
    }
    syncDb.exec('COMMIT');
  } catch (error) {
    syncDb.exec('ROLLBACK');
    throw error;
  }
}

test('Phase 129 — 1. SQL aggregate summary is exactly identical to full-row summary', async () => {
  const { syncDb, db } = createAnalyticsDb();
  try {
    const fixture = buildFixtureRows(6000, 129);
    insertRows(syncDb, fixture);

    const rows = await fetchAllAnalyticsRows(db);
    assert.ok(Array.isArray(rows));
    assert.equal(rows.length, fixture.length);

    const options = { nowMs: NOW_MS };
    const expected = summarizeAnalyticsRows(rows, options);
    const actual = await getOutboundTelemetrySummary({ db, ...options });

    assert.equal(actual.source, 'sqlite_analytics_events');
    assert.equal(actual.telemetry_read.complete, true);
    assert.equal(actual.telemetry_read.rows_read, fixture.length);
    assert.equal(actual.telemetry_read.db_row_count, fixture.length);
    assert.equal(actual.telemetry_read.row_cap_applied, false);
    assert.equal(actual.telemetry_read.strategy, 'sql_aggregate');
    assert.equal(actual.telemetry_read.pagination, 'sql_aggregate');
    assert.equal(actual.telemetry_read.detail_click_rows_read, rows.filter(r => r.event_type === 'affiliate_click').length);

    const { source, telemetry_read, ...actualSummary } = actual;
    assert.deepStrictEqual(actualSummary, expected);
    assert.equal(JSON.stringify(actualSummary), JSON.stringify(expected), 'Summary fields and ordering must stay identical');
  } finally {
    db.close();
  }
});

test('Phase 129 — 2. SQL aggregate summary keeps all models, windows, tests and no row cap above 100.005 rows', async () => {
  const { syncDb, db } = createAnalyticsDb();
  try {
    const total = 100005;
    const insert = syncDb.prepare(
      `INSERT INTO analytics_events (event_type, model_slug, page_path, metadata_json, is_test, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    const models = ['MS 261', 'MS 170', 'BR 600', 'MS 880', 'MS 210', 'MS 362', 'MS 440', 'MS 660', 'MS 461', '044'];
    syncDb.exec('BEGIN');
    try {
      for (let i = 1; i <= total; i += 1) {
        const isClick = i % 1000 === 0;
        const eventType = isClick ? 'affiliate_click' : (i % 3 === 0 ? 'model_parts_page_view' : 'model_page_view');
        const model = models[i % models.length];
        const meta = isClick
          ? JSON.stringify({
              model,
              page_path: `/model/${model.toLowerCase().replace(/\s+/g, '-')}/onderdelen/`,
              provider: i % 2000 === 0 ? 'ebay' : 'amazon',
              marketplace: i % 2000 === 0 ? 'ebay.nl' : 'amazon.nl',
              link_type: 'DIRECT_OFFER',
              product_verified: true,
              visitor_country: 'NL',
              site_language: 'nl-NL',
              part_number: '11231200605'
            })
          : JSON.stringify({ page_path: `/model/${model.toLowerCase().replace(/\s+/g, '-')}/onderdelen/`, model, visitor_country: 'NL' });
        insert.run(
          eventType,
          model,
          `/model/${model.toLowerCase().replace(/\s+/g, '-')}/onderdelen/`,
          meta,
          i % 5000 === 0 ? 1 : 0,
          new Date(NOW_MS - (i % 40) * 60 * 1000).toISOString()
        );
      }
      syncDb.exec('COMMIT');
    } catch (error) {
      syncDb.exec('ROLLBACK');
      throw error;
    }

    const summary = await getOutboundTelemetrySummary({ db, nowMs: NOW_MS });
    assert.equal(summary.telemetry_read.complete, true);
    assert.equal(summary.telemetry_read.rows_read, total);
    assert.equal(summary.telemetry_read.db_row_count, total);
    assert.equal(summary.totals.total_events, total);
    assert.equal(summary.telemetry_read.strategy, 'sql_aggregate');
    assert.equal(summary.totals.real_affiliate_clicks, 80);
    assert.equal(summary.totals.test_affiliate_clicks, 20);
    assert.equal(summary.by_model_ctr.length, models.length);
    for (const model of models) {
      assert.ok(summary.by_model_ctr.some(row => row.model === model), `Missing model row ${model}`);
    }
  } finally {
    db.close();
  }
});

test('Phase 129 — 3. In-memory cache is keyed by exact database state and invalidates on changes', async () => {
  const { syncDb, db } = createAnalyticsDb();
  try {
    const nowIso = new Date().toISOString();
    syncDb.prepare(
      `INSERT INTO analytics_events (event_type, model_slug, page_path, metadata_json, is_test, created_at) VALUES (?, ?, ?, ?, 0, ?)`
    ).run('model_page_view', 'MS 261', '/model/ms-261/', JSON.stringify({ model: 'MS 261', page_path: '/model/ms-261/', visitor_country: 'NL' }), nowIso);

    const first = await getOutboundTelemetrySummary({ db });
    assert.equal(first.telemetry_read.cache, 'miss');
    assert.equal(first.totals.total_events, 1);

    const second = await getOutboundTelemetrySummary({ db });
    assert.equal(second.telemetry_read.cache, 'hit');
    assert.equal(second.totals.total_events, 1);
    assert.equal(second.generatedAt, first.generatedAt, 'Cached response keeps the same snapshot');

    syncDb.prepare(
      `INSERT INTO analytics_events (event_type, model_slug, page_path, metadata_json, is_test, created_at) VALUES (?, ?, ?, ?, 0, ?)`
    ).run('affiliate_click', 'MS 261', '/model/ms-261/', JSON.stringify({ model: 'MS 261', page_path: '/model/ms-261/', provider: 'amazon', marketplace: 'amazon.nl', link_type: 'DIRECT_OFFER', product_verified: true }), nowIso);
    const third = await getOutboundTelemetrySummary({ db });
    assert.equal(third.telemetry_read.cache, 'miss', 'New event must invalidate cache via state token');
    assert.equal(third.totals.total_events, 2);
    assert.equal(third.totals.real_affiliate_clicks, 1);

    invalidateTelemetrySummaryCache();
    const fourth = await getOutboundTelemetrySummary({ db });
    assert.equal(fourth.telemetry_read.cache, 'miss', 'Explicit invalidation must force recomputation');
  } finally {
    db.close();
  }
});
