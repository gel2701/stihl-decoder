import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  VIDEO_COMMERCE_PROFILES,
  getVideoCommerceEntry,
  listRegisteredVideoCommerceEntries,
  resolveProductIdentity,
  validateVideoProfileInput
} from '../src/video/VideoCommerceRegistry.js';
import { runVideoCommerceMonitorCycle } from '../src/video/VideoCommerceMonitorScheduler.js';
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
  VIDEO_WARNING_TYPES,
  buildVideoCommerceSnapshot,
  monitorVideoCommerce
} from '../src/video/VideoOfferMonitor.js';
import {
  buildPublicationMetadataRecord,
  fetchYouTubePublicationMetadata,
  parseYouTubeFeedPublishedAt
} from '../src/video/YouTubePublicationMetadata.js';
import { buildVideoCommerceAnalytics } from '../src/analytics/VideoCommerceAnalytics.js';
import { buildCommercialSearchQueues } from '../src/affiliate/CommercialSearchQueues.js';
import {
  buildVideoCommerceCsv,
  renderVideoCommerceDashboardHtml
} from '../src/components/VideoCommerceDashboardTemplate.js';
import { WHITELISTED_METADATA_KEYS } from '../src/components/AnalyticsTracker.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const EBAY_URL = 'https://www.ebay.de/itm/306839327482?campid=5339245312&customid=&toolid=10049';

// Reuse an actually controlled ACTIVE Amazon offer from the verified registry.
// The test never builds or hides a direct product URL itself; it only changes
// the existing affiliate tag to prove the market gate fails closed.
function controlledAmazonOffer() {
  const registry = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'affiliate', 'verified_amazon_registry.json'), 'utf8'));
  const entry = (registry.offers || []).find((item) => item.status === 'ACTIVE'
    && item.marketplace === 'amazon.nl'
    && typeof item.direct_affiliate_url === 'string'
    && item.direct_affiliate_url.includes('?tag='));
  assert.ok(entry, 'verified Amazon registry must contain a controlled ACTIVE NL offer');
  return entry;
}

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
  assert.equal(entries.length, 6);
  assert.deepEqual(entries.map((entry) => entry.video_key), [
    'serial-location-ms391-ms311',
    'chain-selection-stihl',
    'start-causes-stihl',
    'cold-warm-start-stihl',
    'cleaning-maintenance-care-clean-kit',
    'mowing-line-trimcut-31-2'
  ]);
  for (const entry of entries) {
    assert.ok(entry.youtube_id);
    assert.ok(entry.youtube_url.startsWith('https://www.youtube.com/watch?v='));
    assert.deepEqual(entry.markets, ['NL', 'DE']);
    assert.ok(entry.last_commercial_verification_date);
  }
  const maintenance = getVideoCommerceEntry('cleaning-maintenance-care-clean-kit');
  assert.equal(maintenance.registered, true);
  assert.equal(maintenance.youtube_id, 'CO6mNhjLfIM', 'Only the confirmed YouTube ID is used');
  assert.deepEqual(maintenance.maintenance_products, ['07825168607', '07825168004', '00008819400']);
  const trimcut = getVideoCommerceEntry('mowing-line-trimcut-31-2');
  assert.equal(trimcut.registered, true);
  assert.equal(trimcut.youtube_id, 'pFIZ9W1XIb4');
  assert.equal(trimcut.fitment_model_pattern, 'MOWING HEAD TRIMCUT 31 2');
  const trimcutVideo = trimcut && entries.find((entry) => entry.video_key === 'mowing-line-trimcut-31-2');
  assert.ok(trimcutVideo && trimcutVideo.youtube_url.includes('pFIZ9W1XIb4'));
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
  const controlledAmazon = controlledAmazonOffer();
  const wrongTagUrl = new URL(controlledAmazon.direct_affiliate_url);
  wrongTagUrl.searchParams.set('tag', 'wrong-21');
  const wrongTagCheck = isOfferEligibleForMarket(offer({ marketplace: 'amazon.nl', url: wrongTagUrl.toString() }), 'NL');
  assert.equal(wrongTagCheck.eligible, false);
  assert.equal(wrongTagCheck.reason, 'AMAZON_TAG_MISMATCH');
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
  assert.match(nl.title, /Kettingzaag schoonmaken in 7 stappen/);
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
  for (const variant of [nl, de, combined]) {
    assert.ok(variant.title.length > 0 && variant.title.length <= 100, `title must fit YouTube: ${variant.title}`);
    assert.equal(variant.title_length, variant.title.length);
    assert.equal(variant.title_max_length, 100);
    assert.equal(variant.title_within_limit, true);
  }
  assert.match(combined.title, /Kettingzaag schoonmaken|Motorsäge in 7 Schritten/);
  assert.equal(withYoutubeUtm('https://www.stihldecoder.nl/x/', 'chain-selection-stihl', { market: 'DE', locale: 'de' }).includes('utm_term=de-de-description'), true);
  const noProducts = resolveVideoProducts({ videoKey: 'serial-location-ms391-ms311', resolveOffers: () => ({ direct_offers: [], search_offers: [] }) });
  const serial = generateYouTubeDescriptions(noProducts, { locale: 'nl' });
  assert.doesNotMatch(serial.description, /affiliatelink/);
  assert.doesNotMatch(serial.description, /Transparantie:/);
});

test('Every generated YouTube title honours the 100-character limit for NL, DE and combined', () => {
  const resolvedVideos = resolveAllVideoProducts({ resolveOffers: () => ({ direct_offers: [], search_offers: [] }) });
  assert.ok(resolvedVideos.length >= 6);
  for (const resolved of resolvedVideos) {
    for (const locale of ['nl', 'de', 'combined']) {
      const result = generateYouTubeDescriptions(resolved, { locale });
      assert.ok(result.title.length <= 100, `${resolved.video_key} ${locale} title is ${result.title.length} characters`);
      assert.equal(result.title_within_limit, true);
      assert.equal(result.title_length, result.title.length);
    }
  }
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
  const snapshot = buildVideoCommerceSnapshot([before], {
    descriptionsByVideo: {
      'cleaning-maintenance-care-clean-kit': {
        nl: { description_hash: 'fnv1a_old', title: 'Oud' },
        de: { description_hash: 'fnv1a_old_de', title: 'Alt' }
      }
    }
  });
  const afterIncludingOldProduct = {
    ...before,
    primary_products: before.primary_products.map((product) => {
      if (product.part_number !== '00008819400') return product;
      return {
        ...product,
        markets: {
          ...product.markets,
          NL: {
            ...product.markets.NL,
            active_offers: [{
              ...product.markets.NL.active_offers[0],
              offer_id: 'v1|111111111111|0',
              url: 'https://www.ebay.de/itm/111111111111?campid=5339245312'
            }]
          },
          DE: { ...product.markets.DE, active_offers: [], offer_status: 'NEEDS_EVIDENCE' }
        }
      };
    })
  };
  const newDescriptions = {
    'cleaning-maintenance-care-clean-kit': {
      nl: { description_hash: 'fnv1a_new', title: 'Nieuw' },
      de: { description_hash: 'fnv1a_old_de', title: 'Alt' }
    }
  };
  const monitor = monitorVideoCommerce({
    resolvedVideos: [afterIncludingOldProduct],
    previousSnapshot: snapshot,
    descriptionsByVideo: newDescriptions,
    publicationState: {
      videos: {
        'cleaning-maintenance-care-clean-kit': {
          de: { published_hash: 'fnv1a_old_de' }
        }
      }
    }
  });
  const warnings = monitor.videos[0].warnings;
  assert.ok(warnings.some((warning) => warning.type === 'OFFER_EXPIRED_OR_REMOVED' && warning.market === 'NL' && warning.replacement_found === true));
  assert.ok(warnings.some((warning) => warning.type === 'OFFER_EXPIRED_OR_REMOVED' && warning.market === 'DE' && warning.replacement_found === false));
  assert.ok(monitor.videos[0].description_warnings.some((warning) => warning.type === 'DESCRIPTION_STALE' && warning.locale === 'nl'));
  assert.equal(monitor.videos[0].description_status.nl.status, 'STALE');
  assert.equal(monitor.videos[0].description_status.de.status, 'PUBLISHED', 'Matching published hash is not stale');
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
  const html = renderVideoCommerceDashboardHtml(dashboard, { keyParam: 'secret-admin-key', csrfToken: 'test-csrf-token' });
  assert.doesNotMatch(html, /secret-admin-key/);
  assert.doesNotMatch(html, /x-admin-key/);
  assert.doesNotMatch(html, /\?key=/);
  assert.match(html, /<meta name="csrf-token" content="test-csrf-token">/);
  assert.match(html, /action="\/admin\/logout"/);
  assert.match(html, /data-video-commerce-card="cleaning-maintenance-care-clean-kit"/);
  assert.match(html, /data-video-publication-status="VALID"/);
  assert.match(html, /data-video-object-valid="true"/);
  assert.match(html, /data-copy-description="nl"/);
  assert.match(html, /data-copy-pinned="nl"/);
  for (const locale of ['nl', 'de', 'combined']) {
    assert.match(html, new RegExp(`data-copy-title="${locale}"`));
    assert.match(html, new RegExp(`data-video-title="${locale}"`));
    assert.match(html, new RegExp(`data-title-length="${locale}"`));
  }
  assert.match(html, />Kopieer titel</);
  assert.match(html, /'Titel gekopieerd'/);
  assert.ok(html.indexOf('data-video-title="nl"') < html.indexOf('data-description-text="nl"'), 'title must appear above the generated description');
  assert.doesNotMatch(html, /data-title-within-limit="false"/);
  assert.match(html, /Export JSON/);
  assert.match(html, /Export CSV/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.ok(html.includes('00008819400'));
  const csv = buildVideoCommerceCsv(dashboard);
  assert.match(csv, /video_key,youtube_id,is_short,topic/);
  assert.match(csv, /cleaning-maintenance-care-clean-kit,,no,cleaning-maintenance,cleaning,yes,3,1,1,0,0,1,1,2,3,2,1,0,1/);
  assert.match(csv, /title_nl,title_de,title_combined,title_limit_ok/);
  assert.ok(csv.includes(descriptions.nl.title), 'CSV must export the NL title');
  assert.ok(csv.includes(descriptions.de.title), 'CSV must export the DE title');
  assert.ok(csv.includes(descriptions.combined.title), 'CSV must export the combined title');
  assert.match(csv, /,yes,2026-12-24T20:27:10Z,VALID,yes\r\n$/);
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
    assert.equal(unauth.status, 200);
    assert.equal(unauth.headers['x-robots-tag'], 'noindex, nofollow');
    assert.match(unauth.headers['cache-control'], /no-store/);
    assert.match(unauth.text, /data-admin-login-form/);
    assert.match(unauth.text, /data-admin-login-submit/);
    assert.doesNotMatch(unauth.text, /data-video-commerce-card/);
    assert.doesNotMatch(unauth.text, /test-video-commerce-admin-key/);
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
    assert.equal(payload.videos.length, 6);
    assert.ok(payload.videos.some((video) => video.video_key === 'cleaning-maintenance-care-clean-kit' && video.registered === true));
    assert.ok(payload.videos.some((video) => video.video_key === 'mowing-line-trimcut-31-2' && video.registered === true));
    for (const video of payload.videos) {
      for (const locale of ['nl', 'de', 'combined']) {
        const title = video.descriptions?.[locale]?.title;
        assert.ok(title && title.length <= 100, `JSON export must include a valid ${locale} title for ${video.video_key}`);
        assert.equal(video.descriptions[locale].title_within_limit, true);
      }
    }
    const csv = await request('/api/admin/video-commerce/export.json?format=csv', { 'x-admin-key': 'test-video-commerce-admin-key' });
    assert.equal(csv.status, 200);
    assert.match(csv.headers['content-type'], /text\/csv/);
    assert.match(csv.text, /video_key,youtube_id,is_short/);
    assert.match(csv.text, /title_nl,title_de,title_combined,title_limit_ok/);
    const keyQuery = await request('/api/admin/video-commerce/data?key=test-video-commerce-admin-key');
    assert.equal(keyQuery.status, 401, 'admin keys must no longer be accepted in the URL');

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'video-commerce-admin-'));
    const profileStorePath = path.join(tempDir, 'profiles.json');
    const descriptionStatePath = path.join(tempDir, 'description-state.json');
    process.env.VIDEO_COMMERCE_PROFILE_STORE_PATH = profileStorePath;
    process.env.VIDEO_COMMERCE_DESCRIPTION_STATE_PATH = descriptionStatePath;
    try {
      const post = (pathname, body, headers = {}) => new Promise((resolve, reject) => {
        const payload = JSON.stringify(body);
        const req = http.request(new URL(pathname, base), {
          method: 'POST',
          headers: { Host: `127.0.0.1:${port}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), ...headers }
        }, (res) => {
          const chunks = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
        });
        req.on('error', reject);
        req.end(payload);
      });
      const unauthPost = await post('/api/admin/video-commerce/videos', { video_key: 'x', youtube_id: 'pFIZ9W1XIb4', topic: 'cleaning' });
      assert.equal(unauthPost.status, 401);
      const invalidPost = await post('/api/admin/video-commerce/videos', {
        video_key: 'nieuwe-video', youtube_id: 'kort', topic: 'cleaning', title: 'Test'
      }, { 'x-admin-key': 'test-video-commerce-admin-key' });
      assert.equal(invalidPost.status, 400);
      const validPost = await post('/api/admin/video-commerce/videos', {
        video_key: 'nieuwe-video', youtube_id: 'pFIZ9W1XIb4', topic: 'cleaning',
        title: { nl: 'Nieuwe video', de: 'Neues Video' }, languages: ['nl', 'de'],
        description: { nl: 'Uitleg', de: 'Erklärung' },
        product_refs: ['00008819400'], models: ['ms-391'], machine_categories: ['kettingzagen'],
        verify_oembed: false
      }, { 'x-admin-key': 'test-video-commerce-admin-key' });
      assert.equal(validPost.status, 201);
      const created = JSON.parse(validPost.text);
      assert.equal(created.ok, true);
      assert.equal(created.video.youtube_id, 'pFIZ9W1XIb4');
      assert.ok(fs.existsSync(profileStorePath), 'Admin profile must persist in the central registry store');
      assert.equal((await post('/api/admin/video-commerce/videos', {
        video_key: 'nieuwe-video', youtube_id: 'pFIZ9W1XIb4', topic: 'cleaning', title: 'Dubbel', product_refs: ['00008819400'], verify_oembed: false
      }, { 'x-admin-key': 'test-video-commerce-admin-key' })).status, 409);
      const descriptionState = await post('/api/admin/video-commerce/description-state', {
        video_key: 'cleaning-maintenance-care-clean-kit', locale: 'nl', kind: 'published'
      }, { 'x-admin-key': 'test-video-commerce-admin-key' });
      assert.equal(descriptionState.status, 200);
      const savedState = JSON.parse(descriptionState.text);
      assert.ok(savedState.state.published_hash.startsWith('fnv1a_'));
      assert.ok(fs.existsSync(descriptionStatePath));
    } finally {
      delete process.env.VIDEO_COMMERCE_PROFILE_STORE_PATH;
      delete process.env.VIDEO_COMMERCE_DESCRIPTION_STATE_PATH;
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    for (const suffix of ['', '-wal', '-shm']) {
      fs.rmSync(`${testDbPath}${suffix}`, { force: true });
    }
  }
});

test('Relevance: start topic round-robin selects spark plug, air filter, fuel filter and service kit; chain rule never selects sprockets', async () => {
  const { resolveVideoProducts: resolveReal } = await import('../src/video/VideoProductResolver.js');
  const allOfferResolver = () => ({
    direct_offers: [offer({ item_id: 'v1|306839327482|0', ships_to_nl: true, ships_to_de: true })],
    search_offers: []
  });
  const start = resolveReal({ videoKey: 'start-causes-stihl', resolveOffers: allOfferResolver });
  const names = start.primary_products.map((product) => product.name.toLowerCase());
  assert.equal(start.primary_products.length, 5);
  assert.ok(names.some((name) => /spark plug|bougie/.test(name)), 'spark plug must be represented');
  assert.ok(names.some((name) => /air filter/.test(name)), 'air filter must be represented');
  assert.ok(names.some((name) => /fuel pickup|fuel filter/.test(name)), 'fuel filter/pickup must be represented');
  assert.ok(names.some((name) => /service kit/.test(name)), 'service kit must be represented');

  const chain = resolveReal({ videoKey: 'chain-selection-stihl', resolveOffers: allOfferResolver });
  const chainNames = chain.primary_products.map((product) => product.name.toLowerCase());
  assert.ok(chainNames.some((name) => /chain|kette/.test(name) && !/sprocket|kettenrad|kettingtandwiel/.test(name)), 'a real saw chain must be selected');
  assert.ok(chainNames.every((name) => !/sprocket|kettenrad|kettingtandwiel/.test(name)), 'chain video must not select drive sprockets');
});

test('TrimCut video only selects mowing line with proven TrimCut 31-2 fitment and never claims universal fitment', () => {
  const allOfferResolver = () => ({
    direct_offers: [offer({ item_id: 'v1|306839327482|0' })],
    search_offers: []
  });
  const resolved = resolveVideoProducts({ videoKey: 'mowing-line-trimcut-31-2', resolveOffers: allOfferResolver });
  const lineProducts = resolved.primary_products.filter((product) => product.source_rule === 'mowing-line');
  assert.ok(lineProducts.length >= 1, 'At least one mowing line must be selected');
  for (const product of lineProducts) {
    assert.equal(product.compatibility_status, 'PROVEN_FITMENT');
    assert.ok(product.fitment_model_matches.some((model) => /MOWING HEAD TRIMCUT 31 2/.test(model)), `${product.part_number} must have proven TrimCut 31-2 fitment`);
  }
  for (const product of resolved.primary_products) {
    assert.notEqual(product.compatibility, 'Universeel passend');
    assert.match(product.compatibility, /niet universeel passend|controleer jouw model/i);
  }
});

test('Admin video profile validation accepts topic, languages, product refs, model context and descriptions; rejects bad IDs', () => {
  const valid = validateVideoProfileInput({
    video_key: 'accu-kettingzaag-onderhoud',
    youtube_id: 'CO6mNhjLfIM',
    topic: 'cleaning',
    maintenance_action: 'kettingzaag schoonmaken',
    title: { nl: 'Accu-kettingzaag onderhouden', de: 'Akku-Motorsäge pflegen' },
    description: { nl: 'Reinigingsuitleg', de: 'Reinigungserklärung' },
    languages: ['nl', 'de'],
    product_refs: ['07825168607', '00008819400'],
    topic_rules: ['cleaning', 'service-kit'],
    models: ['ms-391'],
    machine_categories: ['kettingzagen']
  });
  assert.equal(valid.valid, true);
  assert.deepEqual(valid.profile.languages, ['nl', 'de']);
  assert.deepEqual(valid.profile.productRefs.map((ref) => ref.partNumber), ['07825168607', '00008819400']);
  assert.ok(valid.profile.title.nl && valid.profile.title.de);
  assert.ok(valid.profile.description.nl && valid.profile.description.de);
  assert.deepEqual(valid.profile.models, ['ms-391']);
  const invalid = validateVideoProfileInput({
    video_key: 'x', youtube_id: '123', topic: 'cleaning', title: 'Test', product_refs: ['999']
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.length >= 3);
});

test('Daily monitor cycle persists snapshot/state/ledger, records exported hash and skips a second run the same day', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'video-commerce-monitor-'));
  const resolved = resolveVideoProducts({
    videoKey: 'cleaning-maintenance-care-clean-kit',
    resolveOffers: fakeResolver({
      '00008819400:NL': { direct_offers: [offer()], search_offers: [] },
      '00008819400:DE': { direct_offers: [offer()], search_offers: [] }
    })
  });
  const paths = {
    snapshotPath: path.join(tempDir, 'snapshot.json'),
    monitorStatePath: path.join(tempDir, 'monitor_state.json'),
    descriptionStatePath: path.join(tempDir, 'description_state.json'),
    ledgerPath: path.join(tempDir, 'needs_evidence.json'),
    lockPath: path.join(tempDir, 'monitor.lock')
  };
  const logger = { log() {}, error() {} };
  try {
    const first = await runVideoCommerceMonitorCycle({
      now: new Date('2026-12-25T03:00:00.000Z'),
      resolveAll: () => [resolved],
      logger,
      ...paths
    });
    assert.equal(first.skipped, false);
    assert.equal(first.videos_total, 1);
    assert.ok(first.ledger_added >= 2, 'Missing maintenance offers must enter the existing workqueue');
    assert.ok(fs.existsSync(paths.snapshotPath), 'Snapshot must be on persistent storage');
    const snapshot = JSON.parse(fs.readFileSync(paths.snapshotPath, 'utf8'));
    assert.equal(snapshot.videos[0].video_key, 'cleaning-maintenance-care-clean-kit');
    const ledger = JSON.parse(fs.readFileSync(paths.ledgerPath, 'utf8'));
    const ledgerRows = Object.values(ledger.items);
    assert.ok(ledgerRows.some((item) => item.part_number === '07825168607'
      && item.marketplace === 'EBAY_DE'
      && item.listing_id === 'v1|356730871118|0'
      && item.recovery.status === 'OPEN'
      && item.source === 'video-commerce-monitor'), 'missing Care & Clean candidate must enter the existing market-oriented workqueue');
    assert.ok(ledgerRows.some((item) => item.part_number === '07825168004'
      && item.marketplace === 'EBAY_NL'
      && item.listing_id === 'v1|306839310286|0'
      && item.recovery.status === 'OPEN'), 'missing VarioClean Eco candidate must enter the existing market-oriented workqueue');
    assert.equal(ledgerRows.some((item) => item.marketplace === 'VIDEO_COMMERCE'), false, 'the workqueue must use real marketplaces, not a synthetic marketplace');
    const queues = buildCommercialSearchQueues({
      catalogPartNumbers: [],
      candidateRecords: ledgerRows.filter((item) => item.recovery?.status === 'OPEN'),
      now: Date.parse('2026-12-25T03:00:00.000Z')
    });
    const careCleanQueueEntry = queues.queues.CANDIDATE_MISSING_EVIDENCE.find((entry) => entry.part_number === '07825168607');
    assert.ok(careCleanQueueEntry, 'missing video product must reach the existing CANDIDATE_MISSING_EVIDENCE queue');
    assert.ok(careCleanQueueEntry.candidates.some((candidate) => candidate.marketplace === 'EBAY_DE' && candidate.listing_id === 'v1|356730871118|0'), 'queue entry must keep the real market and listing');
    const publication = JSON.parse(fs.readFileSync(paths.descriptionStatePath, 'utf8'));
    assert.ok(publication.videos['cleaning-maintenance-care-clean-kit'].nl.exported_hash.startsWith('fnv1a_'));
    const state = JSON.parse(fs.readFileSync(paths.monitorStatePath, 'utf8'));
    assert.equal(state.last_success_day, '2026-12-25');
    const second = await runVideoCommerceMonitorCycle({
      now: new Date('2026-12-25T04:00:00.000Z'),
      resolveAll: () => { throw new Error('second run must not resolve again'); },
      logger,
      ...paths
    });
    assert.equal(second.skipped, true);
    assert.equal(second.reason, 'ALREADY_RAN_TODAY');
    const nextDay = await runVideoCommerceMonitorCycle({
      now: new Date('2026-12-26T03:00:00.000Z'),
      resolveAll: () => [resolved],
      logger,
      ...paths
    });
    assert.equal(nextDay.skipped, false);
    assert.equal(nextDay.day, '2026-12-26');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Video registry: all six videos have valid full upload timestamps and reuse them for NL/DE VideoObject validation', () => {
  const entries = listRegisteredVideoCommerceEntries();
  assert.equal(entries.length, 6);
  for (const entry of entries) {
    assert.match(entry.upload_date, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/, `${entry.video_key} must have a full upload timestamp`);
    assert.equal(entry.upload_date_status, 'VALID', `${entry.video_key} must be valid`);
    assert.equal(entry.video_object_valid, true, `${entry.video_key} must be eligible for VideoObject: ${JSON.stringify(entry.video_object_errors)}`);
    assert.deepEqual(entry.video_object_errors, []);
    assert.equal(entry.publication_metadata?.status, 'VALID');
    assert.match(entry.publication_metadata?.source || '', /YouTube/i);
  }
  const valid = validateVideoProfileInput({
    video_key: 'publicatie-test', youtube_id: 'pFIZ9W1XIb4', topic: 'cleaning', title: 'Test', product_refs: ['00008819400'],
    upload_date: '2026-12-23T23:32:02Z'
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.profile.publicationMetadata.status, 'VALID');
  assert.equal(valid.profile.publicationMetadata.published_at, '2026-12-23T23:32:02Z');
  const dateOnly = validateVideoProfileInput({
    video_key: 'publicatie-test', youtube_id: 'pFIZ9W1XIb4', topic: 'cleaning', title: 'Test', product_refs: ['00008819400'],
    upload_date: '2026-12-23'
  });
  assert.equal(dateOnly.valid, false);
  assert.ok(dateOnly.errors.some((error) => /upload_date is ongeldig/.test(error)));
  const invalidDate = validateVideoProfileInput({
    video_key: 'publicatie-test', youtube_id: 'pFIZ9W1XIb4', topic: 'cleaning', title: 'Test', product_refs: ['00008819400'],
    upload_date: '2026-02-30T12:00:00Z'
  });
  assert.equal(invalidDate.valid, false);
  assert.ok(invalidDate.errors.some((error) => /upload_date is ongeldig/.test(error)));
});

test('YouTube publication metadata: official RSS parser and Data API/RSS fetcher normalize to UTC and never invent a timestamp', async () => {
  const channelId = 'UCRpgQkqBA26f1KwNw6IMyog';
  const feed = `<?xml version="1.0" encoding="UTF-8"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"><yt:channelId>${channelId}</yt:channelId><entry><yt:videoId>CO6mNhjLfIM</yt:videoId><published>2026-12-24T20:27:10+00:00</published></entry><entry><yt:videoId>pFIZ9W1XIb4</yt:videoId><published>2026-12-23T23:32:02+00:00</published></entry></feed>`;
  assert.equal(parseYouTubeFeedPublishedAt(feed, 'CO6mNhjLfIM')?.publishedAt, '2026-12-24T20:27:10Z');
  assert.equal(parseYouTubeFeedPublishedAt(feed, 'pFIZ9W1XIb4')?.publishedAt, '2026-12-23T23:32:02Z');
  assert.equal(parseYouTubeFeedPublishedAt(feed, 'missingVideo'), null);
  assert.equal(parseYouTubeFeedPublishedAt(feed.replace(channelId, 'UCwrongchannel0000000000'), 'CO6mNhjLfIM'), null, 'Wrong channel feed must be rejected');

  const apiResult = await fetchYouTubePublicationMetadata('CO6mNhjLfIM', {
    apiKey: 'test-key',
    fetchImpl: async () => ({ ok: true, json: async () => ({ items: [{ snippet: { publishedAt: '2026-12-24T20:27:10Z' } }] }) })
  });
  assert.equal(apiResult.found, true);
  assert.equal(apiResult.status, 'valid');
  assert.equal(apiResult.publishedAt, '2026-12-24T20:27:10Z');
  assert.match(apiResult.source, /YouTube Data API v3 snippet\.publishedAt/);
  assert.equal(buildPublicationMetadataRecord(apiResult).status, 'VALID');

  const rssResult = await fetchYouTubePublicationMetadata('pFIZ9W1XIb4', {
    apiKey: 'test-key',
    fetchImpl: async (url) => {
      if (String(url).includes('googleapis.com')) throw new Error('API unavailable');
      return { ok: true, text: async () => feed };
    }
  });
  assert.equal(rssResult.found, true);
  assert.equal(rssResult.publishedAt, '2026-12-23T23:32:02Z');
  assert.match(rssResult.source, /Atom\/RSS/);

  const missingResult = await fetchYouTubePublicationMetadata('CO6mNhjLfIM', {
    apiKey: '',
    fetchImpl: async () => ({ ok: true, text: async () => feed.replace('CO6mNhjLfIM', 'otherVideo1') })
  });
  assert.equal(missingResult.found, false);
  assert.equal(missingResult.status, 'missing');
  assert.equal(missingResult.publishedAt, null);
  const missingRecord = buildPublicationMetadataRecord(missingResult);
  assert.equal(missingRecord.status, 'MISSING');
  assert.equal(missingRecord.published_at, null);
});

test('Dashboard/monitor signal missing or invalid uploadDate and keep normal video viewing without VideoObject', () => {
  const resolved = resolveVideoProducts({
    videoKey: 'cold-warm-start-stihl',
    resolveOffers: () => ({ direct_offers: [], search_offers: [] })
  });
  const baseMonitor = monitorVideoCommerce({ resolvedVideos: [resolved], previousSnapshot: null, descriptionsByVideo: {} });
  assert.equal(baseMonitor.videos[0].warnings.some((warning) => /VIDEO_PUBLICATION/.test(warning.type)), false, 'Valid built-in video must not get a publication warning');

  const missingResolved = {
    ...resolved,
    video: { ...resolved.video, upload_date: null, upload_date_status: 'MISSING', video_object_valid: false, video_object_errors: [{ field: 'uploadDate', code: 'UPLOAD_DATE_MISSING', message: 'uploadDate ontbreekt.' }] }
  };
  const missingMonitor = monitorVideoCommerce({ resolvedVideos: [missingResolved], previousSnapshot: null, descriptionsByVideo: {} });
  const missingWarning = missingMonitor.videos[0].warnings.find((warning) => warning.type === VIDEO_WARNING_TYPES.VIDEO_PUBLICATION_DATE_MISSING);
  assert.ok(missingWarning, 'Missing uploadDate must be signalled');
  assert.match(missingWarning.message, /geen onvolledig VideoObject/i);
  assert.match(missingWarning.message, /gewone videoweergave blijft beschikbaar/i);

  const invalidResolved = {
    ...resolved,
    video: { ...resolved.video, upload_date: '2026-12-24', upload_date_status: 'INVALID', video_object_valid: false, video_object_errors: [{ field: 'uploadDate', code: 'UPLOAD_DATE_TIMEZONE_MISSING', message: 'timezone ontbreekt' }] }
  };
  const invalidMonitor = monitorVideoCommerce({ resolvedVideos: [invalidResolved], previousSnapshot: null, descriptionsByVideo: {} });
  const invalidWarning = invalidMonitor.videos[0].warnings.find((warning) => warning.type === VIDEO_WARNING_TYPES.VIDEO_PUBLICATION_DATE_INVALID);
  assert.ok(invalidWarning, 'Invalid uploadDate must be signalled');
  assert.match(invalidWarning.message, /UPLOAD_DATE_TIMEZONE_MISSING/);

  const dashboard = {
    generatedAt: '2026-12-28T12:00:00.000Z',
    summary: { warnings_total: 1, linked_products: 0 },
    totals: {},
    videos: [{
      video_key: resolved.video_key, youtube_id: resolved.youtube_id, video: missingResolved.video, resolved: missingResolved,
      products: [], missing_offers: [], descriptions: {},
      monitor: missingMonitor.videos[0], analytics: { measured_visits: 0, measured_affiliate_clicks: 0, confirmed_sales_attributed: 0, top_products: [] }
    }]
  };
  const html = renderVideoCommerceDashboardHtml(dashboard);
  assert.match(html, /data-video-publication-status="MISSING"/);
  assert.match(html, /VideoObject: niet gepubliceerd \(uploadDate ontbreekt\)/);
  assert.match(html, /data-warning-type="VIDEO_PUBLICATION_DATE_MISSING"/);
  const csv = buildVideoCommerceCsv(dashboard);
  assert.match(csv, /upload_date,upload_date_status,video_object_valid/);
  assert.match(csv, /,MISSING,no\r\n$/);
});
