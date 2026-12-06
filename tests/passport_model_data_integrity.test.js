import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { decodeStihlCode } from '../src/decoder.js';
import { resolveMachineClassification } from '../src/driveClassification.js';
import { resolveTechnicalFields, RESOLUTION_TIERS } from '../src/TechnicalFieldResolver.js';
import {
  buildPassportViewModel,
  buildPassportExportModel,
  renderStihlPassportHtml
} from '../src/components/StihlPassportGenerator.js';
import { renderPublicPassportHtml } from '../src/components/PublicPassportTemplate.js';
import { createDossierObject, IDENTITY_STATUSES, IDENTITY_SOURCES } from '../src/components/MachineDossierManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
database.public_evidence = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'public_evidence_facts.json'), 'utf8'));

console.log('🧪 Running Machine Passport & Model Data Integrity Hotfix Suite...');

// 1. Mandatory regression case: 161441572 -> STIHL MS 260 C-B
{
  const res = decodeStihlCode('161441572', database);
  assert.equal(res.success, true);
  assert.equal(res.model, 'MS 260 C-B');
  assert.equal(res.category, 'Kettingzaag');
  assert.equal(res.seriesCode, '1121');
  assert.equal(res.driveClassification.drive_type, 'PETROL_2STROKE');
  assert.equal(res.driveClassification.display_label, 'Benzine (2-takt)');
  assert.equal(res.technicalSpecs.displacement_cc, 50.2);
  assert.equal(res.technicalSpecs.power_kw, 2.6);
  assert.equal(res.technicalSpecs.bore_mm, 44.7);
  assert.equal(res.technicalSpecs.stroke_mm, 32);
  assert.equal(res.technicalSpecs.weight_kg, 4.9);
  assert.equal(res.evidenceStatuses.serialVerification.code, 'SERIAL_OFFICIALLY_VERIFIED');
  assert.equal(res.evidenceStatuses.serialVerification.verified, true);
  assert.equal(res.evidenceStatuses.technicalData.tier, RESOLUTION_TIERS.EXACT_VARIANT_VERIFIED);

  const vm = buildPassportViewModel(res, database);
  assert.equal(vm.driveClassification.display_label, 'Benzine (2-takt)');
  assert.equal(vm.seriesCode, '1121');
  assert.equal(vm.technicalSpecs.displacement_cc, 50.2);
  assert.equal(vm.technicalSpecs.power_kw, 2.6);
  assert.equal(vm.hasTechnicalSpecs, true);
  assert.equal(vm.stopHelingAction.url, 'https://www.stopheling.nl/');
  assert.equal(vm.stopHelingAction.cleanSerial, '161441572');
  assert.equal(vm.stopHelingAction.buttonLabel, 'Controleer nu via StopHeling');

  const html = renderStihlPassportHtml(res, database);
  assert.ok(html.includes('MS 260 C-B'));
  assert.ok(html.includes('Benzine (2-takt)'));
  assert.ok(html.includes('50.2 cc'));
  assert.ok(html.includes('2.6 kW'));
  assert.ok(html.includes('Serie 1121'));
  assert.ok(html.includes('https://www.stopheling.nl/'));
  assert.ok(html.includes('Controleer nu via StopHeling'));
  assert.ok(!html.includes('Niet vastgesteld') || !/Aandrijvingstype[\s\S]{0,120}Niet vastgesteld/.test(html));

  const exp = buildPassportExportModel(res, { database, showSerial: false });
  assert.equal(exp.driveLabel, 'Benzine (2-takt)');
  assert.equal(exp.seriesCode, '1121');
  assert.equal(exp.stopHelingUrl, 'https://www.stopheling.nl/');
  assert.ok(exp.specLines.some((r) => r.includes('50.2 cc')));
  assert.ok(exp.specLines.some((r) => r.includes('2.6 kW')));
  console.log('  ✅ 1. Mandatory 161441572 / MS 260 C-B regression passed');
}

// 2. Mijn Machines dossier without pre-populated technicalSpecs / driveClassification hydrates cleanly
{
  const dossier = createDossierObject({
    model_slug: 'ms-260',
    model_name: 'MS 260',
    variant: 'MS 260 C-B',
    category: 'Kettingzaag',
    series_code: null,
    serial_number: '161441572',
    serial_status: 'SERIAL_OFFICIALLY_VERIFIED',
    identity_status: IDENTITY_STATUSES.EXACT_MODEL_IDENTIFIED,
    identity_source: 'OFFICIAL_STIHL_LOOKUP'
  });
  const vm = buildPassportViewModel(dossier, database);
  assert.equal(vm.driveClassification.display_label, 'Benzine (2-takt)');
  assert.equal(vm.technicalSpecs.displacement_cc, 50.2);
  assert.equal(vm.technicalSpecs.power_kw, 2.6);
  assert.equal(vm.seriesCode, '1121');
  assert.equal(vm.hasTechnicalSpecs, true);

  const exp = buildPassportExportModel(dossier, { showSerial: false });
  assert.equal(exp.driveLabel, 'Benzine (2-takt)');
  assert.ok(exp.specLines.some((r) => r.includes('50.2 cc')));

  const publicHtml = renderPublicPassportHtml({
    share_id: 'test-ms260cb',
    model_slug: 'ms-260',
    model_name: 'MS 260',
    variant: 'MS 260 C-B',
    serial_masked: '161••••••',
    serial_status: 'SERIAL_OFFICIALLY_VERIFIED'
  }, database);
  assert.ok(publicHtml.includes('50,2 cm³'));
  assert.ok(publicHtml.includes('2,6 kW'));
  assert.ok(publicHtml.includes('Benzine (2-takt)'));
  assert.ok(publicHtml.includes('Typeserie') && publicHtml.includes('1121'));
  assert.ok(publicHtml.includes('https://www.stopheling.nl/'));
  console.log('  ✅ 2. Mijn Machines dossier & shared /paspoort/ parity passed');
}

// 3. Structural evidence separation & honest fallback when specs absent
{
  const unverifiedSerialModel = decodeStihlCode('MS 260 C-B', database);
  assert.equal(unverifiedSerialModel.technicalSpecs.displacement_cc, 50.2, 'Model specs must not require verified serial');
  assert.equal(unverifiedSerialModel.evidenceStatuses.serialVerification.verified, false, 'Model docs must not mark serial verified');

  const noSpecDossier = createDossierObject({
    model_slug: 'hs-202',
    model_name: 'HS 202',
    category: 'Heggenschaar',
    identity_status: IDENTITY_STATUSES.USER_CONFIRMED_MODEL,
    identity_source: IDENTITY_SOURCES.MODEL_PAGE_SELECTION
  });
  const noSpecVm = buildPassportViewModel({ ...noSpecDossier, modelIdentityStatus: 'EXACT_MODEL_IDENTIFIED' }, database);
  assert.equal(noSpecVm.hasTechnicalSpecs, false);
  assert.equal(noSpecVm.driveClassification.display_label, 'Benzine (2-takt)');
  assert.ok(!noSpecVm.identityExplanation.includes('afkomstig uit officiële documentatie'), 'Cannot claim specs are attached when empty');
  console.log('  ✅ 3. Evidence separation & honest fallback passed');
}

// 4. Full 507-model drive classification audit & technology variants (petrol, 4-MIX, M-Tronic, injection, battery, mains electric, 009..088)
{
  const unknownModels = database.models.filter((m) => {
    const dc = resolveMachineClassification({
      identityStatus: 'EXACT_MODEL_IDENTIFIED',
      exactModel: m,
      modelKey: m.model_name,
      category: m.category
    });
    return !dc || dc.drive_type === 'UNKNOWN' || dc.display_label === 'Niet vastgesteld';
  });
  assert.equal(unknownModels.length, 0, `All 507 catalog models must have resolved drive type, found unknown: ${unknownModels.map(m => m.model_name).join(', ')}`);

  assert.equal(resolveMachineClassification({ identityStatus: 'EXACT_MODEL_IDENTIFIED', modelKey: '026' }).drive_type, 'PETROL_2STROKE');
  assert.equal(resolveMachineClassification({ identityStatus: 'EXACT_MODEL_IDENTIFIED', modelKey: '044' }).drive_type, 'PETROL_2STROKE');
  assert.equal(resolveMachineClassification({ identityStatus: 'EXACT_MODEL_IDENTIFIED', modelKey: 'FS 100' }).drive_type, 'PETROL_4MIX');
  assert.equal(resolveMachineClassification({ identityStatus: 'EXACT_MODEL_IDENTIFIED', modelKey: 'MS 500i' }).engine_technology, 'INJECTION');
  assert.equal(resolveMachineClassification({ identityStatus: 'EXACT_MODEL_IDENTIFIED', modelKey: 'MS 261 C-M' }).engine_technology, 'M_TRONIC');
  assert.equal(resolveMachineClassification({ identityStatus: 'EXACT_MODEL_IDENTIFIED', modelKey: 'SHA 56' }).drive_type, 'BATTERY_ELECTRIC');
  assert.equal(resolveMachineClassification({ identityStatus: 'EXACT_MODEL_IDENTIFIED', modelKey: 'BGE 71' }).drive_type, 'CORDED_ELECTRIC');
  assert.equal(resolveMachineClassification({ identityStatus: 'EXACT_MODEL_IDENTIFIED', modelKey: 'BG-KM' }).drive_type, 'UNKNOWN');
  assert.equal(resolveMachineClassification({ identityStatus: 'EXACT_MODEL_IDENTIFIED', modelKey: 'AP 300 S' }).drive_type, 'UNKNOWN');

  // 046 genuine stroke conflict stays blocked
  const dec046 = decodeStihlCode('046', database);
  assert.equal(dec046.technicalSpecs.stroke_mm, undefined);
  assert.equal(dec046.publicEvidenceFields.stroke_mm.evidence_status, 'OFFICIAL_CONFLICTED');
  console.log('  ✅ 4. Full 507-model drive classification audit & variant technology checks passed');
}

// 5. MS 260 Dual-Revision Ambiguity, Evidence Classification (MY STIHL vs Derived vs Docs), Misattribution Fixes & Newly Enriched Models
{
  database.verified_specifications = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'verified_technical_specifications_registry.json'), 'utf8'));

  // 5a. Generic ambiguous MS 260 keeps BOTH 48.7 cc / 2.4 kW and 50.2 cc / 2.6 kW without picking one arbitrarily
  const genericMs260 = decodeStihlCode('MS 260', database);
  assert.equal(genericMs260.technicalSpecs.displacement_cc, undefined, 'Ambiguous MS 260 must NOT arbitrarily assert single displacement');
  assert.equal(genericMs260.technicalSpecs.power_kw, undefined, 'Ambiguous MS 260 must NOT arbitrarily assert single power');
  assert.equal(genericMs260.technicalSpecs.stroke_mm, 32, 'Shared stroke_mm=32 still resolves');
  assert.equal(genericMs260.publicEvidenceFields.displacement_cc.evidence_status, 'OFFICIAL_CONFLICTED');
  assert.equal(genericMs260.publicEvidenceFields.power_kw.evidence_status, 'OFFICIAL_CONFLICTED');
  assert.ok(genericMs260.revisionAmbiguity);
  assert.equal(genericMs260.revisionAmbiguity.options.length, 2);
  const optLabels = genericMs260.revisionAmbiguity.options.map((o) => o.label).join(' | ');
  assert.ok(optLabels.includes('48,7 cm³') && optLabels.includes('2,4 kW'));
  assert.ok(optLabels.includes('50,2 cm³') && optLabels.includes('2,6 kW'));

  // 5b. 161441572 (MS 260 C-B, MY STIHL 2026-11-30) cleanly distinguishes imported MY STIHL vs derived factory location vs model documentation
  const res161 = decodeStihlCode('161441572', database);
  assert.equal(res161.technicalSpecs.displacement_cc, 50.2);
  assert.equal(res161.technicalSpecs.power_kw, 2.6);
  assert.equal(res161.evidenceStatuses.serialVerification.evidenceCategory, 'IMPORTED_MY_STIHL');
  assert.equal(res161.evidenceStatuses.serialVerification.verificationDate, '2026-11-30');
  assert.ok(res161.evidenceStatuses.serialVerification.label.includes('Geïmporteerd MY STIHL-bewijs'));
  assert.ok(res161.evidenceStatuses.serialVerification.label.includes('2026-11-30'));
  assert.equal(res161.evidenceStatuses.factoryLocation.verified, false, 'Digit-derived factory location must NEVER be marked officially verified');
  assert.equal(res161.evidenceStatuses.factoryLocation.code, 'DERIVED_FROM_FACTORY_DIGIT');
  assert.equal(res161.evidenceStatuses.factoryLocation.evidenceCategory, 'DERIVED_INFORMATION');
  assert.ok(res161.evidenceStatuses.factoryLocation.label.includes('afgeleid van fabriekscode'));

  // 5c. Fixed legacy misattributions (MS 400 C-M is 66.8 cc not 40 cc; FS 460 C-EM is 45.6 cc not 76.5 cc)
  const ms400 = decodeStihlCode('MS 400 C-M', database);
  assert.equal(ms400.technicalSpecs.displacement_cc, 66.8);
  const fs460 = decodeStihlCode('FS 460 C-EM', database);
  assert.equal(fs460.technicalSpecs.displacement_cc, 45.6);
  assert.equal(fs460.technicalSpecs.power_kw, 2.2);

  // 5d. Newly recovered GSC-priority & battery/electric models
  const bg86 = decodeStihlCode('BG 86', database);
  assert.equal(bg86.technicalSpecs.displacement_cc, 27.2);
  assert.equal(bg86.technicalSpecs.power_kw, 0.8);
  const ms880 = decodeStihlCode('MS 880', database);
  assert.equal(ms880.technicalSpecs.displacement_cc, 121.6);
  assert.equal(ms880.technicalSpecs.power_kw, 6.4);
  const bge71 = decodeStihlCode('BGE 71', database);
  assert.equal(bge71.technicalSpecs.weight_kg, 3.8);
  const fsa45 = decodeStihlCode('FSA 45', database);
  assert.equal(fsa45.technicalSpecs.voltage_v, 18);
  console.log('  ✅ 5. Dual-revision MS 260, 5-way evidence integrity, misattribution fixes & recovered specs passed');
}

console.log('\n🎉 ALL PASSPORT & MODEL DATA INTEGRITY CHECKS PASSED!');
