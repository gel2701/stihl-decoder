/**
 * tests/ux1b_visual_parts.test.js
 *
 * UX-1B — Visual parts experience and commercial presentation.
 * Covers: first-party part-type finder (no official STIHL claim, no invented
 * positions/compatibility, cloned buy buttons), MS 192 variant flow, NL/DE
 * parity, viewer compatibility/supersession fields, telemetry allowlists and
 * suppression of public supersessions from data/parts_supersessions.json.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

process.env.DE_INDEX_APPROVED = 'true';
process.env.AFFILIATE_ENABLED = 'true';
process.env.AMAZON_AFFILIATE_ENABLED = 'true';
process.env.EBAY_ENABLED = 'true';
process.env.EBAY_AFFILIATE_ENABLED = 'true';
process.env.AMAZON_ASSOCIATE_TAG_DE = process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21';

const { PartCatalogResolver } = await import('../src/parts/PartCatalogResolver.js');
const { PartNormalizer } = await import('../src/parts/PartNormalizer.js');
const { buildVisualPartGroups, renderPartsVisualFinderHtml, visualExcludeTypesForContext, VISUAL_PART_TYPES } = await import('../src/components/PartsVisualFinder.js');
const { renderGermanModelPage } = await import('../src/components/de/GermanPages.js');
const { isBatteryModel, getSafeCategorySlug } = await import('../src/publicationRules.js');
const { renderModelPageHtml } = await import('../src/components/ModelPageTemplate.js');
const { renderModelPartsPageHtml } = await import('../src/components/ModelPartsPageTemplate.js');
const { renderGermanModelPartsPage } = await import('../src/components/de/GermanPages.js');

const BASE = 'https://www.stihldecoder.nl';
const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
database.public_evidence = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'public_evidence_facts.json'), 'utf8'));

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`✅ ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`❌ ${name}`);
    console.error(`   ${error.message}`);
  }
}
function getModel(slug, name) {
  const m = database.models.find((x) => x.slug === slug || x.model_name === name);
  assert.ok(m, `model not found: ${slug}`);
  return m;
}
function extractVisualJson(html) {
  const match = html.match(/data-visual-parts-json="true">([\s\S]*?)<\/script>/);
  assert.ok(match, 'visual finder JSON missing');
  return JSON.parse(match[1]);
}
function extractInlineScript(html, attr) {
  const match = html.match(new RegExp(`<script[^>]*${attr}[^>]*>([\\s\\S]*?)<\\/script>`));
  assert.ok(match, `inline script ${attr} missing`);
  return match[1];
}
function rowSnippet(html, pn) {
  const idx = html.indexOf(`data-diagram-part-row="true" data-part-number="${pn}"`);
  if (idx < 0) return null;
  const rest = html.slice(idx);
  const end = rest.search(/<\/tr>|<\/article>/);
  return end > 0 ? rest.slice(0, end) : rest.slice(0, 4000);
}

test('visual finder exposes fifteen first-party technical part-type illustrations and generic type labels', () => {
  assert.equal(VISUAL_PART_TYPES.length, 15);
  const ids = VISUAL_PART_TYPES.map((t) => t.id).sort();
  assert.deepEqual(ids, ['airfilter', 'blade', 'carburetor', 'clutch', 'cylinder', 'fuelfilter', 'guidebar', 'ignition', 'muffler', 'oilpump', 'piston', 'sawchain', 'sparkplug', 'sprocket', 'starter']);
  for (const type of VISUAL_PART_TYPES) {
    assert.ok(type.labels.nl && type.labels.de, `labels missing for ${type.id}`);
    assert.ok(type.icon.includes('<svg') && type.icon.includes('viewBox="0 0 64 64"'));
    assert.ok(type.icon.includes('<circle') || type.icon.includes('<rect') || type.icon.includes('<path'));
  }
});

test('visual finder groups only the verified parts passed in and never invents compatibility', () => {
  const provided = [
    { part_number: '1148 791 0600', part_name_normalized: 'Luchtfilter', section_name: 'Filters' },
    { part_number: '11487910600', part_name_normalized: 'Luchtfilter dubbel', section_name: 'Filters' },
    { part_number: '99990000001', part_name_normalized: 'Onbekend toebehoor', section_name: 'Overig' }
  ];
  const groups = buildVisualPartGroups(provided, 'nl-NL');
  assert.equal(groups.length, 1);
  assert.equal(groups[0].id, 'airfilter');
  assert.deepEqual(groups[0].parts.map((p) => p.part_number), ['11487910600']);
  assert.equal(groups[0].parts.length, 1, 'duplicate part numbers collapse');
  assert.ok(!groups.some((g) => g.parts.some((p) => p.part_number === '99990000001')));
  const deGroups = buildVisualPartGroups([{ part_number: '11487910600', part_name: 'Luftfilter' }], 'de-DE');
  assert.equal(deGroups[0].label, 'Luftfilter');
});

test('visual finder shows name, OEM number, compatibility, replacement number and buy-container for each part', () => {
  const html = renderPartsVisualFinderHtml({
    modelName: 'MS 440', modelSlug: 'ms-440', variantLabel: 'MS 440 C',
    parts: [{ part_number: '11281621000', part_name_normalized: 'Luchtfilter', superseded_by: '11281621001' }],
    locale: 'nl-NL'
  });
  const json = extractVisualJson(html);
  const info = json.parts['11281621000'];
  assert.ok(info, 'part info missing');
  assert.equal(info.part_number_display, '1128 162 1000');
  assert.equal(info.name, 'Luchtfilter');
  assert.equal(info.compat, 'STIHL MS 440 — MS 440 C');
  assert.equal(info.replacement, '1128 162 1001');
  assert.equal(info.replacement_url, '/onderdeelnummer/11281621001/');
  assert.equal(info.url, '/onderdeelnummer/11281621000/');
  assert.ok(html.includes('geen officiële STIHL-tekening'), 'must state it is not an official STIHL drawing');
  assert.ok(!/officiële (STIHL )?explosietekening/i.test(html));
  assert.ok(html.includes('data-visual-type-grid="true"'));
  assert.ok(html.includes('<noscript>') || html.includes('<noscript '), 'no-JS fallback required');
  assert.ok(html.includes('min-h-[44px]'), 'touch target sizing required');
  // Inline script must compile and clone from existing server-rendered buy block.
  const script = extractInlineScript(html, 'data-parts-visual-finder-script');
  assert.doesNotThrow(() => new Function(script));
  assert.ok(script.includes("row.querySelector('[data-diagram-part-buy]')"));
  assert.ok(script.includes("parts_visual_type_click"));
});

test('NL and DE priority model pages render the visual finder only with verified rows and keep buy buttons cloned from those rows', () => {
  for (const [slug, name] of [['ms-170', 'MS 170'], ['ms-180', 'MS 180'], ['ms-192', 'MS 192'], ['ms-211', 'MS 211'], ['ms-260', 'MS 260'], ['ms-261', 'MS 261'], ['fs-65', 'FS 65'], ['fs-55', 'FS 55'], ['fs-85', 'FS 85'], ['ts-360', 'TS 360']]) {
    const model = getModel(slug, name);
    const nl = renderModelPartsPageHtml(model, database, BASE, {});
    const de = renderGermanModelPartsPage(model, database, {});
    assert.ok(nl.includes('data-parts-visual-finder="true"'), `NL visual finder missing on ${slug}`);
    assert.ok(de.includes('data-parts-visual-finder="true"'), `DE visual finder missing on ${slug}`);
    assert.ok(nl.includes('geen officiële STIHL-tekening'), `NL disclaimer missing on ${slug}`);
    assert.ok(de.includes('keine offizielle STIHL-Zeichnung'), `DE disclaimer missing on ${slug}`);
    for (const [locale, html] of [['nl', nl], ['de', de]]) {
      const json = extractVisualJson(html);
      const pns = Object.keys(json.parts);
      assert.ok(pns.length > 0, `${locale} visual finder has no parts on ${slug}`);
      for (const pn of pns) {
        const row = rowSnippet(html, pn);
        assert.ok(row, `${locale} visual part ${pn} has no server-rendered row on ${slug}`);
        assert.ok(row.includes('data-diagram-part-buy="true"'), `${locale} visual part ${pn} has no buy block source on ${slug}`);
      }
      const script = extractInlineScript(html, 'data-parts-visual-finder-script');
      assert.doesNotThrow(() => new Function(script), `${locale} visual script invalid on ${slug}`);
    }
  }
});

test('MS 192 gets variant prompt and variant views expose viewer, visual finder and matching variant compatibility (NL + DE)', () => {
  const model = getModel('ms-192', 'MS 192');
  const nlBase = renderModelPartsPageHtml(model, database, BASE, {});
  const deBase = renderGermanModelPartsPage(model, database, {});
  assert.ok(!nlBase.includes('data-diagram-viewer="true"'), 'MS 192 base must not fabricate positions');
  assert.ok(nlBase.includes('data-variant-prompt="true"'), 'NL variant prompt missing');
  assert.ok(nlBase.includes('data-variant-prompt-link="c_e"') && nlBase.includes('data-variant-prompt-link="t"'));
  assert.ok(deBase.includes('?variante=c_e') || deBase.includes('?variant=c_e'), 'DE variant links missing');
  assert.ok(nlBase.includes('data-parts-visual-finder="true"'), 'MS 192 base must still offer part-type finder from verified base parts');

  for (const variantKey of ['c_e', 't']) {
    const nl = renderModelPartsPageHtml(model, database, BASE, { variantKey });
    const de = renderGermanModelPartsPage(model, database, { variant: variantKey });
    assert.ok(nl.includes('data-diagram-viewer="true"'), `NL MS 192 viewer missing for ${variantKey}`);
    assert.ok(de.includes('data-diagram-viewer="true"'), `DE MS 192 viewer missing for ${variantKey}`);
    assert.ok(nl.includes('data-parts-visual-finder="true"'));
    assert.ok(de.includes('data-parts-visual-finder="true"'));
    assert.ok(nl.includes(`STIHL MS 192 — MS 192 ${variantKey === 'c_e' ? 'C-E' : 'T'}`), `NL compat label missing for ${variantKey}`);
    const jsonNl = extractVisualJson(nl);
    for (const info of Object.values(jsonNl.parts)) {
      assert.ok(info.compat.includes('MS 192'), 'visual part missing model compatibility');
    }
    const viewerScript = extractInlineScript(nl, 'data-diagram-viewer');
    assert.ok(viewerScript.length > 0);
  }
  // Drafting prompt must not appear when a variant is selected.
  const nlSelected = renderModelPartsPageHtml(model, database, BASE, { variantKey: 'c_e' });
  assert.ok(!nlSelected.includes('data-variant-prompt="true"'), 'variant prompt must hide after selection');
  // Model page commercial actions stay intact.
  const modelPage = renderModelPageHtml(model, database, BASE);
  assert.ok(modelPage.includes('data-model-commercial-actions="true"'));
});

test('part-type finder covers recognizable types on every priority model, including MS 192', () => {
  for (const [slug, name] of [['ms-170', 'MS 170'], ['ms-180', 'MS 180'], ['ms-192', 'MS 192'], ['ms-211', 'MS 211'], ['ms-260', 'MS 260'], ['ms-261', 'MS 261'], ['fs-65', 'FS 65'], ['fs-55', 'FS 55'], ['fs-85', 'FS 85'], ['ts-360', 'TS 360']]) {
    const model = getModel(slug, name);
    const parts = new Map();
    for (const sections of [PartCatalogResolver.getSectionsForModel(model, null, null, database)]) {
      for (const sec of sections || []) for (const part of sec.parts || []) parts.set(part.part_number, { ...part, section_name: sec.section_name });
    }
    for (const variant of PartCatalogResolver.getVerifiedVariantsForModel(model, database) || []) {
      for (const sec of PartCatalogResolver.getSectionsForModel(model, variant.variant_key, null, database) || []) {
        for (const part of sec.parts || []) if (!parts.has(part.part_number)) parts.set(part.part_number, { ...part, section_name: sec.section_name });
      }
    }
    const groups = buildVisualPartGroups([...parts.values()], 'nl-NL');
    assert.ok(groups.length > 0, `no recognizable part types for ${slug}`);
    assert.ok(groups.reduce((n, g) => n + g.parts.length, 0) >= 2, `too few recognizable parts for ${slug}`);
  }
});

test('visual finder labels stay within drive and category context (battery tools, trimmers, chainsaws)', () => {
  const batteryModels = ['MSA 160 C-B', 'MSA 220 C-B', 'MSA 200 C-B', 'HTA 66', 'HTA 86', 'MSA 161'];
  for (const name of batteryModels) {
    const model = database.models.find((m) => m.model_name === name);
    assert.ok(model, `battery model missing: ${name}`);
    assert.equal(isBatteryModel(model), true, `${name} expected battery model`);
    const exclude = visualExcludeTypesForContext({ isBattery: true, categorySlug: getSafeCategorySlug(model) });
    for (const type of ['sparkplug', 'carburetor', 'fuelfilter', 'ignition', 'muffler', 'piston', 'cylinder', 'clutch']) assert.ok(exclude.includes(type), `${name} exclude missing ${type}`);
    const nl = renderModelPartsPageHtml(model, database, BASE, {});
    const de = renderGermanModelPartsPage(model, database, {});
    for (const html of [nl, de]) {
      for (const term of ['Brandstoffilter', 'Bougie', 'Carburateur', 'Kraftstofffilter', 'Zündkerze', 'Vergaser']) {
        assert.ok(!html.includes(`>${term}<`), `${name} still renders petrol type label ${term}`);
      }
      assert.ok(!html.includes('>Brandstoffilter<') && !html.includes('>Bougie<') && !html.includes('>Carburateur<'));
    }
  }
  // Trimmers never get chainsaw chain/bar pictogram labels; chainsaws never get mowing-blade labels.
  const fs65 = getModel('fs-65', 'FS 65');
  const trimmerExclude = visualExcludeTypesForContext({ isBattery: false, categorySlug: getSafeCategorySlug(fs65) });
  assert.ok(trimmerExclude.includes('sawchain') && trimmerExclude.includes('guidebar'));
  const fsHtml = renderModelPartsPageHtml(fs65, database, BASE, {});
  assert.ok(!fsHtml.includes('>Zaagketting<') && !fsHtml.includes('>Zaagblad<'));
  const ms260 = getModel('ms-260', 'MS 260');
  const sawExclude = visualExcludeTypesForContext({ isBattery: false, categorySlug: getSafeCategorySlug(ms260) });
  assert.ok(sawExclude.includes('blade'));
  assert.ok(!renderModelPartsPageHtml(ms260, database, BASE, {}).includes('>Maaiblad<'));
});

test('viewer panel carries compatibility and public supersession replacement data (MS 440)', () => {
  const model = getModel('ms-440', 'MS 440');
  const sections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
  const hit = sections.flatMap((s) => s.parts || []).find((p) => p.part_number === '11281621000');
  assert.ok(hit, 'MS 440 sample part missing');
  assert.equal(hit.superseded_by, '11281621001');
  assert.equal(hit.supersession_source_document, 'TI_37_2001_02_01_01');
  const sectionIndex = sections.findIndex((s) => (s.parts || []).some((p) => p.part_number === '11281621000'));
  assert.ok(sectionIndex >= 0, 'sample part section missing');
  const html = renderModelPartsPageHtml(model, database, BASE, { diagramSectionIndex: sectionIndex });
  assert.ok(html.includes('data-diagram-panel-compat="true"'));
  assert.ok(html.includes('data-diagram-panel-replacement="true"'));
  const json = JSON.parse((html.match(/data-diagram-parts-json="true">([\s\S]*?)<\/script>/) || [])[1] || '{}');
  assert.equal(json['11281621000'].replacement, '1128 162 1001');
  assert.equal(json['11281621000'].replacement_url, '/onderdeelnummer/11281621001/');
  assert.ok(json['11281621000'].compat.startsWith('STIHL MS 440'));
});

test('parts_visual_type_click is allowlisted in analytics, site tracker and server with zero-PII fields', () => {
  const analytics = fs.readFileSync(path.join(rootDir, 'src/components/AnalyticsTracker.js'), 'utf8');
  const siteAnalytics = fs.readFileSync(path.join(rootDir, 'src/components/SiteAnalytics.js'), 'utf8');
  const serverSource = fs.readFileSync(path.join(rootDir, 'server.js'), 'utf8');
  assert.ok(analytics.includes('parts_visual_type_click'));
  assert.ok(siteAnalytics.includes('parts_visual_type_click'));
  assert.ok(serverSource.includes('EVENT_TYPES.PARTS_VISUAL_TYPE_CLICK'));
  assert.ok(siteAnalytics.includes('action_context'));
  assert.ok(!/serial_number\s*:/.test(siteAnalytics.slice(siteAnalytics.indexOf('var safePayload'), siteAnalytics.indexOf('var serialized'))));
});

console.log(`\nUX-1B summary: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
