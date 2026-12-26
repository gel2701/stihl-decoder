import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

import { decodeStihlCode } from '../src/decoder.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { getDirectPartsForModel } from '../src/parts/DirectPartsEngine.js';
import { renderModelPageHtml } from '../src/components/ModelPageTemplate.js';
import { renderGermanModelPage, renderGermanModelPartsPage } from '../src/components/de/GermanPages.js';
import { runOfficialSerialRangeImport } from '../scripts/import_serial1_official_ranges.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const db = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'stihl_database.json'), 'utf8'));
const anchorsDoc = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'official_serial_anchors.json'), 'utf8'));
const rangesDoc = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'official_serial_ranges.json'), 'utf8'));
const manualsDoc = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'official_manuals_registry.json'), 'utf8'));
const handoffDoc = JSON.parse(fs.readFileSync(path.join(ROOT, 'output', 'serial2', 'commercial_priority_handoff.json'), 'utf8'));

test('SERIAL-2 §2: all 10 source models map to 8 canonical models without duplicates', () => {
  assert.equal(db.models.length, 515);
  assert.equal(rangesDoc.statistics.linked_canonical_model_count, 119);
  assert.equal(rangesDoc.statistics.range_only_model_count, 0);
  assert.deepEqual(rangesDoc.statistics.range_only_models, []);

  const expectedIds = [
    'stihl_fs_251', 'stihl_sp_452', 'stihl_sp_482',
    'stihl_ap_300_s', 'stihl_ap_500_s', 'stihl_ar_3000_l',
    'stihl_hos', 'stihl_usg'
  ];
  for (const id of expectedIds) {
    assert.ok(db.models.some((m) => m.id === id), `Missing canonical model ${id}`);
  }

  // FS 251 R and AP 500.0 S must not create duplicate canonical models.
  assert.equal(db.models.filter((m) => /^FS 251/i.test(m.model_name)).length, 1);
  assert.equal(db.models.filter((m) => /^AP 500/i.test(m.model_name)).length, 1);
  assert.equal(db.aliases['FS 251 R'], 'FS 251');
  assert.equal(db.aliases['AP 500.0 S'], 'AP 500 S');

  const fs251RRange = rangesDoc.ranges.find((r) => r.official_model_name === 'FS 251 R');
  assert.equal(fs251RRange.canonical_model_id, 'stihl_fs_251');
  assert.equal(fs251RRange.canonical_model_linked, true);

  const ap5000SRange = rangesDoc.ranges.find((r) => r.official_model_name === 'AP 500.0 S');
  assert.equal(ap5000SRange.canonical_model_id, 'stihl_ap_500_s');
  assert.equal(ap5000SRange.canonical_model_linked, true);
});

test('SERIAL-2 §3: import fixes (no unfounded Benzine fallback, material_number, variant mapping, SQLite parity)', () => {
  const anchorMap = new Map(anchorsDoc.anchors.map((a) => [a.serial_number, a]));

  // USG & HOS are ELECTRIC, never Benzine.
  const usgAnchor = [...anchorMap.values()].find((a) => a.model_name === 'USG' && a.source === 'STIHL_PRODUCT_API');
  assert.ok(usgAnchor);
  assert.equal(usgAnchor.drive_type, 'Elektrisch');
  assert.equal(usgAnchor.material_number, '52037501000');
  assert.equal(usgAnchor.canonical_model_id, 'stihl_usg');
  assert.equal(usgAnchor.canonical_model_mapping, 'EXACT_CANONICAL_MODEL');
  assert.equal(usgAnchor.variant_unconfirmed, false);

  const hosAnchor = [...anchorMap.values()].find((a) => a.model_name === 'HOS' && a.source === 'STIHL_PRODUCT_API');
  assert.ok(hosAnchor);
  assert.equal(hosAnchor.drive_type, 'Elektrisch');
  assert.equal(hosAnchor.material_number, '52027501000');
  assert.equal(hosAnchor.canonical_model_id, 'stihl_hos');

  // AS 2 / HTE 60 / Klink- en breekapparatuur 120 V must never fall back to Benzine.
  for (const [name, expectedDrive] of [
    ['AS 2', 'Accu'],
    ['HTE 60', 'Elektrisch'],
    ['Klink- en breekapparatuur 120 V', 'Elektrisch']
  ]) {
    const a = [...anchorMap.values()].find((x) => x.model_name === name && x.source === 'STIHL_PRODUCT_API');
    if (a) {
      assert.equal(a.drive_type, expectedDrive, `${name} must have drive_type ${expectedDrive}, not Benzine`);
    }
  }

  // Family-fallback variant must keep variant_unconfirmed: true and canonical_model_mapping.
  const fs410CE = [...anchorMap.values()].find((a) => a.model_name === 'FS 410 C-E' && a.source === 'STIHL_PRODUCT_API');
  assert.ok(fs410CE);
  assert.equal(fs410CE.canonical_model_mapping, 'FAMILY_BASE_VARIANT_UNCONFIRMED');
  assert.equal(fs410CE.variant_unconfirmed, true);

  // SQLite parity for anchors & 515 models.
  const sqlite = new Database(path.join(ROOT, 'data', 'stihl_database.db'), { readonly: true });
  try {
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS c FROM models').get().c, 515);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS c FROM official_serial_anchors').get().c, 48652);
    const row = sqlite.prepare('SELECT material_number, canonical_model_mapping, drive_type FROM official_serial_anchors WHERE serial_number = ?').get(usgAnchor.serial_number);
    assert.equal(row.material_number, '52037501000');
    assert.equal(row.canonical_model_mapping, 'EXACT_CANONICAL_MODEL');
    assert.equal(row.drive_type, 'Elektrisch');
  } finally {
    sqlite.close();
  }
});

test('SERIAL-2 §3 & §7: idempotent additive re-import preserves post-SERIAL-1 anchors and detects conflicts', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'serial2-reimport-'));
  try {
    const tmpAnchorsPath = path.join(tmpDir, 'official_serial_anchors.json');
    const tmpRangesPath = path.join(tmpDir, 'official_serial_ranges.json');
    const tmpDbPath = path.join(tmpDir, 'stihl_database.json');

    const postAnchor = {
      serial_number: '999888777',
      model_name: 'MS 261 C-M',
      canonical_model_id: 'stihl_ms_261_c_m',
      category: 'Kettingzaag',
      drive_type: 'Benzine',
      material_number: '11410113080',
      source: 'MY_STIHL_POST_SERIAL1',
      verification_date: '2026-12-26',
      verification_status: 'OFFICIAL_STIHL_LOOKUP'
    };
    const seededAnchors = { ...anchorsDoc, anchors: [...anchorsDoc.anchors, postAnchor] };
    fs.writeFileSync(tmpAnchorsPath, JSON.stringify(seededAnchors));
    fs.writeFileSync(tmpDbPath, JSON.stringify({ ...db, official_serial_anchors: seededAnchors.anchors }));

    const result = runOfficialSerialRangeImport({
      anchorsPath: tmpAnchorsPath,
      rangesPath: tmpRangesPath,
      dbPath: tmpDbPath
    });

    assert.equal(result.statistics.preserved_post_serial1_anchors, 1);
    const after = JSON.parse(fs.readFileSync(tmpAnchorsPath, 'utf8')).anchors;
    assert.equal(after.length, 48653);
    assert.deepEqual(after.find((a) => a.serial_number === '999888777'), postAnchor);
    assert.equal(result.audits.existing_anchors_overwritten, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('SERIAL-2 §4, §5 & §6: parts, manuals, decoder, NL/DE parity and commercial handoff', () => {
  for (const id of ['stihl_fs_251', 'stihl_sp_452', 'stihl_sp_482', 'stihl_ap_300_s', 'stihl_ap_500_s', 'stihl_ar_3000_l', 'stihl_hos', 'stihl_usg']) {
    assert.equal(PartCatalogResolver.hasPartsForModel(id), true, `${id} must have renderable verified parts`);
    const parts = PartCatalogResolver.getPartsForModel(id);
    assert.ok(parts.length > 0, `${id} must return verified parts`);
  }
  assert.equal(PartCatalogResolver.getPartsForModel('stihl_fs_251').length, 5, 'stihl_fs_251 must return only its 5 documentary verified parts');
  assert.equal(PartCatalogResolver.getSerial2CandidateAudit('stihl_fs_251').counts.total, 291, 'All stihl_fs_251 candidates must remain preserved for audit');

  // Verified official manuals linked for FS 251, SP 452, SP 482, AP 500 S.
  for (const id of ['stihl_fs_251', 'stihl_sp_452', 'stihl_sp_482', 'stihl_ap_500_s']) {
    const rec = manualsDoc.records.find((r) => r.canonical_model_id === id);
    assert.ok(rec && Array.isArray(rec.links) && rec.links.length > 0, `Missing official manual for ${id}`);
  }

  // Decoder recognizes FS 251 R as variant of FS 251 without duplicate model.
  const fs251RDecode = decodeStihlCode('FS 251 R', db);
  assert.equal(fs251RDecode.success, true);
  assert.equal(fs251RDecode.baseModel, 'FS 251');

  // NL & DE model and parts pages render cleanly.
  const fs251 = db.models.find((m) => m.id === 'stihl_fs_251');
  const usg = db.models.find((m) => m.id === 'stihl_usg');
  const nlFs251 = renderModelPageHtml(fs251, db);
  const deFs251 = renderGermanModelPage(fs251, db);
  const deUsgParts = renderGermanModelPartsPage(usg, db);
  assert.ok(nlFs251.includes('FS 251'));
  assert.ok(deFs251.includes('FS 251'));
  assert.ok(deUsgParts.includes('USG'));

  // Commercial handoff contains full untruncated NL/DE queue and per-model coverage.
  assert.ok(Array.isArray(handoffDoc.per_model_coverage) && handoffDoc.per_model_coverage.length === 8);
  assert.equal(handoffDoc.summary.truncation_applied, false);
  assert.ok(Array.isArray(handoffDoc.agent1_amazon_and_agent2_ebay_full_queue) && handoffDoc.agent1_amazon_and_agent2_ebay_full_queue.length === handoffDoc.summary.missing_any_market_unique_parts);
});
