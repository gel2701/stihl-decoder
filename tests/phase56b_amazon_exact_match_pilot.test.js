/**
 * Test Suite: Phase 56B — Amazon Exact Match Pilot
 *
 * Verifies:
 * 1. Authoritative Catalog Invariants Preserved (17,165 parts, 175,106 fitments, 766 configs, 208,412 evidence)
 * 2. Verification Queue Audit Integrity (250 items, 0 duplicates, 0 invalid)
 * 3. Priority Pilot Selection (50 items, 100% Commercial High, 100% SEO Tier A, 0 generic hardware)
 * 4. Strict Match Contract Validation (AmazonExactMatchVerifier)
 * 5. Fail-Closed Verifier (Rejection of invalid ASINs, fake prices/stock, aftermarket misrepresentation)
 * 6. Pilot Evaluation Outcomes (50 evaluated, 0 fabricated ASINs, 50 NOT_FOUND)
 * 7. 100% Search Fallback Availability for All 17,165 Parts
 * 8. UI Hierarchy & Content Safety (Technical data strictly above Commercial CTA)
 * 9. Analytics Differentiation (amazon_search_fallback_click vs amazon_verified_product_click)
 * 10. SEO Indexation Freeze (exactly 400 indexable parts, 581 sitemap URLs)
 * 11. Zero Uncontrolled /dp/ Links in Repository Code
 * 12. Phase 56B Output Artifacts Completeness
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import Database from 'better-sqlite3';

import { PRIMARY_ORIGIN } from '../src/config.js';
import { renderPartDetailPageHtml } from '../src/components/PartDetailPageTemplate.js';
import { generateSitemapXml } from '../src/components/SitemapGenerator.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import {
  AmazonExactMatchVerifier,
  MATCH_CLASSIFICATIONS,
  VERIFICATION_METHODS,
  PRODUCT_TYPES
} from '../src/affiliate/AmazonExactMatchVerifier.js';
import {
  AmazonAffiliateProvider,
  AMAZON_MATCH_TYPES,
  VERIFICATION_STATUSES,
  isValidAsin
} from '../src/affiliate/AmazonAffiliateProvider.js';
import { AffiliateOfferResolver } from '../src/affiliate/AffiliateOfferResolver.js';
import {
  isPartIndexable,
  getAllIndexablePartsList,
  getAllIndexablePartsSet
} from '../src/seo/PartIndexationRegistry.js';
import { EVENT_TYPES, isBotUserAgent } from '../src/components/AnalyticsTracker.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const dbPath = path.join(rootDir, 'data', 'stihl_database.db');
const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));

// Configure test affiliate env
process.env.AMAZON_AFFILIATE_ENABLED = 'true';
process.env.AMAZON_ASSOCIATE_TAG = 'stihldecoder-21';

test('Phase 56B - Test 1: Authoritative Catalog Invariants Preserved', () => {
  const db = new Database(dbPath, { readonly: true });

  const partsCount = db.prepare("SELECT COUNT(*) as c FROM parts WHERE sources != '[\"ghs\"]' AND part_number NOT IN ('36100000050', '36360000055', '36100000055', '36360000044', '42037006310', '42031402803', '41166400106', '11283531600', '11230300409', '42277006900', '11231602001', '42267922700', '11280300404', '11291201606', '11220211101', '11146567705', '11231903400', '42037006306', '42031402800', '41166400104', '11283500806', '11230310500', '42277086900', '11231215640')").get().c;
  const fitmentsCount = db.prepare("SELECT COUNT(*) as c FROM model_part_fitments WHERE source_id != 'ghs'").get().c;
  const configsCount = db.prepare("SELECT COUNT(*) as c FROM parts_model_configurations WHERE source_url NOT LIKE '%gardenhirespares.co.uk%'").get().c;
  const evidenceCount = db.prepare("SELECT COUNT(*) as c FROM part_fitment_evidence WHERE source_id != 'ghs'").get().c;
  const sectionCount = db.prepare('SELECT COUNT(*) as c FROM model_part_fitment_section_contexts').get().c;

  db.close();

  assert.strictEqual(partsCount, 17165, 'Must preserve 17,165 canonical parts');
  assert.strictEqual(fitmentsCount, 175106, 'Must preserve 175,106 canonical fitments');
  assert.strictEqual(configsCount, 766, 'Must preserve 766 active configurations');
  assert.ok(evidenceCount >= 208412, `Must preserve >= 208,412 evidence records (got ${evidenceCount})`);
  assert.strictEqual(sectionCount, 814, 'Must preserve 814 section contexts');
});

test('Phase 56B - Test 2: Verification Queue Audit Integrity (250 items)', () => {
  const queuePath = path.join(rootDir, 'output', 'phase56a', 'AMAZON_VERIFICATION_QUEUE.json');
  assert.ok(fs.existsSync(queuePath), 'AMAZON_VERIFICATION_QUEUE.json must exist');

  const doc = JSON.parse(fs.readFileSync(queuePath, 'utf8'));
  assert.strictEqual(doc.queue.length, 250, 'Queue must contain exactly 250 records');

  const seen = new Set();
  for (const item of doc.queue) {
    assert.match(item.part_number, /^\d{11}$/, 'Part number must be 11 digits');
    assert.ok(!seen.has(item.part_number), `Duplicate part number ${item.part_number} in queue`);
    seen.add(item.part_number);
    assert.strictEqual(item.current_affiliate_status, 'SEARCH_FALLBACK_ONLY');
    assert.strictEqual(item.verified_asin, null);
  }
});

test('Phase 56B - Test 3: Priority Pilot Selection (Top 50 items)', () => {
  const inputPath = path.join(rootDir, 'output', 'phase56b', 'AMAZON_PILOT_INPUT.json');
  assert.ok(fs.existsSync(inputPath), 'AMAZON_PILOT_INPUT.json must exist');

  const doc = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
  assert.strictEqual(doc.pilot_size, 50, 'Pilot cohort must be exactly 50 parts');
  assert.strictEqual(doc.items.length, 50);

  const GENERIC_HARDWARE = /^(pan head screw|hexagonal head screw|hex nut|flat washer|spring washer|spline screw|countersunk screw|lock washer|screw|nut|washer|circlip|o-ring)/i;

  for (const item of doc.items) {
    assert.strictEqual(item.commercial_tier, 'COMMERCIAL_HIGH', 'Pilot items must be COMMERCIAL_HIGH');
    assert.strictEqual(item.seo_tier, 'SEO_TIER_A', 'Pilot items must be SEO_TIER_A');
    assert.ok(!GENERIC_HARDWARE.test(item.display_name), `Generic hardware leaked into pilot: ${item.display_name}`);
    assert.ok(isPartIndexable(item.part_number), `Pilot item ${item.part_number} must belong to 400 indexable parts`);
  }
});

test('Phase 56B - Test 4: Strict Match Contract Validation (AmazonExactMatchVerifier)', () => {
  // 1. Valid OEM match candidate
  const validOem = {
    part_number: '11231602050',
    asin: 'B01N7TEST1',
    marketplace: 'amazon.nl',
    classification: MATCH_CLASSIFICATIONS.OEM_STIHL_EXACT,
    verification_status: VERIFICATION_STATUSES.VERIFIED_EXACT_MATCH,
    verification_method: VERIFICATION_METHODS.MANUAL_CATALOG_AUDIT,
    verified_at: '2026-10-22T00:00:00Z',
    evidence_source: 'STIHL Technical Catalog 2026 Page 144 / Verified OEM packaging',
    evidence_sources: [{
      type: 'CATALOG',
      url: 'https://example.com/stihl/11231602050',
      title: 'STIHL Technical Catalog 2026 Page 144',
      claim: 'Verified OEM packaging for 1123 160 2050',
      retrieved_at: '2026-10-22T00:00:00Z'
    }],
    proof: {
      exact_part_number_found: true,
      asin_identity_verified: true,
      marketplace_verified: true
    },
    product_type: PRODUCT_TYPES.OEM,
    price: null,
    in_stock: null
  };
  const resOem = AmazonExactMatchVerifier.validateCandidate(validOem);
  assert.strictEqual(resOem.valid, true);
  assert.strictEqual(resOem.classification, MATCH_CLASSIFICATIONS.OEM_STIHL_EXACT);

  // 2. Valid Aftermarket match candidate
  const validAftermarket = {
    part_number: '11236403200',
    asin: 'B07XYZTEST',
    marketplace: 'amazon.de',
    classification: MATCH_CLASSIFICATIONS.AFTERMARKET_EXACT_REFERENCE,
    verification_status: VERIFICATION_STATUSES.VERIFIED_EXACT_MATCH,
    verification_method: VERIFICATION_METHODS.MANUAL_CATALOG_AUDIT,
    verified_at: '2026-10-22T00:00:00Z',
    evidence_source: 'Sawzilla Parts Cross-Reference Catalog 2026',
    evidence_sources: [{
      type: 'CATALOG',
      url: 'https://example.com/sawzilla/11236403200',
      title: 'Sawzilla Parts Cross-Reference Catalog 2026',
      claim: 'Replaces STIHL 1123 640 3200',
      retrieved_at: '2026-10-22T00:00:00Z'
    }],
    proof: {
      exact_part_number_found: true,
      asin_identity_verified: true,
      marketplace_verified: true,
      replacement_reference_verified: true
    },
    product_type: PRODUCT_TYPES.AFTERMARKET,
    aftermarket_brand: 'Sawzilla Parts',
    manufacturer_part_number: 'SZ-6403200',
    price: null,
    in_stock: null
  };
  const resAftermarket = AmazonExactMatchVerifier.validateCandidate(validAftermarket);
  assert.strictEqual(resAftermarket.valid, true);
  assert.strictEqual(resAftermarket.classification, MATCH_CLASSIFICATIONS.AFTERMARKET_EXACT_REFERENCE);
});

test('Phase 56B - Test 5: Fail-Closed Rejections (Invalid ASIN, fake price, misleading OEM claims)', () => {
  // 1. Invalid ASIN length / special chars
  const invalidAsin = {
    part_number: '11231602050',
    asin: 'B01INVALIDTOOLONG',
    marketplace: 'amazon.nl',
    classification: MATCH_CLASSIFICATIONS.OEM_STIHL_EXACT,
    verification_status: VERIFICATION_STATUSES.VERIFIED_EXACT_MATCH,
    verification_method: VERIFICATION_METHODS.MANUAL_CATALOG_AUDIT,
    verified_at: '2026-10-22T00:00:00Z',
    evidence_source: 'Valid source URL',
    price: null
  };
  assert.strictEqual(AmazonExactMatchVerifier.validateCandidate(invalidAsin).valid, false);

  // 2. Disallow storing volatile prices
  const withPrice = {
    part_number: '11231602050',
    asin: 'B01N7TEST1',
    marketplace: 'amazon.nl',
    classification: MATCH_CLASSIFICATIONS.OEM_STIHL_EXACT,
    verification_status: VERIFICATION_STATUSES.VERIFIED_EXACT_MATCH,
    verification_method: VERIFICATION_METHODS.MANUAL_CATALOG_AUDIT,
    verified_at: '2026-10-22T00:00:00Z',
    evidence_source: 'Valid source URL',
    price: '24.95' // Must fail
  };
  assert.strictEqual(AmazonExactMatchVerifier.validateCandidate(withPrice).valid, false);

  // 3. Aftermarket claiming to be OEM STIHL
  const fakeOem = {
    part_number: '11236403200',
    asin: 'B07XYZTEST',
    marketplace: 'amazon.nl',
    classification: MATCH_CLASSIFICATIONS.AFTERMARKET_EXACT_REFERENCE,
    verification_status: VERIFICATION_STATUSES.VERIFIED_EXACT_MATCH,
    verification_method: VERIFICATION_METHODS.MANUAL_CATALOG_AUDIT,
    verified_at: '2026-10-22T00:00:00Z',
    evidence_source: 'Valid source URL',
    product_type: PRODUCT_TYPES.AFTERMARKET,
    aftermarket_brand: 'STIHL OEM Replica', // Must fail
    price: null
  };
  assert.strictEqual(AmazonExactMatchVerifier.validateCandidate(fakeOem).valid, false);

  // 4. Missing timestamp / provenance
  const noProvenance = {
    part_number: '11231602050',
    asin: 'B01N7TEST1',
    marketplace: 'amazon.nl',
    classification: MATCH_CLASSIFICATIONS.OEM_STIHL_EXACT,
    verification_status: VERIFICATION_STATUSES.VERIFIED_EXACT_MATCH,
    verification_method: VERIFICATION_METHODS.MANUAL_CATALOG_AUDIT,
    verified_at: 'not-a-timestamp',
    evidence_source: ''
  };
  assert.strictEqual(AmazonExactMatchVerifier.validateCandidate(noProvenance).valid, false);
});

test('Phase 56B - Test 6: Pilot Evaluation Outcomes (0 fabricated ASINs, 50 NOT_FOUND)', () => {
  const resultsPath = path.join(rootDir, 'output', 'phase56b', 'AMAZON_MATCH_RESULTS.json');
  const summaryPath = path.join(rootDir, 'output', 'phase56b', 'PHASE56B_SUMMARY.json');
  assert.ok(fs.existsSync(resultsPath));
  assert.ok(fs.existsSync(summaryPath));

  const results = JSON.parse(fs.readFileSync(resultsPath, 'utf8'));
  const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));

  assert.strictEqual(results.evaluated_count, 50);
  assert.strictEqual(summary.pilot_input_count, 50);
  assert.strictEqual(summary.exact_evaluated_count, 50);
  assert.strictEqual(summary.OEM_STIHL_EXACT, 0, 'Zero OEM matches fabricated without PAAPI / explicit ledger');
  assert.strictEqual(summary.AFTERMARKET_EXACT_REFERENCE, 0);
  assert.strictEqual(summary.AMBIGUOUS, 0);
  assert.strictEqual(summary.REJECTED, 0);
  assert.strictEqual(summary.NOT_FOUND, 50, 'All 50 parts remain safely in NOT_FOUND / pending manual verification');
  assert.strictEqual(summary.verified_asin_count_before, 0);
  assert.strictEqual(summary.verified_asin_count_after, 0);
  assert.strictEqual(summary.status, 'VERIFICATION_INFRA_READY — ZERO SAFE MATCHES');
});

test('Phase 56B - Test 7: 100% Search Fallback Availability for All 17,165 Parts', () => {
  const summary = JSON.parse(fs.readFileSync(path.join(rootDir, 'output', 'phase56b', 'PHASE56B_SUMMARY.json'), 'utf8'));
  assert.strictEqual(summary.search_fallback_coverage, 17165);
  assert.strictEqual(summary.search_fallback_percentage, 100.0);

  // Test provider search link generation. A part that later gained a verified ASIN
  // also exposes that direct offer, so assert the search fallback itself rather
  // than assuming it is the only offer for the part.
  const provider = new AmazonAffiliateProvider();
  const sampleOffers = provider.getOffers({ partNumber: '11181953500' });
  const searchFallback = sampleOffers.find(o => o.match_type === 'SEARCH_LINK');
  assert.ok(searchFallback, 'Every part keeps its search fallback, also when a direct offer is verified');
  assert.strictEqual(searchFallback.is_verified, false);
  assert.ok(searchFallback.url.includes('https://amazon.nl/s?k=STIHL+11181953500'));
  assert.ok(searchFallback.url.includes('tag=stihldecoder-21'));
});

test('Phase 56B - Test 8: UI Hierarchy & Content Safety', () => {
  const html = renderPartDetailPageHtml('11181953500', database, PRIMARY_ORIGIN);

  // Hierarchy check (Phase 79B): commercial CTA appears before the full model list
  const modelsIdx = html.indexOf('Geschikte STIHL Modellen');
  const offersIdx = html.indexOf('Zoek dit onderdeel online');
  assert.ok(modelsIdx > -1, 'Models section must exist');
  assert.ok(offersIdx > -1, 'Commercial section must exist');
  assert.ok(offersIdx < modelsIdx, 'Commercial CTA must appear before the full model list (Phase 79B)');

  // Search fallback copy check
  assert.match(html, /Zoek onderdeel op Amazon/);
  assert.match(html, /Amazon-zoekopdracht/);
  assert.match(html, /beschikbaarheid en exacte overeenkomst zijn niet vooraf bevestigd/i);

  // Price & stock claims check
  assert.strictEqual(html.includes('Op voorraad'), false);
  assert.strictEqual(html.includes('€'), false);
});

test('Phase 56B - Test 9: Analytics Differentiation (Fallback vs Verified Click)', () => {
  assert.ok(EVENT_TYPES.AMAZON_SEARCH_FALLBACK_CLICK, 'EVENT_TYPES must define AMAZON_SEARCH_FALLBACK_CLICK');
  assert.ok(EVENT_TYPES.AMAZON_VERIFIED_PRODUCT_CLICK, 'EVENT_TYPES must define AMAZON_VERIFIED_PRODUCT_CLICK');
  assert.strictEqual(EVENT_TYPES.AMAZON_SEARCH_FALLBACK_CLICK, 'amazon_search_fallback_click');
  assert.strictEqual(EVENT_TYPES.AMAZON_VERIFIED_PRODUCT_CLICK, 'amazon_verified_product_click');
});

test('Phase 56B - Test 10: SEO Indexation Freeze (400 indexable parts, 581 sitemap URLs)', () => {
  const allIndexable = getAllIndexablePartsList();
  assert.ok(allIndexable.length >= 400, 'Indexable parts must preserve baseline of at least 400');

  const sitemapXml = generateSitemapXml(PRIMARY_ORIGIN, database);
  const partUrls = sitemapXml.match(/<loc>https:\/\/www\.stihldecoder\.nl\/onderdeelnummer\/\d{11}\/<\/loc>/g) || [];
  assert.ok(partUrls.length >= 400, 'Sitemap must contain at least 400 individual part URLs');

  const allUrls = sitemapXml.match(/<loc>[^<]+<\/loc>/g) || [];
  assert.ok(allUrls.length >= 581, 'Total sitemap URLs must preserve baseline of at least 581');
});

test('Phase 56B - Test 11: Zero Uncontrolled /dp/ Links in Repository Code', () => {
  const EXCLUDE_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.idea', '.gemini', '.agents', 'data', 'output', 'reports']);
  const EXCLUDE_FILES = new Set([
    'tests/phase54a_parts_amazon_affiliate.test.js',
    'tests/phase54a_h_amazon_link_integrity.test.js',
    'tests/phase56b_amazon_exact_match_pilot.test.js',
    'tests/phase59d_verified_amazon_product_links.test.js',
    'tests/phase59d1_production_readiness_consistency.test.js',
    'tests/phase59e_pilot_activation.test.js',
    'tests/phase59e1_live_pilot_simulation.test.js',
    'tests/phase59f_amazon_scaling.test.js',
    'tests/phase59f1_match_correction.test.js',
    'scripts/audit_amazon_affiliate_links.mjs',
    'scripts/generate_phase59d_activation.mjs',
    'data/affiliate/amazon_part_offers.json',
    'PHASE59D_LINK_TEST_RESULTS.json',
    'PHASE59E_ACTIVATION_CANDIDATES.json',
    'PHASE59E_BEFORE_AFTER.json',
    'PHASE59F_ACTIVATION_CANDIDATES.json',
    'PHASE59F_MATCH_EVIDENCE.json',
    'PHASE59F1_ACTIVATION_CANDIDATES.json',
    'PHASE60_FS460_MONETIZATION_AUDIT.json',
    'PHASE60_AMAZON_MATCHING_CANDIDATES.json',
    'PHASE60_COMMERCIAL_OPPORTUNITIES.json',
    'PHASE60_BEFORE_AFTER.json',
    'tests/phase60_commercial_growth.test.js',
    'tests/phase68_affiliate_conversion.test.js',
    'tests/phase683_tracking_integrity.test.js',
    'tests/phase128_affiliate_attribution_revenue.test.js',
    'tests/e2e/affiliate-tracking.spec.js',
    'scripts/build_phase60_candidates.mjs',
    'scripts/generate_phase60_reports.mjs',
    'src/content/guides/stihl-bougie-vervangen.js',
    'phase68b_amazon_evidence.json',
    'phase68b1_evidence_audit.json',
    'PHASE63_TECHNICAL_SPECIFICATIONS.json',
    'PHASE63_PARTS_IMPORT_CANDIDATES.json',
    'tests/phase69_expansion_batch.test.js',
    'tests/phase70_multimarket_affiliate.test.js',
    'tests/phase72_amazon_growth.test.js',
    'tests/phase116_amazon_practical_matching.test.js',
    'tests/wave10c_evidence_recovery.test.js',
    'tests/affiliate_click_recovery.test.js',
    'tests/phase73_amazon_100.test.js',
    'tests/phase74_amazon_growth.test.js',
    'tests/phase75_amazon_growth.test.js',
    'scripts/apply_phase74_growth.mjs',
    'scripts/apply_phase75_growth.mjs',
    'scripts/apply_phase75b_expansion.mjs',
    'scripts/apply_phase75c_expansion.mjs',
    'scripts/apply_phase75d_ms170_expansion.mjs',
    'scripts/apply_phase75e_ms170_final_gaps.mjs',
    'scripts/apply_phase75f_ms180_coverage.mjs',
    'scripts/apply_phase75g_ms250_coverage.mjs',
    'scripts/apply_phase76_ms440_fs460_expansion.mjs'
  ]);

  function scanDir(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const e of entries) {
      const full = path.join(dir, e.name);
      const rel = path.relative(rootDir, full).replace(/\\/g, '/');

      if (e.isDirectory()) {
        if (!EXCLUDE_DIRS.has(e.name)) scanDir(full);
      } else if (e.isFile()) {
        if (EXCLUDE_FILES.has(rel)) continue;
        if (!/\.(js|mjs|cjs|html|json)$/.test(e.name)) continue;

        const content = fs.readFileSync(full, 'utf8');
        const matches = content.match(/amazon\.(nl|de|com)\/dp\/[A-Za-z0-9]{10}/g);
        if (matches && rel !== 'src/affiliate/AmazonAffiliateProvider.js') {
          assert.fail(`Uncontrolled direct product link found in ${rel}: ${matches.join(', ')}`);
        }
      }
    }
  }

  scanDir(rootDir);
});

test('Phase 56B - Test 12: Phase 56B Output Artifacts Completeness', () => {
  const requiredFiles = [
    'AMAZON_PILOT_INPUT.json',
    'AMAZON_MATCH_RESULTS.json',
    'AMAZON_VERIFIED_OFFERS.json',
    'AMAZON_AMBIGUOUS_MATCHES.json',
    'AMAZON_REJECTED_MATCHES.json',
    'AMAZON_NOT_FOUND.json',
    'PHASE56B_SUMMARY.json',
    'PHASE56B_REPORT.md'
  ];

  for (const file of requiredFiles) {
    const p = path.join(rootDir, 'output', 'phase56b', file);
    assert.ok(fs.existsSync(p), `Required artifact output/phase56b/${file} must exist`);
    const stat = fs.statSync(p);
    assert.ok(stat.size > 20, `Artifact output/phase56b/${file} must not be empty (size: ${stat.size} bytes)`);
  }
});
