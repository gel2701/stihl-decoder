import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createDossierObject, saveDossier, loadDossiers, updateDossierFields, exportDossierBackup, importDossierBackup } from '../src/components/MachineDossierManager.js';
import { buildPassportExportModel, buildPassportViewModel } from '../src/components/StihlPassportGenerator.js';
import { sanitizePassportForShare, renderPublicPassportHtml } from '../src/components/PublicPassportTemplate.js';

const storage = () => ({
  data: new Map(),
  getItem(key) { return this.data.has(key) ? this.data.get(key) : null; },
  setItem(key, val) { this.data.set(key, String(val)); },
  removeItem(key) { this.data.delete(key); }
});
const create = (buildYear = 2005, purchaseYear = 2021) => createDossierObject({
  modelName: 'MS 260 C-B', modelSlug: 'ms-260', category: 'Kettingzaag',
  identityStatus: 'USER_CONFIRMED_MODEL', identitySource: 'MODEL_PAGE_SELECTION',
  serialNumber: '161441572', purchaseYear, ownerDeclaredYear: purchaseYear,
  ownerReportedBuildYear: buildYear
});

test('owner reported machine build year survives local save, reload, edit, and is distinct from purchase year', () => {
  const local = storage();
  const created = create();
  assert.equal(saveDossier(created, local).success, true);
  let d = loadDossiers(local)[0];
  assert.equal(d.machine.purchase_year, 2021);
  assert.equal(d.machine.owner_reported_build_year, 2005);
  assert.equal(updateDossierFields(d.dossier_id, { owner_reported_build_year: 2006 }, local).success, true);
  d = loadDossiers(local)[0];
  assert.equal(d.machine.owner_reported_build_year, 2006);
  assert.equal(d.machine.purchase_year, 2021);
  assert.equal(updateDossierFields(d.dossier_id, { owner_reported_build_year: '' }, local).success, true);
  d = loadDossiers(local)[0];
  assert.equal(d.machine.owner_reported_build_year, null);
  assert.equal(d.machine.purchase_year, 2021);
});

test('PNG & preview label build year as owner-provided and do not infer from purchase year', () => {
  const d = create();
  const view = buildPassportViewModel(d);
  assert.equal(view.ownerBuildYear, 2005);
  assert.match(view.years, /2005.*door gebruiker opgegeven/);
  assert.equal(view.purchaseYear, 2021);
  const png = buildPassportExportModel(d);
  assert.match(png.yearsText, /2005/);
  assert.equal(png.yearLabel, 'Bouwjaar (eigen opgave)');
  assert.match(png.purchaseYearText, /2021/);
  assert.equal(png.serialMasked, true);
  const withoutBuildYear = buildPassportExportModel(create(null, 2021));
  assert.doesNotMatch(withoutBuildYear.yearsText, /2021/);
  assert.match(withoutBuildYear.purchaseYearText, /2021/);
});

test('shared passport year uses only explicit build-year declaration, never purchase year', () => {
  const base = { model_name: 'MS 260', model_slug: 'ms-260', serial_number: '161441572', owner_declared_year: 2021, purchase_year: 2021 };
  const without = sanitizePassportForShare(base);
  assert.equal(without.owner_declared_year, null);
  const withBuild = sanitizePassportForShare({ ...base, owner_reported_build_year: 2005 });
  assert.equal(withBuild.owner_declared_year, 2005);
  const html = renderPublicPassportHtml({ ...withBuild, share_id: 'test-build-year' });
  assert.match(html, /Bouwjaar \(eigen opgave\)/);
  assert.match(html, /2005/);
  assert.doesNotMatch(html, /184592301/);
});

test('backup preserves independently reported build year', () => {
  const local = storage();
  assert.equal(saveDossier(create(), local).success, true);
  const backup = exportDossierBackup(local);
  assert.equal(backup.dossiers[0].machine.owner_reported_build_year, 2005);
  const fresh = storage();
  assert.equal(importDossierBackup(backup, fresh).success, true);
  assert.equal(loadDossiers(fresh)[0].machine.owner_reported_build_year, 2005);
});

test('passport form exposes build year and handles creation and editing separately', () => {
  const code = fs.readFileSync(new URL('../src/components/IntentPageTemplate.js', import.meta.url), 'utf8');
  assert.match(code, /id="input-owner-build-year"/);
  assert.match(code, /ownerReportedBuildYear: buildYear/);
  assert.match(code, /owner_reported_build_year: buildYear/);
  assert.match(code, /d.machine.owner_reported_build_year \|\| ''/);
  assert.match(code, /id="detail-owner-build-year-text"/);
});
