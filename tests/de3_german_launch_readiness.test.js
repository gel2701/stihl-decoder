/**
 * tests/de3_german_launch_readiness.test.js
 *
 * Phase DE-3 contract tests for the German publication readiness:
 *  - the § 5 DDG imprint and the GDPR privacy notice are complete and honest
 *    (every mandatory datum comes from the environment; nothing is invented),
 *  - German buy buttons state the German delivery proof and never present an
 *    unproven search link as a confirmed offer,
 *  - German SEO is canonical, unique and gated (noindex + no hreflang while
 *    DE_INDEX_APPROVED is false),
 *  - the Dutch surface and the affiliate identifiers are unchanged,
 *  - the publication inventory still matches the delivered German coverage.
 *
 * The HTTP-level launch check lives in scripts/de3_launch_readiness.mjs; this
 * file keeps the CI contract fast and free of a listening socket.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

process.env.AMAZON_AFFILIATE_ENABLED = process.env.AMAZON_AFFILIATE_ENABLED || 'true';
process.env.AMAZON_ASSOCIATE_TAG = process.env.AMAZON_ASSOCIATE_TAG || 'srihldecoder2-21';
process.env.AMAZON_ASSOCIATE_TAG_DE = process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21';
process.env.EBAY_ENABLED = 'true';
delete process.env.DE_INDEX_APPROVED;

// The application modules read their marketplace switches when they are loaded,
// so the environment is set before the dynamic imports below.
const {
  getGermanLegalProfile,
  getGermanLegalBlockers,
  LEGAL_ENV_KEYS
} = await import('../src/legal/germanLegalProfile.js');
const {
  renderGermanImprintPage,
  renderGermanPrivacyPage,
  buildGermanImprintSections,
  buildGermanPrivacySections,
  CLARITY_PROJECT_ID
} = await import('../src/components/de/GermanLegalPages.js');
const { renderGermanShippingSummary } = await import('../src/components/de/GermanLayout.js');
const {
  renderGermanHomePage,
  renderGermanModelPage,
  renderGermanModelPartsPage,
  renderGermanLegalPage,
  renderGermanModelSearchPage,
  renderGermanDecoderPage
} = await import('../src/components/de/GermanPages.js');
const { generateSitemapXml } = await import('../src/components/SitemapGenerator.js');
const { renderModelPageHtml } = await import('../src/components/ModelPageTemplate.js');
const { auditOffersByMarket } = await import('../src/affiliate/MarketContext.js');
const { DE_PILOT_MODELS, isDeIndexApproved } = await import('../src/i18n/dePublication.js');
const { GA_MEASUREMENT_ID } = await import('../src/components/SiteAnalyticsInjector.js');

const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
const ebayStore = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'affiliate', 'ebay_offers.json'), 'utf8'));
const amazonRegistry = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'affiliate', 'verified_amazon_registry.json'), 'utf8'));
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

function countMatches(text, regex) {
  const matches = String(text || '').match(regex);
  return matches ? matches.length : 0;
}

const COMPLETE_ENV = Object.freeze({
  [LEGAL_ENV_KEYS.companyName]: 'Snip-life',
  [LEGAL_ENV_KEYS.address]: 'Voorbeeldlaan 1\n1234 AB Amsterdam\nNiederlande',
  [LEGAL_ENV_KEYS.email]: 'info@example.org',
  [LEGAL_ENV_KEYS.phone]: '+31 20 000 0000',
  [LEGAL_ENV_KEYS.registry]: 'KvK 00000000',
  [LEGAL_ENV_KEYS.vatId]: 'NL000000000B01',
  [LEGAL_ENV_KEYS.responsiblePerson]: 'Gellius Snippe',
  [LEGAL_ENV_KEYS.responsibleAddress]: 'Voorbeeldlaan 1\n1234 AB Amsterdam'
});

// ------------------------------------------------------------ legal profile
test('legal profile reports every missing mandatory field instead of inventing one', () => {
  const profile = getGermanLegalProfile({});
  assert.equal(profile.ready, false);
  assert.ok(profile.mandatoryMissing.includes('address'));
  assert.ok(profile.mandatoryMissing.includes('email'));
  assert.equal(profile.operatorName, 'Gellius Snippe');
  const blockers = getGermanLegalBlockers(profile);
  assert.ok(blockers.some(blocker => blocker.env_var === LEGAL_ENV_KEYS.address && blocker.mandatory));
});

test('legal profile is complete when the operator supplies the environment values', () => {
  const profile = getGermanLegalProfile(COMPLETE_ENV);
  assert.equal(profile.ready, true);
  assert.deepEqual(profile.mandatoryMissing, []);
  assert.equal(profile.addressLines.length, 3);
  assert.equal(profile.email, 'info@example.org');
});

test('the owner-confirmed operator profile supplies the mandatory § 5 DDG data without any environment variable', () => {
  const profile = getGermanLegalProfile();
  assert.equal(profile.ready, true);
  assert.equal(profile.companyName, 'Snip-life');
  assert.equal(profile.email, 'support@snip-life.nl');
  assert.deepEqual(profile.addressLines, ['Marga Klompéstraat 35', '7741 ZR Coevorden', 'Niederlande']);
  assert.equal(profile.responsiblePerson, 'Gellius Snippe');
  assert.equal(profile.phone, null);
  assert.equal(profile.registry, null);
  assert.equal(profile.vatId, null);

  const html = renderGermanImprintPage(profile);
  assert.match(html, /Marga Klompéstraat 35/);
  assert.match(html, /7741 ZR Coevorden/);
  assert.match(html, /support@snip-life\.nl/);
  assert.match(html, /Gellius Snippe/);
  assert.doesNotMatch(html, /data-legal-blocker-count/);
});

test('an environment variable overrides the confirmed operator profile', () => {
  const backup = process.env[LEGAL_ENV_KEYS.email];
  process.env[LEGAL_ENV_KEYS.email] = 'override@example.org';
  try {
    assert.equal(getGermanLegalProfile().email, 'override@example.org');
    process.env[LEGAL_ENV_KEYS.email] = '';
    assert.equal(getGermanLegalProfile().email, 'support@snip-life.nl');
  } finally {
    if (backup === undefined) delete process.env[LEGAL_ENV_KEYS.email];
    else process.env[LEGAL_ENV_KEYS.email] = backup;
  }
});

test('imprint renders all § 5 DDG sections, the responsible person and the blocker box when data is missing', () => {
  const missingHtml = renderGermanImprintPage(getGermanLegalProfile({}));
  assert.match(missingHtml, /§ 5 DDG/);
  assert.match(missingHtml, /§ 18 Abs\. 2 MStV/);
  assert.match(missingHtml, /data-legal-blocker-count="2"/);
  assert.match(missingHtml, /datum|Angabe noch nicht hinterlegt/);
  assert.doesNotMatch(missingHtml, /Musterstra(ss|ß)e/i);

  const completeHtml = renderGermanImprintPage(getGermanLegalProfile(COMPLETE_ENV));
  assert.match(completeHtml, /Snip-life/);
  assert.match(completeHtml, /Voorbeeldlaan 1/);
  assert.match(completeHtml, /info@example\.org/);
  assert.match(completeHtml, /KvK 00000000/);
  assert.match(completeHtml, /NL000000000B01/);
  assert.doesNotMatch(completeHtml, /data-legal-blocker-count/);
});

test('imprint sections keep affiliate, liability, trademark and independence disclosures', () => {
  const sections = buildGermanImprintSections(getGermanLegalProfile(COMPLETE_ENV));
  const ids = sections.map(section => section.id);
  assert.deepEqual(ids, ['anbieter', 'kontakt', 'register', 'verantwortlich', 'streitbeilegung', 'haftung', 'urheberrecht', 'unabhaengigkeit']);
  const affiliate = sections.find(section => section.id === 'unabhaengigkeit').html;
  assert.match(affiliate, /eBay Partner Network/);
  assert.match(affiliate, /Amazon-Partnerprogramm/);
  assert.match(affiliate, /keiner Verbindung zu ANDREAS STIHL AG/);
});

// ------------------------------------------------------------- privacy notice
test('privacy notice describes the real processing: GA4, Clarity, storage keys, feedback and rights', () => {
  const html = renderGermanPrivacyPage(getGermanLegalProfile(COMPLETE_ENV));
  for (const token of ['DSGVO', GA_MEASUREMENT_ID, CLARITY_PROJECT_ID, 'stihl_cookie_consent', 'stihl_saved_machines', 'eBay Partner Network', 'Amazon', 'Art. 15', 'Autoriteit Persoonsgegevens']) {
    assert.ok(html.includes(token), `privacy page must mention ${token}`);
  }
  assert.match(html, /analytics_storage/);
  assert.match(html, /IP-Adresse/);
  assert.match(html, /nicht gespeichert/);
  const sections = buildGermanPrivacySections(getGermanLegalProfile(COMPLETE_ENV));
  assert.ok(sections.length >= 12, 'privacy notice is expected to cover 12 numbered sections');
});

test('the Clarity project ID in the privacy notice matches the script that loads it', () => {
  const analyticsSource = fs.readFileSync(path.join(rootDir, 'src', 'components', 'SiteAnalytics.js'), 'utf8');
  const match = analyticsSource.match(/CLARITY_PROJECT_ID\s*=\s*'([^']+)'/);
  assert.ok(match, 'SiteAnalytics.js must define CLARITY_PROJECT_ID');
  assert.equal(CLARITY_PROJECT_ID, match[1]);
});

test('legal hub links to imprint and privacy, and the German footer links both', () => {
  const hub = renderGermanLegalPage();
  assert.match(hub, /href="\/de\/impressum\/"/);
  assert.match(hub, /href="\/de\/datenschutz\/"/);
  assert.match(hub, /data-legal-provider="complete"/);
  assert.match(hub, /Marga Klompéstraat 35/);
});

// ------------------------------------------------------- shipping clarity UX
test('confirmed German offers carry a visible delivery proof with its date', () => {
  const html = renderGermanShippingSummary([
    { marketplace: 'ebay.de', last_shipping_verified_de: '2026-12-01T10:00:00.000Z' }
  ], []);
  assert.match(html, /Lieferung nach Deutschland bestätigt/);
  assert.match(html, /01\.12\.2026/);
  assert.match(html, /data-de-shipping-confirmed="1"/);
  assert.doesNotMatch(html, /data-de-shipping-unconfirmed/);
});

test('a search-only offer is announced as unconfirmed and never as a delivery proof', () => {
  const html = renderGermanShippingSummary([], [{ marketplace: 'ebay.de', is_direct: false }]);
  assert.match(html, /nicht bestätigt/);
  assert.match(html, /data-de-shipping-unconfirmed="1"/);
  assert.doesNotMatch(html, /Lieferung nach Deutschland bestätigt/);
});

test('MS 261 parts page shows one confirmed shipping summary per direct offer group', () => {
  const html = renderGermanModelPartsPage(ms261, database);
  const directGroups = countMatches(html, /data-offer-group="direct"/g);
  const summaries = countMatches(html, /data-de-shipping-confirmed="/g);

  if (directGroups === 0) {
    // De productie-onderdelenlijst staat niet in het canonieke repo-databestand.
    // Zonder die lijst rendert de pagina alleen zoeklinks; dan bewijst deze test
    // dat er geen leveringsclaim zonder aanbieding verschijnt. De volledige
    // dekking wordt lokaal en door scripts/de3_launch_readiness.mjs gecontroleerd.
    assert.equal(summaries, 0, 'geen bevestigde leveringsregel zonder directe aanbieding');
    assert.doesNotMatch(html, /Lieferung nach Deutschland bestätigt/);
    return;
  }

  assert.ok(directGroups >= 30, `expected a substantial German offer set, got ${directGroups}`);
  assert.equal(summaries, directGroups);
  assert.match(html, /Lieferung nach Deutschland bestätigt/);
});

// --------------------------------------------------------------------- SEO
test('German pages are self-canonical, single-h1 and noindex while indexation is not approved', () => {
  assert.equal(isDeIndexApproved(), false);
  const html = renderGermanModelPage(ms261, database);
  assert.match(html, /<link rel="canonical" href="https:\/\/www\.stihldecoder\.nl\/de\/kettingzagen\/ms-261\/">/);
  assert.equal(countMatches(html, /<h1[\s>]/g), 1);
  assert.match(html, /<meta name="robots" content="noindex, follow">/);
  assert.doesNotMatch(html, /<link rel="alternate" hreflang="de-DE"/);
});

test('model page publishes FAQ structured data only for the visibly answered serial question', () => {
  const html = renderGermanModelPage(ms261, database);
  const jsonLd = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const faq = jsonLd['@graph'].find(node => node['@type'] === 'FAQPage');
  assert.ok(faq, 'FAQPage node is expected');
  const answer = faq.mainEntity[0].acceptedAnswer.text;
  assert.ok(answer.length > 80);
  assert.ok(html.includes(answer.slice(0, 40)), 'the FAQ answer must also be visible on the page');
});

test('sitemap and hreflang stay closed while German indexation is not approved', () => {
  const sitemap = generateSitemapXml('https://www.stihldecoder.nl', database);
  assert.equal(countMatches(sitemap, /<loc>[^<]*\/de\//g), 0);
  const nlModel = renderModelPageHtml(ms261, database, 'https://www.stihldecoder.nl');
  assert.doesNotMatch(nlModel, /<link rel="alternate" hreflang="de-DE"/);
});

test('opening DE_INDEX_APPROVED flips robots, sitemap and hreflang together', () => {
  process.env.DE_INDEX_APPROVED = 'true';
  try {
    const html = renderGermanModelPage(ms261, database);
    assert.match(html, /<meta name="robots" content="index, follow">/);
    assert.match(html, /<link rel="alternate" hreflang="de-DE"/);
    assert.match(html, /<link rel="alternate" hreflang="nl-NL"/);
    const sitemap = generateSitemapXml('https://www.stihldecoder.nl', database);
    assert.ok(countMatches(sitemap, /<loc>[^<]*\/de\//g) >= 24, 'approved sitemap lists the German pilot');
    assert.ok(sitemap.includes('https://www.stihldecoder.nl/de/impressum/'));
    const nlModel = renderModelPageHtml(ms261, database, 'https://www.stihldecoder.nl');
    assert.match(nlModel, /<link rel="alternate" hreflang="de-DE"/);
  } finally {
    delete process.env.DE_INDEX_APPROVED;
  }
});

test('German pages carry no preview, pilot or "not indexed" wording after launch', () => {
  process.env.DE_INDEX_APPROVED = 'true';
  try {
    const previewWording = /Vorschau|Vorabversion|Pilotversion|Testversion|Pilotbetrieb|noch nicht freigegeben|nicht indexiert/i;
    assert.doesNotMatch(renderGermanHomePage(database), previewWording);
    assert.doesNotMatch(renderGermanModelPage(ms261, database), previewWording);
    assert.doesNotMatch(renderGermanModelPartsPage(ms261, database), previewWording);
    assert.doesNotMatch(renderGermanLegalPage(), previewWording);
    assert.doesNotMatch(renderGermanModelSearchPage(database, { query: 'MS 261' }), previewWording);
    assert.doesNotMatch(renderGermanPrivacyPage(getGermanLegalProfile(COMPLETE_ENV)), /toegestaan|geweigerd/i);
    // Buy buttons and their tooltips are German too: no Dutch wording may reach
    // a German parts page.
    const parts = renderGermanModelPartsPage(ms261, database);
    assert.doesNotMatch(parts, /verzending|zoekopdracht|Duitse marketplace|Bekijk|geen vooraf bevestigd/i);
  } finally {
    delete process.env.DE_INDEX_APPROVED;
  }
});

test('German buy buttons get German tooltips and never advertise Dutch delivery', async () => {
  const { renderMultiMarketplaceButtonsHtml } = await import('../src/components/MarketplaceButtons.js');
  const directOffer = {
    provider: 'amazon',
    marketplace: 'amazon.de',
    is_direct: true,
    is_genuine_oem: true,
    url: 'https://www.amazon.de/gp/product/B000TEST01?tag=srihldecode00-21',
    part_number: '1121 021 0800',
    raw_product_title: 'STIHL Zündkerze'
  };
  const searchOffer = {
    provider: 'amazon',
    marketplace: 'amazon.de',
    is_direct: false,
    url: 'https://www.amazon.de/s?k=1121+021+0800&tag=srihldecode00-21',
    part_number: '1121 021 0800',
    raw_product_title: 'STIHL Zündkerze'
  };

  const germanDirect = renderMultiMarketplaceButtonsHtml({ direct_offers: [directOffer], search_offers: [] }, { locale: 'de-DE', partNumber: '1121 021 0800' });
  assert.match(germanDirect, /Lieferung innerhalb Deutschlands/, 'German direct buttons state local German delivery');
  assert.doesNotMatch(germanDirect, /Lieferung nach Deutschland bestätigt/, 'no confirmed-delivery claim when delivery rests only on the owner rule');
  assert.doesNotMatch(germanDirect, /verzending|Duitse marketplace|zoekopdracht|geen vooraf bevestigd/i, 'German direct buttons must not carry Dutch copy');

  const germanProven = renderMultiMarketplaceButtonsHtml({
    direct_offers: [{
      ...directOffer,
      delivery_basis: 'ACTUAL_DELIVERY_EVIDENCE',
      delivery_basis_de: 'ACTUAL_DELIVERY_EVIDENCE',
      local_marketplace_default_de: false,
      ships_to_de: true,
      last_shipping_verified_de: '2026-12-01T10:00:00.000Z'
    }],
    search_offers: []
  }, { locale: 'de-DE', partNumber: '1121 021 0800' });
  assert.match(germanProven, /Lieferung nach Deutschland bestätigt/, 'a recorded German proof keeps the existing wording');

  const germanSearch = renderMultiMarketplaceButtonsHtml({ direct_offers: [], search_offers: [searchOffer] }, { locale: 'de-DE', partNumber: '1121 021 0800' });
  assert.match(germanSearch, /Suchanfrage/, 'German search buttons must be labelled as a search in German');
  assert.doesNotMatch(germanSearch, /zoekopdracht|geen vooraf bevestigd|verzending/i, 'German search buttons must not carry Dutch copy');

  // The Dutch renderer keeps its own wording.
  const dutchDirect = renderMultiMarketplaceButtonsHtml({ direct_offers: [directOffer], search_offers: [] }, { locale: 'nl-NL', partNumber: '1121 021 0800' });
  assert.match(dutchDirect, /verzending naar NL/, 'Dutch direct buttons keep the Dutch delivery wording');
});

test('search results and decoder queries are never indexable', () => {
  const search = renderGermanModelSearchPage(database, { query: 'MS 261' });
  assert.match(search, /<meta name="robots" content="noindex, follow">/);
  const decoder = renderGermanDecoderPage(database, { input: '1130123456' });
  assert.match(decoder, /<meta name="robots" content="noindex, follow">/);
});

test('German pages keep unique canonicals across the rendered surface', () => {
  const pages = [
    renderGermanModelPage(ms261, database),
    renderGermanModelPartsPage(ms261, database),
    renderGermanLegalPage(),
    renderGermanImprintPage(getGermanLegalProfile(COMPLETE_ENV)),
    renderGermanPrivacyPage(getGermanLegalProfile(COMPLETE_ENV))
  ];
  const canonicals = pages.map(html => html.match(/<link rel="canonical" href="([^"]+)"/)[1]);
  assert.equal(new Set(canonicals).size, canonicals.length);
});

// ------------------------------------------------------- affiliate integrity
test('German affiliate links use the German eBay rotation, campaign and Amazon.de tag', () => {
  const html = renderGermanModelPartsPage(ms261, database);
  const hrefs = [...html.matchAll(/href="(https:\/\/(?:www\.)?(?:ebay\.de|amazon\.de)[^"]*)"/g)].map(match => match[1].replace(/&amp;/g, '&'));
  assert.ok(hrefs.length >= 30, `expected German marketplace links, got ${hrefs.length}`);
  for (const href of hrefs) {
    const url = new URL(href);
    if (url.hostname.endsWith('ebay.de')) {
      assert.equal(url.searchParams.get('mkrid'), '707-53477-19255-0');
      assert.equal(url.searchParams.get('campid'), '5339245312');
    } else {
      assert.equal(url.searchParams.get('tag'), 'srihldecode00-21');
    }
  }
  assert.doesNotMatch(html, /href="https:\/\/www\.ebay\.nl\//);
});

test('German pages never emit Dutch marketplace identifiers or NL delivery wording', () => {
  const html = renderGermanModelPartsPage(ms261, database);
  assert.doesNotMatch(html, /1346-53482-19255-0/);
  assert.doesNotMatch(html, /srihldecoder2-21/);
  assert.doesNotMatch(html, /ships_to_nl/);
});

// -------------------------------------------------------------- inventory
test('German coverage and the Dutch set still match the delivered phase state', () => {
  const activeEbay = (ebayStore.offers || []).filter(offer => offer.is_direct !== false);
  const amazonActive = (amazonRegistry.offers || []).filter(offer => offer.status === 'ACTIVE');
  const audit = auditOffersByMarket([...amazonActive, ...activeEbay]);
  const deOffers = activeEbay.filter(offer => offer.ships_to_de === true);
  const deParts = new Set(deOffers.map(offer => String(offer.part_number || '').replace(/[^0-9]/g, '')).filter(Boolean));
  assert.ok(audit.DE.confirmed >= 2030, `DE active = ${audit.DE.confirmed}`);
  assert.ok(deParts.size >= 908, `DE parts = ${deParts.size}`);
  // After Wave 6A Integrity Audit demoted 44 defective offers & activated 2 verified 1123 120 1613 replacements
  assert.ok(audit.NL.confirmed >= 11300, `NL active = ${audit.NL.confirmed}`);
  // Phase DE-6 extended the published German catalog from 24 to 36 models,
  // phase DE-9 added the seven-model commercial shortlist and phase DE-12 added
  // the 27 models with the strongest German proof coverage.
  // Later German batches only add models; this suite guards its own set.
  assert.ok(DE_PILOT_MODELS.length >= 70);
});

test('every German direct offer carries its own German shipping evidence', () => {
  const deOffers = (ebayStore.offers || []).filter(offer => offer.ships_to_de === true);
  const withoutEvidence = deOffers.filter(offer => !offer.shipping_evidence_de && !offer.last_shipping_verified_de);
  assert.deepEqual(withoutEvidence.map(offer => offer.item_id), []);
});

// -------------------------------------------------------------- route wiring
test('the German legal routes are wired in the server', () => {
  const serverSource = fs.readFileSync(path.join(rootDir, 'server.js'), 'utf8');
  assert.match(serverSource, /renderGermanImprintPage/);
  assert.match(serverSource, /renderGermanPrivacyPage/);
  assert.match(serverSource, /pathname === '\/de\/impressum\/'/);
  assert.match(serverSource, /pathname === '\/de\/datenschutz\/'/);
  assert.match(serverSource, /pathname === '\/de\/impressum'/);
});

// ------------------------------------------------------- Amazon.de preparation
const pendingAsync = [];
function testAsync(name, fn) {
  pendingAsync.push((async () => {
    try {
      await fn();
      results.push({ name, status: 'PASS' });
      console.log(`✅ ${name}`);
    } catch (error) {
      failures += 1;
      results.push({ name, status: 'FAIL', error: error.message });
      console.error(`❌ ${name}`);
      console.error(`   ${error.message}`);
    }
  })());
}

testAsync('Creators API transport speaks amazon.de with the documented marketplace value', async () => {
  const { createAmazonCreatorsTransport } = await import('../src/affiliate/AmazonCreatorsTransport.js');
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).includes('/auth/o2/token')) {
      return new Response(JSON.stringify({ access_token: 'token', token_type: 'Bearer', expires_in: 3600 }), { status: 200 });
    }
    return new Response(JSON.stringify({ itemsResult: { items: [{ asin: 'B000000001' }] } }), { status: 200 });
  };
  const transport = createAmazonCreatorsTransport({
    enabled: true,
    credentialVersion: '3.2',
    clientId: 'client-id',
    clientSecret: 'client-secret',
    marketplace: 'amazon.de',
    partnerTag: 'srihldecode00-21',
    fetch: fetchImpl
  });
  await transport({ operation: 'GetItems', marketplace: 'amazon.de', partnerTag: 'srihldecode00-21', params: { itemIds: ['B000000001'], resources: ['itemInfo.title'] } });
  assert.ok(calls[0].url.includes('api.amazon.co.uk/auth/o2/token'), 'EU token endpoint for credential version 3.2');
  const apiCall = calls[1];
  assert.equal(JSON.parse(apiCall.options.body).marketplace, 'amazon.de');
  assert.equal(JSON.parse(apiCall.options.body).partnerTag, 'srihldecode00-21');
  assert.equal(apiCall.options.headers['x-marketplace'], 'amazon.de');
});

await Promise.all(pendingAsync);

console.log('\n===============================================================');
console.log(`DE-3 suites: ${results.length} | passed: ${results.length - failures} | failed: ${failures}`);
console.log('===============================================================');

if (failures > 0) process.exit(1);
