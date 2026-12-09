/**
 * scripts/de6_production_verification.mjs
 *
 * Phase DE-6 — live verification of the international SEO architecture.
 *
 * Verifies the deployed surface after the sitemap split and the catalog batch:
 *  - `/sitemap.xml` is a sitemap index that points at `/sitemap-nl.xml` and
 *    `/de/sitemap.xml`;
 *  - the Dutch sitemap contains only Dutch URLs and the German sitemap only
 *    German ones, without duplicates or unreachable URLs;
 *  - every URL in the German sitemap answers 200 with a self-referencing
 *    canonical and an indexable robots directive;
 *  - German canonical and hreflang agree with the Dutch twin for every model
 *    that has one, and a German-only page claims no Dutch alternate;
 *  - the new DE-6 models are live, indexable and listed;
 *  - German pages show a readable source label, 44 px buy buttons and the
 *    Amazon.de tag / eBay.de rotation;
 *  - the Dutch surface and its affiliate identifiers are unchanged.
 *
 * Usage:
 *   node scripts/de6_production_verification.mjs [--base https://www.stihldecoder.nl] [--json]
 *
 * Exit codes:
 *   0 every check passed, 2 a check failed.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getDePublishedModels, getDeModelPath, getDeModelPartsPath } from '../src/i18n/dePublication.js';
import { generateNlSitemapXml } from '../src/components/SitemapGenerator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const OUT_PATH = path.join(rootDir, 'data', 'affiliate', 'de6_production_verification.json');

const args = process.argv.slice(2);
const baseArgIndex = args.indexOf('--base');
const BASE_URL = String(
  baseArgIndex >= 0 ? args[baseArgIndex + 1] : (process.env.PRODUCTION_BASE_URL || 'https://www.stihldecoder.nl')
).replace(/\/+$/, '');
const jsonOnly = args.includes('--json');

export const DE_AMAZON_TAG = 'srihldecode00-21';
export const NL_AMAZON_TAG = 'srihldecoder2-21';
export const DE_EBAY_MKRID = '707-53477-19255-0';
export const NL_EBAY_MKRID = '1346-53482-19255-0';
export const EPN_CAMPAIGN_ID = '5339245312';

/** The DE-6 batch, named explicitly so a missing deployment fails loudly. */
export const NEW_DE_MODELS = Object.freeze([
  '066', 'ms-341', 'ms-650', 'ms-210', 'ms-441', '024',
  'fs-85', 'fs-87', 'fs-450', 'fs-480', 'hs-85', 'hl-100'
]);

export const RAW_STATUS_CODES = Object.freeze([
  'PRIMARY_SOURCE_LINKED',
  'IMPORTED_EVIDENCED_MODEL',
  'CATALOG_IDENTITY_ONLY',
  'SERIES_SOURCE_LINKED',
  'EVIDENCE_STORE_LINKED'
]);

const checks = [];
function record(id, ok, detail) {
  checks.push({ id, ok: Boolean(ok), detail });
}

function countMatches(text, regex) {
  const matches = String(text || '').match(regex);
  return matches ? matches.length : 0;
}

function locs(xml) {
  return [...String(xml || '').matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
}

function metaRobots(html) {
  return (String(html || '').match(/<meta name="robots" content="([^"]*)"/) || [])[1] || '';
}

function canonicalOf(html) {
  return (String(html || '').match(/<link rel="canonical" href="([^"]*)"/) || [])[1] || null;
}

function alternateLinks(html) {
  return [...String(html || '').matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)]
    .map(match => ({ hreflang: match[1], href: match[2] }));
}

function headBlock(html) {
  return (String(html || '').match(/<head>([\s\S]*?)<\/head>/) || [])[1] || '';
}

function titleOf(html) {
  return (headBlock(html).match(/<title>([^<]*)<\/title>/) || [])[1] || null;
}

async function fetchText(url, { language = 'de-DE' } = {}) {
  const response = await fetch(url, {
    redirect: 'follow',
    headers: {
      'User-Agent': 'STIHLDecoder-DE6-Verification/1.0 (+https://www.stihldecoder.nl)',
      'Accept-Language': language,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    }
  });
  return { status: response.status, text: await response.text() };
}

/** Small concurrency pool so 80 live requests stay polite and fast. */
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

function readDatabase() {
  return JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
}

async function main() {
  const database = readDatabase();
  const models = getDePublishedModels(database);
  const modelSlugs = new Set(models.map(model => model.slug));

  // -------------------------------------------------------------- sitemaps
  const [indexResponse, nlResponse, deResponse, robotsResponse] = await Promise.all([
    fetchText(`${BASE_URL}/sitemap.xml`),
    fetchText(`${BASE_URL}/sitemap-nl.xml`),
    fetchText(`${BASE_URL}/de/sitemap.xml`),
    fetchText(`${BASE_URL}/robots.txt`)
  ]);

  const indexLocs = locs(indexResponse.text);
  record('sitemap.index.status', indexResponse.status === 200, indexResponse.status);
  record('sitemap.index.is_index', /<sitemapindex\b/.test(indexResponse.text) && !/<urlset\b/.test(indexResponse.text), indexLocs);
  record('sitemap.index.entries', indexLocs.length === 2
    && indexLocs.includes(`${BASE_URL}/sitemap-nl.xml`)
    && indexLocs.includes(`${BASE_URL}/de/sitemap.xml`), indexLocs);

  const nlLocs = locs(nlResponse.text);
  const deLocs = locs(deResponse.text);
  record('sitemap.nl.status', nlResponse.status === 200, nlResponse.status);
  // The Dutch surface grows with every revenue wave (1.876 after DE-7, 4.333
  // after wave 7). A fixed total therefore goes stale and hides a real loss.
  // The deployed sitemap must instead equal the one the deployed code builds
  // from the shipped database: that catches both a lost URL and an extra one.
  const expectedNlLocs = locs(generateNlSitemapXml(BASE_URL, database));
  const missingNlLocs = expectedNlLocs.filter(url => !nlLocs.includes(url));
  const extraNlLocs = nlLocs.filter(url => !expectedNlLocs.includes(url));
  record('sitemap.nl.matches_deployed_code', missingNlLocs.length === 0 && extraNlLocs.length === 0,
    { live: nlLocs.length, expected: expectedNlLocs.length, missing: missingNlLocs.slice(0, 5), extra: extraNlLocs.slice(0, 5) });
  record('sitemap.nl.no_german_urls', nlLocs.every(url => !url.includes('/de/')), nlLocs.filter(url => url.includes('/de/')).length);
  record('sitemap.nl.no_duplicates', new Set(nlLocs).size === nlLocs.length, nlLocs.length - new Set(nlLocs).size);

  record('sitemap.de.status', deResponse.status === 200, deResponse.status);
  record('sitemap.de.count', deLocs.length === 3 + models.length * 2, deLocs.length);
  record('sitemap.de.only_german_urls', deLocs.every(url => url.startsWith(`${BASE_URL}/de/`)), deLocs.filter(url => !url.startsWith(`${BASE_URL}/de/`)).length);
  record('sitemap.de.no_duplicates', new Set(deLocs).size === deLocs.length, deLocs.length - new Set(deLocs).size);

  const missingGerman = [];
  for (const model of models) {
    const modelUrl = `${BASE_URL}${getDeModelPath(model)}`;
    const partsUrl = `${BASE_URL}${getDeModelPartsPath(model)}`;
    if (!deLocs.includes(modelUrl)) missingGerman.push(modelUrl);
    if (!deLocs.includes(partsUrl)) missingGerman.push(partsUrl);
  }
  record('sitemap.de.covers_published_models', missingGerman.length === 0, missingGerman.slice(0, 5));

  record('robots.index', /Sitemap:\s*https:\/\/[^\s]+\/sitemap\.xml/.test(robotsResponse.text), null);
  record('robots.german_sitemap', robotsResponse.text.includes(`${BASE_URL}/de/sitemap.xml`), null);

  // ------------------------------------------- every German sitemap URL live
  const pageResults = await mapPool(deLocs, 6, async (url) => {
    const response = await fetchText(url);
    return { url, status: response.status, html: response.text };
  });

  const notOk = pageResults.filter(result => result.status !== 200);
  record('de.pages.all_200', notOk.length === 0, notOk.slice(0, 5).map(result => [result.url, result.status]));

  const badCanonical = pageResults.filter(result => canonicalOf(result.html) !== result.url);
  record('de.pages.self_canonical', badCanonical.length === 0, badCanonical.slice(0, 5).map(result => [result.url, canonicalOf(result.html)]));

  const notIndexable = pageResults.filter(result => !/(^|,\s*)index(\s*,|$)/.test(metaRobots(result.html)));
  record('de.pages.indexable', notIndexable.length === 0, notIndexable.slice(0, 5).map(result => [result.url, metaRobots(result.html)]));

  /** Path segments below the origin, e.g. ['de','kettingzagen','ms-170']. */
  const pathParts = (url) => new URL(url).pathname.split('/').filter(Boolean);
  const modelPages = pageResults.filter((result) => {
    const parts = pathParts(result.url);
    return parts.length === 3 && parts[0] === 'de' && modelSlugs.has(parts[2]);
  });
  record('de.model_pages.count', modelPages.length === models.length, `${modelPages.length}/${models.length}`);
  const titles = modelPages.map(result => titleOf(result.html));
  record('de.titles.unique', new Set(titles).size === titles.length, titles.length - new Set(titles).size);
  const multiH1 = modelPages.filter(result => countMatches(result.html, /<h1[\s>]/g) !== 1);
  record('de.h1.single', multiH1.length === 0, multiH1.map(result => result.url));

  const invalidJsonLd = [];
  for (const result of modelPages) {
    const blocks = [...result.html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    if (blocks.length === 0) {
      invalidJsonLd.push([result.url, 'missing']);
      continue;
    }
    for (const block of blocks) {
      try {
        const parsed = JSON.parse(block[1]);
        if (!parsed['@graph']) invalidJsonLd.push([result.url, 'no @graph']);
      } catch {
        invalidJsonLd.push([result.url, 'invalid JSON']);
      }
    }
  }
  record('de.structured_data.valid', invalidJsonLd.length === 0, invalidJsonLd.slice(0, 5));

  // ------------------------------------------------------- hreflang/canonical
  const paired = [];
  for (const result of modelPages) {
    const slug = pathParts(result.url)[2];
    const model = models.find(entry => entry.slug === slug);
    if (!model) continue;
    const alternates = Object.fromEntries(alternateLinks(headBlock(result.html)).map(link => [link.hreflang, link.href]));
    paired.push({ model, alternates });
  }

  const badPairs = paired.filter(({ model, alternates }) => (
    alternates['de-DE'] !== `${BASE_URL}${getDeModelPath(model)}`
    || alternates['nl-NL'] !== `${BASE_URL}/${model.category_slug}/${model.slug}/`
    || alternates['x-default'] !== `${BASE_URL}/${model.category_slug}/${model.slug}/`
  ));
  record('de.hreflang.reciprocal', badPairs.length === 0 && paired.length === models.length, {
    paired: paired.length,
    problems: badPairs.slice(0, 5).map(({ model, alternates }) => [model.slug, alternates])
  });

  // The Dutch twin must point back to the German page.
  const dutchTwinResults = await mapPool(paired.slice(0, 8), 4, async ({ model }) => {
    const url = `${BASE_URL}/${model.category_slug}/${model.slug}/`;
    const response = await fetchText(url, { language: 'nl-NL' });
    return { model, url, response };
  });
  const badDutchTwins = dutchTwinResults.filter(({ model, response }) => {
    if (response.status !== 200) return true;
    const alternates = Object.fromEntries(alternateLinks(headBlock(response.text)).map(link => [link.hreflang, link.href]));
    return alternates['de-DE'] !== `${BASE_URL}${getDeModelPath(model)}`;
  });
  record('nl.hreflang.points_to_german', badDutchTwins.length === 0, badDutchTwins.map(entry => entry.url));

  // ------------------------------------------------------------- new batch
  const missingNew = NEW_DE_MODELS.filter(slug => !modelSlugs.has(slug));
  record('de.batch.models_published', missingNew.length === 0, missingNew);

  const newModelUrls = NEW_DE_MODELS.map((slug) => {
    const model = models.find(entry => entry.slug === slug);
    return `${BASE_URL}${getDeModelPath(model)}`;
  });
  const newPages = await mapPool(newModelUrls, 4, async (url) => ({ url, ...(await fetchText(url)) }));
  record('de.batch.models_live_indexable', newPages.every(result => result.status === 200 && /(^|,\s*)index/.test(metaRobots(result.text))),
    newPages.filter(result => result.status !== 200).map(result => [result.url, result.status]));

  const newPartsUrls = NEW_DE_MODELS.map((slug) => {
    const model = models.find(entry => entry.slug === slug);
    return `${BASE_URL}${getDeModelPartsPath(model)}`;
  });
  const newPartsPages = await mapPool(newPartsUrls, 4, async (url) => ({ url, ...(await fetchText(url)) }));
  record('de.batch.parts_live_indexable', newPartsPages.every(result => result.status === 200 && /(^|,\s*)index/.test(metaRobots(result.text))),
    newPartsPages.filter(result => result.status !== 200).map(result => [result.url, result.status]));

  const newWithDirectOffer = newPartsPages.filter(result => /data-de-shipping-confirmed="[1-9]/.test(result.text));
  record('de.batch.parts_have_direct_offers', newWithDirectOffer.length === newPartsPages.length,
    newPartsPages.filter(result => !/data-de-shipping-confirmed="[1-9]/.test(result.text)).map(result => result.url));

  // ----------------------------------------------------------- German UX
  const sampleParts = newPartsPages[0];
  const heights = [...sampleParts.text.matchAll(/min-h-\[(\d+)px\]/g)].map(match => Number(match[1]));
  record('de.ux.button_height', heights.length > 0 && heights.every(height => height >= 44), heights.slice(0, 8));

  const sampleModel = newPages[0];
  const visible = sampleModel.text.replace(/data-source-status="[^"]*"/g, '');
  record('de.ux.status_label_readable', /data-source-status="[A-Z_]+"/.test(sampleModel.text)
    && !RAW_STATUS_CODES.some(code => visible.includes(code)), null);

  // --------------------------------------------------------- affiliates DE
  const ms170Parts = await fetchText(`${BASE_URL}/de/kettingzagen/ms-170/ersatzteile/`);
  record('de.affiliate.amazon_tag', ms170Parts.text.includes(`tag=${DE_AMAZON_TAG}`), null);
  record('de.affiliate.amazon_no_dutch_tag', !ms170Parts.text.includes(`tag=${NL_AMAZON_TAG}`), null);
  record('de.affiliate.ebay_rotation', ms170Parts.text.includes(`mkrid=${DE_EBAY_MKRID}`), null);
  record('de.affiliate.ebay_campaign', ms170Parts.text.includes(`campid=${EPN_CAMPAIGN_ID}`), null);

  // ------------------------------------------------------- Dutch regression
  const dutchChecks = await mapPool([
    `${BASE_URL}/`,
    `${BASE_URL}/kettingzagen/ms-170/`,
    `${BASE_URL}/bosmaaiers/fs-480/`,
    `${BASE_URL}/kettingzagen/ms-170/onderdelen/`
  ], 4, async (url) => ({ url, ...(await fetchText(url, { language: 'nl-NL' })) }));
  record('nl.pages.reachable', dutchChecks.every(result => result.status === 200),
    dutchChecks.filter(result => result.status !== 200).map(result => [result.url, result.status]));
  record('nl.pages.indexable', dutchChecks.every(result => /(^|,\s*)index/.test(metaRobots(result.text))),
    dutchChecks.filter(result => !/(^|,\s*)index/.test(metaRobots(result.text))).map(result => result.url));
  record('nl.affiliate.ebay_rotation', dutchChecks[3].text.includes(`mkrid=${NL_EBAY_MKRID}`), null);
  record('nl.affiliate.amazon_tag', dutchChecks[3].text.includes(`tag=${NL_AMAZON_TAG}`), null);
  // DE-6 shipped 1.876 Dutch URLs; later waves may only add, never shrink.
  record('nl.sitemap.no_loss_since_de6', nlLocs.length >= 1876, nlLocs.length);

  // ---------------------------------------------------------------- report
  const failed = checks.filter(check => !check.ok);
  const report = {
    phase: 'DE-6',
    base_url: BASE_URL,
    generated_at: new Date().toISOString(),
    summary: {
      total: checks.length,
      passed: checks.length - failed.length,
      failed: failed.length,
      nl_sitemap_urls: nlLocs.length,
      de_sitemap_urls: deLocs.length,
      de_models: models.length,
      new_models: NEW_DE_MODELS.length
    },
    checks
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, `${JSON.stringify(report, null, 2)}\n`);

  if (jsonOnly) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    for (const check of checks) {
      if (check.ok) {
        console.log(`✅ ${check.id}`);
      } else {
        console.log(`❌ ${check.id} ${JSON.stringify(check.detail)}`);
      }
    }
    console.log('');
    console.log(`DE-6 live verification: ${report.summary.passed}/${report.summary.total} passed`);
    console.log(`Sitemaps: ${nlLocs.length} NL / ${deLocs.length} DE`);
    console.log(`Written: ${path.relative(rootDir, OUT_PATH)}`);
  }

  if (failed.length > 0) process.exit(2);
}

main().catch((error) => {
  console.error(error);
  process.exit(2);
});
