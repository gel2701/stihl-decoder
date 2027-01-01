/**
 * Centralized Persistent Analytics Engine & Whitelisted Metadata Architecture for STIHLDecoder.nl
 * Phase 32B Production Analytics, SQLite Persistence & Render Disk Migration
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getDatabaseConnection, getDatabaseHealthSnapshot, isPersistentDiskActive } from '../databaseConfig.js';
import { summarizeCommissionLedger } from '../analytics/PartnerRevenueLedger.js';
import { aggregateUserDemandRows, USER_DEMAND_EVENT_TYPES } from '../affiliate/UserDemandSignal.js';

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
  PASSPORT_EXPORTED: 'passport_exported',
  PASSPORT_PRO_VIEW: 'passport_pro_view',
  PASSPORT_PRO_CLICK: 'passport_pro_click',
  MACHINE_ADDED: 'machine_added',
  SERIAL_ADDED_TO_MACHINE: 'serial_added_to_machine',
  IDENTITY_CONFLICT_DETECTED: 'identity_conflict_detected',
  MAINTENANCE_ADDED: 'maintenance_added',
  MAINTENANCE_PLAN_CREATED: 'maintenance_plan_created',
  MAINTENANCE_COMPLETED: 'maintenance_completed',
  REPAIR_HISTORY_SAVED: 'repair_history_saved',
  MAINTENANCE_PART_CLICK: 'maintenance_part_click',
  MACHINEGARAGE_OPENED: 'machinegarage_opened',
  MACHINEGARAGE_CALENDAR_EXPORT: 'machinegarage_calendar_export',
  MACHINEGARAGE_PARTS_CLICK: 'machinegarage_parts_click',
  MACHINEGARAGE_AFFILIATE_CLICK: 'machinegarage_affiliate_click',
  MACHINEGARAGE_PART_SAVED: 'machinegarage_part_saved',
  MACHINEGARAGE_PART_WATCH: 'machinegarage_part_watch',
  MACHINEGARAGE_WATCH_AVAILABILITY: 'machinegarage_watch_availability',
  RETURNING_VISITOR: 'returning_visitor',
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
  MODEL_PARTS_PAGE_VIEW: 'model_parts_page_view',
  MACHINE_TO_PART_CLICK: 'machine_to_part_click',
  MODEL_TO_PART_CLICK: 'model_to_part_click',
  PART_TO_MODEL_CLICK: 'part_to_model_click',
  PARTS_SEARCH_RESULTS: 'parts_search_results',
  PARTS_SEARCH_NO_RESULTS: 'parts_search_no_results',
  AMAZON_SEARCH_FALLBACK_CLICK: 'amazon_search_fallback_click',
  AMAZON_VERIFIED_PRODUCT_CLICK: 'amazon_verified_product_click',
  EBAY_SEARCH_FALLBACK_CLICK: 'ebay_search_fallback_click',
  EBAY_VERIFIED_PRODUCT_CLICK: 'ebay_verified_product_click',
  MODEL_PAGE_VIEW: 'model_page_view',
  INSTRUCTION_VIDEO_OPEN: 'instruction_video_open',
  INSTRUCTION_VIDEO_START: 'instruction_video_start',
  INSTRUCTION_VIDEO_FOLLOWUP_CLICK: 'instruction_video_followup_click',
  SERIAL_SEARCH_AFTER_VIDEO: 'serial_search_after_video',
  PART_SEARCH_AFTER_VIDEO: 'part_search_after_video',
  START_DIAGNOSIS_STARTED: 'start_diagnosis_started',
  START_DIAGNOSIS_SYMPTOM_SELECTED: 'start_diagnosis_symptom_selected',
  START_DIAGNOSIS_CAUSE_SELECTED: 'start_diagnosis_cause_selected',
  START_DIAGNOSIS_MACHINE_SELECTED: 'start_diagnosis_machine_selected',
  START_DIAGNOSIS_PART_SEARCH: 'start_diagnosis_part_search',
  PARTS_SEARCH: 'parts_search',
  PARTS_SEARCH_SUCCESS: 'parts_search_success',
  PARTS_DIAGRAM_OPEN: 'parts_diagram_open',
  PARTS_DIAGRAM_POSITION_CLICK: 'parts_diagram_position_click',
  PARTS_VISUAL_TYPE_CLICK: 'parts_visual_type_click',
  PART_DETAIL_VIEW: 'part_detail_view',
  BUY_OPTIONS_VIEW: 'buy_options_view',
  PASSPORT_START: 'passport_start',
  PASSPORT_COMPLETE: 'passport_complete',
  EXTERNAL_LINK_CLICK: 'external_link_click'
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
  'matched_part_numbers',
  'direct_buy_available',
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
  'offer_id',
  'product_class',
  'page_type',
  'event_id',
  'automation_reason',
  'visibility_state',
  'site_language',
  'market',
  'locale',
  'visitor_country',
  'visitor_country_source',
  'action_context',
  'video_id',
  'video_key',
  'video_placement',
  'video_topic',
  'product_id',
  'delivery_market',
  'traffic_source',
  'after_video',
  'has_official_intervals',
  'diagnosis_symptom',
  'diagnosis_cause',
  'diagnosis_part_group',
  'after_diagnosis',
  'variant',
  'engine_technology',
  'result_status',
  'diagram_position',
  'placement',
  'partner',
  'external_destination'
];

const BOT_USER_AGENTS_REGEX = /googlebot|bingbot|yandexbot|ahrefsbot|semrushbot|baiduspider|playwright|headlesschrome|internal-test|lighthouse/i;

export function isBotUserAgent(userAgent = '') {
  return BOT_USER_AGENTS_REGEX.test(userAgent);
}

let telemetrySummaryCache = null;
const TELEMETRY_CACHE_TTL_MS = 30000;

export function invalidateTelemetrySummaryCache() {
  telemetrySummaryCache = null;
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
    invalidateTelemetrySummaryCache();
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

export function summarizeAnalyticsRows(rows = [], options = {}) {
  const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
  const realRows = [];
  const testRows = [];
  for (const r of rows) {
    if (Number(r.is_test) === 1 || r.is_test === true) testRows.push(r);
    else realRows.push(r);
  }

  const parseMeta = (r) => {
    if (!r?.metadata_json) return {};
    try { return JSON.parse(r.metadata_json || '{}'); } catch { return {}; }
  };

  const countMap = (arr, fn) => {
    const m = new Map();
    for (const item of arr) {
      const key = fn(item);
      if (!key) continue;
      m.set(key, (m.get(key) || 0) + 1);
    }
    return Object.fromEntries([...m.entries()].sort((a, b) => b[1] - a[1]));
  };

  const isDirectClickMeta = (meta = {}) => {
    const lt = String(meta.link_type || '').toUpperCase();
    if (lt === 'SEARCH_FALLBACK') return false;
    if (lt === 'DIRECT_OFFER' || lt === 'DIRECT_ASIN' || lt === 'DIRECT_EBAY_ITEM') return true;
    return meta.product_verified === true;
  };

  const resolveSiteLanguage = (r, meta) => {
    const sl = String(meta?.site_language || meta?.locale || meta?.language || '').toLowerCase();
    const page = String(meta?.page_path || r.page_path || '');
    if (page === '/de' || page.startsWith('/de/') || sl.startsWith('de')) return 'de';
    return 'nl';
  };

  const resolveVisitorCountry = (meta) => {
    const raw = String(meta?.visitor_country || '').trim().toUpperCase();
    return (/^[A-Z]{2}$/.test(raw) && raw !== 'XX' && raw !== 'T1') ? raw : 'UNKNOWN';
  };

  const parsedRealEvents = realRows.map((row) => ({ row, meta: parseMeta(row), ts: Date.parse(row.created_at || '') }));
  const parsedRealClicks = parsedRealEvents.filter((x) => x.row.event_type === EVENT_TYPES.AFFILIATE_CLICK);
  const userDemandIntelligence = aggregateUserDemandRows(realRows, {
    buyableByMarket: options.buyableByMarket || null
  });

  const parsedTestClicks = [];
  for (const r of testRows) {
    if (r.event_type !== EVENT_TYPES.AFFILIATE_CLICK) continue;
    parsedTestClicks.push({ row: r, meta: parseMeta(r) });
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
    const lang = String(meta?.site_language || meta?.language || meta?.locale || '').toLowerCase();
    return page === '/de' || page.startsWith('/de/') || mkt === 'DE' || lang.startsWith('de');
  };

  const marketStats = {
    nl: { model_views: 0, model_parts_views: 0, part_views: 0, affiliate_clicks: 0, direct_offer_clicks: 0, search_fallback_clicks: 0 },
    de: { model_views: 0, model_parts_views: 0, part_views: 0, affiliate_clicks: 0, direct_offer_clicks: 0, search_fallback_clicks: 0 }
  };
  const pageViewsByPath = new Map();
  const pageClicksByPath = new Map();
  const pageTypeStats = {
    model: { label: 'Modelpagina', views: 0, clicks: 0 },
    model_parts: { label: 'Model-onderdelenpagina', views: 0, clicks: 0 },
    part_detail: { label: 'Onderdeeldetailpagina', views: 0, clicks: 0 },
    decoder_passport: { label: 'Decoder & Machinepaspoort', views: 0, clicks: 0 }
  };
  const modelCtrMap = new Map();
  const touchModelCtr = (modelKey) => {
    const clean = String(modelKey || '').trim();
    if (!clean) return null;
    const norm = clean.toLowerCase();
    if (!modelCtrMap.has(norm)) modelCtrMap.set(norm, { model: clean, views: 0, clicks: 0 });
    return modelCtrMap.get(norm);
  };
  const classifyPageTypeFromPath = (pPath = '', eventType = '') => {
    if (eventType === EVENT_TYPES.MODEL_PARTS_PAGE_VIEW || /\/(onderdelen|ersatzteile)\/?$/i.test(pPath)) return 'model_parts';
    if (eventType === EVENT_TYPES.PART_PAGE_VIEW || pPath.startsWith('/onderdeelnummer/') || pPath.startsWith('/de/ersatzteilnummer/')) return 'part_detail';
    if (eventType === EVENT_TYPES.PASSPORT_VIEW || eventType === EVENT_TYPES.DECODER_USED || /paspoort|maschinenpass|seriennummer|^\/$|^\/de\/?$/i.test(pPath)) return 'decoder_passport';
    return 'model';
  };

  for (const { row: r, meta } of parsedRealEvents) {
    const bucket = isGermanRow(r, meta) ? marketStats.de : marketStats.nl;
    const pPath = String(meta?.page_path || r.page_path || '').trim();
    const modelName = meta?.model || r.model_slug || null;
    if (r.event_type === EVENT_TYPES.MODEL_PAGE_VIEW) {
      bucket.model_views += 1;
      pageTypeStats.model.views += 1;
      if (pPath) pageViewsByPath.set(pPath, (pageViewsByPath.get(pPath) || 0) + 1);
      const mc = touchModelCtr(modelName);
      if (mc) mc.views += 1;
    } else if (r.event_type === EVENT_TYPES.MODEL_PARTS_PAGE_VIEW) {
      bucket.model_parts_views += 1;
      pageTypeStats.model_parts.views += 1;
      if (pPath) pageViewsByPath.set(pPath, (pageViewsByPath.get(pPath) || 0) + 1);
      const mc = touchModelCtr(modelName);
      if (mc) mc.views += 1;
    } else if (r.event_type === EVENT_TYPES.PART_PAGE_VIEW) {
      bucket.part_views += 1;
      pageTypeStats.part_detail.views += 1;
      if (pPath) pageViewsByPath.set(pPath, (pageViewsByPath.get(pPath) || 0) + 1);
    } else if (r.event_type === EVENT_TYPES.PASSPORT_VIEW || r.event_type === EVENT_TYPES.DECODER_USED) {
      pageTypeStats.decoder_passport.views += 1;
    } else if (r.event_type === EVENT_TYPES.AFFILIATE_CLICK) {
      bucket.affiliate_clicks += 1;
      if (isDirectClickMeta(meta)) bucket.direct_offer_clicks += 1;
      else bucket.search_fallback_clicks += 1;
      if (pPath) pageClicksByPath.set(pPath, (pageClicksByPath.get(pPath) || 0) + 1);
      const pType = classifyPageTypeFromPath(pPath, r.event_type);
      if (pageTypeStats[pType]) pageTypeStats[pType].clicks += 1;
      const mc = touchModelCtr(modelName);
      if (mc) mc.clicks += 1;
    }
  }

  for (const bucket of [marketStats.nl, marketStats.de]) {
    const views = bucket.model_views + bucket.model_parts_views + bucket.part_views;
    bucket.total_content_views = views;
    bucket.ctr_pct = views > 0 ? Number(((bucket.affiliate_clicks / views) * 100).toFixed(2)) : null;
  }

  for (const pt of Object.values(pageTypeStats)) {
    pt.ctr_pct = pt.views > 0 ? Number(((pt.clicks / pt.views) * 100).toFixed(2)) : null;
  }

  const byModelCtr = [...modelCtrMap.values()]
    .filter(m => m.clicks > 0 || m.views > 0)
    .map(m => ({
      model: m.model,
      views: m.views,
      clicks: m.clicks,
      ctr_pct: m.views > 0 ? Number(((m.clicks / m.views) * 100).toFixed(2)) : null
    }))
    .sort((a, b) => b.clicks - a.clicks || b.views - a.views);

  const summarizeWindow = (events) => {
    const clicks = events.filter((x) => x.row.event_type === EVENT_TYPES.AFFILIATE_CLICK);
    const directClicks = clicks.filter((x) => isDirectClickMeta(x.meta));
    const searchClicks = clicks.filter((x) => !isDirectClickMeta(x.meta));
    const modelViews = events.filter((x) => x.row.event_type === EVENT_TYPES.MODEL_PAGE_VIEW).length;
    const modelPartsViews = events.filter((x) => x.row.event_type === EVENT_TYPES.MODEL_PARTS_PAGE_VIEW).length;
    const partViews = events.filter((x) => x.row.event_type === EVENT_TYPES.PART_PAGE_VIEW).length;
    const passportViews = events.filter((x) => x.row.event_type === EVENT_TYPES.PASSPORT_VIEW).length;
    const decoderUses = events.filter((x) => x.row.event_type === EVENT_TYPES.DECODER_USED).length;
    const totalPageViews = modelViews + modelPartsViews + partViews + passportViews;
    const byProviderRaw = countMap(clicks, (x) => {
      const p = String(x.meta.provider || '').toLowerCase();
      if (p === 'amazon' || String(x.meta.marketplace || '').includes('amazon')) return 'amazon';
      if (p === 'ebay' || String(x.meta.marketplace || '').includes('ebay')) return 'ebay';
      return 'other';
    });
    return {
      real_events: events.length,
      real_model_page_views: modelViews,
      real_model_parts_page_views: modelPartsViews,
      real_part_page_views: partViews,
      real_passport_views: passportViews,
      real_decoder_uses: decoderUses,
      total_page_views: totalPageViews,
      real_affiliate_clicks: clicks.length,
      direct_product_clicks: directClicks.length,
      search_fallback_clicks: searchClicks.length,
      search_link_clicks: searchClicks.length,
      ctr_pct: totalPageViews > 0 ? Number(((clicks.length / totalPageViews) * 100).toFixed(2)) : null,
      by_provider: {
        amazon: byProviderRaw.amazon || 0,
        ebay: byProviderRaw.ebay || 0,
        other: byProviderRaw.other || 0
      },
      by_marketplace: countMap(clicks, (x) => x.meta.marketplace || 'unknown'),
      by_site_language: {
        nl: clicks.filter((x) => resolveSiteLanguage(x.row, x.meta) === 'nl').length,
        de: clicks.filter((x) => resolveSiteLanguage(x.row, x.meta) === 'de').length
      },
      by_visitor_country: countMap(clicks, (x) => resolveVisitorCountry(x.meta))
    };
  };

  const DAY_MS = 24 * 60 * 60 * 1000;
  const inWindow = (maxAgeMs) => parsedRealEvents.filter((x) => Number.isFinite(x.ts) && (nowMs - x.ts) >= 0 && (nowMs - x.ts) <= maxAgeMs);
  const byTimeWindow = {
    daily_24h: summarizeWindow(inWindow(DAY_MS)),
    weekly_7d: summarizeWindow(inWindow(7 * DAY_MS)),
    window_28d: summarizeWindow(inWindow(28 * DAY_MS)),
    monthly_30d: summarizeWindow(inWindow(30 * DAY_MS)),
    window_90d: summarizeWindow(inWindow(90 * DAY_MS)),
    all_time: summarizeWindow(parsedRealEvents)
  };

  const siteLanguageStats = {
    nl: {
      site_language: 'nl-NL',
      views: parsedRealEvents.filter((x) => (
        x.row.event_type === EVENT_TYPES.MODEL_PAGE_VIEW ||
        x.row.event_type === EVENT_TYPES.MODEL_PARTS_PAGE_VIEW ||
        x.row.event_type === EVENT_TYPES.PART_PAGE_VIEW ||
        x.row.event_type === EVENT_TYPES.PASSPORT_VIEW
      ) && resolveSiteLanguage(x.row, x.meta) === 'nl').length,
      clicks: byTimeWindow.all_time.by_site_language.nl
    },
    de: {
      site_language: 'de-DE',
      views: parsedRealEvents.filter((x) => (
        x.row.event_type === EVENT_TYPES.MODEL_PAGE_VIEW ||
        x.row.event_type === EVENT_TYPES.MODEL_PARTS_PAGE_VIEW ||
        x.row.event_type === EVENT_TYPES.PART_PAGE_VIEW ||
        x.row.event_type === EVENT_TYPES.PASSPORT_VIEW
      ) && resolveSiteLanguage(x.row, x.meta) === 'de').length,
      clicks: byTimeWindow.all_time.by_site_language.de
    }
  };

  const visitorCountryClicks = countMap(parsedRealClicks, (x) => resolveVisitorCountry(x.meta));
  const visitorCountryViews = countMap(
    parsedRealEvents.filter((x) => (
      x.row.event_type === EVENT_TYPES.MODEL_PAGE_VIEW ||
      x.row.event_type === EVENT_TYPES.MODEL_PARTS_PAGE_VIEW ||
      x.row.event_type === EVENT_TYPES.PART_PAGE_VIEW ||
      x.row.event_type === EVENT_TYPES.PASSPORT_VIEW
    )),
    (x) => resolveVisitorCountry(x.meta)
  );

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

  const ledgerSummary = summarizeCommissionLedger({
    ledger: options.commissionLedger || null,
    ledgerPath: options.commissionLedgerPath,
    visitorsByWindow: {
      '24h': byTimeWindow.daily_24h.total_page_views,
      '7d': byTimeWindow.weekly_7d.total_page_views,
      '28d': byTimeWindow.window_28d.total_page_views,
      '90d': byTimeWindow.window_90d.total_page_views
    },
    now: new Date(nowMs)
  });

  const passportUsage = {
    views: countRealType(EVENT_TYPES.PASSPORT_VIEW),
    started: countRealType(EVENT_TYPES.PASSPORT_STARTED),
    created: countRealType(EVENT_TYPES.PASSPORT_CREATED),
    exported: countRealType(EVENT_TYPES.PASSPORT_EXPORTED),
    machines_added: countRealType(EVENT_TYPES.MACHINE_ADDED),
    maintenance_added: countRealType(EVENT_TYPES.MAINTENANCE_ADDED),
    maintenance_plans_created: countRealType(EVENT_TYPES.MAINTENANCE_PLAN_CREATED),
    maintenance_completed: countRealType(EVENT_TYPES.MAINTENANCE_COMPLETED),
    repair_histories_saved: countRealType(EVENT_TYPES.REPAIR_HISTORY_SAVED),
    maintenance_part_clicks: countRealType(EVENT_TYPES.MAINTENANCE_PART_CLICK),
    returning_visitors: countRealType(EVENT_TYPES.RETURNING_VISITOR)
  };

  const machinegarageUsage = {
    opened: countRealType(EVENT_TYPES.MACHINEGARAGE_OPENED),
    machines_added: countRealType(EVENT_TYPES.MACHINE_ADDED),
    passports_exported: countRealType(EVENT_TYPES.PASSPORT_EXPORTED),
    maintenance_registered: countRealType(EVENT_TYPES.MAINTENANCE_ADDED),
    reminders_created: countRealType(EVENT_TYPES.MAINTENANCE_PLAN_CREATED),
    maintenance_completed: countRealType(EVENT_TYPES.MAINTENANCE_COMPLETED),
    calendar_exports: countRealType(EVENT_TYPES.MACHINEGARAGE_CALENDAR_EXPORT),
    parts_clicks: countRealType(EVENT_TYPES.MACHINEGARAGE_PARTS_CLICK),
    affiliate_clicks: countRealType(EVENT_TYPES.MACHINEGARAGE_AFFILIATE_CLICK),
    returning_visitors: countRealType(EVENT_TYPES.RETURNING_VISITOR),
    parts_saved: countRealType(EVENT_TYPES.MACHINEGARAGE_PART_SAVED),
    parts_watched: countRealType(EVENT_TYPES.MACHINEGARAGE_PART_WATCH),
    watch_first_availability: userDemandIntelligence.signals.reduce((sum, s) => sum + (s.action_breakdown?.watch_first_availability || 0), 0),
    watch_offers: userDemandIntelligence.signals.reduce((sum, s) => sum + (s.action_breakdown?.watch_offer || 0), 0)
  };

  const hasConfirmedReport = ledgerSummary.reports_imported > 0;
  const summary = {
    schema_version: 'wave9a-analytics-summary-v3',
    generatedAt: new Date(nowMs).toISOString(),
    revenue_status: 'OUTBOUND_CLICK_UNCONFIRMED',
    revenue_note: hasConfirmedReport
      ? 'Bevestigde verkopen en commissies zijn uitsluitend afkomstig uit gededupliceerde Amazon Associates / eBay EPN CSV-importen; uitgaande klikken gelden nooit als verkoop.'
      : 'Uitgaande kliks zijn nog niet bevestigde commissies; geen PII opgeslagen.',
    organic_visitors: {
      data_status: 'NOT_MEASURED_NO_LIVE_ANALYTICS_SESSIONS',
      organic_visitors: null,
      display_value: 'Onbekend (geen live GA4/GSC-sessietelling gekoppeld)',
      note: 'Eigen telemetrie meet AVG-vrije paginaweergaven per route, geen unieke Google-organische bezoekerssessies.'
    },
    confirmed_commissions: {
      available: ledgerSummary.reports_imported > 0,
      revenue_status: ledgerSummary.reports_imported > 0 ? 'MEASURED_CONFIRMED_REPORT' : 'OUTBOUND_CLICK_UNCONFIRMED',
      data_status: ledgerSummary.data_status,
      currency_status: ledgerSummary.overall?.currency_status || 'EUR',
      reports_imported: ledgerSummary.reports_imported,
      total_deduped_entries: ledgerSummary.total_deduped_entries,
      last_import_at: ledgerSummary.last_import_at,
      confirmed_sales: ledgerSummary.overall.confirmed_sales,
      ordered_items: ledgerSummary.overall.ordered_items,
      pending_items: ledgerSummary.overall.pending_items ?? null,
      cancelled_or_returned_items: ledgerSummary.overall.cancelled_or_returned_items ?? null,
      confirmed_commission_eur: ledgerSummary.overall.confirmed_commission_eur,
      pending_commission_eur: ledgerSummary.overall.pending_commission_eur ?? null,
      negative_adjustments_eur: ledgerSummary.overall.negative_adjustments_eur ?? null,
      revenue_per_1000_visitors_eur: ledgerSummary.overall.revenue_per_1000_visitors_eur,
      display_commission: ledgerSummary.overall.display_commission,
      display_sales: ledgerSummary.overall.display_sales,
      display_rpm: ledgerSummary.overall.display_rpm,
      coverage_by_provider_marketplace: ledgerSummary.coverage_by_provider_marketplace || {},
      windows: ledgerSummary.windows,
      note: 'Werkelijke verkopen en commissies worden uitsluitend getoond uit geïmporteerde officiële Amazon Associates- of eBay EPN-rapportages; individuele rapportregels blijven afgeschermd en ontbrekende data toont Onbekend.'
    },
    totals: {
      total_events: rows.length,
      real_production_events: realRows.length,
      test_or_bot_events: testRows.length,
      real_affiliate_clicks: parsedRealClicks.length,
      test_affiliate_clicks: parsedTestClicks.length,
      real_decoder_uses: countRealType(EVENT_TYPES.DECODER_USED),
      real_part_page_views: countRealType(EVENT_TYPES.PART_PAGE_VIEW),
      real_model_parts_page_views: countRealType(EVENT_TYPES.MODEL_PARTS_PAGE_VIEW),
      real_model_page_views: countRealType(EVENT_TYPES.MODEL_PAGE_VIEW),
      real_passport_views: countRealType(EVENT_TYPES.PASSPORT_VIEW),
      search_link_clicks: byTimeWindow.all_time.search_fallback_clicks,
      direct_product_clicks: byTimeWindow.all_time.direct_product_clicks
    },
    passport_usage: passportUsage,
    machinegarage_usage: machinegarageUsage,
    user_demand_intelligence: userDemandIntelligence,
    by_page_type: pageTypeStats,
    by_model_ctr: byModelCtr,
    by_time_window: byTimeWindow,
    by_market: marketStats,
    by_site_language: siteLanguageStats,
    by_visitor_country: {
      note: 'Grof 2-letter land via proxyheader (zonder IP-opslag), expliciet gescheiden van taalversie (/de/ vs /).',
      clicks: visitorCountryClicks,
      views: visitorCountryViews
    },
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
  if (hasConfirmedReport) {
    summary.revenue_status = 'MEASURED_CONFIRMED_REPORT';
  }
  return summary;
}

/**
 * Zero-PII aggregated summary of analytics_events separating real production
 * clicks (is_test = 0) from test/automated traffic (is_test = 1).
 */
function queryAll(db, sql, params = []) {
  return new Promise((resolve) => {
    db.all(sql, params, (err, result) => resolve(err || !Array.isArray(result) ? null : result));
  });
}

/**
 * Reads every analytics row with keyset pagination. There is no silent row cap:
 * the summary must stay complete after the event table grows beyond 100.000 rows.
 * @param {Object} db
 * @param {number} [batchSize]
 * @returns {Promise<Array<Object>|null>}
 */
export async function fetchAllAnalyticsRows(db, batchSize = 25000) {
  if (!db || typeof db.all !== 'function') return null;
  const limit = Math.max(1, Math.trunc(Number(batchSize) || 25000));
  const rows = [];
  let lastId = null;
  for (;;) {
    const batch = lastId === null
      ? await queryAll(db, `SELECT id, event_type, model_slug, page_path, metadata_json, is_test, created_at FROM analytics_events ORDER BY id DESC LIMIT ?`, [limit])
      : await queryAll(db, `SELECT id, event_type, model_slug, page_path, metadata_json, is_test, created_at FROM analytics_events WHERE id < ? ORDER BY id DESC LIMIT ?`, [lastId, limit]);
    if (!Array.isArray(batch)) return null;
    if (batch.length === 0) break;
    rows.push(...batch);
    const nextLastId = Number(batch[batch.length - 1]?.id);
    if (!Number.isFinite(nextLastId) || (lastId !== null && nextLastId >= lastId)) return null;
    lastId = nextLastId;
    if (batch.length < limit) break;
  }
  return rows;
}

const TELEMETRY_ISO_GLOB = '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z';
const TELEMETRY_TIME_WINDOWS = [
  ['daily_24h', 24 * 60 * 60 * 1000],
  ['weekly_7d', 7 * 24 * 60 * 60 * 1000],
  ['window_28d', 28 * 24 * 60 * 60 * 1000],
  ['monthly_30d', 30 * 24 * 60 * 60 * 1000],
  ['window_90d', 90 * 24 * 60 * 60 * 1000]
];

function isTestTelemetryValue(value) {
  return Number(value) === 1 || value === true;
}

function parseTelemetryMetaString(metadataJson) {
  if (!metadataJson) return {};
  try {
    const parsed = JSON.parse(metadataJson);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed;
  } catch {
    return {};
  }
}

function isDirectTelemetryClickMeta(meta = {}) {
  const lt = String(meta.link_type || '').toUpperCase();
  if (lt === 'SEARCH_FALLBACK') return false;
  if (lt === 'DIRECT_OFFER' || lt === 'DIRECT_ASIN' || lt === 'DIRECT_EBAY_ITEM') return true;
  return meta.product_verified === true;
}

function resolveTelemetrySiteLanguage(meta, rowPagePath) {
  const sl = String(meta?.site_language || meta?.locale || meta?.language || '').toLowerCase();
  const page = String(meta?.page_path || rowPagePath || '');
  if (page === '/de' || page.startsWith('/de/') || sl.startsWith('de')) return 'de';
  return 'nl';
}

function isGermanTelemetryRow(meta, rowPagePath) {
  const page = String(meta?.page_path || rowPagePath || '');
  const mkt = String(meta?.market || '').toUpperCase();
  const lang = String(meta?.site_language || meta?.language || meta?.locale || '').toLowerCase();
  return page === '/de' || page.startsWith('/de/') || mkt === 'DE' || lang.startsWith('de');
}

function resolveTelemetryVisitorCountry(meta) {
  const raw = String(meta?.visitor_country || '').trim().toUpperCase();
  return (/^[A-Z]{2}$/.test(raw) && raw !== 'XX' && raw !== 'T1') ? raw : 'UNKNOWN';
}

function classifyTelemetryPageType(pPath = '', eventType = '') {
  if (eventType === EVENT_TYPES.MODEL_PARTS_PAGE_VIEW || /\/(onderdelen|ersatzteile)\/?$/i.test(pPath)) return 'model_parts';
  if (eventType === EVENT_TYPES.PART_PAGE_VIEW || pPath.startsWith('/onderdeelnummer/') || pPath.startsWith('/de/ersatzteilnummer/')) return 'part_detail';
  if (eventType === EVENT_TYPES.PASSPORT_VIEW || eventType === EVENT_TYPES.DECODER_USED || /paspoort|maschinenpass|seriennummer|^\/$|^\/de\/?$/i.test(pPath)) return 'decoder_passport';
  return 'model';
}

function telemetryCountMap(arr, fn) {
  const m = new Map();
  for (const item of arr) {
    const key = fn(item);
    if (!key) continue;
    m.set(key, (m.get(key) || 0) + 1);
  }
  return Object.fromEntries([...m.entries()].sort((a, b) => b[1] - a[1]));
}

function telemetryTopEntries(arr, fn, limit = 15) {
  const m = new Map();
  for (const item of arr) {
    const k = fn(item);
    if (!k) continue;
    m.set(k, (m.get(k) || 0) + 1);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([key, count]) => ({ key, count }));
}

function telemetryProviderBucket(meta = {}) {
  const p = String(meta.provider || '').toLowerCase();
  if (p === 'amazon' || String(meta.marketplace || '').includes('amazon')) return 'amazon';
  if (p === 'ebay' || String(meta.marketplace || '').includes('ebay')) return 'ebay';
  return 'other';
}

/**
 * Reads compact SQL aggregates instead of transferring every analytics row.
 * All counts include every row (no row cap). Non-canonical timestamps are read
 * as small detail rows so time-window membership stays identical to Date.parse().
 */
async function readAggregatedTelemetry(db, options = {}) {
  if (!db || typeof db.all !== 'function') return null;
  const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const windowSelects = [];
  const windowParams = [];
  for (const [key, maxAgeMs] of TELEMETRY_TIME_WINDOWS) {
    windowSelects.push(`SUM(CASE WHEN created_at >= ? AND created_at <= ? THEN 1 ELSE 0 END) AS w_${key}`);
    windowParams.push(new Date(nowMs - maxAgeMs).toISOString(), nowIso);
  }
  const isoGlobSql = `'${TELEMETRY_ISO_GLOB}'`;
  const typeSql = `SELECT event_type, is_test, COUNT(*) AS c, ${windowSelects.join(', ')}
    FROM analytics_events NOT INDEXED GROUP BY event_type, is_test`;
  const typeRows = await queryAll(db, typeSql, windowParams);
  if (!Array.isArray(typeRows)) return null;

  let totalRows = 0;
  for (const row of typeRows) totalRows += Number(row.c) || 0;

  // Non-canonical timestamps are few; read their exact SQL comparison flags
  // so window membership can be corrected to the same Date.parse() semantics.
  const nonCanonicalIncrements = TELEMETRY_TIME_WINDOWS
    .map(([key]) => `CASE WHEN created_at >= ? AND created_at <= ? THEN 1 ELSE 0 END AS inc_${key}`)
    .join(', ');
  const nonCanonicalRows = await queryAll(
    db,
    `SELECT event_type, is_test, created_at, ${nonCanonicalIncrements}
     FROM analytics_events WHERE created_at IS NULL OR created_at NOT GLOB ${isoGlobSql}`,
    windowParams
  );
  if (!Array.isArray(nonCanonicalRows)) return null;

  if (nonCanonicalRows.length > 0) {
    const groups = new Map();
    for (const row of typeRows) groups.set(`${row.event_type}\u0000${row.is_test}`, row);
    for (const row of nonCanonicalRows) {
      const group = groups.get(`${row.event_type}\u0000${row.is_test}`);
      if (!group) continue;
      for (const [key] of TELEMETRY_TIME_WINDOWS) {
        if (Number(row[`inc_${key}`]) === 1) {
          group[`w_${key}`] = Math.max(0, (Number(group[`w_${key}`]) || 0) - 1);
        }
      }
    }
  }

  const viewEventTypes = [
    EVENT_TYPES.MODEL_PAGE_VIEW,
    EVENT_TYPES.MODEL_PARTS_PAGE_VIEW,
    EVENT_TYPES.PART_PAGE_VIEW,
    EVENT_TYPES.PASSPORT_VIEW,
    EVENT_TYPES.DECODER_USED
  ];
  const metaPaths = "'$.page_path', '$.market', '$.site_language', '$.language', '$.locale', '$.model', '$.visitor_country'";
  const viewRows = await queryAll(
    db,
    `SELECT event_type, is_test,
      CASE WHEN json_valid(metadata_json) THEN json_extract(metadata_json, ${metaPaths}) END AS meta_fields,
      page_path, model_slug, COUNT(*) AS c, MAX(id) AS max_id
     FROM analytics_events NOT INDEXED
     WHERE event_type IN (${viewEventTypes.map(() => '?').join(', ')})
     GROUP BY event_type, is_test, meta_fields, page_path, model_slug`,
    viewEventTypes
  );
  if (!Array.isArray(viewRows)) return null;

  const clickRows = await queryAll(
    db,
    `SELECT id, event_type, model_slug, page_path, metadata_json, is_test, created_at
     FROM analytics_events WHERE event_type = ? ORDER BY id DESC`,
    [EVENT_TYPES.AFFILIATE_CLICK]
  );
  if (!Array.isArray(clickRows)) return null;

  // Phase 137: consent-gated demand events only. These are few, contain no PII
  // and are aggregated per canonical part/model/market with daily dedupe.
  const demandRows = await queryAll(
    db,
    `SELECT id, event_type, model_slug, page_path, metadata_json, is_test, created_at
     FROM analytics_events WHERE event_type IN (${USER_DEMAND_EVENT_TYPES.map(() => '?').join(', ')}) ORDER BY id DESC`,
    USER_DEMAND_EVENT_TYPES
  );
  if (!Array.isArray(demandRows)) return null;

  return {
    nowMs,
    totalRows,
    typeRows,
    nonCanonicalRows,
    viewRows,
    clickRows,
    demandRows
  };
}

function summarizeAggregatedTelemetry(blocks, options = {}) {
  const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
  const DAY_MS = 24 * 60 * 60 * 1000;
  const realByType = new Map();
  const windowCounts = Object.fromEntries(TELEMETRY_TIME_WINDOWS.map(([key]) => [key, new Map()]));
  let totalEvents = 0;
  let realEvents = 0;
  let testEvents = 0;

  for (const row of blocks.typeRows) {
    const c = Number(row.c) || 0;
    const eventType = row.event_type;
    totalEvents += c;
    if (isTestTelemetryValue(row.is_test)) {
      testEvents += c;
      continue;
    }
    realByType.set(eventType, (realByType.get(eventType) || 0) + c);
    realEvents += c;
    for (const [key] of TELEMETRY_TIME_WINDOWS) {
      const w = Number(row[`w_${key}`]) || 0;
      if (w) windowCounts[key].set(eventType, (windowCounts[key].get(eventType) || 0) + w);
    }
  }

  for (const row of blocks.nonCanonicalRows) {
    if (isTestTelemetryValue(row.is_test)) continue;
    const ts = Date.parse(row.created_at || '');
    if (!Number.isFinite(ts)) continue;
    const ageMs = nowMs - ts;
    if (ageMs < 0) continue;
    for (const [key, maxAgeMs] of TELEMETRY_TIME_WINDOWS) {
      if (ageMs <= maxAgeMs) {
        windowCounts[key].set(row.event_type, (windowCounts[key].get(row.event_type) || 0) + 1);
      }
    }
  }

  const parsedRealClicks = [];
  let parsedTestClicksCount = 0;
  const userDemandIntelligence = aggregateUserDemandRows(
    (Array.isArray(blocks.demandRows) ? blocks.demandRows : []).filter((row) => !isTestTelemetryValue(row.is_test)),
    { buyableByMarket: options.buyableByMarket || null }
  );
  for (const row of blocks.clickRows) {
    if (isTestTelemetryValue(row.is_test)) {
      parsedTestClicksCount += 1;
      continue;
    }
    const meta = parseTelemetryMetaString(row.metadata_json);
    const ts = Date.parse(row.created_at || '');
    parsedRealClicks.push({ row, meta, ts, id: Number(row.id) || 0 });
  }

  const marketStats = {
    nl: { model_views: 0, model_parts_views: 0, part_views: 0, affiliate_clicks: 0, direct_offer_clicks: 0, search_fallback_clicks: 0 },
    de: { model_views: 0, model_parts_views: 0, part_views: 0, affiliate_clicks: 0, direct_offer_clicks: 0, search_fallback_clicks: 0 }
  };
  const pageViewsByPath = new Map();
  const pageClicksByPath = new Map();
  const pageTypeStats = {
    model: { label: 'Modelpagina', views: 0, clicks: 0 },
    model_parts: { label: 'Model-onderdelenpagina', views: 0, clicks: 0 },
    part_detail: { label: 'Onderdeeldetailpagina', views: 0, clicks: 0 },
    decoder_passport: { label: 'Decoder & Machinepaspoort', views: 0, clicks: 0 }
  };
  const siteLanguageStats = {
    nl: { site_language: 'nl-NL', views: 0, clicks: 0 },
    de: { site_language: 'de-DE', views: 0, clicks: 0 }
  };
  const modelCtrMap = new Map();
  const touchModelEntry = (modelKey) => {
    const clean = String(modelKey || '').trim();
    if (!clean) return null;
    const norm = clean.toLowerCase();
    return { norm, clean };
  };

  const visitorCountryMap = new Map();
  for (const row of blocks.viewRows) {
    if (isTestTelemetryValue(row.is_test)) continue;
    const c = Number(row.c) || 0;
    if (!c) continue;
    let fields = [];
    if (row.meta_fields) {
      try {
        const parsed = JSON.parse(row.meta_fields);
        if (Array.isArray(parsed)) fields = parsed;
      } catch {
        fields = [];
      }
    }
    const meta = {
      page_path: fields[0],
      market: fields[1],
      site_language: fields[2],
      language: fields[3],
      locale: fields[4],
      model: fields[5],
      visitor_country: fields[6]
    };
    const pPath = String(meta.page_path || row.page_path || '').trim();
    const bucket = isGermanTelemetryRow(meta, row.page_path) ? marketStats.de : marketStats.nl;
    if (row.event_type === EVENT_TYPES.MODEL_PAGE_VIEW) {
      bucket.model_views += c;
      pageTypeStats.model.views += c;
      if (pPath) pageViewsByPath.set(pPath, (pageViewsByPath.get(pPath) || 0) + c);
    } else if (row.event_type === EVENT_TYPES.MODEL_PARTS_PAGE_VIEW) {
      bucket.model_parts_views += c;
      pageTypeStats.model_parts.views += c;
      if (pPath) pageViewsByPath.set(pPath, (pageViewsByPath.get(pPath) || 0) + c);
    } else if (row.event_type === EVENT_TYPES.PART_PAGE_VIEW) {
      bucket.part_views += c;
      pageTypeStats.part_detail.views += c;
      if (pPath) pageViewsByPath.set(pPath, (pageViewsByPath.get(pPath) || 0) + c);
    } else if (row.event_type === EVENT_TYPES.PASSPORT_VIEW) {
      pageTypeStats.decoder_passport.views += c;
    } else if (row.event_type === EVENT_TYPES.DECODER_USED) {
      pageTypeStats.decoder_passport.views += c;
    }
    if (
      row.event_type === EVENT_TYPES.MODEL_PAGE_VIEW ||
      row.event_type === EVENT_TYPES.MODEL_PARTS_PAGE_VIEW ||
      row.event_type === EVENT_TYPES.PART_PAGE_VIEW ||
      row.event_type === EVENT_TYPES.PASSPORT_VIEW
    ) {
      siteLanguageStats[resolveTelemetrySiteLanguage(meta, row.page_path)].views += c;
    }
    if (row.event_type === EVENT_TYPES.MODEL_PAGE_VIEW || row.event_type === EVENT_TYPES.MODEL_PARTS_PAGE_VIEW) {
      const touch = touchModelEntry(meta.model || row.model_slug || null);
      if (touch) {
        const rowId = Number(row.max_id) || 0;
        let entry = modelCtrMap.get(touch.norm);
        if (!entry) {
          entry = { model: touch.clean, views: c, clicks: 0, _maxId: rowId };
          modelCtrMap.set(touch.norm, entry);
        } else {
          entry.views += c;
          if (rowId > entry._maxId) {
            entry.model = touch.clean;
            entry._maxId = rowId;
          }
        }
      }
    }
    if (
      row.event_type === EVENT_TYPES.MODEL_PAGE_VIEW ||
      row.event_type === EVENT_TYPES.MODEL_PARTS_PAGE_VIEW ||
      row.event_type === EVENT_TYPES.PART_PAGE_VIEW ||
      row.event_type === EVENT_TYPES.PASSPORT_VIEW
    ) {
      const key = resolveTelemetryVisitorCountry(meta);
      const current = visitorCountryMap.get(key) || { count: 0, maxId: -1 };
      current.count += c;
      current.maxId = Math.max(current.maxId, Number(row.max_id) || 0);
      visitorCountryMap.set(key, current);
    }
  }

  const visitorCountryViews = Object.fromEntries(
    [...visitorCountryMap.entries()]
      .sort((a, b) => b[1].count - a[1].count || b[1].maxId - a[1].maxId)
      .map(([key, value]) => [key, value.count])
  );

  for (const click of parsedRealClicks) {
    const { row, meta, id } = click;
    const pPath = String(meta?.page_path || row.page_path || '').trim();
    const bucket = isGermanTelemetryRow(meta, row.page_path) ? marketStats.de : marketStats.nl;
    bucket.affiliate_clicks += 1;
    if (isDirectTelemetryClickMeta(meta)) bucket.direct_offer_clicks += 1;
    else bucket.search_fallback_clicks += 1;
    if (pPath) pageClicksByPath.set(pPath, (pageClicksByPath.get(pPath) || 0) + 1);
    const pType = classifyTelemetryPageType(pPath, row.event_type);
    if (pageTypeStats[pType]) pageTypeStats[pType].clicks += 1;
    const touch = touchModelEntry(meta?.model || row.model_slug || null);
    if (touch) {
      let entry = modelCtrMap.get(touch.norm);
      if (!entry) {
        entry = { model: touch.clean, views: 0, clicks: 1, _maxId: id };
        modelCtrMap.set(touch.norm, entry);
      } else {
        entry.clicks += 1;
        if (id > entry._maxId) {
          entry.model = touch.clean;
          entry._maxId = id;
        }
      }
    }
  }

  for (const bucket of [marketStats.nl, marketStats.de]) {
    const views = bucket.model_views + bucket.model_parts_views + bucket.part_views;
    bucket.total_content_views = views;
    bucket.ctr_pct = views > 0 ? Number(((bucket.affiliate_clicks / views) * 100).toFixed(2)) : null;
  }
  for (const pt of Object.values(pageTypeStats)) {
    pt.ctr_pct = pt.views > 0 ? Number(((pt.clicks / pt.views) * 100).toFixed(2)) : null;
  }

  const byModelCtr = [...modelCtrMap.values()]
    .filter(m => m.clicks > 0 || m.views > 0)
    .map(m => ({
      model: m.model,
      views: m.views,
      clicks: m.clicks,
      ctr_pct: m.views > 0 ? Number(((m.clicks / m.views) * 100).toFixed(2)) : null,
      _maxId: m._maxId
    }))
    .sort((a, b) => b.clicks - a.clicks || b.views - a.views || b._maxId - a._maxId)
    .map(({ _maxId, ...rest }) => rest);

  const summarizeWindowFromCounts = (countsByType, clicks, allTime = false) => {
    const countType = (type) => countsByType.get(type) || 0;
    let realEventCount = 0;
    for (const count of countsByType.values()) realEventCount += count;
    const directClicks = clicks.filter((x) => isDirectTelemetryClickMeta(x.meta));
    const searchClicks = clicks.filter((x) => !isDirectTelemetryClickMeta(x.meta));
    const modelViews = countType(EVENT_TYPES.MODEL_PAGE_VIEW);
    const modelPartsViews = countType(EVENT_TYPES.MODEL_PARTS_PAGE_VIEW);
    const partViews = countType(EVENT_TYPES.PART_PAGE_VIEW);
    const passportViews = countType(EVENT_TYPES.PASSPORT_VIEW);
    const decoderUses = countType(EVENT_TYPES.DECODER_USED);
    const totalPageViews = modelViews + modelPartsViews + partViews + passportViews;
    const byProviderRaw = telemetryCountMap(clicks, (x) => telemetryProviderBucket(x.meta));
    return {
      real_events: allTime ? realEvents : realEventCount,
      real_model_page_views: modelViews,
      real_model_parts_page_views: modelPartsViews,
      real_part_page_views: partViews,
      real_passport_views: passportViews,
      real_decoder_uses: decoderUses,
      total_page_views: totalPageViews,
      real_affiliate_clicks: clicks.length,
      direct_product_clicks: directClicks.length,
      search_fallback_clicks: searchClicks.length,
      search_link_clicks: searchClicks.length,
      ctr_pct: totalPageViews > 0 ? Number(((clicks.length / totalPageViews) * 100).toFixed(2)) : null,
      by_provider: {
        amazon: byProviderRaw.amazon || 0,
        ebay: byProviderRaw.ebay || 0,
        other: byProviderRaw.other || 0
      },
      by_marketplace: telemetryCountMap(clicks, (x) => x.meta.marketplace || 'unknown'),
      by_site_language: {
        nl: clicks.filter((x) => resolveTelemetrySiteLanguage(x.meta, x.row.page_path) === 'nl').length,
        de: clicks.filter((x) => resolveTelemetrySiteLanguage(x.meta, x.row.page_path) === 'de').length
      },
      by_visitor_country: telemetryCountMap(clicks, (x) => resolveTelemetryVisitorCountry(x.meta))
    };
  };

  const inWindowClicks = (maxAgeMs) => parsedRealClicks.filter((x) => Number.isFinite(x.ts) && (nowMs - x.ts) >= 0 && (nowMs - x.ts) <= maxAgeMs);
  const byTimeWindow = {
    daily_24h: summarizeWindowFromCounts(windowCounts.daily_24h, inWindowClicks(DAY_MS)),
    weekly_7d: summarizeWindowFromCounts(windowCounts.weekly_7d, inWindowClicks(7 * DAY_MS)),
    window_28d: summarizeWindowFromCounts(windowCounts.window_28d, inWindowClicks(28 * DAY_MS)),
    monthly_30d: summarizeWindowFromCounts(windowCounts.monthly_30d, inWindowClicks(30 * DAY_MS)),
    window_90d: summarizeWindowFromCounts(windowCounts.window_90d, inWindowClicks(90 * DAY_MS)),
    all_time: summarizeWindowFromCounts(realByType, parsedRealClicks, true)
  };

  siteLanguageStats.nl.clicks = byTimeWindow.all_time.by_site_language.nl;
  siteLanguageStats.de.clicks = byTimeWindow.all_time.by_site_language.de;

  const visitorCountryClicks = telemetryCountMap(parsedRealClicks, (x) => resolveTelemetryVisitorCountry(x.meta));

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

  const ledgerSummary = summarizeCommissionLedger({
    ledger: options.commissionLedger || null,
    ledgerPath: options.commissionLedgerPath,
    visitorsByWindow: {
      '24h': byTimeWindow.daily_24h.total_page_views,
      '7d': byTimeWindow.weekly_7d.total_page_views,
      '28d': byTimeWindow.window_28d.total_page_views,
      '90d': byTimeWindow.window_90d.total_page_views
    },
    now: new Date(nowMs)
  });

  const countRealType = (type) => realByType.get(type) || 0;
  const passportUsage = {
    views: countRealType(EVENT_TYPES.PASSPORT_VIEW),
    started: countRealType(EVENT_TYPES.PASSPORT_STARTED),
    created: countRealType(EVENT_TYPES.PASSPORT_CREATED),
    exported: countRealType(EVENT_TYPES.PASSPORT_EXPORTED),
    machines_added: countRealType(EVENT_TYPES.MACHINE_ADDED),
    maintenance_added: countRealType(EVENT_TYPES.MAINTENANCE_ADDED),
    maintenance_plans_created: countRealType(EVENT_TYPES.MAINTENANCE_PLAN_CREATED),
    maintenance_completed: countRealType(EVENT_TYPES.MAINTENANCE_COMPLETED),
    repair_histories_saved: countRealType(EVENT_TYPES.REPAIR_HISTORY_SAVED),
    maintenance_part_clicks: countRealType(EVENT_TYPES.MAINTENANCE_PART_CLICK),
    returning_visitors: countRealType(EVENT_TYPES.RETURNING_VISITOR)
  };

  const machinegarageUsage = {
    opened: countRealType(EVENT_TYPES.MACHINEGARAGE_OPENED),
    machines_added: countRealType(EVENT_TYPES.MACHINE_ADDED),
    passports_exported: countRealType(EVENT_TYPES.PASSPORT_EXPORTED),
    maintenance_registered: countRealType(EVENT_TYPES.MAINTENANCE_ADDED),
    reminders_created: countRealType(EVENT_TYPES.MAINTENANCE_PLAN_CREATED),
    maintenance_completed: countRealType(EVENT_TYPES.MAINTENANCE_COMPLETED),
    calendar_exports: countRealType(EVENT_TYPES.MACHINEGARAGE_CALENDAR_EXPORT),
    parts_clicks: countRealType(EVENT_TYPES.MACHINEGARAGE_PARTS_CLICK),
    affiliate_clicks: countRealType(EVENT_TYPES.MACHINEGARAGE_AFFILIATE_CLICK),
    returning_visitors: countRealType(EVENT_TYPES.RETURNING_VISITOR),
    parts_saved: countRealType(EVENT_TYPES.MACHINEGARAGE_PART_SAVED),
    parts_watched: countRealType(EVENT_TYPES.MACHINEGARAGE_PART_WATCH),
    watch_first_availability: userDemandIntelligence.signals.reduce((sum, s) => sum + (s.action_breakdown?.watch_first_availability || 0), 0),
    watch_offers: userDemandIntelligence.signals.reduce((sum, s) => sum + (s.action_breakdown?.watch_offer || 0), 0)
  };

  const hasConfirmedReport = ledgerSummary.reports_imported > 0;
  const summary = {
    schema_version: 'wave9a-analytics-summary-v3',
    generatedAt: new Date(nowMs).toISOString(),
    revenue_status: 'OUTBOUND_CLICK_UNCONFIRMED',
    revenue_note: hasConfirmedReport
      ? 'Bevestigde verkopen en commissies zijn uitsluitend afkomstig uit gededupliceerde Amazon Associates / eBay EPN CSV-importen; uitgaande klikken gelden nooit als verkoop.'
      : 'Uitgaande kliks zijn nog niet bevestigde commissies; geen PII opgeslagen.',
    organic_visitors: {
      data_status: 'NOT_MEASURED_NO_LIVE_ANALYTICS_SESSIONS',
      organic_visitors: null,
      display_value: 'Onbekend (geen live GA4/GSC-sessietelling gekoppeld)',
      note: 'Eigen telemetrie meet AVG-vrije paginaweergaven per route, geen unieke Google-organische bezoekerssessies.'
    },
    confirmed_commissions: {
      available: ledgerSummary.reports_imported > 0,
      revenue_status: ledgerSummary.reports_imported > 0 ? 'MEASURED_CONFIRMED_REPORT' : 'OUTBOUND_CLICK_UNCONFIRMED',
      data_status: ledgerSummary.data_status,
      currency_status: ledgerSummary.overall?.currency_status || 'EUR',
      reports_imported: ledgerSummary.reports_imported,
      total_deduped_entries: ledgerSummary.total_deduped_entries,
      last_import_at: ledgerSummary.last_import_at,
      confirmed_sales: ledgerSummary.overall.confirmed_sales,
      ordered_items: ledgerSummary.overall.ordered_items,
      pending_items: ledgerSummary.overall.pending_items ?? null,
      cancelled_or_returned_items: ledgerSummary.overall.cancelled_or_returned_items ?? null,
      confirmed_commission_eur: ledgerSummary.overall.confirmed_commission_eur,
      pending_commission_eur: ledgerSummary.overall.pending_commission_eur ?? null,
      negative_adjustments_eur: ledgerSummary.overall.negative_adjustments_eur ?? null,
      revenue_per_1000_visitors_eur: ledgerSummary.overall.revenue_per_1000_visitors_eur,
      display_commission: ledgerSummary.overall.display_commission,
      display_sales: ledgerSummary.overall.display_sales,
      display_rpm: ledgerSummary.overall.display_rpm,
      coverage_by_provider_marketplace: ledgerSummary.coverage_by_provider_marketplace || {},
      windows: ledgerSummary.windows,
      note: 'Werkelijke verkopen en commissies worden uitsluitend getoond uit geïmporteerde officiële Amazon Associates- of eBay EPN-rapportages; individuele rapportregels blijven afgeschermd en ontbrekende data toont Onbekend.'
    },
    totals: {
      total_events: totalEvents,
      real_production_events: realEvents,
      test_or_bot_events: testEvents,
      real_affiliate_clicks: parsedRealClicks.length,
      test_affiliate_clicks: parsedTestClicksCount,
      real_decoder_uses: countRealType(EVENT_TYPES.DECODER_USED),
      real_part_page_views: countRealType(EVENT_TYPES.PART_PAGE_VIEW),
      real_model_parts_page_views: countRealType(EVENT_TYPES.MODEL_PARTS_PAGE_VIEW),
      real_model_page_views: countRealType(EVENT_TYPES.MODEL_PAGE_VIEW),
      real_passport_views: countRealType(EVENT_TYPES.PASSPORT_VIEW),
      search_link_clicks: byTimeWindow.all_time.search_fallback_clicks,
      direct_product_clicks: byTimeWindow.all_time.direct_product_clicks
    },
    passport_usage: passportUsage,
    machinegarage_usage: machinegarageUsage,
    user_demand_intelligence: userDemandIntelligence,
    by_page_type: pageTypeStats,
    by_model_ctr: byModelCtr,
    by_time_window: byTimeWindow,
    by_market: marketStats,
    by_site_language: siteLanguageStats,
    by_visitor_country: {
      note: 'Grof 2-letter land via proxyheader (zonder IP-opslag), expliciet gescheiden van taalversie (/de/ vs /).',
      clicks: visitorCountryClicks,
      views: visitorCountryViews
    },
    real_clicks_breakdown: {
      by_provider: telemetryCountMap(parsedRealClicks, x => x.meta.provider || 'unknown'),
      by_marketplace: telemetryCountMap(parsedRealClicks, x => x.meta.marketplace || 'unknown'),
      by_link_type: telemetryCountMap(parsedRealClicks, x => x.meta.link_type || 'UNKNOWN'),
      by_offer_position: telemetryCountMap(parsedRealClicks, x => x.meta.offer_position != null ? String(x.meta.offer_position) : 'unspecified'),
      by_oem_status: telemetryCountMap(parsedRealClicks, x => x.meta.is_genuine_oem === true ? 'ORIGINAL_OEM' : (x.meta.is_genuine_oem === false ? 'AFTERMARKET' : 'UNKNOWN')),
      top_models: telemetryTopEntries(parsedRealClicks, x => x.meta.model || x.row.model_slug || null, 15),
      top_parts: telemetryTopEntries(parsedRealClicks, x => x.meta.part_number || null, 15),
      top_pages: telemetryTopEntries(parsedRealClicks, x => x.meta.page_path || x.row.page_path || null, 15),
      top_pages_with_ctr: pageCtrBreakdown
    }
  };
  if (hasConfirmedReport) {
    summary.revenue_status = 'MEASURED_CONFIRMED_REPORT';
  }
  return summary;
}

export async function getOutboundTelemetrySummary(options = {}) {
  const db = options.db || getDatabaseConnection();
  const dbHealth = options.db ? { connected: true, analyticsSchemaReady: true } : getDatabaseHealthSnapshot();
  if (db && (dbHealth.analyticsSchemaReady || dbHealth.connected) && typeof db.all === 'function') {
    try {
      const cacheEligible = options.nowMs === undefined;
      let cacheToken = null;
      if (cacheEligible) {
        const tokenRows = await queryAll(db, `SELECT COUNT(*) AS total, COALESCE(MAX(id), 0) AS max_id, COALESCE(MAX(created_at), '') AS max_created_at FROM analytics_events`, []);
        const buyableToken = options.buyableByMarket
          ? `${options.buyableByMarket.NL?.size || 0}:${options.buyableByMarket.DE?.size || 0}`
          : 'none';
        if (tokenRows) cacheToken = `${Number(tokenRows[0]?.total) || 0}:${Number(tokenRows[0]?.max_id) || 0}:${tokenRows[0]?.max_created_at || ''}:${buyableToken}`;
        if (
          telemetrySummaryCache &&
          telemetrySummaryCache.db === db &&
          telemetrySummaryCache.token === cacheToken &&
          Date.now() < telemetrySummaryCache.expiresAt
        ) {
          return {
            ...telemetrySummaryCache.summary,
            telemetry_read: {
              ...telemetrySummaryCache.summary.telemetry_read,
              cache: 'hit',
              cache_age_ms: Date.now() - telemetrySummaryCache.createdAt
            }
          };
        }
      }
      const aggregate = await readAggregatedTelemetry(db, options);
      if (aggregate) {
        const summaryOptions = { ...options, nowMs: aggregate.nowMs };
        const result = {
          ...summarizeAggregatedTelemetry(aggregate, summaryOptions),
          source: 'sqlite_analytics_events',
          telemetry_read: {
            complete: true,
            rows_read: aggregate.totalRows,
            db_row_count: aggregate.totalRows,
            row_cap_applied: false,
            pagination: 'sql_aggregate',
            strategy: 'sql_aggregate',
            detail_click_rows_read: aggregate.clickRows.length,
            noncanonical_rows_read: aggregate.nonCanonicalRows.length,
            cache: 'miss'
          }
        };
        if (cacheEligible && cacheToken) {
          const createdAt = Date.now();
          telemetrySummaryCache = {
            db,
            token: cacheToken,
            createdAt,
            expiresAt: createdAt + TELEMETRY_CACHE_TTL_MS,
            summary: result
          };
        }
        return result;
      }
    } catch {
      // Fallback safely below
    }
    try {
      const countRows = await queryAll(db, `SELECT COUNT(*) AS total FROM analytics_events`, []);
      const dbRowCount = countRows ? Number(countRows[0]?.total) : null;
      const rows = await fetchAllAnalyticsRows(db, options.batchSize);
      if (Array.isArray(rows)) {
        return {
          ...summarizeAnalyticsRows(rows, options),
          source: 'sqlite_analytics_events',
          telemetry_read: {
            complete: true,
            rows_read: rows.length,
            db_row_count: Number.isFinite(dbRowCount) ? dbRowCount : null,
            row_cap_applied: false,
            pagination: 'id_keyset_desc',
            strategy: 'full_row_fallback'
          }
        };
      }
    } catch {
      // Fallback safely below
    }
  }
  const jsonRows = readAnalyticsEventsFromJson();
  return {
    ...summarizeAnalyticsRows(jsonRows, options),
    source: jsonRows.length > 0 ? 'json_fallback' : 'empty',
    telemetry_read: { complete: true, rows_read: jsonRows.length, row_cap_applied: false, pagination: 'json_array', strategy: 'json_fallback' }
  };
}
