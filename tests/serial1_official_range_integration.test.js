import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

import { decodeStihlCode } from '../src/decoder.js';
import { OfficialSerialRangeResolver } from '../src/OfficialSerialRangeResolver.js';
import { buildPassportViewModel, renderStihlPassportHtml, resolvePassportEvidenceState } from '../src/components/StihlPassportGenerator.js';
import { renderGermanDecoderPage } from '../src/components/de/GermanPages.js';
import {
  createDossierObject,
  saveDossier,
  loadDossiers,
  enrichDossierWithSerial
} from '../src/components/MachineDossierManager.js';
import { buildMachineGarage } from '../src/passport/MachineGarage.js';
import { collectDatabaseMonitorStats, resetDatabaseMonitorCache } from '../src/databaseMonitor.js';
import { renderDatabaseMonitorHtml } from '../src/components/DatabaseMonitorTemplate.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const dataDir = path.join(rootDir, 'data');
const batchDir = path.join(dataDir, 'import_batches', 'serials_2026-12-25');

const db = JSON.parse(fs.readFileSync(path.join(dataDir, 'stihl_database.json'), 'utf8'));
const anchorsDoc = JSON.parse(fs.readFileSync(path.join(dataDir, 'official_serial_anchors.json'), 'utf8'));
const rangesDoc = JSON.parse(fs.readFileSync(path.join(dataDir, 'official_serial_ranges.json'), 'utf8'));
const baselineAnchorsDoc = JSON.parse(fs.readFileSync(path.join(batchDir, 'baseline_official_serial_anchors.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(batchDir, 'manifest.json'), 'utf8'));

const anchors = anchorsDoc.anchors;
const baselineAnchors = baselineAnchorsDoc.anchors;
const ranges = rangesDoc.ranges;
const anchorBySerial = new Map(anchors.map((a) => [a.serial_number, a]));
const baselineBySerial = new Map(baselineAnchors.map((a) => [a.serial_number, a]));

function findRange(rangeId) {
  return ranges.find((r) => r.range_id === rangeId);
}

function createMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(k, String(v)); },
    removeItem(k) { store.delete(k); },
    clear() { store.clear(); }
  };
}

test('SERIAL-1 data import: counts, required fields, leading zeros, audit and archive integrity', () => {
  for (const entry of manifest.files) {
    const filePath = path.join(batchDir, entry.name);
    assert.ok(fs.existsSync(filePath), `Archived source file missing: ${entry.name}`);
    const hash = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
    assert.equal(hash, entry.sha256, `Archive hash mismatch for ${entry.name}`);
  }

  assert.equal(baselineAnchors.length, 16878);
  assert.equal(anchors.length, 48652);
  assert.equal(new Set(anchors.map((a) => a.serial_number)).size, anchors.length, 'Anchor serials must be unique');
  assert.equal(db.official_serial_anchors.length, anchors.length, 'stihl_database.json anchors must match anchor file');
  assert.equal(db.official_serial_ranges.length, ranges.length, 'stihl_database.json ranges must match range file');
  assert.equal(ranges.length, 1124);
  assert.equal(ranges.reduce((sum, r) => sum + r.serial_count, 0), 275171);
  assert.equal(ranges.reduce((sum, r) => sum + (r.serial_end_num - r.serial_start_num + 1), 0), 275171);
  assert.equal(new Set(ranges.map((r) => r.official_model_name)).size, 183);

  const stats = rangesDoc.statistics;
  assert.equal(stats.new_individual_official_anchors, 31774);
  assert.equal(stats.total_individual_official_anchors_after_import, 48652);
  assert.equal(stats.existing_anchors_inside_ranges, 16368);
  assert.equal(stats.existing_anchors_outside_ranges, 510);
  assert.equal(stats.linked_canonical_model_count, 111);
  assert.equal(stats.source_variant_count, 100);
  assert.equal(stats.range_only_model_count, 10);
  assert.equal(stats.conflicts_total, 2);
  assert.equal(stats.conflicts_resolved, 2);
  assert.equal(stats.conflicts_remaining, 0);
  assert.equal(stats.net_new_model_specific_serials_vs_production_baseline, 196001);

  assert.equal(rangesDoc.individual_official_verification, false);
  assert.equal(rangesDoc.evidence_level, 'LEVEL_B_SUPPORTED_SERIAL_RANGE');
  assert.equal(rangesDoc.authority_level, 'SUPPORTED_SERIAL_RANGE_NOT_INDIVIDUAL_VERIFICATION');

  const requiredRangeKeys = [
    'range_id', 'canonical_model_id', 'official_model_name', 'serial_start', 'serial_end',
    'positive_control_points', 'positive_control_serials', 'source', 'evidence_date',
    'boundary_method', 'evidence_status', 'conflict_flags', 'material_number', 'category'
  ];
  for (const key of requiredRangeKeys) {
    assert.ok(Object.prototype.hasOwnProperty.call(ranges[0], key), `Range is missing required key ${key}`);
  }

  let previousEnd = -1;
  let leadingZeroRanges = 0;
  for (const range of ranges) {
    assert.match(range.serial_start, /^\d{9}$/, `Range ${range.range_id} must keep 9-digit string start`);
    assert.match(range.serial_end, /^\d{9}$/, `Range ${range.range_id} must keep 9-digit string end`);
    assert.ok(range.serial_start_num > previousEnd, `Range ${range.range_id} overlaps a previous range`);
    previousEnd = range.serial_end_num;
    assert.ok(range.canonical_model_id, `Range ${range.range_id} must have a canonical model id`);
    assert.ok(range.official_model_name, `Range ${range.range_id} must have an official model name`);
    assert.ok(['SUPPORTED_SERIAL_RANGE', 'LEVEL_B_SUPPORTED_SERIAL_RANGE'].includes(range.evidence_status) || range.evidence_level === 'LEVEL_B_SUPPORTED_SERIAL_RANGE');
    assert.equal(range.individual_official_verification, false);
    assert.equal(range.suggestion_only, true);
    assert.ok(Number.isInteger(range.positive_control_points) && range.positive_control_points >= 0);
    assert.ok(Array.isArray(range.positive_control_serials));
    assert.ok(range.positive_control_serials.length <= range.positive_control_points, `Control serial count exceeds control point count in ${range.range_id}`);
    assert.ok(range.source && range.evidence_date && range.boundary_method);
    if (range.serial_start.startsWith('0')) leadingZeroRanges++;
  }
  assert.equal(leadingZeroRanges, 64, 'Leading-zero ranges must be preserved as 9-digit strings');

  assert.equal(rangesDoc.audits.duplicate_ranges, 0);
  assert.equal(rangesDoc.audits.overlapping_ranges, 0);
  assert.equal(rangesDoc.audits.positive_cache_model_mismatches_in_ranges, 0);
  assert.equal(rangesDoc.audits.positive_cache_material_mismatches_in_ranges, 0);
  assert.equal(rangesDoc.audits.existing_anchors_overwritten, 0);

  // All 16,878 baseline anchors remain byte-for-byte identical as objects and are still unique.
  let baselineOutsideRanges = 0;
  for (const baseline of baselineAnchors) {
    const current = anchorBySerial.get(baseline.serial_number);
    assert.ok(current, `Baseline anchor ${baseline.serial_number} was removed`);
    assert.deepEqual(current, baseline, `Baseline anchor ${baseline.serial_number} was mutated`);
    if (!OfficialSerialRangeResolver.resolve(baseline.serial_number, db)) baselineOutsideRanges++;
  }
  assert.equal(baselineOutsideRanges, 510, 'All 510 baseline anchors outside the new ranges must remain preserved');
  assert.equal(anchors.filter((a) => !baselineBySerial.has(a.serial_number)).length, 31774);

  // SQLite parity for anchors, ranges and conflict records.
  const sqlite = new Database(path.join(dataDir, 'stihl_database.db'), { readonly: true });
  try {
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS c FROM official_serial_anchors').get().c, 48652);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS c FROM official_serial_ranges').get().c, 1124);
    assert.equal(sqlite.prepare('SELECT COALESCE(SUM(serial_count), 0) AS c FROM official_serial_ranges').get().c, 275171);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS c FROM official_serial_range_conflicts').get().c, 2);
    const leadingZeroRow = sqlite.prepare("SELECT serial_start, serial_end FROM official_serial_ranges WHERE range_id = 'stihl_serial_range_0001'").get();
    assert.equal(leadingZeroRow.serial_start, '010000000');
    assert.equal(leadingZeroRow.serial_end, '010000000');
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS c FROM official_serial_ranges WHERE canonical_model_linked = 0").get().c, ranges.filter((r) => !r.canonical_model_linked).length);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS c FROM models').get().c, 507);
  } finally {
    sqlite.close();
  }
});

test('SERIAL-1 Level A: existing and new individual official anchors keep priority', () => {
  const ms440 = decodeStihlCode('163118080', db);
  assert.equal(ms440.success, true);
  assert.equal(ms440.identityStatus, 'EXACT_MODEL_IDENTIFIED');
  assert.equal(ms440.identitySource, 'OFFICIAL_STIHL_LOOKUP');
  assert.equal(ms440.model, 'MS 440-Z 3/8" RIM Magnum Motorsäge');
  assert.equal(ms440.exactModel, 'MS 440-Z 3/8" RIM Magnum Motorsäge');
  assert.equal(ms440.officialAnchor?.canonicalModelId, 'stihl_ms_440');
  assert.equal(ms440.officialAnchor?.verifiedAt, '2026-09-22');
  assert.equal(ms440.modelAssistAvailable, false);
  assert.deepEqual(ms440.modelAssist.candidates, []);
  assert.equal(ms440.supportedRange, null);
  assert.ok(!ms440.model.includes('MS 260'));
  assert.ok(!ms440.model.includes('026'));
  assert.ok(!ms440.candidateModelIds.includes('stihl_ms_260'));
  assert.ok(!ms440.candidateModelIds.includes('stihl_026'));

  const existingLeadingZero = decodeStihlCode('010000000', db);
  assert.equal(existingLeadingZero.identityStatus, 'EXACT_MODEL_IDENTIFIED');
  assert.equal(existingLeadingZero.identitySource, 'OFFICIAL_STIHL_LOOKUP');
  assert.equal(existingLeadingZero.model, 'FS 55 RC-E Z Motorsense');
  assert.equal(existingLeadingZero.officialAnchor?.source, 'MY_STIHL');

  const newLeadingZeroAnchor = decodeStihlCode('010000001', db);
  assert.equal(newLeadingZeroAnchor.identityStatus, 'EXACT_MODEL_IDENTIFIED');
  assert.equal(newLeadingZeroAnchor.identitySource, 'OFFICIAL_STIHL_LOOKUP');
  assert.equal(newLeadingZeroAnchor.model, '051');
  assert.equal(newLeadingZeroAnchor.officialAnchor?.source, 'STIHL_PRODUCT_API');
  assert.equal(newLeadingZeroAnchor.officialAnchor?.verificationStatus, 'OFFICIAL_STIHL_LOOKUP');
  assert.equal(newLeadingZeroAnchor.supportedRange, null);
});

test('SERIAL-1 Level B: begin, middle and end of FS 85 range are suggestions without EXACT or build year', () => {
  const fs85Range = findRange('stihl_serial_range_0128');
  assert.equal(fs85Range.serial_start, '161148351');
  assert.equal(fs85Range.serial_end, '161148409');
  assert.equal(fs85Range.canonical_model_id, 'stihl_fs_85');

  for (const serial of ['161148351', '161148380', '161148409']) {
    const res = decodeStihlCode(serial, db);
    assert.equal(res.success, true, `${serial} must decode`);
    assert.equal(res.identityStatus, 'PROBABLE_MODEL_SERIES');
    assert.equal(res.identitySource, 'OFFICIAL_STIHL_SERIAL_RANGE_SUGGESTION');
    assert.equal(res.exactModel, null);
    assert.equal(res.officialAnchor, null);
    assert.equal(res.sourceStatus, 'SUPPORTED_STIHL_SERIAL_RANGE');
    assert.equal(res.serialResolution.level, 'SUPPORTED_SERIAL_RANGE_SUGGESTION');
    assert.equal(res.serialResolution.rangeSemanticLevel, 'SUPPORTED_MODEL_SERIES_RANGE');
    assert.equal(res.serialResolution.individualOfficialVerification, false);
    assert.equal(res.serialResolution.suggestionOnly, true);
    assert.equal(res.individualOfficialVerification, false);
    assert.equal(res.suggestionOnly, true);
    assert.equal(res.probableModelSeries, 'FS 85');
    assert.equal(res.supportedRange.rangeId, 'stihl_serial_range_0128');
    assert.equal(res.supportedRange.individualOfficialVerification, false);
    assert.equal(res.supportedRange.suggestionOnly, true);
    assert.equal(res.estimatedYears, null, 'No build year may be derived from a Level-B range');
    assert.equal(res.productionPeriod.yearStart, null);
    assert.equal(res.productionPeriod.yearEnd, null);
    assert.ok(res.identityStatus !== 'EXACT_MODEL_IDENTIFIED');
    assert.ok(!/^Exact/i.test(res.confidenceLabel));
    assert.equal(res.canonicalPartsPath, null, 'Parts CTA must stay closed before confirmation');
    assert.equal(res.directParts, null);
    assert.deepEqual(res.technicalSpecs, {});

    const candidates = res.modelAssist.candidates;
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0].confirm_name, 'FS 85');
    assert.equal(candidates[0].display_name, 'FS 85');
    assert.equal(candidates[0].is_range_suggestion, true);
    assert.equal(res.modelAssist.isRangeSuggestion, true);
    assert.equal(res.modelAssist.individualOfficialVerification, false);
  }

  const confirmed = decodeStihlCode('161148380', db, { confirmedModel: 'FS 85' });
  assert.equal(confirmed.success, true);
  assert.equal(confirmed.identityStatus, 'USER_CONFIRMED_MODEL');
  assert.equal(confirmed.confirmedModel, 'FS 85');
  assert.equal(confirmed.exactModel, null);
  assert.equal(confirmed.canonicalPartsPath, '/bosmaaiers/fs-85/onderdelen/');
  assert.equal(confirmed.directParts.available, true);
  assert.ok(confirmed.directParts.parts.length > 0);
  assert.ok(confirmed.directParts.parts.every((part) => part.part_detail_url && part.purchase_url));
  assert.ok(confirmed.directParts.parts.some((part) => /amazon\.nl/.test(part.purchase_url) && part.purchase_url.includes('tag=srihldecoder2-21')));
});

test('SERIAL-1 leading zeros in Level B: 038 range suggestion and unconfirmed variant handling', () => {
  for (const serial of ['010003985', '010003990', '010003997']) {
    const res = decodeStihlCode(serial, db);
    assert.equal(res.success, true, `${serial} must not be rejected by leading-zero heuristics`);
    assert.equal(res.identityStatus, 'PROBABLE_MODEL_SERIES');
    assert.equal(res.officialAnchor, null);
    assert.equal(res.probableModelSeries, '038 M');
    assert.equal(res.supportedRange.rangeId, 'stihl_serial_range_0005');
    assert.equal(res.supportedRange.serialStart, '010003984');
    assert.equal(res.supportedRange.serialEnd, '010004000');
    const candidate = res.modelAssist.candidates[0];
    assert.equal(candidate.confirm_name, '038');
    assert.equal(candidate.display_name, '038 M');
    assert.equal(candidate.variant_unconfirmed, true);
    assert.equal(res.estimatedYears, null);
  }

  const confirmed = decodeStihlCode('010003985', db, {
    confirmedModel: '038',
    rangeVariant: '038 M',
    rangeVariantUnconfirmed: true
  });
  assert.equal(confirmed.identityStatus, 'USER_CONFIRMED_MODEL');
  assert.equal(confirmed.confirmedModel, '038');
  assert.equal(confirmed.exactModel, null);
  assert.equal(confirmed.variantUnconfirmed, true);
  assert.equal(confirmed.enteredVariant, '038 M');
  assert.ok(confirmed.variantNotice.includes('niet afzonderlijk bevestigd'));
  assert.equal(confirmed.canonicalPartsPath, '/kettingzagen/038/onderdelen/');
  assert.equal(confirmed.directParts.available, true);
});

test('SERIAL-1 boundaries: just outside a range and between ranges give no Level-B suggestion', () => {
  const before = decodeStihlCode('161130188', db);
  assert.equal(before.identityStatus, 'EXACT_MODEL_IDENTIFIED');
  assert.equal(before.model, 'MS 260');

  const actualRange = findRange('stihl_serial_range_0066');
  assert.equal(actualRange.serial_end, '161130188');
  const nextRange = findRange('stihl_serial_range_0067');
  assert.equal(nextRange.serial_start, '161130195');

  // 161130189 is directly after range 0066 and between ranges 0066 (MS 260) and 0067 (MS 250).
  for (const serial of ['161130189', '161130192']) {
    assert.equal(OfficialSerialRangeResolver.resolve(serial, db), null, `${serial} must not match a supported range`);
    const res = decodeStihlCode(serial, db);
    assert.equal(res.success, true);
    assert.equal(res.supportedRange, null);
    assert.equal(Boolean(res.suggestionOnly), false);
    assert.notEqual(res.serialResolution.level, 'SUPPORTED_SERIAL_RANGE_SUGGESTION');
    assert.equal(res.identityStatus, 'MODEL_NOT_IDENTIFIED');
    assert.equal(res.exactModel, null);
    assert.equal(res.officialAnchor, null);
  }

  assert.equal(OfficialSerialRangeResolver.resolve('010215888', db), null);
  assert.equal(OfficialSerialRangeResolver.resolve('161130194', db), null);
});

test('SERIAL-1 range-only models are suggested honestly without parts or EXACT claims', () => {
  // Observed USG control points are Level-A anchors and keep priority.
  for (const serial of ['010215889', '010216250']) {
    const exact = decodeStihlCode(serial, db);
    assert.equal(exact.identityStatus, 'EXACT_MODEL_IDENTIFIED');
    assert.equal(exact.identitySource, 'OFFICIAL_STIHL_LOOKUP');
    assert.equal(exact.model, 'USG');
    assert.equal(exact.supportedRange, null);
  }
  const usgRange = findRange('stihl_serial_range_0019');
  assert.equal(usgRange.positive_control_points, 29);
  assert.equal(usgRange.positive_control_serials.length, 29, 'Observed USG control serials must be preserved');

  for (const serial of ['010215891', '010216025', '010216249']) {
    assert.equal(OfficialSerialRangeResolver.resolve(serial, db)?.range_id, 'stihl_serial_range_0019');
    const res = decodeStihlCode(serial, db);
    assert.equal(res.success, true);
    assert.equal(res.identityStatus, 'PROBABLE_MODEL_SERIES');
    assert.equal(res.probableModelSeries, 'USG');
    assert.equal(res.exactModel, null);
    assert.equal(res.officialAnchor, null);
    assert.equal(res.serialResolution.level, 'SUPPORTED_SERIAL_RANGE_SUGGESTION');
    assert.equal(res.canonicalPartsPath, null);
    assert.deepEqual(res.modelAssist.candidates, []);
    assert.equal(res.modelAssist.available, false);
    assert.equal(res.modelAssist.rangeOnlyModel, true);
    assert.equal(res.modelAssist.rangeOnlyModelName, 'USG');
    assert.equal(res.supportedRange.canonicalModelLinked, false);
    assert.equal(res.supportedRange.canonicalModelId, 'stihl_range_usg');
    assert.equal(res.estimatedYears, null);
    assert.ok(!/^Exact/i.test(res.confidenceLabel));
  }
});

test('SERIAL-1 conflicts: FS 550-L vs FS 85 and MS 440-VW Magnum Arctic vs MS 440 Magnum are explicitly resolved', () => {
  const fsConflict = rangesDoc.conflicts.find((c) => c.conflict_id === 'SERIAL_CONFLICT_FS550L_FS85');
  const msConflict = rangesDoc.conflicts.find((c) => c.conflict_id === 'SERIAL_CONFLICT_MS440VW_ARCTIC_MS440_MAGNUM');
  assert.ok(fsConflict);
  assert.ok(msConflict);
  assert.equal(fsConflict.status, 'RESOLVED');
  assert.equal(msConflict.status, 'RESOLVED');
  assert.equal(fsConflict.conflicting_positive_serials.length, 10);
  assert.equal(msConflict.conflicting_positive_serials.length, 72);
  assert.ok(fsConflict.retained_subranges.length >= 2);
  assert.ok(msConflict.retained_subranges.length >= 2);
  assert.equal(msConflict.request_label, 'MS 440-VW Magnant Arctic ↔ MS 440 Magnum');
  assert.equal(msConflict.observed_foreign_model_name, 'MS 440-VW Magnum Arctic');

  for (const serial of fsConflict.conflicting_positive_serials) {
    assert.equal(OfficialSerialRangeResolver.resolve(serial, db), null, `Conflict serial ${serial} must be excluded from retained ranges`);
    const res = decodeStihlCode(serial, db);
    assert.equal(res.identityStatus, 'EXACT_MODEL_IDENTIFIED');
    assert.equal(res.model, 'FS 550-L');
    assert.equal(res.identitySource, 'OFFICIAL_STIHL_LOOKUP');
    assert.ok(res.officialAnchor);
    assert.equal(res.officialAnchor.modelName, 'FS 550-L');
    assert.equal(res.supportedRange, null);
    assert.equal(res.probableModelSeries, null);
  }

  for (const serial of msConflict.conflicting_positive_serials) {
    assert.equal(OfficialSerialRangeResolver.resolve(serial, db), null, `Conflict serial ${serial} must be excluded from retained ranges`);
    const res = decodeStihlCode(serial, db);
    assert.equal(res.identityStatus, 'EXACT_MODEL_IDENTIFIED');
    assert.equal(res.model, 'MS 440-VW Magnum Arctic');
    assert.equal(res.identitySource, 'OFFICIAL_STIHL_LOOKUP');
    assert.ok(res.officialAnchor);
    assert.equal(res.officialAnchor.modelName, 'MS 440-VW Magnum Arctic');
    assert.equal(res.supportedRange, null);
    assert.equal(res.probableModelSeries, null);
  }

  const fsRange = findRange('stihl_serial_range_0128');
  assert.ok(fsRange.conflict_flags.includes('FS_550_L_CONFLICT_EXCLUDED'));
  const msRange = findRange('stihl_serial_range_0143');
  assert.ok(msRange.conflict_flags.includes('MS_440_VW_MAGNUM_ARCTIC_CONFLICT_EXCLUDED'));

  const suggestion = decodeStihlCode('161151725', db);
  assert.equal(suggestion.identityStatus, 'PROBABLE_MODEL_SERIES');
  assert.equal(suggestion.probableModelSeries, 'MS 440 Magnum');
  assert.equal(suggestion.supportedRange.rangeId, 'stihl_serial_range_0143');
  const candidate = suggestion.modelAssist.candidates[0];
  assert.equal(candidate.confirm_name, 'MS 440');
  assert.equal(candidate.display_name, 'MS 440 Magnum');
  assert.equal(candidate.variant_unconfirmed, true);

  const confirmed = decodeStihlCode('161151725', db, {
    confirmedModel: 'MS 440',
    rangeVariant: 'MS 440 Magnum',
    rangeVariantUnconfirmed: true
  });
  assert.equal(confirmed.identityStatus, 'USER_CONFIRMED_MODEL');
  assert.equal(confirmed.confirmedModel, 'MS 440');
  assert.equal(confirmed.variantUnconfirmed, true);
  assert.equal(confirmed.canonicalPartsPath, '/kettingzagen/ms-440/onderdelen/');
  assert.equal(confirmed.directParts.available, true);
  assert.equal(resolvePassportEvidenceState(buildPassportViewModel(confirmed, db)), 'VARIANT_UNCONFIRMED');
});

test('SERIAL-1 Machine Passport, Machine Garage and dossier preserve Level-B suggestion separation (NL + DE)', () => {
  const suggestion = decodeStihlCode('161148380', db);
  const passportNl = buildPassportViewModel(suggestion, db);
  assert.equal(passportNl.identityStatus, 'PROBABLE_MODEL_SERIES');
  assert.equal(passportNl.suggestionOnly, true);
  assert.equal(passportNl.individualOfficialVerification, false);
  assert.equal(passportNl.supportedRange.rangeId, 'stihl_serial_range_0128');
  assert.equal(passportNl.identityTitle, 'Onderbouwde serienummerreeks');
  assert.ok(passportNl.identityLabel.includes('Modelsuggestie'));
  assert.ok(passportNl.identityExplanation.includes('Geen exact bouwjaar'));
  assert.deepEqual(passportNl.technicalSpecs, {});
  const passportHtmlNl = renderStihlPassportHtml(suggestion, db);
  assert.ok(passportHtmlNl.includes('data-passport-supported-range="true"'));
  assert.ok(passportHtmlNl.includes('Geen individuele STIHL-verificatie'));

  const passportDe = buildPassportViewModel({ ...suggestion, locale: 'de' }, db);
  assert.equal(passportDe.identityTitle, 'Unterstützte Seriennummernreihe');
  assert.ok(passportDe.identityLabel.includes('Modellvorschlag'));
  assert.ok(passportDe.identityExplanation.includes('Kein exaktes Baujahr'));
  const passportHtmlDe = renderStihlPassportHtml({ ...suggestion, locale: 'de' }, db);
  assert.ok(passportHtmlDe.includes('data-passport-supported-range="true"'));
  assert.ok(passportHtmlDe.includes('Unterstützte Seriennummernreihe'));

  // Dossier creation after confirmation keeps the supported range as suggestion metadata.
  const confirmed = decodeStihlCode('161151725', db, {
    confirmedModel: 'MS 440',
    rangeVariant: 'MS 440 Magnum',
    rangeVariantUnconfirmed: true
  });
  const dossier = createDossierObject({
    model_name: confirmed.model,
    model_slug: confirmed.modelSlug,
    category: confirmed.category,
    variant: confirmed.enteredVariant,
    variant_unconfirmed: true,
    supportedRange: confirmed.supportedRange,
    serial_number: '161151725',
    serial_status: 'SERIAL_UNVERIFIED',
    identity_status: 'USER_CONFIRMED_MODEL',
    identity_source: 'SERIAL_DECODE_ASSIST_CONFIRMED'
  });
  assert.equal(dossier.identity.identity_status, 'USER_CONFIRMED_MODEL');
  assert.equal(dossier.identity.model_slug, 'ms-440');
  assert.equal(dossier.identity.variant_unconfirmed, true);
  assert.equal(dossier.identity.serial_range_suggestion.rangeId, 'stihl_serial_range_0143');
  assert.equal(dossier.identity.serial_range_suggestion.suggestionOnly, true);
  assert.equal(dossier.identity.serial_range_suggestion.individualOfficialVerification, false);

  const garage = buildMachineGarage({ dossiers: [dossier] });
  assert.equal(garage.machines.length, 1);
  assert.equal(garage.machines[0].serial_range_suggestion.rangeId, 'stihl_serial_range_0143');
  assert.equal(garage.machines[0].identity_status, 'USER_CONFIRMED_MODEL');

  // Enriching an existing dossier with a new serial stores the suggestion only.
  const storage = createMemoryStorage();
  const existingDossier = createDossierObject({
    model_name: 'MS 260',
    model_slug: 'ms-260',
    category: 'Kettingzaag',
    identity_status: 'USER_CONFIRMED_MODEL',
    identity_source: 'USER_CONFIRMED'
  });
  saveDossier(existingDossier, storage);
  const msSuggestion = decodeStihlCode('161151725', db);
  const enrich = enrichDossierWithSerial(existingDossier.dossier_id, '161151725', msSuggestion, {}, storage);
  assert.equal(enrich.success, true);
  const stored = loadDossiers(storage)[0];
  assert.equal(stored.identity.identity_status, 'USER_CONFIRMED_MODEL');
  assert.equal(stored.identity.model_slug, 'ms-260', 'Range suggestion must never overwrite the stored model');
  assert.equal(stored.identity.serial_range_suggestion.rangeId, 'stihl_serial_range_0143');
  assert.equal(stored.machine.serial_status, 'SERIAL_UNVERIFIED');
});

test('SERIAL-1 NL/DE parity: German decoder confirms range suggestions and opens parts', () => {
  const htmlDeSuggestion = renderGermanDecoderPage(db, { input: '161148380' });
  assert.ok(htmlDeSuggestion.includes('data-de-decoder-badge="supported-range"'));
  assert.ok(htmlDeSuggestion.includes('data-de-range-suggestion="true"'));
  assert.ok(htmlDeSuggestion.includes('bestaetigen=FS%2085'));
  assert.ok(htmlDeSuggestion.includes('Unterstützte Serie (Modellvorschlag)'));
  assert.ok(htmlDeSuggestion.includes('keine individuelle STIHL-Verifizierung'));
  assert.ok(!htmlDeSuggestion.includes('data-de-decoder-badge="confirmed"'));

  const htmlDeConfirmed = renderGermanDecoderPage(db, { input: '161148380', confirmedModel: 'FS 85' });
  assert.ok(htmlDeConfirmed.includes('data-de-decoder-badge="confirmed"'));
  assert.ok(htmlDeConfirmed.includes('/de/bosmaaiers/fs-85/ersatzteile/'));
  assert.ok(!htmlDeConfirmed.includes('data-de-range-suggestion="true"'));

  const htmlDeVariantSuggestion = renderGermanDecoderPage(db, { input: '161151725' });
  assert.ok(htmlDeVariantSuggestion.includes('bestaetigen=MS%20440'));
  assert.ok(htmlDeVariantSuggestion.includes('ausfuehrung=MS%20440%20Magnum'));
  assert.ok(htmlDeVariantSuggestion.includes('ausfuehrungUnbestaetigt=1'));
  assert.ok(htmlDeVariantSuggestion.includes('data-de-range-variant-unconfirmed="true"'));
  assert.ok(htmlDeVariantSuggestion.includes('Vorgeschlagene Ausführung nicht separat bestätigt'));

  const htmlDeVariantConfirmed = renderGermanDecoderPage(db, {
    input: '161151725',
    confirmedModel: 'MS 440',
    rangeVariant: 'MS 440 Magnum',
    rangeVariantUnconfirmed: true
  });
  assert.ok(htmlDeVariantConfirmed.includes('data-de-variant-unconfirmed="true"'));
  assert.ok(htmlDeVariantConfirmed.includes('nicht separat bestätigt'));
  assert.ok(htmlDeVariantConfirmed.includes('/de/kettingzagen/ms-440/ersatzteile/'));

  const htmlDeRangeOnly = renderGermanDecoderPage(db, { input: '010215891' });
  assert.ok(htmlDeRangeOnly.includes('data-de-range-only-model="true"'));
  assert.ok(htmlDeRangeOnly.includes('USG'));
});

test('SERIAL-1 Database Monitor: separate proof statistics, no double count and JSON/SQLite parity', () => {
  resetDatabaseMonitorCache();
  const stats = collectDatabaseMonitorStats(db, { cache: false });
  const coverage = stats.officialSerialCoverage;
  assert.ok(coverage);
  assert.equal(coverage.individually_verified_serials, 48652);
  assert.equal(coverage.existing_individual_official_anchors, 16878);
  assert.equal(coverage.new_individual_official_anchors, 31774);
  assert.equal(coverage.supported_serial_ranges, 1124);
  assert.equal(coverage.unique_serials_in_supported_ranges, 275171);
  assert.equal(coverage.covered_models, 183);
  assert.equal(coverage.covered_canonical_models, 111);
  assert.equal(coverage.covered_variants, 100);
  assert.equal(coverage.range_only_models, 10);
  assert.equal(coverage.conflicts_total, 2);
  assert.equal(coverage.resolved_conflicts, 2);
  assert.equal(coverage.remaining_conflicts, 0);
  assert.equal(coverage.new_recognition_capability_vs_production_baseline, 196001);
  assert.equal(coverage.anchors_and_ranges_overlap_not_double_counted, coverage.anchors_inside_supported_ranges);
  assert.equal(
    coverage.unique_serials_identifiable_via_anchors_or_ranges,
    coverage.unique_serials_in_supported_ranges + coverage.anchors_outside_supported_ranges,
    'Unique union must not count anchors inside ranges twice'
  );
  assert.equal(coverage.json_sqlite_parity.parity, true);
  assert.equal(coverage.json_sqlite_parity.sqlite_anchors, 48652);
  assert.equal(coverage.json_sqlite_parity.sqlite_ranges, 1124);
  assert.equal(coverage.json_sqlite_parity.sqlite_range_serials, 275171);

  const html = renderDatabaseMonitorHtml(stats, 'https://www.stihldecoder.nl');
  assert.ok(html.includes('data-database-coverage="official-serial-evidence"'));
  for (const key of ['individually-verified', 'new-individual-anchors', 'supported-ranges', 'unique-range-serials', 'covered-models', 'resolved-conflicts', 'remaining-conflicts', 'new-recognition', 'json-sqlite-parity']) {
    assert.ok(html.includes(`data-official-serial-metric="${key}"`), `Monitor must show metric ${key}`);
  }
  assert.ok(html.includes('JSON/SQLite-pariteit'));
});
