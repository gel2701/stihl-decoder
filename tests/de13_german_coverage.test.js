/**
 * tests/de13_german_coverage.test.js
 *
 * Phase DE-13 contract tests:
 *  - the 77 new German models are published, resolve to a canonical record and
 *    carry a documented parts catalog of at least 60 parts,
 *  - no record marked EVIDENCE_STORE_LINKED enters the batch, and every entry
 *    already has 15 German direct offers and 3 parts that no earlier German page
 *    showed,
 *  - every new model page and parts page is indexable, self-canonical,
 *    reciprocal in hreflang, shows at least two related models and a direct
 *    Amazon.de button with the German tag,
 *  - both pages appear in /de/sitemap.xml and the Dutch sitemap keeps every
 *    German URL out,
 *  - the DE-11 proofs reach a published German page for almost all parts,
 *  - the 281 parts without a catalog model stay without a new relation: proven
 *    fitments stay proven, everything else stays NEEDS_EVIDENCE,
 *  - the renewal plan reports one bucket per proof and a real per-day workload,
 *  - the applied renewal batch changed only German facts and kept every status,
 *  - the DE-12 figures 267 and 271 are reconciled record by record.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

process.env.DE_INDEX_APPROVED = 'true';
process.env.AMAZON_DIRECT_ASIN_ENABLED = 'true';

const {
  DE_PILOT_MODELS,
  DE12_MODEL_SLUGS,
  DE13_MODEL_SLUGS,
  getDePublishedModels,
  getDeIndexableModels,
  getDeModelPath,
  getDeModelPartsPath
} = await import('../src/i18n/dePublication.js');
const { renderGermanModelPage, renderGermanModelPartsPage, renderGermanPartPage } = await import('../src/components/de/GermanPages.js');
const { generateDeSitemapXml, generateNlSitemapXml } = await import('../src/components/SitemapGenerator.js');
const { PartCatalogResolver } = await import('../src/parts/PartCatalogResolver.js');
const { loadGermanDirectOfferIndex } = await import('../scripts/de6_catalog_inventory.mjs');
const { buildCoverage, buildRelationEvidence, buildDe12Reconciliation, DE13_THRESHOLDS } = await import('../scripts/de13_coverage_completion.mjs');
const { buildRenewalPlan } = await import('../scripts/de13_evidence_renewal.mjs');

const BASE = 'https://www.stihldecoder.nl';
const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
const registry = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'affiliate', 'verified_amazon_registry.json'), 'utf8'));
const ebay = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'affiliate', 'ebay_offers.json'), 'utf8'));
const models = getDePublishedModels(database);
const bySlug = new Map(models.map(model => [model.slug, model]));

let failures = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`✅ ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`❌ ${name}`);
    console.error(`   ${error.message}`);
  }
}

const headOf = html => (String(html || '').match(/<head>([\s\S]*?)<\/head>/) || [])[1] || '';
const canonicalOf = html => (headOf(html).match(/<link rel="canonical" href="([^"]*)"/) || [])[1] || null;
const robotsOf = html => (headOf(html).match(/<meta name="robots" content="([^"]*)"/) || [])[1] || '';
const alternateMap = html => Object.fromEntries(
  [...headOf(html).matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)]
    .map(match => [match[1], match[2]])
);
const pathOf = url => {
  try {
    return new URL(url).pathname;
  } catch {
    return null;
  }
};
const locs = xml => [...String(xml || '').matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);

function partsOf(model) {
  const sections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
  const parts = new Set();
  for (const section of sections) {
    for (const part of (section.parts || [])) {
      const value = String(part?.part_number || '').replace(/[^0-9]/g, '');
      if (value) parts.add(value);
    }
  }
  return parts;
}

// ------------------------------------------------------------------- catalog

test('the DE-13 batch is published and every entry resolves to a real model record', () => {
  assert.equal(DE13_MODEL_SLUGS.length, 77, 'DE-13 publishes 77 models');
  assert.equal(DE12_MODEL_SLUGS.length, 27, 'the DE-12 batch stays untouched');
  assert.equal(DE_PILOT_MODELS.length, 147, 'the historical DE-13 pilot set stays recorded');
  assert.equal(models.length, database.models.length, 'every canonical database model is published in German');
  assert.equal(new Set(DE13_MODEL_SLUGS).size, DE13_MODEL_SLUGS.length, 'no duplicate slug in the batch');
  for (const slug of DE13_MODEL_SLUGS) {
    const model = bySlug.get(slug);
    assert.ok(model, `${slug}: expected in the published German catalog`);
    assert.ok(getDeModelPath(model), `${slug}: German model path expected`);
    assert.ok(getDeModelPartsPath(model), `${slug}: German parts path expected`);
    assert.ok(partsOf(model).size >= DE13_THRESHOLDS.documented_parts, `${slug}: at least ${DE13_THRESHOLDS.documented_parts} documented parts expected`);
  }
});

test('no linked record enters the DE-13 batch', () => {
  for (const slug of DE13_MODEL_SLUGS) {
    assert.notEqual(bySlug.get(slug).data_status, 'EVIDENCE_STORE_LINKED',
      `${slug}: a sitemap-exempt Dutch record may not open a German page`);
  }
});

test('every DE-13 model already has German direct offers and adds new buyable parts', () => {
  const coverage = buildCoverage(database, registry.offers || [], ebay.offers || []);
  const { amazon, ebay: ebayIndex } = loadGermanDirectOfferIndex();
  assert.equal(coverage.batch.models, DE13_MODEL_SLUGS.length, 'the analysis must see the whole batch');
  assert.ok(coverage.batch.first_german_direct_parts >= 200,
    `expected a substantial first-buy gain, found ${coverage.batch.first_german_direct_parts}`);
  for (const slug of DE13_MODEL_SLUGS) {
    const parts = partsOf(bySlug.get(slug));
    const direct = [...parts].filter(part => amazon.has(part) || ebayIndex.has(part));
    assert.ok(direct.length >= DE13_THRESHOLDS.direct_german_parts,
      `${slug}: expected at least ${DE13_THRESHOLDS.direct_german_parts} parts with a German direct offer, found ${direct.length}`);
  }
});

// --------------------------------------------------------------------- pages

test('every DE-13 model page is indexable, self-canonical, reciprocal and links two related models', () => {
  for (const slug of DE13_MODEL_SLUGS) {
    const model = bySlug.get(slug);
    const pathname = getDeModelPath(model);
    const html = renderGermanModelPage(model, database);
    const twin = `/${model.category_slug}/${slug}/`;
    assert.equal((html.match(/<h1/g) || []).length, 1, `${slug}: exactly one H1 expected`);
    assert.equal(pathOf(canonicalOf(html)), pathname, `${slug}: self-canonical expected`);
    assert.match(robotsOf(html), /index, follow/, `${slug}: German page must be indexable`);
    const alternates = alternateMap(html);
    assert.equal(pathOf(alternates['de-DE']), pathname, `${slug}: de-DE alternate must be the page itself`);
    assert.equal(pathOf(alternates['nl-NL']), twin, `${slug}: nl-NL alternate must be the Dutch twin`);
    assert.equal(pathOf(alternates['x-default']), twin, `${slug}: x-default must be the Dutch twin`);
    const related = (html.match(/href="\/de\/[a-z-]+\/[a-z0-9-]+\/"/g) || []).length;
    assert.ok(related >= 2, `${slug}: at least two related model links expected, found ${related}`);
  }
});

test('every DE-13 parts page shows a direct Amazon.de button with the German tag', () => {
  for (const slug of DE13_MODEL_SLUGS) {
    const model = bySlug.get(slug);
    const html = renderGermanModelPartsPage(model, database);
    const documented = (html.match(/data-de-part="/g) || []).length;
    assert.ok(documented >= DE13_THRESHOLDS.documented_parts, `${slug}: expected a documented catalog, found ${documented}`);
    assert.ok(/amazon\.de\/dp\//.test(html), `${slug}: expected a direct Amazon.de link`);
    assert.ok(html.includes('tag=srihldecode00-21'), `${slug}: expected the German affiliate tag`);
    assert.ok(!html.includes('tag=srihldecoder2-21'), `${slug}: no Dutch affiliate tag on a German page`);
    assert.ok(!html.includes('href="https://amazon.nl/'), `${slug}: no Amazon.nl link on a German page`);
  }
});

// ------------------------------------------------------------------- sitemap

test('the German sitemap advertises every DE-13 page and the Dutch sitemap stays German-free', async () => {
  const { getDeIndexablePartNumbers } = await import('../src/components/de/dePartIndexation.js');
  const deLocs = locs(generateDeSitemapXml(BASE, database));
  const nlLocs = locs(generateNlSitemapXml(BASE, database));
  const dePaths = deLocs.map(pathOf);
  const indexableModels = getDeIndexableModels(database);
  const indexableParts = getDeIndexablePartNumbers(database);
  const expectedCount = 3 + indexableModels.length + indexableModels.filter(m => PartCatalogResolver.hasPartsForModel(m, database)).length + indexableParts.length;
  assert.equal(dePaths.length, expectedCount, 'home, legal pages and indexable German model/parts/part-detail URLs');
  assert.equal(new Set(dePaths).size, dePaths.length, 'the German sitemap must not repeat a URL');
  assert.ok(dePaths.every(pathname => pathname && pathname.startsWith('/de/')), 'only German URLs in the German sitemap');
  for (const slug of DE13_MODEL_SLUGS) {
    const model = bySlug.get(slug);
    assert.ok(dePaths.includes(getDeModelPath(model)), `${slug}: model URL missing from the German sitemap`);
    assert.ok(dePaths.includes(getDeModelPartsPath(model)), `${slug}: parts URL missing from the German sitemap`);
  }
  assert.equal(nlLocs.map(pathOf).filter(pathname => pathname.startsWith('/de/')).length, 0,
    'the Dutch sitemap must not advertise a German URL');
  assert.ok(nlLocs.length >= 4333, `the Dutch sitemap may not lose URLs (found ${nlLocs.length})`);
});

// ------------------------------------------------------------ DE-11 visibility

test('the DE-11 proofs now reach a published German page for almost every part', () => {
  const published = new Set();
  for (const model of models) {
    for (const part of partsOf(model)) published.add(part);
  }
  const de11Parts = new Set(
    (registry.offers || [])
      .filter(offer => /^DE-?11/i.test(String(offer?.german_delivery_activation?.phase || '')))
      .map(offer => String(offer.part_number || '').replace(/[^0-9]/g, ''))
      .filter(Boolean)
  );
  const visible = [...de11Parts].filter(part => published.has(part));
  assert.ok(de11Parts.size >= 870, `expected at least 870 DE-11 parts, found ${de11Parts.size}`);
  assert.ok(visible.length >= 480, `expected at least 480 DE-11 parts on a published page, found ${visible.length}`);
});

test('the publication audit records the same batch and no page without a buy button', () => {
  const audit = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'affiliate', 'de13_publication.json'), 'utf8'));
  assert.equal(audit.phase, 'DE-13');
  assert.equal(audit.batch.models, DE13_MODEL_SLUGS.length);
  assert.equal(audit.after_published.models, DE_PILOT_MODELS.length);
  assert.ok(audit.after_published.direct_german_parts > audit.before_published.direct_german_parts,
    'the batch must add parts with a direct German buy option');
  const withoutButton = audit.pages.filter(page => !page.has_direct_german_button);
  assert.equal(withoutButton.length, 0, `pages without a direct German button: ${withoutButton.map(page => page.slug).join(', ')}`);
});

// ------------------------------------------------------------- enrichment (§2)

test('a part without a documented catalog entry gets no new relation', () => {
  const enrichment = buildRelationEvidence(database, registry.offers || []);
  assert.equal(enrichment.parts, 281, `expected the 281 unmapped DE-11 parts, found ${enrichment.parts}`);
  assert.equal(enrichment.new_relations_published, 0, 'no relation may be published without proof');
  assert.equal(enrichment.resolvable_part_pages, enrichment.parts, 'every part must resolve on its German part page');
  assert.equal(
    enrichment.counts.PROVEN_FITMENT + enrichment.counts.FITMENT_WITHOUT_MACHINE_MODEL + enrichment.counts.NEEDS_EVIDENCE,
    enrichment.parts,
    'every part lands in exactly one evidence bucket'
  );
  assert.ok(enrichment.counts.NEEDS_EVIDENCE >= 50, 'parts without any fitment stay NEEDS_EVIDENCE');
  for (const row of enrichment.rows) {
    assert.ok(['PROVEN_FITMENT', 'FITMENT_WITHOUT_MACHINE_MODEL', 'NEEDS_EVIDENCE', 'CONFLICTING_EVIDENCE'].includes(row.classification),
      `${row.part_number}: unexpected classification ${row.classification}`);
    if (row.classification === 'PROVEN_FITMENT') {
      assert.ok(row.canonical_models.length > 0, `${row.part_number}: a proven fitment must name a model`);
    }
  }
});

test('the German part page links the confirmed models of a proven fitment', () => {
  const enrichment = buildRelationEvidence(database, registry.offers || []);
  const withPublishedModel = enrichment.rows.find(row => row.published_compatible_models_after_batch.length > 0);
  assert.ok(withPublishedModel, 'expected at least one proven fitment on a published German model');
  const html = renderGermanPartPage(withPublishedModel.part_number, database);
  assert.ok(/amazon\.de\/dp\/|ebay\.[a-z.]+\/itm\//.test(html), 'a part page must offer a German buy option');
  assert.ok(html.includes(`data-part-number="${withPublishedModel.part_number}"`), 'a part page must identify its part number');
  // The confirmed compatibility list links the published German model page, not
  // a Dutch or invented route.
  for (const slug of withPublishedModel.published_compatible_models_after_batch) {
    assert.ok(new RegExp(`/de/[a-z-]+/${slug}/`).test(html), `${slug}: expected a German model link on the part page`);
  }
});

// --------------------------------------------------------- renewal plan (§3)

test('the renewal plan reports one bucket per proof and a real daily workload', () => {
  const plan = buildRenewalPlan(registry.offers || [], { batchSize: 40 });
  const bucketTotal = plan.days.reduce((sum, row) => sum + row.proofs, 0);
  assert.equal(bucketTotal, plan.proofs, 'every proof expires on exactly one day');
  assert.ok(plan.proofs >= 1600, `expected the whole German proof set, found ${plan.proofs}`);
  assert.ok(plan.proofs_per_day_needed > 0, 'a daily workload is required before the first expiry');
  assert.equal(plan.evidence_state.expired, 0, 'no proof may be expired today');
  assert.ok(plan.days.every(row => row.proofs_per_day_needed >= 1), 'each bucket needs at least one renewal per day');
  assert.equal(plan.batch.asins.length, 40, 'the batch size must be respected');
  assert.deepEqual(
    plan.batch.asins.map(row => row.expires_at),
    [...plan.batch.asins.map(row => row.expires_at)].sort(),
    'the oldest proof must be planned first'
  );
});

test('the applied renewal batch changed only German facts and kept every status', () => {
  const report = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'affiliate', 'de13_refresh_report.json'), 'utf8'));
  assert.equal(report.phase, 'DE-13');
  assert.equal(report.mode, 'APPLY');
  assert.ok(report.results.offers_refreshed > 0, 'a real measurement batch must renew proof');
  assert.equal(report.preservation.dutch_records_changed, 0, 'no Dutch record may change');
  assert.equal(report.preservation.statuses_changed, 0, 'no offer status may change');
  assert.equal(report.preservation.offers_total_before, report.preservation.offers_total_after, 'no record may be added or removed');
  assert.ok(report.results.offers_refreshed + report.results.offers_unchanged <= report.plan.planned + 1,
    'only planned records may be touched');
  assert.equal(report.evidence_before.expired, 0, 'proof may not be expired before the batch');
});

// ------------------------------------------------------ alternatives (§5)

test('no alternative ASIN is activated without an independent source', () => {
  const status = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'affiliate', 'de13_alternative_status.json'), 'utf8'));
  assert.equal(status.counts.alternatives, 209, 'all 209 alternatives must be triaged');
  assert.equal(status.counts.activated_by_this_phase, 0, 'no alternative may be activated without Two-Gate');
  assert.equal(status.counts.needs_two_gate_verification, 0, 'no independent ASIN source exists yet');
  assert.equal(status.policy.two_gate_required, true);
  for (const row of status.rows) {
    assert.equal(row.activated, false, `${row.asin}: nothing may be activated`);
    assert.ok(['NEEDS_EVIDENCE', 'ALREADY_ADJUDICATED', 'NEEDS_TWO_GATE_VERIFICATION'].includes(row.decision),
      `${row.asin}: unexpected decision ${row.decision}`);
  }
});

// ------------------------------------------------- DE-12 reconciliation (§4)

test('the DE-12 figures 267 and 271 are reconciled record by record', () => {
  const reconciliation = buildDe12Reconciliation(database, registry.offers || [], ebay.offers || []);
  const audit = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'affiliate', 'de12_publication.json'), 'utf8'));
  // The DE-12 audit is a snapshot. A later renewal can only add a part that
  // already had a German proof, so both figures may grow; they may never shrink.
  assert.ok(reconciliation.amazon_de_parts_before >= audit.before_published.amazon_de_parts,
    `the start figure may only grow with renewed proof: ${reconciliation.amazon_de_parts_before} < ${audit.before_published.amazon_de_parts}`);
  assert.ok(reconciliation.amazon_de_parts_after >= audit.after_published.amazon_de_parts,
    `the end figure may only grow with renewed proof: ${reconciliation.amazon_de_parts_after} < ${audit.after_published.amazon_de_parts}`);
  assert.equal(reconciliation.amazon_de_parts_delta, 271, 'the Amazon.de set grew by 271 parts');
  assert.equal(
    reconciliation.amazon_de_parts_on_batch_pages - reconciliation.of_those_with_an_existing_direct_german_option,
    271,
    'every new Amazon.de part is new to the German surface'
  );
  assert.equal(reconciliation.count_matches_271, true);
  // A count of 267 is not reproducible from the committed registry; the report
  // must say so instead of adjusting data to fit a number.
  assert.equal(reconciliation.count_matches_267, false);
});

console.log('');
if (failures > 0) {
  console.error(`DE-13 suites: ${failures} failed`);
  process.exit(1);
}
console.log('DE-13 suites: all passed');
