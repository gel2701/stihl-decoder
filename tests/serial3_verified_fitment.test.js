import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const ASSOC_PATH = path.join(ROOT, 'data', 'serial2_model_part_associations.json');
const HANDOFF_S3_PATH = path.join(ROOT, 'output', 'serial3', 'commercial_priority_handoff.json');
const HANDOFF_S2_PATH = path.join(ROOT, 'output', 'serial2', 'commercial_priority_handoff.json');
const DB_JSON_PATH = path.join(ROOT, 'data', 'stihl_database.json');
const DB_SQLITE_PATH = path.join(ROOT, 'data', 'stihl_database.db');

function run() {
  // 1. Audit data/serial2_model_part_associations.json
  const assocDoc = JSON.parse(fs.readFileSync(ASSOC_PATH, 'utf8'));
  const modelsObj = assocDoc.models || {};
  const allEntries = Object.values(modelsObj).flat();

  assert.ok(allEntries.length >= 411, `Expected >= 411 entries (399 SERIAL-2 + SERIAL-3/4 recoveries), got ${allEntries.length}`);
  assert.ok(modelsObj.fs_251.length >= 290, 'All 290 fs_251 candidates must be preserved');
  assert.equal(modelsObj.ap_300_s.length, 18, 'All 18 ap_300_s candidates must be preserved');
  assert.equal(modelsObj.ar_3000_l.length, 15, 'All 15 ar_3000_l candidates must be preserved');
  assert.equal(modelsObj.hos.length, 18, 'All 18 hos candidates must be preserved');
  assert.equal(modelsObj.usg.length, 58, 'All 58 usg candidates must be preserved');
  assert.ok(modelsObj.ap_500_s && modelsObj.ap_500_s.length >= 5, 'ap_500_s must have verified fitments');
  assert.ok(modelsObj.sp_452 && modelsObj.sp_452.length >= 3, 'sp_452 must have verified fitments');
  assert.ok(modelsObj.sp_482 && modelsObj.sp_482.length >= 3, 'sp_482 must have verified fitments');

  for (const e of allEntries) {
    assert.ok(['VERIFIED', 'NEEDS_EVIDENCE', 'REJECTED'].includes(e.compatibility_status), `Invalid status on ${e.fitment_id}`);
    assert.ok(Array.isArray(e.evidence_sources) && e.evidence_sources.length > 0, `Missing evidence_sources on ${e.fitment_id}`);
    assert.ok(typeof e.evidence_reason === 'string' && e.evidence_reason.length > 0, `Missing evidence_reason on ${e.fitment_id}`);
    assert.ok(typeof e.verified_at === 'string' && e.verified_at.length > 0, `Missing verified_at on ${e.fitment_id}`);
    if (e.compatibility_status === 'VERIFIED') {
      assert.equal(e.fitment_scope, 'BASE_MODEL_CONFIRMED', `VERIFIED entry ${e.fitment_id} must have BASE_MODEL_CONFIRMED`);
    } else {
      assert.notEqual(e.fitment_scope, 'BASE_MODEL_CONFIRMED', `Unverified entry ${e.fitment_id} must never claim BASE_MODEL_CONFIRMED`);
    }
  }

  // Specific classification checks
  const ar2000lOnAr3000l = modelsObj.ar_3000_l.find((e) => e.part_number === '48714006510');
  assert.equal(ar2000lOnAr3000l?.compatibility_status, 'REJECTED', 'AR 2000 L battery must be REJECTED on AR 3000 L');

  const hosMotorArmOnUsg = modelsObj.usg.find((e) => e.part_number === '52027501701');
  assert.equal(hosMotorArmOnUsg?.compatibility_status, 'REJECTED', 'HOS-only motor arm 52027501701 must be REJECTED on USG');

  const ap300sBattery = modelsObj.ap_300_s.find((e) => e.part_number === '48504006585');
  assert.equal(ap300sBattery?.compatibility_status, 'VERIFIED', 'AP 300 S battery must be VERIFIED on ap_300_s');

  const ap500sCover = modelsObj.ap_500_s.find((e) => e.part_number === '48506020900');
  assert.equal(ap500sCover?.compatibility_status, 'VERIFIED', 'AP battery slot cover must be VERIFIED on ap_500_s');

  // 2. PartCatalogResolver filtering & part-page compatibility
  const fs251Parts = PartCatalogResolver.getPartsForModel('fs_251');
  assert.equal(fs251Parts.length, 5, 'fs_251 must return only its 5 documentary VERIFIED parts, never unproven 4147* candidates');
  const fs251Audit = PartCatalogResolver.getSerial2CandidateAudit('fs_251');
  assert.equal(fs251Audit.counts.total, 291);
  assert.equal(fs251Audit.counts.VERIFIED, 5);
  assert.equal(fs251Audit.counts.NEEDS_EVIDENCE, 286);

  const ap300sParts = PartCatalogResolver.getPartsForModel('ap_300_s');
  assert.equal(ap300sParts.length, 6, 'ap_300_s should return its 6 VERIFIED parts');

  const ap500sParts = PartCatalogResolver.getPartsForModel('ap_500_s');
  assert.equal(ap500sParts.length, 5, 'ap_500_s should return its 5 VERIFIED parts');

  const ar3000lParts = PartCatalogResolver.getPartsForModel('ar_3000_l');
  assert.equal(ar3000lParts.length, 8, 'ar_3000_l should return its 8 VERIFIED parts');
  assert.ok(!ar3000lParts.some((p) => p.part_number === '48714006510'), 'REJECTED 48714006510 must never appear for ar_3000_l');

  const hosParts = PartCatalogResolver.getPartsForModel('hos');
  assert.equal(hosParts.length, 18, 'hos should return 18 VERIFIED parts');

  const usgParts = PartCatalogResolver.getPartsForModel('usg');
  assert.equal(usgParts.length, 57, 'usg should return 57 VERIFIED parts');

  // Part page compatibility (resolvePartNumber)
  const ap300sPartPage = PartCatalogResolver.resolvePartNumber('48504006585');
  assert.ok(ap300sPartPage.compatible_models.some((m) => m.model_id === 'ap_300_s'), '48504006585 part page must list ap_300_s');

  const coverPartPage = PartCatalogResolver.resolvePartNumber('48506020900');
  assert.ok(coverPartPage.compatible_models.some((m) => m.model_id === 'ap_300_s'), '48506020900 part page must list ap_300_s');
  assert.ok(coverPartPage.compatible_models.some((m) => m.model_id === 'ap_500_s'), '48506020900 part page must list ap_500_s');

  const ar2000lPartPage = PartCatalogResolver.resolvePartNumber('48714006510');
  assert.ok(!ar2000lPartPage.compatible_models.some((m) => m.model_id === 'ar_3000_l'), '48714006510 part page must NOT list ar_3000_l');

  // 3. Full untruncated NL/DE commercial handoff
  for (const hPath of [HANDOFF_S3_PATH, HANDOFF_S2_PATH]) {
    const handoff = JSON.parse(fs.readFileSync(hPath, 'utf8'));
    assert.equal(handoff.summary.truncation_applied, false);
    assert.equal(handoff.summary.deduplicated_unique_parts, 381);
    assert.equal(handoff.agent1_amazon_and_agent2_ebay_full_queue.length, handoff.summary.missing_any_market_unique_parts);
    assert.equal(handoff.missing_nl_queue.length, handoff.summary.missing_nl_unique_parts);
    assert.equal(handoff.missing_de_queue.length, handoff.summary.missing_de_unique_parts);
    assert.ok(handoff.summary.nl_buyable_unique_parts > 0, 'NL buyable count must reflect real production nl coverage');
    assert.ok(handoff.summary.de_buyable_unique_parts > 0, 'DE buyable count must reflect real production de coverage');
  }

  // 4. Canonical database invariants
  const dbJson = JSON.parse(fs.readFileSync(DB_JSON_PATH, 'utf8'));
  assert.equal(dbJson.models.length, 515, '515 canonical models must be preserved');
  assert.equal(dbJson.official_serial_anchors.length, 48652, '48,652 official serial anchors must be preserved');
  assert.equal(dbJson.official_serial_ranges.length, 1124, '1,124 official serial ranges must be preserved');

  const sqlite = new Database(DB_SQLITE_PATH, { readonly: true });
  const partsCount = sqlite.prepare('SELECT COUNT(*) AS c FROM parts').get().c;
  const fitmentsCount = sqlite.prepare('SELECT COUNT(*) AS c FROM model_part_fitments').get().c;
  assert.equal(partsCount, 18480, '18,480 canonical parts invariant must hold');
  assert.equal(fitmentsCount, 181394, '181,394 canonical model_part_fitments invariant must hold');

  console.log('PASS: serial3_verified_fitment.test.js');
}

run();
