/**
 * tests/wave8_commercial_reconciliation.test.js
 *
 * Wave 8 — the commercial measurement must match what the site really publishes.
 *
 *   1. The boot bootstrap streams the committed archive into the persistent
 *      store, adds only missing records, keeps what is already there, and
 *      verifies the number of ACTIVE offers after the write.
 *   2. One publication gate decides whether a stored offer may be shown; a
 *      wrongly campaigned or unproven record fails closed.
 *   3. The database monitor reports both numbers: ACTIVE rows in the store and
 *      the offers that actually pass that publication gate.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.EBAY_EPN_CAMPAIGN_ID = '5339245312';
process.env.EBAY_CLIENT_ID = process.env.EBAY_CLIENT_ID || 'wave8-client';
process.env.EBAY_CLIENT_SECRET = process.env.EBAY_CLIENT_SECRET || 'wave8-secret';

const { reconcileEbayStoreFromArchive } = await import('../src/affiliate/EbayStoreBootstrap.js');
const { loadEbayOfferStore, saveEbayOfferStore } = await import('../src/affiliate/EbayOfferStore.js');
const { selectPublishableEbayOffer } = await import('../src/affiliate/EbayAffiliateProvider.js');
const { collectDatabaseMonitorStats } = await import('../src/databaseMonitor.js');

const CAMPAIGN = '5339245312';

const makeOffer = (part, itemId, marketplace, overrides = {}) => ({
  part_number: part,
  item_id: itemId,
  marketplace,
  decision: 'ACCEPT',
  status: 'ACTIVE',
  match_type: 'EXACT_MPN',
  title: `STIHL ${part}`,
  ships_to_nl: true,
  shipping_status: 'SHIPS_TO_NL_CONFIRMED',
  item_price: 10,
  shipping_cost_nl: 5,
  currency: 'EUR',
  itemAffiliateWebUrl: `https://www.ebay.nl/itm/${String(itemId).replace(/\D/g, '')}?campid=${CAMPAIGN}`,
  affiliate_url: `https://www.ebay.nl/itm/${String(itemId).replace(/\D/g, '')}?campid=${CAMPAIGN}`,
  checked_at: new Date().toISOString(),
  ...overrides
});

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wave8-commercial-'));

test('Wave 8 — 1. bootstrap adds only missing committed offers and verifies the result', () => {
  const dir = tmpDir();
  const archivePath = path.join(dir, 'archive.json');
  const storePath = path.join(dir, 'store', 'ebay_offers.json');

  saveEbayOfferStore(archivePath, [
    makeOffer('11226642200', 'v1|1|0', 'EBAY_DE'),
    makeOffer('00007912009', 'v1|2|0', 'EBAY_NL')
  ], { campaignId: CAMPAIGN });
  saveEbayOfferStore(storePath, [makeOffer('00007912009', 'v1|2|0', 'EBAY_NL')], { campaignId: CAMPAIGN });

  const result = reconcileEbayStoreFromArchive({ archivePath, storePath, campaignId: CAMPAIGN });
  assert.equal(result.applied, true);
  assert.equal(result.added, 1, 'only the missing offer is added');
  assert.equal(result.rejected, 0);
  assert.equal(result.verified, true, 'the bootstrap must verify the store after writing');
  assert.equal(result.verified_active_after, 2);

  const stored = loadEbayOfferStore(storePath).offers.map((offer) => offer.part_number).sort();
  assert.deepEqual(stored, ['00007912009', '11226642200'], 'an existing offer is never removed');

  const second = reconcileEbayStoreFromArchive({ archivePath, storePath, campaignId: CAMPAIGN });
  assert.equal(second.applied, false);
  assert.equal(second.reason, 'ALREADY_IN_SYNC');
});

test('Wave 8 — 2. a rejected committed record is counted and never written', () => {
  const dir = tmpDir();
  const archivePath = path.join(dir, 'archive.json');
  const storePath = path.join(dir, 'store', 'ebay_offers.json');
  const broken = makeOffer('11226642200', 'v1|1|0', 'EBAY_DE', {
    itemAffiliateWebUrl: 'https://www.ebay.nl/itm/1?campid=999',
    affiliate_url: 'https://www.ebay.nl/itm/1?campid=999'
  });
  fs.mkdirSync(path.dirname(archivePath), { recursive: true });
  fs.writeFileSync(archivePath, JSON.stringify({
    schema_version: '1.0.0',
    campaign_id: CAMPAIGN,
    updated_at: new Date().toISOString(),
    offers: [broken]
  }), 'utf8');

  const result = reconcileEbayStoreFromArchive({ archivePath, storePath, campaignId: CAMPAIGN });
  assert.equal(result.added, 0);
  assert.equal(result.rejected, 1);
  assert.equal(loadEbayOfferStore(storePath).offers.length, 0);
});

test('Wave 8 — 3. the publication gate fails closed and accepts a fully proven offer', () => {
  const valid = makeOffer('11226642200', 'v1|3|0', 'EBAY_NL');
  const published = selectPublishableEbayOffer(valid, '11226642200');
  assert.ok(published, 'a proven offer must be publishable');
  assert.equal(published.link_type, 'DIRECT_EBAY_ITEM');
  assert.equal(published.marketplace, 'ebay.nl');

  const misCampaign = { ...valid, affiliate_url: 'https://www.ebay.nl/itm/3?campid=999' };
  assert.equal(selectPublishableEbayOffer(misCampaign, '11226642200'), null, 'wrong campaign id must fail closed');

  const review = { ...valid, decision: 'REVIEW' };
  assert.equal(selectPublishableEbayOffer(review, '11226642200'), null, 'a REVIEW record is never published');

  const noShipping = { ...valid, ships_to_nl: false, ships_to_de: false, shipping_status: null };
  assert.equal(selectPublishableEbayOffer(noShipping, '11226642200'), null, 'unproven shipping must fail closed');
});

test('Wave 8 — 4. the monitor reports store ACTIVE rows and truly published offers separately', () => {
  const dir = tmpDir();
  const affiliateDir = path.join(dir, 'affiliate');
  fs.mkdirSync(affiliateDir, { recursive: true });
  const storePath = path.join(affiliateDir, 'ebay_offers.json');
  // Written directly, because the store writer would already reject the
  // mis-campaigned row. The monitor must not count it as published.
  fs.writeFileSync(storePath, JSON.stringify({
    schema_version: '1.0.0',
    campaign_id: CAMPAIGN,
    updated_at: new Date().toISOString(),
    offers: [
      makeOffer('11226642200', 'v1|4|0', 'EBAY_NL'),
      makeOffer('00007912009', 'v1|5|0', 'EBAY_NL', { affiliate_url: 'https://www.ebay.nl/itm/5?campid=999' })
    ]
  }, null, 2), 'utf8');

  const previousDir = process.env.AFFILIATE_DATA_DIR;
  process.env.AFFILIATE_DATA_DIR = dir;
  try {
    const stats = collectDatabaseMonitorStats({ models: [] }, { cache: false });
    assert.equal(stats.ebayActiveOffers, 2, 'both rows are ACTIVE in the store');
    assert.equal(stats.ebayPublishedOffers, 1, 'only one row passes the publication gate');
    assert.ok(stats.ebayPublishedUniquePartCount <= stats.ebayActiveUniquePartCount);
    assert.ok(stats.publishedUniquePartsWithBuyOption <= stats.uniquePartsWithBuyOption);
  } finally {
    if (previousDir === undefined) delete process.env.AFFILIATE_DATA_DIR;
    else process.env.AFFILIATE_DATA_DIR = previousDir;
  }
});
