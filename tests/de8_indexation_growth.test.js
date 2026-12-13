/**
 * tests/de8_indexation_growth.test.js
 *
 * Phase DE-8 contract tests:
 *  - the German homepage links every published German parts page, so no parts
 *    page depends on a single inbound link,
 *  - every Dutch parts page offers a crawlable "Deutsch" link to its German twin
 *    once German indexation is approved (and none while it is not),
 *  - the German sitemap still does not publish an invented <lastmod>,
 *  - render.yaml declares the live Starter plan and a safe health check path.
 *
 * The live HTTP checks live in scripts/de8_indexation_growth.mjs.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

process.env.DE_INDEX_APPROVED = 'true';

const { getDePublishedModels, getDeIndexableModels, getDeModelPath, getDeModelPartsPath } = await import('../src/i18n/dePublication.js');
const { renderGermanHomePage } = await import('../src/components/de/GermanPages.js');
const { renderModelPartsPageHtml } = await import('../src/components/ModelPartsPageTemplate.js');
const { generateDeSitemapXml } = await import('../src/components/SitemapGenerator.js');
const { PartCatalogResolver } = await import('../src/parts/PartCatalogResolver.js');

const BASE = 'https://www.stihldecoder.nl';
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

function hrefsOf(html) {
  return [...html.matchAll(/href="([^"]+)"/g)].map(match => match[1]);
}

test('the German homepage links every published German parts page', () => {
  const html = renderGermanHomePage(database);
  const hrefs = new Set(hrefsOf(html));

  const expected = models
    .filter(model => PartCatalogResolver.hasPartsForModel(model, database))
    .map(model => getDeModelPartsPath(model))
    .filter(Boolean);

  assert.ok(expected.length > 0, 'expected published German models with a parts catalog');
  const missing = expected.filter(partsPath => !hrefs.has(partsPath));
  assert.deepEqual(missing, [], `parts pages without a homepage link: ${missing.join(', ')}`);

  const modelPaths = models.map(model => getDeModelPath(model)).filter(Boolean);
  const missingModels = modelPaths.filter(modelPath => !hrefs.has(modelPath));
  assert.deepEqual(missingModels, [], `model pages without a homepage link: ${missingModels.join(', ')}`);
});

test('every Dutch parts page links to its German twin', () => {
  const sample = ['ms-170', 'ms-261', '044', 'fs-100'];
  for (const slug of sample) {
    const model = models.find(entry => entry.slug === slug);
    assert.ok(model, `${slug}: expected a published German model`);
    const html = renderModelPartsPageHtml(model, database);
    const germanPath = getDeModelPartsPath(model);
    assert.ok(germanPath, `${slug}: expected a German parts path`);
    assert.ok(
      html.includes(`<a href="${germanPath}" hreflang="de-DE" lang="de"`),
      `${slug}: the Dutch parts page does not link to ${germanPath}`
    );
  }
});

test('a Dutch parts page shows no German link while the German gate is closed', () => {
  const model = models.find(entry => entry.slug === 'ms-170');
  const germanPath = getDeModelPartsPath(model);

  const previous = process.env.DE_INDEX_APPROVED;
  process.env.DE_INDEX_APPROVED = 'false';
  try {
    const html = renderModelPartsPageHtml(model, database);
    assert.ok(!html.includes(`href="${germanPath}" hreflang="de-DE"`), 'a closed gate must not advertise a German URL');
  } finally {
    process.env.DE_INDEX_APPROVED = previous;
  }
});

test('the German sitemap publishes no invented lastmod', async () => {
  const { getDeIndexablePartNumbers } = await import('../src/components/de/dePartIndexation.js');
  const xml = generateDeSitemapXml(BASE, database);
  assert.equal((xml.match(/<lastmod>/g) || []).length, 0, 'no German page has an authentic change date, so none may be published');
  const indexableModels = getDeIndexableModels(database);
  const indexableParts = getDeIndexablePartNumbers(database);
  const expectedCount = 3 + indexableModels.length + indexableModels.filter(m => PartCatalogResolver.hasPartsForModel(m, database)).length + indexableParts.length;
  assert.equal((xml.match(/<loc>/g) || []).length, expectedCount);
});

test('render.yaml declares the live Starter plan and a safe health check', () => {
  const yaml = fs.readFileSync(path.join(rootDir, 'render.yaml'), 'utf8');
  assert.match(yaml, /plan:\s*starter/, 'the live service runs on Starter because it has a persistent disk');
  assert.doesNotMatch(yaml, /plan:\s*free/, 'a free plan would downgrade the paid live service on a blueprint sync');
  assert.match(yaml, /healthCheckPath:\s*\/api\/version/);
});

console.log('');
console.log(`DE-8 suites: ${failures === 0 ? 'all passed' : `${failures} failed`}`);
if (failures > 0) process.exit(1);
