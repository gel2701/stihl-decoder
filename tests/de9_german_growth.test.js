/**
 * tests/de9_german_growth.test.js
 *
 * Phase DE-9 contract tests:
 *  - the seven shortlisted models are published in German, resolve to a real
 *    canonical record, carry a documented parts catalog and already have
 *    German direct offers,
 *  - the German sitemap advertises their model and parts URLs, and the Dutch
 *    sitemap still advertises no German URL,
 *  - hreflang stays reciprocal between the new German pages and their Dutch
 *    twins,
 *  - a German page names its own machine category (HT 70 is a Hochentaster),
 *  - the owner-reported Search Console session of 10 December 2026 is recorded
 *    as a dated, labelled source and never as an API measurement,
 *  - the German affiliate coverage of the earlier waves is still there.
 *
 * The live HTTP checks live in scripts/de9_german_growth.mjs.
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
  getDeModelCategoryLabel
} = await import('../src/i18n/dePublication.js');
const { renderGermanHomePage, renderGermanModelPage, renderGermanModelPartsPage } = await import('../src/components/de/GermanPages.js');
const { renderModelPageHtml } = await import('../src/components/ModelPageTemplate.js');
const { renderModelPartsPageHtml } = await import('../src/components/ModelPartsPageTemplate.js');
const { auditOffersByMarket } = await import('../src/affiliate/MarketContext.js');
const { generateDeSitemapXml, generateNlSitemapXml } = await import('../src/components/SitemapGenerator.js');
const { PartCatalogResolver } = await import('../src/parts/PartCatalogResolver.js');
const { loadGermanDirectOfferIndex } = await import('../scripts/de6_catalog_inventory.mjs');
const { getLatestOwnerGscReport, countOwnerReportedIndexed, OWNER_GSC_REPORTS } = await import('../src/seo/OwnerGscReports.js');

const BASE = 'https://www.stihldecoder.nl';
const DE9_MODELS = ['fs-300', 'ht-70', 'ht-101', 'fs-250', 'ht-75', 'km-100', '064'];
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

function headBlock(html) {
  return (String(html).match(/<head>([\s\S]*?)<\/head>/) || [])[1] || '';
}

function alternatesOf(html) {
  return [...headBlock(html).matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)]
    .map(match => ({ hreflang: match[1], href: match[2] }));
}

function locs(xml) {
  return [...String(xml).matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
}

test('the DE-9 batch is published in German with a documented parts catalog', () => {
  assert.ok(DE_PILOT_MODELS.length >= 43, 'the historical DE-9 batch remains registered');
  assert.equal(models.length, database.models.length, 'every canonical model is published in German');

  for (const slug of DE9_MODELS) {
    const model = models.find(entry => entry.slug === slug);
    assert.ok(model, `${slug}: expected in the published German catalog`);
    assert.ok(getDeModelPath(model), `${slug}: German model path expected`);
    assert.ok(getDeModelPartsPath(model), `${slug}: German parts path expected`);
    assert.notEqual(model.data_status, 'EVIDENCE_STORE_LINKED', `${slug}: a linked record may not enter a new batch`);
    assert.ok(PartCatalogResolver.hasPartsForModel(model, database), `${slug}: documented parts catalog expected`);
  }
});

test('every DE-9 model already has German direct offers for a large share of its parts', () => {
  const { amazon, ebay } = loadGermanDirectOfferIndex();
  for (const slug of DE9_MODELS) {
    const model = models.find(entry => entry.slug === slug);
    const sections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
    const partNumbers = new Set();
    for (const section of sections) {
      for (const part of (section.parts || [])) {
        const partNumber = String(part?.part_number || '').replace(/[^0-9]/g, '');
        if (partNumber) partNumbers.add(partNumber);
      }
    }
    const buyable = [...partNumbers].filter(part => amazon.has(part) || ebay.has(part)).length;
    assert.ok(buyable >= 100, `${slug}: expected at least 100 parts with a German direct offer, found ${buyable}`);
  }
});

test('the German sitemap advertises the DE-9 URLs and the Dutch sitemap keeps them out', async () => {
  const { getDeIndexablePartNumbers } = await import('../src/components/de/dePartIndexation.js');
  const deLocs = locs(generateDeSitemapXml(BASE, database));
  const indexableModels = getDeIndexableModels(database);
  const indexableParts = getDeIndexablePartNumbers(database);
  const expectedCount = 3 + indexableModels.length + indexableModels.filter(m => PartCatalogResolver.hasPartsForModel(m, database)).length + indexableParts.length;
  assert.equal(deLocs.length, expectedCount);

  for (const slug of DE9_MODELS) {
    const model = models.find(entry => entry.slug === slug);
    assert.ok(deLocs.includes(`${BASE}${getDeModelPath(model)}`), `${slug}: model URL missing from the German sitemap`);
    assert.ok(deLocs.includes(`${BASE}${getDeModelPartsPath(model)}`), `${slug}: parts URL missing from the German sitemap`);
  }

  const nlLocs = locs(generateNlSitemapXml(BASE, database));
  assert.deepEqual(nlLocs.filter(url => url.startsWith(`${BASE}/de/`)), [], 'the Dutch sitemap must never advertise a German URL');
  assert.ok(nlLocs.length >= 4333, `the Dutch sitemap may not shrink: ${nlLocs.length}`);
});

test('hreflang is reciprocal for every DE-9 page', () => {
  for (const slug of DE9_MODELS) {
    const model = models.find(entry => entry.slug === slug);
    const deModelUrl = `${BASE}${getDeModelPath(model)}`;
    const dePartsUrl = `${BASE}${getDeModelPartsPath(model)}`;
    const nlModelUrl = `${BASE}/${model.category_slug}/${model.slug}/`;
    const nlPartsUrl = `${BASE}/${model.category_slug}/${model.slug}/onderdelen/`;

    const modelAlternates = Object.fromEntries(alternatesOf(renderGermanModelPage(model, database)).map(link => [link.hreflang, link.href]));
    assert.equal(modelAlternates['de-DE'], deModelUrl, `${slug}: German model page must reference itself`);
    assert.equal(modelAlternates['nl-NL'], nlModelUrl, `${slug}: German model page must reference the Dutch twin`);
    assert.equal(modelAlternates['x-default'], nlModelUrl, `${slug}: x-default must be the Dutch default`);

    const partsAlternates = Object.fromEntries(alternatesOf(renderGermanModelPartsPage(model, database)).map(link => [link.hreflang, link.href]));
    assert.equal(partsAlternates['de-DE'], dePartsUrl, `${slug}: German parts page must reference itself`);
    assert.equal(partsAlternates['nl-NL'], nlPartsUrl, `${slug}: German parts page must reference the Dutch parts twin`);

    const nlModelAlternates = Object.fromEntries(alternatesOf(renderModelPageHtml(model, database, BASE)).map(link => [link.hreflang, link.href]));
    assert.equal(nlModelAlternates['de-DE'], deModelUrl, `${slug}: the Dutch model page must point back to the German page`);

    const nlPartsAlternates = Object.fromEntries(alternatesOf(renderModelPartsPageHtml(model, database, BASE)).map(link => [link.hreflang, link.href]));
    assert.equal(nlPartsAlternates['de-DE'], dePartsUrl, `${slug}: the Dutch parts page must point back to the German parts page`);
  }
});

test('the German homepage links every DE-9 model and parts page', () => {
  const hrefs = new Set([...renderGermanHomePage(database).matchAll(/href="([^"]+)"/g)].map(match => match[1]));
  for (const slug of DE9_MODELS) {
    const model = models.find(entry => entry.slug === slug);
    assert.ok(hrefs.has(getDeModelPath(model)), `${slug}: model page missing from the German homepage`);
    assert.ok(hrefs.has(getDeModelPartsPath(model)), `${slug}: parts page missing from the German homepage`);
  }
});

test('a German page names its own machine category, not the shared route category', () => {
  const expectations = {
    'ht-70': 'Hochentaster',
    'ht-101': 'Hochentaster',
    'ht-75': 'Hochentaster',
    'km-100': 'KombiMotor',
    'fs-300': 'Motorsensen',
    'fs-250': 'Motorsensen',
    '064': 'Motorsägen'
  };
  for (const [slug, label] of Object.entries(expectations)) {
    const model = models.find(entry => entry.slug === slug);
    assert.equal(getDeModelCategoryLabel(model), label, `${slug}: wrong German category label`);
    const html = renderGermanModelPage(model, database);
    assert.ok(html.includes(label), `${slug}: the page does not show ${label}`);
  }
  // The chainsaw pages keep their existing wording.
  const ms170 = models.find(entry => entry.slug === 'ms-170');
  assert.equal(getDeModelCategoryLabel(ms170), 'Motorsägen');
});

test('the owner-reported Search Console session of 10 December 2026 is recorded as a dated source', () => {
  const latest = getLatestOwnerGscReport();
  assert.ok(latest, 'expected an owner report');
  assert.equal(latest.collected_on, '2026-12-10');
  assert.equal(latest.provenance, 'GSC_OWNER_REPORT');
  assert.equal(countOwnerReportedIndexed(latest), 2, 'two URLs were reported as indexed');

  const indexed = latest.url_states.filter(state => state.google_status === 'INDEXED').map(state => state.path);
  assert.deepEqual(indexed.sort(), ['/de/', '/de/kettingzagen/ms-261/ersatzteile/'].sort());
  for (const state of latest.url_states) {
    assert.equal(state.mobile_crawl, 'SUCCESSFUL', `${state.path}: mobile crawl must be recorded as reported`);
    assert.equal(state.canonical, 'CORRECT_SELF_REFERENCING', `${state.path}: canonical choice must be recorded as reported`);
  }
  assert.equal(latest.sitemap.errors, 0);
  assert.equal(latest.sitemap.warnings, 0);
  assert.equal(latest.sitemap.read_by_google, true);
  assert.equal(latest.sitemap_index.read_by_google, true);

  // A reported session may never carry a metric nobody measured.
  for (const report of OWNER_GSC_REPORTS) {
    for (const state of report.url_states) {
      assert.equal(state.impressions, undefined, 'no impression count may be invented');
      assert.equal(state.clicks, undefined, 'no click count may be invented');
      assert.equal(state.position, undefined, 'no average position may be invented');
    }
  }
});

test('the German affiliate coverage of the earlier waves is still in place', () => {
  const amazon = JSON.parse(fs.readFileSync(path.join(rootDir, 'data/affiliate/verified_amazon_registry.json'), 'utf8'));
  const ebay = JSON.parse(fs.readFileSync(path.join(rootDir, 'data/affiliate/ebay_offers.json'), 'utf8'));

  const amazonDeActive = (amazon.offers || []).filter(offer => (
    offer.status === 'ACTIVE' && String(offer.marketplace || '').toLowerCase() === 'amazon.de'
  ));
  assert.ok(amazonDeActive.length >= 1829, `Amazon.de ACTIVE offers may not shrink: ${amazonDeActive.length}`);

  const ebayDe = (ebay.offers || []).filter(offer => String(offer.marketplace || '').toUpperCase() === 'EBAY_DE');
  const ebayDeConfirmed = ebayDe.filter(offer => offer.ships_to_de === true);
  assert.ok(ebayDeConfirmed.length >= 2031, `eBay.de offers with German delivery may not shrink: ${ebayDeConfirmed.length}`);
  assert.deepEqual(
    ebayDe.filter(offer => offer.status === 'ACTIVE' && offer.decision !== 'ACCEPT').map(offer => offer.item_id),
    [],
    'an ACTIVE German offer must keep its ACCEPT decision'
  );

  // The Dutch market total is the same figure the DE-3 launch audit uses: every
  // ACTIVE offer whose own Dutch delivery fact is confirmed, Amazon.nl included.
  const audit = auditOffersByMarket([
    ...(amazon.offers || []).filter(offer => offer.status === 'ACTIVE'),
    ...(ebay.offers || []).filter(offer => offer.is_direct !== false)
  ]);
  assert.ok(audit.NL.confirmed >= 11328, `Dutch coverage may not shrink: ${audit.NL.confirmed}`);
  assert.ok(audit.DE.confirmed >= 2031, `German coverage may not shrink: ${audit.DE.confirmed}`);
});

test('render.yaml still declares the Starter plan and the health check path', () => {
  const yaml = fs.readFileSync(path.join(rootDir, 'render.yaml'), 'utf8');
  assert.match(yaml, /plan:\s*starter/);
  assert.match(yaml, /healthCheckPath:\s*\/api\/version/);
});

console.log('');
console.log(`DE-9 suites: ${failures === 0 ? 'all passed' : `${failures} failed`}`);
if (failures > 0) process.exit(1);
