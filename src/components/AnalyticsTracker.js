/**
 * Centralized Persistent Analytics Engine & Whitelisted Metadata Architecture for STIHLDecoder.nl
 * Phase 32B Production Analytics, SQLite Persistence & Render Disk Migration
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getDatabaseConnection, getDatabaseHealthSnapshot, isPersistentDiskActive } from '../databaseConfig.js';
import { summarizeCommissionLedger } from '../analytics/PartnerRevenueLedger.js';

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
  'has_official_intervals'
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
    .sort((a, b) => b.clicks - a.clicks || b.views - a.views)
    .slice(0, 60);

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

export async function getOutboundTelemetrySummary(options = {}) {
  const db = getDatabaseConnection();
  const dbHealth = getDatabaseHealthSnapshot();
  if (db && (dbHealth.analyticsSchemaReady || dbHealth.connected) && typeof db.all === 'function') {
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
            pagination: 'id_keyset_desc'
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
    telemetry_read: { complete: true, rows_read: jsonRows.length, row_cap_applied: false, pagination: 'json_array' }
  };
}
