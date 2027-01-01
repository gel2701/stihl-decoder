/**
 * Phase 118 — Amazon Buy-Button Expansion & First-Link Growth
 *
 * Locks the display rules for additional verified buy options:
 *  - every distinct ACTIVE Amazon offer reaches the page builder (not only one per marketplace)
 *  - consolidation keeps a primary per slot and moves the rest to compact alternatives
 *  - identical copies (same ASIN, same listing) are suppressed
 *  - labels state origin, package form and marketplace, never price/stock/delivery
 *  - suspended and kill-switched offers never render
 *  - Amazon search links stay intact
 *  - the mobile quick-buy block stays compact (max 3 alternatives, 44px touch targets)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  getPartAffiliateOffers,
  consolidateOffersForDisplay
} from '../src/search/IntelligentPartsSearchEngine.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { renderMultiMarketplaceButtonsHtml } from '../src/components/MarketplaceButtons.js';
import { renderPartDetailPageHtml } from '../src/components/PartDetailPageTemplate.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { PRIMARY_ORIGIN } from '../src/config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf-8'));

function withEnv(vars, fn) {
  const prev = {};
  for (const [k, v] of Object.entries(vars)) {
    prev[k] = process.env[k];
    if (v === undefined || v === null) delete process.env[k];
    else process.env[k] = String(v);
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

const AFFILIATE_ENV = {
  AFFILIATE_ENABLED: 'true',
  AMAZON_AFFILIATE_ENABLED: 'true',
  AMAZON_ASSOCIATE_TAG: 'srihldecoder2-21',
  AMAZON_ASSOCIATE_TAG_NL: 'srihldecoder2-21',
  AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21',
  EBAY_ENABLED: 'false'
};

function makeRecord(partNumber, asin, marketplace, extra = {}) {
  const tag = marketplace === 'amazon.de' ? 'srihldecode00-21' : 'srihldecoder2-21';
  return {
    part_number: partNumber,
    part_number_formatted: `${partNumber.slice(0, 4)} ${partNumber.slice(4, 7)} ${partNumber.slice(7)}`,
    asin,
    marketplace,
    affiliate_tag: tag,
    manufacturer: marketplace === 'amazon.de' ? 'Sägenspezi' : 'Bosch Automotive Aftermarket',
    manufacturer_part_number: 'MPN-TEST-118',
    brand: marketplace === 'amazon.de' ? 'Sägenspezi' : 'Bosch',
    product_title: `Test onderdeel voor STIHL ${partNumber}`,
    package_quantity: 1,
    oem_brand_classification: 'MANUFACTURER_AFTERMARKET',
    status: 'ACTIVE',
    shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED',
    ships_to_nl: true,
    shipping_evidence_url: `https://${marketplace}/help/shipping`,
    shipping_evidence_description: 'Lieferung in die Niederlande bestätigt.',
    shipping_checked_at: '2026-12-15',
    kill_switch_id: `KILL_PHASE118_${partNumber}_${asin}`,
    kill_switch_active: false,
    verifiable_evidence_sources: [
      {
        type: 'EXTERNAL_CATALOG',
        url: `https://www.motointegrator.de/artikel/test-${asin.toLowerCase()}`,
        title: 'External Catalog',
        claim: `Bevestigt 1-op-1 ASIN ${asin} voor STIHL ${partNumber}`,
        retrieved_at: '2026-11-01'
      }
    ],
    compatibility_proof: `Direct equivalent for STIHL ${partNumber}, compatible with MS 260.`,
    asin_product_identity_proof: `Bevestigt 1-op-1 ASIN ${asin} als authentieke eenheid voor ${partNumber}.`,
    independent_evidence_url: `https://www.motointegrator.de/artikel/test-${asin.toLowerCase()}`,
    direct_affiliate_url: `https://${marketplace}/dp/${asin}?tag=${tag}`,
    search_fallback_url: `https://${marketplace}/s?k=STIHL+${partNumber}&tag=${tag}`,
    verification_date: '2026-11-01',
    gate_1_technical: { status: 'PASS', passed: true, errors: [] },
    gate_2_product: { status: 'PASS', passed: true, errors: [] },
    updated_at: '2026-12-15T00:00:00.000Z',
    ...extra
  };
}

function makeRegistry(records) {
  const reg = new VerifiedOfferRegistry();
  reg.productionActivationAllowed = true;
  reg.loadFromFile = () => {};
  reg.offers.clear();
  reg.partIndex.clear();
  for (const rec of records) {
    const key = `${rec.part_number}:${rec.marketplace}:${rec.asin}`;
    reg.offers.set(key, rec);
    if (!reg.partIndex.has(rec.part_number)) reg.partIndex.set(rec.part_number, []);
    reg.partIndex.get(rec.part_number).push(rec);
  }
  return reg;
}

function makeOffer({ marketplace = 'amazon.nl', asin, provider = 'amazon', classification = 'MANUFACTURER_AFTERMARKET', brand = 'Bosch', title = '', rawTitle = '', packageClass = 'SINGLE_UNIT', qty = 1, sellerName = '' } = {}) {
  const tag = marketplace === 'amazon.de' ? 'srihldecode00-21' : 'srihldecoder2-21';
  const isGenuine = classification === 'GENUINE_STIHL';
  const raw = rawTitle || title || `Listing ${asin}`;
  return {
    type: provider === 'ebay' ? 'DIRECT_EBAY_ITEM' : 'DIRECT_ASIN',
    offer_type: provider === 'ebay' ? 'DIRECT_EBAY_ITEM' : 'DIRECT_ASIN',
    provider,
    marketplace,
    display_marketplace: marketplace,
    asin: provider === 'ebay' ? null : asin,
    item_id: provider === 'ebay' ? asin : null,
    tag,
    url: `https://${marketplace}/${provider === 'ebay' ? 'itm/119' : 'dp/'}${asin}?tag=${tag}`,
    brand,
    oem_brand_classification: classification,
    is_genuine_oem: isGenuine,
    oem_label: isGenuine ? 'Origineel STIHL' : 'Aftermarket',
    package_class: packageClass,
    package_quantity: qty,
    is_multipack: qty > 1,
    title: title || raw,
    display_title_nl: title || raw,
    raw_product_title: raw,
    seller_name: sellerName,
    is_direct: true,
    is_verified: true,
    shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED',
    ships_to_nl: true
  };
}

test('118.1 getPartAffiliateOffers keeps every distinct ACTIVE offer per marketplace', () => {
  const part = '00006421223';
  const registry = makeRegistry([
    makeRecord(part, 'B0NLAFT001', 'amazon.nl', { product_title: 'Bosch zaagblad 40 cm' }),
    makeRecord(part, 'B0DEAFT001', 'amazon.de', { product_title: 'Sägenspezi Zaagblatt 40 cm', brand: 'Sägenspezi' }),
    makeRecord(part, 'B0DEORIG01', 'amazon.de', {
      product_title: 'Original STIHL Kettenrad 3/8',
      brand: 'STIHL',
      manufacturer: 'STIHL',
      oem_brand_classification: 'GENUINE_STIHL'
    })
  ]);

  withEnv(AFFILIATE_ENV, () => {
    const res = getPartAffiliateOffers(part, 'Kettingwiel', { verifiedRegistry: registry });
    const amazonDirect = res.direct_offers.filter(o => o.provider === 'amazon');
    assert.equal(amazonDirect.length, 3, 'All three ACTIVE offers must reach the page builder');
    assert.deepEqual([...new Set(amazonDirect.map(o => o.asin))].sort(), ['B0DEAFT001', 'B0DEORIG01', 'B0NLAFT001']);
    assert.equal(amazonDirect.filter(o => o.marketplace === 'amazon.de').length, 2, 'Both Amazon.de offers must survive');
  });
});

test('118.2 consolidation keeps one primary per slot and exposes the extra verified offer as a compact alternative', () => {
  const part = '00006421223';
  const registry = makeRegistry([
    makeRecord(part, 'B0NLAFT001', 'amazon.nl', { product_title: 'Bosch zaagblad 40 cm' }),
    makeRecord(part, 'B0DEAFT001', 'amazon.de', { product_title: 'Sägenspezi Zaagblatt 40 cm', brand: 'Sägenspezi' }),
    makeRecord(part, 'B0DEORIG01', 'amazon.de', {
      product_title: 'Original STIHL Kettenrad 3/8',
      brand: 'STIHL',
      manufacturer: 'STIHL',
      oem_brand_classification: 'GENUINE_STIHL'
    })
  ]);

  withEnv(AFFILIATE_ENV, () => {
    const res = getPartAffiliateOffers(part, 'Kettingwiel', { verifiedRegistry: registry });
    const cons = consolidateOffersForDisplay(res, { locale: 'nl-NL' });

    const primaryAsins = cons.direct_offers.map(o => o.asin);
    assert.ok(primaryAsins.includes('B0DEORIG01'), 'Genuine OEM offer stays a primary');
    assert.ok(primaryAsins.includes('B0NLAFT001'), 'Amazon.nl aftermarket offer stays a primary');
    assert.ok(!primaryAsins.includes('B0DEAFT001'), 'Second aftermarket offer is not a duplicate primary');

    assert.equal(cons.alternative_offers.length, 1, 'One extra verified offer becomes an alternative');
    const alt = cons.alternative_offers[0];
    assert.equal(alt.asin, 'B0DEAFT001');
    assert.equal(alt.marketplace, 'amazon.de');
    assert.equal(alt.alternative_label, 'Koop bij Amazon');
    assert.ok(alt.url.includes('tag=srihldecode00-21'), 'Alternative keeps the Amazon.de affiliate tag');
    assert.ok(cons.direct_offers.find(o => o.asin === 'B0NLAFT001').url.includes('tag=srihldecoder2-21'));
    assert.equal(cons.suppressed_duplicate_offers, 0);

    // Labels never claim price, stock or delivery time.
    assert.doesNotMatch(alt.alternative_label, /€|\bprijs\b|voorraad|levertijd|stock|op voorraad/i);
  });
});

test('118.3 identical duplicates are suppressed; distinct variants and marketplaces stay reachable', () => {
  const offers = {
    direct_offers: [
      makeOffer({ marketplace: 'amazon.nl', asin: 'B0AAAA0001', rawTitle: 'Zaagblad 40 cm' }),
      makeOffer({ marketplace: 'amazon.nl', asin: 'B0AAAA0001', rawTitle: 'Zaagblad 40 cm' }),
      makeOffer({ marketplace: 'amazon.de', asin: 'B0AAAA0001', rawTitle: 'Zaagblad 40 cm' }),
      makeOffer({ marketplace: 'amazon.de', asin: 'B0DDDD0001', rawTitle: 'Andere variant 45 cm' }),
      makeOffer({ marketplace: 'amazon.de', asin: 'B0EEEE0001', rawTitle: 'Andere variant 45 cm' }),
      makeOffer({ marketplace: 'amazon.nl', asin: 'B0FFFF0001', rawTitle: 'Andere variant 45 cm' })
    ],
    search_offers: []
  };
  const cons = consolidateOffersForDisplay(offers, { locale: 'nl-NL' });

  assert.equal(cons.direct_offers.length, 1);
  assert.equal(cons.direct_offers[0].asin, 'B0AAAA0001');
  const altAsins = cons.alternative_offers.map(o => o.asin);
  assert.ok(altAsins.includes('B0FFFF0001'), 'Different marketplace with a different listing stays reachable');
  assert.ok(altAsins.includes('B0DDDD0001'), 'A distinct product variant on the same marketplace stays reachable');
  assert.ok(!altAsins.includes('B0EEEE0001'), 'Identical listing in the same slot and marketplace is suppressed');
  assert.equal(cons.suppressed_duplicate_offers, 3, 'Exact repeat, same-ASIN copy and identical listing are counted');
  assert.equal(cons.all_offers.filter(o => o.asin).length, 1 + cons.alternative_offers.length);
});

test('118.3b distinct verified eBay offers stay reachable as alternatives, exact seller copies are suppressed', () => {
  const offers = {
    direct_offers: [
      makeOffer({ marketplace: 'ebay.nl', provider: 'ebay', asin: '119', rawTitle: 'eBay NL listing', sellerName: 'seller_one' }),
      makeOffer({ marketplace: 'ebay.nl', provider: 'ebay', asin: '121', rawTitle: 'eBay NL tweede verkoper', sellerName: 'seller_two' }),
      makeOffer({ marketplace: 'ebay.nl', provider: 'ebay', asin: '122', rawTitle: 'eBay NL listing', sellerName: 'seller_one' }),
      makeOffer({ marketplace: 'ebay.de', provider: 'ebay', asin: '120', rawTitle: 'eBay DE listing', sellerName: 'seller_three' }),
      makeOffer({ marketplace: 'amazon.nl', asin: 'B0NLAFT001', rawTitle: 'Amazon listing' })
    ],
    search_offers: []
  };
  const cons = consolidateOffersForDisplay(offers, { locale: 'nl-NL' });
  const altProviders = cons.alternative_offers.map(o => o.provider);
  assert.ok(altProviders.includes('ebay'), 'Distinct eBay offers become compact alternatives');
  assert.equal(cons.alternative_offers.length, 2, 'A second seller and another marketplace stay once; the same-seller copy is suppressed');
  assert.ok(!cons.all_offers.some(o => o.item_id === '122'), 'Same seller, same title copy does not create a duplicate button');
  assert.ok(cons.direct_offers.some(o => o.provider === 'ebay'), 'eBay primary stays');
  assert.ok(cons.direct_offers.some(o => o.provider === 'amazon'), 'Amazon primary stays');
  assert.ok(cons.alternative_offers.some(o => o.alternative_label === 'Koop bij eBay'), 'Alternative eBay CTA uses the uniform partner label');
  assert.ok(cons.alternative_offers.some(o => o.seller_name === 'seller_two'), 'Distinct seller stays represented in the offer data');
});

test('118.4 direct and alternative buttons use neutral NL/DE copy; packaging stays in offer data', () => {
  const mk = (offers, locale) => consolidateOffersForDisplay({ direct_offers: offers, search_offers: [] }, { locale });

  // NL: genuine primary on Amazon.nl, second genuine listing on Amazon.de.
  let cons = mk([
    makeOffer({ marketplace: 'amazon.nl', asin: 'B0NLORIG01', classification: 'GENUINE_STIHL', brand: 'STIHL', rawTitle: 'STIHL original ketting' }),
    makeOffer({ marketplace: 'amazon.de', asin: 'B0DEORIG02', classification: 'GENUINE_STIHL', brand: 'STIHL', rawTitle: 'STIHL Original Kette' })
  ], 'nl-NL');
  assert.equal(cons.direct_offers[0].asin, 'B0NLORIG01');
  assert.equal(cons.alternative_offers[0].alternative_label, 'Koop bij Amazon');
  assert.equal(cons.alternative_offers[0].cta_label, 'Koop bij Amazon');

  // NL: multipack on Amazon.de next to the same package form on Amazon.nl.
  cons = mk([
    makeOffer({ marketplace: 'amazon.nl', asin: 'B0NLMULTI1', rawTitle: 'Zaagblad 40 cm 5-pack', qty: 5, packageClass: 'MULTIPACK' }),
    makeOffer({ marketplace: 'amazon.de', asin: 'B0DEMULTI2', rawTitle: 'Sägeblatt 40 cm 5er-Pack', qty: 5, packageClass: 'MULTIPACK' })
  ], 'nl-NL');
  assert.equal(cons.alternative_offers[0].package_class, 'MULTIPACK');
  assert.equal(cons.alternative_offers[0].alternative_label, 'Koop bij Amazon');

  // NL: maintenance/service kit on Amazon.de next to the same kit on Amazon.nl.
  cons = mk([
    makeOffer({ marketplace: 'amazon.nl', asin: 'B0NLKIT0001', rawTitle: 'STIHL Service Kit 11', classification: 'GENUINE_STIHL', brand: 'STIHL', packageClass: 'SERVICE_KIT' }),
    makeOffer({ marketplace: 'amazon.de', asin: 'B0DEKIT003', rawTitle: 'STIHL Service Kit 11 DE', classification: 'GENUINE_STIHL', brand: 'STIHL', packageClass: 'SERVICE_KIT' })
  ], 'nl-NL');
  assert.equal(cons.alternative_offers[0].alternative_label, 'Koop bij Amazon');

  // DE: Amazon.de primary, Amazon.nl alternative in German.
  cons = mk([
    makeOffer({ marketplace: 'amazon.de', asin: 'B0DEAFTDE1', rawTitle: 'Sägeblatt 40 cm' }),
    makeOffer({ marketplace: 'amazon.nl', asin: 'B0NLAFTNL1', rawTitle: 'Zaagblad 40 cm' })
  ], 'de-DE');
  assert.equal(cons.direct_offers[0].marketplace, 'amazon.de');
  assert.equal(cons.alternative_offers[0].alternative_label, 'Kaufen bei Amazon');

  const deOem = mk([
    makeOffer({ marketplace: 'amazon.de', asin: 'B0DEORIG01', classification: 'GENUINE_STIHL', brand: 'STIHL', rawTitle: 'STIHL Original' }),
    makeOffer({ marketplace: 'amazon.nl', asin: 'B0NLORIG02', classification: 'GENUINE_STIHL', brand: 'STIHL', rawTitle: 'STIHL origineel' })
  ], 'de-DE');
  assert.equal(deOem.alternative_offers[0].alternative_label, 'Kaufen bei Amazon');

  for (const c of [cons, deOem]) {
    for (const o of c.alternative_offers) {
      assert.doesNotMatch(o.alternative_label, /€|\bprijs\b|\bpreis\b|voorraad|levertijd|lieferzeit|lager|stock/i);
    }
  }
});

test('118.5 PartDetailPageTemplate shows one compact buy-options control, grouped alternatives and suppresses same-market search fallbacks', () => {
  const part = '00006421223';
  const resolvedPart = PartCatalogResolver.resolvePartNumber(part, database);
  assert.ok(resolvedPart, 'Part must resolve in the catalog');

  const registry = makeRegistry([
    makeRecord(part, 'B0NLAFT001', 'amazon.nl', { product_title: 'Bosch zaagblad 40 cm' }),
    makeRecord(part, 'B0DEAFT001', 'amazon.de', { product_title: 'Sägenspezi Zaagblatt 40 cm', brand: 'Sägenspezi' }),
    makeRecord(part, 'B0DEORIG01', 'amazon.de', {
      product_title: 'Original STIHL Kettenrad 3/8',
      brand: 'STIHL',
      manufacturer: 'STIHL',
      oem_brand_classification: 'GENUINE_STIHL'
    })
  ]);

  withEnv(AFFILIATE_ENV, () => {
    const offers = getPartAffiliateOffers(part, resolvedPart.part_name, { verifiedRegistry: registry });
    // The template expects the flat resolver offer array (direct + search).
    const flatOffers = [...offers.direct_offers, ...offers.search_offers];
    const html = renderPartDetailPageHtml({ ...resolvedPart, offers: flatOffers }, database, PRIMARY_ORIGIN);

    assert.ok(html.includes('Direct bestellen'), 'Primary quick-buy block stays');
    assert.ok(html.includes('Bekijk koopopties (3)'), 'Three suitable offers collapse into one default summary');
    assert.ok(!/<details[^>]*\bopen\b/i.test(html), 'The buy-options panel starts collapsed');
    assert.ok(html.includes('data-provider-chip="amazon"'), 'The available partner is shown compactly next to the summary');
    assert.ok(html.includes('Koop bij Amazon'), 'Offer buttons use the uniform partner CTA');
    assert.ok(html.includes('data-product-label="Origineel STIHL"'), 'Genuine OEM classification stays visible as a product label');
    assert.ok(html.includes('data-product-label="Aftermarket"'), 'Aftermarket classification stays visible as a product label');
    assert.ok(html.includes('tag=srihldecoder2-21') && html.includes('tag=srihldecode00-21'), 'Both marketplace affiliate tags render');

    assert.ok(html.includes('data-compact-partner-group="amazon"'), 'Offers are grouped per affiliate partner');
    assert.equal((html.match(/data-compact-partner-group=/g) || []).length, 1, 'One partner has at most one primary group');
    assert.equal((html.match(/data-partner-group-label="amazon"/g) || []).length, 1, 'Amazon is the only partner group');
    assert.ok(html.includes('data-offer-group="alternatives"'), 'Compact alternatives render inside the partner group');
    assert.ok(html.includes('data-partner-more-offers="amazon"'), 'Extra Amazon offers sit behind a more-offers control');
    assert.ok(html.includes('Meer aanbiedingen (2)'), 'Two extra Amazon offers stay reachable on request');
    assert.ok(html.includes('data-product-label="Aftermarket"'), 'Alternative direct button keeps a separate product label');

    const altStart = html.indexOf('data-offer-group="alternatives"');
    const altDivStart = html.lastIndexOf('<div', altStart);
    const altEnd = html.indexOf('</details>', altStart);
    const altSlice = html.slice(altDivStart, altEnd > altDivStart ? altEnd : altDivStart + 6000);
    assert.ok((altSlice.match(/rel="sponsored nofollow noopener"/g) || []).length >= 2, 'Alternatives carry the affiliate disclosure rel');
    assert.ok(altSlice.includes('min-h-[44px]'), 'Alternative links keep a 44px touch target');
    assert.ok(altSlice.includes('data-offer-position="2"'), 'Alternative link keeps its tracking position');
    assert.ok(!altSlice.includes('€'), 'Alternative row must not claim a price');

    assert.ok(!html.includes('Zoek dit onderdeel op Amazon.nl'), 'Amazon.nl search fallback is hidden when Amazon.nl already has a direct offer');
    assert.ok(!html.includes('Zoek dit onderdeel op Amazon.de'), 'Amazon.de search fallback is hidden when Amazon.de already has a direct offer');
    assert.ok(!html.includes('data-search-options="collapsed"'), 'No empty search-options block is rendered');
    assert.ok(html.includes('Affiliatelinks'), 'Affiliate disclosure stays');

    // Alternative card also appears in the offers section with its verified metadata.
    assert.ok(html.includes('ASIN: B0DEAFT001 · Amazon.de'), 'Alternative product card is visible in the offers section');
    assert.ok(html.includes('data-product-label="Aftermarket"'), 'Alternative card states its aftermarket origin');
  });
});

test('118.6 suspended and kill-switched offers stay hidden from primaries and alternatives', () => {
  const part = '00006421223';
  const resolvedPart = PartCatalogResolver.resolvePartNumber(part, database);

  const registry = makeRegistry([
    makeRecord(part, 'B0NLAFT001', 'amazon.nl', { product_title: 'Bosch zaagblad 40 cm' }),
    makeRecord(part, 'B0SUSP0001', 'amazon.de', { product_title: 'Sägenspezi gesperrt', status: 'SUSPENDED' }),
    makeRecord(part, 'B0DEAFT001', 'amazon.de', { product_title: 'Sägenspezi Zaagblatt 40 cm', brand: 'Sägenspezi' })
  ]);

  withEnv(AFFILIATE_ENV, () => {
    let offers = getPartAffiliateOffers(part, resolvedPart.part_name, { verifiedRegistry: registry });
    let flatOffers = [...offers.direct_offers, ...offers.search_offers];
    let html = renderPartDetailPageHtml({ ...resolvedPart, offers: flatOffers }, database, PRIMARY_ORIGIN);
    assert.ok(!html.includes('B0SUSP0001'), 'Suspended offer must never render');
    assert.ok(html.includes('B0DEAFT001'), 'The still ACTIVE alternative stays reachable');

    // Operator kill switch: suspend the DE alternative in the registry.
    const suspended = registry.setOfferStatus(part, 'SUSPENDED', 'Operator kill switch', { marketplace: 'amazon.de', asin: 'B0DEAFT001' });
    assert.equal(suspended.success, true);
    offers = getPartAffiliateOffers(part, resolvedPart.part_name, { verifiedRegistry: registry });
    flatOffers = [...offers.direct_offers, ...offers.search_offers];
    html = renderPartDetailPageHtml({ ...resolvedPart, offers: flatOffers }, database, PRIMARY_ORIGIN);
    assert.ok(!html.includes('B0DEAFT001'), 'Kill-switched offer must not render as an alternative');
    assert.ok(!html.includes('Ook aftermarket op Amazon.de'), 'No empty alternative label after kill switch');
    assert.ok(html.includes('B0NLAFT001'), 'Remaining ACTIVE primary is kept');
  });
});

test('118.7 compact renderer keeps all six direct offers reachable behind one summary and groups them per partner', () => {
  const offers = {
    direct_offers: [
      makeOffer({ marketplace: 'amazon.nl', asin: 'B0P0000001', rawTitle: 'Primair onderdeel' }),
      makeOffer({ marketplace: 'amazon.de', asin: 'B0A1000001', rawTitle: 'Alternative een' }),
      makeOffer({ marketplace: 'amazon.de', asin: 'B0A2000001', rawTitle: 'Alternative zwei' }),
      makeOffer({ marketplace: 'amazon.de', asin: 'B0O1000001', classification: 'GENUINE_STIHL', brand: 'STIHL', rawTitle: 'Original eins' }),
      makeOffer({ marketplace: 'amazon.de', asin: 'B0O2000001', classification: 'GENUINE_STIHL', brand: 'STIHL', rawTitle: 'Original zwei' }),
      makeOffer({ marketplace: 'amazon.nl', asin: 'B0O3000001', classification: 'GENUINE_STIHL', brand: 'STIHL', rawTitle: 'Origineel drie' })
    ],
    search_offers: [
      makeOffer({ marketplace: 'ebay.nl', asin: '119', provider: 'ebay', rawTitle: 'Zoekresultaat' })
    ]
  };
  offers.search_offers[0].is_direct = false;
  offers.search_offers[0].is_verified = false;
  offers.search_offers[0].offer_type = 'SEARCH_FALLBACK';
  offers.search_offers[0].type = 'SEARCH_FALLBACK';

  const html = renderMultiMarketplaceButtonsHtml(offers, { partNumber: '00006421223', locale: 'nl-NL' });
  assert.ok(html.includes('Bekijk koopopties (6)'), 'All six direct offers are counted in the compact summary');
  assert.ok(html.includes('data-compact-partner-group="amazon"'), 'All Amazon offers are grouped under one partner');
  assert.equal((html.match(/data-compact-partner-group=/g) || []).length, 1, 'No duplicate partner group');
  assert.ok(html.includes('data-partner-more-offers="amazon"'), 'Extra offers are available through the more-offers control');
  assert.ok(html.includes('Meer aanbiedingen (5)'), 'Five extra offers stay behind the partner control');
  const altStart = html.indexOf('data-offer-group="alternatives"');
  assert.ok(altStart > -1, 'Alternatives group renders');
  const altStartDiv = html.lastIndexOf('<div', altStart);
  const searchStart = html.indexOf('data-offer-group="search"');
  const altBlock = html.slice(altStartDiv, searchStart > altStart ? searchStart : html.length);
  assert.equal((altBlock.match(/rel="sponsored nofollow noopener"/g) || []).length, 5, 'Five extra offers render inside the partner group');
  assert.ok(!html.includes('+1 meer koopoptie'), 'Legacy overflow cap is gone');
  for (const asin of ['B0P0000001', 'B0A1000001', 'B0A2000001', 'B0O1000001', 'B0O2000001', 'B0O3000001']) {
    assert.ok(html.includes(asin), `Every distinct direct offer stays reachable: ${asin}`);
  }

  const cons = consolidateOffersForDisplay(offers, { locale: 'nl-NL' });
  assert.equal(cons.direct_offers.length, 2, 'One OEM primary and one aftermarket primary');
  assert.equal(cons.alternative_offers.length, 4, 'All four distinct verified alternatives stay in the coverage count');
  assert.equal(cons.suppressed_duplicate_offers, 0);
  assert.equal(cons.direct_offers.length + cons.alternative_offers.length, 6, 'Reachable direct buy options counter');
});
