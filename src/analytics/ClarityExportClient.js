// Read-only Microsoft Clarity Data Export integration.
// Only aggregate, allowlisted numeric fields and normalized site paths are persisted.
// Never persist raw API payloads, query strings, recordings, user IDs or tokens.
import fs from 'node:fs';
import path from 'node:path';

export const CLARITY_API_ENDPOINT = 'https://www.clarity.ms/export-data/api/v1/project-live-insights';
const METRIC_KEYS = new Set([
  'totalSessionCount', 'totalBotSessionCount', 'distantUserCount',
  'PagesPerSessionPercentage', 'sessionCount', 'deadClickCount',
  'rageClickCount', 'quickbackClickCount', 'scriptErrorCount',
  'errorClickCount', 'totalCount', 'count', 'value', 'percentage',
  'averageScrollDepth', 'averageEngagementTime', 'engagementTime',
  'scrollDepth', 'totalPageViews', 'pageViews'
]);
const METRIC_NAMES = new Set([
  'Traffic', 'Popular Pages', 'PopularPages', 'Dead Click Count',
  'DeadClickCount', 'Rage Click Count', 'RageClickCount',
  'Quickback Click', 'QuickbackClick', 'Script Error Count',
  'ScriptErrorCount', 'Error Click Count', 'ErrorClickCount',
  'Engagement Time', 'EngagementTime', 'Scroll Depth', 'ScrollDepth'
]);
const MAX_ATTEMPTS_PER_DAY = 2;
const MIN_PAGE_SESSIONS = 3;

const utcDay = (date) => new Date(date).toISOString().slice(0, 10);
const finiteNumeric = (value) => {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (String(value).trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && Math.abs(n) < 1e12 ? n : null;
};

function numericFields(info) {
  const clean = {};
  if (!info || typeof info !== 'object' || Array.isArray(info)) return clean;
  for (const [key, val] of Object.entries(info)) {
    if (!METRIC_KEYS.has(key)) continue;
    const n = finiteNumeric(val);
    if (n !== null) clean[key] = n;
  }
  return clean;
}

function safeSitePath(raw) {
  if (typeof raw !== 'string' || raw.length > 2000) return null;
  try {
    const url = new URL(raw, 'https://www.stihldecoder.nl');
    if (!['www.stihldecoder.nl', 'stihldecoder.nl'].includes(url.hostname.toLowerCase())) return null;
    const decoded = decodeURIComponent(url.pathname);
    if (!decoded.startsWith('/') || decoded.length > 180 || /[\u0000-\u001f]/.test(decoded)) return null;
    // Do not store user-entered values, dynamic search paths or query parameters.
    if (/\/(?:zoeken|search|zoek|resultaten)(?:\/|$)/i.test(decoded)) return null;
    return url.pathname.replace(/\/{2,}/g, '/');
  } catch {
    return null;
  }
}

function checkedMetrics(payload) {
  if (!Array.isArray(payload)) throw new Error('INVALID_RESPONSE_SHAPE');
  return payload.filter((group) => group &&
    METRIC_NAMES.has(group.metricName) && Array.isArray(group.information));
}

export function sanitizeClarityOverview(payload) {
  const overview = {};
  for (const group of checkedMetrics(payload)) {
    // Unsegmented request: fields are site-level; never sum dimensioned rows.
    const first = group.information[0];
    const numbers = numericFields(first);
    if (Object.keys(numbers).length) overview[group.metricName] = numbers;
  }
  return overview;
}

export function sanitizeClarityPaths(payload) {
  const byPath = new Map();
  for (const group of checkedMetrics(payload)) {
    for (const info of group.information.slice(0, 1000)) {
      const url = info?.URL ?? info?.Url ?? info?.url;
      const cleanPath = safeSitePath(url);
      if (!cleanPath) continue;
      const fields = numericFields(info);
      if (!Object.keys(fields).length) continue;
      if (!byPath.has(cleanPath)) byPath.set(cleanPath, {});
      const metrics = byPath.get(cleanPath);
      // Counts can be summed across URL query variants; rates cannot.
      const prior = metrics[group.metricName] || {};
      for (const [key, value] of Object.entries(fields)) {
        const isCount = /count|views/i.test(key);
        prior[key] = isCount ? (prior[key] || 0) + value : value;
      }
      metrics[group.metricName] = prior;
    }
  }
  return [...byPath.entries()].map(([page_path, metrics]) => {
    const traffic = metrics.Traffic || {};
    const sessions = traffic.totalSessionCount ?? traffic.sessionCount ?? 0;
    return { page_path, sessions, metrics };
  }).filter((row) => row.sessions >= MIN_PAGE_SESSIONS)
    .sort((a, b) => b.sessions - a.sessions)
    .slice(0, 30);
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
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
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

export async function collectClaritySnapshot({
  token, filePath, now = new Date(), fetchImpl = globalThis.fetch
} = {}) {
  if (!token || !filePath) return { status: 'UNCONFIGURED' };
  const state = stateForDay(filePath, now);
  if (state.last_success_at && utcDay(state.last_success_at) === utcDay(now)) {
    return { status: 'ALREADY_COLLECTED', last_success_at: state.last_success_at };
  }
  if (state.attempts_today >= MAX_ATTEMPTS_PER_DAY) {
    return { status: 'DAILY_ATTEMPT_LIMIT', last_error_code: state.last_error_code };
  }
  state.attempts_today += 1;
  saveState(filePath, state); // Persist the attempt before spending API quota.
  try {
    // Two requests per day (under Microsoft's ten-per-project quota).
    const rawOverview = await requestExport({ token, days: 3, fetchImpl });
    const rawPaths = await requestExport({ token, days: 3, dimension: 'URL', fetchImpl });
    const snapshot = {
      captured_at: new Date(now).toISOString(),
      window: 'rolling_previous_72_hours_utc',
      overview: sanitizeClarityOverview(rawOverview),
      top_paths: sanitizeClarityPaths(rawPaths)
    };
    state.latest = snapshot;
    state.last_success_at = snapshot.captured_at;
    state.last_error_code = null;
    state.history = [...(state.history || []), snapshot].slice(-14);
    saveState(filePath, state);
    return { status: 'SUCCESS', last_success_at: state.last_success_at, snapshot };
  } catch (error) {
    // No HTTP body, token, or raw data is ever stored/logged.
    state.last_error_code = String(error.message || 'UNKNOWN_ERROR').slice(0, 40);
    if ([401, 403, 429].includes(error.status)) state.attempts_today = MAX_ATTEMPTS_PER_DAY;
    saveState(filePath, state);
    return { status: 'ERROR', error_code: state.last_error_code };
  }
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
