/**
 * Centralized Persistent Analytics Engine & Whitelisted Metadata Architecture for STIHLDecoder.nl
 * Phase 32B Production Analytics, SQLite Persistence & Render Disk Migration
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getDatabaseConnection, getDatabaseHealthSnapshot, isPersistentDiskActive } from '../databaseConfig.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const jsonPath = path.join(__dirname, '..', '..', 'data', 'stihl_database.json');

export const SEO_CONTENT_FREEZE = 'ACTIVE';

export const EVENT_TYPES = {
  DECODER_USED: 'decoder_used',
  MODEL_IDENTIFIED: 'model_identified',
  VALUATION_STARTED: 'valuation_started',
  VALUATION_COMPLETED: 'valuation_completed',
  PASSPORT_VIEW: 'passport_view',
  PASSPORT_STARTED: 'passport_started',
  PASSPORT_CREATED: 'passport_created',
  PASSPORT_PRO_VIEW: 'passport_pro_view',
  PASSPORT_PRO_CLICK: 'passport_pro_click',
  MACHINE_ADDED: 'machine_added',
  SERIAL_ADDED_TO_MACHINE: 'serial_added_to_machine',
  IDENTITY_CONFLICT_DETECTED: 'identity_conflict_detected',
  MAINTENANCE_ADDED: 'maintenance_added',
  RECOMMENDATION_VIEWED: 'recommendation_viewed',
  AFFILIATE_OFFER_IMPRESSION: 'affiliate_offer_impression',
  AFFILIATE_OFFER_CLICK: 'affiliate_offer_click',
  PART_SEARCH: 'part_search',
  AFFILIATE_CLICK: 'affiliate_click',
  REPAIR_LEAD_STARTED: 'repair_lead_started',
  REPAIR_LEAD_COMPLETED: 'repair_lead_completed',
  SELL_LEAD_STARTED: 'sell_lead_started',
  SELL_LEAD_COMPLETED: 'sell_lead_completed',
  COMPARISON_VIEWED: 'comparison_viewed',
  INTERNAL_MODEL_SEARCH: 'internal_model_search',
  PART_PAGE_VIEW: 'part_page_view',
  MACHINE_TO_PART_CLICK: 'machine_to_part_click',
  MODEL_TO_PART_CLICK: 'model_to_part_click',
  PART_TO_MODEL_CLICK: 'part_to_model_click',
  PARTS_SEARCH_RESULTS: 'parts_search_results',
  PARTS_SEARCH_NO_RESULTS: 'parts_search_no_results',
  AMAZON_SEARCH_FALLBACK_CLICK: 'amazon_search_fallback_click',
  AMAZON_VERIFIED_PRODUCT_CLICK: 'amazon_verified_product_click',
  EBAY_SEARCH_FALLBACK_CLICK: 'ebay_search_fallback_click',
  EBAY_VERIFIED_PRODUCT_CLICK: 'ebay_verified_product_click',
  MODEL_PAGE_VIEW: 'model_page_view'
};

export const WHITELISTED_METADATA_KEYS = [
  'model_slug',
  'category',
  'source_page',
  'destination_type',
  'condition',
  'experiment_variant',
  'part_category',
  'pairSlug',
  'model',
  'recommendation_type',
  'compatibility_status',
  'conflict_type',
  'provider',
  'part_number',
  'offer_type',
  'asin_if_known',
  'page_path',
  'destination_url',
  'marketplace',
  'product_verified',
  'seo_tier',
  'commercial_tier',
  'match_type',
  'query_variant',
  'result_count',
  'query_type',
  'has_model_filter',
  'search_query_normalized',
  'matched_model',
  'section_context',
  'wave_identifier',
  'placement',
  'device_type',
  'is_mobile',
  'click_target',
  'offer_reference',
  'offer_position',
  'link_type',
  'is_genuine_oem',
  'package_class',
  'revenue_status',
  'event_id',
  'automation_reason',
  'visibility_state'
];

const BOT_USER_AGENTS_REGEX = /googlebot|bingbot|yandexbot|ahrefsbot|semrushbot|baiduspider|playwright|headlesschrome|internal-test|lighthouse/i;

export function isBotUserAgent(userAgent = '') {
  return BOT_USER_AGENTS_REGEX.test(userAgent);
}

export function trackEvent(eventType, metadata = {}, reqUserAgent = '', isTest = false) {
  const validEvents = Object.values(EVENT_TYPES);
  if (!validEvents.includes(eventType)) {
    console.warn(`[AnalyticsTracker] Unknown eventType: ${eventType}`);
    return;
  }

  // 1. Bot Filtering (allow explicit test events with isTest=true to pass)
  const isBot = isBotUserAgent(reqUserAgent || metadata.userAgent || '');
  if (isBot && !isTest) {
    if (process.env.STIHL_AUDIT_SILENT_EVENTS !== '1') {
      console.log(`[EventTracked-BotFiltered] ${eventType} ignored`);
    }
    return { status: 'BOT_FILTERED' };
  }

  // 2. Strict Whitelisted Metadata Sanitization
  const cleanMetadata = {};
  Object.keys(metadata).forEach(key => {
    if (WHITELISTED_METADATA_KEYS.includes(key)) {
      cleanMetadata[key] = metadata[key];
    }
  });

  const eventId = metadata.event_id || `evt_${Date.now()}_${Math.random().toString(36).substr(2, 7)}`;
  const modelSlug = cleanMetadata.model_slug || cleanMetadata.model || null;
  const pagePath = cleanMetadata.source_page || cleanMetadata.page_path || '/';
  const metadataJson = JSON.stringify(cleanMetadata);
  const createdAt = new Date().toISOString();
  const db = getDatabaseConnection();
  const dbHealth = getDatabaseHealthSnapshot();
  if (!db || (!dbHealth.analyticsSchemaReady && !dbHealth.connected)) {
    console.warn('[AnalyticsTracker] SQLite analytics unavailable or schema not ready.');
    return {
      status: 'UNAVAILABLE',
      eventId,
      eventType,
      metadata: cleanMetadata,
      reason: db ? 'SCHEMA_NOT_READY' : 'NO_DATABASE_CONNECTION'
    };
  }

  try {
    db.run(
      `INSERT OR IGNORE INTO analytics_events (event_id, event_type, model_slug, page_path, metadata_json, is_test, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [eventId, eventType, modelSlug, pagePath, metadataJson, isTest ? 1 : 0, createdAt],
      (err) => {
        if (err) console.error('⚠️ SQLite event insert error:', err.message);
      }
    );
  } catch (err) {
    console.warn('⚠️ SQLite analytics write failed:', err.message);
    return {
      status: 'DB_WRITE_ERROR',
      eventId,
      eventType,
      metadata: cleanMetadata,
      reason: err.message
    };
  }

  console.log(`[EventTracked-Persistent] ${eventType}`, metadataJson);
  return { status: 'QUEUED', eventId, eventType, metadata: cleanMetadata, isTest };
}

function readAnalyticsEventsFromJson() {
  try {
    if (fs.existsSync(jsonPath)) {
      const dbJson = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
      return dbJson.analytics_events || [];
    }
  } catch (e) {}
  return [];
}

export function logStihlEvent(eventName, payload = {}, reqUserAgent = '', isTest = false) {
  return trackEvent(eventName, payload, reqUserAgent, isTest);
}

export function getConversionDashboardMetrics() {
  let events = readAnalyticsEventsFromJson();
  const dbHealth = getDatabaseHealthSnapshot();
  const persistentActive = isPersistentDiskActive();

  const prodEvents = events.filter(e => !e.is_test);
  const count = (type) => prodEvents.filter(e => e.event_type === type).length;

  const decoderUses = count(EVENT_TYPES.DECODER_USED);
  const modelsIdentified = count(EVENT_TYPES.MODEL_IDENTIFIED);
  const valuationStarts = count(EVENT_TYPES.VALUATION_STARTED);
  const passportStarts = count(EVENT_TYPES.PASSPORT_STARTED);
  const passportCreations = count(EVENT_TYPES.PASSPORT_CREATED);
  const proViews = count(EVENT_TYPES.PASSPORT_PRO_VIEW);
  const proClicks = count(EVENT_TYPES.PASSPORT_PRO_CLICK);
  const affiliateClicks = count(EVENT_TYPES.AFFILIATE_CLICK);
  const repairLeads = count(EVENT_TYPES.REPAIR_LEAD_COMPLETED);
  const sellLeads = count(EVENT_TYPES.SELL_LEAD_COMPLETED);

  return {
    status: prodEvents.length > 0 ? 'REAL_PRODUCTION_DATA' : 'NO_PRODUCTION_DATA_YET',
    databasePersistence: persistentActive ? 'PERSISTENT_DISK' : 'EPHEMERAL_FILESYSTEM (Render container storage resets on rebuild)',
    persistentDiskActive: persistentActive,
    databaseHealth: dbHealth.analyticsSchemaReady ? 'READY' : 'MIGRATION_REQUIRED',
    seoFreezeStatus: SEO_CONTENT_FREEZE,
    totalProductionEvents: prodEvents.length,
    totalTestEvents: events.filter(e => e.is_test).length,
    decoderUses,
    modelsIdentified,
    valuationStarts,
    passportStarts,
    passportCreations,
    proViews,
    proClicks,
    affiliateClicks,
    repairLeads,
    sellLeads,
    realRevenueEur: '0.00',
    message: prodEvents.length === 0 ? 'Waiting for live production data (0 real events logged)' : 'Real live production data active'
  };
}

export function getContentGapReport(databaseModels = []) {
  let events = readAnalyticsEventsFromJson();

  const prodEvents = events.filter(e => !e.is_test);
  const searches = prodEvents.filter(e => e.event_type === EVENT_TYPES.INTERNAL_MODEL_SEARCH || e.event_type === EVENT_TYPES.MODEL_IDENTIFIED);

  const searchMap = new Map();
  searches.forEach(e => {
    try {
      const meta = JSON.parse(e.metadata_json || '{}');
      const model = (meta.model_slug || meta.model || '').toUpperCase().trim();
      if (model && !/^\d{9}$/.test(model)) {
        searchMap.set(model, (searchMap.get(model) || 0) + 1);
      }
    } catch (err) {}
  });

  const publishedNames = new Set((databaseModels || []).map(m => m.model_name.toUpperCase()));
  const unmapped = Array.from(searchMap.entries())
    .map(([query, count]) => ({ query, count, hasPage: publishedNames.has(query) }))
    .filter(s => !s.hasPage)
    .sort((a, b) => b.count - a.count);

  return {
    dataProvenance: prodEvents.length > 0 ? 'REAL_PRODUCTION_DATA' : 'NO_DATA_YET',
    totalRecordedSearches: searches.length,
    topUnmappedModelSearches: unmapped.slice(0, 10)
  };
}

function summarizeAnalyticsRows(rows = []) {
  const realRows = [];
  const testRows = [];
  for (const r of rows) {
    if (Number(r.is_test) === 1 || r.is_test === true) testRows.push(r);
    else realRows.push(r);
  }

  const countMap = (arr, fn) => {
    const m = new Map();
    for (const item of arr) {
      const key = fn(item);
      if (!key) continue;
      m.set(key, (m.get(key) || 0) + 1);
    }
    return Object.fromEntries([...m.entries()].sort((a, b) => b[1] - a[1]));
  };

  const parsedRealClicks = [];
  for (const r of realRows) {
    if (r.event_type !== EVENT_TYPES.AFFILIATE_CLICK) continue;
    let meta = {};
    try { meta = JSON.parse(r.metadata_json || '{}'); } catch {}
    parsedRealClicks.push({ row: r, meta });
  }

  const parsedTestClicks = [];
  for (const r of testRows) {
    if (r.event_type !== EVENT_TYPES.AFFILIATE_CLICK) continue;
    let meta = {};
    try { meta = JSON.parse(r.metadata_json || '{}'); } catch {}
    parsedTestClicks.push({ row: r, meta });
  }

  const topEntries = (arr, fn, limit = 15) => {
    const m = new Map();
    for (const item of arr) {
      const k = fn(item);
      if (!k) continue;
      m.set(k, (m.get(k) || 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([key, count]) => ({ key, count }));
  };

  const countRealType = (type) => realRows.filter(r => r.event_type === type).length;

  const isGermanRow = (r, meta) => {
    const page = String(meta?.page_path || r.page_path || '');
    const mkt = String(meta?.market || '').toUpperCase();
    const lang = String(meta?.language || '').toLowerCase();
    return page === '/de' || page.startsWith('/de/') || mkt === 'DE' || lang.startsWith('de');
  };

  const marketStats = {
    nl: { model_views: 0, part_views: 0, affiliate_clicks: 0, direct_offer_clicks: 0, search_fallback_clicks: 0 },
    de: { model_views: 0, part_views: 0, affiliate_clicks: 0, direct_offer_clicks: 0, search_fallback_clicks: 0 }
  };
  const pageViewsByPath = new Map();
  const pageClicksByPath = new Map();

  for (const r of realRows) {
    let meta = {};
    if (r.metadata_json) {
      try { meta = JSON.parse(r.metadata_json || '{}'); } catch {}
    }
    const bucket = isGermanRow(r, meta) ? marketStats.de : marketStats.nl;
    const pPath = String(meta?.page_path || r.page_path || '').trim();
    if (r.event_type === EVENT_TYPES.MODEL_PAGE_VIEW) {
      bucket.model_views += 1;
      if (pPath) pageViewsByPath.set(pPath, (pageViewsByPath.get(pPath) || 0) + 1);
    } else if (r.event_type === EVENT_TYPES.PART_PAGE_VIEW) {
      bucket.part_views += 1;
      if (pPath) pageViewsByPath.set(pPath, (pageViewsByPath.get(pPath) || 0) + 1);
    } else if (r.event_type === EVENT_TYPES.AFFILIATE_CLICK) {
      bucket.affiliate_clicks += 1;
      if (meta?.link_type === 'DIRECT_OFFER') bucket.direct_offer_clicks += 1;
      else if (meta?.link_type === 'SEARCH_FALLBACK') bucket.search_fallback_clicks += 1;
      if (pPath) pageClicksByPath.set(pPath, (pageClicksByPath.get(pPath) || 0) + 1);
    }
  }

  for (const bucket of [marketStats.nl, marketStats.de]) {
    const views = bucket.model_views + bucket.part_views;
    bucket.total_content_views = views;
    bucket.ctr_pct = views > 0 ? Number(((bucket.affiliate_clicks / views) * 100).toFixed(2)) : null;
  }

  const pageCtrBreakdown = [...new Set([...pageClicksByPath.keys(), ...pageViewsByPath.keys()])]
    .map((pagePath) => {
      const views = pageViewsByPath.get(pagePath) || 0;
      const clicks = pageClicksByPath.get(pagePath) || 0;
      return {
        page_path: pagePath,
        market: pagePath.startsWith('/de/') ? 'DE' : 'NL',
        views,
        clicks,
        ctr_pct: views > 0 ? Number(((clicks / views) * 100).toFixed(2)) : null
      };
    })
    .filter(x => x.clicks > 0)
    .sort((a, b) => b.clicks - a.clicks || b.views - a.views)
    .slice(0, 15);

  return {
    schema_version: 'wave7-analytics-summary-v1',
    generatedAt: new Date().toISOString(),
    revenue_status: 'OUTBOUND_CLICK_UNCONFIRMED',
    revenue_note: 'Uitgaande kliks zijn nog niet bevestigde commissies; geen PII opgeslagen.',
    totals: {
      total_events: rows.length,
      real_production_events: realRows.length,
      test_or_bot_events: testRows.length,
      real_affiliate_clicks: parsedRealClicks.length,
      test_affiliate_clicks: parsedTestClicks.length,
      real_decoder_uses: countRealType(EVENT_TYPES.DECODER_USED),
      real_part_page_views: countRealType(EVENT_TYPES.PART_PAGE_VIEW),
      real_model_page_views: countRealType(EVENT_TYPES.MODEL_PAGE_VIEW)
    },
    by_market: marketStats,
    real_clicks_breakdown: {
      by_provider: countMap(parsedRealClicks, x => x.meta.provider || 'unknown'),
      by_marketplace: countMap(parsedRealClicks, x => x.meta.marketplace || 'unknown'),
      by_link_type: countMap(parsedRealClicks, x => x.meta.link_type || 'UNKNOWN'),
      by_offer_position: countMap(parsedRealClicks, x => x.meta.offer_position != null ? String(x.meta.offer_position) : 'unspecified'),
      by_oem_status: countMap(parsedRealClicks, x => x.meta.is_genuine_oem === true ? 'ORIGINAL_OEM' : (x.meta.is_genuine_oem === false ? 'AFTERMARKET' : 'UNKNOWN')),
      top_models: topEntries(parsedRealClicks, x => x.meta.model || x.row.model_slug || null, 15),
      top_parts: topEntries(parsedRealClicks, x => x.meta.part_number || null, 15),
      top_pages: topEntries(parsedRealClicks, x => x.meta.page_path || x.row.page_path || null, 15),
      top_pages_with_ctr: pageCtrBreakdown
    }
  };
}

/**
 * Zero-PII aggregated summary of analytics_events separating real production
 * clicks (is_test = 0) from test/automated traffic (is_test = 1).
 */
export async function getOutboundTelemetrySummary() {
  const db = getDatabaseConnection();
  const dbHealth = getDatabaseHealthSnapshot();
  if (db && (dbHealth.analyticsSchemaReady || dbHealth.connected) && typeof db.all === 'function') {
    try {
      const rows = await new Promise((resolve) => {
        db.all(
          `SELECT event_type, model_slug, page_path, metadata_json, is_test, created_at FROM analytics_events ORDER BY id DESC LIMIT 25000`,
          [],
          (err, result) => resolve(err || !Array.isArray(result) ? null : result)
        );
      });
      if (Array.isArray(rows)) {
        return { ...summarizeAnalyticsRows(rows), source: 'sqlite_analytics_events' };
      }
    } catch {
      // Fallback safely below
    }
  }
  const jsonRows = readAnalyticsEventsFromJson();
  return { ...summarizeAnalyticsRows(jsonRows), source: jsonRows.length > 0 ? 'json_fallback' : 'empty' };
}
