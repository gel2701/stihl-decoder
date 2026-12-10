import assert from 'assert';

import {
  createDossierObject,
  saveDossier,
  loadDossiers,
  updateDossierFields,
  exportDossierBackup,
  importDossierBackup,
  BUILD_YEAR_SOURCES,
  normalizeCalendarYear,
  validateYearInput,
  getBuildYearWarnings,
  IDENTITY_STATUSES,
  IDENTITY_SOURCES,
  SERIAL_VERIFICATION_STATUSES
} from '../src/components/MachineDossierManager.js';

import {
  buildPassportViewModel,
  buildPassportExportModel,
  buildPassportPdfContent,
  PASSPORT_YEAR_LABELS
} from '../src/components/StihlPassportGenerator.js';

import {
  sanitizePassportForShare,
  renderPublicPassportHtml
} from '../src/components/PublicPassportTemplate.js';

class MockLocalStorage {
  constructor() {
    this.store = {};
  }
  getItem(key) {
    return Object.prototype.hasOwnProperty.call(this.store, key) ? this.store[key] : null;
  }
  setItem(key, value) {
    this.store[key] = String(value);
  }
  removeItem(key) {
    delete this.store[key];
  }
}

const nextYear = new Date().getFullYear() + 1;

function makeDossier(overrides = {}) {
  return createDossierObject({
    modelSlug: 'ms-440',
    modelName: 'MS 440',
    category: 'Kettingzaag',
    seriesCode: '1128',
    identityStatus: IDENTITY_STATUSES.USER_CONFIRMED_MODEL,
    identitySource: IDENTITY_SOURCES.MODEL_PAGE_SELECTION,
    ...overrides
  });
}

function passportFor(dossier, extra = {}) {
  return buildPassportViewModel({ ...dossier, ...extra });
}

console.log('===============================================================');
console.log('🧪 RUNNING WAVE 7 BUILD YEAR / PURCHASE YEAR SEPARATION SUITE');
console.log('===============================================================\n');

// 1. Build year 2016 and purchase year 2022 stay separate everywhere.
console.log('▶ 1. Build year 2016 and purchase year 2022...');
const base = makeDossier({ ownerDeclaredYear: 2016, purchaseYear: 2022 });
assert.strictEqual(base.machine.owner_declared_year, 2016, 'Build year must be stored as entered');
assert.strictEqual(base.machine.purchase_year, 2022, 'Purchase year must be stored as entered');
assert.strictEqual(base.machine.build_year_source, BUILD_YEAR_SOURCES.OWNER_DECLARED, 'Build year source must be owner-declared');
assert.strictEqual(base.machine.verified_build_year, null, 'A user year must never become official');
const passportBase = passportFor(base);
assert.strictEqual(passportBase.buildYearText, '2016', 'Passport must show the declared build year');
assert.strictEqual(passportBase.buildYearSourceLabel, PASSPORT_YEAR_LABELS.nl.ownerDeclared, 'Passport must show the owner source');
assert.strictEqual(passportBase.purchaseYearText, '2022', 'Passport must show the purchase year separately');
assert.notStrictEqual(passportBase.buildYear, passportBase.purchaseYear, 'Passport must not merge the years');
console.log('  ✅ Passed.\n');

// 2. Only a build year.
console.log('▶ 2. Only build year filled in...');
const onlyBuild = makeDossier({ ownerDeclaredYear: 2016 });
assert.strictEqual(onlyBuild.machine.owner_declared_year, 2016);
assert.strictEqual(onlyBuild.machine.purchase_year, null, 'Purchase year must stay empty');
const passportOnlyBuild = passportFor(onlyBuild);
assert.strictEqual(passportOnlyBuild.buildYearText, '2016');
assert.strictEqual(passportOnlyBuild.purchaseYearText, PASSPORT_YEAR_LABELS.nl.notProvided);
console.log('  ✅ Passed.\n');

// 3. Only a purchase year: it must never be promoted to build year.
console.log('▶ 3. Only purchase year filled in...');
const onlyPurchase = makeDossier({ purchaseYear: 2022 });
assert.strictEqual(onlyPurchase.machine.purchase_year, 2022);
assert.strictEqual(onlyPurchase.machine.owner_declared_year, null, 'Purchase year must not be copied into build year');
assert.strictEqual(onlyPurchase.machine.build_year_source, null, 'Purchase year must not create an owner build-year source');
const passportOnlyPurchase = passportFor(onlyPurchase);
assert.strictEqual(passportOnlyPurchase.buildYear, null, 'No build year may be derived from the purchase year');
assert.strictEqual(passportOnlyPurchase.buildYearText, PASSPORT_YEAR_LABELS.nl.notProvided);
assert.strictEqual(passportOnlyPurchase.purchaseYearText, '2022');
console.log('  ✅ Passed.\n');

// 4. Both empty.
console.log('▶ 4. Both fields empty...');
const empty = makeDossier();
assert.strictEqual(empty.machine.owner_declared_year, null);
assert.strictEqual(empty.machine.purchase_year, null);
const passportEmpty = passportFor(empty);
assert.strictEqual(passportEmpty.buildYearText, PASSPORT_YEAR_LABELS.nl.notProvided);
assert.strictEqual(passportEmpty.purchaseYearText, PASSPORT_YEAR_LABELS.nl.notProvided);
console.log('  ✅ Passed.\n');

// 5. Machine without a serial number can still have a build year.
console.log('▶ 5. Machine without serial number...');
const noSerial = makeDossier({ ownerDeclaredYear: 2016, purchaseYear: 2022, serialNumber: null });
assert.strictEqual(noSerial.machine.serial_number, null);
assert.strictEqual(noSerial.machine.owner_declared_year, 2016, 'Build year must be accepted without a serial');
const storageNoSerial = new MockLocalStorage();
assert.strictEqual(saveDossier(noSerial, storageNoSerial).success, true);
assert.strictEqual(loadDossiers(storageNoSerial)[0].machine.owner_declared_year, 2016);
console.log('  ✅ Passed.\n');

// 6. Unverified serial: the years stay user-provided and the evidence stays honest.
console.log('▶ 6. Machine with unverified serial...');
const unverified = makeDossier({
  ownerDeclaredYear: 2016,
  purchaseYear: 2022,
  serialNumber: '184592301',
  serialStatus: SERIAL_VERIFICATION_STATUSES.SERIAL_UNVERIFIED
});
const passportUnverified = passportFor(unverified);
assert.strictEqual(passportUnverified.buildYearSourceLabel, PASSPORT_YEAR_LABELS.nl.ownerDeclared);
assert.notStrictEqual(passportUnverified.buildYearSource, BUILD_YEAR_SOURCES.OFFICIAL_VERIFIED);
assert.strictEqual(unverified.machine.verified_build_year, null);
console.log('  ✅ Passed.\n');

// 7. Officially verified serial does not upgrade the owner build year.
console.log('▶ 7. Machine with officially verified serial...');
const official = makeDossier({
  ownerDeclaredYear: 2016,
  purchaseYear: 2022,
  serialNumber: '184592301',
  serialStatus: SERIAL_VERIFICATION_STATUSES.SERIAL_OFFICIALLY_VERIFIED
});
assert.strictEqual(official.machine.serial_status, SERIAL_VERIFICATION_STATUSES.SERIAL_OFFICIALLY_VERIFIED);
assert.strictEqual(official.machine.owner_declared_year, 2016, 'Build year must stay unchanged');
assert.strictEqual(official.machine.build_year_source, BUILD_YEAR_SOURCES.OWNER_DECLARED, 'Verified serial alone must not make the build year official');
assert.strictEqual(official.machine.verified_build_year, null, 'No official year may be invented');
console.log('  ✅ Passed.\n');

// 8. Deviating official and owner-declared build year: keep both, warn, no upgrade.
console.log('▶ 8. Deviating official and owner-declared build year...');
const deviating = makeDossier({
  ownerDeclaredYear: 2016,
  purchaseYear: 2022,
  serialNumber: '184592301',
  serialStatus: SERIAL_VERIFICATION_STATUSES.SERIAL_OFFICIALLY_VERIFIED,
  verifiedBuildYear: 2015
});
const deviatingPassport = passportFor(deviating);
assert.strictEqual(deviating.machine.verified_build_year, 2015, 'Official year must be stored separately');
assert.strictEqual(deviating.machine.owner_declared_year, 2016, 'Owner year must be preserved');
assert.strictEqual(deviatingPassport.buildYearSource, BUILD_YEAR_SOURCES.OFFICIAL_VERIFIED, 'Official year may be shown as main year');
assert.strictEqual(deviatingPassport.ownerBuildYear, 2016, 'Owner year must stay available');
assert.strictEqual(deviatingPassport.ownerBuildYearDiffers, true);
assert(deviatingPassport.yearWarnings.some((w) => w.includes('2016') && w.includes('2015')), 'Deviation must produce a warning');
const withoutOfficial = passportFor({ ...deviating, machine: { ...deviating.machine, verified_build_year: null } });
assert.strictEqual(deviatingPassport.evidenceLabel, withoutOfficial.evidenceLabel, 'A year must not raise the evidence status');
console.log('  ✅ Passed.\n');

// 9. Editing only the build year.
console.log('▶ 9. Edit only the build year...');
const storageEditBuild = new MockLocalStorage();
const editBuildDossier = makeDossier({ ownerDeclaredYear: 2016, purchaseYear: 2022 });
saveDossier(editBuildDossier, storageEditBuild);
const editBuildResult = updateDossierFields(editBuildDossier.dossier_id, { owner_declared_year: 2017 }, storageEditBuild);
assert.strictEqual(editBuildResult.success, true);
const afterBuildEdit = loadDossiers(storageEditBuild)[0];
assert.strictEqual(afterBuildEdit.machine.owner_declared_year, 2017);
assert.strictEqual(afterBuildEdit.machine.purchase_year, 2022, 'Purchase year must not change with a build-year edit');
console.log('  ✅ Passed.\n');

// 10. Editing only the purchase year.
console.log('▶ 10. Edit only the purchase year...');
const storageEditPurchase = new MockLocalStorage();
const editPurchaseDossier = makeDossier({ ownerDeclaredYear: 2016, purchaseYear: 2022 });
saveDossier(editPurchaseDossier, storageEditPurchase);
const editPurchaseResult = updateDossierFields(editPurchaseDossier.dossier_id, { purchase_year: 2023 }, storageEditPurchase);
assert.strictEqual(editPurchaseResult.success, true);
const afterPurchaseEdit = loadDossiers(storageEditPurchase)[0];
assert.strictEqual(afterPurchaseEdit.machine.purchase_year, 2023);
assert.strictEqual(afterPurchaseEdit.machine.owner_declared_year, 2016, 'Build year must not change with a purchase-year edit');
console.log('  ✅ Passed.\n');

// 11. Reload of the browser (a fresh read from the same storage).
console.log('▶ 11. Reload from local storage...');
const storageReload = new MockLocalStorage();
saveDossier(makeDossier({ ownerDeclaredYear: 2016, purchaseYear: 2022 }), storageReload);
const firstRead = loadDossiers(storageReload);
const secondRead = loadDossiers(storageReload);
assert.strictEqual(firstRead[0].machine.owner_declared_year, 2016);
assert.strictEqual(secondRead[0].machine.owner_declared_year, 2016, 'Build year must survive a reload');
assert.strictEqual(secondRead[0].machine.purchase_year, 2022, 'Purchase year must survive a reload');
console.log('  ✅ Passed.\n');

// 12. Export and re-import, including legacy purchase-only data.
console.log('▶ 12. Export and re-import...');
const storageExport = new MockLocalStorage();
saveDossier(makeDossier({ ownerDeclaredYear: 2016, purchaseYear: 2022 }), storageExport);
const backup = exportDossierBackup(storageExport);
const backupJson = JSON.stringify(backup);
assert(backupJson.includes('"owner_declared_year":2016'), 'Backup must contain the build year');
assert(backupJson.includes('"purchase_year":2022'), 'Backup must contain the purchase year');
const storageImport = new MockLocalStorage();
const importResult = importDossierBackup(backupJson, storageImport);
assert.strictEqual(importResult.success, true, 'Re-import must succeed');
const reimported = loadDossiers(storageImport)[0];
assert.strictEqual(reimported.machine.owner_declared_year, 2016, 'Build year must survive re-import');
assert.strictEqual(reimported.machine.purchase_year, 2022, 'Purchase year must survive re-import');

// A legacy record has only a purchase year and no build-year fields at all.
const legacyBackup = JSON.parse(JSON.stringify(backup));
legacyBackup.dossiers[0].machine = { serial_number: null, nickname: null, purchase_year: 2022 };
const storageLegacy = new MockLocalStorage();
const legacyResult = importDossierBackup(JSON.stringify(legacyBackup), storageLegacy);
assert.strictEqual(legacyResult.success, true);
const legacyLoaded = loadDossiers(storageLegacy)[0];
assert.strictEqual(legacyLoaded.machine.purchase_year, 2022, 'Legacy purchase year must be kept');
assert.strictEqual(legacyLoaded.machine.owner_declared_year, null, 'Legacy purchase year must never become a build year');
console.log('  ✅ Passed.\n');

// 13. PNG export model and PDF content show both years separately.
console.log('▶ 13. PNG export model and PDF content...');
const exportModel = buildPassportExportModel(base);
assert.strictEqual(exportModel.buildYearText, '2016');
assert.strictEqual(exportModel.buildYearSourceText, 'Bron: Door eigenaar opgegeven');
assert.strictEqual(exportModel.purchaseYearText, '2022');
assert(exportModel.yearsText.includes('Bouwjaar: 2016'));
assert(exportModel.yearsText.includes('Aankoopjaar: 2022'));
const pdf = buildPassportPdfContent(base);
assert(pdf.startsWith('%PDF-1.4'), 'PDF must be generated');
assert(pdf.includes('Bouwjaar: 2016'), 'PDF must show the build year');
assert(pdf.includes('Bron: Door eigenaar opgegeven'), 'PDF must show the source');
assert(pdf.includes('Aankoopjaar: 2022'), 'PDF must show the purchase year');
assert(!pdf.includes('Bouwjaar: 2022'), 'PDF must not show the purchase year as build year');
assert(pdf.includes('%%EOF'));
console.log('  ✅ Passed.\n');

// 14. Validation of impossible and malformed years.
console.log('▶ 14. Year validation...');
assert.strictEqual(validateYearInput(String(nextYear)).valid, false, 'Future years must be rejected');
assert.strictEqual(validateYearInput('18').valid, false, 'Two-digit years must be rejected');
assert.strictEqual(validateYearInput('2016').valid, true);
assert.strictEqual(normalizeCalendarYear(1800), null, 'Years before 1900 must be rejected');
assert.strictEqual(validateYearInput('').valid, true, 'An empty year is allowed');
assert.throws(() => makeDossier({ ownerDeclaredYear: String(nextYear) }), /toekomst/, 'A future build year must not be stored');
let invalidUpdateRejected = false;
try {
  updateDossierFields(base.dossier_id, { owner_declared_year: String(nextYear) }, new MockLocalStorage());
} catch {
  invalidUpdateRejected = true;
}
assert.strictEqual(invalidUpdateRejected, false, 'Validation must return an error object, not throw');
const warnings = getBuildYearWarnings({ owner_declared_year: 2024, purchase_year: 2022 });
assert(warnings.length > 0, 'A build year after the purchase year must warn without changing data');
console.log('  ✅ Passed.\n');

// 15. German labels.
console.log('▶ 15. German passport labels...');
const germanExport = buildPassportExportModel({ ...base, locale: 'de' });
assert.strictEqual(germanExport.buildYearText, '2016');
assert.strictEqual(germanExport.buildYearSourceText, `Quelle: ${PASSPORT_YEAR_LABELS.de.ownerDeclared}`);
assert.strictEqual(germanExport.purchaseYearText, '2022');
console.log('  ✅ Passed.\n');

// 16. Shared digital passport keeps both years separate and honest.
console.log('▶ 16. Shared passport (public page)...');
const shared = sanitizePassportForShare({
  model_slug: 'ms-440',
  model_name: 'MS 440',
  owner_declared_year: 2016,
  purchase_year: 2022,
  verified_build_year: 2015
}, {});
assert.strictEqual(shared.owner_declared_year, 2016, 'Shared passport must keep the owner build year');
assert.strictEqual(shared.purchase_year, 2022, 'Shared passport must keep the purchase year separately');
assert.strictEqual(shared.verified_build_year, 2015, 'Shared passport must keep an official year separately');
const sharedHtml = renderPublicPassportHtml({ share_id: 'testshare', payload_json: JSON.stringify(shared) }, {}, 'https://www.stihldecoder.nl');
assert(sharedHtml.includes('Bouwjaar'), 'Shared page must show the build year label');
assert(sharedHtml.includes('2016'), 'Shared page must show the owner build year');
assert(sharedHtml.includes('Aankoopjaar (eigen opgave)'), 'Shared page must show a separate purchase year label');
assert(sharedHtml.includes('2022'), 'Shared page must show the purchase year');
assert(sharedHtml.includes('Bron: Door eigenaar opgegeven'), 'Shared page must label the owner source');
assert(sharedHtml.includes('Officieel geverifieerd: 2015'), 'Shared page must show a deviating official year separately');
const purchaseOnlyShared = sanitizePassportForShare({ model_slug: 'ms-440', model_name: 'MS 440', purchase_year: 2022 }, {});
assert.strictEqual(purchaseOnlyShared.owner_declared_year, null, 'A shared purchase year must never become a build year');
console.log('  ✅ Passed.\n');

console.log('===============================================================');
console.log('🎉 WAVE 7 BUILD YEAR / PURCHASE YEAR SUITE PASSED');
console.log('===============================================================');
