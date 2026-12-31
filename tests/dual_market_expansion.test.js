import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  NL_POSTCODE,
  DE_POSTCODE,
  extractShippingCostForCountry,
  buildCountryShippingUpdate,
  applyDualMarketShipping,
  buildCrossMarketEbayOffer,
  planDualMarketEbayExpansion
} from '../src/affiliate/DualMarketShipping.js';
import {
  EbayBrowseApiClient,
  NL_REFERENCE_ZIP,
  DE_REFERENCE_ZIP
} from '../src/affiliate/EbayBrowseApiClient.js';
import { toCanonicalEbayOffer, ebayOfferKey, saveEbayOfferStore, loadEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';
import { reconcileEbayStoreFromArchive } from '../src/affiliate/EbayStoreBootstrap.js';
import {
  collectDatabaseMonitorStats,
  collectBuyablePartsSnapshot,
  selectPublishableMarketEbayRows
} from '../src/databaseMonitor.js';
import { renderDatabaseMonitorHtml } from '../src/components/DatabaseMonitorTemplate.js';
import { evaluateMarketShipping } from '../src/affiliate/MarketContext.js';
import { DE_SHIPPING_STATUS } from '../src/affiliate/DeMarketActivation.js';
import { EbayAffiliateProvider } from '../src/affiliate/EbayAffiliateProvider.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { getPartAffiliateOffers } from '../src/search/IntelligentPartsSearchEngine.js';

const CAMPAIGN = '5339245312';
const NL_URL = `https://www.ebay.nl/itm/186495796058?mkcid=1&mkrid=1346-53482-19255-0&campid=${CAMPAIGN}&toolid=10049`;
const DE_URL = `https://www.ebay.de/itm/186495796058?mkcid=1&mkrid=707-53477-19255-0&campid=${CAMPAIGN}&toolid=10049`;

test('EbayBrowseApiClient always includes country-specific reference postcodes (NL 1017AB, DE 10115)', () => {
  process.env.EBAY_ENABLED = 'true';
  process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
  assert.equal(NL_REFERENCE_ZIP, NL_POSTCODE);
  assert.equal(DE_REFERENCE_ZIP, DE_POSTCODE);

  const client = new EbayBrowseApiClient({ mockToken: 'mock', fetchFn: async () => ({ ok: true, json: async () => ({}) }) });
  const nlCtx = client.buildEndUserContext('NL');
  const deCtx = client.buildEndUserContext('DE');
  assert.ok(nlCtx.includes(`country%3DNL%2Czip%3D${NL_POSTCODE}`));
  assert.ok(deCtx.includes(`country%3DDE%2Czip%3D${DE_POSTCODE}`));
});

test('NL confirmation never implies DE confirmation, and per-country shipping/cost/evidence/URLs stay isolated', () => {
  const nlPatch = buildCountryShippingUpdate({
    country: 'NL',
    marketplace: 'EBAY_NL',
    confirmed: true,
    shippingCost: 7.95,
    destinations: ['NL'],
    evidence: { source: 'BROWSE_DELIVERY_COUNTRY_FILTER', confirmed: true },
    verifiedAt: '2026-12-10T10:00:00.000Z',
    affiliateUrl: NL_URL
  });

  const nlOffer = applyDualMarketShipping({
    part_number: '11231201612',
    item_id: 'v1|186495796058|0',
    marketplace: 'EBAY_NL',
    status: 'ACTIVE',
    decision: 'ACCEPT',
    match_type: 'EXACT_MPN',
    title: 'STIHL Luchtfilter 1123 120 1612',
    affiliate_url: NL_URL,
    itemAffiliateWebUrl: NL_URL
  }, { nlPatch });

  assert.equal(evaluateMarketShipping(nlOffer, 'NL').confirmed, true);
  assert.equal(evaluateMarketShipping(nlOffer, 'DE').confirmed, false);
  assert.equal(nlOffer.shipping_cost_nl, 7.95);
  assert.equal(nlOffer.affiliate_url_nl, NL_URL);

  const dePatch = buildCountryShippingUpdate({
    country: 'DE',
    marketplace: 'EBAY_DE',
    confirmed: true,
    status: DE_SHIPPING_STATUS.CONFIRMED,
    shippingCost: 4.9,
    destinations: ['DE'],
    evidence: { source: 'BROWSE_DELIVERY_COUNTRY_FILTER', confirmed: true },
    verifiedAt: '2026-12-13T00:10:00.000Z',
    affiliateUrl: DE_URL
  });

  const projectedDe = buildCrossMarketEbayOffer(nlOffer, {
    targetMarketplace: 'EBAY_DE',
    affiliateUrl: DE_URL,
    targetShippingPatch: dePatch,
    campaignId: CAMPAIGN
  });

  assert.ok(projectedDe);
  assert.equal(projectedDe.marketplace, 'EBAY_DE');
  assert.equal(projectedDe.match_type, 'EXACT_MPN');
  assert.equal(projectedDe.ships_to_nl, true);
  assert.equal(projectedDe.ships_to_de, true);
  assert.equal(projectedDe.shipping_cost_nl, 7.95);
  assert.equal(projectedDe.shipping_cost_de, 4.9);
  assert.equal(projectedDe.last_shipping_verified_nl, '2026-12-10T10:00:00.000Z');
  assert.equal(projectedDe.last_shipping_verified_de, '2026-12-13T00:10:00.000Z');
  assert.equal(projectedDe.affiliate_url_nl, NL_URL);
  assert.equal(projectedDe.affiliate_url_de, DE_URL);
  assert.notEqual(
    ebayOfferKey(nlOffer.item_id, nlOffer.marketplace, nlOffer.part_number),
    ebayOfferKey(projectedDe.item_id, projectedDe.marketplace, projectedDe.part_number)
  );

  // Wrong affiliate URL for DE must fail closed
  const badProjection = buildCrossMarketEbayOffer(nlOffer, {
    targetMarketplace: 'EBAY_DE',
    affiliateUrl: NL_URL,
    targetShippingPatch: dePatch,
    campaignId: CAMPAIGN
  });
  assert.equal(badProjection, null);

  // Canonical normalizer preserves both NL and DE metadata
  const canonical = toCanonicalEbayOffer(projectedDe, { campaignId: CAMPAIGN });
  assert.ok(canonical);
  assert.equal(canonical.shipping_cost_de, 4.9);
  assert.equal(canonical.affiliate_url_de, DE_URL);
  assert.equal(canonical.affiliate_url_nl, NL_URL);
});

test('extractShippingCostForCountry & planDualMarketEbayExpansion reuse stored data first', () => {
  const opts = extractShippingCostForCountry([
    { shippingServiceCode: 'Internationaler Versand', shippingCost: { value: '8.50' }, shipToLocations: { regionIncluded: [{ regionName: 'Europe' }, { regionName: 'DE' }] } },
    { shippingServiceCode: 'DHL', shippingCost: { value: '5.40' } }
  ], 'DE');
  assert.equal(opts.cost, 5.4);
  assert.equal(opts.hasInternationalHint, true);
  assert.equal(opts.explicitlyExcluded, false);

  const plan = planDualMarketEbayExpansion([
    {
      part_number: '11231201612',
      item_id: 'v1|1|0',
      marketplace: 'EBAY_NL',
      seller_name: 'dual-seller',
      status: 'ACTIVE',
      decision: 'ACCEPT',
      ships_to_nl: true,
      shipping_status: 'SHIPS_TO_NL_CONFIRMED'
    },
    {
      part_number: '00006421239',
      item_id: 'v1|2|0',
      marketplace: 'EBAY_DE',
      seller_name: 'dual-seller',
      status: 'ACTIVE',
      decision: 'ACCEPT',
      ships_to_nl: true,
      shipping_status: 'SHIPS_TO_NL_CONFIRMED'
    }
  ], { priorityParts: new Set(['00006421239']) });

  assert.equal(plan.totals.dual_market_sellers, 1);
  assert.equal(plan.totals.direct_ebay_de_missing_de_check, 1);
  assert.equal(plan.totals.ebay_nl_offers_eligible_for_de_check, 1);
  assert.equal(plan.direct_ebay_de_queue[0].isGsc, true);
});

test('Database Monitor computes and renders NL, DE, Both, NL-only, DE-only, and cross-border coverage', () => {
  const stats = collectDatabaseMonitorStats({}, { cache: false });
  assert.ok(stats.dualMarket);
  assert.ok(Number.isFinite(stats.dualMarket.nl.unique_parts));
  assert.ok(Number.isFinite(stats.dualMarket.de.unique_parts));
  assert.ok(Number.isFinite(stats.dualMarket.overlap.both_countries_unique_parts));
  assert.ok(Number.isFinite(stats.dualMarket.overlap.nl_only_unique_parts));
  assert.ok(Number.isFinite(stats.dualMarket.overlap.de_only_unique_parts));
  assert.equal(
    stats.dualMarket.nl.unique_parts,
    stats.dualMarket.overlap.both_countries_unique_parts + stats.dualMarket.overlap.nl_only_unique_parts
  );
  assert.equal(
    stats.dualMarket.de.unique_parts,
    stats.dualMarket.overlap.both_countries_unique_parts + stats.dualMarket.overlap.de_only_unique_parts
  );

  const snapshot = collectBuyablePartsSnapshot();
  assert.ok(Number.isFinite(snapshot.nl_unique_parts_count));
  assert.ok(Number.isFinite(snapshot.de_unique_parts_count));
  assert.ok(Number.isFinite(snapshot.both_markets_parts_count));
  assert.ok(Number.isFinite(snapshot.nl_only_parts_count));
  assert.ok(Number.isFinite(snapshot.de_only_parts_count));

  const html = renderDatabaseMonitorHtml(stats);
  assert.ok(html.includes('data-database-coverage="dual-market"'));
  assert.ok(html.includes('Koopbaar NL'));
  assert.ok(html.includes('Koopbaar DE'));
  assert.ok(html.includes('In beide landen'));
  assert.ok(html.includes('Uitsluitend NL'));
  assert.ok(html.includes('Uitsluitend DE'));
});

test('EbayStoreBootstrap propagates newly confirmed DE facts onto existing persistent store offers idempotently', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dual-bootstrap-'));
  try {
    const archivePath = path.join(dir, 'archive.json');
    const storePath = path.join(dir, 'store', 'ebay_offers.json');

    const nlOnlyBase = {
      part_number: '11231201612',
      item_id: 'v1|999111222|0',
      marketplace: 'EBAY_DE',
      status: 'ACTIVE',
      decision: 'ACCEPT',
      match_type: 'EXACT_MPN',
      title: 'STIHL 1123 120 1612',
      ships_to_nl: true,
      shipping_status: 'SHIPS_TO_NL_CONFIRMED',
      shipping_cost_nl: 6.5,
      shipping_evidence: { source: 'BROWSE_DELIVERY_COUNTRY_FILTER', delivery_country: 'NL', confirmed: true, confirmed_at: '2026-12-01T00:00:00.000Z' },
      affiliate_url: DE_URL,
      checked_at: '2026-12-01T00:00:00.000Z'
    };
    saveEbayOfferStore(storePath, [nlOnlyBase], { campaignId: CAMPAIGN });

    const enrichedArchive = {
      ...nlOnlyBase,
      ships_to_de: true,
      shipping_status_de: DE_SHIPPING_STATUS.CONFIRMED,
      shipping_cost_de: 4.9,
      shipping_evidence_de: { source: 'BROWSE_DELIVERY_COUNTRY_FILTER', delivery_country: 'DE', confirmed: true, confirmed_at: '2026-12-13T00:10:00.000Z' },
      last_shipping_verified_de: '2026-12-13T00:10:00.000Z',
      affiliate_url_de: DE_URL
    };
    saveEbayOfferStore(archivePath, [enrichedArchive], { campaignId: CAMPAIGN });

    const first = reconcileEbayStoreFromArchive({ archivePath, storePath, campaignId: CAMPAIGN });
    assert.equal(first.applied, true);
    assert.equal(first.added, 0);
    assert.equal(first.updated, 1);

    const stored = loadEbayOfferStore(storePath).offers[0];
    assert.equal(stored.ships_to_nl, true);
    assert.equal(stored.ships_to_de, true);
    assert.equal(stored.shipping_status_de, DE_SHIPPING_STATUS.CONFIRMED);
    assert.equal(stored.shipping_cost_de, 4.9);

    const second = reconcileEbayStoreFromArchive({ archivePath, storePath, campaignId: CAMPAIGN });
    assert.equal(second.applied, false);
    assert.equal(second.reason, 'ALREADY_IN_SYNC');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Wave 8K §2: NL/DE eBay parity, same item_id non-shadowing, NL-only, DE-only, and databaseMonitor alignment', () => {
  const prevEnv = {
    AFFILIATE_ENABLED: process.env.AFFILIATE_ENABLED,
    EBAY_ENABLED: process.env.EBAY_ENABLED,
    EBAY_AFFILIATE_ENABLED: process.env.EBAY_AFFILIATE_ENABLED,
    EBAY_EPN_CAMPAIGN_ID: process.env.EBAY_EPN_CAMPAIGN_ID,
    EBAY_CLIENT_ID: process.env.EBAY_CLIENT_ID,
    EBAY_CLIENT_SECRET: process.env.EBAY_CLIENT_SECRET
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave8k-parity-'));
  try {
    process.env.AFFILIATE_ENABLED = 'true';
    process.env.EBAY_ENABLED = 'true';
    process.env.EBAY_AFFILIATE_ENABLED = 'true';
    process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
    process.env.EBAY_CLIENT_ID = 'test-client-id';
    process.env.EBAY_CLIENT_SECRET = 'test-client-secret';

    const storePath = path.join(dir, 'ebay_offers.json');
    const twinPart = '11231201612';
    const deOnlyPart = '00006421239';
    const nlOnlyPart = '11210071001';

    const deOnlyUrl = `https://www.ebay.de/itm/222222222222?mkcid=1&mkrid=707-53477-19255-0&campid=${CAMPAIGN}&toolid=10049`;
    const nlOnlyUrl = `https://www.ebay.nl/itm/333333333333?mkcid=1&mkrid=1346-53482-19255-0&campid=${CAMPAIGN}&toolid=10049`;

    const records = [
      // Twin listing: same item_id exists on EBAY_NL and EBAY_DE
      {
        part_number: twinPart,
        item_id: 'v1|186495796058|0',
        marketplace: 'EBAY_NL',
        status: 'ACTIVE',
        decision: 'ACCEPT',
        match_type: 'EXACT_MPN',
        title: 'STIHL Luchtfilter 1123 120 1612',
        ships_to_nl: true,
        shipping_status: 'SHIPS_TO_NL_CONFIRMED',
        shipping_evidence: { source: 'BROWSE_DELIVERY_COUNTRY_FILTER', delivery_country: 'NL', confirmed: true, confirmed_at: '2026-12-10T10:00:00.000Z' },
        affiliate_url: NL_URL,
        affiliate_url_nl: NL_URL,
        checked_at: '2026-12-10T10:00:00.000Z'
      },
      {
        part_number: twinPart,
        item_id: 'v1|186495796058|0',
        marketplace: 'EBAY_DE',
        status: 'ACTIVE',
        decision: 'ACCEPT',
        match_type: 'EXACT_MPN',
        title: 'STIHL Luftfilter 1123 120 1612',
        ships_to_de: true,
        shipping_status_de: DE_SHIPPING_STATUS.CONFIRMED,
        shipping_evidence_de: { source: 'BROWSE_DELIVERY_COUNTRY_FILTER', delivery_country: 'DE', confirmed: true, confirmed_at: '2026-12-12T10:00:00.000Z' },
        last_shipping_verified_de: '2026-12-12T10:00:00.000Z',
        affiliate_url: DE_URL,
        affiliate_url_de: DE_URL,
        checked_at: '2026-12-12T10:00:00.000Z'
      },
      // DE-only offer (no NL shipping)
      {
        part_number: deOnlyPart,
        item_id: 'v1|222222222222|0',
        marketplace: 'EBAY_DE',
        status: 'ACTIVE',
        decision: 'ACCEPT',
        match_type: 'EXACT_MPN',
        title: 'STIHL Kettenrad 0000 642 1239',
        ships_to_nl: false,
        ships_to_de: true,
        shipping_status_de: DE_SHIPPING_STATUS.CONFIRMED,
        shipping_evidence_de: { source: 'BROWSE_DELIVERY_COUNTRY_FILTER', delivery_country: 'DE', confirmed: true, confirmed_at: '2026-12-12T10:00:00.000Z' },
        last_shipping_verified_de: '2026-12-12T10:00:00.000Z',
        affiliate_url: deOnlyUrl,
        affiliate_url_de: deOnlyUrl,
        checked_at: '2026-12-12T10:00:00.000Z'
      },
      // NL-only offer (no DE shipping)
      {
        part_number: nlOnlyPart,
        item_id: 'v1|333333333333|0',
        marketplace: 'EBAY_NL',
        status: 'ACTIVE',
        decision: 'ACCEPT',
        match_type: 'EXACT_MPN',
        title: 'STIHL Bougie 1121 007 1001',
        ships_to_nl: true,
        ships_to_de: false,
        shipping_status: 'SHIPS_TO_NL_CONFIRMED',
        shipping_evidence: { source: 'BROWSE_DELIVERY_COUNTRY_FILTER', delivery_country: 'NL', confirmed: true, confirmed_at: '2026-12-10T10:00:00.000Z' },
        affiliate_url: nlOnlyUrl,
        affiliate_url_nl: nlOnlyUrl,
        checked_at: '2026-12-10T10:00:00.000Z'
      }
    ];

    saveEbayOfferStore(storePath, records, { campaignId: CAMPAIGN });
    const provider = new EbayAffiliateProvider();
    provider.loadFromStore(storePath);

    const emptyReg = new VerifiedOfferRegistry();
    emptyReg.productionActivationAllowed = true;
    emptyReg.loadFromFile = () => {};
    emptyReg.offers.clear();
    emptyReg.partIndex.clear();

    const disabledBol = { isEnabled: () => false };
    // Twin: NL returns ebay.nl, DE returns ebay.de (never shadowed by NL)
    const twinNl = getPartAffiliateOffers(twinPart, 'Luchtfilter', { verifiedRegistry: emptyReg, ebayProvider: provider, bolProvider: disabledBol, market: 'NL' });
    const twinDe = getPartAffiliateOffers(twinPart, 'Luftfilter', { verifiedRegistry: emptyReg, ebayProvider: provider, bolProvider: disabledBol, market: 'DE' });
    assert.equal(twinNl.direct_offers.length, 1);
    assert.equal(twinNl.direct_offers[0].marketplace, 'ebay.nl');
    assert.equal(twinNl.direct_offers[0].url, NL_URL);
    assert.equal(twinDe.direct_offers.length, 1);
    assert.equal(twinDe.direct_offers[0].marketplace, 'ebay.de');
    assert.equal(twinDe.direct_offers[0].url, DE_URL);

    // DE-only: visible on DE, absent on NL
    const deOnlyOnDe = getPartAffiliateOffers(deOnlyPart, 'Kettenrad', { verifiedRegistry: emptyReg, ebayProvider: provider, market: 'DE' });
    const deOnlyOnNl = getPartAffiliateOffers(deOnlyPart, 'Kettingwiel', { verifiedRegistry: emptyReg, ebayProvider: provider, market: 'NL' });
    assert.equal(deOnlyOnDe.direct_offers.length, 1);
    assert.equal(deOnlyOnDe.direct_offers[0].marketplace, 'ebay.de');
    assert.equal(deOnlyOnNl.direct_offers.length, 0);

    // NL-only: visible on NL, absent on DE
    const nlOnlyOnNl = getPartAffiliateOffers(nlOnlyPart, 'Onderhoudsset', { verifiedRegistry: emptyReg, ebayProvider: provider, market: 'NL' });
    const nlOnlyOnDe = getPartAffiliateOffers(nlOnlyPart, 'Wartungsset', { verifiedRegistry: emptyReg, ebayProvider: provider, market: 'DE' });
    assert.equal(nlOnlyOnNl.direct_offers.length, 1);
    assert.equal(nlOnlyOnNl.direct_offers[0].marketplace, 'ebay.nl');
    assert.equal(nlOnlyOnDe.direct_offers.length, 0);

    // Database Monitor publication gate aligns 1-to-1 with DE & NL pages
    const storedRows = loadEbayOfferStore(storePath).offers;
    const monitorNlParts = new Set(selectPublishableMarketEbayRows(storedRows, 'NL').map(r => r.part_number));
    const monitorDeParts = new Set(selectPublishableMarketEbayRows(storedRows, 'DE').map(r => r.part_number));
    assert.deepEqual([...monitorNlParts].sort(), [nlOnlyPart, twinPart].sort());
    assert.deepEqual([...monitorDeParts].sort(), [deOnlyPart, twinPart].sort());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
