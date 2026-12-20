#!/usr/bin/env node
/**
 * Phase 128 — Read-only affiliate attribution audit.
 *
 * Reads only public STIHLDecoder HTML, JSON endpoints and saved local evidence.
 * It parses affiliate anchors but never opens, follows or requests an Amazon or
 * eBay destination, so the audit cannot inflate marketplace click counts.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const getArg = (name, fallback = null) => {
  const hit = args.find(arg => arg.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};

const BASE_URL = String(getArg('base', 'https://www.stihldecoder.nl')).replace(/\/+$/, '');
const OUT_PATH = path.resolve(ROOT, getArg('out', `output/phase128/attribution_audit_${new Date().toISOString().replace(/[:.]/g, '-')}.json`));

const EXPECTED = {
  'amazon.nl': { tag: 'srihldecoder2-21', subParam: 'ascsubtag' },
  'amazon.de': { tag: 'srihldecode00-21', subParam: 'ascsubtag' },
  'ebay.nl': { campid: '5339245312', mkrid: '1346-53482-19255-0', subParam: 'customid' },
  'ebay.de': { campid: '5339245312', mkrid: '707-53477-19255-0', subParam: 'customid' }
};

const MODELS = [
  { slug: 'ms-170', label: 'MS 170', nl: '/kettingzagen/ms-170/', de: '/de/kettingzagen/ms-170/' },
  { slug: 'ms-200', label: 'MS 200', nl: '/kettingzagen/ms-200/', de: '/de/kettingzagen/ms-200/' },
  { slug: 'ms-230', label: 'MS 230', nl: '/kettingzagen/ms-230/', de: '/de/kettingzagen/ms-230/' },
  { slug: 'ms-250', label: 'MS 250', nl: '/kettingzagen/ms-250/', de: '/de/kettingzagen/ms-250/' },
  { slug: 'ms-261', label: 'MS 261', nl: '/kettingzagen/ms-261/', de: '/de/kettingzagen/ms-261/' },
  { slug: 'ms-440', label: 'MS 440', nl: '/kettingzagen/ms-440/', de: '/de/kettingzagen/ms-440/' },
  { slug: 'ms-461', label: 'MS 461', nl: '/kettingzagen/ms-461/', de: '/de/kettingzagen/ms-461/' },
  { slug: '044', label: '044', nl: '/kettingzagen/044/', de: '/de/kettingzagen/044/' },
  { slug: '066', label: '066', nl: '/kettingzagen/066/', de: '/de/kettingzagen/066/' },
  { slug: 'br-500', label: 'BR 500', nl: '/bladblazers/br-500/', de: '/de/bladblazers/br-500/' },
  { slug: 'br-600', label: 'BR 600', nl: '/bladblazers/br-600/', de: '/de/bladblazers/br-600/' }
];

const PARTS = [
  '00004007000', '11104007005', '11231200612', '11231201612',
  '11231201613', '11231401200', '00006421223', '42821200611'
];
const DISCOVERY = ['bougie', 'luchtfilter', 'kettingwiel'];

function decodeAttr(value) {
  return String(value || '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
}

function analyzeAnchor(href) {
  let url;
  try { url = new URL(href); } catch { return null; }
  if (url.protocol !== 'https:') return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const provider = /^amazon\.(?:nl|de|com)$/.test(host) ? 'amazon' : (/^ebay\.(?:nl|de|com)$/.test(host) ? 'ebay' : null);
  if (!provider) return null;

  const type = provider === 'amazon'
    ? (/^\/(?:dp|gp\/product)\//i.test(url.pathname) ? 'direct' : (url.pathname === '/s' ? 'search' : 'other'))
    : (/^\/itm\//i.test(url.pathname) ? 'direct' : (/^\/sch\//i.test(url.pathname) ? 'search' : 'other'));
  const expected = EXPECTED[host] || null;
  const tags = url.searchParams.getAll('tag');
  const campids = url.searchParams.getAll('campid');
  const mkrids = url.searchParams.getAll('mkrid');
  const subParam = provider === 'amazon' ? 'ascsubtag' : 'customid';
  const subValues = url.searchParams.getAll(subParam);
  const subValue = subValues[0] || '';
  const subPresent = subValues.length > 0 && subValue.trim().length > 0;
  const subValid = subPresent && /^sd_(?:az|eb)_(?:nl|de)_[a-z0-9_-]+$/i.test(subValue) && subValue.length <= 100;

  return {
    provider,
    marketplace: host,
    market: host.endsWith('.de') ? 'DE' : 'NL',
    type,
    tag_count: tags.length,
    tag: tags[0] || null,
    tag_correct: provider === 'amazon' && expected ? tags.length === 1 && tags[0] === expected.tag : null,
    campid_count: campids.length,
    campid: campids[0] || null,
    campid_correct: provider === 'ebay' && expected ? campids.length === 1 && campids[0] === expected.campid : null,
    mkrid: mkrids[0] || null,
    mkrid_correct: provider === 'ebay' && expected ? mkrids.length === 1 && mkrids[0] === expected.mkrid : null,
    sub_param: subParam,
    sub_count: subValues.length,
    sub_present: subPresent,
    sub_valid: Boolean(subValid),
    sub_value: subValue || null,
    attribution_ready: Boolean(
      expected
      && (provider === 'amazon' ? tags.length === 1 && tags[0] === expected.tag : campids.length === 1 && campids[0] === expected.campid && mkrids.length === 1 && mkrids[0] === expected.mkrid)
      && subValues.length === 1
      && subValid
    )
  };
}

function analyzeHtml(html) {
  const anchors = [];
  for (const match of String(html || '').matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>/gi)) {
    const parsed = analyzeAnchor(decodeAttr(match[1]));
    if (parsed) anchors.push(parsed);
  }
  const collapsed = Array.from(String(html || '').matchAll(/<details\b[^>]*data-search-options="collapsed"[^>]*>[\s\S]*?<\/details>/gi)).map(m => m[0]).join('\n');
  const collapsedSet = new Set();
  for (const match of collapsed.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>/gi)) collapsedSet.add(decodeAttr(match[1]));
  const buyableIds = Array.from(String(html || '').matchAll(/data-(?:nl|de)-buyable-part="(\d+)"/g)).map(m => m[1]);
  const buyableCountMatch = String(html || '').match(/data-(?:nl|de)-model-buyable="(\d+)"/);
  const ctaBadgeCount = (String(html || '').match(/data-cta-marketplace="[^"]+"/g) || []).length;

  return {
    bytes: Buffer.byteLength(String(html || '')),
    anchors: anchors.length,
    direct: anchors.filter(a => a.type === 'direct').length,
    search: anchors.filter(a => a.type === 'search').length,
    other: anchors.filter(a => a.type === 'other').length,
    collapsed_anchors: anchors.filter(a => collapsedSet.size > 0 && Array.from(collapsedSet).some(href => href.includes(a.sub_value || '\u0000'))).length,
    cta_marketplace_badges: ctaBadgeCount,
    model_buyable_count: buyableCountMatch ? Number(buyableCountMatch[1]) : 0,
    model_buyable_parts: Array.from(new Set(buyableIds)),
    _anchors: anchors
  };
}

function aggregate(pages) {
  const rows = pages.flatMap(p => (p.anchors_detail || []));
  const countBy = (fn) => {
    const out = {};
    for (const row of rows) {
      const key = fn(row);
      if (key == null) continue;
      out[key] = (out[key] || 0) + 1;
    }
    return out;
  };
  const amazon = rows.filter(r => r.provider === 'amazon');
  const ebay = rows.filter(r => r.provider === 'ebay');
  return {
    pages: pages.length,
    pages_http_ok: pages.filter(p => p.status >= 200 && p.status < 300).length,
    total_anchors: rows.length,
    direct_anchors: rows.filter(r => r.type === 'direct').length,
    search_anchors: rows.filter(r => r.type === 'search').length,
    by_provider: countBy(r => r.provider),
    by_marketplace: countBy(r => r.marketplace),
    by_type_marketplace: countBy(r => `${r.marketplace}_${r.type}`),
    amazon: {
      anchors: amazon.length,
      valid_tag: amazon.filter(r => r.tag_correct === true).length,
      wrong_or_missing_tag: amazon.filter(r => r.tag_correct !== true).length,
      duplicate_tag: amazon.filter(r => r.tag_count > 1).length,
      with_ascsubtag: amazon.filter(r => r.sub_param === 'ascsubtag' && r.sub_present).length,
      valid_ascsubtag: amazon.filter(r => r.sub_valid).length,
      missing_ascsubtag: amazon.filter(r => !r.sub_present).length,
      duplicate_ascsubtag: amazon.filter(r => r.sub_count > 1).length
    },
    ebay: {
      anchors: ebay.length,
      valid_campaign: ebay.filter(r => r.campid_correct === true).length,
      wrong_or_missing_campaign: ebay.filter(r => r.campid_correct !== true).length,
      valid_mkrid: ebay.filter(r => r.mkrid_correct === true).length,
      wrong_or_missing_mkrid: ebay.filter(r => r.mkrid_correct !== true).length,
      with_customid: ebay.filter(r => r.sub_param === 'customid' && r.sub_present).length,
      valid_customid: ebay.filter(r => r.sub_valid).length,
      missing_customid: ebay.filter(r => !r.sub_present).length,
      duplicate_customid: ebay.filter(r => r.sub_count > 1).length
    },
    attribution_ready: rows.filter(r => r.attribution_ready).length,
    attribution_not_ready: rows.filter(r => !r.attribution_ready).length
  };
}

async function fetchText(pathname) {
  const response = await fetch(`${BASE_URL}${pathname}`, {
    headers: { 'user-agent': 'STIHLDecoder-Phase128AttributionAudit/1.0 (read-only; no affiliate links opened)' },
    redirect: 'follow',
    signal: AbortSignal.timeout(25000)
  });
  return { status: response.status, body: await response.text() };
}

async function fetchJson(pathname) {
  const res = await fetchText(pathname);
  if (res.status < 200 || res.status >= 300) return { status: res.status, data: null };
  try { return { status: res.status, data: JSON.parse(res.body) }; } catch { return { status: res.status, data: null }; }
}

async function auditPage(group, label, pathname, extra = {}) {
  try {
    const { status, body } = await fetchText(pathname);
    const analysis = analyzeHtml(body);
    const anchorsDetail = analysis._anchors;
    delete analysis._anchors;
    return { group, label, path: pathname, ...extra, status, ...analysis, anchors_detail: anchorsDetail };
  } catch (error) {
    return { group, label, path: pathname, ...extra, status: null, error: String(error?.message || error), anchors_detail: [] };
  }
}

async function main() {
  const version = await fetchJson('/api/version').catch(() => ({ status: null, data: null }));
  const coverage = await fetchJson('/api/database-monitor/coverage.json').catch(() => ({ status: null, data: null }));
  const buyable = await fetchJson('/api/database-monitor/buyable-parts.json').catch(() => ({ status: null, data: null }));
  const analytics = await fetchJson('/api/database-monitor/analytics-summary.json').catch(() => ({ status: null, data: null }));

  const pages = [];
  for (const model of MODELS) {
    pages.push(await auditPage('model_nl', model.label, model.nl, { slug: model.slug, locale: 'NL' }));
    pages.push(await auditPage('model_de', model.label, model.de, { slug: model.slug, locale: 'DE' }));
  }
  for (const partNumber of PARTS) {
    pages.push(await auditPage('part_nl', partNumber, `/onderdeelnummer/${partNumber}/`, { part_number: partNumber, locale: 'NL' }));
    pages.push(await auditPage('part_de', partNumber, `/de/ersatzteil/${partNumber}/`, { part_number: partNumber, locale: 'DE' }));
  }
  for (const query of DISCOVERY) {
    pages.push(await auditPage('discovery_nl', query, `/onderdelen/?q=${encodeURIComponent(query)}`, { query, locale: 'NL' }));
  }

  const groups = {};
  for (const group of ['model_nl', 'model_de', 'part_nl', 'part_de', 'discovery_nl']) {
    groups[group] = aggregate(pages.filter(p => p.group === group));
  }
  const modelMap = {};
  for (const model of MODELS) {
    const nl = pages.find(p => p.group === 'model_nl' && p.slug === model.slug);
    const de = pages.find(p => p.group === 'model_de' && p.slug === model.slug);
    modelMap[model.label] = {
      slug: model.slug,
      nl: nl ? { status: nl.status, direct: nl.direct, search: nl.search, model_buyable_count: nl.model_buyable_count, model_buyable_parts: nl.model_buyable_parts } : null,
      de: de ? { status: de.status, direct: de.direct, search: de.search, model_buyable_count: de.model_buyable_count, model_buyable_parts: de.model_buyable_parts } : null
    };
  }

  const telemetry = analytics.data ? {
    source: analytics.data.source,
    generated_at: analytics.data.generatedAt,
    totals: analytics.data.totals,
    telemetry_read: analytics.data.telemetry_read,
    by_time_window: analytics.data.by_time_window,
    by_model_ctr: analytics.data.by_model_ctr,
    real_clicks_breakdown: analytics.data.real_clicks_breakdown,
    confirmed_commissions: analytics.data.confirmed_commissions
  } : null;

  const output = {
    schema_version: 'phase128-attribution-audit-v1',
    phase: 128,
    generated_at: new Date().toISOString(),
    base_url: BASE_URL,
    affiliate_links_opened: false,
    external_destination_requests: 0,
    method: 'Own-site HTML fetch only; affiliate hrefs are parsed, never requested. Audit user-agent is explicit.',
    production_version: version.data ? {
      status: version.status,
      commit: version.data.commit || null,
      branch: version.data.branch || null,
      environment: version.data.environment || null,
      deployed_at: version.data.deployed_at || null
    } : { status: version.status, commit: null },
    coverage_summary: coverage.data ? {
      catalog_parts: coverage.data.catalog_parts,
      model_part_fitments: coverage.data.model_part_fitments,
      amazon: coverage.data.amazon,
      ebay: coverage.data.ebay,
      combined: coverage.data.combined,
      markets_overlap: coverage.data.markets?.overlap || null,
      gsc_priority_coverage: coverage.data.gsc_priority_coverage ? {
        total: coverage.data.gsc_priority_coverage.total,
        with_page: coverage.data.gsc_priority_coverage.with_page,
        with_parts: coverage.data.gsc_priority_coverage.with_parts,
        with_buy_option: coverage.data.gsc_priority_coverage.with_buy_option,
        models: coverage.data.gsc_priority_coverage.models
      } : null
    } : null,
    buyable_summary: buyable.data ? {
      generatedAt: buyable.data.generatedAt,
      unique_parts_count: buyable.data.unique_parts_count,
      nl_unique_parts_count: buyable.data.nl_unique_parts_count,
      de_unique_parts_count: buyable.data.de_unique_parts_count,
      both_markets_parts_count: buyable.data.both_markets_parts_count,
      nl_only_parts_count: buyable.data.nl_only_parts_count,
      de_only_parts_count: buyable.data.de_only_parts_count,
      amazon_active_parts_count: buyable.data.amazon_active_parts_count,
      amazon_active_offers_count: buyable.data.amazon_active_offers_count,
      ebay_active_parts_count: buyable.data.ebay_active_parts_count,
      ebay_active_offers_count: buyable.data.ebay_active_offers_count,
      active_offers_total: buyable.data.active_offers_total
    } : null,
    telemetry,
    summary: aggregate(pages),
    groups,
    models: modelMap,
    pages: pages.map(({ anchors_detail, ...rest }) => rest),
    top_unattributed_examples: pages.flatMap(p => (p.anchors_detail || []).filter(a => !a.attribution_ready).map(a => ({ path: p.path, ...a }))).slice(0, 20)
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(output, null, 2));
  console.log(JSON.stringify({
    output: path.relative(ROOT, OUT_PATH),
    commit: output.production_version.commit,
    summary: output.summary,
    telemetry_read: output.telemetry_read || output.telemetry?.telemetry_read || null
  }, null, 2));
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
