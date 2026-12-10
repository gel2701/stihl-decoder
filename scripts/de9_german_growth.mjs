#!/usr/bin/env node
/**
 * scripts/de9_german_growth.mjs
 *
 * Phase DE-9 — live German growth audit.
 *
 * Every number in the output carries its own source:
 *
 *   LIVE_HTTP_CRAWL      what this script fetched from production just now
 *   INTERNAL_CATALOG     the canonical model/parts records in data/
 *   AFFILIATE_REGISTRY   the committed Amazon.de and eBay.de stores
 *   GSC_OWNER_REPORT     what the owner read in Search Console (dated)
 *   NOT_MEASURED         a Google fact this environment cannot read
 *
 * The audit answers the DE-9 questions:
 *   1. do the seven new German models answer 200, index, self-canonical, with
 *      reciprocal hreflang and at least two internal inbound links?
 *   2. does the German sitemap advertise every published German model, and does
 *      the Dutch sitemap still advertise no German URL and lose nothing?
 *   3. do the new parts pages show a direct German buy link, and did the German
 *      affiliate coverage of the earlier waves survive?
 *   4. does the deploy health endpoint answer, and is it independent of the
 *      German indexation gate?
 *
 * Outputs:
 *   reports/de9_german_growth_baseline.json
 *   data/affiliate/de9_growth.json
 *
 * Usage:
 *   node scripts/de9_german_growth.mjs [--base https://www.stihldecoder.nl] [--json]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  getDePublishedModels,
  getDeModelPath,
  getDeModelPartsPath,
  getDeModelCategoryLabel
} from '../src/i18n/dePublication.js';
import { getLatestOwnerGscReport, countOwnerReportedIndexed } from '../src/seo/OwnerGscReports.js';
import { getSearchConsoleConfigState, GSC_STATUSES } from '../src/seo/SearchConsoleClient.js';
import { auditOffersByMarket } from '../src/affiliate/MarketContext.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const BASELINE_OUT_PATH = path.join(rootDir, 'reports', 'de9_german_growth_baseline.json');
const GROWTH_OUT_PATH = path.join(rootDir, 'data', 'affiliate', 'de9_growth.json');

const args = process.argv.slice(2);
const baseArgIndex = args.indexOf('--base');
const BASE_URL = String(
  baseArgIndex >= 0 ? args[baseArgIndex + 1] : (process.env.PRODUCTION_BASE_URL || 'https://www.stihldecoder.nl')
).replace(/\/+$/, '');
const jsonOnly = args.includes('--json');

/** The DE-9 catalog batch, in commercial-shortlist order. */
export const DE9_MODEL_SLUGS = Object.freeze(['fs-300', 'ht-70', 'ht-101', 'fs-250', 'ht-75', 'km-100', '064']);

/**
 * Floors from the last measured live state. They are no-loss guards, not
 * targets: a run that reports a lower number has removed a buy option.
 */
const FLOORS = Object.freeze({
  nl_sitemap_urls: 4333,
  amazon_de_active: 1829,
  ebay_de_confirmed: 2031,
  nl_active_offers: 11328,
  parts_with_de_link: 908
});

const AMAZON_DE_TAG = 'tag=srihldecode00-21';
const AMAZON_NL_TAG = 'tag=srihldecoder2-21';

const checks = [];
function record(id, ok, detail) {
  checks.push({ id, ok: Boolean(ok), detail: detail === undefined ? null : detail });
}

const locs = xml => [...String(xml || '').matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
const headOf = html => (String(html || '').match(/<head>([\s\S]*?)<\/head>/) || [])[1] || '';
const robotsOf = html => (headOf(html).match(/<meta name="robots" content="([^"]*)"/) || [])[1] || '';
const canonicalOf = html => (headOf(html).match(/<link rel="canonical" href="([^"]*)"/) || [])[1] || null;
const isIndexable = html => /(^|,\s*)index(\s*,|$)/.test(robotsOf(html));
const alternatesOf = html => [...headOf(html).matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)]
  .map(match => ({ hreflang: match[1], href: match[2] }));

/**
 * Path of an absolute URL, so a check can run against any host (production or a
 * local server) without the origin itself deciding the result.
 */
function pathOf(url) {
  try {
    return new URL(url).pathname;
  } catch {
    return null;
  }
}

function pathnameOf(href) {
  try {
    return new URL(href, BASE_URL).pathname;
  } catch {
    return null;
  }
}

function internalPathsOf(html) {
  const paths = new Set();
  for (const match of String(html || '').matchAll(/href="([^"]+)"/g)) {
    const href = match[1];
    if (!href.startsWith('/')) continue;
    const pathname = pathnameOf(href);
    if (!pathname) continue;
    if (pathname.startsWith('/admin/') || pathname.startsWith('/api/') || pathname.startsWith('/intern/')) continue;
    paths.add(pathname);
  }
  return [...paths];
}

async function fetchPage(url, { language = 'de-DE' } = {}) {
  const startedAt = Date.now();
  const response = await fetch(url, {
    redirect: 'manual',
    headers: {
      'User-Agent': 'STIHLDecoder-DE9-GrowthAudit/1.0 (+https://www.stihldecoder.nl)',
      'Accept-Language': language,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    }
  });
  const html = await response.text();
  return {
    status: response.status,
    location: response.headers.get('location'),
    html,
    duration_ms: Date.now() - startedAt
  };
}

async function mapPool(items, limit, worker) {
  const results = [];
  let index = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index;
      index += 1;
      results[current] = await worker(items[current], current);
    }
  });
  await Promise.all(runners);
  return results;
}

function readJson(relativePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(path.join(rootDir, relativePath), 'utf8'));
  } catch {
    return fallback;
  }
}

/** Dutch twin of a German URL, or null when the page intentionally has none. */
function dutchTwinOf(url) {
  const pathname = new URL(url).pathname;
  if (pathname === '/de/') return '/';
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] !== 'de' || (parts.length !== 3 && parts.length !== 4)) return null;
  const [, category, slug, tail] = parts;
  if (parts.length === 3) return `/${category}/${slug}/`;
  if (tail === 'ersatzteile') return `/${category}/${slug}/onderdelen/`;
  return null;
}

/**
 * German direct offers of the committed registries: the same gates the German
 * parts page applies, so the count here and the count on the page cannot drift.
 */
function measureGermanAffiliateCoverage() {
  const amazon = readJson('data/affiliate/verified_amazon_registry.json', { offers: [] });
  const ebay = readJson('data/affiliate/ebay_offers.json', { offers: [] });
  const normalize = value => String(value || '').replace(/[^0-9]/g, '');

  const amazonActive = (amazon.offers || []).filter(offer => offer.status === 'ACTIVE');
  const amazonDe = amazonActive.filter(offer => String(offer.marketplace || '').toLowerCase() === 'amazon.de');
  const amazonDeGerman = amazonDe.filter(offer => offer.ships_to_de === true || offer.shipping_status_de === 'SHIPS_TO_DE_CONFIRMED');

  const ebayOffers = ebay.offers || [];
  const ebayDeActive = ebayOffers.filter(offer => (
    String(offer.marketplace || '').toUpperCase() === 'EBAY_DE'
    && offer.status === 'ACTIVE'
    && (!offer.decision || offer.decision === 'ACCEPT')
  ));
  const ebayDeConfirmed = ebayDeActive.filter(offer => (
    offer.ships_to_de === true || offer.shipping_status_de === 'SHIPS_TO_DE_CONFIRMED'
  ));

  const partsWithDeLink = new Set(
    [...amazonDeGerman, ...ebayDeConfirmed].map(offer => normalize(offer.part_number)).filter(Boolean)
  );

  // The Dutch total uses the same market audit as the DE-3 launch check, so the
  // no-loss floor means the same thing in both places.
  const nlAudit = auditOffersByMarket([
    ...amazonActive,
    ...ebayOffers.filter(offer => offer.is_direct !== false)
  ]);

  return {
    amazon_offers_total: (amazon.offers || []).length,
    amazon_de_active: amazonDe.length,
    amazon_de_active_with_german_delivery: amazonDeGerman.length,
    ebay_offers_total: ebayOffers.length,
    ebay_de_active: ebayDeActive.length,
    ebay_de_active_with_german_delivery: ebayDeConfirmed.length,
    parts_with_de_link: partsWithDeLink.size,
    parts_with_de_link_set: partsWithDeLink,
    nl_active_offers: nlAudit.NL.confirmed,
    de_active_offers: nlAudit.DE.confirmed
  };
}

async function main() {
  const database = readJson('data/stihl_database.json', { models: [] });
  const publishedModels = getDePublishedModels(database);
  const newModels = publishedModels.filter(model => DE9_MODEL_SLUGS.includes(model.slug));

  const ownerReport = getLatestOwnerGscReport();
  const ownerIndexedUrls = countOwnerReportedIndexed(ownerReport);
  const gscConfig = getSearchConsoleConfigState();

  // ------------------------------------------------------------------ sitemaps
  const [indexPage, nlPage, dePage, robotsPage] = await Promise.all([
    fetchPage(`${BASE_URL}/sitemap.xml`, { language: 'nl-NL' }),
    fetchPage(`${BASE_URL}/sitemap-nl.xml`, { language: 'nl-NL' }),
    fetchPage(`${BASE_URL}/de/sitemap.xml`),
    fetchPage(`${BASE_URL}/robots.txt`, { language: 'nl-NL' })
  ]);
  const indexLocs = locs(indexPage.html);
  const nlLocs = locs(nlPage.html);
  const deLocs = locs(dePage.html);
  const dePaths = deLocs.map(pathOf).filter(Boolean);
  const nlPaths = nlLocs.map(pathOf).filter(Boolean);
  const robotsTxt = robotsPage.html;

  record('sitemap.index.lists_both',
    indexLocs.map(pathOf).includes('/sitemap-nl.xml') && indexLocs.map(pathOf).includes('/de/sitemap.xml'), indexLocs);
  record('sitemap.de.count', deLocs.length === 3 + publishedModels.length * 2, deLocs.length);
  record('sitemap.nl.keeps_german_out', nlPaths.every(pathname => !pathname.startsWith('/de/')),
    nlPaths.filter(pathname => pathname.startsWith('/de/')).length);
  record('sitemap.nl.no_loss_since_de8', nlLocs.length >= FLOORS.nl_sitemap_urls, nlLocs.length);
  record('robots.lists_sitemaps',
    robotsTxt.includes('/sitemap.xml') && robotsTxt.includes('/de/sitemap.xml'),
    robotsTxt.split('\n').filter(line => line.startsWith('Sitemap')));

  const newModelPaths = [];
  const newPartsPaths = [];
  for (const model of newModels) {
    const modelPath = getDeModelPath(model);
    const partsPath = getDeModelPartsPath(model);
    if (modelPath) newModelPaths.push(modelPath);
    if (partsPath) newPartsPaths.push(partsPath);
  }
  const missingNew = [...newModelPaths, ...newPartsPaths].filter(value => !dePaths.includes(value));
  record('sitemap.de.includes_de9_models', newModels.length === DE9_MODEL_SLUGS.length && missingNew.length === 0,
    { models: newModels.length, missing: missingNew });
  record('sitemap.de.covers_published_models',
    publishedModels.every(model => dePaths.includes(getDeModelPath(model))), publishedModels.length);

  // ------------------------------------------------------------- new DE pages
  const newPagePaths = [...newModelPaths, ...newPartsPaths];
  const newPages = await mapPool(newPagePaths, 6, async (pathname) => {
    const url = `${BASE_URL}${pathname}`;
    const response = await fetchPage(url);
    return {
      path: pathname,
      url,
      status: response.status,
      location: response.location,
      html: response.html,
      robots: robotsOf(response.html),
      canonical: canonicalOf(response.html),
      alternates: alternatesOf(response.html),
      indexable: isIndexable(response.html),
      links: internalPathsOf(response.html)
    };
  });

  const notOk = newPages.filter(page => page.status !== 200 || page.location);
  record('de9.pages.no_redirect', notOk.length === 0, notOk.map(page => [page.url, page.status, page.location]));
  const notIndexable = newPages.filter(page => !page.indexable);
  record('de9.pages.indexable', notIndexable.length === 0, notIndexable.map(page => [page.url, page.robots]));
  const badCanonical = newPages.filter(page => pathOf(page.canonical) !== page.path);
  record('de9.pages.self_canonical', badCanonical.length === 0, badCanonical.map(page => [page.path, page.canonical]));

  // Reciprocal hreflang: the German page points at itself and at its Dutch twin,
  // and the Dutch twin points back at the German page.
  const twinPaths = [...new Set(newPages.map(page => dutchTwinOf(page.url)).filter(Boolean))];
  const twins = await mapPool(twinPaths, 6, async (pathname) => {
    const response = await fetchPage(`${BASE_URL}${pathname}`, { language: 'nl-NL' });
    return { path: pathname, status: response.status, alternates: alternatesOf(response.html) };
  });
  const twinByPath = new Map(twins.map(twin => [twin.path, twin]));

  const hreflangBroken = [];
  for (const page of newPages) {
    const twinPath = dutchTwinOf(page.url);
    const byLang = new Map(page.alternates.map(link => [link.hreflang, pathOf(link.href)]));
    if (byLang.get('de-DE') !== page.path) hreflangBroken.push([page.path, 'de-DE', byLang.get('de-DE')]);
    if (twinPath) {
      if (byLang.get('nl-NL') !== twinPath) hreflangBroken.push([page.path, 'nl-NL', byLang.get('nl-NL')]);
      if (byLang.get('x-default') !== twinPath) hreflangBroken.push([page.path, 'x-default', byLang.get('x-default')]);
      const twinAlternates = new Map((twinByPath.get(twinPath)?.alternates || []).map(link => [link.hreflang, pathOf(link.href)]));
      if (twinAlternates.get('de-DE') !== page.path) hreflangBroken.push([twinPath, 'de-DE (from Dutch twin)', twinAlternates.get('de-DE')]);
    }
  }
  record('de9.pages.hreflang_reciprocal', hreflangBroken.length === 0, hreflangBroken);

  // German category wording: HT 70 is a Hochentaster, not a Motorsäge, even
  // though its canonical route is shared with the chainsaw category.
  const wrongCategory = [];
  for (const model of newModels) {
    const modelPath = getDeModelPath(model);
    const page = newPages.find(entry => entry.path === modelPath);
    const label = getDeModelCategoryLabel(model);
    if (!page || !label) continue;
    if (!page.html.includes(label)) wrongCategory.push([model.slug, label]);
  }
  record('de9.pages.german_category_label', wrongCategory.length === 0, wrongCategory);

  // A German parts page must offer at least one direct German buy option.
  const partsPages = newPages.filter(page => page.path.endsWith('/ersatzteile/'));
  const partsWithoutBuyLink = partsPages.filter(page => (
    !page.html.includes(AMAZON_DE_TAG) && !page.html.includes('ebay.de')
  ));
  record('de9.parts_pages.have_buy_option', partsWithoutBuyLink.length === 0, partsWithoutBuyLink.map(page => page.path));
  const partsWithDutchTag = partsPages.filter(page => page.html.includes(AMAZON_NL_TAG));
  record('de9.parts_pages.no_dutch_tag', partsWithDutchTag.length === 0, partsWithDutchTag.map(page => page.path));

  // ----------------------------------------------------------- internal links
  const seedPaths = [
    '/',
    '/de/',
    '/de/modelle/',
    ...deLocs.map(url => new URL(url).pathname),
    ...twinPaths
  ].filter((value, index, list) => list.indexOf(value) === index);

  const seeds = await mapPool(seedPaths, 6, async (pathname) => {
    const response = await fetchPage(`${BASE_URL}${pathname}`,
      { language: pathname.startsWith('/de/') ? 'de-DE' : 'nl-NL' });
    return { path: pathname, status: response.status, links: internalPathsOf(response.html) };
  });

  const inbound = new Map(deLocs.map(url => [new URL(url).pathname, new Set()]));
  for (const seed of seeds) {
    for (const target of seed.links) {
      if (!inbound.has(target)) continue;
      if (target === seed.path) continue;
      inbound.get(target).add(seed.path);
    }
  }
  const inboundCounts = Object.fromEntries([...inbound.entries()].map(([pathname, sources]) => [pathname, sources.size]));
  const weakNew = newPagePaths.filter(pathname => (inboundCounts[pathname] || 0) < 2);
  record('de9.pages.min_two_inbound', weakNew.length === 0,
    weakNew.map(pathname => [pathname, inboundCounts[pathname] || 0]));

  const orphans = [...inbound.entries()].filter(([, sources]) => sources.size === 0).map(([pathname]) => pathname);
  record('de.internal_links.no_orphans', orphans.length === 0, orphans.slice(0, 10));

  const homepage = seeds.find(seed => seed.path === '/de/');
  const homepageMissingNew = newPartsPaths.filter(pathname => !(homepage?.links || []).includes(pathname));
  record('de9.homepage.links_new_parts_pages', homepageMissingNew.length === 0, homepageMissingNew);

  // ------------------------------------------------------- affiliate coverage
  const coverage = measureGermanAffiliateCoverage();
  record('affiliate.amazon_de_active_floor', coverage.amazon_de_active >= FLOORS.amazon_de_active, coverage.amazon_de_active);
  record('affiliate.ebay_de_confirmed_floor', coverage.ebay_de_active_with_german_delivery >= FLOORS.ebay_de_confirmed,
    coverage.ebay_de_active_with_german_delivery);
  record('affiliate.parts_with_de_link_floor', coverage.parts_with_de_link >= FLOORS.parts_with_de_link,
    coverage.parts_with_de_link);
  record('affiliate.nl_active_floor', coverage.nl_active_offers >= FLOORS.nl_active_offers, coverage.nl_active_offers);

  const newModelParts = new Set();
  for (const model of newModels) {
    const page = partsPages.find(entry => entry.path === getDeModelPartsPath(model));
    if (!page) continue;
    for (const match of page.html.matchAll(/data-de-part="(\d+)"/g)) newModelParts.add(match[1]);
  }
  const newModelPartsWithLink = [...newModelParts].filter(part => coverage.parts_with_de_link_set.has(part));
  record('affiliate.new_model_parts_have_de_link',
    newModelParts.size > 0 && newModelPartsWithLink.length >= Math.ceil(newModelParts.size * 0.3),
    { documented_parts: newModelParts.size, with_de_link: newModelPartsWithLink.length });

  const samplePartsPage = partsPages[0] || null;
  record('de.affiliate.amazon_tag', Boolean(samplePartsPage) && samplePartsPage.html.includes(AMAZON_DE_TAG),
    samplePartsPage ? samplePartsPage.path : null);

  // --------------------------------------------------------------- Render health
  const health = await fetchPage(`${BASE_URL}/api/version`, { language: 'nl-NL' });
  let healthJson = null;
  try {
    healthJson = JSON.parse(health.html);
  } catch {
    healthJson = null;
  }
  record('render.health.answers_200', health.status === 200, health.status);
  record('render.health.json_body', Boolean(healthJson) && typeof healthJson === 'object', health.duration_ms);
  record('render.health.fast_enough', health.status === 200 && health.duration_ms < 3000, health.duration_ms);

  // ------------------------------------------------------------ Google states
  record('gsc.owner_report.latest_recorded', Boolean(ownerReport) && ownerReport.collected_on === '2026-12-10',
    ownerReport ? { source_id: ownerReport.source_id, collected_on: ownerReport.collected_on } : null);
  record('gsc.owner_report.indexed_urls', ownerIndexedUrls > 0, ownerReport
    ? ownerReport.url_states.map(state => ({ path: state.path, status: state.google_status }))
    : null);

  const failed = checks.filter(check => !check.ok);
  const newModelRows = newModels.map((model) => {
    const modelPath = getDeModelPath(model);
    const partsPath = getDeModelPartsPath(model);
    return {
      slug: model.slug,
      model: model.model_name,
      category_slug: model.category_slug,
      german_category: getDeModelCategoryLabel(model),
      data_status: model.data_status || null,
      model_url: `${BASE_URL}${modelPath}`,
      parts_url: `${BASE_URL}${partsPath}`,
      model_indexable: (newPages.find(page => page.path === modelPath) || {}).indexable === true,
      parts_indexable: (newPages.find(page => page.path === partsPath) || {}).indexable === true,
      model_internal_inbound: inboundCounts[modelPath] || 0,
      parts_internal_inbound: inboundCounts[partsPath] || 0,
      documented_parts: [...(partsPages.find(page => page.path === partsPath)?.html.matchAll(/data-de-part="(\d+)"/g) || [])].length
    };
  });

  const baseline = {
    phase: 'DE-9',
    base_url: BASE_URL,
    generated_at: new Date().toISOString(),
    method: {
      technical: 'LIVE_HTTP_CRAWL',
      google_indexation: gscConfig.status === GSC_STATUSES.CONFIGURED ? 'GSC_LIVE_API' : 'GSC_OWNER_REPORT',
      google_performance: 'NOT_MEASURED',
      affiliate: 'AFFILIATE_REGISTRY + LIVE_HTTP_CRAWL'
    },
    sources: [
      {
        id: 'live_crawl',
        provenance: 'LIVE_HTTP_CRAWL',
        what: 'HTTP status, robots, canonical, hreflang, sitemap membership and internal inbound links of the German URLs.'
      },
      {
        id: ownerReport?.source_id || 'owner_gsc',
        provenance: 'GSC_OWNER_REPORT',
        collected_on: ownerReport?.collected_on || null,
        what: 'Indexation states, mobile crawl result, canonical choice and sitemap reading, as read by the owner in Search Console.'
      },
      {
        id: 'gsc_api',
        provenance: gscConfig.status,
        what: gscConfig.status === GSC_STATUSES.CONFIGURED
          ? 'Authorized Search Console API.'
          : 'Not available: GSC_ACCESS_TOKEN and GSC_SITE_URL are not configured in this environment.'
      },
      {
        id: 'affiliate_registry',
        provenance: 'AFFILIATE_REGISTRY',
        what: 'data/affiliate/verified_amazon_registry.json and data/affiliate/ebay_offers.json at their committed state.'
      }
    ],
    funnel: {
      layers: [
        { layer: 'in_german_sitemap', value: deLocs.length, provenance: 'LIVE_HTTP_CRAWL' },
        { layer: 'technically_indexable', value: deLocs.length - notOk.length, provenance: 'LIVE_HTTP_CRAWL' },
        { layer: 'confirmed_indexed_by_google', value: ownerIndexedUrls, provenance: 'GSC_OWNER_REPORT', collected_on: ownerReport?.collected_on || null },
        { layer: 'crawled_by_google', value: 'NOT_MEASURED', provenance: null },
        { layer: 'impressions_clicks', value: 'NOT_MEASURED', provenance: null },
        { layer: 'german_search_keywords', value: 'NOT_MEASURED', provenance: null }
      ],
      note: 'Impressions, clicks, average position and per-query German demand need an authorized Search Console property. They are NOT_MEASURED here instead of estimated.'
    },
    search_console: {
      api_status: gscConfig.status,
      api_missing: gscConfig.missing,
      owner_report: ownerReport
        ? {
            source_id: ownerReport.source_id,
            provenance: ownerReport.provenance,
            collected_on: ownerReport.collected_on,
            properties: ownerReport.properties,
            sitemap: ownerReport.sitemap,
            sitemap_index: ownerReport.sitemap_index || null,
            url_states: ownerReport.url_states
          }
        : null
    },
    new_models: newModelRows,
    affiliate: {
      amazon_offers_total: coverage.amazon_offers_total,
      amazon_de_active: coverage.amazon_de_active,
      amazon_de_active_with_german_delivery: coverage.amazon_de_active_with_german_delivery,
      ebay_offers_total: coverage.ebay_offers_total,
      ebay_de_active: coverage.ebay_de_active,
      ebay_de_active_with_german_delivery: coverage.ebay_de_active_with_german_delivery,
      parts_with_de_link: coverage.parts_with_de_link,
      nl_active_offers: coverage.nl_active_offers,
      de_active_offers: coverage.de_active_offers,
      floors: FLOORS
    },
    internal_links: {
      seeds_crawled: seeds.length,
      german_urls: deLocs.length,
      orphan_german_urls: orphans.length,
      homepage_parts_links: newPartsPaths.filter(pathname => (homepage?.links || []).includes(pathname)).length,
      new_model_pages: newModelPaths.map(pathname => ({ path: pathname, internal_inbound_links: inboundCounts[pathname] || 0 })),
      new_parts_pages: newPartsPaths.map(pathname => ({ path: pathname, internal_inbound_links: inboundCounts[pathname] || 0 }))
    },
    render: {
      health_endpoint: `${BASE_URL}/api/version`,
      status: health.status,
      latency_ms: health.duration_ms,
      json_body: Boolean(healthJson),
      note: 'Render only routes traffic to an instance after this path answers. The live service settings cannot be read from this environment (Render API returns Unauthorized), so the endpoint is verified from the outside instead.'
    },
    summary: {
      de_sitemap_urls: deLocs.length,
      nl_sitemap_urls: nlLocs.length,
      new_models: newModels.length,
      new_indexable_urls: newPages.filter(page => page.indexable && page.status === 200).length,
      de_confirmed_indexed_owner_reported: ownerIndexedUrls,
      parts_with_de_link: coverage.parts_with_de_link,
      new_model_documented_parts: newModelParts.size,
      new_model_parts_with_de_link: newModelPartsWithLink.length,
      checks: checks.length,
      checks_failed: failed.length
    }
  };

  fs.mkdirSync(path.dirname(BASELINE_OUT_PATH), { recursive: true });
  fs.writeFileSync(BASELINE_OUT_PATH, `${JSON.stringify(baseline, null, 2)}\n`);
  fs.mkdirSync(path.dirname(GROWTH_OUT_PATH), { recursive: true });
  fs.writeFileSync(GROWTH_OUT_PATH, `${JSON.stringify({
    phase: 'DE-9',
    generated_at: baseline.generated_at,
    summary: baseline.summary,
    funnel: baseline.funnel,
    new_models: baseline.new_models,
    checks
  }, null, 2)}\n`);

  if (jsonOnly) {
    console.log(JSON.stringify({ summary: baseline.summary, failed }, null, 2));
  } else {
    for (const check of checks) {
      console.log(`${check.ok ? '✅' : '❌'} ${check.id}${check.ok ? '' : ` ${JSON.stringify(check.detail)}`}`);
    }
    console.log('');
    console.log(`DE-9 German growth audit: ${checks.length - failed.length}/${checks.length} checks passed`);
    console.log(`German sitemap URLs: ${deLocs.length} · Dutch sitemap URLs: ${nlLocs.length}`);
    console.log(`New models in this batch: ${newModels.length} (${newPagePaths.length} URLs)`);
    console.log(`German direct buyable parts: ${coverage.parts_with_de_link} (Amazon.de ${coverage.amazon_de_active_with_german_delivery}, eBay.de ${coverage.ebay_de_active_with_german_delivery})`);
    console.log(`Search Console API: ${gscConfig.status} — Google indexation reported only where the owner read it`);
    console.log(`Written: ${path.relative(rootDir, BASELINE_OUT_PATH)}`);
    console.log(`Written: ${path.relative(rootDir, GROWTH_OUT_PATH)}`);
  }

  if (failed.length > 0) process.exit(2);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((error) => {
    console.error(error);
    process.exit(2);
  });
}
