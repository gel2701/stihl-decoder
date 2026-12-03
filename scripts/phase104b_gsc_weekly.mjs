/**
 * scripts/phase104b_gsc_weekly.mjs
 *
 * Herhaalbare wekelijkse verwerking van een GSC-export.
 *
 * - Leest de nieuwste `data/gsc/gsc_export_*.json` (of `--export=<pad>`).
 * - Vergelijkt met de vorige snapshot in `data/gsc/weekly/` (of `--previous=<pad>`).
 * - Schrijft een nieuwe snapshot en `reports/phase104b_gsc_weekly.json`.
 *
 * Live GSC-toegang: dit script gebruikt géén Google API-credentials. Zonder
 * exportbestand is er geen meting en blijft alles NOT_MEASURED. Er wordt geen
 * automatische synchronisatie geclaimd die niet is uitgevoerd.
 *
 * Gebruik:
 *   node scripts/phase104b_gsc_weekly.mjs
 *   node scripts/phase104b_gsc_weekly.mjs --export=data/gsc/gsc_export_2026-11-02_2026-11-29.json
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  buildKeywordMapping,
  buildWeeklyDigest,
  getQueryOpportunities,
  loadKeywordBaseline
} from '../src/seo/KeywordIntelligence.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const gscDir = path.join(rootDir, 'data', 'gsc');
const weeklyDir = path.join(gscDir, 'weekly');
const reportPath = path.join(rootDir, 'reports', 'phase104b_gsc_weekly.json');

function argValue(name) {
  const prefix = `--${name}=`;
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : null;
}

function findLatestExport() {
  const explicit = argValue('export');
  if (explicit) return path.resolve(rootDir, explicit);
  if (!fs.existsSync(gscDir)) return null;
  const files = fs.readdirSync(gscDir)
    .filter((file) => /^gsc_export_.*\.json$/.test(file))
    .map((file) => ({ file, mtime: fs.statSync(path.join(gscDir, file)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  return files.length > 0 ? path.join(gscDir, files[0].file) : null;
}

function readSnapshot(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function previousSnapshotPath(currentEnd) {
  const explicit = argValue('previous');
  if (explicit) return path.resolve(rootDir, explicit);
  if (!fs.existsSync(weeklyDir)) return null;
  const candidates = fs.readdirSync(weeklyDir)
    .filter((file) => /^snapshot_.*\.json$/.test(file) && !file.includes(currentEnd || '___'))
    .map((file) => ({ file, mtime: fs.statSync(path.join(weeklyDir, file)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  return candidates.length > 0 ? path.join(weeklyDir, candidates[0].file) : null;
}

function buildDeltas(currentRows, previous) {
  if (!previous || !Array.isArray(previous.rows)) {
    return {
      status: 'NOT_MEASURED',
      reason: 'Geen eerdere export beschikbaar; zonder tweede meting zijn nieuwe, stijgende of dalende zoekwoorden niet vast te stellen.',
      new_queries: null,
      lost_queries: null,
      rising: null,
      falling: null
    };
  }

  const previousMap = new Map(previous.rows.map((row) => [row.query, row]));
  const currentMap = new Map(currentRows.map((row) => [row.query, row]));

  const newQueries = currentRows.filter((row) => !previousMap.has(row.query));
  const lostQueries = previous.rows.filter((row) => !currentMap.has(row.query));
  const rising = [];
  const falling = [];

  for (const row of currentRows) {
    const before = previousMap.get(row.query);
    if (!before) continue;
    const delta = (row.impressions || 0) - (before.impressions || 0);
    if (delta > 0) rising.push({ query: row.query, delta_impressions: delta, impressions: row.impressions, previous_impressions: before.impressions });
    if (delta < 0) falling.push({ query: row.query, delta_impressions: delta, impressions: row.impressions, previous_impressions: before.impressions });
  }

  return {
    status: 'MEASURED',
    previous_period: previous.period || null,
    new_queries: newQueries.map((row) => row.query),
    lost_queries: lostQueries.map((row) => row.query),
    rising: rising.sort((a, b) => b.delta_impressions - a.delta_impressions).slice(0, 25),
    falling: falling.sort((a, b) => a.delta_impressions - b.delta_impressions).slice(0, 25)
  };
}

/**
 * Status van de automatische GSC-inname. `phase104c_gsc_sync.mjs` schrijft dit
 * rapport; zonder dat rapport wordt er geen live-koppeling geclaimd.
 */
function readSyncStatus() {
  const syncReportPath = path.join(rootDir, 'reports', 'phase104c_gsc_sync.json');
  if (!fs.existsSync(syncReportPath)) {
    return {
      available: false,
      status: 'NOT_RUN',
      note: 'Er is nog geen automatische inname uitgevoerd; dit rapport komt uit een exportbestand.'
    };
  }
  try {
    const sync = JSON.parse(fs.readFileSync(syncReportPath, 'utf8'));
    return {
      available: Boolean(sync.synced),
      status: sync.status || 'UNKNOWN',
      auth_mode: sync.auth ? sync.auth.mode : null,
      property: sync.property || null,
      newest_data_end: sync.newest_data_end || (sync.windows && sync.windows.last28 ? sync.windows.last28.end : null),
      synced_at: sync.generated_at || null,
      note: sync.reason || null
    };
  } catch {
    return { available: false, status: 'UNREADABLE', note: 'Het syncrapport kon niet worden gelezen.' };
  }
}

function main() {
  const exportPath = findLatestExport();
  if (!exportPath) {
    console.error('Geen GSC-export gevonden in data/gsc/. Er is niets gemeten of geschreven.');
    process.exitCode = 1;
    return;
  }

  const exportDoc = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
  const rows = (exportDoc.rows || []).map((row) => (Array.isArray(row)
    ? { query: row[0], clicks: row[1], impressions: row[2], average_position: row[3] }
    : row));
  const period = { start: exportDoc.start_date, end: exportDoc.end_date };

  let baseline = loadKeywordBaseline();

  // Het rapport moet dezelfde dataset beschrijven als de gekozen export. Hoort de
  // baseline bij een andere periode of andere totalen, dan wordt die eerst uit
  // precies deze export opnieuw opgebouwd; anders zou een oud totaal onder een
  // nieuwe periode worden gerapporteerd.
  const exportImpressions = rows.reduce((total, row) => total + (row.impressions || 0), 0);
  const exportClicks = rows.reduce((total, row) => total + (row.clicks || 0), 0);
  const measurement = baseline.measurement || {};
  const baselineMatchesExport = measurement.start === period.start
    && measurement.end === period.end
    && measurement.unique_queries_visible === rows.length
    && measurement.visible_query_impressions === exportImpressions
    && measurement.visible_query_clicks === exportClicks;
  if (!baselineMatchesExport) {
    console.log(`Baseline hoort niet bij ${period.start} t/m ${period.end}; importeren uit deze export...`);
    const importResult = spawnSync(
      process.execPath,
      [path.join(__dirname, 'phase104b_import_gsc.mjs'), `--export=${path.relative(rootDir, exportPath)}`],
      { stdio: 'inherit' }
    );
    if (importResult.status !== 0) {
      console.error('Import uit de gekozen export is mislukt; er is niets verwerkt.');
      process.exitCode = 1;
      return;
    }
    baseline = loadKeywordBaseline();
  }

  const mapping = buildKeywordMapping(baseline);
  const digest = buildWeeklyDigest(mapping);
  const opportunities = getQueryOpportunities(mapping);

  const snapshotPath = path.join(weeklyDir, `snapshot_${period.end || 'onbekend'}.json`);
  const previous = readSnapshot(previousSnapshotPath(period.end));

  const deltas = buildDeltas(rows.map((row) => ({ query: row.query, impressions: row.impressions, clicks: row.clicks })), previous);

  const payload = {
    schema_version: '1.0.0',
    phase: '104b',
    generated_at: new Date().toISOString(),
    source: {
      export_file: path.relative(rootDir, exportPath),
      property: exportDoc.property || null,
      period,
      live_gsc_connection: readSyncStatus()
    },
    totals: digest.totals,
    intent_breakdown: digest.intent_breakdown,
    per_query_metrics_available: digest.per_query_metrics_available,
    deltas,
    opportunities: {
      high_impressions_low_ctr: opportunities.high_impressions_low_ctr.slice(0, 25),
      positions_11_20: opportunities.positions_11_20.slice(0, 25),
      commercial: opportunities.commercial_queries,
      without_landing_page: opportunities.without_landing_page.slice(0, 25)
    },
    priority_model_coverage: digest.priority_model_coverage,
    families: digest.families.slice(0, 30),
    cannibalization: digest.cannibalization,
    not_measured: digest.not_measured
  };

  fs.mkdirSync(weeklyDir, { recursive: true });
  fs.writeFileSync(snapshotPath, `${JSON.stringify({ period, generated_at: payload.generated_at, rows: rows.map((row) => ({ query: row.query, impressions: row.impressions, clicks: row.clicks, average_position: row.average_position })) }, null, 2)}\n`, 'utf8');

  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

  console.log('Phase 104B — wekelijkse GSC-verwerking');
  console.log('=======================================');
  console.log(`Export             : ${payload.source.export_file}`);
  console.log(`Periode            : ${period.start} t/m ${period.end}`);
  console.log(`Zoekvragen         : ${rows.length}`);
  console.log(`Vertoningen        : ${digest.totals.visible_query_impressions}`);
  console.log(`Klikken            : ${digest.totals.visible_query_clicks}`);
  console.log(`Delta's            : ${deltas.status}`);
  const syncStatus = readSyncStatus();
  console.log(`Live GSC-koppeling : ${syncStatus.available ? `ja (${syncStatus.status})` : `nee (${syncStatus.status})`}`);
  console.log(`Snapshot           : ${path.relative(rootDir, snapshotPath)}`);
  console.log(`Rapport            : ${path.relative(rootDir, reportPath)}`);
}

main();
