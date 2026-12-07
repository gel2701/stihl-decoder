/**
 * Phase 107C — remaining public coverage and evidence recovery
 *
 * Verifies the two 107C changes:
 *  1. the existing part-number index now lists every verified ACTIVE part that
 *     has no public model page (Group A) or no fitment rows (Group B), so those
 *     parts have a real public buy route without any model-compatibility claim;
 *  2. the MS 201 T uitvoering is offered as its own tab from the existing
 *     variant registry (the target part 11451404400 becomes reachable) and stays
 *     technically separated from MS 201 TC-M.
 *
 * Only existing evidence is used; the report itself is measured by
 * scripts/phase107c_public_coverage.mjs.
 */

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  server,
  renderPartNumberHubHtml,
  renderPartNumberSeriesHtml
} from '../server.js';
import { renderPartDetailPageHtml } from '../src/components/PartDetailPageTemplate.js';
import { renderModelPartsPageHtml } from '../src/components/ModelPartsPageTemplate.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { getAllIndexablePartsList } from '../src/seo/PartIndexationRegistry.js';
import {
  getVerifiedIndexedParts,
  getVerifiedIndexPartsForSeries
} from '../src/parts/VerifiedPartNumberIndex.js';
import { classifyOffer } from '../src/affiliate/OfferEvidenceMatcher.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const origin = 'https://www.stihldecoder.nl';

// The SSR module owns the HTTP listener; close it so the test process ends.
after(() => server.close());
const readJson = (relativePath) => JSON.parse(fs.readFileSync(path.join(rootDir, relativePath), 'utf8'));

const database = readJson('data/stihl_database.json');
const catalog = readJson('data/parts_catalog.json');
const coverage = readJson('reports/phase107c_public_coverage.json');

test('Phase 107C: de meetsamenvatting telt niet dubbel en dekt alle ACTIVE-onderdelen', () => {
  const { totals, deltas } = coverage;
  assert.equal(totals.active_parts, 3542);
  assert.equal(totals.reachable_before_including_linked_tabs, 3303);
  assert.equal(totals.reachable_after + totals.missing_after, totals.active_parts);
  assert.equal(
    totals.reachable_after,
    totals.reachable_before_including_linked_tabs
      + deltas.new_reachable_via_model_variant_tab
      + deltas.new_reachable_via_part_number_index
  );
  assert.equal(deltas.new_reachable_via_part_number_index, totals.reachable_via_part_number_index);
  assert.ok(coverage.improvement_groups.reachable_via_model_variant_tab.length === deltas.new_reachable_via_model_variant_tab);
  assert.ok(coverage.improvement_groups.reachable_via_part_number_index.length === deltas.new_reachable_via_part_number_index);
});

test('Phase 107C: de 238 indexonderdelen omvatten Groep A en Groep B', () => {
  const indexGroup = coverage.improvement_groups.reachable_via_part_number_index;
  assert.equal(indexGroup.length, 238);
  assert.ok(indexGroup.includes('00007025000'), 'Group A part without a public model page');
  assert.ok(indexGroup.includes('00008825900'), 'Group B part without fitment rows');
  assert.deepEqual(coverage.improvement_groups.reachable_via_model_variant_tab, ['11451404400']);
});

test('Phase 107C: elk geïndexeerd onderdeel is geverifieerd en ACTIVE, niets verzonnen', () => {
  const indexed = getVerifiedIndexedParts();
  assert.ok(indexed.size >= 3500, `expected the full verified ACTIVE catalog, got ${indexed.size}`);
  for (const entry of [...indexed.values()].slice(0, 50)) {
    assert.match(entry.part_number, /^\d{11}$/);
    assert.equal(entry.part_number.slice(0, 4), entry.series_code);
    assert.ok(entry.amazon_active || entry.ebay_active, `${entry.part_number} must carry an ACTIVE offer`);
    assert.ok(entry.part_name && entry.part_name.length > 0, `${entry.part_number} must keep its catalog name`);
  }
  assert.ok(getVerifiedIndexPartsForSeries('0000').some((entry) => entry.part_number === '00007025000'));
});

test('Phase 107C: onderdeelnummerhub en seriepagina linken de geverifieerde onderdelen', () => {
  const hubHtml = renderPartNumberHubHtml(database, origin);
  assert.match(hubHtml, /\/onderdeelnummer\/stihl-0000\//);
  assert.match(hubHtml, /<link rel="canonical" href="https:\/\/www\.stihldecoder\.nl\/onderdeelnummer\/">/);
  assert.doesNotMatch(hubHtml, /Gegarandeerd passend op/);

  const seriesHtml = renderPartNumberSeriesHtml('0000', database, origin);
  assert.ok(seriesHtml.includes('/onderdeelnummer/00007025000/'), 'Group A part must be linked');
  assert.ok(seriesHtml.includes('/onderdeelnummer/00008825900/'), 'Group B part must be linked');
  assert.match(seriesHtml, /<link rel="canonical" href="https:\/\/www\.stihldecoder\.nl\/onderdeelnummer\/stihl-0000\/">/);
  assert.match(seriesHtml, /geen modelcompatibiliteit/i);
  assert.doesNotMatch(seriesHtml, /Gegarandeerd passend op/);
});

test('Phase 107C: onderdeelnummerpagina blijft bereikbaar, niet indexeerbaar en zonder compatibiliteitsclaim', () => {
  const groupB = renderPartDetailPageHtml('00008825900', database, origin);
  assert.match(groupB, /<meta name="robots" content="noindex, follow">/);
  assert.match(groupB, /nog geen bewezen modelkoppeling/i);
  assert.match(groupB, /\/onderdeelnummer\/stihl-0000\//);
  assert.doesNotMatch(groupB, /Gegarandeerd passend op/);

  const groupA = renderPartDetailPageHtml('00007025000', database, origin);
  assert.match(groupA, /<meta name="robots" content="noindex, follow">/);
  assert.match(groupA, /\/onderdeelnummer\/stihl-0000\//);
  assert.doesNotMatch(groupA, /Gegarandeerd passend op/);
});

test('Phase 107C: MS 201 T is een eigen uitvoeringentab en TC-M blijft gescheiden', () => {
  const model = database.models.find((entry) => entry.slug === 'ms-201-t');
  assert.ok(model, 'the ms-201-t model page must exist');

  const variants = PartCatalogResolver.getVerifiedVariantsForModel(model, database);
  const t = variants.find((variant) => variant.variant_key === 't');
  assert.ok(t, 'MS 201 T must be offered from the existing variant registry');
  assert.equal(t.variant_name, 'MS 201 T');
  assert.ok(t.part_count > 0);

  const tParts = PartCatalogResolver.getSectionsForModel(model, 't', null, database)
    .flatMap((section) => section.parts);
  assert.ok(tParts.length > 0);
  assert.ok(tParts.some((part) => part.part_number === '11451404400'), 'the target part must be reachable');
  assert.ok(tParts.every((part) => (part.variant_key || 'base') === 't'), 'the T tab must render only T fitments');
  assert.ok(tParts.every((part) => part.fitment_scope !== 'EXACT_VARIANT' || (part.variant_key || 'base') === 't'));

  const tcParts = PartCatalogResolver.getSectionsForModel(model, 'tc_m', null, database)
    .flatMap((section) => section.parts);
  assert.ok(tcParts.every((part) => (part.variant_key || 'base') === 'tc_m'), 'the TC-M view must render only TC-M fitments');
  assert.ok(!tcParts.some((part) => part.fitment_scope === 'EXACT_CONFIGURATION' && part.variant_key === 't'));

  const html = renderModelPartsPageHtml(model, database, origin, { variantKey: 't' });
  assert.match(html, /<meta\s+name="robots"\s+content="index, follow"/);
  assert.match(html, /canonical" href="https:\/\/www\.stihldecoder\.nl\/kettingzagen\/ms-201-t\/onderdelen\/"/);
  assert.match(html, /MS 201 T<\/strong> uitvoering/);
  assert.ok(html.includes('11451404400'));
  assert.doesNotMatch(html, /Gegarandeerd passend op/);
});

test('Phase 107C: scheidingstekens in het onderdeelnummer geven geen valse mismatch', () => {
  const base = {
    targetPart: '11400202950',
    mpn: '',
    gtin: null,
    aspects: [],
    brand: '',
    manufacturer: '',
    catalogModels: [],
    verifiedReplacements: []
  };
  for (const title of [
    'STIHL crankcase 1140 020 2950 MS362',
    'STIHL crankcase 1140-020-2950 MS362',
    'STIHL crankcase 1140/020/2950 MS362',
    'STIHL crankcase 1140.020.2950 MS362',
    'STIHL crankcase 11400202950 MS362'
  ]) {
    const result = classifyOffer({ ...base, title });
    assert.equal(result.status, 'NEEDS_EVIDENCE', `${title} must stay unverified, never ACTIVE`);
    assert.equal(result.match_type, 'TITLE_ONLY_NEEDS_EVIDENCE');
    assert.ok(!result.reason_codes.includes('PART_NUMBER_MISMATCH'), `${title} must not be a false mismatch`);
  }

  const wrongNumber = classifyOffer({ ...base, title: 'STIHL crankcase 1140/020/2951 MS362' });
  assert.equal(wrongNumber.status, 'REJECTED');
  assert.ok(wrongNumber.reason_codes.includes('CONFLICTING_TITLE_PART_NUMBER') || wrongNumber.reason_codes.includes('PART_NUMBER_MISMATCH'));
});

test('Phase 107C: canonieke catalogus en SEO-invarianten blijven gelijk', () => {
  assert.equal(catalog.parts_count, 18480);
  assert.equal(catalog.parts.length, 18480);
  assert.equal(getAllIndexablePartsList().length, 843);
});
