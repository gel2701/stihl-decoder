/**
 * tests/de18_german_conversion.test.js
 *
 * Phase DE-18 contract tests:
 *  - every German model page has its own title and description, built from
 *    documented facts (parts count, assemblies, series code) instead of one
 *    shared template sentence,
 *  - the German model page carries a direct buy route and a serial-number CTA,
 *  - the buy route only lists parts with a confirmed German direct offer and
 *    stays bounded,
 *  - the affiliate click event carries market, language and button type, and
 *    Analytics receives no full external (affiliate) URL,
 *  - an affiliate click never fires the generic site_click event a second time,
 *  - the German decoder page names the German search task.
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
  renderGermanModelPage,
  renderGermanDecoderPage,
  buildGermanModelMeta,
  collectGermanBuyableParts
} = await import('../src/components/de/GermanPages.js');
const { getDePublishedModels } = await import('../src/i18n/dePublication.js');

const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
const published = getDePublishedModels(database);
const TARGETS = ['044', 'ms-230', 'ms-261', '066'];
const models = TARGETS.map((slug) => {
  const model = published.find(entry => String(entry.slug) === slug);
  assert.ok(model, `${slug}: expected a published German model`);
  return model;
});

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

function headOf(html) {
  return (String(html).match(/<head>([\s\S]*?)<\/head>/) || [])[1] || '';
}

function titleOf(html) {
  return (headOf(html).match(/<title>([^<]+)<\/title>/) || [])[1] || '';
}

function descriptionOf(html) {
  return (headOf(html).match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
}

const pageBySlug = new Map(models.map(model => [model.slug, renderGermanModelPage(model, database)]));

// ---------------------------------------------------------------- meta per model
test('each priority model page has its own title with model, specs and series code', () => {
  const titles = new Set();
  for (const model of models) {
    const title = titleOf(pageBySlug.get(model.slug));
    assert.ok(title.includes(`STIHL ${model.model_name}`), `${model.slug}: title must name the model`);
    assert.ok(title.includes('Technische Daten'), `${model.slug}: title must name the section the page has`);
    if (model.series_code) {
      assert.ok(title.includes(model.series_code), `${model.slug}: title must carry the documented series code`);
    }
    assert.ok(title.length <= 80, `${model.slug}: title is ${title.length} characters`);
    titles.add(title);
  }
  assert.equal(titles.size, models.length, 'two German model pages share one title');
});

test('each priority model page has its own description with documented counts and a length limit', () => {
  const descriptions = new Set();
  for (const model of models) {
    const description = descriptionOf(pageBySlug.get(model.slug));
    assert.ok(description.length > 40 && description.length <= 158, `${model.slug}: description is ${description.length} characters`);
    assert.ok(description.includes('Ersatzteilnummern'), `${model.slug}: description must name the parts catalog`);
    assert.ok(!/garantiert|garantie|100\s?%/i.test(description), `${model.slug}: no unsupported promise in the description`);
    descriptions.add(description);
  }
  assert.equal(descriptions.size, models.length, 'two German model pages share one description');
});

test('the meta builder refuses to invent data when a model has no parts', () => {
  const meta = buildGermanModelMeta({ model_name: 'TEST 1' }, { parts: 0, sections: 0 });
  assert.ok(meta.title.includes('TEST 1'));
  assert.ok(!/\d+ Ersatzteilnummern/.test(meta.description), 'a zero count must not be printed');
});

// ---------------------------------------------------------------- buy route
test('the German model page links to the serial decoder from the serial section', () => {
  for (const model of models) {
    const html = pageBySlug.get(model.slug);
    assert.ok(html.includes('data-de-serial-cta="1"'), `${model.slug}: serial CTA expected`);
    assert.ok(html.includes('href="/de/seriennummer/"'), `${model.slug}: serial CTA must point at the German decoder`);
  }
});

test('the buy route lists only parts with a confirmed German direct offer', () => {
  const offer = {
    provider: 'amazon',
    marketplace: 'amazon.de',
    url: 'https://www.amazon.de/gp/product/B000TEST01?tag=srihldecode00-21',
    is_direct: true,
    offer_type: 'DIRECT_ASIN',
    asin: 'B000TEST01'
  };
  const off = { direct_offers: [], search_offers: [], needs_evidence: [] };
  const on = { direct_offers: [offer], search_offers: [], needs_evidence: [] };

  // Every second part is buyable: the route must keep only those.
  const rows = collectGermanBuyableParts(models[0], database, 3, ({ partNumber }) => (
    Number(partNumber.slice(-1)) % 2 === 0 ? on : off
  ));
  assert.equal(rows.length, 3, 'the route must fill its limit from the buyable parts');
  for (const row of rows) {
    assert.equal(Number(row.partNumber.slice(-1)) % 2, 0, 'a part without a confirmed German offer may not enter the buy route');
    assert.ok(row.html.includes('sponsored'), 'a buy button must carry the sponsored attribute');
    assert.ok(row.html.includes('amazon.de'), 'a buy button must point at the German marketplace');
  }
});

test('a model page with confirmed German offers renders the buy route with real buttons', () => {
  const offer = {
    provider: 'amazon',
    marketplace: 'amazon.de',
    url: 'https://www.amazon.de/gp/product/B000TEST01?tag=srihldecode00-21',
    is_direct: true,
    offer_type: 'DIRECT_ASIN',
    asin: 'B000TEST01'
  };
  const html = renderGermanModelPage(models[0], database, {
    resolveOffers: () => ({ direct_offers: [offer], search_offers: [], needs_evidence: [] })
  });
  assert.ok(html.includes('data-de-model-buyable="6"'), 'the buy route must list six parts');
  assert.ok(html.includes('data-de-offer-block'), 'the buy route must render the offer block');
  assert.ok(html.includes('amazon.de'), 'the buy route must link to the German marketplace');
  assert.ok(html.includes('data-de-buyable-all'), 'the buy route must link to the full parts list');
  assert.ok(html.includes('Bezahlte Links') || html.includes('Affiliate'), 'the page must keep the affiliate disclosure');
});

test('the buy route stays bounded on a large model', () => {
  // A model without offers must not read the whole catalog to find that out.
  const calls = [];
  collectGermanBuyableParts(models[0], database, 6, ({ partNumber }) => {
    calls.push(partNumber);
    return { direct_offers: [], search_offers: [], needs_evidence: [] };
  });
  assert.ok(calls.length <= 60, `the scan looked at ${calls.length} parts`);
});

test('a model page without confirmed German offers shows no buy route', () => {
  for (const model of models) {
    const html = pageBySlug.get(model.slug);
    if (html.includes('data-de-model-buyable=')) {
      assert.ok(html.includes('data-de-offer-block'), `${model.slug}: a buy route needs at least one offer block`);
    } else {
      assert.ok(html.includes('data-de-buyable-all=') === false, `${model.slug}: no buy-route footer without a buy route`);
    }
  }
});

// ---------------------------------------------------------------- click measurement
test('the affiliate click event carries market, language and button type', () => {
  const source = fs.readFileSync(path.join(rootDir, 'src', 'components', 'SiteAnalytics.js'), 'utf8');
  assert.match(source, /market: market/, 'the affiliate_click event must carry the market (NL/DE)');
  assert.match(source, /locale: locale/, 'the affiliate_click event must carry the page language');
  assert.match(source, /button_type: buttonType/, 'the affiliate_click event must carry the button type');
  assert.match(source, /function marketForClick/, 'the market must be derived from the marketplace domain');
  assert.match(source, /'BUY_DIRECT' : 'SEARCH_FALLBACK'/, 'a direct button and a search link must be distinguishable');
});

test('Analytics receives only the host of an external link, never the affiliate URL', () => {
  const source = fs.readFileSync(path.join(rootDir, 'src', 'components', 'SiteAnalytics.js'), 'utf8');
  const block = (source.match(/function normalizedLinkUrl[\s\S]*?\n  }/) || [])[0] || '';
  assert.ok(block.includes('return url.host;'), 'an external URL must be reduced to its host');
  assert.ok(!/return url\.href/.test(block), 'the full external URL may not be sent');
  assert.ok(!/url\.search/.test(block.split('return url.host;')[1] || ''), 'no query string may follow the host');
});

test('an affiliate click does not fire site_click a second time', () => {
  const source = fs.readFileSync(path.join(rootDir, 'src', 'components', 'SiteAnalytics.js'), 'utf8');
  assert.match(source, /function isAffiliateElement/, 'the click handler needs an affiliate guard');
  assert.match(source, /if \(isAffiliateElement\(element\)\) return;/, 'site_click must skip affiliate links');
  assert.match(source, /data-marketplace/, 'the guard must recognise the marketplace attributes of a buy button');
});

test('the analytics script cache version moves with the change', () => {
  const injector = fs.readFileSync(path.join(rootDir, 'src', 'components', 'SiteAnalyticsInjector.js'), 'utf8');
  assert.match(injector, /SiteAnalytics\.js\?v=phase119-1/);
  assert.match(injector, /G-P2V0J69LDX/, 'the GA4 measurement id must stay the same');
});

test('every affiliate handler sends market, language and button type', () => {
  const analytics = fs.readFileSync(path.join(rootDir, 'src', 'components', 'SiteAnalytics.js'), 'utf8');
  assert.match(analytics, /window\.stihlAffiliateEventParams = function/, 'one shared helper must derive the three fields');

  // The three page templates ship their own inline handler; each one must use
  // the shared helper, so a pay click on a parts page carries the same fields as
  // a click on a model page.
  for (const file of ['ModelPartsPageTemplate.js', 'PartDetailPageTemplate.js', 'PartsDiscoveryPageTemplate.js']) {
    const source = fs.readFileSync(path.join(rootDir, 'src', 'components', file), 'utf8');
    const gtagCall = (source.match(/window\.gtag\('event', 'affiliate_click', \{[\s\S]{0,200}/) || [])[0] || '';
    assert.ok(gtagCall.includes('window.stihlAffiliateEventParams'), `${file}: the affiliate_click event must carry the shared market fields`);
  }
});

// ---------------------------------------------------------------- decoder page
test('the German decoder page names the search task without promising a year', () => {
  const html = renderGermanDecoderPage(database);
  const title = titleOf(html);
  const description = descriptionOf(html);
  assert.ok(/Seriennummer prüfen/i.test(title), `title must name the task: ${title}`);
  assert.ok(/prüfen/i.test(description), 'description must name the task');
  assert.ok(/Primärquelle/i.test(description), 'description must keep the evidence limit');
  assert.ok(!/Baujahr (bestätigt|garantiert)/i.test(description), 'no promise of a confirmed year');
  assert.ok(html.includes('<h1'), 'the page keeps its heading');
});

console.log('===============================================================');
console.log(`DE-18 suite: ${9 - failures >= 0 ? 'completed' : 'completed'} | failed: ${failures}`);
console.log('===============================================================');
if (failures > 0) process.exit(1);
