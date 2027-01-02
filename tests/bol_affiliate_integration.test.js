import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  DEFAULT_BOL_SITE_ID,
  BOL_TRACKING_FORMAT,
  validateBolProductUrl,
  extractBolProductId,
  buildBolAffiliateUrl,
  validateBolAffiliateUrl,
  BolAffiliateProvider
} from '../src/affiliate/BolAffiliateProvider.js';
import { evaluateBolCandidate, BOL_STATUSES } from '../src/affiliate/BolOfferVerifier.js';
import {
  createEmptyBolOfferStore,
  mergeBolOffersIntoStore,
  loadBolOfferStore,
  saveBolOfferStore
} from '../src/affiliate/BolOfferStore.js';
import { directOfferCtaLabel, offerProviderCopyName } from '../src/affiliate/OfferCtaCopy.js';
import { validateMarketAffiliateUrl, getMarketOfferRank } from '../src/affiliate/MarketContext.js';
import { withAffiliateAttribution } from '../src/affiliate/Attribution.js';
import { getPartAffiliateOffers } from '../src/search/IntelligentPartsSearchEngine.js';
import { renderPartDetailPageHtml } from '../src/components/PartDetailPageTemplate.js';
import { collectBuyablePartsSnapshot } from '../src/databaseMonitor.js';

test('BolAffiliateProvider builds and validates official TXL tracking URLs with site ID 1573864', () => {
  const productUrl = 'https://www.bol.com/nl/nl/p/stihl-multilub-smeervet-80-g-07811201109/9300000172424720/';
  const vProd = validateBolProductUrl(productUrl);
  assert.equal(vProd.valid, true);
  assert.equal(vProd.bolProductId, '9300000172424720');
  assert.equal(extractBolProductId(productUrl), '9300000172424720');

  const affUrl = buildBolAffiliateUrl({
    productUrl,
    siteId: DEFAULT_BOL_SITE_ID,
    name: 'Stihl Multilub Smeervet 80 g - 07811201109',
    subid: 'p_07811201109'
  });

  const parsed = new URL(affUrl);
  assert.equal(parsed.origin, 'https://partner.bol.com');
  assert.equal(parsed.pathname, '/click/click');
  assert.equal(parsed.searchParams.get('p'), '2');
  assert.equal(parsed.searchParams.get('t'), 'url');
  assert.equal(parsed.searchParams.get('s'), '1573864');
  assert.equal(parsed.searchParams.get('f'), BOL_TRACKING_FORMAT);
  assert.equal(parsed.searchParams.get('url'), productUrl);
  assert.equal(parsed.searchParams.get('subid'), 'p_07811201109');

  const vAff = validateBolAffiliateUrl(affUrl, '1573864');
  assert.equal(vAff.valid, true);

  // Rejects non-https, non-bol host, wrong site ID, and missing product ID
  assert.equal(validateBolProductUrl('http://www.bol.com/nl/nl/p/x/9300000172424720/').valid, false);
  assert.equal(validateBolProductUrl('https://evil.example/nl/nl/p/x/9300000172424720/').valid, false);
  assert.equal(validateBolProductUrl('https://www.bol.com/nl/nl/s/?searchtext=stihl').valid, false);
  assert.equal(validateBolAffiliateUrl(affUrl.replace('1573864', '9999999'), '1573864').valid, false);

  // MarketContext validates NL Bol affiliate URLs and rejects DE Bol affiliate URLs
  assert.equal(validateMarketAffiliateUrl(affUrl, 'NL', 'bol.com').valid, true);
  assert.equal(validateMarketAffiliateUrl(affUrl, 'DE', 'bol.com').valid, false);
  assert.ok(getMarketOfferRank({ provider: 'bol', marketplace: 'bol.com' }, 'NL') < getMarketOfferRank({ provider: 'ebay', marketplace: 'ebay.nl' }, 'NL'));

  // Attribution appends subid cleanly without PII
  const attributed = withAffiliateAttribution(affUrl, { partNumber: '07811201109', marketplace: 'bol.com', placement: 'part_detail_primary' });
  const subidVal = new URL(attributed).searchParams.get('subid');
  assert.ok(subidVal && subidVal.length > 0);
});

test('evaluateBolCandidate enforces Two-Gate verification, chain specs, and NL orderability', () => {
  const catalogPartSet = new Set(['07811201109', '36100000055', '07815161331', '36100000050']);
  const catalogByPart = new Map([
    ['36100000055', { part_number: '36100000055', part_name: 'Saw chain PMMC3 3/8" P 1.1 mm 55 TG' }]
  ]);

  // Valid ACTIVE candidate
  const activeRes = evaluateBolCandidate({
    part_number: '07811201109',
    product_url: 'https://www.bol.com/nl/nl/p/stihl-multilub-smeervet-80-g-07811201109/9300000172424720/',
    title: 'Stihl Multilub Smeervet 80 g - 07811201109',
    brand: 'Stihl',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL page shows Op voorraad / In winkelwagen',
    last_shipping_verified_nl: '2026-12-31T21:15:00.000Z',
    observed_at: '2026-12-31T21:15:00.000Z'
  }, { catalogPartSet, catalogByPart });
  assert.equal(activeRes.status, BOL_STATUSES.ACTIVE);
  assert.equal(activeRes.oem_brand_classification, 'GENUINE_STIHL');

  // Missing exact part number / GTIN -> NEEDS_EVIDENCE
  const needsRes = evaluateBolCandidate({
    part_number: '07815161331',
    product_url: 'https://www.bol.com/nl/nl/p/stihl-kettingzaagolie-synthplus-1-liter/9300000006528326/',
    title: 'Stihl Kettingzaagolie Synthplus 1 Liter',
    brand: 'Stihl',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL page shows Op voorraad / In winkelwagen',
    last_shipping_verified_nl: '2026-12-31T21:15:00.000Z',
    observed_at: '2026-12-31T21:15:00.000Z'
  }, { catalogPartSet, catalogByPart });
  assert.equal(needsRes.status, BOL_STATUSES.NEEDS_EVIDENCE);
  assert.ok(needsRes.missing_evidence.includes('MISSING_EXACT_PART_NUMBER_OR_GTIN_MATCH'));

  // Not orderable on Bol -> UNAVAILABLE (valid product match preserved, no buy button)
  const notOrderableRes = evaluateBolCandidate({
    part_number: '36100000050',
    product_url: 'https://www.bol.com/nl/nl/p/stihl-36100000050-s-gekette-3-8-1-1-50-gl-35-cm-pmmc3/9200000065788388/',
    title: 'Stihl 36100000050 Sägekette 3/8" 1,1 50 GL 35 cm PMMC3',
    brand: 'Stihl',
    ships_to_nl: false,
    shipping_evidence_nl: 'Niet leverbaar',
    last_shipping_verified_nl: '2026-12-31T21:15:00.000Z',
    observed_at: '2026-12-31T21:15:00.000Z'
  }, { catalogPartSet, catalogByPart });
  assert.equal(notOrderableRes.status, BOL_STATUSES.UNAVAILABLE);
  assert.equal(notOrderableRes.product_match_status, 'VERIFIED');
  assert.equal(notOrderableRes.availability_status, 'UNAVAILABLE');
  assert.equal(notOrderableRes.unavailability_reason, 'BOL_NL_NOT_ORDERABLE');

  // Chain spec mismatch -> REJECTED
  const chainMismatchRes = evaluateBolCandidate({
    part_number: '36100000055',
    product_url: 'https://www.bol.com/nl/nl/p/stihl-36100000055-wrong/9300000020992229/',
    title: 'Stihl zaagketting 3610 000 0055 1,3 mm 50 TG',
    brand: 'Stihl',
    ships_to_nl: true,
    shipping_evidence_nl: 'In winkelwagen',
    last_shipping_verified_nl: '2026-12-31T21:15:00.000Z',
    observed_at: '2026-12-31T21:15:00.000Z'
  }, { catalogPartSet, catalogByPart });
  assert.equal(chainMismatchRes.status, BOL_STATUSES.REJECTED);
  assert.ok(chainMismatchRes.rejection_reasons.some(r => r.startsWith('CHAIN_')));
});

test('BolOfferStore deduplicates by bol_product_id and EAN while preserving ACTIVE offers', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bol-store-test-'));
  const storePath = path.join(tmpDir, 'bol_offers.json');

  const offer1 = {
    part_number: '41401290900',
    bol_product_id: '9300000245546841',
    gtin: '5903299825413',
    status: 'ACTIVE',
    ships_to_nl: true,
    product_url: 'https://www.bol.com/nl/nl/p/carburateur-pakking-passend-op-stihl-fs-38-fs-45-fs-55/9300000245546841/',
    affiliate_url: 'https://partner.bol.com/click/click?p=2&t=url&s=1573864&f=TXL&url=https%3A%2F%2Fwww.bol.com%2Fnl%2Fnl%2Fp%2Fcarburateur-pakking-passend-op-stihl-fs-38-fs-45-fs-55%2F9300000245546841%2F',
    observed_at: '2026-12-31T21:15:00.000Z'
  };
  const duplicateEanOffer = {
    ...offer1,
    bol_product_id: '9300000999999999'
  };

  const base = createEmptyBolOfferStore();
  const merged = mergeBolOffersIntoStore(base, [offer1, duplicateEanOffer], '2026-12-31T21:15:00.000Z');
  assert.equal(merged.added, 1);
  assert.equal(merged.deduplicated, 1);

  saveBolOfferStore(merged.store, storePath);
  const reloaded = loadBolOfferStore(storePath);
  assert.equal(reloaded.offers.length, 1);

  // Provider strictly isolates NL from DE
  const provider = new BolAffiliateProvider({ storePath });
  assert.equal(provider.getOffers({ partNumber: '41401290900', market: 'NL' }).length, 1);
  assert.equal(provider.getOffers({ partNumber: '41401290900', market: 'DE' }).length, 0);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('NL-only Bol offers render with "Koop bij Bol" and tracking attributes without DE leakage', () => {
  assert.equal(offerProviderCopyName({ provider: 'bol' }), 'Bol.com');
  assert.equal(directOfferCtaLabel({ provider: 'bol' }, 'nl'), 'Koop bij Bol');

  const nlResult = getPartAffiliateOffers('07811201109', '', { market: 'NL' });
  const deResult = getPartAffiliateOffers('07811201109', '', { market: 'DE' });
  const nlOffers = Array.isArray(nlResult) ? nlResult : (nlResult?.direct_offers || nlResult?.offers || []);
  const deOffers = Array.isArray(deResult) ? deResult : (deResult?.direct_offers || deResult?.offers || []);

  const bolNl = nlOffers.find(o => o.provider === 'bol');
  assert.ok(bolNl, 'Expected ACTIVE Bol offer for 07811201109 on NL');
  assert.equal(directOfferCtaLabel(bolNl, 'nl'), 'Koop bij Bol');
  assert.ok(bolNl.affiliate_url.includes('partner.bol.com/click/click'));
  assert.ok(bolNl.affiliate_url.includes('s=1573864'));
  assert.ok(bolNl.affiliate_url.includes('f=TXL'));

  assert.equal(deOffers.some(o => o.provider === 'bol'), false, 'Bol NL offer must never appear on DE market');

  // Verify PartDetailPageTemplate renders "Koop bij Bol" with rel="sponsored nofollow noopener"
  const html = renderPartDetailPageHtml('07811201109');
  assert.ok(html.includes('Koop bij Bol'));
  assert.ok(html.includes('Bol.com-ID'));
  assert.ok(html.includes('partner.bol.com/click/click'));
  assert.ok(html.includes('rel="sponsored nofollow noopener"'));
  assert.ok(html.includes('handleAffiliateClick'));

  // Verify databaseMonitor snapshot tracks Bol active counts
  const snapshot = collectBuyablePartsSnapshot();
  assert.ok(snapshot.bol_active_parts_count >= 20);
  assert.ok(snapshot.bol_active_offers_count >= 20);
});

test('BolOfferStore preserves existing ACTIVE offers and supports UNAVAILABLE status migration', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bol-persist-test-'));
  const storePath = path.join(tmpDir, 'bol_offers.json');

  const existingActive = {
    part_number: '07811201109',
    bol_product_id: '9300000172424720',
    status: 'ACTIVE',
    product_match_status: 'VERIFIED',
    availability_status: 'AVAILABLE',
    ships_to_nl: true,
    title: 'Existing Active Record'
  };
  const legacyRejected = {
    part_number: '36100000050',
    bol_product_id: '9300000163751799',
    status: 'REJECTED',
    rejection_reason: 'BOL_NL_NOT_ORDERABLE',
    ships_to_nl: false
  };

  saveBolOfferStore({ ...createEmptyBolOfferStore(), offers: [existingActive, legacyRejected] }, storePath);
  const loaded = loadBolOfferStore(storePath);
  assert.equal(loaded.offers.length, 2);

  const migratedUnavailable = evaluateBolCandidate({
    part_number: '36100000050',
    bol_product_id: '9300000163751799',
    product_url: 'https://www.bol.com/nl/nl/p/stihl-ketting-zaagketting-36100000050/9300000163751799/',
    title: 'Stihl Ketting Zaagketting 36100000050',
    brand: 'STIHL',
    ships_to_nl: false,
    shipping_evidence_nl: 'Bol.com: "Niet leverbaar"',
    observed_at: '2026-12-31T23:00:00.000Z'
  });

  const merged = mergeBolOffersIntoStore(loaded, [migratedUnavailable], '2026-12-31T23:00:00.000Z');
  const afterActive = merged.store.offers.find(o => o.part_number === '07811201109');
  const afterUnavailable = merged.store.offers.find(o => o.part_number === '36100000050');
  assert.equal(afterActive.title, 'Existing Active Record');
  assert.equal(afterActive.status, 'ACTIVE');
  assert.equal(afterUnavailable.status, 'UNAVAILABLE');
  assert.equal(afterUnavailable.product_match_status, 'VERIFIED');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Render seed replaces only the superseded stale Bol delivery check and preserves the cache', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bol-refresh-'));
  const storePath = path.join(tmpDir, 'affiliate', 'bol_offers.json');
  const env = { ...process.env };
  const stale = {
    part_number: '00004001306', bol_product_id: '9300000394764186',
    status: 'NEEDS_EVIDENCE', product_match_status: 'VERIFIED',
    checked_at: '2027-01-01T01:58:00.000Z', shipping_evidence_stale: true,
    delivery_promise_date: '2026-12-11',
    missing_evidence: ['STALE_BOL_DELIVERY_PROMISE_DATE:2026-12-11'],
    rejection_reasons: []
  };
  try {
    delete process.env.AFFILIATE_DATA_DIR;
    delete process.env.BOL_OFFER_STORE_PATH;
    process.env.RENDER_DISK_PATH = tmpDir;
    const loadWith = row => {
      saveBolOfferStore({ ...createEmptyBolOfferStore(), offers: [row] }, storePath);
      return loadBolOfferStore();
    };
    const refreshed = loadWith(stale);
    const matches = refreshed.offers.filter(o => o.bol_product_id === stale.bol_product_id);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].status, 'ACTIVE');
    assert.equal(matches[0].ships_to_nl, true);
    assert.strictEqual(loadBolOfferStore(), refreshed);
    process.env.BOL_OFFER_STORE_PATH = storePath;
    assert.deepEqual(loadBolOfferStore().offers, [stale]);
    delete process.env.BOL_OFFER_STORE_PATH;
    assert.deepEqual(JSON.parse(fs.readFileSync(storePath, 'utf8')).offers, [stale]);
    for (const change of [
      { checked_at: '2027-01-03T00:00:00.000Z' },
      { status: 'ACTIVE', title: 'Preserved' },
      { status: 'UNAVAILABLE' },
      { status: 'REJECTED' },
      { missing_evidence: [...stale.missing_evidence, 'CHECK_VARIANT'] },
      { part_number: '07811201109', bol_product_id: '9300000172424720' }
    ]) {
      const row = { ...stale, ...change };
      assert.deepEqual(loadWith(row).offers[0], row);
    }
  } finally {
    for (const key of ['AFFILIATE_DATA_DIR', 'BOL_OFFER_STORE_PATH', 'RENDER_DISK_PATH']) {
      if (env[key] === undefined) delete process.env[key];
      else process.env[key] = env[key];
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Recent observed_at never validates expired delivery promise dates as fresh NL verification', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bol-stale-test-'));
  const storePath = path.join(tmpDir, 'bol_offers.json');

  const staleCandidate = evaluateBolCandidate({
    part_number: '11131958200',
    product_url: 'https://www.bol.com/nl/nl/p/trekstarter-handvat-passend-op-stihl-4-2mm-elastostart/9300000245547390/',
    title: 'Trekstarter handvat passend op STIHL 4,2mm Elastostart ( 1113 195 8200 )',
    brand: 'BPC Parts',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL productpagina (google:browse): Uiterlijk 10 december in huis, Verkoop door bpc-autoparts.nl, knop In winkelwagen, EUR 27,50',
    last_shipping_verified_nl: '2027-01-01T00:25:55.000Z',
    observed_at: '2027-01-01T00:25:55.000Z'
  });

  assert.equal(staleCandidate.source_content_fresh, false);
  assert.equal(staleCandidate.shipping_evidence_stale, true);
  assert.equal(staleCandidate.delivery_promise_date, '2026-12-10');
  assert.equal(staleCandidate.availability_status, 'UNKNOWN');
  assert.equal(staleCandidate.status, BOL_STATUSES.NEEDS_EVIDENCE);
  assert.equal(staleCandidate.product_match_status, 'VERIFIED');
  assert.equal(staleCandidate.last_shipping_verified_nl, null);
  assert.ok(staleCandidate.missing_evidence.includes('STALE_BOL_DELIVERY_PROMISE_DATE:2026-12-10'));

  // Downgrades a previously stored stale ACTIVE offer and hides its buy button
  const prevActive = { ...staleCandidate, status: 'ACTIVE', availability_status: 'AVAILABLE', ships_to_nl: true };
  saveBolOfferStore({ ...createEmptyBolOfferStore(), offers: [prevActive] }, storePath);
  const loaded = loadBolOfferStore(storePath);
  const repaired = mergeBolOffersIntoStore(loaded, [staleCandidate], '2027-01-01T01:30:00.000Z');
  saveBolOfferStore(repaired.store, storePath);

  const provider = new BolAffiliateProvider({ storePath });
  assert.equal(provider.getOffers({ partNumber: '11131958200', market: 'NL' }).length, 0);

  // Future delivery promise on the same observation date remains fresh and ACTIVE
  const freshCandidate = evaluateBolCandidate({
    part_number: '41441290900',
    product_url: 'https://www.bol.com/nl/nl/p/pakking-passend-op-stihl-bg-86/9300000245548051/',
    title: 'Carburateur pakking passend op STIHL ( 4144 129 0900 )',
    brand: 'BPC Parts',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL productpagina (google:browse): Uiterlijk 8 januari in huis, Verkoop door bpc-autoparts.nl, knop In winkelwagen, EUR 9,95',
    last_shipping_verified_nl: '2027-01-01T00:25:40.000Z',
    observed_at: '2027-01-01T00:25:40.000Z'
  });
  assert.equal(freshCandidate.source_content_fresh, true);
  assert.equal(freshCandidate.shipping_evidence_stale, false);
  assert.equal(freshCandidate.delivery_promise_date, '2027-01-08');
  assert.equal(freshCandidate.status, BOL_STATUSES.ACTIVE);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('mergeBolOffersIntoStore updates NEEDS_EVIDENCE to REJECTED on contradiction resolution and hides buy button', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bol-reject-sync-'));
  const diskPath = path.join(tmpDir, 'bol_offers_disk.json');

  const baseOffer = {
    part_number: '11131958200',
    bol_product_id: '9300000245547390',
    product_url: 'https://www.bol.com/nl/nl/p/trekstarter-handvat-passend-op-stihl-4-2mm-elastostart/9300000245547390/',
    title: 'Trekstarter handvat passend op STIHL 4,2mm Elastostart ( 1113 195 8200 )',
    status: 'NEEDS_EVIDENCE'
  };
  const rejectedUpdate = {
    ...baseOffer,
    status: 'REJECTED',
    rejection_reason: 'PRODUCT_TYPE_AND_SPEC_MISMATCH:CATALOG_STARTER_ROPE_3.5MM_VS_BOL_ELASTOSTART_HANDLE_4.2MM',
    is_active: false
  };

  saveBolOfferStore({ ...createEmptyBolOfferStore(), offers: [baseOffer] }, diskPath);
  const loaded = loadBolOfferStore(diskPath);
  const merged = mergeBolOffersIntoStore(loaded, [rejectedUpdate], '2027-01-01T01:58:00.000Z');
  saveBolOfferStore(merged.store, diskPath);

  const synced = merged.store.offers.find(o => o.part_number === '11131958200' && o.bol_product_id === '9300000245547390');
  assert.equal(synced.status, 'REJECTED');
  assert.equal(synced.rejection_reason, rejectedUpdate.rejection_reason);

  const provider = new BolAffiliateProvider({ storePath: diskPath });
  assert.equal(provider.getOffers({ partNumber: '11131958200', market: 'NL' }).length, 0);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('evaluateBolCandidate activates EXACT_MANUFACTURER_CROSSREF when OEM crossref and manufacturer MPN are verified', () => {
  const result = evaluateBolCandidate({
    part_number: '00004007000',
    bol_product_id: '9300000020234653',
    product_url: 'https://www.bol.com/nl/nl/p/bougie-ngk-bpmr7a/9300000020234653/',
    title: 'Bougie NGK BPMR7A',
    brand: 'NGK',
    product_type: 'Bougie',
    manufacturer_mpn: 'BPMR7A',
    crossref_verified_for_part: true,
    crossref_evidence_source: 'STIHL 0000 400 7000 -> NGK BPMR7A (parts_catalog.json + detuinmachineshop.nl + keizers.nu)',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL productpagina: Voor 23:59 uur besteld, donderdag in huis, Verkoop door Vermeulen Tuinmachines, EUR 13,50',
    last_shipping_verified_nl: '2027-01-01T08:45:00.000Z',
    observed_at: '2027-01-01T08:45:00.000Z'
  });

  assert.equal(result.status, BOL_STATUSES.ACTIVE);
  assert.equal(result.match_basis, 'EXACT_MANUFACTURER_CROSSREF');
  assert.equal(result.oem_equivalent_proven, true);
  assert.equal(result.availability_status, 'AVAILABLE');
});

test('EXPLICIT_MODEL_COMPATIBILITY activates model-only Bol offer without inventing OEM part_number and isolates getActiveOffersForPart vs getActiveOffersForModel', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bol-model-compat-'));
  const diskPath = path.join(tmpDir, 'bol_offers_disk.json');

  const evaluated = evaluateBolCandidate({
    part_number: null,
    compatibility_mode: 'EXPLICIT_MODEL_COMPATIBILITY',
    bol_product_id: '9300000132806446',
    product_url: 'https://www.bol.com/nl/nl/p/luchtfilter-passend-voor-stihl-br-500-br-550-br-600-bladblazer/9300000132806446/',
    title: 'Luchtfilter passend voor Stihl BR 500, BR 550, BR 600 bladblazer',
    description: 'Vervangend luchtfilter geschikt voor Stihl BR 500, BR 550 en BR 600.',
    brand: 'BoParts',
    product_type: 'Luchtfilter',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL productpagina: Binnen 6 dagen in huis, Verkoop door BoParts, EUR 15,50',
    last_shipping_verified_nl: '2027-01-01T08:50:00.000Z',
    observed_at: '2027-01-01T08:50:00.000Z'
  });

  assert.equal(evaluated.status, BOL_STATUSES.ACTIVE);
  assert.equal(evaluated.match_basis, 'EXPLICIT_MODEL_COMPATIBILITY');
  assert.equal(evaluated.part_number, null);
  assert.equal(evaluated.oem_equivalent_proven, false);
  assert.deepEqual(evaluated.mentioned_models, ['BR 500', 'BR 550', 'BR 600']);

  const merged = mergeBolOffersIntoStore(createEmptyBolOfferStore(), [evaluated], '2027-01-01T08:50:00.000Z');
  saveBolOfferStore(merged.store, diskPath);

  const provider = new BolAffiliateProvider({ storePath: diskPath });
  assert.equal(provider.getActiveOffersForPart('42821410300', { market: 'NL' }).length, 0);
  const modelOffers = provider.getActiveOffersForModel('BR 600', { productType: 'Luchtfilter', market: 'NL' });
  assert.equal(modelOffers.length, 1);
  assert.equal(modelOffers[0].bol_product_id, '9300000132806446');
  assert.equal(modelOffers[0].oem_equivalent_proven, false);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('evaluateBolCandidate classifies 42821410300 multi-component maintenance kit as SERVICE_KIT and preserves unverified_extra_components', () => {
  const result = evaluateBolCandidate({
    part_number: '42821410300',
    bol_product_id: '9300000228069830',
    product_url: 'https://www.bol.com/nl/nl/p/luchtfilter-met-bougie-brandstoffilter-passend-voor-stihl-br500-br550-br600-br700-4282-141-0300/9300000228069830/',
    title: 'Luchtfilter met bougie/brandstoffilter passend voor Stihl BR500 BR550 BR600 BR700 4282-141-0300',
    brand: 'OEM Aftermarket',
    product_type: 'Luchtfilter',
    package_contents: ['1x luchtfilter', '1x bougie', '2x brandstoffilter'],
    unverified_extra_components: ['bougie', 'brandstoffilter'],
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL productpagina: Binnen 4 dagen in huis, EUR 18,95',
    last_shipping_verified_nl: '2027-01-01T08:45:00.000Z',
    observed_at: '2027-01-01T08:45:00.000Z'
  });

  assert.equal(result.status, BOL_STATUSES.ACTIVE);
  assert.equal(result.package_class, 'SERVICE_KIT');
  assert.equal(result.is_kit, true);
  assert.deepEqual(result.package_contents, ['1x luchtfilter', '1x bougie', '2x brandstoffilter']);
  assert.deepEqual(result.unverified_extra_components, ['bougie', 'brandstoffilter']);
});
