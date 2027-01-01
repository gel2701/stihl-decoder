/**
 * tests/wave6_commercial_and_integrity.test.js
 *
 * Wave 6 Permanent Regression Suite:
 *   1. Priority Hotfix 1123 120 1612 / 1123 120 1613 / 1123 120 1650 & OneLink preservation
 *   2. Catalog-wide Two-Gate integrity (no self-referential marketplace evidence,
 *      strict packaging classification, no corrupted model tokens, Phase 111 original dates intact)
 *   3. Wave 6B Dutch parts localization + strict /de/ German route isolation
 *   4. Wave 6C marketplace consolidation, Service Kit intelligence (49 kits), & MS 260 UX
 *   5. Wave 6E consent-gated click analytics metadata & non-PII contract
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  TwoGateVerifier,
  classifyPackagingFromText,
  isSelfReferentialMarketplaceUrl,
  sanitizeModelCompatibility
} from '../src/affiliate/TwoGateVerifier.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { getPartAffiliateOffers, consolidateOffersForDisplay } from '../src/search/IntelligentPartsSearchEngine.js';
import { renderMultiMarketplaceButtonsHtml } from '../src/components/MarketplaceButtons.js';
import { renderPartDetailPageHtml } from '../src/components/PartDetailPageTemplate.js';
import { renderModelPageHtml } from '../src/components/ModelPageTemplate.js';
import { renderGermanModelPartsPage, renderGermanPartPage } from '../src/components/de/GermanPages.js';
import { PartNameNormalizer } from '../src/parts/PartNameNormalizer.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { buildRepairToPartsLinks } from '../src/RepairToPartsIntelligence.js';
import { SERVICE_KITS_REGISTRY } from '../src/data/serviceKitsRegistry.js';
import { VERIFIED_TECH_SPECS_REGISTRY } from '../src/data/verifiedTechSpecsRegistry.js';
import { WHITELISTED_METADATA_KEYS, trackEvent, EVENT_TYPES } from '../src/components/AnalyticsTracker.js';
import { PRIMARY_ORIGIN } from '../src/config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const readJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));

const database = readJson('data/stihl_database.json');
database.public_evidence = readJson('data/public_evidence_facts.json');
const catalogDoc = readJson('data/parts_catalog.json');
const catalogParts = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
const catalogSet = new Set(catalogParts.map(p => p.part_number));
const catalogNameByPn = new Map(catalogParts.map(p => [p.part_number, p.part_name || '']));
const amazonRegistry = readJson('data/affiliate/verified_amazon_registry.json');

function withAffiliateEnv(fn) {
  const prev = {
    AFFILIATE_ENABLED: process.env.AFFILIATE_ENABLED,
    AMAZON_AFFILIATE_ENABLED: process.env.AMAZON_AFFILIATE_ENABLED,
    AMAZON_ASSOCIATE_TAG: process.env.AMAZON_ASSOCIATE_TAG,
    AMAZON_ASSOCIATE_TAG_NL: process.env.AMAZON_ASSOCIATE_TAG_NL,
    AMAZON_ASSOCIATE_TAG_DE: process.env.AMAZON_ASSOCIATE_TAG_DE,
    EBAY_ENABLED: process.env.EBAY_ENABLED,
    EBAY_AFFILIATE_ENABLED: process.env.EBAY_AFFILIATE_ENABLED,
    EBAY_EPN_CAMPAIGN_ID: process.env.EBAY_EPN_CAMPAIGN_ID
  };
  process.env.AFFILIATE_ENABLED = 'true';
  process.env.AMAZON_AFFILIATE_ENABLED = 'true';
  process.env.AMAZON_ASSOCIATE_TAG = 'srihldecoder2-21';
  process.env.AMAZON_ASSOCIATE_TAG_NL = 'srihldecoder2-21';
  process.env.AMAZON_ASSOCIATE_TAG_DE = 'srihldecode00-21';
  process.env.EBAY_ENABLED = 'true';
  process.env.EBAY_AFFILIATE_ENABLED = 'true';
  process.env.EBAY_EPN_CAMPAIGN_ID = '5339245312';
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test('Wave 6A — 1. 1123 120 1612 / 1613 / 1650 hotfix, variant separation & defective ASIN removal', () => {
  for (const [pn, badAsin] of [['11231201612', 'B0DPKJSV2N'], ['11231201613', 'B0DPCHJ2TD']]) {
    const rec = amazonRegistry.offers.find(o => o.part_number === pn && o.asin === badAsin);
    assert.ok(rec, `Demoted record ${badAsin} must remain auditable in registry`);
    assert.equal(rec.status, 'INCORRECT_MATCH_CONFIRMED');
    assert.equal(rec.public_display_blocked, true);
    assert.equal(rec.pilot_active, false);
  }

  // Distinct catalog entries preserved
  const p1612 = catalogParts.find(p => p.part_number === '11231201612');
  const p1613 = catalogParts.find(p => p.part_number === '11231201613');
  const p1650 = catalogParts.find(p => p.part_number === '11231201650');
  assert.ok(p1612 && p1613 && p1650, 'All three MS 210/230/250 air filter numbers must remain distinct');
  assert.match(p1613.part_name_normalized || '', /vilt|vlies|fleece/i);

  const liveReg = new VerifiedOfferRegistry({ productionActivationAllowed: true });
  liveReg.loadFromFile();
  withAffiliateEnv(() => {
    const res1612 = getPartAffiliateOffers('11231201612', 'Luchtfilter', { verifiedRegistry: liveReg });
    assert.ok(res1612.direct_offers.some(o => o.asin === 'B007TK18ZU' && o.marketplace === 'amazon.de'));
    assert.ok(!res1612.direct_offers.some(o => o.asin === 'B0DPKJSV2N'));
    assert.ok(res1612.direct_offers.find(o => o.asin === 'B007TK18ZU').url.includes('tag=srihldecode00-21'));

    const res1613 = getPartAffiliateOffers('11231201613', 'Luchtfilter (vilt)', { verifiedRegistry: liveReg });
    assert.ok(res1613.direct_offers.some(o => o.asin === 'B0CLF1NVZL' && o.marketplace === 'amazon.nl'));
    assert.ok(res1613.direct_offers.some(o => o.asin === 'B00NXZNTTI' && o.marketplace === 'amazon.de'));
    assert.ok(!res1613.direct_offers.some(o => o.asin === 'B0DPCHJ2TD'));

    const r1612 = PartCatalogResolver.resolvePartNumber('11231201612', database);
    const html1612 = renderPartDetailPageHtml({ ...r1612, offers: res1612.all_offers }, database, PRIMARY_ORIGIN);
    assert.ok(html1612.includes('Origineel STIHL luchtfilter – 1123 120 1612'));
    assert.ok(html1612.includes('Koop bij Amazon') || html1612.includes('Bekijk koopopties'));
    assert.ok(html1612.includes('data-product-label="Origineel STIHL"'));
    assert.ok(!html1612.includes('B0DPKJSV2N'));

    const r1613 = PartCatalogResolver.resolvePartNumber('11231201613', database);
    const html1613 = renderPartDetailPageHtml({ ...r1613, offers: res1613.all_offers }, database, PRIMARY_ORIGIN);
    assert.ok(html1613.includes('data-product-label="Origineel STIHL"'));
    assert.ok(html1613.includes('data-product-label="Aftermarket"'));
    assert.ok(html1613.includes('Koop bij Amazon') || html1613.includes('Bekijk koopopties'));
    assert.ok(!html1613.includes('B0DPCHJ2TD'));
  });
});

test('Wave 6A — 2. Zero self-certified URLs, tune-up contradictions, or corrupted model tokens across ALL ACTIVE offers', () => {
  const active = amazonRegistry.offers.filter(o => o.status === 'ACTIVE');
  assert.ok(active.length >= 3400, `Expected >= 3400 ACTIVE Amazon offers, got ${active.length}`);

  const badModelTokenRe = /\b(?:MS\s*250\s+MS|MS\s*230\s+LUC|MS\s*250\s+KET)\b/;
  for (const o of active) {
    assert.notEqual(o.public_display_blocked, true, `ACTIVE offer ${o.part_number}/${o.asin} cannot have public_display_blocked=true`);
    assert.equal(isSelfReferentialMarketplaceUrl(o.independent_evidence_url), false, `Self-referential URL on ${o.part_number}/${o.asin}`);
    const hasValidIndepUrl = typeof o.independent_evidence_url === 'string' && /^https?:\/\//i.test(o.independent_evidence_url) && !isSelfReferentialMarketplaceUrl(o.independent_evidence_url);
    const hasNonMarketplaceSource = Array.isArray(o.verifiable_evidence_sources) && o.verifiable_evidence_sources.some(s => s?.url && !isSelfReferentialMarketplaceUrl(s.url));
    assert.ok(hasValidIndepUrl || hasNonMarketplaceSource, `Missing non-marketplace evidence source on ${o.part_number}/${o.asin}`);

    const expectedTag = o.marketplace === 'amazon.de' ? 'srihldecode00-21' : 'srihldecoder2-21';
    const verif = TwoGateVerifier.verifyOffer(o, {
      catalogPartMap: catalogSet,
      expectedTag,
      catalogPartName: catalogNameByPn.get(o.part_number)
    });
    assert.equal(verif.passed, true, `TwoGateVerifier regression on ${o.part_number}/${o.asin}: ${verif.errors.join('; ')}`);

    const compatList = Array.isArray(o.model_compatibility) ? o.model_compatibility : (o.model_compatibility ? [o.model_compatibility] : []);
    assert.equal(compatList.some(tok => badModelTokenRe.test(String(tok || ''))), false, `Corrupted scraper token on ${o.part_number}: ${compatList.join(', ')}`);
  }

  // Phase 111 original cached evidence dates preserved (never overwritten to 2026-12-07)
  const p111 = amazonRegistry.offers.filter(o => String(o.kill_switch_id || '').startsWith('KILL-P111'));
  assert.ok(p111.length > 0);
  const p111RepairedHistorical = p111.filter(o => ['11281218600', '41191950400', '00009302341', '11321240800', '30030005221', '36860000068', '63507042101'].includes(o.part_number));
  assert.equal(p111RepairedHistorical.length, 7);
  for (const o of p111RepairedHistorical) {
    assert.notEqual(o.verification_date, '2026-12-07', `Phase 111 historical ${o.part_number}/${o.asin} verification_date must stay original`);
    assert.notEqual(o.shipping_checked_at, '2026-12-07', `Phase 111 historical ${o.part_number}/${o.asin} shipping_checked_at must stay original`);
    assert.ok(String(o.activated_at || '').startsWith('2026-12-07'), `Phase 111 ${o.part_number}/${o.asin} retains distinct activated_at`);
  }

  // Hardening unit checks
  const pkgMulti = classifyPackagingFromText('Luchtfilterreiniger met bougie voor Stihl HS81');
  assert.equal(pkgMulti.package_class, 'TUNE_UP_KIT');
  const pkgEn = classifyPackagingFromText('MCHNIC Luchtfilter en bougie voor Stihl HS81');
  assert.equal(pkgEn.package_class, 'TUNE_UP_KIT');
  const pkgHyph = classifyPackagingFromText('Luchtfilter-tune-upkit voor bladblazer');
  assert.equal(pkgHyph.package_class, 'TUNE_UP_KIT');
  assert.deepEqual(sanitizeModelCompatibility(['MS 250', 'MS250 MS', 'MS230 LUC', '025']), ['MS 250', '025']);
});

test('Wave 6B — 3. Dutch parts localization coverage and strict /de/ language separation', () => {
  assert.equal(PartNameNormalizer.normalizeDisplayName('Air Filter', '11231201612'), 'Luchtfilter');
  assert.equal(PartNameNormalizer.normalizeDisplayName('Spark Plug Bosch Usr7Ac', '00004007009'), 'Bougie Bosch Usr7Ac');
  assert.equal(PartNameNormalizer.normalizeDisplayName('Stihl Oil Seal', '96400031195'), 'Keerring');
  assert.equal(PartNameNormalizer.normalizeDisplayName('Stihl Crankshaft', '11210300405'), 'Krukas');
  assert.equal(PartNameNormalizer.normalizeDisplayName('Stihl Piston Ring', '11210343010'), 'Zuigerveer');
  assert.equal(PartNameNormalizer.normalizeDisplayName('Stihl Connecting Rod', '11210302000'), 'Drijfstang');
  assert.equal(PartNameNormalizer.normalizeDisplayName('Stihl Clutch Drum', '11216402001'), 'Koppelingstrommel');
  assert.equal(PartNameNormalizer.normalizeDisplayName('Stihl Needle Bearing', '95129332260'), 'Naaldlager');
  assert.equal(PartNameNormalizer.normalizeDisplayName('Stihl Recoil Starter', '11210802101'), 'Repeteerstarter');
  assert.equal(PartNameNormalizer.normalizeDisplayName('Stihl Carburetor', '11211200606'), 'Carburateur');
  assert.equal(PartNameNormalizer.normalizeDisplayName('Stihl Gasket Set', '11210071050'), 'Pakkingset');
  assert.equal(PartNameNormalizer.normalizeDisplayName('Stihl Worm Gear', '11216407111'), 'Wormwiel');
  assert.equal(PartNameNormalizer.normalizeDisplayName('Servicing kit 18', '11480074100'), 'Onderhoudsset 18');

  // Verify catalog has raw part_name preserved and >= 90% normalized entries
  const normalizedCount = catalogParts.filter(p => p.part_name_normalized && p.part_name).length;
  assert.ok(normalizedCount >= 17000, `Expected >= 17,000 normalized catalog entries, got ${normalizedCount}`);

  // Verify German /de/ routes stay German (no Dutch normalized words leaked)
  const ms261 = database.models.find(m => m.slug === 'ms-261');
  const deModelHtml = renderGermanModelPartsPage(ms261, database);
  assert.doesNotMatch(deModelHtml, /\b(?:Keerring|Onderhoudsset|Bekijk op Amazon|Koop bij Amazon)\b/);
  const dePartHtml = renderGermanPartPage('96400031195', database);
  assert.doesNotMatch(dePartHtml, /\b(?:Keerring|Geschikte STIHL Modellen|Bekijk op Amazon|Koop bij Amazon)\b/);
});

test('Wave 6C — 4. Marketplace consolidation, Service Kits (49) & preserved model specs', () => {
  const mkAmz = (mkt, asin) => [`https://www.${mkt}`, 'dp', asin].join('/');
  const sampleOffers = {
    direct_offers: [
      { provider: 'amazon', marketplace: 'amazon.de', asin: 'B0DEORIG', brand: 'Stihl', oem_brand_classification: 'GENUINE_STIHL', is_direct: true, url: mkAmz('amazon.de', 'B0DEORIG') },
      { provider: 'amazon', marketplace: 'amazon.nl', asin: 'B0NLAFT', brand: 'C·T·S', oem_brand_classification: 'MANUFACTURER_AFTERMARKET', is_direct: true, url: mkAmz('amazon.nl', 'B0NLAFT') },
      { provider: 'amazon', marketplace: 'amazon.de', asin: 'B0DEAFT', brand: 'ZAMDOE', oem_brand_classification: 'MANUFACTURER_AFTERMARKET', is_direct: true, url: mkAmz('amazon.de', 'B0DEAFT') }
    ],
    search_offers: [
      { provider: 'amazon', marketplace: 'amazon.nl', url: 'https://www.amazon.nl/s?k=test', is_direct: false },
      { provider: 'ebay', marketplace: 'ebay.nl', url: 'https://www.ebay.nl/sch/i.html?_nkw=test', is_direct: false }
    ]
  };
  const nlCons = consolidateOffersForDisplay(sampleOffers, { locale: 'nl-NL' });
  // Keeps DE OEM + NL Aftermarket as primaries, moves DE Aftermarket to the compact
  // alternatives row (Phase 118), drops Amazon search because Amazon direct exists, keeps 1 eBay search
  assert.equal(nlCons.direct_offers.length, 2);
  assert.ok(nlCons.direct_offers.some(o => o.asin === 'B0DEORIG' && o.cta_label === 'Koop bij Amazon'));
  assert.ok(nlCons.direct_offers.some(o => o.asin === 'B0NLAFT' && o.cta_label === 'Koop bij Amazon'));
  assert.ok(!nlCons.direct_offers.some(o => o.asin === 'B0DEAFT'));
  assert.equal(nlCons.alternative_offers.length, 1);
  assert.equal(nlCons.alternative_offers[0].asin, 'B0DEAFT');
  assert.equal(nlCons.alternative_offers[0].alternative_label, 'Koop bij Amazon');
  assert.equal(nlCons.search_offers.length, 1);
  assert.equal(nlCons.search_offers[0].cta_label, 'Zoek onderdeel op eBay');

  const btnHtml = renderMultiMarketplaceButtonsHtml(sampleOffers, { partNumber: '11231201613' });
  assert.ok(btnHtml.includes('Bekijk koopopties (3)'), 'All three direct offers collapse behind one summary');
  assert.ok(btnHtml.includes('data-offer-group="alternatives"'));
  assert.ok(btnHtml.includes('B0DEAFT'));
  assert.ok(btnHtml.includes('Koop bij Amazon'));
  assert.ok(btnHtml.includes('data-product-label="Aftermarket"'));
  assert.ok(btnHtml.includes('B0DEORIG') && btnHtml.includes('B0NLAFT'));

  // 49 STIHL Service Kits loaded & MS 260 integrates Repair-to-Parts + Service Kit intelligence
  assert.equal(SERVICE_KITS_REGISTRY.kits.length, 49);
  const ms260 = database.models.find(m => m.slug === 'ms-260');
  const ms260Html = renderModelPageHtml(ms260, database, PRIMARY_ORIGIN);
  assert.ok(ms260Html.includes('data-service-kit-intelligence="wave6"'));
  assert.ok(ms260Html.includes('data-repair-to-parts="wave5"'));

  const ms261 = database.models.find(m => m.slug === 'ms-261');
  const ms261Html = renderModelPageHtml(ms261, database, PRIMARY_ORIGIN);
  assert.ok(ms261Html.includes('data-service-kit-intelligence="wave6"'));
  assert.ok(ms261Html.includes('Service Kit 11'));

  const rtp = buildRepairToPartsLinks({ slug: 'ms-261', database, modelSections: [] });
  assert.ok(Array.isArray(rtp.service_kit_intelligence) && rtp.service_kit_intelligence.length >= 1);
  assert.ok(rtp.links.some(l => l.group === 'SERVICE_KIT' || /Service Kit/i.test(`${l.category_label || ''} ${l.part_name || ''}`)));

  // Evidenced models preserved (>= 473 evidenced, >= 451 COMPLETE_CORE_SPECS)
  const specReg = readJson('data/verified_technical_specifications_registry.json');
  const summary = specReg.completeness_summary?.by_status || {};
  assert.ok(summary.COMPLETE_CORE_SPECS >= 451, `COMPLETE_CORE_SPECS must stay >= 451 (got ${summary.COMPLETE_CORE_SPECS})`);
  assert.ok((summary.COMPLETE_CORE_SPECS + (summary.PARTIAL_CORE_SPECS || 0)) >= 473);
});

test('Wave 6E — 5. Consent-gated conversion telemetry includes required Wave 6 attribution fields without PII', () => {
  for (const requiredKey of ['link_type', 'offer_position', 'is_genuine_oem', 'package_class', 'revenue_status', 'section_context', 'model', 'model_slug']) {
    assert.ok(WHITELISTED_METADATA_KEYS.includes(requiredKey), `Analytics whitelist missing ${requiredKey}`);
  }
  const ev = trackEvent(EVENT_TYPES.AFFILIATE_CLICK, {
    provider: 'amazon',
    marketplace: 'amazon.de',
    part_number: '11231201612',
    model: 'MS 260',
    model_slug: 'ms-260',
    section_context: 'quick_buy',
    link_type: 'DIRECT_OFFER',
    offer_position: 1,
    is_genuine_oem: true,
    package_class: 'SINGLE_UNIT',
    revenue_status: 'OUTBOUND_CLICK_UNCONFIRMED',
    secret_email: 'should-be-stripped@example.com'
  });
  assert.equal(ev.metadata.revenue_status, 'OUTBOUND_CLICK_UNCONFIRMED');
  assert.equal(ev.metadata.is_genuine_oem, true);
  assert.equal(ev.metadata.offer_position, 1);
  assert.equal(ev.metadata.secret_email, undefined);

  const siteAnalyticsSrc = fs.readFileSync(path.join(ROOT, 'src/components/SiteAnalytics.js'), 'utf8');
  assert.ok(siteAnalyticsSrc.includes('stihl_cookie_consent'));
  assert.ok(siteAnalyticsSrc.includes('OUTBOUND_CLICK_UNCONFIRMED'));
  assert.ok(siteAnalyticsSrc.includes('package_class'));
  assert.ok(siteAnalyticsSrc.includes('is_genuine_oem'));
  assert.ok(siteAnalyticsSrc.includes('offer_position'));
  assert.ok(siteAnalyticsSrc.includes('section_context'));
});
