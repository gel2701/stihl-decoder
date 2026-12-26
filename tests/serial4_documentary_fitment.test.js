import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { measureProductionCoverage } from '../scripts/serial3_verify_fitments_and_handoff.mjs';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { decodeStihlCode } from '../src/decoder.js';
import { getDirectPartsForModel } from '../src/parts/DirectPartsEngine.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const HANDOFF_S4_PATH = path.join(ROOT, 'output', 'serial4', 'commercial_priority_handoff.json');
const ASSOC_PATH = path.join(ROOT, 'data', 'serial2_model_part_associations.json');
const DB_JSON_PATH = path.join(ROOT, 'data', 'stihl_database.json');

test('SERIAL-4 §1: ProductionAdmission lowercase nl/de measurement & single-market vs no-link separation', () => {
  const models = {
    fs_251: [
      { part_number: '41471410300', compatibility_status: 'VERIFIED', fitment_scope: 'BASE_MODEL_CONFIRMED' },
      { part_number: '41471904003', compatibility_status: 'VERIFIED', fitment_scope: 'BASE_MODEL_CONFIRMED' },
      { part_number: '48718200800', compatibility_status: 'NEEDS_EVIDENCE', fitment_scope: 'NEEDS_EVIDENCE' },
      { part_number: '41470071001', compatibility_status: 'NEEDS_EVIDENCE', fitment_scope: 'NEEDS_EVIDENCE' }
    ]
  };
  const catalogMap = new Map([
    ['41471410300', { part_number: '41471410300', part_name: 'Stihl Air Filter' }],
    ['41471904003', { part_number: '41471904003', part_name: 'Stihl Rewind Starter' }],
    ['48718200800', { part_number: '48718200800', part_name: 'Stihl Joint' }],
    ['41470071001', { part_number: '41470071001', part_name: 'Stihl Kit' }]
  ]);

  const nowIso = new Date().toISOString();
  const payload = {
    generated_at: nowIso,
    unique_parts_count: 3,
    active_offers_total: 4,
    buyable_part_numbers: ['41471410300', '41471904003', '48718200800'],
    marketplace_by_part: {
      '41471410300': ['ebay.nl', 'ebay.de'],
      '41471904003': ['ebay.nl'],
      '48718200800': ['ebay.de']
    },
    delivery_markets_by_part: {
      '41471410300': ['nl', 'de'],
      '41471904003': ['nl'],
      '48718200800': ['de']
    }
  };

  const res = measureProductionCoverage(payload, models, catalogMap);
  assert.equal(res.isReliable, true);
  assert.equal(res.bothMarketsParts.map((p) => p.part_number).join(','), '41471410300');
  assert.equal(res.nlOnlyParts.map((p) => p.part_number).join(','), '41471904003');
  assert.equal(res.deOnlyParts.map((p) => p.part_number).join(','), '48718200800');
  assert.equal(res.neitherMarketParts.map((p) => p.part_number).join(','), '41470071001');
  assert.equal(res.missingNlQueue.map((p) => p.part_number).sort().join(','), '41470071001,48718200800');
  assert.equal(res.missingDeQueue.map((p) => p.part_number).sort().join(','), '41470071001,41471904003');
});

test('SERIAL-4 §1: Missing or stale production snapshot fails closed to UNKNOWN without claiming no buy link', () => {
  const models = {
    fs_251: [{ part_number: '41471410300', compatibility_status: 'VERIFIED', fitment_scope: 'BASE_MODEL_CONFIRMED' }]
  };
  const catalogMap = new Map([['41471410300', { part_number: '41471410300', part_name: 'Stihl Air Filter' }]]);

  const resMissing = measureProductionCoverage(null, models, catalogMap);
  assert.equal(resMissing.isReliable, false);
  assert.equal(resMissing.missingAnyQueue.length, 0);
  assert.equal(resMissing.neitherMarketParts.length, 0);
  assert.equal(resMissing.allDedupParts[0].production_measurement_status, 'UNKNOWN');

  const staleIso = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
  const resStale = measureProductionCoverage({
    generated_at: staleIso,
    unique_parts_count: 1,
    buyable_part_numbers: ['41471410300'],
    marketplace_by_part: { '41471410300': ['ebay.nl'] },
    delivery_markets_by_part: { '41471410300': ['nl'] }
  }, models, catalogMap);
  assert.equal(resStale.isReliable, false);
  assert.ok(resStale.assessment.reasons.includes('STALE_SNAPSHOT'));
  assert.equal(resStale.allDedupParts[0].production_measurement_status, 'UNKNOWN');
});

test('SERIAL-4 §2 & §3: Documentary recovery for FS 251, SP 452, SP 482, AP 300 S, AP 500 S, AR 3000 L, HOS, USG', () => {
  const assocDoc = JSON.parse(fs.readFileSync(ASSOC_PATH, 'utf8'));
  assert.equal(assocDoc.summary.totals.VERIFIED, 105);
  assert.equal(assocDoc.summary.totals.NEEDS_EVIDENCE, 304);
  assert.equal(assocDoc.summary.totals.REJECTED, 2);

  // FS 251 has 5 documentary verified parts, SP 452 & SP 482 have 3 each, HOS 18, USG 57
  assert.equal(PartCatalogResolver.getPartsForModel('fs_251').length, 5);
  assert.equal(PartCatalogResolver.getPartsForModel('sp_452').length, 3);
  assert.equal(PartCatalogResolver.getPartsForModel('sp_482').length, 3);
  assert.equal(PartCatalogResolver.getPartsForModel('ap_300_s').length, 6);
  assert.equal(PartCatalogResolver.getPartsForModel('ap_500_s').length, 5);
  assert.equal(PartCatalogResolver.getPartsForModel('ar_3000_l').length, 8);
  assert.equal(PartCatalogResolver.getPartsForModel('hos').length, 18);
  assert.equal(PartCatalogResolver.getPartsForModel('usg').length, 57);

  // Part pages reflect newly verified FS 251 / SP 452 / SP 482 compatibility
  const airFilterPage = PartCatalogResolver.resolvePartNumber('41471410300');
  const compatIds = new Set(airFilterPage.compatible_models.map((m) => m.model_id));
  assert.ok(compatIds.has('fs_251'), '41471410300 must show fs_251 compatibility');
  assert.ok(compatIds.has('sp_452'), '41471410300 must show sp_452 compatibility');
  assert.ok(compatIds.has('sp_482'), '41471410300 must show sp_482 compatibility');

  // Independent non-eBay proof for SP 452 / SP 482 clutch 41471602000
  for (const mId of ['sp_452', 'sp_482']) {
    const clutch = assocDoc.models[mId].find((e) => e.part_number === '41471602000');
    assert.equal(clutch?.compatibility_status, 'VERIFIED');
    assert.ok(clutch.evidence_sources.every((s) => !String(s).includes('ebay.com')), `${mId} 41471602000 must not rely on eBay listing`);
    assert.ok(clutch.evidence_sources.filter((s) => String(s).startsWith('https://')).length >= 2, `${mId} 41471602000 must have >= 2 independent HTTPS dealer sources`);
  }

  // Hand-off artifact checks (invariant identities so daily autonomous runs never break tests)
  const handoff = JSON.parse(fs.readFileSync(HANDOFF_S4_PATH, 'utf8'));
  const s = handoff.summary;
  assert.equal(s.production_measurement_status, 'MEASURED');
  assert.equal(
    s.both_markets_buyable_parts + s.nl_only_missing_de_parts + s.de_only_missing_nl_parts + s.no_buy_link_anywhere_parts,
    s.deduplicated_unique_parts
  );
  assert.equal(s.missing_nl_unique_parts, s.de_only_missing_nl_parts + s.no_buy_link_anywhere_parts);
  assert.equal(s.missing_de_unique_parts, s.nl_only_missing_de_parts + s.no_buy_link_anywhere_parts);
  assert.equal(s.missing_any_market_unique_parts, s.nl_only_missing_de_parts + s.de_only_missing_nl_parts + s.no_buy_link_anywhere_parts);
});

test('SERIAL-4 §5: Decoder, DirectParts & Parts Finder integrate FS 251 verified fitments', () => {
  const dbJson = JSON.parse(fs.readFileSync(DB_JSON_PATH, 'utf8'));
  const decoded = decodeStihlCode('FS 251', dbJson);
  assert.equal(decoded.success, true);
  assert.equal(decoded.baseModel, 'FS 251');
  const fs251Model = dbJson.models.find((m) => m.id === 'stihl_fs_251');
  const direct = getDirectPartsForModel(fs251Model, {}, dbJson);
  assert.equal(direct.available, true, 'FS 251 directParts must be available with verified fitments');

  const searchRes = PartCatalogResolver.searchParts('41471410300');
  assert.ok(Array.isArray(searchRes) && searchRes.some((p) => p.part_number === '41471410300'), 'Parts Finder must find 41471410300');
});
