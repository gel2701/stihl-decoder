#!/usr/bin/env node
/**
 * Phase 127 — Affiliate Click Recovery & Conversion Optimization audit.
 *
 * Reads only public STIHLDecoder HTML and snapshots. It never opens, follows or
 * requests an Amazon/eBay affiliate destination, so a production audit cannot
 * inflate official marketplace click counts.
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
const OUT_PATH = path.resolve(ROOT, getArg('out', `output/affiliate_click_recovery/audit_${new Date().toISOString().replace(/[:.]/g, '-')}.json`));

const PRIORITY_MODELS = [
  { slug: 'ms-170', label: 'MS 170', nl: '/kettingzagen/ms-170/', de: '/de/kettingzagen/ms-170/' },
  { slug: 'ms-200', label: 'MS 200', nl: '/kettingzagen/ms-200/', de: '/de/kettingzagen/ms-200/' },
  { slug: 'ms-230', label: 'MS 230', nl: '/kettingzagen/ms-230/', de: '/de/kettingzagen/ms-230/' },
  { slug: 'ms-250', label: 'MS 250', nl: '/kettingzagen/ms-250/', de: '/de/kettingzagen/ms-250/' },
  { slug: 'ms-261', label: 'MS 261', nl: '/kettingzagen/ms-261/', de: '/de/kettingzagen/ms-261/' },
  { slug: 'ms-440', label: 'MS 440', nl: '/kettingzagen/ms-440/', de: '/de/kettingzagen/ms-440/' },
  { slug: '044', label: '044', nl: '/kettingzagen/044/', de: '/de/kettingzagen/044/' },
  { slug: '066', label: '066', nl: '/kettingzagen/066/', de: '/de/kettingzagen/066/' },
  { slug: 'br-500', label: 'BR 500', nl: '/bladblazers/br-500/', de: '/de/bladblazers/br-500/' },
  { slug: 'br-600', label: 'BR 600', nl: '/bladblazers/br-600/', de: '/de/bladblazers/br-600/' }
];

const PRIORITY_PARTS = [
  '00004007000',
  '11104007005',
  '11231200612',
  '11231201612',
  '11231201613',
  '11231401200',
  '00006421223',
  '42821200611'
];

const DISCOVERY_QUERIES = ['bougie', 'luchtfilter', 'kettingwiel'];

function decodeAttr(value) {
  return String(value || '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
}

function extractAnchors(html) {
  const anchors = [];
  for (const match of String(html || '').matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>/gi)) {
    const href = decodeAttr(match[1]);
    let url;
    try {
      url = new URL(href);
    } catch {
      continue;
    }
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    const provider = host.startsWith('amazon.') ? 'amazon' : (host.startsWith('ebay.') ? 'ebay' : null);
    if (!provider) continue;
    let type = 'other';
    if (provider === 'amazon') {
      type = /\/(?:dp|gp\/product)\//i.test(url.pathname) ? 'direct' : (url.pathname === '/s' || url.pathname.startsWith('/s?') ? 'search' : 'other');
    } else {
      type = /\/itm\//i.test(url.pathname) ? 'direct' : (/\/sch\//i.test(url.pathname) ? 'search' : 'other');
    }
    anchors.push({
      href,
      provider,
      marketplace: host,
      type,
      market: host.endsWith('.de') ? 'DE' : 'NL'
    });
  }
  return anchors;
}

function summarizeAnchors(anchors) {
  const out = {
    total: anchors.length,
    direct_total: anchors.filter(a => a.type === 'direct').length,
    search_total: anchors.filter(a => a.type === 'search').length,
    other_total: anchors.filter(a => a.type === 'other').length,
    by_marketplace: {},
    by_type: {}
  };
  for (const a of anchors) {
    out.by_marketplace[a.marketplace] = (out.by_marketplace[a.marketplace] || 0) + 1;
    const key = `${a.provider}_${a.type}`;
    out.by_type[key] = (out.by_type[key] || 0) + 1;
  }
  return out;
}

function analyzeHtml(html) {
  const collapsedBlocks = Array.from(String(html || '').matchAll(/<details\b[^>]*data-search-options="collapsed"[^>]*>[\s\S]*?<\/details>/gi)).map(m => m[0]);
  const collapsedAnchors = collapsedBlocks.flatMap(block => extractAnchors(block));
  const visibleHtml = String(html || '').replace(/<details\b[^>]*data-search-options="collapsed"[^>]*>[\s\S]*?<\/details>/gi, '');
  const allAnchors = extractAnchors(html);
  const visibleAnchors = extractAnchors(visibleHtml);

  const buyableIds = Array.from(String(html || '').matchAll(/data-(?:nl|de)-buyable-part="(\d+)"/g)).map(m => m[1]);
  const buyableSection = String(html || '').match(/data-(?:nl|de)-model-buyable="(\d+)"/);
  return {
    status: null,
    bytes: Buffer.byteLength(String(html || '')),
    model_buyable_count: buyableSection ? Number(buyableSection[1]) : 0,
    model_buyable_parts: Array.from(new Set(buyableIds)),
    search_options_collapsed_blocks: collapsedBlocks.length,
    links_all: summarizeAnchors(allAnchors),
    links_visible: summarizeAnchors(visibleAnchors),
    links_collapsed: summarizeAnchors(collapsedAnchors),
    unique_direct_urls_all: new Set(allAnchors.filter(a => a.type === 'direct').map(a => a.href)).size,
    unique_direct_urls_visible: new Set(visibleAnchors.filter(a => a.type === 'direct').map(a => a.href)).size,
    unique_search_urls_visible: new Set(visibleAnchors.filter(a => a.type === 'search').map(a => a.href)).size
  };
}

async function fetchText(pathname) {
  const response = await fetch(`${BASE_URL}${pathname}`, {
    headers: { 'user-agent': 'STIHLDecoder-AffiliateClickRecoveryAudit/1.0 (no affiliate links opened)' },
    redirect: 'follow',
    signal: AbortSignal.timeout(25000)
  });
  const body = await response.text();
  return { status: response.status, body, finalUrl: response.url };
}

function addTotals(target, page) {
  target.pages += 1;
  for (const prefix of ['links_all', 'links_visible', 'links_collapsed']) {
    target[`${prefix}_total`] += page[prefix].total;
    target[`${prefix}_direct`] += page[prefix].direct_total;
    target[`${prefix}_search`] += page[prefix].search_total;
  }
  if (page.search_options_collapsed_blocks > 0) target.pages_with_collapsed_search_options += 1;
  if (page.links_visible.search_total > 0) target.pages_with_visible_search_links += 1;
  if (page.links_visible.direct_total > 0) target.pages_with_visible_direct_links += 1;
  target.model_buyable_parts += page.model_buyable_count || 0;
}

function newTotals() {
  return {
    pages: 0,
    pages_with_visible_direct_links: 0,
    pages_with_visible_search_links: 0,
    pages_with_collapsed_search_options: 0,
    model_buyable_parts: 0,
    links_all_total: 0,
    links_all_direct: 0,
    links_all_search: 0,
    links_visible_total: 0,
    links_visible_direct: 0,
    links_visible_search: 0,
    links_collapsed_total: 0,
    links_collapsed_direct: 0,
    links_collapsed_search: 0
  };
}

async function auditPage(group, label, pathname, extra = {}) {
  try {
    const { status, body } = await fetchText(pathname);
    const analysis = analyzeHtml(body);
    return { group, label, path: pathname, ...extra, ...analysis, status };
  } catch (error) {
    return { group, label, path: pathname, ...extra, status: null, error: String(error?.message || error) };
  }
}

async function fetchJson(pathname) {
  const { status, body } = await fetchText(pathname);
  if (status < 200 || status >= 300) return { status, data: null };
  try {
    return { status, data: JSON.parse(body) };
  } catch {
    return { status, data: null };
  }
}

function readHistoricalClickData() {
  try {
    const file = path.join(ROOT, 'output', 'phase120', 'affiliate_overview.json');
    if (!fs.existsSync(file)) return null;
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const picked = {};
    for (const key of Object.keys(data)) {
      if (/click|provider|marketplace|page_type|model|destination|period|generated|source|event_filter/i.test(key)) {
        picked[key] = data[key];
      }
    }
    return picked;
  } catch {
    return null;
  }
}

async function main() {
  const versionRes = await fetchJson('/api/version').catch(() => ({ status: null, data: null }));
  const version = versionRes.data?.commit || versionRes.data?.version || versionRes.data?.sha || null;
  const coverageRes = await fetchJson('/api/database-monitor/buyable-parts.json').catch(() => ({ status: null, data: null }));
  const snapshot = coverageRes.data || {};
  const marketplaceByPart = snapshot.marketplace_by_part || {};
  const marketplacePartCounts = {};
  let partsWithAnyActiveOffer = 0;
  for (const marketplaces of Object.values(marketplaceByPart)) {
    if (!Array.isArray(marketplaces) || marketplaces.length === 0) continue;
    partsWithAnyActiveOffer += 1;
    for (const mk of marketplaces) marketplacePartCounts[mk] = (marketplacePartCounts[mk] || 0) + 1;
  }
  const coverage = {
    status: coverageRes.status,
    source: '/api/database-monitor/buyable-parts.json',
    generated_at: snapshot.generatedAt || null,
    unique_parts_count: snapshot.unique_parts_count ?? null,
    nl_unique_parts_count: snapshot.nl_unique_parts_count ?? null,
    de_unique_parts_count: snapshot.de_unique_parts_count ?? null,
    both_markets_parts_count: snapshot.both_markets_parts_count ?? null,
    nl_only_parts_count: snapshot.nl_only_parts_count ?? null,
    de_only_parts_count: snapshot.de_only_parts_count ?? null,
    market_breakdown: snapshot.market_breakdown || null,
    amazon_active_parts_count: snapshot.amazon_active_parts_count ?? null,
    amazon_registry_offers_count: snapshot.amazon_registry_offers_count ?? null,
    amazon_overlay_offers_count: snapshot.amazon_overlay_offers_count ?? null,
    ebay_active_parts_count: snapshot.ebay_active_parts_count ?? null,
    active_offers_total: snapshot.active_offers_total ?? null,
    parts_with_any_active_offer: partsWithAnyActiveOffer,
    parts_per_marketplace: marketplacePartCounts
  };

  const modelPages = [];
  for (const model of PRIORITY_MODELS) {
    modelPages.push(await auditPage('model_nl', model.label, model.nl, { slug: model.slug, locale: 'NL' }));
    modelPages.push(await auditPage('model_de', model.label, model.de, { slug: model.slug, locale: 'DE' }));
  }
  const partPages = [];
  for (const partNumber of PRIORITY_PARTS) {
    partPages.push(await auditPage('part_nl', partNumber, `/onderdeelnummer/${partNumber}/`, { part_number: partNumber, locale: 'NL' }));
    partPages.push(await auditPage('part_de', partNumber, `/de/ersatzteil/${partNumber}/`, { part_number: partNumber, locale: 'DE' }));
  }
  const discoveryPages = [];
  for (const query of DISCOVERY_QUERIES) {
    discoveryPages.push(await auditPage('discovery_nl', query, `/onderdelen/?q=${encodeURIComponent(query)}`, { query, locale: 'NL' }));
  }

  const summary = {
    model_nl: newTotals(),
    model_de: newTotals(),
    part_nl: newTotals(),
    part_de: newTotals(),
    discovery_nl: newTotals(),
    all: newTotals()
  };
  for (const page of [...modelPages, ...partPages, ...discoveryPages]) {
    if (!summary[page.group]) continue;
    addTotals(summary[page.group], page);
    addTotals(summary.all, page);
  }

  const result = {
    schema_version: 'phase127-affiliate-click-recovery-audit-v1',
    generated_at: new Date().toISOString(),
    base_url: BASE_URL,
    production_version: version,
    production_version_status: versionRes.status,
    affiliate_links_opened: false,
    audit_scope: 'Public STIHLDecoder HTML only; affiliate URLs are parsed, never requested.',
    definitions: {
      direct_product_link: 'Amazon /dp/ or /gp/product/ path, or eBay /itm/ item path.',
      search_fallback_link: 'Amazon /s search path or eBay /sch/ search path.',
      visible: 'Affiliate anchor outside a collapsed data-search-options block.',
      collapsed: 'Affiliate anchor inside a collapsed <details data-search-options="collapsed"> block.',
      buyable_part: 'Part in the model buy route with a confirmed direct offer for the page market.'
    },
    coverage,
    summary,
    pages: { model_nl: modelPages.filter(p => p.group === 'model_nl'), model_de: modelPages.filter(p => p.group === 'model_de'), part_nl: partPages.filter(p => p.group === 'part_nl'), part_de: partPages.filter(p => p.group === 'part_de'), discovery_nl: discoveryPages },
    historical_click_data: readHistoricalClickData()
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({
    out: path.relative(ROOT, OUT_PATH),
    production_version: result.production_version,
    all_pages: summary.all,
    model_nl: summary.model_nl,
    model_de: summary.model_de,
    part_nl: summary.part_nl,
    part_de: summary.part_de,
    discovery_nl: summary.discovery_nl,
    coverage: {
      unique_parts_count: coverage.unique_parts_count,
      nl_unique_parts_count: coverage.nl_unique_parts_count,
      de_unique_parts_count: coverage.de_unique_parts_count,
      amazon_active_parts_count: coverage.amazon_active_parts_count,
      ebay_active_parts_count: coverage.ebay_active_parts_count,
      parts_with_any_active_offer: coverage.parts_with_any_active_offer
    }
  }, null, 2));
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
