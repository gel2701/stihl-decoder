/**
 * tests/ux2_bol_placements.test.js
 *
 * UX-2B — public placement of the ACTIVE Bol.com offers from the Bol-acquisition
 * handoff (output/bol/ux2_bol_handoff.json):
 *  - 3 non-canonical part offers get a visible buy route without changing indexation
 *  - 2 model-level offers without an OEM part number get a model-page placement
 * Matching rules, affiliate provider isolation and SEO indexation stay unchanged.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

process.env.AFFILIATE_ENABLED = 'true';
process.env.AMAZON_AFFILIATE_ENABLED = 'true';
process.env.EBAY_ENABLED = 'false';
process.env.EBAY_AFFILIATE_ENABLED = 'false';

const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
database.public_evidence = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'public_evidence_facts.json'), 'utf8'));
const handoff = JSON.parse(fs.readFileSync(path.join(rootDir, 'output', 'bol', 'ux2_bol_handoff.json'), 'utf8'));

const { renderPartDetailPageHtml } = await import('../src/components/PartDetailPageTemplate.js');
const { renderPartsDiscoveryPageHtml } = await import('../src/components/PartsDiscoveryPageTemplate.js');
const { renderModelPageHtml } = await import('../src/components/ModelPageTemplate.js');
const { isPartIndexable } = await import('../src/seo/PartIndexationRegistry.js');
const { getPartAffiliateOffers } = await import('../src/search/IntelligentPartsSearchEngine.js');
const { defaultBolAffiliateProvider } = await import('../src/affiliate/BolAffiliateProvider.js');

const BASE = 'https://www.stihldecoder.nl';
const partPlacements = [
  { partNumber: '11271201610', bolProductId: '9300000394737782' },
  { partNumber: '42410074101', bolProductId: '9300000447434588' },
  { partNumber: '42411404400', bolProductId: '9300000250412784' }
];
const modelPlacements = [
  { bolProductId: '9300000132806446', productType: 'Luchtfilter', models: ['BR 500', 'BR 550', 'BR 600'] },
  { bolProductId: '9300000250181394', productType: 'Zaagketting', models: ['MS 210', 'MS 211', 'MS 230', 'MS 231', 'MS 250', 'MS 251'] }
];

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`✅ ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`❌ ${name}`);
    console.error(`   ${error.stack || error.message}`);
  }
}

function sectionFor(html, marker, closeTag = '</section>') {
  const start = html.indexOf(marker);
  if (start < 0) return '';
  const end = html.indexOf(closeTag, start);
  return end > start ? html.slice(start, end) : html.slice(start);
}

test('UX-2B.1 three non-canonical part pages expose the ACTIVE Bol offer with uniform CTA and stay noindex', () => {
  for (const { partNumber, bolProductId } of partPlacements) {
    const multi = getPartAffiliateOffers(partNumber, '', { market: 'NL' });
    const bol = (multi?.direct_offers || []).find((offer) => offer.provider === 'bol');
    assert.ok(bol, `${partNumber} must resolve its ACTIVE Bol offer through the central engine`);
    assert.equal(bol.bol_product_id, bolProductId);
    assert.equal(isPartIndexable(partNumber), false, `${partNumber} must not be added to the indexable set`);

    const html = renderPartDetailPageHtml(partNumber, database, BASE);
    assert.ok(html.includes('data-noncanonical-active-offers="true"'), `${partNumber} needs the active offer section`);
    assert.ok(html.includes('Koop bij Bol'), `${partNumber} needs the uniform Bol CTA`);
    assert.ok(html.includes('data-provider="bol"'));
    assert.ok(html.includes(`data-noncanonical-offer="${bolProductId}"`));
    assert.ok(html.includes('partner.bol.com/click/click'));
    assert.ok(html.includes('s=1573864'));
    assert.ok(html.includes('f=TXL'));
    assert.ok(html.includes(bolProductId));
    assert.ok(html.includes('rel="sponsored nofollow noopener"'));
    assert.ok(html.includes('handleAffiliateClick'));
    assert.ok(html.includes('noindex, follow'), 'non-canonical route must remain noindex, follow');
    assert.ok(html.includes('Koop bij Bol'), 'uniform compact Bol CTA must be present');
    assert.ok(!html.includes('Op voorraad'), 'must not claim stock');
    assert.ok(!html.includes('€'), 'must not fabricate a price');
  }
});

test('UX-2B.2 searching a non-canonical part number shows the active offer route and detail link', () => {
  for (const { partNumber, bolProductId } of partPlacements) {
    const html = renderPartsDiscoveryPageHtml(partNumber, database, BASE);
    assert.ok(html.includes('data-search-noncanonical-offers="1"'), `${partNumber} search result needs the offer card`);
    assert.ok(html.includes(`data-search-noncanonical-offer="${bolProductId}"`));
    assert.ok(html.includes('Koop bij Bol'));
    assert.ok(html.includes(`href="/onderdeelnummer/${partNumber}/"`));
    assert.ok(html.includes('partner.bol.com/click/click'));
    assert.ok(html.includes('s=1573864'));
  }
  const formatted = renderPartsDiscoveryPageHtml('1127 120 1610', database, BASE);
  assert.ok(formatted.includes('data-search-noncanonical-offers="1"'));
  assert.ok(formatted.includes('data-search-noncanonical-offer="9300000394737782"'));
});

function assertModelSection(html, modelName) {
  const expected = defaultBolAffiliateProvider.getActiveOffersForModel(modelName, { market: 'NL' })
    .filter(o => !o.part_number && o.match_basis === 'EXPLICIT_MODEL_COMPATIBILITY');
  const section = sectionFor(html, 'data-nl-model-bol-offers=');
  if (!expected.length) {
    assert.equal(section, '', modelName);
    return section;
  }
  assert.ok(section.startsWith(`data-nl-model-bol-offers="${expected.length}"`), modelName);
  const rendered = [...section.matchAll(/data-nl-model-bol-offer="(\d+)"/g)].map(m => m[1]);
  assert.deepEqual(rendered.sort(), expected.map(o => o.bol_product_id).sort(), modelName);
  for (const offer of expected) {
    assert.ok(offer.mentioned_models.includes(modelName), `unrelated product on ${modelName}`);
    const item = sectionFor(section, `data-nl-model-bol-offer="${offer.bol_product_id}"`, '</li>');
    assert.ok(item.includes('data-model-offer-oem-linked="false"'));
    assert.ok(item.includes(`data-model-offer-type="${offer.product_type}"`));
    assert.ok(item.includes('Koop bij Bol') && item.includes('s=1573864') && item.includes('f=TXL'));
    assert.ok(item.includes('partner.bol.com/click/click'));
  }
  return section;
}

test('UX-2B.3 model pages place all and only eligible model offers', () => {
  for (const { bolProductId, productType, models } of modelPlacements) {
    for (const modelName of models) {
      const model = (database.models || []).find((m) => m.model_name === modelName);
      assert.ok(model, `model ${modelName} must exist`);
      const html = renderModelPageHtml(model, database, BASE);
      const section = assertModelSection(html, modelName);
      assert.ok(section, `${modelName} needs the model offer section`);
      assert.ok(section.includes(`data-nl-model-bol-offer="${bolProductId}"`));
      assert.ok(section.includes(`data-model-offer-type="${productType}"`));
      assert.ok(section.includes('data-model-offer-oem-linked="false"'));
      assert.ok(section.includes('Koop bij Bol'));
      assert.ok(section.includes('partner.bol.com/click/click'));
      assert.ok(section.includes('s=1573864'));
      assert.ok(section.includes('data-product-label="Aftermarket"'));
      assert.ok(section.includes('Modelaanbieding'));
      assert.ok(!/Gegarandeerd passend/i.test(html), 'must not make a guaranteed-fit claim');
      const otherId = modelPlacements.find((p) => p.bolProductId !== bolProductId).bolProductId;
      assert.ok(!section.includes(otherId), `${modelName} must not show the other model offer`);
      assert.ok(!section.includes('data-nl-model-bol-offer="9300000228069830"'), 'part-linked Bol offers must stay on their part pages');
    }
  }
  const ms192 = (database.models || []).find((m) => m.model_name === 'MS 192');
  const section192 = assertModelSection(renderModelPageHtml(ms192, database, BASE), 'MS 192');
  assert.ok(section192.includes('data-nl-model-bol-offer="9300000230144773"'));
  for (const { bolProductId } of modelPlacements) assert.ok(!section192.includes(bolProductId));
  const unrelated = database.models.find(m => m.model_name === 'BR 700');
  assert.ok(unrelated);
  const other = assertModelSection(renderModelPageHtml(unrelated, database, BASE), 'BR 700');
  for (const { bolProductId } of modelPlacements) assert.ok(!other.includes(bolProductId));
});

test('UX-2B.4 handoff identifiers and provider isolation remain unchanged', () => {
  assert.equal(handoff.handoffs.point_a_part_11271201610.bol_product_id, '9300000394737782');
  assert.equal(handoff.handoffs.point_b_model_offer_9300000132806446.bol_product_id, '9300000132806446');
  assert.equal(handoff.handoffs.point_c_model_offer_9300000250181394.bol_product_id, '9300000250181394');
  for (const { bolProductId } of modelPlacements) {
    assert.equal(defaultBolAffiliateProvider.getActiveOffersForPart(bolProductId, { market: 'NL' }).length, 0);
  }
  // A part page still receives only its own exact-part Bol offer, never the model-only offers.
  const partMulti = getPartAffiliateOffers('42821410300', '', { market: 'NL' });
  const ids = (partMulti?.direct_offers || []).filter((o) => o.provider === 'bol').map((o) => o.bol_product_id);
  assert.ok(ids.includes('9300000228069830'));
  assert.ok(!ids.includes('9300000132806446'));
  assert.ok(!ids.includes('9300000250181394'));
});

console.log(`\nUX-2B summary: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
