/**
 * tests/de6_international_seo.test.js
 *
 * Phase DE-6 contract tests for the international SEO architecture:
 *  - `/sitemap.xml` is a sitemap index, `/sitemap-nl.xml` holds only Dutch URLs
 *    and `/de/sitemap.xml` only German URLs, all absolute and duplicate-free,
 *  - every published German model page is self-canonical, has exactly one H1,
 *    valid structured data and reciprocally paired hreflang with its Dutch twin
 *    (and no hreflang at all when that twin does not exist),
 *  - every German title and description is unique,
 *  - the DE-6 catalog batch really carries parts with confirmed German direct
 *    offers, so the added pages have commercial value,
 *  - German pages show a readable source label instead of an internal status
 *    code, which stays available on the element for audits,
 *  - mobile buy buttons meet the 44 px touch target.
 *
 * The live HTTP checks live in scripts/de6_production_verification.mjs; this
 * file keeps CI fast and free of a listening socket.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

process.env.DE_INDEX_APPROVED = 'true';

const {
  DE_PILOT_MODELS,
  getDePublishedModels,
  getDeIndexableModels,
  getDeModelPath,
  getDeModelPartsPath,
  getDePartPath,
  getDeEvidenceStatusLabel
} = await import('../src/i18n/dePublication.js');
const { getDeIndexablePartNumbers } = await import('../src/components/de/dePartIndexation.js');
const { getAllRepairAuthorityEntries } = await import('../src/repair/RepairAuthorityCatalog.js');
const { renderGermanModelPage, renderGermanModelPartsPage, renderGermanPartPage } = await import('../src/components/de/GermanPages.js');
const { renderModelPageHtml } = await import('../src/components/ModelPageTemplate.js');
const { renderModelPartsPageHtml } = await import('../src/components/ModelPartsPageTemplate.js');
const {
  generateSitemapXml,
  generateSitemapIndexXml,
  generateNlSitemapXml,
  generateDeSitemapXml,
  generateRobotsTxt
} = await import('../src/components/SitemapGenerator.js');
const { PartCatalogResolver } = await import('../src/parts/PartCatalogResolver.js');
const { loadGermanDirectOfferIndex } = await import('../scripts/de6_catalog_inventory.mjs');

const BASE = 'https://www.stihldecoder.nl';
const NEW_DE_MODELS = ['066', 'ms-341', 'ms-650', 'ms-210', 'ms-441', '024', 'fs-85', 'fs-87', 'fs-450', 'fs-480', 'hs-85', 'hl-100'];

const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
const models = getDePublishedModels(database);

let failures = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`✅ ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`❌ ${name}`);
    console.error(`   ${error.message}`);
  }
}

function locs(xml) {
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
}

function countMatches(value, pattern) {
  return (value.match(pattern) || []).length;
}

function alternateLinks(html) {
  return [...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)]
    .map(match => ({ hreflang: match[1], href: match[2] }));
}

function canonicalOf(html) {
  return (html.match(/<link rel="canonical" href="([^"]+)"/) || [])[1] || null;
}

function headBlock(html) {
  return (html.match(/<head>([\s\S]*?)<\/head>/) || [])[1] || '';
}

function jsonLdOf(html) {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(match => match[1]);
  return blocks.map(block => JSON.parse(block));
}

// ------------------------------------------------------------------ sitemaps

test('the sitemap index points at exactly the Dutch and German sitemaps', () => {
  const index = generateSitemapIndexXml(BASE, database);
  assert.match(index, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(index, /<sitemapindex xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.equal(countMatches(index, /<urlset/g), 0, 'an index must not contain a urlset');
  assert.deepEqual(locs(index), [`${BASE}/sitemap-nl.xml`, `${BASE}/de/sitemap.xml`]);
});

test('the Dutch sitemap holds only Dutch indexable URLs and keeps the Dutch surface unchanged', () => {
  const nl = generateNlSitemapXml(BASE, database);
  const urls = locs(nl);
  assert.match(nl, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.equal(countMatches(nl, /<url>/g), urls.length);
  assert.equal(countMatches(nl, /<\/url>/g), urls.length);
  assert.equal(new Set(urls).size, urls.length, 'the Dutch sitemap contains duplicate URLs');
  assert.ok(urls.every(url => url.startsWith(`${BASE}/`)), 'every URL must be absolute on the primary origin');
  assert.equal(urls.filter(url => url.includes('/de/')).length, 0, 'the Dutch sitemap may not contain German URLs');
  // 1,868 Dutch URLs were delivered before DE-6; DE-7 adds four live Dutch model pages + parts pages,
  // and Wave 7 adds indexable part pages while preserving every Dutch surface URL.
  assert.ok(urls.length >= 1876, `Expected at least 1,876 Dutch URLs, got ${urls.length}`);
  for (const slug of ['044', '046', 'ms-440', 'ms-461']) {
    assert.ok(urls.includes(`${BASE}/kettingzagen/${slug}/`), `${slug}: Dutch model page missing from the sitemap`);
    assert.ok(urls.includes(`${BASE}/kettingzagen/${slug}/onderdelen/`), `${slug}: Dutch parts page missing from the sitemap`);
  }
});

test('the German sitemap holds only German indexable URLs and covers every indexable German page', () => {
  const de = generateDeSitemapXml(BASE, database);
  const urls = locs(de);
  assert.equal(countMatches(de, /<url>/g), urls.length);
  assert.equal(new Set(urls).size, urls.length, 'the German sitemap contains duplicate URLs');
  assert.ok(urls.every(url => url.startsWith(`${BASE}/de/`)), 'the German sitemap may not contain Dutch URLs');
  assert.deepEqual(urls.slice(0, 4), [`${BASE}/de/`, `${BASE}/de/stoerungen/`, `${BASE}/de/impressum/`, `${BASE}/de/datenschutz/`]);

  const indexableModels = getDeIndexableModels(database);
  const indexableParts = getDeIndexablePartNumbers(database);
  const expected = [`${BASE}/de/`, `${BASE}/de/stoerungen/`, `${BASE}/de/impressum/`, `${BASE}/de/datenschutz/`, `${BASE}/de/ratgeber/stihl-motorsaege-springt-nicht-an/`];
  for (const model of indexableModels) {
    expected.push(`${BASE}${getDeModelPath(model)}`);
    if (PartCatalogResolver.hasPartsForModel(model, database)) {
      expected.push(`${BASE}${getDeModelPartsPath(model)}`);
    }
  }
  for (const partNumber of indexableParts) {
    expected.push(`${BASE}${getDePartPath(partNumber)}`);
  }
  for (const entry of getAllRepairAuthorityEntries()) {
    expected.push(`${BASE}${entry.dePath}`);
  }
  assert.ok(indexableParts.length >= 1500, `Expected qualified German individual part URLs in sitemap, got ${indexableParts.length}`);
  assert.deepEqual(urls.slice().sort(), expected.slice().sort());
  assert.equal(urls.length, expected.length);
});

test('every German sitemap URL answers with an indexable, self-canonical page', () => {
  for (const model of getDeIndexableModels(database)) {
    const modelUrl = `${BASE}${getDeModelPath(model)}`;
    const modelHtml = renderGermanModelPage(model, database);
    assert.equal(canonicalOf(modelHtml), modelUrl, `${model.slug}: canonical must be self-referencing`);
    assert.match(headBlock(modelHtml), /<meta name="robots" content="index, follow">/);

    if (PartCatalogResolver.hasPartsForModel(model, database)) {
      const partsUrl = `${BASE}${getDeModelPartsPath(model)}`;
      const partsHtml = renderGermanModelPartsPage(model, database);
      assert.equal(canonicalOf(partsHtml), partsUrl, `${model.slug}: parts canonical must be self-referencing`);
      assert.match(headBlock(partsHtml), /<meta name="robots" content="index, follow">/);
    }
  }
  for (const partNumber of getDeIndexablePartNumbers(database).slice(0, 15)) {
    const partUrl = `${BASE}${getDePartPath(partNumber)}`;
    const partHtml = renderGermanPartPage(partNumber, database);
    assert.equal(canonicalOf(partHtml), partUrl, `${partNumber}: part canonical must be self-referencing`);
    assert.match(headBlock(partHtml), /<meta name="robots" content="index, follow">/);
  }
});

test('the combined sitemap equals the two language sitemaps and stays duplicate-free', () => {
  const all = locs(generateSitemapXml(BASE, database));
  const nl = locs(generateNlSitemapXml(BASE, database));
  const de = locs(generateDeSitemapXml(BASE, database));
  assert.equal(all.length, nl.length + de.length);
  assert.equal(new Set(all).size, all.length);
});

test('a closed German indexation gate empties the German sitemap and the index reference', () => {
  process.env.DE_INDEX_APPROVED = 'false';
  try {
    const de = generateDeSitemapXml(BASE, database);
    assert.equal(countMatches(de, /<url>/g), 0);
    assert.match(de, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
    assert.deepEqual(locs(generateSitemapIndexXml(BASE, database)), [`${BASE}/sitemap-nl.xml`]);
    assert.doesNotMatch(generateRobotsTxt(BASE), /de\/sitemap\.xml/);
  } finally {
    process.env.DE_INDEX_APPROVED = 'true';
  }
});

test('robots.txt advertises the sitemap index and the German sitemap', () => {
  const robots = generateRobotsTxt(BASE);
  assert.match(robots, /^Sitemap: https:\/\/www\.stihldecoder\.nl\/sitemap\.xml$/m);
  assert.match(robots, /^Sitemap: https:\/\/www\.stihldecoder\.nl\/de\/sitemap\.xml$/m);
});

// -------------------------------------------------------------- hreflang/SEO

test('the published German catalog resolves every entry to a real model record', () => {
  assert.ok(DE_PILOT_MODELS.length >= 70);
  assert.equal(models.length, database.models.length, 'every canonical database model must publish on German');
  for (const model of models) {
    assert.ok(getDeModelPath(model), `${model.slug}: German model path expected`);
    assert.ok(getDeModelPartsPath(model), `${model.slug}: German parts path expected`);
  }
});

test('German hreflang is reciprocal with the Dutch twin on every indexable model', () => {
  for (const model of getDeIndexableModels(database)) {
    const deUrl = `${BASE}${getDeModelPath(model)}`;
    const html = renderGermanModelPage(model, database);
    const byLang = Object.fromEntries(alternateLinks(headBlock(html)).map(link => [link.hreflang, link.href]));

    assert.equal(byLang['de-DE'], deUrl, `${model.slug}: de-DE hreflang must reference itself`);
    assert.equal(byLang['nl-NL'], `${BASE}/${model.category_slug}/${model.slug}/`, `${model.slug}: nl-NL hreflang must reference the Dutch twin`);
    assert.equal(byLang['x-default'], `${BASE}/${model.category_slug}/${model.slug}/`, `${model.slug}: x-default must reference the Dutch default`);

    const nlHtml = renderModelPageHtml(model, database, BASE);
    const nlAlternates = Object.fromEntries(alternateLinks(headBlock(nlHtml)).map(link => [link.hreflang, link.href]));
    assert.equal(nlAlternates['de-DE'], deUrl, `${model.slug}: the Dutch twin must point back to the German page`);
    assert.equal(nlAlternates['nl-NL'], `${BASE}/${model.category_slug}/${model.slug}/`);
    assert.equal(nlAlternates['x-default'], `${BASE}/${model.category_slug}/${model.slug}/`);
  }
});

test('German parts pages declare their own German URL as the de-DE alternate', () => {
  for (const model of getDeIndexableModels(database)) {
    if (!PartCatalogResolver.hasPartsForModel(model, database)) continue;
    const partsUrl = `${BASE}/de/${model.category_slug}/${model.slug}/ersatzteile/`;
    const html = renderGermanModelPartsPage(model, database);
    const byLang = Object.fromEntries(alternateLinks(headBlock(html)).map(link => [link.hreflang, link.href]));
    assert.equal(byLang['de-DE'], partsUrl, `${model.slug}: de-DE alternate must be the German parts URL`);
    assert.equal(byLang['nl-NL'], `${BASE}/${model.category_slug}/${model.slug}/onderdelen/`);
    assert.equal(byLang['x-default'], `${BASE}/${model.category_slug}/${model.slug}/onderdelen/`);

    // The Dutch parts page must point back at the German "/ersatzteile/" page.
    const nlHtml = renderModelPartsPageHtml(model, database, BASE);
    const nlAlternates = Object.fromEntries(alternateLinks(headBlock(nlHtml)).map(link => [link.hreflang, link.href]));
    assert.equal(nlAlternates['de-DE'], partsUrl, `${model.slug}: the Dutch parts page must point back to the German parts URL`);
  }
});

test('every German model page has one H1, unique metadata and valid structured data', () => {
  const titles = new Set();
  const descriptions = new Set();
  const h1s = new Set();

  for (const model of models) {
    const html = renderGermanModelPage(model, database);
    const title = (html.match(/<title>([^<]*)<\/title>/) || [])[1];
    const description = (html.match(/<meta name="description" content="([^"]*)"/) || [])[1];
    const h1 = (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1];

    assert.equal(countMatches(html, /<h1[\s>]/g), 1, `${model.slug}: exactly one H1 expected`);
    assert.ok(h1 && h1.includes(model.model_name), `${model.slug}: the H1 must name the model`);
    assert.ok(!h1s.has(h1), `${model.slug}: duplicate H1`);
    h1s.add(h1);

    assert.ok(title && title.length > 10, `${model.slug}: title missing`);
    assert.ok(description && description.length > 40, `${model.slug}: description missing`);
    assert.ok(!titles.has(title), `${model.slug}: duplicate title`);
    assert.ok(!descriptions.has(description), `${model.slug}: duplicate description`);
    titles.add(title);
    descriptions.add(description);

    const graph = jsonLdOf(html).flatMap(data => data['@graph'] || []);
    const webpage = graph.find(node => node['@type'] === 'WebPage');
    assert.ok(webpage, `${model.slug}: WebPage structured data expected`);
    assert.equal(webpage.inLanguage, 'de-DE');
    assert.equal(webpage.url, `${BASE}${getDeModelPath(model)}`);
    assert.ok(graph.some(node => node['@type'] === 'BreadcrumbList'), `${model.slug}: BreadcrumbList expected`);

    const breadcrumbs = graph.find(node => node['@type'] === 'BreadcrumbList');
    for (const item of breadcrumbs.itemListElement) {
      assert.ok(item.item && item.item.startsWith(`${BASE}/de/`), `${model.slug}: breadcrumb outside /de/: ${item.item}`);
    }
  }
});

test('every German model page links to its parts page and to related models', () => {
  for (const model of models) {
    const html = renderGermanModelPage(model, database);
    assert.ok(html.includes(`href="${getDeModelPartsPath(model)}"`), `${model.slug}: parts link missing`);
    const related = new Set([...html.matchAll(/href="(\/de\/[^"]+\/)"/g)]
      .map(match => match[1])
      .filter(href => href !== getDeModelPath(model) && href !== getDeModelPartsPath(model) && !href.startsWith('/de/impressum') && !href.startsWith('/de/datenschutz') && href !== '/de/' && href !== '/de/modelle/' && href !== '/de/seriennummer/' && href !== '/de/rechtliches/'));
    assert.ok(related.size >= 2, `${model.slug}: expected internal links to related models, found ${related.size}`);

    const partsHtml = renderGermanModelPartsPage(model, database);
    assert.ok(partsHtml.includes(`href="${getDeModelPath(model)}"`), `${model.slug}: parts page must link back to the model`);
  }
});

// ------------------------------------------------------------- catalog batch

test('the DE-6 batch adds twelve models with parts and confirmed German direct offers', () => {
  const publishedSlugs = new Set(models.map(model => model.slug));
  const { amazon, ebay } = loadGermanDirectOfferIndex();

  for (const slug of NEW_DE_MODELS) {
    assert.ok(publishedSlugs.has(slug), `${slug}: expected in the published German catalog`);
    const model = models.find(entry => entry.slug === slug);
    assert.ok(model.data_status !== 'EVIDENCE_STORE_LINKED', `${slug}: a German-only record may not be added as a new batch model`);
    assert.ok(!['ms-460', 'fs-100-rx', 'fs-55-r'].includes(slug), 'near-duplicate model variants are not part of the batch');

    const sections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
    const partNumbers = new Set();
    for (const section of sections) {
      for (const part of (section.parts || [])) {
        const partNumber = String(part?.part_number || '').replace(/[^0-9]/g, '');
        if (partNumber) partNumbers.add(partNumber);
      }
    }
    assert.ok(partNumbers.size >= 100, `${slug}: expected a documented parts catalog, found ${partNumbers.size}`);

    const buyable = [...partNumbers].filter(partNumber => amazon.has(partNumber) || ebay.has(partNumber));
    assert.ok(buyable.length >= 50, `${slug}: expected German direct offers for at least 50 parts, found ${buyable.length}`);
  }
});

test('the German catalog does not add two pages for the same machine', () => {
  const names = models.map(model => String(model.model_name || '').trim().toLowerCase());
  assert.equal(new Set(names).size, names.length, 'duplicate German model names');
  const slugs = models.map(model => model.slug);
  assert.equal(new Set(slugs).size, slugs.length, 'duplicate German model slugs');
});

// ------------------------------------------------------------------- UX/status

test('German model pages show a German source label and keep the technical status on the element', () => {
  const withPrimarySource = models.find(model => model.data_status === 'PRIMARY_SOURCE_LINKED');
  assert.ok(withPrimarySource, 'expected at least one PRIMARY_SOURCE_LINKED model in the German catalog');

  const html = renderGermanModelPage(withPrimarySource, database);
  assert.match(html, /data-source-status="PRIMARY_SOURCE_LINKED"/);
  const visible = html.replace(/data-source-status="[^"]*"/g, '');
  assert.doesNotMatch(visible, /PRIMARY_SOURCE_LINKED|IMPORTED_EVIDENCED_MODEL|CATALOG_IDENTITY_ONLY|SERIES_SOURCE_LINKED/);
  assert.equal(getDeEvidenceStatusLabel('PRIMARY_SOURCE_LINKED'), 'Primärquelle verlinkt');
  assert.equal(getDeEvidenceStatusLabel('SOMETHING_NEW'), 'SOMETHING_NEW', 'unknown codes are never invented');
});

test('mobile buy buttons on German parts pages meet the 44 px touch target', () => {
  for (const slug of ['ms-170', 'ms-261', 'fs-480']) {
    const model = models.find(entry => entry.slug === slug);
    const html = renderGermanModelPartsPage(model, database);
    const heights = [...html.matchAll(/min-h-\[(\d+)px\]/g)].map(match => Number(match[1]));
    assert.ok(heights.length > 0, `${slug}: expected rendered buy buttons`);
    assert.ok(heights.every(height => height >= 44), `${slug}: button below 44 px (${heights.join(', ')})`);
  }
});

test('German parts pages never render an internal status code as visible copy', () => {
  for (const slug of ['ms-170', '066', 'fs-450']) {
    const model = models.find(entry => entry.slug === slug);
    const html = renderGermanModelPartsPage(model, database);
    assert.doesNotMatch(html, /PRIMARY_SOURCE_LINKED|IMPORTED_EVIDENCED_MODEL|CATALOG_IDENTITY_ONLY|NEEDS_EVIDENCE</);
  }
});

console.log('');
console.log(`DE-6 suites: ${failures === 0 ? 'all passed' : `${failures} failed`}`);
if (failures > 0) process.exit(1);
