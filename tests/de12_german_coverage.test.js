/**
 * tests/de12_german_coverage.test.js
 *
 * Phase DE-12 contract tests:
 *  - the 27 new German models are published, resolve to a canonical record and
 *    carry a documented parts catalog,
 *  - no record marked EVIDENCE_STORE_LINKED enters a new batch,
 *  - every new model already has German direct offers for a real share of its
 *    parts,
 *  - each new model page and parts page is indexable, self-canonical and
 *    reciprocal in hreflang, and the parts page shows a direct Amazon.de button
 *    with the German tag,
 *  - both pages appear in /de/sitemap.xml, and the Dutch sitemap keeps every
 *    German URL out,
 *  - the DE-11 proofs now reach a published German page,
 *  - the alternative ASINs stay in NEEDS_EVIDENCE instead of being activated,
 *  - the Amazon.de proof refresh reports its own expiry state and fails closed.
 *
 * The live HTTP checks live in scripts/de12_publication_audit.mjs.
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
  getDePublishedModels,
  getDeIndexableModels,
  getDeModelPath,
  getDeModelPartsPath
} = await import('../src/i18n/dePublication.js');
const { renderGermanModelPage, renderGermanModelPartsPage } = await import('../src/components/de/GermanPages.js');
const { generateDeSitemapXml, generateNlSitemapXml } = await import('../src/components/SitemapGenerator.js');
const { PartCatalogResolver } = await import('../src/parts/PartCatalogResolver.js');
const { loadGermanDirectOfferIndex } = await import('../scripts/de6_catalog_inventory.mjs');
const {
  summarizeAmazonGermanEvidence,
  planAmazonGermanEvidenceRefresh,
  applyAmazonGermanEvidenceRefresh
} = await import('../src/affiliate/AmazonDeEvidenceRefresh.js');

const BASE = 'https://www.stihldecoder.nl';
const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
const registry = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'affiliate', 'verified_amazon_registry.json'), 'utf8'));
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

test('the DE-12 batch is published and every entry resolves to a real model record', () => {
  assert.equal(DE12_MODEL_SLUGS.length, 27, 'DE-12 publishes 27 models');
  // The catalog keeps growing after DE-12 (DE-13 adds 77 models). The DE-12
  // assertions below only require that its own 27 slugs are still published.
  assert.ok(DE_PILOT_MODELS.length >= 70, 'the German catalog grew from 43 to at least 70 models');
  assert.equal(models.length, database.models.length, 'every canonical model must resolve in the German database');
  for (const slug of DE12_MODEL_SLUGS) {
    const model = bySlug.get(slug);
    assert.ok(model, `${slug}: expected in the published German catalog`);
    assert.ok(getDeModelPath(model), `${slug}: German model path expected`);
    assert.ok(getDeModelPartsPath(model), `${slug}: German parts path expected`);
    assert.ok(partsOf(model).size > 0, `${slug}: documented parts catalog expected`);
  }
});

test('no linked record enters the DE-12 batch', () => {
  for (const slug of DE12_MODEL_SLUGS) {
    assert.notEqual(bySlug.get(slug).data_status, 'EVIDENCE_STORE_LINKED',
      `${slug}: a sitemap-exempt Dutch record may not open a German page`);
  }
});

test('every DE-12 model already has German direct offers for a real share of its parts', () => {
  const { amazon, ebay } = loadGermanDirectOfferIndex();
  for (const slug of DE12_MODEL_SLUGS) {
    const parts = partsOf(bySlug.get(slug));
    const withGermanOffer = [...parts].filter(part => amazon.has(part) || ebay.has(part));
    assert.ok(withGermanOffer.length >= 10,
      `${slug}: expected at least 10 parts with a German direct offer, found ${withGermanOffer.length}`);
  }
});

// --------------------------------------------------------------------- pages

test('every DE-12 model page is indexable, self-canonical and reciprocal in hreflang', () => {
  for (const slug of DE12_MODEL_SLUGS) {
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
  }
});

test('every DE-12 parts page shows a direct Amazon.de button with the German tag', () => {
  for (const slug of DE12_MODEL_SLUGS) {
    const model = bySlug.get(slug);
    const html = renderGermanModelPartsPage(model, database);
    const documented = (html.match(/data-de-part="/g) || []).length;
    assert.ok(documented >= 100, `${slug}: expected a substantial documented catalog, found ${documented}`);
    assert.ok(/amazon\.de\/dp\//.test(html), `${slug}: expected a direct Amazon.de link`);
    assert.ok(html.includes('tag=srihldecode00-21'), `${slug}: expected the German affiliate tag`);
    assert.ok(!html.includes('tag=srihldecoder2-21'), `${slug}: no Dutch affiliate tag on a German page`);
    assert.ok(!html.includes('href="https://amazon.nl/'), `${slug}: no Amazon.nl link on a German page`);
  }
});

// ------------------------------------------------------------------- sitemap

test('the German sitemap advertises every DE-12 page and the Dutch sitemap stays German-free', async () => {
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
  for (const slug of DE12_MODEL_SLUGS) {
    const model = bySlug.get(slug);
    assert.ok(dePaths.includes(getDeModelPath(model)), `${slug}: model URL missing from the German sitemap`);
    assert.ok(dePaths.includes(getDeModelPartsPath(model)), `${slug}: parts URL missing from the German sitemap`);
  }
  assert.equal(nlLocs.map(pathOf).filter(pathname => pathname.startsWith('/de/')).length, 0,
    'the Dutch sitemap must not advertise a German URL');
  assert.ok(nlLocs.length >= 4333, `the Dutch sitemap may not lose URLs (found ${nlLocs.length})`);
});

// ------------------------------------------------------------ DE-11 visibility

test('the DE-11 proofs now reach a published German page', () => {
  const published = new Set();
  for (const model of models) {
    for (const part of partsOf(model)) published.add(part);
  }
  const de11Parts = new Set();
  const de11Offers = (registry.offers || []).filter(offer => /^DE-?11/i.test(String(offer?.german_delivery_activation?.phase || '')));
  for (const offer of de11Offers) {
    const part = String(offer.part_number || '').replace(/[^0-9]/g, '');
    if (part) de11Parts.add(part);
  }
  const visible = [...de11Parts].filter(part => published.has(part));
  assert.ok(de11Parts.size >= 870, `expected at least 870 DE-11 parts, found ${de11Parts.size}`);
  assert.ok(visible.length >= 250, `expected at least 250 DE-11 parts on a published page, found ${visible.length}`);
});

test('the publication audit records the same batch and no page without a buy button', () => {
  const audit = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'affiliate', 'de12_publication.json'), 'utf8'));
  assert.equal(audit.phase, 'DE-12');
  assert.equal(audit.batch.models, DE12_MODEL_SLUGS.length);
  assert.equal(audit.after_published.models, 70, 'the DE-12 audit records the catalog of that moment');
  assert.ok(audit.after_published.direct_german_parts > audit.before_published.direct_german_parts,
    'the batch must add parts with a direct German buy option');
  const withoutButton = audit.pages.filter(page => !page.has_direct_german_button);
  assert.equal(withoutButton.length, 0, `pages without a direct German button: ${withoutButton.map(page => page.slug).join(', ')}`);
});

// ------------------------------------------------------------- alternatives

test('the alternative ASINs stay in NEEDS_EVIDENCE and nothing is activated', () => {
  const status = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'affiliate', 'de12_alternative_status.json'), 'utf8'));
  assert.equal(status.counts.alternatives, 209, 'all 209 alternatives must be triaged');
  assert.equal(status.counts.activated_by_this_phase, 0, 'no alternative may be activated without Two-Gate');
  assert.equal(status.counts.missing_independent_source, 209, 'no alternative has an independent ASIN source yet');
  assert.equal(status.policy.two_gate_required, true);
  for (const row of status.rows) {
    assert.ok(['NEEDS_EVIDENCE', 'ALREADY_ADJUDICATED'].includes(row.decision), `${row.asin}: unexpected decision ${row.decision}`);
    if (row.decision === 'ALREADY_ADJUDICATED') {
      assert.equal(row.resulting_status, row.registry_status, `${row.asin}: an adjudicated offer keeps its own status`);
    } else {
      assert.equal(row.resulting_status, 'ASIN_IDENTITY_UNVERIFIED', `${row.asin}: unproven ASIN must fail closed`);
    }
  }
});

// --------------------------------------------------------------- refresh (§5)

test('the Amazon.de refresh reports its expiry state without touching the registry', () => {
  const result = spawnSync(process.execPath, ['scripts/amazon_de_refresh.mjs', '--status', '--json'], {
    cwd: rootDir,
    encoding: 'utf8'
  });
  assert.equal(result.status, 0, result.stderr);
  const status = JSON.parse(result.stdout);
  assert.equal(status.mode, 'STATUS');
  assert.ok(status.evidence.total >= 1829, `expected the whole Amazon.de store, found ${status.evidence.total}`);
  assert.ok(status.evidence.usable > 0, 'expected usable German proof');
  assert.equal(status.evidence.expired, 0, 'proof may not be expired today');
  assert.ok(status.evidence.next_expiry, 'the next expiry date must be reported');
  assert.ok(status.evidence.runway_days > 0, 'the runway must be positive');
  assert.equal(status.evidence_buckets_sum_to_total, true, 'every record lands in exactly one bucket');
});

test('an expired proof fails closed and is never extended without a new observation', () => {
  const offers = registry.offers || [];
  const future = Date.parse('2027-01-20T00:00:00Z');
  const summary = summarizeAmazonGermanEvidence(offers, { now: future });
  assert.ok(summary.expired >= 1600, `expected the German proofs to be expired by then, found ${summary.expired}`);
  const plan = planAmazonGermanEvidenceRefresh(offers, { now: future });
  assert.ok(plan.entries.length > 0, 'a refresh must be planned before the proof runs out');
  const applied = applyAmazonGermanEvidenceRefresh(offers, [], { now: future, planAsins: plan.entries.map(entry => entry.asin) });
  assert.equal(applied.refreshed, 0, 'without a new observation nothing may be refreshed');
  const after = summarizeAmazonGermanEvidence(applied.offers, { now: future });
  assert.equal(after.usable + after.expiring, 0, 'expired proof may not become usable by itself');
});

console.log('');
if (failures > 0) {
  console.error(`DE-12 suites: ${failures} failed`);
  process.exit(1);
}
console.log('DE-12 suites: all passed');
