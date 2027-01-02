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

let cachedRegister = null;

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

export function resetDiagramSourceRegisterCache() {
  cachedRegister = null;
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
    if (typeof drawing.asset_url !== 'string' || !drawing.asset_url.startsWith('/')) return false;
    const modelMatch = (drawing.model_slug && drawing.model_slug === modelSlug)
      || (drawing.canonical_model_id && drawing.canonical_model_id === canonicalModelId);
    if (!modelMatch) return false;
    if (normalizeVariantKey(drawing.variant_key) !== wantedVariant) return false;
    const sectionMatch = (drawing.section_key && section.section_key && drawing.section_key === section.section_key)
      || (drawing.section_name && section.section_name && drawing.section_name === section.section_name);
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

export function resolveDiagramSourceContext({
  modelSlug = '',
  canonicalModelId = '',
  variantKey = '',
  sections = [],
  selectedSectionIndex = -1,
  locale = 'nl-NL',
  register = null
} = {}) {
  const reg = register || loadDiagramRightsRegister();
  const licensedDrawing = resolveLicensedDrawing(reg, { modelSlug, canonicalModelId, variantKey, sections, selectedSectionIndex });
  const modelEntry = findModelEntry(reg, modelSlug, canonicalModelId);
  if (!modelEntry) {
    return { has_sources: false, source_refs: [], primary_ref: null, licensed_drawing: licensedDrawing, locale };
  }
  const wantedVariant = normalizeVariantKey(variantKey);
  const verifiedRefs = (Array.isArray(modelEntry.source_refs) ? modelEntry.source_refs : [])
    .filter((ref) => ref && String(ref.verification_status || '').startsWith('VERIFIED') && Number(ref.http_status) === 200);
  const variantRefs = verifiedRefs.filter((ref) => {
    const refVariant = normalizeVariantKey(ref.variant_key);
    return wantedVariant ? refVariant === wantedVariant : !refVariant;
  });
  if (variantRefs.length === 0) {
    return { has_sources: false, source_refs: [], primary_ref: null, licensed_drawing: licensedDrawing, locale };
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
    licensed_drawing: licensedDrawing
  };
}
