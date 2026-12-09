#!/usr/bin/env node
/**
 * scripts/de8_indexation_growth.mjs
 *
 * Phase DE-8 — reproducible German indexation baseline.
 *
 * The funnel is reported per layer and every layer carries its own source:
 *
 *   1. in the German sitemap           LIVE_HTTP_CRAWL
 *   2. technically indexable           LIVE_HTTP_CRAWL (200, index, self-canonical)
 *   3. linked from another page        LIVE_HTTP_CRAWL (inbound internal links)
 *   4. discovered by Google            GSC_OWNER_REPORT (8 Dec 2026) / NOT_REPORTED
 *   5. crawled by Google               NOT_MEASURED
 *   6. indexed by Google               NOT_MEASURED
 *   7. impressions and clicks          NOT_MEASURED
 *
 * A layer that was not measured is printed as NOT_MEASURED. Nothing in this
 * script turns a technical fact into a Google fact, and nothing is estimated.
 *
 * Outputs:
 *   reports/de8_de_indexation_baseline.json
 *   data/affiliate/de8_indexation_growth.json
 *
 * Usage:
 *   node scripts/de8_indexation_growth.mjs [--base https://www.stihldecoder.nl] [--json]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getDePublishedModels, getDeModelPath, getDeModelPartsPath } from '../src/i18n/dePublication.js';
import { getSearchConsoleConfigState, GSC_STATUSES } from '../src/seo/SearchConsoleClient.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const BASELINE_OUT_PATH = path.join(rootDir, 'reports', 'de8_de_indexation_baseline.json');
const FUNNEL_OUT_PATH = path.join(rootDir, 'data', 'affiliate', 'de8_indexation_growth.json');

const args = process.argv.slice(2);
const baseArgIndex = args.indexOf('--base');
const BASE_URL = String(
  baseArgIndex >= 0 ? args[baseArgIndex + 1] : (process.env.PRODUCTION_BASE_URL || 'https://www.stihldecoder.nl')
).replace(/\/+$/, '');
const jsonOnly = args.includes('--json');

// The Dutch surface grows with each revenue wave (4.333 URLs on 9 Dec 2026).
// DE-8 therefore never pins the Dutch total: it checks that no German URL
// leaks into the Dutch sitemap and that the DE-7 model pages are still there.
const NL_MUST_KEEP_PATHS = ['/kettingzagen/044/', '/kettingzagen/046/', '/kettingzagen/ms-440/', '/kettingzagen/ms-461/'];
const DE_SUPPORTING_PATHS = ['/de/modelle/'];

/**
 * Google states reported by the site owner after the 8 December 2026 Search
 * Console check. These are reported measurements, not API results: the owner
 * read them in the Search Console interface through a ChatGPT connector that
 * this environment does not have. They are kept as a separate, labelled source
 * and are never merged into a live API block.
 */
const OWNER_GSC_REPORT = {
  source_id: 'owner_gsc_2026-12-08',
  provenance: 'GSC_OWNER_REPORT',
  collected_on: '2026-12-08',
  reported_by: 'site owner, read in the Search Console interface',
  properties: [
    { property: 'sc-domain:stihldecoder.nl', type: 'domain', exists: true },
    { property: 'https://www.stihldecoder.nl/de/', type: 'url_prefix', exists: true }
  ],
  sitemap: {
    submitted: true,
    submitted_on: '2026-12-08',
    submitted_url: 'https://www.stihldecoder.nl/de/sitemap.xml',
    urls_received: 75,
    errors: 0,
    warnings: 0
  },
  url_states: [
    { path: '/de/', google_status: 'UNKNOWN', google_note: 'URL is unknown to Google at the first inspection.' },
    { path: '/de/kettingzagen/ms-261/', google_status: 'UNKNOWN', google_note: 'URL is unknown to Google at the first inspection.' },
    { path: '/de/kettingzagen/ms-261/ersatzteile/', google_status: 'DISCOVERED_NOT_INDEXED', google_note: 'Discovered, not yet indexed.' }
  ]
};

const PRIORITY_PATHS = [
  '/de/',
  '/de/kettingzagen/ms-170/',
  '/de/kettingzagen/ms-170/ersatzteile/',
  '/de/kettingzagen/ms-260/',
  '/de/kettingzagen/ms-260/ersatzteile/',
  '/de/kettingzagen/ms-261/',
  '/de/kettingzagen/ms-261/ersatzteile/',
  '/de/kettingzagen/ms-361/',
  '/de/kettingzagen/ms-361/ersatzteile/',
  '/de/kettingzagen/044/',
  '/de/kettingzagen/044/ersatzteile/',
  '/de/bosmaaiers/fs-100/',
  '/de/bosmaaiers/fs-100/ersatzteile/'
];

const checks = [];
function record(id, ok, detail) {
  checks.push({ id, ok: Boolean(ok), detail: detail === undefined ? null : detail });
}

const locs = xml => [...String(xml || '').matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
const headOf = html => (String(html || '').match(/<head>([\s\S]*?)<\/head>/) || [])[1] || '';
const robotsOf = html => (headOf(html).match(/<meta name="robots" content="([^"]*)"/) || [])[1] || '';
const canonicalOf = html => (headOf(html).match(/<link rel="canonical" href="([^"]*)"/) || [])[1] || null;
const descriptionOf = html => (headOf(html).match(/<meta name="description" content="([^"]*)"/) || [])[1] || null;
const titleOf = html => (headOf(html).match(/<title>([^<]*)<\/title>/) || [])[1] || null;
const isIndexable = html => /(^|,\s*)index(\s*,|$)/.test(robotsOf(html));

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
  const response = await fetch(url, {
    redirect: 'manual',
    headers: {
      'User-Agent': 'STIHLDecoder-DE8-IndexationBaseline/1.0 (+https://www.stihldecoder.nl)',
      'Accept-Language': language,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    }
  });
  return { status: response.status, location: response.headers.get('location'), html: await response.text() };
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

async function main() {
  const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
  const models = getDePublishedModels(database);

  // ---------------------------------------------------------------- sitemaps
  const [indexPage, nlPage, dePage, robotsPage] = await Promise.all([
    fetchPage(`${BASE_URL}/sitemap.xml`, { language: 'nl-NL' }),
    fetchPage(`${BASE_URL}/sitemap-nl.xml`, { language: 'nl-NL' }),
    fetchPage(`${BASE_URL}/de/sitemap.xml`),
    fetchPage(`${BASE_URL}/robots.txt`, { language: 'nl-NL' })
  ]);

  const indexLocs = locs(indexPage.html);
  const nlLocs = locs(nlPage.html);
  const deLocs = locs(dePage.html);
  const robotsTxt = robotsPage.html;

  record('sitemap.index.lists_both', indexLocs.includes(`${BASE_URL}/sitemap-nl.xml`) && indexLocs.includes(`${BASE_URL}/de/sitemap.xml`), indexLocs);
  record('sitemap.de.count', deLocs.length === 3 + models.length * 2, deLocs.length);
  record('sitemap.nl.keeps_german_out', nlLocs.every(url => !url.startsWith(`${BASE_URL}/de/`)), nlLocs.filter(url => url.startsWith(`${BASE_URL}/de/`)).length);
  record('sitemap.nl.keeps_de7_models', NL_MUST_KEEP_PATHS.every(modelPath => nlLocs.includes(`${BASE_URL}${modelPath}`)),
    NL_MUST_KEEP_PATHS.filter(modelPath => !nlLocs.includes(`${BASE_URL}${modelPath}`)));
  record('robots.allows_german', !/^Disallow:\s*\/de\/?\s*$/m.test(robotsTxt), robotsTxt.split('\n').filter(line => /^Disallow/.test(line)));
  record('robots.lists_sitemaps', robotsTxt.includes(`${BASE_URL}/sitemap.xml`) && robotsTxt.includes(`${BASE_URL}/de/sitemap.xml`), robotsTxt.split('\n').filter(line => line.startsWith('Sitemap')));

  const missingFromSitemap = [];
  for (const model of models) {
    if (!deLocs.includes(`${BASE_URL}${getDeModelPath(model)}`)) missingFromSitemap.push(getDeModelPath(model));
    if (!deLocs.includes(`${BASE_URL}${getDeModelPartsPath(model)}`)) missingFromSitemap.push(getDeModelPartsPath(model));
  }
  record('sitemap.de.covers_published_models', missingFromSitemap.length === 0, missingFromSitemap.slice(0, 5));

  // ------------------------------------------------- German pages (live HTTP)
  const pages = await mapPool(deLocs, 6, async (url) => {
    const response = await fetchPage(url);
    const html = response.html;
    return {
      url,
      path: new URL(url).pathname,
      status: response.status,
      location: response.location,
      html,
      robots: robotsOf(html),
      canonical: canonicalOf(html),
      title: titleOf(html),
      description: descriptionOf(html),
      links: internalPathsOf(html)
    };
  });

  const notOk = pages.filter(page => page.status !== 200 || page.location);
  record('de.pages.no_redirect', notOk.length === 0, notOk.slice(0, 5).map(page => [page.url, page.status, page.location]));
  const notIndexable = pages.filter(page => !isIndexable(page.html));
  record('de.pages.indexable', notIndexable.length === 0, notIndexable.slice(0, 5).map(page => [page.url, page.robots]));
  const badCanonical = pages.filter(page => page.canonical !== page.url);
  record('de.pages.self_canonical', badCanonical.length === 0, badCanonical.slice(0, 5).map(page => [page.url, page.canonical]));

  // ----------------------------------------------------- internal link graph
  const nlTwins = [...new Set(pages.map(page => dutchTwinOf(page.url)).filter(Boolean))];
  const seedPaths = [
    '/',
    '/de/',
    ...DE_SUPPORTING_PATHS,
    ...pages.map(page => page.path),
    ...nlTwins
  ].filter((value, index, list) => list.indexOf(value) === index);

  const seeds = await mapPool(seedPaths, 6, async (pathname) => {
    const url = `${BASE_URL}${pathname}`;
    const response = await fetchPage(url, { language: pathname.startsWith('/de/') ? 'de-DE' : 'nl-NL' });
    return { path: pathname, status: response.status, links: internalPathsOf(response.html) };
  });

  const inbound = new Map(deLocs.map(url => [new URL(url).pathname, new Set()]));
  const deutschLinksFromDutch = [];
  for (const seed of seeds) {
    for (const target of seed.links) {
      if (!inbound.has(target)) continue;
      if (target === seed.path) continue;
      inbound.get(target).add(seed.path);
      if (!seed.path.startsWith('/de/') && target.startsWith('/de/')) {
        deutschLinksFromDutch.push({ from: seed.path, to: target });
      }
    }
  }

  const inboundCounts = Object.fromEntries([...inbound.entries()].map(([pathname, sources]) => [pathname, sources.size]));

  const orphans = [...inbound.entries()].filter(([, sources]) => sources.size === 0).map(([pathname]) => pathname);
  record('de.internal_links.no_orphans', orphans.length === 0, orphans.slice(0, 10));

  const weakPriority = PRIORITY_PATHS.filter(pathname => (inboundCounts[pathname] || 0) < 2);
  record('de.priority_pages.min_two_inbound', weakPriority.length === 0,
    weakPriority.map(pathname => [pathname, inboundCounts[pathname] || 0]));

  const missingPriority = PRIORITY_PATHS.filter(pathname => !inbound.has(pathname));
  record('de.priority_pages.in_sitemap', missingPriority.length === 0, missingPriority);

  // The German homepage must reach every parts page directly (DE-8).
  const homepage = seeds.find(seed => seed.path === '/de/');
  const partsPaths = pages
    .filter(page => page.path.endsWith('/ersatzteile/'))
    .map(page => page.path);
  const homepageMissingParts = partsPaths.filter(pathname => !(homepage?.links || []).includes(pathname));
  record('de.homepage.links_all_parts_pages', homepageMissingParts.length === 0, homepageMissingParts.slice(0, 10));

  // And every Dutch parts page must offer the German twin (DE-8).
  const nlPartsSeeds = seeds.filter(seed => seed.path.endsWith('/onderdelen/'));
  const nlPartsWithoutGerman = nlPartsSeeds
    .filter((seed) => {
      const expected = seed.path.replace(/\/onderdelen\/$/, '/ersatzteile/').replace(/^\//, '/de/');
      return !seed.links.includes(expected);
    })
    .map(seed => seed.path);
  record('nl.parts_pages.link_german_twin', nlPartsWithoutGerman.length === 0, nlPartsWithoutGerman.slice(0, 10));

  // ------------------------------------------------------- affiliate intact
  const sampleParts = pages.find(page => page.path === '/de/kettingzagen/ms-170/ersatzteile/');
  record('de.affiliate.amazon_tag', Boolean(sampleParts) && sampleParts.html.includes('tag=srihldecode00-21'));
  record('de.affiliate.no_dutch_tag', Boolean(sampleParts) && !sampleParts.html.includes('tag=srihldecoder2-21'));

  // ----------------------------------------------------- Google (not measured)
  const gscConfig = getSearchConsoleConfigState();
  const ownerStates = new Map(OWNER_GSC_REPORT.url_states.map(entry => [entry.path, entry]));

  // Sitemap <lastmod>: only an authentic timestamp may be published, so the
  // baseline states whether one exists instead of inventing a date.
  const lastmodCount = (dePage.html.match(/<lastmod>/g) || []).length;

  const rows = pages.map((page) => {
    const owner = ownerStates.get(page.path);
    const twin = dutchTwinOf(page.url);
    return {
      url: page.url,
      kind: page.path === '/de/' ? 'home' : (page.path.endsWith('/ersatzteile/') ? 'parts' : (page.path.startsWith('/de/impressum') || page.path.startsWith('/de/datenschutz') ? 'legal' : 'model')),
      in_german_sitemap: true,
      http_status: page.status,
      robots: page.robots,
      indexable: isIndexable(page.html),
      canonical_self: page.canonical === page.url,
      title: page.title,
      description_length: (page.description || '').length,
      dutch_twin: twin,
      internal_inbound_links: inboundCounts[page.path] || 0,
      internal_inbound_from: [...(inbound.get(page.path) || [])].sort(),
      google_discovered: owner ? owner.google_status : 'NOT_REPORTED',
      google_discovered_source: owner ? OWNER_GSC_REPORT.provenance : null,
      google_crawled: 'NOT_MEASURED',
      google_indexed: 'NOT_MEASURED',
      impressions_clicks: 'NOT_MEASURED'
    };
  });

  const funnel = {
    phase: 'DE-8',
    base_url: BASE_URL,
    generated_at: new Date().toISOString(),
    layers: [
      { layer: 'in_german_sitemap', value: deLocs.length, provenance: 'LIVE_HTTP_CRAWL' },
      { layer: 'technically_indexable', value: rows.filter(row => row.indexable && row.canonical_self && row.http_status === 200).length, provenance: 'LIVE_HTTP_CRAWL' },
      { layer: 'linked_from_another_page', value: rows.filter(row => row.internal_inbound_links > 0).length, provenance: 'LIVE_HTTP_CRAWL' },
      {
        layer: 'discovered_by_google',
        value: `${ownerStates.size} of ${deLocs.length} reported, ${deLocs.length - ownerStates.size} not measured`,
        provenance: OWNER_GSC_REPORT.provenance,
        reported: [...ownerStates.values()]
      },
      { layer: 'crawled_by_google', value: 'NOT_MEASURED', provenance: null },
      { layer: 'indexed_by_google', value: `0 of ${deLocs.length} confirmed indexed`, provenance: 'GSC_OWNER_REPORT' },
      { layer: 'impressions_clicks', value: 'NOT_MEASURED', provenance: null }
    ],
    search_console: {
      api_status: gscConfig.status,
      api_missing: gscConfig.missing,
      owner_report: {
        provenance: OWNER_GSC_REPORT.provenance,
        collected_on: OWNER_GSC_REPORT.collected_on,
        properties: OWNER_GSC_REPORT.properties,
        sitemap: OWNER_GSC_REPORT.sitemap
      },
      note: 'The Search Console API is not authorized in this environment. Discovered, crawled, indexed, impressions and clicks are therefore reported only where the owner read them, and as NOT_MEASURED everywhere else.'
    },
    internal_links: {
      seeds_crawled: seeds.length,
      dutch_to_german_links: deutschLinksFromDutch.length,
      orphan_german_urls: orphans.length,
      homepage_parts_links: partsPaths.filter(pathname => (homepage?.links || []).includes(pathname)).length,
      priority_pages: PRIORITY_PATHS.map(pathname => ({ path: pathname, internal_inbound_links: inboundCounts[pathname] || 0 }))
    },
    sitemap_lastmod: {
      entries_with_lastmod: lastmodCount,
      note: lastmodCount === 0
        ? 'No German entry carries a lastmod. The catalog has no reliable per-page change date, so none is published: an invented date misleads Google about freshness.'
        : 'German entries carry an authentic lastmod.'
    }
  };

  const baseline = {
    phase: 'DE-8',
    base_url: BASE_URL,
    generated_at: new Date().toISOString(),
    method: {
      technical: 'LIVE_HTTP_CRAWL',
      google_indexation: gscConfig.status === GSC_STATUSES.CONFIGURED ? 'GSC_LIVE_API' : 'GSC_OWNER_REPORT_PARTIAL',
      google_performance: 'NOT_MEASURED'
    },
    sources: [
      { id: 'live_crawl', provenance: 'LIVE_HTTP_CRAWL', what: 'HTTP status, robots, canonical, sitemap membership and internal inbound links of all German sitemap URLs.' },
      { id: OWNER_GSC_REPORT.source_id, provenance: OWNER_GSC_REPORT.provenance, what: 'Property existence, sitemap submission and three indexation states, read by the owner in Search Console.' },
      { id: 'gsc_api', provenance: gscConfig.status, what: 'Not available: GSC_ACCESS_TOKEN and GSC_SITE_URL are not configured.' }
    ],
    funnel,
    german_pages: rows,
    summary: {
      de_sitemap_urls: deLocs.length,
      de_technically_indexable: rows.filter(row => row.indexable && row.canonical_self && row.http_status === 200).length,
      de_linked_internally: rows.filter(row => row.internal_inbound_links > 0).length,
      de_confirmed_indexed: 0,
      de_without_inbound_links: orphans.length,
      checks: checks.length,
      checks_failed: checks.filter(check => !check.ok).length
    }
  };

  fs.mkdirSync(path.dirname(FUNNEL_OUT_PATH), { recursive: true });
  fs.writeFileSync(FUNNEL_OUT_PATH, `${JSON.stringify({ phase: 'DE-8', generated_at: baseline.generated_at, funnel, checks }, null, 2)}\n`);
  fs.mkdirSync(path.dirname(BASELINE_OUT_PATH), { recursive: true });
  fs.writeFileSync(BASELINE_OUT_PATH, `${JSON.stringify(baseline, null, 2)}\n`);

  const failed = checks.filter(check => !check.ok);
  if (jsonOnly) {
    console.log(JSON.stringify({ summary: baseline.summary, checks: failed }, null, 2));
  } else {
    for (const check of checks) {
      console.log(`${check.ok ? '✅' : '❌'} ${check.id}${check.ok ? '' : ` ${JSON.stringify(check.detail)}`}`);
    }
    console.log('');
    console.log(`DE-8 indexation baseline: ${checks.length - failed.length}/${checks.length} checks passed`);
    console.log(`German sitemap URLs: ${deLocs.length} (indexable: ${baseline.summary.de_technically_indexable}, linked: ${baseline.summary.de_linked_internally}, orphans: ${orphans.length})`);
    console.log(`Dutch to German internal links found: ${deutschLinksFromDutch.length}`);
    console.log(`Search Console API: ${gscConfig.status} — Google indexation and performance are NOT measured here`);
    console.log(`Written: ${path.relative(rootDir, BASELINE_OUT_PATH)}`);
    console.log(`Written: ${path.relative(rootDir, FUNNEL_OUT_PATH)}`);
  }

  if (failed.length > 0) process.exit(2);
}

main().catch((error) => {
  console.error(error);
  process.exit(2);
});
