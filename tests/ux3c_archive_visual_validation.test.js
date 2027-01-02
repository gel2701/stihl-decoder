/**
 * tests/ux3c_archive_visual_validation.test.js
 *
 * UX-3C — Archive diagram visual validation contracts.
 * Covers: the 137-drawing validation metadata, 38 local-preview exploded views,
 * the 99 reviewed technical drawings (0 integrated after visual review), the
 * 60-model overview, the local-only gallery, per-drawing publication through
 * the existing rights register (tested only with temporary fixtures) and the
 * unchanged empty production register. No local-only artwork is required.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { renderPartsDiagramViewerHtml } from '../src/components/PartsDiagramViewer.js';
import { renderArchivePreviewGalleryHtml } from '../src/components/ArchivePreviewGalleryTemplate.js';
import {
  resolveDiagramSourceContext,
  loadDiagramRightsRegister,
  loadArchiveDiagramCandidates,
  loadArchiveVisualValidation,
  findArchivePreviewDrawingById,
  buildArchivePreviewSection,
  resetDiagramSourceRegisterCache
} from '../src/parts/DiagramSourceRegister.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const candidates = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'archive_diagram_candidates.json'), 'utf8'));
const visualValidation = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'ux3c_archive_visual_validation.json'), 'utf8'));
const additionalSearch = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'ux3c_additional_ipl_search.json'), 'utf8'));
const browserValidation = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'ux3c_browser_validation.json'), 'utf8'));
const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
const actualRegisterPath = path.join(rootDir, 'data', 'diagram_rights_register.json');
const publicationScript = path.join(rootDir, 'scripts', 'ux3c_prepare_archive_publication.mjs');

test('UX-3C.1 visual validation metadata covers all 137 prepared drawings without publishing artwork', () => {
  assert.equal(visualValidation.schema_version, 'ux3c-archive-visual-validation-v1');
  assert.equal(visualValidation.status, 'LOCAL_VISUAL_VALIDATION_ONLY');
  assert.equal(visualValidation.policy.public_artwork_published, 0);
  assert.equal(visualValidation.policy.local_preview_only, true);
  assert.equal(visualValidation.policy.no_invented_hotspots, true);
  assert.equal(visualValidation.policy.source_artwork_committed, false);

  const s = visualValidation.summary;
  assert.equal(s.drawings_reviewed, 137);
  assert.equal(s.exploded_views_reviewed, 38);
  assert.equal(s.exploded_views_integrated, 38);
  assert.equal(s.exploded_views_readable, 38);
  assert.equal(s.exploded_views_with_hotspots, 34);
  assert.equal(s.exploded_views_without_confirmed_hotspots, 4);
  assert.equal(s.technical_drawings_reviewed, 99);
  assert.equal(s.technical_drawings_integrated, 0);
  assert.equal(s.technical_drawings_not_integrated, 99);
  assert.equal(s.technical_readable, 72);
  assert.equal(s.models_with_prepared_images, 60);
  assert.equal(s.models_with_integrated_images, 5);
  assert.equal(s.total_proven_part_bindings, 1236);
  assert.equal(s.total_confirmed_hotspots, 414);
  assert.equal(Object.values(s.technical_outcomes).reduce((a, b) => a + b, 0), 99);
  assert.deepEqual(visualValidation.integrated_technical_drawing_ids, []);

  assert.equal(visualValidation.drawings.length, 137);
  assert.equal(visualValidation.models.length, 60);
  for (const row of visualValidation.drawings) {
    assert.ok(row.review_outcome && row.review_reason, `${row.drawing_id}: review reason required`);
    if (row.classification === 'TECHNICAL_DETAIL_DRAWING') {
      assert.equal(row.integrated, false, `${row.drawing_id}: no technical instruction drawing may be integrated`);
      assert.notEqual(row.review_outcome, 'INTEGRATED');
    } else {
      assert.equal(row.integrated, true, `${row.drawing_id}: exploded view must be available locally`);
    }
    assert.ok(!/output\/ux3b|\/archive-preview\/|https?:\/\//i.test(JSON.stringify(row)), `${row.drawing_id}: no asset path or URL in validation metadata`);
  }
  const preparedModels = visualValidation.models.filter((m) => m.has_available_images);
  assert.equal(preparedModels.length, 60);
  const integratedModels = visualValidation.models.filter((m) => m.has_integrated_images);
  assert.deepEqual(integratedModels.map((m) => m.model_slug).sort(), ['ms-180', 'ms-210', 'ms-230', 'ms-250', 'ms-341']);
  for (const model of visualValidation.models) {
    assert.equal(model.integrated_technical_drawings, 0);
    assert.equal(model.integrated_technical_drawing_ids.length, 0);
  }
});

test('UX-3C.2 local archive resolver exposes only exploded views and enforces preview gates', () => {
  resetDiagramSourceRegisterCache();
  const exploded = findArchivePreviewDrawingById('ux3b-ipl-ms210-g-p8');
  assert.ok(exploded, 'exploded archive drawing must resolve');
  assert.equal(exploded.classification, 'EXPLODED_VIEW');
  assert.equal(findArchivePreviewDrawingById('ux3b-fig-498544e2-p28-55'), null, 'technical review drawing must not be exposed');
  assert.equal(findArchivePreviewDrawingById('missing-id'), null);
  assert.equal(findArchivePreviewDrawingById('ux3b-ipl-ms210-g-p8', { drawings: [{ ...exploded, rights: { ...exploded.rights, publication_status: 'PUBLICATION_ALLOWED' } }] }), null, 'already published candidates require register flow');

  const section = buildArchivePreviewSection(exploded);
  assert.ok(section);
  assert.equal(section.archive_drawing_id, exploded.drawing_id);
  assert.ok(section.parts.length > 0);
  assert.ok(section.parts.some((p) => p.diagram_position));

  const baseArgs = {
    modelSlug: 'ms-210',
    canonicalModelId: 'stihl_ms_210',
    variantKey: '',
    sections: [section],
    selectedSectionIndex: 0,
    archiveRegister: candidates,
    archiveVisualValidation: visualValidation
  };
  const previousPreviewEnv = process.env.UX3B_LOCAL_ARCHIVE_PREVIEW;
  const previousNodeEnv = process.env.NODE_ENV;
  try {
    delete process.env.UX3B_LOCAL_ARCHIVE_PREVIEW;
    assert.equal(resolveDiagramSourceContext(baseArgs).licensed_drawing, null, 'preview off by default');
    process.env.UX3B_LOCAL_ARCHIVE_PREVIEW = '1';
    process.env.NODE_ENV = 'production';
    assert.equal(resolveDiagramSourceContext(baseArgs).licensed_drawing, null, 'preview always blocked in production');
    process.env.NODE_ENV = 'test';
  } finally {
    if (previousPreviewEnv !== undefined) process.env.UX3B_LOCAL_ARCHIVE_PREVIEW = previousPreviewEnv;
    else delete process.env.UX3B_LOCAL_ARCHIVE_PREVIEW;
    if (previousNodeEnv !== undefined) process.env.NODE_ENV = previousNodeEnv;
  }

  const requested = resolveDiagramSourceContext({ ...baseArgs, allowArchivePreview: true, requestedDrawingId: exploded.drawing_id });
  assert.ok(requested.licensed_drawing, 'requested exploded drawing resolves in local preview');
  assert.equal(requested.archive_preview, true);
  assert.equal(requested.licensed_drawing.preview_only, true);
  assert.equal(requested.licensed_drawing.permission_reference, null);
  assert.ok(requested.licensed_drawing.asset_url.startsWith('/archive-preview/exploded/'));
  assert.ok(requested.licensed_drawing.hotspots.length > 0);
  const sectionPositions = new Set(section.parts.filter((p) => p.diagram_position).map((p) => `${p.part_number}:${p.diagram_position}`));
  for (const hotspot of requested.licensed_drawing.hotspots) {
    assert.ok(sectionPositions.has(`${hotspot.part_number}:${hotspot.position}`), 'hotspot must match a proven part position');
  }

  const technicalRequested = resolveDiagramSourceContext({
    ...baseArgs, allowArchivePreview: true, requestedDrawingId: 'ux3b-fig-498544e2-p28-55'
  });
  assert.equal(technicalRequested.licensed_drawing, null, 'reviewed technical instruction drawing is not exposed');

  const wrongModel = resolveDiagramSourceContext({
    ...baseArgs, modelSlug: 'ms-180', canonicalModelId: 'stihl_ms_180',
    allowArchivePreview: true, requestedDrawingId: exploded.drawing_id
  });
  assert.equal(wrongModel.licensed_drawing, null, 'drawing must match the requested model');
});

test('UX-3C.3 local gallery renders 38 exploded views, 0 technical cards, 99 exclusions and 60 model rows', () => {
  const html = renderArchivePreviewGalleryHtml({ database, candidates, visualValidation });
  assert.ok(html.includes('data-archive-gallery-local-only="true"'));
  assert.ok(html.includes('noindex, nofollow'));
  assert.ok(html.includes('>0</strong> van 99 technische tekeningen geïntegreerd'));
  assert.ok(html.includes('Geen van de 99 technische detailtekeningen is geïntegreerd'));
  assert.ok(html.includes('<title>Lokale archiefpreview — UX-3C | STIHLDecoder</title>'));

  const explodedCards = html.match(/data-archive-gallery-drawing="[^"]+" data-archive-gallery-classification="EXPLODED_VIEW"/g) || [];
  assert.equal(explodedCards.length, 38);
  const technicalCards = html.match(/data-archive-gallery-classification="TECHNICAL_DETAIL_DRAWING"/g) || [];
  assert.equal(technicalCards.length, 0);
  const modelRows = html.match(/data-archive-gallery-model="/g) || [];
  assert.equal(modelRows.length, 60);

  const excludedTableStart = html.indexOf('<table data-archive-gallery-excluded="true">');
  const excludedTableEnd = html.indexOf('</table>', excludedTableStart);
  assert.ok(excludedTableStart > 0 && excludedTableEnd > excludedTableStart);
  const excludedTable = html.slice(excludedTableStart, excludedTableEnd);
  const excludedBodyStart = excludedTable.indexOf('<tbody>');
  const excludedBodyEnd = excludedTable.indexOf('</tbody>', excludedBodyStart);
  assert.ok(excludedBodyStart > 0 && excludedBodyEnd > excludedBodyStart);
  const excludedRows = excludedTable.slice(excludedBodyStart, excludedBodyEnd).match(/<tr>/g) || [];
  assert.equal(excludedRows.length, 99);

  assert.ok(html.includes('?archief=ux3b-ipl-ms210-g-p8#diagram-viewer'));
  assert.ok(!html.includes('archief=ux3b-fig-498544e2-p28-55'), 'excluded technical drawing must not be linked into the viewer');
  assert.ok(!/<img\b/i.test(html), 'gallery must not embed or hotlink artwork');
  assert.ok(!html.includes('/archive-preview/'), 'gallery must not expose raw local asset URLs');
  assert.ok(!/https?:\/\/(?!github|stihldecoder)/i.test(html.replace(/href="#"/g, '')), 'no external hotlinks in gallery');
});

test('UX-3C.4 additional local IPL search and browser validation records agree with the release evidence', () => {
  assert.equal(additionalSearch.schema_version, 'ux3c-additional-ipl-search-v1');
  assert.equal(additionalSearch.summary.additional_ipl_pdfs_found, 0);
  assert.equal(additionalSearch.summary.additional_pdf_hashes_found_in_folders, 0);
  assert.equal(additionalSearch.summary.additional_pdf_hashes_found_in_zips, 0);
  assert.equal(additionalSearch.additional_ipl_pdfs.length, 0);
  assert.ok(additionalSearch.processed_reference.unique_pdfs_in_ux3b_index >= 500);
  assert.ok(Array.isArray(additionalSearch.non_pdf_ipl_leads));
  assert.ok(additionalSearch.summary.non_pdf_markdown_ipl_leads >= 0);

  assert.equal(browserValidation.summary.models_checked, 5);
  assert.equal(browserValidation.summary.models_passed, 5);
  assert.equal(browserValidation.summary.technical_review_passed, true);
  assert.equal(browserValidation.summary.gallery_passed, true);
  assert.equal(browserValidation.summary.page_errors, 0);
  assert.equal(browserValidation.models.length, 5);
  for (const model of browserValidation.models) {
    assert.equal(model.passed, true, `${model.key}: browser validation failed`);
    assert.ok(model.checks.desktopImageFitsStage && model.checks.mobileImageFitsStage, `${model.key}: image must fit the stage`);
    assert.ok(model.checks.hotspotClicked && model.checks.correctOemDetailLink, `${model.key}: hotspot and OEM link`);
    assert.ok(model.checks.compactBuyPresent && model.checks.zoomWorks && model.checks.fullscreenWorks && model.checks.fullscreenExits, `${model.key}: viewer interactions`);
    assert.ok(model.checks.mobileNoPageOverflow && model.checks.mobileControlsTouchSized, `${model.key}: mobile view`);
    assert.ok(model.desktop.screenshot.startsWith('output/ux3c/screenshots/'));
    assert.ok(model.mobile.screenshot.startsWith('output/ux3c/screenshots/'));
    assert.ok(!model.desktop.screenshot.includes('public/'), 'screenshots stay local-only');
  }
  assert.equal(browserValidation.gallery.explodedCards, 38);
  assert.equal(browserValidation.gallery.technicalCards, 0);
  assert.equal(browserValidation.gallery.excludedRows, 99);
  assert.equal(browserValidation.gallery.modelRows, 60);
  assert.equal(browserValidation.technical_review.http_status, 404);
  assert.equal(browserValidation.technical_review.checks.excludedRouteReturns404, true);
});

test('UX-3C.5 per-drawing publication script requires written permission and only changes a fixture register', () => {
  const actualRegisterBeforeRaw = fs.readFileSync(actualRegisterPath, 'utf8');
  const actualRegisterBefore = JSON.parse(actualRegisterBeforeRaw);
  assert.deepEqual(actualRegisterBefore.drawings, []);
  assert.equal(actualRegisterBefore.policy.public_artwork_published, 0);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ux3c-publication-'));
  const fixtureDir = path.join(rootDir, 'output', 'ux3c', `test-fixture-${process.pid}`);
  const fixtureAssetRel = `output/ux3c/test-fixture-${process.pid}/fixture.png`;
  const fixtureAssetAbs = path.join(rootDir, fixtureAssetRel);
  const fixtureDrawingId = 'ux3c-fixture-exploded';
  const fixturePublicDir = path.join(tempDir, 'public-assets');
  const fixtureRegisterPath = path.join(tempDir, 'rights-register.json');
  const fixtureCandidatesPath = path.join(tempDir, 'candidates.json');
  const fixtureValidationPath = path.join(tempDir, 'validation.json');
  const fixtureRegister = {
    schema_version: 'ux3-diagram-rights-register-v1',
    policy: { public_artwork_published: 0, images_downloaded_into_repository: 0, hotlinked_drawings: 0 },
    models: {},
    drawings: []
  };

  try {
    const source = candidates.drawings.find((d) => d.drawing_id === 'ux3b-ipl-ms210-g-p8');
    assert.ok(source, 'source exploded candidate missing');
    fs.mkdirSync(fixtureDir, { recursive: true });
    const fixtureBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    fs.writeFileSync(fixtureAssetAbs, fixtureBytes);
    const fixtureDrawing = {
      ...source,
      drawing_id: fixtureDrawingId,
      rights: {
        rights_holder: 'ANDREAS STIHL AG & Co. KG',
        publication_status: 'PUBLICATION_RESTRICTED',
        permission_status: 'NOT_REQUESTED',
        reuse_decision: 'LOCAL_PREPARATION_ONLY',
        permission_reference: null,
        published: false
      },
      extraction: {
        ...source.extraction,
        asset_file: fixtureAssetRel,
        preview_asset_url: '/archive-preview/exploded/ms210/fixture.png',
        width: source.extraction.width,
        height: source.extraction.height
      }
    };
    fs.writeFileSync(fixtureCandidatesPath, JSON.stringify({ drawings: [fixtureDrawing] }, null, 2));
    fs.writeFileSync(fixtureValidationPath, JSON.stringify({ drawings: [] }, null, 2));
    fs.writeFileSync(fixtureRegisterPath, JSON.stringify(fixtureRegister, null, 2));

    const run = (extraArgs) => spawnSync(process.execPath, [
      publicationScript,
      '--drawing-id', fixtureDrawingId,
      '--candidates', fixtureCandidatesPath,
      '--validation', fixtureValidationPath,
      '--register', fixtureRegisterPath,
      '--public-dir', fixturePublicDir,
      ...extraArgs
    ], { cwd: rootDir, encoding: 'utf8' });

    // Dry run: no permission required, no files or register changes.
    const dry = run([]);
    assert.equal(dry.status, 0, dry.stderr);
    const dryPlan = JSON.parse(dry.stdout);
    assert.equal(dryPlan.mode, 'DRY_RUN');
    assert.equal(dryPlan.status, 'PERMISSION_REQUIRED');
    assert.equal(dryPlan.would_copy_asset, false);
    assert.equal(dryPlan.would_update_register, false);
    assert.deepEqual(JSON.parse(fs.readFileSync(fixtureRegisterPath, 'utf8')).drawings, []);
    assert.equal(fs.existsSync(fixturePublicDir), false, 'dry run must not copy any asset');

    // Apply without written permission must fail closed.
    const denied = run(['--apply']);
    assert.notEqual(denied.status, 0, 'apply without permission must fail');
    assert.ok(denied.stderr.includes('EXPLICIT_PERMISSION_REFERENCE_DATE_EVIDENCE_REQUIRED'));
    assert.deepEqual(JSON.parse(fs.readFileSync(fixtureRegisterPath, 'utf8')).drawings, []);
    assert.equal(fs.existsSync(fixturePublicDir), false, 'denied apply must not copy any asset');

    // Apply with explicit permission completes the existing register flow in the fixture only.
    const applied = run([
      '--apply',
      '--permission-reference', 'PERM-UX3C-TEST-2027-01-02',
      '--permission-date', '2027-01-02',
      '--permission-evidence', 'fixture://permission-letter'
    ]);
    assert.equal(applied.status, 0, applied.stderr);
    const appliedPlan = JSON.parse(applied.stdout);
    assert.equal(appliedPlan.mode, 'APPLY');
    assert.equal(appliedPlan.status, 'PUBLISHED_TO_REGISTER');
    assert.equal(appliedPlan.copied_asset, true);
    assert.equal(appliedPlan.updated_register, true);
    assert.equal(appliedPlan.total_published_drawings, 1);

    const copiedPath = path.join(fixturePublicDir, `${fixtureDrawingId}.png`);
    assert.ok(fs.existsSync(copiedPath), 'fixture asset must be copied to public dir');
    assert.deepEqual(fs.readFileSync(copiedPath), fixtureBytes);
    const expectedSha = crypto.createHash('sha256').update(fixtureBytes).digest('hex');
    assert.equal(appliedPlan.asset_sha256, expectedSha);

    const publishedRegister = JSON.parse(fs.readFileSync(fixtureRegisterPath, 'utf8'));
    assert.equal(publishedRegister.drawings.length, 1);
    assert.equal(publishedRegister.policy.public_artwork_published, 1);
    assert.equal(publishedRegister.policy.images_downloaded_into_repository, 1);
    const entry = publishedRegister.drawings[0];
    assert.equal(entry.drawing_id, fixtureDrawingId);
    assert.equal(entry.publication_status, 'PUBLICATION_ALLOWED');
    assert.equal(entry.permission_status, 'GRANTED');
    assert.equal(entry.permission_reference, 'PERM-UX3C-TEST-2027-01-02');
    assert.equal(entry.permission_date, '2027-01-02');
    assert.equal(entry.permission_evidence, 'fixture://permission-letter');
    assert.equal(entry.asset_url, `/assets/diagrams/archive/${fixtureDrawingId}.png`);
    assert.ok(entry.asset_url.startsWith('/') && !entry.asset_url.startsWith('//'));
    assert.equal(entry.asset_sha256, expectedSha);
    assert.ok(entry.section_keys.includes('clutch'));
    assert.ok(entry.model_slugs.includes('ms-210') && entry.model_slugs.includes('ms-230') && entry.model_slugs.includes('ms-250'));
    assert.ok(entry.hotspots.length > 0);
    for (const hotspot of entry.hotspots) {
      assert.match(hotspot.part_number, /^[0-9]+$/);
      assert.ok(hotspot.x_pct >= 0 && hotspot.x_pct <= 100 && hotspot.y_pct >= 0 && hotspot.y_pct <= 100);
      assert.ok(hotspot.position && hotspot.position !== '-1');
    }

    // The existing resolver renders the fixture drawing as a licensed local asset (not a preview).
    const fixtureSection = buildArchivePreviewSection(fixtureDrawing);
    const context = resolveDiagramSourceContext({
      modelSlug: 'ms-210',
      canonicalModelId: 'stihl_ms_210',
      variantKey: '',
      sections: [fixtureSection],
      selectedSectionIndex: 0,
      register: publishedRegister,
      archiveRegister: { drawings: [] },
      allowArchivePreview: false
    });
    assert.ok(context.licensed_drawing, 'published fixture drawing must resolve through the existing licensed branch');
    assert.equal(context.licensed_drawing.preview_only, undefined);
    assert.equal(context.licensed_drawing.permission_reference, 'PERM-UX3C-TEST-2027-01-02');
    assert.equal(context.licensed_drawing.asset_url, `/assets/diagrams/archive/${fixtureDrawingId}.png`);
    assert.ok(context.licensed_drawing.hotspots.length > 0);
    const html = renderPartsDiagramViewerHtml({
      modelName: 'MS 210', modelSlug: 'ms-210', sections: [fixtureSection], selectedSectionIndex: 0,
      locale: 'nl-NL', licensedDrawing: context.licensed_drawing
    });
    assert.ok(html.includes('data-diagram-has-licensed-drawing="true"'));
    assert.ok(html.includes(`src="/assets/diagrams/archive/${fixtureDrawingId}.png"`));
    assert.ok(!html.includes('data-diagram-archive-preview="true"'));
    assert.ok(!html.includes('data-diagram-archive-preview-note="true"'));
    assert.ok(html.includes('data-diagram-panel-buy="true"'));
    assert.doesNotThrow(() => new Function(html.match(/<script[^>]*data-diagram-viewer[^>]*>([\s\S]*?)<\/script>/)[1]));
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
    fs.rmSync(fixtureDir, { recursive: true, force: true });
  }

  // Actual register and public assets stay untouched by the fixture workflow.
  resetDiagramSourceRegisterCache();
  const actualRegister = loadDiagramRightsRegister();
  assert.deepEqual(actualRegister.drawings, []);
  assert.equal(actualRegister.policy.public_artwork_published, 0);
  const actualRaw = fs.readFileSync(actualRegisterPath, 'utf8');
  assert.equal(actualRaw, actualRegisterBeforeRaw, 'actual rights register must not change');
  const actualPublicArchiveDir = path.join(rootDir, 'public', 'assets', 'diagrams', 'archive');
  if (fs.existsSync(actualPublicArchiveDir)) {
    assert.equal(fs.existsSync(path.join(actualPublicArchiveDir, `${fixtureDrawingId}.png`)), false);
  }
});
