import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const sqlite3 = (() => {
  try {
    return require('sqlite3');
  } catch {
    return null;
  }
})();
const { DatabaseSync } = await import('node:sqlite').catch(() => ({ DatabaseSync: null }));

import {
  SERIAL_PIPELINE_STATUSES,
  ensureAndReconcileFieldObservations,
  enqueueFieldObservation,
  listSerialVerificationQueue,
  verifySerialObservationOfficially
} from '../src/serial/SerialVerificationPipeline.js';
import { resolveRepairDriveProfile, REPAIR_DRIVE_PROFILES } from '../src/driveClassification.js';
import { buildRepairSymptomDiagnostics } from '../src/RepairSymptomIntelligence.js';
import { renderRepairFinderHtml } from '../src/components/RepairFinderTemplate.js';
import { parsePurchaseProofText } from '../src/passport/PurchaseProofParser.js';
import { renderPassportHubHtml } from '../src/components/IntentPageTemplate.js';
import { createDossierObject, saveDossier, applyPurchaseProofToDossier, loadDossiers } from '../src/components/MachineDossierManager.js';

function createMemoryDb() {
  if (!DatabaseSync) {
    throw new Error('node:sqlite DatabaseSync unavailable for in-memory test');
  }
  const syncDb = new DatabaseSync(':memory:');
  syncDb.exec(`
    CREATE TABLE field_observations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      observation_id TEXT UNIQUE NOT NULL,
      dedupe_key TEXT UNIQUE NOT NULL,
      serial_normalized TEXT NOT NULL,
      serial_hash TEXT NOT NULL,
      decoder_identity_status TEXT NOT NULL,
      decoder_predicted_series TEXT,
      decoder_candidate_slugs_json TEXT,
      user_reported_model_raw TEXT NOT NULL,
      user_reported_model_normalized TEXT NOT NULL,
      matched_model_slug TEXT,
      matched_model_name TEXT,
      observation_source TEXT NOT NULL,
      verification_status TEXT NOT NULL DEFAULT 'PENDING',
      consent_version TEXT NOT NULL DEFAULT 'v1',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      reviewed_at TEXT,
      review_status_note TEXT,
      promoted_reference TEXT
    );
  `);

  return {
    syncDb,
    run(sql, params = [], cb) {
      if (typeof params === 'function') { cb = params; params = []; }
      try {
        const res = syncDb.prepare(sql).run(...(Array.isArray(params) ? params : []));
        if (cb) cb.call({ lastID: res.lastInsertRowid, changes: res.changes }, null);
      } catch (err) {
        if (cb) cb(err);
      }
    },
    get(sql, params = [], cb) {
      if (typeof params === 'function') { cb = params; params = []; }
      try {
        const row = syncDb.prepare(sql).get(...(Array.isArray(params) ? params : []));
        if (cb) cb(null, row);
      } catch (err) {
        if (cb) cb(err);
      }
    },
    all(sql, params = [], cb) {
      if (typeof params === 'function') { cb = params; params = []; }
      try {
        const rows = syncDb.prepare(sql).all(...(Array.isArray(params) ? params : []));
        if (cb) cb(null, rows);
      } catch (err) {
        if (cb) cb(err);
      }
    }
  };
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); }
  };
}

const database = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data', 'stihl_database.json'), 'utf8'));

console.log('--- Wave 9F Acceptance & Contract Suite ---');

// 1. P0 Serial DB Protection: purchase date != build year, raw receipt blocked, consent required
{
  const db = createMemoryDb();
  await ensureAndReconcileFieldObservations(db, database.official_serial_anchors);

  const missingConsent = await enqueueFieldObservation({
    db,
    database,
    payload: {
      serial: '184592301',
      reportedModel: 'MS 261',
      observationSource: 'PURCHASE_DOCUMENT'
    }
  });
  assert.equal(missingConsent.ok, false);
  assert.equal(missingConsent.error, 'CONSENT_REQUIRED');

  const rawTextRejected = await enqueueFieldObservation({
    db,
    database,
    payload: {
      consent: true,
      serial: '184592301',
      reportedModel: 'MS 261',
      observationSource: 'PURCHASE_DOCUMENT',
      rawText: 'Factuur 2024 Jan Janssen IBAN NL91ABNA0417164300'
    }
  });
  assert.equal(rawTextRejected.ok, false);
  assert.equal(rawTextRejected.error, 'RAW_RECEIPT_TEXT_FORBIDDEN');

  const equatedBuildYearRejected = await enqueueFieldObservation({
    db,
    database,
    payload: {
      consent: true,
      serial: '184592301',
      reportedModel: 'MS 260',
      observationSource: 'PURCHASE_DOCUMENT',
      buildYearEstimate: 2025
    }
  });
  assert.equal(equatedBuildYearRejected.ok, false);
  assert.equal(equatedBuildYearRejected.error, 'PURCHASE_YEAR_NOT_BUILD_YEAR');

  // Older machine (MS 260) bought recently in 2025: purchaseYear=2025, build_year_estimate MUST remain NULL
  const validPurchaseProof = await enqueueFieldObservation({
    db,
    database,
    payload: {
      consent: true,
      serial: '184592301',
      reportedModel: 'MS 260',
      matchedModelSlug: 'ms-260',
      observationSource: 'PURCHASE_DOCUMENT',
      purchaseDate: '2025-11-12',
      purchaseYear: 2025,
      confirmedSpecs: { bar_length_cm: '40 cm', chain_pitch: '.325' }
    }
  });
  assert.equal(validPurchaseProof.ok, true);
  assert.equal(validPurchaseProof.pipelineStatus, SERIAL_PIPELINE_STATUSES.PURCHASE_DOCUMENT_REPORTED);
  assert.equal(validPurchaseProof.officialSerialVerified, false);

  const storedRow = db.syncDb.prepare('SELECT * FROM field_observations WHERE observation_id = ?').get(validPurchaseProof.observationId);
  assert.equal(storedRow.purchase_date, '2025-11-12');
  assert.equal(storedRow.purchase_year, 2025);
  assert.equal(storedRow.build_year_estimate, null);

  // Deduplication check: identical serial + model must not duplicate
  const dup = await enqueueFieldObservation({
    db,
    database,
    payload: {
      consent: true,
      serial: '184592301',
      reportedModel: 'MS 260',
      matchedModelSlug: 'ms-260',
      observationSource: 'PURCHASE_DOCUMENT',
      purchaseDate: '2025-11-12',
      purchaseYear: 2025
    }
  });
  assert.equal(dup.ok, true);
  assert.equal(dup.duplicate, true);
  console.log('✅ Test 1: Purchase proof decoupling, consent/raw-text blocking, and deduplication passed.');
}

// 2. Startup Reconciliation of Legacy Corrupted Observations & Official Verification Gate
{
  const db = createMemoryDb();
  await ensureAndReconcileFieldObservations(db, null);

  // Simulate pre-Wave 9F corrupted rows:
  // A) PURCHASE_DOCUMENT that wrote 2024 into build_year_estimate
  // B) Row marked OFFICIAL_STIHL_VERIFIED without an authorized official source
  db.syncDb.prepare(`
    INSERT INTO field_observations (
      observation_id, dedupe_key, serial_normalized, serial_hash,
      decoder_identity_status, user_reported_model_raw, user_reported_model_normalized,
      matched_model_slug, observation_source, verification_status,
      build_year_estimate, official_source
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run('obs_corrupt_1', 'dk1', '188888881', 'sh1', 'UNKNOWN', 'MS 260', 'ms 260', 'ms-260', 'PURCHASE_DOCUMENT', 'OFFICIAL_STIHL_VERIFIED', 2024, 'PURCHASE_DOCUMENT');

  const rec = await ensureAndReconcileFieldObservations(db, database.official_serial_anchors);
  assert.equal(rec.migrated, true);
  assert.ok(rec.correctedRows >= 1);

  const fixedRow = db.syncDb.prepare('SELECT * FROM field_observations WHERE observation_id = ?').get('obs_corrupt_1');
  assert.equal(fixedRow.build_year_estimate, null, 'Corrupted build_year_estimate must be cleared');
  assert.equal(fixedRow.purchase_year, 2024, 'Legacy purchase year must be preserved in purchase_year');
  assert.equal(fixedRow.pipeline_status, SERIAL_PIPELINE_STATUSES.PURCHASE_DOCUMENT_REPORTED, 'Receipt cannot stay OFFICIAL_STIHL_VERIFIED');

  // Cannot promote via PURCHASE_DOCUMENT or bypass source
  const forbiddenPromo = await verifySerialObservationOfficially({
    db,
    observationId: 'obs_corrupt_1',
    officialSource: 'PURCHASE_DOCUMENT',
    promotedReference: 'INVOICE-123'
  });
  assert.equal(forbiddenPromo.ok, false);
  assert.equal(forbiddenPromo.statusCode, 403);
  assert.equal(forbiddenPromo.error, 'UNVERIFIED_SOURCE_FORBIDDEN');

  // Authorized STIHL official promotion succeeds
  const validPromo = await verifySerialObservationOfficially({
    db,
    observationId: 'obs_corrupt_1',
    officialSource: 'MY_STIHL_OFFICIAL',
    promotedReference: 'MYSTIHL-REG-2026-991',
    verifiedBuildYear: 2018
  });
  assert.equal(validPromo.ok, true);
  assert.equal(validPromo.pipelineStatus, SERIAL_PIPELINE_STATUSES.OFFICIAL_STIHL_VERIFIED);

  const promotedRow = db.syncDb.prepare('SELECT * FROM field_observations WHERE observation_id = ?').get('obs_corrupt_1');
  assert.equal(promotedRow.build_year_estimate, 2018);
  assert.equal(promotedRow.official_source, 'MY_STIHL_OFFICIAL');

  // Conflicting observation against existing serial_hash or anchor triggers CONFLICTING_EVIDENCE
  const anchor = Array.isArray(database.official_serial_anchors) ? database.official_serial_anchors[0] : null;
  if (anchor && anchor.serial_number) {
    const conflictRes = await enqueueFieldObservation({
      db,
      database,
      payload: {
        consent: true,
        serial: String(anchor.serial_number),
        reportedModel: 'FS 55',
        matchedModelSlug: 'fs-55',
        observationSource: 'USER_REPORTED' === 'OTHER' ? 'OTHER' : 'TYPEPLATE'
      }
    });
    // Ensure conflict detected when anchor is not FS 55
    if (!String(anchor.model_name || '').toLowerCase().includes('fs 55')) {
      assert.equal(conflictRes.ok, true);
      assert.equal(conflictRes.pipelineStatus, SERIAL_PIPELINE_STATUSES.CONFLICTING_EVIDENCE);
      assert.equal(conflictRes.conflictDetected, true);
    }
  }

  const queue = await listSerialVerificationQueue(db);
  assert.ok(queue.items.length >= 1);
  console.log('✅ Test 2: Historical reconciliation, conflict detection, and authorized-only STIHL verification passed.');
}

// 3. Diagnosis Assistant Correctness across all 8 drive classifications (NL + DE)
{
  const findModel = (slug) => database.models.find((m) => m.slug === slug);

  const cases = [
    { label: 'PETROL_2STROKE (MS 261)', model: findModel('ms-261'), expected: REPAIR_DRIVE_PROFILES.PETROL_2STROKE, chainsaw: true },
    { label: 'M_TRONIC (MS 261 C-M)', model: findModel('ms-261-c-m'), expected: REPAIR_DRIVE_PROFILES.M_TRONIC, chainsaw: true },
    { label: 'PETROL_4MIX (BR 600)', model: findModel('br-600'), expected: REPAIR_DRIVE_PROFILES.PETROL_4MIX, chainsaw: false },
    { label: 'BATTERY_REMOVABLE (MSA 120)', model: findModel('msa-120-c-b') || findModel('msa-120'), expected: REPAIR_DRIVE_PROFILES.BATTERY_REMOVABLE, chainsaw: true },
    { label: 'BATTERY_INTEGRATED (HSA 45)', model: findModel('hsa-45'), expected: REPAIR_DRIVE_PROFILES.BATTERY_INTEGRATED, chainsaw: false },
    { label: 'CORDED_ELECTRIC (SHE 71)', model: findModel('she-71'), expected: REPAIR_DRIVE_PROFILES.CORDED_ELECTRIC, chainsaw: false },
    { label: 'MANUAL (KG 550)', model: { id: 'kg_550', slug: 'kg-550', model_name: 'KG 550', category: 'Veegmachine', power_source: 'MANUAL' }, expected: REPAIR_DRIVE_PROFILES.MANUAL, chainsaw: false },
    { label: 'UNKNOWN', model: { id: 'unknown_acc', slug: 'unknown-acc', model_name: 'Onbekend Opzetstuk', category: 'Accessoire', power_source: 'UNKNOWN' }, expected: REPAIR_DRIVE_PROFILES.UNKNOWN, chainsaw: false }
  ];

  for (const c of cases) {
    assert.ok(c.model, `Missing test model for ${c.label}`);
    const profile = resolveRepairDriveProfile(c.model);
    assert.equal(profile.profile, c.expected, `Drive profile mismatch for ${c.label}: got ${profile.profile}`);

    const diagNl = buildRepairSymptomDiagnostics({ model: c.model, locale: 'nl-NL' });
    const diagDe = buildRepairSymptomDiagnostics({ model: c.model, locale: 'de-DE' });
    assert.equal(diagNl.drive_profile, c.expected);
    assert.equal(diagDe.drive_profile, c.expected);

    if (c.expected === REPAIR_DRIVE_PROFILES.M_TRONIC) {
      const joinedNl = JSON.stringify(diagNl);
      const joinedDe = JSON.stringify(diagDe);
      assert.doesNotMatch(joinedNl, /L-stelschroef \(basis\)|H-stelschroef \(basis\)|LA-stelschroef|Basisafstelling \(H\/L\/LA\)/i, 'M-Tronic NL must not prompt manual H/L carb screw adjustment');
      assert.doesNotMatch(joinedDe, /Grundeinstellung \(H\/L\/LA\)|\bL-Schraube\b|\bH-Schraube\b|\bLA-Schraube\b/i, 'M-Tronic DE must not prompt manual H/L carb screw adjustment');
    }
  }

  // Test interactive RepairFinderTemplate HTML output in NL & DE
  for (const loc of ['nl-NL', 'de-DE']) {
    const param = loc === 'de-DE' ? 'modell' : 'model';

    // Non-chainsaw petrol blower BR 600 -> must NOT offer no-chain-oil!
    const br600Html = renderRepairFinderHtml(database, { locale: loc, modelQuery: 'br-600' });
    assert.match(br600Html, /data-drive-profile="PETROL_4MIX"/);
    assert.doesNotMatch(br600Html, /value="no-chain-oil"/, `BR 600 (${loc}) must suppress chain-oil triage option`);

    // M-Tronic MS 261 C-M -> must carry M_TRONIC drive profile & M-Tronic notice
    const ms261cmHtml = renderRepairFinderHtml(database, { locale: loc, modelQuery: 'ms-261-c-m' });
    assert.match(ms261cmHtml, /data-drive-profile="M_TRONIC"/);
    assert.match(ms261cmHtml, /M-Tronic/i);

    // Integrated battery HSA 45 -> must NOT ask about removable contacts or chain oil or petrol cranking
    const hsa45Html = renderRepairFinderHtml(database, { locale: loc, modelQuery: 'hsa-45' });
    assert.match(hsa45Html, /data-drive-profile="BATTERY_INTEGRATED"/);
    assert.doesNotMatch(hsa45Html, /name="contacts"/, `HSA 45 (${loc}) must suppress removable battery contact question`);
    assert.doesNotMatch(hsa45Html, /name="cranking"/, `HSA 45 (${loc}) must suppress petrol questions`);
    assert.doesNotMatch(hsa45Html, /value="no-chain-oil"/, `HSA 45 (${loc}) must suppress chain oil option`);

    // Corded electric SHE 71 -> must NOT show petrol or battery fields or chain oil
    const she71Html = renderRepairFinderHtml(database, { locale: loc, modelQuery: 'she-71' });
    assert.match(she71Html, /data-drive-profile="CORDED_ELECTRIC"/);
    assert.doesNotMatch(she71Html, /name="cranking"|name="batteryCharge"|value="no-chain-oil"/, `SHE 71 (${loc}) must suppress petrol, battery, and chain oil questions`);

    // Unknown & Manual diagnostics suppression check when passed to template
    const fakeDb = {
      ...database,
      models: [
        ...database.models,
        { id: 'kg_550', slug: 'kg-550', model_name: 'KG 550', category: 'Bladblazers', category_slug: 'bladblazers', power_source: 'MANUAL' },
        { id: 'acc_unknown', slug: 'acc-unknown', model_name: 'Onbekend Toestel', category: 'Bladblazers', category_slug: 'bladblazers', power_source: 'UNKNOWN' }
      ]
    };
    const manualHtml = renderRepairFinderHtml(fakeDb, { locale: loc, modelQuery: 'kg-550' });
    assert.match(manualHtml, /data-drive-profile="MANUAL"/);
    assert.doesNotMatch(manualHtml, /name="cranking"|name="batteryCharge"|name="powerSupply"|value="no-chain-oil"/);

    const unknownHtml = renderRepairFinderHtml(fakeDb, { locale: loc, modelQuery: 'acc-unknown' });
    assert.match(unknownHtml, /data-drive-profile="UNKNOWN"/);
    assert.doesNotMatch(unknownHtml, /name="cranking"|name="batteryCharge"|name="powerSupply"|value="no-chain-oil"/);
  }
  console.log('✅ Test 3: All 8 drive profiles, M-Tronic, integrated battery, 230V electric, manual & unknown triage checks (NL+DE) passed.');
}

// 4. Purchase Proof PII Masking, Specs Extraction & Local Dossier Protection
{
  const parsed = parsePurchaseProofText({
    rawText: [
      'Factuur #2026-991',
      'Klantnaam: Jan Jansen',
      'Adres: Kerkstraat 12, 1017AB Amsterdam',
      'E-mail: jan@example.com',
      'IBAN: NL91ABNA0417164300',
      'STIHL MS 261 C-M 50,2 cc zaagblad 40 cm .325"',
      'Serienummer: 184592301',
      'Aankoopdatum: 14-03-2025'
    ].join('\n'),
    locale: 'nl-NL',
    modelOptions: [{ slug: 'ms-261-c-m', name: 'MS 261 C-M' }]
  });
  assert.equal(parsed.official_serial_verified, false);
  assert.equal(parsed.extracted_model_slug, 'ms-261-c-m');
  assert.equal(parsed.extracted_serial_number, '184592301');
  assert.equal(parsed.extracted_purchase_date, '2025-03-14');
  assert.equal(parsed.extracted_specs.bar_length_cm, '40 cm');
  assert.equal(parsed.extracted_specs.engine_technology, 'M_TRONIC');
  assert.doesNotMatch(parsed.redacted_preview, /jan@example\.com|NL91ABNA0417164300|1017AB|Jan Jansen/i);

  const storage = createMemoryStorage();
  const dossier = createDossierObject({
    modelSlug: 'ms-260',
    modelName: 'MS 260',
    category: 'Kettingzaag',
    buildYear: 2008,
    purchaseDate: '2025-03-14',
    purchaseYear: 2025
  });
  saveDossier(dossier, storage);
  applyPurchaseProofToDossier(dossier.dossier_id, {
    extracted_model: 'MS 260',
    extracted_purchase_date: '2025-03-14',
    extracted_purchase_year: 2025,
    confirmed_serial_number: '184592301',
    central_db_permission: false,
    official_serial_verified: false
  }, storage);
  const reloaded = loadDossiers(storage)[0];
  assert.equal(reloaded.build_year, 2008, 'Purchase date must never overwrite build_year');
  assert.equal(reloaded.purchase_year, 2025);
  assert.equal(reloaded.machine.serial_status, 'SERIAL_UNVERIFIED');
  console.log('✅ Test 4: Purchase proof PII masking, spec extraction, and build-year preservation passed.');
}

// 5. NL & DE Passport HTML Size / Inline Payload Elimination & Non-Anonymous Copy
{
  const nlHtml = renderPassportHubHtml({ database, locale: 'nl-NL' });
  const deHtml = renderPassportHubHtml({ database, locale: 'de-DE' });

  assert.ok(nlHtml.length < 650_000, `NL Passport HTML must be <650KB without inline 6.8MB anchors (was ${nlHtml.length})`);
  assert.ok(deHtml.length < 650_000, `DE Passport HTML must be <650KB without inline 6.8MB anchors (was ${deHtml.length})`);
  assert.doesNotMatch(nlHtml, /buildYearEstimate\s*:\s*confirmedDate/);
  assert.doesNotMatch(nlHtml, /gemaskeerd aankoopjaar geanonimiseerd/);
  assert.doesNotMatch(deHtml, /anonymisiert zur Verbesserung/);
  assert.match(nlHtml, /niet anoniem/i);
  assert.match(deHtml, /nicht anonym/i);
  assert.match(nlHtml, /\/api\/passport\/serial-lookup/);
  assert.match(deHtml, /\/api\/passport\/serial-lookup/);
  console.log(`✅ Test 5: NL (${(nlHtml.length/1024).toFixed(1)} KB) and DE (${(deHtml.length/1024).toFixed(1)} KB) Passport HTML compact & compliant.`);
}

console.log('ALL WAVE 9F CONTRACT TESTS PASSED!');
