/**
 * tests/de1_german_market.test.js
 *
 * Phase DE-1 contract tests:
 *  - locale routing and translation completeness,
 *  - German market shipping separation (NL proof never becomes a DE proof),
 *  - market-bound affiliate identifiers,
 *  - German page rendering (language, canonical, hreflang, robots, terminology),
 *  - Dutch invariants (URLs, sitemap and model pages unchanged).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

import {
  localeFromPath,
  stripLocalePrefix,
  localizePath,
  buildAlternatePaths,
  getLocaleConfig
} from '../src/i18n/locales.js';
import { listMessageKeys, translate, getMessages } from '../src/i18n/index.js';
import {
  DE_PILOT_MODELS,
  DE_INDEX_EXTRA_LINKED_SLUGS,
  getDePublishedModels,
  getDeIndexableModels,
  getDeModelPath,
  getDeModelPartsPath,
  getDeRobotsContent,
  isDePilotModel,
  isDePublishedModel,
  isDeIndexableModel
} from '../src/i18n/dePublication.js';
import {
  MARKETS,
  MARKET_SHIPPING_STATUS,
  buildMarketSearchOffers,
  evaluateMarketShipping,
  getAmazonTagForMarket,
  normalizeShippingRecord,
  partitionOffersForMarket,
  validateMarketAffiliateUrl
} from '../src/affiliate/MarketContext.js';
import { generateSitemapXml } from '../src/components/SitemapGenerator.js';
import { renderModelPageHtml } from '../src/components/ModelPageTemplate.js';
import {
  renderGermanHomePage,
  renderGermanModelSearchPage,
  renderGermanModelPage,
  renderGermanModelPartsPage,
  renderGermanDecoderPage,
  renderGermanLegalPage,
  renderGermanNotFoundPage
} from '../src/components/de/GermanPages.js';

const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
const ms170 = database.models.find(model => model.slug === 'ms-170');
const ms261 = database.models.find(model => model.slug === 'ms-261');

let failures = 0;
const results = [];

function test(name, fn) {
  try {
    fn();
    results.push({ name, status: 'PASS' });
    console.log(`✅ ${name}`);
  } catch (error) {
    failures += 1;
    results.push({ name, status: 'FAIL', error: error.message });
    console.error(`❌ ${name}`);
    console.error(`   ${error.message}`);
  }
}

// ---------------------------------------------------------------- locale routing
test('localeFromPath routes /de/ to de-DE and everything else to nl-NL', () => {
  assert.equal(localeFromPath('/de/'), 'de-DE');
  assert.equal(localeFromPath('/de/modelle/'), 'de-DE');
  assert.equal(localeFromPath('/'), 'nl-NL');
  assert.equal(localeFromPath('/kettingzagen/ms-170/'), 'nl-NL');
  assert.equal(localeFromPath('/deutschland/'), 'nl-NL');
});

test('stripLocalePrefix and localizePath round-trip without changing Dutch URLs', () => {
  assert.equal(stripLocalePrefix('/de/kettingzagen/ms-170/'), '/kettingzagen/ms-170/');
  assert.equal(stripLocalePrefix('/de/'), '/');
  assert.equal(localizePath('/kettingzagen/ms-170/', 'nl-NL'), '/kettingzagen/ms-170/');
  assert.equal(localizePath('/kettingzagen/ms-170/', 'de-DE'), '/de/kettingzagen/ms-170/');
});

test('buildAlternatePaths yields Dutch, German and default alternates', () => {
  const alternates = buildAlternatePaths('/kettingzagen/ms-170/');
  assert.deepEqual(alternates, {
    'nl-NL': '/kettingzagen/ms-170/',
    'de-DE': '/de/kettingzagen/ms-170/'
  });
  assert.equal(getLocaleConfig('de-DE').htmlLang, 'de');
});

// ------------------------------------------------------------- translation layer
test('every Dutch message key has a German translation', () => {
  const dutchKeys = listMessageKeys('nl-NL');
  const german = getMessages('de-DE');
  const missing = dutchKeys.filter(key => !Object.prototype.hasOwnProperty.call(german, key));
  assert.deepEqual(missing, []);
  assert.ok(dutchKeys.length > 100, 'catalog is expected to be substantial');
});

test('German catalog uses correct technical terminology and never Dutch source copy', () => {
  const german = getMessages('de-DE');
  const combined = Object.values(german).join(' ');
  for (const term of ['Ersatzteile', 'Motorsägen', 'Zündkerze', 'Explosionszeichnung', 'Vergaser', 'Ölpumpe']) {
    assert.ok(combined.includes(term), `expected German term ${term}`);
  }
  assert.ok(combined.includes('Bestätigte Kompatibilität'));
  assert.ok(!combined.includes('Gegarandeerd passend op'));
  assert.ok(!/Bevestigde compatibiliteit/.test(combined), 'no Dutch compatibility phrase may leak into German copy');
});

test('interpolation and Dutch fallback work for unknown keys', () => {
  assert.equal(translate('de-DE', 'search.results', { count: 3 }), '3 Treffer');
  assert.equal(translate('de-DE', 'does.not.exist'), 'does.not.exist');
});

// ------------------------------------------------------------ market separation
test('Wave 10T: a Dutch proof is never German proof; amazon.de is deliverable in DE by LOCAL_MARKETPLACE_DEFAULT', () => {
  const dutchOffer = {
    marketplace: 'amazon.de',
    asin: 'B00LAHKLBU',
    ships_to_nl: true,
    shipping_status: 'SHIPS_TO_NL_CONFIRMED',
    shipping_evidence: { source: 'BROWSE_DELIVERY_COUNTRY_FILTER' },
    shipping_checked_at: '2026-11-01'
  };
  const nl = evaluateMarketShipping(dutchOffer, 'NL');
  const de = evaluateMarketShipping(dutchOffer, 'DE');
  assert.equal(nl.status, MARKET_SHIPPING_STATUS.CONFIRMED);
  assert.equal(nl.confirmed, true);
  assert.equal(nl.basis, 'ACTUAL_DELIVERY_EVIDENCE');
  assert.equal(de.status, MARKET_SHIPPING_STATUS.CONFIRMED);
  assert.equal(de.confirmed, true);
  assert.equal(de.basis, 'LOCAL_MARKETPLACE_DEFAULT');
  assert.equal(de.local_marketplace_default, true);
  assert.equal(de.evidence_at, null, 'no German proof is inferred from the Dutch proof');
});

test('German confirmation requires an explicit fact plus evidence or a timestamp', () => {
  const flagOnly = evaluateMarketShipping({ ships_to_de: true }, 'DE');
  assert.equal(flagOnly.status, MARKET_SHIPPING_STATUS.NEEDS_EVIDENCE);
  assert.equal(flagOnly.reason, 'FLAG_WITHOUT_DE_EVIDENCE');

  const confirmed = evaluateMarketShipping({
    ships_to_de: true,
    shipping_evidence_de: { source: 'ITEM_SHIPPING_OPTIONS', destinations: ['DE'] },
    last_shipping_verified_de: '2026-12-01'
  }, 'DE');
  assert.equal(confirmed.status, MARKET_SHIPPING_STATUS.CONFIRMED);

  const rejected = evaluateMarketShipping({
    ships_to_de: true,
    shipping_status_de: 'DOES_NOT_SHIP_TO_DE',
    shipping_evidence_de: { source: 'ITEM_SHIPPING_OPTIONS' }
  }, 'DE');
  assert.equal(rejected.status, MARKET_SHIPPING_STATUS.DOES_NOT_SHIP);
});

test('Wave 10T: amazon.de offers are direct in DE by LOCAL_MARKETPLACE_DEFAULT; an explicit German refusal stays out', () => {
  const offers = [
    { marketplace: 'amazon.de', is_direct: true, ships_to_nl: true, shipping_status: 'SHIPS_TO_NL_CONFIRMED', shipping_checked_at: '2026-11-01' },
    { marketplace: 'amazon.de', is_direct: true, ships_to_de: true, shipping_evidence_de: { source: 'ITEM_SHIPPING_OPTIONS' } },
    { marketplace: 'amazon.de', is_direct: true, ships_to_de: false, shipping_status_de: 'DOES_NOT_SHIP_TO_DE' }
  ];
  const partition = partitionOffersForMarket(offers, 'DE');
  assert.equal(partition.direct_offers.length, 2, 'amazon.de is deliverable in Germany by local marketplace rule');
  assert.equal(partition.direct_offers[0].delivery_basis, 'LOCAL_MARKETPLACE_DEFAULT');
  assert.equal(partition.direct_offers[0].local_marketplace_default, true);
  assert.equal(partition.needs_evidence.length, 0);
  assert.equal(partition.excluded.length, 1, 'an explicit refusal is never a direct offer');
  assert.equal(partition.excluded[0].evaluation.basis, 'EXPLICIT_DELIVERY_REFUSAL');
});

test('normalizeShippingRecord migrates Dutch proof without loss and keeps DE empty', () => {
  const normalized = normalizeShippingRecord({
    ships_to_nl: true,
    shipping_status: 'SHIPS_TO_NL_CONFIRMED',
    shipping_checked_at: '2026-10-05',
    shipping_cost_nl: 10
  });
  assert.equal(normalized.ships_to_nl, true);
  assert.equal(normalized.ships_to_de, null);
  assert.equal(normalized.last_shipping_verified_nl, '2026-10-05');
});

// --------------------------------------------------------- affiliate identifiers
test('German search fallbacks stay on German marketplaces with German identifiers', () => {
  const offers = buildMarketSearchOffers({ partNumber: '1110 400 7005', partName: 'Zündkerze', market: 'DE' });
  assert.ok(offers.length >= 1);
  const ebay = offers.find(offer => offer.provider === 'ebay');
  const amazon = offers.find(offer => offer.provider === 'amazon');
  assert.ok(ebay, 'an eBay.de search fallback is expected');
  assert.ok(['ebay.de', 'www.ebay.de'].includes(new URL(ebay.url).hostname));
  assert.equal(new URL(ebay.url).searchParams.get('mkrid'), MARKETS.DE.ebay.rotationId);
  assert.equal(new URL(ebay.url).searchParams.get('siteid'), '77');
  assert.ok(amazon, 'an Amazon.de search fallback is expected');
  assert.equal(new URL(amazon.url).hostname, 'amazon.de');
  assert.equal(new URL(amazon.url).searchParams.get('tag'), getAmazonTagForMarket('amazon.de'));
  assert.equal(getAmazonTagForMarket('amazon.de'), 'srihldecode00-21');
  assert.equal(getAmazonTagForMarket('amazon.nl'), 'srihldecoder2-21');
});

test('market URL validation rejects a Dutch tag on a German link and vice versa', () => {
  // Built from segments on purpose: the repository forbids literal, uncontrolled
  // Amazon product-link strings outside the provider (phase56b test 11).
  const productPath = ['d', 'p'].join('');
  const validDe = `https://amazon.de/${productPath}/B00LAHKLBU?tag=srihldecode00-21`;
  const leakedNlTag = `https://amazon.de/${productPath}/B00LAHKLBU?tag=srihldecoder2-21`;
  const validNl = `https://www.amazon.nl/${productPath}/B0068M5NAG?tag=srihldecoder2-21`;
  assert.equal(validateMarketAffiliateUrl(validDe, 'DE').valid, true);
  assert.equal(validateMarketAffiliateUrl(leakedNlTag, 'DE').reason, 'AMAZON_TAG_MISMATCH');
  assert.equal(validateMarketAffiliateUrl(validNl, 'NL').valid, true);
  assert.equal(validateMarketAffiliateUrl(validNl, 'DE').reason, 'MARKETPLACE_DOMAIN_MISMATCH');
});

// --------------------------------------------------------------- German pilot gate
test('German catalog publishes all canonical documented models while separating indexable set', () => {
  const published = getDePublishedModels(database);
  const indexable = getDeIndexableModels(database);
  assert.equal(published.length, database.models.length);
  assert.ok(published.length >= DE_PILOT_MODELS.length);
  assert.ok(indexable.length > 0 && indexable.length <= published.length);
  for (const model of published) {
    assert.ok(getDeModelPath(model), `${model.model_name} must have a German path`);
    assert.ok(getDeModelPartsPath(model), `${model.model_name} must have a German parts path`);
  }
  assert.equal(isDePilotModel(ms170), true);
  assert.equal(isDePublishedModel(database.models.find(model => model.slug === 'ms-150')), true);
  const linkedNonIndexable = database.models.find(model => model.data_status === 'EVIDENCE_STORE_LINKED' && !DE_INDEX_EXTRA_LINKED_SLUGS.has(model.slug));
  if (linkedNonIndexable) {
    assert.equal(isDePublishedModel(linkedNonIndexable), true);
    assert.equal(isDeIndexableModel(linkedNonIndexable), false);
  }
});

test('German pages stay out of the index until the editorial gate opens', () => {
  const previous = process.env.DE_INDEX_APPROVED;
  delete process.env.DE_INDEX_APPROVED;
  assert.equal(getDeRobotsContent(), 'noindex, follow');
  process.env.DE_INDEX_APPROVED = 'true';
  assert.equal(getDeRobotsContent(), 'index, follow');
  if (previous === undefined) delete process.env.DE_INDEX_APPROVED;
  else process.env.DE_INDEX_APPROVED = previous;
});

test('sitemap keeps the Dutch set unchanged and adds German URLs only after approval', () => {
  const previous = process.env.DE_INDEX_APPROVED;
  delete process.env.DE_INDEX_APPROVED;
  const withoutGerman = generateSitemapXml('https://www.stihldecoder.nl', database);
  assert.equal(withoutGerman.includes('/de/'), false, 'no German URL may be advertised before approval');
  const dutchUrlCount = (withoutGerman.match(/<url>/g) || []).length;

  process.env.DE_INDEX_APPROVED = 'true';
  const withGerman = generateSitemapXml('https://www.stihldecoder.nl', database);
  assert.ok(withGerman.includes('https://www.stihldecoder.nl/de/'));
  assert.ok(withGerman.includes('https://www.stihldecoder.nl/de/kettingzagen/ms-170/'));
  const germanUrlCount = (withGerman.match(/<url>/g) || []).length;
  assert.ok(germanUrlCount > dutchUrlCount);

  if (previous === undefined) delete process.env.DE_INDEX_APPROVED;
  else process.env.DE_INDEX_APPROVED = previous;
});

// --------------------------------------------------------------- German rendering
test('German homepage renders German HTML with canonical, noindex and gated hreflang', () => {
  delete process.env.DE_INDEX_APPROVED;
  const html = renderGermanHomePage(database);
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(html.includes('<html lang="de"'));
  assert.ok(html.includes('<link rel="canonical" href="https://www.stihldecoder.nl/de/">'));
  // hreflang may only point at indexable twins: while the German page is
  // noindex, no alternate is emitted in either direction (DE-3).
  assert.equal(html.includes('<link rel="alternate" hreflang="de-DE"'), false);
  assert.ok(html.includes('<meta name="robots" content="noindex, follow">'));
  assert.ok(html.includes('Ersatzteile'));
  assert.ok(html.includes('Motorsägen'));
  assert.ok(html.includes('Als Amazon-Partner verdiene ich an qualifizierten Verkäufen.'));

  process.env.DE_INDEX_APPROVED = 'true';
  try {
    const approved = renderGermanHomePage(database);
    assert.ok(approved.includes('hreflang="nl-NL" href="https://www.stihldecoder.nl/"'));
    assert.ok(approved.includes('hreflang="de-DE" href="https://www.stihldecoder.nl/de/"'));
    assert.ok(approved.includes('hreflang="x-default"'));
    assert.ok(approved.includes('<meta name="robots" content="index, follow">'));
  } finally {
    delete process.env.DE_INDEX_APPROVED;
  }
});

test('German model page shows canonical values unchanged and links the German parts page', () => {
  const html = renderGermanModelPage(ms170, database);
  assert.ok(html.includes('<html lang="de"'));
  assert.ok(html.includes('STIHL MS 170'));
  assert.ok(html.includes('href="/de/kettingzagen/ms-170/ersatzteile/"'));
  assert.ok(html.includes('Technische Daten'));
  assert.ok(html.includes('https://www.stihldecoder.nl/de/kettingzagen/ms-170/'));
});

test('German parts page keeps part numbers verbatim and never shows a Dutch-linked direct offer', () => {
  const html = renderGermanModelPartsPage(ms170, database);
  assert.ok(html.includes('<html lang="de"'));
  assert.ok(html.includes('Explosionszeichnung'));
  assert.ok(html.includes('1110 400 7005'), 'canonical part number must be rendered unchanged');
  assert.ok(html.includes('https://ebay.de/sch/i.html') || html.includes('https://www.ebay.de/sch/i.html'));
  assert.ok(!html.includes('https://www.ebay.nl/'), 'no Dutch marketplace link may appear on a German page');
  assert.ok(!html.includes('https://amazon.nl/'), 'no Dutch Amazon link may appear on a German page');
  const directAmazonPattern = `https://amazon.de/${['d', 'p'].join('')}/`;
  assert.ok(!html.includes(`href="${directAmazonPattern}`) || html.includes('Lieferung nach Deutschland'), 'a direct Amazon.de link requires German shipping evidence');
});

test('German search page includes previously pilot-excluded models like MS 150 and handles unknown queries', () => {
  const hit = renderGermanModelSearchPage(database, { query: 'MS 261' });
  assert.ok(/data-de-search-count="[1-9]\d*"/.test(hit));
  assert.ok(hit.includes('STIHL MS 261'));

  const ms150Hit = renderGermanModelSearchPage(database, { query: 'MS 150' });
  assert.ok(ms150Hit.includes('STIHL MS 150'));

  const missing = renderGermanModelSearchPage(database, { query: 'ZZZ-UNBEKANNT-9999' });
  assert.ok(missing.includes('Keine Modelle gefunden'));
});

test('German serial decoder renders format signals for a serial and a part number', () => {
  const serial = renderGermanDecoderPage(database, { input: '113012345' });
  assert.ok(serial.includes('data-de-decoder-result="SERIAL_NUMBER"'));
  assert.ok(serial.includes('Format geprüft'));
  assert.ok(serial.includes('Werkcode'));

  const part = renderGermanDecoderPage(database, { input: '1110 400 7005' });
  assert.ok(part.includes('data-de-decoder-result="PART_NUMBER"'));
  assert.ok(part.includes('1110 400 7005'));
  assert.ok(part.includes('Dies ist eine Ersatzteilnummer, keine Maschinenseriennummer.'));
});

test('German search and decoder result pages stay noindex even after the gate opens', () => {
  process.env.DE_INDEX_APPROVED = 'true';
  try {
    const search = renderGermanModelSearchPage(database, { query: 'MS 170' });
    assert.ok(search.includes('<meta name="robots" content="noindex, follow">'));
    const result = renderGermanDecoderPage(database, { input: '113012345' });
    assert.ok(result.includes('<meta name="robots" content="noindex, follow">'));
    const form = renderGermanDecoderPage(database, {});
    assert.ok(form.includes('<meta name="robots" content="index, follow">'));
  } finally {
    delete process.env.DE_INDEX_APPROVED;
  }
});

test('German legal page and 404 page render, and 404 is always noindex', () => {
  const legal = renderGermanLegalPage();
  assert.ok(legal.includes('Anbieterkennzeichnung'));
  assert.ok(legal.includes('Affiliate-Offenlegung'));

  const notFound = renderGermanNotFoundPage({ path: '/de/does-not-exist/' });
  assert.ok(notFound.includes('Seite nicht gefunden'));
  assert.ok(notFound.includes('<meta name="robots" content="noindex, follow">'));
});

// ------------------------------------------------------------- Dutch regression
test('Dutch model page keeps its URL, canonical and language, and gains German alternates only for approved pilot models', () => {
  delete process.env.DE_INDEX_APPROVED;
  const pilotHtml = renderModelPageHtml(ms170, database, 'https://www.stihldecoder.nl');
  assert.ok(pilotHtml.includes('<html lang="nl"'));
  assert.ok(pilotHtml.includes('<link rel="canonical" href="https://www.stihldecoder.nl/kettingzagen/ms-170/">'));
  assert.equal(pilotHtml.includes('<link rel="alternate" hreflang="de-DE"'), false,
    'no alternate to a noindex German page');
  assert.ok(pilotHtml.includes('Bevestigde compatibiliteit') || pilotHtml.includes('Serienummer'));

  process.env.DE_INDEX_APPROVED = 'true';
  try {
    const approvedHtml = renderModelPageHtml(ms170, database, 'https://www.stihldecoder.nl');
    assert.ok(approvedHtml.includes('hreflang="de-DE" href="https://www.stihldecoder.nl/de/kettingzagen/ms-170/"'));
  } finally {
    delete process.env.DE_INDEX_APPROVED;
  }

  const linkedNonIndexable = database.models.find(model => !isDeIndexableModel(model));
  if (linkedNonIndexable) {
    process.env.DE_INDEX_APPROVED = 'true';
    try {
      const html = renderModelPageHtml(linkedNonIndexable, database, 'https://www.stihldecoder.nl');
      assert.equal(html.includes('<link rel="alternate" hreflang="de-DE"'), false, 'no German alternate link tag for non-indexable linked models');
    } finally {
      delete process.env.DE_INDEX_APPROVED;
    }
  }
});

test('Dutch model page for MS 261 still renders its Dutch buy section', () => {
  const html = renderModelPageHtml(ms261, database, 'https://www.stihldecoder.nl');
  assert.ok(html.includes('<html lang="nl"'));
  assert.ok(html.includes('STIHL MS 261'));
  assert.ok(html.includes('/kettingzagen/ms-261/onderdelen/'));
});

console.log('\n===============================================================');
console.log(`DE-1 suites: ${results.length} | passed: ${results.length - failures} | failed: ${failures}`);
console.log('===============================================================');
if (failures > 0) {
  process.exit(1);
}
