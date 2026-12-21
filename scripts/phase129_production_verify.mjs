#!/usr/bin/env node
/**
 * scripts/phase129_production_verify.mjs
 *
 * Read-only production verification after the Phase 129 deployment.
 * Opens only own-site pages/APIs; never follows or opens affiliate links.
 * Writes evidence JSON files under output/phase129/.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BASE = 'https://www.stihldecoder.nl';
const OUT_DIR = path.join(ROOT, 'output', 'phase129');

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const writeJson = (name, value) => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, name), JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');

async function fetchJsonTimed(url) {
  const started = Date.now();
  const res = await fetch(url, {
    signal: AbortSignal.timeout(90000),
    headers: { 'User-Agent': 'STIHLDecoder-Phase129-Verify/1.0 (read-only)' }
  });
  const ms = Date.now() - started;
  const bodyText = await res.text();
  let data = null;
  try { data = JSON.parse(bodyText); } catch { /* keep null */ }
  return { status: res.status, ms, bytes: Buffer.byteLength(bodyText), data, headers: { cache_control: res.headers.get('cache-control') } };
}

async function main() {
  const receipt = readJson('output/phase129/ebay_import_receipt.json');
  const baseline = readJson('output/phase129/buyable_before.json');
  const beforeSummary = readJson('output/phase129/analytics_summary_before.json');

  const version = await fetchJsonTimed(`${BASE}/api/version`);
  const buyable = await fetchJsonTimed(`${BASE}/api/database-monitor/buyable-parts.json`);
  const coverage = await fetchJsonTimed(`${BASE}/api/database-monitor/coverage.json`);
  const analyticsCold = await fetchJsonTimed(`${BASE}/api/database-monitor/analytics-summary.json`);
  const analyticsWarm = await fetchJsonTimed(`${BASE}/api/database-monitor/analytics-summary.json`);

  writeJson('buyable_after.json', buyable.data);
  writeJson('coverage_after.json', coverage.data);
  writeJson('analytics_summary_after.json', analyticsCold.data);

  const imported = Array.isArray(receipt.imported) ? receipt.imported : [];
  const pageChecks = [];
  for (const row of imported) {
    const part = norm(row.part_number);
    const marketplace = String(row.marketplace || '').toUpperCase();
    const itemId = String(row.item_id || '').split('|')[1] || '';
    const pathname = marketplace === 'EBAY_NL' ? `/onderdeelnummer/${part}/` : `/de/ersatzteil/${part}/`;
    const url = `${BASE}${pathname}`;
    const started = Date.now();
    const res = await fetch(url, {
      signal: AbortSignal.timeout(30000),
      headers: { 'User-Agent': 'STIHLDecoder-Phase129-Verify/1.0 (read-only; no affiliate links opened)' }
    });
    const html = await res.text();
    const expectedHost = marketplace === 'EBAY_NL' ? 'ebay.nl' : 'ebay.de';
    const expectedMkrid = marketplace === 'EBAY_NL' ? '1346-53482-19255-0' : '707-53477-19255-0';
    const expectedBadge = marketplace === 'EBAY_NL' ? 'ebay.nl' : 'ebay.de';
    const anchorTags = [...html.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>/gi)].map((m) => ({ href: m[1].replace(/&amp;/g, '&'), tag: m[0] }));
    const hrefs = anchorTags.map((row) => row.href);
    const ebayHrefs = hrefs.filter((href) => /https:\/\/www\.ebay\.(?:nl|de)\//i.test(href));
    const matchingItemHrefs = itemId ? ebayHrefs.filter((href) => href.includes(`/itm/${itemId}`)) : [];
    const matchingItemTags = anchorTags.filter((row) => itemId && row.href.includes(`/itm/${itemId}`)).map((row) => row.tag);
    const hostPattern = new RegExp(`^https://(?:www\\.)?${expectedHost.replace('.', '\\.')}/`, 'i');
    const robotsMatch = html.match(/<meta[^>]+name="robots"[^>]+content="([^"]+)"/i);
    const robots = robotsMatch ? robotsMatch[1] : null;
    const marketplaceMarkerPresent = html.includes(`data-cta-marketplace="${expectedBadge}"`)
      || matchingItemTags.some((tag) => tag.includes(`data-marketplace="${expectedBadge}"`));
    pageChecks.push({
      part_number: part,
      marketplace,
      item_id: row.item_id,
      url,
      status: res.status,
      ms: Date.now() - started,
      bytes: Buffer.byteLength(html),
      item_link_present: matchingItemHrefs.length > 0,
      item_link_count: matchingItemHrefs.length,
      item_link_host_correct: matchingItemHrefs.every((href) => hostPattern.test(href)),
      campid_present: matchingItemHrefs.every((href) => href.includes('campid=5339245312')) && matchingItemHrefs.length > 0,
      mkrid_correct: matchingItemHrefs.every((href) => href.includes(`mkrid=${expectedMkrid}`)) && matchingItemHrefs.length > 0,
      customid_present: matchingItemHrefs.every((href) => /[?&]customid=sd_eb_/.test(href)) && matchingItemHrefs.length > 0,
      marketplace_badge_present: marketplaceMarkerPresent,
      robots,
      noindex: Boolean(robots && /noindex/i.test(robots)),
      passed: res.status === 200
        && matchingItemHrefs.length > 0
        && matchingItemHrefs.every((href) => hostPattern.test(href) && href.includes('campid=5339245312') && href.includes(`mkrid=${expectedMkrid}`) && /[?&]customid=sd_eb_/.test(href))
        && marketplaceMarkerPresent
    });
  }

  const buyableData = buyable.data || {};
  const coverageData = coverage.data || {};
  const analytics = analyticsCold.data || {};
  const beforeAnalytics = beforeSummary || {};
  const newParts = imported.map((row) => norm(row.part_number));
  const buyableSet = new Set((buyableData.buyable_part_numbers || []).map(norm));
  const newPartsBuyable = newParts.filter((part) => buyableSet.has(part));

  const summary = {
    schema_version: 'phase129-production-verification-v1',
    phase: '129',
    generated_at: new Date().toISOString(),
    affiliate_links_opened: false,
    version: {
      status: version.status,
      commit: version.data?.commit || null,
      branch: version.data?.branch || null,
      environment: version.data?.environment || null,
      deployed_at: version.data?.deployed_at || null,
      database: version.data?.database || null
    },
    coverage: {
      status: buyable.status,
      buyable_ms: buyable.ms,
      buyable_bytes: buyable.bytes,
      active_offers_total: buyableData.active_offers_total ?? null,
      unique_parts_count: buyableData.unique_parts_count ?? null,
      nl_unique_parts_count: buyableData.nl_unique_parts_count ?? null,
      de_unique_parts_count: buyableData.de_unique_parts_count ?? null,
      both_markets_parts_count: buyableData.both_markets_parts_count ?? null,
      nl_only_parts_count: buyableData.nl_only_parts_count ?? null,
      de_only_parts_count: buyableData.de_only_parts_count ?? null,
      amazon_active_offers_count: buyableData.amazon_active_offers_count ?? null,
      amazon_active_parts_count: buyableData.amazon_active_parts_count ?? null,
      ebay_active_offers_count: buyableData.ebay_active_offers_count ?? null,
      ebay_active_parts_count: buyableData.ebay_active_parts_count ?? null,
      delta_vs_before: {
        active_offers_total: (buyableData.active_offers_total ?? 0) - (baseline.active_offers_total ?? 0),
        unique_parts_count: (buyableData.unique_parts_count ?? 0) - (baseline.unique_parts_count ?? 0),
        nl_unique_parts_count: (buyableData.nl_unique_parts_count ?? 0) - (baseline.nl_unique_parts_count ?? 0),
        de_unique_parts_count: (buyableData.de_unique_parts_count ?? 0) - (baseline.de_unique_parts_count ?? 0),
        both_markets_parts_count: (buyableData.both_markets_parts_count ?? 0) - (baseline.both_markets_parts_count ?? 0),
        nl_only_parts_count: (buyableData.nl_only_parts_count ?? 0) - (baseline.nl_only_parts_count ?? 0),
        de_only_parts_count: (buyableData.de_only_parts_count ?? 0) - (baseline.de_only_parts_count ?? 0),
        ebay_active_offers_count: (buyableData.ebay_active_offers_count ?? 0) - (baseline.ebay_active_offers_count ?? 0),
        amazon_active_offers_count: (buyableData.amazon_active_offers_count ?? 0) - (baseline.amazon_active_offers_count ?? 0)
      },
      newly_imported_parts_buyable: newPartsBuyable.length,
      newly_imported_parts_total: newParts.length,
      newly_imported_parts_missing: newParts.filter((part) => !buyableSet.has(part)),
      coverage_api: {
        status: coverage.status,
        ms: coverage.ms,
        amazon: coverageData.amazon || null,
        ebay: coverageData.ebay || null,
        combined: coverageData.combined || null,
        markets: coverageData.markets || null
      }
    },
    new_part_pages: pageChecks,
    new_part_pages_passed: pageChecks.filter((row) => row.passed).length,
    new_part_pages_total: pageChecks.length,
    analytics: {
      cold: {
        status: analyticsCold.status,
        ms: analyticsCold.ms,
        bytes: analyticsCold.bytes,
        cache_control: analyticsCold.headers.cache_control,
        generated_at: analytics.generatedAt || null,
        telemetry_read: analytics.telemetry_read || null,
        totals: analytics.totals || null,
        model_rows: Array.isArray(analytics.by_model_ctr) ? analytics.by_model_ctr.length : null
      },
      warm: {
        status: analyticsWarm.status,
        ms: analyticsWarm.ms,
        bytes: analyticsWarm.bytes,
        telemetry_read: analyticsWarm.data?.telemetry_read || null,
        identical_data_except_generated_at: JSON.stringify({ ...(analytics || {}), generatedAt: null, telemetry_read: null })
          === JSON.stringify({ ...(analyticsWarm.data || {}), generatedAt: null, telemetry_read: null })
      },
      before_snapshot: {
        generated_at: beforeAnalytics.generatedAt || null,
        telemetry_read: beforeAnalytics.telemetry_read || null,
        totals: beforeAnalytics.totals || null,
        model_rows: Array.isArray(beforeAnalytics.by_model_ctr) ? beforeAnalytics.by_model_ctr.length : null
      },
      after_vs_before_totals: {
        total_events_delta: (analytics.totals?.total_events ?? 0) - (beforeAnalytics.totals?.total_events ?? 0),
        real_affiliate_clicks_delta: (analytics.totals?.real_affiliate_clicks ?? 0) - (beforeAnalytics.totals?.real_affiliate_clicks ?? 0),
        test_events_after: analytics.totals?.test_or_bot_events ?? null
      }
    }
  };
  writeJson('production_verification.json', summary);
  console.log(JSON.stringify({
    version: summary.version,
    coverage: summary.coverage,
    new_part_pages_passed: summary.new_part_pages_passed,
    new_part_pages_total: summary.new_part_pages_total,
    page_failures: pageChecks.filter((row) => !row.passed),
    analytics: summary.analytics
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
