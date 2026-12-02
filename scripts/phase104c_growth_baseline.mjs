/**
 * scripts/phase104c_growth_baseline.mjs
 *
 * Legt de productiebaseline vast direct na de release van Phase 104B/104C en
 * meet wat er werkelijk gewijzigd is. Onderscheidt expliciet:
 * - gemeten organische cijfers uit de GSC-export (bron en periode erbij);
 * - commerciële runtime-cijfers (ACTIVE-aanbiedingen, unieke koopbare onderdelen);
 * - dekking per prioriteitsmodel;
 * - wat (nog) niet meetbaar is, zoals affiliate-uitgaande klikken en
 *   zoekverkeer ná de release zonder nieuwe GSC-data.
 *
 * Er wordt geen SEO-verkeersgroei geclaimd op basis van technische wijzigingen.
 *
 * Gebruik: node scripts/phase104c_growth_baseline.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectDatabaseMonitorStats, resetDatabaseMonitorCache } from '../src/databaseMonitor.js';
import { buildKeywordMapping, loadKeywordBaseline } from '../src/seo/KeywordIntelligence.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const reportPath = path.join(rootDir, 'reports', 'phase104c_production_baseline.json');

function readJson(relativePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(path.join(rootDir, relativePath), 'utf8'));
  } catch {
    return fallback;
  }
}

function main() {
  const baseline = loadKeywordBaseline();
  const mapping = buildKeywordMapping(baseline);
  const analysis = readJson('reports/phase104b_gsc_analysis.json', null);
  const coverage = readJson('reports/phase104c_affiliate_coverage.json', null);
  const syncReport = readJson('reports/phase104c_gsc_sync.json', null);

  resetDatabaseMonitorCache();
  const stats = collectDatabaseMonitorStats({}, { cache: false });

  const measuredRows = mapping.rows.filter((row) => Number.isFinite(row.impressions));
  const impressions = measuredRows.reduce((total, row) => total + row.impressions, 0);
  const clicks = measuredRows.reduce((total, row) => total + row.clicks, 0);
  const weighted = measuredRows.reduce((total, row) => total + (row.average_position || 0) * row.impressions, 0);

  const modelTraffic = (baseline.model_families || [])
    .map((family) => ({
      model_family: family.family,
      impressions: family.impressions ?? null,
      clicks: family.clicks ?? null,
      queries: family.query_count ?? null
    }))
    .filter((entry) => Number.isFinite(entry.impressions))
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, 20);

  const report = {
    schema_version: '1.0.0',
    phase: '104c',
    generated_at: new Date().toISOString(),
    release: {
      pr: 210,
      merged_commit: '241f9896b790352e4e7b5b1dcb60e4655ef7cf2b',
      production_url: 'https://www.stihldecoder.nl',
      production_commit_verified_via: '/api/version'
    },
    organic_baseline: {
      source: 'GSC-export',
      property: baseline.property || null,
      period: baseline.measurement
        ? { start: baseline.measurement.start, end: baseline.measurement.end }
        : null,
      visible_queries: measuredRows.length,
      impressions,
      clicks,
      ctr: impressions > 0 ? Number((clicks / impressions).toFixed(4)) : null,
      average_position: impressions > 0 ? Number((weighted / impressions).toFixed(2)) : null,
      note: 'Dit zijn dezelfde gemeten waarden als in Phase 104B; er is na de release nog geen nieuwe GSC-periode beschikbaar.'
    },
    post_release_organic: {
      status: 'NOT_MEASURED',
      reason: syncReport && syncReport.status === 'BLOCKED_NO_CREDENTIALS'
        ? 'Geen GSC-autorisatie in de omgeving; zonder nieuwe export is er geen nameting.'
        : 'Geen nieuwe GSC-periode beschikbaar.',
      affiliate_outbound_clicks: 'NOT_MEASURED'
    },
    commercial_baseline: {
      amazon_verified_records: stats.verifiedAmazonOfferCount,
      amazon_active: stats.activeAmazonOfferCount,
      amazon_active_nl: stats.amazonMarketplaceCounts ? stats.amazonMarketplaceCounts['amazon.nl'] : null,
      amazon_active_de: stats.amazonMarketplaceCounts ? stats.amazonMarketplaceCounts['amazon.de'] : null,
      ebay_active: stats.ebayActiveOffers,
      unique_parts_with_buy_option: stats.uniquePartsWithBuyOption,
      canonical_parts: stats.canonicalPartCount
    },
    model_coverage: coverage
      ? {
        priority_totals: coverage.priority_totals,
        worst_covered: coverage.priority_models
          .slice()
          .sort((a, b) => (a.coverage_ratio ?? 9) - (b.coverage_ratio ?? 9))
          .slice(0, 5)
          .map((entry) => ({ model: entry.model, coverage_percent: entry.coverage_percent, parts_without_buy_option: entry.parts_without_buy_option })),
        best_covered: coverage.priority_models
          .slice()
          .sort((a, b) => (b.coverage_ratio ?? -1) - (a.coverage_ratio ?? -1))
          .slice(0, 5)
          .map((entry) => ({ model: entry.model, coverage_percent: entry.coverage_percent }))
      }
      : null,
    search_demand: {
      priority_model_coverage: analysis ? analysis.priority_model_coverage : null,
      top_models_by_impressions: modelTraffic,
      needs_target: analysis ? analysis.unmapped.length : null
    },
    notes: [
      'Organische groei wordt pas gemeten wanneer een nieuwe GSC-periode beschikbaar is; technische wijzigingen zijn geen bewijs van verkeersgroei.',
      'Affiliate-uitgaande klikken zijn niet meetbaar zonder analytics-export en blijven daarom NOT_MEASURED.'
    ]
  };

  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log('Phase 104C — productiebaseline');
  console.log('=============================');
  console.log(`Organisch (gemeten)   : ${impressions} vertoningen, ${clicks} klikken, positie ${report.organic_baseline.average_position}`);
  console.log(`Amazon actief         : ${report.commercial_baseline.amazon_active}`);
  console.log(`eBay actief           : ${report.commercial_baseline.ebay_active}`);
  console.log(`Unieke koopbare delen : ${report.commercial_baseline.unique_parts_with_buy_option}`);
  console.log(`Dekking prioriteit    : ${report.model_coverage ? report.model_coverage.priority_totals.coverage_percent : 'n/a'}%`);
  console.log(`Nameting na release   : ${report.post_release_organic.status}`);
  console.log(`Rapport               : ${path.relative(rootDir, reportPath)}`);
}

main();
