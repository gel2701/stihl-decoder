/**
 * UX-3 — Diagram source & rights register resolver.
 *
 * Reads data/diagram_rights_register.json (built by
 * scripts/ux3_build_diagram_register.mjs) and resolves verified external
 * source pages for the selected machine, variant and assembly section.
 *
 * Invariants:
 *  - Only pages with verification_status VERIFIED_* and HTTP 200 are exposed.
 *  - Variant scope is strict: a reference registered for the base machine is
 *    never silently shown as proof for a different documented variant.
 *  - Position matches are computed against the parts actually rendered in the
 *    selected section. No position is invented.
 *  - Licensed drawings render only when publication_status is
 *    PUBLICATION_ALLOWED with a recorded permission reference and a local
 *    asset URL. Hotspots must match a verified catalog part + position.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PartNormalizer } from './PartNormalizer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..', '..');
const registerPath = path.join(rootDir, 'data', 'diagram_rights_register.json');
const archiveCandidatesPath = path.join(rootDir, 'data', 'archive_diagram_candidates.json');
const archiveVisualValidationPath = path.join(rootDir, 'data', 'ux3c_archive_visual_validation.json');

let cachedRegister = null;
let cachedArchiveCandidates = null;
let cachedArchiveVisualValidation = null;

export function loadDiagramRightsRegister() {
  if (cachedRegister) return cachedRegister;
  try {
    cachedRegister = JSON.parse(fs.readFileSync(registerPath, 'utf8'));
  } catch {
    cachedRegister = {
      schema_version: 'ux3-diagram-rights-register-v1',
      sources: {},
      models: {},
      drawings: []
    };
  }
  return cachedRegister;
}

export function loadArchiveDiagramCandidates() {
  if (cachedArchiveCandidates) return cachedArchiveCandidates;
  try {
    cachedArchiveCandidates = JSON.parse(fs.readFileSync(archiveCandidatesPath, 'utf8'));
  } catch {
    cachedArchiveCandidates = { schema_version: 'ux3b-archive-diagram-candidates-v1', drawings: [] };
  }
  return cachedArchiveCandidates;
}

export function loadArchiveVisualValidation() {
  if (cachedArchiveVisualValidation) return cachedArchiveVisualValidation;
  try {
    cachedArchiveVisualValidation = JSON.parse(fs.readFileSync(archiveVisualValidationPath, 'utf8'));
  } catch {
    cachedArchiveVisualValidation = { schema_version: 'ux3c-archive-visual-validation-v1', drawings: [] };
  }
  return cachedArchiveVisualValidation;
}

export function resetDiagramSourceRegisterCache() {
  cachedRegister = null;
  cachedArchiveCandidates = null;
  cachedArchiveVisualValidation = null;
}

export function findArchivePreviewDrawingById(drawingId, archiveRegister = null) {
  const wanted = String(drawingId || '').trim();
  if (!wanted) return null;
  const reg = archiveRegister || loadArchiveDiagramCandidates();
  const drawings = Array.isArray(reg?.drawings) ? reg.drawings : [];
  const drawing = drawings.find((d) => d && d.drawing_id === wanted && d.prepared) || null;
  if (!drawing) return null;
  if (drawing.rights?.published === true || drawing.rights?.publication_status === 'PUBLICATION_ALLOWED') return null;
  const assetUrl = drawing.extraction?.preview_asset_url;
  if (typeof assetUrl !== 'string' || !assetUrl.startsWith('/archive-preview/')) return null;
  if (!isArchivePreviewDrawingIntegrated(drawing)) return null;
  return drawing;
}

function isArchivePreviewDrawingIntegrated(drawing, validation = null) {
  if (!drawing) return false;
  if (drawing.classification !== 'TECHNICAL_DETAIL_DRAWING') return true;
  const source = validation || loadArchiveVisualValidation();
  const rows = Array.isArray(source?.drawings) ? source.drawings : [];
  if (rows.length === 0) return true;
  const row = rows.find((entry) => entry && entry.drawing_id === drawing.drawing_id);
  return Boolean(row && row.integrated === true);
}

// Builds a local preview-only section from the proven catalog part bindings of
// one archive drawing. No fitment, position or part number is invented: every
// row comes from the UX-3B proven bindings register.
export function buildArchivePreviewSection(drawing) {
  if (!drawing) return null;
  const bindings = Array.isArray(drawing.proven_part_bindings) ? drawing.proven_part_bindings : [];
  const parts = [];
  const seen = new Set();
  for (const binding of bindings) {
    const pn = PartNormalizer.normalizePartNumber(binding?.part_number);
    if (!pn) continue;
    const rawPosition = binding?.catalog_position;
    const hasPosition = rawPosition !== null && rawPosition !== undefined
      && PartNormalizer.isMeaningfulDiagramPosition(String(rawPosition));
    const position = hasPosition ? PartNormalizer.normalizeDiagramPosition(String(rawPosition)) : null;
    const key = `${pn}:${position || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const name = binding.part_name || binding.source_part_name || 'Onderdeel';
    parts.push({
      part_number: pn,
      part_number_display: binding.part_number_display || PartNormalizer.formatPartNumber(pn) || pn,
      part_name: name,
      part_name_normalized: name,
      diagram_position: position || undefined,
      quantity: Number(binding.archive_quantity) > 0 ? Number(binding.archive_quantity) : 1,
      fitment_proven: binding.fitment_proven === true,
      archive_binding_only: true
    });
  }
  parts.sort((a, b) => {
    if (a.diagram_position && b.diagram_position) {
      const na = parseInt(a.diagram_position, 10);
      const nb = parseInt(b.diagram_position, 10);
      if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb;
      return String(a.diagram_position).localeCompare(String(b.diagram_position));
    }
    if (a.diagram_position) return -1;
    if (b.diagram_position) return 1;
    return a.part_number.localeCompare(b.part_number);
  });
  return {
    section_key: (Array.isArray(drawing.catalog_section_keys) && drawing.catalog_section_keys[0]) || 'general_unresolved',
    section_name: drawing.machine_group_nl || drawing.machine_group || 'Archiefttekening',
    archive_drawing_id: drawing.drawing_id,
    archive_preview_only: true,
    parts
  };
}

function normalizeVariantKey(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function findModelEntry(register, modelSlug, canonicalModelId) {
  const models = register?.models || {};
  if (modelSlug && models[modelSlug]) return models[modelSlug];
  const slugFromId = String(canonicalModelId || '').replace(/^stihl_/, '').replace(/_/g, '-');
  if (slugFromId && models[slugFromId]) return models[slugFromId];
  if (!canonicalModelId) return null;
  for (const entry of Object.values(models)) {
    if (entry && entry.canonical_model_id === canonicalModelId) return entry;
  }
  return null;
}

function sectionPartPositionIndex(section) {
  const index = new Map();
  for (const part of section?.parts || []) {
    const pn = PartNormalizer.normalizePartNumber(part.part_number);
    if (!pn) continue;
    const pos = PartNormalizer.isMeaningfulDiagramPosition(part.diagram_position)
      ? PartNormalizer.normalizeDiagramPosition(String(part.diagram_position))
      : null;
    if (!index.has(pn)) index.set(pn, new Set());
    if (pos) index.get(pn).add(pos);
  }
  return index;
}

function resolveLicensedDrawing(register, { modelSlug, canonicalModelId, variantKey, sections, selectedSectionIndex }) {
  const drawings = Array.isArray(register?.drawings) ? register.drawings : [];
  if (drawings.length === 0) return null;
  const section = (Array.isArray(sections) ? sections : [])[selectedSectionIndex] || null;
  if (!section) return null;
  const wantedVariant = normalizeVariantKey(variantKey);
  const hit = drawings.find((drawing) => {
    if (!drawing || drawing.publication_status !== 'PUBLICATION_ALLOWED') return false;
    if (!drawing.permission_reference) return false;
    if (typeof drawing.asset_url !== 'string' || !drawing.asset_url.startsWith('/') || drawing.asset_url.startsWith('//')) return false;
    const modelMatch = (drawing.model_slug && drawing.model_slug === modelSlug)
      || (drawing.canonical_model_id && drawing.canonical_model_id === canonicalModelId)
      || (Array.isArray(drawing.model_slugs) && drawing.model_slugs.includes(modelSlug))
      || (Array.isArray(drawing.canonical_model_ids) && drawing.canonical_model_ids.includes(canonicalModelId));
    if (!modelMatch) return false;
    if (normalizeVariantKey(drawing.variant_key) !== wantedVariant) return false;
    const sectionMatch = (drawing.section_key && section.section_key && drawing.section_key === section.section_key)
      || (drawing.section_name && section.section_name && drawing.section_name === section.section_name)
      || (Array.isArray(drawing.section_keys) && section.section_key && drawing.section_keys.includes(section.section_key))
      || (Array.isArray(drawing.section_names) && section.section_name && drawing.section_names.includes(section.section_name));
    return Boolean(sectionMatch);
  });
  if (!hit) return null;
  const index = sectionPartPositionIndex(section);
  const width = Number(hit.width) > 0 ? Number(hit.width) : 1200;
  const height = Number(hit.height) > 0 ? Number(hit.height) : 800;
  const hotspots = [];
  for (const hotspot of Array.isArray(hit.hotspots) ? hit.hotspots : []) {
    const pn = PartNormalizer.normalizePartNumber(hotspot?.part_number);
    const pos = String(hotspot?.position ?? '').trim();
    const x = Number(hotspot?.x_pct);
    const y = Number(hotspot?.y_pct);
    if (!pn || !PartNormalizer.isMeaningfulDiagramPosition(pos)) continue;
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 100 || y < 0 || y > 100) continue;
    const positions = index.get(pn);
    if (!positions || !positions.has(PartNormalizer.normalizeDiagramPosition(pos))) continue;
    hotspots.push({
      part_number: pn,
      position: PartNormalizer.normalizeDiagramPosition(pos),
      x_pct: x,
      y_pct: y
    });
  }
  return {
    drawing_id: hit.drawing_id || null,
    asset_url: hit.asset_url,
    width,
    height,
    alt: hit.alt || 'Technische onderdelentekening',
    attribution: hit.attribution || '',
    licence: hit.licence || null,
    permission_reference: hit.permission_reference,
    hotspots
  };
}


function resolveArchivePreviewDrawing({ archiveRegister, modelSlug, canonicalModelId, variantKey, sections, selectedSectionIndex, allowArchivePreview, requestedDrawingId, archiveValidation }) {
  const enabled = allowArchivePreview === true
    || (allowArchivePreview !== false && process.env.UX3B_LOCAL_ARCHIVE_PREVIEW === '1');
  if (!enabled) return null;
  if (process.env.NODE_ENV === 'production') return null;
  const requestedId = String(requestedDrawingId || '').trim();
  const validation = archiveValidation || loadArchiveVisualValidation();
  const reg = archiveRegister || loadArchiveDiagramCandidates();
  const drawings = Array.isArray(reg?.drawings) ? reg.drawings : [];
  if (drawings.length === 0) return null;
  const section = (Array.isArray(sections) ? sections : [])[selectedSectionIndex] || null;
  if (!section) return null;
  const wantedVariant = normalizeVariantKey(variantKey);
  const index = sectionPartPositionIndex(section);
  const sectionKey = section.section_key || null;
  const sectionName = section.section_name || null;
  const canonicalBare = String(canonicalModelId || '').replace(/^stihl_/, '');
  const candidates = [];
  for (const drawing of drawings) {
    if (!drawing || !drawing.prepared) continue;
    if (requestedId && drawing.drawing_id !== requestedId) continue;
    if (drawing.rights?.published === true || drawing.rights?.publication_status === 'PUBLICATION_ALLOWED') continue;
    if (!isArchivePreviewDrawingIntegrated(drawing, validation)) continue;
    const assetUrl = drawing.extraction?.preview_asset_url;
    if (typeof assetUrl !== 'string' || !assetUrl.startsWith('/archive-preview/')) continue;
    const modelMatch = (Array.isArray(drawing.models) ? drawing.models : []).some((model) => (
      (model.model_slug && model.model_slug === modelSlug)
      || (model.model_id && (model.model_id === canonicalModelId || model.model_id === canonicalBare || model.model_id === `stihl_${canonicalBare}`))
    ));
    if (!modelMatch) continue;
    if (normalizeVariantKey(drawing.variant_scope?.variant_key) !== wantedVariant) continue;
    const sectionKeys = Array.isArray(drawing.catalog_section_keys) ? drawing.catalog_section_keys : [];
    const sectionMatch = (sectionKey && sectionKeys.includes(sectionKey))
      || (sectionName && (Array.isArray(drawing.catalog_sections) ? drawing.catalog_sections : []).some((s) => s.section_name === sectionName))
      || sectionKeys.includes('general_unresolved');
    if (!sectionMatch && !requestedId) continue;
    // Only hotspots for a proven catalog part + position in the selected section survive.
    const hotspots = [];
    const seen = new Set();
    for (const hotspot of Array.isArray(drawing.hotspots) ? drawing.hotspots : []) {
      const pn = PartNormalizer.normalizePartNumber(hotspot?.part_number);
      const x = Number(hotspot?.x_pct);
      const y = Number(hotspot?.y_pct);
      if (!pn || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 100 || y < 0 || y > 100) continue;
      const positions = index.get(pn);
      if (!positions || positions.size === 0) continue;
      let catalogPosition = String(hotspot?.catalog_position ?? '').trim();
      let normalized = PartNormalizer.normalizeDiagramPosition(catalogPosition);
      if (!catalogPosition || !positions.has(normalized)) {
        if (positions.size === 1) {
          normalized = [...positions][0];
          catalogPosition = normalized;
        } else {
          continue;
        }
      }
      if (!PartNormalizer.isMeaningfulDiagramPosition(normalized)) continue;
      const key = `${normalized}:${pn}`;
      if (seen.has(key)) continue;
      seen.add(key);
      hotspots.push({ part_number: pn, position: normalized, x_pct: x, y_pct: y });
    }
    // A drawing whose registered hotspots all failed verification is not shown,
    // except when the local gallery explicitly requests this drawing: then the
    // verified part list remains available without invented hotspots.
    if (!requestedId && Array.isArray(drawing.hotspots) && drawing.hotspots.length > 0 && hotspots.length === 0) continue;
    candidates.push({ drawing, hotspots });
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => (b.hotspots.length - a.hotspots.length)
    || ((Number(b.drawing.part_binding_count) || 0) - (Number(a.drawing.part_binding_count) || 0))
    || String(a.drawing.drawing_id || '').localeCompare(String(b.drawing.drawing_id || '')));
  const hit = candidates[0];
  const d = hit.drawing;
  const ext = d.extraction || {};
  return {
    drawing_id: d.drawing_id || null,
    asset_url: ext.preview_asset_url,
    width: Number(ext.width) > 0 ? Number(ext.width) : 1200,
    height: Number(ext.height) > 0 ? Number(ext.height) : 800,
    alt: `${d.machine_group || d.machine_group_nl || 'Archieftekening'} — lokaal voorbereide archiefttekening`,
    attribution: 'STIHL AG & Co. KG — lokaal archief; publicatierechten niet bevestigd',
    licence: 'LOCAL_PREVIEW_ONLY',
    permission_reference: null,
    preview_only: true,
    preview_notice: 'Lokale archiefpreview — niet gepubliceerd; publicatierechten niet bevestigd.',
    classification: d.classification || null,
    machine_group: d.machine_group || null,
    machine_group_nl: d.machine_group_nl || null,
    hotspots: hit.hotspots
  };
}

export function resolveDiagramSourceContext({
  modelSlug = '',
  canonicalModelId = '',
  variantKey = '',
  sections = [],
  selectedSectionIndex = -1,
  locale = 'nl-NL',
  register = null,
  archiveRegister = null,
  archiveVisualValidation = null,
  allowArchivePreview = null,
  requestedDrawingId = null
} = {}) {
  const reg = register || loadDiagramRightsRegister();
  const licensedDrawing = resolveLicensedDrawing(reg, { modelSlug, canonicalModelId, variantKey, sections, selectedSectionIndex });
  const archivePreviewDrawing = licensedDrawing ? null : resolveArchivePreviewDrawing({
    archiveRegister, modelSlug, canonicalModelId, variantKey, sections, selectedSectionIndex,
    allowArchivePreview, requestedDrawingId, archiveValidation: archiveVisualValidation
  });
  const activeDrawing = licensedDrawing || archivePreviewDrawing;
  const modelEntry = findModelEntry(reg, modelSlug, canonicalModelId);
  if (!modelEntry) {
    return { has_sources: false, source_refs: [], primary_ref: null, licensed_drawing: activeDrawing, archive_preview: Boolean(archivePreviewDrawing), locale };
  }
  const wantedVariant = normalizeVariantKey(variantKey);
  const verifiedRefs = (Array.isArray(modelEntry.source_refs) ? modelEntry.source_refs : [])
    .filter((ref) => ref && String(ref.verification_status || '').startsWith('VERIFIED') && Number(ref.http_status) === 200);
  const variantRefs = verifiedRefs.filter((ref) => {
    const refVariant = normalizeVariantKey(ref.variant_key);
    return wantedVariant ? refVariant === wantedVariant : !refVariant;
  });
  if (variantRefs.length === 0) {
    return { has_sources: false, source_refs: [], primary_ref: null, licensed_drawing: activeDrawing, archive_preview: Boolean(archivePreviewDrawing), locale };
  }
  const section = (Array.isArray(sections) ? sections : [])[selectedSectionIndex] || null;
  const sectionIndexMap = sectionPartPositionIndex(section);
  const enriched = variantRefs.map((ref, idx) => {
    let matchedPositionsInSection = 0;
    let matchedPartsInSection = 0;
    for (const pair of Array.isArray(ref.source_positions) ? ref.source_positions : []) {
      const pos = String(pair?.[0] ?? '').trim();
      const pn = PartNormalizer.normalizePartNumber(pair?.[1]);
      if (!pn) continue;
      const positions = sectionIndexMap.get(pn);
      if (!positions) continue;
      matchedPartsInSection += 1;
      if (positions.has(pos)) matchedPositionsInSection += 1;
    }
    return {
      ref,
      idx,
      matched_positions_in_section: matchedPositionsInSection,
      matched_parts_in_section: matchedPartsInSection,
      section_match: matchedPositionsInSection > 0 || matchedPartsInSection > 0
    };
  });
  enriched.sort((a, b) => (b.matched_positions_in_section - a.matched_positions_in_section)
    || (b.matched_parts_in_section - a.matched_parts_in_section)
    || ((Number(b.ref.matched_positions) || 0) - (Number(a.ref.matched_positions) || 0))
    || (a.idx - b.idx));

  const toViewerRef = (row) => {
    const ref = row.ref;
    const sourceGroups = Array.isArray(ref.source_groups) ? ref.source_groups : [];
    return {
      ref_id: ref.drawing_id || null,
      source_id: ref.source_id || null,
      source_name: ref.source_name || '',
      label: ref.machine_group || '',
      url: ref.source_url || '',
      verified_at: String(ref.verified_at || '').slice(0, 10),
      has_interactive_drawing: Boolean(ref.has_drawing_on_source_page),
      position_binding: ref.position_binding || 'SOURCE_PAGE_ONLY',
      matched_positions: Number(ref.matched_positions) || 0,
      matched_positions_in_section: row.matched_positions_in_section,
      matched_parts_in_section: row.matched_parts_in_section,
      section_match: row.section_match,
      source_groups: sourceGroups.slice(0, 12).map((g) => ({ label: g.label || '', url: g.url || '' })),
      source_group_count: sourceGroups.length
    };
  };
  const ordered = enriched.map(toViewerRef);
  const matching = ordered.filter((ref) => ref.section_match);
  const viewerRefs = matching.length > 0 ? [...matching, ...ordered.filter((ref) => !ref.section_match)] : ordered;
  const primary = viewerRefs[0] || null;
  return {
    has_sources: viewerRefs.length > 0,
    locale,
    variant_key: wantedVariant || null,
    section_index: selectedSectionIndex,
    source_refs: viewerRefs,
    primary_ref: primary ? {
      ...primary,
      match_basis: primary.section_match ? 'SECTION_MATCH' : 'MODEL_GROUP'
    } : null,
    licensed_drawing: activeDrawing,
    archive_preview: Boolean(archivePreviewDrawing)
  };
}
