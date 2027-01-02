#!/usr/bin/env node
/**
 * UX-3C — Prepare per-drawing archive publication through the existing rights register.
 *
 * Dry-run by default: nothing is copied and no register is modified. With
 * --apply the script requires an explicit written-permission reference, date
 * and evidence, copies the local prepared asset to the public asset path and
 * upserts one PUBLICATION_ALLOWED drawing entry in the rights register.
 *
 * The existing resolver (src/parts/DiagramSourceRegister.js) then renders the
 * drawing in the existing viewer with only proven catalog hotspots.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const out = { apply: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply') { out.apply = true; continue; }
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const value = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : '';
    out[key] = value;
  }
  return out;
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function meaningfulPosition(value) {
  const s = String(value ?? '').trim();
  if (!s) return false;
  if (s === '-1' || s === '0' || s === '—') return false;
  return /^[0-9]+(\.[0-9]+)?[a-zA-Z]?$/.test(s);
}

function normalizePartNumber(value) {
  return String(value ?? '').replace(/\D/g, '');
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const candidatesPath = path.resolve(rootDir, args.candidates || 'data/archive_diagram_candidates.json');
  const validationPath = path.resolve(rootDir, args.validation || 'data/ux3c_archive_visual_validation.json');
  const registerPath = path.resolve(rootDir, args.register || 'data/diagram_rights_register.json');
  const publicDir = path.resolve(rootDir, args['public-dir'] || 'public/assets/diagrams/archive');
  const drawingId = String(args['drawing-id'] || '').trim();
  if (!drawingId) {
    console.error('Usage: node scripts/ux3c_prepare_archive_publication.mjs --drawing-id <id> [--apply --permission-reference <ref> --permission-date <ISO date> --permission-evidence <ref/url>]');
    process.exit(1);
  }

  const candidates = JSON.parse(fs.readFileSync(candidatesPath, 'utf8'));
  const register = JSON.parse(fs.readFileSync(registerPath, 'utf8'));
  let validation = null;
  if (fs.existsSync(validationPath)) {
    try { validation = JSON.parse(fs.readFileSync(validationPath, 'utf8')); } catch { validation = null; }
  }
  const drawing = (candidates.drawings || []).find((d) => d && d.drawing_id === drawingId);
  if (!drawing) {
    console.error(JSON.stringify({ ok: false, error: 'DRAWING_NOT_FOUND', drawing_id: drawingId }, null, 2));
    process.exit(1);
  }
  if (!drawing.prepared) {
    console.error(JSON.stringify({ ok: false, error: 'DRAWING_NOT_PREPARED', drawing_id: drawingId }, null, 2));
    process.exit(1);
  }
  if (drawing.rights?.published === true || drawing.rights?.publication_status === 'PUBLICATION_ALLOWED') {
    console.error(JSON.stringify({ ok: false, error: 'CANDIDATE_ALREADY_MARKED_PUBLISHED_WITHOUT_REGISTER_FLOW', drawing_id: drawingId }, null, 2));
    process.exit(1);
  }
  if (drawing.classification === 'TECHNICAL_DETAIL_DRAWING' && validation) {
    const row = (validation.drawings || []).find((entry) => entry.drawing_id === drawingId);
    if (!row || row.integrated !== true) {
      console.error(JSON.stringify({ ok: false, error: 'TECHNICAL_DRAWING_NOT_INTEGRATED', drawing_id: drawingId, review_outcome: row?.review_outcome || null }, null, 2));
      process.exit(1);
    }
  }
  const assetFile = path.resolve(rootDir, drawing.extraction?.asset_file || '');
  if (!drawing.extraction?.asset_file || !assetFile.startsWith(rootDir) || !fs.existsSync(assetFile)) {
    console.error(JSON.stringify({ ok: false, error: 'PREPARED_ASSET_MISSING', drawing_id: drawingId }, null, 2));
    process.exit(1);
  }

  const permissionReference = String(args['permission-reference'] || '').trim();
  const permissionDate = String(args['permission-date'] || '').trim();
  const permissionEvidence = String(args['permission-evidence'] || '').trim();
  const permissionComplete = Boolean(permissionReference && permissionDate && permissionEvidence);
  const assetUrl = `/assets/diagrams/archive/${drawingId}.png`;
  const targetAssetPath = path.join(publicDir, `${drawingId}.png`);

  const allowedModels = Array.isArray(drawing.models) ? drawing.models : [];
  const modelSlugs = [...new Set(allowedModels.map((m) => m.model_slug).filter(Boolean))];
  const canonicalModelIds = [...new Set(allowedModels.map((m) => m.model_id).filter(Boolean))];
  const sectionKeys = [...new Set((drawing.catalog_section_keys || []).filter(Boolean))];
  const sectionNames = [...new Set((drawing.catalog_sections || []).map((s) => s.section_name).filter(Boolean))];
  const hotspots = [];
  const seenHotspots = new Set();
  for (const hotspot of Array.isArray(drawing.hotspots) ? drawing.hotspots : []) {
    const pn = normalizePartNumber(hotspot?.part_number);
    const x = Number(hotspot?.x_pct);
    const y = Number(hotspot?.y_pct);
    const position = String(hotspot?.catalog_position ?? '').trim();
    if (!pn || !meaningfulPosition(position)) continue;
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 100 || y < 0 || y > 100) continue;
    const key = `${pn}:${position}`;
    if (seenHotspots.has(key)) continue;
    seenHotspots.add(key);
    hotspots.push({
      part_number: pn,
      position,
      x_pct: x,
      y_pct: y,
      coordinate_basis: hotspot.coordinate_basis || null
    });
  }

  const entry = {
    drawing_id: drawing.drawing_id,
    source_id: drawing.source_id || 'local_stihl_archive',
    classification: drawing.classification,
    model_slug: modelSlugs[0] || null,
    canonical_model_id: canonicalModelIds[0] || null,
    model_slugs: modelSlugs,
    canonical_model_ids: canonicalModelIds,
    variant_key: drawing.variant_scope?.variant_key ?? null,
    section_key: sectionKeys[0] || 'general_unresolved',
    section_keys: sectionKeys.length > 0 ? sectionKeys : ['general_unresolved'],
    section_name: sectionNames[0] || drawing.machine_group_nl || drawing.machine_group || null,
    section_names: sectionNames,
    publication_status: 'PUBLICATION_ALLOWED',
    permission_status: 'GRANTED',
    permission_reference: permissionReference || null,
    permission_date: permissionDate || null,
    permission_evidence: permissionEvidence || null,
    permission_recorded_at: permissionComplete ? new Date().toISOString() : null,
    licence: String(args.licence || '').trim() || 'Written permission recorded in permission_reference',
    attribution: String(args.attribution || '').trim() || 'STIHL AG & Co. KG',
    asset_url: assetUrl,
    width: Number(drawing.extraction.width) > 0 ? Number(drawing.extraction.width) : 1200,
    height: Number(drawing.extraction.height) > 0 ? Number(drawing.extraction.height) : 800,
    asset_sha256: sha256File(assetFile),
    source_document: {
      file_name: drawing.source_document?.file_name || null,
      sha256: drawing.source_document?.sha256 || null,
      page: drawing.source_document?.page ?? null
    },
    hotspots,
    no_invented_geometry: true
  };

  const plan = {
    ok: true,
    mode: args.apply ? 'APPLY' : 'DRY_RUN',
    drawing_id: drawingId,
    classification: drawing.classification,
    models: modelSlugs,
    section_keys: entry.section_keys,
    asset_source: path.relative(rootDir, assetFile).replace(/\\/g, '/'),
    asset_target: path.relative(rootDir, targetAssetPath).replace(/\\/g, '/'),
    asset_url: assetUrl,
    hotspots: hotspots.length,
    permission_complete: permissionComplete,
    would_copy_asset: args.apply && permissionComplete,
    would_update_register: args.apply && permissionComplete,
    register: path.relative(rootDir, registerPath).replace(/\\/g, '/')
  };

  if (!args.apply) {
    plan.status = permissionComplete ? 'READY_FOR_APPLY' : 'PERMISSION_REQUIRED';
    plan.entry_preview = { ...entry, permission_reference: permissionReference || '<required>' , permission_date: permissionDate || '<required>', permission_evidence: permissionEvidence || '<required>' };
    console.log(JSON.stringify(plan, null, 2));
    return;
  }

  if (!permissionComplete) {
    console.error(JSON.stringify({ ...plan, ok: false, error: 'EXPLICIT_PERMISSION_REFERENCE_DATE_EVIDENCE_REQUIRED' }, null, 2));
    process.exit(1);
  }

  const existingDrawings = Array.isArray(register.drawings) ? register.drawings : [];
  const nextDrawings = existingDrawings.filter((d) => d && d.drawing_id !== drawingId);
  nextDrawings.push(entry);
  const publishedCount = nextDrawings.filter((d) => d.publication_status === 'PUBLICATION_ALLOWED' && d.permission_reference && typeof d.asset_url === 'string' && d.asset_url.startsWith('/') && !d.asset_url.startsWith('//')).length;
  const nextRegister = {
    ...register,
    generated_at: new Date().toISOString(),
    policy: {
      ...(register.policy || {}),
      public_artwork_published: publishedCount,
      images_downloaded_into_repository: publishedCount,
      hotlinked_drawings: 0,
      rule: register.policy?.rule || 'Alleen tekeningen met publication_status = PUBLICATION_ALLOWED en een vastgelegde toestemming/licentie worden als afbeelding getoond.'
    },
    drawings: nextDrawings
  };

  fs.mkdirSync(publicDir, { recursive: true });
  fs.copyFileSync(assetFile, targetAssetPath);
  fs.writeFileSync(registerPath, `${JSON.stringify(nextRegister, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    ...plan,
    status: 'PUBLISHED_TO_REGISTER',
    copied_asset: true,
    updated_register: true,
    total_published_drawings: publishedCount,
    asset_sha256: entry.asset_sha256
  }, null, 2));
}

main();
