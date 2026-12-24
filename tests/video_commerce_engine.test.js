import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  VIDEO_COMMERCE_PROFILES,
  getVideoCommerceEntry,
  listRegisteredVideoCommerceEntries,
  resolveProductIdentity
} from '../src/video/VideoCommerceRegistry.js';
import {
  isOfferEligibleForMarket,
  resolveAllVideoProducts,
  resolveVideoProducts
} from '../src/video/VideoProductResolver.js';
import {
  generateYouTubeDescriptions,
  hashDescription,
  withYoutubeUtm
} from '../src/video/YouTubeDescriptionGenerator.js';
import {
  buildVideoCommerceSnapshot,
  monitorVideoCommerce
} from '../src/video/VideoOfferMonitor.js';
import { buildVideoCommerceAnalytics } from '../src/analytics/VideoCommerceAnalytics.js';
import {
  buildVideoCommerceCsv,
  renderVideoCommerceDashboardHtml
} from '../src/components/VideoCommerceDashboardTemplate.js';
import { WHITELISTED_METADATA_KEYS } from '../src/components/AnalyticsTracker.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const EBAY_URL = 'https://www.ebay.de/itm/306839327482?campid=5339245312&customid=&toolid=10049';
const AMAZON_NL_URL = `https://www.amazon.nl/dp/B00PCDHH1A?tag=${encodeURIComponent(process.env.AMAZON_ASSOCIATE_TAG || 'testtag-21')}`;

function offer(overrides = {}) {
  return {
    provider: 'ebay',
    marketplace: 'ebay.de',
    item_id: 'v1|306839327482|0',
    url: EBAY_URL,
    is_direct: true,
    is_verified: true,
    status: 'ACTIVE',
    title: 'STIHL VarioClean 500 ml',
    brand: 'STIHL',
    item_price: 19.9,
    currency: 'EUR',
    offer_type: 'DIRECT_EBAY_ITEM',
    ships_to_nl: true,
    shipping_status: 'SHIPS_TO_NL_CONFIRMED',
    last_shipping_verified_nl: '2026-12-24T00:00:00.000Z',
    ships_to_de: true,
    shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
    last_shipping_verified_de: '2026-12-24T00:00:00.000Z',
    ...overrides
  };
}

function fakeResolver(map) {
  return (partNumber, name, options) => map[`${partNumber}:${options.market}`] || { direct_offers: [], search_offers: [] };
}

test('Video commerce registry reuses the existing instruction video registry and one product identity per part number', () => {
  const entries = listRegisteredVideoCommerceEntries();
  assert.equal(entries.length, 4);
  assert.deepEqual(entries.map((entry) => entry.video_key), [
    'serial-location-ms391-ms311',
    'chain-selection-stihl',
    'start-causes-stihl',
    'cold-warm-start-stihl'
  ]);
  for (const entry of entries) {
    assert.ok(entry.youtube_id);
    assert.ok(entry.youtube_url.startsWith('https://www.youtube.com/watch?v='));
    assert.deepEqual(entry.markets, ['NL', 'DE']);
    assert.ok(entry.last_commercial_verification_date);
  }
  const maintenance = getVideoCommerceEntry('cleaning-maintenance-care-clean-kit');
  assert.equal(maintenance.registered, false);
  assert.equal(maintenance.youtube_id, null, 'Unregistered maintenance video must not get a fabricated YouTube ID');
  assert.deepEqual(maintenance.maintenance_products, ['07825168607', '07825168004', '00008819400']);
  const first = resolveProductIdentity('0000 881 9400');
  const second = resolveProductIdentity('00008819400');
  assert.equal(first.product_id, 'stihl:00008819400');
  assert.deepEqual(first, second, 'Same product identity must be reused, not duplicated');
  assert.equal(resolveProductIdentity('07825168607').affiliate_admission, 'NEEDS_EVIDENCE');
});

test('Offer gate fails closed on non-direct, unverified, wrong campaign, wrong tag and missing delivery proof', () => {
  assert.equal(isOfferEligibleForMarket(offer(), 'NL').eligible, true);
  assert.equal(isOfferEligibleForMarket(offer(), 'DE').eligible, true);
  assert.equal(isOfferEligibleForMarket(offer({ is_direct: false }), 'NL').eligible, false);
  assert.equal(isOfferEligibleForMarket(offer({ is_verified: false }), 'NL').eligible, false);
  assert.equal(isOfferEligibleForMarket(offer({ status: 'VERIFIED' }), 'NL').eligible, false);
  assert.equal(isOfferEligibleForMarket(offer({ url: EBAY_URL.replace('5339245312', '0000000000') }), 'NL').eligible, false);
  assert.equal(isOfferEligibleForMarket(offer({ ships_to_nl: false, shipping_status: 'SHIPS_TO_NL_NOT_CONFIRMED' }), 'NL').eligible, false);
  assert.equal(isOfferEligibleForMarket(offer({ ships_to_de: false, shipping_status_de: 'UNKNOWN' }), 'DE').eligible, false);
  assert.equal(isOfferEligibleForMarket(offer({ marketplace: 'amazon.nl', url: 'https://www.amazon.nl/dp/B00PCDHH1A?tag=wrong-21' }), 'NL').eligible, false);
});

test('Resolver forces no products for serial and start-procedure videos', () => {
  for (const key of ['serial-location-ms391-ms311', 'cold-warm-start-stihl']) {
    const resolved = resolveVideoProducts({ videoKey: key, resolveOffers: () => { throw new Error('no lookup expected'); } });
    assert.deepEqual(resolved.primary_products, []);
    assert.deepEqual(resolved.missing_offers, []);
  }
});

test('Resolver keeps explicit maintenance products, adds NEEDS_EVIDENCE for missing offers and never exceeds five primary products', () => {
  const resolved = resolveVideoProducts({
    videoKey: 'cleaning-maintenance-care-clean-kit',
    resolveOffers: fakeResolver({
      '00008819400:NL': { direct_offers: [offer()], search_offers: [{ url: 'https://example.invalid/search' }] },
      '00008819400:DE': { direct_offers: [offer()], search_offers: [] }
    })
  });
  assert.equal(resolved.primary_products.length, 3);
  assert.deepEqual(resolved.primary_products.map((product) => product.part_number).sort(), ['00008819400', '07825168004', '07825168607']);
  const varioclean = resolved.primary_products.find((product) => product.part_number === '00008819400');
  assert.equal(varioclean.markets.NL.active_offers.length, 1);
  assert.equal(varioclean.markets.DE.active_offers.length, 1);
  assert.equal(varioclean.markets.NL.active_offers[0].is_verified, true);
  const missing = resolved.missing_offers.map((item) => item.part_number).sort();
  assert.deepEqual(missing, ['07825168004', '07825168607']);
  for (const item of resolved.missing_offers) {
    assert.equal(item.status, 'NEEDS_EVIDENCE');
    assert.deepEqual(item.missing_markets, ['NL', 'DE']);
    assert.equal(item.existing_workqueue, 'data/maintenance_accessory_candidates.json');
  }

  const manyOffers = {};
  const partNumbers = ['00001201653', '00001404407', '11061201602', '11061201610', '11111201601', '11061201610'];
  for (const partNumber of new Set(partNumbers)) {
    manyOffers[`${partNumber}:NL`] = { direct_offers: [offer()], search_offers: [] };
  }
  const startResolved = resolveVideoProducts({ videoKey: 'start-causes-stihl', resolveOffers: fakeResolver(manyOffers), ruleLimit: 5 });
  assert.ok(startResolved.primary_products.length <= 5);
  assert.ok(startResolved.primary_products.every((product) => product.markets.NL.active_offers.length === 1));
});

test('Resolver applies NL and DE delivery separate and reports missing market coverage', () => {
  const resolved = resolveVideoProducts({
    videoKey: 'cleaning-maintenance-care-clean-kit',
    resolveOffers: fakeResolver({
      '00008819400:NL': { direct_offers: [offer()], search_offers: [] },
      '00008819400:DE': { direct_offers: [offer({ ships_to_de: false, shipping_status_de: 'UNKNOWN' })], search_offers: [] }
    })
  });
  const varioclean = resolved.primary_products.find((product) => product.part_number === '00008819400');
  assert.equal(varioclean.markets.NL.offer_status, 'ACTIVE');
  assert.equal(varioclean.markets.DE.offer_status, 'NEEDS_EVIDENCE');
  assert.ok(resolved.missing_offers.some((item) => item.part_number === '00008819400' && item.status === 'MISSING_MARKET_COVERAGE' && item.missing_markets.includes('DE')));
});

test('YouTube descriptions: NL, DE and combined; verified links only; UTM, durable links, disclosure and pinned comment', () => {
  const resolved = resolveVideoProducts({
    videoKey: 'cleaning-maintenance-care-clean-kit',
    resolveOffers: fakeResolver({
      '00008819400:NL': { direct_offers: [offer()], search_offers: [{ url: 'https://example.invalid/fallback' }] },
      '00008819400:DE': { direct_offers: [offer({ marketplace: 'ebay.nl', url: 'https://www.ebay.nl/itm/306839327482?campid=5339245312' })], search_offers: [] }
    })
  });
  const nl = generateYouTubeDescriptions(resolved, { locale: 'nl' });
  const de = generateYouTubeDescriptions(resolved, { locale: 'de' });
  const combined = generateYouTubeDescriptions(resolved, { locale: 'combined' });
  assert.match(nl.title, /Care & Clean Kit MS Plus/);
  assert.match(nl.description, /Als Amazon-partner verdien ik aan kwalificerende aankopen/);
  assert.match(nl.description, /utm_source=youtube/);
  assert.match(nl.description, /utm_campaign=video_commerce/);
  assert.match(nl.description, /\/onderhoud-accessoires\/\?q=07825168607/);
  assert.match(nl.description, /\/onderdeelnummer\/00008819400\//);
  assert.match(nl.description, /customid=sd_eb_/);
  assert.match(nl.description, /campid=5339245312/);
  assert.match(nl.description, /nog niet bevestigd/);
  assert.doesNotMatch(nl.description, /example\.invalid|sch\/i\.html/);
  assert.doesNotMatch(nl.description, /amazon\.de/);
  assert.match(de.description, /Als Amazon-Partner verdiene ich an qualifizierten Verkäufen/);
  assert.match(de.description, /0782 516 8607/);
  assert.match(de.description, /utm_source=youtube/);
  assert.match(de.description, /Kaufmöglichkeit: noch nicht bestätigt/);
  assert.match(combined.description, /NEDERLANDS \(NL\)/);
  assert.match(combined.description, /DEUTSCH \(DE\)/);
  assert.ok(nl.pinned_comment.includes('STIHLDecoder.nl'));
  assert.equal(nl.description_hash, hashDescription(`${nl.title}\n${nl.description}`));
  assert.equal(withYoutubeUtm('https://www.stihldecoder.nl/x/', 'chain-selection-stihl', { market: 'DE', locale: 'de' }).includes('utm_term=de-de-description'), true);
  const noProducts = resolveVideoProducts({ videoKey: 'serial-location-ms391-ms311', resolveOffers: () => ({ direct_offers: [], search_offers: [] }) });
  const serial = generateYouTubeDescriptions(noProducts, { locale: 'nl' });
  assert.doesNotMatch(serial.description, /affiliatelink/);
  assert.doesNotMatch(serial.description, /Transparantie:/);
});

test('Monitor signals removed offers, found replacement and stale description without touching ACTIVE registers', () => {
  const firstResolver = fakeResolver({
    '00008819400:NL': { direct_offers: [offer()], search_offers: [] },
    '00008819400:DE': { direct_offers: [offer()], search_offers: [] }
  });
  const secondResolver = fakeResolver({
    '00008819400:NL': { direct_offers: [offer({ item_id: 'v1|111111111111|0', url: 'https://www.ebay.de/itm/111111111111?campid=5339245312' })], search_offers: [] },
    '00008819400:DE': { direct_offers: [], search_offers: [] }
  });
  const before = resolveVideoProducts({ videoKey: 'cleaning-maintenance-care-clean-kit', resolveOffers: firstResolver });
  const after = resolveVideoProducts({ videoKey: 'cleaning-maintenance-care-clean-kit', resolveOffers: secondResolver });
  const snapshot = buildVideoCommerceSnapshot([before]);
  const monitor = monitorVideoCommerce({ resolvedVideos: [after], previousSnapshot: snapshot, descriptionsByVideo: {} });
  const warnings = monitor.videos[0].warnings;
  assert.ok(warnings.some((warning) => warning.type === 'OFFER_EXPIRED_OR_REMOVED' && warning.market === 'NL' && warning.replacement_found === true));
  assert.ok(warnings.some((warning) => warning.type === 'OFFER_EXPIRED_OR_REMOVED' && warning.market === 'DE' && warning.replacement_found === false));
  assert.ok(monitor.videos[0].description_warnings.some((warning) => warning.type === 'DESCRIPTION_STALE'));
  assert.ok(before.primary_products.find((product) => product.part_number === '00008819400').markets.NL.active_offers.length === 1, 'Previous plan must not be mutated');
});

test('Analytics separates measured clicks, video-attributed sales and unattributed sales', () => {
  const resolved = resolveVideoProducts({
    videoKey: 'cleaning-maintenance-care-clean-kit',
    resolveOffers: fakeResolver({
      '00008819400:NL': { direct_offers: [offer()], search_offers: [] },
      '00008819400:DE': { direct_offers: [offer()], search_offers: [] }
    })
  });
  const rows = [
    { event_type: 'instruction_video_open', metadata_json: JSON.stringify({ video_id: 'x_5tzX4gI0g', video_key: 'start-causes-stihl', traffic_source: 'youtube' }), is_test: 0 },
    { event_type: 'affiliate_click', metadata_json: JSON.stringify({ video_key: 'start-causes-stihl', part_number: '00001201653', product_id: 'stihl:00001201653', marketplace: 'ebay.nl', delivery_market: 'NL', placement: 'primary', offer_type: 'DIRECT_EBAY_ITEM', traffic_source: 'youtube' }), is_test: 0 },
    { event_type: 'affiliate_click', metadata_json: JSON.stringify({ video_key: 'start-causes-stihl', part_number: '00001201653', marketplace: 'ebay.nl' }), is_test: 1 },
    { event_type: 'affiliate_click', metadata_json: JSON.stringify({ part_number: '99999999999', marketplace: 'amazon.nl' }), is_test: 0 }
  ];
  const ledgerPath = path.join(rootDir, 'output', 'video-commerce', 'test-ledger.json');
  fs.mkdirSync(path.dirname(ledgerPath), { recursive: true });
  fs.writeFileSync(ledgerPath, JSON.stringify({
    schema_version: 'wave9b.1',
    imports: [{ id: 'test', imported_at: '2026-12-24T00:00:00Z', provider: 'ebay', row_count: 2 }],
    entries: [
      { provider: 'ebay', grain: 'transaction', transaction_id: 't1', period_start: '2026-12-24', period_end: '2026-12-24', currency: 'EUR', commission_eur: 1.5, original_commission: 1.5, ordered_items: 1, confirmed_items: 1, shipped_items: 1, status: 'CONFIRMED', custom_id: 'sd_eb_nl_video_p00001201653_video-start-causes-s_d' },
      { provider: 'ebay', grain: 'transaction', transaction_id: 't2', period_start: '2026-12-24', period_end: '2026-12-24', currency: 'EUR', commission_eur: 2.0, original_commission: 2.0, ordered_items: 1, confirmed_items: 1, shipped_items: 1, status: 'CONFIRMED', custom_id: 'sd_eb_nl_part_other_d' }
    ]
  }));
  const analytics = buildVideoCommerceAnalytics({ rows, resolvedVideos: [resolved], ledgerPath });
  const start = analytics.videos.find((video) => video.video_key === 'start-causes-stihl');
  assert.equal(start.measured_visits, 1);
  assert.equal(start.measured_affiliate_clicks, 1);
  assert.equal(start.top_products[0].part_number, '00001201653');
  assert.equal(start.clicks_by_marketplace['ebay.nl'], 1);
  assert.equal(start.confirmed_sales_attributed, 1);
  assert.equal(start.conversion_attribution, 'VIDEO_SUBID_ATTRIBUTED');
  assert.equal(analytics.totals.measured_clicks, 2, 'Test click and unattributed click both measured in total');
  assert.equal(analytics.totals.attributed_video_clicks, 1);
  assert.equal(analytics.totals.unattributed_clicks, 1);
  assert.equal(analytics.totals.test_events_ignored, 1);
  assert.equal(analytics.totals.confirmed_sales_video_attributed, 1);
  assert.equal(analytics.totals.confirmed_sales_not_attributable_to_video, 1);
  assert.equal(analytics.totals.conversion_attribution_status, 'PARTIAL_VIDEO_SUBID_ATTRIBUTED');
  fs.rmSync(ledgerPath, { force: true });
});

test('Dashboard: copy buttons, JSON/CSV data, XSS escaping and new analytics dimensions whitelisted', async () => {
  for (const key of ['video_topic', 'product_id', 'delivery_market', 'traffic_source']) {
    assert.ok(WHITELISTED_METADATA_KEYS.includes(key), `${key} must be in the analytics whitelist`);
  }
  const resolved = resolveVideoProducts({
    videoKey: 'cleaning-maintenance-care-clean-kit',
    resolveOffers: fakeResolver({
      '00008819400:NL': { direct_offers: [offer()], search_offers: [] },
      '00008819400:DE': { direct_offers: [offer()], search_offers: [] }
    })
  });
  const descriptions = {
    nl: generateYouTubeDescriptions(resolved, { locale: 'nl' }),
    de: generateYouTubeDescriptions(resolved, { locale: 'de' }),
    combined: generateYouTubeDescriptions(resolved, { locale: 'combined' })
  };
  const dashboard = {
    generatedAt: '2026-12-24T23:00:00.000Z',
    summary: { linked_products: 3, warnings_total: 1 },
    totals: { measured_clicks: 0, confirmed_sales_from_existing_reports: null, confirmed_sales_video_attributed: 0, confirmed_sales_not_attributable_to_video: null },
    videos: [{
      video_key: 'cleaning-maintenance-care-clean-kit',
      youtube_id: null,
      video: resolved.video,
      resolved,
      products: resolved.primary_products,
      missing_offers: resolved.missing_offers,
      descriptions,
      monitor: { warnings: [{ type: 'MISSING_MARKET_COVERAGE', severity: 'warning', message: '<script>alert(1)</script>' }], description_warnings: [], last_checked_at: '2026-12-24T23:00:00.000Z' },
      analytics: { measured_visits: 3, measured_affiliate_clicks: 2, confirmed_sales_attributed: 1, conversion_attribution: 'VIDEO_SUBID_ATTRIBUTED', top_products: [] }
    }]
  };
  const html = renderVideoCommerceDashboardHtml(dashboard, { keyParam: 'secret' });
  assert.match(html, /data-video-commerce-card="cleaning-maintenance-care-clean-kit"/);
  assert.match(html, /data-copy-description="nl"/);
  assert.match(html, /data-copy-pinned="nl"/);
  assert.match(html, /Export JSON/);
  assert.match(html, /Export CSV/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.ok(html.includes('00008819400'));
  const csv = buildVideoCommerceCsv(dashboard);
  assert.match(csv, /video_key,youtube_id,topic/);
  assert.match(csv, /cleaning-maintenance-care-clean-kit,,cleaning-maintenance,cleaning,no,3,1,1,2,3,2,1,1/);
  assert.match(csv, /\r\n$/);
});

test('Protected dashboard route fails closed and exports JSON and CSV with the admin key', async () => {
  process.env.NODE_ENV = 'test';
  process.env.PORT = '0';
  process.env.DE_INDEX_APPROVED = 'true';
  process.env.SKIP_POSTINSTALL_SEED = '1';
  process.env.ADMIN_AUDIT_KEY = 'test-video-commerce-admin-key';
  process.env.EBAY_ENABLED = 'false';
  const testDbPath = path.join(rootDir, 'data', `test_video_commerce_${process.pid}.db`);
  process.env.DATABASE_PATH = testDbPath;
  const { server } = await import('../server.js');
  if (!server.listening) await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  const request = (pathname, headers = {}) => new Promise((resolve, reject) => {
    const req = http.request(new URL(pathname, base), { headers: { Host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
  try {
    const unauth = await request('/admin/video-commerce');
    assert.equal(unauth.status, 401);
    assert.equal(unauth.headers['x-robots-tag'], 'noindex, nofollow');
    const unauthApi = await request('/api/admin/video-commerce/export.json?format=csv');
    assert.equal(unauthApi.status, 401);
    const auth = await request('/admin/video-commerce', { 'x-admin-key': 'test-video-commerce-admin-key' });
    assert.equal(auth.status, 200);
    assert.equal(auth.headers['cache-control'], 'no-store, no-cache, must-revalidate');
    assert.match(auth.text, /Video Commerce Dashboard/);
    assert.match(auth.text, /data-video-commerce-card="serial-location-ms391-ms311"/);
    const json = await request('/api/admin/video-commerce/export.json', { 'x-admin-key': 'test-video-commerce-admin-key' });
    assert.equal(json.status, 200);
    const payload = JSON.parse(json.text);
    assert.equal(payload.videos.length, 5);
    assert.ok(payload.videos.some((video) => video.video_key === 'cleaning-maintenance-care-clean-kit' && video.registered === false));
    const csv = await request('/api/admin/video-commerce/export.json?format=csv', { 'x-admin-key': 'test-video-commerce-admin-key' });
    assert.equal(csv.status, 200);
    assert.match(csv.headers['content-type'], /text\/csv/);
    assert.match(csv.text, /video_key,youtube_id/);
    const keyQuery = await request('/api/admin/video-commerce/data?key=test-video-commerce-admin-key');
    assert.equal(keyQuery.status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    for (const suffix of ['', '-wal', '-shm']) {
      fs.rmSync(`${testDbPath}${suffix}`, { force: true });
    }
  }
});
