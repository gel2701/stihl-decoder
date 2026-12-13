/**
 * scripts/phase104c_gsc_sync.mjs
 *
 * Automatische, uitsluitend lezende inname van Google Search Console-data via de
 * officiële Search Console API (`searchAnalytics.query`, scope `webmasters.readonly`).
 *
 * Wat het script doet:
 * - haalt de laatste 7 en 28 definitieve dagen op, plus de vergelijkbare
 *   perioden daarvoor (7 en 28 dagen verschoven);
 * - splitst naar zoekwoord (`query`) en landingspagina (`page`);
 * - bewaart een gedateerde snapshot en schrijft daarnaast een exportbestand in
 *   het bestaande `gsc_export_<start>_<end>.json`-formaat, zodat
 *   `phase104b_import_gsc.mjs` en `phase104b_gsc_weekly.mjs` ongewijzigd
 *   doorwerken;
 * - rapporteert `STALE_DATA` wanneer de API geen nieuwe, definitieve periode
 *   oplevert en `BLOCKED_NO_CREDENTIALS` wanneer er geen autorisatie is.
 *
 * Er wordt nooit een geslaagde synchronisatie geclaimd zonder werkelijk
 * opgehaalde rijen. Credentials worden niet gelogd of weggeschreven.
 *
 * Autorisatie (één van):
 *   GSC_SERVICE_ACCOUNT_JSON   volledige service-account-JSON (leesrechten op de property)
 *   GSC_CLIENT_EMAIL + GSC_PRIVATE_KEY   service account uit losse variabelen
 *   GSC_CLIENT_ID + GSC_CLIENT_SECRET + GSC_REFRESH_TOKEN   OAuth-refresh-token
 * Optioneel: GSC_PROPERTY (standaard `sc-domain:stihldecoder.nl`),
 *            GSC_FINALIZE_LAG_DAYS (standaard 3).
 *
 * Exitcodes: 0 = nieuwe data opgehaald, 3 = STALE_DATA, 2 = BLOCKED_NO_CREDENTIALS,
 *            1 = fout (bijv. 401/403 van de API).
 *
 * Gebruik:
 *   node scripts/phase104c_gsc_sync.mjs
 *   node scripts/phase104c_gsc_sync.mjs --now=2026-12-02
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const gscDir = path.join(rootDir, 'data', 'gsc');
const reportPath = path.join(rootDir, 'reports', 'phase104c_gsc_sync.json');

const DEFAULT_PROPERTY = 'sc-domain:stihldecoder.nl';
const DEFAULT_LAG_DAYS = 3;
const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API_BASE = 'https://searchconsole.googleapis.com/webmasters/v3/sites';
const ROW_LIMIT = 25000;
const MAX_PAGES = 20;

export const REQUIRED_ENV_VARS = Object.freeze({
  SERVICE_ACCOUNT_JSON: ['GSC_SERVICE_ACCOUNT_JSON'],
  SERVICE_ACCOUNT_ENV: ['GSC_CLIENT_EMAIL', 'GSC_PRIVATE_KEY'],
  OAUTH_REFRESH_TOKEN: ['GSC_CLIENT_ID', 'GSC_CLIENT_SECRET', 'GSC_REFRESH_TOKEN']
});

function argValue(name) {
  const prefix = `--${name}=`;
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : null;
}

function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

function parseIsoDate(value) {
  const [year, month, day] = String(value).split('-').map(Number);
  if (!year || !month || !day) throw new Error(`Ongeldige datum: ${value}`);
  return new Date(Date.UTC(year, month - 1, day));
}

function shiftDays(date, days) {
  return new Date(date.getTime() + days * 86400000);
}

/**
 * De vier meetvensters. `end` is de laatste definitieve dag; de API levert
 * recentere dagen pas later definitief aan, daarom de expliciete lag.
 */
export function computeWindows(nowIso, lagDays = DEFAULT_LAG_DAYS) {
  const now = typeof nowIso === 'string' ? parseIsoDate(nowIso.slice(0, 10)) : new Date(nowIso);
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const end = shiftDays(today, -Math.max(0, lagDays));
  const windows = {
    last7: { start: isoDate(shiftDays(end, -6)), end: isoDate(end) },
    last28: { start: isoDate(shiftDays(end, -27)), end: isoDate(end) },
    last90: { start: isoDate(shiftDays(end, -89)), end: isoDate(end) }
  };
  const last7Start = shiftDays(end, -6);
  const last28Start = shiftDays(end, -27);
  const last90Start = shiftDays(end, -89);
  windows.previous7 = { start: isoDate(shiftDays(last7Start, -7)), end: isoDate(shiftDays(last7Start, -1)) };
  windows.previous28 = { start: isoDate(shiftDays(last28Start, -28)), end: isoDate(shiftDays(last28Start, -1)) };
  windows.previous90 = { start: isoDate(shiftDays(last90Start, -90)), end: isoDate(shiftDays(last90Start, -1)) };
  return windows;
}

/** Bepaalt welke autorisatievorm beschikbaar is, zonder waarden te loggen. */
export function detectAuthMode(env = process.env) {
  if (env.GSC_SERVICE_ACCOUNT_JSON && env.GSC_SERVICE_ACCOUNT_JSON.trim()) return 'SERVICE_ACCOUNT_JSON';
  if (env.GSC_CLIENT_EMAIL && env.GSC_PRIVATE_KEY) return 'SERVICE_ACCOUNT_ENV';
  if (env.GSC_CLIENT_ID && env.GSC_CLIENT_SECRET && env.GSC_REFRESH_TOKEN) return 'OAUTH_REFRESH_TOKEN';
  return null;
}

/**
 * Versheid van de nieuwste beschikbare data. Zonder nieuwe periode is er geen
 * sync; dat is STALE_DATA en geen succes.
 */
export function classifyFreshness({ newestDataEnd, previousNewestEnd, maxAgeDays = 10, nowIso }) {
  const now = typeof nowIso === 'string' ? parseIsoDate(nowIso.slice(0, 10)) : new Date(nowIso);
  if (!newestDataEnd) return { status: 'NO_DATA', age_days: null };
  const ageDays = Math.round((now.getTime() - parseIsoDate(newestDataEnd).getTime()) / 86400000);
  if (previousNewestEnd && newestDataEnd <= previousNewestEnd) {
    return { status: 'STALE_DATA', age_days: ageDays, reason: 'NO_NEWER_PERIOD_AVAILABLE' };
  }
  if (ageDays > maxAgeDays) {
    return { status: 'STALE_DATA', age_days: ageDays, reason: 'NEWEST_PERIOD_TOO_OLD' };
  }
  return { status: 'FRESH', age_days: ageDays };
}

async function postJson(url, body, headers = {}, { timeoutMs = 30000, attempts = 3 } = {}) {
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      const text = await response.text();
      if (response.ok) return text ? JSON.parse(text) : {};
      // 429 en 5xx zijn herhaalbaar; 401/403 niet (dat is een autorisatieprobleem).
      if ((response.status === 429 || response.status >= 500) && attempt < attempts) {
        const retryAfter = Number(response.headers.get('retry-after')) || attempt * 2;
        await new Promise((resolve) => setTimeout(resolve, retryAfter * 1000));
        continue;
      }
      const error = new Error(`HTTP ${response.status}: ${text.slice(0, 400)}`);
      error.status = response.status;
      throw error;
    } catch (error) {
      lastError = error;
      if (error.name === 'AbortError' && attempt < attempts) continue;
      if (error.status && error.status !== 429 && error.status < 500) throw error;
      if (attempt >= attempts) throw lastError;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError || new Error('Onbekende fout bij het ophalen van GSC-data');
}

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

/** Service-account-JWT (RS256) naar een access token met leesrechten. */
export async function serviceAccountToken({ clientEmail, privateKey }) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64url(JSON.stringify({
    iss: clientEmail,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat: now,
    exp: now + 3600
  }));
  const signingInput = `${header}.${payload}`;
  const signature = crypto.createSign('RSA-SHA256').update(signingInput).sign(privateKey.replace(/\\n/g, '\n'), 'base64url');
  const assertion = `${signingInput}.${signature}`;
  const token = await postJson(TOKEN_URL, {
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion
  }, {}, { timeoutMs: 20000 });
  if (!token.access_token) throw new Error('Geen access_token ontvangen van Google');
  return token.access_token;
}

/** OAuth-refresh-token naar een access token met leesrechten. */
export async function refreshTokenToken({ clientId, clientSecret, refreshToken }) {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken
  });
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Token-endpoint HTTP ${response.status}`);
  const parsed = JSON.parse(text);
  if (!parsed.access_token) throw new Error('Geen access_token ontvangen van Google');
  return parsed.access_token;
}

async function getAccessToken(env) {
  const mode = detectAuthMode(env);
  if (mode === 'SERVICE_ACCOUNT_JSON') {
    const parsed = JSON.parse(env.GSC_SERVICE_ACCOUNT_JSON);
    return { token: await serviceAccountToken({ clientEmail: parsed.client_email, privateKey: parsed.private_key }), mode };
  }
  if (mode === 'SERVICE_ACCOUNT_ENV') {
    return {
      token: await serviceAccountToken({ clientEmail: env.GSC_CLIENT_EMAIL, privateKey: env.GSC_PRIVATE_KEY }),
      mode
    };
  }
  if (mode === 'OAUTH_REFRESH_TOKEN') {
    return {
      token: await refreshTokenToken({
        clientId: env.GSC_CLIENT_ID,
        clientSecret: env.GSC_CLIENT_SECRET,
        refreshToken: env.GSC_REFRESH_TOKEN
      }),
      mode
    };
  }
  return { token: null, mode: null };
}

/** Eén searchAnalytics-aanroep met paginering; levert kale rijen. */
export async function querySearchAnalytics({ token, property, window, dimensions, dimensionFilterGroups = null, rowLimit = ROW_LIMIT, fetchImpl = null }) {
  const url = `${API_BASE}/${encodeURIComponent(property)}/searchAnalytics/query`;
  const rows = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const body = {
      startDate: window.start,
      endDate: window.end,
      dimensions,
      type: 'web',
      dataState: 'final',
      rowLimit,
      startRow: page * rowLimit,
      ...(Array.isArray(dimensionFilterGroups) && dimensionFilterGroups.length > 0 ? { dimensionFilterGroups } : {})
    };
    const payload = fetchImpl
      ? await fetchImpl({ url, body, token })
      : await postJson(url, body, { authorization: `Bearer ${token}` });
    const batch = Array.isArray(payload.rows) ? payload.rows : [];
    rows.push(...batch);
    if (batch.length < rowLimit) break;
  }
  return rows;
}

function toMetricRow(row) {
  return {
    keys: row.keys || [],
    clicks: row.clicks || 0,
    impressions: row.impressions || 0,
    ctr: typeof row.ctr === 'number' ? row.ctr : null,
    position: typeof row.position === 'number' ? row.position : null
  };
}

/**
 * Bouwt het exportdocument in het bestaande `gsc_export_*.json`-formaat.
 * Alleen werkelijk opgehaalde rijen; niets aangevuld of geschat.
 */
export function buildExportDocument({ property, window, rows, totals, importedAt, truncated = false }) {
  const metricRows = rows.map(toMetricRow).sort((a, b) => b.impressions - a.impressions);
  return {
    schema_version: '2.0.0',
    phase: '104c',
    source: 'Google Search Console API (searchAnalytics.query)',
    property,
    start_date: window.start,
    end_date: window.end,
    data_state: 'final',
    search_type: 'web',
    dimensions: ['query'],
    row_count: metricRows.length,
    truncated,
    imported_at: importedAt,
    notes: [
      'Automatisch opgehaald via de officiële Search Console API met leesrechten.',
      'Google houdt geanonimiseerde zoekopdrachten achter; de som van de zichtbare zoekopdrachten is daarom lager dan het property-totaal.',
      'Rijen zijn [query, clicks, impressions, average_position]; er zijn geen waarden aangevuld of geschat.'
    ],
    property_totals: totals || null,
    rows: metricRows.map((row) => [row.keys[0] || '', row.clicks, row.impressions, row.position])
  };
}

function newestExistingExportEnd() {
  if (!fs.existsSync(gscDir)) return null;
  const ends = fs.readdirSync(gscDir)
    .filter((file) => /^gsc_export_\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.json$/.test(file))
    .map((file) => file.replace(/^gsc_export_\d{4}-\d{2}-\d{2}_/, '').replace(/\.json$/, ''))
    .sort();
  return ends.length > 0 ? ends[ends.length - 1] : null;
}

function writeReport(payload) {
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

export async function main({ env = process.env, fetchImpl = null, nowIso = argValue('now') || new Date().toISOString() } = {}) {
  const property = env.GSC_PROPERTY || DEFAULT_PROPERTY;
  const lagDays = Number(env.GSC_FINALIZE_LAG_DAYS || DEFAULT_LAG_DAYS);
  const windows = computeWindows(nowIso, Number.isFinite(lagDays) ? lagDays : DEFAULT_LAG_DAYS);
  const mode = detectAuthMode(env);
  const baseReport = {
    schema_version: '1.0.0',
    phase: '104c',
    generated_at: new Date().toISOString(),
    property,
    finalize_lag_days: lagDays,
    windows,
    auth: {
      mode,
      required_env_vars: mode ? REQUIRED_ENV_VARS[mode] : Object.values(REQUIRED_ENV_VARS).flat(),
      documentation: 'Service account met leesrechten op de property, of een OAuth-refresh-token met scope webmasters.readonly.'
    }
  };

  if (!mode) {
    writeReport({
      ...baseReport,
      status: 'BLOCKED_NO_CREDENTIALS',
      synced: false,
      reason: 'Geen GSC-autorisatie aanwezig in de omgeving. Er is niets opgehaald en er wordt geen synchronisatie geclaimd.',
      needed: baseReport.auth.required_env_vars
    });
    return { status: 'BLOCKED_NO_CREDENTIALS', exitCode: 2, report: baseReport };
  }

  try {
    const { token } = await getAccessToken(env);
    const fetchWindow = async (window, dimensions, dimensionFilterGroups = null) => querySearchAnalytics({
      token, property, window, dimensions, dimensionFilterGroups, fetchImpl
    }).then((rows) => rows.map(toMetricRow));

    const countryFilter = (iso3) => [{
      groupType: 'and',
      filters: [{ dimension: 'country', operator: 'equals', expression: iso3 }]
    }];

    const last28Queries = await fetchWindow(windows.last28, ['query']);
    const last28Pages = await fetchWindow(windows.last28, ['page']);
    const last28Countries = await fetchWindow(windows.last28, ['country']);
    const last28Devices = await fetchWindow(windows.last28, ['device']);
    const last28NlQueries = await fetchWindow(windows.last28, ['query'], countryFilter('nld')).catch(() => []);
    const last28DeQueries = await fetchWindow(windows.last28, ['query'], countryFilter('deu')).catch(() => []);
    const last28NlPages = await fetchWindow(windows.last28, ['page'], countryFilter('nld')).catch(() => []);
    const last28DePages = await fetchWindow(windows.last28, ['page'], countryFilter('deu')).catch(() => []);
    const last7Queries = await fetchWindow(windows.last7, ['query']);
    const last7Pages = await fetchWindow(windows.last7, ['page']);
    const last90Queries = await fetchWindow(windows.last90, ['query']).catch(() => []);
    const last90Pages = await fetchWindow(windows.last90, ['page']).catch(() => []);
    const last90Countries = await fetchWindow(windows.last90, ['country']).catch(() => []);
    const previous28Queries = await fetchWindow(windows.previous28, ['query']);
    const previous7Queries = await fetchWindow(windows.previous7, ['query']);
    const totalsRows = await querySearchAnalytics({
      token, property, window: windows.last28, dimensions: [], fetchImpl
    }).catch(() => []);
    const totals = totalsRows.length > 0
      ? {
        clicks: totalsRows[0].clicks || 0,
        impressions: totalsRows[0].impressions || 0,
        ctr: totalsRows[0].ctr ?? null,
        average_position: totalsRows[0].position ?? null
      }
      : null;

    const fetchedRows = last28Queries.length;
    const previousNewestEnd = newestExistingExportEnd();
    const freshness = classifyFreshness({
      newestDataEnd: windows.last28.end,
      previousNewestEnd,
      nowIso
    });

    if (fetchedRows === 0) {
      writeReport({
        ...baseReport,
        status: 'STALE_DATA',
        synced: false,
        freshness,
        reason: 'De API gaf voor deze periode geen definitieve rijen terug; er is geen nieuwe data opgeslagen.',
        counts: { last28_queries: 0, last7_queries: last7Queries.length }
      });
      return { status: 'STALE_DATA', exitCode: 3, report: baseReport };
    }

    const snapshotPath = path.join(gscDir, `api_snapshot_${windows.last28.end}.json`);
    const exportPath = path.join(gscDir, `gsc_export_${windows.last28.start}_${windows.last28.end}.json`);
    const snapshot = {
      schema_version: '1.1.0',
      phase: '104c',
      generated_at: new Date().toISOString(),
      property,
      source: 'Google Search Console API',
      auth_mode: mode,
      windows,
      counts: {
        last28_queries: last28Queries.length,
        last28_pages: last28Pages.length,
        last28_countries: last28Countries.length,
        last28_devices: last28Devices.length,
        last28_nl_queries: last28NlQueries.length,
        last28_de_queries: last28DeQueries.length,
        last7_queries: last7Queries.length,
        last7_pages: last7Pages.length,
        last90_queries: last90Queries.length,
        last90_pages: last90Pages.length,
        previous28_queries: previous28Queries.length,
        previous7_queries: previous7Queries.length
      },
      totals,
      freshness,
      queries: {
        last7: last7Queries,
        last28: last28Queries,
        last90: last90Queries,
        previous7: previous7Queries,
        previous28: previous28Queries
      },
      pages: { last7: last7Pages, last28: last28Pages, last90: last90Pages },
      countries: { last28: last28Countries, last90: last90Countries },
      devices: { last28: last28Devices },
      markets: {
        nl: { queries_last28: last28NlQueries, pages_last28: last28NlPages },
        de: { queries_last28: last28DeQueries, pages_last28: last28DePages }
      }
    };

    fs.mkdirSync(gscDir, { recursive: true });
    fs.writeFileSync(snapshotPath, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');

    const exportDoc = buildExportDocument({
      property,
      window: windows.last28,
      rows: last28Queries,
      totals,
      importedAt: isoDate(parseIsoDate(nowIso.slice(0, 10)))
    });
    // Een bestaand exportbestand met dezelfde periode wordt niet stilzwijgend
    // overschreven: dan is er geen nieuwe data en blijft de vorige staan.
    let exported = false;
    if (!fs.existsSync(exportPath)) {
      fs.writeFileSync(exportPath, `${JSON.stringify(exportDoc, null, 2)}\n`, 'utf8');
      exported = true;
    }

    const status = freshness.status === 'FRESH' && exported ? 'SYNCED' : 'STALE_DATA';
    writeReport({
      ...baseReport,
      status,
      synced: exported,
      freshness,
      counts: snapshot.counts,
      totals,
      snapshot: path.relative(rootDir, snapshotPath),
      export_file: path.relative(rootDir, exportPath),
      export_written: exported,
      previous_newest_export_end: previousNewestEnd,
      newest_data_end: windows.last28.end,
      reason: status === 'SYNCED'
        ? null
        : (exported ? 'Periode is ouder dan de bestaande export.' : 'Er bestaat al een export voor deze periode; niets overschreven.')
    });
    return { status, exitCode: status === 'SYNCED' ? 0 : 3, report: { ...baseReport, status } };
  } catch (error) {
    writeReport({
      ...baseReport,
      status: 'ERROR',
      synced: false,
      error: String(error.message || error).slice(0, 500),
      hint: error.status === 401 || error.status === 403
        ? 'Controleer of het service-account of de OAuth-client leesrechten heeft op de property.'
        : null
    });
    return { status: 'ERROR', exitCode: 1, report: baseReport, error };
  }
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  main().then((result) => {
    const { report } = result;
    console.log('Phase 104C — automatische GSC-inname');
    console.log('=====================================');
    console.log(`Property      : ${report.property}`);
    console.log(`Periode       : ${report.windows.last28.start} t/m ${report.windows.last28.end}`);
    console.log(`Autorisatie   : ${report.auth.mode || 'niet aanwezig'}`);
    console.log(`Status        : ${result.status}`);
    if (result.status === 'BLOCKED_NO_CREDENTIALS') {
      console.log(`Benodigd      : ${report.auth.required_env_vars.join(', ')}`);
    }
    if (result.status === 'ERROR') console.log(`Fout          : ${result.error.message.slice(0, 300)}`);
    console.log(`Rapport       : ${path.relative(rootDir, reportPath)}`);
    process.exitCode = result.exitCode;
  }).catch((error) => {
    console.error('Onverwachte fout bij de GSC-inname:', error.message);
    process.exitCode = 1;
  });
}
