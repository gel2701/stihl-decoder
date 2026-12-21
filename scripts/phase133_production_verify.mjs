#!/usr/bin/env node
/**
 * scripts/phase133_production_verify.mjs
 *
 * Phase 133 — read-only production verification.
 * Opens only own-site APIs/pages/sitemaps; never follows or opens an affiliate
 * destination. Checks the Phase 133 baseline (all 8.022 buyable parts), active
 * offer counts, coverage consistency, sitemap counts and the Amazon Continuous
 * Engine status when the existing admin key is present in the environment.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BASE = 'https://www.stihldecoder.nl';
const OUT_DIR = path.join(ROOT, 'output', 'phase133');
const readJson = (rel, fallback = null) => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')); } catch { return fallback; }
};
const writeJson = (name, value) => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, name), JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');

async function fetchTimed(url, headers = {}) {
  const started = Date.now();
  const res = await fetch(url, {
    signal: AbortSignal.timeout(90000),
    headers: { 'User-Agent': 'STIHLDecoder-Phase133-Verify/1.0 (read-only; no affiliate links opened)', ...headers }
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* keep null */ }
  return { status: res.status, ms: Date.now() - started, bytes: Buffer.byteLength(text), text, data };
}

function compactBuyable(doc) {
  return {
    schema_version: doc?.schema_version || null,
    generatedAt: doc?.generatedAt || null,
    active_offers_total: doc?.active_offers_total ?? null,
    amazon_active_offers_count: doc?.amazon_active_offers_count ?? null,
    ebay_active_offers_count: doc?.ebay_active_offers_count ?? null,
    unique_parts_count: doc?.unique_parts_count ?? null,
    nl_unique_parts_count: doc?.nl_unique_parts_count ?? null,
    de_unique_parts_count: doc?.de_unique_parts_count ?? null,
    both_markets_parts_count: doc?.both_markets_parts_count ?? null,
    nl_only_parts_count: doc?.nl_only_parts_count ?? null,
    de_only_parts_count: doc?.de_only_parts_count ?? null,
    amazon_active_parts_count: doc?.amazon_active_parts_count ?? null,
    ebay_active_parts_count: doc?.ebay_active_parts_count ?? null,
    marketplace_counts: doc?.market_breakdown || null
  };
}

async function main() {
  const baselineBuyable = readJson('output/phase133/buyable_before.json', {});
  const baselineCoverage = readJson('output/phase133/coverage_before.json', {});
  const baselineVersion = readJson('output/phase133/version_before.json', {});
  const failures = [];
  const checks = {};

  const version = await fetchTimed(`${BASE}/api/version`);
  const buyable = await fetchTimed(`${BASE}/api/database-monitor/buyable-parts.json`);
  const coverage = await fetchTimed(`${BASE}/api/database-monitor/coverage.json`);
  const nlSitemap = await fetchTimed(`${BASE}/sitemap-nl.xml`);
  const deSitemap = await fetchTimed(`${BASE}/de/sitemap.xml`);

  if (version.status !== 200 || !version.data) failures.push(`VERSION_HTTP_${version.status}`);
  if (buyable.status !== 200 || !buyable.data) failures.push(`BUYABLE_HTTP_${buyable.status}`);
  if (coverage.status !== 200 || !coverage.data) failures.push(`COVERAGE_HTTP_${coverage.status}`);

  const after = buyable.data || {};
  const cov = coverage.data || {};
  const versionDoc = version.data || {};
  checks.version = {
    commit: versionDoc.commit || null,
    environment: versionDoc.environment || null,
    deployed_at: versionDoc.deployed_at || null,
    database: versionDoc.database || null,
    baseline_commit: baselineVersion.commit || null
  };
  if (versionDoc.environment !== 'production') failures.push('VERSION_NOT_PRODUCTION');
  if (versionDoc.database?.connected !== true || versionDoc.database?.persistent !== true) failures.push('DATABASE_NOT_CONNECTED_PERSISTENT');

  const baselineParts = new Set((baselineBuyable.buyable_part_numbers || []).map(String));
  const afterParts = new Set((after.buyable_part_numbers || []).map(String));
  const missingBaselineParts = [...baselineParts].filter((part) => !afterParts.has(part));
  const kpiBefore = compactBuyable(baselineBuyable);
  const kpiAfter = compactBuyable(after);
  checks.baseline_retention = {
    baseline_unique_parts: baselineParts.size,
    after_unique_parts: afterParts.size,
    retained_unique_parts: baselineParts.size - missingBaselineParts.length,
    missing_unique_parts_count: missingBaselineParts.length,
    missing_unique_parts_sample: missingBaselineParts.slice(0, 20)
  };
  if (missingBaselineParts.length > 0) failures.push(`BASELINE_PARTS_MISSING_${missingBaselineParts.length}`);
  for (const key of ['active_offers_total', 'amazon_active_offers_count', 'ebay_active_offers_count', 'unique_parts_count', 'nl_unique_parts_count', 'de_unique_parts_count']) {
    if (Number.isFinite(baselineBuyable[key]) && Number.isFinite(after[key]) && after[key] < baselineBuyable[key]) {
      failures.push(`KPI_DECREASED_${key.toUpperCase()}_${baselineBuyable[key]}_TO_${after[key]}`);
    }
  }
  if (after.unique_parts_count !== afterParts.size) failures.push('UNIQUE_PARTS_COUNT_MISMATCH_ARRAY');

  const coverageConsistency = {
    amazon_active_offers: cov.amazon?.active_offers ?? null,
    buyable_amazon_active_offers: after.amazon_active_offers_count ?? null,
    ebay_store_active_offers: cov.ebay?.store_active_offers ?? null,
    buyable_ebay_active_offers: after.ebay_active_offers_count ?? null,
    combined_unique_parts: cov.combined?.store_unique_parts_with_buy_option ?? null,
    buyable_unique_parts: after.unique_parts_count ?? null,
    indexable_seo_parts: cov.indexable_seo_parts ?? null,
    baseline_indexable_seo_parts: baselineCoverage.indexable_seo_parts ?? null
  };
  checks.coverage_consistency = coverageConsistency;
  if (coverageConsistency.amazon_active_offers !== coverageConsistency.buyable_amazon_active_offers) failures.push('COVERAGE_AMAZON_MISMATCH');
  if (coverageConsistency.ebay_store_active_offers !== coverageConsistency.buyable_ebay_active_offers) failures.push('COVERAGE_EBAY_MISMATCH');
  if (coverageConsistency.combined_unique_parts !== coverageConsistency.buyable_unique_parts) failures.push('COVERAGE_UNIQUE_MISMATCH');

  const locs = (text) => [...String(text || '').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const partLocs = (text, marker) => locs(text).filter((url) => url.includes(marker) && /(\d{11})/.test(url)).length;
  checks.sitemaps = {
    nl_status: nlSitemap.status,
    nl_total_urls: locs(nlSitemap.text).length,
    nl_part_urls: partLocs(nlSitemap.text, '/onderdeelnummer/'),
    de_status: deSitemap.status,
    de_total_urls: locs(deSitemap.text).length,
    de_part_urls: partLocs(deSitemap.text, '/ersatzteil/'),
    baseline_indexable_parts: cov.indexable_seo_parts ?? null
  };
  if (nlSitemap.status !== 200 || deSitemap.status !== 200) failures.push('SITEMAP_HTTP_ERROR');
  if (checks.sitemaps.nl_part_urls !== checks.sitemaps.baseline_indexable_parts) failures.push('NL_PART_SITEMAP_COUNT_DIFFERS_FROM_COVERAGE');
  if (checks.sitemaps.de_part_urls <= 0) failures.push('DE_PART_SITEMAP_EMPTY');

  // Read-only page checks: own-site pages only, no external/affiliate links followed.
  const sampleParts = [...baselineParts].filter((part) => {
    const markets = baselineBuyable.marketplace_by_part?.[part] || [];
    return markets.some((market) => /^(?:ebay\.nl|amazon\.nl)$/i.test(String(market)));
  }).slice(0, 3);
  const pageChecks = [];
  for (const part of sampleParts) {
    const url = `${BASE}/onderdeelnummer/${part}/`;
    const page = await fetchTimed(url);
    const hasPart = norm(page.text).includes(part);
    const hasBuyAnchor = /https:\/\/www\.(?:ebay\.(?:nl|de)|amazon\.(?:nl|de))\//i.test(page.text);
    pageChecks.push({ part_number: part, url, status: page.status, bytes: page.bytes, has_part_number: hasPart, has_buy_anchor: hasBuyAnchor });
    if (page.status !== 200) failures.push(`PAGE_HTTP_${page.status}_${part}`);
    if (!hasPart) failures.push(`PAGE_MISSING_PART_${part}`);
    if (!hasBuyAnchor) failures.push(`PAGE_MISSING_BUY_ANCHOR_${part}`);
  }
  checks.sample_pages = pageChecks;

  // Amazon Continuous Engine read-only status, using the existing admin key when present.
  const adminKey = process.env.ADMIN_AUDIT_KEY || process.env.INTERNAL_DASHBOARD_KEY || process.env.ADMIN_KEY || '';
  if (adminKey) {
    const status = await fetchTimed(`${BASE}/intern/amazon-continuous`, { 'x-admin-key': adminKey });
    if (status.status !== 200 || !status.data) {
      failures.push(`AMAZON_STATUS_HTTP_${status.status}`);
      checks.amazon_continuous = { skipped: false, http_status: status.status, captured: false };
    } else {
      const j = status.data;
      const statusSum = Object.values(j.statuses || {}).reduce((sum, value) => sum + Number(value || 0), 0);
      checks.amazon_continuous = {
        skipped: false,
        http_status: status.status,
        generated_at: j.generated_at || null,
        scheduler_enabled: cov.commercial_engines?.amazon?.scheduler_enabled === true,
        activation_enabled: j.production_activation_allowed === true,
        production_activation_allowed: j.production_activation_allowed === true,
        paused: j.paused === true,
        killed: j.killed === true,
        daily_limit: j.daily_limit ?? null,
        daily_processed: j.daily_processed ?? null,
        processed_today: j.processed_today ?? null,
        last_cycle_at: j.last_cycle_at || null,
        last_cycle_reason: j.last_cycle_reason || null,
        last_batch_size: j.last_batch_size ?? null,
        queue_total: j.queue_total ?? null,
        status_sum: statusSum,
        statuses: j.statuses || null,
        ready_for_activation: j.ready_for_activation ?? null,
        needs_additional_evidence: j.needs_additional_evidence ?? null,
        totals: j.totals || null,
        new_active_today: j.new_active_today ?? null,
        new_active_today_nl: j.new_active_today_nl ?? null,
        new_active_today_de: j.new_active_today_de ?? null,
        sources: j.growth?.sources || null,
        owner_release_used: true
      };
      if (statusSum !== j.queue_total) failures.push(`AMAZON_STATUS_SUM_MISMATCH_${statusSum}_VS_${j.queue_total}`);
      if (j.paused === true || j.killed === true) failures.push('AMAZON_ENGINE_PAUSED_OR_KILLED');
      if (j.production_activation_allowed === true) failures.push('AMAZON_ACTIVATION_AUTHORIZATION_UNEXPECTEDLY_CHANGED');
    }
  } else {
    checks.amazon_continuous = { skipped: true, reason: 'ADMIN_KEY_NOT_IN_ENV' };
  }

  const verification = {
    schema_version: 'phase133-production-verification-v1',
    phase: '133',
    verified_at: new Date().toISOString(),
    base_url: BASE,
    read_only: true,
    affiliate_links_opened: false,
    overall_passed: failures.length === 0,
    failures,
    kpi_before: kpiBefore,
    kpi_after: kpiAfter,
    delta: {
      active_offers_total: (after.active_offers_total ?? 0) - (baselineBuyable.active_offers_total ?? 0),
      amazon_active_offers_count: (after.amazon_active_offers_count ?? 0) - (baselineBuyable.amazon_active_offers_count ?? 0),
      ebay_active_offers_count: (after.ebay_active_offers_count ?? 0) - (baselineBuyable.ebay_active_offers_count ?? 0),
      unique_parts_count: (after.unique_parts_count ?? 0) - (baselineBuyable.unique_parts_count ?? 0),
      nl_unique_parts_count: (after.nl_unique_parts_count ?? 0) - (baselineBuyable.nl_unique_parts_count ?? 0),
      de_unique_parts_count: (after.de_unique_parts_count ?? 0) - (baselineBuyable.de_unique_parts_count ?? 0)
    },
    checks,
    timing_ms: {
      version: version.ms,
      buyable: buyable.ms,
      coverage: coverage.ms,
      nl_sitemap: nlSitemap.ms,
      de_sitemap: deSitemap.ms
    }
  };
  writeJson('production_verification.json', verification);
  writeJson('coverage_after.json', coverage.data || {});
  writeJson('version_after.json', version.data || {});
  writeJson('buyable_after_summary.json', compactBuyable(after));
  console.log(JSON.stringify({
    out: 'output/phase133/production_verification.json',
    overall_passed: verification.overall_passed,
    failures,
    kpi_after: kpiAfter,
    baseline_retention: checks.baseline_retention,
    sitemaps: checks.sitemaps,
    amazon: checks.amazon_continuous
  }, null, 2));
  if (!verification.overall_passed) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
