/**
 * Video commerce analytics.
 *
 * Uses the existing first-party analytics rows and the existing commission
 * ledger. Reports measured clicks, video-attributed confirmed sales and
 * unattributed confirmed sales separately. It never turns a click into a sale
 * and never invents a video attribution that the stored report does not carry.
 */

import { getDatabaseConnection, getDatabaseHealthSnapshot } from '../databaseConfig.js';
import {
  loadCommissionLedger,
  summarizeCommissionLedger
} from './PartnerRevenueLedger.js';
import { getCommissionLedgerPath } from '../affiliate/AffiliateStoragePaths.js';
import { listVideoCommerceEntries } from '../video/VideoCommerceRegistry.js';

const VIDEO_EVENT_TYPES = Object.freeze([
  'instruction_video_open',
  'instruction_video_start',
  'instruction_video_followup_click',
  'affiliate_click',
  'machinegarage_affiliate_click',
  'part_search_after_video'
]);

export async function readVideoCommerceAnalyticsRows({ db = null, limit = 100000 } = {}) {
  let handle = db;
  let health = { connected: true, analyticsSchemaReady: true };
  try {
    if (!handle) {
      handle = getDatabaseConnection();
      health = getDatabaseHealthSnapshot();
    }
  } catch {
    return [];
  }
  if (!handle || (!health.analyticsSchemaReady && !health.connected) || typeof handle.all !== 'function') return [];
  try {
    const rows = await new Promise((resolve) => {
      handle.all(
        `SELECT event_type, model_slug, page_path, metadata_json, is_test, created_at FROM analytics_events WHERE event_type IN (${VIDEO_EVENT_TYPES.map(() => '?').join(',')}) ORDER BY id DESC LIMIT ${Math.max(1, Math.min(100000, Number(limit) || 100000))}`,
        VIDEO_EVENT_TYPES,
        (err, result) => resolve(err || !Array.isArray(result) ? null : result)
      );
    });
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

function parseMetadata(row) {
  try { return JSON.parse(row.metadata_json || '{}') || {}; } catch { return {}; }
}

function videoKeyForRow(row, metadata, entriesByKey, entriesById) {
  const byId = metadata.video_id ? entriesById.get(String(metadata.video_id)) : null;
  if (byId) return byId.video_key;
  const explicitKey = metadata.video_key ? String(metadata.video_key) : null;
  if (explicitKey && entriesByKey.has(explicitKey)) return explicitKey;
  const utmContent = metadata.utm_content ? String(metadata.utm_content) : null;
  if (utmContent && entriesByKey.has(utmContent)) return utmContent;
  return null;
}

function ledgerEntryMentionsVideo(entry, videoKey) {
  // Same 20-character placement token as buildAffiliateSubId uses.
  const token = `video-${String(videoKey || '')}`.slice(0, 20);
  const strings = [];
  const visit = (value, depth = 0) => {
    if (depth > 3 || value == null) return;
    if (typeof value === 'string') strings.push(value.toLowerCase());
    else if (Array.isArray(value)) value.slice(0, 20).forEach((item) => visit(item, depth + 1));
    else if (typeof value === 'object') Object.values(value).slice(0, 40).forEach((item) => visit(item, depth + 1));
  };
  visit(entry);
  return strings.some((text) => text.includes(token));
}

/**
 * Build per-video, per-product, per-marketplace and per-topic metrics.
 */
export function buildVideoCommerceAnalytics({
  rows = [],
  resolvedVideos = [],
  ledgerPath = null,
  now = new Date()
} = {}) {
  const entries = listVideoCommerceEntries();
  const entriesByKey = new Map(entries.map((entry) => [entry.video_key, entry]));
  const entriesById = new Map(entries.filter((entry) => entry.youtube_id).map((entry) => [entry.youtube_id, entry]));

  const videos = new Map();
  const resolvedByKey = new Map((resolvedVideos || []).map((resolved) => [resolved.video_key, resolved]));
  const ensureVideo = (key) => {
    if (!videos.has(key)) {
      const entry = entriesByKey.get(key);
      videos.set(key, {
        video_key: key,
        youtube_id: entry?.youtube_id || null,
        topic: entry?.topic || null,
        registered: entry?.registered === true,
        measured_visits: 0,
        measured_video_starts: 0,
        measured_followup_clicks: 0,
        measured_affiliate_clicks: 0,
        clicks_by_product: {},
        clicks_by_marketplace: {},
        clicks_by_market: {},
        clicks_by_placement: {},
        clicks_by_offer_type: {},
        traffic_sources: {},
        confirmed_sales_attributed: 0,
        confirmed_commission_eur_attributed: 0,
        conversion_attribution: 'NOT_ATTRIBUTABLE'
      });
    }
    return videos.get(key);
  };
  // Every registered video appears, even with zero traffic (honest zero).
  for (const resolved of resolvedVideos || []) ensureVideo(resolved.video_key);

  const productNames = new Map();
  for (const resolved of resolvedVideos || []) {
    for (const product of [...(resolved.primary_products || []), ...(resolved.additional_products || [])]) {
      productNames.set(product.part_number, product.name);
    }
  }

  let measuredClicksTotal = 0;
  let attributedClicksTotal = 0;
  let unattributedClicksTotal = 0;
  let testEventsIgnored = 0;

  for (const row of rows) {
    if (Number(row.is_test) === 1) { testEventsIgnored += 1; continue; }
    const metadata = parseMetadata(row);
    const eventType = String(row.event_type || '');
    if (eventType === 'affiliate_click') {
      measuredClicksTotal += 1;
      const key = videoKeyForRow(row, metadata, entriesByKey, entriesById);
      if (!key) { unattributedClicksTotal += 1; continue; }
      attributedClicksTotal += 1;
      const bucket = ensureVideo(key);
      bucket.measured_affiliate_clicks += 1;
      const partNumber = metadata.part_number || metadata.product_id?.replace(/^stihl:/, '') || 'unknown';
      bucket.clicks_by_product[partNumber] = (bucket.clicks_by_product[partNumber] || 0) + 1;
      const marketplace = String(metadata.marketplace || 'unknown').toLowerCase();
      bucket.clicks_by_marketplace[marketplace] = (bucket.clicks_by_marketplace[marketplace] || 0) + 1;
      const market = String(metadata.delivery_market || metadata.market || 'unknown').toUpperCase();
      bucket.clicks_by_market[market] = (bucket.clicks_by_market[market] || 0) + 1;
      const placement = String(metadata.placement || 'unknown').toLowerCase();
      bucket.clicks_by_placement[placement] = (bucket.clicks_by_placement[placement] || 0) + 1;
      const offerType = String(metadata.offer_type || 'unknown');
      bucket.clicks_by_offer_type[offerType] = (bucket.clicks_by_offer_type[offerType] || 0) + 1;
      const trafficSource = String(metadata.traffic_source || 'internal').toLowerCase();
      bucket.traffic_sources[trafficSource] = (bucket.traffic_sources[trafficSource] || 0) + 1;
      continue;
    }
    if (eventType === 'instruction_video_open' || eventType === 'instruction_video_start' || eventType === 'instruction_video_followup_click' || eventType === 'part_search_after_video') {
      const key = videoKeyForRow(row, metadata, entriesByKey, entriesById);
      if (!key) continue;
      const bucket = ensureVideo(key);
      if (eventType === 'instruction_video_open') {
        bucket.measured_visits += 1;
        const source = String(metadata.traffic_source || 'internal').toLowerCase();
        bucket.traffic_sources[source] = (bucket.traffic_sources[source] || 0) + 1;
      } else if (eventType === 'instruction_video_start') bucket.measured_video_starts += 1;
      else bucket.measured_followup_clicks += 1;
    }
  }

  // Commission ledger: only attribute a confirmed sale when the stored report
  // itself carries the video placement token in its custom/sub ID.
  const ledger = loadCommissionLedger(ledgerPath || getCommissionLedgerPath());
  const commissionSummary = summarizeCommissionLedger({ ledger, now });
  let attributedSales = 0;
  let attributedCommission = 0;
  for (const entry of ledger.entries || []) {
    const confirmed = !['CANCELLED', 'RETURNED', 'ORDERED_UNSHIPPED'].includes(String(entry.status || '').toUpperCase());
    if (!confirmed) continue;
    const items = Number(entry.confirmed_items ?? entry.shipped_items ?? entry.ordered_items ?? 0);
    if (!(items > 0)) continue;
    for (const [key, bucket] of videos.entries()) {
      if (!ledgerEntryMentionsVideo(entry, key)) continue;
      bucket.confirmed_sales_attributed += items;
      const commission = Number(entry.commission_eur ?? 0);
      if (Number.isFinite(commission)) {
        bucket.confirmed_commission_eur_attributed = Number((bucket.confirmed_commission_eur_attributed + commission).toFixed(2));
        attributedCommission += commission;
      }
      attributedSales += items;
      bucket.conversion_attribution = 'VIDEO_SUBID_ATTRIBUTED';
    }
  }
  const confirmedSalesTotal = commissionSummary.overall?.confirmed_sales ?? commissionSummary.confirmed_sales ?? null;
  const unattributedSales = Number.isFinite(Number(confirmedSalesTotal))
    ? Math.max(0, Number(confirmedSalesTotal) - attributedSales)
    : null;

  const videoList = [...videos.values()].map((bucket) => {
    const topProducts = Object.entries(bucket.clicks_by_product)
      .map(([partNumber, clicks]) => ({ part_number: partNumber, product_name: productNames.get(partNumber) || null, clicks }))
      .sort((a, b) => b.clicks - a.clicks || a.part_number.localeCompare(b.part_number))
      .slice(0, 5);
    const resolved = resolvedByKey.get(bucket.video_key);
    const linkedProducts = resolved
      ? [...(resolved.primary_products || []), ...(resolved.additional_products || [])].length
      : 0;
    return { ...bucket, top_products: topProducts, linked_products: linkedProducts };
  });

  const byMarketplace = {};
  const byTopic = {};
  for (const bucket of videoList) {
    for (const [marketplace, clicks] of Object.entries(bucket.clicks_by_marketplace)) {
      byMarketplace[marketplace] = (byMarketplace[marketplace] || 0) + clicks;
    }
    const topic = bucket.topic || 'unknown';
    byTopic[topic] = byTopic[topic] || { video_clicks: 0, visits: 0, videos: 0, confirmed_sales_attributed: 0 };
    byTopic[topic].video_clicks += bucket.measured_affiliate_clicks;
    byTopic[topic].visits += bucket.measured_visits;
    byTopic[topic].videos += 1;
    byTopic[topic].confirmed_sales_attributed += bucket.confirmed_sales_attributed;
  }

  return {
    schema_version: 1,
    generated_at: (now instanceof Date ? now : new Date(now)).toISOString(),
    videos: videoList,
    marketplace_clicks: byMarketplace,
    topic_performance: byTopic,
    totals: {
      measured_clicks: measuredClicksTotal,
      attributed_video_clicks: attributedClicksTotal,
      unattributed_clicks: unattributedClicksTotal,
      test_events_ignored: testEventsIgnored,
      confirmed_sales_from_existing_reports: confirmedSalesTotal ?? null,
      confirmed_sales_video_attributed: attributedSales,
      confirmed_sales_not_attributable_to_video: unattributedSales,
      confirmed_commission_eur_video_attributed: Number(attributedCommission.toFixed(2)),
      commission_report_status: commissionSummary.overall?.data_status || commissionSummary.data_status || 'UNKNOWN',
      conversion_attribution_status: attributedSales > 0 ? 'PARTIAL_VIDEO_SUBID_ATTRIBUTED' : 'NOT_ATTRIBUTABLE_TO_VIDEO'
    },
    definitions: {
      measured_click: 'Een opgeslagen first-party affiliate_click van een bezoeker (geen bevestigde verkoop).',
      confirmed_sale: 'Een bevestigde verkoop uit de bestaande commissie-ledger, alleen per video toegerekend als het rapport zelf de video-subid bevat.',
      not_attributable: 'Verkopen zonder video-subid in het bestaande rapport worden nooit aan een video toegerekend.'
    }
  };
}
