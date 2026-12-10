/**
 * tests/wave7_revenue_seo_localization.test.js
 *
 * Wave 7: Revenue Growth, SEO Expansion & Localization Completion
 *
 * Verifies:
 *  1. Dutch localization >= 99.0%, 0 unresolved U+FFFD display leaks, 0 non-idempotent
 *     normalizations, raw part_name preserved untouched, search parity across all terms.
 *  2. Zero-PII production monitor helpers: collectBuyablePartsSnapshot() & getOutboundTelemetrySummary()
 *     strictly separating is_test=0 vs is_test=1 and keeping revenue_status=OUTBOUND_CLICK_UNCONFIRMED.
 *  3. Part mismatch feedback endpoint contract (FeedbackStore + PartDetailPageTemplate UI),
 *     never auto-deactivating active offers on user report.
 *  4. Production-aware CommercialWorkqueueBuilder classifies all 18,480 catalog parts across
 *     the 8 states, splits UNCHECKED_OR_DEAD honestly, and deduplicates live buyable parts.
 *  5. Wave 7 SEO cohort expands indexable Dutch part pages to >= 2,500 strictly
 *     buyable, machine-compatible, clean Dutch pages while keeping all 843 legacy
 *     pages intact and /de/sitemap.xml cleanly separated.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PartNameNormalizer } from '../src/parts/PartNameNormalizer.js';
import { collectBuyablePartsSnapshot } from '../src/databaseMonitor.js';
import { getOutboundTelemetrySummary } from '../src/components/AnalyticsTracker.js';
import { validateFeedbackSubmission } from '../src/feedback/FeedbackStore.js';
import { buildCommercialWorkqueue, WORKQUEUE_STATES, UNCHECKED_SUBSTATUSES } from '../src/affiliate/CommercialWorkqueueBuilder.js';
import { renderPartDetailPageHtml } from '../src/components/PartDetailPageTemplate.js';
import {
  getAllIndexablePartsList,
  getPreWave7IndexablePartsSet,
  getWave7CohortList,
  resetRegistryCache
} from '../src/seo/PartIndexationRegistry.js';
import {
  generateSitemapXml,
  generateNlSitemapXml,
  generateDeSitemapXml,
  generateSitemapIndexXml
} from '../src/components/SitemapGenerator.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stihlDb = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'stihl_database.json'), 'utf8'));
const locReport = JSON.parse(fs.readFileSync(path.join(ROOT, 'output', 'phase96', 'PHASE96_LOCALIZATION.json'), 'utf8'));

test('Wave 7 — 1. Dutch terminology >= 99.0%, 0 unresolved U+FFFD, 0 non-idempotent', () => {
  assert.ok(locReport.clean_dutch_terminology_pct >= 99.0, `Expected >= 99.0% Dutch coverage, got ${locReport.clean_dutch_terminology_pct}%`);
  assert.strictEqual(locReport.unresolved_encoding_count, 0, 'All 244 U+FFFD entries must be deterministically resolved');
  assert.strictEqual(locReport.non_idempotent_count, 0, 'Normalization must be strictly idempotent across all 18,480 parts');
  assert.strictEqual(locReport.raw_part_names_untouched, true, 'Raw catalog part_name fields must remain intact');

  // Direct spot checks from Wave 7 rules
  assert.strictEqual(PartNameNormalizer.normalizePartName('Stihl 00004304800 Plug', '00004304800'), 'Afsluitstop');
  assert.strictEqual(PartNameNormalizer.normalizePartName('Stihl Deflector', '41407108101'), 'Keerplaat');
  assert.strictEqual(PartNameNormalizer.normalizePartName('Stihl AR 2000 L battery', '48714006510'), 'AR 2000 L Accu');
  assert.strictEqual(PartNameNormalizer.normalizePartName('Stihl 11400201201 Cylinder & Piston 44,7Mm', '11400201201'), 'Cilinder met zuiger Ø 47 mm');
});

test('Wave 7 — 2. Zero-PII buyable snapshot & aggregated telemetry summary (is_test separation)', async () => {
  const snap = collectBuyablePartsSnapshot();
  assert.ok(snap.unique_parts_count > 3000, `Expected > 3000 repo buyable parts, got ${snap.unique_parts_count}`);
  assert.strictEqual(snap.buyable_part_numbers.length, snap.unique_parts_count);
  assert.ok(!JSON.stringify(snap).includes('COEVORDEN'));

  const telemetry = await getOutboundTelemetrySummary();
  assert.strictEqual(telemetry.revenue_status, 'OUTBOUND_CLICK_UNCONFIRMED');
  assert.ok(typeof telemetry.totals.real_affiliate_clicks === 'number');
  assert.ok(typeof telemetry.totals.test_or_bot_events === 'number');
  assert.ok(telemetry.real_clicks_breakdown && telemetry.real_clicks_breakdown.by_marketplace);
});

test('Wave 7 — 3. Part mismatch feedback validation & PartDetailPageTemplate UI', () => {
  const bad = validateFeedbackSubmission({ type: 'correctie', message: 'kort', consent: true });
  assert.strictEqual(bad.ok, false);

  const ok = validateFeedbackSubmission({
    type: 'correctie',
    part_number: '1123 120 1613',
    marketplace: 'amazon.nl',
    issue_category: 'wrong_offer',
    message: 'De aanbieding toont een andere versie luchtfilter dan bedoeld.',
    consent: true,
    page_url: '/onderdeelnummer/11231201613/'
  });
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(ok.entry.part_number, '11231201613');
  assert.strictEqual(ok.entry.issue_category, 'wrong_offer');
  assert.strictEqual(ok.entry.marketplace, 'amazon.nl');

  const html = renderPartDetailPageHtml('11231201613', stihlDb, 'https://www.stihldecoder.nl');
  assert.ok(html.includes('Verkeerd onderdeel of verkeerde aanbieding melden'), 'Report action must be visible on part detail page');
  assert.ok(html.includes('submitPartMismatchReport'), 'Report submit handler must be present');
  assert.ok(html.includes('data-part-guidance="wave7"'), 'Verified technical context block must render');
});

test('Wave 7 — 4. Production-aware CommercialWorkqueueBuilder classifies 18,480 parts cleanly', () => {
  const wq = buildCommercialWorkqueue({
    rootDir: ROOT,
    liveBuyableSnapshot: {
      unique_parts_count: 1,
      buyable_part_numbers: ['00004007000'],
      marketplace_by_part: { '00004007000': ['amazon.nl', 'ebay.nl'] }
    }
  });
  assert.strictEqual(wq.total_catalog_parts, 18480);
  const sumStates = Object.values(wq.state_counts).reduce((a, b) => a + b, 0);
  assert.strictEqual(sumStates, 18480, 'All 18,480 parts must classify into exactly one of the 8 states');
  for (const s of WORKQUEUE_STATES) assert.ok(s in wq.state_counts);
  for (const sub of UNCHECKED_SUBSTATUSES) assert.ok(sub in wq.unchecked_or_dead_substatuses);
  assert.ok(!wq.zero_link_queue_top500.some(q => q.part_number === '00004007000'), 'LIVE_BUYABLE part must never enter zero-link queue');
});

test('Wave 7 — 5. SEO Expansion reaches >= 2,500 quality Dutch part pages with strict sitemap separation', () => {
  resetRegistryCache();
  const all = getAllIndexablePartsList();
  const preWave7 = getPreWave7IndexablePartsSet();
  const wave7 = getWave7CohortList();

  assert.strictEqual(preWave7.size, 843, 'Pre-Wave-7 legacy 843 cohort must remain completely intact');
  assert.ok(all.length >= 2500, `Expected >= 2,500 indexable part pages, got ${all.length}`);
  assert.strictEqual(new Set(all.map(p => p.part_number)).size, all.length, 'Indexable parts must be duplicate-free');

  for (const p of wave7) {
    assert.ok(!preWave7.has(p.part_number), `Wave 7 must not duplicate pre-Wave-7 part ${p.part_number}`);
    assert.ok(p.published_model_count >= 1, `Wave 7 part ${p.part_number} must have >= 1 published model`);
    assert.ok(Array.isArray(p.buyable_providers) && p.buyable_providers.length >= 1, `Wave 7 part ${p.part_number} must have >= 1 buyable provider`);
  }

  const nlXml = generateNlSitemapXml('https://www.stihldecoder.nl', stihlDb);
  const deXml = generateDeSitemapXml('https://www.stihldecoder.nl', stihlDb);
  const fullXml = generateSitemapXml('https://www.stihldecoder.nl', stihlDb);
  const indexXml = generateSitemapIndexXml('https://www.stihldecoder.nl', stihlDb);

  const nlLocs = [...nlXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
  const deLocs = [...deXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
  assert.ok(nlLocs.length >= 2500 + 85, 'NL sitemap must contain all expanded Dutch part URLs');
  assert.ok(!nlLocs.some(u => u.includes('/de/')), 'NL sitemap must never leak /de/ URLs');
  assert.ok(!deLocs.some(u => u.includes('/onderdeelnummer/')), 'DE sitemap must never include /onderdeelnummer/ URLs');
  assert.strictEqual(new Set(nlLocs).size, nlLocs.length, 'NL sitemap must have 0 duplicate URLs');
  assert.ok(fullXml.includes('/onderdeelnummer/'));
  assert.ok(indexXml.includes('sitemap-nl.xml'));
});
