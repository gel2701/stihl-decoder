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
    model_slug: 'bg-56',
    model_name: 'BG 56',
    category: 'Bladblazer',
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

console.log('\n🎉 ALL PASSPORT & MODEL DATA INTEGRITY CHECKS PASSED!');
