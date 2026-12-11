#!/usr/bin/env node
/**
 * scripts/de12_production_verification.mjs
 *
 * Phase DE-12 — live check of the German pages that shipped with the batch.
 *
 * Reads production only. It never writes to the site or to an offer store.
 * For a sample of new model and parts pages it records HTTP status, robots,
 * canonical, hreflang, the machine name in the H1, the direct Amazon.de and
 * eBay.de buy links with their affiliate parameters, and the German sitemap.
 *
 * Output: data/affiliate/de12_production_verification.json
 *
 * Usage:
 *   node scripts/de12_production_verification.mjs [--base https://www.stihldecoder.nl]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const baseIndex = args.indexOf('--base');
const BASE = (baseIndex >= 0 ? args[baseIndex + 1] : 'https://www.stihldecoder.nl').replace(/\/+$/, '');

const AMAZON_DE_TAG = 'tag=srihldecode00-21';
const AMAZON_NL_TAG = 'tag=srihldecoder2-21';

const SAMPLES = [
  { slug: 'ms-290', model: 'MS 290', category: 'kettingzagen' },
  { slug: 'ms-390', model: 'MS 390', category: 'kettingzagen' },
  { slug: '039', model: '039', category: 'kettingzagen' },
  { slug: 'ts-420', model: 'TS 420', category: 'doorslijpers' },
  { slug: 'ts-700', model: 'TS 700', category: 'doorslijpers' },
  { slug: 'sr-420', model: 'SR 420', category: 'nevelspuiten' },
  { slug: 'br-420', model: 'BR 420', category: 'bladblazers' },
  { slug: 'ht-131', model: 'HT 131', category: 'kettingzagen' },
  { slug: 'ms-231', model: 'MS 231', category: 'kettingzagen' },
  { slug: '070', model: '070', category: 'kettingzagen' },
  { slug: 'br-340', model: 'BR 340', category: 'bladblazers' },
  { slug: 'sr-340', model: 'SR 340', category: 'nevelspuiten' }
];

const headOf = html => (String(html || '').match(/<head>([\s\S]*?)<\/head>/) || [])[1] || '';
const robotsOf = html => (headOf(html).match(/<meta name="robots" content="([^"]*)"/) || [])[1] || '';
const canonicalOf = html => (headOf(html).match(/<link rel="canonical" href="([^"]*)"/) || [])[1] || null;
const alternatesOf = html => Object.fromEntries(
  [...headOf(html).matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)]
    .map(match => [match[1], match[2]])
);
const h1sOf = html => [...String(html || '').matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)]
  .map(match => match[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
const locs = xml => [...String(xml || '').matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
const pathOf = url => {
  try {
    return new URL(url).pathname;
  } catch {
    return null;
  }
};

async function fetchPage(pathname) {
  const startedAt = Date.now();
  const response = await fetch(`${BASE}${pathname}`, {
    redirect: 'manual',
    headers: {
      'User-Agent': 'STIHLDecoder-DE12-ProductionCheck/1.0 (+https://www.stihldecoder.nl)',
      'Accept-Language': 'de-DE,de;q=0.9',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    }
  });
  const html = await response.text();
  return { status: response.status, location: response.headers.get('location'), html, duration_ms: Date.now() - startedAt };
}

async function mapPool(items, limit, worker) {
  const results = [];
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index;
      index += 1;
      results[current] = await worker(items[current]);
    }
  }));
  return results;
}

const version = await fetchPage('/api/version');
let versionJson = null;
try {
  versionJson = JSON.parse(version.html);
} catch {
  versionJson = null;
}

const pages = [];
for (const sample of SAMPLES) {
  pages.push({ kind: 'model', slug: sample.slug, model: sample.model, path: `/de/${sample.category}/${sample.slug}/` });
  pages.push({ kind: 'parts', slug: sample.slug, model: sample.model, path: `/de/${sample.category}/${sample.slug}/ersatzteile/` });
}

const fetched = await mapPool(pages, 4, async (page) => {
  const response = await fetchPage(page.path);
  const amazonLinks = [...response.html.matchAll(/https:\/\/[a-z.]*amazon\.de\/dp\/([A-Z0-9]{10})\?tag=([a-z0-9-]+)/g)]
    .map(match => ({ asin: match[1], tag: match[2] }));
  const ebayLinks = [...response.html.matchAll(/https:\/\/[a-z.]*ebay\.de\/[^"'\s]+/g)].map(match => match[0]);
  return {
    ...page,
    status: response.status,
    location: response.location,
    duration_ms: response.duration_ms,
    robots: robotsOf(response.html),
    canonical: canonicalOf(response.html),
    alternates: alternatesOf(response.html),
    h1: h1sOf(response.html),
    amazon_de_links: amazonLinks.length,
    amazon_de_asins: [...new Set(amazonLinks.map(link => link.asin))],
    amazon_de_tags: [...new Set(amazonLinks.map(link => link.tag))],
    ebay_de_links: ebayLinks.length,
    has_dutch_tag: response.html.includes(AMAZON_NL_TAG),
    has_amazon_nl: response.html.includes('amazon.nl/dp/'),
    documented_parts: (response.html.match(/data-de-part="/g) || []).length,
    shipping_notices: (response.html.match(/data-de-shipping-unconfirmed="/g) || []).length
  };
});

const deSitemap = await fetchPage('/de/sitemap.xml');
const nlSitemap = await fetchPage('/sitemap-nl.xml');
const deLocs = locs(deSitemap.html);
const nlLocs = locs(nlSitemap.html);
const dePaths = deLocs.map(pathOf);
const nlPaths = nlLocs.map(pathOf);

const dutchSamples = await mapPool(['/kettingzagen/ms-290/', '/kettingzagen/ms-170/', '/'], 3, async (pathname) => {
  const response = await fetchPage(pathname);
  return {
    path: pathname,
    status: response.status,
    canonical: canonicalOf(response.html),
    alternates: alternatesOf(response.html),
    has_dutch_tag: response.html.includes(AMAZON_NL_TAG),
    has_amazon_nl: response.html.includes('amazon.nl/dp/')
  };
});

const checks = [];
const check = (id, ok, detail) => checks.push({ id, ok: Boolean(ok), detail: detail === undefined ? null : detail });

check('version.endpoint_200', version.status === 200, version.status);
check('version.commit', Boolean(versionJson?.commit), versionJson?.commit || null);
check('pages.all_200', fetched.every(page => page.status === 200), fetched.filter(page => page.status !== 200).map(page => [page.path, page.status]));
check('pages.no_redirect', fetched.every(page => !page.location), fetched.filter(page => page.location).map(page => page.path));
check('pages.indexable', fetched.every(page => /index, follow/.test(page.robots)), fetched.filter(page => !/index, follow/.test(page.robots)).map(page => [page.path, page.robots]));
check('pages.self_canonical', fetched.every(page => pathOf(page.canonical) === page.path), fetched.filter(page => pathOf(page.canonical) !== page.path).map(page => [page.path, page.canonical]));
check('pages.hreflang', fetched.every(page => {
  const twin = page.kind === 'model'
    ? page.path.replace(/^\/de/, '')
    : page.path.replace(/^\/de/, '').replace(/ersatzteile\/$/, 'onderdelen/');
  return pathOf(page.alternates['de-DE']) === page.path
    && pathOf(page.alternates['nl-NL']) === twin
    && pathOf(page.alternates['x-default']) === twin;
}), fetched.filter(page => pathOf(page.alternates['nl-NL']) === null).map(page => page.path));
check('pages.h1_names_model', fetched.every(page => page.h1.length === 1 && page.h1[0].includes(page.model)), fetched.filter(page => !(page.h1.length === 1 && page.h1[0].includes(page.model))).map(page => [page.path, page.h1]));
const partsPages = fetched.filter(page => page.kind === 'parts');
check('parts.amazon_de_button', partsPages.every(page => page.amazon_de_links > 0), partsPages.filter(page => page.amazon_de_links === 0).map(page => page.path));
check('parts.amazon_de_tag', partsPages.every(page => page.amazon_de_tags.length > 0 && page.amazon_de_tags.every(tag => tag === 'srihldecode00-21')), partsPages.map(page => [page.path, page.amazon_de_tags]));
check('parts.ebay_de_button', partsPages.some(page => page.ebay_de_links > 0), partsPages.filter(page => page.ebay_de_links > 0).length);
check('parts.no_dutch_tag', fetched.every(page => page.has_dutch_tag === false), fetched.filter(page => page.has_dutch_tag).map(page => page.path));
check('parts.no_amazon_nl', fetched.every(page => page.has_amazon_nl === false), fetched.filter(page => page.has_amazon_nl).map(page => page.path));
check('sitemap.de_143_urls', dePaths.length === 143, dePaths.length);
check('sitemap.de_only_german', dePaths.every(pathname => pathname.startsWith('/de/')), dePaths.filter(pathname => !pathname.startsWith('/de/')));
check('sitemap.de_covers_batch', pages.every(page => dePaths.includes(page.path)), pages.filter(page => !dePaths.includes(page.path)).map(page => page.path));
check('sitemap.nl_no_german', nlPaths.every(pathname => !pathname.startsWith('/de/')), nlPaths.filter(pathname => pathname.startsWith('/de/')).length);
check('sitemap.nl_kept', nlLocs.length >= 4333, nlLocs.length);
check('dutch_pages.intact', dutchSamples.every(sample => sample.status === 200), dutchSamples.map(sample => [sample.path, sample.status]));
check('dutch_pages.dutch_market', dutchSamples.some(sample => sample.has_dutch_tag), dutchSamples.map(sample => [sample.path, sample.has_dutch_tag]));

const failed = checks.filter(entry => !entry.ok);
const report = {
  phase: 'DE-12',
  base_url: BASE,
  generated_at: new Date().toISOString(),
  deployed_commit: versionJson?.commit || null,
  deployed_at: versionJson?.deployed_at || null,
  summary: {
    pages_checked: fetched.length,
    model_pages: fetched.filter(page => page.kind === 'model').length,
    parts_pages: partsPages.length,
    amazon_de_buttons: partsPages.reduce((sum, page) => sum + page.amazon_de_links, 0),
    ebay_de_buttons: partsPages.reduce((sum, page) => sum + page.ebay_de_links, 0),
    de_sitemap_urls: dePaths.length,
    nl_sitemap_urls: nlLocs.length,
    checks: checks.length,
    checks_failed: failed.length
  },
  checks,
  pages: fetched,
  dutch_pages: dutchSamples
};

fs.writeFileSync(path.join(rootDir, 'data', 'affiliate', 'de12_production_verification.json'), `${JSON.stringify(report, null, 2)}\n`);

for (const entry of checks) {
  console.log(`${entry.ok ? '✅' : '❌'} ${entry.id}${entry.ok ? '' : ` ${JSON.stringify(entry.detail)}`}`);
}
console.log('');
console.log(`DE-12 production: ${checks.length - failed.length}/${checks.length} checks passed`);
console.log(`Commit ${report.deployed_commit} · German sitemap ${dePaths.length} URLs · Dutch sitemap ${nlLocs.length} URLs`);
console.log(`Sample pages: ${fetched.length} (${partsPages.reduce((sum, page) => sum + page.amazon_de_links, 0)} Amazon.de and ${partsPages.reduce((sum, page) => sum + page.ebay_de_links, 0)} eBay.de links)`);

if (failed.length > 0) process.exit(2);
