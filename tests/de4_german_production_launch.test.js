/**
 * tests/de4_german_production_launch.test.js
 *
 * Phase DE-4 — regression tests for the German production launch tooling:
 *  - the datastore sync only adds German shipping evidence and never deletes,
 *  - German affiliate link auditing catches mixed marketplaces/parameters,
 *  - the German coverage numbers describe the store the site actually serves,
 *  - the mobile consent notice cannot cover half the screen.
 *
 * Run: node tests/de4_german_production_launch.test.js
 */

import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const {
  planGermanEvidenceSync,
  applyGermanEvidenceSync,
  auditGermanAffiliateLinks,
  isNoindex,
  countConfirmedShippingProofs,
  countDirectOfferGroups,
  countAlternateLinks,
  getCanonical,
  DE_EBAY_MKRID,
  EPN_CAMPAIGN_ID,
  DE_AMAZON_TAG
} = await import('../scripts/de4_production_verification.mjs');

const results = [];
let failures = 0;

function test(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`✅ ${name}`);
  } catch (error) {
    failures += 1;
    results.push({ name, ok: false, error: error.message });
    console.error(`❌ ${name}`);
    console.error(`   ${error.message}`);
  }
}

function deOffer(itemId, partNumber = '00006421239') {
  return {
    part_number: partNumber,
    item_id: itemId,
    marketplace: 'EBAY_DE',
    marketplace_id: 'EBAY_DE',
    status: 'ACTIVE',
    ships_to_de: true,
    shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
    shipping_evidence_de: { source: 'BROWSE_DELIVERY_COUNTRY_FILTER', confirmed: true },
    last_shipping_verified_de: '2026-12-05T22:20:54.527Z',
    de_activation: { source: 'DE-2B' },
    affiliate_url: 'https://www.ebay.de/itm/1?_skw=x&mkevt=1&mkrid=707-53477-19255-0&campid=5339245312',
    item_price: 17.25
  };
}

function plainOffer(itemId) {
  return {
    part_number: '00006421239',
    item_id: itemId,
    marketplace: 'EBAY_DE',
    marketplace_id: 'EBAY_DE',
    status: 'ACTIVE',
    ships_to_de: false,
    affiliate_url: 'https://www.ebay.de/itm/1?_skw=x',
    item_price: 19.99
  };
}

const source = { offers: [deOffer('A|1|0'), deOffer('B|2|0')] };

// ------------------------------------------------------------ datastore sync
test('sync adds German evidence for offers missing from the production store', () => {
  const plan = planGermanEvidenceSync(source, { offers: [] });
  assert.equal(plan.added.length, 2);
  assert.equal(plan.patched.length, 0);
  assert.equal(plan.changed, 2);
});

test('sync patches only the evidence fields of an unconfirmed production offer', () => {
  const target = { offers: [plainOffer('A|1|0'), plainOffer('C|3|0')] };
  const plan = planGermanEvidenceSync(source, target);
  assert.equal(plan.added.length, 1, 'B is missing and may be added');
  assert.equal(plan.patched.length, 1);
  assert.deepEqual(Object.keys(plan.patched[0].fields).sort(), [
    'de_activation',
    'last_shipping_verified_de',
    'shipping_evidence_de',
    'shipping_status_de',
    'ships_to_de'
  ]);

  const merged = applyGermanEvidenceSync(target, plan);
  const patched = merged.offers.find(offer => offer.item_id === 'A|1|0');
  assert.equal(patched.ships_to_de, true);
  assert.equal(patched.item_price, 19.99, 'price from production must be preserved');
  assert.equal(patched.affiliate_url, 'https://www.ebay.de/itm/1?_skw=x', 'affiliate URL from production must be preserved');
  assert.equal(merged.offers.find(offer => offer.item_id === 'C|3|0').ships_to_de, false,
    'an unrelated production offer must not be confirmed');
});

test('sync never deletes offers and leaves existing confirmations untouched', () => {
  const target = { offers: [deOffer('A|1|0'), plainOffer('C|3|0')] };
  const plan = planGermanEvidenceSync(source, target);
  assert.equal(plan.patched.length, 0);
  assert.equal(plan.alreadyConfirmed, 1);
  const merged = applyGermanEvidenceSync(target, plan);
  assert.equal(merged.offers.length, target.offers.length + plan.added.length);
  assert.ok(merged.offers.some(offer => offer.item_id === 'C|3|0'));
});

test('sync metrics report the merged German coverage', () => {
  const merged = applyGermanEvidenceSync({ offers: [plainOffer('A|1|0')], metrics: { total: 1 } }, planGermanEvidenceSync(source, { offers: [plainOffer('A|1|0')] }));
  assert.equal(merged.metrics.ships_to_de, 2);
  assert.equal(merged.metrics.total, 2);
});

test('a store without German offers yields an empty plan instead of throwing', () => {
  const plan = planGermanEvidenceSync({ offers: [] }, { offers: [] });
  assert.equal(plan.changed, 0);
  assert.equal(plan.sourceConfirmed, 0);
});

// -------------------------------------------------------- affiliate auditing
test('German affiliate audit accepts the German rotation, campaign and Amazon.de tag', () => {
  const html = `
    <a href="https://www.ebay.de/itm/296803077798?mkevt=1&mkcid=1&mkrid=${DE_EBAY_MKRID}&campid=${EPN_CAMPAIGN_ID}&toolid=10049">eBay</a>
    <a href="https://amazon.de/s?k=STIHL+0000+642+1239&tag=${DE_AMAZON_TAG}">Amazon</a>`;
  const audit = auditGermanAffiliateLinks(html);
  assert.equal(audit.ebayDe, 1);
  assert.equal(audit.amazonDe, 1);
  assert.equal(audit.ok, true);
});

test('German affiliate audit rejects Dutch hosts, Dutch tags and a wrong marketplace rotation', () => {
  const html = `
    <a href="https://www.ebay.nl/itm/1?mkrid=1346-53482-19255-0&campid=${EPN_CAMPAIGN_ID}">NL</a>
    <a href="https://www.ebay.de/itm/2?mkrid=1346-53482-19255-0&campid=${EPN_CAMPAIGN_ID}">wrong rotation</a>
    <a href="https://amazon.de/s?k=x&tag=srihldecoder2-21">wrong tag</a>
    <a href="https://amazon.nl/s?k=x&tag=srihldecoder2-21">NL amazon</a>`;
  const audit = auditGermanAffiliateLinks(html);
  assert.equal(audit.ok, false);
  assert.equal(audit.ebayNl, 1);
  assert.equal(audit.amazonNl, 1);
  assert.equal(audit.wrongEbayerRotation.length, 1);
  assert.equal(audit.wrongAmazonTag.length, 1);
});

test('shipping proof and offer group counters see the rendered German markup', () => {
  const html = `
    <div data-offer-group="direct"></div><div data-offer-group="direct"></div>
    <p data-de-shipping-confirmed="1">Lieferung nach Deutschland bestätigt</p>
    <p data-de-shipping-confirmed="1">Lieferung nach Deutschland bestätigt</p>
    <p data-de-shipping-unconfirmed="1">nicht bestätigt</p>`;
  assert.equal(countDirectOfferGroups(html), 2);
  assert.equal(countConfirmedShippingProofs(html), 2);
});

test('noindex is recognised from the meta tag and from the response header', () => {
  assert.equal(isNoindex('<meta name="robots" content="noindex, follow">'), true);
  assert.equal(isNoindex('<html>', { 'x-robots-tag': 'noindex, follow' }), true);
  assert.equal(isNoindex('<meta name="robots" content="index, follow">'), false);
});

test('canonical and alternate counters ignore language-switch anchors', () => {
  const html = `
    <link rel="canonical" href="https://www.stihldecoder.nl/de/kettingzagen/ms-260/">
    <a href="/kettingzagen/ms-260/" hreflang="nl-NL" lang="nl">Nederlands</a>`;
  assert.equal(getCanonical(html), 'https://www.stihldecoder.nl/de/kettingzagen/ms-260/');
  assert.equal(countAlternateLinks(html), 0, 'a language-switch anchor is not a head alternate');
});

// ------------------------------------------- coverage numbers follow the store
test('a runtime store without German evidence is completed by the read-only fallback', async () => {
  const { collectGermanPilotStats, resetGermanPilotStatsCache } = await import('../src/i18n/dePilotStats.js');
  const repositoryStore = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'affiliate', 'ebay_offers.json'), 'utf8'));

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'de4-stats-'));
  const storeDir = path.join(tempDir, 'affiliate');
  fs.mkdirSync(storeDir, { recursive: true });
  fs.writeFileSync(path.join(storeDir, 'ebay_offers.json'), JSON.stringify({
    ...repositoryStore,
    offers: (repositoryStore.offers || []).map(offer => ({ ...offer, ships_to_de: false }))
  }));

  const previousDir = process.env.AFFILIATE_DATA_DIR;
  const previousSwitch = process.env.DE_REPOSITORY_EVIDENCE_FALLBACK;
  process.env.AFFILIATE_DATA_DIR = tempDir;
  try {
    delete process.env.DE_REPOSITORY_EVIDENCE_FALLBACK;
    resetGermanPilotStatsCache();
    const withFallback = collectGermanPilotStats({});
    assert.ok(withFallback.offers, 'coverage must be available');
    assert.equal(withFallback.offers.DE.confirmed, 2031,
      'the verified repository evidence must be counted, because the pages can serve it');

    process.env.DE_REPOSITORY_EVIDENCE_FALLBACK = 'false';
    resetGermanPilotStatsCache();
    const withoutFallback = collectGermanPilotStats({});
    assert.equal(withoutFallback.offers.DE.confirmed, 0,
      'with the fallback switched off, a store without German evidence must not claim confirmed offers');
  } finally {
    if (previousDir === undefined) delete process.env.AFFILIATE_DATA_DIR;
    else process.env.AFFILIATE_DATA_DIR = previousDir;
    if (previousSwitch === undefined) delete process.env.DE_REPOSITORY_EVIDENCE_FALLBACK;
    else process.env.DE_REPOSITORY_EVIDENCE_FALLBACK = previousSwitch;
    resetGermanPilotStatsCache();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  const statsWithRepository = collectGermanPilotStats({});
  assert.ok(statsWithRepository.offers.DE.confirmed >= 2031,
    `repository store keeps its confirmed German offers, got ${statsWithRepository.offers.DE.confirmed}`);
});

// ------------------------------------ repository evidence fallback (DE-4B)
function germanOffer(overrides = {}) {
  const confirmedAt = overrides.confirmed_at || new Date().toISOString();
  return {
    part_number: '00006421239',
    item_id: 'v1|296803077798|0',
    marketplace: 'EBAY_DE',
    marketplace_id: 'EBAY_DE',
    status: 'ACTIVE',
    decision: 'ACCEPT',
    title: 'STIHL Kraftstofftankdeckel 0000 642 1239',
    affiliate_url: `https://www.ebay.de/itm/296803077798?mkrid=${DE_EBAY_MKRID}&campid=${EPN_CAMPAIGN_ID}`,
    ships_to_de: true,
    shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
    shipping_evidence_de: { source: 'BROWSE_DELIVERY_COUNTRY_FILTER', delivery_country: 'DE', confirmed: true, confirmed_at: confirmedAt },
    last_shipping_verified_de: confirmedAt,
    ...overrides
  };
}

test('German evidence is only accepted when the whole chain is present and fresh', async () => {
  const { hasValidGermanEvidence } = await import('../src/affiliate/GermanRepositoryEvidence.js');
  const now = Date.parse('2026-12-07T00:00:00Z');
  assert.equal(hasValidGermanEvidence(germanOffer(), now), true);
  assert.equal(hasValidGermanEvidence(germanOffer({ confirmed_at: '2026-10-01T00:00:00Z' }), now), false,
    'evidence older than 30 days must not be republished as confirmed');
  assert.equal(hasValidGermanEvidence(germanOffer({ shipping_evidence_de: { delivery_country: 'NL', confirmed: true, confirmed_at: new Date(now).toISOString(), last: null } }), now), false);
  assert.equal(hasValidGermanEvidence(germanOffer({ shipping_status_de: 'NEEDS_EVIDENCE' }), now), false);
  assert.equal(hasValidGermanEvidence(germanOffer({ ships_to_de: false }), now), false);
  assert.equal(hasValidGermanEvidence(germanOffer({ marketplace: 'EBAY_NL' }), now), false);
  assert.equal(hasValidGermanEvidence(germanOffer({ decision: 'REVIEW' }), now), false);
  assert.equal(hasValidGermanEvidence(germanOffer({ last_shipping_verified_de: '2026-12-01T00:00:00Z' }), now), false,
    'timestamps that disagree are not proof');
});

test('the fallback map merge confirms a stored offer without touching its Dutch facts', async () => {
  const { mergeGermanEvidenceIntoOfferMap } = await import('../src/affiliate/GermanRepositoryEvidence.js');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'de4-fallback-'));
  const storeDir = path.join(tempDir, 'affiliate');
  fs.mkdirSync(storeDir, { recursive: true });
  const storePath = path.join(storeDir, 'ebay_offers.json');
  fs.writeFileSync(storePath, JSON.stringify({ offers: [] }));

  const stored = {
    part_number: '00006421239',
    item_id: 'v1|296803077798|0',
    marketplace: 'EBAY_DE',
    marketplace_id: 'EBAY_DE',
    status: 'ACTIVE',
    decision: 'ACCEPT',
    title: 'STIHL Kraftstofftankdeckel',
    item_price: 19.99,
    affiliate_url: 'https://www.ebay.de/itm/296803077798?mkrid=707-53477-19255-0&campid=5339245312&toolid=10049',
    ships_to_de: false,
    ships_to_nl: true,
    shipping_status: 'CONFIRMED'
  };

  const map = new Map([['00006421239', [stored]]]);
  const result = mergeGermanEvidenceIntoOfferMap(map, { storePath });
  const merged = result.map.get('00006421239')[0];
  assert.equal(merged.ships_to_de, true);
  assert.equal(merged.shipping_status_de, 'SHIPS_TO_DE_CONFIRMED');
  assert.equal(merged.item_price, 19.99, 'the stored price must be kept');
  assert.equal(merged.ships_to_nl, true, 'the Dutch fact must be kept');
  assert.equal(merged.de_activation.evidence_source, 'REPOSITORY_EVIDENCE_FALLBACK');

  assert.equal(mergeGermanEvidenceIntoOfferMap(new Map(), { storePath }).confirmed, 0,
    'an empty store must not be populated by the fallback');
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('the fallback stays off when the active store is the repository store itself', async () => {
  const { mergeGermanEvidenceIntoOfferMap, isRuntimeStore } = await import('../src/affiliate/GermanRepositoryEvidence.js');
  assert.equal(isRuntimeStore(path.join(rootDir, 'data', 'affiliate', 'ebay_offers.json')), false);
  const map = new Map([['00006421239', [{ item_id: 'x', part_number: '00006421239', ships_to_de: false }]]]);
  const result = mergeGermanEvidenceIntoOfferMap(map, { storePath: path.join(rootDir, 'data', 'affiliate', 'ebay_offers.json') });
  assert.equal(result.confirmed, 0);
});

// ------------------------------------------------- mobile consent readability
test('the consent notice is height-capped so it cannot hide the mobile page', () => {
  const source = fs.readFileSync(path.join(rootDir, 'src', 'components', 'SiteAnalytics.js'), 'utf8');
  assert.match(source, /max-height:45vh/);
  assert.match(source, /overflow-y:auto/);
  const injector = fs.readFileSync(path.join(rootDir, 'src', 'components', 'SiteAnalyticsInjector.js'), 'utf8');
  assert.match(injector, /SiteAnalytics\.js\?v=phase119-1/, 'the cache-busting version must move with the change');
});

console.log('===============================================================');
console.log(`DE-4 suites: ${results.length} | passed: ${results.length - failures} | failed: ${failures}`);
console.log('===============================================================');
process.exit(failures > 0 ? 1 : 0);
