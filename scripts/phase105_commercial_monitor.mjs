/**
 * scripts/phase105_commercial_monitor.mjs
 *
 * Interne commerciële rapportage voor STIHLDecoder.nl (Phase 105).
 *
 * Combineert drie bronnen strikt gescheiden:
 * - officiële Amazon Associates-export (verkochte eenheden, commissie);
 * - eigen eerste-partij uitgaande klikken (alleen consent + mens, test- en
 *   automatiseringsverkeer uitgesloten);
 * - Google Search Console (uitsluitend Google-organisch).
 *
 * Deze omgeving is niet de productiedatabase: de eigen klikmeting wordt daarom
 * als `LOCAL_ENVIRONMENT` gerapporteerd en nooit als productiecijfer.
 *
 * Gebruik:
 *   node scripts/phase105_commercial_monitor.mjs
 *   node scripts/phase105_commercial_monitor.mjs --associates=data/amazon/associates_export.csv
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

import { computeConversionMetrics, parseAssociatesCsv, summarizeAssociatesReport } from '../src/analytics/AmazonAssociatesReport.js';
import { summarizeOutboundClicks } from '../src/analytics/AffiliateClickIntegrity.js';
import { buildCommercialPerformance } from '../src/analytics/CommercialPerformance.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const reportPath = path.join(rootDir, 'reports', 'phase105_commercial_monitor.json');

function argValue(name) {
  const prefix = `--${name}=`;
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : null;
}

function readJson(relativePath) {
  const absolute = path.isAbsolute(relativePath) ? relativePath : path.join(rootDir, relativePath);
  return fs.existsSync(absolute) ? JSON.parse(fs.readFileSync(absolute, 'utf8')) : null;
}

function loadAssociates() {
  const explicit = argValue('associates');
  if (!explicit) {
    return {
      associates: null,
      source: null,
      note: 'Geen officiële Associates-export opgegeven; verkochte eenheden en commissie blijven NOT_MEASURED.'
    };
  }
  const absolute = path.resolve(rootDir, explicit);
  if (!fs.existsSync(absolute)) {
    return { associates: null, source: explicit, note: 'Opgegeven exportbestand bestaat niet; niets gemeten.' };
  }
  const parsed = parseAssociatesCsv(fs.readFileSync(absolute, 'utf8'));
  if (parsed.status !== 'PARSED') {
    return {
      associates: null,
      source: explicit,
      parse_status: parsed.status,
      missing_columns: parsed.missing,
      ignored_headers: parsed.ignored_headers,
      note: 'De export is niet eenduidig te lezen; er wordt niets geschat.'
    };
  }
  return { associates: summarizeAssociatesReport(parsed.rows), source: explicit, parse_status: parsed.status };
}

/**
 * Zonder nieuwe export blijven de vastgelegde officiële cijfers de laatst
 * gemeten stand. Ze worden als baseline gemarkeerd, niet als nieuwe meting.
 */
function associatesFromBaseline(baseline) {
  const totals = baseline?.totals;
  if (!totals || !['clicks', 'ordered', 'shipped', 'commission'].every((key) => Number.isFinite(totals[key]))) return null;
  return {
    data_status: 'MEASURED_OFFICIAL_MARKETPLACE_REPORT_BASELINE',
    period: baseline.period || null,
    totals: {
      clicks: totals.clicks,
      ordered: totals.ordered,
      shipped: totals.shipped,
      commission: totals.commission
    },
    conversion: computeConversionMetrics(totals),
    by_marketplace: [],
    unmapped_tracking_ids: []
  };
}

function loadOutboundClicks() {
  const dbPath = path.resolve(argValue('local-db') || path.join(rootDir, 'data', 'stihl_database.db'));
  if (!fs.existsSync(dbPath)) return summarizeOutboundClicks([]);
  let db;
  try {
    db = new Database(dbPath, { readonly: true });
    const rows = db.prepare(
      `SELECT event_type, is_test, metadata_json FROM analytics_events
       WHERE event_type IN ('affiliate_click','amazon_verified_product_click','amazon_search_fallback_click','ebay_verified_product_click','ebay_search_fallback_click')`
    ).all();
    return summarizeOutboundClicks(rows);
  } catch {
    return summarizeOutboundClicks([]);
  } finally {
    if (db) db.close();
  }
}

function main() {
  const baseline = readJson('reports/phase105_commercial_baseline.json');
  const coveragePath = ['reports/phase105_affiliate_coverage.json', 'reports/phase104c_affiliate_coverage.json']
    .find((relative) => fs.existsSync(path.join(rootDir, relative)));
  const coverage = coveragePath ? readJson(coveragePath) : null;
  const gsc = readJson('reports/phase104b_gsc_analysis.json');
  const associatesLoad = loadAssociates();
  const baselineAssociates = associatesLoad.associates ? null : associatesFromBaseline(baseline);
  const organic = gsc?.measurement
    ? { period: { start: gsc.measurement.start, end: gsc.measurement.end }, clicks: gsc.measurement.clicks, impressions: gsc.measurement.impressions }
    : null;

  const report = buildCommercialPerformance({
    associates: associatesLoad.associates || baselineAssociates,
    outbound: loadOutboundClicks(),
    organic,
    coverage,
    baseline: baseline
      ? {
          source: baseline.source,
          marketplace: baseline.marketplace,
          period: baseline.period,
          totals: baseline.totals
        }
      : null,
    environment: 'LOCAL_ENVIRONMENT'
  });

  fs.writeFileSync(reportPath, `${JSON.stringify({
    ...report,
    sources: {
      baseline: 'reports/phase105_commercial_baseline.json',
      associates_export: associatesLoad.source,
      gsc: 'reports/phase104b_gsc_analysis.json',
      coverage: coveragePath,
      outbound_clicks: 'LOCAL_ENVIRONMENT analytics_events (niet productie)'
    },
    source_notes: [associatesLoad.note, baselineAssociates ? 'Geen nieuwe export: de vastgelegde officiële baseline is de laatst gemeten stand (geen nieuwe meting).' : null].filter(Boolean)
  }, null, 2)}\n`, 'utf8');

  const monetization = report.monetization;
  console.log('▶ Phase 105 — commercieel monitor');
  console.log(`  omgeving: ${report.environment}`);
  if (monetization.data_status === 'NOT_MEASURED') {
    console.log(`  officiële marketplace-cijfers: NOT_MEASURED (${monetization.reason})`);
  } else {
    console.log(`  officieel: ${monetization.registered_clicks} klikken, ${monetization.ordered_items} besteld, ${monetization.shipped_items} verzonden, €${monetization.commission} commissie`);
    console.log(`  conversie: ${monetization.conversion?.ordered_conversion_percent ?? 'null'}% | commissie per klik: €${monetization.conversion?.commission_per_click ?? 'null'}`);
  }
  console.log(`  eigen uitgaande klikken: ${report.first_party_outbound_clicks.data_status} (${report.first_party_outbound_clicks.outbound_clicks ?? 0})`);
  console.log(`  verkeersreconciliatie: ${report.traffic_reconciliation.data_status} (${report.traffic_reconciliation.amazon_registered_clicks ?? 'null'} marketplaceklikken / ${report.traffic_reconciliation.google_organic_clicks ?? 'null'} GSC-klikken, geen aandeel toegekend)`);
  console.log(`  rapport: reports/phase105_commercial_monitor.json`);
}

main();
