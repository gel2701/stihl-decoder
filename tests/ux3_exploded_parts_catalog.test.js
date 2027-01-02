/**
 * tests/ux3_exploded_parts_catalog.test.js
 *
 * UX-3 — Interactive exploded parts catalog contracts.
 * Covers: the diagram source & rights register (verified pages, rights status,
 * position bindings), verified external source references
 * ("Bekijk technische onderdelentekening") without copying or hotlinking
 * artwork, the licensed-drawing branch (only with recorded permission and
 * verified catalog positions), fullscreen, variant selection, part list,
 * NL/DE parity, buy-component preservation and canonical invariants.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PRIMARY_ORIGIN } from '../src/config.js';
import { renderModelPartsPageHtml } from '../src/components/ModelPartsPageTemplate.js';
import { renderGermanModelPartsPage } from '../src/components/de/GermanPages.js';
import { renderPartsDiagramViewerHtml, layoutDiagramPositions } from '../src/components/PartsDiagramViewer.js';
import { resolveDiagramSourceContext, loadDiagramRightsRegister } from '../src/parts/DiagramSourceRegister.js';
import { isPartIndexable } from '../src/seo/PartIndexationRegistry.js';
import { generateSitemapXml } from '../src/components/SitemapGenerator.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
const catalog = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'parts_catalog.json'), 'utf8'));
const register = loadDiagramRightsRegister();
const verification = JSON.parse(fs.readFileSync(path.join(rootDir, 'output', 'ux3', 'source_verification.json'), 'utf8'));

const PRIORITY_MODELS = ['MS 170', 'MS 180', 'MS 192', 'MS 211', 'MS 260', 'MS 261', 'FS 55', 'FS 65', 'FS 85', 'TS 360'];
const VIEWER_PRIORITY_MODELS = ['MS 170', 'MS 180', 'MS 211', 'MS 260', 'MS 261', 'FS 55', 'FS 65', 'FS 85', 'TS 360'];

function getModel(name) {
  const model = database.models.find((m) => m.model_name === name);
  assert.ok(model, `model not found: ${name}`);
  return model;
}

function extractViewerScript(html) {
  const match = html.match(/<script[^>]*data-diagram-viewer[^>]*>([\s\S]*?)<\/script>/);
  assert.ok(match, 'viewer inline script missing');
  return match[1];
}

test('UX-3.1 rights register records sources, rights, permission status and verified references', () => {
  assert.equal(register.schema_version, 'ux3-diagram-rights-register-v1');
  assert.equal(register.policy.public_artwork_published, 0);
  assert.equal(register.policy.images_downloaded_into_repository, 0);
  assert.equal(register.policy.hotlinked_drawings, 0);
  assert.deepEqual(register.drawings, [], 'No licensed drawing exists before written permission');

  for (const sourceId of ['keizers', 'vankats', 'diyspareparts', 'lsengineers', 'motoruf', 'ghs', 'stihl_official', 'ari_partstream']) {
    const source = register.sources[sourceId];
    assert.ok(source, `source ${sourceId} missing`);
    assert.ok(source.publication_status, `${sourceId} publication_status missing`);
    assert.ok(source.reuse_decision, `${sourceId} reuse_decision missing`);
    assert.ok(source.rights_holder, `${sourceId} rights_holder missing`);
    assert.equal(source.permission_status, 'NOT_REQUESTED');
    assert.ok(!['PUBLICATION_ALLOWED'].includes(source.publication_status), `${sourceId} must not claim publication permission`);
  }
  assert.equal(register.sources.stihl_official.publication_status, 'PUBLICATION_RESTRICTED');
  assert.equal(register.sources.ari_partstream.reuse_decision, 'COMMERCIAL_LICENCE_REQUIRED');
  assert.equal(register.sources.ghs.reuse_decision, 'EXTERNAL_REFERENCE_ONLY_NOT_VERIFIED');

  const modelSlugs = Object.keys(register.models);
  assert.ok(modelSlugs.length >= 15, 'expected the 10 priority + GSC priority models');
  for (const name of PRIORITY_MODELS) {
    const model = getModel(name);
    const slug = model.slug || String(model.id).replace(/_/g, '-');
    const entry = register.models[slug];
    assert.ok(entry, `priority model ${name} missing from register`);
    assert.ok(entry.source_refs.length > 0, `priority model ${name} has no source refs`);
    assert.equal(entry.canonical_model_id, model.id);
    for (const ref of entry.source_refs) {
      assert.ok(String(ref.verification_status).startsWith('VERIFIED'), `${name} ref not verified: ${ref.source_url}`);
      assert.equal(ref.http_status, 200);
      assert.ok(ref.rights_holder && ref.model_slug && ref.machine_group);
      assert.ok(Object.prototype.hasOwnProperty.call(ref, 'variant_key'));
      assert.ok(Object.prototype.hasOwnProperty.call(ref, 'position_binding'));
      assert.equal(ref.permission_status, 'NOT_REQUESTED');
      assert.ok(ref.publication_status && ref.publication_status !== 'PUBLICATION_ALLOWED');
      assert.ok(/^https:\/\//.test(ref.source_url));
    }
  }
});

test('UX-3.2 every external source page was verified and no artwork image was stored or embedded', () => {
  assert.ok(verification.total_pages_checked >= 267);
  assert.equal(verification.http_ok, verification.total_pages_checked, 'all checked source pages responded OK');
  assert.ok(verification.by_source.keizers.ok >= 262);
  assert.equal(verification.by_source.diyspareparts.ok, 3);
  assert.equal(verification.by_source.vankats.ok, 2);
  const raw = fs.readFileSync(path.join(rootDir, 'data', 'diagram_rights_register.json'), 'utf8');
  assert.ok(!/media\/catalog|\.jpg|\.jpeg|\.png|\.webp|diagram_image_url/i.test(raw), 'register must not store drawing image URLs');
  assert.ok(!/"publication_status": "PUBLICATION_ALLOWED"/.test(raw), 'no source or drawing is marked publishable');
});

test('UX-3.3 proven source position bindings match our own catalog positions (MS 260 example)', () => {
  const ms260 = register.models['ms-260'];
  const carter = ms260.source_refs.find((ref) => ref.machine_group === 'Carter');
  assert.ok(carter, 'MS 260 Carter source ref missing');
  assert.equal(carter.source_id, 'keizers');
  assert.equal(carter.has_drawing_on_source_page, true);
  assert.ok(carter.source_position_count >= 30);
  assert.ok(carter.matched_positions >= 28, 'verified positions must match catalog positions');
  assert.equal(carter.position_binding, 'VERIFIED_SOURCE_TO_CATALOG_POSITIONS');
  // Position 1 = 1121-020-2125 is verified in the source page and in our catalog.
  assert.ok(carter.source_positions.some(([pos, pn]) => pos === '1' && pn === '11210202125'));
  const ms260Model = getModel('MS 260');
  const context = resolveDiagramSourceContext({
    modelSlug: 'ms-260',
    canonicalModelId: ms260Model.id,
    variantKey: '',
    sections: [{ section_name: 'Carter', parts: [{ part_number: '11210202125', diagram_position: '1', part_name: 'Carter' }] }],
    selectedSectionIndex: 0
  });
  assert.ok(context.primary_ref);
  assert.equal(context.primary_ref.section_match, true);
  assert.equal(context.primary_ref.matched_positions_in_section, 1);
  assert.equal(context.primary_ref.source_id, 'keizers');
  const totalMatched = Object.values(register.models).reduce((sum, entry) => sum + entry.source_refs.reduce((n, ref) => n + (ref.matched_positions || 0), 0), 0);
  assert.ok(totalMatched > 2500, `expected thousands of verified position bindings, got ${totalMatched}`);
});

test('UX-3.4 NL and DE priority pages render viewer with fullscreen, part list, variant selector and verified source link', () => {
  for (const name of VIEWER_PRIORITY_MODELS) {
    const model = getModel(name);
    const nl = renderModelPartsPageHtml(model, database, PRIMARY_ORIGIN, {});
    const de = renderGermanModelPartsPage(model, database, {});
    for (const [locale, html] of [['nl', nl], ['de', de]]) {
      assert.ok(html.includes('data-diagram-viewer="true"'), `${locale} viewer missing on ${name}`);
      assert.ok(html.includes('data-diagram-fullscreen="true"'), `${locale} fullscreen button missing on ${name}`);
      assert.ok(html.includes('data-diagram-list-item="true"'), `${locale} part list missing on ${name}`);
      assert.ok(html.includes('data-diagram-position-node="true"'), `${locale} clickable position nodes missing on ${name}`);
      assert.ok(html.includes('data-diagram-zoom="in"') && html.includes('data-diagram-zoom="out"'), `${locale} zoom controls missing on ${name}`);
      assert.ok(html.includes('data-diagram-source-link="true"'), `${locale} verified source link missing on ${name}`);
      assert.match(html, /data-diagram-source-link="true"[^>]*target="_blank"[^>]*rel="noopener noreferrer nofollow"|target="_blank"[^>]*rel="noopener noreferrer nofollow"[^>]*data-diagram-source-link="true"/, `${locale} source link needs safe external attributes on ${name}`);
      assert.ok(!/<img[^>]+(keizers\.nu|vankats\.nl|diyspareparts\.com|gardenhirespares|lsengineers|motoruf)/i.test(html), `${locale} must not hotlink a source drawing image on ${name}`);
      assert.ok(!/officiële (STIHL )?explosietekening/i.test(html), `${locale} must not claim an official STIHL exploded drawing on ${name}`);
      assert.ok(!/Explosietekeningen/.test(html), `${locale} must not use forbidden exploded-view promise on ${name}`);
      const script = extractViewerScript(html);
      assert.doesNotThrow(() => new Function(script), `${locale} viewer script invalid on ${name}`);
      assert.ok(script.includes('requestFullscreen') || script.includes('diagram-fullscreen'), 'fullscreen handler missing');
      assert.ok(script.includes("closest('[data-diagram-list-item]')"), 'part-list selection handler missing');
      assert.ok(html.includes('data-diagram-part-buy'), `${locale} buy clone source missing on ${name}`);
    }
    assert.ok(nl.includes('Bekijk technische onderdelentekening'), `NL source label missing on ${name}`);
    assert.ok(de.includes('Technische Explosionszeichnung ansehen'), `DE source label missing on ${name}`);
    assert.ok(nl.includes('Externe bron:') && de.includes('Externe Quelle:'), `source provenance note missing on ${name}`);
  }
});

test('UX-3.5 variant selection is inside the viewer and source refs stay variant-strict', () => {
  const ms260 = getModel('MS 260');
  const nl = renderModelPartsPageHtml(ms260, database, PRIMARY_ORIGIN, { variantKey: 'c_b' });
  assert.ok(nl.includes('data-diagram-viewer="true"'));
  assert.ok(nl.includes('data-diagram-variant-nav="true"'), 'variant selector missing inside viewer');
  assert.ok(nl.includes('data-diagram-variant-link="base"') && nl.includes('data-diagram-variant-link="c_b"'));
  assert.ok(!nl.includes('data-diagram-source-link="true"'), 'base source ref must not be shown as a C-B variant binding');

  const ms192 = getModel('MS 192');
  const base = renderModelPartsPageHtml(ms192, database, PRIMARY_ORIGIN, {});
  assert.ok(!base.includes('data-diagram-viewer="true"'), 'MS 192 base must not fabricate positions');
  const variantT = renderModelPartsPageHtml(ms192, database, PRIMARY_ORIGIN, { variantKey: 't' });
  assert.ok(variantT.includes('data-diagram-source-link="true"'));
  assert.ok(variantT.includes('diyspareparts.com/parts/stihl/diagrams/ms192-t'));
  assert.ok((variantT.match(/data-diagram-source-group-link="true"/g) || []).length >= 9, 'MS 192 T source groups missing');
  const variantCe = renderModelPartsPageHtml(ms192, database, PRIMARY_ORIGIN, { variantKey: 'c_e' });
  assert.ok(variantCe.includes('data-diagram-source-link="true"'));
  assert.ok(variantCe.includes('diyspareparts.com/parts/stihl/machine/ms192/'));
  assert.ok(variantCe.includes('data-diagram-variant-nav="true"'));
});

test('UX-3.6 licensed drawing branch renders only allowed, local assets with verified positions', () => {
  const section = {
    section_name: 'Filters',
    section_key: 'filters',
    parts: [
      { part_number: '11281621000', part_name: 'Luchtfilter', part_name_normalized: 'Luchtfilter', diagram_position: '1' }
    ]
  };
  const baseRegister = {
    models: {},
    drawings: []
  };
  const allowedDrawing = {
    drawing_id: 'test-drawing',
    model_slug: 'ms-440',
    canonical_model_id: 'ms-440',
    variant_key: null,
    section_key: 'filters',
    publication_status: 'PUBLICATION_ALLOWED',
    permission_reference: 'PERM-TEST-2027-01',
    licence: 'Testlicentie',
    attribution: 'Testbron',
    asset_url: '/assets/diagrams/test.png',
    width: 1000,
    height: 700,
    hotspots: [
      { part_number: '11281621000', position: '1', x_pct: 20, y_pct: 30 },
      { part_number: '11281621000', position: '99', x_pct: 40, y_pct: 40 },
      { part_number: '99999999999', position: '1', x_pct: 50, y_pct: 50 },
      { part_number: '11281621000', position: '1', x_pct: 150, y_pct: 30 }
    ]
  };
  const context = resolveDiagramSourceContext({
    modelSlug: 'ms-440',
    canonicalModelId: 'ms-440',
    variantKey: '',
    sections: [section],
    selectedSectionIndex: 0,
    register: { ...baseRegister, drawings: [allowedDrawing] }
  });
  assert.ok(context.licensed_drawing, 'licensed drawing must resolve');
  assert.equal(context.licensed_drawing.hotspots.length, 1, 'only verified position hotspots survive');
  assert.deepEqual(context.licensed_drawing.hotspots[0], { part_number: '11281621000', position: '1', x_pct: 20, y_pct: 30 });

  const html = renderPartsDiagramViewerHtml({
    modelName: 'MS 440',
    modelSlug: 'ms-440',
    sections: [section],
    selectedSectionIndex: 0,
    locale: 'nl-NL',
    licensedDrawing: context.licensed_drawing
  });
  assert.ok(html.includes('data-diagram-has-licensed-drawing="true"'));
  assert.ok(html.includes('data-diagram-licensed-image="true"'));
  assert.ok(html.includes('src="/assets/diagrams/test.png"'));
  assert.ok(html.includes('style="left:20%;top:30%;"'));
  assert.ok(html.includes('Testbron'), 'attribution must be shown');
  assert.ok(!html.includes('left:40%') && !html.includes('left:50%') && !html.includes('left:150%'), 'unverified hotspots must be excluded');
  assert.ok(html.includes('data-diagram-list-item="true"'), 'part list remains available');
  assert.doesNotThrow(() => new Function(extractViewerScript(html)));

  const restricted = resolveDiagramSourceContext({
    modelSlug: 'ms-440',
    canonicalModelId: 'ms-440',
    variantKey: '',
    sections: [section],
    selectedSectionIndex: 0,
    register: { ...baseRegister, drawings: [{ ...allowedDrawing, publication_status: 'PUBLICATION_RESTRICTED' }] }
  });
  assert.equal(restricted.licensed_drawing, null, 'restricted drawing must never render');
  const externalAsset = resolveDiagramSourceContext({
    modelSlug: 'ms-440',
    canonicalModelId: 'ms-440',
    variantKey: '',
    sections: [section],
    selectedSectionIndex: 0,
    register: { ...baseRegister, drawings: [{ ...allowedDrawing, asset_url: 'https://example.com/hotlink.png' }] }
  });
  assert.equal(externalAsset.licensed_drawing, null, 'external hotlinked asset must be rejected');
  const noPermission = resolveDiagramSourceContext({
    modelSlug: 'ms-440',
    canonicalModelId: 'ms-440',
    variantKey: '',
    sections: [section],
    selectedSectionIndex: 0,
    register: { ...baseRegister, drawings: [{ ...allowedDrawing, permission_reference: null }] }
  });
  assert.equal(noPermission.licensed_drawing, null, 'drawing without permission reference must be rejected');
});

test('UX-3.7 part list, layout and telemetry keep existing catalog and buy invariants', () => {
  const ms260 = getModel('MS 260');
  const html = renderModelPartsPageHtml(ms260, database, PRIMARY_ORIGIN, {});
  const section = [{ section_name: 'Carter', parts: [{ part_number: '11210202125', diagram_position: '1', part_name: 'Carter' }] }];
  const layout = layoutDiagramPositions(section[0].parts);
  assert.equal(layout.hotspots.length, 1, 'no invented positions');
  assert.ok(html.includes("track('parts_diagram_open'"));
  assert.ok(html.includes("track('parts_diagram_position_click'"));
  assert.ok(html.includes("row.querySelector('[data-diagram-part-buy]')"), 'buy buttons still cloned from verified server row');
  assert.ok(html.includes('Bekijk technische onderdelentekening'));
  assert.ok(!/officiële (STIHL )?explosietekening/i.test(html));
});

test('UX-3.8 canonical invariants are unchanged', () => {
  assert.equal(catalog.parts.length, 18480);
  assert.ok(catalog.parts.filter((p) => isPartIndexable(p.part_number)).length >= 843);
  const sitemapUrls = (generateSitemapXml(PRIMARY_ORIGIN, database).match(/<loc>/g) || []).length;
  assert.ok(sitemapUrls >= 1024);
  assert.ok(register.policy.no_invented_geometry === true);
});
