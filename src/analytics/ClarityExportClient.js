// Read-only Microsoft Clarity Data Export integration.
// Only aggregate, allowlisted numeric fields and normalized site route names are persisted.
// Never persist raw API payloads, query strings, serial numbers, session IDs, recordings or tokens.
import fs from 'node:fs';
import path from 'node:path';

export const CLARITY_API_ENDPOINT = 'https://www.clarity.ms/export-data/api/v1/project-live-insights';

// Metric names and field names as they are actually returned by the official
// Data Export API (PascalCase metric names, no spaces). Documented prose aliases
// are accepted as input and stored under their canonical API name.
export const CLARITY_OVERVIEW_METRICS = [
  'Traffic', 'EngagementTime', 'ScrollDepth', 'DeadClickCount', 'RageClickCount',
  'QuickbackClick', 'ExcessiveScroll', 'ScriptErrorCount', 'ErrorClickCount'
];
const PATH_METRICS = new Set([...CLARITY_OVERVIEW_METRICS, 'PopularPages']);

const METRIC_ALIASES = new Map([
  ['Traffic', 'Traffic'],
  ['PopularPages', 'PopularPages'], ['Popular Pages', 'PopularPages'],
  ['EngagementTime', 'EngagementTime'], ['Engagement Time', 'EngagementTime'],
  ['ScrollDepth', 'ScrollDepth'], ['Scroll Depth', 'ScrollDepth'],
  ['DeadClickCount', 'DeadClickCount'], ['Dead Click Count', 'DeadClickCount'],
  ['RageClickCount', 'RageClickCount'], ['Rage Click Count', 'RageClickCount'],
  ['QuickbackClick', 'QuickbackClick'], ['Quickback Click', 'QuickbackClick'],
  ['ExcessiveScroll', 'ExcessiveScroll'], ['Excessive Scroll', 'ExcessiveScroll'],
  ['ScriptErrorCount', 'ScriptErrorCount'], ['Script Error Count', 'ScriptErrorCount'],
  ['ErrorClickCount', 'ErrorClickCount'], ['Error Click Count', 'ErrorClickCount']
]);

const FRICTION_FIELDS = [
  'sessionsCount', 'sessionsWithMetricPercentage', 'sessionsWithoutMetricPercentage',
  'pagesViews', 'subTotal'
];
const METRIC_FIELDS = {
  Traffic: new Set([
    'totalSessionCount', 'totalBotSessionCount', 'distinctUserCount',
    'distantUserCount', 'pagesPerSessionPercentage', 'PagesPerSessionPercentage'
  ]),
  EngagementTime: new Set(['totalTime', 'activeTime']),
  ScrollDepth: new Set(['averageScrollDepth']),
  DeadClickCount: new Set(FRICTION_FIELDS),
  RageClickCount: new Set(FRICTION_FIELDS),
  QuickbackClick: new Set(FRICTION_FIELDS),
  ExcessiveScroll: new Set(FRICTION_FIELDS),
  ScriptErrorCount: new Set(FRICTION_FIELDS),
  ErrorClickCount: new Set(FRICTION_FIELDS),
  PopularPages: new Set(['visitsCount', 'pagesViews', 'sessionsCount', 'subTotal', 'totalSessionCount'])
};
// Only counts and summed seconds may be added across raw URL variants that
// normalize to the same route. Percentages and averages are never summed.
const ADDITIVE_FIELDS = new Set([
  'totalSessionCount', 'totalBotSessionCount', 'totalTime', 'activeTime',
  'sessionsCount', 'pagesViews', 'subTotal', 'visitsCount', 'totalCount',
  'count', 'pageViews', 'totalPageViews'
]);

const MAX_ATTEMPTS_PER_DAY = 2;
const MAX_HISTORY = 14;
const MAX_TOP_PATHS = 30;
const MIN_PAGE_SESSIONS = 3;
const MAX_PATH_LENGTH = 180;

const PUBLISHED_CATEGORIES = new Set([
  'kettingzagen', 'bosmaaiers', 'bladblazers', 'heggenscharen', 'doorslijpers', 'nevelspuiten'
]);
const STATIC_PATHS = new Set([
  '/de/', '/onderdeelnummer/', '/onderdelen/', '/storingen/', '/privacy/', '/cookiebeleid/',
  '/de/modelle/', '/de/serienummer/', '/de/maschinenpass/', '/de/meine-maschinen/',
  '/de/rechtliches/', '/de/impressum/', '/de/datenschutz/', '/de/stoerungen/', '/de/reparatur/',
  '/gidsen/', '/reparatie/', '/vergelijk/', '/waarde/', '/serienummer/', '/paspoort/'
]);

const utcDay = (date) => new Date(date).toISOString().slice(0, 10);
const finiteNumeric = (value) => {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (String(value).trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && Math.abs(n) < 1e12 ? n : null;
};
const isSafeSlug = (value) => typeof value === 'string' &&
  value.length >= 1 && value.length <= 80 &&
  /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);

function canonicalMetricName(name) {
  if (typeof name !== 'string') return null;
  return METRIC_ALIASES.get(name.trim()) || null;
}

/**
 * Normalize a Clarity URL to a safe STIHLDecoder route name.
 *
 * Query parameters and fragments are always discarded. Dynamic segments that
 * can carry visitor input (serial numbers, passport tokens, guide/repair/model
 * slugs) are replaced by a fixed route name or placeholder. Any route that is
 * not explicitly allowed is dropped (fail closed).
 */
export function normalizeClaritySitePath(raw) {
  if (typeof raw !== 'string' || raw.length > 2000) return null;
  let url;
  try {
    url = new URL(raw, 'https://www.stihldecoder.nl');
  } catch {
    return null;
  }
  if (!['https:', 'http:'].includes(url.protocol)) return null;
  if (!['www.stihldecoder.nl', 'stihldecoder.nl'].includes(url.hostname.toLowerCase())) return null;
  if (url.username || url.password) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (!decoded.startsWith('/') || decoded.length > MAX_PATH_LENGTH) return null;
  if (/[\u0000-\u001f\u007f\\]/.test(decoded)) return null;

  const segments = decoded.split('/').filter(Boolean);
  if (segments.some((segment) => segment === '.' || segment === '..')) return null;
  const lower = segments.map((segment) => segment.toLowerCase());
  if (lower.length === 0) return '/';

  const joined = '/' + lower.join('/') + '/';
  if (STATIC_PATHS.has(joined)) return joined;
  if (lower.length === 1) {
    const single = lower[0];
    if (single === 'de') return '/de/';
    if (PUBLISHED_CATEGORIES.has(single)) return `/${single}/`;
    if (single === 'serienummer' || single === 'paspoort') return `/${single}/`;
    return null;
  }

  // Serial-number and passport routes are reduced to the route name only.
  if (lower[0] === 'serienummer') return '/serienummer/';
  if (lower[0] === 'de' && lower[1] === 'serienummer') return '/de/serienummer/';
  if (lower[0] === 'paspoort') return '/paspoort/';
  if (lower[0] === 'de' && lower[1] === 'maschinenpass') return '/de/maschinenpass/';
  if (lower[0] === 'de' && lower[1] === 'meine-maschinen') return '/de/meine-maschinen/';

  // Editorial dynamic routes are stored as their safe route bucket.
  if (lower[0] === 'gidsen') return '/gidsen/';
  if (lower[0] === 'reparatie') return '/reparatie/';
  if (lower[0] === 'vergelijk') return '/vergelijk/';
  if (lower[0] === 'de' && lower[1] === 'reparatur') return '/de/reparatur/';
  if (lower[0] === 'waarde' && lower.length === 2 && isSafeSlug(lower[1])) return '/waarde/';

  // Canonical part pages keep only a verified 11-digit part number.
  if (lower[0] === 'onderdeelnummer') {
    if (lower.length === 2) {
      if (/^\d{11}$/.test(lower[1])) return `/onderdeelnummer/${lower[1]}/`;
      if (/^stihl-[a-z0-9-]{1,20}$/.test(lower[1])) return `/onderdeelnummer/${lower[1]}/`;
    }
    return null;
  }
  if (lower[0] === 'de' && lower[1] === 'ersatzteil' && lower.length === 3 && /^\d{11}$/.test(lower[2])) {
    return `/de/ersatzteil/${lower[2]}/`;
  }

  // Model routes: keep only the published category and a fixed model placeholder.
  if (PUBLISHED_CATEGORIES.has(lower[0]) && (lower.length === 2 || (lower.length === 3 && lower[2] === 'onderdelen'))) {
    if (!isSafeSlug(lower[1])) return null;
    return lower.length === 2 ? `/${lower[0]}/:model/` : `/${lower[0]}/:model/onderdelen/`;
  }
  if (lower[0] === 'de' && PUBLISHED_CATEGORIES.has(lower[1]) &&
      (lower.length === 3 || (lower.length === 4 && lower[3] === 'ersatzteile'))) {
    if (!isSafeSlug(lower[2])) return null;
    return lower.length === 3 ? `/de/${lower[1]}/:model/` : `/de/${lower[1]}/:model/ersatzteile/`;
  }

  return null;
}

function numericFields(metricName, info) {
  const clean = {};
  const allowed = METRIC_FIELDS[metricName];
  if (!allowed || !info || typeof info !== 'object' || Array.isArray(info)) return clean;
  for (const [key, val] of Object.entries(info)) {
    if (!allowed.has(key)) continue;
    const n = finiteNumeric(val);
    if (n !== null) clean[key] = n;
  }
  return clean;
}

function checkedMetrics(payload) {
  if (!Array.isArray(payload)) throw new Error('INVALID_RESPONSE_SHAPE');
  for (const group of payload) {
    if (!group || typeof group !== 'object' || Array.isArray(group) ||
        typeof group.metricName !== 'string' || !Array.isArray(group.information)) {
      throw new Error('INVALID_RESPONSE_SHAPE');
    }
  }
  return payload
    .map((group) => ({ information: group.information, metric: canonicalMetricName(group.metricName) }))
    .filter((group) => group.metric);
}

export function sanitizeClarityOverview(payload) {
  const overview = {};
  for (const group of checkedMetrics(payload)) {
    // The unsegmented request returns one site-level row per metric. Never sum
    // dimensioned rows into a site total and never invent missing fields.
    if (!CLARITY_OVERVIEW_METRICS.includes(group.metric)) continue;
    if (group.information.length !== 1) continue;
    const numbers = numericFields(group.metric, group.information[0]);
    if (Object.keys(numbers).length) overview[group.metric] = numbers;
  }
  return overview;
}

function buildPathRows(payload) {
  const byPath = new Map();
  for (const group of checkedMetrics(payload)) {
    if (!PATH_METRICS.has(group.metric)) continue;
    for (const info of group.information.slice(0, 1000)) {
      const url = info?.URL ?? info?.Url ?? info?.url;
      const cleanPath = normalizeClaritySitePath(url);
      if (!cleanPath) continue;
      const fields = numericFields(group.metric, info);
      if (!Object.keys(fields).length) continue;
      if (!byPath.has(cleanPath)) byPath.set(cleanPath, {});
      const metrics = byPath.get(cleanPath);
      const prior = metrics[group.metric] || {};
      for (const [key, value] of Object.entries(fields)) {
        if (ADDITIVE_FIELDS.has(key)) {
          prior[key] = (prior[key] || 0) + value;
        } else {
          prior[key] = value;
        }
      }
      metrics[group.metric] = prior;
    }
  }
  return [...byPath.entries()].map(([page_path, metrics]) => {
    const traffic = metrics.Traffic || {};
    const sessions = traffic.totalSessionCount ?? null;
    return { page_path, sessions, metrics };
  }).filter((row) => Number.isFinite(row.sessions) && row.sessions >= MIN_PAGE_SESSIONS)
    .sort((a, b) => (b.sessions - a.sessions) || a.page_path.localeCompare(b.page_path));
}

export function sanitizeClarityPaths(payload) {
  return buildPathRows(payload).slice(0, MAX_TOP_PATHS);
}

function summarizeLanguages(rows) {
  const summary = {
    nl: { paths: 0, page_sessions_sum: 0 },
    de: { paths: 0, page_sessions_sum: 0 },
    note: 'Som van pagina-sessies per genormaliseerde route; geen unieke bezoekers en overlappende 72-uursvensters niet optellen.'
  };
  for (const row of rows) {
    const bucket = row.page_path === '/de/' || row.page_path.startsWith('/de/') ? summary.de : summary.nl;
    bucket.paths += 1;
    bucket.page_sessions_sum += row.sessions || 0;
  }
  return summary;
}

function readState(filePath) {
  try {
    const value = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return value?.schema_version === 1 ? value : null;
  } catch {
    return null;
  }
}

function saveState(filePath, state) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tempFile = filePath + '.tmp-' + process.pid;
  fs.writeFileSync(tempFile, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tempFile, filePath);
}

function stateForDay(filePath, now) {
  const day = utcDay(now);
  const old = readState(filePath);
  const state = old || {
    schema_version: 1, last_attempt_date: null, attempts_today: 0,
    last_success_at: null, last_error_code: null, latest: null, history: []
  };
  if (state.last_attempt_date !== day) {
    state.last_attempt_date = day;
    state.attempts_today = 0;
  }
  return state;
}

async function requestExport({ token, days, dimension, fetchImpl }) {
  const url = new URL(CLARITY_API_ENDPOINT);
  url.searchParams.set('numOfDays', String(days));
  if (dimension) url.searchParams.set('dimension1', dimension);
  let response;
  try {
    response = await fetchImpl(url.href, {
      method: 'GET',
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/json',
        'Content-Type': 'application/json'
      },
      signal: AbortSignal.timeout(12000)
    });
  } catch {
    throw new Error('NETWORK_ERROR');
  }
  if (!response.ok) {
    const error = new Error('API_HTTP_' + response.status);
    error.status = response.status;
    throw error;
  }
  let json;
  try {
    json = await response.json();
  } catch {
    throw new Error('INVALID_JSON_RESPONSE');
  }
  checkedMetrics(json);
  return json;
}

const collectQueues = new Map();
function withCollectLock(key, fn) {
  const prior = collectQueues.get(key) || Promise.resolve();
  const current = prior.catch(() => {}).then(fn);
  const marker = current.catch(() => {});
  collectQueues.set(key, marker);
  marker.finally(() => {
    if (collectQueues.get(key) === marker) collectQueues.delete(key);
  });
  return current;
}

function safeErrorCode(error) {
  if (error && typeof error.status === 'number' && [400, 401, 403, 429, 500, 502, 503, 504].includes(error.status)) {
    return 'API_HTTP_' + error.status;
  }
  const message = String(error?.message || '');
  if (/^(API_HTTP_\d{3}|NETWORK_ERROR|INVALID_JSON_RESPONSE|INVALID_RESPONSE_SHAPE|STATE_WRITE_FAILED)$/.test(message)) {
    return message;
  }
  if (['ENOSPC', 'EACCES', 'EPERM', 'EROFS', 'ENOTDIR', 'EISDIR', 'ENOENT'].includes(error?.code)) {
    return 'STATE_WRITE_FAILED';
  }
  return 'UNKNOWN_ERROR';
}

function persistState(filePath, state) {
  try {
    saveState(filePath, state);
    return true;
  } catch {
    return false;
  }
}

async function collectClaritySnapshotInner({
  token, filePath, now = new Date(), fetchImpl = globalThis.fetch
} = {}) {
  if (!token || !filePath) return { status: 'UNCONFIGURED' };
  let state;
  try {
    state = stateForDay(filePath, now);
    if (state.last_success_at && utcDay(state.last_success_at) === utcDay(now)) {
      return { status: 'ALREADY_COLLECTED', last_success_at: state.last_success_at };
    }
    if (state.attempts_today >= MAX_ATTEMPTS_PER_DAY) {
      return { status: 'DAILY_ATTEMPT_LIMIT', last_error_code: state.last_error_code };
    }
    state.attempts_today += 1;
    // Persist the attempt before spending API quota. Never throw on disk errors.
    if (!persistState(filePath, state)) return { status: 'ERROR', error_code: 'STATE_WRITE_FAILED' };
  } catch {
    return { status: 'ERROR', error_code: 'STATE_WRITE_FAILED' };
  }
  try {
    // Exactly two requests on a successful import (under Microsoft's ten-per-project quota).
    const rawOverview = await requestExport({ token, days: 3, fetchImpl });
    const rawPaths = await requestExport({ token, days: 3, dimension: 'URL', fetchImpl });
    const overview = sanitizeClarityOverview(rawOverview);
    const pathRows = buildPathRows(rawPaths);
    const snapshot = {
      captured_at: new Date(now).toISOString(),
      window: 'rolling_previous_72_hours_utc',
      window_hours: 72,
      overlapping_windows: true,
      overview,
      overview_metrics_available: Object.keys(overview),
      overview_metrics_not_returned: CLARITY_OVERVIEW_METRICS.filter((metric) => !(metric in overview)),
      top_paths: pathRows.slice(0, MAX_TOP_PATHS),
      language_summary: summarizeLanguages(pathRows),
      data_state: (Object.keys(overview).length || pathRows.length) ? 'MEASURED' : 'EMPTY_WINDOW'
    };
    state.latest = snapshot;
    state.last_success_at = snapshot.captured_at;
    state.last_error_code = null;
    state.history = [...(state.history || []), snapshot].slice(-MAX_HISTORY);
    if (!persistState(filePath, state)) return { status: 'ERROR', error_code: 'STATE_WRITE_FAILED' };
    return { status: 'SUCCESS', last_success_at: state.last_success_at, snapshot };
  } catch (error) {
    // No HTTP body, token, or raw data is ever stored/logged.
    state.last_error_code = safeErrorCode(error);
    if ([400, 401, 403, 429].includes(error?.status)) state.attempts_today = MAX_ATTEMPTS_PER_DAY;
    persistState(filePath, state);
    return { status: 'ERROR', error_code: state.last_error_code };
  }
}

export async function collectClaritySnapshot(options = {}) {
  if (!options?.token || !options?.filePath) return { status: 'UNCONFIGURED' };
  const key = path.resolve(String(options.filePath));
  return withCollectLock(key, () => collectClaritySnapshotInner(options));
}

export function getClarityPublicSummary({ filePath, configured = false } = {}) {
  const state = filePath ? readState(filePath) : null;
  if (!configured) return { schema_version: 1, status: 'UNCONFIGURED' };
  if (!state?.latest) return {
    schema_version: 1,
    status: state?.last_error_code ? 'LAST_SYNC_FAILED' : 'WAITING_FOR_FIRST_SYNC',
    last_error_code: state?.last_error_code ?? null
  };
  return {
    schema_version: 1,
    status: state.last_error_code ? 'STALE_LAST_SYNC_FAILED' : 'READY',
    last_success_at: state.last_success_at,
    last_error_code: state.last_error_code,
    latest: state.latest,
    // These are overlapping 72-hour windows; never sum across snapshots.
    history: (state.history || []).map(x => ({
      captured_at: x.captured_at, window: x.window, overview: x.overview
    }))
  };
}

function safeCount(value) {
  const n = finiteNumeric(value);
  return n === null ? null : n;
}

/**
 * Build a privacy-safe aggregated comparison between the stored Clarity
 * snapshot and the existing first-party analytics summary. No Clarity visitor
 * is linked to a click, person or session. GSC is kept separate because the
 * existing export has no landing-page sessions.
 */
export function buildClaritySiteComparison({
  claritySummary = null, telemetrySummary = null, gscPriority = null, now = new Date()
} = {}) {
  const clarity = claritySummary || {};
  const telemetry = telemetrySummary || null;
  const latest = clarity.latest || null;
  const clarityPaths = Array.isArray(latest?.top_paths) ? latest.top_paths : [];
  const clarityByPath = new Map(clarityPaths.map((row) => [row.page_path, row]));

  const clickPages = new Map();
  const rawTopPages = Array.isArray(telemetry?.real_clicks_breakdown?.top_pages)
    ? telemetry.real_clicks_breakdown.top_pages : [];
  for (const item of rawTopPages) {
    const rawPath = typeof item === 'object' ? (item.key ?? item.page_path ?? item.path) : null;
    const count = safeCount(typeof item === 'object' ? (item.count ?? item.clicks) : item);
    const cleanPath = normalizeClaritySitePath(rawPath);
    if (!cleanPath || count === null || count <= 0) continue;
    clickPages.set(cleanPath, (clickPages.get(cleanPath) || 0) + count);
  }
  const allPaths = new Set([...clarityByPath.keys(), ...clickPages.keys()]);
  const topPathComparison = [...allPaths].map((pagePath) => {
    const row = clarityByPath.get(pagePath) || null;
    return {
      page_path: pagePath,
      language: pagePath === '/de/' || pagePath.startsWith('/de/') ? 'de' : 'nl',
      clarity_sessions: row ? (row.sessions ?? null) : null,
      clarity_metrics: row ? row.metrics : null,
      first_party_affiliate_clicks: clickPages.has(pagePath) ? clickPages.get(pagePath) : null
    };
  }).sort((a, b) => {
    const aSessions = a.clarity_sessions ?? -1;
    const bSessions = b.clarity_sessions ?? -1;
    const aClicks = a.first_party_affiliate_clicks ?? -1;
    const bClicks = b.first_party_affiliate_clicks ?? -1;
    return (bSessions - aSessions) || (bClicks - aClicks) || a.page_path.localeCompare(b.page_path);
  }).slice(0, 30);

  const languageSummary = latest?.language_summary || summarizeLanguages(
    clarityPaths.map((row) => ({ page_path: row.page_path, sessions: row.sessions ?? 0 }))
  );

  const gsc = gscPriority && typeof gscPriority === 'object' ? gscPriority : null;
  const gscDoc = gsc?.gsc && typeof gsc.gsc === 'object' ? gsc.gsc : null;
  const totals = gscDoc?.property_totals && typeof gscDoc.property_totals === 'object'
    ? {
      impressions: safeCount(gscDoc.property_totals.impressions),
      clicks: safeCount(gscDoc.property_totals.clicks),
      ctr: safeCount(gscDoc.property_totals.ctr),
      average_position: safeCount(gscDoc.property_totals.average_position)
    } : null;

  const market = telemetry?.by_market && typeof telemetry.by_market === 'object'
    ? Object.fromEntries(['nl', 'de'].map((key) => [key, {
      affiliate_clicks: safeCount(telemetry.by_market[key]?.affiliate_clicks),
      direct_offer_clicks: safeCount(telemetry.by_market[key]?.direct_offer_clicks),
      search_fallback_clicks: safeCount(telemetry.by_market[key]?.search_fallback_clicks),
      total_content_views: safeCount(telemetry.by_market[key]?.total_content_views)
    }])) : null;
  const siteLanguage = telemetry?.by_site_language && typeof telemetry.by_site_language === 'object'
    ? Object.fromEntries(['nl', 'de'].map((key) => [key, {
      site_language: telemetry.by_site_language[key]?.site_language ?? (key === 'de' ? 'de-DE' : 'nl-NL'),
      views: safeCount(telemetry.by_site_language[key]?.views),
      clicks: safeCount(telemetry.by_site_language[key]?.clicks)
    }])) : null;

  const notCombined = [
    'Clarity-bezoekers en -sessies worden niet aan individuele affiliateklikken, paspoorten of personen gekoppeld.',
    'Clarity-snapshots gebruiken overlappende 72-uursvensters; ze worden nooit opgeteld tot een meerdaags totaal.',
    'Google Search Console is alleen beschikbaar als bestaande query-/aanvraagsamenvatting zonder landingspagina-sessies; deze wordt niet per pagina aan Clarity gekoppeld.',
    'First-party affiliateklikken zijn een uitgaande klik, geen verkoop of conversie.'
  ];
  if (clarity.status !== 'READY') {
    notCombined.push('De Clarity-synchronisatie is nog niet READY; pagina- en frustratiegegevens ontbreken of zijn verouderd.');
  }

  return {
    generated_at: new Date(now).toISOString(),
    clarity_status: clarity.status || 'UNKNOWN',
    clarity_last_success_at: clarity.last_success_at ?? null,
    clarity_window: latest?.window ?? null,
    clarity_window_hours: latest?.window_hours ?? null,
    sources: {
      clarity: {
        status: clarity.status || 'UNKNOWN',
        last_success_at: clarity.last_success_at ?? null
      },
      first_party_affiliate_clicks: {
        status: telemetry ? (telemetry.data_status || telemetry.source || 'AVAILABLE') : 'NOT_AVAILABLE',
        real_affiliate_clicks_total: telemetry ? safeCount(telemetry.totals?.real_affiliate_clicks) : null,
        direct_product_clicks: telemetry ? safeCount(telemetry.totals?.direct_product_clicks) : null,
        search_link_clicks: telemetry ? safeCount(telemetry.totals?.search_link_clicks) : null,
        top_pages_limit: rawTopPages.length,
        note: 'Alleen geaggregeerde eerste-partij klikken; top_pages bevat maximaal 15 paden.'
      },
      search_console: {
        status: gscDoc?.data_available ? 'AGGREGATE_QUERY_DEMAND_ONLY' : 'NOT_AVAILABLE',
        live_api_available: gscDoc?.live_api_available === true,
        landing_pages_status: gscDoc?.landing_pages_status || 'NOT_AVAILABLE_NO_LANDING_PAGE_SESSIONS',
        source: gscDoc?.source || null,
        measurement_start: gscDoc?.measurement_start || null,
        measurement_end: gscDoc?.measurement_end || null,
        property_totals: totals,
        prioritized_total: safeCount(gsc?.summary?.prioritized_count),
        note: 'Bestaande GSC-samenvatting bevat geen landingspagina-sessies; niet automatisch per pagina gecombineerd.'
      }
    },
    language_summary: {
      clarity: languageSummary,
      first_party_by_site_language: siteLanguage,
      first_party_by_market: market
    },
    top_path_comparison: topPathComparison,
    not_combined: notCombined
  };
}

export function startClarityDailyScheduler({ token, filePath, fetchImpl = globalThis.fetch } = {}) {
  if (!token || !filePath) return null;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const result = await collectClaritySnapshot({ token, filePath, fetchImpl });
      if (result.status === 'SUCCESS') {
        console.log('[clarity-export] snapshot saved (aggregate only)');
      } else if (result.status === 'ERROR') {
        console.warn('[clarity-export] export failed:', result.error_code);
      }
    } catch (error) {
      const code = (error && typeof error.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(error.code)) ? error.code : 'UNEXPECTED_ERROR';
      console.warn('[clarity-export] export failed:', code);
    } finally {
      running = false;
    }
  };
  const first = setTimeout(tick, 10000);
  first.unref?.();
  const interval = setInterval(tick, 30 * 60 * 1000);
  interval.unref?.();
  return { interval, first };
}
