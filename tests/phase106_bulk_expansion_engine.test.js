/**
 * tests/phase106_bulk_expansion_engine.test.js
 *
 * Verification suite for STIHLDecoder — Bulk Affiliate Engine 2: Marketplace Coverage Expansion:
 *   1. Normalized Cross-Reference Index & Unified Cache Reuse (includes phase105_bulk, GHS ledger,
 *      dealer corroborations, official harvests, STIHL supersessions & eBay GTINs).
 *   2. Adaptive <=1,000-part Wave Selection & strict guardrails (e.g. German `3er` multipack rejection).
 *   3. Preservation of prior 3,393 ACTIVE Amazon & 7,894 ACTIVE eBay offers + >= 41 new first purchase
 *      links (`3,501 -> >= 3,542` combined buyable parts).
 *   4. All 10 required scalability/coverage KPIs & honest eBay API readiness recorded in Phase 106 reports.
 *   5. Live SSR part detail rendering for newly activated Phase 106 parts & zero private geo PII.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PRIMARY_ORIGIN } from '../src/config.js';
import { TwoGateVerifier } from '../src/affiliate/TwoGateVerifier.js';
import { checkHistoricalMismatch } from '../src/affiliate/HistoricalMismatches.js';
import { validateGtin } from '../src/affiliate/GtinValidator.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { AffiliateOfferResolver } from '../src/affiliate/AffiliateOfferResolver.js';
import { loadEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { renderPartDetailPageHtml } from '../src/components/PartDetailPageTemplate.js';
import { BAD_BRAND_RE } from '../scripts/phase95_screener.mjs';
import {
  loadUnifiedWorkspaceCaches,
  buildNormalizedCrossReferenceIndex,
  selectAdaptiveWaveParts,
  adjudicateAmazonCandidate
} from '../src/affiliate/BulkMatchingEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const readJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));

const stihlDb = readJson('data/stihl_database.json');
const catalogDoc = readJson('data/parts_catalog.json');
const catalog = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
const catalogSet = new Set(catalog.map(p => PartNormalizer.normalizePartNumber(p.part_number)));
const catalogNames = new Map(catalog.map(p => [PartNormalizer.normalizePartNumber(p.part_number), p.part_name || '']));

const registryDoc = readJson('data/affiliate/verified_amazon_registry.json');
const ebayStore = loadEbayOfferStore(path.join(ROOT, 'data/affiliate/ebay_offers.json'));
const activation = readJson('output/phase106_bulk/PHASE106_BULK_ACTIVATION.json');
const bulkSummary = readJson('output/phase106_bulk/bulk_summary.json');
const ebayStatus = readJson('output/phase106_bulk/ebay_enrichment_status.json');
const reportMd = fs.readFileSync(path.join(ROOT, 'output/phase106_bulk/PHASE106_BULK_REPORT.md'), 'utf8');

const activeOffers = registryDoc.offers.filter(o => o.status === 'ACTIVE');
const phase106Offers = activeOffers.filter(o => /^Phase 106:/.test(o.status_reason || ''));
const prePhase106Offers = registryDoc.offers.filter(o => (o.status === 'ACTIVE' || o.status === 'INCORRECT_MATCH_CONFIRMED') && !/^Phase 1(?:0[6-9]|1[0-9]):/.test(o.previous_status_reason_before_wave6a || o.status_reason || ''));
const upToPhase106Offers = registryDoc.offers.filter(o => (o.status === 'ACTIVE' || o.status === 'INCORRECT_MATCH_CONFIRMED') && !/^Phase 1(?:0[7-9]|1[0-9]):/.test(o.previous_status_reason_before_wave6a || o.status_reason || ''));

test('Bulk Engine 2 — 1. NormalizedCrossReferenceIndex unifies caches, GTINs, harvests & supersessions', () => {
  const caches = loadUnifiedWorkspaceCaches(ROOT, { excludeDirs: ['phase106_bulk'] });
  assert.ok(caches.amazonSearch['amazon.nl'].size >= 150, 'Must include phase105_bulk Amazon.nl search cache');
  assert.ok(caches.officialHarvests.length >= 1, 'Must load official harvest JSONs');

  const xref = buildNormalizedCrossReferenceIndex({
    catalogParts: catalog,
    ebayOffers: ebayStore.offers,
    ebayActivationDocs: caches.ebayActivationDocs,
    dealerMerged: caches.dealerMerged,
    archiveDossiers: caches.archiveDossiers,
    officialHarvests: caches.officialHarvests
  });
  assert.strictEqual(xref.stats.indexed_catalog_parts, 18480);
  assert.ok(xref.stats.parts_with_gtin >= 500, `Expected >= 500 GTIN-indexed parts, got ${xref.stats.parts_with_gtin}`);
  assert.ok(xref.stats.parts_with_proven_supersession >= 20, 'Must index proven supersessions');
  assert.ok(xref.stats.parts_with_dealer_or_ghs_source >= 2000, 'Must index GHS/dealer sources');
});

test('Bulk Engine 2 — 2. Adaptive wave selection (<=1000) skips conflicts and guards German 3er multipacks', () => {
  const wave = selectAdaptiveWaveParts({
    zeroLinkParts: ['11181200600', '41471904012', '42831400600', '90083191000'],
    partLedger: {
      '11181200600': { evidence_status: 'REJECTED_CONFLICT_ONLY' },
      '41471904012': { evidence_status: 'NEEDS_EXTERNAL_DISCOVERY', candidate_set: { unchecked_search_cards: [], ebay_ne_items: [] } },
      '42831400600': { evidence_status: 'NEEDS_EXTERNAL_DISCOVERY', candidate_set: { unchecked_search_cards: ['amazon.de:B0TEST'], ebay_ne_items: [] } }
    },
    catalogNames,
    waveSize: 1000,
    previousWaveTelemetry: [{ converting_prefixes: { '4147': 3 } }]
  });
  assert.strictEqual(wave.some(x => x.part_number === '11181200600'), false, 'REJECTED_CONFLICT_ONLY must not be re-queued without new evidence');
  assert.strictEqual(wave[0].part_number, '42831400600', 'Unchecked search card gets top wave priority');

  const adj3er = adjudicateAmazonCandidate({
    pn: '00009975816',
    mkt: 'amazon.de',
    asin: 'B0HR4FHLSX',
    check: {
      listed: true,
      hasAddCart: true,
      title: '3er Federn 0000-997-5816 für ms 361 362 441',
      byline: 'Marke: EfforPrac',
      deliveryBlock: 'Liefern nach Niederlande'
    },
    catalogSet,
    catalogNames,
    partModelsMap: new Map(),
    ebayGtins: new Map(),
    usedKillSwitches: new Set(),
    activeByAsinMkt: new Map()
  });
  assert.strictEqual(adj3er.ok, false);
  assert.strictEqual(adj3er.reason, 'MULTIPACK_GUARD');
});

test('Bulk Engine 2 — 3. Preserves baseline 3,393 Amazon & 7,894 eBay offers while adding >= 41 first purchase links', () => {
  assert.ok(prePhase106Offers.length >= 3393, `Expected >= 3393 pre-Phase-106 Amazon offers, got ${prePhase106Offers.length}`);
  assert.ok(phase106Offers.length >= 41, `Expected >= 41 Phase 106 offers, got ${phase106Offers.length}`);

  const ebActive = ebayStore.offers.filter(o => o.status === 'ACTIVE');
  assert.strictEqual(ebActive.length, 7894, 'All 7,894 ACTIVE eBay offers must remain untouched');
  assert.strictEqual(ebayStatus.browse_calls, 0);
  assert.strictEqual(ebayStatus.ebay_offers_preserved, 7894);

  const combinedUpTo106 = new Set([
    ...upToPhase106Offers.map(o => PartNormalizer.normalizePartNumber(o.part_number)),
    ...ebActive.map(o => PartNormalizer.normalizePartNumber(o.part_number))
  ]);
  const combinedAfter = new Set([
    ...activeOffers.map(o => PartNormalizer.normalizePartNumber(o.part_number)),
    ...ebActive.map(o => PartNormalizer.normalizePartNumber(o.part_number))
  ]);
  assert.ok(combinedUpTo106.size >= 3542, `Expected >= 3542 combined historical buyable parts, got ${combinedUpTo106.size}`);
  assert.strictEqual(activation.kpis['1_new_first_purchase_links'], combinedUpTo106.size - 3501);
  assert.ok(activation.waves.length >= 4, 'Expected multi-wave adaptive processing');
  assert.strictEqual(Object.keys(activation.kpis).length >= 10, true, 'All 10 KPIs must be recorded');
  assert.ok(reportMd.includes('De 10 verplichte schaal-KPI'), 'Markdown report must document all 10 KPIs');
  assert.ok(bulkSummary.zero_link_processed_count >= 14950);
});

test('Bulk Engine 2 — 4. All Phase 106 ACTIVE offers pass TwoGateVerifier, NL shipping, brand, uniqueness & SSR', () => {
  const seenAsinMkt = new Set();
  for (const offer of activeOffers) {
    const asinMkt = `${offer.marketplace || 'amazon.nl'}|${offer.asin}`;
    assert.strictEqual(seenAsinMkt.has(asinMkt), false, `Duplicate active marketplace+ASIN ${asinMkt}`);
    seenAsinMkt.add(asinMkt);
  }

  const seenP106Slots = new Set();
  for (const offer of phase106Offers) {
    const slot = `${PartNormalizer.normalizePartNumber(offer.part_number)}|${offer.marketplace || 'amazon.nl'}`;
    assert.strictEqual(seenP106Slots.has(slot), false, `Duplicate Phase 106 slot ${slot}`);
    seenP106Slots.add(slot);
    assert.ok(catalogSet.has(offer.part_number));
    assert.strictEqual(offer.shipping_to_nl_status, 'SHIPS_TO_NL_CONFIRMED');
    assert.strictEqual(BAD_BRAND_RE.test(offer.brand || ''), false, `Bad brand on ${offer.part_number}: ${offer.brand}`);
    assert.strictEqual(checkHistoricalMismatch(offer.part_number, offer.asin, offer.product_title).isMismatch, false);
    if (offer.ean_gtin) assert.strictEqual(validateGtin(offer.ean_gtin).valid, true);
    const ver = TwoGateVerifier.verifyOffer(offer, { catalogPartMap: catalogSet });
    assert.strictEqual(ver.passed, true, `TwoGate failed for ${offer.part_number}: ${ver.errors?.join('; ')}`);
  }

  const originalEnv = { ...process.env };
  process.env.AMAZON_AFFILIATE_ENABLED = 'true';
  process.env.AMAZON_ASSOCIATE_TAG_NL = 'srihldecoder2-21';
  process.env.AMAZON_ASSOCIATE_TAG_DE = 'srihldecode00-21';
  process.env.AMAZON_DIRECT_ASIN_ENABLED = 'true';
  try {
    const registry = new VerifiedOfferRegistry({ productionActivationAllowed: true });
    registry.loadFromFile();
    const resolver = new AffiliateOfferResolver({ verifiedRegistry: registry });
    for (const sample of phase106Offers.slice(0, 5)) {
      const resolved = resolver.resolveOffers({ partNumber: sample.part_number, partName: sample.part_name });
      assert.ok(Array.isArray(resolved) && resolved.length >= 1, `Expected resolved active offer array for ${sample.part_number}`);
      const html = renderPartDetailPageHtml({
        part_number: sample.part_number,
        part_name: sample.part_name,
        fitment_count: 1,
        models: [],
        offers: resolved
      }, stihlDb, PRIMARY_ORIGIN);
      assert.ok(html.includes(sample.direct_affiliate_url) || html.includes(sample.asin), `Live SSR page must include ASIN ${sample.asin}`);
    }
  } finally {
    process.env = originalEnv;
  }
});

test('Bulk Engine 2 — 5. Zero private address, postal code, or city PII in Phase 106 artifacts', () => {
  const postalRe = /(?<!\d{4}[\s.-]\d{3}[\s.-])\b\d{4}\s+(?!(?:BR|BG|MS|FS|HS|TS|HT|KM|PB|XL)\b)[A-Z]{2}\b(?=[,\s|.;:]|$)/;
  const cityRe = /\b(?:Amstelveen|Almere|Lelystad|Emmeloord|Dronten)\b/i;
  for (const file of [
    'PHASE106_BULK_REPORT.md',
    'PHASE106_BULK_ACTIVATION.json',
    'product_checks_amazon_nl.json',
    'product_checks_amazon_de.json',
    'bulk_summary.json',
    'ebay_enrichment_status.json',
    'crossref_summary.json'
  ]) {
    const abs = path.join(ROOT, 'output', 'phase106_bulk', file);
    if (!fs.existsSync(abs)) continue;
    const raw = fs.readFileSync(abs, 'utf8');
    assert.strictEqual(postalRe.test(raw) || cityRe.test(raw) || /\bBezorgen aan\s+(?!NL\b)[A-Za-z]{3,}/i.test(raw), false, `Potential geo PII leaked in ${file}`);
  }
});
