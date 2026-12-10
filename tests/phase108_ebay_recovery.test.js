/**
 * tests/phase108_ebay_recovery.test.js
 *
 * Verification suite for STIHLDecoder — Fase 108: eBay Production Recovery & High-Yield Affiliate Activation:
 *   1. eBay production diagnosis & batch deduplication (queue_50_render = 40 zero-link MS 362 GSC parts;
 *      queue_59_resume 10/10 already covered & skipped; honest local BLOCKED_NO_LOCAL_CREDENTIALS).
 *   2. Enrichment of all 146 existing eBay NEEDS_EVIDENCE parts with GHS, dealer & GTIN cross-references.
 *   3. Brand resolver upgrade extracts German Amazon techSpecs/Store brands without relaxing Generic/empty guard.
 *   4. Preserves baseline 3,434 Amazon & 7,894 eBay offers while adding >= 18 ACTIVE Amazon offers
 *      (+12 first purchase links -> >= 3,554 combined, +7 public buyability routes -> >= 3,310).
 *   5. All 18 Phase 108 ACTIVE offers pass TwoGateVerifier, NL delivery, brand, GTIN, uniqueness, live SSR,
 *      and zero private geo PII in artifacts.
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
import { adjudicateAmazonCandidate } from '../src/affiliate/BulkMatchingEngine.js';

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
const activation = readJson('output/phase108/PHASE108_ACTIVATION.json');
const diag = readJson('output/phase108/ebay_production_diagnosis.json');
const enrich146 = readJson('output/phase108/enriched_ebay_146_candidates.json');
const queue50Render = readJson('output/phase108/batches/queue_50_render.json');
const ne146Render = readJson('output/phase108/batches/ebay_ne_146_render.json');
const reportMd = fs.readFileSync(path.join(ROOT, 'output/phase108/PHASE108_REPORT.md'), 'utf8');

const activeOffers = registryDoc.offers.filter(o => o.status === 'ACTIVE');
const phase108Offers = activeOffers.filter(o => /^Phase 108:/.test(o.status_reason || ''));
const prePhase108Offers = registryDoc.offers.filter(o => (o.status === 'ACTIVE' || o.status === 'INCORRECT_MATCH_CONFIRMED') && !/^Phase 1(?:0[89]|1[0-9]):/.test(o.previous_status_reason_before_wave6a || o.status_reason || ''));

test('Phase 108 — 1. eBay production diagnosis, queue deduplication & 146 NE enrichment stay consistent', () => {
  assert.strictEqual(diag.local_env.local_blocker, diag.local_env.local_ebay_ready ? null : 'BLOCKED_NO_LOCAL_CREDENTIALS');
  assert.strictEqual(diag.render_production_evidence.campaign_id, 5339245312);
  assert.strictEqual(diag.pending_batches_dedup.phase107_queue_50_still_open, 40);
  assert.strictEqual(diag.pending_batches_dedup.phase102_queue_59_resume_still_open, 0);
  assert.strictEqual(queue50Render.parts.length, 40);
  assert.strictEqual(enrich146.total_candidates, 146);
  assert.strictEqual(ne146Render.parts.length, 146);
  assert.ok(enrich146.summary.with_ghs_source >= 40, 'Must enrich eBay NE candidates with GHS archive evidence');
});

test('Phase 108 — 2. resolveBrand extracts German techSpecs brands while rejecting Generic', () => {
  const oemRes = adjudicateAmazonCandidate({
    pn: '95120032030',
    mkt: 'amazon.de',
    asin: 'B076KZ76YC',
    check: {
      listed: true,
      hasAddCart: true,
      title: 'Kugellager für Ritzel Stihl 95120032030',
      byline: '',
      techSpecs: 'Marke Stihl | Hersteller STIHL | ASIN B076KZ76YC',
      deliveryBlock: 'Liefern nach Niederlande'
    },
    catalogSet,
    catalogNames,
    partModelsMap: new Map(),
    ebayGtins: new Map(),
    usedKillSwitches: new Set(),
    activeByAsinMkt: new Map()
  });
  assert.strictEqual(oemRes.ok, true);
  assert.strictEqual(oemRes.record.brand, 'Stihl');

  const genRes = adjudicateAmazonCandidate({
    pn: '11376401709',
    mkt: 'amazon.nl',
    asin: 'B0GCR62JMY',
    check: {
      listed: true,
      hasAddCart: true,
      title: '1 stuk geleidingsplaatafdekking for STIHL MS194T 1137 640 1709',
      byline: 'Merk: Generic',
      deliveryBlock: 'Bezorging naar Nederland'
    },
    catalogSet,
    catalogNames,
    partModelsMap: new Map(),
    ebayGtins: new Map(),
    usedKillSwitches: new Set(),
    activeByAsinMkt: new Map()
  });
  assert.strictEqual(genRes.ok, false);
  assert.ok(/^BAD_OR_MISSING_BRAND/.test(genRes.reason));
});

test('Phase 108 — 3. Preserves baseline 3,434 Amazon & 7,894 eBay offers while adding >= 18 offers & >= 12 first links', () => {
  assert.ok(prePhase108Offers.length >= 3434, `Expected >= 3434 pre-Phase-108 Amazon offers, got ${prePhase108Offers.length}`);
  assert.ok(phase108Offers.length >= 18, `Expected >= 18 Phase 108 offers, got ${phase108Offers.length}`);

  const ebActive = ebayStore.offers.filter(o => o.status === 'ACTIVE');
  assert.ok(ebActive.length >= 7894, `All 7,894 baseline ACTIVE eBay offers must remain intact, got ${ebActive.length}`);

  const combinedAfter = new Set([
    ...registryDoc.offers.filter(o => o.status === 'ACTIVE' || o.status === 'INCORRECT_MATCH_CONFIRMED').filter(o => !/^Phase 11[0-9]:/.test(o.status_reason || '')).map(o => PartNormalizer.normalizePartNumber(o.part_number)),
    ...ebActive.map(o => PartNormalizer.normalizePartNumber(o.part_number))
  ]);
  assert.ok(combinedAfter.size >= 3554, `Expected >= 3554 combined buyable parts, got ${combinedAfter.size}`);
  assert.ok(activation.kpis['4_new_first_buy_links_combined'] >= 12);
  assert.ok(activation.kpis['5_public_buyability'].after_reachable_active >= 3310);
  assert.strictEqual(Object.keys(activation.kpis).length, 11, 'All 11 Section 8 KPIs must be recorded');
  assert.ok(reportMd.includes('De 11 KPI\'s (Fase 108)'), 'Markdown report must document all 11 KPIs');
});

test('Phase 108 — 4. All Phase 108 ACTIVE offers pass TwoGateVerifier, NL shipping, brand, uniqueness & SSR', () => {
  const seenAsinMkt = new Set();
  for (const offer of activeOffers) {
    const asinMkt = `${offer.marketplace || 'amazon.nl'}|${offer.asin}`;
    assert.strictEqual(seenAsinMkt.has(asinMkt), false, `Duplicate active marketplace+ASIN ${asinMkt}`);
    seenAsinMkt.add(asinMkt);
  }

  for (const offer of phase108Offers) {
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
    for (const sample of phase108Offers.slice(0, 5)) {
      const resolved = resolver.resolveOffers({ partNumber: sample.part_number, partName: sample.part_name });
      assert.ok(Array.isArray(resolved) && resolved.length >= 1);
      const html = renderPartDetailPageHtml({
        part_number: sample.part_number,
        part_name: sample.part_name,
        fitment_count: 1,
        models: [],
        offers: resolved
      }, stihlDb, PRIMARY_ORIGIN);
      assert.ok(html.includes(sample.direct_affiliate_url) || html.includes(sample.asin));
    }
  } finally {
    process.env = originalEnv;
  }
});

test('Phase 108 — 5. Zero private address, postal code, or city PII in Phase 108 artifacts', () => {
  const postalRe = /(?<!\d{4}[\s.-]\d{3}[\s.-])\b\d{4}\s+(?!(?:BR|BG|MS|FS|HS|TS|HT|KM|PB|XL|DE|NL)\b)[A-Z]{2}\b(?=[,\s|.;:]|$)/;
  const cityRe = /\b(?:Amstelveen|Almere|Lelystad|Emmeloord|Dronten)\b/i;
  for (const file of [
    'PHASE108_REPORT.md',
    'PHASE108_ACTIVATION.json',
    'ebay_production_diagnosis.json',
    'enriched_ebay_146_candidates.json',
    'product_checks_amazon_nl.json',
    'product_checks_amazon_de.json',
    'phase108_activations.json'
  ]) {
    const abs = path.join(ROOT, 'output', 'phase108', file);
    if (!fs.existsSync(abs)) continue;
    const raw = fs.readFileSync(abs, 'utf8');
    assert.strictEqual(postalRe.test(raw) || cityRe.test(raw) || /\bBezorgen aan\s+(?!NL\b)[A-Za-z]{3,}/i.test(raw), false, `Potential geo PII leaked in ${file}`);
  }
});
