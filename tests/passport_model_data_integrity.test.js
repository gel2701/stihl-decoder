import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { decodeStihlCode } from '../src/decoder.js';
import { resolveMachineClassification } from '../src/driveClassification.js';
import { resolveTechnicalFields, RESOLUTION_TIERS } from '../src/TechnicalFieldResolver.js';
import { decodeStihlVariant, buildModelVariantIntelligence } from '../src/VariantIntelligence.js';
import { buildRepairToPartsLinks } from '../src/RepairToPartsIntelligence.js';
import { renderModelPageHtml } from '../src/components/ModelPageTemplate.js';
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

  // 5c. Fixed legacy misattributions (MS 400 C-M suppresses 40 cc FS 400 bleed & keeps both 66.8 cc Gen 1 / 62.6 cc Gen 2; FS 460 C-EM is 45.6 cc not 76.5 cc)
  const ms400 = decodeStihlCode('MS 400 C-M', database);
  assert.equal(ms400.technicalSpecs.displacement_cc, undefined, 'Ambiguous MS 400 C-M must preserve both Gen 1 (66.8 cc) & Gen 2 (62.6 cc) revisions');
  assert.ok(ms400.revisionAmbiguity && ms400.revisionAmbiguity.options.length === 2);
  const ms400Labels = ms400.revisionAmbiguity.options.map((o) => o.label).join(' | ');
  assert.ok(ms400Labels.includes('66,8 cm³') && ms400Labels.includes('62,6 cm³'));
  const fs460 = decodeStihlCode('FS 460 C-EM', database);
  assert.equal(fs460.technicalSpecs.displacement_cc, 45.6);
  assert.equal(fs460.technicalSpecs.power_kw, 2.2);

  // Guard against multi-model PDF column bleed on popular chainsaws
  assert.equal(decodeStihlCode('MS 180', database).technicalSpecs.displacement_cc, 31.8);
  assert.equal(decodeStihlCode('MS 230', database).technicalSpecs.displacement_cc, 40.2);
  assert.equal(decodeStihlCode('MS 250', database).technicalSpecs.displacement_cc, 45.4);

  // 5d. Newly recovered GSC-priority & battery/electric models
  const bg86 = decodeStihlCode('BG 86', database);
  assert.equal(bg86.technicalSpecs.displacement_cc, 27.2);
  assert.equal(bg86.technicalSpecs.power_kw, 0.8);
  const ms880 = decodeStihlCode('MS 880', database);
  assert.equal(ms880.technicalSpecs.displacement_cc, 121.6);
  assert.equal(ms880.technicalSpecs.power_kw, 6.4);
  const bge71 = decodeStihlCode('BGE 71', database);
  assert.equal(bge71.technicalSpecs.weight_kg, 3);
  const fsa45 = decodeStihlCode('FSA 45', database);
  assert.equal(fsa45.technicalSpecs.voltage_v, 18);
  console.log('  ✅ 5. Dual-revision MS 260, 5-way evidence integrity, misattribution fixes & recovered specs passed');
}

// 6. Wave 2 Enrichment, Tier 3 Hardening, Multi-Revisions & Cross-Model Physics Checks
{
  // 6a. Wave 2 priority models: MSA 120, HSE 81, MS 500i, 051, 011, FS 200/250, HT 100, TS 510
  const msa120 = decodeStihlCode('MSA 120', database);
  assert.equal(msa120.technicalSpecs.battery_system, 'AK');
  assert.equal(msa120.technicalSpecs.voltage_v, 36);
  assert.equal(msa120.technicalSpecs.weight_kg, 2.3);
  assert.equal(msa120.technicalSpecs.oil_tank_ml, 110);

  const hse81 = decodeStihlCode('HSE 81', database);
  assert.equal(hse81.technicalSpecs.voltage_v, 230);
  assert.equal(hse81.technicalSpecs.power_kw, 0.65);

  const ms500i = decodeStihlCode('MS 500i', database);
  assert.equal(ms500i.technicalSpecs.displacement_cc, 79.2);
  assert.equal(ms500i.technicalSpecs.power_kw, 5);

  const dec051 = decodeStihlCode('051', database);
  assert.equal(dec051.technicalSpecs.displacement_cc, 89);
  assert.equal(dec051.technicalSpecs.bore_mm, 52);
  assert.equal(dec051.technicalSpecs.stroke_mm, 42);

  const dec011 = decodeStihlCode('011', database);
  assert.equal(dec011.technicalSpecs.displacement_cc, 41);
  assert.equal(dec011.technicalSpecs.bore_mm, 38);
  assert.equal(dec011.technicalSpecs.stroke_mm, 36);

  const decHt100 = decodeStihlCode('HT 100', database);
  assert.equal(decHt100.technicalSpecs.power_kw, 1.05);
  assert.equal(decHt100.technicalSpecs.power_hp, 1.4, 'HT 100 must use verified 1.4 hp matching 1.05 kW, never mismatched 1.9 hp column bleed');

  const decFs200 = decodeStihlCode('FS 200', database);
  assert.equal(decFs200.technicalSpecs.displacement_cc, 36.3);
  const decFs250 = decodeStihlCode('FS 250', database);
  assert.equal(decFs250.technicalSpecs.displacement_cc, 40.2);

  const decTs510 = decodeStihlCode('TS 510', database);
  assert.equal(decTs510.technicalSpecs.displacement_cc, 89.2);
  assert.equal(decTs510.technicalSpecs.bore_mm, 52);
  assert.equal(decTs510.technicalSpecs.stroke_mm, 42);

  // 6b. Multi-revision historical chainsaw preservation (e.g. 038: 61 cc vs 72.2 cc Magnum)
  const dec038 = decodeStihlCode('038', database);
  assert.ok(dec038.revisionAmbiguity);
  assert.ok(dec038.revisionAmbiguity.options.length >= 2);
  assert.equal(dec038.technicalSpecs.displacement_cc, undefined, 'Ambiguous 038 revisions must not pick one displacement arbitrarily');

  // 6c. Tier 3 hardening: generic model provenance NEVER grants per-field proof, and fv disagreement fails closed
  const fakeDb = {
    models: [
      {
        model_name: 'TEST-MOD',
        slug: 'test-mod',
        category: 'Kettingzaag',
        fuel_type: 'PETROL',
        provenance: { verification_status: 'PRIMARY_SOURCE_LINKED', source_title: 'Generic catalog' },
        displacement_cc: 55.5,
        power_kw: 3.0,
        field_verification: {
          power_kw: { value: 2.5, verified: true, source: 'Conflict Doc' }
        }
      }
    ],
    public_evidence: {
      facts: [
        { model_slug: 'test-mod', field_name: 'series_code', field_value: '9999', evidence_status: 'OFFICIAL_VERIFIED', source_title: 'Test series', source_document_id: 'DOC-1', source_locator: 'p1' }
      ]
    },
    verified_specifications: { models: {} }
  };
  const hardened = resolveTechnicalFields(
    { variant: 'TEST-MOD', baseModel: 'TEST-MOD', model_slug: 'test-mod', category: 'Kettingzaag', exactModelObj: fakeDb.models[0], modelObj: fakeDb.models[0] },
    fakeDb
  );
  assert.equal(hardened.technicalSpecs.displacement_cc, undefined, 'Removed allowDbBase must block unverified catalog fields without field_verification');
  assert.equal(hardened.technicalSpecs.power_kw, undefined, 'Disagreement between DB value and field_verification must fail closed');
  assert.equal(hardened.fieldProvenance.power_kw.status, 'OFFICIAL_CONFLICTED');

  // 6d. Coverage threshold & global bore/stroke geometry integrity check across all 507 catalog models
  let coveredCount = 0;
  const geomAnomalies = [];
  for (const m of database.models) {
    const r = resolveTechnicalFields(
      { variant: m.model_name, baseModel: m.model_name, model_slug: m.slug, category: m.category, exactModelObj: m, modelObj: m },
      database
    );
    const sp = r.technicalSpecs || {};
    if (Object.keys(sp).length > 0) coveredCount++;
    if (sp.displacement_cc && sp.bore_mm && sp.stroke_mm) {
      const calc = (Math.PI / 4) * sp.bore_mm * sp.bore_mm * sp.stroke_mm / 1000;
      if (Math.abs(calc - sp.displacement_cc) > Math.max(2.0, sp.displacement_cc * 0.05)) {
        geomAnomalies.push({ slug: m.slug, d: sp.displacement_cc, b: sp.bore_mm, s: sp.stroke_mm, calc: Number(calc.toFixed(1)) });
      }
    }
  }
  assert.ok(coveredCount >= 425, `Expected >= 425 verified models with technicalSpecs, got ${coveredCount}`);
  assert.equal(geomAnomalies.length, 0, `Expected 0 geometry anomalies across 507 models, found: ${JSON.stringify(geomAnomalies)}`);
  console.log(`  ✅ 6. Wave 2/3 recovery (${coveredCount}/507 verified models), Tier 3 hardening & 0-anomaly physics audit passed`);
}

// 7. Wave 3 Source Classification Integrity, Completeness Summary & Attachment Semantics
{
  const regJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'verified_technical_specifications_registry.json'), 'utf8'));
  const backlogJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'verified_specs_backlog.json'), 'utf8'));
  const summary = regJson.completeness_summary || {};
  const evidencedTotal = (summary.by_status?.COMPLETE_CORE_SPECS || 0) + (summary.by_status?.PARTIAL_CORE_SPECS || 0);
  assert.ok(summary.by_status?.COMPLETE_CORE_SPECS >= 400, `Expected >= 400 COMPLETE_CORE_SPECS models, got ${summary.by_status?.COMPLETE_CORE_SPECS}`);
  assert.ok(evidencedTotal >= 450, `Expected >= 450 evidenced completeness models, got ${evidencedTotal}`);
  assert.ok(summary.by_status?.NOT_APPLICABLE >= 14, `Expected >= 14 NOT_APPLICABLE attachment/kit records, got ${summary.by_status?.NOT_APPLICABLE}`);
  for (const naSlug of ['hs-202', 'hs-246', 'hl-135', 'ms-281']) {
    assert.ok((backlogJson.not_applicable_models || []).some(m => m.slug === naSlug && m.completeness_status === 'NOT_APPLICABLE'), `Missing NOT_APPLICABLE record for ${naSlug}`);
  }

  // 7a. Pure AcresInternet historical archive models (031, 045, 075) must NEVER pose as official STIHL direct sources;
  // mixed models like 051 preserve per-field INDEPENDENT_HISTORICAL_ARCHIVE provenance on AcresInternet specs while adding official RA carburetor proof.
  for (const historicCode of ['031', '075']) {
    const dec = decodeStihlCode(historicCode, database);
    assert.equal(dec.evidenceStatuses.technicalData.tier, RESOLUTION_TIERS.SECONDARY_ARCHIVE_SUPPORTED);
    assert.ok(dec.evidenceStatuses.technicalData.label.includes('onafhankelijk historisch archief'));
    const tech = resolveTechnicalFields({
      variant: historicCode, baseModel: historicCode, model_slug: historicCode, category: 'Kettingzaag',
      exactModelObj: database.models.find(m => m.slug === historicCode),
      modelObj: database.models.find(m => m.slug === historicCode)
    }, database);
    assert.equal(tech.publicSourceSummary.source_classification, 'INDEPENDENT_HISTORICAL_ARCHIVE');
    assert.equal(tech.publicSourceSummary.has_direct_official_document, false);
    const vm = buildPassportViewModel(dec, database);
    assert.equal(vm.evidenceStatuses.technicalData.tier, RESOLUTION_TIERS.SECONDARY_ARCHIVE_SUPPORTED);
    assert.ok(vm.identityExplanation.includes('onafhankelijk historisch archief'));
  }
  const tech051 = resolveTechnicalFields({
    variant: '051', baseModel: '051', model_slug: '051', category: 'Kettingzaag',
    exactModelObj: database.models.find(m => m.slug === '051'),
    modelObj: database.models.find(m => m.slug === '051')
  }, database);
  assert.equal(tech051.fieldProvenance.displacement_cc.sourceClassification, 'INDEPENDENT_HISTORICAL_ARCHIVE');
  assert.equal(tech051.fieldProvenance.carburetor_type.sourceClassification, 'OFFICIAL_MANUFACTURER_DIRECT');

  // 7b. Genuine STIHL manuals hosted on third-party archives (MS 380, FS 311, HLE 71) must classify as OFFICIAL_THIRD_PARTY_HOSTED
  for (const [query, expDisp, expKw] of [['MS 380', 72.2, 3.9], ['FS 311', 36.3, 1.4], ['HLE 71', null, 0.6]]) {
    const dec = decodeStihlCode(query, database);
    assert.equal(dec.evidenceStatuses.technicalData.tier, RESOLUTION_TIERS.OFFICIAL_THIRD_PARTY_HOSTED, `${query} must be OFFICIAL_THIRD_PARTY_HOSTED`);
    if (expDisp != null) assert.equal(dec.technicalSpecs.displacement_cc, expDisp);
    if (expKw != null) assert.equal(dec.technicalSpecs.power_kw, expKw);
    const vm = buildPassportViewModel(dec, database);
    assert.equal(vm.evidenceStatuses.technicalData.tier, RESOLUTION_TIERS.OFFICIAL_THIRD_PARTY_HOSTED);
    assert.ok(vm.identityExplanation.includes('extern documentarchief'));
  }

  // 7c. Dealer / Secondary sources (FC 70, E 10, SG 21) classify honestly as SECONDARY_ARCHIVE_SUPPORTED (not direct official STIHL)
  for (const code of ['fc-70', 'e-10', 'sg-21']) {
    const m = database.models.find(x => x.slug === code);
    const dec = decodeStihlCode(m.model_name, database);
    assert.equal(dec.evidenceStatuses.technicalData.tier, RESOLUTION_TIERS.SECONDARY_ARCHIVE_SUPPORTED);
    const vm = buildPassportViewModel(dec, database);
    assert.equal(vm.evidenceStatuses.technicalData.tier, RESOLUTION_TIERS.SECONDARY_ARCHIVE_SUPPORTED);
    assert.ok(vm.identityExplanation.includes('onafhankelijk historisch archief of secundaire bron'));
  }

  // 7d. Non-motorized attachment (HS 202) preserves NOT_APPLICABLE status with no fabricated engine specs
  const hs202 = decodeStihlCode('HS 202', database);
  assert.equal(hs202.technicalSpecs.displacement_cc, undefined);
  assert.equal(hs202.technicalSpecs.power_kw, undefined);
  const vmHs202 = buildPassportViewModel(hs202, database);
  assert.equal(vmHs202.hasTechnicalSpecs, false);
  console.log(`  ✅ 7. Wave 3/4 source classification integrity & completeness summary (${summary.by_status?.COMPLETE_CORE_SPECS} complete, ${evidencedTotal} evidenced, ${summary.by_status?.NOT_APPLICABLE} attachments) passed`);
}

// 8. Wave 4 Variant Intelligence & Repair Intelligence
{
  const ms260cb = decodeStihlVariant('MS 260 C-B', { model_name: 'MS 260', category: 'Kettingzaag' });
  assert.ok(ms260cb.features.some(f => f.code === 'C') && ms260cb.features.some(f => f.code === 'B'));
  assert.equal(ms260cb.alters_specs_or_weight, true);

  const ms260vw = decodeStihlVariant('MS 260-VW', { model_name: 'MS 260', category: 'Kettingzaag' });
  assert.ok(ms260vw.features.some(f => f.code.startsWith('VW')));

  const v009eq = decodeStihlVariant('009 EQ', { model_name: '009', category: 'Kettingzaag' });
  assert.ok(v009eq.features.some(f => f.code === 'E (Elektronische ontsteking)'), 'Classic 009 E must decode E as Electronic Ignition, not ErgoStart');

  const hs81r = decodeStihlVariant('HS 81 R', { model_name: 'HS 81', category: 'Heggenschaar' });
  const hs81t = decodeStihlVariant('HS 81 T', { model_name: 'HS 81', category: 'Heggenschaar' });
  const fs94rx = decodeStihlVariant('FS 94 RX', { model_name: 'FS 94', category: 'Bosmaaier / Trimmer' });
  assert.ok(hs81r.features.some(f => f.code.includes('R (Snoei')));
  assert.ok(hs81t.features.some(f => f.code.includes('T (Trim')));
  assert.ok(fs94rx.features.some(f => f.code === 'RX'));

  const variantsJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'parts_model_variants.json'), 'utf8'));
  assert.equal(variantsJson.variants.length, 1848);
  const ms260VarIntel = buildModelVariantIntelligence(database.models.find(m => m.slug === 'ms-260'), variantsJson.variants);
  const hs81VarIntel = buildModelVariantIntelligence(database.models.find(m => m.slug === 'hs-81'), variantsJson.variants);
  const v009VarIntel = buildModelVariantIntelligence(database.models.find(m => m.slug === '009'), variantsJson.variants);
  assert.ok(ms260VarIntel.documented_count >= 2);
  assert.equal(hs81VarIntel.documented_count, 5);
  assert.equal(v009VarIntel.documented_count, 5);

  const ms230 = decodeStihlCode('MS 230', database);
  assert.equal(ms230.technicalSpecs.displacement_cc, 40.2);
  assert.equal(ms230.technicalSpecs.ignition_air_gap_mm, '0.2 – 0.4 mm');
  assert.equal(ms230.technicalSpecs.starter_rope_spec, 'Ø 3.0 mm');
  assert.equal(ms230.technicalSpecs.torque_flywheel_nm, 38);
  assert.equal(ms230.technicalSpecs.torque_clutch_nm, 50);
  assert.equal(ms230.technicalSpecs.torque_cylinder_nm, 11.5);
  assert.ok(String(ms230.technicalSpecs.oil_pump_feed_rate || '').includes('7 cm³/min'));
  assert.ok(ms230.variantIntelligence && ms230.variantIntelligence.variant_name === 'MS 230');

  const ms260Model = database.models.find(m => m.slug === 'ms-260');
  const ms260Html = renderModelPageHtml(ms260Model, database);
  assert.ok(ms260Html.includes('data-repair-intelligence="wave4"'));
  assert.ok(ms260Html.includes('data-variant-intelligence="wave4"'));
  assert.ok(ms260Html.includes('Aandraaimoment vliegwielmoer'));

  console.log('  ✅ 8. Wave 4 Variant Intelligence & Repair Intelligence checks passed');
}

// 9. Wave 5 Variant Suffix Hotfix, Model Recovery, Repair-to-Parts & Target Completeness
{
  const twoMixCases = [
    ['FS 38 2-MIX', { model_name: 'FS 38', category: 'Bosmaaier / Trimmer' }],
    ['FS 55 2-MIX', { model_name: 'FS 55', category: 'Bosmaaier / Trimmer' }],
    ['FS 120 2-MIX', { model_name: 'FS 120', category: 'Bosmaaier / Trimmer' }],
    ['FS 230 2-MIX', { model_name: 'FS 230', category: 'Bosmaaier / Trimmer' }],
    ['HS 45 2-MIX', { model_name: 'HS 45', category: 'Heggenschaar' }],
    ['FR 230 2-MIX', { model_name: 'FR 230', category: 'Bosmaaier / Trimmer' }]
  ];
  for (const [vName, base] of twoMixCases) {
    const decVar = decodeStihlVariant(vName, base);
    assert.ok(decVar.features.some(f => f.code === '2-MIX'), `${vName} must decode 2-MIX`);
    assert.ok(!decVar.features.some(f => f.code === 'M' || /M-Tronic/i.test(f.label)), `${vName} must NEVER receive M-Tronic from "2-MIX"`);
  }

  const ms261cm = decodeStihlVariant('MS 261 C-M', { model_name: 'MS 261', category: 'Kettingzaag' });
  assert.ok(ms261cm.features.some(f => /M-Tronic/i.test(f.label)), 'MS 261 C-M must decode M-Tronic');

  const ms500iVar = decodeStihlVariant('MS 500i', { model_name: 'MS 500i', category: 'Kettingzaag' });
  assert.ok(ms500iVar.features.some(f => /Injection/i.test(f.label)), 'MS 500i must decode STIHL Injection');

  const fr460Var = decodeStihlVariant('FR 460 TC-EFM', { model_name: 'FR 460', category: 'Bosmaaier / Trimmer' });
  const fr460Labels = fr460Var.features.map(f => `${f.code} ${f.label}`).join(' | ');
  assert.ok(/ErgoStart/i.test(fr460Labels) && /Elektrostart/i.test(fr460Labels) && /M-Tronic/i.test(fr460Labels), `FR 460 TC-EFM must decode EFM separately: ${fr460Labels}`);

  for (const [vName, base] of [
    ['009 E', { model_name: '009', category: 'Kettingzaag' }],
    ['MB 455 E', { model_name: 'MB 455', category: 'Grasmaaier', drive_type: 'ELECTRIC' }],
    ['MB 505 M', { model_name: 'MB 505', category: 'Grasmaaier', drive_type: 'COMBUSTION' }],
    ['MSE 141 C-Q', { model_name: 'MSE 141', category: 'Kettingzaag', drive_type: 'CORDED_ELECTRIC' }],
    ['MSA 160', { model_name: 'MSA 160', category: 'Kettingzaag', drive_type: 'BATTERY' }]
  ]) {
    const dVar = decodeStihlVariant(vName, base);
    assert.ok(!dVar.features.some(f => /M-Tronic|4-MIX/i.test(f.label)), `${vName} must not receive false M-Tronic/4-MIX assignment`);
  }

  for (const q of ['HT 130', 'HT 131']) {
    const d = decodeStihlCode(q, database);
    assert.equal(d.technicalSpecs.displacement_cc, 36.3);
    assert.equal(d.technicalSpecs.bore_mm, 43);
    assert.equal(d.technicalSpecs.stroke_mm, 25);
  }
  const fs220 = decodeStihlCode('FS 220', database);
  assert.equal(fs220.technicalSpecs.displacement_cc, 35.2);
  assert.equal(fs220.technicalSpecs.bore_mm, 38);
  assert.equal(fs220.technicalSpecs.stroke_mm, 31);

  for (const [q, expDisp] of [['BR 500', 64.8], ['BR 550', 64.8], ['BG 75', 25.4], ['FC 95', 28.4]]) {
    const d = decodeStihlCode(q, database);
    assert.equal(d.technicalSpecs.displacement_cc, expDisp, `${q} must carry recovered displacement ${expDisp} cc`);
  }

  const regJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'verified_technical_specifications_registry.json'), 'utf8'));
  const sum = regJson.completeness_summary?.by_status || {};
  const evTot = (sum.COMPLETE_CORE_SPECS || 0) + (sum.PARTIAL_CORE_SPECS || 0);
  assert.ok(sum.COMPLETE_CORE_SPECS >= 450, `Expected >= 450 COMPLETE_CORE_SPECS, got ${sum.COMPLETE_CORE_SPECS}`);
  assert.ok(evTot >= 470, `Expected >= 470 evidenced models, got ${evTot}`);
  assert.ok(Object.keys(regJson.models || {}).length >= 470, 'Central registry must cover >= 470 models');

  const ms260Dec = decodeStihlCode('MS 260', database);
  const vm260 = buildPassportViewModel(ms260Dec, database);
  assert.ok(vm260.repairIntelligence && vm260.repairIntelligence.tightening_torques?.length > 0);
  const passportHtml = renderStihlPassportHtml(ms260Dec, database);
  assert.ok(passportHtml.includes('data-passport-repair-intel="wave5"'));

  const ms260Html = renderModelPageHtml(database.models.find(m => m.slug === 'ms-260'), database);
  assert.ok(ms260Html.includes('data-repair-to-parts="wave5"'));
  assert.ok(ms260Html.includes('data-service-kit-intelligence="wave6"'));

  const emptyRtp = buildRepairToPartsLinks({ slug: 'ms-260', database, modelSections: [] });
  assert.ok(Array.isArray(emptyRtp.links));

  console.log(`  ✅ 9. Wave 5 Variant Hotfix, Recovery (${sum.COMPLETE_CORE_SPECS} complete / ${evTot} evidenced), & Repair-to-Parts checks passed`);
}

console.log('\n🎉 ALL PASSPORT & MODEL DATA INTEGRITY CHECKS PASSED!');
