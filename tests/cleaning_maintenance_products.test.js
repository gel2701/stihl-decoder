import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CLEANING_MAINTENANCE_PRODUCTS, renderCleaningMaintenanceProductsHtml } from '../src/components/CleaningMaintenanceProducts.js';

const saw = { category_slug: 'kettingzagen', category: 'Kettingzaag', model_name: 'MS 260' };
const empty = () => ({ direct_offers: [], search_offers: [] });

test('Three distinct manufacturer products; only the existing canonical article enters offer resolution', () => {
  const calls = [];
  const html = renderCleaningMaintenanceProductsHtml(saw, { resolveOffers: (...args) => { calls.push(args); return empty(); } });
  assert.equal(CLEANING_MAINTENANCE_PRODUCTS.length, 3);
  assert.deepEqual(calls.map(c => [c[0], c[2].market]), [['00008819400', 'NL']]);
  assert.match(html, /data-cleaning-product="07825168607"/);
  assert.match(html, /data-cleaning-product="07825168004"/);
  assert.match(html, /data-cleaning-product="00008819400"/);
  assert.match(html, /stihl\.nl\/nl\/ap\/care-clean-kit-ms-plus-164164/);
  assert.match(html, /niet de Eco-variant/);
  assert.ok(!html.includes('rel="sponsored'));
});

test('German copy and German delivery market; no marketplace search fallback', () => {
  const calls = [];
  const html = renderCleaningMaintenanceProductsHtml(saw, {
    locale: 'de-DE', resolveOffers: (...args) => {
      calls.push(args);
      return { direct_offers: [{is_direct: true, is_verified: false, url: 'https://example.invalid/unverified-offer'}], search_offers: [{url: 'https://example.invalid/search-fallback'}] };
    }
  });
  assert.deepEqual(calls.map(c => [c[0], c[2].market]), [['00008819400', 'DE']]);
  assert.match(html, /Reinigung & Pflege der Motorsäge/);
  assert.match(html, /stihl\.de\/de\/ap\/varioclean-eco-164070\?aID=07825168004/);
  assert.match(html, /\/de\/ersatzteil\/00008819400\//);
  assert.doesNotMatch(html, /example\.invalid/);
});

test('Existing verified direct offers use shared attribution, standard disclosure and only the intended article', () => {
  const html = renderCleaningMaintenanceProductsHtml(saw, {
    modelSlug: 'ms-260',
    resolveOffers: () => ({direct_offers: [{
      provider: 'ebay', marketplace: 'ebay.nl', item_id: 'v1|123456789012|0',
      url: 'https://www.ebay.nl/itm/123456789012?campid=5339245312',
      is_direct: true, is_verified: true, brand: 'STIHL'
    }], search_offers: []})
  });
  assert.match(html, /rel="sponsored nofollow noopener"/);
  assert.match(html, /data-part-number="00008819400"/);
  assert.match(html, /campid=5339245312/);
  assert.match(html, /customid=/);
  assert.match(html, /Affiliate mededeling/);
  assert.doesNotMatch(html, /data-part-number="07825168[06]/);
});

test('No maintenance cards on pole pruners, pruning saws, brushcutters or unknown categories', () => {
  for (const model of [{category_slug:'kettingzagen',category:'Hoogsnoeier'}, {category_slug:'accu-kettingzagen',category:'Snoeizaag'}, {category_slug:'bosmaaiers',category:'Bosmaaier'}, {}]) {
    assert.equal(renderCleaningMaintenanceProductsHtml(model, {resolveOffers: () => { throw Error('unexpected lookup'); }}), '');
  }
});

test('Both model-page templates render the shared section and canonical part count remains unchanged', () => {
  for (const [file,locale] of [['src/components/ModelPageTemplate.js','nl-NL'],['src/components/de/GermanPages.js','de-DE']]) {
    const source = fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    assert.ok(source.includes(`renderCleaningMaintenanceProductsHtml(model, { locale: '${locale}', modelSlug: slug })`));
  }
  const doc = JSON.parse(fs.readFileSync(new URL('../data/parts_catalog.json', import.meta.url), 'utf8'));
  const parts = doc.parts || doc;
  assert.equal(parts.length, 18480);
  assert.ok(parts.some(p => p.part_number === '00008819400'));
  assert.ok(!parts.some(p => ['07825168607','07825168004'].includes(p.part_number)));
});
