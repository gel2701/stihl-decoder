/**
 * tests/ux3b_archive_diagram_recovery.test.js
 *
 * UX-3B — Archive-first diagram recovery contracts.
 * Verifies that real technical images and exploded parts drawings were extracted
 * from the local STIHL documentation archives, classified, linked to models,
 * machine groups and proven catalog part numbers, and prepared locally without
 * claiming publication rights. Also verifies the permission-gated local preview
 * integration in the existing interactive diagram viewer.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderPartsDiagramViewerHtml } from '../src/components/PartsDiagramViewer.js';
import {
  resolveDiagramSourceContext,
  loadDiagramRightsRegister,
  loadArchiveDiagramCandidates
} from '../src/parts/DiagramSourceRegister.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const candidatesPath = path.join(rootDir, 'data', 'archive_diagram_candidates.json');
const candidates = JSON.parse(fs.readFileSync(candidatesPath, 'utf8'));
const rightsRegister = loadDiagramRightsRegister();
const catalog = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'parts_catalog.json'), 'utf8'));
const catalogParts = new Set(catalog.parts.map((p) => p.part_number));
const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
// Prepared artwork is local-only and gitignored. When the local preparation folder
// exists, verify every prepared file; in CI the committed metadata is verified instead.
const localPreparedDir = path.join(rootDir, 'output', 'ux3b', 'prepared', 'archive');
const localPreparedAvailable = fs.existsSync(localPreparedDir);

function extractViewerScript(html) {
  const match = html.match(/<script[^>]*data-diagram-viewer[^>]*>([\s\S]*?)<\/script>/);
  assert.ok(match, 'viewer inline script missing');
  return match[1];
}

test('UX-3B.1 archive candidates register keeps all artwork local-only and rights pending', () => {
  assert.equal(candidates.schema_version, 'ux3b-archive-diagram-candidates-v1');
  assert.equal(candidates.status, 'PREPARED_LOCAL_ONLY');
  assert.equal(candidates.policy.public_artwork_published, 0);
  assert.equal(candidates.policy.no_hotlinks, true);
  assert.equal(candidates.policy.no_invented_geometry, true);
  const source = candidates.sources.local_stihl_archive;
  assert.ok(source, 'local archive source missing');
  assert.equal(source.publication_status, 'PUBLICATION_RESTRICTED');
  assert.equal(source.permission_status, 'NOT_REQUESTED');
  assert.equal(source.reuse_decision, 'LOCAL_PREPARATION_ONLY');
  assert.equal(source.permission_reference, null);
  assert.ok(source.documents_scanned >= 500, 'all local archive PDFs must be processed');

  // Existing rights register stays untouched and free of archive artwork.
  assert.equal(rightsRegister.schema_version, 'ux3-diagram-rights-register-v1');
  assert.deepEqual(rightsRegister.drawings, []);
  const rightsRaw = fs.readFileSync(path.join(rootDir, 'data', 'diagram_rights_register.json'), 'utf8');
  assert.ok(!/\.(png|jpe?g|svg|webp)/i.test(rightsRaw), 'rights register must not contain image assets');

  // Every candidate remains unpublished, has no permission reference and uses a local relative asset.
  assert.ok(candidates.drawings.length > 0, 'expected extracted archive drawings');
  for (const drawing of candidates.drawings) {
    assert.ok(drawing.rights, `${drawing.drawing_id}: rights missing`);
    assert.equal(drawing.rights.publication_status, 'PUBLICATION_RESTRICTED');
    assert.equal(drawing.rights.permission_status, 'NOT_REQUESTED');
    assert.equal(drawing.rights.reuse_decision, 'LOCAL_PREPARATION_ONLY');
    assert.equal(drawing.rights.permission_reference, null);
    assert.equal(drawing.rights.published, false);
    assert.equal(drawing.rights.publication_status === 'PUBLICATION_ALLOWED', false);
    assert.ok(drawing.prepared === true, `${drawing.drawing_id}: register candidates must be prepared`);
    const assetFile = drawing.extraction?.asset_file;
    assert.ok(typeof assetFile === 'string' && assetFile.startsWith('output/ux3b/prepared/archive/'), `${drawing.drawing_id}: asset must be local prepared path`);
    assert.ok(!assetFile.startsWith('public/'), `${drawing.drawing_id}: artwork must not be in public assets`);
    assert.ok(!/^https?:\/\//i.test(assetFile), `${drawing.drawing_id}: no hotlinks`);
    assert.ok(Number(drawing.extraction.bytes) > 0 && /^[a-f0-9]{64}$/.test(drawing.extraction.sha256 || ''), `${drawing.drawing_id}: prepared asset metadata missing`);
    if (localPreparedAvailable) {
      assert.ok(fs.existsSync(path.join(rootDir, assetFile)), `${drawing.drawing_id}: prepared asset file missing`);
    }
    assert.ok(typeof drawing.extraction.preview_asset_url === 'string' && drawing.extraction.preview_asset_url.startsWith('/archive-preview/'));
    assert.ok(!/^https?:\/\//i.test(drawing.extraction.preview_asset_url));
  }
  assert.equal(candidates.metrics.images_published, 0);
  assert.equal(candidates.metrics.images_prepared_not_published, candidates.metrics.images_prepared_local_only);
});

test('UX-3B.2 real exploded views, technical detail drawings and general illustrations are distinguished', () => {
  const m = candidates.metrics;
  assert.ok(m.images_extracted > 0);
  assert.equal(m.images_extracted_breakdown.exploded_views, 38, 'three IPLs: 9 + 16 + 13 exploded views');
  assert.ok(m.images_extracted_breakdown.technical_detail_drawings > 0, 'technical detail drawings expected');
  assert.ok(m.images_extracted_breakdown.general_illustrations > 0, 'general illustrations must be distinguished');
  assert.ok(m.images_extracted_breakdown.embedded_vector_illustrations > 0, 'embedded vector extraction required');
  assert.ok(m.images_extracted_breakdown.embedded_raster_illustrations > 0, 'embedded raster extraction required');
  assert.ok(m.images_prepared_local_only > 0);
  assert.ok(m.images_prepared_breakdown.exploded_views === 38);
  assert.ok(m.images_prepared_breakdown.technical_detail_drawings > 0);
  assert.equal(m.images_prepared_local_only, m.images_prepared_breakdown.exploded_views + m.images_prepared_breakdown.technical_detail_drawings);

  // Real PDFs from all archive collections were opened and processed.
  const d = candidates.documents;
  assert.ok(d.unique_pdfs_scanned >= 540, `expected >=540 unique PDFs, got ${d.unique_pdfs_scanned}`);
  assert.ok(d.pages_scanned >= 5000, `expected >=5000 pages scanned, got ${d.pages_scanned}`);
  assert.equal(d.ipl_documents, 3);
  assert.ok(d.by_collection.LOCAL_SERVICE_MANUALS >= 78);
  assert.ok(d.by_collection.LOCAL_SCS_LIBRARY >= 300);
  assert.ok(d.by_collection.LOCAL_STIHL_ARCHIVE >= 40);
  assert.ok(d.by_collection.KNOWLEDGE_BANK_ARCHIVE >= 90);
  for (const file of ['stihl_ms-180.vald.ipl.pdf', 'stihl_ms-210_ms-230_ms-250.ipl.pdf', 'stihl_ms-341.ipl.pdf']) {
    assert.ok(d.ipl_document_files.includes(file), `IPL ${file} not processed`);
  }
  const iplDocs = d.document_index.filter((doc) => doc.document_type === 'ILLUSTRATED_PARTS_LIST');
  assert.equal(iplDocs.length, 3);

  const exploded = candidates.drawings.filter((x) => x.classification === 'EXPLODED_VIEW');
  assert.equal(exploded.length, 38);
  const vectorExploded = exploded.filter((x) => x.extraction.extraction_kind === 'EMBEDDED_VECTOR');
  const rasterExploded = exploded.filter((x) => x.extraction.extraction_kind === 'EMBEDDED_RASTER');
  assert.ok(vectorExploded.length === 16, 'MS 210/230/250 vector exploded views');
  assert.ok(rasterExploded.length === 22, 'MS 341/MS 180 raster exploded views');
  for (const drawing of vectorExploded) {
    assert.ok(typeof drawing.extraction.vector_asset_file === 'string' && drawing.extraction.vector_asset_file.endsWith('.svg'));
    assert.ok(Number(drawing.extraction.vector_path_count) > 0, `${drawing.drawing_id}: vector metadata missing`);
    if (localPreparedAvailable) {
      const svgPath = path.join(rootDir, drawing.extraction.vector_asset_file);
      assert.ok(fs.existsSync(svgPath), `${drawing.drawing_id}: extracted SVG missing`);
      assert.ok(fs.readFileSync(svgPath, 'utf8').trim().startsWith('<svg'), `${drawing.drawing_id}: not a real vector SVG`);
    }
  }
  for (const drawing of rasterExploded) {
    assert.ok(drawing.extraction.width >= 1900 && drawing.extraction.height >= 1400, 'original embedded resolution kept');
    if (localPreparedAvailable) {
      const pngPath = path.join(rootDir, drawing.extraction.asset_file);
      const head = fs.readFileSync(pngPath).subarray(0, 8);
      assert.deepEqual([...head], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], `${drawing.drawing_id}: not a PNG`);
    }
  }

  // Technical detail drawings are real linked extractions, not generic pictograms.
  const technical = candidates.drawings.filter((x) => x.classification === 'TECHNICAL_DETAIL_DRAWING');
  assert.ok(technical.length > 0);
  for (const drawing of technical) {
    assert.ok(drawing.models.length > 0, `${drawing.drawing_id}: model missing`);
    assert.ok(drawing.machine_group, `${drawing.drawing_id}: machine group missing`);
    assert.ok(drawing.proven_part_bindings.length > 0, `${drawing.drawing_id}: proven part binding missing`);
    assert.equal(drawing.hotspot_count, 0);
    assert.deepEqual(drawing.hotspots, [], 'no invented hotspots on technical detail drawings');
    assert.ok(drawing.extraction.asset_file);
    assert.ok(Number(drawing.extraction.bytes) > 0 && /^[a-f0-9]{64}$/.test(drawing.extraction.sha256 || ''), `${drawing.drawing_id}: prepared asset metadata missing`);
    if (localPreparedAvailable) {
      assert.ok(fs.existsSync(path.join(rootDir, drawing.extraction.asset_file)));
    }
  }
});

test('UX-3B.3 exploded views link model, variant scope, machine group and proven part numbers with real callout hotspots', () => {
  const exploded = candidates.drawings.filter((x) => x.classification === 'EXPLODED_VIEW');
  const models = new Set();
  const groups = new Set();
  const partNumbers = new Set();
  let totalBindings = 0;
  let totalHotspots = 0;
  let bindingsWithCatalogPosition = 0;
  for (const drawing of exploded) {
    assert.ok(drawing.models.length > 0, `${drawing.drawing_id}: no model linked`);
    assert.ok(drawing.machine_group && drawing.machine_group_nl, `${drawing.drawing_id}: machine group missing`);
    assert.equal(drawing.variant_scope.variant_key, null, 'base model scope only; no silent variant binding');
    assert.ok(drawing.part_binding_count > 0, `${drawing.drawing_id}: no proven part bindings`);
    assert.equal(drawing.part_binding_count, drawing.proven_part_bindings.length);
    totalBindings += drawing.part_binding_count;
    for (const model of drawing.models) models.add(model.model_name);
    groups.add(drawing.machine_group_nl);
    const bindingKeys = new Set();
    for (const binding of drawing.proven_part_bindings) {
      assert.equal(binding.fitment_proven, true);
      assert.ok(catalogParts.has(binding.part_number), `${binding.part_number}: not in catalog`);
      assert.ok(binding.fitment_id, 'fitment evidence missing');
      assert.ok(binding.model_id, 'binding model missing');
      assert.ok(!/341-Z/i.test(binding.model_name), 'variant-only row must not be bound to base model');
      if (binding.catalog_position && /^[0-9]+(\.[0-9]+)?[a-zA-Z]?$/.test(String(binding.catalog_position).trim())) bindingsWithCatalogPosition += 1;
      bindingKeys.add(`${binding.part_number}:${binding.archive_position}:${binding.model_id}`);
      partNumbers.add(binding.part_number);
    }
    // no invented hotspot geometry: every hotspot must map to a proven binding + catalog part
    for (const hotspot of drawing.hotspots) {
      assert.ok(catalogParts.has(hotspot.part_number), `${hotspot.part_number}: hotspot part not in catalog`);
      assert.ok(Number.isFinite(hotspot.x_pct) && hotspot.x_pct >= 0 && hotspot.x_pct <= 100);
      assert.ok(Number.isFinite(hotspot.y_pct) && hotspot.y_pct >= 0 && hotspot.y_pct <= 100);
      assert.ok(['PDF_TEXT_CALLOUT', 'OCR_CALLOUT_DIGIT'].includes(hotspot.coordinate_basis), `unexpected coordinate basis ${hotspot.coordinate_basis}`);
      assert.equal(hotspot.verified_part_fitment, true);
      assert.ok(hotspot.catalog_position && /^[0-9]+(\.[0-9]+)?[a-zA-Z]?$/.test(String(hotspot.catalog_position).trim()), 'hotspot needs a meaningful catalog position');
      assert.ok(drawing.proven_part_bindings.some((b) => b.part_number === hotspot.part_number && b.archive_position === hotspot.archive_position));
    }
    totalHotspots += drawing.hotspot_count;
  }
  assert.equal(totalBindings, candidates.metrics.ipl_part_bindings_total);
  assert.equal(totalHotspots, candidates.metrics.hotspots_total);
  assert.ok(totalBindings > 1000, `expected substantial part bindings, got ${totalBindings}`);
  assert.ok(bindingsWithCatalogPosition > 1000, `expected bindings with a catalog position, got ${bindingsWithCatalogPosition}`);
  assert.ok(totalHotspots > 300, `expected real callout hotspots, got ${totalHotspots}`);
  assert.ok(partNumbers.size > 150);
  assert.ok(groups.size >= 20);
  for (const name of ['MS 180', 'MS 210', 'MS 230', 'MS 250', 'MS 341']) {
    assert.ok(models.has(name), `model ${name} missing from exploded views`);
  }
  // Raster illustrations (MS 180/MS 341) use OCR-confirmed digits where OCR found them;
  // vector IPL text callouts come from PDF text. Pages without confirmed OCR digits keep
  // zero hotspots (no invented geometry) and fall back to the verified part list.
  const rasterExploded = exploded.filter((drawing) => drawing.extraction.extraction_kind === 'EMBEDDED_RASTER');
  const rasterWithHotspots = rasterExploded.filter((drawing) => drawing.hotspot_count > 0);
  assert.ok(rasterWithHotspots.length >= 18, `expected OCR hotspots on most raster IPL pages, got ${rasterWithHotspots.length}/${rasterExploded.length}`);
  for (const drawing of rasterExploded) {
    if (drawing.hotspot_count > 0) {
      assert.ok(drawing.hotspots.every((h) => h.coordinate_basis === 'OCR_CALLOUT_DIGIT'), `${drawing.drawing_id}: raster hotspots must be OCR-confirmed`);
    } else {
      assert.deepEqual(drawing.hotspots, [], `${drawing.drawing_id}: no hotspots may be invented when OCR is unconfirmed`);
    }
  }
  const vectorExploded = exploded.filter((d) => d.extraction.extraction_kind === 'EMBEDDED_VECTOR');
  const vectorWithHotspots = vectorExploded.filter((d) => d.hotspot_count > 0);
  assert.ok(vectorWithHotspots.length >= 14, `expected PDF text hotspots on most vector IPL pages, got ${vectorWithHotspots.length}/${vectorExploded.length}`);
  for (const drawing of vectorExploded) {
    if (drawing.hotspot_count > 0) {
      assert.ok(drawing.hotspots.every((h) => h.coordinate_basis === 'PDF_TEXT_CALLOUT'), `${drawing.drawing_id}: vector hotspots must come from PDF text`);
    } else {
      assert.deepEqual(drawing.hotspots, [], `${drawing.drawing_id}: no hotspots may be invented when text callouts are unconfirmed`);
    }
  }
});

test('UX-3B.4 model coverage scales to all linked models and prepared technical drawings', () => {
  const m = candidates.metrics;
  assert.ok(m.unique_models_with_prepared_drawings >= 5);
  assert.ok(m.unique_models_with_linked_drawings >= m.unique_models_with_prepared_drawings);
  assert.ok(m.unique_machine_groups_linked >= 20);
  assert.ok(m.unique_proven_part_numbers_linked >= 150);
  const preparedTechnical = candidates.drawings.filter((x) => x.classification === 'TECHNICAL_DETAIL_DRAWING' && x.prepared);
  const modelIds = new Set();
  for (const drawing of preparedTechnical) for (const model of drawing.models) modelIds.add(model.model_id);
  const allPreparedModelIds = new Set(modelIds);
  for (const drawing of candidates.drawings.filter((d) => d.classification === 'EXPLODED_VIEW' && d.prepared)) {
    for (const model of drawing.models) allPreparedModelIds.add(model.model_id);
  }
  assert.equal(allPreparedModelIds.size, m.unique_models_with_prepared_drawings, 'every prepared model must be represented');
  for (const model of candidates.model_coverage) {
    assert.ok(model.model_id && model.model_name);
    if (model.prepared_drawings) {
      assert.ok(allPreparedModelIds.has(model.model_id), `prepared model ${model.model_name} missing from prepared drawings`);
    }
  }
  // Linked technical drawings in the scan report back the scaled coverage.
  assert.ok(m.images_linked_to_model_group_and_proven_parts >= m.images_linked_breakdown.exploded_views + preparedTechnical.length);
});

test('UX-3B.5 local archive preview is permission-gated in the existing viewer without publishing rights', () => {
  const previewCandidate = candidates.drawings.find((d) => d.classification === 'EXPLODED_VIEW'
    && d.models.some((m) => m.model_slug === 'ms-210')
    && d.hotspot_count >= 2);
  assert.ok(previewCandidate, 'expected an MS 210 preview exploded view');
  const bindings = previewCandidate.proven_part_bindings;
  const section = {
    section_key: bindings[0].catalog_section_key,
    section_name: bindings[0].catalog_section_name,
    parts: bindings.map((b) => ({
      part_number: b.part_number,
      part_name: b.part_name,
      diagram_position: b.catalog_position
    }))
  };
  const baseArgs = {
    modelSlug: 'ms-210',
    canonicalModelId: 'stihl_ms_210',
    variantKey: '',
    sections: [section],
    selectedSectionIndex: 0,
    archiveRegister: candidates
  };
  // Production default: archive preview must stay off (even if candidates exist).
  const previous = process.env.UX3B_LOCAL_ARCHIVE_PREVIEW;
  delete process.env.UX3B_LOCAL_ARCHIVE_PREVIEW;
  try {
    const disabled = resolveDiagramSourceContext({ ...baseArgs, allowArchivePreview: false });
    assert.equal(disabled.licensed_drawing, null, 'preview must be off by default');
    const disabledDefault = resolveDiagramSourceContext(baseArgs);
    assert.equal(disabledDefault.licensed_drawing, null, 'preview must require explicit local flag');
  } finally {
    if (previous !== undefined) process.env.UX3B_LOCAL_ARCHIVE_PREVIEW = previous;
  }

  // Explicit local preview: archive drawing renders with catalog-verified hotspots only.
  const context = resolveDiagramSourceContext({ ...baseArgs, allowArchivePreview: true });
  assert.ok(context.licensed_drawing, 'local preview should resolve prepared archive drawing');
  assert.equal(context.archive_preview, true);
  assert.equal(context.licensed_drawing.preview_only, true);
  assert.equal(context.licensed_drawing.permission_reference, null);
  assert.ok(context.licensed_drawing.asset_url.startsWith('/archive-preview/'));
  assert.ok(context.licensed_drawing.hotspots.length > 0);
  const sectionPositions = new Set(section.parts.map((p) => `${p.part_number}:${p.diagram_position}`));
  for (const hotspot of context.licensed_drawing.hotspots) {
    assert.ok(sectionPositions.has(`${hotspot.part_number}:${hotspot.position}`), 'preview hotspot must match a verified catalog part + position');
    assert.ok(hotspot.x_pct >= 0 && hotspot.x_pct <= 100 && hotspot.y_pct >= 0 && hotspot.y_pct <= 100);
  }

  // Variant scope stays strict: base archive view must not resolve for another variant.
  const variantContext = resolveDiagramSourceContext({ ...baseArgs, variantKey: 'c_b', allowArchivePreview: true });
  assert.equal(variantContext.licensed_drawing, null, 'base model archive view must not bind to documented variant c_b');

  // Existing published-rights branch stays stronger than preview: no preview when a licensed drawing matches.
  const licensedSection = {
    section_key: 'filters',
    section_name: 'Filters',
    parts: [{ part_number: '11281621000', part_name: 'Luchtfilter', diagram_position: '1' }]
  };
  const licensedRegister = {
    models: {},
    drawings: [{
      drawing_id: 'licensed-test', model_slug: 'ms-210', canonical_model_id: 'stihl_ms_210', variant_key: null,
      section_key: 'filters', publication_status: 'PUBLICATION_ALLOWED', permission_reference: 'PERM-TEST',
      asset_url: '/assets/diagrams/test.png', width: 100, height: 80,
      hotspots: [{ part_number: '11281621000', position: '1', x_pct: 10, y_pct: 20 }]
    }]
  };
  const licensed = resolveDiagramSourceContext({
    modelSlug: 'ms-210', canonicalModelId: 'stihl_ms_210', variantKey: '', sections: [licensedSection],
    selectedSectionIndex: 0, register: licensedRegister, archiveRegister: candidates, allowArchivePreview: true
  });
  assert.ok(licensed.licensed_drawing);
  assert.equal(licensed.licensed_drawing.preview_only, undefined);
  assert.equal(licensed.archive_preview, false);
  assert.equal(licensed.licensed_drawing.permission_reference, 'PERM-TEST');

  // Render in the existing interactive viewer with zoom/hotspots/part list/compact buy.
  const html = renderPartsDiagramViewerHtml({
    modelName: 'MS 210',
    modelSlug: 'ms-210',
    sections: [section],
    selectedSectionIndex: 0,
    locale: 'nl-NL',
    licensedDrawing: context.licensed_drawing
  });
  assert.ok(html.includes('data-diagram-has-licensed-drawing="true"'));
  assert.ok(html.includes('data-diagram-archive-preview="true"'));
  assert.ok(html.includes('data-diagram-archive-preview-image="true"'));
  assert.ok(html.includes('data-diagram-archive-preview-note="true"'));
  assert.ok(html.includes('data-diagram-licensed-image="true"'));
  assert.ok(html.includes('src="/archive-preview/'));
  assert.ok(!/data-diagram-licensed-image="true"[^>]*src="https?:/i.test(html), 'no hotlinked preview asset');
  assert.ok(html.includes('Niet gepubliceerd; publicatierechten zijn niet bevestigd'));
  assert.ok(html.includes('data-diagram-panel-buy="true"'), 'compact buy panel must remain');
  assert.ok(html.includes('data-diagram-list-item="true"'), 'part list must remain');
  assert.ok(html.includes('data-diagram-fullscreen') || html.includes('fullscreen'), 'fullscreen control must remain');
  assert.ok(html.includes('data-diagram-zoom-in') || html.includes('zoomIn') || html.includes('Inzoomen'), 'zoom control must remain');
  assert.doesNotThrow(() => new Function(extractViewerScript(html)));

  // German viewer namespace must also know the preview labels.
  const deHtml = renderPartsDiagramViewerHtml({
    modelName: 'MS 210', modelSlug: 'ms-210', sections: [section], selectedSectionIndex: 0,
    locale: 'de-DE', licensedDrawing: context.licensed_drawing
  });
  assert.ok(deHtml.includes('Lokale Archivvorschau'));
  assert.ok(deHtml.includes('data-diagram-archive-preview="true"'));
});
